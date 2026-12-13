"""Resumable playlist matching and acquisition through the existing music queue."""
import threading
import time
from contextlib import ExitStack
from copy import deepcopy
from .playlist_operation import RETRY_DELAYS, _PlaylistOperation, log, recheck_equivalent_reviews, record_attempt
from .playlists import PlaylistError, entry_identity, forget_source, unusable_source
from ..worker_activity import WorkerActivity
from ..resources import observe, background_request, enabled


class PlaylistPreparation:
    """Bounded independent operations sharing fair background slots."""
    MAX_ACTIVE = 8
    WORKERS = 3

    def __init__(self, store, lock, prepare, match=None, read=None, download_workers=1, allow_background=lambda: True, resources=None):
        self.store, self.lock = store, lock
        self.prepare, self.match, self.read = prepare, match, read
        self.download_workers, self.allow_background = download_workers, allow_background
        self.operations = {}
        self.thread = None
        self.condition = resources.condition if resources else threading.Condition()
        self.capacity = 6 if resources and enabled("FAMILYHUB_IDLE_PLAYLISTS") else self.WORKERS
        self.waiters, self.served, self.inflight, self.dispatch = [], {}, 0, 0
        self.backlog_wake = threading.Event()
        self.backlog_dirty = set()
        self.backlog_playlists = {}
        self.backlog_running = {}
        self.backlog_served = {}
        self.backlog_counts = dict(backlog_pending=0, backlog_backing_off=0, backlog_running=0)
        self.activity = WorkerActivity('playlist', 'Playlist matching / preparation', self.capacity)
        self.resources = resources

    def recheck_stored_reviews(self, owners):
        with self.lock:
            for owner in owners:
                try:
                    playlists = self.store.list(owner, snapshot=True)
                except PlaylistError:
                    log.warning('Could not read playlists for equivalent recording recheck')
                    continue
                for data in playlists:
                    try:
                        recheck_equivalent_reviews(self.store, owner, data)
                    except OSError:
                        log.warning('Could not save equivalent recording recheck for playlist=%s', data['id'][:8])

    def _execute(self, key, operation, callback):
        with observe(self.resources, "matching", "playlist slots") as state:
            return self._execute_queued(key, operation, callback, state)

    def _execute_queued(self, key, operation, callback, state):
        ticket = object()
        with self.condition:
            self.waiters.append((ticket,key))
        try:
            while True:
                # The admission predicate takes the jobs lock. Evaluate it outside
                # the condition to preserve the coordinator's lock order.
                allowed = self.allow_background()
                with self.condition:
                    if operation.stop.is_set(): raise InterruptedError()
                    chosen = min(self.waiters,key=lambda row:self.served.get(row[1],-1))
                    cap = self.resources.background_slots(self.capacity, 3) if self.resources else self.capacity
                    if self.inflight < cap and chosen[0] is ticket and allowed:
                        self.waiters.remove((ticket,key))
                        self.inflight += 1; self.dispatch += 1; self.served[key] = self.dispatch
                        self.condition.notify_all()
                        break
                    state("playlist slots" if allowed and cap else "presence")
                    delay = None if allowed else 30
                    if self.resources and chosen[0] is ticket and cap <= self.inflight < self.capacity:
                        delay = self.resources.background_delay(self.inflight + 1)
                    self.condition.wait(delay)
        except BaseException:
            with self.condition:
                self.waiters.remove((ticket,key)); self.condition.notify_all()
            raise
        held = True
        def release():
            nonlocal held
            with self.condition:
                if held:
                    held = False
                    self.inflight -= 1
                    self.condition.notify_all()
                    self.backlog_wake.set()

        token = background_request.set(True)
        state()
        try:
            return callback(release)
        finally:
            background_request.reset(token)
            release()

    def _operation(self, user, pid):
        key = (user,pid)
        if key not in self.operations:
            if len(self.operations) >= 64:
                self.operations = {k: op for k,op in self.operations.items() if op.active is not None}
                with self.condition: self.served = {k:v for k,v in self.served.items() if k in self.operations}
            def wrap(callback):
                if callback is None: return None
                def run(owner, track, progress):
                    progress.playlist_id = pid
                    progress("Waiting for background slot" if self.allow_background() else "Waiting for playback preparation")
                    def execute(release):
                        with ExitStack() as activity:
                            activity.enter_context(self.activity.track(track['title'], owner=owner, playlist_id=pid))
                            def release_slot():
                                activity.close()
                                release()
                            progress.release_slot = release_slot
                            progress.stopped = operation.stop.is_set
                            progress("Preparing recording" if callback is self.prepare else "Finding recording")
                            return callback(owner,track,progress)
                    return self._execute(key, operation, execute)
                return run
            def read(provider,url,progress):
                operation.update(user,pid,message="Waiting for background slot" if self.allow_background() else "Waiting for playback preparation")
                def execute(_release):
                    with self.lock:
                        title = self.store.read(user, pid)['name']
                    with self.activity.track(title, owner=user, playlist_id=pid):
                        operation.update(user,pid,message="Reading playlist")
                        return self.read(provider,url,progress)
                return self._execute(key, operation, execute)
            operation = _PlaylistOperation(self.store,self.lock,wrap(self.prepare),wrap(self.match),
                                           read if self.read else None,self.download_workers,self.backlog_wake.set)
            self.operations[key] = operation
        return self.operations[key]

    def is_active(self,user,pid):
        with self.lock:
            operation = self.operations.get((user,pid))
            return operation is not None and operation.active == (user,pid)

    def _admit(self,user,pid):
        if not self.is_active(user,pid) and sum(op.active is not None for op in self.operations.values()) >= self.MAX_ACTIVE:
            raise ValueError("Eight playlist operations are active. Pause one before starting another.")

    def start(self,user,pid,mode="download",actor=None):
        with self.lock:
            if mode not in ("match", "download"):
                raise ValueError("Choose matching or downloading.")
            self._admit(user,pid)
            operation=self._operation(user,pid)
            data=self.store.read(user,pid)
            previous = data.get("preparation", {})
            if (previous.get("append") or previous.get("partial_import")) and previous.get("phase") == "reading" and operation.active is None:
                raise ValueError("Import the playlist link again to continue adding songs.")
            if mode == "download":
                data["auto_download_paused"] = False
            for track in data["tracks"]:
                track.pop("backlog_retry", None)
            for key in list(self.backlog_running):
                if key[:2] == (user, pid):
                    del self.backlog_running[key]
            self.store.save(user, data)
            result=operation.start(user,pid,mode,actor); self.thread=operation.thread
            return result

    def backlog_changed(self, owner, pid):
        with self.lock:
            self.backlog_dirty.add((owner, pid))
            self.backlog_wake.set()

    def _backlog_entry(self, key, original):
        owner, pid, index = key
        try:
            data = self.store.read(owner, pid)
            track = data["tracks"][index]
            if (data["revision"], entry_identity(track), track.get("job_id"), track.get("candidates")) == original:
                return data
        except (PlaylistError, IndexError):
            pass
        return None

    def _complete_backlog(self, key, track):
        original, _, _ = self.backlog_running.pop(key)
        data = self._backlog_entry(key, original)
        if data is not None and not self.is_active(*key[:2]):
            if track["state"] != "ready":
                previous = data["tracks"][key[2]].get("backlog_retry")
                record_attempt(track, previous)
                track.pop("job_id", None)
            data["tracks"][key[2]] = track
            self.store.save(key[0], data)

    def sweep(self, owners, admit, acquire, resolve, *, refresh=False):
        """Start one background entry. Downloads finish through the acquisition dispatcher."""
        with self.lock:
            for key, (_, track, job) in list(self.backlog_running.items()):
                if job is None or job["state"] in ("queued", "running"):
                    continue
                try:
                    row = resolve(key[0], track["source_id"]) if job["state"] == "done" else None
                except Exception:
                    row = None
                if row is not None:
                    track.update(match=row, state="saved")
                else:
                    track["state"] = "error"
                    if job.get("source_unavailable"):
                        forget_source(track)
                self._complete_backlog(key, track)
            if refresh:
                self.backlog_playlists = {(owner, data["id"]): data for owner in owners for data in self.store.list(owner)}
                self.backlog_served = {key: turn for key, turn in self.backlog_served.items()
                                       if key in self.backlog_playlists or len(key) == 1 and key[0] in owners}
                self.backlog_dirty.clear()
            for key in self.backlog_dirty.copy():
                self.backlog_dirty.discard(key)
                try:
                    self.backlog_playlists[key] = self.store.read(*key)
                except PlaylistError:
                    self.backlog_playlists.pop(key, None)
            pending = backing_off = 0
            candidates = []
            now = time.time()
            for key, data in self.backlog_playlists.items():
                if data.get("auto_download_paused") or self.is_active(*key):
                    continue
                first = None
                for index, track in enumerate(data["tracks"]):
                    if track.get("state") == "saved" or (*key, index) in self.backlog_running:
                        continue
                    if track.get("backlog_retry", {}).get("at", 0) > now:
                        backing_off += 1
                    else:
                        pending += 1
                        if first is None:
                            first = index
                if first is not None:
                    candidates.append((*key, first))
            self.backlog_counts = dict(backlog_pending=pending, backlog_backing_off=backing_off,
                                       backlog_running=len(self.backlog_running))
            if not candidates or not self.allow_background():
                return False
            with self.condition:
                cap = self.resources.background_slots(self.capacity, 3) if self.resources else self.capacity
                if self.waiters or self.inflight >= cap or len(self.backlog_running) >= cap or not admit():
                    return False
                self.inflight += 1
            key = min(candidates, key=lambda key: (self.backlog_served.get(key[:1], -1),
                                                   self.backlog_served.get(key[:2], -1), key))
            owner, pid, index = key
            # The least recently served owner gets a turn, then their least recently served playlist.
            self.backlog_served[key[:1]] = self.backlog_served[key[:2]] = time.monotonic_ns()
            data = self.backlog_playlists[owner, pid]
            track = deepcopy(data["tracks"][index])
            original = (data["revision"], entry_identity(track), track.get("job_id"), track.get("candidates"))
            self.backlog_running[key] = (original, track, None)
            self.backlog_counts["backlog_pending"] -= 1
            self.backlog_counts["backlog_running"] += 1
        token = background_request.set(True)
        try:
            try:
                with observe(self.resources, "matching"), self.activity.track(track["title"], owner=owner, playlist_id=pid):
                    row = self.match(owner, track, lambda *_: None)
                if row is not None and not row.get("id"):
                    raise ValueError("Recording match has no source ID.")
                state = "review"
            except Exception:
                row, state = None, "error"
            with self.lock:
                if key not in self.backlog_running:
                    return True
                if row is None:
                    track["state"] = state
                else:
                    track.update(source_id=row["id"], match=row, state="saved" if row.get("saved") else "ready")
                    current = self._backlog_entry(key, original)
                    if (track["state"] != "saved" and current is not None
                            and not current.get("auto_download_paused") and not self.is_active(owner, pid)
                            and (not self.resources or self.resources.background_slots(1, 1)) and admit()):
                        try:
                            job = acquire(owner, pid, row)
                        except Exception as error:
                            track["state"] = "error"
                            if unusable_source(error):
                                forget_source(track)
                        else:
                            self.backlog_running[key] = (original, track, job)
                            return True
                self._complete_backlog(key, track)
        finally:
            background_request.reset(token)
            with self.condition:
                self.inflight -= 1
                self.condition.notify_all()
        return True

    def begin_import(self,user,pid,revision,provider,url,download=True,name=None,append=False,actor=None):
        with self.lock:
            self._admit(user,pid)
            operation=self._operation(user,pid)
            result=operation.begin_import(user,pid,revision,provider,url,download,name,append,actor); self.thread=operation.thread
            return result
    def status(self,user,pid):
        with self.lock: return self._operation(user,pid).status(user,pid)

    def pause(self,user,pid):
        with self.lock:
            data=self.store.read(user,pid); data["auto_download_paused"]=True; self.store.save(user,data)
            result = self._operation(user,pid).pause(user,pid)
            with self.condition:
                self.condition.notify_all()
            return result

    def update(self,user,pid,**changes):
        with self.lock: self._operation(user,pid).update(user,pid,**changes)

    def work(self):
        with self.lock:
            active = [key for key, operation in self.operations.items() if operation.active is not None]
        result=[]
        for owner,pid in active:
            try:
                data=self.store.read(owner,pid,snapshot=True)
            except PlaylistError:
                continue
            status=data['preparation']
            processed=status.get('loaded',0) if status.get('phase')=='reading' else status.get('processed',0)
            result.append(dict(owner=owner,playlist_id=pid,title=data['name'],kind='playlist_'+('catalogue' if status['mode']=='match' else status['mode']),
                state='queued' if status.get('message','').startswith('Waiting') else status['state'],phase=status.get('message',''),processed=processed,total=status.get('total',0),
                remaining=max(0,status.get('total',0)-processed),current_title=status.get('title',''),
                files=deepcopy(status.get('active_downloads',[])),download_bytes=status.get('download_bytes',0),download_total_bytes=status.get('download_total_bytes')))
        return result

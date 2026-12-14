"""Run individual playlist preparation and import operations."""
import logging
import re
import threading
import time
from copy import deepcopy
from concurrent.futures import ThreadPoolExecutor, wait, FIRST_COMPLETED
from .playlists import PlaylistError, entry_identity
from ..library.review_confidence import pick_equivalent


RETRY_DELAYS = (3600, 6 * 3600, 24 * 3600, 72 * 3600)
log = logging.getLogger('music_web.playlist.playlist_preparation')


def recheck_equivalent_reviews(store, owner, data):
    """Bind eligible stored choices so the normal preparation queue can use them."""
    resolved = set()
    for index, track in enumerate(data['tracks']):
        if (track.get('state') != 'review' or track.get('source_id') or track.get('match')
                or track.get('job_id') or track.get('replacement_origins') or not track.get('candidates')):
            continue
        row = pick_equivalent(track, track['candidates'])
        if row is None:
            continue
        source = row.get('id')
        # The search stores canonical watch URLs. Bind only a URL that identifies the stored source.
        if (not isinstance(source, str) or not re.fullmatch(r'[A-Za-z0-9_-]{11}', source)
                or row.get('url') != 'https://www.youtube.com/watch?v=' + source):
            continue
        track.update(source_id=source, match=row, state='ready')
        track.pop('backlog_retry', None)
        resolved.add(index)
    if not resolved:
        return 0

    status = data.get('preparation', {})
    if status.get('playlist_revision') == data['revision']:
        first = status.get('start_index', 0)
        cursor = max(first, status.get('cursor', first + status.get('processed', 0)))
        completed = set(range(first, cursor)) | set(status.get('completed_after', []))
        rescued = resolved & completed
        if rescued:
            status['review'] = max(0, status.get('review', 0) - len(rescued))
            recent = status.get('recent', [])
            if status.get('mode') == 'download' and status.get('state') in ('paused', 'running', 'pausing'):
                # A reviewed entry completed before the pause still needs its download turn.
                cursor = min(cursor, min(rescued))
                completed -= rescued
                status.update(cursor=cursor, completed_after=sorted(i for i in completed if i >= cursor),
                              processed=len(completed), recent=[item for item in recent if item['index'] - 1 not in rescued])
            else:
                status['found'] = status.get('found', 0) + len(rescued)
                for item in recent:
                    if item['index'] - 1 in rescued:
                        item['state'] = 'ready'
    store.save(owner, data)
    for count in range(1, len(resolved) + 1):
        log.info('auto-resolved equivalent recording playlist=%s count=%d', data['id'][:8], count)
    return len(resolved)


def record_attempt(track, previous):
    track.pop("backlog_retry", None)
    if track["state"] in ("review", "error"):
        identity = entry_identity(track)
        retry = previous if previous and previous["entry"] == identity else {}
        failures = min(retry.get("failures", 0) + 1, len(RETRY_DELAYS))
        track["backlog_retry"] = {"entry": identity, "failures": failures,
                                  "at": time.time() + RETRY_DELAYS[failures - 1]}


class _PlaylistOperation:
    def __init__(self, store, lock, prepare, match=None, read=None, download_workers=1, finished=lambda: None):
        self.download_workers = max(1, min(3, download_workers))
        self.store, self.lock, self.prepare = store, lock, prepare
        self.match, self.read = match, read
        self.thread = None
        self.stop = threading.Event()
        self.active = None
        self.finished = finished

    def status(self, user, pid):
        with self.lock:
            data = self.store.read(user, pid)
            status = data.get("preparation") or {}
            if "state" not in status:
                # An appended import used to save an empty record; an app polling such a playlist got a 500 every 30 s (13 Dec 2026).
                status = {"state": "idle", "mode": "match", **status}
            if status["state"] in ("running", "pausing") and self.active != (user, pid):
                needs_read = status.get("phase") == "reading" or status.get("partial_import")
                status = {**status, "state": "paused", "message": "Server restarted. Import the playlist again." if needs_read else "Server restarted. Resume to continue."}
                if needs_read:
                    status.update(mode="import", phase="reading")
                data["preparation"] = status
                self.store.save(user, data)
            if status["state"] == "done" and self.active != (user, pid):
                start_index = status.get("start_index", 0) if status.get("playlist_revision") == data["revision"] else 0
                tracks = data["tracks"][start_index:]
                status = {**status, "total": len(tracks),
                          "processed": sum(t.get("state") in ("ready", "saved", "review", "error", "preparing") for t in tracks),
                          "found": sum(t.get("state") in ("ready", "saved") for t in tracks),
                          "saved": sum(t.get("state") == "saved" for t in tracks),
                          "review": sum(t.get("state") == "review" for t in tracks),
                          "failed": sum(t.get("state") == "error" for t in tracks)}
                status["recent"] = [{"index": start_index + i + 1, "title": t["title"], "artist": t["artist"], "state": t["state"]}
                                    for i, t in list(enumerate(tracks))[-8:]]
            return deepcopy(status)

    def _claim(self, user, pid):
        if self.active:
            raise ValueError("Another playlist operation is running. Wait for it to finish.")
        self.active = (user, pid)
        self.stop.clear()

    @staticmethod
    def _status(mode, total=0):
        return {"state": "running", "mode": mode, "phase": "reading" if mode == "import" else "matching" if mode == "match" else "download",
                "total": total, "processed": 0, "cursor": 0, "completed_after": [], "active_searches": 0,
                "download_after_matching": False,
                "found": 0, "saved": 0, "review": 0, "failed": 0,
                "index": 0, "title": "", "message": "Reading playlist" if mode == "import" else "Starting", "recent": []}

    def begin_import(self, user, pid, revision, provider, url, download=True, name=None, append=False, actor=None):
        with self.lock:
            data = self.store.read(user, pid)
            previous = data.get("preparation", {})
            same = previous.get("import_url") == url and previous.get("provider") == provider
            partial = same and previous.get("partial_import") and previous.get("state") in ("paused", "error")
            if (data["tracks"] and not append and not partial) or type(revision) is not int or revision != data["revision"]:
                raise ValueError("Refresh this playlist before adding songs." if append else "Import into an empty, unchanged playlist.")
            # A new import downloads its matched songs straight away; re-importing keeps a
            # download the owner paused or cancelled.
            queued_download = download is not False and (append or (same and previous.get("download_after_matching") is True) or (
                not data.get("auto_download_paused") and (not same or previous.get("state") not in ("paused", "error"))))
            if download is False: data["auto_download_paused"] = True
            elif append: data["auto_download_paused"] = False
            self._claim(user, pid)
            data["preparation"] = {**self._status("import"), "provider": provider, "import_url": url,
                                   "download_after_matching": queued_download, "append": append, "actor": actor or user}
            if partial:
                data["preparation"].update(partial_import=True, start_index=previous.get("start_index", 0),
                                           source_revision=previous.get("source_revision"))
            # A name typed in Create playlist wins over the source's name.
            imported_name = name or (previous.get("name") if same else None) or (data["name"] if partial else None)
            if imported_name: data["preparation"]["name"] = imported_name
            try:
                self.store.save(user, data)
                self.thread = threading.Thread(target=self._import, args=(user, pid, provider, url), daemon=True)
                self.thread.start()
            except Exception:
                self.active = None
                raise
            return deepcopy(data["preparation"])

    def start(self, user, pid, mode="download", actor=None):
        if mode not in ("download", "match"):
            raise ValueError("Choose matching or downloading.")
        with self.lock:
            data = self.store.read(user, pid)
            if self.active == (user, pid):
                if mode == "download" and data["preparation"].get("mode") != "download":
                    data["preparation"]["download_after_matching"] = True
                    if actor:
                        data['preparation']['actor'] = actor
                    if data["preparation"]["state"] == "done":
                        data["preparation"].update(state="running", message="Starting server downloads")
                    self.store.save(user, data)
                return self.status(user, pid)
            if not data["tracks"]: raise ValueError("Import songs first.")
            # A direct resume request after restart must not rely on a preceding status poll.
            previous = self.status(user, pid)
            queued_download = previous.get("download_after_matching") is True
            if mode == "download" and previous.get("state") == "paused" and previous.get("mode") in ("import", "match"):
                mode = "match"
                queued_download = True
            self._claim(user, pid)
            resume = (previous.get("state") == "paused" and previous.get("phase") != "reading"
                      and previous.get("playlist_revision") == data["revision"]
                      and (previous.get("mode") == mode or mode == "match" and previous.get("mode") == "import"))
            start_index = previous.get("cursor", previous.get("processed", 0)) if resume else 0
            data["preparation"] = ({**previous, "state": "running", "mode": mode, "message": "Resuming"}
                                   if resume else self._status(mode, len(data["tracks"])))
            data["preparation"]["playlist_revision"] = data["revision"]
            data['preparation']['actor'] = actor or previous.get('actor') or user
            if (previous.get("append") and previous.get("playlist_revision") == data["revision"]
                    and (previous.get("state") == "paused" or mode == "download" and previous.get("mode") in ("import", "match"))):
                first_index = previous.get("start_index", 0)
                data["preparation"].update(append=True, start_index=first_index, total=len(data["tracks"]) - first_index)
            data["preparation"]["download_after_matching"] = queued_download if mode != "download" else False
            if mode == "download" and previous.get("state") == "done" and previous.get("mode") in ("import", "match"):
                data["preparation"]["matched_only"] = True
            try:
                self.store.save(user, data)
                self.thread = threading.Thread(target=self._run, args=(user, pid, mode, start_index), daemon=True)
                self.thread.start()
            except Exception:
                self.active = None
                raise
            return deepcopy(data["preparation"])

    def pause(self, user, pid):
        with self.lock:
            self.store.read(user, pid)
            if self.active == (user, pid):
                self.stop.set()
                self.update(user, pid, state="pausing", message="Pausing after current searches" if self.store.read(user, pid)["preparation"].get("mode") != "download" else "Pausing after the current song")
            return self.status(user, pid)

    def update(self, user, pid, **changes):
        with self.lock:
            data = self.store.read(user, pid)
            data["preparation"].update(changes)
            self.store.save(user, data)

    def _import(self, user, pid, provider, url):
        delegated = False
        reader_done = threading.Event()
        reader_problem = []
        processing = None
        try:
            def publish_page(name, revision, batch):
                nonlocal processing, delegated
                with self.lock:
                    if self.stop.is_set() or reader_done.is_set():
                        raise InterruptedError()
                    data = self.store.read(user, pid)
                    status = data["preparation"]
                    if status.get("source_revision") not in (None, revision):
                        raise PlaylistError("Spotify changed this playlist while reading it. Import the new version separately.")
                    append = status["append"]
                    first_index = status.get("start_index", len(data["tracks"]) if append else 0)
                    direct_download = status["download_after_matching"] if processing is None else status["mode"] == "download"
                    mode = "download" if direct_download else "import"
                    status.update(partial_import=True, source_revision=revision, start_index=first_index,
                                  mode=mode, phase="download" if direct_download else "matching")
                    if append:
                        data = self.store.import_playlist(user, {"id": pid, "tracks": batch, "preparation": status},
                                                          append=True, actor=status["actor"])
                        status = data["preparation"]
                    else:
                        data.update(name=status.get("name") or name, url=url)
                        seen = {track["spotify_uri"] for track in data["tracks"]}
                        for track in batch:
                            if track["spotify_uri"] in seen: continue
                            seen.add(track["spotify_uri"])
                            data["tracks"].append({**track, "added_by": status["actor"]})
                        data["revision"] += 1
                    status.update(playlist_revision=data["revision"], total=len(data["tracks"]) - first_index)
                    self.store.save(user, data)
                    if processing is None:
                        worker = threading.Thread(target=self._run, args=(user, pid, mode, first_index),
                                                  kwargs={"reader_done": reader_done, "reader_problem": reader_problem},
                                                  daemon=True)
                        worker.start()
                        processing, delegated = worker, True

            def progress(loaded, total):
                if self.stop.is_set(): raise InterruptedError()
                if processing is None:
                    self.update(user, pid, loaded=loaded, total=total, message=f"Read {loaded} of {total} {'releases' if provider == 'spotify' and '/artist/' in url else 'songs'}")
            if provider == "spotify" and "/playlist/" in url:
                progress.publish_page = publish_page
            imported = self.read(provider, url, progress)
            if self.stop.is_set(): raise InterruptedError()
            if processing is not None:
                with self.lock:
                    if reader_done.is_set(): return
                    data = self.store.read(user, pid)
                    if not data["preparation"]["append"]:
                        data["source"] = imported.get("source")
                    data["preparation"]["partial_import"] = False
                    self.store.save(user, data)
                return
            with self.lock:
                original = self.store.read(user, pid)
                append = original["preparation"].get("append", False)
                start_index = len(original["tracks"]) if append else 0
                imported["id"] = pid
                if original["preparation"].get("name"): imported["name"] = original["preparation"]["name"]
                imported["preparation"] = {**original["preparation"], "phase": "matching", "total": len(imported["tracks"]), "playlist_revision": original["revision"] + 1}
                imported = self.store.import_playlist(user, imported, append=append, actor=original["preparation"].get("actor"))
                imported["preparation"].update(total=len(imported["tracks"]) - start_index, start_index=start_index)
                self.store.save(user, imported)
            delegated = True
            self._run(user, pid, "import")
        except InterruptedError:
            if processing is None:
                self.update(user, pid, state="paused", message="Reading paused. Import the playlist again to continue.")
        except PlaylistError as error:
            if processing is None: self.update(user, pid, state="error", message=str(error))
            else: reader_problem.append(str(error))
        except Exception:
            message = ("Radio is unavailable right now. Try another artist or choose songs from your library."
                       if provider == 'radio' else "Could not read the public playlist. Check its link and try again.")
            if processing is None: self.update(user, pid, state="error", message=message)
            else: reader_problem.append(message)
        finally:
            if processing is not None:
                reader_done.set()
                processing.join()
            if not delegated:
                with self.lock:
                    if self.active == (user, pid):
                        self.active = None
                        self.finished()

    def _run(self, user, pid, mode, start_index=0, *, reader_done=None, reader_problem=None):
        phase_succeeded = False
        try:
            with self.lock:
                data = self.store.read(user, pid)
                recheck_equivalent_reviews(self.store, user, data)
                tracks = deepcopy(data["tracks"])
                prior = data["preparation"]
            first_index = prior.get("start_index", 0)
            start_index = max(prior.get("cursor", start_index), first_index)
            found, saved, review, failed = (prior.get(k, 0) for k in ("found", "saved", "review", "failed"))
            recent = deepcopy(prior.get("recent", []))
            cursor = start_index
            completed_after = {i for i in prior.get("completed_after", []) if type(i) is int and cursor <= i < len(tracks)}
            next_index = cursor
            workers = self.download_workers if mode == "download" else 3
            file_progress = {}

            def process(index, track):
                if reader_done is not None and track.get("state") == "saved":
                    return track
                if prior.get("automatic") and ((mode == "download" and track.get("state") not in ("ready","saved")) or (mode != "download" and track.get("state") in ("review","error"))):
                    return track
                def progress(message, **fields):
                    with self.lock:
                        if mode == "download":
                            current = file_progress.setdefault(index, {"index": index + 1, "title": track["title"]})
                            current.update(message=message, **fields)
                            visible = [dict(row) for _, row in sorted(file_progress.items())
                                       if row.get("file_phase") not in ("saved", "error")]
                            self.update(user, pid, active_downloads=visible, **(visible[0] if visible else current))
                        else:
                            self.update(user, pid, index=index + 1, title=track["title"], message=message, **fields)
                progress("Preparing recording" if mode == "download" else "Finding recording",
                         file_phase="queued" if mode == "download" else "matching",
                         download_bytes=0, download_total_bytes=None, file_size_bytes=None)
                try:
                    if mode == "download" and prior.get("matched_only") and not track.get("source_id") and not track.get("match"):
                        track["state"] = "error" if track.get("state") == "error" else "review"
                        progress("Choose a recording", file_phase="error")
                        return track
                    callback = self.prepare if mode == "download" else self.match
                    actor = (prior.get('actor') or user) if mode == 'download' else user
                    result = callback(actor, track, progress)
                    if result is None:
                        track["state"] = "review"
                        if mode == "download": progress("Choose a recording", file_phase="error")
                    else:
                        track.update(source_id=result["id"], match=result,
                                     state="saved" if result.get("saved") else "ready")
                        if mode == "download" and result.get("saved"):
                            progress("Ready on server", file_phase="saved", file_size_bytes=result.get("download_size"))
                except InterruptedError:
                    return None
                except Exception:
                    track["state"] = "error"
                    if mode == "download": progress("Recording preparation failed", file_phase="error")
                record_attempt(track, track.get("backlog_retry"))
                return track

            with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="playlist-match" if workers > 1 else "playlist-save") as pool:
                pending = {}
                exhausted = False
                while pending or not exhausted:
                    while len(pending) < workers and not self.stop.is_set() and not exhausted:
                        if reader_done is not None and next_index == len(tracks):
                            with self.lock:
                                tracks.extend(deepcopy(self.store.read(user, pid)["tracks"][next_index:]))
                                if next_index == len(tracks) and not reader_done.is_set():
                                    break
                        if next_index >= len(tracks):
                            exhausted = True
                            break
                        index = next_index
                        next_index += 1
                        if index < cursor or index in completed_after: continue
                        with self.lock:
                            if self.stop.is_set(): break
                            pending[pool.submit(process, index, tracks[index])] = index
                    self.update(user, pid, active_searches=len(pending) if mode != "download" else 0)
                    if not pending:
                        if reader_done is not None and not exhausted and not self.stop.is_set():
                            reader_done.wait(.25)
                            continue
                        break
                    finished, _ = wait(pending, return_when=FIRST_COMPLETED)
                    for future in sorted(finished, key=lambda item: pending[item]):
                        index = pending.pop(future)
                        track = future.result()
                        if track is None: continue
                        found += int(track["state"] in ("ready", "saved"))
                        saved += int(track["state"] == "saved")
                        review += int(track["state"] == "review")
                        failed += int(track["state"] == "error")
                        completed_after.add(index)
                        while cursor in completed_after:
                            completed_after.remove(cursor)
                            cursor += 1
                        recent.append({"index": index + 1, "title": track["title"], "artist": track["artist"], "state": track["state"]})
                        recent = recent[-8:]
                        with self.lock:
                            data = self.store.read(user, pid)
                            data["tracks"][index] = track
                            # Save each finished search immediately; the cursor only crosses contiguous results.
                            data["preparation"].update(processed=cursor - first_index + len(completed_after), cursor=cursor,
                                completed_after=sorted(completed_after), found=found, saved=saved, review=review,
                                failed=failed, recent=recent, active_searches=len(pending) if mode != "download" else 0)
                            self.store.save(user, data)
            phase_succeeded = not self.stop.is_set() and not reader_problem
            with self.lock:
                incomplete = reader_done is not None and self.store.read(user, pid)["preparation"].get("partial_import")
            if reader_problem or (incomplete and self.stop.is_set()):
                self.update(user, pid, state="paused" if self.stop.is_set() else "error", active_searches=0,
                            mode="import", phase="reading", message="Import the same link to continue. Songs already added stay in the playlist.")
            else:
                self.update(user, pid, state="paused" if self.stop.is_set() else "done", active_searches=0,
                            message="Paused" if self.stop.is_set() else "Downloads finished" if mode == "download" else "Matching finished")
        except Exception:
            self.update(user, pid, state="paused", active_searches=0, message="Operation stopped. Resume to retry.")
        finally:
            if reader_done is not None: reader_done.set()
            download_next = False
            with self.lock:
                if self.active == (user, pid):
                    data = self.store.read(user, pid)
                    if (phase_succeeded and mode != "download" and not self.stop.is_set()
                            and data["preparation"].get("download_after_matching") is True):
                        data["preparation"] = {**self._status("download", len(data["tracks"]) - data["preparation"].get("start_index",0)),
                                               "automatic": data["preparation"].get("automatic",False),
                                               "actor": data["preparation"].get("actor", user),
                                               "append": data["preparation"].get("append",False),
                                               "start_index": data["preparation"].get("start_index",0),
                                               "playlist_revision": data["revision"], "matched_only": True}
                        self.store.save(user, data)
                        download_next = True
                    else:
                        if self.stop.is_set() and data["preparation"].get("state") in ("running", "pausing", "done"):
                            data["preparation"].update(state="paused", active_searches=0, message="Paused")
                            self.store.save(user, data)
                        self.active = None
                        self.finished()
            if download_next:
                self._run(user, pid, "download")

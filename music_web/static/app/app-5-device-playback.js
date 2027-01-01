function updateNext() {
  const track = queue[0], job = preparedJob(track);
  $("next-title").textContent = track?.title || ($("autoplay").checked ? "No song queued" : "Autoplay is off");
  $("next-artist").textContent = track?.channel || track?.artist || "";
  if ($("next-cover").dataset.source !== (sourceKey(track) || "")) {
    $("next-cover").dataset.source = sourceKey(track) || "";
    $("next-cover").replaceChildren(cover(track));
  }
  notice("next-readiness", !track ? "" : failedPreparation(job) ? "Preparation failed" : job?.media_url ? "Ready to play" : "Preparing audio", {quiet:true});
  $("bar-next").textContent = track ? "Up next: " + track.title : "Up next: " + ($("autoplay").checked ? "No song queued" : "Autoplay off");
}
document.addEventListener("visibilitychange", () => {
  scheduleJobs();
  prepare();
  if (!document.hidden && libraryDeferred) loadLibrary();
});
navigator.connection?.addEventListener?.("change", prepare);
window.addEventListener("online", prepare);
window.addEventListener("offline", prepare);

function closeProfile(restore=false) {
  $("profile-menu").hidden = true;
  $("profile-toggle").setAttribute("aria-expanded", "false");
  if (restore) $("profile-toggle").focus();
}
$("profile-toggle").addEventListener("click", event => {
  const open = $("profile-menu").hidden;
  $("profile-menu").hidden = !open;
  $("profile-toggle").setAttribute("aria-expanded", String(open));
  if (open && event.detail === 0) $("nav-settings").focus({preventScroll:true});
});
$("nav-settings").addEventListener("click", () => { closeProfile(); $("view-title").focus(); });
document.addEventListener("keydown", e => { if(e.key === "Escape" && !$("profile-menu").hidden) { e.preventDefault(); closeProfile(true); } });
document.addEventListener("click", e => { if(!$("profile-menu").contains(e.target) && !$("profile-toggle").contains(e.target)) closeProfile(); });

async function moreSearch() {
  if (searchLoading || searchOffset === null) return;
  searchLoading = true;
  const version = searchVersion;
  $("load-more-search").setAttribute("aria-disabled", "true");
  try {
    const {results, next_offset} = await api("/api/search", {method:"POST", json:{query:searchQuery, offset:searchOffset, include_long:$("include-long-mixes").checked}});
    if (version !== searchVersion) return;
    const fresh = appendSearchResults(results);
    if (playbackSearchQuery === searchQuery && currentTrack) { queue.push(...fresh.filter(t => !heard.has(sourceKey(t)) && !queue.some(q => sourceKey(q) === sourceKey(t)))); renderQueue(); }
    searchOffset = next_offset ?? null;
    if (searchOffset === null && document.activeElement === $("load-more-search")) $("results").lastElementChild?.querySelector("button")?.focus();
    $("load-more-search").hidden = searchOffset === null;
    notice("search-status", visibleResults.length + " songs", {quiet:true});
    requestAnimationFrame(() => {
      if (version === searchVersion && document.body.dataset.view === "search" && searchOffset !== null && $("load-more-search").getBoundingClientRect().top < $("content").getBoundingClientRect().bottom + 100) moreSearch();
    });
  } catch (error) {
    if (version === searchVersion) notice("search-status", error.message, {level:"error",
      fallback:"#view-title", action:{label:"Retry loading more songs", run:moreSearch}});
  }
  finally { searchLoading = false; $("load-more-search").removeAttribute("aria-disabled"); }
}
$("load-more-search").addEventListener("click", moreSearch);
if ("IntersectionObserver" in window) new IntersectionObserver(entries => {
  if (entries.some(e => e.isIntersecting) && document.body.dataset.view === "search") moreSearch();
}, {root:$("content"), rootMargin:"100px"}).observe($("load-more-search"));

// Size ten desktop search rows to the actual scroll viewport; mobile keeps touch-sized rows.
new ResizeObserver(([entry]) => {
  $("pick").style.setProperty("--search-row-height", Math.max(56, entry.contentRect.height / 10) + "px");
}).observe($("content"));

// Count actual playback progression; seeking forward does not count as listening.
for (const deck of decks) deck.addEventListener("timeupdate", () => {
  if (deck !== decks[deckIndex] || !currentTrack) return;
  const source=sourceKey(currentTrack), time=deck.currentTime;
  if (listeningSample.source !== source) listeningSample={source,time,seconds:0,saved:false};
  const delta=time-listeningSample.time; listeningSample.time=time;
  if (!deck.paused && !deck.seeking && delta>0 && delta<2) listeningSample.seconds+=delta;
  const threshold=Math.min(30,(currentTrack.duration || 300)*.8);
  if (!listeningSample.saved && listeningSample.seconds>=threshold) {listeningHistory.record(currentTrack,"played");listeningSample.saved=true;}
});
$("clear-history").addEventListener("click", () => {
  listeningHistory.clear(); heard.clear(); skipped=[]; recommendationSeed="";
  listeningSample={source:sourceKey(currentTrack),time:decks[deckIndex].currentTime,seconds:0,saved:false};
  history=[]; renderQueueTimeline();
  capturePlaybackQueue();
  queuePlaybackCheckIn();
  toast("Listening history cleared.");
});

// Device ownership and queue snapshots travel with the existing playback heartbeat.
const recordingId = /^(?:[A-Za-z0-9_-]{11}|local-[0-9a-f]{16})$/;
const deviceKey = "music:playback-device:" + document.body.dataset.user;
let deviceId, sequence = 0, queueRev = 0;
try {
  const saved = JSON.parse(sessionStorage.getItem(deviceKey));
  if (/^[a-f0-9]{32}$/.test(saved?.id)) {
    deviceId = saved.id;
    sequence = saved.sequence || 0;
    queueRev = saved.queueRev || 0;
  }
} catch { /* A storage-disabled tab can still check in. */ }
const newDeviceId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
deviceId ||= newDeviceId();
const ua = navigator.userAgent;
const [deviceKind, deviceName] = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? ["ipad", "iPad"]
  : /iPhone|iPod/.test(ua) ? ["iphone", "iPhone"]
  : /Android/.test(ua) ? ["android", "Android browser"]
  : /Windows/.test(ua) ? ["windows", "Windows browser"]
  : /Macintosh/.test(ua) ? ["mac", "Mac browser"] : ["other", "Web browser"];
const onlineSeconds = 15;
// What other devices may change here. A phone keeps its own volume buttons, as in the app.
const takesVolume = !["android", "iphone", "ipad"].includes(deviceKind);
const accepts = [...(takesVolume ? ["volume"] : []), "shuffle", "repeat", "stop"];
// Stopped from another device: the song and its queue stay here, and nothing counts as playing until it plays again.
let stoppedRemotely = false;
let playbackEpoch = 0, sentQueueRev = 0, sentQueueIds = null, queueSnapshot = null;
let compactQueue = true, lastCheckIn = 0, lastReportedPlaying = false, reportHandoffResult = false, heartbeatTimer;
let checkingIn = false, checkInQueued = false, localPlayPending = null, localPlay = null, stalled = false;
let deviceReady = false, deviceRegistered = false, ownsPlayback = false, remoteOwner = null;
const handledCommands = new Set(), pendingAcks = new Set();

function rememberPlaybackCommand(id) {
  handledCommands.add(id);
  if (handledCommands.size > 64) handledCommands.delete(handledCommands.values().next().value);
}
function queuePlaybackCheckIn() {
  if (deviceReady) {
    if (document.hidden && idleHere() && !handoff && !pendingAcks.size && !lastReportedPlaying && !reportHandoffResult) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
      return;
    }
    heartbeatTimer ??= setInterval(() => {
      queuePlaybackCheckIn();
      refreshRemotePlayback();
    }, 5000);
  }
  if (checkInQueued) return;
  checkInQueued = true;
  queueMicrotask(checkIn);
}
function markPlaybackStarted() {
  stoppedRemotely = false;
  if (localPlayPending !== null) localPlay = localPlayPending;
  localPlayPending = null;
  queuePlaybackCheckIn();
}
function capturePlaybackQueue(stage = null) {
  const currentId = stage ? sourceKey(stage.track) : stoppedRemotely ? "" : sourceKey(currentTrack);
  const upcomingTracks = stage ? stage.queue : queue;
  const previousTracks = stage ? stage.history : history;
  const after = [], before = [];
  if (!recordingId.test(currentId)) {
    if (!queueSnapshot?.track_ids.length) return;
    queueSnapshot = {track_ids:[], index:-1};
  } else {
    for (const track of upcomingTracks) {
      const id = sourceKey(track);
      if (recordingId.test(id)) after.push(id);
      if (after.length === 999) break;
    }
    for (let i = previousTracks.length - 1; i >= 0 && before.length + after.length < 999; i--) {
      const id = sourceKey(previousTracks[i]);
      if (recordingId.test(id)) before.push(id);
    }
    const ids = [...before.reverse(), currentId, ...after], previous = queueSnapshot?.track_ids;
    const shuffle = stage ? stage.shuffle : $("queue-mode").value === "shuffle";
    const autoplay = stage ? stage.autoplay : $("autoplay").checked;
    const repeat = stage ? stage.repeatMode : repeatMode;
    const same = previous?.length === ids.length && ids.every((id, i) => id === previous[i]) &&
      queueSnapshot.shuffle === shuffle && queueSnapshot.autoplay === autoplay && queueSnapshot.repeat_mode === repeat;
    if (same && queueSnapshot.index === before.length) return;
    queueSnapshot = {track_ids:same ? previous : ids, index:before.length, shuffle, repeat_mode:repeat, autoplay};
  }
  ++queueRev;
}
function playbackSnapshot() {
  const stage = handoff?.stage, player = stage?.player || decks[deckIndex];
  const recording = stage ? (stage.loaded && stage.positioned && !player.seeking && player.readyState >= 2 ? stage.track : null) : stoppedRemotely ? null : currentTrack;
  const currentId = sourceKey(recording);
  const status = player.paused || player.ended ? "paused"
    : (!stage && stalled) || player.seeking || player.readyState < 3 ? "buffering" : "playing";
  const total = (stage ? stage.job : currentJob)?.playback?.duration || recording?.duration || player.duration;
  const clean = (value, limit) => String(value || "").replace(/[\x00-\x1f]/g, " ").slice(0, limit);
  const track = recordingId.test(currentId) ? {
    id:currentId, title:clean(recording.title, 500), channel:clean(recording.channel || recording.artist, 300)
  } : null;
  return {
    device_id:deviceId, playing:status !== "paused", track,
    position:track ? Math.min(86400, Math.max(0, player.currentTime)) : null,
    device_info:{
      name:deviceName, kind:deviceKind, sequence:++sequence, epoch:localPlay ?? playbackEpoch,
      local_play:!handoff && localPlay !== null && status !== "paused", status, queue_rev:queueRev, accepts,
      ...(takesVolume ? {volume:Number($("volume").value)} : {}),
      ...(Number.isFinite(total) && total > 0 ? {duration:Math.min(86400, total)} : {}),
      ...(queueSnapshot && queueRev !== sentQueueRev ? {queue:compactQueue && sentQueueIds === queueSnapshot.track_ids
        ? {index:queueSnapshot.index} : queueSnapshot} : {}),
      ...(pendingAcks.size ? {acks:[...pendingAcks]} : {})
    }
  };
}
async function checkIn() {
  if (!deviceReady || checkingIn || !checkInQueued) return;
  checkInQueued = false;
  checkingIn = true;
  if (Date.now() - lastCheckIn > onlineSeconds * 1000) { sentQueueRev = 0; sentQueueIds = null; }
  const stage = handoff?.stage;
  capturePlaybackQueue(stage?.acknowledged ? stage : null);
  const snapshot = queueSnapshot, json = playbackSnapshot(), info = json.device_info;
  const reportingResult = reportHandoffResult;
  reportHandoffResult = false;
  localPlay = null;
  try { sessionStorage.setItem(deviceKey, JSON.stringify({id:deviceId, sequence, queueRev})); } catch {}
  try {
    const {epoch, command, controls} = await api("/api/playback/activity", {method:"POST", json, timeout:8000});
    lastCheckIn = Date.now();
    lastReportedPlaying = json.playing;
    if (!deviceRegistered) {
      deviceRegistered = true;
      renderRemotePlayback();
    }
    const restarted = Number.isSafeInteger(epoch) && epoch < playbackEpoch;
    if (Number.isSafeInteger(epoch)) playbackEpoch = epoch;
    if (info.queue) { sentQueueRev = info.queue_rev; sentQueueIds = snapshot.track_ids; }
    if (restarted) { sentQueueRev = 0; sentQueueIds = null; ownsPlayback = false; checkInQueued = true; }
    if (!handoff && info.local_play && Number.isSafeInteger(epoch) && epoch > info.epoch && !command) {
      ownsPlayback = true;
      remoteOwner = null;
    } else if (!handoff && (command?.action === "pause" || (Number.isSafeInteger(epoch) && epoch > info.epoch && !command))) {
      ownsPlayback = false;
    }
    for (const id of info.acks || []) pendingAcks.delete(id);
    if (command?.action === "pause" && !handoff) {
      const retained = command.id && !command.id.startsWith("active-");
      if (!retained || !handledCommands.has(command.id)) {
        applyPlaybackPause(command);
        if (retained) rememberPlaybackCommand(command.id);
      }
      if (retained) pendingAcks.add(command.id);
      checkInQueued = true;
    } else if (command?.action === "play" && command.id && command.resume && !handledCommands.has(command.id)) {
      // Check-ins continue while the handoff loads, so reserve the ID before starting it.
      rememberPlaybackCommand(command.id);
      applyPlaybackCommand(command);
    }
    for (const control of controls || []) {
      await applyPlaybackControl(control);
      checkInQueued = true;
    }
  } catch (error) {
    if (reportingResult) reportHandoffResult = true;
    if (info.queue && !info.queue.track_ids && error.status === 400) {
      compactQueue = false;
      checkInQueued = true;
    }
    if (info.local_play && localPlay === null && wantPlayback) localPlay = info.epoch;
  }
  finally {
    checkingIn = false;
    if (checkInQueued) queueMicrotask(checkIn);
  }
}

function pauseDevicePlayback() {
  // Invalidate a pending selection, job poll or crossfade before acknowledging.
  ++requestVersion;
  ++blendVersion; blending = false; plan = null; planKey = "";
  localPlay = localPlayPending = null;
  wantPlayback = false;
  ++pauseVersion;
  for (const deck of decks) deck.pause();
  prepare();
  gains.forEach((gain, i) => {
    gain.gain.cancelScheduledValues(audioContext.currentTime);
    gain.gain.value = i === deckIndex ? 1 : 0;
  });
}

async function applyPlaybackControl({action, position, value}) {
  if (action === "play") playHere(false);
  else if (action === "pause") pauseDevicePlayback();
  else if (action === "next") await advance(true, false);
  else if (action === "previous") previousTrack(false);
  else if (action === "seek" && Number.isFinite(position)) {
    startPosition = Math.max(0, position);
    startPlayback(decks[deckIndex]);
  } else if (action === "volume" && takesVolume) {
    $("volume").value = value;
    for (const type of ["input", "change"]) $("volume").dispatchEvent(new Event(type));
  } else if (action === "shuffle" && value !== ($("queue-mode").value === "shuffle")) $("shuffle-toggle").click();
  else if (action === "repeat") { repeatMode = value; prepare(); }
  else if (action === "stop") { pauseDevicePlayback(); stoppedRemotely = true; }
}
for (const id of ["volume", "queue-mode"]) $(id).addEventListener("change", queuePlaybackCheckIn);

function applyPlaybackPause(command) {
  ++outputRevision;
  remoteOwner = command.epoch === playbackEpoch ? command.device_id || null : null;
  pauseDevicePlayback();
  if (remoteDevice?.id !== remoteOwner && command.track && remoteOwner) {
    remoteDevice = {...onlineDevices.find(device => device.id === remoteOwner), id:remoteOwner,
      name:command.from_name, track:command.track, position:command.position, duration:command.duration,
      status:command.status, age:0, receivedAt:performance.now()};
    renderRemotePlayback();
  }
  refreshRemotePlayback();
}

async function applyPlaybackCommand(command) {
  if (handoff && (handoff.target !== deviceId || (handoff.id && handoff.id !== command.id)))
    finishHandoff(handoff, false);
  const pending = handoff || beginHandoff(deviceId);
  watchHandoff(pending, command.id);
  if (blending) return;
  const stage = pending.stage = {player:decks[1 - deckIndex], command, action:command.playing ? beginPlayback() : null};
  prepare();
  const {track_ids:ids, index, position, shuffle, repeat_mode, autoplay} = command.resume;
  const source = remoteDevice?.track;
  try {
    if (!Array.isArray(ids) || !Number.isInteger(index) || !recordingId.test(ids[index]) || !Number.isFinite(position)) throw new Error();
    const available = new Map([...visibleResults, ...pool].map(track => [sourceKey(track), track]));
    if (!available.get(ids[index])?.download_url || ids.some(id => id.startsWith("local-") && !available.has(id))) {
      const {results = []} = await api("/api/library").catch(() => ({}));
      if (pending !== handoff) return;
      for (const track of results) available.set(sourceKey(track), track);
    }
    const tracks = ids.slice(0, 1000).map((id, i) => {
      if (!recordingId.test(id)) return null;
      const track = available.get(id) || (!id.startsWith("local-") && {
        id, url:"https://www.youtube.com/watch?v=" + id, title:source?.id === id ? source.title : id,
        channel:source?.id === id ? source.channel : ""
      });
      return track ? {...track, playlistEntry:command.id + ":" + i, handoffEntry:true} : null;
    });
    if (!tracks[index] || tracks.some(track => !track)) throw new Error();
    stage.track = tracks[index];
    stage.history = tracks.slice(0, index);
    stage.queue = tracks.slice(index + 1);
    stage.shuffle = shuffle === true;
    stage.repeatMode = ["all", "one"].includes(repeat_mode) ? repeat_mode : "off";
    stage.autoplay = autoplay !== false;
    stage.job = stage.track.download_url ? {source_id:ids[index], media_url:stage.track.download_url} :
      (await api("/api/jobs", {method:"POST", json:{...stage.track, allow_new:true, play_action:stage.action?.id}})).job;
    if (pending !== handoff) return;
    loadHandoffMedia(stage);
    scheduleJobs();
  } catch { /* The source keeps playback if this target cannot confirm. */ }
}

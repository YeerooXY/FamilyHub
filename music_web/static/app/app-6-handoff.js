function loadHandoffMedia(stage) {
  const player = stage.player;
  const failed = stage.loaded && player.dataset.failed === "true";
  if (stage.loaded && !failed || stage.acknowledged) return;
  if (failed) playbackStage(stage.action, "stream_failed");
  const primary = !failed && stage.job?.media_url;
  const url = primary || stage.job?.fallback_url;
  if (!url || failed && url === stage.url) return;
  if (failed && stage.action) {
    stage.action.fallback = true;
    playbackStage(stage.action, "fallback");
  }
  stage.loaded = true;
  stage.url = url;
  stage.started = stage.playing = stage.positioned = false;
  player.pause();
  player.playbackRate = 1;
  configureAudio(player, stage.job);
  if (stage.track.download_url || !primary) {
    discardMedia(player);
    player.dataset.mediaUrl = url;
    const mediaUrl = new URL(url, location.origin);
    if (stage.action && mediaUrl.origin === location.origin) mediaUrl.searchParams.set("play_action", stage.action.id);
    player.src = mediaUrl.href;
    player.load();
  } else attach(player, url);
  updateHandoffMedia(stage);
}
function updateHandoffMedia(stage) {
  const {player, command} = stage;
  if (!stage.loaded || player.error || player.readyState < 1 || player.dataset.mediaUrl !== stage.url) return;
  playbackStage(stage.action, stage.action?.fallback ? "fallback_ready" : "ready");
  if (!stage.positioned) {
    stage.positioned = true;
    player.dataset.cued = "true";
    player.currentTime = command.resume.position;
  }
  if (command.playing && !stage.started) {
    stage.started = true;
    player.play().then(() => {
      if (stage !== handoff?.stage) return;
      stage.playing = true;
      playbackStage(stage.action, stage.action?.fallback ? "fallback_playing" : "playing");
      updateHandoffMedia(stage);
    }).catch(() => {});
  }
  if (!stage.acknowledged && !player.seeking && player.readyState >= (command.playing ? 3 : 2) &&
      (!player.paused && !player.ended) === command.playing && Math.abs(player.currentTime - command.resume.position) <= 5 &&
      (!command.playing || (stage.playing && (!audioContext || audioContext.state === "running")))) {
    stage.acknowledged = true;
    pendingAcks.add(command.id);
    queuePlaybackCheckIn();
  }
}

for (const player of decks) for (const event of ["loadedmetadata", "loadeddata", "canplay", "play", "playing", "waiting", "stalled", "pause", "seeked", "durationchange", "ended", "error"]) {
  player.addEventListener(event, () => {
    if (handoff?.stage?.player === player) { updateHandoffMedia(handoff.stage); return; }
    if (player !== decks[deckIndex]) return;
    if (event === "play") markPlaybackStarted();
    if (event === "waiting" || (event === "stalled" && player.readyState < 3)) stalled = true;
    if (["playing", "pause", "ended"].includes(event)) stalled = false;
    if (!handoff && !player.paused && !player.ended) clearRemotePlayback();
    queuePlaybackCheckIn();
  });
}

const remoteBar = $("remote-playback"), remoteProgress = $("remote-progress");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let onlineDevices = [];
let remoteDevice = null, remoteExpiry, remoteProgressTimer, readingDevices = false;
let outputRevision = 0;
const idleHere = () => decks[deckIndex].paused || decks[deckIndex].ended;
const remoteAge = () => remoteDevice.age + (performance.now() - remoteDevice.receivedAt) / 1000;

function clearRemotePlayback() {
  remoteDevice = null;
  renderRemotePlayback();
}
function showHandoffMessage(message, level = "info") {
  if (handoff) { message = "Connecting..."; level = "info"; }
  const inConnect = $("connect-panel").open;
  notice("handoff-message", inConnect ? "" : message, {level});
  if (inConnect) notice("connect-message", message, {level});
}
function renderRemotePlayback() {
  clearTimeout(remoteExpiry);
  clearTimeout(remoteProgressTimer);
  const hidden = !remoteDevice || (!handoff && (!idleHere() || remoteAge() >= onlineSeconds));
  const active = document.activeElement;
  const focusRemote = remoteBar.hidden && !hidden && $("status").contains(active);
  const focusLocal = hidden && remoteBar.contains(active);
  remoteBar.hidden = hidden;
  if (focusRemote) $("remote-toggle").focus({preventScroll:true});
  if (focusLocal) $("connect-open").focus({preventScroll:true});
  document.dispatchEvent(new Event("playbackdeviceschange"));
  if (hidden || document.hidden) return;
  const {name, track, duration:total, position, status} = remoteDevice;
  const age = remoteAge();
  const moving = status === "playing";
  const prefix = status === "paused" ? "Paused on " : status === "buffering" ? "Buffering on " : "Playing on ";
  const state = prefix + name;
  const title = displaySongTitle(track.title);
  if ($("remote-title").textContent !== title) $("remote-title").textContent = title;
  $("remote-artist").textContent = track.channel || track.artist || "";
  if ($("remote-cover").dataset.source !== track.id) {
    $("remote-cover").replaceChildren(cover(track));
    $("remote-cover").dataset.source = track.id;
  }
  $("remote-state").textContent = prefix;
  $("remote-device").textContent = name;
  $("remote-line").setAttribute("aria-label", state + ". Play here");
  $("remote-playing-icon").hidden = status === "paused";
  $("remote-paused-icon").hidden = status !== "paused";
  $("remote-toggle").setAttribute("aria-label", (status === "paused" ? "Play" : "Pause") + " on " + name);
  const elapsed = moving ? age : 0;
  $("remote-elapsed").textContent = duration(Math.min(total || Infinity, (position || 0) + elapsed)) || "0:00";
  $("remote-total").textContent = duration(total);
  const ratio = seconds => total > 0 && Number.isFinite(position) ? Math.max(0, Math.min(1, (position + seconds) / total)) : 0;
  remoteProgress.style.transition = "none";
  remoteProgress.style.transform = "scaleX(" + ratio(elapsed) + ")";
  if (!handoff) remoteExpiry = setTimeout(renderRemotePlayback, (onlineSeconds - age) * 1000);
  const travel = Math.min(onlineSeconds - age, total - position - elapsed);
  if (moving && Number.isFinite(position) && travel > 0 && !reducedMotion.matches) {
    remoteProgressTimer = setTimeout(() => {
      remoteProgress.style.transition = "transform " + travel + "s linear";
      remoteProgress.style.transform = "scaleX(" + ratio(elapsed + travel) + ")";
    }, 25);
  }
}
async function refreshRemotePlayback() {
  if (document.hidden || (!idleHere() && !$("connect-panel").open) || readingDevices) return;
  readingDevices = true;
  const revision = outputRevision;
  try {
    const {devices} = await api("/api/playback/devices?device_id=" + deviceId, {timeout:8000});
    if (document.hidden || revision !== outputRevision) return;
    onlineDevices = devices;
    if (!idleHere() || handoff) {
      const source = handoff && remoteDevice && devices.find(device => device.id === remoteDevice.id && device.track);
      if (source) remoteDevice = {...source, receivedAt:performance.now()};
      renderRemotePlayback();
      return;
    }
    const candidates = devices.filter(device => device.id !== deviceId && device.track && device.active !== false && !device.following);
    const row = candidates.find(device => device.active) || candidates.find(device => device.playing) ||
      candidates.find(device => device.id === remoteOwner) ||
      (!ownsPlayback && !remoteOwner && candidates.filter(device => device.queue_rev > 0).sort((a, b) => a.age - b.age)[0]);
    if (row && Number.isFinite(row.age)) {
      remoteDevice = {...row, status:row.status || (row.playing ? "playing" : "paused"), receivedAt:performance.now()};
    } else remoteDevice = null;
    renderRemotePlayback();
  } catch { if ($("connect-panel").open && !handoff) notice("connect-message", "Could not load devices. Check your connection and reopen Connect.", {level:"error"}); }
  finally { readingDevices = false; }
}
function beginHandoff(target) {
  ++outputRevision;
  handoff = {target, source:remoteDevice?.id || deviceId};
  showHandoffMessage("Connecting...");
  renderRemotePlayback();
  return handoff;
}
async function choosePlaybackDevice(target) {
  if (handoff) return;
  const source = !remoteBar.hidden && remoteDevice ? remoteDevice.id : deviceId;
  if (source === target) return;
  const json = {from:source, to:target};
  if (source === deviceId) {
    capturePlaybackQueue();
    if (!queueSnapshot?.track_ids.length) {
      showHandoffMessage("Play a song here, then select the other device.");
      return;
    }
    json.resume = {...queueSnapshot, position:decks[deckIndex].currentTime};
    json.playing = !idleHere();
  }
  if (target === deviceId) unlock();
  const pending = beginHandoff(target);
  pending.source = source;
  pending.output = onlineDevices.find(device => device.id === target);
  pending.track = json.resume ? currentTrack : remoteDevice.track;
  pending.position = json.resume?.position ?? remoteDevice?.position;
  pending.status = json.resume ? (json.playing ? "playing" : "paused") : remoteDevice.status;
  try {
    const result = await api("/api/playback/" + (json.resume ? "transfer" : "takeover"), {method:"POST", json, timeout:8000});
    if (pending !== handoff) return;
    if (!result.id) throw new Error();
    watchHandoff(pending, result.id);
    queuePlaybackCheckIn();
  } catch (error) {
    if (pending === handoff && !pending.id) finishHandoff(pending, false, error.message === "Leave Listen Together first."
      ? "Leave Listen Together before switching playback." : undefined);
  }
}
async function watchHandoff(pending, id) {
  if (pending.id) return;
  pending.id = id;
  const deadline = AbortSignal.timeout(18000);
  while (pending === handoff && !deadline.aborted) {
    try {
      const {state, target} = await api("/api/playback/handoff/" + encodeURIComponent(id), {signal:deadline});
      if (pending !== handoff) return;
      if (state !== "pending") {
        finishHandoff(pending, state === "ready" && target === pending.target);
        return;
      }
    } catch (error) {
      if (pending !== handoff) return;
      if (error.status === 404) { finishHandoff(pending, false); return; }
    }
    await new Promise(resolve => setTimeout(resolve, 750));
  }
  if (pending === handoff) finishHandoff(pending, false);
}
function finishHandoff(pending, ready, message = "Could not switch playback. Try again.") {
  const stage = pending.stage;
  ++outputRevision;
  reportHandoffResult = true;
  handoff = null;
  if (ready && stage) {
    const previous = decks[deckIndex];
    ++requestVersion;
    deckIndex = decks.indexOf(stage.player);
    previous.pause();
    gains.forEach((gain, i) => {
      gain.gain.cancelScheduledValues(audioContext.currentTime);
      gain.gain.value = i === deckIndex ? 1 : 0;
    });
    if (masterGain) {
      masterGain.gain.cancelScheduledValues(audioContext.currentTime);
      masterGain.gain.value = 1;
    }
    currentTrack = stage.track; currentJob = stage.job; statusJob = stage.job.id ? stage.job : null;
    playAction = stage.action;
    if (playAction) playAction.position = stage.player.currentTime;
    history = stage.history; queue = stage.queue; manualQueue.clear();
    repeatMode = stage.repeatMode;
    $("autoplay").checked = stage.autoplay;
    if (stage.shuffle) $("queue-mode").value = "shuffle";
    else if ($("queue-mode").value === "shuffle") $("queue-mode").value = "order";
    updateShuffle();
    wantPlayback = stage.command.playing;
    localPlay = localPlayPending = startPosition = playbackSearchQuery = null;
    stalled = false; plan = null; planKey = "";
    ownsPlayback = true; remoteOwner = null;
    notice("playback-state", stage.player.paused ? "Paused" : "Playing", {quiet:true});
    $("recovery").hidden = true;
    $("busy").hidden = !unfinished(stage.job);
    clearRemotePlayback();
    updateNowPlaying(); renderQueue(); prepare(); scheduleJobs();
    if (stage.player.ended && wantPlayback && $("autoplay").checked) advance(false);
  } else if (stage?.loaded) {
    playbackStage(stage.action, "failed");
    stage.player.pause();
    stage.player.hls?.destroy(); stage.player.hls = null;
    stage.player.removeAttribute("src"); delete stage.player.dataset.mediaUrl;
    stage.player.load();
    pendingAcks.delete(pending.id);
    preload();
  } else if (ready && pending.target !== deviceId) {
    if (pending.source === deviceId) pauseDevicePlayback();
    ownsPlayback = false; remoteOwner = pending.target;
    remoteDevice = {...pending.output, id:pending.target, track:pending.track, position:pending.position,
      duration:pending.track.duration, status:pending.status, age:0, receivedAt:performance.now()};
  }
  renderRemotePlayback();
  showHandoffMessage(ready ? "" : message, ready ? "info" : "error");
  queuePlaybackCheckIn();
  refreshRemotePlayback();
}
for (const id of ["remote-song", "remote-line"]) {
  $(id).addEventListener("click", () => choosePlaybackDevice(deviceId));
}
let pendingRemoteControl = null;
remoteBar.addEventListener("click", async event => {
  const actionButton = event.target.closest("[data-control]");
  if (!actionButton || remoteBar.hidden || !remoteDevice || pendingRemoteControl || handoff) return;
  const target = remoteDevice.id;
  const command = actionButton.dataset.control;
  const action = command === "toggle" ? (remoteDevice.status === "paused" ? "play" : "pause") : command;
  pendingRemoteControl = target;
  actionButton.setAttribute("aria-busy", "true");
  try {
    await api("/api/playback/control", {method:"POST", timeout:8000, json:{from:deviceId, to:target, action}});
    if (remoteDevice?.id === target && (action === "play" || action === "pause")) {
      if (remoteDevice.status === "playing") remoteDevice.position += remoteAge();
      remoteDevice.age = 0;
      remoteDevice.receivedAt = performance.now();
      remoteDevice.status = action === "play" ? "playing" : "paused";
      renderRemotePlayback();
    }
  } catch { showHandoffMessage("Could not control playback. Check the connected device and try again.", "error"); }
  finally {
    pendingRemoteControl = null;
    actionButton.removeAttribute("aria-busy");
  }
});
function resyncPlayback() {
  renderRemotePlayback();
  queuePlaybackCheckIn();
  if (!document.hidden) {
    refreshRemotePlayback();
  }
}
document.addEventListener("visibilitychange", resyncPlayback);
window.addEventListener("focus", resyncPlayback);
reducedMotion.addEventListener?.("change", renderRemotePlayback);
async function startDevicePlayback() {
  // A duplicated tab can inherit sessionStorage. Keep its check-ins distinct.
  if (navigator.locks) {
    const claimed = await new Promise(resolve => {
      navigator.locks.request(deviceKey + ":" + deviceId, {ifAvailable:true}, lock => {
        resolve(Boolean(lock));
        if (lock) return new Promise(release => window.addEventListener("pagehide", release, {once:true}));
      }).catch(() => resolve(true));
    });
    if (!claimed) {
      deviceId = newDeviceId();
      sequence = 0;
      startDevicePlayback();
      return;
    }
  }
  deviceReady = true;
  checkInQueued = false;
  queuePlaybackCheckIn();
  refreshRemotePlayback();
}
updateNowPlaying(); updateNext();
startDevicePlayback();

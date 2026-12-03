function loadPlayback(player, url, direct = false) {
  if (direct) {
    discardMedia(player);
    player.dataset.mediaUrl = url;
    player.dataset.cued = "false";
    const mediaUrl = new URL(url, location.origin);
    if (playAction && mediaUrl.origin === location.origin) mediaUrl.searchParams.set("play_action", playAction.id);
    player.src = mediaUrl.href;
  } else {
    attach(player, url);
  }
  if (player.dataset.mediaUrl !== url || player.dataset.failed === "true") return;
  startPlayback(player);
  if (wantPlayback && player === decks[deckIndex]) {
    const action = playAction;
    clearTimeout(player.startDeadline);
    player.startDeadline = setTimeout(() => {
      if (action === playAction && player === decks[deckIndex] && player.dataset.mediaUrl === url && wantPlayback)
        mediaFailed(player);
    }, 10000);
  }
}
function mediaFailed(player) {
  if (!player.dataset.mediaUrl || player.dataset.failed === "true") return;
  clearTimeout(player.startDeadline);
  player.dataset.failed = "true";
  if (player === handoff?.stage?.player) {
    loadHandoffMedia(handoff.stage);
    return;
  }
  if (player === decks[deckIndex]) recoverPlayback(player);
  else if (player.dataset.mediaUrl === upcoming()?.media_url) {
    nextStreamFailure = player.dataset.mediaUrl;
    playbackStage(playAction, "next_stream_failed");
  }
}
function recoverPlayback(player) {
  const action = playAction;
  playbackStage(action, "stream_failed");
  const fallback = currentJob?.fallback_url || currentTrack?.download_url;
  const refreshed = currentJob?.media_url;
  if (wantPlayback && action && !action.refreshed && !action.fallback && refreshed && refreshed !== player.dataset.mediaUrl) {
    action.refreshed = true;
    loadPlayback(player, refreshed);
    return;
  }
  if (wantPlayback && action && !action.fallback && fallback && fallback !== player.dataset.mediaUrl) {
    action.fallback = true;
    action.position = null;
    playbackStage(action, "fallback");
    startPosition ??= Math.max(jobCue(currentJob), player.currentTime || 0);
    loadPlayback(player, fallback, true);
    return;
  }
  if (wantPlayback && !action?.fallback && unfinished(currentJob)) {
    playbackNotice("Preparing another audio stream.");
    return;
  }
  playbackStage(action, "failed");
  playbackFailure("Audio could not load. Retry playback.");
}
function rememberSaved(job) {
  if (!job?.saved || !job.source_id || savedSources.has(job.source_id)) return false;
  savedSources.add(job.source_id);
  return true;
}
function updateSongStates() {
  const active = sourceKey(currentTrack), next = sourceKey(queue[0]);
  if (selectedSource === active) selectedSource = null;
  const buttons = document.querySelectorAll(".song-primary");
  document.body.classList.toggle("animate-song-rows", buttons.length <= 12);
  buttons.forEach(button => {
    const source = button.dataset.source;
    const saved = savedSources.has(source) || pool.some(t => t.saved && sourceKey(t) === source);
    const job = currentJob?.source_id === source ? currentJob : prepared.get(source);
    const state = saved ? "Saved on server" : job?.priority === 0 && ["running", "queued"].includes(job.state) ? "Saving to server" : job?.media_url ? "Temporary preview" : "Available to download";
    const badge = button.querySelector(".storage-state");
    if (badge && badge.getAttribute("aria-label") !== state) {
      const path = saved ? "M1 12l4 4L16 5l1.4 1.4L5 18.8l-5.4-5.4z M10 16l2 2L24 6l-1.4-1.4L12 15.2l-.6-.6z" : job?.media_url ? "M3 12l5 5L21 4l1.4 1.4L8 19.8l-6.4-6.4z" : "M11 3h2v11l4-4 1.4 1.4L12 17.8l-6.4-6.4L7 10l4 4z M4 19h16v2H4z";
      const changed = badge.hasAttribute("aria-label");
      badge.replaceChildren(musicIcon(path));
      if (changed && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        badge.getAnimations().forEach(animation => animation.cancel());
        badge.animate([{opacity:.25, transform:"scale(.65)"}, {opacity:1, transform:"scale(1.12)", offset:.7}, {opacity:1, transform:"scale(1)"}], {duration:320, easing:"cubic-bezier(.2,.8,.2,1)"});
      }
      badge.setAttribute("aria-label", state); badge.title = state;
    }
    button.classList.toggle("is-selected", source === (selectedSource || active));
    const current = source === active;
    button.classList.toggle("is-current", current);
    button.classList.toggle("is-playing", current && !decks[deckIndex].paused);
    button.classList.toggle("is-next", !current && button.dataset.source === next);
    if (current) button.setAttribute("aria-current", "true"); else button.removeAttribute("aria-current");
  });
  document.querySelectorAll(".queue-add").forEach(button => {
    const added = manualQueue.has(button.dataset.source), current = button.dataset.source === active;
    button.setAttribute("aria-disabled", String(added || current));
    button.title = current ? "Now playing" : added ? "Added to queue" : "Add to queue";
    button.classList.toggle("is-added", added);
  });
}
async function smoothPause(selecting = false) {
  wantPlayback = false;
  localPlayPending = localPlay = null;
  const version = ++pauseVersion;
  if (masterGain && audioContext?.state === "running") {
    const now = audioContext.currentTime;
    masterGain.gain.cancelScheduledValues(now);
    masterGain.gain.setValueAtTime(masterGain.gain.value, now);
    masterGain.gain.linearRampToValueAtTime(0, now + .18);
    await new Promise(resolve => setTimeout(resolve, 190));
  }
  if (version === pauseVersion) decks.forEach(deck => {
    if (deck !== handoff?.stage?.player) deck.pause();
  });
  if (!wantPlayback && !selecting) prepare();
}
async function safePlay(player) {
  ++pauseVersion;
  if (masterGain) {
    const now = audioContext.currentTime;
    masterGain.gain.cancelScheduledValues(now);
    masterGain.gain.setValueAtTime(masterGain.gain.value, now);
    masterGain.gain.linearRampToValueAtTime(1, now + .18);
  }
  cueAudio(player);
  const url = player.dataset.mediaUrl;
  try {
    await player.play();
    return true;
  } catch (error) {
    if (player.dataset.mediaUrl !== url || error.name === "AbortError") return false;
    if (error.name === "NotAllowedError") {
      clearTimeout(player.startDeadline);
      notice("status-text", "Playback needs a tap. Use Play.", {level:"warning"});
    } else mediaFailed(player);
    return false;
  }
}
decks.forEach((player) => {
  player.addEventListener("loadedmetadata", () => {
    if (player === handoff?.stage?.player) return;
    if (player === decks[deckIndex]) playbackStage(playAction, playAction?.fallback ? "fallback_ready" : "ready");
    if (player === decks[deckIndex] && startPosition !== null) startPlayback(player);
    else cueAudio(player);
  });
  player.addEventListener("waiting", () => { if (player === decks[deckIndex]) notice("playback-state", "Buffering", {quiet:true}); });
  player.addEventListener("canplay", () => { if (player === decks[1 - deckIndex]) checkBlend(); });
  player.addEventListener("playing", () => {
    if (player !== decks[deckIndex] || player === handoff?.stage?.player) return;
    clearTimeout(player.startDeadline);
    if (playAction) playAction.position = player.currentTime;
    playbackStage(playAction, playAction?.fallback ? "fallback_playing" : "playing");
    notice("playback-state", "Playing", {quiet:true});
    prepare();
  });
  player.addEventListener("pause", () => {
    if (player !== decks[deckIndex]) return;
    // Natural completion can dispatch pause just before the fade timer commits the handoff.
    if (blending && player.ended) return;
    notice("playback-state", "Paused", {quiet:true});
    if (blending) {
      ++blendVersion; blending = false; decks[1 - deckIndex].pause();
      gains.forEach((gain, i) => { gain.gain.cancelScheduledValues(audioContext.currentTime); gain.gain.value = i === deckIndex ? 1 : 0; });
    }
  });
  player.addEventListener("error", () => mediaFailed(player));
  player.addEventListener("ended", () => { if (player === decks[deckIndex] && wantPlayback && $("autoplay").checked && !blending) advance(false); });
  player.addEventListener("timeupdate", () => {
    if (player === decks[deckIndex] && !player.paused && !player.seeking && player.volume > 0 && !player.muted && playAction?.position != null
        && player.currentTime > playAction.position + .05 && player.currentTime < playAction.position + 3)
      playbackStage(playAction, playAction.fallback ? "fallback_position_advanced" : "position_advanced");
    checkBlend();
    if (player === decks[deckIndex] && !blending && !player.paused && currentJob?.playback?.end && player.currentTime >= currentJob.playback.end) {
      if ($("autoplay").checked) advance(false); else player.pause();
    }
  });
  player.addEventListener("seeked", () => {
    if (player === decks[deckIndex] && playAction && !player.paused) playAction.position = player.currentTime;
  });
});
$("play").addEventListener("click", () => {
  const player = decks[deckIndex];
  if (!player.paused) smoothPause();
  else if (currentTrack) playHere();
  else if (queue[0] || pool[0]) listen(queue[0] || pool[0]);
  else { setView("search"); $("q").focus(); }
});
$("retry").addEventListener("click", () => {
  if (document.activeElement === $("retry")) $("play").focus({preventScroll:true});
  if (currentTrack) listen(currentTrack, true, "retry");
});
$("cancel").addEventListener("click", async () => {
  if (!statusJob) return;
  try { const data = await api(`/api/jobs/${statusJob.id}/cancel`, { method: "POST", json: {} }); showJob(data.job); }
  catch (err) { playbackNotice(err.message, "error", true); }
});

function playHere(local = true) {
  unlock();
  const player = decks[deckIndex];
  if (player.dataset.failed === "true") { if (currentTrack) listen(currentTrack, true, "retry", local); return; }
  if (player.dataset.mediaUrl) {
    if (player.paused) playAction = beginPlayback();
    if (local && player.paused) localPlayPending = playbackEpoch;
    wantPlayback = true;
    startPlayback(player);
  } else if (currentTrack) listen(currentTrack, true, "retry", local);
}

function playbackFailure(message) {
  playbackNotice(message, "error", true);
  $("busy").hidden = true;
  $("retry").disabled = false;
  $("retry").hidden = false;
  $("cancel").hidden = !unfinished(statusJob);
  updateTransport();
}

async function listen(track, keepQueue = false, context = "search", local = true) {
  if (track.id?.startsWith("deezer:")) {
    unlock();
    const version = ++requestVersion;
    try {
      const match = await api("/api/recommendations/match", {method:"POST", timeout:45000, json:{id:track.id}});
      if (version !== requestVersion) return;
      if (manualQueue.delete(track.id)) manualQueue.add(match.id);
      track = {...track, ...match};
    } catch (error) {
      if (version === requestVersion) playbackFailure(error.message);
      return;
    }
  }
  const localEpoch = local ? playbackEpoch : null;
  selectedSource = sourceKey(track);
  updateSongStates();
  unlock();
  if (context !== "retry" && queueIdentity(currentTrack) === queueIdentity(track) && decks[deckIndex].dataset.mediaUrl) { playHere(local); return; }
  if (!keepQueue) recordSkip();
  const previousPlayer = decks[deckIndex], resume = context === "retry" ? startPosition ?? previousPlayer.currentTime : null;
  const version = ++requestVersion;
  const directUrl = !track.url && track.download_url;
  const cached = directUrl || context === "retry" ? null : preparedJob(track);
  const rejected = cached?.media_url && cached.media_url === nextStreamFailure;
  const loadedIndex = decks.findIndex(deck => deck !== handoff?.stage?.player && !rejected && cached?.media_url && deck.dataset.mediaUrl === cached.media_url && deck.readyState >= 2);
  if (!keepQueue || context === "search") repeatMode = "off";
  if (!keepQueue) {
    if (context !== "recommendations") {
      similarSeed = {...track}; recommendationSeed = ""; ++similarVersion;
      $("similar-panel").hidden = true;
    }
    const list = context === "library" ? [...$("library-list").children].filter(row => !row.hidden).map(row => pool.find(t => sourceKey(t) === row.querySelector(".song-primary").dataset.source)).filter(Boolean) : visibleResults;
    const index = list.findIndex(t => sourceKey(t) === sourceKey(track));
    playbackSearchQuery = context === "search" && $("queue-mode").value === "order" ? searchQuery : null;
    const tail = index >= 0 && (context === "library" || $("queue-mode").value === "order") ? list.slice(index + 1).filter(t => $("queue-mode").value !== "mix" || songRecommendations.similar(similarSeed,t)) : [];
    queue = [...new Map([...queue.filter(t => manualQueue.has(sourceKey(t))), ...tail].filter(t => sourceKey(t) !== sourceKey(track)).map(t => [sourceKey(t), t])).values()];
    for (const previous of list.slice(0, index)) heard.add(sourceKey(previous));
  }
  if (currentTrack && loadedIndex >= 0 && loadedIndex !== deckIndex && !decks[deckIndex].paused && Number($("fade").value) > 0) {
    // A direct selection authorizes this incoming song even with discovery disabled.
    if (!keepQueue) manualQueue.add(sourceKey(track));
    ++blendVersion; blending = false;
    queue = [track, ...queue.filter(t => queueIdentity(t) !== queueIdentity(track))];
    plan = { out:decks[deckIndex].currentTime, in:jobCue(cached), fade:Number($("fade").value), rate:1, mode:"Crossfade" };
    if (local) localPlayPending = localEpoch;
    renderQueue(); checkBlend(true); return;
  }
  if (playAction && !playAction.stages.has("playing") && !playAction.stages.has("fallback_playing") && !playAction.stages.has("failed"))
    playbackStage(playAction, "cancelled");
  const action = beginPlayback();
  if (!cached?.media_url || rejected) {
    window.MusicPrefixCache?.cancel();
    if (prepareController) { ++prepareVersion; prepareController.abort(); }
  }
  if (!decks[deckIndex].paused) await smoothPause(true);
  if (version !== requestVersion) { playbackStage(action, "cancelled"); return; }
  playAction = action;
  action.promoting = !directUrl;
  localPlayPending = localEpoch;
  wantPlayback = true;
  startPosition = resume > 0 ? resume : null;
  ++blendVersion;
  plan = null; planKey = ""; blending = false;
  if (loadedIndex >= 0) deckIndex = loadedIndex;
  decks.forEach((deck, i) => {
    if (deck === handoff?.stage?.player) return;
    if (i !== deckIndex && deck.dataset.mediaUrl) discardMedia(deck);
    else deck.pause();
    deck.playbackRate = 1;
    if (gains[i]) { gains[i].gain.cancelScheduledValues(audioContext.currentTime); gains[i].gain.value = i === deckIndex ? 1 : 0; }
  });
  const player = decks[deckIndex];
  if (loadedIndex < 0) discardMedia(player);
  currentJob = cached || null;
  if (context !== "previous" && currentTrack && queueIdentity(currentTrack) !== queueIdentity(track)) history.push(currentTrack);
  currentTrack = track;
  stalled = false;
  statusJob = null;
  playbackNotice("");
  updateNowPlaying();
  if (rejected) {
    player.dataset.mediaUrl = cached.media_url;
    mediaFailed(player);
  }
  if (directUrl) {
    heard.add(sourceKey(track));
    currentJob = {source_id:sourceKey(track), media_url:directUrl, playback:{duration:track.duration}};
    configureAudio(player, currentJob);
    loadPlayback(player, directUrl, true);
    $("busy").hidden = true;
    renderQueue(); prepare();
    return true;
  }
  if (!rejected && (cached?.media_url || cached?.fallback_url)) {
    configureAudio(player, cached);
    if (loadedIndex < 0) loadPlayback(player, cached.media_url || cached.fallback_url, !cached.media_url);
    else {
      player.currentTime = cached.playback?.start || 0;
      startPlayback(player);
    }
  }
  $("status").hidden = false; playbackNotice("Preparing playback…");
  try {
    const { job } = await api("/api/jobs", { method: "POST", timeout: 15000, json: { ...track, play_action:action.id,
      allow_new: !keepQueue || context === "retry" || requestedTrack(track) || $("allow-new").checked,
      generation: Date.now() * 1000 + version } });
    if (version !== requestVersion) return;
    action.promoting = false;
    currentJob = job; heard.add(sourceKey(track));
    showJob(job); scheduleJobs();
    await fillQueue();
    if (version !== requestVersion) return;
    renderQueue(); prepare();
    return true;
  } catch (err) {
    if (version === requestVersion) {
      action.promoting = false;
      if (!player.dataset.mediaUrl || player.dataset.failed === "true") {
        playbackStage(action, "failed");
        playbackFailure(err.message);
      }
      renderQueue();
      prepare();
      return Boolean(player.dataset.mediaUrl && player.dataset.failed !== "true");
    }
  }
}

function queueIdentity(track) { return track?.playlistEntry || sourceKey(track); }
function pruneQueue() {
  manualQueue.delete(sourceKey(currentTrack));
  const explicit = queue.filter(t => t.playlistEntry || manualQueue.has(sourceKey(t)));
  const automatic = songRecommendations.unique(queue.filter(t => !t.playlistEntry && !manualQueue.has(sourceKey(t)) && !listeningHistory.recent(t) && ($("queue-mode").value !== "mix" || t.deezerRelated || songRecommendations.similar(similarSeed || currentTrack,t))), [currentTrack,...explicit].filter(Boolean));
  queue = [...explicit,...automatic];
  queue = [...new Map(queue.filter((r) => queueIdentity(r) !== queueIdentity(currentTrack)).map((r) => [queueIdentity(r), r])).values()];
}
function renderQueueTimeline() {
  const current = $("queue-current"), previous = $("queue-history-list");
  const tracks = [...history].reverse().concat(listeningHistory.entries().filter(e => e.kind === "played").reverse().map(e => e.track));
  const earlier = [...new Map(tracks.filter(t => t?.url && sourceKey(t)!==sourceKey(currentTrack)).map(t => [sourceKey(t),t])).values()].slice(0,100);
  const key = sourceKey(currentTrack) || "";
  if (current.dataset.source !== key) {
    const focused=current.contains(document.activeElement);
    current.replaceChildren(...(currentTrack ? [songButton(currentTrack)] : [el("p",{class:"note"},"Choose a song to start.")]));
    current.dataset.source=key;
    if(focused) (current.querySelector("button") || $("queue-h")).focus();
  }
  const signature = JSON.stringify(earlier.map(t=>[sourceKey(t),t.title]));
  if (previous.dataset.signature !== signature) {
    const focused=previous.contains(document.activeElement), source=document.activeElement?.dataset.source;
    previous.replaceChildren(...earlier.map(track=>songButton(track)));
    previous.dataset.signature=signature;
    if(focused) ([...previous.children].find(b=>b.dataset.source===source) || $("queue-history").querySelector("summary")).focus();
  }
  notice("queue-history-empty", earlier.length ? "" : "No songs played in this queue.", {level:"empty"});
}
function renderQueue() {
  pruneQueue();
  queuePlaybackCheckIn();
  renderQueueTimeline();
  updateNext();
  const list = $("queue"), active = document.activeElement;
  notice("queue-empty", queue.length ? "" : "No songs queued.", {level:"empty", fallback:"#queue-h",
    action:{label:"Find a song", run:findMusic}});
  const focusedIndex = [...list.children].findIndex((li) => li.contains(active));
  list.replaceChildren(...queue.map((track, i) => {
    const remove = el("button", { type: "button", "aria-label": `Remove ${track.title}` }, "Remove");
    remove.addEventListener("click", () => { manualQueue.delete(sourceKey(track)); queue.splice(i, 1); renderQueue(); prepare(); });
    const play = songButton(track);
    return el("li", {}, play, remove);
  }));
  updateSongStates();
  if (focusedIndex >= 0) (list.children[Math.min(focusedIndex, list.children.length - 1)]?.querySelector("button") || $("next")).focus();
}
let prepareController, prepareSource;
async function prepare() {
  const allowedNetwork = window.MusicPrefixCache?.eligible();
  if (allowedNetwork && playAction?.promoting && wantPlayback && !handoff?.stage) return;
  const canWarm = allowedNetwork && wantPlayback && currentTrack
    && !decks[deckIndex].paused && !handoff?.stage && ($("autoplay").checked || Number($("fade").value) > 0)
    && repeatMode !== "one";
  const next = canWarm && queue[0]?.url ? queue[0] : null;
  const key = next ? JSON.stringify([sourceKey(next), requestedTrack(next) || false, $("allow-new").checked]) : "";
  if (key === prepareSource || (!key && prepareSource === undefined)) return;
  prepareSource = key;
  const version = ++prepareVersion;
  const wanted = next ? [{...next, requested:Boolean(requestedTrack(next))}] : [];
  prepareController?.abort();
  prepareController = new AbortController();
  window.MusicPrefixCache?.cancel();
  if (!blending && !handoff?.stage && decks[1 - deckIndex].dataset.mediaUrl) discardMedia(decks[1 - deckIndex]);
  plan = null; planKey = "";
  for (const key of prepared.keys()) if (!next || key !== sourceKey(next)) prepared.delete(key);
  try {
    const { jobs } = await api("/api/queue", { method: "POST", timeout: 15000, background:true,
      signal:prepareController.signal, json: {
      tracks: wanted, previews:[], allow_new: $("allow-new").checked, preload_search:false, generation: Date.now() * 1000 + version } });
    if (version !== prepareVersion) return;
    prepared = new Map(jobs.map((j) => [j.source_id, j]));
    if (jobs.map(rememberSaved).some(Boolean)) loadLibrary();
    updateSongStates();
    updateNext();
    scheduleJobs();
    notice("queue-state", jobs.length ? "Preparing queued recordings." : "", {quiet:true});
    preload();
  } catch (err) {
    if (version === prepareVersion) { prepareSource = undefined; notice("queue-state", err.message, {level:"error"}); }
  }
}
function upcoming() { return queue[0] && preparedJob(queue[0]); }
const jobCue = (job) => job?.playback?.start || 0;
function transitionKey() {
  return `${currentJob?.id}/${upcoming()?.id}/${$("fade").value}/${$("dj").checked}/${Boolean(upcoming()?.analysis)}/${Boolean(currentJob?.analysis)}/${currentJob?.playback?.end}/${jobCue(upcoming())}`;
}
function preload() {
  if (handoff?.stage) return;
  const job = upcoming();
  if (wantPlayback && !decks[deckIndex].paused && job?.media_url !== nextStreamFailure) window.MusicPrefixCache?.warm(job);
  if (failedPreparation(job)) {
    plan = null; planKey = "";
    notice("queue-state", "Next song could not prepare. Choose a song or retry it.", {level:"error"});
    return;
  }
  const key = transitionKey();
  if (currentJob && job?.media_url && key !== planKey && !planPending) {
    planPending = true;
    const currentId = currentJob.id, nextId = job.id, version = requestVersion;
    api("/api/transition", { method: "POST", json: { current: currentJob.id, next: job.id,
      fade: Number($("fade").value), dj: $("dj").checked, current_rate: decks[deckIndex].playbackRate } }).then((data) => {
      if (version !== requestVersion || currentId !== currentJob?.id || nextId !== upcoming()?.id || key !== transitionKey() || failedPreparation(upcoming())) return;
      plan = data.plan; planKey = key;
      notice("mix-state", plan.mode === "Beat blend" ? "Beat blend. Phrase and downbeat alignment are unknown." : "Crossfade", {quiet:true});
      checkBlend();
    }).catch(() => { plan = null; }).finally(() => {
      planPending = false;
      if (key !== transitionKey()) preload();
    });
  }
}
function scheduleJobs() {
  clearTimeout(jobTimer);
  if (document.hidden || pollingJobs) return;
  const jobs = [handoff?.stage?.job, currentJob, ...prepared.values()].filter(unfinished);
  if (!jobs.length) return;
  const now = Date.now();
  for (const job of jobs) {
    if (!jobPollAfter.has(job)) jobPollAfter.set(job, now + jobPollDelay(job));
  }
  const due = job => job === currentJob || job === handoff?.stage?.job ? jobPollAfter.get(job) :
    Math.max(jobPollAfter.get(job), nextPreviewPoll);
  jobs.sort((a, b) => due(a) - due(b) || jobPollAfter.get(a) - jobPollAfter.get(b));
  const next = jobs[0];
  jobTimer = setTimeout(() => pollJob(next), Math.max(0, due(next) - now));
}
function jobPollDelay(job) {
  return !job.media_url && (job === currentJob || job === handoff?.stage?.job) ? 300 : 2000;
}
async function pollJob(previous) {
  if (document.hidden || pollingJobs) return;
  const stage = handoff?.stage;
  if (previous !== currentJob && previous !== stage?.job && previous !== prepared.get(previous.source_id)) {
    scheduleJobs();
    return;
  }
  pollingJobs = true;
  if (previous !== currentJob && previous !== stage?.job) nextPreviewPoll = Date.now() + 2000;
  try {
    let job;
    try { ({job} = await api("/api/jobs/" + encodeURIComponent(previous.id), {timeout: 15000})); }
    catch (error) { if (error.status !== 404) throw error; }
    if (prepared.get(previous.source_id)?.id === previous.id) {
      if (job) prepared.set(previous.source_id, job);
      else prepared.delete(previous.source_id);
    }
    if (currentJob?.id === previous.id && unfinished(currentJob)) {
      currentJob = job || {...currentJob, state:"error", message:"This import is no longer listed."};
      showJob(currentJob);
    }
    if (stage && stage === handoff?.stage && stage.job?.id === previous.id) {
      stage.job = job || {...previous, state:"error"};
      loadHandoffMedia(stage);
    }
    if (rememberSaved(job)) loadLibrary();
    updateSongStates();
    updateNext();
    preload();
  } catch (error) {
    if (previous === currentJob && !previous.media_url) playbackFailure(error.message);
    jobPollAfter.set(previous, Date.now() + 2000);
  }
  finally { pollingJobs = false; scheduleJobs(); }
}

function related(seed, candidates) {
  const artist = artistName(seed);
  const remaining = candidates.map((r) => {
    let score = (artist && artistName(r) === artist ? 8 : 0) + listeningHistory.affinity(r);
    if (seed?.genre && r.genre && seed.genre.toLocaleLowerCase() === r.genre.toLocaleLowerCase()) score += 4;
    if (seed?.key && r.key && seed.key === r.key) score += 1;
    if (history.slice(-5).some((h) => h.channel === r.channel)) score -= 2;
    if (history.slice(-10).some(h => sourceKey(h) === sourceKey(r))) score -= 6;
    if (skipped.includes(sourceKey(r))) score -= 12;
    const a = currentJob?.analysis, b = prepared.get(r.id)?.analysis;
    if (a?.reliable && b?.reliable && Math.abs(a.bpm / b.bpm - 1) <= .06) score += 3;
    return { r, score };
  });
  const ordered = [], counts = new Map();
  while (remaining.length) {
    const adjusted = ({ r, score }) => score - (counts.get(r.channel) || 0) * 3;
    remaining.sort((a, b) => adjusted(b) - adjusted(a) || sourceKey(a.r).localeCompare(sourceKey(b.r)));
    const { r } = remaining.shift(); ordered.push(r); counts.set(r.channel, (counts.get(r.channel) || 0) + 1);
  }
  return ordered;
}
function shuffled(candidates, random = Math.random) {
  const list = [...candidates];
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  return list;
}
let advancing = false;
async function advance(manual = false, local = manual) {
  if (advancing) return;
  advancing = true;
  try {
    unlock();
    if ((!manual && repeatMode === "one") || (repeatMode === "all" && !queue.length && !history.length)) {
      if (currentTrack && currentJob?.media_url) {
        playAction = beginPlayback();
        startPosition = jobCue(currentJob);
        startPlayback(decks[deckIndex]);
      }
      return;
    }
    if (manual) recordSkip();
    if (manual && currentTrack) skipped = [...skipped.slice(-19), sourceKey(currentTrack)];
    const version = requestVersion;
    await fillQueue();
    if (version !== requestVersion) return;
    const candidate = queue[0];
    if (manual && candidate && plan?.fade && planKey === transitionKey() && !decks[deckIndex].paused) {
      if (local) localPlayPending = playbackEpoch;
      if (await checkBlend(true, {...plan, out:decks[deckIndex].currentTime})) return;
      if (version !== requestVersion || queue[0] !== candidate) return;
    }
    if (!queue.length && repeatMode === "all" && history.length && currentTrack) {
      const [first, ...following] = history;
      queue = [...following, currentTrack];
      history = [];
      await listen(first, true, "previous", local);
      return;
    }
    const next = queue.shift();
    if (next) await listen(next, true, "queue", local);
    else {
      renderQueue();
      notice("queue-state", "Queue is empty.", {quiet:true});
    }
  } finally { advancing = false; }
}
function artistName(track) { return songRecommendations.identity(track).artist; }
function eligibleAutoplay(candidates) {
  return songRecommendations.unique(candidates.filter(t => !listeningHistory.recent(t)), [currentTrack,...queue].filter(Boolean));
}
let recommendationSeed = "";
let similarSeed = null, similarVersion = 0;
async function discoverSimilar(seed) {
  const artist=artistName(seed).slice(0,120);
  if (!artist) return [];
  const data=await api("/api/recommendations", {method:"POST", timeout:60000, json:{query:artist, seed_artist:artist, seed_title:(seed.title || "").slice(0,300)}});
  if ((!seed.genre || seed.genre === "Unsorted") && data.seed_genre && data.seed_genre !== "Unsorted") seed.genre=data.seed_genre;
  const results = data.from_deezer ? data.results.map(t => ({...t, deezerRelated:true}))
    : data.results.filter(t=>songRecommendations.similar(seed,t));
  return songRecommendations.unique(results,[seed]);
}
$("recommend-similar").addEventListener("click", async () => {
  setView("queue");
  const panel=$("similar-panel"), status=$("similar-status"), list=$("similar-results");
  panel.hidden=false;
  if (!currentTrack) {
    notice(status, "Play a song to find similar recordings.", {level:"empty", action:{label:"Find a song to play", run:findMusic}});
    return;
  }
  const version=++similarVersion;
  const seed=similarSeed={...currentTrack}; recommendationSeed="";
  panel.setAttribute("aria-busy","true");
  list.replaceChildren(); notice(status, "Finding songs similar to " + seed.title + "…");
  try {
    const found=await discoverSimilar(seed);
    if(version!==similarVersion)return;
    const candidates=songRecommendations.unique([...found,...pool.filter(t=>songRecommendations.similar(seed,t))],[seed]);
    list.replaceChildren(...related(seed,candidates).map(t=>searchRow(t,"recommendations")));
    updateSongStates();
    if (candidates.length) notice(status, "Based on " + seed.title + ". Playing or queueing a new recording saves it to the server.");
    else notice(status, "No similar recordings found.", {level:"empty", action:{label:"Search for other songs", run:findMusic}});
  } catch(error) { if (version === similarVersion) notice(status, error.message, {level:"error"}); }
  finally { if(version===similarVersion)panel.setAttribute("aria-busy","false"); }
});
async function fillQueue() {
  const version = requestVersion;
  pruneQueue();
  if (currentTrack?.handoffEntry || queue.some(track => track.handoffEntry)) return;
  const anchor = similarSeed || currentTrack || recentSeed;
  const seed = artistName(anchor);
  if (seed && recommendationSeed !== seed && $("autoplay").checked && $("allow-new").checked && $("queue-mode").value === "mix") {
    recommendationSeed = seed;
    try {
      const results = await discoverSimilar(anchor);
      if (version !== requestVersion || anchor !== (similarSeed || currentTrack || recentSeed)) return;
      const discovered = eligibleAutoplay(results).filter(t => !heard.has(sourceKey(t)));
      pool = [...new Map([...pool, ...discovered].map(t => [sourceKey(t), t])).values()];
      queue = [...new Map([...queue, ...related(anchor, discovered)].map(t => [sourceKey(t), t])).values()].slice(0,Math.max(10, queue.length));
    } catch { if(version===requestVersion)recommendationSeed=""; }
  }
  if (queue.length < 10 && $("autoplay").checked) {
    const eligible = [...new Map([...pool, ...visibleResults].map(r => [sourceKey(r), r])).values()]
      .filter((r) => (!r.duration || r.duration < 1800) && ($("allow-new").checked || r.saved) && !queue.some((q) => sourceKey(q) === sourceKey(r)));
    let candidates = eligibleAutoplay(eligible).filter(r => !heard.has(sourceKey(r)));
    if ($("queue-mode").value !== "mix" && !queue.length && !candidates.length && $("allow-new").checked && currentTrack?.channel) {
      try { candidates = (await api("/api/search", { method: "POST", json: { query: currentTrack.channel + " audio" } })).results.filter((r) => r.url !== currentTrack.url); pool.push(...candidates); }
      catch (err) { notice("queue-state", err.message, {level:"error"}); }
    }
    if ($("queue-mode").value === "shuffle") {
      candidates = shuffled(candidates);
    } else if ($("queue-mode").value === "mix") candidates = related(anchor, candidates.filter(t=>songRecommendations.similar(anchor,t)));
    if (version !== requestVersion || anchor !== (similarSeed || currentTrack || recentSeed)) return;
    candidates = eligibleAutoplay(candidates);
    queue.push(...candidates.slice(0, Math.max(0, 10 - queue.length)));
  }
}
$("next").addEventListener("click", () => advance(true));
function previousTrack(local = true) {
  const previous = history.pop(); if (!previous) return;
  if (currentTrack) queue.unshift(currentTrack);
  listen(previous, true, "previous", local);
}
$("previous").addEventListener("click", () => previousTrack());
$("library").addEventListener("click", async () => {
  try {
    const { results, genres = [], genre_keys = {} } = await api("/api/library?genre_filters=1"); pool = results;
    const queued = new Set([sourceKey(currentTrack), ...queue.map(sourceKey)]);
    const additions = results.filter(r => !queued.has(sourceKey(r))).slice(0, Math.max(0, 30 - queue.length));
    additions.forEach(track=>manualQueue.add(sourceKey(track)));
    queue.push(...additions);
    renderQueue(); await prepare();
  } catch (err) { notice("queue-state", err.message, {level:"error"}); }
});
for (const id of ["allow-new", "autoplay", "queue-mode", "fade", "dj"]) $(id).addEventListener("change", async () => {
  unlock();
  if (planKey !== transitionKey()) { planKey = ""; plan = null; }
  await fillQueue(); renderQueue(); prepare();
});
$("fade").addEventListener("input", () => { plan = null; planKey = ""; preload(); });


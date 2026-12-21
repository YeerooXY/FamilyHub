async function checkBlend(manual = false, selectedPlan = plan) {
  const outgoing = decks[deckIndex], next = upcoming();
  if (handoff?.stage || blending || (!manual && (repeatMode === "one" || !$("autoplay").checked || planKey !== transitionKey()))
      || outgoing.paused || !selectedPlan?.fade || !next?.media_url
      || next.media_url === nextStreamFailure || outgoing.currentTime < selectedPlan.out) return false;
  if (gains.length !== 2 || audioContext?.state !== "running") {
    notice("mix-state", "Mixing needs an active audio session. Use Play; tracks otherwise play separately.", {level:"warning"});
    return false;
  }
  const oldIndex = deckIndex, nextIndex = 1 - oldIndex, incoming = decks[nextIndex];
  const version = requestVersion, nextTrack = queue[0];
  if (incoming.dataset.mediaUrl !== next.media_url) { configureAudio(incoming, next); attach(incoming, next.media_url); }
  if (manual && incoming.readyState < 2) {
    const deadline = performance.now() + 1500;
    while (incoming.readyState < 2 && incoming.dataset.failed !== "true" && performance.now() < deadline) {
      if (version !== requestVersion || nextTrack !== queue[0] || outgoing.paused) return false;
      if (blending) return true;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
  }
  if (incoming.readyState < 2 || incoming.dataset.failed === "true") return false;
  if (blending) return true;
  const blendId = ++blendVersion, activePlan = { ...selectedPlan };
  // Seeking into the overlap starts the next song at its cue, with only the remaining time available.
  const end = currentJob?.playback?.end || currentTrack?.duration || outgoing.duration;
  const remaining = (end - outgoing.currentTime) / outgoing.playbackRate;
  if (!Number.isFinite(remaining) || remaining <= .15) return false;
  activePlan.fade = Math.min(activePlan.fade, remaining);
  blending = true;
  if (!("preservesPitch" in incoming) && activePlan.rate !== 1) {
    activePlan.rate = 1; activePlan.in = jobCue(next); activePlan.mode = "Crossfade";
  }
  incoming.preservesPitch = true; incoming.playbackRate = activePlan.rate;
  configureAudio(incoming, next);
  incoming.currentTime = activePlan.in; incoming.dataset.cued = "true";
  const action = beginPlayback();
  playbackStage(action, "ready");
  if (!(await safePlay(incoming))) {
    playbackStage(action, "failed");
    if (version === requestVersion && blendId === blendVersion) blending = false;
    return false;
  }
  playbackStage(action, "playing");
  if (version !== requestVersion || blendId !== blendVersion) return false;
  // A fulfilled play() is not evidence that decoded audio is progressing after a seek.
  const cue = incoming.currentTime, deadline = performance.now() + 4000;
  while (incoming.currentTime < cue + .04 || incoming.readyState < 3 || incoming.seeking) {
    if (version !== requestVersion || blendId !== blendVersion) return false;
    if (performance.now() > deadline || incoming.dataset.failed) {
      mediaFailed(incoming); playbackStage(action, "failed");
      incoming.pause(); blending = false;
      if (outgoing.ended) advance();
      return false;
    }
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  // Keep the ramp within the outgoing audio remaining after media-element startup.
  activePlan.fade = Math.min(activePlan.fade, Math.max(.05, (end - outgoing.currentTime) / outgoing.playbackRate));
  const now = audioContext.currentTime;
  gains[oldIndex].gain.cancelScheduledValues(now); gains[nextIndex].gain.cancelScheduledValues(now);
  const fadeStart = incoming.currentTime;
  let lastProgress = fadeStart, progressAt = performance.now();
  function finishFade() {
    if (version !== requestVersion || blendId !== blendVersion) return;
    gains[oldIndex].gain.cancelScheduledValues(audioContext.currentTime); gains[oldIndex].gain.value = 0;
    gains[nextIndex].gain.cancelScheduledValues(audioContext.currentTime); gains[nextIndex].gain.value = 1;
    deckIndex = nextIndex;
    discardMedia(outgoing);
    if (outgoing === document.activeElement) $("play").focus();
    outgoing.hidden = true; incoming.hidden = false;
    history.push(currentTrack);
    const queuedIndex = queue.indexOf(nextTrack); if (queuedIndex >= 0) queue.splice(queuedIndex, 1);
    currentTrack = nextTrack; heard.add(sourceKey(currentTrack));
    playAction = action;
    stalled = incoming.readyState < 3;
    markPlaybackStarted();
    updateNowPlaying();
    currentJob = next; plan = null; planKey = ""; blending = false;
    showJob(next);
    // Promote before queue reconciliation: otherwise removal from the queue can cancel the audible job.
    api("/api/jobs", { method: "POST", json: { ...currentTrack, play_action:action.id,
      allow_new: requestedTrack(currentTrack) || $("allow-new").checked } }).then(async ({job}) => {
      if (version !== requestVersion || currentJob?.id !== next.id) return;
      currentJob = job; showJob(job); scheduleJobs();
      await fillQueue(); renderQueue(); prepare();
    }).catch((err) => { notice("status-text", err.message, {level:"error"}); });
  }
  function ramp() {
    if (version !== requestVersion || blendId !== blendVersion) return;
    if (incoming.currentTime > lastProgress) {
      lastProgress = incoming.currentTime;
      progressAt = performance.now();
    } else if (performance.now() - progressAt > 4000) mediaFailed(incoming);
    if (incoming.dataset.failed) {
      playbackStage(action, "failed");
      blending = false; incoming.pause();
      gains[oldIndex].gain.cancelScheduledValues(audioContext.currentTime);
      gains[nextIndex].gain.cancelScheduledValues(audioContext.currentTime);
      gains[oldIndex].gain.value = 1; gains[nextIndex].gain.value = 0;
      if (outgoing.ended) advance();
      return;
    }
    const progressing = incoming.readyState >= 3 && !incoming.seeking && !incoming.paused;
    const fraction = progressing ? Math.min(1, (incoming.currentTime - fadeStart) / incoming.playbackRate / activePlan.fade) : 0;
    if (fraction > 0 && incoming.currentTime > fadeStart + .05) playbackStage(action, "position_advanced");
    gains[oldIndex].gain.setTargetAtTime(1 - fraction, audioContext.currentTime, .015);
    gains[nextIndex].gain.setTargetAtTime(fraction, audioContext.currentTime, .015);
    if (fraction >= 1) { finishFade(); return; }
    setTimeout(ramp, 40);
  }
  ramp();
  return true;
}

// Navigation never replaces either audio deck.
const viewSections = {library:"library-view", search:"pick", queue:"queue-view", settings:"settings-view"};
function setView(view) {
  const active = document.activeElement;
  const changed = document.body.dataset.view !== view;
  let moved = false;
  for(const [key,id] of Object.entries(viewSections)) {
    const shown = key === view;
    if(!shown && $(id).contains(active)) moved = true;
    $(id).hidden = !shown;
    const nav = $("nav-"+key);
    if (nav) { nav.toggleAttribute("data-active", key === view);
      if(key === view) nav.setAttribute("aria-current","page"); else nav.removeAttribute("aria-current"); }
  }
  document.body.dataset.view = view;
  $("view-title").textContent = {library:"Library",search:"Search",queue:"Queue",settings:"Settings"}[view];
  if(moved) $(view === "queue" ? "queue-h" : "view-title").focus();
  if(changed) {
    if (view === "library") loadLibrary();
    $("content").scrollTop = 0;
    document.querySelector(".workspace").scrollTop = 0;
  }
  if (view === "search") {
    if (searchDirty && $("q").value.trim()) { searchDirty = false; $("search-form").requestSubmit(); }
  }
}
for(const view of Object.keys(viewSections)) $("nav-"+view)?.addEventListener("click",()=>setView(view));
function findMusic() { setView("search"); $("q").focus(); }
$("show-queue").addEventListener("click",()=>{renderQueue();setView("queue");$("content").scrollTop=0;$("queue-h").focus({preventScroll:true});});
let libraryFingerprint = "", libraryDeferred = false, libraryVersion = 0;
let libraryGenre = "", searchDirty = false;
let genreOptions = [], genreAliases = new Map();
const genreSearch = $("library-genre-search");
function chooseLibraryGenre(key, syncInput = true) {
  libraryGenre = key;
  if (syncInput) genreSearch.value = genreOptions.find(genre => genre.key === key)?.label || "";
  $("clear-library-genre").hidden = !genreSearch.value && !libraryGenre;
  filterLibrary();
}
function updateGenreControls(genres) {
  genres.sort((a,b) => a.label.localeCompare(b.label));
  if (JSON.stringify(genres) === JSON.stringify(genreOptions)) return;
  genreOptions = genres;
  const controls = $("library-genres");
  const focused = controls.contains(document.activeElement) ? document.activeElement.dataset.genre : null;
  const preserveText = [genreSearch, $("clear-library-genre")].includes(document.activeElement);
  $("library-genre-options").replaceChildren(...genres.map(genre => el("option", {value:genre.label})));
  const top = genres.filter(genre => genre.key !== "unsorted" && genre.plays > 0).sort((a,b) => b.plays - a.plays).slice(0, 8);
  controls.hidden = top.length === 0;
  controls.replaceChildren(...top.map(genre => {
    const button = el("button", {type:"button", "data-genre":genre.key, "aria-pressed":String(genre.key === libraryGenre)}, genre.label);
    button.addEventListener("click", () => chooseLibraryGenre(libraryGenre === genre.key ? "" : genre.key));
    return button;
  }));
  chooseLibraryGenre(genres.some(genre => genre.key === libraryGenre) ? libraryGenre : "", !preserveText);
  if (focused !== null) ([...controls.children].find(button => button.dataset.genre === focused) || genreSearch).focus();
}

function pickTypedGenre(allowAlias = false) {
  const input = genreSearch.value.trim().toLocaleLowerCase();
  if (!input) return chooseLibraryGenre("");
  const match = genreOptions.find(genre => genre.label.toLocaleLowerCase() === input);
  const key = match?.key ?? (allowAlias ? genreAliases.get(input) : null);
  if (key) chooseLibraryGenre(key);
}
genreSearch.addEventListener("input", () => {
  $("clear-library-genre").hidden = !genreSearch.value && !libraryGenre;
  pickTypedGenre();
});
$("library-genre-form").addEventListener("submit", event => {
  event.preventDefault();
  pickTypedGenre(true);
  if (matchMedia("(max-width:720px)").matches) $("view-title").focus();
});
$("clear-library-genre").addEventListener("click", () => {
  genreSearch.focus();
  chooseLibraryGenre("");
});
async function loadLibrary() {
  const version = ++libraryVersion;
  libraryDeferred = document.hidden;
  if (libraryDeferred) return;
  notice("library-error", "");
  if (!libraryFingerprint) notice("library-status", "Loading library…");
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    const { results, genres = [], genre_keys = {} } = await api("/api/library?genre_filters=1", { signal: controller.signal })
      .catch(error => { throw controller.signal.aborted ? new Error("The library request timed out.") : error; })
      .finally(() => clearTimeout(timeout));
    if (version !== libraryVersion) return;
    notice("library-status", "");
    if (document.hidden) { libraryDeferred = true; return; }
    if (!Array.isArray(results)) throw new Error("The server returned an unreadable library.");
    results.forEach(t => savedSources.add(sourceKey(t)));
    pool = [...new Map([...pool, ...results].map((r) => [sourceKey(r), r])).values()];
    const list = $("library-list"), active = document.activeElement;
    const index = [...list.children].findIndex((row) => row.contains(active));
    const fingerprint = JSON.stringify(results);
    updateSongStates();
    genreAliases = new Map(Object.entries(genre_keys).map(([label, key]) => [label.trim().toLocaleLowerCase(), key]));
    updateGenreControls(genres);
    if(fingerprint === libraryFingerprint) return;
    libraryFingerprint = fingerprint;
    list.replaceChildren(...results.map(track => el("article", {class:"library-record", "data-artist":track.channel || track.artist || "Unknown artist", "data-genre":genre_keys[track.genre || ""] || "unsorted"}, songButton(track, "library"))));
    updateSongStates();
    if (index >= 0) (list.children[Math.min(index, list.children.length - 1)]?.querySelector("button") || $("refresh-library")).focus();
    $("library-count").textContent = results.length + (results.length === 1 ? " recording" : " recordings");
    const selected = $("library-artist").value;
    const artists = [...new Set(results.map(t => t.channel || t.artist || "Unknown artist"))].sort((a,b) => a.localeCompare(b));
    $("library-artist").replaceChildren(el("option", {value:""}, "All artists"), ...artists.map(a => el("option", {value:a}, a)));
    $("library-artist").value = artists.includes(selected) ? selected : "";
    filterLibrary();
    if (!currentTrack && !queue.length) { await fillQueue(); renderQueue(); prepare(); }
  } catch (err) {
    if (version !== libraryVersion) return;
    notice("library-status", "");
    notice("library-error", err.message, {level:"error", fallback:"#refresh-library",
      action:{label:"Retry library", run:loadLibrary}});
  }
}
function filterLibrary() {
  const artist = $("library-artist").value;
  const query = $("library-filter").value.trim().toLocaleLowerCase();
  const rows = [...$("library-list").children];
  rows.forEach(row => { row.hidden = Boolean(artist && row.dataset.artist !== artist || libraryGenre && row.dataset.genre !== libraryGenre || query && !row.textContent.toLocaleLowerCase().includes(query)); });
  for (const button of $("library-genres").children) button.setAttribute("aria-pressed", String(button.dataset.genre === libraryGenre));
  const count = rows.filter(row => !row.hidden).length;
  $("library-count").textContent = count + (count === 1 ? " recording" : " recordings");
  const empty = libraryFingerprint && !count;
  notice("library-empty", empty ? (rows.length ? "No songs match these filters." : "No saved songs.") : "", {
    level:"empty", fallback:"#library-filter",
    action: rows.length ? {label:"Reset library filters", run:() => {
      $("library-filter").value = ""; $("library-artist").value = ""; chooseLibraryGenre("");
    }} : {label:"Search music", run:findMusic}
  });
}
$("library-artist").addEventListener("change", filterLibrary);
$("library-filter").addEventListener("input", filterLibrary);
$("refresh-library").addEventListener("click", loadLibrary);
try { $("include-long-mixes").checked = localStorage.getItem("music:include-long-mixes") === "true"; } catch {}
$("include-long-mixes").addEventListener("change", () => {
  try { localStorage.setItem("music:include-long-mixes", String($("include-long-mixes").checked)); } catch {}
  searchDirty = true;
});

function updateNowPlaying() {
  capturePlaybackQueue();
  queuePlaybackCheckIn();
  renderQueueTimeline();
  if (currentTrack) {
    recentSeed = {title:currentTrack.title || "", channel:currentTrack.channel || currentTrack.artist || ""};
    try { localStorage.setItem("music:last-track", JSON.stringify(recentSeed)); } catch {}
  }
  updateSongStates();
  $("now-cover").replaceChildren(cover(currentTrack));
  $("rail-cover").replaceChildren(cover(currentTrack));
  $("rail-title").textContent = displaySongTitle(currentTrack?.title) || "Choose a song";
  $("rail-artist").textContent = currentTrack?.channel || currentTrack?.artist || "";
  $("now-title").textContent = displaySongTitle(currentTrack?.title) || "Choose a song";
  $("now-artist").textContent = currentTrack?.channel || currentTrack?.artist || "";
  updateTransport();
  if ("mediaSession" in navigator && window.MediaMetadata && currentTrack) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: currentTrack.title, artist: currentTrack.channel || currentTrack.artist || "" });
  }
}
function updateTransport() {
  const player = decks[deckIndex], total = currentJob?.playback?.duration || currentTrack?.duration || player.duration;
  if ($("play").dataset.paused !== String(player.paused)) {
    updateSongStates();
    $("play").replaceChildren(playerIcon(player.paused ? "play" : "pause"));
    $("play").dataset.paused = String(player.paused);
  }
  $("play").setAttribute("aria-label", player.paused ? "Play" : "Pause");
  $("play").setAttribute("aria-busy", String($("recovery").hidden && Boolean(currentTrack && (!player.dataset.mediaUrl || (!player.paused && player.readyState < 3)))));
  $("elapsed").textContent = duration(player.currentTime) || "0:00";
  $("total").textContent = duration(total) || "0:00";
  $("seek").disabled = !player.readyState || !Number.isFinite(total) || total <= 0 || blending;
  if (Number.isFinite(total) && total > 0) {
    $("seek").max = total;
    if (!seekingPointer) $("seek").value = player.currentTime;
  }
}
for (const player of decks) for (const event of ["timeupdate", "play", "pause", "loadedmetadata", "durationchange", "ended", "waiting", "canplay"]) player.addEventListener(event, updateTransport);
$("seek").addEventListener("pointerdown", () => { seekingPointer = true; });
for (const event of ["pointerup", "pointercancel"]) window.addEventListener(event, () => {
  if (seekingPointer) { seekingPointer = false; updateTransport(); }
});
$("seek").addEventListener("blur", () => { seekingPointer = false; updateTransport(); });
$("seek").addEventListener("input", () => { decks[deckIndex].currentTime = Number($("seek").value); });
$("volume").addEventListener("input", () => {
  const value = Number($("volume").value);
  if (outputGain) outputGain.gain.value = value;
  decks.forEach((deck, i) => { if (!nodes[i]) deck.volume = value; });
});
function updateShuffle() { $("shuffle-toggle").setAttribute("aria-pressed", String($("queue-mode").value === "shuffle")); }
$("shuffle-toggle").addEventListener("click", () => {
  $("queue-mode").value = $("queue-mode").value === "shuffle" ? "order" : "shuffle";
  $("queue-mode").dispatchEvent(new Event("change"));
});
$("queue-mode").addEventListener("change", () => {
  if ($("queue-mode").value === "shuffle" && $("shuffle-toggle").getAttribute("aria-pressed") !== "true") {
    const entry = currentTrack?.playlistEntry;
    if (entry) {
      const prefix = entry.slice(0, entry.lastIndexOf(":") + 1);
      const earlier = history.filter(t => t.playlistEntry?.startsWith(prefix) && t.playlistEntry !== entry);
      history = history.filter(t => !earlier.includes(t));
      queue = [...new Map([...queue, ...earlier].map(t => [queueIdentity(t), t])).values()];
    }
    const incoming = blending ? queue.shift() : null;
    queue = shuffled(queue);
    if (incoming) queue.unshift(incoming);
    renderQueue();
  }
  updateShuffle();
});
for (const id of ["allow-new", "autoplay", "queue-mode", "fade", "dj", "volume"]) {
  try {
    const value = localStorage.getItem("music:" + id);
    if (value !== null) {
      if ($(id).type === "checkbox") $(id).checked = value === "true";
      else if ($(id).type === "select-one") { if ([...$(id).options].some((o) => o.value === value)) $(id).value = value; }
      else if (Number.isFinite(Number(value)) && Number(value) >= Number($(id).min) && Number(value) <= Number($(id).max)) $(id).value = value;
    }
  } catch { /* Playback works when browser storage is disabled. */ }
  $(id).addEventListener("change", () => { try { localStorage.setItem("music:" + id, $(id).type === "checkbox" ? $(id).checked : $(id).value); } catch {} });
}
for (const deck of decks) deck.volume = Number($("volume").value);
updateShuffle(); updateTransport(); loadLibrary();
let rememberedFade = Number($("fade").value) || 4;
$("fade-enabled").checked = Number($("fade").value) > 0;
$("fade-enabled").addEventListener("change", () => {
  if (!$("fade-enabled").checked) rememberedFade = Number($("fade").value) || rememberedFade;
  $("fade").value = $("fade-enabled").checked ? rememberedFade : 0;
  $("fade").dispatchEvent(new Event("input"));
  $("fade").dispatchEvent(new Event("change"));
});
$("fade").addEventListener("input", () => { $("fade-enabled").checked = Number($("fade").value) > 0; });
if ("mediaSession" in navigator) {
  for (const [action, fn] of Object.entries({ play: () => playHere(), pause: () => smoothPause(), nexttrack: () => advance(true), previoustrack: () => previousTrack() })) {
    try { navigator.mediaSession.setActionHandler(action, fn); } catch {}
  }
}


"use strict";
// Untrusted metadata is only ever written with textContent (via el()), never as HTML.
const $ = (id) => document.getElementById(id);
const {set: notice, toast} = window.FamilyHubNotices;
const csrf = document.querySelector('meta[name="csrf-token"]').content;


let jobTimer, pollingJobs = false, nextPreviewPoll = 0, handoff = null;
const jobPollAfter = new WeakMap();
let selectedSource = null;
let seekingPointer = false;
const songRecommendations = window.MusicRecommendations;
let historyStorage; try { historyStorage=localStorage; } catch { historyStorage={getItem:()=>null,setItem:()=>{},removeItem:()=>{}}; }
const listeningHistory = songRecommendations.createHistory(historyStorage, document.body.dataset.user || "anonymous");
let listeningSample = {source:null, time:0, seconds:0, saved:false};
function recordSkip() {
  if (currentTrack && listeningSample.source === sourceKey(currentTrack) && listeningSample.seconds >= 2 && listeningSample.seconds < 30) listeningHistory.record(currentTrack,"skipped");
}

let visibleResults = [];
let searchVersion = 0, searchController = null;
let searchQuery = "", searchOffset = null, searchLoading = false;
let typingTimer = null, playbackSearchQuery = null;

function el(tag, attrs, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, v);
  node.append(...kids);
  return node;
}

async function api(path, { method = "GET", json, form, signal, timeout, background } = {}) {
  const deadline = timeout && AbortSignal.timeout(timeout);
  if (deadline) signal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const init = { method, credentials: "same-origin", headers: { "X-CSRFToken": csrf }, signal };
  if (background) init.headers["X-FamilyHub-Activity"] = "background";
  if (json) { init.body = JSON.stringify(json); init.headers["Content-Type"] = "application/json"; }
  if (form) init.body = form;
  let res;
  try { res = await fetch(path, init); }
  catch { throw new Error(deadline?.aborted || signal?.reason?.name === "TimeoutError" ? "The server took too long. Try again." : "Cannot reach the server. Check your connection and try again."); }
  if (res.status === 401) { location.href = "/login"; throw new Error("Your session expired. Sign in and try again."); }
  let data = {};
  try { data = await res.json(); } catch {
    if (deadline?.aborted) throw new Error("The server took too long. Try again.");
  }
  if (!res.ok) {
    const detail = typeof data.error === "string" && !/\b(?:HTTP(?:\/\d+(?:\.\d+)?)?(?: status)?|status(?: code)?)\s*[:=]?\s*[45]\d{2}\b|^\s*[45]\d{2}\b/i.test(data.error) ? data.error : "";
    const error = new Error(detail || "The server could not complete the request. Try again.");
    error.status = res.status;
    throw error;
  }
  return data;
}

const duration = (s) => (typeof s === "number" && s > 0 ? Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0") : "");
function musicIcon(path) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [key, value] of Object.entries({ class: "icon", viewBox: "0 0 24 24", fill: "currentColor", stroke: "none", "stroke-width": "0", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(key, value);
  const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
  shape.setAttribute("d", path); svg.append(shape); return svg;
}

function playerIcon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "icon player-icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", "/static/player-icons.svg#" + name);
  svg.append(use);
  return svg;
}
function displaySongTitle(title) {
  const clean = String(title || "").replace(/\s*[\[(](?:(?:official )?(?:music video|audio|video|lyrics?)|hd)[\])]/gi, "").trim();
  return clean.replace(/\s+(?:\(original mix\)|\[original mix\]|[-–—]\s+original mix)$/i, "").trim() || clean || title;
}
for (const box of document.querySelectorAll(".player-title")) {
  const title = box.firstElementChild;
  const observer = new ResizeObserver(() => {
    const distance = title.offsetWidth - box.clientWidth;
    box.classList.toggle("overflows", distance > 1);
    box.style.setProperty("--title-offset", -distance + "px");
    box.style.setProperty("--title-duration", Math.max(4, distance / 24) + "s");
    box.title = title.textContent;
  });
  observer.observe(box);
  observer.observe(title);
}
function cover(track) {
  const node = el("span", {class:"cover", "aria-hidden":"true"}, playerIcon("music"));
  const id = sourceKey(track);
  const src = track?.cover_url || (/^[A-Za-z0-9_-]{11}$/.test(id || "") ? "/api/artwork/" + encodeURIComponent(id) : "");
  if (src && src.startsWith("/api/")) {
    const img = el("img", {src, alt:"", loading:"lazy"});
    img.addEventListener("error", () => img.remove(), {once:true});
    node.append(img);
  }
  return node;
}
function songButton(track, context = "queue") {
  const button = el("button", {type:"button", class:"song-primary", "data-source":sourceKey(track), "aria-label":"Play " + track.title},
    cover(track), el("span", {class:"song-text"}, el("strong", {title:track.title || ""}, displaySongTitle(track.title) || "Untitled"),
    el("small", {}, track.channel || track.artist || ""), el("span", {class:"song-next"}, "Up next")),
    el("span", {class:"storage-state", role:"img"}),
    el("span", {class:"time"}, duration(track.duration)), el("span", {class:"song-playing", "aria-hidden":"true"}, el("i"), el("i"), el("i")));
  button.addEventListener("click", () => listen(track, context === "queue", context));
  return button;
}
function searchRow(track, context = "search") {
  const add = el("button", {type:"button", class:"queue-add", "data-source":sourceKey(track), "aria-label":"Add " + track.title + " to queue", title:"Add to queue"}, musicIcon("M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"));
  add.addEventListener("click", () => {
    const key = sourceKey(track);
    if (key === sourceKey(currentTrack) || manualQueue.has(key)) return;
    queue = queue.filter(t => sourceKey(t) !== key);
    const position = queue.filter(t => manualQueue.has(sourceKey(t))).length;
    manualQueue.add(key); queue.splice(position, 0, track);
    listeningHistory.record(track,"queued");
    renderQueue(); prepare();
    toast(track.title + " added to queue.");
  });
  return el("li", {}, songButton(track, context), add);
}
function renderResults(list) {
  visibleResults = list;
  const ul = $("results"), hadFocus = ul.contains(document.activeElement);
  ul.replaceChildren(...list.map(searchRow));
  $("results-set").hidden = !list.length;
  updateSongStates();
  if(hadFocus) (ul.querySelector("button") || $("q")).focus();
}
function appendSearchResults(results) {
  const fresh = results.filter(t => !visibleResults.some(v => sourceKey(v) === sourceKey(t)));
  visibleResults.push(...fresh);
  $("results").append(...fresh.map(searchRow));
  $("results-set").hidden = !visibleResults.length;
  updateSongStates();
  return fresh;
}
$("search-form").addEventListener("submit", async e => {
  clearTimeout(typingTimer);
  searchDirty = false;
  e.preventDefault(); setView("search");
  const q = $("q").value.trim(), out = $("search-status");
  if(!q) { notice(out, "Enter a song or artist.", {level:"warning"}); $("q").focus(); return; }
  if (e.submitter && matchMedia("(pointer: coarse)").matches) $("content").focus({preventScroll:true});
  const version = ++searchVersion;
  searchQuery = q; searchOffset = null; $("load-more-search").hidden = true;
  searchController?.abort(); searchController = new AbortController();
  const signal = AbortSignal.any([searchController.signal, AbortSignal.timeout(150000)]);
  notice(out, "Searching…", {quiet:true});
  $("pick").setAttribute("aria-busy", "true");
  $("search-form").classList.add("is-searching");
  try {
    const json = {query:q, include_long:$("include-long-mixes").checked};
    let page = await api("/api/search", {method:"POST", json, signal});
    if (version !== searchVersion) return;
    renderResults(page.results);
    while (page.complete === false) {
      await new Promise(resolve => setTimeout(resolve, 500));
      if (version !== searchVersion) return;
      page = await api("/api/search", {method:"POST", json, signal, background:true});
      if (version !== searchVersion) return;
      appendSearchResults(page.results);
    }
    searchOffset = page.next_offset ?? null; $("load-more-search").hidden = searchOffset === null;
    if (visibleResults.length) notice(out, visibleResults.length + " songs", {quiet:true});
    else notice(out, "No songs match this search.", {level:"empty", fallback:"#view-title",
      action:{label:"Edit search", run:() => $("q").focus()}});
  } catch (error) {
    if (version === searchVersion) {
      notice(out, error.message, {level:"error", fallback:"#view-title",
        action:{label:"Retry search", run:() => $("search-form").requestSubmit()}});
      if (document.activeElement === $("content")) $("q").focus({preventScroll:true});
    }
  }
  finally { if(version === searchVersion) { $("pick").setAttribute("aria-busy", "false"); $("search-form").classList.remove("is-searching"); } }
});
$("q").addEventListener("input", () => {
  clearTimeout(typingTimer); searchController?.abort(); ++searchVersion;
  $("clear-search").hidden = !$("q").value;
  $("pick").setAttribute("aria-busy", "false"); $("search-form").classList.remove("is-searching");
  if ($("q").value.trim().length >= 2) typingTimer = setTimeout(() => $("search-form").requestSubmit(), 450);
  else { searchQuery = ""; searchOffset = null; renderResults([]); notice("search-status", ""); $("load-more-search").hidden = true; }
});
$("clear-search").addEventListener("click", () => { $("q").value = ""; $("q").dispatchEvent(new Event("input")); $("q").focus(); });

// ---- status ----
function playbackNotice(message, level = "info", recovery = false) {
  notice("status-text", message, {level});
  const controls = $("recovery");
  controls.hidden = !recovery;
  if (controls.parentElement !== $("status-text")) $("status-text").append(controls);
}
function showJob(job) {
  statusJob = job;
  if (rememberSaved(job)) loadLibrary();
  updateSongStates();
  const active = unfinished(job);
  $("cancel").hidden = !active;
  $("retry").disabled = !(job.media_url || job.fallback_url || job.source_id);
  $("status").hidden = false;
  $("busy").hidden = !active;
  const player = decks[deckIndex], primary = job.media_url, fallback = job.fallback_url;
  const failed = !active && !primary && !fallback;
  $("retry").hidden = !failed;
  const cancelled = job.state === "cancelled";
  playbackNotice(cancelled ? "Playback preparation was cancelled." : failed ? "Playback could not be prepared." : active ? "Preparing playback…" : "",
    cancelled ? "warning" : failed ? "error" : "info", failed || active);
  configureAudio(player, job);
  if (player.dataset.failed === "true") {
    recoverPlayback(player);
  } else if (!player.dataset.mediaUrl && (primary || fallback)) {
    loadPlayback(player, primary || fallback, !primary);
    player.hidden = false;
  }
  updateTransport();
}

const unfinished = job => job?.state === "running" || job?.state === "queued";

// Stable decks: search, queue edits and status updates never replace an audio element.
const decks = [$("preview-player"), $("next-player")];
let deckIndex = 0, currentJob = null, statusJob = null, currentTrack = null, requestVersion = 0;
let playAction = null, nextStreamFailure = null;
let queue = [], pool = [], history = [], skipped = [], heard = new Set(), prepared = new Map();
let wantPlayback = false, startPosition = null;
let repeatMode = "off";
const savedSources = new Set();
const manualQueue = new Set();
const requestedTrack = track => track.handoffEntry || manualQueue.has(sourceKey(track));
let recentSeed = null;
try {
  const stored = JSON.parse(localStorage.getItem("music:last-track"));
  if (stored && typeof stored.title === "string" && typeof stored.channel === "string") recentSeed = stored;
} catch { /* First visit or unavailable browser storage. */ }
let masterGain = null, outputGain = null, pauseVersion = 0;
let audioContext = null, gains = [], levels = [], nodes = [], blending = false, plan = null, planKey = "", planPending = false;
let prepareVersion = 0;
let blendVersion = 0;
function sourceKey(track) {
  if (track?.id) return track.id;
  try { return new URL(track.url).searchParams.get("v") || track.url; }
  catch { return track?.url; } // The API validates pasted links; queue rendering must remain usable.
}
const preparedJob = (track) => prepared.get(sourceKey(track));
const failedPreparation = job => job && !job.media_url && !job.fallback_url && !unfinished(job);

function playbackStage(action, stage) {
  if (!action || action.stages.has(stage)) return;
  const elapsed_ms = Math.round(performance.now() - action.started);
  if (elapsed_ms > 3600000) return;
  action.stages.add(stage);
  fetch("/api/playback/diagnostics", {method:"POST", credentials:"same-origin", keepalive:true,
    headers:{"Content-Type":"application/json", "X-CSRFToken":csrf, "X-FamilyHub-Activity":"background"},
    body:JSON.stringify({action:action.id, stage, elapsed_ms})}).catch(() => {});
}
function beginPlayback() {
  const action = {id:crypto.randomUUID().replaceAll("-", ""), started:performance.now(), stages:new Set()};
  playbackStage(action, "play");
  return action;
}
function discardMedia(player) {
  clearTimeout(player.startDeadline);
  delete player.dataset.mediaUrl;
  delete player.dataset.failed;
  player.pause();
  player.hls?.destroy(); player.hls = null;
  player.removeAttribute("src"); player.load();
}
function unlock() {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!audioContext && AudioContext) {
    try {
      audioContext = new AudioContext();
      masterGain = audioContext.createGain();
      outputGain = audioContext.createGain();
      outputGain.gain.value = Number($("volume").value);
      masterGain.connect(outputGain).connect(audioContext.destination);
      decks.forEach((deck, i) => {
        const node = audioContext.createMediaElementSource(deck); nodes.push(node);
        const gain = audioContext.createGain(); gain.gain.value = i === deckIndex ? 1 : 0;
        const level = audioContext.createGain(); levels.push(level);
        node.connect(level).connect(gain).connect(masterGain); gains.push(gain);
        deck.volume = 1;
      });
    } catch { notice("mix-state", "Audio mixing is unavailable. Tracks play separately.", {level:"warning"}); }
  }
  if (audioContext?.state === "suspended") audioContext.resume().catch(() => {});
}
function attach(player, url) {
  if (player.dataset.mediaUrl === url) return;
  discardMedia(player);
  player.dataset.mediaUrl = url;
  player.dataset.cued = "false"; delete player.dataset.failed;
  // Prefer MSE for growing EVENT playlists; Chromium's native path can stall at the first segment.
  if (window.Hls?.isSupported()) {
    const hls = new Hls({ enableWorker: false, startPosition: 0, maxBufferLength: 12, maxMaxBufferLength: 12, backBufferLength: 12,
      loader: window.MusicPrefixCache ? MusicPrefixCache.loader(Hls.DefaultConfig.loader) : Hls.DefaultConfig.loader });
    player.hls = hls; hls.loadSource(url); hls.attachMedia(player);
    hls.on(Hls.Events.ERROR, (_, data) => {
      if (data.fatal && player.hls === hls) mediaFailed(player);
    });
  } else if (player.canPlayType("application/vnd.apple.mpegurl")) player.src = url;
  else {
    mediaFailed(player);
  }
}
function configureAudio(player, job) {
  player.playbackProfile = job?.playback || {};
  const level = levels[decks.indexOf(player)];
  if (level) level.gain.setTargetAtTime(10 ** ((player.playbackProfile.gain_db ?? -6) / 20), audioContext.currentTime, .2);
}
function cueAudio(player) {
  if (player.dataset.cued === "true" || player.readyState < 1) return;
  const start = player.playbackProfile?.start || 0;
  if (player.currentTime < start) player.currentTime = start;
  player.dataset.cued = "true";
}
function startPlayback(player) {
  const resuming = startPosition !== null;
  if (startPosition !== null) {
    if (player.readyState < 1) return;
    player.dataset.cued = "true";
    player.currentTime = Math.min(startPosition, Number.isFinite(player.duration) ? player.duration : startPosition);
    startPosition = null;
  }
  if (wantPlayback) {
    const version = requestVersion;
    const playback = safePlay(player);
    // play() can unpause immediately, before the event that reports the local action.
    if (!player.paused && localPlayPending !== null) markPlaybackStarted();
    playback.then(played => {
      if (!played && resuming && version === requestVersion && wantPlayback && player.paused) {
        showHandoffMessage("Press Play to continue on this device.");
      }
    });
  }
}

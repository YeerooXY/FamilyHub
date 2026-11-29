import { fixed, text as t } from "./strings.js";

// Player controls. movies.js owns the video, Jellyfin and progress reporting.

import { attachSound, soundPanelWanted, SOUND_MODES, MAX_VOLUME } from "./movie-sound.js";
import { AUDIO_DELAY_LIMIT, AUDIO_DELAY_STEP } from "./movie-audio-sync.js";

const SVG = "http://www.w3.org/2000/svg";
const subtitleSizeKey = "familyhub.movie.subtitle-size";
const subtitleSizes = [["small", "Small"], ["medium", "Medium"], ["large", "Large"]];
const subtitleBackgrounds = [["none", "None"], ["shadow", "Shadow"], ["box", "Box"]];
const paths = {
    back: "M15 5l-7 7 7 7",
    close: "M6 6l12 12M18 6L6 18",
    check: "M5 12l4 4 10-10",
    download: "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
    resync: ["M4 11a8 8 0 0 1 13-6l3 3m0-5v5h-5", "M20 13a8 8 0 0 1-13 6l-3-3m0 5v-5h5"],
    minus: "M5 12h14",
    plus: "M5 12h14m-7-7v14",
    reset: "M4 11a8 8 0 1 1 2 7M4 5v6h6",
    play: "M8 4.5v15l12-7.5z",
    pause: "M5.5 4h4v16h-4zM14.5 4h4v16h-4z",
    skip: ["M12 5a8 8 0 1 1-7.4 5", "M14.5 2.5L12 5l2.5 2.5"],
    next: ["M5 5v14l10-7z", "M19 5v14"],
    episodes: ["M8 4h12v12H8z", "M4 8v12h12"],
    chapters: ["M12 6v14M12 6C9 3 5 3 2 4v14c4-1 7-1 10 2 3-3 6-3 10-2V4c-3-1-7-1-10 2", "M5 8h3m-3 4h3m8-4h3m-3 4h3"],
    subtitles: ["M4 5h16v11h-9l-4 4v-4H4z", "M7 9h10M7 12h6"],
    style: ["M4 8h16M4 16h16", "M9 5v6M15 13v6"],
    sound: ["M4 9v6h4l5 4V5L8 9z", "M16.5 9a4.5 4.5 0 0 1 0 6"],
    soundOff: ["M4 9v6h4l5 4V5L8 9z", "M17 9.5l4 5M21 9.5l-4 5"],
    expand: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
    collapse: "M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"
};
const timingLabels = new Map([
    ["audio", "Synced to the film's dialogue"],
    ["embedded", "Synced to the film's English subtitles"],
    ["english", "Timed to the English track"],
    ["release", "Timing from the release"],
    ["offset", "Shifted to the film's start"]
]);

function subtitleTimingLabel(timing) {
    return timing?.running ? t("Checking timing") : t(timingLabels.get(timing?.method)) ??
        (timing?.sidecar || timing?.method != null ? t("Timing not checked") : "");
}

export function formatMovieBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return t("Unavailable");
    if (!bytes) return "0 MB";
    if (bytes < 1e6) return "< 1 MB";
    return bytes < 1e9 ? t("{0} MB", Math.round(bytes / 1e6)) : t("{0} GB", fixed(bytes / 1e9, 1));
}

function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
}

function icon(shape, { flip = false, label = "" } = {}) {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.setAttribute("class", "movie-icon");
    // Only the arrow mirrors; the number stays readable.
    const group = document.createElementNS(SVG, "g");
    if (flip) group.setAttribute("transform", "translate(24 0) scale(-1 1)");
    for (const d of [shape].flat()) {
        const path = document.createElementNS(SVG, "path");
        path.setAttribute("d", d);
        group.append(path);
    }
    svg.append(group);
    if (label) {
        const text = document.createElementNS(SVG, "text");
        text.setAttribute("x", "12");
        text.setAttribute("y", "16");
        text.setAttribute("text-anchor", "middle");
        text.setAttribute("class", "movie-icon-number");
        text.textContent = label;
        svg.append(text);
    }
    return svg;
}

export function clock(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
    const total = Math.floor(seconds), h = Math.floor(total / 3600), m = Math.floor(total % 3600 / 60), s = total % 60;
    return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

function placeRangeTip(range, tip, fraction, thumbWidth) {
    const width = range.getBoundingClientRect().width;
    const half = tip.offsetWidth / 2;
    const center = thumbWidth / 2 + fraction * (width - thumbWidth);
    tip.style.left = Math.min(Math.max(center, half), Math.max(half, width - half)) + "px";
}

// Subtitles are drawn here, not by the browser: the browser puts them at the bottom of the whole video box, which is far
// below the picture on a phone held upright and under the seek bar while the controls show. YouTube's ">>" speaker marks go.
export function cleanCue(text) {
    return String(text ?? "").replace(/<[^>]+>/g, "").split("\n").map(line => line.replace(/^\s*(?:&gt;|>){2,}\s*/, "").trim()).filter(Boolean).join("\n");
}
// Distance from the bottom of the window to the bottom edge of the subtitle block, in pixels.
export function subtitleBottom({ width, height, videoWidth, videoHeight, barTop = null }) {
    const scale = videoWidth && videoHeight ? Math.min(width / videoWidth, height / videoHeight) : 1;
    const picture = videoWidth && videoHeight ? videoHeight * scale : height;
    const pictureBottom = (height + picture) / 2;
    let edge = pictureBottom - Math.max(12, picture * 0.05);
    if (barTop !== null) edge = Math.min(edge, barTop - 8);
    return Math.max(8, Math.round(height - edge));
}

// Hides sound descriptions from a cue at render time; the subtitle file is never edited. Only whole lines go: a line of bracketed
// descriptions, a line of music notes, or a capitalised speaker label ("NARRATOR: "). Brackets or lyrics inside a sentence stay.
export function hideSoundDescriptions(text) {
    return String(text ?? "")
        .replace(/^[ \t]*(?:-[ \t]*)?(?:[[(][^[\]()]*[\])][ \t]*)+$/gm, "")
        .split("\n")
        .map(line => /^[\s♪♫♬#*]*$/.test(line) && /[♪♫♬]/.test(line) ? "" :
            line.replace(/^(\s*(?:-\s*)?)[A-Z][A-Z .'-]{1,24}:\s+/, "$1"))
        .filter(line => line.trim() && !/^\s*(?:-\s*)?[A-Z][A-Z .'-]{1,24}:\s*$/.test(line))
        .join("\n");
}

export function watchPlayerIdle(surface, signal, onIdle, onWake) {
    let timer;
    function hide() {
        clearTimeout(timer);
        surface.classList.add("movie-cursor-idle");
        onIdle?.();
    }
    function show(delay = 3000) {
        surface.classList.remove("movie-cursor-idle");
        onWake?.();
        clearTimeout(timer);
        timer = setTimeout(hide, delay);
    }
    // Hiding the controls changes what is under a still cursor, and the browser then sends a
    // pointermove without any movement. Only real movement wakes the controls, or they never hide.
    let lastX = null, lastY = null;
    surface.addEventListener("pointermove", event => {
        if (event.clientX === lastX && event.clientY === lastY) return;
        lastX = event.clientX;
        lastY = event.clientY;
        show();
    }, {passive: true, signal});
    for (const type of ["pointerdown", "touchstart", "focusin", "focusout"])
        surface.addEventListener(type, () => show(), {passive: true, signal});
    document.addEventListener("keydown", event => {
        if (surface.contains(event.target) || event.target === document.body) show();
    }, {capture: true, signal});
    signal.addEventListener("abort", () => {
        clearTimeout(timer);
        surface.classList.remove("movie-cursor-idle");
    }, {once: true});
    show();
    return {hide, show};
}

/**
 * @param {object} ctx
 * @param {HTMLVideoElement} ctx.media
 * @param {HTMLElement} ctx.surface  element that goes fullscreen (the player section)
 * @param {HTMLButtonElement} ctx.back  the close control, named "Back to movies"
 * @param {string} ctx.title @param {string} [ctx.kicker]
 * @param {HTMLSelectElement} ctx.audioPick  labelled audio select
 * @param {HTMLSelectElement} ctx.subtitlePick  labelled subtitle select
 * @param {HTMLElement} ctx.notice  status line for track fallbacks
 * @param {AbortSignal} ctx.signal  aborts every listener
 */
// How the user last interacted before the player opened: a player started by a click or tap begins in pointer mode,
// so its controls hide on schedule instead of waiting for a keyboard focus ring that was never shown.
let openedByPointer = false;
if (typeof document !== "undefined") {
    document.addEventListener("pointerdown", () => { openedByPointer = true; }, {capture: true, passive: true});
    document.addEventListener("keydown", () => { openedByPointer = false; }, {capture: true});
}

export function buildPlayerUi(ctx) {
    const { media, surface, back, signal } = ctx;
    const stylesheet = new URL("./movie-player.css", import.meta.url).href;
    if (![...document.styleSheets].some(sheet => sheet.href === stylesheet) &&
        !document.head.querySelector("link[data-movie-player]")) {
        const link = make("link");
        Object.assign(link, { rel: "stylesheet", href: stylesheet });
        link.dataset.moviePlayer = "";
        document.head.append(link);
    }
    const root = make("div", "movie-ui");
    if (openedByPointer) root.classList.add("movie-pointer");
    let dragging = false, openSheet = null, nextEpisode = null;
    let segments = [], segmentsReady = false, activeSkip, skipOpener, lastInteraction = -Infinity;
    const skipped = new Set();
    const skipLabels = {Intro: "intro", Recap: "recap", Outro: "credits"};

    const button = (className, label, shape, options, run) => {
        const b = make("button", className);
        b.type = "button";
        b.setAttribute("aria-label", label);
        if (shape) b.append(icon(shape, options));
        b.addEventListener("click", run, { signal });
        return b;
    };

    // Top: one Back control at the left, centred title.
    const top = make("div", "movie-ui-top");
    const heading = make("div", "movie-ui-heading");
    if (ctx.kicker) heading.append(make("p", "movie-ui-kicker", ctx.kicker));
    heading.append(make("h2", "movie-ui-title", ctx.title));
    back.classList.add("movie-ui-back");
    back.setAttribute("aria-label", t("Back to movies"));
    back.replaceChildren(icon(paths.back));
    top.append(back, heading);

    const skip = (seconds) => {
        const end = Number.isFinite(media.duration) ? media.duration : Infinity;
        media.currentTime = Math.min(Math.max(0, media.currentTime + seconds), end);
        show();
    };
    const toggle = () => {
        const starting = media.paused;
        if (starting) media.play().catch(() => {}); else media.pause();
        show(starting ? 1000 : undefined);
    };
    const rewind = button("movie-ui-skip", t("Back 10 seconds"), paths.skip, { label: "10" }, () => skip(-10));
    const forward = button("movie-ui-skip", t("Forward 10 seconds"), paths.skip, { flip: true, label: "10" }, () => skip(10));
    const playPause = button("movie-ui-play", t("Play"), paths.play, {}, toggle);
    const spinner = make("div", "movie-ui-spinner");
    spinner.hidden = media.readyState >= 3;
    spinner.setAttribute("role", "status");
    const spinnerLabel = make("span", "movie-player-sr", t("Loading"));
    spinner.append(spinnerLabel);
    const mid = make("div", "movie-ui-mid");
    mid.append(playPause, rewind, forward);

    const elapsed = make("span", "movie-ui-elapsed", "0:00");
    const seek = make("input", "movie-seek");
    seek.type = "range";
    seek.min = "0";
    seek.max = "1";
    seek.step = "any";
    seek.value = "0";
    seek.setAttribute("aria-label", t("Seek"));
    const remaining = make("span", "movie-ui-remaining", "0:00");
    remaining.title = t("Time remaining");
    const tip = make("span", "movie-seek-tip");
    tip.hidden = true;
    tip.setAttribute("aria-hidden", "true");
    const previewFrame = make("span", "movie-seek-frame"), tipTime = make("span");
    previewFrame.hidden = true;
    tip.append(previewFrame, tipTime);
    const chapterTrack = make("span", "movie-chapter-track");
    chapterTrack.hidden = true;
    chapterTrack.setAttribute("aria-hidden", "true");
    const seekWrap = make("div", "movie-seek-wrap");
    seekWrap.append(chapterTrack, seek, tip);
    const seekRow = make("div", "movie-ui-seekrow");
    seekRow.append(elapsed, seekWrap, remaining);

    const fullscreenElement = () => document.fullscreenElement ?? document.webkitFullscreenElement;
    const isFullscreen = () => ctx.isFullscreen?.() ?? fullscreenElement() === surface;
    let fullscreenPending = false;
    async function toggleFullscreen() {
        if (fullscreen.hidden || fullscreenPending) return;
        const focused = document.activeElement;
        const on = !isFullscreen();
        fullscreenPending = true;
        try {
            if (ctx.setFullscreen) {
                if (!await ctx.setFullscreen(on)) throw Error();
            } else if (on) {
                await (surface.requestFullscreen ?? surface.webkitRequestFullscreen).call(surface, { navigationUI: "hide" });
            } else {
                await (document.exitFullscreen ?? document.webkitExitFullscreen).call(document);
            }
        } catch {
            if (!signal.aborted) failure.textContent = on ? t("Could not enter full screen. Try again.") : t("Could not exit full screen. Try again.");
        } finally {
            fullscreenPending = false;
        }
        if (signal.aborted) return;
        syncFullscreen();
        if (document.activeElement === document.body)
            (root.contains(focused) ? focused : playPause).focus({ preventScroll: true });
        show();
    }
    const fullscreen = button("movie-ui-action", t("Full screen"), paths.expand, {}, toggleFullscreen);
    const fullscreenAvailable = !/iPhone|iPod/.test(navigator.userAgent) &&
        (ctx.fullscreenEnabled || document.fullscreenEnabled || document.webkitFullscreenEnabled);
    const episodesButton = button("movie-ui-action", t("Episodes"), paths.episodes, {}, () => toggleSheet("episodes"));
    episodesButton.hidden = true;
    const chapterStrip = make("div", "movie-chapter-strip");
    chapterStrip.hidden = true;
    chapterStrip.setAttribute("role", "group");
    chapterStrip.setAttribute("aria-label", t("Chapter list"));
    const chaptersButton = button("movie-ui-action", t("Chapters"), paths.chapters, {}, () => setChapterStrip(chapterStrip.hidden));
    chaptersButton.setAttribute("aria-expanded", "false");
    chaptersButton.hidden = true;
    const tracksButton = button("movie-ui-action", t("Audio & Subtitles"), paths.subtitles, {}, () => toggleSheet("audio"));
    const styleButton = button("movie-ui-action", t("Sound & subtitle style"), paths.style, {}, () => toggleSheet("style"));
    const sound = soundPanelWanted() ? attachSound(media, { signal }) : null;
    root.classList.toggle("movie-hardware-volume", !sound);
    const nextButton = button("movie-ui-action", t("Next episode"), paths.next, {}, playNext);
    nextButton.hidden = true;
    const actions = make("div", "movie-ui-actions");
    actions.append(episodesButton, nextButton, tracksButton, styleButton, chaptersButton, fullscreen);
    const transport = make("div", "movie-ui-transport");
    transport.append(mid, actions);
    const bottom = make("div", "movie-ui-bottom");
    bottom.append(chapterStrip, seekRow, transport);
    const skipSegment = button("movie-segment-skip", t("Skip intro"), null, {}, () => jumpSegment(activeSkip));
    skipSegment.hidden = true;
    skipSegment.tabIndex = -1;
    skipSegment.setAttribute("aria-hidden", "true");

    const nextCard = make("section", "movie-next-card");
    nextCard.setAttribute("aria-label", t("Next episode"));
    nextCard.hidden = true;
    const nextStill = make("div", "movie-next-still"), nextDetails = make("div", "movie-next-details");
    const nextNumber = make("p", "movie-next-number"), nextTitle = make("h3", "movie-next-title");
    const nextOverview = make("p", "movie-next-overview");
    const nextCount = make("span", "movie-next-count");
    nextCount.setAttribute("aria-hidden", "true");
    const playNow = button("movie-next-primary", t("Play now"), null, {}, playNext);
    playNow.append(nextCount, make("span", "", t("Play now")));
    const watchCredits = button("movie-next-dismiss", t("Watch credits"), null, {}, () => {
        dismissedNext = true;
        hideNext();
    });
    watchCredits.textContent = t("Watch credits");
    nextDetails.append(nextNumber, nextTitle, nextOverview, playNow, watchCredits);
    nextCard.append(nextStill, nextDetails);
    let nextTimer, nextRunningAt, nextRemaining = 10000, dismissedNext = false, hoveringNext = false;

    const guide = make("section", "movie-parental-guide");
    guide.setAttribute("aria-label", t("Parental guide"));
    guide.hidden = true;
    const guideBadge = make("div", "movie-guide-badge"), guideCategories = make("ul", "movie-guide-categories");
    guideCategories.setAttribute("role", "list");
    guide.append(guideBadge, guideCategories);
    const guideAnnouncement = make("p", "movie-player-sr");
    guideAnnouncement.setAttribute("role", "status");
    let guideTimer;

    function jumpSegment(row, automatic = false) {
        if (!row) return;
        const key = `${row.Type}:${row.StartTicks}:${row.EndTicks}`;
        if (automatic) skipped.add(key);
        let end = row.EndTicks;
        for (const adjacent of segments) {
            if (adjacent.Type === row.Type && adjacent.StartTicks <= end) end = Math.max(end, adjacent.EndTicks);
        }
        try {
            media.currentTime = Math.min(end / 1e7, duration());
            if (automatic) showShortcut(t("Skipped {0}", t(skipLabels[row.Type])));
            updatePlaybackOverlays();
        } catch {
            ctx.segmentSeekFailed?.();
            if (!automatic) showShortcut(t("Could not skip. Try again."));
        }
    }
    function updateSkip(row) {
        if (activeSkip === row) return;
        const wasVisible = Boolean(activeSkip);
        activeSkip = row;
        if (row) {
            const label = t("Skip {0}", t(skipLabels[row.Type]));
            skipSegment.textContent = label;
            skipSegment.setAttribute("aria-label", label);
            skipSegment.hidden = false;
            skipSegment.removeAttribute("aria-hidden");
            skipSegment.tabIndex = 0;
            skipSegment.classList.add("is-visible");
            const focused = document.activeElement;
            if (!wasVisible && innerWidth >= 1600 && !sound && !openSheet && !dragging && retry.hidden &&
                !surface.querySelector("dialog[open]") && performance.now() - lastInteraction > 3000 &&
                [playPause, surface, document.body].includes(focused)) {
                skipOpener = focused === playPause ? playPause : null;
                root.classList.remove("movie-pointer");
                skipSegment.focus({preventScroll: true});
            }
        } else {
            if (document.activeElement === skipSegment) {
                show();
                (skipOpener || playPause).focus({preventScroll: true});
            }
            skipOpener = null;
            skipSegment.tabIndex = -1;
            skipSegment.setAttribute("aria-hidden", "true");
            skipSegment.classList.remove("is-visible");
        }
    }

    function updateNextCountdown() {
        clearTimeout(nextTimer);
        const now = performance.now();
        if (nextRunningAt != null) nextRemaining = Math.max(0, nextRemaining - (now - nextRunningAt));
        nextRunningAt = undefined;
        if (nextCard.hidden || !ctx.autoNext) return;
        const seconds = Math.ceil(nextRemaining / 1000);
        if (nextCount.textContent !== String(seconds)) {
            nextCount.textContent = String(seconds);
            nextCount.style.setProperty("--movie-next-turn", `${seconds / 10}turn`);
        }
        if (hoveringNext || nextCard.contains(document.activeElement) || openSheet || document.hidden ||
            surface.querySelector("dialog[open]") || media.paused && !media.ended || media.seeking) return;
        if (nextRemaining === 0) { playNext(); return; }
        nextRunningAt = now;
        nextTimer = setTimeout(updateNextCountdown, nextRemaining - (seconds - 1) * 1000);
    }
    function hideNext() {
        if (nextCard.hidden) return;
        if (nextEpisode) nextButton.hidden = false;
        if (nextCard.contains(document.activeElement)) {
            show();
            (nextEpisode ? nextButton : playPause).focus({preventScroll: true});
        }
        nextCard.hidden = true;
        hoveringNext = false;
        updateNextCountdown();
        nextRemaining = 10000;
    }
    function playNext() {
        if (!nextEpisode) return;
        const {play} = nextEpisode;
        dismissedNext = true;
        hideNext();
        play();
    }
    for (const type of ["pointerenter", "pointerleave"]) nextCard.addEventListener(type, event => {
        if (event.pointerType === "touch") return;
        hoveringNext = type === "pointerenter";
        updateNextCountdown();
    }, {signal});
    let lastPointer = "";
    document.addEventListener("pointerdown", event => { lastPointer = event.pointerType; }, {signal, capture: true});
    document.addEventListener("pointermove", event => { lastPointer = event.pointerType; }, {signal, capture: true, passive: true});
    nextCard.addEventListener("focusin", updateNextCountdown, {signal});
    nextCard.addEventListener("focusout", () => queueMicrotask(() => {
        if (!signal.aborted) updateNextCountdown();
    }), {signal});
    document.addEventListener("visibilitychange", updateNextCountdown, {signal});

    function updatePlaybackOverlays() {
        const total = duration(), at = Math.min(total, media.currentTime) * 1e7;
        const within = row => row.StartTicks <= at && at < row.EndTicks;
        const currentSegment = total && segments.find(row => skipLabels[row.Type] && within(row));
        const auto = currentSegment && ((currentSegment.Type === "Intro" && ctx.autoSkipIntro) ||
            (currentSegment.Type === "Recap" && ctx.autoSkipRecap));
        if (auto && !media.paused && !media.seeking &&
            !skipped.has(`${currentSegment.Type}:${currentSegment.StartTicks}:${currentSegment.EndTicks}`)) {
            jumpSegment(currentSegment, true);
            return;
        }
        const outros = segments.filter(row => row.Type === "Outro");
        const inOutro = outros.length ? outros.some(row => within(row) ||
            media.ended && row.StartTicks <= at && row.EndTicks >= at - 1e6) :
            total > 0 && media.currentTime >= total - 30;
        const offerNext = nextEpisode && !dismissedNext && segmentsReady && inOutro && !openSheet;
        // The next-episode card already offers "Play now" and "Watch credits"; a third "Skip credits" choice would compete with it.
        updateSkip(currentSegment && !(offerNext && currentSegment.Type === "Outro") ? currentSegment : undefined);
        if (!offerNext) {
            hideNext();
        } else if (nextCard.hidden) {
            nextCard.hidden = false;
            if (document.activeElement === nextButton) playNow.focus({preventScroll: true});
            nextButton.hidden = true;
            // Touch screens leave a sticky :hover after a tap; only a real mouse pauses the countdown by hovering.
            hoveringNext = lastPointer === "mouse" && nextCard.matches(":hover");
            updateNextCountdown();
        }
    }

    function startGuide(badge, levels) {
        const categories = {violence: t("Violence"), language: t("Language"), frightening: t("Frightening scenes"), nudity: t("Nudity")};
        const spoken = [];
        if (badge) {
            guideBadge.append(badge);
            spoken.push(badge.getAttribute("aria-label"));
        }
        for (const [key, label] of Object.entries(categories)) {
            const level = levels?.[key];
            const steps = ["none", "mild", "moderate", "severe"].indexOf(level);
            if (steps < 0) continue;
            const row = make("li", "movie-guide-category");
            row.setAttribute("aria-label", `${label}: ${level}`);
            const name = make("span", "", label), marks = make("span", "movie-guide-marks");
            name.setAttribute("aria-hidden", "true");
            marks.setAttribute("aria-hidden", "true");
            for (let index = 0; index < 3; index++) marks.append(make("span", index < steps ? "is-filled" : ""));
            row.append(name, marks);
            guideCategories.append(row);
            spoken.push(row.getAttribute("aria-label"));
        }
        if (!spoken.length) return;
        guide.hidden = false;
        guideAnnouncement.textContent = spoken.join(". ");
        guideTimer = setTimeout(() => {
            guide.hidden = true;
            guideAnnouncement.textContent = "";
        }, 6000);
    }

    // Sheets: Audio & Subtitles and Episodes. One is open at a time; each has one named close control.
    const sheets = {};
    function makeSheet(name, heading, closeLabel, opener) {
        const sheet = make("div", "movie-sheet");
        sheet.hidden = true;
        sheet.setAttribute("role", "dialog");
        sheet.setAttribute("aria-label", heading);
        sheet.setAttribute("aria-modal", "true");
        const head = make("div", "movie-sheet-head");
        const close = button("movie-sheet-close", closeLabel, paths.close, {}, closeSheet);
        head.append(make("h3", "", heading), close);
        const body = make("div", "movie-sheet-body");
        sheet.append(head, body);
        sheets[name] = { node: sheet, body, close, opener };
        return sheet;
    }
    const audioSheet = makeSheet("audio", t("Audio & Subtitles"), t("Close audio and subtitles"), tracksButton);
    audioSheet.classList.add("movie-sheet-tracks");
    const audio = make("section", "movie-track-col");
    const subtitles = make("section", "movie-track-col");
    const searchStatus = make("p", "movie-subtitle-status");
    searchStatus.setAttribute("role", "status");
    audio.append(make("h4", "", t("Audio")));
    subtitles.append(make("h4", "", t("Subtitles")));
    sheets.audio.body.append(audio, subtitles);
    const styleSheet = makeSheet("style", t("Sound & subtitle style"), t("Close sound and subtitle style"), styleButton);
    styleSheet.classList.add("movie-sheet-tracks", "movie-sheet-style");
    const soundSection = make("section", "movie-track-col");
    const episodesSheet = makeSheet("episodes", t("Episodes"), t("Close episodes"), episodesButton);
    bottom.append(episodesSheet);
    let loadOutputs = async () => {};
    if (sound) {
        const volumeRow = make("div", "movie-volume");
        const mute = button("movie-ui-action", t("Mute"), paths.sound, {}, () => sound.toggleMute());
        const volumeWrap = make("div", "movie-volume-track");
        const volume = make("input", "movie-sound-slider");
        Object.assign(volume, { type: "range", min: 0, max: MAX_VOLUME * 100, step: 1 });
        volume.setAttribute("aria-label", t("Volume"));
        const readout = make("span", "movie-volume-tip");
        readout.setAttribute("aria-hidden", "true");
        const hint = make("p", "movie-sound-hint", t("Volume above 100% can distort."));
        hint.id = "movie-volume-boost-hint";
        volumeWrap.append(volume, readout, hint);
        volumeRow.append(mute, volumeWrap);
        mid.append(volumeRow);
        const options = (heading, label) => {
            const column = make("div", "movie-track-col");
            const list = make("div", "movie-track-list");
            list.setAttribute("role", "radiogroup");
            list.setAttribute("aria-label", label);
            column.append(make("h4", "", heading), list);
            return { column, list };
        };
        const modes = options(t("Sound mode"), t("Sound mode")), outputs = options(t("Output"), t("Sound output"));
        const modeRows = SOUND_MODES.map(([id, name]) => {
            const row = make("button", "movie-track-option", t(name));
            row.type = "button";
            row.setAttribute("role", "radio");
            row.dataset.value = id;
            row.addEventListener("click", () => { sound.set({ mode: id }); modes.list.querySelector("[aria-checked='true']")?.focus(); }, { signal });
            modes.list.append(row);
            return row;
        });
        function placeVolumeTip() {
            placeRangeTip(volume, readout, Number(volume.value) / Number(volume.max), 12);
        }
        const paint = state => {
            volume.value = state.muted ? 0 : Math.round(state.volume * 100);
            readout.textContent = (state.muted ? 0 : Math.round(state.volume * 100)) + "%";
            volume.setAttribute("aria-valuetext", readout.textContent);
            volume.style.setProperty("--pct", Number(volume.value) / Number(volume.max) * 100 + "%");
            placeVolumeTip();
            mute.setAttribute("aria-label", state.muted ? t("Unmute") : t("Mute"));
            mute.setAttribute("aria-pressed", String(state.muted));
            mute.replaceChildren(icon(state.muted || state.volume === 0 ? paths.soundOff : paths.sound));
            hint.hidden = state.muted || state.volume <= 1;
            if (hint.hidden) volume.removeAttribute("aria-describedby");
            else volume.setAttribute("aria-describedby", hint.id);
            for (const row of modeRows) row.setAttribute("aria-checked", String(row.dataset.value === state.mode));
            for (const row of outputs.list.children) row.setAttribute("aria-checked", String(row.dataset.value === state.device));
        };
        volume.addEventListener("input", () => sound.set({ volume: Number(volume.value) / 100 }), { signal });
        for (const type of ["pointerenter", "focusin"])
            volumeRow.addEventListener(type, () => requestAnimationFrame(placeVolumeTip), { signal });
        window.addEventListener("resize", placeVolumeTip, { signal });
        sound.onChange(paint);
        soundSection.append(modes.column, outputs.column);
        outputs.column.hidden = true;
        // Output devices are listed the first time the style sheet opens.
        loadOutputs = async () => {
            if (outputs.list.childElementCount) return;
            const found = sound.canPickOutput ? await sound.outputs() : [];
            if (signal.aborted) return;
            outputs.column.hidden = found.length < 2;
            outputs.list.replaceChildren(...found.map(({ id, label }) => {
                const row = make("button", "movie-track-option", label);
                row.type = "button";
                row.setAttribute("role", "radio");
                row.dataset.value = id === "default" ? "" : id;
                row.addEventListener("click", () => sound.set({ device: row.dataset.value }), { signal });
                return row;
            }));
            paint(sound.state);
        };
        sheets.style.body.prepend(soundSection);
        paint(sound.state);
    }
    // The hidden selects keep playback and the track rows in sync.
    let searchingLanguage, announcedTrack;
    const languages = [["en", t("English")], ["hu", t("Hungarian")]];
    function trackList(sheet, pick, name, choices, findAction) {
        const isSubtitle = pick === ctx.subtitlePick;
        pick.closest("label").hidden = true;
        const list = make("div", "movie-track-list");
        list.setAttribute("role", "radiogroup");
        list.setAttribute("aria-label", name);
        sheet.append(pick.closest("label"), list);
        const rows = choices.map(([key, label]) => {
            const item = make("div", "movie-track-row");
            const row = make("button", "movie-track-option movie-track-choice");
            row.type = "button";
            row.setAttribute("role", "radio");
            row.setAttribute("aria-label", label);
            const dot = make("span", "movie-track-dot");
            dot.append(icon(paths.check));
            const unavailable = make("span", "movie-track-unavailable", t("Not available"));
            const timingLabel = isSubtitle && key !== "off" ? make("span", "movie-track-timing") : null;
            const caption = make("span", timingLabel ? "movie-track-label" : "", label);
            if (timingLabel) {
                timingLabel.id = `movie-subtitle-timing-${key}`;
                caption.append(timingLabel);
            }
            row.append(dot, caption, unavailable);
            let option, sidecar = false;
            row.addEventListener("click", () => {
                if (!option || pick.value === option.value) return;
                pick.value = option.value;
                pick.dispatchEvent(new Event("change"));
                if (pick === ctx.subtitlePick) syncSubtitles();
                else sync();
            }, { signal });
            row.addEventListener("focus", () => {
                if (option) setTabStop(row);
            }, { signal });
            item.append(row);
            const action = findAction(key, label);
            let actionButton, downloadIcon, resyncIcon, spinner;
            if (action) {
                actionButton = button("movie-track-icon", action.label, paths.download, {}, () => {
                    actionButton.focus({ preventScroll: true });
                    if (actionButton.getAttribute("aria-disabled") === "true") return;
                    if (sidecar) void ctx.subtitleSync.run(key);
                    else action.run(actionButton);
                });
                if (action.dialog) actionButton.setAttribute("aria-haspopup", "dialog");
                downloadIcon = actionButton.firstElementChild;
                if (timingLabel) {
                    resyncIcon = icon(paths.resync);
                    actionButton.append(resyncIcon);
                }
                spinner = make("span", "movie-track-spinner");
                spinner.setAttribute("aria-hidden", "true");
                actionButton.append(spinner);
                item.append(actionButton);
            }
            list.append(item);
            return {
                row,
                sync(options) {
                    const wasFinding = !option;
                    option = options.find(candidate => (candidate.dataset.language ?? "off") === key);
                    row.disabled = !option;
                    row.setAttribute("aria-disabled", String(row.disabled));
                    row.setAttribute("aria-checked", String(!!option && pick.value === option.value));
                    unavailable.hidden = !!option;
                    const timing = timingLabel && option && ctx.subtitleSync?.timing(key);
                    sidecar = !!timing?.sidecar;
                    if (timingLabel) {
                        const text = subtitleTimingLabel(timing);
                        if (timingLabel.textContent !== text) timingLabel.textContent = text;
                        timingLabel.hidden = !text;
                        if (text) row.setAttribute("aria-describedby", timingLabel.id);
                        else row.removeAttribute("aria-describedby");
                    }
                    if (actionButton) {
                        const searching = isSubtitle && !!searchingLanguage;
                        const spinning = !!timing?.running || (searching && searchingLanguage === key && !option);
                        actionButton.setAttribute("aria-disabled", String(sidecar ? spinning : searching));
                        downloadIcon.toggleAttribute("hidden", sidecar || spinning);
                        if (resyncIcon) {
                            resyncIcon.toggleAttribute("hidden", !sidecar || spinning);
                            actionButton.setAttribute("aria-label", sidecar ? t("Resync {0} subtitles", label) : action.label);
                            if (sidecar && spinning) actionButton.setAttribute("aria-describedby", timingLabel.id);
                            else actionButton.removeAttribute("aria-describedby");
                        }
                        spinner.hidden = !spinning;
                        if (option && document.activeElement === actionButton && (!sidecar || wasFinding))
                            row.focus({ preventScroll: true });
                        actionButton.hidden = !!option && !sidecar;
                    }
                }
            };
        });
        function setTabStop(active) {
            for (const {row} of rows) row.tabIndex = row === active ? 0 : -1;
        }
        function sync() {
            const options = [...pick.options];
            const focused = document.activeElement;
            for (const item of rows) item.sync(options);
            const enabled = rows.map(({row}) => row).filter(row => !row.disabled);
            const tabStop = enabled.find(row => row === document.activeElement) ??
                enabled.find(row => row.getAttribute("aria-checked") === "true") ?? enabled[0];
            setTabStop(tabStop);
            if (rows.some(({row}) => row === focused && row.disabled))
                (tabStop ?? sheets.audio.close).focus({ preventScroll: true });
        }
        sync();
        return sync;
    }
    const audioChoices = ctx.originalLanguage === "en"
        ? [["en", t("English (original)")], languages[1]]
        : [["original", t("Original")], ...languages];
    const syncAudio = trackList(audio, ctx.audioPick, t("Audio track"), audioChoices, key => key !== "original" && ctx.findAudio && {
        label: t("Find {0} audio", t(key === "en" ? "English" : "Hungarian")),
        run: opener => ctx.findAudio(opener, key), dialog: true
    });
    const syncSubtitleRows = trackList(subtitles, ctx.subtitlePick, t("Subtitle track"), [["off", t("Off")], ...languages],
        (key, label) => key !== "off" && {
            label: t("Find {0} subtitles", label), run: () => void ctx.subtitleSearch.run(key)
        });
    subtitles.append(searchStatus);
    // Subtitle style is saved per profile and per device class (TV and phone sizes differ).
    // shortcut: the class is read once when the player opens, not on resize.
    const styleStorageKey = `${ctx.styleKey ?? "familyhub.movie.subtitle-style"}:${innerWidth >= 1600 && !sound ? "tv" : "phone"}`;
    const subtitleStyle = (() => {
        let saved, legacy;
        try { saved = JSON.parse(localStorage.getItem(styleStorageKey)); } catch {}
        try { legacy = localStorage.getItem(subtitleSizeKey); } catch {}
        const pick = (value, choices, fallback) => choices.some(([id]) => id === value) ? value : fallback;
        return {
            size: pick(saved?.size ?? (legacy === "extra-large" ? "large" : legacy), subtitleSizes, "medium"),
            background: pick(saved?.background, subtitleBackgrounds, "shadow"),
            hideSdh: saved?.hideSdh === true
        };
    })();
    const look = make("section", "movie-track-col movie-subtitle-style");
    const preview = make("div", "movie-style-preview");
    preview.setAttribute("role", "img");
    preview.setAttribute("aria-label", t("Subtitle preview"));
    const previewStill = make("canvas", "movie-style-still");
    const previewLine = make("span", "movie-ui-sub", t("This is how subtitles look."));
    preview.append(previewStill, previewLine);
    const hideSdhSwitch = make("button", "movie-switch");
    hideSdhSwitch.type = "button";
    hideSdhSwitch.setAttribute("role", "switch");
    hideSdhSwitch.append(make("span", "", t("Hide sound descriptions")), make("span", "movie-switch-track"));
    const segmented = (label, choices, field) => {
        const group = make("div", "movie-segmented");
        group.setAttribute("role", "radiogroup");
        group.setAttribute("aria-label", label);
        for (const [value, text] of choices) {
            const row = make("button", "movie-track-option", t(text));
            row.type = "button";
            row.dataset.value = value;
            row.setAttribute("role", "radio");
            row.addEventListener("click", () => {
                setSubtitleStyle({ [field]: value });
                row.focus({ preventScroll: true });
            }, { signal });
            group.append(row);
        }
        group.dataset.field = field;
        return group;
    };
    const size = segmented(t("Subtitle size"), subtitleSizes, "size");
    const background = segmented(t("Subtitle background"), subtitleBackgrounds, "background");
    function paintSubtitleStyle() {
        root.dataset.subtitleSize = subtitleStyle.size;
        root.dataset.subtitleBackground = subtitleStyle.background;
        for (const group of [size, background])
            for (const row of group.children) {
                const selected = row.dataset.value === subtitleStyle[group.dataset.field];
                row.setAttribute("aria-checked", String(selected));
                row.tabIndex = selected ? 0 : -1;
            }
        hideSdhSwitch.setAttribute("aria-checked", String(subtitleStyle.hideSdh));
    }
    function setSubtitleStyle(change) {
        Object.assign(subtitleStyle, change);
        try { localStorage.setItem(styleStorageKey, JSON.stringify(subtitleStyle)); } catch {}
        paintSubtitleStyle();
        drawnText = undefined;
        drawCues();
    }
    hideSdhSwitch.addEventListener("click", () => setSubtitleStyle({ hideSdh: !subtitleStyle.hideSdh }), { signal });
    // A frame of the current video behind the sample line; drawn once per opening, not continuously.
    function paintPreviewStill() {
        const width = media.videoWidth, height = media.videoHeight;
        if (!width || !height) return;
        previewStill.width = 320;
        previewStill.height = Math.round(320 * height / width);
        try { previewStill.getContext("2d").drawImage(media, 0, 0, previewStill.width, previewStill.height); } catch {}
    }
    look.append(make("h4", "", t("Subtitle style")), size, background, preview, hideSdhSwitch);
    paintSubtitleStyle();

    // Audio delay: the existing audio pipeline only exists for an added audio track, so otherwise the controls stay off.
    const delay = make("section", "movie-track-col movie-audio-delay");
    const delayHead = make("div", "movie-timing-label");
    const delayOutput = make("output");
    delayOutput.setAttribute("aria-label", t("Audio delay value"));
    delayHead.append(make("h4", "", t("Audio delay")), delayOutput);
    const delaySlider = make("input", "movie-delay-slider");
    Object.assign(delaySlider, { type: "range", min: -AUDIO_DELAY_LIMIT, max: AUDIO_DELAY_LIMIT, step: AUDIO_DELAY_STEP, value: 0 });
    delaySlider.setAttribute("aria-label", t("Audio delay"));
    const setDelay = ms => {
        if (!ctx.audioSync) return;
        ctx.audioSync.step(ms - ctx.audioSync.value);
        paintDelay();
    };
    function paintDelay() {
        const ms = ctx.audioSync?.value ?? 0;
        delayOutput.textContent = ms === 0 ? "0 ms" : `${ms < 0 ? "\u2212" : "+"}${Math.abs(ms)} ms`;
        delaySlider.value = String(ms);
        delaySlider.setAttribute("aria-valuetext", ms === 0 ? t("No delay") : t(ms < 0 ? "{0} ms earlier" : "{0} ms later", Math.abs(ms)));
        delaySlider.style.setProperty("--pct", (ms + AUDIO_DELAY_LIMIT) / (2 * AUDIO_DELAY_LIMIT) * 100 + "%");
    }
    const delayLess = button("movie-track-icon", t("Decrease audio delay"), paths.minus, {}, () => setDelay((ctx.audioSync?.value ?? 0) - AUDIO_DELAY_STEP));
    const delayMore = button("movie-track-icon", t("Increase audio delay"), paths.plus, {}, () => setDelay((ctx.audioSync?.value ?? 0) + AUDIO_DELAY_STEP));
    delaySlider.addEventListener("input", () => setDelay(Number(delaySlider.value)), { signal });
    const delayRow = make("div", "movie-delay-row");
    delayRow.append(delayLess, delaySlider, delayMore);
    delay.append(delayHead, delayRow);
    if (!ctx.audioSync) {
        for (const control of [delayLess, delayMore, delaySlider]) control.disabled = true;
        delay.append(make("p", "", t("Audio delay is available for audio tracks you add. Use Find audio in Audio & Subtitles.")));
    }
    paintDelay();
    const subtitleAnnouncement = make("span", "movie-player-sr");
    subtitleAnnouncement.setAttribute("role", "status");
    subtitles.append(subtitleAnnouncement);

    const timing = make("section", "movie-track-col movie-subtitle-timing");
    const timingControls = make("fieldset", "movie-timing-settings");
    const timingFields = make("div", "movie-timing-fields");
    const timingNote = make("p");
    timingNote.id = "movie-subtitle-timing-note";
    timingControls.setAttribute("aria-label", t("Subtitle timing"));
    timingControls.append(timingFields);
    timing.append(make("h4", "", t("Timing")), timingNote, timingControls);
    sheets.style.body.append(timing, look, delay);
    const infoOpener = button("movie-track-option movie-info-opener", t("Playback info"), null, {}, () => togglePlaybackInfo(infoOpener));
    infoOpener.textContent = t("Playback info");
    infoOpener.setAttribute("aria-expanded", "false");
    infoOpener.setAttribute("aria-haspopup", "dialog");
    infoOpener.setAttribute("aria-controls", "movie-playback-info");
    infoOpener.setAttribute("aria-keyshortcuts", "I");
    sheets.style.body.append(infoOpener);
    const info = make("section", "movie-playback-info");
    info.id = "movie-playback-info";
    info.hidden = true;
    info.setAttribute("role", "dialog");
    info.setAttribute("aria-labelledby", "movie-playback-info-title");
    const infoHeading = make("h3", "", t("Playback info"));
    infoHeading.id = "movie-playback-info-title";
    const infoClose = button("movie-sheet-close", t("Close playback info"), paths.close, {}, closePlaybackInfo);
    const infoHeader = make("div", "movie-sheet-head");
    infoHeader.append(infoHeading, infoClose);
    const infoList = make("dl");
    const infoFields = [t("Playback"), t("Video"), t("Audio"), t("Subtitles"), t("Data used"), t("Connection")].map(label => {
        const value = make("dd");
        infoList.append(make("dt", "", label), value);
        return value;
    });
    info.append(infoHeader, infoList);
    let infoReturnFocus, infoReturnSheet;
    function updatePlaybackInfo() {
        if (info.hidden) return;
        const {playback, reason, video, audio, bytes, connection} = ctx.playbackInfo?.() ?? {};
        const track = ctx.subtitlePick?.selectedOptions[0];
        const timingLabel = track?.dataset.language && subtitleTimingLabel(ctx.subtitleSync?.timing(track.dataset.language));
        const values = [reason ? `${playback} (${reason})` : playback, video, audio,
            [track?.text || t("Off"), timingLabel].filter(Boolean).join(", "), formatMovieBytes(bytes), connection];
        values.forEach((value, index) => {
            const field = infoFields[index], text = value || t("Unavailable");
            if (field.textContent !== text) field.textContent = text;
        });
    }
    function togglePlaybackInfo(opener = document.activeElement, restoreSheet = openSheet) {
        if (!info.hidden) return closePlaybackInfo();
        if (openSheet) closeSheet();
        showPlaybackInfo(opener, restoreSheet, true);
    }
    function showPlaybackInfo(opener, restoreSheet, focus) {
        infoReturnFocus = opener;
        infoReturnSheet = restoreSheet;
        infoOpener.setAttribute("aria-expanded", "true");
        info.hidden = false;
        updatePlaybackInfo();
        if (focus) infoClose.focus({preventScroll: true});
        void ctx.sampleUsage?.();
    }
    function closePlaybackInfo() {
        if (info.hidden) return;
        if (info.contains(document.activeElement) || document.activeElement === document.body) {
            const opener = infoReturnFocus;
            if (infoReturnSheet && !openSheet) toggleSheet(infoReturnSheet, opener);
            else {
                show();
                (opener?.isConnected && !opener.closest("[hidden]") ? opener : playPause).focus({preventScroll: true});
            }
        }
        info.hidden = true;
        infoOpener.setAttribute("aria-expanded", "false");
    }
    for (const type of ["resize", "loadedmetadata"])
        media.addEventListener(type, updatePlaybackInfo, {signal});
    let timingKey, shift = 0, speed = 0;
    let stopHold = () => {};
    const shiftControl = stepper(t("Shift"), 600, 1, "s", () => shift, value => { shift = value; });
    const speedControl = stepper(t("Speed"), 500, 2, "%", () => speed, value => { speed = value; });
    function stepper(label, limit, places, unit, read, write) {
        const group = make("div", "movie-timing-stepper");
        group.setAttribute("role", "group");
        group.setAttribute("aria-label", label);
        const heading = make("div", "movie-timing-label");
        const controls = make("div", "movie-timing-controls");
        const output = make("output");
        output.setAttribute("aria-label", t("{0} value", label));
        const reset = button("movie-track-icon", t("Reset subtitle {0}", label.toLowerCase()), paths.reset, {}, () => set(0));
        function set(value) {
            if (timingControls.disabled) return;
            write(Math.min(limit, Math.max(-limit, value)));
            if (timingKey) {
                try {
                    if (shift || speed) localStorage.setItem(timingKey, JSON.stringify({ shift, speed }));
                    else localStorage.removeItem(timingKey);
                } catch {}
            }
            paint();
            refreshCueTiming();
        }
        function paint() {
            const value = read();
            output.textContent = (value > 0 ? "+" : "") + fixed(value / 10 ** places, places) + " " + unit;
            if (value === 0 && reset === document.activeElement) increase.focus({ preventScroll: true });
            reset.hidden = value === 0;
        }
        function adjust(direction, shape, verb) {
            let repeated = false;
            const control = button("movie-track-icon", t(verb, label.toLowerCase()), shape, {}, event => {
                if (!repeated || event.detail === 0) set(read() + direction * (event.shiftKey ? 10 : 1));
                repeated = false;
            });
            control.addEventListener("pointerdown", event => {
                if (event.button !== 0 || !event.isPrimary) return;
                control.focus({ preventScroll: true });
                stopHold();
                repeated = false;
                control.setPointerCapture(event.pointerId);
                const step = event.shiftKey ? 10 : 1;
                let delay = 260;
                function repeat() {
                    repeated = true;
                    set(read() + direction * step);
                    delay = Math.max(45, delay * .78);
                    timer = setTimeout(repeat, delay);
                }
                let timer = setTimeout(repeat, 350);
                stopHold = () => clearTimeout(timer);
            }, { signal });
            for (const type of ["pointerup", "pointercancel", "lostpointercapture", "blur"])
                control.addEventListener(type, () => stopHold(), { signal });
            return control;
        }
        const decrease = adjust(-1, paths.minus, "Decrease subtitle {0}"), increase = adjust(1, paths.plus, "Increase subtitle {0}");
        heading.append(make("span", "", label), reset);
        controls.append(decrease, output, increase);
        group.append(heading, controls);
        group.addEventListener("keydown", event => {
            if (event.key !== "PageUp" && event.key !== "PageDown") return;
            event.preventDefault();
            set(read() + (event.key === "PageUp" ? 10 : -10));
        }, { signal });
        timingFields.append(group);
        return paint;
    }
    function syncTiming() {
        const selected = ctx.subtitlePick?.selectedOptions[0];
        const language = selected?.dataset.language;
        const bitmap = !!language && ctx.burnedSubtitle === Number(selected.value);
        const disabled = !language || bitmap;
        if (disabled && timingControls.contains(document.activeElement))
            sheets.style.close.focus({ preventScroll: true });
        if (disabled) stopHold();
        timingControls.disabled = disabled;
        if (disabled) timingControls.setAttribute("aria-describedby", timingNote.id);
        else timingControls.removeAttribute("aria-describedby");
        timingNote.hidden = !disabled;
        timingNote.textContent = bitmap ? t("Timing is unavailable for image subtitles.") : t("Select a text subtitle to adjust timing.");
        const key = language && !bitmap && ctx.itemId != null
            ? "familyhub.movie.subtitle-timing.v1:" + JSON.stringify([ctx.itemId, language]) : undefined;
        if (key !== timingKey) {
            timingKey = key;
            let saved;
            try { if (key) saved = JSON.parse(localStorage.getItem(key)); } catch {}
            shift = Number.isInteger(saved?.shift) && Math.abs(saved.shift) <= 600 ? saved.shift : 0;
            speed = Number.isInteger(saved?.speed) && Math.abs(saved.speed) <= 500 ? saved.speed : 0;
        }
        shiftControl();
        speedControl();
        refreshCueTiming();
    }
    function subtitleStatus(text, language) {
        searchingLanguage = language;
        searchStatus.textContent = text;
        syncSubtitleRows();
    }
    function syncSubtitles() {
        syncSubtitleRows();
        syncTiming();
        const label = ctx.subtitlePick?.selectedOptions[0]?.text;
        if (openSheet === "audio" && label && label !== announcedTrack)
            subtitleAnnouncement.textContent = t("Subtitles: {0}", label);
        announcedTrack = label;
        updatePlaybackInfo();
    }
    signal.addEventListener("abort", () => stopHold(), { once: true });
    function toggleSheet(name, focusTarget) {
        if (openSheet === name) return closeSheet();
        const previous = openSheet && sheets[openSheet];
        openSheet = name;
        updatePlaybackOverlays();
        sheets[name].node.hidden = false;
        ctx.subtitleSync?.panel(name === "audio");
        if (name === "audio") { syncAudio(); syncSubtitles(); }
        if (name === "style") { syncTiming(); paintDelay(); paintPreviewStill(); void loadOutputs(); }
        sheets[name].opener.setAttribute("aria-expanded", "true");
        show();
        // Focus starts on the close control (or the current episode), so Escape and Enter work the same everywhere.
        (focusTarget ?? sheets[name].body.querySelector("[aria-current='true']") ?? sheets[name].close).focus();
        if (previous) {
            previous.opener.setAttribute("aria-expanded", "false");
            previous.node.hidden = true;
            stopHold();
        }
    }
    function closeSheet() {
        if (!openSheet) return;
        const sheet = sheets[openSheet];
        openSheet = null;
        ctx.subtitleSync?.panel(false);
        sheet.opener.setAttribute("aria-expanded", "false");
        (sheet.opener.hidden ? tracksButton : sheet.opener).focus({ preventScroll: true });
        sheet.node.hidden = true;
        stopHold();
        show();
        updatePlaybackOverlays();
    }
    for (const sheet of Object.values(sheets)) {
        sheet.opener.setAttribute("aria-expanded", "false");
        sheet.opener.setAttribute("aria-haspopup", "dialog");
    }

    // Surface: a tap or click on the picture. Touch toggles the controls, a mouse toggles play, double click goes fullscreen.
    const surfaceLayer = make("div", "movie-ui-surface");
    let tapTimer, hiddenAtTouch = false;
    // The touch itself wakes the controls (show runs on pointerdown), so remember what the tap found.
    root.addEventListener("pointerdown", () => { hiddenAtTouch = root.classList.contains("movie-idle"); }, { capture: true, signal });
    surfaceLayer.addEventListener("mousedown", event => event.preventDefault(), { signal });

    // Hold for 2x speed: press and hold the picture on touch, or hold Right on TV. Releasing restores the speed.
    const fastBadge = make("div", "movie-ui-fast", "2× speed");
    fastBadge.hidden = true;
    fastBadge.setAttribute("role", "status");
    let fastFrom = null, holdTimer, holdEndedAt = -Infinity, lastTap = null;
    function startFast() {
        if (fastFrom !== null || media.paused || media.ended) return false;
        fastFrom = media.playbackRate;
        media.playbackRate = 2;
        fastBadge.hidden = false;
        return true;
    }
    function endFast() {
        clearTimeout(holdTimer);
        if (fastFrom === null) return;
        media.playbackRate = fastFrom;
        fastFrom = null;
        fastBadge.hidden = true;
        holdEndedAt = performance.now();
    }
    surfaceLayer.addEventListener("pointerdown", event => {
        if (event.pointerType !== "touch") return;
        clearTimeout(holdTimer);
        holdTimer = setTimeout(startFast, 500);
    }, { signal });
    for (const type of ["pointerup", "pointercancel"]) document.addEventListener(type, endFast, { signal, capture: true });
    surfaceLayer.addEventListener("contextmenu", event => event.preventDefault(), { signal });
    for (const type of ["pause", "ended"]) media.addEventListener(type, endFast, { signal });
    window.addEventListener("blur", endFast, { signal });
    document.addEventListener("keyup", event => { if (event.key === "ArrowRight") endFast(); }, { signal, capture: true });
    signal.addEventListener("abort", endFast, { once: true });

    surfaceLayer.addEventListener("click", event => {
        if (performance.now() - holdEndedAt < 400) return;
        if (document.activeElement === document.body) playPause.focus({ preventScroll: true });
        if (event.pointerType === "touch" || !matchMedia("(hover: hover) and (pointer: fine)").matches) {
            // Like YouTube: a tap on the picture hides visible controls at once and brings hidden ones back.
            if (hiddenAtTouch) show();
            else hide();
            // Two quick taps on the same side skip 10 s. The two toggles above cancel out, so the controls end as they began.
            const box = surfaceLayer.getBoundingClientRect(), side = event.clientX < box.left + box.width / 2 ? -1 : 1;
            if (lastTap && lastTap.side === side && performance.now() - lastTap.at < 300) {
                const startedHidden = lastTap.hidden;
                lastTap = null;
                seekBy(side * 10);
                // The skip wakes the controls; put them back the way the first tap found them.
                if (startedHidden) hide();
            } else lastTap = { side, at: performance.now(), hidden: hiddenAtTouch };
            return;
        }
        if (event.detail > 1) { clearTimeout(tapTimer); void toggleFullscreen(); return; }
        clearTimeout(tapTimer);
        tapTimer = setTimeout(toggle, 220);
    }, { signal });

    // The caller's status line doubles as the on-picture message, so track fallbacks are visible without opening the sheet.
    const notice = ctx.notice;
    const failure = make("p", "movie-ui-line");
    failure.id = "movie-playback-error";
    failure.setAttribute("role", "status");
    const retry = make("button", "movie-ui-retry", t("Try again"));
    retry.type = "button";
    retry.setAttribute("aria-describedby", failure.id);
    retry.hidden = true;
    const hint = make("p", "movie-ui-line");
    hint.setAttribute("role", "status");
    notice.classList.add("movie-ui-line");
    const message = make("div", "movie-ui-message");
    message.append(notice, failure, retry, hint);
    const spinnerRoot = make("div", "movie-ui-center");
    spinnerRoot.append(spinner);
    const subs = make("div", "movie-ui-subs");
    subs.setAttribute("aria-hidden", "true");
    const shortcutStatus = make("div", "movie-ui-shortcut");
    shortcutStatus.setAttribute("role", "status");
    let shortcutTimer;
    function showShortcut(text) {
        shortcutStatus.textContent = text;
        clearTimeout(shortcutTimer);
        shortcutTimer = setTimeout(() => { shortcutStatus.textContent = ""; }, 1200);
    }
    // Pause screen: after 30 s paused, the title, episode and description show over a dimmed frame. Any input dismisses it.
    // It repeats what the player already names, so assistive technology skips it.
    const pauseScreen = make("div", "movie-pause-screen"), pauseText = make("div", "movie-pause-text");
    pauseScreen.hidden = true;
    pauseScreen.setAttribute("aria-hidden", "true");
    if (ctx.kicker) pauseText.append(make("p", "movie-pause-kicker", ctx.kicker));
    pauseText.append(make("h2", "movie-pause-title", ctx.title));
    if (ctx.description) pauseText.append(make("p", "movie-pause-description", ctx.description));
    pauseScreen.append(pauseText);
    let pauseTimer;
    const armPauseScreen = () => {
        clearTimeout(pauseTimer);
        if (media.paused && !media.ended) pauseTimer = setTimeout(() => {
            if (!media.paused || media.ended) return;
            if (openSheet || dragging) armPauseScreen();
            else pauseScreen.hidden = false;
        }, ctx.pauseDelay ?? 30000);
    };
    const clearPauseScreen = () => { clearTimeout(pauseTimer); pauseScreen.hidden = true; };
    media.addEventListener("pause", armPauseScreen, { signal });
    for (const type of ["play", "playing", "ended", "emptied"]) media.addEventListener(type, clearPauseScreen, { signal });
    for (const type of ["keydown", "pointerdown", "touchstart", "wheel"]) document.addEventListener(type, () => {
        const shown = !pauseScreen.hidden;
        pauseScreen.hidden = true;
        if (shown || pauseTimer) armPauseScreen();
    }, { signal, capture: true, passive: true });
    surfaceLayer.addEventListener("pointermove", () => {
        if (pauseScreen.hidden) return;
        pauseScreen.hidden = true;
        armPauseScreen();
    }, { signal, passive: true });
    signal.addEventListener("abort", () => clearTimeout(pauseTimer), { once: true });
    root.append(surfaceLayer, pauseScreen, subs, spinnerRoot, message, top, bottom, skipSegment, nextCard, guide, guideAnnouncement, shortcutStatus, fastBadge, info, audioSheet, styleSheet);

    // Controls hide a few seconds after the last touch, playing or paused. Reduced motion only removes the fade, not the hiding.
    // A keyboard or remote focus ring keeps them up so the focused control stays visible.
    root.addEventListener("pointerdown", event => {
        lastInteraction = performance.now();
        root.classList.add("movie-pointer");
        const sheet = openSheet && sheets[openSheet];
        if (sheet && !sheet.node.contains(event.target) && !sheet.opener.contains(event.target))
            event.preventDefault();
    }, { capture: true, signal });
    root.addEventListener("click", event => {
        const sheet = openSheet && sheets[openSheet];
        if (sheet && !sheet.node.contains(event.target) && !sheet.opener.contains(event.target)) {
            event.preventDefault();
            event.stopPropagation();
            closeSheet();
            return;
        }
        const button = event.target.closest("button");
        if (button && event.detail > 0) button.focus({ preventScroll: true });
    }, { capture: true, signal });
    const {hide, show} = watchPlayerIdle(surface, signal, () => {
        if (dragging || openSheet || !chapterStrip.hidden || retry.hidden && !root.classList.contains("movie-pointer") &&
            root.querySelector(".movie-ui-top :focus-visible, .movie-ui-mid :focus-visible, .movie-ui-bottom :focus-visible")) return;
        root.classList.add("movie-idle");
    }, () => {
        root.classList.remove("movie-idle");
    });
    // Pressing play: the controls leave after a second instead of the usual three.
    media.addEventListener("play", () => show(1000), { signal });
    // Subtitles: draw the active cues just above the bottom of the picture, and above the seek row while the controls show.
    const entities = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };
    let watched = [], frame, drawnText;
    function placeSubs() {
        const area = root.getBoundingClientRect();
        const hidden = root.classList.contains("movie-idle");
        const barTop = hidden ? null : (chapterStrip.hidden ? seekRow : chapterStrip).getBoundingClientRect().top - area.top;
        subs.style.bottom = subtitleBottom({ width: area.width, height: area.height, videoWidth: media.videoWidth, videoHeight: media.videoHeight, barTop }) + "px";
    }
    function drawCues() {
        const text = watched.flatMap(track => {
            if (!shift && !speed) return [...(track.activeCues ?? [])].map(cue => cue.text);
            const cues = track.cues;
            if (!cues?.length) return [];
            const anchor = cues[0].startTime;
            // Compare in the original cue timeline to apply the same transform to both edges.
            const time = anchor + (media.currentTime - shift / 10 - anchor) / (1 + speed / 10000);
            const active = [];
            for (const cue of cues) {
                if (cue.startTime > time) break;
                if (time < cue.endTime) active.push(cue.text);
            }
            return active;
        }).join("\n");
        if (text === drawnText) return;
        drawnText = text;
        const cleaned = cleanCue(text).replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, entity => entities[entity]);
        const lines = (subtitleStyle.hideSdh ? hideSoundDescriptions(cleaned) : cleaned).split("\n").filter(Boolean);
        subs.replaceChildren(...lines.map(line => make("span", "movie-ui-sub", line)));
        placeSubs();
    }
    function paintTimedFrame() {
        drawCues();
        if ((shift || speed) && watched.length && !media.paused && !media.ended)
            frame = requestAnimationFrame(paintTimedFrame);
    }
    function refreshCueTiming() {
        cancelAnimationFrame(frame);
        watchTracks();
        paintTimedFrame();
    }
    function watchTracks() {
        for (const track of watched) track.removeEventListener("cuechange", drawCues);
        watched = [...media.textTracks].filter(track => track.mode === "hidden");
        for (const track of watched) track.addEventListener("cuechange", drawCues);
        drawCues();
    }
    media.textTracks.addEventListener("change", watchTracks, { signal });
    media.textTracks.addEventListener("addtrack", watchTracks, { signal });
    media.textTracks.addEventListener("removetrack", watchTracks, { signal });
    for (const type of ["play", "pause", "ended"]) media.addEventListener(type, refreshCueTiming, { signal });
    for (const type of ["seeking", "seeked", "timeupdate"]) media.addEventListener(type, drawCues, { signal });
    for (const type of ["loadedmetadata", "resize"]) media.addEventListener(type, placeSubs, { signal });
    window.addEventListener("resize", placeSubs, { signal });
    for (const type of ["fullscreenchange", "webkitfullscreenchange"])
        document.addEventListener(type, placeSubs, { signal });
    const classWatcher = new MutationObserver(placeSubs);
    classWatcher.observe(root, { attributes: true, attributeFilter: ["class"] });
    signal.addEventListener("abort", () => {
        cancelAnimationFrame(frame);
        classWatcher.disconnect();
        for (const track of watched) track.removeEventListener("cuechange", drawCues);
    });

    signal.addEventListener("abort", () => {
        clearTimeout(tapTimer);
        clearTimeout(shortcutTimer);
        clearTimeout(nextTimer);
        clearTimeout(guideTimer);
    });

    // Seek bar.
    const duration = () => Number.isFinite(media.duration) && media.duration > 0 ? media.duration : 0;
    let chapters = [], chapterDuration, trickplay, previewIndex, hoverFraction, tipFraction;
    const previewTiles = new Map();
    function setChapterStrip(open) {
        if (!open && chapterStrip.contains(document.activeElement)) chaptersButton.focus({preventScroll: true});
        chapterStrip.hidden = !open;
        chaptersButton.setAttribute("aria-expanded", String(open));
        if (open) {
            const index = Math.max(0, chapters.filter(chapter => chapter.time <= media.currentTime).length - 1);
            chapterStrip.children[index]?.focus();
        }
        placeSubs();
        show();
    }
    function paintChapters(total) {
        if (chapterDuration === total) return;
        chapterDuration = total;
        const boundaries = chapters.filter(chapter => chapter.time > 0 && chapter.time < total);
        chapterTrack.hidden = !ctx.chapterMarks || !boundaries.length;
        seek.classList.toggle("movie-seek-chapters", !chapterTrack.hidden);
        const stops = boundaries.map(({time}) => {
            const at = (time / total * 100).toFixed(4) + "%";
            return `#000 calc(${at} - 1px), transparent calc(${at} - 1px) calc(${at} + 1px), #000 calc(${at} + 1px)`;
        });
        chapterTrack.style.setProperty("--chapter-mask", stops.length ? `linear-gradient(90deg, ${stops.join(", ")})` : "none");
    }
    function paint() {
        const total = duration(), at = Number.isFinite(media.currentTime) ? media.currentTime : 0;
        seek.max = String(total || 1);
        if (!dragging) seek.value = String(total ? Math.min(at, total) : 0);
        const fraction = total ? Math.min(1, (dragging ? Number(seek.value) : at) / total) : 0;
        seek.style.setProperty("--pct", (fraction * 100).toFixed(2) + "%");
        chapterTrack.style.setProperty("--pct", seek.style.getPropertyValue("--pct"));
        paintChapters(total);
        const left = total ? Math.max(0, total - (dragging ? Number(seek.value) : at)) : 0;
        remaining.textContent = clock(left);
        elapsed.textContent = clock(dragging ? Number(seek.value) : at);
        seek.setAttribute("aria-valuetext", `${clock(dragging ? Number(seek.value) : at)} of ${clock(total)}`);
        updatePlaybackOverlays();
    }
    function paintPreview() {
        if (!trickplay || previewIndex == null) return;
        const {width, height, columns, rows, url} = trickplay;
        const perTile = columns * rows, sheet = Math.floor(previewIndex / perTile), frame = previewIndex % perTile;
        let tile = previewTiles.get(sheet);
        if (!tile) {
            tile = new Image();
            previewTiles.set(sheet, tile);
            if (previewTiles.size > 6) previewTiles.delete(previewTiles.keys().next().value);
            tile.onload = () => {
                if (signal.aborted || tip.hidden) return;
                paintPreview();
                placeRangeTip(seek, tip, tipFraction, 14);
            };
            tile.onerror = () => { if (!signal.aborted) ctx.previewFailed?.("image_failed"); };
            tile.src = url(sheet);
        }
        previewFrame.hidden = !tile.complete || !tile.naturalWidth;
        if (previewFrame.hidden) return;
        previewFrame.style.aspectRatio = `${width} / ${height}`;
        previewFrame.style.backgroundImage = `url("${tile.src}")`;
        previewFrame.style.backgroundSize = `${columns * 100}% ${rows * 100}%`;
        previewFrame.style.backgroundPosition = `${columns === 1 ? 0 : frame % columns * 100 / (columns - 1)}% ${rows === 1 ? 0 : Math.floor(frame / columns) * 100 / (rows - 1)}%`;
    }
    function showTip(at = Number(seek.value)) {
        const total = duration();
        const fraction = total ? at / total : 0;
        tipFraction = fraction;
        tipTime.textContent = clock(at);
        tip.hidden = false;
        if (trickplay) {
            previewIndex = Math.min(trickplay.count - 1, Math.floor(at * 1000 / trickplay.interval));
            paintPreview();
        }
        placeRangeTip(seek, tip, fraction, 14);
    }
    seek.addEventListener("pointermove", event => {
        if (event.pointerType === "touch" || dragging || !duration()) return;
        const {left, width} = seek.getBoundingClientRect();
        hoverFraction = Math.min(1, Math.max(0, (event.clientX - left - 7) / Math.max(1, width - 14)));
        showTip(hoverFraction * duration());
    }, {signal, passive: true});
    seek.addEventListener("pointerleave", () => {
        hoverFraction = undefined;
        if (!dragging) tip.hidden = true;
    }, {signal});
    seek.addEventListener("input", () => { dragging = true; paint(); showTip(); show(); }, { signal });
    seek.addEventListener("change", () => {
        media.currentTime = Number(seek.value);
        dragging = false;
        if (hoverFraction != null) showTip(hoverFraction * duration());
        else tip.hidden = true;
        paint();
        show();
    }, { signal });
    for (const type of ["blur", "pointercancel"])
        seek.addEventListener(type, () => {
            dragging = false;
            hoverFraction = undefined;
            tip.hidden = true;
            paint();
        }, { signal });

    // Media state.
    const sync = () => {
        const paused = media.paused || media.ended;
        playPause.setAttribute("aria-label", paused ? t("Play") : t("Pause"));
        playPause.replaceChildren(icon(paused ? paths.play : paths.pause));
        root.classList.toggle("movie-paused", paused);
        show();
    };
    const busy = (on, label = t("Buffering")) => {
        spinner.hidden = !on;
        if (on && spinnerLabel.textContent !== label) spinnerLabel.textContent = label;
    };
    for (const [type, run] of [["play", sync], ["pause", sync], ["playing", () => {
        busy(false);
        failure.textContent = "";
        if (document.activeElement === retry) playPause.focus({preventScroll: true});
        retry.hidden = true;
        sync();
    }],
        ["waiting", () => busy(true, media.readyState < 1 ? t("Loading") : t("Buffering"))],
        ["seeking", () => busy(true)], ["seeked", () => busy(false)], ["ended", () => { busy(false); sync(); }],
        ["canplay", () => busy(false)], ["timeupdate", paint], ["durationchange", paint], ["loadedmetadata", paint]])
        media.addEventListener(type, run, { signal });
    for (const type of ["play", "playing", "pause", "seeking", "seeked", "ended"]) media.addEventListener(type, () => {
        updatePlaybackOverlays();
        updateNextCountdown();
    }, {signal});
    function syncFullscreen() {
        const hide = !fullscreenAvailable || ctx.appFullscreen?.() === true;
        if (hide && document.activeElement === fullscreen) playPause.focus({preventScroll: true});
        fullscreen.hidden = hide;
        const label = isFullscreen() ? t("Exit full screen") : t("Full screen");
        fullscreen.replaceChildren(icon(isFullscreen() ? paths.collapse : paths.expand));
        fullscreen.setAttribute("aria-label", label);
    }
    for (const type of ["fullscreenchange", "webkitfullscreenchange"])
        document.addEventListener(type, syncFullscreen, { signal });
    surface.addEventListener("movie-fullscreenchange", syncFullscreen, { signal });
    syncFullscreen();

    // TV remotes use the arrows to move between controls and scrub on the seek bar.
    const rows = () => [[back, ...(!info.hidden ? [infoClose] : [])], ...(!nextCard.hidden ? [[playNow], [watchCredits]] : []),
        ...(activeSkip ? [[skipSegment]] : []), ...(!chapterStrip.hidden ? [[...chapterStrip.children]] : []), [seek],
        [playPause, rewind, forward, episodesButton, nextButton, tracksButton, styleButton, chaptersButton, fullscreen].filter(b => !b.hidden)];
    function moveFocus(target, key) {
        const sheetNode = openSheet && sheets[openSheet].node;
        if (sheetNode?.contains(target)) {
            const items = focusable(sheetNode);
            const at = items.indexOf(target) + (key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0);
            if (at !== items.indexOf(target) && items[at]) items[at].focus();
            return true;
        }
        const all = rows(), row = all.findIndex(items => items.includes(target));
        if (row < 0) return false;
        if (key === "ArrowLeft" || key === "ArrowRight") {
            const step = key === "ArrowRight" ? 1 : -1;
            if (target === seek) seekBy(step * 10);
            else all[row][Math.min(all[row].length - 1, Math.max(0, all[row].indexOf(target) + step))].focus();
            return true;
        }
        const next = all[Math.min(all.length - 1, Math.max(0, row + (key === "ArrowDown" ? 1 : -1)))];
        const middle = node => { const box = node.getBoundingClientRect(); return box.left + box.width / 2; };
        const x = middle(target);
        next.reduce((best, node) => Math.abs(middle(node) - x) < Math.abs(middle(best) - x) ? node : best).focus();
        return true;
    }
    // Navigation closes the player after its sheets and controls have had a chance to handle Back.
    root.addEventListener("movie-back", event => {
        const dialog = [...ctx.surface.querySelectorAll("dialog[open]")].at(-1);
        if (dialog) dialog.close();
        else if (openSheet) closeSheet();
        else if (!chapterStrip.hidden) setChapterStrip(false);
        else if (!info.hidden) closePlaybackInfo();
        else if (isFullscreen() && !event.detail?.navigation) void toggleFullscreen();
        else {
            if (!event.detail?.navigation) back.click();
            return;
        }
        event.preventDefault();
    }, { signal });
    function seekBy(seconds) {
        const before = media.currentTime;
        skip(seconds);
        const moved = Math.round(media.currentTime - before);
        showShortcut(moved ? `${moved > 0 ? "+" : "−"}${Math.abs(moved)} s` : clock(media.currentTime));
    }
    function focusable(container) {
        return [...container.querySelectorAll("button, input, select, summary")].filter(control =>
            !control.matches(":disabled") && control.tabIndex >= 0 && control.getClientRects().length &&
            getComputedStyle(control).visibility === "visible" &&
            (!control.closest("details:not([open])") || control.matches("summary")));
    }
    document.addEventListener("keydown", event => {
        const target = event.target, key = event.key.toLowerCase();
        if (!(target instanceof HTMLElement) || (!surface.contains(target) && target !== document.body) || target.closest("dialog") ||
            event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey) return;
        const arrow = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key);
        const sheet = openSheet && sheets[openSheet].node;
        const inSheet = sheet && sheet.contains(target);
        const tv = innerWidth >= 1600 && !sound;
        lastInteraction = performance.now();
        if (key === "tab" || key === "enter" && !event.altKey || arrow && (tv || inSheet))
            root.classList.remove("movie-pointer");
        if (key === "tab" && !event.altKey) {
            const controls = focusable(sheet || root);
            const edge = event.shiftKey ? controls[0] : controls.at(-1);
            if (target === edge || !controls.includes(target)) {
                event.preventDefault();
                (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
            }
            return;
        }
        if (target.isContentEditable || target.matches("textarea, input:not([type=range])")) return;
        if (key === "escape" && !event.altKey) {
            event.preventDefault();
            if (event.repeat) return;
            if (openSheet) closeSheet();
            else if (!chapterStrip.hidden) setChapterStrip(false);
            else if (!info.hidden) closePlaybackInfo();
            else if (fullscreenPending) return;
            else if (isFullscreen()) void toggleFullscreen();
            else back.click();
            return;
        }
        if (target.matches("select")) return;
        if ((!event.altKey && (key === "f11" || key === "f")) || event.altKey && key === "enter") {
            if (fullscreen.hidden) return;
            event.preventDefault();
            if (!event.repeat) void toggleFullscreen();
            return;
        }
        if (event.altKey) return;
        if (key === "i") {
            event.preventDefault();
            if (!event.repeat) togglePlaybackInfo();
            return;
        }
        if (event.keyCode === 461 || key === "browserback") {
            event.preventDefault();
            root.dispatchEvent(new Event("movie-back"));
            return;
        }
        // TV: holding Right while playing plays at 2x until it is released. A single press still seeks or moves focus.
        if (tv && key === "arrowright" && event.repeat && !inSheet && !media.paused) {
            event.preventDefault();
            startFast();
            return;
        }
        if (inSheet) {
            const group = target.closest("[role='radiogroup']");
            // A slider keeps its own left and right arrows, also on TV.
            if (target.matches("input[type=range]") && (key === "arrowleft" || key === "arrowright")) return;
            if (arrow && (openSheet === "audio" || openSheet === "style") && group && target.matches("[role='radio']") &&
                !(tv && group.classList.contains("movie-segmented") && (key === "arrowup" || key === "arrowdown"))) {
                const radios = [...group.querySelectorAll("[role='radio']:not([aria-disabled='true'])")];
                const step = key === "arrowdown" || key === "arrowright" ? 1 : -1;
                const index = radios.indexOf(target) + step;
                if (radios[index] || !tv || key === "arrowleft" || key === "arrowright") {
                    event.preventDefault();
                    const next = radios[index] ?? radios.at(step > 0 ? 0 : -1);
                    if (group.classList.contains("movie-segmented")) next?.click();
                    else next?.focus();
                    return;
                }
            }
            const stepper = target.closest(".movie-timing-stepper");
            if (stepper && (key === "arrowleft" || key === "arrowright")) {
                const controls = [...stepper.querySelectorAll(".movie-timing-controls button")];
                event.preventDefault();
                controls.at(key === "arrowleft" ? 0 : -1).focus();
                return;
            }
            if (tv && arrow && moveFocus(target, event.key)) event.preventDefault();
            return;
        }
        if ((key === " " || key === "spacebar") && (chaptersButton.contains(target) ||
            target.closest(".movie-segment-skip, .movie-next-card button, .movie-playback-info button, .movie-chapter-strip button"))) return;
        if (key === " " || key === "spacebar" || key === "k" || key === "enter" && !target.closest("button")) {
            event.preventDefault();
            if (!event.repeat) toggle();
        } else if (arrow) {
            if (target.matches(".movie-sound-slider") && (key === "arrowleft" || key === "arrowright")) return;
            event.preventDefault();
            if ((tv || chapterStrip.contains(target) || target === chaptersButton) && !(event.shiftKey && target === seek) && moveFocus(target, event.key)) return;
            if (key === "arrowleft" || key === "arrowright") {
                seekBy((key === "arrowright" ? 1 : -1) * (event.shiftKey ? 30 : 10));
            } else if (sound) {
                const step = key === "arrowup" ? .05 : -.05;
                const { muted, volume } = sound.state;
                const next = Math.round(Math.min(MAX_VOLUME, Math.max(0, (muted ? 0 : volume) + step)) * 100) / 100;
                sound.set({ volume: next });
                showShortcut(volumeLabel());
            }
        } else if (key === "m" && sound) {
            event.preventDefault();
            if (event.repeat) return;
            sound.toggleMute();
            showShortcut(volumeLabel());
        }
    }, { signal, capture: true });
    function volumeLabel() {
        const { muted, volume } = sound.state;
        return muted ? t("Muted") : t("Volume {0}%", Math.round(volume * 100));
    }

    sync();
    paint();
    syncSubtitles();
    show();
    return {
        root,
        playButton: playPause,
        setSeekImages(rows, images) {
            chapters = rows;
            trickplay = images;
            chaptersButton.hidden = !chapters.length;
            root.classList.toggle("movie-has-chapters", Boolean(chapters.length));
            chapterDuration = undefined;
            for (const chapter of chapters) {
                const action = button("movie-chapter", `${chapter.name}, ${clock(chapter.time)}`, null, {}, () => {
                    if (!duration()) return;
                    try { media.currentTime = Math.min(chapter.time, duration()); }
                    catch { ctx.chapterFailed?.("seek_failed"); showShortcut(t("Could not open this chapter. Try again.")); return; }
                    setChapterStrip(false);
                });
                if (chapter.image) {
                    const image = make("img");
                    image.alt = "";
                    image.loading = "lazy";
                    image.referrerPolicy = "no-referrer";
                    image.onerror = () => { image.remove(); ctx.chapterFailed?.("image_failed"); };
                    image.src = chapter.image;
                    action.append(image);
                }
                action.append(make("strong", "", chapter.name), make("span", "", clock(chapter.time)));
                chapterStrip.append(action);
            }
            paint();
        },
        /** Episodes of the current season, or null when the title is not part of a series. */
        setEpisodes(list, currentId, play) {
            const body = sheets.episodes.body;
            if (!list?.length) {
                if (openSheet === "episodes") closeSheet();
                if (episodesButton === document.activeElement) tracksButton.focus({ preventScroll: true });
            } else if (body.contains(document.activeElement)) {
                sheets.episodes.close.focus({ preventScroll: true });
            }
            episodesButton.hidden = !list?.length;
            body.replaceChildren();
            for (const episode of list ?? []) {
                const row = make("button", "movie-episode");
                row.type = "button";
                const number = episode.IndexNumber != null ? `${episode.IndexNumber}. ` : "";
                row.append(make("span", "movie-episode-name", number + episode.Name));
                const watched = episode.RunTimeTicks > 0 && episode.RunTimeTicks < 120 * 1e7 ? 0 : episode.UserData?.PlayedPercentage;
                if (watched > 0 && watched < 100) {
                    const bar = make("span", "movie-progress"), fill = make("span");
                    bar.setAttribute("aria-hidden", "true");
                    fill.style.width = Math.round(watched) + "%";
                    bar.append(fill);
                    row.append(bar);
                }
                if (episode.Id === currentId) row.setAttribute("aria-current", "true");
                row.addEventListener("click", () => play(episode, row), { signal });
                body.append(row);
            }
        },
        setNext(episode, play, artwork) {
            nextEpisode = episode ? { play: () => play(episode) } : null;
            if (!episode && nextButton === document.activeElement) tracksButton.focus({ preventScroll: true });
            nextButton.hidden = !episode;
            if (episode) {
                nextButton.setAttribute("aria-label", t("Next episode: ") + episode.Name);
                nextTitle.textContent = episode.Name;
                const numbered = episode.ParentIndexNumber != null && episode.IndexNumber != null;
                nextNumber.textContent = numbered ? `S${episode.ParentIndexNumber} E${episode.IndexNumber}` : "";
                nextOverview.textContent = episode.Overview || "";
                nextStill.replaceChildren(...(artwork ? [artwork] : []));
                nextStill.hidden = !artwork;
                nextCount.hidden = !ctx.autoNext;
            }
            updatePlaybackOverlays();
        },
        setSegments(rows) {
            segments = Array.isArray(rows) ? rows.filter(row => row && Object.prototype.hasOwnProperty.call(skipLabels, row.Type) &&
                Number.isSafeInteger(row.StartTicks) && Number.isSafeInteger(row.EndTicks) &&
                row.StartTicks >= 0 && row.StartTicks < row.EndTicks) : [];
            segmentsReady = true;
            updatePlaybackOverlays();
        },
        startGuide,
        say(text) { if (retry.hidden) failure.textContent = text; busy(false); show(); },
        showFailure(reason, run) {
            failure.textContent = reason;
            retry.onclick = run;
            const reveal = retry.hidden;
            retry.hidden = false;
            if (reveal && !openSheet && root.contains(document.activeElement)) retry.focus({preventScroll: true});
            busy(false);
            show();
        },
        subtitleStatus,
        syncSubtitles,
        updatePlaybackInfo,
        playbackInfoState: () => !info.hidden && (infoReturnSheet === "style" ? "style" : "player"),
        reopenPlaybackInfo(state) {
            showPlaybackInfo(state === "style" ? infoOpener : playPause, state === "style" ? "style" : null, !openSheet);
        },
        hint(text) {
            hint.textContent = text;
            const timer = setTimeout(() => { hint.textContent = ""; }, 6000);
            signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
        },
        openSettingsAt() { tracksButton.focus({ preventScroll: true }); },
        useAudioElement(element) {
            if (!sound) return false;
            sound.useAudioElement(element);
            return true;
        },
        openSheetName: () => openSheet,
        reopenSheet(name, focusSubtitle = false) {
            if (name === "subtitles") name = "audio";
            if (name && sheets[name]) toggleSheet(name, name === "audio"
                ? (focusSubtitle ? subtitles : audio).querySelector("[aria-checked='true']") : null);
            if (name === "audio" && focusSubtitle && announcedTrack)
                subtitleAnnouncement.textContent = t("Subtitles: {0}", announcedTrack);
        },
        dispose() { root.remove(); }
    };
}

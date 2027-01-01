import { text as t } from "./strings.js";

// Player controls. movies.js owns the video, Jellyfin and progress reporting.

import { attachSound, soundPanelWanted } from "./movie-sound.js";
import { icon, make, paths } from "./movie-player-ui-dom.js";
import { createPlayerNotices, createPlayerOverlays } from "./movie-player-ui-overlays.js";
import { createPlayerSheets } from "./movie-player-ui-sheets.js";
import { createPlayerCaptions } from "./movie-player-ui-captions.js";
import { createPlayerSeek } from "./movie-player-ui-seek.js";
import { createPlayerFullscreen, createPlayerInput } from "./movie-player-ui-input.js";

export { clock, formatMovieBytes } from "./movie-player-ui-dom.js";
export { cleanCue, hideSoundDescriptions, subtitleBottom } from "./movie-player-ui-captions.js";
export { watchPlayerIdle } from "./movie-player-ui-input.js";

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
    const loaded = make("span", "movie-ui-loaded");
    const seekWrap = make("div", "movie-seek-wrap");
    seekWrap.append(chapterTrack, seek, loaded, tip);
    const seekRow = make("div", "movie-ui-seekrow");
    seekRow.append(elapsed, seekWrap, remaining);

    const fullscreenUi = createPlayerFullscreen({ctx, root, button, playPause, show,
        reportFailure: reason => { failure.textContent = reason; }});
    const {fullscreen} = fullscreenUi;
    const episodesButton = button("movie-ui-action", t("Episodes"), paths.episodes, {}, () => sheetsUi.toggleSheet("episodes"));
    episodesButton.hidden = true;
    const chapterStrip = make("div", "movie-chapter-strip");
    chapterStrip.hidden = true;
    chapterStrip.setAttribute("role", "group");
    chapterStrip.setAttribute("aria-label", t("Chapter list"));
    const chaptersButton = button("movie-ui-action", t("Chapters"), paths.chapters, {}, () => seekUi.setChapterStrip(chapterStrip.hidden));
    chaptersButton.setAttribute("aria-expanded", "false");
    chaptersButton.hidden = true;
    const tracksButton = button("movie-ui-action", t("Audio & Subtitles"), paths.subtitles, {}, () => sheetsUi.toggleSheet("audio"));
    const styleButton = button("movie-ui-action", t("Sound & subtitle style"), paths.style, {}, () => sheetsUi.toggleSheet("style"));
    const sound = soundPanelWanted() ? attachSound(media, { signal }) : null;
    root.classList.toggle("movie-hardware-volume", !sound);
    const nextButton = button("movie-ui-action", t("Next episode"), paths.next, {}, () => overlays.playNext());
    nextButton.hidden = true;
    const actions = make("div", "movie-ui-actions");
    actions.append(episodesButton, nextButton, tracksButton, styleButton, chaptersButton, fullscreen);
    const transport = make("div", "movie-ui-transport");
    transport.append(mid, actions);
    const bottom = make("div", "movie-ui-bottom");
    bottom.append(chapterStrip, seekRow, transport);
    const getOpenSheet = () => sheetsUi.openSheet;
    const isDragging = () => seekUi.dragging;
    const overlays = createPlayerOverlays({ctx, root, button, playPause, nextButton, tracksButton, sound, show,
        duration: () => seekUi.duration(), getOpenSheet, isDragging, getRetry: () => retry,
        getLastInteraction: () => input.lastInteraction, showShortcut: text => notices.showShortcut(text)});
    const {skipSegment, nextCard, guide, guideAnnouncement, updatePlaybackOverlays, updateNextCountdown} = overlays;

    const sync = () => {
        const paused = media.paused || media.ended;
        playPause.setAttribute("aria-label", paused ? t("Play") : t("Pause"));
        playPause.replaceChildren(icon(paused ? paths.play : paths.pause));
        root.classList.toggle("movie-paused", paused);
        show();
    };
    let buffering = !spinner.hidden, held = false;
    const busy = (on, label = t("Buffering")) => {
        buffering = on;
        spinner.hidden = !on && !held;
        if (on && !held && spinnerLabel.textContent !== label) spinnerLabel.textContent = label;
    };
    /** Watching together: the spinner stays while somebody is still loading, whatever this device has ready. Null ends it. */
    const hold = text => {
        held = text != null;
        spinner.hidden = !buffering && !held;
        if (held) spinnerLabel.textContent = text;
    };
    const sheetsUi = createPlayerSheets({ctx, root, button, bottom, mid, playPause, tracksButton, styleButton, episodesButton, sound,
        sync, show, updatePlaybackOverlays, refreshCueTiming: () => captions.refreshCueTiming(), redrawCues: () => captions.redrawCues()});
    const {audioSheet, styleSheet, info, settings, syncSubtitles} = sheetsUi;
    const input = createPlayerInput({ctx, root, playPause, skip, toggle, fullscreenUi, showShortcut: text => notices.showShortcut(text)});
    const {surfaceLayer, fastBadge} = input;
    const notices = createPlayerNotices({ctx, root, spinner, surfaceLayer, getOpenSheet, isDragging, busy, show});
    const {failure, retry, message, spinnerRoot, subs, shortcutStatus, pauseScreen, showShortcut} = notices;
    root.append(surfaceLayer, pauseScreen, subs, spinnerRoot, message, top, bottom, skipSegment, nextCard, guide, guideAnnouncement, shortcutStatus, fastBadge, info, audioSheet, styleSheet);
    input.attachIdle({sheetsUi, isDragging, chapterStrip, retry});
    const captions = createPlayerCaptions({media, root, chapterStrip, seekRow, subs, signal, settings});
    signal.addEventListener("abort", () => {
        input.clearTapTimer();
        notices.clearShortcutTimer();
        overlays.clearTimers();
    });
    const seekUi = createPlayerSeek({ctx, root, button, chapterStrip, chaptersButton, seek, loaded, elapsed, remaining, tip, previewFrame,
        tipTime, chapterTrack, placeSubs: captions.placeSubs, show, updatePlaybackOverlays, showShortcut});
    const {paint} = seekUi;

    function show(delay) { input.show(delay); }

    for (const [type, run] of [["play", sync], ["pause", sync], ["playing", () => {
        busy(false);
        failure.textContent = "";
        if (document.activeElement === retry) playPause.focus({preventScroll: true});
        retry.hidden = true;
        sync();
    }],
        ["waiting", () => busy(true, media.readyState < 1 ? t("Loading") : t("Buffering"))],
        ["seeking", () => busy(true)], ["seeked", () => busy(false)], ["ended", () => { busy(false); sync(); }],
        ["canplay", () => busy(false)], ["timeupdate", paint], ["progress", paint], ["durationchange", paint], ["loadedmetadata", paint]])
        media.addEventListener(type, run, { signal });
    for (const type of ["play", "playing", "pause", "seeking", "seeked", "ended"]) media.addEventListener(type, () => {
        updatePlaybackOverlays();
        updateNextCountdown();
    }, {signal});
    fullscreenUi.attach();
    input.attachKeys({sheetsUi, overlays, chapterStrip, chaptersButton, seek, rewind, forward, episodesButton, nextButton,
        tracksButton, styleButton, seekUi, sound});

    sync();
    paint();
    syncSubtitles();
    show();
    return {
        root,
        playButton: playPause,
        setSeekImages: seekUi.setSeekImages,
        setEpisodes: sheetsUi.setEpisodes,
        setNext: overlays.setNext,
        setSegments: overlays.setSegments,
        startGuide: overlays.startGuide,
        say: notices.say,
        showFailure: notices.showFailure,
        subtitleStatus: sheetsUi.subtitleStatus,
        syncSubtitles,
        updatePlaybackInfo: sheetsUi.updatePlaybackInfo,
        playbackInfoState: sheetsUi.playbackInfoState,
        reopenPlaybackInfo: sheetsUi.reopenPlaybackInfo,
        hint: notices.hint,
        openSettingsAt() { tracksButton.focus({ preventScroll: true }); },
        useAudioElement(element) {
            if (!sound) return false;
            sound.useAudioElement(element);
            return true;
        },
        openSheetName: getOpenSheet,
        reopenSheet: sheetsUi.reopenSheet,
        // What movie-watch-ui.js builds on.
        together: {top, spinnerRoot, button, sheets: sheetsUi, closers: input.closers, layerKeys: input.layerKeys, hold, show,
            credits: overlays.credits, next: () => overlays.next, playNext: overlays.playNext},
        dispose() { root.remove(); }
    };
}

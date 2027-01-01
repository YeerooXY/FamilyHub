// Player idle detection, pointer and remote input, focus navigation and fullscreen.
import { text as t } from "./strings.js";
import { MAX_VOLUME } from "./movie-sound.js";
import { clock, icon, make, paths } from "./movie-player-ui-dom.js";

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

export function createPlayerFullscreen({ctx, root, button, playPause, reportFailure, show}) {
    const {surface, signal} = ctx;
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
            if (!signal.aborted) reportFailure(on ? t("Could not enter full screen. Try again.") : t("Could not exit full screen. Try again."));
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
    function syncFullscreen() {
        const hide = !fullscreenAvailable || ctx.appFullscreen?.() === true;
        if (hide && document.activeElement === fullscreen) playPause.focus({preventScroll: true});
        fullscreen.hidden = hide;
        const label = isFullscreen() ? t("Exit full screen") : t("Full screen");
        fullscreen.replaceChildren(icon(isFullscreen() ? paths.collapse : paths.expand));
        fullscreen.setAttribute("aria-label", label);
    }
    function attach() {
        for (const type of ["fullscreenchange", "webkitfullscreenchange"])
            document.addEventListener(type, syncFullscreen, { signal });
        surface.addEventListener("movie-fullscreenchange", syncFullscreen, { signal });
        syncFullscreen();
    }
    return {fullscreen, isFullscreen, toggleFullscreen, attach, get pending() { return fullscreenPending; }};
}

export function createPlayerInput({ctx, root, playPause, skip, toggle, fullscreenUi, showShortcut}) {
    const {media, surface, back, signal} = ctx;
    const {fullscreen, isFullscreen, toggleFullscreen} = fullscreenUi;
    // Small layers of other modules (the chat field): each closes itself on Escape and Back and says whether it was open.
    const closers = [], closeLayer = () => closers.some(close => close());
    // A layer that covers the film takes the keys that would steer it, and says whether it did.
    const layerKeys = [];
    let lastInteraction = -Infinity;
    let hide, show;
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

    function seekBy(seconds) {
        const before = media.currentTime;
        skip(seconds);
        const moved = Math.round(media.currentTime - before);
        showShortcut(moved ? `${moved > 0 ? "+" : "−"}${Math.abs(moved)} s` : clock(media.currentTime));
    }
    function attachIdle({sheetsUi, isDragging, chapterStrip, retry}) {
        // Controls hide a few seconds after the last touch, playing or paused. Reduced motion only removes the fade, not the hiding.
        // A keyboard or remote focus ring keeps them up so the focused control stays visible.
        root.addEventListener("pointerdown", event => {
            lastInteraction = performance.now();
            root.classList.add("movie-pointer");
            const sheet = sheetsUi.openSheet && sheetsUi.sheets[sheetsUi.openSheet];
            if (sheet && !sheet.node.contains(event.target) && !sheet.opener.contains(event.target))
                event.preventDefault();
        }, { capture: true, signal });
        root.addEventListener("click", event => {
            const sheet = sheetsUi.openSheet && sheetsUi.sheets[sheetsUi.openSheet];
            if (sheet && !sheet.node.contains(event.target) && !sheet.opener.contains(event.target)) {
                event.preventDefault();
                event.stopPropagation();
                sheetsUi.closeSheet();
                return;
            }
            const button = event.target.closest("button");
            if (button && event.detail > 0) button.focus({ preventScroll: true });
        }, { capture: true, signal });
        ({hide, show} = watchPlayerIdle(surface, signal, () => {
            if (isDragging() || sheetsUi.openSheet || !chapterStrip.hidden || retry.hidden && !root.classList.contains("movie-pointer") &&
                root.querySelector(".movie-ui-top :focus-visible, .movie-ui-mid :focus-visible, .movie-ui-bottom :focus-visible")) return;
            root.classList.add("movie-idle");
        }, () => {
            root.classList.remove("movie-idle");
        }));
        // Pressing play: the controls leave after a second instead of the usual three.
        media.addEventListener("play", () => show(1000), { signal });
    }

    function attachKeys({sheetsUi, overlays, chapterStrip, chaptersButton, seek, rewind, forward, episodesButton, nextButton,
        tracksButton, styleButton, seekUi, sound}) {
        const {sheets, info, infoClose, closeSheet, closePlaybackInfo, togglePlaybackInfo} = sheetsUi;
        const {nextCard, playNow, watchCredits, skipSegment} = overlays;
        const {setChapterStrip} = seekUi;
        // TV remotes use the arrows to move between controls and scrub on the seek bar.
        const shown = selector => [...root.querySelectorAll(selector)].filter(control => control.getClientRects().length);
        const rows = () => [[back, ...shown(".movie-watch-open, .movie-watch-pill button"), ...(!info.hidden ? [infoClose] : [])],
            ...shown(".movie-watch-break button, .movie-end-open").map(control => [control]), ...(!nextCard.hidden ? [[playNow], [watchCredits]] : []),
            ...(overlays.activeSkip ? [[skipSegment]] : []), ...(!chapterStrip.hidden ? [[...chapterStrip.children]] : []), [seek],
            [playPause, rewind, forward, episodesButton, nextButton, tracksButton, styleButton, chaptersButton, fullscreen].filter(b => !b.hidden)];
        function moveFocus(target, key) {
            const sheetNode = sheetsUi.openSheet && sheets[sheetsUi.openSheet].node;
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
            else if (sheetsUi.openSheet) closeSheet();
            else if (closeLayer());
            else if (!chapterStrip.hidden) setChapterStrip(false);
            else if (!info.hidden) closePlaybackInfo();
            else if (isFullscreen() && !event.detail?.navigation) void toggleFullscreen();
            else {
                if (!event.detail?.navigation) back.click();
                return;
            }
            event.preventDefault();
        }, { signal });
        document.addEventListener("keydown", event => {
            const target = event.target, key = event.key.toLowerCase();
            if (!(target instanceof HTMLElement) || (!surface.contains(target) && target !== document.body) || target.closest("dialog") ||
                event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey) return;
            const arrow = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key);
            const sheet = sheetsUi.openSheet && sheets[sheetsUi.openSheet].node;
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
                if (sheetsUi.openSheet) closeSheet();
                else if (closeLayer());
                else if (!chapterStrip.hidden) setChapterStrip(false);
                else if (!info.hidden) closePlaybackInfo();
                else if (fullscreenUi.pending) return;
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
            if (event.keyCode !== 461 && key !== "browserback" && layerKeys.some(use => use(event))) return;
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
                if (arrow && (sheetsUi.openSheet === "audio" || sheetsUi.openSheet === "style") && group && target.matches("[role='radio']") &&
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
                target.closest(".movie-segment-skip, .movie-next-card button, .movie-playback-info button, .movie-chapter-strip button, .movie-watch button, .movie-watch-open, .movie-end-open"))) return;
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
    }

    return {surfaceLayer, fastBadge, attachIdle, attachKeys, closers, layerKeys, show: delay => show(delay),
        get lastInteraction() { return lastInteraction; }, clearTapTimer: () => clearTimeout(tapTimer)};
}

function focusable(container) {
    return [...container.querySelectorAll("button, input, select, summary")].filter(control =>
        !control.matches(":disabled") && control.tabIndex >= 0 && control.getClientRects().length &&
        getComputedStyle(control).visibility === "visible" &&
        (!control.closest("details:not([open])") || control.matches("summary")));
}

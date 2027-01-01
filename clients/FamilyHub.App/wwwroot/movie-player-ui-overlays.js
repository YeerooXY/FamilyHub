// Segment skipping, next-episode and parental-guide overlays, and playback notices.
import { text as t } from "./strings.js";
import { make } from "./movie-player-ui-dom.js";

export function createPlayerOverlays({ctx, root, button, playPause, nextButton, tracksButton, sound, show, duration,
    getOpenSheet, isDragging, getRetry, getLastInteraction, showShortcut}) {
    const {media, surface, signal} = ctx;
    let nextEpisode = null;
    let segments = [], segmentsReady = false, activeSkip, skipOpener;
    const skipped = new Set();
    const skipLabels = {Intro: "intro", Recap: "recap", Outro: "credits"};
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
            if (!wasVisible && innerWidth >= 1600 && !sound && !getOpenSheet() && !isDragging() && getRetry().hidden &&
                !surface.querySelector("dialog[open]") && performance.now() - getLastInteraction() > 3000 &&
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
        if (hoveringNext || nextCard.contains(document.activeElement) || getOpenSheet() || document.hidden ||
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
        // One person's setting must not move the film of everybody who watches along.
        const auto = currentSegment && !ctx.together?.() && ((currentSegment.Type === "Intro" && ctx.autoSkipIntro) ||
            (currentSegment.Type === "Recap" && ctx.autoSkipRecap));
        if (auto && !media.paused && !media.seeking &&
            !skipped.has(`${currentSegment.Type}:${currentSegment.StartTicks}:${currentSegment.EndTicks}`)) {
            jumpSegment(currentSegment, true);
            return;
        }
        // The screen after a shared film (movie-watch-end.js) takes the place of the card and of "Skip credits".
        const ending = ctx.together?.() || root.classList.contains("movie-ending");
        const outros = segments.filter(row => row.Type === "Outro");
        const inOutro = outros.length ? outros.some(row => within(row) ||
            media.ended && row.StartTicks <= at && row.EndTicks >= at - 1e6) :
            total > 0 && media.currentTime >= total - 30;
        const offerNext = nextEpisode && !dismissedNext && segmentsReady && inOutro && !getOpenSheet() && !ending;
        // The next-episode card already offers "Play now" and "Watch credits"; a third "Skip credits" choice would compete with it.
        updateSkip(currentSegment && !((offerNext || ending) && currentSegment.Type === "Outro") ? currentSegment : undefined);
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

    /** "rolling" while the credits run and once the film is over, "after" in a scene behind them, "" before them or as long as nobody knows. */
    function credits() {
        const total = duration(), at = Math.min(total, media.currentTime);
        if (media.ended) return "rolling";
        if (!total || !segmentsReady) return "";
        const outros = segments.filter(row => row.Type === "Outro" && row.StartTicks / 1e7 > total / 2);
        if (!outros.length) return at >= total - 30 ? "rolling" : "";
        const end = Math.max(...outros.map(row => row.EndTicks)) / 1e7;
        if (at < Math.min(...outros.map(row => row.StartTicks)) / 1e7) return "";
        return at < end || total - end < 5 ? "rolling" : "after";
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

    function setNext(episode, play, artwork) {
        nextEpisode = episode ? { episode, play: () => play(episode) } : null;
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
    }
    function setSegments(rows) {
        segments = Array.isArray(rows) ? rows.filter(row => row && Object.prototype.hasOwnProperty.call(skipLabels, row.Type) &&
            Number.isSafeInteger(row.StartTicks) && Number.isSafeInteger(row.EndTicks) &&
            row.StartTicks >= 0 && row.StartTicks < row.EndTicks) : [];
        segmentsReady = true;
        updatePlaybackOverlays();
    }
    function clearTimers() {
        clearTimeout(nextTimer);
        clearTimeout(guideTimer);
    }
    return {skipSegment, nextCard, playNow, watchCredits, guide, guideAnnouncement, playNext, updatePlaybackOverlays, credits,
        updateNextCountdown, startGuide, setNext, setSegments, clearTimers, get activeSkip() { return activeSkip; },
        get next() { return nextEpisode?.episode; }};
}

export function createPlayerNotices({ctx, root, spinner, surfaceLayer, getOpenSheet, isDragging, busy, show}) {
    const {media, signal} = ctx;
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
            if (getOpenSheet() || isDragging() || root.matches(".movie-on-break, .movie-ending")) armPauseScreen();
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
    function say(text) { if (retry.hidden) failure.textContent = text; busy(false); show(); }
    function showFailure(reason, run) {
        failure.textContent = reason;
        retry.onclick = run;
        const reveal = retry.hidden;
        retry.hidden = false;
        if (reveal && !getOpenSheet() && root.contains(document.activeElement)) retry.focus({preventScroll: true});
        busy(false);
        show();
    }
    let hintTimer;
    function showHint(text) {
        hint.textContent = text;
        clearTimeout(hintTimer);
        hintTimer = setTimeout(() => { hint.textContent = ""; }, 6000);
    }
    signal.addEventListener("abort", () => clearTimeout(hintTimer), { once: true });
    return {failure, retry, message, spinnerRoot, subs, shortcutStatus, pauseScreen, showShortcut, say, showFailure, hint: showHint,
        clearShortcutTimer: () => clearTimeout(shortcutTimer)};
}

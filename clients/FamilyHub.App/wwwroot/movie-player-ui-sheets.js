// Player sheets, track selection, episode navigation and playback information.
import { text as t } from "./strings.js";
import { formatMovieBytes, icon, make, paths, pullToClose } from "./movie-player-ui-dom.js";
import { createPlayerSoundSettings, createPlayerTrackSettings } from "./movie-player-ui-track-settings.js";

const timingLabels = new Map([
    ["audio", "Synced to the film's dialogue"],
    ["embedded", "Synced to the film's own subtitles"],
    ["english", "Timed to the English track"],
    ["release", "Timing from the release"],
    ["offset", "Shifted to the film's start"]
]);

function subtitleTimingLabel(timing) {
    return timing?.running ? t("Checking timing") : t(timingLabels.get(timing?.method)) ??
        (timing?.sidecar || timing?.method != null ? t("Timing not checked") : "");
}

export function createPlayerSheets({ctx, root, button, bottom, mid, playPause, tracksButton, styleButton, episodesButton, sound,
    sync, show, updatePlaybackOverlays, refreshCueTiming, redrawCues}) {
    const {media, signal} = ctx;
    let openSheet = null;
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
        pullToClose(sheet, closeSheet, signal);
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
    const loadOutputs = createPlayerSoundSettings({sound, mid, button, signal, soundSection, styleBody: sheets.style.body});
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
    const settings = createPlayerTrackSettings({ctx, root, sound, button, subtitles, styleSheet: sheets.style, refreshCueTiming, redrawCues});
    const {subtitleAnnouncement, syncTiming, paintDelay, paintPreviewStill, stopHold} = settings;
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
    settings.addTimingControls();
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
    function toggleSheet(name, focusTarget) {
        if (openSheet === name) return closeSheet();
        const previous = openSheet && sheets[openSheet];
        openSheet = name;
        updatePlaybackOverlays();
        sheets[name].node.hidden = false;
        ctx.subtitleSync?.panel(name === "audio");
        if (name === "audio") { syncAudio(); syncSubtitles(); }
        if (name === "style") { syncTiming(); paintDelay(); paintPreviewStill(); void loadOutputs(); }
        sheets[name].opened?.();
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

    /** Episodes of the current season, or null when the title is not part of a series. */
    function setEpisodes(list, currentId, play) {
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
    }
    function reopenPlaybackInfo(state) {
        showPlaybackInfo(state === "style" ? infoOpener : playPause, state === "style" ? "style" : null, !openSheet);
    }
    function reopenSheet(name, focusSubtitle = false) {
        if (name === "subtitles") name = "audio";
        if (name && sheets[name]) toggleSheet(name, name === "audio"
            ? (focusSubtitle ? subtitles : audio).querySelector("[aria-checked='true']") : null);
        if (name === "audio" && focusSubtitle && announcedTrack)
            subtitleAnnouncement.textContent = t("Subtitles: {0}", announcedTrack);
    }
    return {sheets, makeSheet, audioSheet, styleSheet, info, infoClose, settings, toggleSheet, closeSheet, togglePlaybackInfo, closePlaybackInfo,
        setEpisodes, subtitleStatus, syncSubtitles, updatePlaybackInfo, reopenPlaybackInfo, reopenSheet,
        get openSheet() { return openSheet; },
        playbackInfoState: () => !info.hidden && (infoReturnSheet === "style" ? "style" : "player"),
    };
}

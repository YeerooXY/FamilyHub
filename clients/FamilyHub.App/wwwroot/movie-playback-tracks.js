import { text as t } from "./strings.js";
import { el, select } from "./movie-dom.js";
import { preferencesKey, saveMoviePreferences } from "./movie-preferences.js";
import { libraryId } from "./movie-helpers.js";
import { subtitleRetries } from "./movie-subtitle-retry.js";

export const languageCodes = {
    hu: ["hu", "hun", "hungarian", "magyar"],
    en: ["en", "eng", "english"]
};

export class SubtitleSearchError extends Error {}

export function preferredTrack(tracks, language) {
    if (!languageCodes[language]) return undefined;
    const matches = tracks.filter(track => trackLanguage(track) === language);
    return matches.find(track => track.IsDefault) ?? matches[0];
}

export function trackLanguage(track) {
    let code = track?.Language?.trim().toLowerCase().split(/[-_]/)[0];
    if (!code || code === "und") code = track?.DisplayTitle?.trim().toLowerCase();
    return Object.keys(languageCodes).find(language => languageCodes[language].includes(code));
}

export const textSubtitle = track => track.IsTextSubtitleStream || /^(srt|subrip|ass|ssa|vtt|webvtt)$/i.test(track.Codec ?? "");
const bitmapSubtitle = track => /^(dvdsub|dvd_subtitle|pgs|hdmv_pgs_subtitle|pgssub)$/i.test(track.Codec ?? "");
const filenameStem = path => (path ?? "").split(/[/\\]/).pop().replace(/\.[^.]+$/, "").toLowerCase();

export async function subtitleRows(streams, videoPath, readLineCount) {
    const video = filenameStem(videoPath);
    const rows = await Promise.all(Object.keys(languageCodes).reverse().map(async language => {
        const matches = streams.filter(track => track.Type === "Subtitle" && trackLanguage(track) === language);
        const text = matches.filter(textSubtitle);
        if (text.length < 2) return text[0] ?? matches.find(bitmapSubtitle);
        const sidecar = text.find(track => track.FamilyHubSubtitleSidecar) ?? (video && text.find(track => {
            const name = track.Path?.split(/[/\\]/).pop().toLowerCase();
            return name === `${video}.${language}.srt`;
        }));
        if (sidecar) return sidecar;
        const named = video ? text.filter(track => languageCodes[language].some(code =>
            filenameStem(track.Path) === `${video}.${code}`)) : [];
        const candidates = named.length ? named : text;
        if (candidates.length === 1) return candidates[0];
        const counts = await Promise.all(candidates.map(readLineCount));
        return candidates[counts.indexOf(Math.max(...counts))];
    }));
    return rows.filter(Boolean);
}

// Browser errors can include the stream URL. Keep only known media diagnostic words.
const mediaErrorWords = /\b(?:media_err_(?:aborted|network|decode|src_not_supported)|pipeline_error_(?:decode|network|initialization_failed)|demuxer_error_(?:could_not_open|could_not_parse|no_supported_streams)|decode|decoder|decoding|demuxer|pipeline|media|video|audio|error|failed|failure|format|unsupported|supported|stream|network|aborted|source|invalid|could|not|no|to|open|parse|initialize)\b/gi;
export function mediaErrorMessage(message) {
    return (String(message ?? "").slice(0, 512).replace(/\S*[/=?&#@%\\]\S*|\S*:\S+/g, " ").match(mediaErrorWords) ?? [])
        .join(" ").slice(0, 160);
}

export const externalDts = track => track?.IsExternal && /^(?:dts|dca)(?:$|[-_])/i.test(track.Codec ?? "");
export const labels = { default: "Default", hu: "Hungarian", en: "English", off: "Off" };

export async function preparePlaybackTracks({ctx, item, opener, options, prefs, source, media, audio, selectedAudio,
    original, originalLanguage, preferredAudio, audioLanguage, burnedSubtitle, resume, usageId, playback, playerSignal,
    run, subtitleAttempts, play}) {
    const { app, session, preferenceViewer, searchLibrary, mediaUrl, withinMovieLoad } = ctx;
    const { audioIndex } = options;
    const forceTranscode = options.forceTranscode || burnedSubtitle != null;
    const subtitleUrl = (track, revision) => mediaUrl(`Videos/${item.Id}/${source.Id}/Subtitles/${track.Index}/Stream.vtt`,
        {fhUsage: usageId, ...(revision ? {timingRevision: revision} : {})});
    const subtitleCounts = new Map();
    function readLineCount(track) {
        if (Number.isFinite(track.LineCount) && track.LineCount >= 0) return track.LineCount;
        const key = track.Path || track.Index;
        if (!subtitleCounts.has(key)) subtitleCounts.set(key, withinMovieLoad(async signal => {
            const response = await fetch(subtitleUrl(track), {signal, referrerPolicy: "no-referrer"});
            if (!response.ok) return 0;
            const vtt = await response.text();
            return vtt.split(/\r?\n[ \t]*\r?\n/).reduce((count, block) => {
                const lines = block.split(/\r?\n/);
                const timing = lines.findIndex(line => /^\d[\d:.]+\s+-->\s+\d/.test(line));
                return timing < 0 ? count : count + lines.slice(timing + 1).filter(line => line.trim()).length;
            }, 0);
        }, ctx.life.signal, 2500).catch(() => { subtitleCounts.delete(key); return 0; }));
        return subtitleCounts.get(key);
    }
    const subtitles = await subtitleRows(source.MediaStreams ?? [], source.Path ?? item.Path, readLineCount);
    if (!ctx.active || run.isStale()) return null;
    const deviceLanguage = navigator.language?.split("-")[0].toLowerCase();
    const subtitleLanguage = languageCodes[prefs.subtitles] ? prefs.subtitles : deviceLanguage === "hu" ? "hu" : "en";
    const selectedAudioTrack = audio.find(track => track.Index === selectedAudio);
    const wantsSubtitles = (prefs.subtitles === "hu" || prefs.subtitles === "en") &&
        prefs.audio !== "hu" && trackLanguage(selectedAudioTrack) !== "hu";
    run.initialSubtitle = (wantsSubtitles ? preferredTrack(subtitles, subtitleLanguage)?.Index : undefined) ?? -1;
    const wantedSubtitle = options.subtitleIndex ?? run.initialSubtitle;
    if (burnedSubtitle == null && subtitles.some(track => track.Index === wantedSubtitle && !textSubtitle(track)))
        return { burnSubtitle: wantedSubtitle };
    const audioPick = select(t("Audio track"), []);
    const alternateAudio = originalLanguage === "hu" ? audio.filter(track => track !== original) : audio;
    const audioLanguages = originalLanguage === "en" ? ["en", "hu"] : ["original", "en", "hu"];
    for (const language of audioLanguages) {
        let track;
        if (language === "original") track = original;
        else if (language === "en" && originalLanguage === "en" && original) track = original;
        else if (alternateAudio.includes(selectedAudioTrack) && trackLanguage(selectedAudioTrack) === language)
            track = selectedAudioTrack;
        else track = preferredTrack(alternateAudio, language);
        if (!track) continue;
        const option = new Option(language === "original" ? t("Original") : t(labels[language]), track.Index);
        option.dataset.language = language;
        audioPick.add(option);
    }
    audioPick.value = String(selectedAudio);
    audioPick.onchange = () => {
        const index = Number(audioPick.value);
        const keepBitmap = playback.subtitleOverride != null || trackLanguage(audio.find(track => track.Index === index)) !== "hu";
        ctx.send("reloaded", playback.method, "", Math.floor(media.currentTime / 60), {reason: "audio"});
        return play(item, opener, { sheet: "audio", audioIndex: index,
            position: run.metadataLoaded ? media.currentTime : resume, paused: media.paused,
            subtitleIndex: playback.subtitleOverride, burnedSubtitle: keepBitmap ? burnedSubtitle : undefined,
            dataSaver: playback.dataSaver, forceTranscode: options.forceTranscode,
            sourceId: forceTranscode ? source.Id : undefined });
    };
    const subtitlePick = select(t("Subtitle track"), [[-1, t("Off")]]);
    const notice = el("p");
    notice.setAttribute("role", "status");
    media.controls = false; media.playsInline = true; media.preload = "metadata";
    media.className = "movie-video";
    media.crossOrigin = "anonymous";
    media.referrerPolicy = "no-referrer";
    media.setAttribute("aria-label", item.Name);
    const textTracks = new Map();
    const retries = subtitleRetries({signal: playerSignal, selected: () => Number(subtitlePick.value),
        status: text => { if (!searchingSubtitles) run.ui?.subtitleStatus(text); },
        reload(stream) {
            removeSubtitleTrack(stream.Index);
            addSubtitleTrack(stream);
            playback.setSubtitles(playback.subtitleOverride);
        }});
    function addSubtitleTrack(s, revision) {
        const track = el("track"); track.kind = "subtitles"; track.label = s.DisplayTitle || s.Language || t("Subtitles");
        track.srclang = s.Language || "und";
        track.src = subtitleUrl(s, revision);
        retries.watch(track, s);
        media.append(track);
        textTracks.set(s.Index, track.track);
    }
    function removeSubtitleTrack(index) {
        const track = textTracks.get(index);
        if (!track) return;
        track.mode = "disabled";
        [...media.querySelectorAll("track")].find(node => node.track === track)?.remove();
        textTracks.delete(index);
    }
    function populateSubtitles() {
        subtitlePick.replaceChildren(new Option(t("Off"), -1));
        for (const track of subtitles) {
            const option = new Option(t(labels[trackLanguage(track)]), track.Index);
            option.dataset.language = trackLanguage(track);
            subtitlePick.add(option);
            if (textSubtitle(track) && !textTracks.has(track.Index)) addSubtitleTrack(track);
        }
    }
    populateSubtitles();
    playback.setSubtitles = (index) => {
        playback.subtitleOverride = index;
        const selected = index ?? run.initialSubtitle;
        const activeSubtitle = burnedSubtitle === selected || textTracks.has(selected) ? selected : -1;
        for (const [trackIndex, track] of textTracks)
            track.mode = trackIndex === activeSubtitle ? "hidden" : "disabled"; // hidden: the player draws the cues itself
        subtitlePick.value = String(activeSubtitle);
        retries.changed();
        const audioFallback = audioIndex == null && audioLanguage !== "default" && (!preferredAudio || preferredAudio.Index !== selectedAudio);
        notice.textContent = [
            audioFallback ? t("{0} audio unavailable. Using the default track.", t(labels[audioLanguage])) : "",
            audioIndex != null && audioIndex !== selectedAudio ? t("Selected audio track unavailable. Using the default track.") : ""
        ].filter(Boolean).join(" ");
    };
    function chooseSubtitle(index, override) {
        const burn = subtitles.find(track => track.Index === index && !textSubtitle(track))?.Index;
        if (burn !== burnedSubtitle) {
            const position = run.metadataLoaded || media.currentTime > 0 ? media.currentTime : resume;
            ctx.send("reloaded", playback.method, "", Math.floor(media.currentTime / 60), {reason: "subtitle"});
            return play(item, opener, { sheet: "audio", focusSubtitle: true,
                sourceId: source.Id, audioIndex: selectedAudio, subtitleIndex: index, burnedSubtitle: burn,
                forceTranscode: options.forceTranscode, position,
                paused: media.paused, dataSaver: playback.dataSaver });
        }
        playback.setSubtitles(override);
    }
    // The viewer's own pick becomes their subtitle preference, so the next film starts with it.
    function rememberSubtitleChoice(index) {
        const language = index < 0 ? "off" : trackLanguage(subtitles.find(track => track.Index === index));
        if (!["off", "hu", "en"].includes(language) || prefs.subtitles === language) return;
        prefs.subtitles = language;
        saveMoviePreferences(preferenceViewer, prefs);
    }
    subtitlePick.onchange = () => {
        const index = Number(subtitlePick.value);
        rememberSubtitleChoice(index);
        return chooseSubtitle(index, index);
    };

    const subtitleItem = /^[a-f\d]{32}$|^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(source.Id) ? source.Id : item.Id;
    const subtitlePath = `Items/${encodeURIComponent(subtitleItem)}`;
    const remote = subtitlePath + "/RemoteSearch/Subtitles/";
    const timingJobs = new Map();
    let timingPanelOpen = false, timingTimer, timingRequest, timingErrors = 0;
    const timingTrack = code => subtitles.find(track => trackLanguage(track) === code);
    function watchTiming(track, newDownload = false) {
        if (track.FamilyHubSubtitleSidecar && (newDownload || track.FamilyHubSubtitleTiming?.state === "running")) {
            const code = trackLanguage(track);
            if (!timingJobs.has(code)) timingJobs.set(code, "running");
        }
    }
    subtitles.forEach(track => watchTiming(track));
    const syncFailure = code => t("Could not resync the {0} subtitles. Try again later.", t(labels[code]));
    function scheduleTimingPoll() {
        if (!timingPanelOpen || playerSignal.aborted || timingTimer || timingRequest ||
            ![...timingJobs.values()].includes("running")) return;
        timingTimer = setTimeout(pollTiming, 5000);
    }
    let searchingSubtitles;
    async function pollTiming() {
        timingTimer = undefined;
        const watching = [...timingJobs].filter(([, state]) => state === "running").map(([code]) => code);
        const pending = {};
        timingRequest = pending;
        let reply;
        try {
            reply = JSON.parse(await app.invokeMethodAsync("MovieSubtitleTiming", subtitleItem));
            if (timingRequest !== pending) return;
            if (!reply || reply.error) throw Error(t("Subtitle timing unavailable"));
            timingErrors = 0;
        } catch {
            if (timingRequest !== pending) return;
            if (++timingErrors < 3) {
                timingRequest = undefined;
                scheduleTimingPoll();
                return;
            }
            reply = {};
        }
        if (timingRequest !== pending || playerSignal.aborted) return;
        timingRequest = undefined;
        const notices = [];
        for (const code of watching) {
            const timing = reply[code];
            if (timing?.state === "running") continue;
            timingJobs.delete(code);
            const track = timingTrack(code);
            if (track) track.FamilyHubSubtitleTiming = timing ?? {method: track.FamilyHubSubtitleTiming?.method, state: "failed"};
            if (timing?.state === "idle" && track?.FamilyHubSubtitleSidecar) {
                removeSubtitleTrack(track.Index);
                addSubtitleTrack(track, Date.now());
                playback.setSubtitles(playback.subtitleOverride);
                notices.push(t("{0} subtitles resynced", t(labels[code])));
            } else notices.push(syncFailure(code));
        }
        if (notices.length) run.ui.subtitleStatus(notices.join(" "), searchingSubtitles || undefined);
        run.ui.syncSubtitles();
        scheduleTimingPoll();
    }
    const subtitleSync = {
        timing(code) {
            const track = timingTrack(code);
            return track && {sidecar: track.FamilyHubSubtitleSidecar,
                method: track.FamilyHubSubtitleTiming?.method,
                running: timingJobs.has(code)};
        },
        panel(open) {
            timingPanelOpen = open;
            if (open) scheduleTimingPoll();
            else {
                clearTimeout(timingTimer);
                timingTimer = timingRequest = undefined;
                timingErrors = 0;
            }
        },
        async run(code) {
            if (timingJobs.has(code) || playerSignal.aborted) return;
            timingJobs.set(code, "starting");
            run.ui.subtitleStatus("", searchingSubtitles || undefined);
            try {
                const reply = JSON.parse(await app.invokeMethodAsync("MovieSyncSubtitle", subtitleItem, code));
                if (playerSignal.aborted) return;
                if (reply?.state !== "running") throw Error("Subtitle sync unavailable");
                timingJobs.set(code, "running");
                scheduleTimingPoll();
            } catch {
                timingJobs.delete(code);
                if (!playerSignal.aborted) run.ui.subtitleStatus(syncFailure(code), searchingSubtitles || undefined);
            }
        }
    };
    playerSignal.addEventListener("abort", () => subtitleSync.panel(false), {once: true});
    const subtitleSearch = {
        message(error) {
            return error instanceof SubtitleSearchError ? error.message : t("Could not search for subtitles. Try again.");
        },
        async find(language, automatic = false) {
            let results;
            try {
                results = await searchLibrary(remote + language, {}, undefined, playerSignal);
            } catch {
                if (playerSignal.aborted) return null;
            }
            const matches = Array.isArray(results)
                ? results.filter(result => typeof result?.Id === "string" && result.Id) : [];
            if (matches.length) return matches;
            await this.add(null, language, automatic);
            return null;
        },
        async add(result, language, automatic = false) {
            const readTracks = async () => {
                const fresh = await searchLibrary(subtitlePath, {userId: session.user}, undefined, playerSignal);
                return (fresh.MediaSources?.find(candidate => candidate.Id === source.Id)?.MediaStreams
                    ?? fresh.MediaStreams ?? []).filter(stream => stream.Type === "Subtitle");
            };
            const code = language === "hun" ? "hu" : "en";
            const existing = result ? await readTracks() : [...subtitles];
            let saved;
            if (result) await searchLibrary(remote + encodeURIComponent(result.Id), {}, {}, playerSignal);
            else {
                if (playerSignal.aborted) return;
                try {
                    saved = JSON.parse(await app.invokeMethodAsync("MovieFetchSubtitle", subtitleItem, code));
                } catch {
                    throw new SubtitleSearchError(t("The server did not respond to the subtitle request. Try again."));
                }
                if (playerSignal.aborted) return;
                if (saved?.error === "Subtitle provider is not set up")
                    throw new SubtitleSearchError(saved.error + ". Ask an admin to configure the OpenSubtitles API key.");
                if (typeof saved?.error === "string" && saved.error)
                    throw new SubtitleSearchError(saved.error);
                if (saved?.added !== true)
                    throw new SubtitleSearchError(t("The server did not respond to the subtitle request. Try again."));
            }
            for (let attempt = 0; attempt < 12 && !playerSignal.aborted; attempt++) {
                if (attempt) await new Promise(resolve => setTimeout(resolve, 500));
                if (playerSignal.aborted) return;
                let refreshed;
                try {
                    refreshed = await readTracks();
                } catch (error) {
                    if (!saved) throw error;
                    break;
                }
                const matching = refreshed.filter(track => track.IsExternal && textSubtitle(track) && trackLanguage(track) === code);
                const added = matching.filter(track => !existing.some(old =>
                    old.Path && track.Path ? old.Path === track.Path : old.Index === track.Index));
                const track = added[0] ?? (saved?.existing ? matching[0] : null);
                if (!track || playerSignal.aborted) continue;
                const ranked = await subtitleRows(refreshed, source.Path ?? item.Path, readLineCount);
                if (playerSignal.aborted) return;
                const prior = subtitles.find(stream => stream.Index === Number(subtitlePick.value));
                for (const stream of subtitles) {
                    if (ranked.some(candidate => candidate.Index === stream.Index && candidate.Path === stream.Path)) continue;
                    removeSubtitleTrack(stream.Index);
                }
                subtitles.splice(0, subtitles.length, ...ranked);
                ranked.forEach(stream => watchTiming(stream, saved?.existing === false && trackLanguage(stream) === code));
                scheduleTimingPoll();
                populateSubtitles();
                const addedIndex = preferredTrack(subtitles, code)?.Index ?? -1;
                if (automatic && playback.subtitleOverride == null) {
                    run.initialSubtitle = addedIndex;
                    if (chooseSubtitle(addedIndex, undefined)) return;
                } else {
                    const retained = prior && subtitles.find(stream => prior.Path
                        ? prior.Path === stream.Path : prior.Index === stream.Index && trackLanguage(prior) === trackLanguage(stream));
                    const selected = (retained ?? preferredTrack(subtitles, trackLanguage(prior)))?.Index ?? -1;
                    if (playback.subtitleOverride == null) run.initialSubtitle = selected;
                    if (chooseSubtitle(selected, playback.subtitleOverride == null ? undefined : selected)) return;
                }
                run.ui.syncSubtitles();
                return;
            }
            if (saved?.refresh_pending)
                throw new SubtitleSearchError(t("Subtitles were saved. Jellyfin could not refresh this title. Retry or ask an admin to check the library."));
            if (saved) throw new SubtitleSearchError(t("Subtitles were saved. Give the library a moment, then retry or reopen the video."));
            throw Error(t("Subtitle track unavailable"));
        }
    };
    subtitleSearch.run = async (language, automatic = false) => {
        if (!languageCodes[language] || searchingSubtitles || playerSignal.aborted || preferredTrack(subtitles, language)) return;
        const subtitleCode = language === "hu" ? "hun" : "eng";
        const name = t(labels[language]);
        searchingSubtitles = language;
        run.ui.subtitleStatus(t("Searching for {0} subtitles", name), language);
        let best;
        try {
            const found = await subtitleSearch.find(subtitleCode, automatic);
            if (playerSignal.aborted) return;
            if (found) {
                best = found.sort((a, b) => (b.DownloadCount ?? 0) - (a.DownloadCount ?? 0) ||
                    (b.CommunityRating ?? 0) - (a.CommunityRating ?? 0))[0];
                await subtitleSearch.add(best, subtitleCode, automatic);
            }
            if (!playerSignal.aborted) run.ui.subtitleStatus(t("Found"));
        } catch (error) {
            if (!playerSignal.aborted) run.ui.subtitleStatus(best
                ? t("Could not add subtitles. Try again or ask an admin to check subtitle permissions and storage.")
                : subtitleSearch.message(error));
        } finally {
            searchingSubtitles = undefined;
        }
    };
    function autoSubtitles() {
        if (!wantsSubtitles || options.subtitleIndex != null || preferredTrack(subtitles, subtitleLanguage)) return;
        const key = preferencesKey(preferenceViewer) + ":autosub:" + item.Id + ":" + subtitleLanguage;
        let tried = subtitleAttempts.has(key);
        try {
            tried ||= sessionStorage.getItem(key) === "1";
            if (!tried) sessionStorage.setItem(key, "1");
        } catch { /* The in-memory attempt still covers this Movies view. */ }
        if (tried) return;
        subtitleAttempts.add(key);
        void subtitleSearch.run(subtitleLanguage, true);
    }

    return { audioPick, subtitlePick, notice, subtitles, selectedAudioTrack, subtitleSync, subtitleSearch, autoSubtitles };
}

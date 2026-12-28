import { text as t } from "./strings.js";
import { button, el } from "./movie-dom.js";
import { audioLanguage as audioLanguageName, movieDialog } from "./movie-audio-ui.js";
import { nominalHeight } from "./movie-releases.js";
import { dataLimits, movieScreen } from "./movie-preferences.js";
import { isShortMovie, libraryId, plural, savedPosition } from "./movie-helpers.js";
import { externalDts, preferredTrack, trackLanguage } from "./movie-playback-tracks.js";

// hls.js is a classic UMD script. It never reached the app through import() (hls_loaded=False in every transcode
// failure on Windows and Android, 26 Nov), so load it the way the web player does, with a script element.
let hlsLoading;
export function loadHls() {
    if (globalThis.Hls) return Promise.resolve();
    hlsLoading ??= new Promise(resolve => {
        const script = document.createElement("script");
        script.src = new URL("vendor/hls.light.min.js", document.baseURI).href;
        script.onload = script.onerror = () => resolve();
        document.head.append(script);
    }).then(() => globalThis.Hls ? undefined : import("./vendor/hls.light.min.js").catch(() => {}))
      .then(() => { if (!globalThis.Hls) hlsLoading = undefined; });
    return hlsLoading;
}

export function videoRange(track) {
    const range = track?.VideoRangeType || track?.VideoRange;
    if (/^(HDR|HLG|DOVI|DolbyVision)/i.test(range ?? "") || /^HDR$/i.test(track?.VideoRange ?? "") ||
        /^(smpte2084|arib-std-b67)$/i.test(track?.ColorTransfer ?? ""))
        return "HDR";
    if (/^SDR$/i.test(range ?? "") || /^SDR$/i.test(track?.VideoRange ?? "")) return "SDR";
    return "";
}

export const conversionReasons = {
    VideoRangeTypeNotSupported: t("HDR to SDR"),
    VideoCodecNotSupported: t("Unsupported video codec"),
    AudioCodecNotSupported: t("Unsupported audio codec"),
    SubtitleCodecNotSupported: t("Unsupported subtitle format"),
    VideoResolutionNotSupported: t("Screen resolution limit"),
    ContainerBitrateExceedsLimit: t("Bitrate limit"),
    VideoBitrateNotSupported: t("Bitrate limit"),
    AudioChannelsNotSupported: t("Audio channel limit"),
    ContainerNotSupported: t("Unsupported file format")
};

export async function negotiateStream({ctx, item, opener, options, prefs, requestSignal, nativeHls, forceTranscode,
    burnedSubtitle, attempt, readResume, chooseResume, openPlayer, isStale, clearResumeRequest, onFailureMessage}) {
    const { session, request, mediaUrl, withinMovieLoad, currentConnection, qualityFor, getConnectionRevision } = ctx;
    const { audioIndex, position, sourceId } = options;
    if (!nativeHls && !globalThis.Hls && (globalThis.MediaSource || globalThis.ManagedMediaSource))
        await loadHls();
    const network = getConnectionRevision();
    let playbackConnection = await currentConnection();
    const quality = qualityFor(prefs.dataSaver, playbackConnection);
    if (isStale() || requestSignal.aborted) return null;
    const limit = dataLimits[quality];
    const configuredScreen = movieScreen(prefs.screen);
    const maxHeight = Math.min(configuredScreen.height, limit?.height ?? Infinity);
    const Hls = nativeHls ? null : globalThis.Hls;
    const hls = nativeHls || Hls?.isSupported();
    // Browsers cannot decode TrueHD or DTS-HD, so the server converts the sound: 5.1 AAC on large screens, stereo on phones.
    const outputChannels = matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 600 ? 2 : 6;
    const profile = { Name: "FamilyHub web video",
        DirectPlayProfiles: [{ Type: "Video", Container: "mp4,m4v", VideoCodec: "h264", AudioCodec: "aac,mp3" }],
        TranscodingProfiles: [{ Type: "Video", Context: "Streaming", Protocol: hls ? "hls" : "http",
            Container: hls ? "ts" : "mp4", VideoCodec: "h264", AudioCodec: "aac", MaxAudioChannels: String(outputChannels) }],
        SubtitleProfiles: [{ Format: "vtt", Method: "External" }, ...(burnedSubtitle == null ? [] :
            ["dvdsub", "dvd_subtitle", "pgs", "pgssub", "hdmv_pgs_subtitle"].map(Format => ({ Format, Method: "Encode" })))] };
    const condition = (Property, Value) => ({ Condition: "LessThanEqual", Property, Value: String(Value), IsRequired: true });
    profile.CodecProfiles = [{ Type: "Video", Codec: "h264",
        Conditions: [condition("Height", maxHeight), condition("Width", configuredScreen.width)] }];
    if (limit) {
        profile.MaxStreamingBitrate = limit.bitrate;
        if (limit.audioBitrate) {
            profile.TranscodingProfiles[0].MaxAudioChannels = "2";
            profile.TranscodingProfiles[0].EnableAudioVbrEncoding = false;
            profile.CodecProfiles.push({ Type: "VideoAudio", Codec: "aac",
                Conditions: [condition("AudioBitrate", limit.audioBitrate), condition("AudioChannels", 2)] });
        }
    }
    let toneMap = false;
    const playbackInfo = (sourceId, index, signal) => request("Items/" + item.Id + "/PlaybackInfo", {userId: session.user}, {
        UserId: session.user, DeviceProfile: profile,
        ...(sourceId ? {MediaSourceId: sourceId, SubtitleStreamIndex: burnedSubtitle ?? -1} : {}),
        ...(index != null ? {AudioStreamIndex: index} : {}),
        ...(limit ? { MaxStreamingBitrate: limit.bitrate } : {}),
        ...(limit || forceTranscode || toneMap ? { AllowVideoStreamCopy: false } : {}),
        ...(limit || forceTranscode ? { AllowAudioStreamCopy: false } : {}),
        MaxAudioChannels: limit?.audioBitrate ? 2 : outputChannels,
        EnableDirectPlay: !forceTranscode && !limit && !toneMap && index == null,
        EnableDirectStream: !forceTranscode && !limit && !toneMap,
        EnableTranscoding: true }, signal);
    const [resultInfo, freshItem] = await Promise.all([
        withinMovieLoad(signal => playbackInfo(sourceId, forceTranscode ? audioIndex : undefined, signal), requestSignal),
        position == null ? readResume(item, requestSignal) : null
    ]);
    if (isStale() || requestSignal.aborted) return null;
    let result = resultInfo;
    if (result) onFailureMessage(result.ErrorCode === "NoCompatibleStream" ? t("The server found no compatible stream.") :
        t("The server did not provide a playable version."));
    let source = result?.MediaSources?.[0];
    if (!source) throw Error();
    const inputVideo = source.MediaStreams?.find(track => track.Type === "Video" && !track.IsExternal);
    const inputRange = videoRange(inputVideo);
    toneMap = matchMedia("(dynamic-range: high)").matches === false && inputRange === "HDR";
    if (toneMap) {
        onFailureMessage(t("The server could not prepare an SDR stream."));
        result = await withinMovieLoad(signal => playbackInfo(source.Id, forceTranscode ? audioIndex : undefined, signal), requestSignal);
        if (isStale() || requestSignal.aborted) return null;
        source = result?.MediaSources?.[0];
        if (!source?.TranscodingUrl) throw Error();
    }
    const runtime = source.RunTimeTicks || freshItem?.RunTimeTicks || item.RunTimeTicks;
    let resume = position ?? (isShortMovie(runtime) ? 0 : savedPosition(item, freshItem));
    if (attempt) {
        const promptOpener = options.promptOpener ?? opener;
        if (!promptOpener?.isConnected || promptOpener.closest("[hidden]")) return null;
        const total = runtime / 1e7;
        if (resume > 120 && resume < total * .95 && ctx.movieUi.resumePrompt) {
            const choice = await chooseResume(item, promptOpener, requestSignal, resume, total);
            if (!choice || isStale() || requestSignal.aborted) return null;
            if (choice === "restart") resume = 0;
        }
        clearResumeRequest();
        openPlayer();
    }
    if (freshItem) item = {...item, RunTimeTicks: runtime, OfficialRating: freshItem.OfficialRating || item.OfficialRating};
    const audioLanguage = prefs.audio;
    const audio = (source.MediaStreams || []).filter(s => s.Type === "Audio");
    const internalAudio = audio.filter(track => !track.IsExternal);
    if (freshItem?.OriginalLanguage && freshItem.OriginalLanguage !== item.OriginalLanguage)
        item = {...item, OriginalLanguage: freshItem.OriginalLanguage};
    const originalCode = source.OriginalLanguage ?? item.OriginalLanguage;
    const originalName = audioLanguageName(originalCode);
    const knownOriginalLanguage = trackLanguage({Language: originalCode}) ??
        (originalName !== "Language unknown" ? "original" : undefined);
    const original = audio.find(track => track.IsOriginal) ?? (knownOriginalLanguage
        ? internalAudio.find(track => knownOriginalLanguage === "original" ? audioLanguageName(track.Language) === originalName
            : trackLanguage(track) === knownOriginalLanguage)
        : internalAudio.find(track => /\boriginal\b/i.test(track.DisplayTitle ?? "")));
    const originalLanguage = trackLanguage(original) ??
        (audioLanguageName(original?.Language) !== "Language unknown" ? "original" : knownOriginalLanguage);
    const preferredAudio = preferredTrack(audio, audioLanguage === "default" ? "en" : audioLanguage) ??
        (audioLanguage === "default" ? undefined : preferredTrack(audio, prefs.backupAudio));
    const defaultAudio = audio.find(track => track.Index === source.DefaultAudioStreamIndex)?.Index ??
        audio.find(track => track.IsDefault)?.Index ?? audio[0]?.Index;
    const defaultSubtitle = source.DefaultSubtitleStreamIndex;
    const chosenAudio = audioIndex ?? preferredAudio?.Index ?? original?.Index ?? internalAudio[0]?.Index ?? audio[0]?.Index;
    // A 7.1 track (TrueHD, DTS-HD) is costly to convert. When the film also carries a 5.1 or smaller track in the
    // same language, play that one unless the viewer picked a track.
    const chosenTrack = audio.find(track => track.Index === chosenAudio);
    const lighterAudio = audioIndex == null && (chosenTrack?.Channels ?? 0) > 6 ? internalAudio
        .filter(track => track.Index !== chosenAudio && track.Channels >= 2 && track.Channels <= 6 &&
            /^(?:eac3|ac3|aac|dts)$/i.test(track.Codec ?? "") && !/commentar/i.test(track.Title ?? track.DisplayTitle ?? "") &&
            audioLanguageName(track.Language) === audioLanguageName(chosenTrack.Language))
        .sort((a, b) => b.Channels - a.Channels)[0] : undefined;
    const requestedAudio = lighterAudio?.Index ?? chosenAudio;
    let selectedAudio = forceTranscode ? audioIndex ?? defaultAudio : defaultAudio;
    const canDirect = !forceTranscode && !limit && !toneMap;
    let direct = canDirect && source.SupportsDirectPlay;
    // A static stream leaves audio selection to the browser. Ask Jellyfin to select the track on multi-audio files.
    const customAudio = audio[0]?.IsExternal || audio.length > 1 &&
        (audioLanguage !== "default" || audioIndex != null || requestedAudio !== defaultAudio || requestedAudio !== audio[0]?.Index ||
            audio.some(track => track.IsDefault && track.Index !== requestedAudio))
        ? requestedAudio : undefined;
    const selectedTrack = audio.find(track => track.Index === (requestedAudio ?? defaultAudio));
    if (!forceTranscode && externalDts(selectedTrack))
        return { retryOptions: {...options, audioIndex: selectedTrack.Index, sourceId: source.Id, forceTranscode: true, position: resume} };
    if ((!forceTranscode && customAudio != null) || (!toneMap && !sourceId && !direct && defaultSubtitle >= 0)) {
        const playback = await withinMovieLoad(signal => playbackInfo(source.Id, customAudio, signal), ctx.life.signal).catch(() => null);
        if (isStale()) return null;
        const configured = playback?.MediaSources?.[0];
        if (configured?.TranscodingUrl || (canDirect && configured?.SupportsDirectPlay && customAudio == null)) {
            selectedAudio = customAudio ?? configured.DefaultAudioStreamIndex ?? defaultAudio;
            direct = canDirect && configured.SupportsDirectPlay && customAudio == null;
            result = playback;
            source = configured;
        } else if (customAudio != null || !direct && defaultSubtitle >= 0) {
            if (forceTranscode) throw Error();
            return { retryOptions: {...options, audioIndex: requestedAudio ?? defaultAudio, sourceId: source.Id, forceTranscode: true, position: resume} };
        }
    }
    const reasons = Array.isArray(source.TranscodeReasons) ? source.TranscodeReasons.filter(reason => typeof reason === "string") : [];
    const remux = reasons.length ? reasons.every(reason => reason === "ContainerNotSupported") :
        source.SupportsDirectStream !== false;
    const method = direct ? "DirectPlay" : canDirect && remux ? "DirectStream" : "Transcode";
    const path = direct ? "Videos/" + item.Id + "/stream" : source.TranscodingUrl;
    if (!path && !forceTranscode)
        return { retryOptions: {...options, audioIndex: requestedAudio ?? defaultAudio, sourceId: source.Id, forceTranscode: true, position: resume} };
    if (!path) throw Error();
    const stream = mediaUrl(path, {mediaSourceId: source.Id, playSessionId: result.PlaySessionId});
    const nativePlaylist = nativeHls && !direct && /\.m3u8$/i.test(stream.pathname);
    if (direct) stream.searchParams.set("static", "true");
    else {
        for (const [key, ceiling] of [["maxWidth", configuredScreen.width], ["maxHeight", maxHeight]]) {
            let capped = ceiling;
            for (const name of [...stream.searchParams.keys()]) {
                if (name.toLowerCase() !== key.toLowerCase()) continue;
                for (const value of stream.searchParams.getAll(name)) {
                    const size = Number(value);
                    if (Number.isSafeInteger(size) && size > 0) capped = Math.min(capped, size);
                }
                stream.searchParams.delete(name);
            }
            stream.searchParams.set(key, capped);
        }
    }
    if (!direct && !hls && resume > 0) {
        ctx.note("cannot-resume");
        await ctx.playback.closePlayback();
        if (ctx.active && !ctx.playback.isPlaying()) ctx.showPlaybackNotice(t("This device cannot resume this video. Continue on another device."), document.activeElement);
        return null;
    }
    return {
        stream, result, source, method, direct, nativePlaylist, hls, Hls, inputVideo, inputRange,
        limit, maxHeight, network, playbackConnection, quality, audio, original, originalLanguage,
        preferredAudio, audioLanguage, selectedAudio, selectedTrack, reasons, toneMap, resume, item
    };
}

export function attachPlaybackHls(Hls, resume, captureStatus, onError) {
    const Loader = Hls.DefaultConfig?.loader;
    // Loads up to 120 MB ahead, about two minutes at 8 Mbit/s, so a weak spot in the connection is bridged; what was watched
    // a minute ago makes room. A device with less room says so and hls.js settles for less.
    const config = {startPosition: resume, enableWorker: false, maxBufferSize: 120_000_000, backBufferLength: 60};
    if (Loader) config.loader = class extends Loader {
        load(context, settings, callbacks) {
            const {onSuccess, onError: onLoadError} = callbacks;
            super.load(context, settings, {...callbacks,
                onSuccess(response, stats, request, network) {
                    captureStatus(request, network?.status ?? response.code ?? 200);
                    onSuccess(response, stats, request, network);
                },
                onError(response, request, network, stats) {
                    captureStatus(request, network?.status || response.code);
                    onLoadError(response, request, network, stats);
                }
            });
        }
    };
    const instance = new Hls(config);
    instance.on(Hls.Events.ERROR, (_event, data) => onError(data));
    return instance;
}

export async function startNativeHls({ctx, media, stream, playback, playerSignal, requestSignal, run, startMedia, failed}) {
    // The opening request signal ends when play() returns, so a retry started afterwards follows the player instead.
    const isCurrent = () => ctx.active && !run.isStale() && ctx.playback.getCurrent() === playback &&
        (run.nativeRetried || !requestSignal.aborted) && !playerSignal.aborted;
    if (!isCurrent()) return;
    run.recovering = true;
    if (run.nativeRetried) {
        // The second start goes without the cross-origin check: a film without its subtitles is better than none.
        media.removeAttribute("crossorigin");
        media.removeAttribute("src");
        media.load();
    }
    run.ui.say(t("Preparing the stream"));
    const ready = await ctx.withinMovieLoad(async bounded => {
        const read = async target => {
            const response = await fetch(target, {signal: bounded, credentials: "same-origin",
                cache: "no-store", referrerPolicy: "no-referrer", redirect: "error"});
            if (response.status !== 200) return "";
            const body = await response.text();
            return /^#EXTM3U\r?\n/.test(body) ? body : "";
        };
        while (!bounded.aborted && isCurrent()) {
            try {
                let playlist = await read(stream);
                const variant = playlist.match(/^#EXT-X-STREAM-INF:[^\r\n]*\r?\n([^#\s][^\r\n]*)/m)?.[1];
                if (variant) {
                    const target = new URL(variant, stream);
                    playlist = target.origin === stream.origin && target.pathname.startsWith(ctx.mediaBase.pathname) &&
                        !bounded.aborted && isCurrent() ? await read(target) : "";
                }
                if (!bounded.aborted && /^#EXTINF:[^\r\n]*\r?\n(?:[ \t]*(?:#[^\r\n]*)?\r?\n)*[^#\s]/m.test(playlist)) return true;
            } catch {
                // The proxy can drop the request while Jellyfin prepares the stream.
            }
            if (!bounded.aborted && isCurrent()) await new Promise(resolve => {
                const retry = () => {
                    clearTimeout(timer);
                    bounded.removeEventListener("abort", retry);
                    resolve();
                };
                const timer = setTimeout(retry, 1000);
                bounded.addEventListener("abort", retry, {once: true});
            });
        }
        return false;
    }, playerSignal, 90_000);
    if (!isCurrent()) return;
    run.recovering = false;
    if (!ready) { failed("playlist"); return; }
    run.ui.say("");
    run.metadataLoaded = false;
    media.src = stream;
    startMedia();
}

export function buildPlaybackInfo({media, stream, inputVideo, inputRange, selectedAudioTrack, method, toneMap, limit,
    forceTranscode, burnedSubtitle, reasons, maxHeight, selectedTrack, getBytes, getConnection}) {
    const output = new Map([...stream.searchParams].map(([key, value]) => [key.toLowerCase(), value]));
    const outputCodec = output.get("videocodec")?.split(",")[0].toLowerCase();
    const inputCodec = typeof inputVideo?.Codec === "string" ? inputVideo.Codec.toLowerCase() : "";
    const encodedVideo = toneMap || limit || forceTranscode || method === "Transcode" && outputCodec && outputCodec !== "copy" &&
        (outputCodec !== inputCodec || reasons.some(reason => reason.startsWith("Video")));
    const reason = toneMap ? t("HDR to SDR") : limit ? t("Streaming quality limit") : burnedSubtitle != null ? t("Subtitles added to the video") :
        reasons.map(value => Object.prototype.hasOwnProperty.call(conversionReasons, value) ? conversionReasons[value] : "").find(Boolean) ||
        (forceTranscode && externalDts(selectedTrack) ? t("Unsupported audio codec") : t("Playback compatibility"));
    const fallbackHeight = encodedVideo && inputVideo?.Height ? Math.min(inputVideo.Height, maxHeight) : inputVideo?.Height;
    const maxChannels = Number(output.get("transcodingmaxaudiochannels") ?? output.get("maxaudiochannels"));
    const channels = Math.min(selectedAudioTrack?.Channels ?? 0,
        limit?.audioBitrate ? 2 : maxChannels > 0 && method === "Transcode" ? maxChannels : Infinity);
    return () => ({
        playback: {DirectPlay: t("Direct play"), DirectStream: t("Direct stream"), Transcode: t("Converted")}[method],
        reason: method === "Transcode" ? reason : "",
        video: [
            (media.videoHeight || fallbackHeight) ? `${nominalHeight(media.videoWidth, media.videoHeight || fallbackHeight)}p` : "",
            (encodedVideo ? outputCodec && outputCodec !== "copy" ? outputCodec : "h264" : inputCodec).toUpperCase(),
            encodedVideo ? "SDR" : inputRange
        ].filter(Boolean).join(", "),
        audio: [
            selectedAudioTrack && audioLanguageName(selectedAudioTrack.Language ?? trackLanguage(selectedAudioTrack)),
            ({1: t("Mono"), 2: t("Stereo"), 6: "5.1", 8: "7.1"})[channels] ?? (channels > 0 ? t("{0} channels", channels) : "")
        ].filter(Boolean).join(", "),
        bytes: getBytes(),
        connection: ({cellular: t("Mobile data"), wifi: "Wi-Fi"})[getConnection().kind]
    });
}

export function loadPlaybackMetadata({ctx, item, source, prefs, method, playback, playerSignal, ui, opener,
    watchGuide, shuffleQueue, isCurrent, play}) {
    const { session, request, searchLibrary, mediaUrl, withinMovieLoad, seriesEpisodes, noteLookupFailure, cardArtwork } = ctx;
    const metadata = (kind, reportKind) => withinMovieLoad(signal => request(`${kind}/${item.Id}`, {}, undefined, signal), playerSignal)
        .catch(error => { if (!playerSignal.aborted) noteLookupFailure(reportKind, error, method); });
    void metadata("MediaSegments", "segments-unavailable").then(segments => {
        if (!playerSignal.aborted) ui.setSegments(segments);
    });
    const guideLookup = watchGuide ? metadata("ParentalGuide", "parental-guide-unavailable") : undefined;
    const chapterMediaId = libraryId(source.Id) ? source.Id : item.Id;
    const readImages = async () => {
        const data = await searchLibrary("Items", {ids: [...new Set([chapterMediaId, item.Id])].join(","),
            userId: session.user, recursive: true, fields: prefs.seekPictures === false ? "Chapters" : "Chapters,Trickplay",
            enableImages: false, limit: 2}, undefined, playerSignal);
        if (!Array.isArray(data?.Items)) throw new TypeError("Invalid seek images");
        const detail = data.Items.find(row => row.Id === item.Id);
        const version = data.Items.find(row => row.Id === chapterMediaId);
        const chapters = (Array.isArray(version?.Chapters) ? version.Chapters : []).slice(0, 500)
            .map((chapter, index) => ({time: chapter?.StartPositionTicks / 1e7,
                name: chapter?.Name?.trim() || t("Chapter {0}", index + 1),
                image: /^[\w-]{1,100}$/.test(chapter?.ImageTag ?? "") && libraryId(chapterMediaId)
                    ? mediaUrl(`Items/${chapterMediaId}/Images/Chapter/${index}`, {tag: chapter.ImageTag, maxWidth: 320}).href : null}))
            .filter(chapter => Number.isFinite(chapter.time) && chapter.time >= 0).sort((a, b) => a.time - b.time);
        const manifest = detail?.Trickplay?.[source.Id] ?? version?.Trickplay?.[chapterMediaId];
        const images = prefs.seekPictures === false ? undefined : Object.values(manifest ?? {}).find(info =>
            [info?.Width, info?.Height, info?.TileWidth, info?.TileHeight, info?.ThumbnailCount, info?.Interval].every(n => Number.isSafeInteger(n) && n > 0) &&
            info.Width >= 10 && info.Width < 10000 && info.TileWidth * info.TileHeight <= 1000);
        if (!playerSignal.aborted) ui.setSeekImages(chapters, images && libraryId(item.Id) && {
            width: images.Width, height: images.Height, columns: images.TileWidth, rows: images.TileHeight,
            interval: images.Interval, count: images.ThumbnailCount,
            url: index => mediaUrl(`Videos/${item.Id}/Trickplay/${images.Width}/${index}.jpg`,
                chapterMediaId !== item.Id ? {mediaSourceId: chapterMediaId} : {}).href
        });
    };
    void readImages().catch(error => { if (!playerSignal.aborted) noteLookupFailure("chapters-unavailable", error, method); });
    if (item.Type === "Episode" && item.SeriesId) {
        const shuffled = shuffleQueue;
        (shuffled ? Promise.resolve(shuffled) : seriesEpisodes(item)).then(list => {
            if (!isCurrent()) return;
            const season = item.ParentIndexNumber == null ? [...list] :
                list.filter(episode => episode.ParentIndexNumber === item.ParentIndexNumber);
            if (shuffled) season.sort((a, b) => (a.IndexNumber ?? 0) - (b.IndexNumber ?? 0));
            ui.setEpisodes(season, item.Id, (next, promptOpener) => play(next, opener, {askResume: true, promptOpener}));
            const index = list.findIndex(episode => episode.Id === item.Id);
            const after = index < 0 ? undefined : list[index + 1];
            ui.setNext(after, next => play(next, opener, {shuffle: shuffled}), after && cardArtwork(after));
        }).catch(error => {
            if (!playerSignal.aborted) noteLookupFailure("next-episode-unavailable", error, method);
        });
    }
    return guideLookup;
}

export function createFullscreenControl({ host, app, player, signal }) {
    // The Android WebView relies on the full-window layout and MovieScreen for landscape and system bars.
    const nativeFullscreen = host.dataset.nativeFullscreen === "true";
    let fullscreenRequest = null;
    let windowFullscreen = false, leavingPlayer = false;
    const appFullscreen = () => nativeFullscreen && !!document.querySelector(".app-header.app-fullscreen");
    const isFullscreen = () => nativeFullscreen ? windowFullscreen && !appFullscreen() :
        (document.fullscreenElement ?? document.webkitFullscreenElement) === player;
    if (nativeFullscreen) window.addEventListener("chrome-refresh", event => {
        if (typeof event.detail !== "boolean") return;
        windowFullscreen = event.detail;
        player.dispatchEvent(new Event("movie-fullscreenchange"));
    }, {signal});
    function setFullscreen(on) {
        if (on && leavingPlayer) return Promise.resolve(false);
        if (fullscreenRequest) return fullscreenRequest;
        if (on === isFullscreen()) return Promise.resolve(true);
        fullscreenRequest = (async () => {
            if (nativeFullscreen) windowFullscreen = await app.invokeMethodAsync("MovieWindowFullscreen", on) === true;
            else if (on) await (player.requestFullscreen ?? player.webkitRequestFullscreen)?.call(player, { navigationUI: "hide" });
            else await (document.exitFullscreen ?? document.webkitExitFullscreen)?.call(document);
            return isFullscreen() === on;
        })().catch(() => false).finally(() => { fullscreenRequest = null; });
        return fullscreenRequest;
    }
    function enterPlayer() {
        leavingPlayer = false;
        player.classList.add("movie-expanded");
        document.documentElement.classList.add("movie-expanded-page");
        document.body.dataset.movieVideo = "on"; // the star background stops drawing under the film
        if (!nativeFullscreen) void setFullscreen(true);
        screen.orientation?.lock?.("landscape").catch(() => {});
        // The Android app turns the screen to landscape and hides the system bars; a browser ignores the call.
        Promise.resolve(app.invokeMethodAsync("MovieScreen", true)).catch(() => {});
    }
    // Resolves once the browser has left fullscreen: elements outside the fullscreen player cannot take focus before.
    async function leavePlayer() {
        leavingPlayer = true;
        await fullscreenRequest;
        await setFullscreen(false);
        player.classList.remove("movie-expanded");
        document.documentElement.classList.remove("movie-expanded-page");
        delete document.body.dataset.movieVideo;
        screen.orientation?.unlock?.();
        Promise.resolve(app.invokeMethodAsync("MovieScreen", false)).catch(() => {});
    }
    return { nativeFullscreen, appFullscreen, isFullscreen, setFullscreen, enterPlayer, leavePlayer };
}

export function chooseResume({ ctx, player, host, item, opener, signal, position, total }) {
    return new Promise(resolve => {
        const content = el("div"), details = el("div"), bar = el("span"), fill = el("span"), actions = el("div");
        const resume = button(t("Resume"), () => dialog.close("resume"));
        const restart = button(t("Start over"), () => dialog.close("restart"));
        const close = button(t("Close"), () => dialog.close());
        close.className = "movie-resume-close";
        actions.className = "movie-resume-actions";
        actions.append(resume, restart);
        bar.className = "movie-progress";
        bar.setAttribute("aria-hidden", "true");
        fill.style.width = (position / total * 100) + "%";
        bar.append(fill);
        const left = Math.round((total - position) / 60);
        const timeLeft = el("p", left < 1 ? t("Less than a minute left") : t("About {0} left", plural(left, "minute")));
        const question = el("p", t("Pick up where you left off?"));
        question.id = "movie-resume-question";
        timeLeft.id = "movie-resume-remaining";
        details.append(el("h2", t("Welcome back")), question, bar, timeLeft);
        const summary = el("div");
        summary.className = "movie-resume-summary";
        summary.append(ctx.cardArtwork(item), details);
        content.append(close, summary, actions);
        const dialog = movieDialog(player.contains(opener) ? player : host, opener, t("Welcome back"), signal,
            {content, initialFocus: resume, className: "movie-audio-dialog movie-resume-dialog"});
        dialog.setAttribute("aria-describedby", `${question.id} ${timeLeft.id}`);
        dialog.addEventListener("close", () => resolve(dialog.returnValue), {once: true});
        signal.addEventListener("abort", () => resolve(""), {once: true});
        dialog.addEventListener("keydown", event => {
            if (innerWidth >= 1920 && ["ArrowUp", "ArrowDown"].includes(event.key)) {
                const buttons = [close, resume, restart];
                const next = buttons[buttons.indexOf(document.activeElement) + (event.key === "ArrowDown" ? 1 : -1)];
                if (next) { event.preventDefault(); next.focus(); }
            }
        });
    });
}

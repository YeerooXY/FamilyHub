// Plays a film that is saved on this device. It needs no server: the video pieces and subtitles come from the app itself.
import { text as t } from "./strings.js";
import { button, el, select } from "./movie-dom.js";
import { buildPlayerUi, watchPlayerIdle } from "./movie-player-ui.js";
import { createFullscreenControl, loadHls } from "./movie-playback-media.js";
import { preferencesKey, readMoviePreferences } from "./movie-preferences.js";

export const canPlaySaved = () => Boolean(globalThis.MediaSource || globalThis.ManagedMediaSource);
const labels = {hu: "Hungarian", en: "English", original: "Original"};

export function createSavedPlayer({host, app, viewer, onClosed}) {
    let open = null;

    async function close() {
        if (!open) return false;
        const playing = open;
        open = null;
        const {media, life, player, controls, opener, film} = playing;
        const position = media.ended ? film.seconds : media.currentTime;
        playing.hls?.destroy();
        media.pause();
        media.removeAttribute("src");
        await controls.leavePlayer();
        life.abort();
        // The pieces are free again only now, so a watched film can be deleted.
        const deleted = playing.started && await app.invokeMethodAsync("MovieSavedPosition", film.key, position, true).catch(() => false);
        player.remove();
        onClosed(film, deleted, opener);
        return true;
    }

    async function play(film, opener, position = film.position) {
        if (open) return;
        const life = new AbortController(), {signal} = life;
        const player = el("section"), media = el("video");
        player.className = "movie-player movie-saved-player";
        player.tabIndex = -1;
        player.setAttribute("aria-label", t("Movie player"));
        host.append(player);
        const controls = createFullscreenControl({host, app, player, signal});
        const playing = open = {film, opener, life, player, media, controls, started: false};
        const loading = el("p", t("Opening ") + film.title + "…");
        loading.className = "movie-ui-message movie-ui-line";
        loading.setAttribute("role", "status");
        player.append(loading);
        controls.enterPlayer();
        player.focus({preventScroll: true});
        await loadHls();
        if (open !== playing) return;
        media.className = "movie-video";
        media.playsInline = true;
        media.setAttribute("aria-label", film.title);
        const files = "/fh-film/" + film.key + "/";
        const audioPick = select(t("Audio track"), []), subtitlePick = select(t("Subtitle track"), [[-1, t("Off")]]);
        const sound = new Option(t(labels[film.sound] ?? "Original"), "0");
        sound.dataset.language = film.sound;
        audioPick.add(sound);
        const preferences = readMoviePreferences(viewer), tracks = [];
        film.subtitles.forEach((subtitle, index) => {
            const track = el("track");
            Object.assign(track, {kind: "subtitles", label: subtitle.label || t(labels[subtitle.language]), srclang: subtitle.language, src: files + subtitle.file});
            media.append(track);
            tracks.push(track.track);
            if ([...subtitlePick.options].some(option => option.dataset.language === subtitle.language)) return;
            const option = new Option(t(labels[subtitle.language]), index);
            option.dataset.language = subtitle.language;
            subtitlePick.add(option);
        });
        const showSubtitles = () => tracks.forEach((track, index) => { track.mode = index === Number(subtitlePick.value) ? "hidden" : "disabled"; });
        const wanted = ["hu", "en"].includes(preferences.subtitles) && film.sound !== "hu"
            ? [...subtitlePick.options].find(option => option.dataset.language === preferences.subtitles) : undefined;
        subtitlePick.value = wanted?.value ?? "-1";
        subtitlePick.onchange = showSubtitles;
        showSubtitles();
        const ui = buildPlayerUi({media, surface: player, back: button(t("Back to movies"), () => void close()), signal, itemId: film.key,
            fullscreenEnabled: controls.nativeFullscreen || document.fullscreenEnabled || document.webkitFullscreenEnabled,
            isFullscreen: controls.isFullscreen, setFullscreen: controls.setFullscreen, appFullscreen: controls.appFullscreen,
            title: film.title, audioPick, subtitlePick, notice: el("p"), originalLanguage: film.sound === "en" ? "en" : undefined,
            styleKey: preferencesKey(viewer) + ":subtitle-style",
            playbackInfo: () => ({playback: t("Saved on this device")}),
            subtitleSearch: {run: () => ui.subtitleStatus(t("Subtitles can only be added before a film is saved."))}});
        player.replaceChildren(media, ui.root);
        ui.syncSubtitles();
        watchPlayerIdle(player, signal);
        const listen = (type, run) => media.addEventListener(type, run, {signal});
        let last = 0;
        const remember = () => {
            if (!playing.started || media.seeking || open !== playing) return;
            last = performance.now();
            app.invokeMethodAsync("MovieSavedPosition", film.key, media.currentTime, false).catch(() => {});
        };
        listen("playing", () => {
            if (playing.started) return;
            playing.started = true;
            app.invokeMethodAsync("MovieStarted").catch(() => {});
        });
        listen("timeupdate", () => { if (!media.paused && performance.now() - last > 15000) remember(); });
        listen("pause", remember);
        listen("ended", () => void close());
        const {Hls} = globalThis;
        const fail = () => ui.showFailure(t("This saved film could not be played. Delete it and save it again."), () => {
            void close().then(() => play(film, opener, media.currentTime || position));
        });
        if (!Hls?.isSupported()) return fail();
        const start = position > 5 && position < film.seconds * .95 ? position : 0;
        playing.hls = new Hls({startPosition: start, enableWorker: false});
        playing.hls.on(Hls.Events.ERROR, (_event, data) => { if (data.fatal) fail(); });
        playing.hls.once(Hls.Events.MANIFEST_PARSED, () => media.play().catch(() => ui.say(t("Press play to start."))));
        playing.hls.loadSource(new URL(files + "index.m3u8", location.href).href);
        playing.hls.attachMedia(media);
        ui.playButton.focus({preventScroll: true});
    }

    return {play, close, isPlaying: () => Boolean(open)};
}

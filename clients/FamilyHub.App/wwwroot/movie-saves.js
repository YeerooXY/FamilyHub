// Films saved on this device: the button and sheet on a film's page, the row that shows how far a save is, and the list
// of saved films for when the server cannot be reached. The app does the saving; this only shows it.
import { fixed, text as t } from "./strings.js";
import { button, el, icon } from "./movie-dom.js";
import { movieDialog } from "./movie-audio-ui.js";
import { downloadPath, plural } from "./movie-helpers.js";
import { readMoviePreferences } from "./movie-preferences.js";
import { canPlaySaved, createSavedPlayer } from "./movie-saved-player.js";

const pausePath = "M9 6v12M15 6v12", resumePath = "M8 5.5v13l10-6.5Z";
const fullHd = 8e6, smallOriginal = 15e6;
let state = {films: []};
const watchers = new Set();

export function savesChanged(next) {
    state = next;
    for (const watcher of [...watchers]) watcher();
}

function watch(run, signal) {
    watchers.add(run);
    signal.addEventListener("abort", () => watchers.delete(run), {once: true});
}

const plain = id => String(id ?? "").toLowerCase().replaceAll("-", "");
const gigabytes = bytes => bytes >= 1e10 ? fixed(Math.round(bytes / 1e9), 0) : fixed(bytes / 1e9, 1);
const onPhone = () => state.device === "phone";
const tmdbOf = item => String(item.ProviderIds?.Tmdb ?? item.ProviderIds?.TMDb ?? "");

function duration(seconds) {
    const minutes = Math.max(1, Math.round(seconds / 60));
    if (minutes < 60) return plural(minutes, "minute");
    const rounded = Math.round(minutes / 5) * 5, hours = Math.floor(rounded / 60);
    return rounded % 60 ? t("{0} h {1} min", hours, rounded % 60) : plural(hours, "hour");
}

export const savedFilm = item => state.films.find(film => film.itemId && plain(film.itemId) === plain(item.Id) ||
    film.kind === "Movie" && item.Type === "Movie" && film.tmdb && film.tmdb === tmdbOf(item));

// What the saved film will be: a small H.264 original keeps its picture, everything else becomes 1080p.
function plan(item) {
    const seconds = (item.RunTimeTicks ?? 0) / 1e7;
    const video = item.MediaStreams?.find(track => track.Type === "Video");
    const keeps = video?.Codec === "h264" && video.Width <= 1920 && video.Height <= 1080 && video.BitRate > 0 && video.BitRate <= smallOriginal;
    const height = !video?.Width || video.Width >= 1800 ? 1080 : video.Width >= 1200 ? 720 : video.Height;
    return {seconds, bytes: Math.round(seconds * (keeps ? video.BitRate : fullHd) / 8), quality: height + "p"};
}

function toggle(label, checked, change) {
    const row = el("label"), input = el("input");
    row.className = "movie-save-switch";
    input.type = "checkbox";
    input.setAttribute("role", "switch");
    input.checked = checked;
    if (change) input.addEventListener("change", () => change(input.checked));
    row.append(el("span", label), input);
    return {row, input};
}

// A held Enter counts once, so it never presses the control that takes the focus next.
const pressOnce = node => node.addEventListener("keydown", event => { if (event.repeat && event.key === "Enter") event.preventDefault(); });

function openSheet({host, app, item, opener, waiting, viewer, signal, done}) {
    const content = el("form"), head = el("header"), choice = el("div"), facts = el("div");
    const {seconds, bytes, quality} = plan(item);
    const heading = el("h2", onPhone() ? t("Save to this phone") : t("Save to this device"));
    const close = button("", () => dialog.close());
    close.className = "movie-save-close";
    close.setAttribute("aria-label", t("Close"));
    close.append(icon("m6 6 12 12M18 6 6 18"));
    head.append(heading, close);
    choice.className = "movie-save-choice";
    choice.append(el("b", quality));
    if (bytes) choice.append(el("b", t("{0} GB", gigabytes(bytes))));
    const time = waiting ? t("Starts when the server has the film") : seconds ? t("About {0}", duration(seconds / Math.max(state.speed, .05))) : "";
    if (time) choice.append(el("p", time));
    facts.className = "movie-save-facts";
    const short = bytes > state.free;
    const mobile = state.connection === "cellular" && !state.mobileData;
    facts.append(el("p", short ? t("Not enough space. {0} GB is free.", gigabytes(state.free)) : t("{0} GB free", gigabytes(state.free))));
    if (mobile) facts.append(el("p", t("Starts on Wi-Fi")));
    if (state.stayOpen) facts.append(el("p", t("Keep FamilyHub open while it saves.")));
    const remove = toggle(t("Delete after watching"), true);
    const save = el("button", t("Save"));
    save.className = "movie-save-main";
    if (short) save.setAttribute("aria-disabled", "true");
    content.append(head, choice, facts, remove.row, save);
    let busy = false;
    content.addEventListener("submit", async event => {
        event.preventDefault();
        if (short || busy) return;
        busy = true;
        const key = await app.invokeMethodAsync("MovieSave", {itemId: waiting ? "" : item.Id, tmdb: tmdbOf(item), kind: "Movie", title: item.Name,
            year: item.ProductionYear ?? null, audio: readMoviePreferences(viewer).audio, bytes, seconds, deleteAfterWatching: remove.input.checked}).catch(() => "");
        busy = false;
        if (!key) { facts.replaceChildren(el("p", t("The film could not be saved. Try again."))); return; }
        savesChanged(await app.invokeMethodAsync("MovieSaved"));
        dialog.close();
        done();
    });
    const dialog = movieDialog(host, opener, heading.textContent, signal, {content, initialFocus: save, className: "movie-audio-dialog movie-save-dialog"});
    pressOnce(dialog);
    dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
    // On a phone the sheet closes with a downward swipe.
    let from = null;
    dialog.addEventListener("pointerdown", event => { from = event.pointerType === "touch" && !event.target.closest("button, label") ? event : null; });
    dialog.addEventListener("pointermove", event => {
        if (from) dialog.style.translate = `0 ${Math.max(0, event.clientY - from.clientY)}px`;
    });
    for (const type of ["pointerup", "pointercancel"]) dialog.addEventListener(type, event => {
        const far = from && type === "pointerup" && event.clientY - from.clientY > 70;
        from = null;
        dialog.style.translate = "";
        if (far) dialog.close();
    });
}

function words(film) {
    const size = t("{0} of {1} GB", gigabytes(film.bytes), gigabytes(film.expected));
    switch (film.state) {
        case "server": return [t("Saves when the server has the film")];
        case "checking": return [t("Checking the film for viruses")];
        case "turn": return [t("Waiting for another device to finish saving")];
        case "wifi": return [state.connection === "unknown" ? t("Waiting for a connection") : t("Waiting for Wi-Fi"), film.bytes ? size : ""];
        case "saving": return [t("Saving"), size, film.left ? t("About {0} left", duration(film.left)) : ""];
        case "paused": return [t("Paused"), film.bytes ? size : ""];
        case "failed": return [t(film.error || "The film could not be saved. Try again.")];
        case "ready": return [onPhone() ? t("On this phone") : t("On this device"), t("{0} GB", gigabytes(film.bytes))];
        default: return [t("Getting ready")];
    }
}

// One film's state with its actions. Buttons stay the same elements while the numbers change, so the focus stays too.
function saveRow(app, find, {title = "", play} = {}) {
    const row = el("div"), main = el("div"), copy = el("div"), first = el("b"), second = el("p"), bar = el("span"), fill = el("span"), status = el("p");
    const actions = el("div");
    row.className = "movie-save-row";
    main.className = "movie-save-line";
    actions.className = "movie-save-actions";
    bar.className = "movie-save-bar";
    bar.setAttribute("aria-hidden", "true");
    status.className = "movie-visually-hidden";
    status.setAttribute("role", "status");
    first.tabIndex = -1;
    pressOnce(row);
    bar.append(fill);
    const name = el("h3", title);
    name.tabIndex = -1;
    if (title) copy.append(name);
    copy.append(first, second, bar);
    const change = value => app.invokeMethodAsync("MovieSaveChange", find()?.key ?? "", value).catch(() => {});
    const named = (label, run) => {
        const action = button(label, run);
        if (title) action.setAttribute("aria-label", `${label}: ${title}`);
        return action;
    };
    const start = play && named(t("Play"), () => play(find(), start));
    const hold = named("", () => void change(find()?.state === "saving" ? "pause" : "resume"));
    hold.className = "movie-save-round";
    const mobile = named(t("Use mobile data"), () => void change("mobile"));
    const again = named(t("Try again"), () => void change("resume"));
    const remove = named(t("Delete"), () => void change("delete"));
    const keep = toggle(t("Delete after watching"), true, checked => void change(checked ? "delete-after" : "keep"));
    if (title) keep.input.setAttribute("aria-label", `${t("Delete after watching")}: ${title}`);
    actions.append(...[start, mobile, again, hold, remove].filter(Boolean));
    main.append(copy, actions);
    row.append(main, keep.row, status);
    let shown = "";
    row.update = () => {
        const film = find();
        if (!film) return false;
        const [label, ...rest] = words(film);
        first.textContent = label;
        // The list's own heading already says that its films are on this device.
        first.hidden = Boolean(title) && film.state === "ready";
        second.replaceChildren(...rest.filter(Boolean).map(part => el("span", part)));
        second.hidden = !second.childElementCount;
        const moving = film.state === "saving" || film.state === "paused" || film.state === "wifi" && film.bytes > 0;
        bar.hidden = !moving;
        fill.style.width = Math.min(100, 100 * film.saved / Math.max(1, film.seconds)) + "%";
        const focused = document.activeElement;
        if (start) start.hidden = film.state !== "ready";
        hold.hidden = !["saving", "paused"].includes(film.state);
        const paused = film.state === "paused", action = paused ? t("Resume saving") : t("Pause saving");
        if (hold.dataset.paused !== String(paused)) {
            hold.dataset.paused = String(paused);
            hold.setAttribute("aria-label", title ? `${action}: ${title}` : action);
            hold.replaceChildren(icon(paused ? resumePath : pausePath));
        }
        mobile.hidden = film.state !== "wifi" || state.connection !== "cellular";
        again.hidden = film.state !== "failed";
        remove.hidden = film.state === "saving";
        const text = ["ready", "failed", "paused"].includes(film.state) ? t("Delete") : t("Cancel");
        if (remove.textContent !== text) {
            remove.textContent = text;
            if (title) remove.setAttribute("aria-label", `${text}: ${title}`);
        }
        keep.row.hidden = film.state !== "ready";
        keep.input.checked = film.deleteAfter;
        if (row.contains(focused) && focused.closest("[hidden]")) row.focusState();
        if (label !== shown) {
            if (shown) status.textContent = label;
            shown = label;
        }
        return true;
    };
    row.focusState = () => (first.hidden ? name : first).focus({preventScroll: true});
    return row;
}

export function createMovieSaves(ctx) {
    const {host, app, life, preferenceViewer: viewer} = ctx;
    ctx.attachSave = () => {};
    ctx.closeSaved = async () => false;
    if (ctx.preview || !canPlaySaved()) return;
    const player = createSavedPlayer({host, app, viewer, onClosed(film, deleted, opener) {
        ctx.status.textContent = deleted ? onPhone() ? t("Deleted from this phone.") : t("Deleted from this device.") : "";
        (opener?.isConnected && !opener.closest("[hidden], [inert]") ? opener : ctx.seriesView?.section.querySelector("h2") ?? ctx.browse)
            .focus({preventScroll: true});
        void ctx.reloadResume?.();
    }});
    ctx.closeSaved = player.close;
    const known = app.invokeMethodAsync("MovieSaved").then(next => { if (next?.films) savesChanged(next); }).catch(() => {});

    // A film that is on this device plays from here, wherever Play is pressed.
    const stream = ctx.play;
    ctx.play = async (item, opener, options = {}) => {
        const film = item.Type === "Movie" && !options.sourceId ? savedFilm(item) : undefined;
        if (film?.state !== "ready") return stream(item, opener, options);
        const server = (item.UserData?.PlaybackPositionTicks ?? 0) / 1e7;
        return player.play(film, opener, options.position ?? (film.positionPending ? film.position : server || film.position));
    };

    ctx.attachSave = ({item, actions, signal, waiting}) => {
        const save = button("", () => openSheet({host, app, item, opener: save, waiting: waiting && !item.MediaStreams, viewer, signal,
            done: () => row.focusState()}));
        save.className = "movie-hero-favorite movie-save-button";
        pressOnce(save);
        save.append(icon(downloadPath));
        const row = saveRow(app, () => savedFilm(item));
        row.hidden = save.hidden = true;
        actions.append(save);
        actions.after(row);
        const update = () => {
            if (!state.device) return;
            save.setAttribute("aria-label", onPhone() ? t("Save to this phone") : t("Save to this device"));
            const had = row.contains(document.activeElement), exists = row.update();
            save.hidden = exists;
            row.hidden = !exists;
            if (had && !exists) save.focus({preventScroll: true});
        };
        watch(update, signal);
        void known.then(update);
    };
    life.signal.addEventListener("abort", () => void player.close(), {once: true});
}

export function openSavedFilms(host, app, viewer, now) {
    const life = new AbortController();
    const list = el("section"), heading = el("h2");
    list.className = "movie-saved-list";
    heading.tabIndex = -1;
    list.append(heading);
    host.replaceChildren(list);
    const rows = new Map();
    const player = createSavedPlayer({host, app, viewer: viewer ?? [], onClosed(film, _deleted, opener) {
        list.hidden = false;
        (rows.has(film.key) && opener?.isConnected ? opener : heading).focus({preventScroll: true});
    }});
    const play = (film, opener) => {
        if (film) void player.play(film, opener).catch(() => {});
    };
    const update = () => {
        heading.textContent = onPhone() ? t("On this phone") : t("On this device");
        for (const [key, row] of rows) if (!state.films.some(film => film.key === key)) {
            const had = row.contains(document.activeElement);
            row.remove();
            rows.delete(key);
            if (had) ([...rows.values()][0]?.focusState ?? (() => heading.focus({preventScroll: true})))();
        }
        for (const film of state.films) {
            if (!rows.has(film.key)) {
                const row = saveRow(app, () => state.films.find(other => other.key === film.key), {title: film.title, play});
                rows.set(film.key, row);
                list.append(row);
            }
            rows.get(film.key).update();
        }
        list.hidden = !rows.size;
    };
    watch(update, life.signal);
    savesChanged(now);
    return {
        isPlaying: player.isPlaying,
        stepBack: player.close,
        async close() {
            await player.close();
            life.abort();
            host.replaceChildren();
        }
    };
}

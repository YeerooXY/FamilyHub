import { fixed, text as t } from "./strings.js";
import { el } from "./movie-dom.js";

// AbortSignal.timeout needs Chromium 103; older televisions (webOS) need this form.
export function timeoutSignal(ms) {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ms);
    return controller.signal;
}

export function loadingShape(className, ...children) {
    const node = el("div");
    node.className = className;
    node.append(...children);
    return node;
}

// Movies customisation (round 5): the saved layout, kept per profile on the server and cached on this device.
export const homeRowIds = ["continue", "list", "recent", "series", "movies", "collections", "genres"];
export const homeRowNames = {continue: "Continue watching", list: "My list", recent: "Recently added", series: "Series",
    movies: "Movies", collections: "Collections", genres: "Genres"};
export const titleSectionIds = ["episodes", "related", "cast"];
export const titleSectionNames = {episodes: "Episodes", related: "Related", cast: "Cast"};
const uiChoices = {resumeStyle: ["landscape", "poster"], resumePress: ["resume", "title"], titleBackground: ["backdrop", "blurred", "plain"]};
const uiFlags = {banner: true, resumePrompt: true, spoilerBlur: false, oled: false};
export const uiKey = viewer => "familyhub:movie-tracks:" + JSON.stringify(viewer) + ":ui";

function ordered(saved, ids) {
    const known = (Array.isArray(saved) ? saved : []).map(entry => entry?.id ?? entry).filter((id, index, all) => ids.includes(id) && all.indexOf(id) === index);
    return [...known, ...ids.filter(id => !known.includes(id))];
}

export function normalizeMovieUi(value) {
    const hidden = new Set((Array.isArray(value?.rows) ? value.rows : []).filter(row => row?.visible === false).map(row => row.id));
    return {
        ...Object.fromEntries(Object.entries(uiFlags).map(([key, fallback]) => [key, typeof value?.[key] === "boolean" ? value[key] : fallback])),
        ...Object.fromEntries(Object.entries(uiChoices).map(([key, list]) => [key, list.includes(value?.[key]) ? value[key] : list[0]])),
        rows: ordered(value?.rows, homeRowIds).map(id => ({id, visible: !hidden.has(id)})),
        titleSections: ordered(value?.titleSections, titleSectionIds),
        revision: Number.isSafeInteger(value?.revision) && value.revision >= 0 ? value.revision : 0
    };
}

export function readMovieUi(viewer) {
    try { return normalizeMovieUi(JSON.parse(localStorage.getItem(uiKey(viewer)))); } catch { return normalizeMovieUi(); }
}

export function saveMovieUi(viewer, ui) {
    try { localStorage.setItem(uiKey(viewer), JSON.stringify(ui)); } catch {}
}

const landscapeRow = (id, ui) => id === "recent" || id === "continue" && ui.resumeStyle !== "poster";

export function movieLoading(kind, count = 3, ui) {
    const block = (className = "") => loadingShape("movie-loading-block " + className);
    const repeated = (count, make) => Array.from({length: count}, make);
    let parts;
    if (kind === "home") {
        ui ??= normalizeMovieUi();
        const hero = loadingShape("movie-hero", loadingShape("movie-hero-body",
            block("movie-loading-heading"), block("movie-loading-line"), block("movie-loading-action")));
        const cards = format => loadingShape(`movie-shelf movie-loading-${format}`, block("movie-loading-label"),
            loadingShape("movie-shelf-scroll", loadingShape("movie-cards", ...repeated(6, () =>
                loadingShape("movie-loading-card", block("movie-art"), loadingShape("movie-caption", block("movie-loading-line")))))));
        // The first screen holds the banner and two rows, or three rows without a banner.
        const shown = ui.rows.filter(row => row.visible).slice(0, ui.banner ? 2 : 3);
        parts = [...(ui.banner ? [hero] : []), ...shown.map(row => cards(landscapeRow(row.id, ui) ? "landscape" : "portrait"))];
    } else if (kind === "seasons") {
        parts = [loadingShape("movie-season-picker", loadingShape("movie-season-pills",
            ...repeated(3, () => block("movie-loading-pill"))))];
    } else {
        const list = el("ol");
        list.append(...repeated(count, () => {
            const row = el("li");
            row.append(loadingShape("movie-episode-body", block("movie-episode-still"),
                loadingShape("movie-episode-text", block("movie-loading-line"), block("movie-loading-label"),
                    block("movie-loading-progress"))));
            return row;
        }));
        parts = [loadingShape("movie-season", list)];
    }
    const node = loadingShape(
        kind === "home" ? "movie-loading movie-home-skeleton" : kind === "episodes" ? "movie-loading movie-episode-loading" : "movie-loading",
        ...parts);
    node.setAttribute("aria-hidden", "true");
    return node;
}

export function showMovieLoading(host, show = true, viewer) {
    if (show) {
        const status = el("p", t("Loading movies and TV…"));
        status.className = "movie-visually-hidden";
        status.setAttribute("role", "status");
        host.replaceChildren(loadingShape("movie-session-loading", status, movieLoading("home", 3, viewer ? readMovieUi(viewer) : undefined)));
    } else host.querySelector(":scope > .movie-session-loading")?.remove();
}

export const preferencesKey = viewer => "familyhub:movie-tracks:" + JSON.stringify(viewer);
const downloadActivityKey = viewer => preferencesKey(viewer) + ":downloading";
export const downloadPollInterval = 5000;
export const runningMovieDownloads = items => items.filter(item => !Array.isArray(item?.results) && Number.isFinite(item?.progress) &&
    item.progress >= 0 && item.progress < 1 &&
    ["Waiting", "Downloading", "Almost done", "Stalled"].includes(item.state));
export function rememberDownloadActivity(viewer, downloading) {
    try {
        if (downloading) localStorage.setItem(downloadActivityKey(viewer), String(Date.now()));
        else localStorage.removeItem(downloadActivityKey(viewer));
    } catch {}
}

export function watchHubDownloads(indicator, viewer, app) {
    let lastActive = 0;
    try { lastActive = Number(localStorage.getItem(downloadActivityKey(viewer))); } catch {}
    let pending = lastActive > Date.now() - 30 * 86400000;
    const life = new AbortController();
    let timer, reading = false;
    indicator.hidden = !pending;
    const visible = () => pending && !life.signal.aborted && !document.hidden && indicator.isConnected;
    const schedule = delay => {
        clearTimeout(timer);
        if (visible()) timer = setTimeout(check, delay);
    };
    async function check() {
        if (!visible() || reading) return;
        reading = true;
        try {
            const reply = await app.invokeMethodAsync("HubMovieDownloads");
            if (visible() && reply?.available && Array.isArray(reply.items)) {
                if (!reply.items.length && Date.now() - lastActive < 3100) return;
                pending = runningMovieDownloads(reply.items).length > 0;
                indicator.hidden = !pending;
                rememberDownloadActivity(viewer, pending);
            }
        } catch {}
        finally { reading = false; schedule(downloadPollInterval); }
    }
    document.addEventListener("visibilitychange", () => schedule(0), {signal: life.signal});
    schedule(0);
    return {close() { life.abort(); clearTimeout(timer); }};
}

const dataChoices = ["auto", "full", "good", "saver", "lowest"];
const screenChoices = ["auto", "1080", "1440", "2160", "4320", "projector"];
export const homeBackgrounds = {
    violet: ["#302052", "#121126"], blue: ["#173f5c", "#101b32"], green: ["#234637", "#111e24"],
    amber: ["#603b26", "#261c25"], red: ["#551f36", "#201221"], slate: ["#34374d", "#151925"]
};
export const dataLimits = {
    good: { bitrate: 2500000, height: 720 },
    saver: { bitrate: 1000000, height: 480, audioBitrate: 96000 },
    lowest: { bitrate: 500000, height: 360, audioBitrate: 96000 }
};

export function movieQualityEstimates(original) {
    const label = value => t("About {0} GB per hour", fixed(value, 1));
    const estimates = Object.fromEntries(Object.entries(dataLimits).map(([choice, {bitrate}]) =>
        [choice, label(Math.round(bitrate * 36 / 8_000_000) / 10)]));
    estimates.auto = estimates.saver;
    if (Number.isFinite(original) && original >= 0) estimates.full = label(original);
    return estimates;
}

function normalizeMoviePreferences(prefs) {
    return {
        audio: ["hu", "en"].includes(prefs?.audio) ? prefs.audio : "default",
        backupAudio: ["hu", "en"].includes(prefs?.backupAudio) && prefs.backupAudio !== prefs.audio ? prefs.backupAudio : "none",
        subtitles: ["off", "hu", "en"].includes(prefs?.subtitles) ? prefs.subtitles : "default",
        dataSaver: dataChoices.includes(prefs?.dataSaver) ? prefs.dataSaver : "auto",
        screen: screenChoices.includes(prefs?.screen) ? prefs.screen : "auto",
        ...(prefs?.autoSkipIntro === true ? {autoSkipIntro: true} : {}),
        ...(prefs?.autoSkipRecap === true ? {autoSkipRecap: true} : {}),
        ...(prefs?.autoNext === false ? {autoNext: false} : {}),
        ...(prefs?.parentalGuide === true ? {parentalGuide: true} : {}),
        ...(typeof prefs?.downloadAudio === "boolean" ? {downloadAudio: prefs.downloadAudio} : {}),
        ...(typeof prefs?.downloadSubtitles === "boolean" ? {downloadSubtitles: prefs.downloadSubtitles} : {}),
        ...(["preset", "backdrop"].includes(prefs?.backgroundStyle) ? {backgroundStyle: prefs.backgroundStyle} : {}),
        ...(prefs?.layoutPreview === true ? {layoutPreview: true} : {}),
        ...(prefs?.ratings === false ? {ratings: false} : {}),
        ...(prefs?.playColour === "accent" ? {playColour: "accent"} : {}),
        ...(prefs?.chapterMarks === false ? {chapterMarks: false} : {}),
        ...(prefs?.seekPictures === false ? {seekPictures: false} : {}),
        ...(Object.prototype.hasOwnProperty.call(homeBackgrounds, prefs?.homeBackground) ? {homeBackground: prefs.homeBackground} : {})
    };
}

export function shuffledEpisodes(items, random = Math.random) {
    const shuffle = rows => {
        for (let i = rows.length - 1; i > 0; i--) {
            const j = Math.floor(random() * (i + 1));
            [rows[i], rows[j]] = [rows[j], rows[i]];
        }
        return rows;
    };
    return [...shuffle(items.filter(item => !item.UserData?.Played)), ...shuffle(items.filter(item => item.UserData?.Played))];
}

export function movieScreen(choice) {
    const {width, height} = window.screen;
    const ratio = window.devicePixelRatio || 1;
    const reported = {
        width: Math.round(Math.max(width, height) * ratio),
        height: Math.round(Math.min(width, height) * ratio)
    };
    if (choice === "auto" && reported.width > 0 && reported.height > 0) return reported;
    const limit = choice === "projector" ? 4320 : Number(choice) || 1080;
    return {width: Math.round(limit * 16 / 9), height: limit};
}

// The Play button follows the listener's choice: gold (Movies' own) or the app accent. CSS reads the attribute.
function applyMovieLook(prefs) {
    document.documentElement.dataset.moviePlay = prefs.playColour === "accent" ? "accent" : "gold";
    return prefs;
}

export function readMoviePreferences(viewer) {
    try {
        return applyMovieLook(normalizeMoviePreferences(JSON.parse(localStorage.getItem(preferencesKey(viewer)))));
    } catch {
        return applyMovieLook(normalizeMoviePreferences());
    }
}

export function saveMoviePreferences(viewer, prefs) {
    try {
        localStorage.setItem(preferencesKey(viewer), JSON.stringify(applyMovieLook(normalizeMoviePreferences(prefs))));
        return true;
    } catch {
        return false;
    }
}

export function moviePreviewLibrary(now = Date.now()) {
    const series = ["Signal House", "Low Country", "Public Record", "The Glass District", "Cinder Coast", "North Platform",
        "After the Crossing", "Blue County", "The Last Orchard", "Field Notes", "Gull Station", "Between Tides"];
    const films = ["Midnight Meridian", "Paper Moons", "Northbound Ferry", "A Room in September", "Letters from Mars",
        "Winter Circuit", "The Second Coast", "Lantern Road", "Prism City", "A Map of Small Things",
        "The Far Orchard", "Dust and Water", "Radio Atlas", "A Quiet Harbor", "Long Range", "The Borrowed Train",
        "Night Signals", "Orchid Street", "Old Quarry", "The Tenth Bridge", "Red Moon Motel", "Snow on the Pier",
        "The Blue Hour", "Copper Fields", "Flight of the Kestrel", "Last Train to June", "Fox Island", "The Tide Clock",
        "Cities in the Sky", "Sunday Market", "A River in Winter", "Glass Engine", "Orbit Nine", "The Violin Case",
        "Fallow Ground", "Deepwater Archive", "The Third Eclipse", "Mile Marker", "Alpine Radio", "Plum Season"];
    const genres = ["Science Fiction", "Drama", "Adventure", "Thriller", "Fantasy"];
    const make = (names, Type) => names.map((Name, index) => ({
        Id: `preview-${Type}-${index}`, Name: `${Name} (Demo)`, Type,
        Overview: Name === "Midnight Meridian" ? "A night dispatcher traces a distress call to a closed station. The caller gives her the number of the next train and tells her to stop it before midnight." : undefined,
        Genres: [genres[index % genres.length]], ProductionYear: 2001 + index % 25, Demo: true,
        RunTimeTicks: Type === "Movie" ? 80 * 6e8 : undefined,
        DateCreated: new Date(now - (Type === "Movie" && index >= 32 ? index - 31 : 30 + index) * 86400000).toISOString(),
        UserData: {IsFavorite: index >= 1 && index <= 4, PlayedPercentage: index % 6 === 0 ? 20 + index : 0},
        ImageTags: index % 4 ? {Primary: `preview-${index % 3}`} : {},
        BackdropImageTags: index % 4 || index === 0 ? [`preview-${(index + 1) % 3}`] : [],
        People: index % 3 ? [{Name: "Morgan Vale", Role: "Alex", Type: "Actor"}] : []
    }));
    const movies = make(films, "Movie"), shows = make(series, "Series");
    const collections = make(["Meridian Films", "Harbor Stories", "The Orbit Collection"], "BoxSet");
    return [...movies, ...shows, ...collections.map((item, index) => ({...item,
        ChildIds: movies.filter((_, position) => position % 3 === index).slice(0, 5).map(movie => movie.Id)}))];
}

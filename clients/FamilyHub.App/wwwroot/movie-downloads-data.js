import { text as t } from "./strings.js";
import { icon } from "./movie-dom.js";
import { formatMinutes, releaseSeasons } from "./movie-releases.js";
import { preferencesKey, runningMovieDownloads } from "./movie-preferences.js";
import { downloadPath, searchTitle } from "./movie-helpers.js";

export const downloadPercent = entry => Math.min(entry?.progress >= 1 ? 100 : 99,
    Math.max(0, Math.round((entry?.progress || 0) * 100)));

export function downloadRemaining(entry) {
    if (!Number.isFinite(entry.eta) || entry.eta < 0 || !["Downloading", "Almost done"].includes(entry.state)) return "";
    const minutes = Math.max(1, Math.ceil(entry.eta / 60));
    const rounded = minutes >= 600 ? Math.round(minutes / 60) * 60 : minutes;
    return t("about {0} left", minutes > 90 ? formatMinutes(rounded) : minutes + " min");
}

const libraryId = /^[0-9a-f]{32}$/i;

export const releaseSeason = name => /(?:^|[^a-z0-9])s(\d{1,3})(?:e(\d{1,3}))?(?![a-z0-9])|season[ ._-]*(\d{1,3})(?!\d)/i.exec(name);

export function jobIncludesSeason(job, season) {
    return job.allSeasons || (job.seasons ? season >= job.seasons[0] && season <= job.seasons[1] : season === job.season);
}

export function sameDownloadedTitle(a, b) {
    const aId = a.ProviderIds?.Tmdb ?? a.ProviderIds?.TMDb;
    const bId = b.ProviderIds?.Tmdb ?? b.ProviderIds?.TMDb;
    if (aId && bId) return a.Type === b.Type && String(aId) === String(bId);
    return (!a.ProductionYear || !b.ProductionYear || b.SeriesId || String(a.ProductionYear) === String(b.ProductionYear)) &&
        searchTitle(a.Name) === searchTitle(b.Name);
}

const releaseTail = /^(?:(?:19|20)\d\d|s\d{1,3}(?:e\d{1,3})?|seasons?|complete|full series|\d{3,4}[pi]|bluray|web(?:rip|dl)?|hdtv|dvdrip|xvid|mpeg4|x26[45]|h26[45])\b/;

export function downloadRing() {
    const ring = icon(downloadPath);
    ring.classList.add("movie-download-ring");
    for (const className of ["movie-download-ring-track", "movie-download-ring-fill"]) {
        const circle = document.createElementNS(ring.namespaceURI, "circle");
        circle.setAttribute("class", className);
        circle.setAttribute("cx", "12");
        circle.setAttribute("cy", "12");
        circle.setAttribute("r", "10.5");
        circle.setAttribute("pathLength", "100");
        ring.append(circle);
    }
    return ring;
}

export function createDownloadTracking(ctx) {
    const { session, preferenceViewer, searchLibrary, boundedCall } = ctx;
    const downloadsKey = preferencesKey(preferenceViewer) + ":downloads";
    const trackedDownloads = new Map();
    if (session.downloads_enabled) try {
        for (const job of JSON.parse(localStorage.getItem(downloadsKey)) ?? [])
            if (typeof job?.item?.Id === "string" && typeof job.release === "string" && job.expires > Date.now())
                trackedDownloads.set(job.item.Id, job);
    } catch {}

    ctx.downloadItems = [];
    ctx.trackedDownloads = trackedDownloads;

    function saveDownloads() {
        try { localStorage.setItem(downloadsKey, JSON.stringify([...trackedDownloads.values()].slice(-40))); } catch {}
    }

    function seriesCatalogue(name, year, id, signal) {
        const prefix = "tmdb:tv:title:" + (/^\d{4}$/.test(String(year)) ? year : "") + ":";
        const term = /^[1-9]\d{0,9}$/.test(String(id)) ? "tmdb:tv:" + id : prefix + name.slice(0, 120 - prefix.length);
        return boundedCall(signal, "MovieMatches", term);
    }

    // The server's own entry of a job. A download client may name a film differently from the site it came from, so a film is
    // also found by its name and year.
    function liveEntry(job) {
        return ctx.downloadItems.find(entry => !Array.isArray(entry?.results) && typeof entry?.name === "string" &&
            searchTitle(entry.name) === searchTitle(job.release)) ??
            (job.item?.Type === "Movie" ? runningMovieDownloads(titleQueueEntries({key: searchTitle(job.item.Name),
                year: job.item.ProductionYear ? String(job.item.ProductionYear) : undefined}))[0] : undefined);
    }
    const queueEntry = job => liveEntry(job) ?? job.last;

    function seasonDownload(key, number, job) {
        if (job && jobIncludesSeason(job, number)) {
            const entry = queueEntry(job);
            if (downloadPercent(entry) < 100) return entry ?? {progress: 0};
        }
        return ctx.downloadItems.find(entry => {
            if (typeof entry?.name !== "string" || entry.state === "Finished" || !(entry.progress < 1)) return false;
            const name = searchTitle(entry.name);
            if (name !== key && !name.startsWith(key + " ")) return false;
            const tags = entry.name.replaceAll("_", " ");
            const span = releaseSeasons(tags);
            if (span) return number >= span[0] && number <= span[1];
            const wanted = releaseSeason(tags);
            return wanted && Number(wanted[1] ?? wanted[3]) === number;
        });
    }

    async function downloadedLibraryTitle(item, signal) {
        const id = String(item.ProviderIds?.Tmdb ?? "");
        const page = await searchLibrary("Items", {userId: session.user, searchTerm: item.Name,
            includeItemTypes: item.Type, recursive: true, fields: "ProviderIds,MediaStreams", limit: 30}, undefined, signal).catch(() => null);
        const rows = (Array.isArray(page?.Items) ? page.Items : []).filter(row => row?.Type === item.Type && !row.IsMissing && row.LocationType !== "Virtual" &&
            (!item.ProductionYear || !row.ProductionYear || Number(item.ProductionYear) === Number(row.ProductionYear)));
        return rows.find(row => id && String(row.ProviderIds?.Tmdb ?? row.ProviderIds?.TMDb ?? "") === id) ??
            rows.find(row => (!id || !(row.ProviderIds?.Tmdb ?? row.ProviderIds?.TMDb)) && searchTitle(row.Name) === searchTitle(item.Name));
    }

    async function loadDownloadMetadata(item, signal) {
        let id = String(item.ProviderIds?.Tmdb ?? "");
        const kind = item.Type === "Series" ? "tv" : "movie";
        if (!id) {
            const reply = await boundedCall(signal, "MovieMatches", item.Name.slice(0, 120)).catch(() => null);
            const match = Array.isArray(reply?.matches) && reply.matches.find(row =>
                row.kind === kind && typeof row.title === "string" && searchTitle(row.title) === searchTitle(item.Name) &&
                (!item.ProductionYear || Number(row.year) === item.ProductionYear));
            if (match) id = String(match.id);
        }
        if (!/^[1-9]\d{0,9}$/.test(id)) return null;
        const reply = await boundedCall(signal, "MovieTitleDetails", kind, id).catch(() => null);
        if (!reply?.title) return null;
        return {
            ProviderIds: {...item.ProviderIds, Tmdb: id},
            Overview: reply.overview || item.Overview, Genres: reply.genres || item.Genres,
            TmdbPoster: reply.poster || item.TmdbPoster, TmdbBackdrop: reply.backdrop || item.TmdbBackdrop,
            TmdbLogo: reply.logo, People: (Array.isArray(reply.cast) ? reply.cast : []).map(actor => ({
                Type: "Actor", Name: actor.name, Role: actor.role, TmdbPortrait: actor.portrait, ProviderIds: {Tmdb: actor.tmdb}
            }))
        };
    }

    async function openDownloadedTitle(job, opener, sourceSignal, close = () => {}, announce = false) {
        const preparation = new AbortController();
        const fromResults = ctx.browse.hidden;
        const stop = () => preparation.abort();
        sourceSignal.addEventListener("abort", stop, {once: true});
        const handoff = {
            signal: preparation.signal, close, announce, job,
            cancelled: () => sourceSignal.aborted || !opener.isConnected || ctx.browse.hidden !== fromResults,
            finish: stop
        };
        let timer;
        handoff.deadline = new Promise(resolve => {
            timer = setTimeout(() => { handoff.expired = true; resolve(); }, 4000);
            preparation.signal.addEventListener("abort", resolve, {once: true});
        });
        try {
            return await ctx.openSeries(job.item, opener, job.season, false, false, handoff);
        } finally {
            clearTimeout(timer);
            sourceSignal.removeEventListener("abort", stop);
            stop();
        }
    }

    // Queue entries whose release name is this title: the name, then release tags such as the year or the season.
    function titleQueueEntries({key, year: wantedYear, season, episode}) {
        return ctx.downloadItems.filter(item => {
            if (typeof item?.name !== "string") return false;
            const name = searchTitle(item.name);
            if (name === key) return true;
            if (!name.startsWith(key + " ")) return false;
            const suffix = name.slice(key.length + 1);
            if (!releaseTail.test(suffix)) return false;
            const year = /^(?:19|20)\d\d\b/.exec(suffix)?.[0];
            if (year && wantedYear && year !== wantedYear) return false;
            const span = season !== undefined ? releaseSeasons(item.name.replaceAll("_", " ")) : null;
            if (span) return Number(season) >= span[0] && Number(season) <= span[1];
            const tag = season !== undefined ? releaseSeason(suffix) : null;
            return !tag || (Number(tag[1] ?? tag[3]) === Number(season) &&
                (!tag[2] || !episode || Number(tag[2]) === Number(episode)));
        });
    }

    // The download a title page shows. A film's page finds it wherever the page was opened from: the job this device saved
    // for the same film, or a download in the server's queue (started on another device) with the film's name and year.
    // Series pages show their downloads per season. A film that is in the library always plays: a download this device still
    // remembers, or a better copy on its way, never takes its Play button (owner, 28 Dec 2026).
    function titleDownloadJob(item) {
        const rows = [...(ctx.downloadRows?.values() ?? [])].map(row => row.job).filter(job => job?.item);
        const exact = trackedDownloads.get(item.Id) ?? rows.find(job => job.item.Id === item.Id);
        if (item.Type === "Movie" && !item.FamilyHubLookup && libraryId.test(item.Id)) return undefined;
        if (exact || item.Type !== "Movie" || !session.downloads_enabled) return exact;
        const saved = [...trackedDownloads.values(), ...rows].find(job => job.item.Type === "Movie" && sameDownloadedTitle(job.item, item));
        if (saved) return saved;
        const year = item.ProductionYear ? String(item.ProductionYear) : undefined;
        const entry = runningMovieDownloads(titleQueueEntries({key: searchTitle(item.Name), year}))[0];
        return entry ? {item, release: entry.name, last: entry} : undefined;
    }

    function updateCardDownload(card, job) {
        const badge = card.querySelector(".movie-download-badge");
        const matches = job ? [] : titleQueueEntries({key: card.dataset.downloadKey, year: card.dataset.downloadYear,
            season: card.dataset.downloadSeason, episode: card.dataset.downloadEpisode});
        const download = job ? queueEntry(job) ?? {progress: 0} : runningMovieDownloads(matches)[0];
        badge.hidden = !download;
        const bar = badge.nextElementSibling;
        bar.hidden = !download;
        const percent = downloadPercent(download);
        const label = download ? `Downloading, ${Math.floor(percent / 10) * 10}%` : "";
        const description = badge.lastElementChild;
        if (description.textContent !== label) description.textContent = label;
        if (download) card.setAttribute("aria-describedby", description.id);
        else card.removeAttribute("aria-describedby");
        badge.style.setProperty("--download-percent", percent);
        bar.firstElementChild.style.transform = `scaleX(${percent / 100})`;
    }

    let cardDownloadNumber = 0;
    function attachCardDownload(card, artwork, title, episode, job) {
        if (!session.downloads_enabled) return;
        card.dataset.downloadKey = searchTitle(title.Name);
        if (title.Type === "Movie" && title.ProductionYear) card.dataset.downloadYear = String(title.ProductionYear);
        if (Number.isInteger(episode?.ParentIndexNumber)) card.dataset.downloadSeason = String(episode.ParentIndexNumber);
        if (Number.isInteger(episode?.IndexNumber)) card.dataset.downloadEpisode = String(episode.IndexNumber);
        const badge = document.createElement("span"), bar = document.createElement("span"), description = document.createElement("span");
        badge.className = "movie-download-badge";
        badge.setAttribute("aria-hidden", "true");
        bar.className = "movie-download-progress";
        description.className = "movie-visually-hidden";
        description.id = "movie-card-download-" + ++cardDownloadNumber;
        bar.setAttribute("aria-hidden", "true");
        bar.append(document.createElement("span"));
        badge.append(downloadRing(), description);
        artwork.append(badge, bar);
        updateCardDownload(card, job);
    }

    return Object.assign(ctx, {
        saveDownloads, seriesCatalogue, queueEntry, liveEntry, seasonDownload,
        downloadedLibraryTitle, loadDownloadMetadata, openDownloadedTitle,
        updateCardDownload, attachCardDownload, titleDownloadJob
    });
}

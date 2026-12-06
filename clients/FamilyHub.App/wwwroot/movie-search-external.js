import { text as t } from "./strings.js";
import { el } from "./movie-dom.js";
import { buildReleaseSearch, formatMinutes } from "./movie-releases.js";
import { createServiceStatus } from "./service-status.js";
import { movieScreen, readMoviePreferences, saveMoviePreferences } from "./movie-preferences.js";
import { chainImages, plural, searchTitle, titleHue } from "./movie-helpers.js";
import { releaseSeason } from "./movie-downloads-data.js";

export function createExternalSearch(ctx) {
    const { app, session, preferenceViewer, call, boundedCall, note } = ctx;
    const progressUpdates = new WeakMap();
    ctx.updateReleaseProgress = () => progressUpdates.get(ctx.seriesView?.section ?? ctx.results)?.();

    function externalResults(term, signal, {identity, parent = ctx.results, heading} = {}) {
        // Blazor interop requires arguments for optional C# parameters too.
        const tmdbId = Number(identity?.tmdb_id) || 0;
        const kind = tmdbId > 0 ? (identity.kind === "tv" ? "tv" : "movie") : "";
        const panel = el("div");
        panel.className = "movie-external";
        parent.append(panel);
        const focusTarget = heading ?? ctx.submit;
        const runtime = el("p"), alternate = el("p");
        runtime.className = alternate.className = "movie-web-meta";
        panel.setAttribute("role", "region");
        panel.setAttribute("aria-label", heading ? t("Download releases") : t("Search results"));
        if (heading) {
            const header = el("header");
            header.append(el("h2", t("Download releases")));
            panel.append(header);
        }
        panel.append(runtime, alternate);
        const progress = el("div"), progressText = el("span");
        progress.className = "movie-search-progress";
        progress.setAttribute("data-slow", "");
        progressText.setAttribute("role", "status");
        progress.append(progressText);
        panel.append(progress);
        const showProgress = text => {
            progress.classList.toggle("is-checking", Boolean(text));
            progressText.textContent = text;
        };
        let youtubeFailed = false, loading = true;
        let moreSearch, emptyAfterSearch = false;
        const sourceIcons = new Map();
        function stopMoreSearch() {
            moreSearch?.abort();
            moreSearch = undefined;
            if (ctx.cancelSlowSearch !== stopMoreSearch) return;
            ctx.cancelSlowSearch = undefined;
            showProgress(loading && !signal.aborted ? t("Searching…") : "");
        }
        signal.addEventListener("abort", stopMoreSearch, {once: true});
        function showDetails(details) {
            if (!details?.title || heading) return;
            const duration = formatMinutes(details.runtime_minutes);
            const title = details.season == null ? details.title : `${details.title}, season ${details.season}`;
            runtime.textContent = duration ? [title, details.episode_count && plural(details.episode_count, "episode"),
                (details.runtime_estimated ? "about " : "") + duration].filter(Boolean).join(", ") : "";
            alternate.textContent = details.hungarian_title ? t("Also searched for ") + details.hungarian_title : "";
        }
        const downloads = el("section"), otherSources = el("details");
        downloads.className = "movie-source";
        downloads.hidden = true;
        otherSources.className = "movie-release-alternatives";
        otherSources.open = true;
        otherSources.append(el("summary", t("Other watch and download options")), downloads);
        const alive = () => ctx.active && !signal.aborted && panel.isConnected;
        const prefetch = heading && tmdbId > 0
            ? boundedCall(signal, "MovieReleasePrefetch", term, kind, tmdbId).catch(() => null) : null;
        async function searchTorrents() {
            if (!session.release_search_enabled) {
                note("releases-disabled");
                return null;
            }
            if (prefetch) await prefetch;
            if (!alive()) return null;
            const reply = await call("MovieReleaseSearch", term, kind, tmdbId).catch(() => null);
            if (alive() && (reply?.error || !Array.isArray(reply?.results))) note("releases-error");
            return reply;
        }
        const release = buildReleaseSearch(async () => {
            stopMoreSearch();
            // Torrent rows come first. Videa and YouTube are only searched when there are none, so a title that
            // has torrents appears at the speed of the torrent search.
            const torrents = await searchTorrents();
            if (!alive()) return;
            const torrentFailed = session.release_search_enabled && (torrents?.error || !Array.isArray(torrents?.results));
            const haveTorrents = !torrentFailed && Array.isArray(torrents?.results) && torrents.results.length > 0;
            const [videa, youtube] = haveTorrents ? [null, null] : await Promise.all([
                session.downloads_enabled ? call("MovieVideaSearch", term).catch(() => null) : null,
                call("MovieFind", term).catch(() => null)
            ]);
            if (!alive()) return;
            const videaFailed = !haveTorrents && session.downloads_enabled && !Array.isArray(videa?.results);
            youtubeFailed = !haveTorrents && !Array.isArray(youtube?.results);
            const videos = youtubeFailed || !youtube ? [] : youtube.results.filter(item =>
                typeof item?.title === "string" && /^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/.test(item.url));
            const ids = videos.filter(video => !video.height || !(video.duration ?? video.seconds)).map(video => video.url.slice(-11));
            const metadata = ids.length ? await boundedCall(signal, "MovieYouTubeMetadata", ids).catch(() => null) : null;
            if (!alive()) return;
            if (youtubeFailed) {
                if (youtube?.error === "Searching the web is not set up on this server.")
                    videoOutage.card.querySelector(".service-status-announcement p").textContent = youtube.error;
                videoOutage.show();
            }
            const videaMatches = videaFailed ? [] : videa?.season ? [videa.season] : videa?.results || [];
            const ranked = [
                ...(torrentFailed ? [] : (torrents?.results || []).map((item, index) =>
                    ({...item, recommended: torrents.picks?.find(pick => pick.index === index)?.slot ?? ""}))),
                ...videaMatches.map(item => ({...item, site: "Videa"})),
                ...videos.map(item => {
                    const details = metadata?.results?.[item.url.slice(-11)];
                    return {...item, ...details, title: item.title, url: item.url, site: "YouTube",
                        height: details?.height || item.height};
                })
            ];
            if (!ranked.length && (torrentFailed || videaFailed) && !torrents?.slow_sources) {
                if (!youtubeFailed) videoOutage.clear();
                return {error: true};
            }
            // The title the person picked is the identity of the download, even when the server could not resolve it from text.
            const picked = tmdbId > 0 ? {tmdb_id: tmdbId, kind, title: identity.title, year: identity.year,
                ...(identity.poster && {poster: identity.poster}), ...(identity.backdrop && {backdrop: identity.backdrop})} : null;
            const details = torrents?.title_details || youtube?.title_details;
            return {results: ranked, title_details: picked ? {...details, ...picked} : details, slow_sources: torrents?.slow_sources};
        }, signal, session.downloads_enabled ? async (row, options, identity, opener, close) => {
            const reply = row.episodes
                ? await call("MovieVideaSeasonDownload", row.name, row.episodes)
                : row.site
                ? await call(row.site === "Videa" ? "MovieVideaDownload" : "MovieYouTubeDownload", row.url, row.title)
                : await call("MovieDownload", row.guid, row.indexerId, row.title, ...options);
            if (reply?.state !== "sent") return reply;
            ctx.refreshDownloadsAfterGrab();
            if (row.site) return reply;
            const kind = identity.kind || (row.kind ? "tv" : "movie");
            const seasonTag = releaseSeason(row.title.replaceAll("_", " "));
            const season = kind === "tv" ? row.seasons?.[0] ??
                (seasonTag ? Number(seasonTag[1] ?? seasonTag[3]) : identity.season ?? 1) : undefined;
            const name = identity.title || row.name;
            const item = {
                Id: "download-" + kind + "-" + (identity.tmdb_id || searchTitle(name) + "-" + (identity.year || "")),
                Name: name, Type: kind === "tv" ? "Series" : "Movie", ProductionYear: identity.year,
                ProviderIds: {Tmdb: identity.tmdb_id}, OfficialRating: identity.official_rating,
                RunTimeTicks: (identity.runtime_minutes || 0) * 6e8, Overview: identity.overview,
                TmdbPoster: identity.poster, TmdbBackdrop: identity.backdrop
            };
            const job = {item, season, seasons: row.seasons, episode: Number(seasonTag?.[2]) || undefined,
                episodeCount: identity.episode_count, allSeasons: row.kind === "Complete series",
                release: reply.name || row.fileName, queuedAt: Date.now(), expires: Date.now() + 30 * 86400000};
            ctx.trackedDownloads.set(item.Id, job);
            ctx.saveDownloads();
            if (ctx.active) ctx.renderDownloadQueue();
            const opened = !signal.aborted && await ctx.openDownloadedTitle(job, opener, signal, close, true).catch(() => false);
            return {...reply, opened};
        } : null, {
            term, screen: movieScreen(readMoviePreferences(preferenceViewer).screen), icon: ctx.icon, searchTitle, titleHue, chainImages,
            searchButton: focusTarget,
            sourceIcon: indexer => {
                if (!sourceIcons.has(indexer)) sourceIcons.set(indexer,
                    Promise.resolve().then(() => app.invokeMethodAsync("MovieSourceIcon", indexer)).catch(() => ""));
                return sourceIcons.get(indexer);
            },
            onSlowSources: async count => {
                if (!alive() || parent.closest("[hidden]") || ctx.playback.isPlaying()) return;
                const controller = new AbortController();
                moreSearch = controller;
                ctx.cancelSlowSearch = stopMoreSearch;
                const searchId = ++ctx.slowSearchNumber;
                const abort = () => { void call("MovieCancelSlowReleases", searchId).catch(() => {}); };
                controller.signal.addEventListener("abort", abort, {once: true});
                showProgress(t("Searching {0}…", plural(count, "more site")));
                try {
                    const reply = await call("MovieSlowReleases", term, searchId, kind, tmdbId);
                    if (!alive() || controller.signal.aborted || !Array.isArray(reply?.results)) return;
                    if (await release.append(reply.results, controller.signal)) {
                        emptyAfterSearch = false;
                        message.textContent = "";
                    }
                } catch {
                    // The first set of results stays available while an optional source is unreachable.
                } finally {
                    controller.signal.removeEventListener("abort", abort);
                    if (moreSearch === controller) {
                        moreSearch = undefined;
                        stopMoreSearch();
                        if (emptyAfterSearch) message.textContent = emptyMessage;
                    }
                }
            },
            matchTitle: name => boundedCall(signal, "MovieMatches", name),
            seriesSeasons: async identity => {
                const reply = await ctx.seriesCatalogue(identity.title, identity.year, identity.tmdb_id, signal);
                return Array.isArray(reply?.seasons) ? reply.seasons.map(season => season?.number)
                    .filter(number => Number.isInteger(number) && number > 0) : [];
            },
            palette: ctx.backdropPalette,
            preferences: () => {
                const prefs = readMoviePreferences(preferenceViewer);
                return [prefs.downloadAudio ?? false, prefs.downloadSubtitles ?? true];
            },
            save: ([downloadAudio, downloadSubtitles]) => saveMoviePreferences(preferenceViewer,
                {...readMoviePreferences(preferenceViewer), downloadAudio, downloadSubtitles}),
            watchLink: ctx.youtubeWatch,
            downloadProgress: row => {
                const key = searchTitle(row.episodes ? row.name : row.title);
                return ctx.downloadItems.find(item => typeof item?.name === "string" &&
                    searchTitle(item.name) === key && Number.isFinite(item.progress))?.progress;
            },
            onResults: (details, visible) => {
                showDetails(details);
                if (!youtubeFailed) videoOutage.clear();
                scopeReleaseIds();
                if (!visible || panel.hasAttribute("data-release-layout")) return;
                otherSources.open = otherSources.contains(document.activeElement);
                panel.setAttribute("data-release-layout", "");
            }
        });
        function scopeReleaseIds() {
            if (!heading) return;
            // A related title can open while its parent's release panel is still mounted.
            const ids = new Map();
            for (const node of release.element.querySelectorAll('[id^="movie-release-"]')) {
                const id = `${heading.id}-${node.id}`;
                ids.set(node.id, id);
                node.id = id;
            }
            for (const node of release.element.querySelectorAll("[aria-controls], [aria-describedby]")) {
                for (const attribute of ["aria-controls", "aria-describedby"]) {
                    const value = node.getAttribute(attribute);
                    if (ids.has(value)) node.setAttribute(attribute, ids.get(value));
                }
            }
        }
        scopeReleaseIds();
        panel.append(release.element, otherSources);
        progressUpdates.set(parent, release.updateProgress);
        signal.addEventListener("abort", () => progressUpdates.delete(parent), {once: true});
        const emptyMessage = heading ? t("No watch or download options found.") : t("No watch or download options found. Try another title.");
        const message = el("p");
        message.className = "movie-source-note";
        message.setAttribute("role", "status");
        panel.append(message);

        const videoOutage = createServiceStatus({
            title: t("YouTube did not respond"), detail: t("Retry the video search."), label: t("Retry YouTube"),
            retry: release.load, focus: () => release.element.querySelector("li:not([hidden]) a") || focusTarget, automatic: true
        });
        const downloadOutage = createServiceStatus({
            detail: t("Reconnect to search for download options."), label: t("Retry download lookup"),
            retry: findDownloads, focus: () => downloads.querySelector("ul button") || focusTarget, automatic: true
        });
        panel.insertBefore(videoOutage.card, otherSources);
        downloads.append(downloadOutage.card);
        function requestRow(item, season) {
            const row = el("li"), details = el("div"), note = el("p");
            const meta = [item.kind === "tv" ? season == null ? t("Series") : t("Season {0}", season) : t("Movie"), item.year].filter(Boolean);
            row.className = "movie-source-row";
            note.setAttribute("role", "status");
            details.append(el("h3", item.title), el("p", meta.join(", ")), note);
            row.append(details);
            const action = ctx.requestTitleAction(item, season, note, row, alive);
            if (action) row.append(action);
            return row;
        }
        async function findDownloads() {
            let reply;
            try { reply = await call("MovieRequestSearch", term); }
            catch { reply = {error: t("Download lookup did not respond.")}; }
            if (!alive()) return false;
            if (reply?.error || !Array.isArray(reply?.results)) {
                downloads.hidden = false;
                downloadOutage.show();
                return true;
            }
            const found = (tmdbId ? reply.results.filter(item => item?.kind === kind && Number(item.id) === tmdbId)
                : reply.results).slice(0, 12);
            showDetails(reply.title_details);
            if (found.length) {
                const heading = el("h2", t("Download options")), rows = el("ul");
                rows.className = "movie-source-list";
                rows.append(...found.map(item => requestRow(item, reply.season)));
                downloads.append(heading, rows);
            }
            downloadOutage.clear();
            downloads.hidden = !found.length;
            return !!found.length;
        }

        showProgress(t("Searching…"));
        const searches = [release.load()];
        if (session.requests_enabled) searches.push(findDownloads());
        void Promise.allSettled(searches).then(states => {
            if (!alive()) return;
            loading = false;
            if (!moreSearch) showProgress("");
            if (!states.some(state => state.value) && videoOutage.card.hidden && !release.element.querySelector(".movie-release")) {
                emptyAfterSearch = true;
                if (!moreSearch) message.textContent = emptyMessage;
            }
        });
    }

    return Object.assign(ctx, { externalResults });
}

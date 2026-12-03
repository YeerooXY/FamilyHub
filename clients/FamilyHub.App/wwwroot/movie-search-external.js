import { text as t } from "./strings.js";
import { el } from "./movie-dom.js";
import { buildReleaseSearch, formatMinutes } from "./movie-releases.js";
import { createServiceStatus } from "./service-status.js";
import { movieScreen, readMoviePreferences, saveMoviePreferences } from "./movie-preferences.js";
import { chainImages, plural, searchTitle, titleHue, tmdbAttribution } from "./movie-helpers.js";
import { releaseSeason } from "./movie-downloads-data.js";

export function createExternalSearch(ctx) {
    const { app, session, life, preferenceViewer, call, boundedCall } = ctx;

    function externalResults(term, signal, findRelease = false, identity = null) {
        // A title picked from the catalogue searches by its id; typed text alone is guessed on the server.
        const kindArgs = identity?.tmdb_id > 0 ? [identity.kind === "tv" ? "tv" : "movie", Number(identity.tmdb_id)] : [];
        const panel = el("div");
        panel.className = "movie-external";
        ctx.results.append(panel);

        const runtime = el("p"), alternate = el("p");
        runtime.className = alternate.className = "movie-web-meta";
        // No visible heading: the results speak for themselves. The panel keeps its name for screen readers.
        panel.setAttribute("role", "region");
        panel.setAttribute("aria-label", t("Search results"));
        panel.append(runtime, alternate);
        let externalCount = 0, requestCount = 0, youtubeFailed = false, hasReleases = false;
        let releaseLookup, matchingShelf, moreSearch, emptyAfterSearch = false;
        const sourceIcons = new Map();
        function stopMoreSearch() {
            moreSearch?.abort();
            moreSearch = undefined;
            if (ctx.cancelSlowSearch !== stopMoreSearch) return;
            ctx.cancelSlowSearch = undefined;
            ctx.searchProgress.removeAttribute("data-slow");
            ctx.stopSearchProgress();
        }
        signal.addEventListener("abort", stopMoreSearch, {once: true});
        life.signal.addEventListener("abort", stopMoreSearch, {once: true, signal});
        function showDetails(details) {
            if (!details?.title) return;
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
        function showMatchingTitles(list) {
            if (!list.length || !alive() || findRelease) return false;
            const libraryNames = [...ctx.results.querySelectorAll(".movie-card-name")];
            const matches = list.filter(item => typeof item?.title === "string" && item.title.trim() && !libraryNames.some(name => {
                const year = name.closest(".movie-card").dataset.year;
                return (!year || !item.year || year === String(item.year)) && searchTitle(name.textContent) === searchTitle(item.title);
            }));
            if (!matches.length) return false;
            const matchShelf = el("section"), credit = el("p", t("Posters and details from TMDB. ") + tmdbAttribution);
            matchShelf.className = "movie-shelf";
            matchShelf.dataset.format = "search";
            credit.className = "movie-source-note movie-matches-credit";
            matchShelf.append(el("h2", t("Find releases")));
            for (let i = 0; i < matches.length; i += 10) {
                const row = el("div");
                row.className = "movie-cards";
                const {lane, update} = ctx.shelfLane(row, t("matching titles, row {0}", i / 10 + 1), signal);
                matchShelf.append(lane);
                for (const item of matches.slice(i, i + 10)) {
                    const name = item.year ? `${item.title} (${item.year})` : item.title;
                    const pick = ctx.card({Name: name, Type: item.kind === "tv" ? "Series" : "Movie", Id: `match-${item.kind}-${item.id}`}, "search", () => {
                        const season = /\s+(?:season\s+|s)(\d{1,3})$/i.exec(term);
                        ctx.query.value = item.kind === "tv" && season ? `${item.title} S${season[1].padStart(2, "0")}`
                            : item.kind === "tv" || !item.year ? item.title : `${item.title} ${item.year}`;
                        ctx.startSearch(true, false, {kind: item.kind, tmdb_id: item.id, title: item.title, year: item.year, poster: item.poster, backdrop: item.backdrop});
                    });
                    if (item.poster) chainImages(pick.querySelector("img"), [item.poster]);
                    row.append(pick);
                }
                update();
            }
            externalCount = matches.length;
            if (matches.some(item => item.poster)) matchShelf.append(credit);
            if (panel.hasAttribute("data-release-layout")) otherSources.append(matchShelf);
            else ctx.results.insertBefore(matchShelf, panel);
            matchingShelf = matchShelf;
            return true;
        }
        const getMatches = () => call("MovieMatches", term).then(reply => {
            const list = Array.isArray(reply?.matches) ? reply.matches : [];
            if (!alive()) return [];
            release.setMatches(list);
            return list;
        }).catch(() => []);
        const matchingTitles = session.release_search_enabled ?
            getMatches().then(async list => {
                await releaseLookup;
                if (hasReleases) return false;
                return showMatchingTitles(list);
            }) : null;
        const release = buildReleaseSearch(async () => {
            stopMoreSearch();
            const [torrents, videa, youtube] = await Promise.all([
                session.release_search_enabled ? call("MovieReleaseSearch", term, ...kindArgs).catch(() => null) : null,
                session.downloads_enabled ? call("MovieVideaSearch", term).catch(() => null) : null,
                call("MovieFind", term).catch(() => null)
            ]);
            if (!alive()) return;
            const torrentFailed = session.release_search_enabled && !Array.isArray(torrents?.results);
            const videaFailed = session.downloads_enabled && !Array.isArray(videa?.results);
            youtubeFailed = !Array.isArray(youtube?.results);
            const videos = youtubeFailed ? [] : youtube.results.filter(item =>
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
            hasReleases = ranked.some(row => row.site !== "YouTube");
            if (!ranked.length && (torrentFailed || videaFailed) && !torrents?.slow_sources) {
                if (!youtubeFailed) videoOutage.clear();
                return {error: true};
            }
            // The title the person picked is the identity of the download, even when the server could not resolve it from text.
            const picked = kindArgs.length ? {tmdb_id: identity.tmdb_id, kind: identity.kind, title: identity.title, year: identity.year,
                poster: identity.poster, backdrop: identity.backdrop} : null;
            return {results: ranked, title_details: picked ? {...picked, ...(torrents?.title_details || youtube?.title_details)}
                    : torrents?.title_details || youtube?.title_details,
                slow_sources: torrents?.slow_sources};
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
            searchButton: ctx.submit,
            sourceIcon: indexer => {
                if (!sourceIcons.has(indexer)) sourceIcons.set(indexer,
                    Promise.resolve().then(() => app.invokeMethodAsync("MovieSourceIcon", indexer)).catch(() => ""));
                return sourceIcons.get(indexer);
            },
            onSlowSources: async count => {
                if (!alive() || ctx.seriesView || ctx.playback.isPlaying()) return;
                const controller = new AbortController();
                moreSearch = controller;
                ctx.cancelSlowSearch = stopMoreSearch;
                const searchId = ++ctx.slowSearchNumber;
                const abort = () => { void call("MovieCancelSlowReleases", searchId).catch(() => {}); };
                controller.signal.addEventListener("abort", abort, {once: true});
                ctx.searchProgress.setAttribute("data-slow", "");
                ctx.searchProgress.classList.add("is-checking");
                ctx.searchProgressText.textContent = t("Searching {0}…", plural(count, "more site"));
                try {
                    const reply = await call("MovieSlowReleases", term, searchId, ...kindArgs);
                    if (!alive() || controller.signal.aborted || !Array.isArray(reply?.results)) return;
                    if (await release.append(reply.results, controller.signal)) {
                        hasReleases = true;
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
                        if (emptyAfterSearch) message.textContent = t("No watch or download options found. Try another title.");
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
            onResults: (details, visible, incremental) => {
                showDetails(details);
                if (!youtubeFailed) videoOutage.clear();
                const focused = document.activeElement;
                const matchFocus = hasReleases && matchingShelf?.contains(focused);
                if (matchFocus && !incremental) release.element.querySelector("h2").focus({preventScroll: true});
                if (hasReleases && !incremental) matchingShelf?.remove();
                if (!visible || panel.hasAttribute("data-release-layout")) return;
                const libraryShelf = ctx.results.querySelector(":scope > .movie-shelf");
                const otherFocus = otherSources.contains(focused) || libraryShelf?.contains(focused);
                const otherSummary = otherSources.querySelector("summary");
                if (libraryShelf && (!incremental || !libraryShelf.contains(focused))) otherSummary.after(libraryShelf);
                otherSources.open = Boolean(otherFocus);
                panel.setAttribute("data-release-layout", "");
                ctx.searchAnnouncement.textContent = "";
                if (!incremental && otherFocus && document.activeElement !== focused) {
                    const next = otherSummary.getClientRects().length ? otherSummary : release.element.querySelector("h2");
                    next.focus({preventScroll: true});
                }
            }
        });
        panel.append(release.element, otherSources);
        ctx.updateReleaseProgress = release.updateProgress;
        const message = el("p");
        message.className = "movie-source-note";
        message.setAttribute("role", "status");
        panel.append(message);

        const videoOutage = createServiceStatus({
            title: t("YouTube did not respond"), detail: t("Retry the video search."), label: t("Retry YouTube"),
            retry: release.load, focus: () => release.element.querySelector("li:not([hidden]) a") || ctx.submit, automatic: true
        });
        const downloadOutage = createServiceStatus({
            detail: t("Reconnect to search for download options."), label: t("Retry download lookup"),
            retry: findDownloads, focus: () => downloads.querySelector("ul button") || ctx.submit, automatic: true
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
            const found = reply.results.slice(0, 12);
            requestCount = found.length;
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

        ctx.startSearchProgress();
        releaseLookup = release.load();
        const searches = [releaseLookup];
        if (matchingTitles) searches.push(matchingTitles);
        if (session.requests_enabled) searches.push(findDownloads());
        void Promise.allSettled(searches).then(states => {
            if (!alive()) return;
            ctx.stopSearchProgress();
            if (states.some(state => state.value) || !videoOutage.card.hidden) {
                if (!findRelease) ctx.announceResults(externalCount || requestCount);
            } else if (!release.element.querySelector(".movie-release")) {
                emptyAfterSearch = true;
                if (!moreSearch) message.textContent = t("No watch or download options found. Try another title.");
            }
        });
    }

    return Object.assign(ctx, { externalResults });
}

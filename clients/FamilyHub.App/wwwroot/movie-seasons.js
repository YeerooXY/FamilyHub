import { text as t } from "./strings.js";
import { button, el, icon } from "./movie-dom.js";
import { createServiceStatus } from "./service-status.js";
import { movieLoading, shuffledEpisodes } from "./movie-preferences.js";
import { hasResumePosition, plural, progressOf, quietMotion, searchTitle } from "./movie-helpers.js";
import { downloadPercent } from "./movie-downloads-data.js";
import { createSeasonRow } from "./movie-season-row.js";
import { attachMissingSeasons } from "./movie-missing-seasons.js";

export function attachSeriesSeasons(ctx, {item, view, section, heading, summary, list, actions, episodesColumn,
    playButton, details, job, preferredSeason, prepareSignal, signal, updateEpisodeScroll, updateJob,
    getLocalTitle, setLocalTitle, setSelectedMovie, getContinuing, reveal, relatedReady}) {
    const { library, scrollHost, withinMovieLoad, boundedCall, localEpisodes, note } = ctx;
    const { seasonRow, updateSeasonState } = ctx.seasonRow ? ctx : createSeasonRow(ctx);

    const seasons = el("div"), lane = el("div"), pills = new Map();
    seasons.className = "movie-season-picker";
    seasons.hidden = true;
    lane.className = "movie-season-pills";
    lane.setAttribute("role", "group");
    lane.setAttribute("aria-label", t("Seasons"));
    const seasonOutline = el("span");
    seasonOutline.className = "movie-season-outline";
    seasonOutline.setAttribute("aria-hidden", "true");
    seasonOutline.hidden = true;
    lane.append(seasonOutline);
    const arrows = [-1, 1].map(direction => {
        const arrow = button("", () => {
            if (arrow.getAttribute("aria-disabled") === "true") return;
            lane.scrollBy({left: direction * lane.clientWidth * .8, behavior: quietMotion() ? "auto" : "smooth"});
        });
        arrow.className = "movie-season-arrow";
        arrow.setAttribute("aria-label", direction < 0 ? t("Previous seasons") : t("Next seasons"));
        arrow.append(icon(direction < 0 ? "m15 5-7 7 7 7" : "m9 5 7 7-7 7"));
        return arrow;
    });
    seasons.append(arrows[0], lane, arrows[1]);
    list.before(seasons);
    const available = new Map(), pictures = new Map();
    let episodes = null, metadata = null, tmdbId, revision = 0, busy = false, selectedSeason;
    const shuffle = button(t("Shuffle episodes"), () => {
        const list = shuffledEpisodes(episodes ?? []);
        if (list.length) void ctx.play(list[0], shuffle, {shuffle: list});
    });
    shuffle.className = "movie-title-shuffle"; shuffle.prepend(icon("M3 6h3c5 0 7 12 12 12h3m-4-4 4 4-4 4M3 18h3c5 0 7-12 12-12h3m-4-4 4 4-4 4"));
    shuffle.hidden = true;
    actions.append(shuffle);
    const seasonFocus = () => pills.get(selectedSeason) ?? heading;
    const missingSeasons = job ? null : attachMissingSeasons(ctx, {item, actions, anchor: seasons, signal,
        onSent: () => view.updateDownload(), fallbackFocus: seasonFocus});
    function updateSeasonArrows() {
        const selected = pills.get(selectedSeason);
        seasonOutline.hidden = !selected;
        if (selected) {
            seasonOutline.style.width = selected.offsetWidth + "px";
            seasonOutline.style.transform = `translateX(${selected.offsetLeft}px)`;
        }
        const room = lane.scrollWidth - lane.clientWidth;
        if (room <= 1 && arrows.includes(document.activeElement)) seasonFocus().focus({preventScroll: true});
        seasons.dataset.overflow = String(room > 1);
        arrows[0].setAttribute("aria-disabled", String(lane.scrollLeft < 1));
        arrows[1].setAttribute("aria-disabled", String(lane.scrollLeft >= room - 1));
        for (const arrow of arrows) arrow.tabIndex = arrow.getAttribute("aria-disabled") === "true" ? -1 : 0;
    }
    lane.addEventListener("scroll", updateSeasonArrows, {passive: true, signal});
    if (globalThis.ResizeObserver) {
        const resize = new ResizeObserver(updateSeasonArrows);
        resize.observe(lane);
        signal.addEventListener("abort", () => resize.disconnect(), {once: true});
    } else window.addEventListener("resize", updateSeasonArrows, {signal});
    function selectSeason(number) {
        selectedSeason = number;
        for (const [n, pill] of pills) pill.setAttribute("aria-pressed", String(n === number));
        updateSeasonArrows();
    }
    const libraryOutage = createServiceStatus({
        detail: t("Reconnect to check your library for episodes."), label: t("Retry library check"),
        retry: () => load(false), focus: seasonFocus, automatic: true
    });
    const metadataOutage = createServiceStatus({
        detail: t("Reconnect to load the full season list."), label: t("Retry season lookup"),
        retry: () => load(false), focus: seasonFocus, automatic: true
    });
    const episodeOutage = createServiceStatus({
        detail: t("Reconnect to load episode details."), label: t("Retry episode data"),
        retry: () => choose(selectedSeason), focus: seasonFocus, automatic: true
    });
    list.after(libraryOutage.card, metadataOutage.card, episodeOutage.card);
    const episodeStatus = el("p");
    episodeStatus.className = "movie-visually-hidden";
    episodeStatus.setAttribute("role", "status");
    list.before(episodeStatus);
    const seasonLoading = movieLoading("seasons");
    seasonLoading.hidden = true;
    seasons.after(seasonLoading);
    const local = async bounded => {
        if (!job) return localEpisodes(item.Id, bounded);
        let localTitle = getLocalTitle();
        if (!localTitle) {
            localTitle = await ctx.downloadedLibraryTitle(item, bounded);
            setLocalTitle(localTitle);
        }
        return localTitle ? localEpisodes(localTitle.Id, bounded) : [];
    };
    const tmdb = async bounded => {
        if (!item.ProviderIds?.Tmdb) await details;
        return ctx.seriesCatalogue(item.Name, item.ProductionYear, item.ProviderIds?.Tmdb, bounded);
    };
    async function loadSeason(number, bounded) {
        if (number == null || !tmdbId || pictures.has(number) || !available.has(number)) return;
        const reply = await boundedCall(bounded, "MovieSeasonEpisodes", tmdbId, number).catch(() => null);
        if (!bounded.aborted && Array.isArray(reply?.episodes)) pictures.set(number, reply.episodes);
    }
    view.restoreEpisodeScroll = (pageTop, episodeTop) => {
        list.style.minHeight = "";
        // A shorter season still needs enough scroll range for the current viewport.
        const shortfall = Math.max(0, pageTop - (scrollHost.scrollHeight - scrollHost.clientHeight),
            episodeTop - (episodesColumn.scrollHeight - episodesColumn.clientHeight));
        if (shortfall > 0) list.style.minHeight = Math.ceil(list.getBoundingClientRect().height + shortfall) + "px";
        scrollHost.scrollTop = pageTop;
        episodesColumn.scrollTop = episodeTop;
    };
    function renderSeason(number) {
        const visible = !library.hidden && !section.hidden;
        const pageTop = visible ? scrollHost.scrollTop : 0;
        const episodeTop = visible ? episodesColumn.scrollTop : 0;
        const season = available.get(number);
        const owned = season?.episodes.length ? season.episodes : job ? [] : episodes ?? [];
        const selectedMovie = owned.find(episode => hasResumePosition(episode) && !episode.FamilyHubResumeHidden) ??
            owned.find(episode => !episode.UserData?.Played) ?? owned[0];
        setSelectedMovie(selectedMovie);
        if (!selectedMovie && !getContinuing() && document.activeElement === playButton) seasonFocus().focus({preventScroll: true});
        if (job) playButton.setMovie(selectedMovie);
        else view.syncContinue();
        const focus = document.activeElement;
        const focused = list.contains(focus);
        const key = focused && focus.dataset.episodeId;
        list.querySelector(".movie-season")?.stopRatings?.();
        const nodes = season ? [seasonRow(item, number, season, episodes !== null, pictures.get(number), job, pills.get(number), signal)] : [];
        if (!episodes && !job) libraryOutage.show(); else libraryOutage.clear();
        if (episodes && !metadata && !job) metadataOutage.show(); else metadataOutage.clear();
        if (episodes && metadata && season && tmdbId && !pictures.has(number) && !job) episodeOutage.show();
        else episodeOutage.clear();
        if (focused) seasonFocus().focus({preventScroll: true});
        list.replaceChildren(...nodes);
        if (visible) view.restoreEpisodeScroll(pageTop, episodeTop);
        updateEpisodeScroll?.();
        if (focused) {
            const same = key ? [...list.querySelectorAll("[data-episode-id]")].find(node =>
                node.dataset.episodeId === key) : null;
            (same ?? seasonFocus()).focus({preventScroll: true});
        }
    }
    async function choose(number) {
        if (!pills.has(number)) return;
        selectSeason(number);
        const change = ++revision;
        list.setAttribute("aria-busy", "true");
        list.setAttribute("data-season-switch", "");
        const waiting = !pictures.has(number) && tmdbId;
        if (waiting) {
            if (list.contains(document.activeElement)) seasonFocus().focus({preventScroll: true});
            const previous = list.querySelector(".movie-season[data-season]");
            if (previous) previous.inert = true;
            if (episodeStatus.textContent !== t("Loading episodes…")) episodeStatus.textContent = t("Loading episodes…");
            const timer = setTimeout(() => {
                if (signal.aborted || change !== revision || list.querySelector(".movie-episode-loading")) return;
                const count = previous?.querySelector("ol").childElementCount || 3;
                list.append(movieLoading("episodes", count));
            }, 250);
            try {
                await withinMovieLoad(bounded => loadSeason(number, bounded), signal);
            } finally {
                clearTimeout(timer);
            }
        }
        if (signal.aborted || change !== revision) return;
        renderSeason(number);
        list.hidden = false;
        summarize();
        list.removeAttribute("aria-busy");
        list.removeAttribute("data-season-switch");
        if (!waiting || pictures.has(number)) {
            const count = list.querySelector(".movie-season > ol")?.childElementCount ?? 0;
            episodeStatus.textContent = plural(count, "episode");
        } else episodeStatus.textContent = "";
    }
    function summarize() {
        summary.textContent = episodes && metadata && !available.size ? t("No seasons available.") : "";
    }
    async function load(quiet, requestSignal = signal) {
        if (busy || signal.aborted || list.hasAttribute("data-season-switch")) return;
        busy = true;
        let episodeLoading;
        if (!quiet) {
            summary.textContent = t("Loading seasons…");
            list.setAttribute("aria-busy", "true");
            if (seasons.hidden) seasonLoading.hidden = false;
            if (!list.firstChild) {
                episodeLoading = movieLoading("episodes");
                list.append(episodeLoading);
            }
        }
        try {
            await withinMovieLoad(async bounded => {
                const [localItems, catalogueData] = await Promise.all([
                    job && downloadPercent(ctx.queueEntry(job)) < 100 && !quiet ? [] : local(bounded).catch(() => null),
                    metadata ? null : tmdb(bounded).catch(() => null)
                ]);
                if (bounded.aborted) return;
                const changed = localItems && JSON.stringify(localItems) !== JSON.stringify(episodes);
                if (localItems) episodes = localItems;
                else if (!bounded.aborted) note("shuffle-unavailable", "", {reason: "request_failed"});
                if (!episodes?.length && document.activeElement === shuffle) heading.focus({preventScroll: true});
                shuffle.hidden = !episodes?.length;
                if (Array.isArray(catalogueData?.seasons)) {
                    metadata = catalogueData.seasons;
                    tmdbId = Number.isInteger(catalogueData.series_id) ? catalogueData.series_id : null;
                }
                if (quiet && !changed && !catalogueData?.seasons) return;
                available.clear();
                for (const entry of metadata ?? []) {
                    if (Number.isInteger(entry?.number) && entry.number > 0)
                        available.set(entry.number, {total: entry.episode_count, episodes: []});
                }
                if (job && preferredSeason && !available.has(preferredSeason))
                    available.set(preferredSeason, {total: job.episodeCount, episodes: []});
                for (const episode of episodes ?? []) {
                    const number = episode.ParentIndexNumber;
                    if (!Number.isInteger(number) || number < 0) continue;
                    if (!available.has(number)) available.set(number, {episodes: []});
                    available.get(number).episodes.push(episode);
                }
                const firstMount = selectedSeason == null;
                const selected = selectedSeason ?? preferredSeason;
                const seasonWithProgress = episodes?.find(episode => progressOf(episode) > 0 && !episode.UserData?.Played)?.ParentIndexNumber;
                const owned = [...available].filter(([, season]) => season.episodes.length).map(([number]) => number);
                const numbers = [...available.keys()].sort((a, b) => a - b);
                const number = available.has(selected) ? selected : seasonWithProgress ?? Math.min(...owned, Infinity);
                const first = available.has(number) ? number : numbers[0];
                const change = revision;
                await loadSeason(first, bounded);
                if (bounded.aborted || change !== revision || list.hasAttribute("data-season-switch")) return;
                const focusedPill = lane.contains(document.activeElement) ? document.activeElement : null;
                const removedFocus = focusedPill && !numbers.some(n => pills.get(n) === focusedPill);
                if (removedFocus) heading.focus({preventScroll: true});
                for (const [n, pill] of pills) {
                    if (available.has(n)) continue;
                    pill.remove();
                    pills.delete(n);
                }
                let next = seasonOutline.nextElementSibling;
                for (const n of numbers) {
                    if (!pills.has(n)) pills.set(n, button(n ? t("Season {0}", n) : t("Specials"), () => {
                        pills.get(n).focus({preventScroll: true});
                        if (selectedSeason !== n) {
                            view.historySeason = n;
                            ctx.publishNavigation("replace");
                            void choose(n);
                        }
                    }));
                    const pill = pills.get(n);
                    if (pill !== next) lane.insertBefore(pill, next);
                    next = pill.nextElementSibling;
                }
                seasons.hidden = !numbers.length;
                selectSeason(first);
                if (removedFocus) seasonFocus().focus({preventScroll: true});
                else if (focusedPill && focusedPill !== document.activeElement) focusedPill.focus({preventScroll: true});
                if (firstMount && first != null && first !== numbers[0])
                    lane.scrollLeft = pills.get(first).offsetLeft;
                updateSeasonArrows();
                renderSeason(first);
                summarize();
                view.updateDownload();
                missingSeasons?.update({series: tmdbId, available: metadata ? available : new Map()});
            }, requestSignal);
        } finally {
            busy = false;
            seasonLoading.hidden = true;
            episodeLoading?.remove();
            if (!list.hasAttribute("data-season-switch")) list.removeAttribute("aria-busy");
        }
    }
    view.refreshProgress = () => load(true);
    if (job) view.shouldPollLibrary = () => {
        if (downloadPercent(ctx.queueEntry(job)) !== 100) return false;
        const season = available.get(job.season);
        if (job.episode) return !season?.episodes.some(episode => episode.IndexNumber === job.episode);
        return !season?.episodes.length || season.total > season.episodes.length;
    };
    view.updateDownload = () => {
        updateJob();
        for (const [number, pill] of pills) {
            const entry = ctx.seasonDownload(searchTitle(item.Name), number, job);
            pill.toggleAttribute("data-downloading", Boolean(entry));
            if (entry) pill.style.setProperty("--download-fill", downloadPercent(entry) + "%");
        }
        const row = list.querySelector(".movie-season[data-season]");
        if (row) updateSeasonState(row, job, pills.get(Number(row.dataset.season)));
    };
    if (job && preferredSeason != null) {
        available.set(preferredSeason, {total: job.episodeCount, episodes: []});
        const pill = button(preferredSeason ? t("Season {0}", preferredSeason) : t("Specials"), () => void choose(preferredSeason));
        pills.set(preferredSeason, pill);
        lane.append(pill);
        seasons.hidden = false;
        selectSeason(preferredSeason);
        episodes = [];
        renderSeason(preferredSeason);
        view.updateDownload();
    }
    const ready = Promise.all([relatedReady, load(false, prepareSignal)]);
    return reveal(ready, seasonFocus);
}

import { text as t } from "./strings.js";
import { createServiceStatus } from "./service-status.js";
import { ASSUMED_MBPS, cleanResultTitle, displayTitle, downloadSeconds, number, ratingBadge, releaseEpisodes, releaseKind,
    releaseQuality, releaseSeasons, releaseSound, resolution, videoQualityTier } from "./movie-releases-metadata.js";
import { createReleaseFilters } from "./movie-releases-filters.js";
import { releaseLanguages } from "./movie-releases-languages.js";
import { createReleaseRows } from "./movie-releases-rows.js";

export { appendSoundChip, ASSUMED_MBPS, availability, cleanResultTitle, displayTitle, downloadTime, formatMinutes,
    librarySound, nominalHeight, ratingBadge, releaseKind, releaseQuality, releaseSeasons, releaseSound, videoQualityTier } from "./movie-releases-metadata.js";

export function buildReleaseSearch(search, signal, download, {term, screen, icon, searchTitle, titleHue, chainImages, palette,
    downloadProgress, watchLink, onResults, onSlowSources, sourceIcon, matchTitle, seriesSeasons, searchButton}) {
    const panel = document.createElement("section");
    panel.className = "movie-releases";
    panel.hidden = true;
    panel.innerHTML = `
        <div class="movie-release-results" hidden>
            <aside class="movie-release-rail" aria-label="${t("Release details")}">
                <div class="movie-release-identity">
                    <span class="movie-art movie-release-poster" aria-hidden="true"><img alt="" decoding="async" referrerpolicy="no-referrer"></span>
                    <div class="movie-release-heading"><h2 tabindex="-1"></h2></div>
                </div>
                <div class="movie-release-legend-wrap">
                    <div class="movie-release-legend" role="group" aria-label="${t("Quality")}"></div>
                    <button type="button" class="movie-release-icon" aria-label="${t("Quality guide")}" aria-expanded="false" aria-controls="movie-release-guide"></button>
                </div>
                <div class="movie-quality-guide movie-release-disclosure" id="movie-release-guide" aria-hidden="true" inert><div><div>
                    <table class="movie-quality-table">
                        <thead><tr><th scope="col">${t("Label")}</th><th scope="col">${t("Meaning")}</th></tr></thead><tbody></tbody>
                    </table>
                    <p class="movie-web-meta">${t("Times assume a {0} Mbps connection.", ASSUMED_MBPS)}</p>
                </div></div></div>
                <p class="movie-web-meta" data-release-availability hidden>${t("Ask the server owner to enable downloads for your profile.")}</p>
            </aside>
            <div class="movie-release-content">
                <p class="movie-source-note movie-release-count" role="status" aria-atomic="true"></p>
                <ul id="movie-release-rows" class="movie-source-list" role="list" aria-label="${t("Release results")}"></ul>
                <button type="button" class="movie-release-showall" aria-controls="movie-release-rows" aria-expanded="false" hidden></button>
            </div>
        </div>`;
    const results = panel.querySelector(".movie-release-results");
    const heading = panel.querySelector("h2");
    const poster = panel.querySelector(".movie-release-poster");
    const guide = panel.querySelector(".movie-quality-guide");
    const guideButton = panel.querySelector('[aria-controls="movie-release-guide"]');
    const list = panel.querySelector("ul");
    const visibleCount = panel.querySelector(".movie-release-count");
    const showAllButton = panel.querySelector(".movie-release-showall");
    const legendWrap = panel.querySelector(".movie-release-legend-wrap");
    const canDownload = typeof download === "function";
    panel.querySelector("[data-release-availability]").hidden = canDownload;
    const outage = createServiceStatus({
        detail: t("Reconnect to search for releases."), label: t("Retry release lookup"), retry: load,
        focus: () => results.hidden ? searchButton : heading, automatic: true
    });
    panel.prepend(outage.card);
    let rows = [], busy = false, matches = [], details = {}, identity = {}, usedPoster;
    const titleParts = name => {
        const year = /^(.*) \((\d{4})\)$/.exec(name);
        const text = year?.[1] ?? name;
        const title = text.replace(/\s+(?:(?:full|teljes)[ ._-]+(?:hun|eng|movie|film)|hun|eng|magyarul)$/i, "").trim();
        return {title: title || text, year: year?.[2]};
    };
    const searched = titleParts(displayTitle(cleanResultTitle(term)));
    const sharesPoster = row => [searched.title, identity.title, details.hungarian_title].some(name =>
        name && searchTitle(name) === row.artKey) &&
        (!row.artTitle.year || !(identity.year ?? searched.year) ||
            Number(row.artTitle.year) === Number(identity.year ?? searched.year));
    const filters = createReleaseFilters({panel, list, guide, guideButton, legendWrap, showAllButton, visibleCount, icon,
        getRows: () => rows, reorderRows: applyPicks});
    const {tierOrder, filterRows} = filters;
    function applyPicks() {
        rows = filters.applyPicks(rows);
    }
    function updateIdentity() {
        const cleanTerm = cleanResultTitle(term);
        const name = details.title || displayTitle(cleanTerm);
        const normalized = searchTitle(name);
        const kind = details.kind || (releaseKind(cleanTerm) ? "tv" : "");
        const exact = matches.filter(item => typeof item?.title === "string" &&
            (!kind || item.kind === kind) &&
            (!details.year || !item.year || Number(item.year) === Number(details.year)) &&
            (normalized === searchTitle(item.title) || normalized === searchTitle(`${item.title} ${item.year}`)));
        // A typed search such as "Star Wars Episode VI Return of the Jedi" has no exact catalogue title. The longest catalogue
        // title the typed words contain stands in for it, when one title is clearly the longest, so the download keeps its id.
        const contained = exact.length || details.tmdb_id ? [] : matches.filter(item => typeof item?.title === "string" &&
            (!kind || item.kind === kind) && (!details.year || !item.year || Number(item.year) === Number(details.year)) &&
            searchTitle(item.title).length >= 6 && ` ${normalized} `.includes(` ${searchTitle(item.title)} `));
        const longest = Math.max(0, ...contained.map(item => searchTitle(item.title).length));
        const closest = contained.filter(item => searchTitle(item.title).length === longest);
        const match = exact.find(item => Number(item.id) === Number(details.tmdb_id)) ??
            (exact.length === 1 ? exact[0] : closest.length === 1 ? closest[0] : null);
        const nameYear = !details.title && /^(.*) \((\d{4})\)$/.exec(name);
        const title = match?.title || nameYear?.[1] || name;
        const year = match?.year || details.year || nameYear?.[2];
        heading.textContent = year ? `${title} (${year})` : title;
        heading.parentElement.querySelector(".movie-age-rating")?.remove();
        const badge = ratingBadge(details.official_rating);
        if (badge) heading.after(badge);
        identity = {...match, ...details, title, year, kind: kind || match?.kind,
            tmdb_id: details.tmdb_id ?? match?.id, poster: details.poster || match?.poster,
            backdrop: details.backdrop || match?.backdrop};
        const posterUrl = identity.poster;
        if (identity.backdrop) results.style.setProperty("--release-backdrop", `url(${JSON.stringify(identity.backdrop)})`);
        else results.style.removeProperty("--release-backdrop");
        poster.dataset.initial = [...title][0]?.toUpperCase() ?? "";
        poster.style.setProperty("--art-hue", titleHue(title));
        if (posterUrl !== usedPoster) {
            usedPoster = posterUrl;
            chainImages(poster.firstElementChild, posterUrl ? [posterUrl] : []);
        }
    }

    function compare(a, b) {
        return Number(a.unavailable) - Number(b.unavailable) ||
            Number(a.height > screen.height) - Number(b.height > screen.height) ||
            Number(a.upscaled) - Number(b.upscaled) ||
            tierOrder.get(a.tier) - tierOrder.get(b.tier) ||
            (a.size || Infinity) - (b.size || Infinity) || a.seconds - b.seconds ||
            (a.orderKey < b.orderKey ? -1 : Number(a.orderKey > b.orderKey));
    }

    const {loadRowArtwork, renderRow} = createReleaseRows({panel, list, signal, canDownload, download, icon, chainImages,
        palette, downloadProgress, watchLink, sourceIcon, searchTitle, titleHue, matchTitle, sharesPoster,
        getIdentity: () => identity, getDetails: () => details});

    async function load() {
        if (busy || panel.querySelector("dialog[open]") || rows.some(row => row.pending)) return true;
        busy = true;
        let reply;
        try { reply = await search(); }
        catch { reply = { error: t("Release search is unavailable. Try again.") }; }
        if (signal.aborted || !panel.isConnected) return false;
        if (reply?.error || !Array.isArray(reply?.results)) {
            busy = false;
            panel.hidden = false;
            outage.show();
            return true;
        }
        try {
            const visible = await applyResults(reply.results, false, signal, reply.title_details);
            if (!signal.aborted && panel.isConnected && Number.isInteger(reply.slow_sources) && reply.slow_sources > 0)
                onSlowSources?.(reply.slow_sources);
            return visible;
        } finally { busy = false; }
    }
    async function applyResults(incoming, append, requestSignal, titleDetails) {
        if (!append) {
            details = titleDetails || {};
            updateIdentity();
        }
        const hasSeriesRange = incoming.some(item => {
            if (item?.site || typeof item?.title !== "string") return false;
            const span = releaseSeasons(item.title.replaceAll("_", " "));
            return span && span[0] !== span[1];
        });
        const seasons = hasSeriesRange && identity.kind !== "movie" ? await seriesSeasons(identity).catch(() => []) : [];
        if (requestSignal.aborted || signal.aborted || !panel.isConnected) return false;
        if (!append && (panel.querySelector("dialog[open]") || rows.some(row => row.pending))) return true;
        const previousRows = new Map(rows.map(row => [row.orderKey, row]));
        const distinct = new Map();
        for (const item of incoming) {
            if (typeof item?.title !== "string") continue;
            const title = cleanResultTitle(item.title);
            if (!title) continue;
            const youtube = item.site === "YouTube";
            const episodes = item.site === "Videa" && Array.isArray(item.episodes) && item.episodes.length ? item.episodes : null;
            const tags = title.replaceAll("_", " ");
            const height = number(item.height) || resolution(tags), size = number(item.size);
            const name = youtube ? title : episodes ? `${title}, Season ${item.number}` : displayTitle(title);
            const artTitle = titleParts(episodes ? title : name);
            const artKey = searchTitle(artTitle.title);
            const kind = episodes ? `${episodes.length} ${episodes.length === 1 ? "episode" : "episodes"}`
                : youtube || details.kind === "movie" ? "" : releaseKind(tags, sharesPoster({artKey, artTitle}) ? seasons : []);
            const isSeriesPack = details.kind === "tv" && kind === "Complete series";
            const length = isSeriesPack ? details.series_minutes || (details.season == null ? details.runtime_minutes : null)
                : details.runtime_minutes;
            const lengthEstimated = isSeriesPack ? details.series_estimated ?? details.runtime_estimated : details.runtime_estimated;
            const oneEpisode = Boolean(kind) && !episodes && Boolean(releaseEpisodes(tags));
            const comparisonLength = oneEpisode && details.episode_count > 0 ? length / details.episode_count : length;
            const mismatch = !lengthEstimated && !oneEpisode && height === 1080 && comparisonLength > 0
                && size > 0 && size / comparisonLength < 3e6;
            const named = (episodes || [item]).map(video => releaseLanguages(video?.title));
            const inEvery = part => named[0][part].filter(language => named.every(one => one[part].includes(language)));
            const audio = inEvery("audio");
            const languages = {audio, subtitles: inEvery("subtitles"), hasSubtitles: named.every(one => one.hasSubtitles)};
            const quality = releaseQuality(youtube || episodes ? "" : tags, height, size, comparisonLength);
            const tier = ["4k-remux", "poor", "tv"].includes(quality.tier) ? quality.tier : videoQualityTier(height);
            const source = quality.tier === "poor" || youtube ? "" : quality.source || (item.site ? t("Web") : "");
            const picture = episodes && height > 0 && item.max_height > height ? `${height}p–${item.max_height}p`
                : quality.tier === "poor" ? quality.label : quality.picture ? quality.picture
                : quality.tier === "tv" ? "SD" : quality.tier === "estimated" ? quality.label : t("Unknown quality");
            const sound = releaseSound(title);
            const seeders = number(item.seeders);
            const indexer = !item.site && typeof item.source === "string" ? item.source.trim() : "";
            const row = { title, fileName: item.title, name, artTitle, artKey,
                season: item.number, seasons: kind ? releaseSeasons(tags) : null,
                height: episodes ? number(item.max_height) || height : height, size, mismatch, kind, audio, languages, episodes, quality,
                minutes: comparisonLength > 0 ? comparisonLength : 0,
                upscaled: quality.upscaled,
                tier, picture, source, indexer, sound, video: youtube ? item : null,
                seconds: downloadSeconds(size, seeders), unavailable: !item.site && seeders === 0,
                seeders, guid: item.guid, indexerId: item.indexerId, site: item.site, url: item.url,
                recommended: typeof item.recommended === "string" ? item.recommended : "" };
            const key = row.site ? `${row.site}\n${row.url}` : `${row.title.toLowerCase().replace(/[^a-z0-9]+/g, "")}\n${row.size ?? 0}`;
            if (append && previousRows.has(key)) continue;
            row.orderKey = key;
            row.sent = previousRows.get(key)?.sent;
            const previous = distinct.get(key);
            const preferReference = canDownload && previous && Boolean(row.guid) !== Boolean(previous.guid);
            if (!previous || (preferReference ? row.guid : (row.seeders ?? -1) > (previous.seeders ?? -1)))
                distinct.set(key, row);
        }
        const added = [...distinct.values()].sort(compare);
        const start = append ? rows.length : 0;
        if (append && !added.length) return false;
        added.forEach((row, index) => { row.seq = start + index; });
        rows = append ? [...rows, ...added] : added;
        if (!append) {
            if (!rows.length && results.contains(document.activeElement)) searchButton.focus({preventScroll: true});
            else if (list.contains(document.activeElement)) heading.focus({preventScroll: true});
        }
        results.hidden = !rows.length;
        panel.hidden = results.hidden && outage.card.hidden;
        filters.updateCounts(rows);
        const nodes = added.map((row, index) => renderRow(row, start + index));
        if (append) list.append(...nodes);
        else list.replaceChildren(...nodes);
        if (!append) filters.resetPicks(rows);
        applyPicks();
        filterRows(append ? added.length : 0);
        onResults(details, !results.hidden, append);
        requestAnimationFrame(() => {
            if (!signal.aborted && panel.isConnected) loadRowArtwork(rows);
        });
        outage.clear();
        panel.hidden = results.hidden;
        return !panel.hidden;
    }
    function setMatches(list) {
        matches = Array.isArray(list) ? list : [];
        if (!results.hidden) {
            updateIdentity();
            for (const row of rows) if (row.site !== "YouTube" && sharesPoster(row)) row.setArtwork(identity);
        }
    }
    function updateProgress() {
        for (const row of rows) row.updateProgress();
    }
    return {element: panel, load, append: (incoming, requestSignal) => applyResults(incoming, true, requestSignal), setMatches, updateProgress};
}

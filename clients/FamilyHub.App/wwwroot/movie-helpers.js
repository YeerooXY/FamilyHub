import { text as t } from "./strings.js";
import { el, icon, starPath } from "./movie-dom.js";
import { appendSoundChip, formatMinutes, librarySound, nominalHeight, ratingBadge, videoQualityTier } from "./movie-releases.js";

/** What the server needs to search every known name of a catalogue title, or null when the title has no TMDB id. */
export function titleIdentity(item) {
    const id = Number(item?.ProviderIds?.Tmdb ?? item?.ProviderIds?.TMDb);
    return Number.isInteger(id) && id > 0 ? {kind: item.Type === "Series" ? "tv" : "movie", tmdb_id: id, title: item.Name,
        year: item.ProductionYear, poster: item.TmdbPoster, backdrop: item.TmdbBackdrop} : null;
}

export function searchTitle(text) {
    return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export const libraryId = id => /^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(id ?? "");
export const tmdbIdOf = item => String(item?.ProviderIds?.Tmdb ?? item?.ProviderIds?.TMDb ?? "");
export const personKeyOf = person => person?.Id || (tmdbIdOf(person) ? "tmdb-" + tmdbIdOf(person) : searchTitle(person?.Name ?? ""));

// Try each artwork URL in turn; leave the element empty when none loads.
export function chainImages(img, urls, onExhausted) {
    const next = urls[Symbol.iterator]();
    const advance = () => {
        const image = next.next();
        if (image.done) {
            img.removeAttribute("src");
            img.onerror = null;
            onExhausted?.();
        } else img.src = image.value;
    };
    img.onerror = advance;
    advance();
}

export const playPath = "M7 4.5v15l12-7.5z";
export const searchPath = "M21 21l-4.3-4.3M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z";
export const detailsPath = "M12 16v-4m0-4h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z";
export const removePath = "m9 9 6 6m0-6-6 6M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z";
export const heartPath = "M20.8 5.6a4.8 4.8 0 0 0-6.8 0l-2 2-2-2a4.8 4.8 0 0 0-6.8 6.8L12 21l8.8-8.6a4.8 4.8 0 0 0 0-6.8Z";
export const downloadPath = "M12 3v12m-5-5 5 5 5-5M5 20h14";

export const quietMotion = () => document.body.dataset.effects === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches;

export function createBackdropPalette() {
    const backdropPalettes = new Map();
    return function backdropPalette(src) {
        if (!src) return Promise.resolve(null);
        if (!backdropPalettes.has(src)) backdropPalettes.set(src, new Promise(resolve => {
            const image = new Image();
            image.crossOrigin = "anonymous";
            image.referrerPolicy = "no-referrer";
            image.onerror = () => resolve(null);
            image.onload = () => {
                try {
                    const canvas = el("canvas");
                    canvas.width = canvas.height = 24;
                    const context = canvas.getContext("2d");
                    context.drawImage(image, 0, 0, 24, 24);
                    const {data} = context.getImageData(0, 0, 24, 24);
                    const colors = [[0, 0, 0, 0], [0, 0, 0, 0]];
                    for (let i = 0; i < data.length; i += 4) {
                        const [r, g, b] = data.subarray(i, i + 3);
                        const weight = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
                        const color = colors[Number(r > b)];
                        color[0] += r * weight;
                        color[1] += g * weight;
                        color[2] += b * weight;
                        color[3] += weight;
                    }
                    resolve(colors.map(([r, g, b, weight], index) => weight > 0
                        ? `rgb(${Math.round(r / weight)}, ${Math.round(g / weight)}, ${Math.round(b / weight)})`
                        : ["#8a63ff", "#b767b9"][index]));
                } catch { resolve(null); }
            };
            image.src = src;
        }));
        return backdropPalettes.get(src);
    };
}

export const isShortMovie = ticks => ticks > 0 && ticks < 120 * 1e7;
export const savedPosition = (item, fresh) => ((fresh?.UserData ?? item.UserData)?.PlaybackPositionTicks ?? 0) / 1e7;

export function progressOf(item) {
    if (isShortMovie(item.RunTimeTicks)) return 0;
    const data = item.UserData;
    if (data?.PlayedPercentage > 0) return Math.round(data.PlayedPercentage);
    return item.RunTimeTicks > 0 && data?.PlaybackPositionTicks > 0
        ? Math.round(data.PlaybackPositionTicks / item.RunTimeTicks * 100) : 0;
}

export function hasResumePosition(item) {
    return item && !isShortMovie(item.RunTimeTicks) && !item.UserData?.Played &&
        (item.UserData?.PlaybackPositionTicks > 0 || progressOf(item) > 0);
}

// A title without artwork gets its own colour from its name, so a row of unposted titles stays tellable apart.
export function titleHue(text) {
    let h = 7;
    for (const ch of text) h = (h * 31 + ch.codePointAt(0)) % 360;
    return String(h);
}

export const plural = (count, unit) => t(count === 1 ? "{0} " + unit : "{0} " + unit + "s", count);
export const tmdbAttribution = t("This product uses the TMDB API but is not endorsed or certified by TMDB.");
export const chip = text => {
    const node = el("span", text);
    node.className = "movie-chip";
    return node;
};
export const titleKey = item => item.SeriesId || item.Id;
export const playedAt = item => Date.parse(item.UserData?.LastPlayedDate) || 0;

export function seriesCardItem(item) {
    if (!item.SeriesId) return item;
    return { ...item, Id: item.SeriesId, Name: item.SeriesName || item.Name, Type: "Series", SeriesName: undefined,
        ProviderIds: undefined, MediaStreams: undefined, MediaSources: undefined, LocalTrailerCount: undefined,
        ImageTags: { Primary: item.SeriesPrimaryImageTag, Thumb: item.SeriesThumbImageTag },
        BackdropImageTags: undefined, ParentThumbItemId: undefined, ParentPrimaryImageItemId: undefined };
}

// A TMDB title that opens a detail page with release options for profiles with access.
export function lookupTitle(match, type) {
    return {Name: match.title, Id: "tmdb-" + match.id, Type: type, ProductionYear: Number(match.year) || undefined,
        ProviderIds: {Tmdb: String(match.id)}, TmdbPoster: match.poster, TmdbBackdrop: match.backdrop, FamilyHubLookup: true};
}

export const newTitle = item => {
    const age = Date.now() - Date.parse(item.DateCreated);
    return age >= 0 && age < 14 * 86400000;
};

export const streamsOf = item => (item.MediaStreams?.length ? item.MediaStreams : item.MediaSources?.[0]?.MediaStreams) ?? [];
export const videoOf = item => streamsOf(item).find(stream => stream.Type === "Video");

export function libraryQuality(item) {
    const video = videoOf(item);
    const height = nominalHeight(video?.Width, video?.Height);
    if (!(height > 0)) return null;
    const range = video.VideoRangeType ?? video.VideoRange ?? "";
    const detail = height < 2160 ? "" : /dovi|dolby.?vision/i.test(range) ? "Dolby Vision" :
        /hdr|hlg/i.test(range) ? "HDR" : /\bremux\b/i.test(video.DisplayTitle ?? "") ? t("Remux") : "";
    const badge = chip([height >= 4320 ? "8K" : height >= 2160 ? "4K" : height + "p", detail].filter(Boolean).join(" "));
    badge.classList.add("movie-release-quality");
    badge.dataset.level = videoQualityTier(height, detail);
    return badge;
}

export function titleFacts(item, rating) {
    const runtime = formatMinutes(item.RunTimeTicks / 6e8);
    const facts = document.createDocumentFragment();
    facts.append(...[item.ProductionYear && el("span", item.ProductionYear), rating, runtime && el("span", runtime),
        libraryQuality(item)].filter(Boolean));
    appendSoundChip(facts, librarySound(streamsOf(item)), icon);
    return facts;
}

// Single-colour marks on the 24 px grid, drawn for this app; no logo files.
export const ratingIcons = {
    imdb: starPath,
    tomatoes: "M12 9c-4.4 0-8 2.7-8 6.5S7.6 21 12 21s8-1.7 8-5.5S16.4 9 12 9ZM12 9V4M8.5 6l3.5 2 3.5-2",
    metacritic: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM7.5 16V8l4.5 5 4.5-5v8",
    family: heartPath
};

export function renderTitleFacts(item, facts) {
    facts.replaceChildren(titleFacts(item, ratingBadge(item.OfficialRating)));
    const genres = (item.Genres ?? []).slice(0, 3);
    if (item.Type === "Series" && genres.length) facts.append(el("span", genres.join(", ")));
    // The scores wrap as one group, so a narrow page never leaves the last one alone on a line.
    const ratings = el("span");
    ratings.className = "movie-title-ratings";
    for (const rating of item.MovieRatings ?? []) {
        const path = ratingIcons[rating.source];
        if (!path) continue;
        const badge = chip(rating.value);
        badge.classList.add("movie-rating-chip", "movie-rating-" + rating.source);
        badge.setAttribute("role", "img");
        badge.setAttribute("aria-label", rating.source === "family" ? t("The family gave it {0} of 5 hearts", rating.value) : `${rating.name} ${rating.value}`);
        badge.prepend(icon(path));
        ratings.append(badge);
    }
    if (ratings.childElementCount) facts.append(ratings);
}

export async function preloadDetailImages(section, signal) {
    if (signal.aborted) return;
    await Promise.all([...section.querySelectorAll("img[src]")].map(img => {
        img.loading = "eager";
        if (img.complete && img.naturalWidth) return img.decode?.().catch(() => {});
        return new Promise(resolve => {
            img.addEventListener("load", () => Promise.resolve(img.decode?.()).catch(() => {}).then(resolve), {once: true, signal});
            const check = () => { if (!img.getAttribute("src") || img.complete) resolve(); };
            img.addEventListener("error", () => queueMicrotask(check), {signal});
            check();
            signal.addEventListener("abort", resolve, {once: true});
        });
    }));
}

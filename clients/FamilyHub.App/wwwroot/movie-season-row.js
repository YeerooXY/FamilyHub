import { text as t } from "./strings.js";
import { button, el, icon } from "./movie-dom.js";
import { formatMinutes } from "./movie-releases.js";
import { readMoviePreferences } from "./movie-preferences.js";
import { chainImages, isShortMovie, libraryQuality, progressOf, searchTitle, titleIdentity } from "./movie-helpers.js";
import { downloadPercent, downloadRemaining, jobIncludesSeason } from "./movie-downloads-data.js";

export function createSeasonRow(ctx) {
    const { session, preferenceViewer, url } = ctx;

    // Keep season download status on the pill and update the affected episode rows.
    function updateSeasonState(row, job, pill) {
        const number = Number(row.dataset.season), key = row.dataset.seriesKey;
        const found = ctx.seasonDownload(key, number, job);
        const hasEpisodes = Boolean(row.querySelector("[data-episode-state=ready], [data-episode-state=watched]"));
        const find = row.querySelector(".movie-season-header > button:not(.movie-hero-play)");
        const importing = !hasEpisodes && job && jobIncludesSeason(job, number) && downloadPercent(ctx.queueEntry(job)) === 100;
        let state;
        if (found) {
            const percent = downloadPercent(found);
            const remaining = downloadRemaining(found);
            const eta = remaining ? `, ${remaining}` : "";
            state = t("Downloading {0}%{1}", percent, eta);
        } else if (importing) state = t("Waiting for the library");
        if (pill) {
            if (state) pill.setAttribute("aria-description", state);
            else pill.removeAttribute("aria-description");
        }
        if (find) {
            if ((found || importing) && find === document.activeElement) pill?.focus({preventScroll: true});
            find.hidden = Boolean(found || importing);
        }
        for (const marker of row.querySelectorAll(".movie-episode-marker")) {
            const entry = marker.closest("li");
            const target = job?.episode;
            const downloading = found && (!target || Number(entry.dataset.episode) === target);
            const text = downloading ? t("Downloading") : t("Not in library");
            if (marker.textContent !== text) marker.textContent = text;
            if (job) entry.dataset.episodeState = downloading ? "downloading" : "missing";
        }
    }

    function seasonRow(item, number, {episodes, total}, libraryKnown, catalogueEpisodes, job, pill, signal) {
        const row = el("section"), header = el("div"), items = el("ol");
        row.className = "movie-season";
        row.dataset.season = number;
        row.dataset.seriesKey = searchTitle(item.Name);
        row.dataset.itemId = item.Id;
        header.className = "movie-season-header";
        row.append(header, items);
        if (!episodes.length && libraryKnown) {
            header.append(button(t("Find season ") + number, () => {
                const suffix = " S" + String(number).padStart(2, "0");
                ctx.query.value = item.Name.slice(0, ctx.query.maxLength - suffix.length).trimEnd() + suffix;
                ctx.startSearch(true, false, titleIdentity(item));
            }));
        }
        const catalogue = new Map((catalogueEpisodes ?? []).map(episode => [episode.number, episode]));
        const rows = episodes.map(episode => {
            const index = episode.IndexNumber;
            const details = catalogue.get(index);
            if (index != null) catalogue.delete(index);
            return {index, episode, details};
        });
        for (const [index, details] of catalogue) rows.push({index, details});
        if (job && !catalogueEpisodes && total > 0) {
            for (let index = 1; index <= Math.min(total, 100); index++)
                if (!rows.some(row => row.index === index)) rows.push({index});
        }
        rows.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
        const showRatings = readMoviePreferences(preferenceViewer).ratings !== false;
        const ratingEntries = new Map();
        const addRating = target => {
            const {episode, showScore} = ratingEntries.get(target);
            ratingEntries.delete(target);
            void ctx.loadRatings(episode, signal).then(found => {
                if (found && target.isConnected && !signal.aborted) {
                    const rating = episode.MovieRatings[0];
                    showScore(rating.name, rating.value);
                }
            });
        };
        const ratingObserver = showRatings && globalThis.IntersectionObserver ? new IntersectionObserver(entries => {
            for (const entry of entries) if (entry.isIntersecting && ratingEntries.has(entry.target)) {
                ratingObserver.unobserve(entry.target);
                addRating(entry.target);
            }
        }) : null;
        if (ratingObserver) {
            row.stopRatings = () => {
                ratingObserver.disconnect();
                ratingEntries.clear();
                signal.removeEventListener("abort", row.stopRatings);
            };
            signal.addEventListener("abort", row.stopRatings, {once: true});
        }
        for (const {index, episode, details} of rows) {
            const entry = el("li"), frame = el("span"), content = el("span");
            const action = episode ? button("", () => ctx.play(episode, action, {askResume: true})) : el("div");
            action.className = "movie-episode-body";
            entry.dataset.episode = index ?? "";
            if (episode) entry.dataset.episodeState = episode.UserData?.Played && !isShortMovie(episode.RunTimeTicks) ? "watched" : "ready";
            frame.className = "movie-episode-still";
            frame.setAttribute("aria-hidden", "true");
            if (ctx.movieUi.spoilerBlur && entry.dataset.episodeState !== "watched" && !(episode && progressOf(episode) > 0)) frame.dataset.spoiler = "";
            const image = el("img"), tag = episode?.ImageTags?.Primary ?? episode?.ImageTags?.Thumb;
            const localStill = tag && url(`Items/${encodeURIComponent(episode.Id)}/Images/${episode.ImageTags.Primary ? "Primary" : "Thumb"}`,
                {tag, maxWidth: 400}).href;
            image.alt = "";
            image.loading = "lazy";
            image.decoding = "async";
            chainImages(image, [localStill, details?.still].filter(Boolean));
            frame.append(image);
            const name = [details?.name, episode?.Name].find(value => value?.trim() && !/^(?:\d+\.\s*)?episode\s*\d*$/i.test(value.trim())) ??
                (index == null ? t("Episode") : t("Episode {0}", index));
            content.className = "movie-episode-text";
            const title = el("strong");
            if (index != null && name !== `Episode ${index}`) {
                const prefix = el("span", index + ". ");
                prefix.className = "movie-episode-number";
                title.append(prefix);
            }
            title.append(name);
            const runtime = formatMinutes(episode?.RunTimeTicks / 6e8 || details?.runtime);
            const quality = episode && libraryQuality(episode);
            const facts = el("span");
            facts.className = "movie-episode-facts";
            facts.append(title);
            if (runtime) facts.append(el("span", runtime));
            const ratingChip = showRatings ? el("span") : null;
            if (ratingChip) {
                const showScore = (source, value) => {
                    ratingChip.hidden = !value;
                    ratingChip.textContent = value ? `${source} ${value}` : "";
                };
                ratingChip.className = "movie-episode-rating";
                const rating = episode?.MovieRatings?.[0];
                showScore(rating?.name ?? "TMDB", rating?.value ?? (details?.rating > 0 ? details.rating.toFixed(1) : ""));
                facts.append(ratingChip);
                if (episode && !episode.MovieRatings && /^tt\d{1,10}$/.test(episode.ProviderIds?.Imdb ?? episode.ProviderIds?.IMDb ?? "")) {
                    ratingEntries.set(action, {episode, showScore});
                    if (ratingObserver) ratingObserver.observe(action);
                    else queueMicrotask(() => addRating(action));
                }
            }
            content.append(facts);
            const overview = episode?.Overview?.trim() || details?.overview?.trim();
            const description = overview && el("span", overview);
            if (description) {
                description.className = "movie-episode-overview";
                content.append(description);
            }
            action.append(frame, content);
            if (quality) action.append(quality);
            if (episode) {
                action.dataset.episodeId = episode.Id;
                const played = entry.dataset.episodeState === "watched", percent = played ? 100 : Math.max(0, Math.min(100, progressOf(episode)));
                const progress = el("progress");
                progress.max = 100;
                progress.value = percent;
                progress.setAttribute("aria-hidden", "true");
                content.append(progress);
                action.setAttribute("aria-label", percent > 0 ? `${name}, ${played ? "watched" : percent + "% watched"}` : title.textContent);
                const descriptions = [description, quality, ratingChip].filter(Boolean);
                if (descriptions.length) action.setAttribute("aria-describedby", descriptions.map(node => {
                    node.id = `movie-episode-description-${ctx.nextDetailNumber()}`;
                    return node.id;
                }).join(" "));
            } else if (libraryKnown) {
                const marker = el("span", t("Not in library"));
                marker.className = "movie-episode-marker";
                content.append(marker);
            }
            if (job) {
                const indicator = el("span");
                indicator.className = "movie-episode-download-icon";
                indicator.setAttribute("aria-hidden", "true");
                if (episode) indicator.append(icon("m5 12 4 4L19 6"));
                action.append(indicator);
            }
            entry.append(action);
            if (episode && session.audio_tracks_enabled) entry.append(ctx.audioJobSlot(episode));
            items.append(entry);
        }
        updateSeasonState(row, job, pill);
        return row;
    }

    return Object.assign(ctx, { seasonRow, updateSeasonState });
}

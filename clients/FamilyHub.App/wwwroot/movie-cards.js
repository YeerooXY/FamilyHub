import { resultsPerRow } from "./movie-shelves.js";
import { text as t } from "./strings.js";
import { button, el, icon } from "./movie-dom.js";
import { readMoviePreferences } from "./movie-preferences.js";
import { chainImages, detailsPath, heartPath, lookupTitle, newTitle, progressOf, quietMotion, removePath,
    searchPath, searchTitle, seriesCardItem, titleHue, titleKey, tmdbAttribution, tmdbIdOf } from "./movie-helpers.js";

const previewArt = ["movie-art/movie.jpg", "movie-art/movie-alt.jpg", "movie-art/episode.jpg"];

export function createMovieCards(ctx) {
    const { life, preview, preferenceViewer, url, request } = ctx;

    function imageSource(id, type, tag, maxWidth) {
        if (preview) return previewArt[Number(tag.at(-1))];
        return url(`Items/${encodeURIComponent(id)}/Images/${type}`, {tag, maxWidth}).href;
    }

    function cardArtwork(item, preferLandscape = false) {
        const poster = el("img");
        poster.alt = "";
        poster.loading = "lazy";
        poster.decoding = "async";
        poster.referrerPolicy = "no-referrer";
        const series = [
            [item.SeriesId, "Thumb", item.SeriesThumbImageTag],
            [item.ParentThumbItemId, "Thumb", item.ParentThumbImageTag],
            [item.ParentBackdropItemId, "Backdrop", item.ParentBackdropImageTags?.[0]],
            [item.SeriesId, "Primary", item.SeriesPrimaryImageTag],
            [item.ParentPrimaryImageItemId, "Primary", item.ParentPrimaryImageTag]
        ];
        const primary = [item.Id, "Primary", item.ImageTags?.Primary];
        const landscape = [
            [item.Id, "Thumb", item.ImageTags?.Thumb],
            [item.Id, "Backdrop", item.BackdropImageTags?.[0]]
        ];
        const candidates = preferLandscape ? [...landscape, ...series, primary] : [primary, ...landscape, ...series];
        const images = new Set([item.TmdbPoster, ...candidates.filter(([id, , tag]) => id && tag).map(([id, type, tag]) =>
            imageSource(id, type, tag, 480))].filter(Boolean));
        chainImages(poster, [...images]);
        const artwork = el("span");
        artwork.className = "movie-art";
        artwork.setAttribute("aria-hidden", "true");
        artwork.style.setProperty("--art-hue", titleHue(item.SeriesName || item.Name));
        artwork.dataset.initial = [...(item.SeriesName || item.Name).trim()][0]?.toUpperCase() ?? "";
        artwork.append(poster);
        return artwork;
    }

    function backdropSources(item) {
        return [[item.Id, "Backdrop", item.BackdropImageTags?.[0]],
            [item.ParentBackdropItemId, "Backdrop", item.ParentBackdropImageTags?.[0]],
            [item.Id, "Thumb", item.ImageTags?.Thumb],
            [item.Id, "Primary", item.ImageTags?.Primary]].filter(([id, , tag]) => id && tag);
    }

    function movieBackdrop(item, onSettled) {
        const art = el("img");
        art.alt = "";
        art.decoding = "async";
        art.referrerPolicy = "no-referrer";
        art.className = "movie-hero-art";
        const style = readMoviePreferences(preferenceViewer).backgroundStyle;
        const width = innerWidth > 1920 ? 3840 : 1920;
        const remote = item.TmdbBackdrop?.replace(/^(https:\/\/image\.tmdb\.org\/t\/p\/)(?:w\d+|original)\//,
            (_, base) => base + (width > 1920 ? "original/" : innerWidth <= 780 ? "w780/" : "w1280/"));
        const sources = style === "preset" ? [] : [remote, ...backdropSources(item).filter(([, type]) => type === "Backdrop")
            .map(([id, type, tag]) => imageSource(id, type, tag, width))].filter(Boolean);
        const settle = () => {
            delete art.dataset.loading;
            onSettled?.();
        };
        if (sources.length) {
            art.dataset.loading = "";
            art.addEventListener("load", settle, {once: true});
        }
        chainImages(art, sources, settle);
        return art;
    }

    const removeContinueLabel = t("Remove from Continue watching");
    let closeContinueMenu;
    const removingContinue = new Set();

    async function dismissContinue(item, control, message, done) {
        const key = titleKey(item);
        if (removingContinue.has(key)) return;
        removingContinue.add(key);
        control.setAttribute("aria-disabled", "true");
        message.textContent = "";
        try {
            if (item.FamilyHubNextUp) {
                await request("Shows/NextUp", {}, {seriesId: item.SeriesId, episodeId: item.Id}, null);
            } else {
                await request(`UserItems/${encodeURIComponent(item.Id)}/HideFromResume`, {hide: true},
                    {positionTicks: item.UserData?.PlaybackPositionTicks ?? 0}, null);
            }
            if (!ctx.active) return;
            const {cards, items, heading} = ctx.resumeShelf;
            const tile = cards.get(key);
            ctx.resumeShelf.items = items.filter(entry => titleKey(entry) !== key);
            cards.delete(key);
            if (tile?.contains(document.activeElement)) {
                const visible = [...tile.parentElement.children].filter(node => !node.inert);
                const index = visible.indexOf(tile);
                const next = visible[index + 1] ?? visible[index - 1];
                if (next) tile.closest(".movie-shelf-lane").revealCard(next, true);
                (next?.querySelector(".movie-card") ?? heading).focus({preventScroll: true});
            }
            done?.(item);
            ctx.homeStatus.textContent = t("Removed {0} from Continue watching", item.SeriesName || item.Name);
            if (tile?.isConnected && !tile.closest("[hidden]") && !quietMotion() && tile.animate) {
                tile.inert = true;
                const width = tile.offsetWidth + "px";
                const collapse = tile.animate([{width, flexBasis: width, opacity: 1},
                    {width: 0, flexBasis: 0, opacity: 0}], {duration: 150, easing: "ease-out", fill: "forwards"});
                await collapse.finished.catch(() => {});
                collapse.cancel();
            }
            if (ctx.active) ctx.renderHome();
        } catch {
            if (ctx.active) message.textContent = t("Could not remove this title. Try again.");
        } finally {
            removingContinue.delete(key);
            control.removeAttribute("aria-disabled");
        }
    }

    document.addEventListener("pointerdown", event => closeContinueMenu?.(true, event.target), {signal: life.signal});
    window.addEventListener("resize", () => closeContinueMenu?.(true), {signal: life.signal});

    // The three-dots menu shared by Continue watching cards and the Home banner.
    function continueMenu(item, name, openInfo, beforeOpen) {
        const menu = el("div");
        menu.className = "movie-continue-menu";
        menu.setAttribute("role", "menu");
        menu.setAttribute("aria-label", t("Options for {0}", name));
        menu.hidden = true;
        const more = button("", () => {
            if (more.getAttribute("aria-disabled") === "true") return;
            if (!menu.hidden) return close(true);
            closeContinueMenu?.();
            beforeOpen?.();
            menu.hidden = false;
            menu.style.left = menu.style.top = "0px";
            const origin = menu.getBoundingClientRect();
            const bounds = more.getBoundingClientRect();
            const width = document.documentElement.clientWidth;
            const left = Math.max(8, Math.min(bounds.right - origin.width, width - origin.width - 8));
            const top = bounds.bottom + origin.height + 4 <= window.innerHeight
                ? bounds.bottom + 4 : Math.max(8, bounds.top - origin.height - 4);
            menu.style.left = left - origin.left + "px";
            menu.style.top = top - origin.top + "px";
            more.setAttribute("aria-expanded", "true");
            closeContinueMenu = close;
            remove.focus({preventScroll: true});
        });
        more.setAttribute("aria-label", t("More options for {0}", name));
        more.setAttribute("aria-haspopup", "menu");
        more.setAttribute("aria-expanded", "false");
        more.append(icon("M12 5h.01M12 12h.01M12 19h.01"));
        function close(restoreFocus = false, outside) {
            if (outside && (menu.contains(outside) || more.contains(outside))) return;
            closeContinueMenu = undefined;
            if (restoreFocus && menu.contains(document.activeElement)) {
                more.focus({preventScroll: true});
                if (outside) requestAnimationFrame(() => {
                    if (document.activeElement === document.body && more.isConnected && !more.closest("[hidden], [inert]"))
                        more.focus({preventScroll: true});
                });
            }
            menu.hidden = true;
            more.setAttribute("aria-expanded", "false");
        }
        const remove = button(removeContinueLabel, () => {
            close(true);
            void dismissContinue(item, more, ctx.continueError);
        });
        const info = button(t("More info"), () => {
            close(true);
            openInfo();
        });
        remove.prepend(icon(removePath));
        info.prepend(icon(detailsPath));
        for (const action of [remove, info]) {
            action.setAttribute("role", "menuitem");
            action.tabIndex = -1;
        }
        menu.append(remove, info);
        menu.addEventListener("keydown", event => {
            if (event.key === "Escape") close(true);
            else if (event.key === "ArrowUp" || event.key === "ArrowDown")
                (event.target === remove ? info : remove).focus({preventScroll: true});
            else return;
            event.preventDefault();
            event.stopPropagation();
        });
        menu.addEventListener("focusout", event => {
            if (!menu.hidden && !menu.contains(event.relatedTarget)) close();
        });
        return {more, menu};
    }

    function card(item, format, findRelease, pendingDownload) {
        const title = seriesCardItem(item);
        const continuing = format === "resume";
        const continuingEpisode = continuing && item.Type === "Episode";
        const display = continuingEpisode ? item : title;
        const name = continuingEpisode ? item.SeriesName || title.Name :
            format === "search" && title.FamilyHubLookup && title.ProductionYear
                ? `${display.Name} (${title.ProductionYear})` : display.Name;
        const episodeLabel = continuingEpisode ? [
            Number.isInteger(item.IndexNumber) && (Number.isInteger(item.ParentIndexNumber)
                ? `S${item.ParentIndexNumber} E${item.IndexNumber}` : t("Episode {0}", item.IndexNumber)),
            item.Name
        ].filter(Boolean).join(", ") : "";
        const b = button("", () => {
            if (pendingDownload) {
                if (b.getAttribute("aria-busy") === "true") return;
                b.focus({preventScroll: true});
                b.setAttribute("aria-busy", "true");
                void ctx.openDownloadedTitle(pendingDownload.job, b, life.signal)
                    .catch(() => { ctx.homeStatus.textContent = t("Could not open the download. Try again."); })
                    .finally(() => b.removeAttribute("aria-busy"));
            } else if (findRelease) findRelease();
            else if (continuing && !preview && !item.Demo && ctx.movieUi.resumePress !== "title") void ctx.play(item, b);
            else ctx.openSeries(title, b, item.ParentIndexNumber);
        });
        b.className = "movie-card";
        if (pendingDownload) b.dataset.pendingDownload = "";
        b.dataset.itemId = display.Id;
        b.dataset.titleKey = titleKey(item);
        if (title.ProductionYear) b.dataset.year = String(title.ProductionYear);
        const artwork = cardArtwork(display, ["resume", "recent", "related"].includes(format) && !(continuing && ctx.movieUi.resumeStyle === "poster"));
        // An episode the viewer has not seen would otherwise show its still.
        if (continuingEpisode && item.FamilyHubNextUp && ctx.movieUi.spoilerBlur) artwork.dataset.spoiler = "";
        const marked = ["related", "franchise"].includes(format);
        if (findRelease && format !== "search" && !title.FamilyHubOwned) {
            const action = el("span");
            action.className = "movie-card-find";
            action.append(icon(searchPath));
            artwork.append(action);
            b.setAttribute("aria-label", marked ? t("{0}, not in your library", name) : t("Find releases for {0}", name));
        } else if (marked) {
            const check = el("span");
            check.className = "movie-card-find movie-card-owned";
            check.append(icon("m5 12 4 4L19 6"));
            artwork.append(check);
            b.setAttribute("aria-label", t("{0}, in your library", name));
        }
        const progress = progressOf(item);
        const watched = continuing && (progress > 0 || item.UserData?.PlaybackPositionTicks > 0)
            ? Math.max(1, Math.min(99, progress)) : progress;
        if (watched > 0 && watched < 100) {
            const track = el("span"), fill = el("span");
            track.className = "movie-progress";
            track.setAttribute("aria-hidden", "true");
            fill.style.width = watched + "%";
            track.append(fill);
            artwork.append(track);
        }
        if (continuing) b.setAttribute("aria-label", [name, episodeLabel, watched > 0 && t("{0}% watched", watched)].filter(Boolean).join(", "));
        const caption = el("span"), titleText = el("span", name);
        caption.className = "movie-caption";
        titleText.className = "movie-card-name";
        caption.append(titleText);
        if (episodeLabel) caption.append(el("small", episodeLabel));
        if (format === "person" && title.ProductionYear) caption.append(el("small", String(title.ProductionYear)));
        if (format === "favorites") {
            const heart = el("span");
            heart.className = "movie-card-heart";
            heart.append(icon(heartPath));
            artwork.append(heart);
        }
        if (format === "recent" && newTitle(item)) {
            const badge = el("span", t("New"));
            badge.className = "movie-card-new";
            artwork.append(badge);
            b.setAttribute("aria-label", t("{0}, new", name));
        }
        b.append(artwork, caption);
        if (format === "collections") b.classList.add("movie-card-collection");
        if (!preview && !findRelease && format !== "related")
            ctx.attachCardDownload(b, artwork, title, continuingEpisode ? item : undefined, pendingDownload?.job);
        if (!continuing || preview || item.Demo) return b;
        const tile = el("div");
        tile.className = "movie-resume-card";
        const {more, menu} = continueMenu(item, name, () => ctx.openSeries(title, more, item.ParentIndexNumber),
            () => tile.closest(".movie-shelf-lane").revealCard(tile, true));
        more.className = "movie-continue-menu-button";
        more.dataset.itemId = title.Id;
        more.dataset.titleKey = titleKey(item);
        tile.append(b, more, menu);
        return tile;
    }

    function showMatchingTitles(list, signal, season, libraryItems) {
        const owned = libraryItems.map(seriesCardItem);
        const matches = list.filter(item => typeof item?.title === "string" && item.title.trim() &&
            ["movie", "tv"].includes(item.kind) && /^[1-9]\d{0,9}$/.test(item.id) && !owned.some(title => {
                if (title.Type !== (item.kind === "tv" ? "Series" : "Movie")) return false;
                const id = tmdbIdOf(title);
                return /^[1-9]\d{0,9}$/.test(id) ? id === String(item.id) :
                    (!title.ProductionYear || !item.year || String(title.ProductionYear) === String(item.year)) &&
                    searchTitle(title.Name) === searchTitle(item.title);
            }));
        if (!matches.length) return 0;
        const shelf = el("section");
        shelf.className = "movie-shelf";
        shelf.dataset.format = "search";
        shelf.dataset.movieMatches = "";
        shelf.append(el("h2", t("Titles")));
        ctx.results.prepend(shelf);
        for (let i = 0; i < matches.length; i += resultsPerRow) {
            const row = el("div");
            row.className = "movie-cards";
            const {lane, update} = ctx.shelfLane(row, t("matching titles, row {0}", i / resultsPerRow + 1), signal);
            shelf.append(lane);
            for (const match of matches.slice(i, i + resultsPerRow)) {
                const item = lookupTitle(match, match.kind === "tv" ? "Series" : "Movie");
                item.Id = `match-${match.kind}-${match.id}`;
                item.Overview = typeof match.overview === "string" ? match.overview : undefined;
                if (Number.isFinite(match.runtime) && match.runtime > 0) item.RunTimeTicks = match.runtime * 6e8;
                const pick = card(item, "search", () => ctx.openSeries(item, pick, match.kind === "tv" ? season : undefined));
                row.append(pick);
            }
            update();
        }
        if (matches.some(item => item.poster)) {
            const credit = el("p", t("Posters and details from TMDB. ") + tmdbAttribution);
            credit.className = "movie-source-note movie-matches-credit";
            shelf.append(credit);
        }
        return matches.length;
    }

    return Object.assign(ctx, {
        removeContinueLabel, imageSource, cardArtwork, backdropSources, movieBackdrop,
        dismissContinue, continueMenu, card, showMatchingTitles
    });
}

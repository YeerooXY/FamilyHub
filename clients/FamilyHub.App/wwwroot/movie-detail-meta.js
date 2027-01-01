import { fixed, text as t } from "./strings.js";
import { button, el, filmPlayPath, icon } from "./movie-dom.js";
import { clock } from "./movie-player-ui.js";
import { readMoviePreferences } from "./movie-preferences.js";
import { chainImages, downloadPath, hasResumePosition, libraryId, lookupTitle, personKeyOf,
    playPath, searchTitle, titleHue, tmdbIdOf } from "./movie-helpers.js";

export function createDetailMeta(ctx) {
    const { session, app, preview, preferenceViewer, status, relatedFailures,
        request, searchLibrary, withinMovieLoad, boundedCall, note, noteLookupFailure } = ctx;

    const trailers = new Map();
    function rememberTrailer(key, trailer) {
        if (trailers.size >= 80) trailers.delete(trailers.keys().next().value);
        trailers.set(key, trailer);
        return trailer;
    }
    async function localTrailerFor(item, signal) {
        if (!libraryId(item.Id) || item.LocalTrailerCount === 0) return null;
        const key = "local:" + item.Id;
        if (trailers.has(key)) return trailers.get(key);
        const rows = await searchLibrary(`Items/${item.Id}/LocalTrailers`, {}, undefined, signal);
        if (!Array.isArray(rows)) throw new TypeError("Invalid trailer list");
        const local = rows.find(row => libraryId(row.Id) && !row.IsMissing && row.LocationType !== "Virtual");
        return rememberTrailer(key, local ? {...local, Type: "Trailer", Name: item.Name + " trailer"} : null);
    }
    async function trailerFor(item, signal) {
        if (preview || !item || signal.aborted) return null;
        let id = tmdbIdOf(item);
        const kind = item.Type === "Series" ? "tv" : "movie";
        const key = [item.Id, kind, id].join(":");
        if (trailers.has(key)) return trailers.get(key);
        let localFailure;
        try {
            const local = await localTrailerFor(item, signal);
            if (local) return {local};
        } catch (error) {
            if (signal.aborted) return null;
            noteLookupFailure("trailer-unavailable", error);
            localFailure = error;
        }
        if (!id && libraryId(item.Id)) {
            try {
                const detail = await searchLibrary(`Items/${item.Id}`, {userId: session.user}, undefined, signal);
                id = tmdbIdOf(detail);
            } catch (error) {
                if (signal.aborted) return null;
                localFailure ??= error;
            }
        }
        if (!/^[1-9]\d{0,9}$/.test(id)) {
            if (localFailure) throw localFailure;
            return null;
        }
        const reply = await boundedCall(signal, "MovieTrailer", kind, id);
        if (!reply || reply.youtube !== null && !/^[A-Za-z0-9_-]{11}$/.test(reply.youtube ?? ""))
            throw new TypeError("Invalid trailer");
        const trailer = reply.youtube ? {youtube: reply.youtube} : null;
        if (!trailer && localFailure) throw localFailure;
        return rememberTrailer(key, trailer);
    }
    function youtubeWatch(watchUrl, label = t("Watch on YouTube")) {
        const link = el("a", t(label));
        link.className = "movie-source-action";
        link.append(icon(label === "Trailer" ?
            filmPlayPath :
            "M13 5h6v6m0-6-9 9m6-1v5H6V8h5"));
        if (typeof watchUrl !== "string" || !/^https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}$/.test(watchUrl)) return link;
        link.href = watchUrl;
        link.rel = "noopener noreferrer";
        link.target = "_blank";
        link.onclick = event => {
            event.preventDefault();
            link.focus();
            Promise.resolve(app.invokeMethodAsync("MovieOpenLink", watchUrl))
                .catch(() => window.open(watchUrl, "_blank", "noopener,noreferrer"));
        };
        return link;
    }

    function playAction(item, titlePage = false, hero = false) {
        let start, direct;
        const action = button("", () => {
            if (item && action.getAttribute("aria-disabled") !== "true")
                void ctx.play(item, action, start ? {position: 0} : {askResume: !direct});
        });
        const label = el("span"), where = el("small"), words = document.createTextNode("");
        where.className = "movie-continue-position";
        where.hidden = true;
        label.append(words, where);
        action.append(label);
        action.setMovie = (movie, continuing = false, fromStart = false) => {
            item = movie;
            start = fromStart;
            action.hidden = !item;
            const resume = !start && (continuing || hasResumePosition(item));
            // The hero and the title page's "Continue from …" button already say where playback resumes: no second question.
            direct = (hero || titlePage) && resume;
            // One line, like the big streaming apps: "Resume" or "Resume S1 E3". The bar and the time left sit below the
            // button; the clock position is only spoken.
            const text = resume ? t("Resume") : t("Play");
            if (words.data !== text) words.data = text;
            where.hidden = !titlePage || !resume;
            if (where.hidden) {
                action.removeAttribute("aria-label");
                return;
            }
            const episode = item.Type === "Episode" && Number.isInteger(item.ParentIndexNumber) && Number.isInteger(item.IndexNumber)
                ? t("S{0} E{1}", item.ParentIndexNumber, item.IndexNumber) : "";
            const ticks = item.UserData?.PlaybackPositionTicks ||
                (item.RunTimeTicks ?? 0) * (item.UserData?.PlayedPercentage ?? 0) / 100;
            const location = [episode, ticks > 0 && t("from {0}", clock(ticks / 1e7))].filter(Boolean).join(" ");
            if (where.textContent !== episode) where.textContent = episode;
            where.hidden = !episode;
            action.setAttribute("aria-label", location ? `${text} ${location}` : text);
        };
        action.setMovie(item);
        action.className = "movie-hero-play";
        // While a file downloads, the button shows how much has arrived in gigabytes; the fill behind it is the percentage.
        action.setDownload = (percent, movie, entry) => {
            const running = percent < 100;
            const wasRunning = action.hasAttribute("data-downloading");
            action.toggleAttribute("data-downloading", running);
            action.style.setProperty("--download-fill", percent + "%");
            if (running !== wasRunning) action.firstElementChild.replaceWith(icon(running ? downloadPath : playPath));
            if (running) {
                const total = Number(entry?.size) / 2 ** 30, done = Math.min(1, Math.max(0, Number(entry?.progress))) * total;
                const sized = total > 0 && Number.isFinite(done);
                const text = sized ? t("{0} / {1} GB", fixed(done, 1), fixed(total, 1)) : percent + "%";
                if (words.data !== text) words.data = text;
                where.hidden = true;
                action.setAttribute("aria-label", sized
                    ? t("Downloading, {0} of {1} GB", fixed(Math.floor(done), 0), fixed(total, 1))
                    : t("Downloading ") + Math.floor(percent / 10) * 10 + "%");
            } else {
                action.setMovie(movie || item);
            }
            if (running || !movie) action.setAttribute("aria-disabled", "true");
            else action.removeAttribute("aria-disabled");
        };
        return action;
    }

    // Scores are optional: a missing key, a switched-off preference or any failure leaves the page without chips.
    async function loadRatings(item, signal) {
        if (preview || signal.aborted || item.MovieRatings || readMoviePreferences(preferenceViewer).ratings === false) return false;
        const imdb = String(item.ProviderIds?.Imdb ?? item.ProviderIds?.IMDb ?? "");
        const tmdb = String(item.ProviderIds?.Tmdb ?? item.ProviderIds?.TMDb ?? "");
        const kind = item.Type === "Series" ? "tv" : item.Type === "Episode" ? "episode" : "movie";
        if (!/^tt\d{1,10}$/.test(imdb) && !(kind !== "episode" && /^[1-9]\d{0,9}$/.test(tmdb))) return false;
        const reply = await boundedCall(signal, "MovieRatings", kind, /^tt\d{1,10}$/.test(imdb) ? imdb : "", tmdb).catch(() => null);
        if (signal.aborted || !Array.isArray(reply?.ratings)) {
            if (kind === "episode" && !signal.aborted) note("episode-ratings-unavailable", "", {reason: "request_failed"});
            return false;
        }
        item.MovieRatings = reply.ratings;
        return reply.ratings.length > 0;
    }

    function setTitleLogo(item, heading, name = item.Name) {
        const tag = item.TmdbLogo ?? item.ImageTags?.Logo;
        if (heading.dataset.logo === (tag ?? "") && heading.textContent === name) return;
        heading.dataset.logo = tag ?? "";
        const text = el("span", name);
        heading.replaceChildren(text);
        if (!tag) return;
        const logo = el("img");
        logo.alt = "";
        logo.hidden = true;
        logo.className = "movie-hero-logo";
        logo.referrerPolicy = "no-referrer";
        logo.onload = () => { logo.hidden = false; text.classList.add("movie-visually-hidden"); };
        chainImages(logo, [item.TmdbLogo ?? ctx.imageSource(item.Id, "Logo", tag, 640)]);
        heading.append(logo);
    }

    /** A series lists an actor once for every voice. One entry per person, with the most frequent roles first. */
    function onePerPerson(people) {
        const entries = new Map();
        for (const person of people) {
            const key = person.Id ?? searchTitle(person.Name);
            entries.set(key, [...(entries.get(key) ?? []), person]);
        }
        return [...entries.values()].map(same => {
            if (same.length === 1) return same[0];
            const roles = new Map();
            for (const role of same.flatMap(person => (person.Role ?? "").split(" / "))) {
                const name = role.replace(/\s*\(voice\)/i, "").trim();
                if (name) roles.set(name, (roles.get(name) ?? 0) + 1);
            }
            return {...(same.find(person => person.PrimaryImageTag || person.TmdbPortrait) ?? same[0]),
                Role: [...roles].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name]) => name).join(", ")};
        });
    }

    function renderCast(item, target) {
        const isSeries = item.Type === "Series";
        const actors = onePerPerson((item.People ?? []).filter(person => person.Type === "Actor" && person.Name?.trim()));
        if (!isSeries) actors.length = Math.min(actors.length, 6);
        target.classList.toggle("movie-cast", Boolean(actors.length));
        if (!actors.length) {
            if (target.contains(document.activeElement)) target.closest(".movie-series").querySelector("h2").focus({preventScroll: true});
            target.replaceChildren();
            return;
        }
        const names = el("ul");
        names.setAttribute("role", "list");
        names.setAttribute("aria-label", t("Cast"));
        for (const actor of actors) {
            const row = el("li"), portrait = el("span");
            const person = {...actor, Type: "Person"};
            const action = preview ? el("div") : button("", () => ctx.openPerson(person, action));
            action.className = "movie-cast-action";
            if (action.tagName === "BUTTON") action.dataset.personId = personKeyOf(actor);
            portrait.className = "movie-cast-portrait";
            portrait.setAttribute("aria-hidden", "true");
            portrait.style.setProperty("--art-hue", titleHue(actor.Name));
            const initials = actor.Name.trim().split(/\s+/).slice(0, 2).map(word => [...word][0]).join("").toUpperCase();
            portrait.append(el("span", initials));
            if (actor.TmdbPortrait || actor.Id && actor.PrimaryImageTag) {
                const photo = el("img");
                photo.alt = "";
                photo.loading = "lazy";
                photo.referrerPolicy = "no-referrer";
                chainImages(photo, [actor.TmdbPortrait ?? ctx.imageSource(actor.Id, "Primary", actor.PrimaryImageTag, isSeries ? 320 : 200)]);
                portrait.append(photo);
            }
            action.append(portrait, el("strong", actor.Name));
            if (actor.Role) action.append(el("span", actor.Role));
            row.append(action);
            names.append(row);
        }
        const focusedActor = target.contains(document.activeElement)
            ? document.activeElement.querySelector("strong")?.textContent : undefined;
        target.append(names);
        if (focusedActor) {
            const replacement = [...names.children].find(actor => actor.querySelector("strong").textContent === focusedActor);
            ((replacement ?? names.firstElementChild).querySelector("button") ??
                target.closest(".movie-series").querySelector("h2")).focus({preventScroll: true});
        }
        if (target.firstElementChild !== names) target.firstElementChild.remove();
        // Every actor stays in the list: a series shows two rows that scroll to the right.
    }

    async function loadRelated(item, section, title, signal, viewSignal) {
        const id = String(item.ProviderIds?.Tmdb ?? item.ProviderIds?.TMDb ?? "");
        if (!/^[1-9]\d{0,9}$/.test(id) || signal.aborted) return;
        const kind = item.Type === "Series" ? "tv" : "movie";
        const reply = await boundedCall(signal, "MovieRelated", id, kind);
        if (!Array.isArray(reply?.matches)) {
            // Older servers only accept film recommendations.
            if (kind === "tv" && reply?.error === "Choose a film from the library.") return;
            throw Error("Invalid related titles");
        }
        const libraryMatches = Array.isArray(reply.library_matches) ? reply.library_matches : [];
        const matches = [...libraryMatches, ...reply.matches];
        if (!matches.length || signal.aborted) return;
        const owned = new Map(), matchedTitle = new Map();
        const index = movie => {
            if (movie.Type !== item.Type || movie.Id === item.Id || movie.IsMissing || movie.LocationType === "Virtual") return;
            const providerId = String(movie.ProviderIds?.Tmdb ?? movie.ProviderIds?.TMDb ?? "");
            if (providerId) owned.set(providerId, movie);
            else if (movie.ProductionYear)
                matchedTitle.set(searchTitle(movie.Name) + ":" + movie.ProductionYear, movie);
        };
        for (const shelf of ctx.browseShelves) shelf.items.forEach(index);
        if (!ctx.trackedDownloads.has(item.Id) && matches.some(match => !owned.has(String(match.id)))) {
            await withinMovieLoad(async bounded => {
                let startIndex = 0, page;
                do {
                    page = await request("Items", {userId: session.user, recursive: true, includeItemTypes: item.Type,
                        fields: "ProviderIds,MediaStreams", enableImages: true, enableImageTypes: "Primary,Thumb,Backdrop,Logo",
                        imageTypeLimit: 1, sortBy: "SortName", startIndex, limit: 100}, undefined, bounded);
                    if (!Array.isArray(page?.Items)) throw Error("Invalid library page");
                    page.Items.forEach(index);
                    startIndex += page.Items.length;
                } while (page.Items.length && startIndex < page.TotalRecordCount &&
                    matches.some(match => !owned.has(String(match.id))));
            }, signal);
        }
        if (signal.aborted) return;
        const rows = el("div");
        rows.className = "movie-cards";
        for (const match of matches) {
            const local = owned.get(String(match.id)) ?? matchedTitle.get(searchTitle(match.title) + ":" + match.year);
            if (!local && libraryMatches.includes(match)) continue;
            const target = local ? null : lookupTitle(match, item.Type);
            const pick = local ? ctx.card(local, "related") : ctx.card(target, "related", () => ctx.openSeries(target, pick));
            if (!local) chainImages(pick.querySelector("img"), [match.backdrop, match.poster].filter(Boolean));
            rows.append(pick);
        }
        if (!rows.childElementCount) return;
        const {lane, update} = ctx.shelfLane(rows, title, viewSignal, true);
        section.append(lane);
        section.hidden = false;
        update();
        return true;
    }

    function attachDetailTrailer({item, actions, heading, detailStatus, details, signal}) {
        let busy = false;
        const retry = button(t("Retry trailer lookup"), () => void loadTrailer());
        retry.hidden = true;
        actions.append(retry);
        async function loadTrailer() {
            if (signal.aborted || busy) return;
            busy = true;
            retry.setAttribute("aria-disabled", "true");
            try {
                const found = await trailerFor(item, signal);
                if (signal.aborted) return;
                const trailer = found?.local ? button(t("Trailer"), () => void ctx.play(found.local, trailer)) :
                    found?.youtube ? youtubeWatch("https://www.youtube.com/watch?v=" + found.youtube, "Trailer") : null;
                if (trailer) {
                    trailer.classList.add("movie-title-trailer");
                    if (found.local) trailer.prepend(icon(filmPlayPath));
                    else trailer.setAttribute("aria-label", t("Trailer on YouTube"));
                    retry.before(trailer);
                }
                if (detailStatus.textContent === t("Could not check for a trailer. Try again.")) detailStatus.textContent = "";
                if (document.activeElement === retry) (trailer ?? heading).focus({preventScroll: true});
                retry.remove();
            } catch (error) {
                if (signal.aborted) return;
                noteLookupFailure("trailer-unavailable", error);
                retry.hidden = false;
                detailStatus.textContent = t("Could not check for a trailer. Try again.");
            } finally {
                busy = false;
                retry.removeAttribute("aria-disabled");
            }
        }
        void Promise.resolve(details).catch(() => {}).then(loadTrailer);
    }

    function attachRelatedShelf({item, isSeries, section, episodesColumn, list, details, job,
        prepareSignal, signal, placeSections, observeEpisodeScroll, updateEpisodeScroll}) {
        const relatedFailure = relatedFailures[Number(isSeries)];
        const relatedTitle = t("More like this");
        const related = el("section"), relatedHeader = el("div"), relatedHeading = el("h2", relatedTitle);
        const action = button("", () => {
            action.focus({preventScroll: true});
            void retry();
        });
        action.className = "movie-title-retry";
        action.setAttribute("aria-label", relatedFailure + ". Retry");
        action.append(icon("M20 7v5h-5M4 17v-5h5m-5 0a8 8 0 0 1 14-5l2 5m0 0a8 8 0 0 1-14 5l-2-5"));
        action.hidden = related.hidden = true;
        related.className = "movie-shelf";
        related.dataset.format = "related";
        relatedHeader.className = "movie-related-header";
        relatedHeader.append(relatedHeading, action);
        related.append(relatedHeader);
        (episodesColumn ?? list).append(related);
        placeSections(related);
        observeEpisodeScroll?.(related);
        let loaded = false;
        action.addEventListener("blur", () => {
            if (!loaded) return;
            action.hidden = true;
            related.hidden = !related.querySelector(".movie-shelf-lane");
        });
        const retry = async (requestSignal = signal) => {
            if (loaded || action.getAttribute("aria-disabled") === "true") return;
            action.setAttribute("aria-disabled", "true");
            try {
                const found = await loadRelated(item, related, relatedTitle, requestSignal, signal);
                if (requestSignal.aborted) return;
                loaded = true;
                if (status.textContent === relatedFailure) status.textContent = "";
                action.hidden = document.activeElement !== action;
                related.hidden = !found && action.hidden;
            } catch {
                if (requestSignal.aborted) return;
                related.hidden = action.hidden = false;
                if (!section.hidden && status.textContent !== relatedFailure) status.textContent = relatedFailure;
            } finally {
                action.setAttribute("aria-disabled", String(loaded));
                updateEpisodeScroll?.();
            }
        };
        return job ? Promise.all([details, retry(prepareSignal)]) :
            details.then(() => !prepareSignal.aborted && retry(prepareSignal));
    }

    return Object.assign(ctx, {
        localTrailerFor, trailerFor, youtubeWatch, playAction, loadRatings, setTitleLogo,
        renderCast, loadRelated, attachDetailTrailer, attachRelatedShelf
    });
}

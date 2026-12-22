import { text as t } from "./strings.js";
import { button, el, icon } from "./movie-dom.js";
import { chainImages, libraryId, lookupTitle, searchTitle, tmdbIdOf } from "./movie-helpers.js";

export function createMoviePerson(ctx) {
    const { session, request, withinMovieLoad, boundedCall, noteLookupFailure } = ctx;

    function openPerson(actor, opener, fromHistory = false, keepFocus = false) {
        const parent = ctx.seriesView, fromResults = parent?.fromResults ?? ctx.browse.hidden;
        const controller = new AbortController(), signal = controller.signal;
        const section = el("section"), heading = el("h2", actor.Name), profile = el("aside"), body = el("div");
        const back = button("", () => ctx.closeSeries()), bio = el("p"), facts = el("dl");
        const message = el("p"), shelves = el("div");
        const retry = button(t("Retry person details"), () => void load());
        let biography = "", excerpt = "";
        const expand = button(t("Read full biography"), () => {
            const open = expand.getAttribute("aria-expanded") === "true";
            expand.setAttribute("aria-expanded", String(!open));
            expand.textContent = open ? t("Read full biography") : t("Show less biography");
            bio.textContent = open ? excerpt : biography;
            bio.classList.toggle("movie-person-bio-clipped", open);
        });
        heading.id = "movie-person-" + ctx.nextDetailNumber();
        heading.tabIndex = -1;
        section.setAttribute("aria-labelledby", heading.id);
        section.className = "movie-series movie-person-page";
        body.className = "movie-person-body";
        back.className = "movie-title-back";
        back.setAttribute("aria-label", t("Back from ") + actor.Name);
        back.append(icon("M19 12H5m7-7-7 7 7 7"));
        const portrait = ctx.cardArtwork({...actor, TmdbPoster: actor.TmdbPortrait, ImageTags: {Primary: actor.PrimaryImageTag}});
        profile.append(portrait, facts);
        bio.id = heading.id + "-bio";
        expand.setAttribute("aria-expanded", "false");
        expand.setAttribute("aria-controls", bio.id);
        bio.hidden = expand.hidden = retry.hidden = true;
        message.setAttribute("role", "status");
        body.append(heading, bio, expand, message, retry, shelves);
        section.append(back, profile, body);
        section.addEventListener("keydown", event => {
            if (event.key === "Escape") { event.stopPropagation(); ctx.closeSeries(); }
        });
        const view = {item: actor, section, opener, controller, fromResults, parent, scrollTop: ctx.scrollHost.scrollTop};
        ctx.seriesView = view;
        ctx.catalogue.append(section);
        if (!keepFocus) heading.focus({preventScroll: true});
        if (parent) parent.section.hidden = true;
        ctx.toolbar.hidden = ctx.browse.hidden = ctx.results.hidden = true;
        ctx.scrollHost.scrollTop = 0;
        ctx.setDownloadPanel(false);
        if (!fromHistory) ctx.publishNavigation("open");
        let busy = false, owned, person;
        async function load() {
            if (busy || signal.aborted) return;
            busy = true;
            retry.setAttribute("aria-disabled", "true");
            message.textContent = t("Loading credits…");
            await withinMovieLoad(async bounded => {
                const libraryCredits = async () => {
                    const items = [];
                    let page, startIndex = 0;
                    do {
                        page = await request("Items", {userId: session.user, includeItemTypes: "Movie,Series", recursive: true,
                            fields: "ProviderIds,MediaStreams", sortBy: "PremiereDate,SortName", sortOrder: "Descending",
                            ...(libraryId(actor.Id) ? {personIds: actor.Id} : {person: actor.Name}),
                            startIndex, limit: 100}, undefined, bounded);
                        if (!Array.isArray(page?.Items)) throw new TypeError("Invalid person credits");
                        items.push(...page.Items.filter(row => !row.IsMissing && row.LocationType !== "Virtual"));
                        startIndex += page.Items.length;
                    } while (page.Items.length && startIndex < page.TotalRecordCount);
                    return items;
                };
                const metadata = async () => {
                    let id = tmdbIdOf(actor);
                    if (!id && libraryId(actor.Id)) {
                        const detail = await request(`Items/${actor.Id}`, {userId: session.user}, undefined, bounded);
                        id = tmdbIdOf(detail);
                        if (!id && detail?.Overview) return {biography: detail.Overview, films: []};
                    }
                    if (!/^[1-9]\d{0,9}$/.test(id)) return {films: []};
                    const reply = await boundedCall(bounded, "MoviePerson", id);
                    if (!Array.isArray(reply?.films)) throw Error("Invalid person details");
                    return reply;
                };
                await Promise.all([
                    owned ? null : libraryCredits().then(rows => { owned = rows; }).catch(error => {
                        if (!signal.aborted) noteLookupFailure("person-unavailable", error);
                    }),
                    person ? null : metadata().then(detail => { person = detail; }).catch(error => {
                        if (!signal.aborted) noteLookupFailure("person-unavailable", error);
                    })
                ]);
            }, signal);
            if (signal.aborted) return;
            busy = false;
            retry.removeAttribute("aria-disabled");
            if (owned && person && document.activeElement === retry) heading.focus({preventScroll: true});
            retry.hidden = Boolean(owned && person);
            message.textContent = !owned ? t("Could not check your library. Try again.") :
                !person ? t("Could not load the biography and credits. Try again.") : "";
            if (person && !facts.childElementCount) {
                if (person.portrait) chainImages(portrait.querySelector("img"), [person.portrait, portrait.querySelector("img").src].filter(Boolean));
                for (const [label, value] of [[t("Born"), person.born], [t("Known for"), person.known_for]]) {
                    if (value) facts.append(el("dt", label), el("dd", value));
                }
                if (person.biography) {
                    biography = person.biography;
                    const shortened = biography.length > 250;
                    const wordEnd = biography.lastIndexOf(" ", 250);
                    excerpt = shortened ? biography.slice(0, wordEnd > 0 ? wordEnd : 250) + "…" : biography;
                    bio.textContent = excerpt;
                    bio.hidden = false;
                    expand.hidden = !shortened;
                    bio.classList.toggle("movie-person-bio-clipped", !expand.hidden);
                }
            }
            // Without the library the films still show, but which of them are already here is unknown.
            if (!owned) { renderMore(); return; }
            const unchecked = shelves.querySelector("[data-unchecked]");
            if (unchecked) {
                if (unchecked.contains(document.activeElement)) heading.focus({preventScroll: true});
                unchecked.remove();
            }
            if (shelves.childElementCount) { renderMore(); return; }
            const inLibrary = el("section"), rows = el("div");
            inLibrary.className = "movie-shelf";
            inLibrary.dataset.format = "person";
            inLibrary.append(el("h3", t("In your library")));
            rows.className = "movie-cards";
            rows.append(...owned.map(item => ctx.card(item, "person")));
            if (owned.length) {
                const lane = ctx.shelfLane(rows, t("In your library"), signal);
                inLibrary.append(lane.lane);
                shelves.append(inLibrary);
                lane.update();
            } else {
                inLibrary.append(el("p", t("No titles in your library.")));
                shelves.append(inLibrary);
            }
            renderMore();
        }
        function renderMore() {
            if (!person || shelves.querySelector(".movie-person-films")) return;
            const localIds = new Set((owned ?? []).filter(item => item.Type === "Movie").map(tmdbIdOf));
            const localNames = new Set((owned ?? []).filter(item => item.Type === "Movie" && !tmdbIdOf(item))
                .map(item => searchTitle(item.Name) + ":" + item.ProductionYear));
            const films = person.films.filter(film => !localIds.has(String(film.id)) &&
                !localNames.has(searchTitle(film.title) + ":" + film.year));
            if (!films.length) return;
            const more = el("section"), list = el("ul");
            more.className = "movie-person-films";
            more.toggleAttribute("data-unchecked", !owned);
            list.setAttribute("role", "list");
            more.append(el("h3", owned ? t("More films") : t("Films")), list);
            for (const film of films) {
                const row = el("li"), message = el("p");
                message.setAttribute("role", "status");
                const target = lookupTitle({id: film.id, title: film.title, year: film.year, poster: film.poster}, "Movie");
                const open = button("", () => ctx.openSeries(target, open));
                open.className = "movie-person-film";
                open.append(ctx.cardArtwork(target), el("strong", film.title));
                if (film.year) open.append(el("small", film.year));
                open.setAttribute("aria-label", film.year ? `${film.title} (${film.year})` : film.title);
                row.append(open);
                if (owned && session.requests_enabled) {
                    const action = ctx.requestTitleAction(film, null, message, row);
                    if (action) row.append(action);
                    row.append(message);
                }
                list.append(row);
            }
            shelves.append(more);
        }
        void load();
    }

    return Object.assign(ctx, { openPerson });
}

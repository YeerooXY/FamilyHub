import { text as t } from "./strings.js";
import { button, el, icon } from "./movie-dom.js";
import { formatMinutes, ratingBadge } from "./movie-releases.js";
import { homeBackgrounds, readMoviePreferences } from "./movie-preferences.js";
import { detailsPath, playPath, progressOf, quietMotion, searchTitle, seriesCardItem, titleFacts, titleKey } from "./movie-helpers.js";

export function createMovieHero(ctx) {
    const { life, library, browse, preview, preferenceViewer, currentConnection, mediaUrl, note, noteLookupFailure } = ctx;

    const featured = el("section");
    featured.className = "movie-hero";
    featured.hidden = true;
    const heroPager = el("div"), heroStatus = el("p");
    heroPager.className = "movie-hero-pager";
    heroPager.hidden = true;
    heroStatus.className = "movie-visually-hidden";
    heroStatus.setAttribute("role", "status");
    featured.append(heroPager, heroStatus);

    let heroItems = [], heroPick, heroSlide, heroRotation, heroPreload, heroChoice, heroFade, outgoingSlide;
    let heroHovered = false;
    const heroInterval = 9000;
    const heroName = item => item.SeriesName ? `${item.SeriesName}, ${item.Name}` : item.Name;
    const hasBackdrop = item => ctx.backdropSources(item).some(([, type]) => type === "Backdrop");
    const heroVisible = () => ctx.active && !library.hidden && !browse.hidden && !featured.hidden && ctx.movieUi.banner;
    let trailerTimer, trailerLoad, heroTrailer, trailerAttempt, lastHeroInput;
    const canPreviewHero = () => !preview && heroVisible() && heroSlide && !document.hidden && !quietMotion() &&
        !heroChoice && !featured.contains(document.activeElement);

    function resetHeroTrailer() {
        clearTimeout(trailerTimer);
        trailerTimer = undefined;
        trailerLoad?.abort();
        trailerLoad = undefined;
        if (heroTrailer?.tagName === "VIDEO") {
            heroTrailer.pause();
            heroTrailer.removeAttribute("src");
            heroTrailer.load();
        }
        heroTrailer?.remove();
        heroTrailer = undefined;
    }

    function scheduleHeroTrailer() {
        if (!canPreviewHero()) { resetHeroTrailer(); return; }
        if (trailerAttempt === heroSlide || trailerTimer || trailerLoad) return;
        trailerTimer = setTimeout(async () => {
            trailerTimer = undefined;
            if (!canPreviewHero()) return;
            const controller = trailerLoad = new AbortController(), {signal} = controller;
            const slide = heroSlide;
            const stillCurrent = () => !signal.aborted && heroSlide === slide && canPreviewHero();
            try {
                const network = await currentConnection();
                if (!stillCurrent() || network.saveData ||
                    network.kind !== "wifi" && (matchMedia("(pointer: coarse)").matches || /Mobile|Android/i.test(navigator.userAgent))) return;
                const title = seriesCardItem(heroPick);
                const pick = heroPick.Type === "Episode" ? ctx.tvShelf.items.find(row => row.Id === title.Id) ?? title : title;
                const found = await ctx.localTrailerFor(pick, signal);
                if (!stillCurrent()) return;
                trailerAttempt = slide;
                if (!found) return;
                const media = el("video");
                media.className = "movie-hero-trailer";
                media.tabIndex = -1;
                media.setAttribute("aria-hidden", "true");
                media.hidden = true;
                const finish = () => { if (heroTrailer === media) { resetHeroTrailer(); scheduleHero(); } };
                const failed = () => {
                    if (heroTrailer !== media) return;
                    note("trailer-unavailable", "", {reason: "request_failed"});
                    finish();
                };
                heroTrailer = media;
                slide.append(media);
                media.muted = media.defaultMuted = media.playsInline = true;
                media.addEventListener("playing", () => { if (stillCurrent()) media.hidden = false; }, {once: true, signal});
                media.addEventListener("ended", finish, {once: true, signal});
                media.addEventListener("error", failed, {once: true, signal});
                media.src = mediaUrl(`Videos/${found.Id}/stream.mp4`, {
                    static: false, videoCodec: "h264", audioCodec: "aac", maxWidth: 960, maxHeight: 540, videoBitRate: 1800000
                }).href;
                void media.play().catch(failed);
                trailerTimer = setTimeout(finish, 25000);
                scheduleHero();
            } catch (error) {
                if (stillCurrent()) noteLookupFailure("trailer-unavailable", error);
            } finally {
                if (trailerLoad === controller && !heroTrailer) trailerLoad = undefined;
            }
        }, 4000);
    }

    function heroActivity(event) {
        if (event?.type === "pointermove") {
            const at = `${event.clientX},${event.clientY}`;
            if (at === lastHeroInput) return;
            lastHeroInput = at;
        }
        if (!trailerTimer && !trailerLoad && !heroTrailer) return;
        resetHeroTrailer();
        scheduleHero();
    }

    function preloadHero(item) {
        const key = JSON.stringify([item.Id, ctx.backdropSources(item), innerWidth > 1920]);
        if (heroPreload?.key === key) return heroPreload;
        let settle;
        const ready = new Promise(resolve => { settle = resolve; });
        const art = ctx.movieBackdrop(item, settle);
        void ready.then(scheduleHero);
        return heroPreload = {key, art, ready};
    }

    function finishHeroFade() {
        if (heroFade) {
            heroFade.onfinish = null;
            heroFade.cancel();
        }
        outgoingSlide?.remove();
        heroFade = outgoingSlide = undefined;
    }

    function cancelHeroRotation() {
        if (!heroRotation) return;
        heroRotation.onfinish = null;
        heroRotation.cancel();
        heroRotation = undefined;
    }

    function scheduleHero() {
        scheduleHeroTrailer();
        const quiet = quietMotion();
        if (!heroVisible() || quiet) finishHeroFade();
        const fill = heroPager.querySelector('[aria-current="true"] .movie-hero-dot-fill');
        if (!ctx.active || quiet || heroItems.length < 2 || !fill?.animate) {
            cancelHeroRotation();
            return;
        }
        if (!heroRotation) {
            heroRotation = fill.animate([{transform: "scaleX(0)"}, {transform: "scaleX(1)"}],
                {duration: heroInterval, fill: "both"});
            heroRotation.currentTime = 0;
            heroRotation.onfinish = scheduleHero;
        }
        const paused = !heroVisible() || document.hidden || heroChoice || heroHovered || heroTrailer ||
            featured.contains(document.activeElement);
        if (paused) {
            if (heroRotation.playState === "running") {
                const elapsed = heroRotation.currentTime;
                heroRotation.pause();
                heroRotation.currentTime = elapsed;
            }
            return;
        }
        const index = heroItems.findIndex(item => titleKey(item) === titleKey(heroPick));
        const next = heroItems[(index + 1) % heroItems.length];
        const preload = preloadHero(next);
        if (heroRotation.playState === "paused") heroRotation.play();
        else if (heroRotation.playState === "finished" && !preload.art.hasAttribute("data-loading")) {
            heroPreload = undefined;
            renderHero(next, preload.art, true);
            scheduleHero();
        }
    }

    async function chooseHero(key) {
        const pick = heroItems.find(item => titleKey(item) === key);
        if (!pick) return;
        const choice = heroChoice = {};
        scheduleHero();
        if (key !== titleKey(heroPick)) {
            const preload = preloadHero(pick);
            if (!quietMotion()) await preload.ready;
            if (heroChoice !== choice) return;
            const item = heroItems.find(item => titleKey(item) === key);
            if (item && heroVisible() && !heroSlide.contains(document.activeElement) && preloadHero(item) === preload) {
                heroPreload = undefined;
                renderHero(item, preload.art, !quietMotion());
                heroStatus.textContent = heroName(item);
            }
        }
        heroChoice = undefined;
        cancelHeroRotation();
        scheduleHero();
    }

    const heroObserver = new MutationObserver(scheduleHero);
    for (const node of [library, browse]) heroObserver.observe(node, {attributes: true, attributeFilter: ["hidden"]});
    heroObserver.observe(document.body, {attributes: true, attributeFilter: ["data-effects"]});
    const reducedHeroMotion = matchMedia("(prefers-reduced-motion: reduce)");
    reducedHeroMotion.addEventListener?.("change", scheduleHero, {signal: life.signal});
    document.addEventListener("visibilitychange", scheduleHero, {signal: life.signal});
    for (const type of ["pointermove", "pointerdown", "keydown", "scroll"])
        document.addEventListener(type, heroActivity, {capture: true, passive: true, signal: life.signal});
    for (const type of ["pointerenter", "pointerleave"]) {
        featured.addEventListener(type, event => {
            if (event.pointerType === "touch") return;
            heroHovered = event.type === "pointerenter";
            scheduleHero();
        });
    }
    featured.addEventListener("focusin", scheduleHero);
    featured.addEventListener("focusout", () => queueMicrotask(() => {
        if (heroVisible() && heroItems.length && !heroItems.includes(heroPick) && !heroSlide.contains(document.activeElement)) ctx.renderHome();
        else scheduleHero();
    }));
    // The banner runs under the top bar, which turns solid once the page scrolls (movie-home-banner.css).
    const scrollHost = library.closest(".workspace > main");
    const markScrolled = () => {
        const scrolled = scrollHost.scrollTop > 0;
        if (scrolled !== scrollHost.hasAttribute("data-movie-scrolled")) scrollHost.toggleAttribute("data-movie-scrolled", scrolled);
    };
    if (scrollHost) {
        scrollHost.addEventListener("scroll", markScrolled, {passive: true, signal: life.signal});
        markScrolled();
    }
    life.signal.addEventListener("abort", () => {
        heroObserver.disconnect();
        heroPreload = heroChoice = undefined;
        scrollHost?.removeAttribute("data-movie-scrolled");
        scheduleHero();
    });

    function backgroundFor(item) {
        const preferences = readMoviePreferences(preferenceViewer);
        if (preferences.backgroundStyle === "backdrop") return homeBackgrounds.slate;
        const genre = searchTitle(item.Genres?.[0] || "");
        const presets = {
            "science fiction": "violet", fantasy: "violet", adventure: "blue", mystery: "blue", crime: "blue", documentary: "green",
            animation: "green", comedy: "amber", western: "amber", action: "red", horror: "red", thriller: "red", romance: "red"
        };
        return homeBackgrounds[preferences.homeBackground ?? presets[genre] ?? "slate"];
    }

    function updateHeroPager() {
        const previous = heroPager.querySelector('[aria-current="true"]');
        const current = [...heroPager.children].find(dot => dot.dataset.itemId === titleKey(heroPick)) ?? null;
        if (previous === current) return;
        const outgoingFill = previous?.querySelector(".movie-hero-dot-fill");
        if (outgoingFill) outgoingFill.style.setProperty("--movie-dot-fill", getComputedStyle(outgoingFill).transform);
        cancelHeroRotation();
        previous?.removeAttribute("aria-current");
        current?.querySelector(".movie-hero-dot-fill").style.removeProperty("--movie-dot-fill");
        current?.setAttribute("aria-current", "true");
    }

    function renderHero(pick, art, crossfade = false) {
        const title = seriesCardItem(pick);
        const existingTitle = pick.Type === "Episode" ? ctx.tvShelf.items.find(item => item.Id === title.Id) : pick;
        const favoriteTitle = existingTitle ?? {...title, UserData: undefined};
        const saved = ctx.isFavorite(favoriteTitle);
        const background = backgroundFor(pick);
        const identity = JSON.stringify([pick, saved, background, readMoviePreferences(preferenceViewer).backgroundStyle, innerWidth > 1920,
            ctx.resumeShelf.items.some(entry => titleKey(entry) === titleKey(pick))]);
        heroPick = pick;
        if (featured.dataset.selection === identity && !featured.hidden) return;
        resetHeroTrailer();
        const focusClass = heroSlide?.contains(document.activeElement) ? document.activeElement.className : "";
        featured.dataset.selection = identity;
        art ??= ctx.movieBackdrop(pick);
        const slide = el("div"), body = el("div"), controls = el("div"), actions = el("div");
        slide.className = "movie-hero-slide";
        body.className = "movie-hero-body";
        controls.className = "movie-hero-controls";
        actions.className = "movie-hero-actions";
        slide.style.setProperty("--movie-hero-start", background[0]);
        slide.style.setProperty("--movie-hero-end", background[1]);
        const heading = el("h2");
        heading.id = "movie-featured-title";
        heading.className = "movie-hero-title";
        const logoItem = pick.ImageTags?.Logo ? pick : pick.ParentLogoImageTag ? {Id: pick.ParentLogoItemId, ImageTags: {Logo: pick.ParentLogoImageTag}} : title;
        ctx.setTitleLogo(logoItem.Id ? logoItem : title, heading, heroName(pick));
        featured.setAttribute("aria-labelledby", heading.id);
        const facts = titleFacts(pick, ratingBadge(pick.OfficialRating) ?? ratingBadge(existingTitle?.OfficialRating));
        const genres = (pick.Genres ?? []).slice(0, 3);
        if (genres.length) facts.append(el("span", genres.join(", ")));
        body.append(heading);
        if (facts.childElementCount) {
            const meta = el("div");
            meta.className = "movie-hero-meta";
            meta.append(facts);
            body.append(meta);
        }
        if (pick.Overview) {
            const overview = el("p", pick.Overview);
            overview.className = "movie-hero-overview";
            body.append(overview);
        }
        // A banner title from Continue watching gets the same three-dots menu as its card.
        const continuing = !preview && !pick.Demo && ctx.resumeShelf.items.some(entry => titleKey(entry) === titleKey(pick));
        let details, menu;
        if (continuing) {
            ({more: details, menu} = ctx.continueMenu(pick, heroName(pick), () => ctx.openSeries(title, details, pick.ParentIndexNumber)));
            details.className = "movie-hero-details movie-hero-more";
        } else {
            details = button("", () => ctx.openSeries(title, details, pick.ParentIndexNumber));
            details.className = "movie-hero-details";
            details.setAttribute("aria-label", pick.Type === "Series" && !preview ? t("Seasons") : t("Details"));
        }
        details.dataset.itemId = titleKey(pick);
        if (!continuing) details.append(icon(detailsPath));
        if (pick.Type !== "Series" && !preview) {
            const play = ctx.playAction(pick, true, true);
            play.setAttribute("aria-describedby", heading.id);
            play.prepend(icon(playPath));
            actions.append(play);
        }
        if (!preview) {
            if (pick.Type === "Series") actions.append(details);
            actions.append(ctx.favoriteAction(favoriteTitle, ctx.favoriteStatus));
        }
        if (preview || pick.Type !== "Series") actions.append(details);
        controls.append(actions);
        if (menu) controls.append(menu);
        body.append(controls);
        const watched = progressOf(pick);
        if (watched > 0 && watched < 100) {
            const track = el("span"), fill = el("span");
            track.className = "movie-progress movie-hero-progress";
            track.setAttribute("aria-hidden", "true");
            fill.style.width = watched + "%";
            track.append(fill);
            controls.append(track);
            const runtime = pick.RunTimeTicks;
            const position = pick.UserData?.PlaybackPositionTicks;
            const remaining = formatMinutes((position > 0 && position < runtime ? runtime - position : runtime * (1 - watched / 100)) / 6e8);
            if (remaining) {
                const time = el("p", t("{0} left", remaining));
                time.className = "movie-hero-time";
                controls.append(time);
            }
        }
        finishHeroFade();
        slide.append(art, body);
        if (crossfade && heroSlide && slide.animate) {
            outgoingSlide = heroSlide;
            outgoingSlide.querySelector(".movie-hero-title").removeAttribute("id");
            outgoingSlide.setAttribute("inert", "");
            outgoingSlide.setAttribute("aria-hidden", "true");
        } else heroSlide?.remove();
        heroSlide = slide;
        featured.prepend(slide);
        featured.hidden = false;
        updateHeroPager();
        if (outgoingSlide) {
            heroFade = slide.animate([{opacity: 0}, {opacity: 1}], {duration: 900, easing: "ease-in-out"});
            heroFade.onfinish = finishHeroFade;
        }
        if (focusClass) (Array.from(actions.children).find(node => node.className === focusClass) ?? details).focus({preventScroll: true});
    }

    function syncHero(pick, candidates, first) {
        heroItems = !ctx.movieUi.banner ? [] : candidates.size ? [...candidates.values()] : first ? [first] : [];
        if (!pick || !ctx.movieUi.banner) {
            if (featured.contains(document.activeElement)) browse.focus({preventScroll: true});
            featured.hidden = true;
            heroSlide?.remove();
            heroSlide = heroPick = undefined;
        } else if (!heroSlide?.contains(document.activeElement) || pick.Id === heroPick?.Id) {
            renderHero(pick);
        }
        const dots = heroItems.length > 1 ? heroItems : [];
        const pagerKey = JSON.stringify(dots.map(item => [titleKey(item), heroName(item)]));
        if (heroPager.dataset.items !== pagerKey) {
            cancelHeroRotation();
            const focused = heroPager.contains(document.activeElement) ? document.activeElement.dataset.itemId : undefined;
            heroPager.dataset.items = pagerKey;
            heroPager.replaceChildren(...dots.map(item => {
                const key = titleKey(item);
                const dot = button("", () => void chooseHero(key));
                const track = el("span"), fill = el("span");
                track.className = "movie-hero-dot";
                track.setAttribute("aria-hidden", "true");
                fill.className = "movie-hero-dot-fill";
                track.append(fill);
                dot.append(track);
                dot.dataset.itemId = key;
                dot.setAttribute("aria-label", t("Show {0}", heroName(item)));
                return dot;
            }));
            heroPager.hidden = !dots.length;
            if (focused) ([...heroPager.children].find(dot => dot.dataset.itemId === focused) ??
                heroPager.firstElementChild ?? heroSlide?.querySelector(".movie-hero-actions button") ?? browse).focus({preventScroll: true});
        }
        updateHeroPager();
        scheduleHero();
    }

    return Object.assign(ctx, {
        featured, hasBackdrop, backgroundFor, resetHeroTrailer, scheduleHero, renderHero, syncHero,
        getHeroPick: () => heroPick
    });
}

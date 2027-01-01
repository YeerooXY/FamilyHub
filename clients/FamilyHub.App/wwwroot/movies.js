import { createMovieSession } from "./movie-session.js";
import { createMovieSearch } from "./movie-search.js";
import { createDownloadTracking } from "./movie-downloads-data.js";
import { createMovieCards } from "./movie-cards.js";
import { createMovieShelves } from "./movie-shelves.js";
import { createDetailMeta } from "./movie-detail-meta.js";
import { createSeasonRow } from "./movie-season-row.js";
import { createMoviePerson } from "./movie-person.js";
import { createMovieDetail } from "./movie-detail.js";
import { createDownloadsUi } from "./movie-downloads.js";
import { createMoviePlayback } from "./movie-playback.js";
import { createExternalSearch } from "./movie-search-external.js";
import { createMovieHero } from "./movie-hero.js";
import { createMovieHome } from "./movie-home.js";
import { personKeyOf } from "./movie-helpers.js";
import { createMovieSaves } from "./movie-saves.js";
import { createMovieWatch } from "./movie-watch.js";

export { formatMovieBytes } from "./movie-player-ui.js";
export { openSavedFilms, savesChanged } from "./movie-saves.js";
export {
    homeRowIds, homeRowNames, titleSectionIds,
    normalizeMovieUi, readMovieUi,
    showMovieLoading, watchHubDownloads, movieQualityEstimates,
    shuffledEpisodes, movieScreen, readMoviePreferences, saveMoviePreferences, moviePreviewLibrary
} from "./movie-preferences.js";

let releasingMovieBack = false;

export function openMovies(host, session, app, viewer, homeBudget = 9500) {
    const ctx = createMovieSession(host, session, app, viewer);
    const search = createMovieSearch(ctx);
    createDownloadTracking(ctx);
    createMovieCards(ctx);
    createMovieShelves(ctx);
    createDetailMeta(ctx);
    createSeasonRow(ctx);
    createMoviePerson(ctx);
    createMovieDetail(ctx);
    const downloads = createDownloadsUi(ctx);
    search.mount();
    downloads.mount();
    createMovieWatch(ctx);
    createMoviePlayback(ctx);
    createMovieSaves(ctx);
    createExternalSearch(ctx);
    createMovieHero(ctx);
    createMovieHome(ctx, homeBudget);

    async function stepBack() {
        const dialog = [...ctx.host.querySelectorAll("dialog[open]")].at(-1);
        if (dialog) dialog.close();
        else if (await ctx.closeSaved()) return true;
        else if (ctx.playback.isClosing()) return true;
        else if (ctx.playback.isPlaying()) {
            const controls = ctx.player.querySelector(".movie-ui");
            const back = new CustomEvent("movie-back", {cancelable: true, detail: {navigation: true}});
            if (!controls || controls.dispatchEvent(back)) await ctx.playback.closePlayback();
        } else if (ctx.playback.hasResumeRequest()) ctx.playback.abortResume();
        else if (ctx.seriesView) await ctx.closeSeries();
        else return false;
        return true;
    }
    ctx.stepBack = stepBack;

    // Browser Back feeds the same route stack as the app header and Android Back.
    let previousScrollRestoration = history.scrollRestoration;
    const armBrowserBack = () => {
        // Movies restores the page and episode pane after expanding or closing the player.
        history.scrollRestoration = "manual";
        history.pushState({...history.state, familyHubMovies: true}, "");
        history.scrollRestoration = "manual";
    };
    if (!ctx.preview) {
        let awaitingRelease = releasingMovieBack;
        if (!awaitingRelease && !history.state?.familyHubMovies) armBrowserBack();
        window.addEventListener("popstate", async event => {
            if (event.state?.familyHubMovies) return;
            if (awaitingRelease) previousScrollRestoration = history.scrollRestoration;
            armBrowserBack();
            if (awaitingRelease) {
                awaitingRelease = false;
                return;
            }
            if (!await stepBack() && ctx.active) await ctx.publishNavigation("browser-back");
        }, {signal: ctx.life.signal});
    }

    return {
        connectionChanged: ctx.connectionChanged,
        // A new media ticket after the server forgot the old one. The base is changed in place: every module holds this same URL.
        renewMedia({media_url, media_ticket}) {
            ctx.mediaBase.pathname = new URL(media_url).pathname;
            ctx.session.media_ticket = media_ticket;
        },
        stepBack,
        /** An invitation that was accepted on any screen of the app. */
        joinWatch(room) { void ctx.watch.join(room); },
        async restoreNavigation(value, keepFocus = false, showHome = false) {
            ctx.playback.abortResume();
            if (showHome) {
                if (ctx.playback.isPlaying()) await ctx.playback.closePlayback(true, true);
                if (!ctx.active) return;
                if (ctx.seriesView || !ctx.clear.hidden || ctx.query.value) {
                    ctx.query.value = "";
                    ctx.resetSearch(true);
                }
                ctx.setDownloadPanel(false);
                ctx.scrollHost.scrollTop = 0;
                return;
            }
            await ctx.homeLoad;
            if (!ctx.active || ctx.preview) return;
            const route = value ? JSON.parse(value) : {};
            if (ctx.playback.isPlaying() && ctx.playback.getPlayerItem().Id !== route.player?.Id)
                await ctx.playback.closePlayback(keepFocus, true);
            if (!ctx.active) return;
            const linked = ctx.seriesView?.section.querySelectorAll('.movie-shelf:is([data-format="related"], [data-format="person"]) .movie-card');
            const relatedOpener = [...(linked ?? [])].find(node => node.dataset.itemId === route.detail?.Id);
            const personKey = personKeyOf(route.detail);
            const personOpener = route.detail?.Type === "Person" && [...(ctx.seriesView?.section.querySelectorAll("[data-person-id]") ?? [])]
                .find(node => node.dataset.personId === personKey && !node.closest("[hidden]"));
            const isCurrentDetail = ctx.seriesView && (route.detail?.Type === "Person"
                ? ctx.seriesView.item.Type === "Person" && personKeyOf(ctx.seriesView.item) === personKey
                : route.detail && ctx.seriesView.item.Type !== "Person" && ctx.seriesView.item.Id === route.detail.Id);
            let ancestor = ctx.seriesView?.parent;
            while (ancestor && (route.detail?.Type === "Person"
                ? ancestor.item.Type !== "Person" || personKeyOf(ancestor.item) !== personKey
                : !route.detail || ancestor.item.Type === "Person" || ancestor.item.Id !== route.detail.Id)) ancestor = ancestor.parent;
            if (personOpener && !ancestor && !isCurrentDetail)
                ctx.openPerson(route.detail, personOpener, true, keepFocus);
            else if (relatedOpener && !ancestor && !isCurrentDetail)
                ctx.openSeries(route.detail, relatedOpener, route.season, true, keepFocus);
            else if (ctx.seriesView && !isCurrentDetail) {
                while (ctx.seriesView && ctx.seriesView !== ancestor) ctx.closeSeries(undefined, true, keepFocus);
            }
            if (route.detail && !ctx.seriesView) {
                const opener = [...ctx.library.querySelectorAll("[data-item-id]")].find(node =>
                    node.dataset.itemId === route.detail.Id && !node.closest("[hidden]")) ?? ctx.browse;
                if (route.detail.Type === "Person") ctx.openPerson(route.detail, opener, true, keepFocus);
                else ctx.openSeries(route.detail, opener, route.season, true, keepFocus);
            }
            if (route.player && !ctx.playback.isPlaying()) {
                const opener = ctx.seriesView?.section.querySelector(".movie-hero-play:not([hidden])") ??
                    ctx.seriesView?.section.querySelector("h2") ?? ctx.browse;
                void ctx.play(route.player, opener, {fromHistory: true});
            }
        },
        async close() {
            if (!ctx.active) return;
            await ctx.closeSaved();
            const left = ctx.watch.leave();
            ctx.active = false;
            ctx.playback.abortResume();
            const leaving = ctx.playback.leavePlayer();
            ctx.life.abort();
            if (!ctx.preview && !releasingMovieBack && history.state?.familyHubMovies) {
                releasingMovieBack = true;
                history.scrollRestoration = previousScrollRestoration;
                window.addEventListener("popstate", () => {
                    history.scrollRestoration = previousScrollRestoration;
                    releasingMovieBack = false;
                }, {once: true});
                history.back();
            }
            const playback = ctx.playback.getCurrent();
            ctx.playback.stop();
            await leaving;
            await left;
            if (playback) await playback.sampleUsage();
            await ctx.playback.getReports();
            if (!ctx.preview) try { await ctx.app.invokeMethodAsync("MovieCloseMedia", ctx.session.media_ticket); } catch {}
        }
    };
}

import { text as t } from "./strings.js";
import { button, el, icon, listRemovePath } from "./movie-dom.js";
import { homeBackgrounds, titleSectionIds } from "./movie-preferences.js";
import { playPath, preloadDetailImages, quietMotion, renderTitleFacts, seriesCardItem, titleIdentity, titleKey } from "./movie-helpers.js";
import { downloadPercent, sameDownloadedTitle } from "./movie-downloads-data.js";
import { attachSeriesSeasons } from "./movie-seasons.js";
import { attachMissingSeasons } from "./movie-missing-seasons.js";

export function createMovieDetail(ctx) {
    const { app, session, preview, status, relatedFailures, searchLibrary, largeBackdrop, clearPlaybackNotice } = ctx;
    let detailNumber = 0;
    ctx.seriesView = undefined;
    ctx.nextDetailNumber = () => ++detailNumber;

    function publishNavigation(action) {
        if (preview) return;
        const playing = ctx.playback?.getPlayerEntryOpen() ? ctx.playback.getPlayerItem() : undefined;
        const route = ctx.seriesView || playing ? JSON.stringify({detail: ctx.seriesView?.item,
            season: ctx.seriesView?.historySeason, player: playing}) : null;
        return Promise.resolve(app.invokeMethodAsync("MovieNavigationChanged", route, action)).catch(() => {});
    }

    function closeSeries(focus, fromHistory = false, keepFocus = false) {
        if (!ctx.seriesView) return;
        clearPlaybackNotice();
        if (relatedFailures.includes(status.textContent)) status.textContent = "";
        const { section, opener, controller, fromResults, scrollTop, parent, job } = ctx.seriesView;
        ctx.seriesView = parent;
        controller.abort();
        if (parent) {
            parent.section.hidden = false;
            if (!keepFocus) {
                const target = opener.dataset.downloadRow === undefined
                    ? opener.isConnected && !opener.closest("[hidden]") ? opener :
                        [...parent.section.querySelectorAll("[data-person-id]")].find(node => node.dataset.personId === opener.dataset.personId
                            && !node.closest("[hidden]")) ?? parent.section.querySelector("h2")
                    :
                    ctx.downloadTray.hidden ? parent.section.querySelector("h2") : ctx.downloadToggle;
                target?.focus({preventScroll: true});
            }
            section.remove();
            ctx.scrollHost.scrollTop = scrollTop;
            if (!fromHistory) return publishNavigation("back");
            return;
        }
        ctx.browse.hidden = fromResults;
        ctx.results.hidden = false;
        ctx.results.getAnimations?.().forEach(animation => animation.cancel());
        ctx.results.classList.remove("movie-results-leaving");
        ctx.results.inert = false;
        ctx.searchProgress.hidden = ctx.searchAnnouncement.hidden = false;
        ctx.toolbar.hidden = false;
        if (!fromResults) ctx.resetHomeShelves();
        const destination = fromResults ? ctx.results : ctx.browse;
        destination.classList.add("movie-screen-entry");
        let target = focus || (opener.dataset.downloadRow !== undefined && !ctx.downloadTray.hidden ? ctx.downloadToggle : opener);
        if (!keepFocus) {
            if (!focus && target === opener && (!opener.isConnected || opener.closest("[hidden], [inert]"))) {
                const candidates = [...destination.querySelectorAll(".movie-card, .movie-continue-menu-button, .movie-hero-details")]
                    .filter(node => node.dataset.itemId === opener.dataset.itemId && !node.closest("[hidden], [inert]"));
                const kind = opener.matches(".movie-card") ? ".movie-card" :
                    opener.matches(".movie-continue-menu-button") ? ".movie-continue-menu-button" : ".movie-hero-details";
                const replacement = !fromResults && job && opener.hasAttribute("data-pending-download") &&
                    ctx.browseShelves.flatMap(shelf => shelf.items).map(seriesCardItem)
                        .find(item => sameDownloadedTitle(job.item, item));
                target = candidates.find(node => node.matches(kind)) ?? candidates[0] ??
                    (replacement && [...ctx.browse.querySelectorAll(".movie-card")].find(node =>
                        node.dataset.titleKey === replacement.Id)) ?? (fromResults ? ctx.submit : ctx.browse);
            }
            if (!fromResults && !focus) {
                const tile = target.closest(".movie-resume-card") ?? target.closest(".movie-card");
                tile?.closest(".movie-shelf-lane")?.revealCard?.(tile, true);
            }
            target.focus({preventScroll: true});
        }
        section.remove();
        ctx.scrollHost.scrollTop = scrollTop;
        if (!keepFocus && !focus && fromResults && target !== opener && target.matches(".movie-card"))
            target.scrollIntoView({block: "nearest", inline: "nearest"});
        if (!fromHistory) return publishNavigation("back");
    }

    function openSeries(item, opener, preferredSeason, fromHistory = false, keepFocus = false, handoff) {
        ctx.cancelSlowSearch?.();
        const original = item;
        item = {...item};
        const section = el("section"), heading = el("h2", item.Name), summary = el("p"), list = el("div");
        const back = button("", () => closeSeries());
        back.className = "movie-title-back";
        back.setAttribute("aria-label", t("Back to titles"));
        back.append(icon("M19 12H5m7-7-7 7 7 7"));
        const controller = new AbortController(), signal = controller.signal;
        const parent = ctx.seriesView, fromResults = parent?.fromResults ?? ctx.browse.hidden;
        const isSeries = item.Type === "Series", isCollection = item.Type === "BoxSet";
        section.className = "movie-series movie-screen-entry " +
            (isSeries ? "movie-show-detail" : isCollection ? "movie-collection-detail" : "movie-film-detail");
        heading.id = "movie-series-title-" + ctx.nextDetailNumber();
        section.setAttribute("aria-labelledby", heading.id);
        heading.tabIndex = -1;
        summary.setAttribute("role", "status");
        list.className = "movie-season-list";
        const intro = el("div"), actions = el("div");
        const overview = el("p", item.Overview), facts = el("div"), detailStatus = el("p");
        overview.hidden = !item.Overview;
        facts.className = "movie-title-facts";
        detailStatus.className = "movie-favorite-status";
        detailStatus.setAttribute("role", "status");
        intro.className = "movie-title-intro";
        actions.className = "movie-title-actions movie-hero-actions";
        const text = el("div");
        text.className = "movie-title-text";
        text.append(heading, facts, actions, overview, detailStatus);
        intro.append(ctx.cardArtwork(item), text);
        let episodesColumn, updateEpisodeScroll, observeEpisodeScroll;
        if (isSeries) {
            const columns = el("div"), info = el("div");
            episodesColumn = el("div");
            columns.className = "movie-show-columns";
            info.className = "movie-show-info";
            episodesColumn.className = "movie-show-episodes";
            episodesColumn.setAttribute("role", "region");
            episodesColumn.setAttribute("aria-label", t("Episodes and related series"));
            updateEpisodeScroll = () => {
                const scrollable = episodesColumn.scrollHeight - episodesColumn.clientHeight > 1;
                if (!scrollable && document.activeElement === episodesColumn) heading.focus({preventScroll: true});
                episodesColumn.tabIndex = scrollable ? 0 : -1;
                episodesColumn.toggleAttribute("data-more-below", scrollable &&
                    episodesColumn.scrollHeight - episodesColumn.scrollTop - episodesColumn.clientHeight > 1);
            };
            episodesColumn.addEventListener("scroll", updateEpisodeScroll, {passive: true, signal});
            list.addEventListener("keydown", event => {
                if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !event.target.matches("button.movie-episode-body") ||
                    !["ArrowDown", "ArrowUp"].includes(event.key)) return;
                const controls = [...list.querySelectorAll("button.movie-episode-body")];
                const next = controls[controls.indexOf(event.target) + (event.key === "ArrowDown" ? 1 : -1)];
                if (!next) return;
                event.preventDefault();
                next.focus();
            }, {signal});
            if (globalThis.ResizeObserver) {
                const resize = new ResizeObserver(updateEpisodeScroll);
                resize.observe(episodesColumn);
                resize.observe(list);
                observeEpisodeScroll = related => resize.observe(related);
                signal.addEventListener("abort", () => resize.disconnect(), {once: true});
            } else window.addEventListener("resize", updateEpisodeScroll, {signal});
            info.append(intro);
            episodesColumn.append(summary, list);
            columns.append(info, episodesColumn);
            section.append(back, columns);
        } else {
            const header = el("header");
            header.className = "movie-series-header";
            header.append(intro);
            if (isCollection) {
                header.prepend(back);
                section.append(header, list);
            } else {
                section.append(back, header, list);
            }
        }
        let updateDescription;
        if (!isCollection) {
            const description = el("div");
            description.className = "movie-film-description";
            overview.id = heading.id + "-description";
            const read = button("", () => {
                const expanded = read.getAttribute("aria-expanded") !== "true";
                read.setAttribute("aria-expanded", String(expanded));
                read.setAttribute("aria-label", expanded ? t("Show less") : t("Show full description"));
                description.toggleAttribute("data-expanded", expanded);
            });
            read.className = "movie-description-more";
            read.setAttribute("aria-controls", overview.id);
            read.setAttribute("aria-expanded", "false");
            read.setAttribute("aria-label", t("Show full description"));
            read.append(icon("m5 9 7 7 7-7"));
            read.hidden = true;
            overview.classList.add("movie-film-overview");
            overview.replaceWith(description);
            description.append(overview, read);
            updateDescription = () => {
                if (section.hidden) return;
                const height = overview.scrollHeight;
                const collapsedHeight = Math.round(3 * parseFloat(getComputedStyle(overview).lineHeight));
                const clipped = !overview.hidden && height > collapsedHeight;
                description.style.setProperty("--movie-description-height", height + "px");
                if (!clipped && document.activeElement === read) heading.focus({preventScroll: true});
                read.hidden = !clipped;
            };
            if (globalThis.ResizeObserver) {
                const resize = new ResizeObserver(updateDescription);
                resize.observe(overview);
                signal.addEventListener("abort", () => resize.disconnect(), {once: true});
            } else window.addEventListener("resize", updateDescription, {signal});
        }
        section.addEventListener("keydown", event => {
            if (event.key === "Escape" && !event.target.closest("dialog, select")) { event.stopPropagation(); closeSeries(); }
        });
        const job = handoff?.job ?? ctx.titleDownloadJob(item);
        const view = { item, job, facts, historySeason: preferredSeason, section, opener, controller, fromResults, parent,
            scrollTop: ctx.scrollHost.scrollTop, episodesColumn };
        const staged = Boolean(handoff);
        section.hidden = staged;
        ctx.catalogue.append(section);
        const show = (focus = heading) => {
            const leaving = staged && fromResults && !quietMotion() && typeof ctx.results.animate === "function" &&
                !ctx.results.hidden && !parent;
            if (leaving) {
                ctx.results.style.top = ctx.results.offsetTop + "px";
                ctx.results.classList.add("movie-results-leaving");
            }
            ctx.seriesView = view;
            if (!fromHistory) publishNavigation("open");
            status.textContent = "";
            section.hidden = false;
            updateEpisodeScroll?.();
            updateDescription?.();
            handoff?.close();
            if (!keepFocus) focus.focus({preventScroll: true});
            if (parent) parent.section.hidden = true;
            ctx.browse.classList.remove("movie-screen-entry");
            ctx.results.classList.remove("movie-screen-entry");
            ctx.toolbar.hidden = true;
            ctx.searchProgress.hidden = ctx.searchAnnouncement.hidden = true;
            ctx.browse.hidden = true;
            if (leaving) {
                ctx.results.inert = true;
                const animation = ctx.results.animate([{opacity: 1}, {opacity: 0}], {duration: 230, easing: "ease-out", fill: "forwards"});
                const clean = () => {
                    ctx.results.hidden = Boolean(ctx.seriesView);
                    ctx.results.inert = false;
                    ctx.results.classList.remove("movie-results-leaving");
                    ctx.results.style.removeProperty("top");
                    animation.cancel();
                };
                animation.finished.then(clean, clean);
            } else ctx.results.hidden = true;
            if (isCollection) section.scrollIntoView({block: "start"});
            else ctx.scrollHost.scrollTop = 0;
            ctx.setDownloadPanel(false);
        };
        if (!staged) show();

        if (isCollection) {
            ctx.shelf(t("Titles"), "Movie,Series", false, list, "", signal, {params: {parentId: item.Id}});
            return;
        }
        const demo = preview || item.Demo;
        // Catalogue matches, related titles and filmographies share this title page.
        const lookup = Boolean(item.FamilyHubLookup);
        const playButton = ctx.playAction(isSeries ? null : item, true);
        const favorite = demo || job || lookup ? null : ctx.favoriteAction(item, detailStatus, original);
        playButton.prepend(icon(playPath));
        let selectedMovie = isSeries ? null : item, continuing, removed;
        const remove = button("", () => {
            if (!continuing) return;
            remove.focus({preventScroll: true});
            void ctx.dismissContinue(continuing, remove, detailStatus, entry => {
                removed = entry.Id;
                selectedMovie = entry;
                if (document.activeElement === remove) playButton.focus({preventScroll: true});
                view.syncContinue();
            });
        });
        remove.className = "movie-continue-remove";
        remove.setAttribute("aria-label", ctx.removeContinueLabel);
        remove.append(icon(listRemovePath));
        remove.hidden = true;
        // A title outside the library offers Find: the releases open on their own page, already warmed below.
        const findTerm = () => {
            const season = isSeries && Number.isInteger(preferredSeason) ? ` S${String(preferredSeason).padStart(2, "0")}` : "";
            return item.Name.slice(0, ctx.query.maxLength - season.length).trimEnd() + season;
        };
        if (lookup && !demo && !job) {
            const find = button(t("Find"), () => {
                ctx.query.value = findTerm();
                ctx.startSearch(true, false, titleIdentity(item));
            });
            find.className = "movie-hero-play";
            find.setAttribute("aria-label", t("Find {0}", item.Name));
            find.prepend(icon("m21 21-4.3-4.3M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15Z"));
            actions.append(find);
            const series = isSeries && titleIdentity(item)?.tmdb_id;
            if (series) attachMissingSeasons(ctx, {item, actions, anchor: list, signal,
                fallbackFocus: () => find}).update({series});
        } else if (!demo && (!lookup || job)) actions.append(playButton, remove, ...[favorite].filter(Boolean));
        view.syncContinue = () => {
            if (demo || job || lookup || signal.aborted) return;
            continuing = ctx.resumeShelf.items.find(entry => titleKey(entry) === titleKey(item));
            const next = continuing ?? selectedMovie;
            if (continuing) removed = undefined;
            if (!continuing && document.activeElement === remove)
                (next ? playButton : heading).focus({preventScroll: true});
            remove.hidden = !continuing;
            playButton.setMovie(next, Boolean(continuing), next?.Id === removed || next?.FamilyHubResumeHidden);
        };
        view.syncContinue();
        if (!demo && !job && !lookup && !isSeries && session.audio_tracks_enabled) list.before(ctx.audioJobSlot(item));
        if (!demo && !isSeries && (!lookup || job)) ctx.attachSave({item, actions, signal, waiting: Boolean(job)});
        const trackStatus = el("p");
        if (job) {
            trackStatus.className = "movie-download-tracks";
            trackStatus.hidden = true;
            actions.after(trackStatus);
        }
        let lastAnnounced = -1, localTitle, lookingUp = false, lookAgainAt = 0;
        // Finished, or gone from the server's list: the film may be in the library by now.
        const mayBeReady = () => downloadPercent(ctx.queueEntry(job)) === 100 || !ctx.liveEntry(job);
        const updateJob = () => {
            if (!job) return;
            const jobEntry = ctx.queueEntry(job);
            const percent = localTitle ? 100 : downloadPercent(jobEntry);
            trackStatus.textContent = percent === 100 && !localTitle && !isSeries ? t("Waiting for the library") : "";
            trackStatus.hidden = !trackStatus.textContent;
            if (!isSeries) {
                playButton.setDownload(percent, localTitle, jobEntry);
                if (mayBeReady() && !localTitle && !lookingUp && !section.hidden && (percent === 100 || Date.now() >= lookAgainAt)) {
                    lookingUp = true;
                    lookAgainAt = Date.now() + 15000;
                    void ctx.downloadedLibraryTitle(item, signal).then(found => {
                        if (signal.aborted || !found) return;
                        localTitle = found;
                        if (ctx.trackedDownloads.get(job.item.Id) === job && !ctx.liveEntry(job)) {
                            ctx.trackedDownloads.delete(job.item.Id);
                            ctx.saveDownloads();
                        }
                        playButton.setDownload(100, found);
                        trackStatus.hidden = true;
                    }).finally(() => { lookingUp = false; });
                }
            }
            const step = Math.floor(percent / 10);
            if (ctx.seriesView === view && step > lastAnnounced) {
                if (lastAnnounced >= 0) ctx.homeStatus.textContent = percent === 100
                    ? t("{0} download complete.", item.Name) : t("{0}, {1}% downloaded.", item.Name, step * 10);
                lastAnnounced = step;
            }
        };
        view.updateDownload = () => updateJob();
        if (job && !isSeries) view.shouldPollLibrary = () => mayBeReady() && !localTitle;
        updateJob();
        let backdrop, backdropKey;
        section.dataset.titleBackground = ctx.movieUi.titleBackground;
        const updateBackdrop = () => {
            if (ctx.movieUi.titleBackground === "plain") return;
            const key = JSON.stringify([item.TmdbBackdrop, ctx.backdropSources(item), innerWidth > 1920]);
            if (key === backdropKey) return;
            backdropKey = key;
            const art = ctx.movieBackdrop(item);
            if (backdrop) backdrop.replaceWith(art); else section.prepend(art);
            backdrop = art;
        };
        const cast = el("div");
        let stopCastLayout;
        signal.addEventListener("abort", () => stopCastLayout?.(), {once: true});
        intro.after(cast);
        // The section order from Customise Home. The default leaves the page as it is: the cast beside the intro.
        const placeSections = related => {
            const order = ctx.movieUi.titleSections;
            if (order.join() === titleSectionIds.join()) return;
            const column = episodesColumn ?? list, base = order.indexOf(isSeries ? "episodes" : "related");
            column.classList.add("movie-sections-ordered");
            column.append(cast);
            cast.style.order = order.indexOf("cast") - base;
            if (related) related.style.order = order.indexOf("related") - base;
        };
        placeSections();
        function updateDetails() {
            const background = ctx.movieUi.titleBackground === "plain" ? homeBackgrounds.slate : ctx.backgroundFor(item);
            section.style.setProperty("--movie-hero-start", background[0]);
            section.style.setProperty("--movie-hero-end", background[1]);
            updateBackdrop();
            if (!isSeries || job) ctx.setTitleLogo(item, heading);
            overview.textContent = item.Overview ?? "";
            overview.hidden = !item.Overview;
            updateDescription?.();
            renderTitleFacts(item, facts);
            stopCastLayout?.();
            stopCastLayout = ctx.renderCast(item, cast);
        }
        updateDetails();
        // Warm the release search while the page is read, so Find opens on ready results.
        const identity = !demo && !job && lookup && session.release_search_enabled ? titleIdentity(item) : null;
        if (identity) void ctx.boundedCall(signal, "MovieReleasePrefetch", findTerm(), identity.kind, identity.tmdb_id).catch(() => {});
        largeBackdrop.addEventListener?.("change", updateBackdrop, {signal});
        const prepareSignal = handoff?.signal ?? signal;
        const details = job || lookup ? ctx.loadDownloadMetadata(item, prepareSignal).then(detail => {
            if (!detail || prepareSignal.aborted) return;
            Object.assign(item, detail);
            if (job) {
                // Keep the details with the download so the page opens complete when the server is slow or unreachable.
                const posterChanged = detail.TmdbPoster && detail.TmdbPoster !== job.item.TmdbPoster;
                if (job.item !== item) Object.assign(job.item, detail);
                job.item.People = (detail.People ?? []).slice(0, 12);
                if (ctx.trackedDownloads.get(job.item.Id) === job) ctx.saveDownloads();
                if (posterChanged) ctx.placeBrowseCards();
            }
            intro.firstElementChild.replaceWith(ctx.cardArtwork(item));
            updateDetails();
        }) : demo ? Promise.resolve() : searchLibrary("Items", {
            userId: session.user, ids: item.Id, includeItemTypes: item.Type, recursive: true, limit: 1,
            fields: "Overview,Genres,ProviderIds,People" + (isSeries ? "" : ",MediaStreams"),
            enableUserData: true, enableImages: true, enableImageTypes: "Primary,Thumb,Backdrop,Logo", imageTypeLimit: 1
        }, undefined, signal).catch(() => null).then(reply => {
            const detail = Array.isArray(reply?.Items) && reply.Items.find(candidate => candidate.Id === item.Id);
            if (signal.aborted || !detail) return;
            const posterChanged = detail.ImageTags?.Primary && detail.ImageTags.Primary !== item.ImageTags?.Primary;
            Object.assign(item, {...detail, UserData: {...detail.UserData, ...item.UserData}});
            if (posterChanged) intro.firstElementChild.replaceWith(ctx.cardArtwork(item));
            if (!isSeries) view.syncContinue();
            ctx.markFavorite(favorite, ctx.isFavorite(item));
            updateDetails();
        });
        if (!demo) {
            const ratings = lookup ? ctx.loadRatings(item, signal) : details.catch(() => {}).then(() => ctx.loadRatings(item, signal));
            void ratings.then(found => { if (found && !signal.aborted) renderTitleFacts(item, facts); }).catch(() => {});
        }
        if (!demo) ctx.attachDetailTrailer({item, actions, heading, detailStatus, details, signal});
        const reveal = async (data, mainAction) => {
            if (!staged) return;
            await Promise.race([Promise.resolve(data).then(() => preloadDetailImages(section, prepareSignal)).catch(() => {}), handoff.deadline]);
            if (handoff.cancelled() || !ctx.active || ctx.seriesView !== parent) {
                controller.abort();
                section.remove();
                return false;
            }
            if (handoff.expired) for (const image of section.querySelectorAll("img[src]")) {
                if (image.complete) continue;
                image.onload = image.onerror = null;
                image.removeAttribute("src");
                delete image.dataset.loading;
            }
            handoff.finish();
            section.classList.add("movie-download-entry");
            show(mainAction());
            if (handoff.announce) ctx.homeStatus.textContent = t("{0} opened. Download started.", item.Name);
            view.updateDownload();
            return true;
        };
        if (!staged && job) updateJob();
        const relatedReady = demo ? details : ctx.attachRelatedShelf({item, isSeries, section, episodesColumn, list,
            details, job, prepareSignal, signal, placeSections, observeEpisodeScroll, updateEpisodeScroll});
        if (!isSeries) return reveal(relatedReady, () => job ? playButton : heading);
        if (demo || lookup) return;

        return attachSeriesSeasons(ctx, {item, view, section, heading, summary, list, actions, episodesColumn,
            playButton, details, job, preferredSeason, prepareSignal, signal, updateEpisodeScroll, updateJob,
            getLocalTitle: () => localTitle, setLocalTitle: value => { localTitle = value; },
            setSelectedMovie: value => { selectedMovie = value; }, getContinuing: () => continuing,
            reveal, relatedReady});
    }

    /** Somebody here gave hearts: an open page of that title shows the family's new score. */
    function showNewRatings(id) {
        for (let view = ctx.seriesView; view; view = view.parent) {
            const {item, facts, controller: {signal}} = view;
            if (item.Id !== id) continue;
            delete item.MovieRatings;
            void ctx.loadRatings(item, signal).then(found => { if (found && !signal.aborted) renderTitleFacts(item, facts); });
        }
    }

    return Object.assign(ctx, { publishNavigation, closeSeries, openSeries, showNewRatings });
}

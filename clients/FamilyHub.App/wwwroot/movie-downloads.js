import { text as t } from "./strings.js";
import { button, el } from "./movie-dom.js";
import { addAudioDialog, audioJobResults, audioJobRunning } from "./movie-audio-ui.js";
import { cleanResultTitle, displayTitle, releaseKind, releaseSeasons } from "./movie-releases.js";
import { downloadPollInterval, rememberDownloadActivity, runningMovieDownloads } from "./movie-preferences.js";
import { searchTitle } from "./movie-helpers.js";
import { downloadPercent, downloadRemaining, downloadRing, releaseSeason } from "./movie-downloads-data.js";

export function createDownloadsUi(ctx) {
    const { host, session, life, library, player, preferenceViewer, call, boundedCall, request, withinMovieLoad } = ctx;

    const downloadTray = el("div"), downloadsPanel = el("div");
    downloadTray.className = "movie-download-tray";
    downloadTray.hidden = true;
    downloadsPanel.className = "movie-downloads";
    downloadsPanel.id = "movie-downloads-panel";
    downloadsPanel.hidden = true;
    downloadsPanel.setAttribute("role", "dialog");
    downloadsPanel.setAttribute("aria-labelledby", "movie-downloads-title");
    const queue = el("ul"), downloadRows = new Map();
    let downloadRowNumber = 0, downloadPanelRequest;
    const downloadCount = el("span");
    const downloadToggle = button("", () => setDownloadPanel(downloadsPanel.hidden, true));
    const closeDownloads = button(t("Close"), () => setDownloadPanel(false, true));
    downloadToggle.className = "movie-download-toggle";
    downloadToggle.setAttribute("aria-controls", downloadsPanel.id);
    downloadToggle.setAttribute("aria-expanded", "false");
    downloadToggle.setAttribute("aria-haspopup", "dialog");
    downloadCount.className = "movie-download-count";
    downloadCount.setAttribute("aria-hidden", "true");
    downloadToggle.append(downloadRing(), downloadCount);

    function setDownloadPanel(open, focus = false) {
        if (downloadsPanel.hidden === !open) return;
        if (open) downloadPanelRequest = new AbortController();
        else {
            if (focus) downloadToggle.focus({preventScroll: true});
            downloadPanelRequest?.abort();
        }
        downloadsPanel.hidden = !open;
        downloadToggle.setAttribute("aria-expanded", String(open));
        if (open && focus) closeDownloads.focus({preventScroll: true});
        if (!open) positionDownloadTray();
    }

    function positionDownloadTray() {
        if (downloadTray.hidden || !downloadsPanel.hidden || library.hidden) return;
        const playerBar = document.querySelector(".player-bar")?.getBoundingClientRect();
        const playerInset = playerBar?.height && playerBar.top < innerHeight ? innerHeight - playerBar.top : 0;
        downloadTray.style.setProperty("--movie-tray-player", playerInset + "px");
        downloadTray.style.removeProperty("--movie-tray-clearance");
        const rect = downloadToggle.getBoundingClientRect();
        // Leave room for the focused card and shelf arrows before the arrows fade in, and for the bar while somebody picks a film for others.
        const blockers = [...ctx.catalogue.querySelectorAll('.movie-shelf-arrow[aria-disabled="false"]'), ...host.querySelectorAll(".movie-choosing:not([hidden])")];
        if (document.activeElement?.matches(".movie-card")) blockers.push(document.activeElement);
        const overlaps = blockers.map(node => node.getBoundingClientRect()).filter(box =>
            box.width && box.height && box.left < rect.right + 12 && box.right > rect.left - 12)
            .sort((a, b) => b.top - a.top);
        let bottom = rect.bottom;
        for (const box of overlaps) {
            if (box.top < bottom + 12 && box.bottom > bottom - rect.height - 12)
                bottom = Math.max(rect.height + 12, box.top - 12);
        }
        if (bottom !== rect.bottom) downloadTray.style.setProperty("--movie-tray-clearance", rect.bottom - bottom + "px");
    }

    if (session.downloads_enabled) {
        const title = el("h2", t("Downloads")), panelHeader = el("div");
        title.id = "movie-downloads-title";
        panelHeader.className = "movie-downloads-header";
        panelHeader.append(title, closeDownloads);
        downloadsPanel.append(panelHeader, queue);
        downloadTray.append(downloadToggle, downloadsPanel);
        document.addEventListener("keydown", event => {
            if (downloadsPanel.hidden) return;
            if (event.key === "Escape" && !document.querySelector("dialog[open]")) {
                event.preventDefault();
                event.stopPropagation();
                setDownloadPanel(false, true);
            } else if (["ArrowDown", "ArrowUp"].includes(event.key) && downloadsPanel.contains(event.target)) {
                const actions = [closeDownloads, ...queue.querySelectorAll("button")];
                const next = actions[actions.indexOf(event.target) + (event.key === "ArrowDown" ? 1 : -1)];
                if (next) {
                    event.preventDefault();
                    next.focus();
                }
            }
        }, {capture: true, signal: life.signal});
        downloadTray.addEventListener("focusout", event => {
            if (event.relatedTarget && !downloadTray.contains(event.relatedTarget)) setDownloadPanel(false);
        });
        const reposition = {passive: true, signal: life.signal};
        document.addEventListener("scroll", positionDownloadTray, {...reposition, capture: true});
        document.addEventListener("focusin", positionDownloadTray, reposition);
        window.addEventListener("resize", positionDownloadTray, reposition);
        ctx.catalogue.addEventListener("transitionend", event => {
            if (event.target.matches(".movie-card, .movie-shelf-arrow")) positionDownloadTray();
        }, reposition);
    }

    let queueTimer, checkingQueue = false, refreshAfterGrabAt = 0;
    let audioJobs = [];
    const pendingAudioJobs = new Set(), audioJobItems = new WeakMap();
    const queueVisible = () => session.downloads_enabled && ctx.active && !document.hidden && host.isConnected &&
        (!library.hidden || pendingAudioJobs.size > 0);

    function addAudio(item, opener, parent, signal, language) {
        addAudioDialog({parent, opener, item, signal, language, onJob: () => scheduleDownloads(0),
            call: async (method, ...args) => {
                const reply = await call(method, ...args);
                if (method === "MovieAddAudio" && reply?.id) pendingAudioJobs.add(reply.id);
                return reply;
            }});
    }

    function audioJobSlot(item) {
        const slot = el("div");
        slot.className = "movie-title-audio";
        slot.hidden = true;
        audioJobItems.set(slot, item);
        slot.addEventListener("focusout", () => queueMicrotask(() => {
            if (slot.isConnected) updateAudioJobSlot(slot);
        }));
        updateAudioJobSlot(slot);
        return slot;
    }

    function updateAudioJobSlot(slot) {
        if (slot.contains(document.activeElement)) return;
        const {Id, ParentId, SeasonId, Name, Type, IndexNumber} = audioJobItems.get(slot);
        const season = SeasonId ?? ParentId;
        const jobs = new Map();
        for (const item of audioJobs) {
            // A finished track is in the film; its source file can be deleted under Add audio track.
            if (!audioJobRunning(item)) continue;
            const direct = item.item === Id;
            if (!direct && (!season || item.item !== season)) continue;
            const running = audioJobRunning(item);
            const results = item.results.filter(result =>
                (direct || result.title === Name) && (result.refresh_pending || result.can_delete && !running));
            if (!direct && !item.results.some(result => result.title === Name)) continue;
            if (!results.length && (!running || Type === "Episode")) continue;
            const key = JSON.stringify([item.name, item.state, results.map(result => result.title)]);
            if (!jobs.has(key)) jobs.set(key, {...item, results, running});
        }
        const snapshot = JSON.stringify([...jobs.values()]);
        if (slot.dataset.jobs === snapshot) return;
        slot.dataset.jobs = snapshot;
        slot.replaceChildren();
        slot.hidden = !jobs.size;
        for (const job of jobs.values()) {
            const row = el("div");
            row.className = "movie-audio-job";
            row.append(el("strong", job.name), el("span", job.state));
            if (job.running) {
                const progress = el("progress");
                progress.value = Math.max(0, Math.min(1, Number(job.progress) || 0));
                progress.setAttribute("aria-label", job.name);
                row.append(progress);
            }
            if (job.results.length && (!job.running || Type === "Episode")) {
                const results = audioJobResults(job, async (...args) => {
                    try {
                        const reply = await call(...args);
                        if (!reply?.error) scheduleDownloads(3100);
                        return reply;
                    } catch { return {error: t("The server did not respond. Try again.")}; }
                });
                if (Type === "Episode") {
                    const episode = IndexNumber == null ? Name : t("episode {0}, {1}", IndexNumber, Name);
                    for (const remove of results.querySelectorAll("[data-audio-remove]"))
                        remove.setAttribute("aria-label", t("Delete source file for ") + episode);
                }
                row.append(results);
            }
            slot.append(row);
        }
    }

    function scheduleDownloads(delay) {
        clearTimeout(queueTimer);
        if (queueVisible()) queueTimer = setTimeout(updateDownloads, delay);
    }

    function refreshDownloadsAfterGrab() {
        // Let the server's three-second queue cache expire before checking for the new item.
        refreshAfterGrabAt = Date.now() + 3100;
        scheduleDownloads(3100);
    }

    const runningDownloads = () => runningMovieDownloads(ctx.downloadItems);
    const dismissedAudioKey = "familyhub.movies.dismissedAudioJobs";
    function dismissedAudioJobs() {
        try {
            const list = JSON.parse(localStorage.getItem(dismissedAudioKey) ?? "[]");
            return Array.isArray(list) ? list.filter(id => typeof id === "string") : [];
        } catch { return []; }
    }

    function renderDownloadQueue() {
        const running = runningDownloads().filter(item => typeof item.name === "string" && item.name.trim());
        const jobs = new Map([...ctx.trackedDownloads.values()].map(job => [searchTitle(job.release), job]));
        const shown = new Set(running.map(item => item.name));
        const audioTargets = new Set();
        for (const job of audioJobs) {
            if (!job.item || audioTargets.has(job.item)) continue;
            audioTargets.add(job.item);
            if (audioJobRunning(job)) continue;
            if (job.state !== "Failed" && !job.results.some(result => result.state === "Failed")) continue;
            if (dismissedAudioJobs().includes(job.id)) continue;
            const key = "audio-job:" + job.id;
            shown.add(key);
            if (downloadRows.has(key)) continue;
            const tile = el("li"), title = el("strong", job.name);
            const detail = el("p", job.error || job.results.find(result => result.error)?.error || t("Could not add audio."));
            const feedback = el("p");
            tile.className = "movie-download-audio-failure";
            title.id = "movie-download-audio-" + ++downloadRowNumber;
            feedback.setAttribute("role", "status");
            const open = button(t("Choose another source"), async () => {
                if (open.getAttribute("aria-busy") === "true") return;
                const signal = downloadPanelRequest.signal;
                open.setAttribute("aria-busy", "true");
                feedback.textContent = "";
                try {
                    const item = await withinMovieLoad(bounded => request(`Items/${encodeURIComponent(job.item)}`, {}, undefined, bounded), signal);
                    if (signal.aborted) return;
                    if (item?.Id !== job.item) throw Error("Title unavailable");
                    addAudio(item, open, downloadsPanel, signal);
                } catch {
                    if (!signal.aborted) feedback.textContent = t("Could not open the audio picker. Try again.");
                } finally { open.removeAttribute("aria-busy"); }
            });
            open.setAttribute("aria-describedby", title.id);
            // A failed job stays until it is retried or dismissed; Dismiss is remembered on this device.
            const dismiss = button(t("Dismiss"), () => {
                const kept = dismissedAudioJobs().filter(id => audioJobs.some(other => other.id === id));
                try { localStorage.setItem(dismissedAudioKey, JSON.stringify([...kept, job.id].slice(-50))); } catch { /* storage full or blocked */ }
                // The queue removes the row and moves focus to the next row, Close, or the page when nothing is left.
                renderDownloadQueue();
            });
            dismiss.setAttribute("aria-describedby", title.id);
            const actions = el("div");
            actions.className = "movie-download-audio-actions";
            actions.append(open, dismiss);
            tile.append(title, detail, actions, feedback);
            downloadRows.set(key, {tile, open});
            queue.append(tile);
        }
        const finished = [...downloadRows.keys()].some(release => !shown.has(release));
        for (const entry of running) {
            const release = entry.name;
            const tracked = jobs.get(searchTitle(release));
            const tags = release.replaceAll("_", " ");
            const kind = releaseKind(tags);
            const tag = releaseSeason(tags);
            const span = releaseSeasons(tags);
            const allSeasons = tracked?.allSeasons ?? (kind === "Complete series");
            const first = span?.[0] ?? (tag ? Number(tag[1] ?? tag[3]) : undefined);
            const season = allSeasons ? undefined : tracked?.season ?? first;
            const cleaned = displayTitle(cleanResultTitle(release))
                .replace(/\s+(?:[|–—-]\s*)?(?:full|teljes)\s+(?:film|movie|hun|eng)\b.*$/i, "").trim();
            const year = / \(((?:19|20)\d{2})\)$/.exec(cleaned);
            const name = tracked?.item.Name ?? (year ? cleaned.slice(0, year.index) : cleaned);
            const seasons = tracked?.seasons ?? span;
            const label = season == null ? tracked?.item.Name ?? cleaned : `${name}, ${seasons?.[1] > season ?
                `Seasons ${season} to ${seasons[1]}` : season ? t("Season ") + season : t("Specials")}`;
            let row = downloadRows.get(release);
            if (!row) {
                const tile = el("li"), title = el("strong"), time = el("span"), bar = el("span");
                const open = button("", async () => {
                    if (open.getAttribute("aria-busy") === "true") return;
                    open.setAttribute("aria-busy", "true");
                    try { await ctx.openDownloadedTitle(row.job, open, downloadPanelRequest.signal); }
                    catch { ctx.homeStatus.textContent = t("Could not open the download. Try again."); }
                    finally { open.removeAttribute("aria-busy"); }
                });
                open.dataset.downloadRow = "";
                bar.className = "movie-download-progress";
                bar.setAttribute("role", "progressbar");
                bar.append(el("span"));
                time.id = "movie-download-time-" + ++downloadRowNumber;
                open.setAttribute("aria-describedby", time.id);
                open.append(title, time);
                tile.append(open, bar);
                row = {tile, open, title, time, bar};
                downloadRows.set(release, row);
                queue.append(tile);
            }
            const job = tracked ?? {
                item: {Id: "download-queue-" + searchTitle(release), Name: name, Type: kind ? "Series" : "Movie",
                    ProductionYear: year ? Number(year[1]) : undefined},
                season, seasons, allSeasons, episode: tag?.[2] ? Number(tag[2]) : undefined, release, last: entry
            };
            row.job = !job.item.TmdbPoster && typeof entry.poster === "string" && entry.poster.startsWith("https://")
                ? {...job, item: {...job.item, TmdbPoster: entry.poster}} : job;
            row.open.dataset.itemId = row.job.item.Id;
            const time = downloadRemaining(entry) || entry.state;
            if (row.title.textContent !== label) {
                row.title.textContent = label;
                row.open.setAttribute("aria-label", label);
                row.bar.setAttribute("aria-label", label + " download progress");
            }
            if (row.time.textContent !== time) row.time.textContent = time;
            const percent = downloadPercent(entry);
            row.bar.setAttribute("aria-valuenow", percent);
            row.bar.firstElementChild.style.transform = `scaleX(${percent / 100})`;
        }
        const count = shown.size;
        // The panel closes when nothing is left, so focus anywhere in the tray or the panel moves to the page
        // once the panel is closed (the open panel keeps the page behind it out of reach).
        const landOnPage = !count && (downloadTray.contains(document.activeElement) || downloadsPanel.contains(document.activeElement));
        for (const [release, row] of downloadRows) {
            if (shown.has(release)) continue;
            if (row.tile.contains(document.activeElement)) {
                const next = [...downloadRows].find(([key]) => shown.has(key))?.[1];
                (next?.open ?? closeDownloads).focus({preventScroll: true});
            }
            downloadRows.delete(release);
            row.tile.remove();
        }
        downloadTray.hidden = !count;
        if (!count) setDownloadPanel(false);
        if (landOnPage) {
            const landing = ctx.seriesView?.section.querySelector("h2") ?? (ctx.browse.hidden ? ctx.submit : ctx.browse);
            // A heading takes focus only with a tabindex.
            if (landing.tagName === "H2" && !landing.hasAttribute("tabindex")) landing.tabIndex = -1;
            landing.focus({preventScroll: true});
        }
        else {
            if (downloadCount.textContent !== String(count)) {
                downloadCount.textContent = count;
            }
            const failed = count - running.length;
            const label = `Downloads, ${running.length} active${failed ? `, ${failed} ${failed === 1 ? "needs" : "need"} attention` : ""}`;
            if (downloadToggle.getAttribute("aria-label") !== label) downloadToggle.setAttribute("aria-label", label);
            const total = running.reduce((sum, entry) => sum + downloadPercent(entry), 0);
            downloadToggle.style.setProperty("--download-percent", running.length ? total / running.length : 0);
            positionDownloadTray();
        }
        rememberDownloadActivity(preferenceViewer, Boolean(count));
        if (ctx.homeReady && (ctx.pendingCards.size || count || [...ctx.trackedDownloads.values()].some(job => job.queuedAt && !job.last)))
            ctx.renderHome();
        if (ctx.homeReady && (finished || [...ctx.pendingCards.values()].some(entry => entry.importUntil))) void ctx.refreshHome(true);
    }

    async function updateDownloads(bounded = life.signal) {
        if (!queueVisible() || checkingQueue) return;
        checkingQueue = true;
        if (Date.now() >= refreshAfterGrabAt) refreshAfterGrabAt = 0;
        let reply;
        try { reply = await boundedCall(bounded, "MovieDownloads"); } catch {}
        checkingQueue = false;
        if (!queueVisible()) return;
        const itemsAvailable = reply?.available && Array.isArray(reply.items);
        if (itemsAvailable) ctx.downloadItems = reply.items;
        let changed = false;
        const detailJob = ctx.seriesView?.job;
        const jobs = new Set(ctx.trackedDownloads.values());
        if (detailJob) jobs.add(detailJob);
        for (const job of jobs) {
            const entry = ctx.queueEntry(job);
            if (entry && entry !== job.last) {
                const {name, state, progress} = entry;
                const snapshot = {name, state, progress};
                if (JSON.stringify(snapshot) !== JSON.stringify(job.last)) {
                    job.last = snapshot;
                    changed ||= ctx.trackedDownloads.get(job.item.Id) === job;
                }
            }
        }
        if (changed) ctx.saveDownloads();
        ctx.updateReleaseProgress?.();
        if (itemsAvailable) {
            audioJobs = ctx.downloadItems.filter(item => Array.isArray(item.results));
            for (const job of audioJobs) {
                if (audioJobRunning(job)) pendingAudioJobs.add(job.id);
                else if (pendingAudioJobs.delete(job.id)) {
                    const title = job.results.length === 1 && job.results[0].title;
                    const message = job.state === "Added" ? (title ? t("Audio added to {0}.", title) : t("Audio track added.")) :
                        t("Open Downloads to choose another audio source.");
                    if ((document.fullscreenElement || document.webkitFullscreenElement) === player && ctx.playback.getCurrent()?.showJobToast)
                        ctx.playback.getCurrent().showJobToast(message);
                    else if (globalThis.FamilyHubNotices?.toast) globalThis.FamilyHubNotices.toast(message);
                    else ctx.homeStatus.textContent = message;
                }
            }
        }
        const cards = [...ctx.browseShelves.flatMap(shelf => [...shelf.cards.values()]), ...ctx.results.querySelectorAll("[data-download-key]")];
        for (const tile of cards) {
            const card = tile.dataset.downloadKey ? tile : tile.querySelector("[data-download-key]");
            if (card?.dataset.downloadKey) ctx.updateCardDownload(card);
        }
        if (ctx.seriesView) {
            ctx.seriesView.updateDownload?.();
            const job = ctx.seriesView.job;
            if (job && (ctx.seriesView.shouldPollLibrary?.() ||
                downloadPercent(ctx.queueEntry(job)) >= (ctx.seriesView.lastLibraryCheck ?? 10))) {
                ctx.seriesView.lastLibraryCheck = Math.min(100, downloadPercent(ctx.queueEntry(job)) + 10);
                void ctx.seriesView.refreshProgress?.();
            }
            for (const slot of ctx.seriesView.section.querySelectorAll(".movie-title-audio")) updateAudioJobSlot(slot);
        }
        renderDownloadQueue();
        if (refreshAfterGrabAt) scheduleDownloads(Math.max(0, refreshAfterGrabAt - Date.now()));
        else if (pendingAudioJobs.size || !library.hidden && (runningDownloads().length ||
            [...ctx.trackedDownloads.values()].some(job => downloadPercent(ctx.queueEntry(job)) < 100) ||
            [...ctx.pendingCards.values()].some(entry => entry.importUntil) ||
            ctx.seriesView?.shouldPollLibrary?.()))
            scheduleDownloads(downloadPollInterval);
    }

    const queueVisibility = () => scheduleDownloads(0);
    function mount() {
        if (session.downloads_enabled) library.append(downloadTray);
        const queueObserver = new MutationObserver(queueVisibility);
        queueObserver.observe(library, {attributes: true, attributeFilter: ["hidden"]});
        document.addEventListener("visibilitychange", queueVisibility, {signal: life.signal});
        life.signal.addEventListener("abort", () => { clearTimeout(queueTimer); queueObserver.disconnect(); });
    }

    Object.assign(ctx, {
        addAudio, downloadTray, downloadsPanel, downloadToggle, downloadRows,
        setDownloadPanel, positionDownloadTray, audioJobSlot, updateAudioJobSlot,
        scheduleDownloads, refreshDownloadsAfterGrab, renderDownloadQueue, updateDownloads,
        queueVisibility, abortDownloadPanel: () => downloadPanelRequest?.abort()
    });
    return { mount };
}

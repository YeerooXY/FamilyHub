import { text as t } from "./strings.js";
import { button, el, icon } from "./movie-dom.js";
import { readMoviePreferences } from "./movie-preferences.js";

// Get missing seasons (11 Dec 2026): the server plans the fewest downloads that hold every aired season the
// library lacks, preferring one complete pack. The plan shows in place, and one button sends every download.
export function seasonsLabel(numbers) {
    const sorted = [...numbers].sort((a, b) => a - b);
    if (sorted.length === 1) return t("Season {0}", sorted[0]);
    const run = sorted.every((number, index) => !index || number === sorted[index - 1] + 1);
    return run ? t("Seasons {0} to {1}", sorted[0], sorted.at(-1)) : t("Seasons {0}", sorted.join(", "));
}

function quality(height) {
    return height >= 2160 ? "4K" : height >= 1080 ? "1080p" : height >= 720 ? "720p" : "";
}

export function attachMissingSeasons(ctx, {item, actions, anchor, signal, onSent, fallbackFocus}) {
    const { call, preferenceViewer } = ctx;
    // A series outside the library has no seasons yet: the button fetches every aired season.
    const outside = Boolean(item.FamilyHubLookup);
    const open = button(outside ? t("Get all seasons") : t("Get missing seasons"), () => void find());
    open.className = "movie-title-shuffle movie-missing-open";
    open.prepend(icon("M12 4v11m-5-5 5 5 5-5M5 20h14"));
    open.hidden = true;
    actions.append(open);

    const panel = el("section"), heading = el("h3", outside ? t("All seasons") : t("Missing seasons")), status = el("p"), list = el("ol"), gaps = el("p");
    const footer = el("div");
    panel.className = "movie-missing";
    panel.hidden = true;
    heading.id = "movie-missing-title-" + item.Id;
    heading.tabIndex = -1;
    panel.setAttribute("aria-labelledby", heading.id);
    status.className = "movie-missing-status";
    status.setAttribute("role", "status");
    gaps.className = "movie-missing-gaps";
    footer.className = "movie-missing-actions";
    panel.append(heading, status, list, gaps, footer);
    anchor.before(panel);

    let series = null, owned = [], missing = outside ? null : [], plan = [], busy = false;
    const download = button("", () => void sendAll());
    download.className = "movie-missing-download";
    const retry = button(t("Try again"), () => void find());
    const close = button(t("Close"), () => {
        panel.hidden = true;
        (open.hidden ? fallbackFocus() : open).focus({preventScroll: true});
    });
    close.className = "movie-missing-close";

    function setBusy(node, value) {
        busy = value;
        node.setAttribute("aria-disabled", String(value));
        node.toggleAttribute("aria-busy", value);
    }

    function showStatus(text, spinning) {
        status.replaceChildren();
        if (spinning) {
            const spinner = el("span");
            spinner.className = "fh-spinner";
            spinner.setAttribute("aria-hidden", "true");
            status.append(spinner);
        }
        status.append(text);
    }

    async function find() {
        if (busy || series == null) return;
        setBusy(open, true);
        panel.hidden = false;
        list.replaceChildren();
        gaps.textContent = "";
        footer.replaceChildren(close);
        showStatus(missing ? t("Looking for {0}…", seasonsLabel(missing)) : t("Looking for every season…"), true);
        const reply = await call("MovieMissingSeasons", series, item.Name, owned).catch(() => null);
        setBusy(open, false);
        if (signal.aborted) return;
        if (!reply || reply.error || !Array.isArray(reply.plan)) {
            showStatus(reply?.error || t("The search did not finish. Try again."), false);
            footer.replaceChildren(retry, close);
            retry.focus({preventScroll: true});
            return;
        }
        plan = reply.plan;
        if (!reply.missing?.length) showStatus(t("Every aired season is already in your library."), false);
        else if (!plan.length) showStatus(t("No downloads found for {0}.", seasonsLabel(reply.missing)), false);
        else showStatus(plan.length === 1 ? t("One download holds {0}.", seasonsLabel(reply.missing.filter(n => !reply.not_found.includes(n))))
            : t("{0} downloads hold {1}.", plan.length, seasonsLabel(reply.missing.filter(n => !reply.not_found.includes(n)))), false);
        list.replaceChildren(...plan.map(row));
        gaps.textContent = reply.not_found?.length ? t("No download found for {0}.", seasonsLabel(reply.not_found)) : "";
        download.textContent = plan.length === 1 ? t("Download") : t("Download all {0}", plan.length);
        download.removeAttribute("aria-disabled");
        footer.replaceChildren(...(plan.length ? [download] : []), close);
        (plan.length ? download : heading).focus({preventScroll: true});
    }

    function row(release) {
        const entry = el("li"), label = el("strong", seasonsLabel(release.seasons)), name = el("span", release.title);
        const size = Number.isFinite(release.size) && release.size > 0 ? (release.size / 1e9).toFixed(1) : null;
        const meta = el("span", size ? t("{0} GB, {1} sharing", size, release.seeders ?? 0) : t("{0} sharing", release.seeders ?? 0));
        const badge = el("span", quality(release.height ?? 0)), state = el("span");
        name.className = "movie-missing-release";
        meta.className = "movie-missing-meta";
        badge.className = "movie-missing-quality";
        badge.hidden = !badge.textContent;
        state.className = "movie-missing-state";
        entry.append(label, name, meta, badge, state);
        return entry;
    }

    async function sendAll() {
        if (busy || !plan.length) return;
        setBusy(download, true);
        const prefs = readMoviePreferences(preferenceViewer);
        const options = [prefs.downloadAudio ?? false, prefs.downloadSubtitles ?? true];
        let sent = 0;
        for (const [index, release] of plan.entries()) {
            const state = list.children[index]?.querySelector(".movie-missing-state");
            if (state?.dataset.sent) { sent++; continue; }
            const reply = await call("MovieDownload", release.guid, release.indexerId, release.title, ...options).catch(() => null);
            if (signal.aborted) return;
            const ok = reply?.state === "sent";
            if (state) {
                state.textContent = ok ? t("Sent") : reply?.error || t("Not sent. Try again.");
                state.dataset.result = ok ? "sent" : "failed";
                if (ok) state.dataset.sent = "true";
            }
            sent += ok;
        }
        setBusy(download, false);
        if (sent) { ctx.refreshDownloadsAfterGrab?.(); onSent?.(); }
        if (sent === plan.length) {
            showStatus(t("Downloads started. The seasons appear in your library when they finish."), false);
            download.textContent = t("Downloads started");
            download.setAttribute("aria-disabled", "true");
        } else {
            showStatus(t("{0} of {1} downloads started. Try again for the rest.", sent, plan.length), false);
            download.textContent = t("Try again");
        }
        download.focus({preventScroll: true});
    }

    function update(next = {}) {
        if ("series" in next) series = next.series;
        if ("available" in next) {
            owned = [...next.available].filter(([, season]) => season.episodes.length).map(([number]) => number);
            missing = [...next.available].filter(([number, season]) => number > 0 && !season.episodes.length).map(([number]) => number);
        }
        const show = Boolean(ctx.session?.downloads_enabled && series && (!missing || missing.length));
        // Every season arrived while the button had focus: the seasons take focus over.
        if (!show && open === document.activeElement) fallbackFocus().focus({preventScroll: true});
        open.hidden = !show;
    }
    return {update};
}

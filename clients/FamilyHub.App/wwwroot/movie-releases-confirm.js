// Download confirmation and submission. The server adds subtitles and missing sound on its own.
import { text as t } from "./strings.js";
import { movieDialog } from "./movie-audio-ui.js";
import { appendSoundChip, chip, ratingBadge, releaseStats, upscaleWarning } from "./movie-releases-metadata.js";

export function confirmDownload(parent, opener, signal, identity, row, {icon, chainImages, palette, download}) {
    const form = document.createElement("form");
    form.className = "movie-confirm-form";
    const summary = document.createElement("div"), art = document.createElement("span"), poster = document.createElement("img");
    summary.className = "movie-confirm-summary";
    art.className = "movie-art movie-confirm-poster";
    art.setAttribute("aria-hidden", "true");
    poster.alt = "";
    poster.referrerPolicy = "no-referrer";
    chainImages(poster, identity.poster ? [identity.poster] : []);
    art.append(poster);
    const info = document.createElement("div"), title = document.createElement("h2");
    info.className = "movie-confirm-info";
    title.textContent = identity.title;
    title.className = "movie-confirm-title";
    const year = identity.year || row.name.match(/\((\d{4})\)$/)?.[1];
    if (year) title.append(chip("movie-confirm-year", year));
    const rating = ratingBadge(identity.official_rating);
    if (rating) title.append(rating);
    const pills = document.createElement("div"), stats = document.createElement("div");
    pills.className = stats.className = "movie-confirm-line";
    appendSoundChip(pills, row.sound, icon);
    pills.append(chip("movie-chip movie-release-quality", row.picture, row.quality.tier));
    if (row.upscaled) pills.append(upscaleWarning());
    for (const [, value, name, tone, level] of releaseStats(row)) {
        const cell = chip(`movie-release-${name}`, "");
        cell.append(chip(`movie-release-stat-value ${tone}`, value, level));
        stats.append(cell);
    }
    info.append(title, pills, stats);
    summary.append(art, info);
    form.append(summary);
    const buttons = document.createElement("div"), cancel = document.createElement("button"), submit = document.createElement("button");
    buttons.className = "movie-confirm-buttons";
    cancel.type = "button";
    cancel.textContent = t("Cancel");
    submit.type = "submit";
    submit.autofocus = true;
    submit.append(icon("M12 3v12m-5-5 5 5 5-5M5 20h14"), t("Download"));
    buttons.append(cancel, submit);
    form.append(buttons);
    const dialog = movieDialog(parent, opener, t("Confirm download"), signal,
        {content: form, initialFocus: submit, className: "movie-download-confirm"});
    void palette(identity.backdrop).then(colors => {
        if (colors) {
            dialog.style.setProperty("--movie-hero-start", colors[0]);
            dialog.style.setProperty("--movie-hero-end", colors[1]);
        }
    });
    let pending = false;
    cancel.onclick = () => { if (!pending) dialog.close(); };
    dialog.addEventListener("cancel", event => { if (pending) event.preventDefault(); });
    dialog.addEventListener("keydown", event => {
        if (event.key !== "Tab") return;
        if (pending || (event.shiftKey ? event.target === cancel : event.target === submit)) {
            event.preventDefault();
            (pending || event.shiftKey ? submit : cancel).focus();
        }
    });
    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (pending) return;
        pending = true;
        submit.focus({preventScroll: true});
        submit.setAttribute("aria-disabled", "true");
        cancel.disabled = true;
        await download(() => { if (dialog.open) dialog.close(); });
        if (dialog.open) dialog.close();
    });
}

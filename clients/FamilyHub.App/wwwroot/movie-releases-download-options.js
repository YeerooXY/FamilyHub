// Download confirmation, language preferences and submission.
import { text as t } from "./strings.js";
import { movieDialog } from "./movie-audio-ui.js";
import { appendSoundChip, chip, ratingBadge, releaseStats, upscaleWarning } from "./movie-releases-metadata.js";

export function downloadOptions(parent, opener, signal, identity, row, {icon, chainImages, palette, preferences, save, download}) {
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
    const options = document.createElement("div");
    options.className = "movie-confirm-options";
    const audioPath = "M11 5 6 9H3v6h3l5 4V5Zm4 4a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12";
    const subtitlesPath = "M4 5h16v11H9l-5 4V5Zm4 5h8M8 13h5";
    const defaults = preferences();
    const fields = [t("Hungarian audio"), t("Hungarian subtitles")].map((title, index) => {
        const label = document.createElement("label"), input = document.createElement("input");
        label.className = "movie-confirm-option";
        input.type = "checkbox";
        input.setAttribute("role", "switch");
        input.checked = defaults[index];
        const visual = chip("movie-confirm-switch", "");
        visual.setAttribute("aria-hidden", "true");
        label.append(icon(index ? subtitlesPath : audioPath), chip("", title), input, visual);
        options.append(label);
        return input;
    });
    const english = document.createElement("div"), englishLabel = chip("", t("English subtitles"));
    english.className = "movie-confirm-option";
    const note = document.createElement("small");
    note.textContent = t("Added automatically");
    englishLabel.append(note);
    const locked = chip("movie-confirm-switch movie-confirm-locked", "");
    locked.setAttribute("aria-hidden", "true");
    english.append(icon(subtitlesPath), englishLabel, locked);
    options.append(english);
    const buttons = document.createElement("div"), cancel = document.createElement("button"), submit = document.createElement("button");
    buttons.className = "movie-confirm-buttons";
    cancel.type = "button";
    cancel.textContent = t("Cancel");
    submit.type = "submit";
    submit.autofocus = true;
    submit.append(icon("M12 3v12m-5-5 5 5 5-5M5 20h14"), t("Download"));
    buttons.append(cancel, submit);
    form.append(options, buttons);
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
        if (pending || (event.shiftKey ? event.target === fields[0] : event.target === submit)) {
            event.preventDefault();
            (pending || event.shiftKey ? submit : fields[0]).focus();
        }
    });
    const choices = () => fields.map(input => input.checked);
    for (const field of fields) field.addEventListener("change", () => save(choices()));
    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (pending) return;
        pending = true;
        submit.focus({preventScroll: true});
        submit.setAttribute("aria-disabled", "true");
        cancel.disabled = true;
        fields.forEach(field => { field.disabled = true; });
        await download(choices(), () => { if (dialog.open) dialog.close(); });
        if (dialog.open) dialog.close();
    });
}

// Release rows, artwork lookups, list keyboard navigation and download actions.
import { fixed, locale, serverError, text as t } from "./strings.js";
import { appendSoundChip, ASSUMED_MBPS, chip, formatMinutes, gib, releaseKind, releaseStats, upscaleWarning } from "./movie-releases-metadata.js";
import { languageFlags } from "./movie-releases-languages.js";
import { confirmDownload } from "./movie-releases-confirm.js";
import { toggleDisclosure } from "./movie-releases-filters.js";

const sourceBadges = new Map([
    ["knaben", ["K", "#176b70"]],
    ["limetorrents", ["L", "#52731a"]],
    ["the pirate bay", ["TPB", "#57382a"]],
    ["1337x", ["13", "#a34313"]],
    ["therarbg", ["R", "#234a91"]],
    ["eztv", ["E", "#654490"]],
    ["ncore", ["n", "#a12f43"]],
    ["kickasstorrents.ws", ["KA", "#2f6b3a", "Kickass"]],
    ["kickasstorrents.to", ["KA", "#2f6b3a", "Kickass"]],
    ["uindex", ["U", "#3d5a99"]],
    ["torrentdownload", ["TD", "#7a4a1e"]]
]);
const sourcePalette = ["#16675a", "#344e82", "#754274", "#795022", "#375c4a", "#654b70"];

export function createReleaseRows({panel, list, signal, canDownload, download, icon, chainImages, palette,
    downloadProgress, watchLink, sourceIcon, searchTitle, titleHue, matchTitle, sharesPoster, getIdentity, getDetails}) {
    const artworkLookups = new Map();
    function loadRowArtwork(rows) {
        for (const row of rows) {
            if (row.site === "YouTube") continue;
            if (sharesPoster(row)) {
                row.setArtwork(getIdentity());
                continue;
            }
            const key = row.artKey;
            if (!artworkLookups.has(key) && artworkLookups.size < 6)
                artworkLookups.set(key, matchTitle(row.artTitle.title).catch(() => null));
            void artworkLookups.get(key)?.then(reply => {
                if (signal.aborted || !panel.isConnected || sharesPoster(row)) return;
                const exact = Array.isArray(reply?.matches) ? reply.matches.filter(match =>
                    typeof match?.title === "string" && searchTitle(match.title) === row.artKey &&
                    (!row.artTitle.year || Number(match.year) === Number(row.artTitle.year))) : [];
                const narrowed = exact.length > 1 && (row.episodes || releaseKind(row.title)) ?
                    exact.filter(match => match.kind === "tv") : exact;
                if (narrowed.length === 1) row.setArtwork(narrowed[0], true);
            });
        }
    }

    list.addEventListener("keydown", event => {
        if (event.altKey || event.ctrlKey || event.metaKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
        const row = event.target.closest(".movie-release");
        const visible = [...list.children].filter(item => !item.hidden);
        const next = visible[visible.indexOf(row) + (event.key === "ArrowDown" ? 1 : -1)];
        const target = next?.querySelector(event.target.matches(".movie-release-file") ? ".movie-release-file" :
            event.target.matches("a") ? "a" : ".movie-release-action") ?? next?.querySelector(".movie-release-action");
        if (!target) return;
        event.preventDefault();
        target.focus();
    });

    function renderRow(row, index) {
        const item = document.createElement("li");
        item.className = "movie-release";
        item.dataset.tier = row.tier;
        const youtube = row.site === "YouTube";
        if (youtube) item.dataset.source = row.site;
        const art = chip("movie-art movie-release-row-poster", "");
        const image = document.createElement("img");
        art.setAttribute("aria-hidden", "true");
        art.append(image);
        image.alt = "";
        image.decoding = "async";
        image.loading = "lazy";
        image.referrerPolicy = "no-referrer";
        const sourceBlock = document.createElement("div");
        sourceBlock.className = "movie-release-block";
        const quality = chip("movie-chip movie-release-quality", row.picture, row.quality.tier);
        const [, size4k, extra] = /^(4K) (.+)$/.exec(row.picture) ?? [];
        if (extra) quality.replaceChildren(size4k + " ", chip("movie-release-range", extra));
        quality.toggleAttribute("data-long", !extra && row.picture.length > 7);
        sourceBlock.append(quality);
        const head = document.createElement("div"), title = document.createElement("h3");
        head.className = "movie-release-head";
        title.className = "movie-release-title";
        title.textContent = row.name;
        const badges = document.createElement("div");
        badges.className = "movie-release-top";
        appendSoundChip(badges, row.sound, icon);
        if (row.upscaled) badges.append(upscaleWarning());
        if (row.kind) badges.append(chip("movie-release-kind", t(row.kind)));
        if (row.source && !row.picture.endsWith(row.source)) badges.append(chip("movie-release-source", row.source));
        const flags = languageFlags(row.languages);
        if (flags) badges.append(flags);
        const provider = row.site || row.indexer;
        if (provider) {
            const key = provider.toLowerCase();
            const [monogram, color, label = provider] = sourceBadges.get(key) ??
                [[...provider.toUpperCase()][0], sourcePalette[titleHue(key) % sourcePalette.length]];
            const source = document.createElement("div");
            source.className = "movie-release-indexer";
            source.id = `movie-release-indexer-${index}`;
            const disc = chip("movie-release-indexer-badge", "");
            disc.setAttribute("aria-hidden", "true");
            if (youtube) {
                disc.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="1.5" y="5" width="21" height="14" rx="4.5" fill="#FF0033"/><path d="M10 8.8v6.4l5.4-3.2z" fill="#fff"/></svg>';
            } else {
                disc.style.setProperty("--movie-source-color", color);
                const fallback = chip("movie-release-indexer-monogram", monogram);
                disc.append(fallback);
                if (Number.isInteger(row.indexerId) && row.indexerId > 0 && sourceIcon) {
                    const favicon = document.createElement("img");
                    favicon.alt = "";
                    favicon.hidden = true;
                    favicon.onload = () => { favicon.hidden = false; fallback.hidden = true; };
                    favicon.onerror = () => { favicon.hidden = true; fallback.hidden = false; };
                    disc.append(favicon);
                    void sourceIcon(row.indexerId).then(url => {
                        if (!signal.aborted && /^data:image\/(?:png|x-icon);base64,/.test(url)) favicon.src = url;
                    });
                }
            }
            source.append(chip("movie-visually-hidden", t("From ")), disc, chip("movie-release-indexer-name", label));
            item.setAttribute("aria-describedby", source.id);
            sourceBlock.append(source);
        }
        if (youtube) {
            const details = getDetails();
            const seconds = row.video.duration ?? row.video.seconds;
            const ratio = seconds / (details.runtime_minutes * 60);
            if (ratio > 0 && Number.isFinite(ratio) && !details.runtime_estimated) {
                const same = ratio >= .9 && ratio <= 1.1;
                const what = details.kind === "tv" ? (details.season == null ? "series" : "season") : "film";
                badges.append(chip("movie-youtube-match", same ? t("Same length") : `${ratio < .9 ? t("Shorter") : t("Longer")} than the ${what}`,
                    same ? "same" : "different"));
            }
            const views = row.video.view_count;
            const meta = [row.video.uploader || row.video.channel, formatMinutes(seconds / 60),
                Number.isFinite(views) ? t(views === 1 ? "{0} view" : "{0} views", views.toLocaleString(locale() ?? "en")) : ""].filter(Boolean).join(", ");
            if (meta) head.append(chip("movie-web-meta", meta));
        }
        head.prepend(title, badges);
        const pickNote = document.createElement("p");
        pickNote.className = "movie-release-pick";
        pickNote.hidden = true;
        const pickLabel = chip("movie-release-pick-label", ""), pickDetail = chip("movie-release-pick-detail", "");
        pickNote.append(pickLabel, pickDetail);
        head.prepend(pickNote);
        row.item = item;
        row.pickNote = pickNote;
        row.pickLabel = pickLabel;
        row.pickDetail = pickDetail;

        const file = document.createElement("button"), raw = document.createElement("div");
        file.type = "button";
        file.className = "movie-release-file movie-release-icon";
        file.setAttribute("aria-label", t("File name for {0}", row.name));
        file.setAttribute("aria-expanded", "false");
        raw.id = `movie-release-file-${index}`;
        raw.className = "movie-release-name movie-release-disclosure";
        raw.setAttribute("aria-hidden", "true");
        raw.setAttribute("inert", "");
        file.setAttribute("aria-controls", raw.id);
        file.append(icon("M5 9l7 7 7-7"));
        file.addEventListener("click", () => toggleDisclosure(file, raw));
        const rawContent = document.createElement("div"), rawName = document.createElement("div");
        rawName.textContent = row.fileName;
        rawContent.append(rawName);
        raw.append(rawContent);
        const warnings = [row.mismatch ? t("This file is unusually small for a 1080p video of this length.") : "",
            row.size > 40 * gib ? t("This file uses over 40 GB of server space.") : ""].filter(Boolean);
        if (warnings.length) head.append(chip("movie-release-note", warnings.join(" ")));
        if (!youtube) head.append(file);

        const stat = ([name, value, className, tone, level]) => {
            const cell = document.createElement("div");
            cell.className = `movie-release-stat movie-release-${className}`;
            cell.append(chip("movie-release-stat-label", name), chip(`movie-release-stat-value ${tone}`, value, level));
            return cell;
        };
        const [size, time, health] = releaseStats(row).map(stat);
        time.title = t("Estimated from size and the number of people sharing the file, assuming a {0} Mbps connection.", ASSUMED_MBPS);
        if (row.seeders !== null) health.title = `${row.seeders} ${row.seeders === 1 ? "person shares" : "people share"} this file`;

        const action = document.createElement("button"), progress = document.createElement("progress");
        const receipt = chip("movie-release-receipt movie-visually-hidden", "");
        receipt.setAttribute("role", "status");
        action.type = "button";
        action.className = "movie-release-action";
        progress.className = "movie-release-progress";
        progress.max = 1;
        progress.setAttribute("aria-label", t("Download progress for {0}", row.name));
        progress.hidden = true;
        const label = () => youtube ? row.name : row.episodes ? `${row.name}, ${row.kind}`
            : `${row.name}, ${row.quality.label}, ${row.size ? t("{0} GB", fixed(row.size / gib, 1)) : t("size unknown")}`;
        const allowed = canDownload && (row.guid || row.site && (row.url || row.episodes));
        const actionLabel = chip("movie-release-action-label", "");
        action.append(icon("M12 3v12m-5-5 5 5 5-5M5 20h14"), actionLabel);
        row.updateProgress = () => {
            if (!row.sent) return;
            const fraction = downloadProgress(row);
            if (fraction != null) progress.value = fraction;
        };
        const updateAction = () => {
            const text = row.sent ? t("Added") : row.pending ? t("Sending…") : row.failed ? t("Try again") : t("Download");
            actionLabel.textContent = text;
            action.setAttribute("aria-label", `${text} ${label()}`);
            if (!allowed || row.pending || row.sent) action.setAttribute("aria-disabled", "true");
            else action.removeAttribute("aria-disabled");
            if (allowed && row.guid && !row.site && !row.sent) action.setAttribute("aria-haspopup", "dialog");
            else action.removeAttribute("aria-haspopup");
            progress.hidden = !row.sent;
            row.updateProgress();
        };
        if (!allowed) action.title = canDownload ? t("Search again to get a download reference.") : t("Ask the server owner to enable downloads for your profile.");
        updateAction();
        const send = async (selectedIdentity, close) => {
            row.pending = true;
            receipt.classList.add("movie-visually-hidden");
            receipt.textContent = "";
            updateAction();
            let reply;
            try { reply = await download(row, selectedIdentity, action, close); } catch {}
            if (signal.aborted) return;
            row.pending = false;
            row.sent = reply?.state === "sent";
            row.failed = !row.sent;
            updateAction();
            receipt.classList.toggle("movie-visually-hidden", row.sent);
            receipt.textContent = row.sent ? (reply.opened ? "" : t("Added {0} to the download queue.", row.name))
                : serverError(reply, t("Could not confirm the download. Return to Movies & TV and check Downloading before trying again."));
        };
        action.addEventListener("click", () => {
            // A closed dialog can still be waiting for its close event.
            if (action.getAttribute("aria-disabled") === "true" || panel.querySelector("dialog[open]")) return;
            const selectedIdentity = releaseIdentity();
            if (row.site) { action.focus(); void send(selectedIdentity); }
            else confirmDownload(panel, action, signal, selectedIdentity, row,
                {icon, chainImages, palette, download: close => send(selectedIdentity, close)});
        });
        // A recommended card downloads from anywhere on the card. The press and the release can land on different
        // layers of the card, which the browser reports as a click on the card itself, so the card listens too.
        item.addEventListener("click", event => {
            if (!list.hasAttribute("data-recommending") || event.target.closest("button, a, summary, input")) return;
            action.click();
        });
        const actions = document.createElement("div");
        actions.className = "movie-release-actions";
        if (youtube) actions.append(watchLink(row.url));
        actions.append(action, progress, receipt);
        const releaseIdentity = () => sharesPoster(row) ? getIdentity() : {
            ...row.artTitle, kind: releaseKind(row.title) ? "tv" : "movie", ...row.match, tmdb_id: row.match?.id
        };
        row.setArtwork = (match, alternate = false) => {
            const name = match?.title ?? row.artTitle.title;
            art.dataset.initial = [...name][0]?.toUpperCase() ?? "";
            art.style.setProperty("--art-hue", titleHue(name));
            const source = match?.poster;
            if ((image.getAttribute("src") ?? "") !== (source ?? "")) chainImages(image, source ? [source] : []);
            if (alternate) {
                row.match = match;
                row.name = match.title + (row.episodes ? `, Season ${row.season}` :
                    row.artTitle.year ? ` (${row.artTitle.year})` : "");
                title.textContent = row.name;
                file.setAttribute("aria-label", t("File name for ") + row.name);
                progress.setAttribute("aria-label", t("Download progress for {0}", row.name));
                updateAction();
            }
        };
        if (youtube) row.setArtwork({poster: row.video.thumbnail?.startsWith?.("https://") ? row.video.thumbnail : null});
        else row.setArtwork(sharesPoster(row) ? getIdentity() : null);
        item.append(art, sourceBlock, head, size, time, health, actions);
        if (!youtube) item.append(raw);
        return item;
    }
    return {loadRowArtwork, renderRow};
}

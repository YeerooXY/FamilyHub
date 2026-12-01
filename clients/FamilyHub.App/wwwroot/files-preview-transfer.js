// File previews, object URLs and native reads and downloads.
import { text as t } from "./strings.js";
import { button, bytes, el, previewKind, PREVIEW_LIMIT, DOWNLOAD, SHARE } from "./files-dom.js";

const BACK = "m15 5-7 7 7 7";
const FORWARD = "m9 5 7 7-7 7";

function blobFromDataUrl(url) {
    const comma = url.indexOf(",");
    const mime = url.slice(5, url.indexOf(";"));
    const binary = atob(url.slice(comma + 1));
    const data = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i);
    return new Blob([data], { type: mime });
}

export function createFilesPreviewTransfer({ root, app, signal, here, getSpace, getNavigation,
    day, shown, openSheet, shareSheet, status }) {
    async function readFile(entry, limit) {
        const url = await app.invokeMethodAsync("FilesRead", getSpace(), here(entry.name), limit).catch(() => "");
        return url ? blobFromDataUrl(url) : null;
    }

    // ---- in-app preview: pictures and plain text open here; every other type downloads ----
    async function openPreview(entry, opener) {
        const siblings = shown().files.filter((file) => previewKind(file.name) && file.size <= PREVIEW_LIMIT[previewKind(file.name)]);
        let at = Math.max(0, siblings.findIndex((file) => file.name === entry.name));
        const { body, card, close } = openSheet(entry.name, opener);
        card.classList.add("files-preview");
        close.setAttribute("aria-label", t("Close preview"));
        const stage = el("div", "files-stage"), caption = el("p", "files-note");
        stage.setAttribute("role", "img");
        caption.setAttribute("role", "status");
        const previous = button("files-quiet files-icon-button", undefined, BACK), next = button("files-quiet files-icon-button", undefined, FORWARD);
        previous.setAttribute("aria-label", t("Previous file")); next.setAttribute("aria-label", t("Next file"));
        const save = button("files-primary", t("Download"), DOWNLOAD), share = button("files-quiet", t("Share link"), SHARE);
        const controls = el("div", "files-preview-actions");
        controls.append(previous, next, el("span", "files-grow"), save, share);
        body.append(stage, caption, controls);
        let urls = [], request = 0;
        const clear = () => { for (const url of urls) URL.revokeObjectURL(url); urls = []; };
        const observer = new MutationObserver(() => { if (!card.isConnected) { clear(); observer.disconnect(); } });
        observer.observe(root, { childList: true });
        async function show() {
            const file = siblings[at] ?? entry, mine = ++request, kind = previewKind(file.name);
            card.setAttribute("aria-label", file.name);
            card.querySelector("h2").textContent = file.name;
            stage.setAttribute("aria-label", file.name);
            stage.replaceChildren(el("p", "files-note", t("Loading preview…")));
            caption.textContent = `${bytes(file.size)}, ${day.format(new Date(file.modified * 1000))}${siblings.length > 1 ? `, ${at + 1} of ${siblings.length}` : ""}`;
            previous.setAttribute("aria-disabled", String(at === 0)); next.setAttribute("aria-disabled", String(at >= siblings.length - 1));
            save.onclick = () => download(file, save);
            share.onclick = () => shareSheet(file, share);
            const blob = await readFile(file, PREVIEW_LIMIT[kind]);
            if (mine !== request || !card.isConnected) return;
            clear();
            if (!blob) { stage.replaceChildren(el("p", "files-error", t("This file could not be opened here. Download it instead."))); return; }
            if (kind === "image") {
                const url = URL.createObjectURL(blob); urls.push(url);
                const image = el("img", "files-large"); image.alt = file.name; image.src = url;
                image.onerror = () => stage.replaceChildren(el("p", "files-error", t("This picture format cannot be shown here. Download it instead.")));
                stage.removeAttribute("role"); stage.replaceChildren(image);
            } else {
                const text = await blob.text();
                const pre = el("pre", "files-text", text);
                pre.tabIndex = 0; pre.setAttribute("aria-label", t("Contents of {0}", file.name));
                stage.removeAttribute("role"); stage.replaceChildren(pre);
            }
        }
        const step = (by) => {
            const target = at + by;
            if (target < 0 || target >= siblings.length) return;
            at = target; show();
        };
        previous.onclick = () => step(-1); next.onclick = () => step(1);
        card.addEventListener("keydown", (event) => {
            if (event.target.matches("input, select, textarea")) return;
            if (event.key === "ArrowLeft") { event.preventDefault(); step(-1); }
            else if (event.key === "ArrowRight") { event.preventDefault(); step(1); }
        });
        save.focus();
        await show();
    }

    // ---- download runs in .NET (file system, picker) ----
    async function download(entry, opener) {
        const location = getNavigation();
        const previousFocus = document.activeElement;
        status.textContent = t("Downloading {0}…", entry.name);
        let result;
        try { result = await app.invokeMethodAsync("FilesDownload", getSpace(), here(entry.name), entry.name); }
        catch { result = t("Could not download {0}. Try again.", entry.name); }
        if (signal.aborted || location !== getNavigation()) return;
        status.textContent = result;
        if (opener.isConnected && document.activeElement === previousFocus) opener.focus();
    }
    return { openPreview, readFile, download };
}

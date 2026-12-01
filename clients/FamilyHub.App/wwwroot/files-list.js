// File tabs, breadcrumbs, filtering, selection, tiles and thumbnails.
import { locale, text as t } from "./strings.js";
import { button, bytes, el, icon, kindOf, previewKind, PREVIEW_LIMIT, DOWNLOAD, FOLDER, SHARE } from "./files-dom.js";

const SEARCH = "m21 21-4.3-4.3M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z";
const GRID = "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z";
const ROWS = "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01";
const TRASH = "M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3";
const CLOSE = "m5 5 14 14M19 5 5 19";
const CHECK = "m5 12 5 5L20 7";
const THUMB_LIMIT = 10 * 1024 * 1024;
const SORTS = [["newest", "Newest first"], ["oldest", "Oldest first"], ["name", "Name A to Z"], ["size", "Largest first"]];
const SORT_BY = {
    newest: (a, b) => b.modified - a.modified,
    oldest: (a, b) => a.modified - b.modified,
    name: (a, b) => a.name.localeCompare(b.name, locale(), { numeric: true, sensitivity: "base" }),
    size: (a, b) => b.size - a.size,
};
const VIEW_KEY = "familyhub.files.view";

export function createFilesList({ root, toolbar, tabButtons, status, outage, progress, day, emptyUpload,
    getSpace, getPath, getEntries, navigate, here, readFile, openPreview, download, openMenu, menuContains, shareSheet, deleteMany }) {
    let tileCount = 0;
    const selected = new Set();
    const thumbnails = new Map();
    const waiting = [];
    let running = 0, drawing = 0, seen = null;
    let view = "grid";
    try { view = localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid"; } catch { /* storage can be unavailable */ }

    const crumbs = el("nav", "files-crumbs");
    crumbs.setAttribute("aria-label", t("Folder"));
    const finder = el("div", "files-finder");
    const tools = el("div", "files-tools");
    const searchBox = el("label", "files-search");
    const search = el("input");
    search.type = "search"; search.placeholder = t("Search this folder"); search.autocomplete = "off"; search.enterKeyHint = "search";
    search.setAttribute("aria-label", t("Search this folder"));
    searchBox.append(icon(SEARCH), search);
    const sort = el("select", "files-sort");
    sort.setAttribute("aria-label", t("Sort files"));
    for (const [value, label] of SORTS) { const o = el("option", "", t(label)); o.value = value; sort.append(o); }
    const views = el("div", "files-views");
    views.setAttribute("role", "group"); views.setAttribute("aria-label", t("View"));
    const viewButtons = {};
    for (const [key, label, shape] of [["grid", t("Grid view"), GRID], ["list", t("List view"), ROWS]]) {
        const b = button("files-view", undefined, shape);
        b.setAttribute("aria-label", label); b.title = label; b.dataset.view = key;
        viewButtons[key] = b; views.append(b);
    }
    tools.append(searchBox, sort, views);
    finder.append(crumbs, tools);

    const noMatch = el("p", "files-note");
    noMatch.setAttribute("role", "status");
    const folderHeading = el("h2", "files-heading", t("Folders"));
    const folders = el("ul", "files-folders");
    folders.setAttribute("aria-label", t("Folders"));
    const fileHeading = el("h2", "files-heading", t("Files"));
    const list = el("ul", "files-list");
    list.setAttribute("aria-label", t("Files"));
    const selbar = el("div", "files-selbar");
    selbar.setAttribute("role", "region"); selbar.setAttribute("aria-label", t("Selected files")); selbar.hidden = true;
    const selCount = el("span", "files-count");
    selCount.setAttribute("role", "status");
    const selDownload = button("files-quiet files-icon-button", undefined, DOWNLOAD);
    selDownload.setAttribute("aria-label", t("Download selected files")); selDownload.title = t("Download");
    const selShare = button("files-quiet", t("Share link"), SHARE);
    const selDelete = button("files-quiet", t("Delete"), TRASH);
    const selClear = button("files-quiet files-icon-button", undefined, CLOSE);
    selClear.setAttribute("aria-label", t("Clear selection")); selClear.title = t("Clear selection");
    selbar.append(selCount, selDownload, selShare, selDelete, selClear);
    const empty = el("div", "files-empty");
    empty.hidden = true;
    const illustration = el("div", "files-empty-art");
    illustration.append(icon(FOLDER));
    const emptyText = el("p");
    emptyText.setAttribute("role", "status");
    empty.append(illustration, emptyText, emptyUpload);
    root.append(toolbar, finder, status, outage.card, progress, noMatch, folderHeading, folders, fileHeading, list, empty, selbar);
    const currentCrumb = () => crumbs.querySelector("[aria-current]");

    // ---- listing ----
    function drawTabs() {
        const space = getSpace();
        for (const [key, b] of Object.entries(tabButtons)) { b.setAttribute("aria-selected", String(key === space)); b.tabIndex = key === space ? 0 : -1; }
    }
    function drawCrumbs() {
        crumbs.replaceChildren();
        const path = getPath();
        const parts = path ? path.split("/") : [];
        const make = (label, target, current) => {
            const b = button("files-crumb", label);
            if (current) b.setAttribute("aria-current", "page");
            b.onclick = () => navigate(getSpace(), target);
            return b;
        };
        crumbs.append(make(getSpace() === "mine" ? t("My files") : t("Family"), "", !parts.length));
        parts.forEach((part, i) => {
            crumbs.append(icon("m9 5 7 7-7 7"), make(part, parts.slice(0, i + 1).join("/"), i === parts.length - 1));
        });
    }
    function drawLocation() {
        drawTabs(); drawCrumbs();
    }
    // Folders first by name, then files in the chosen order. The search box filters this folder only.
    function shown() {
        const needle = search.value.trim().toLocaleLowerCase();
        const entries = getEntries();
        const matches = needle ? entries.filter((entry) => entry.name.toLocaleLowerCase().includes(needle)) : entries;
        return {
            dirs: matches.filter((entry) => entry.type === "dir").sort(SORT_BY.name),
            files: matches.filter((entry) => entry.type !== "dir").sort(SORT_BY[sort.value]),
            needle,
        };
    }
    function tile(entry) {
        const folder = entry.type === "dir";
        const kind = kindOf(entry.name);
        const row = el("li", folder ? "files-tile files-folder-tile" : `files-tile files-kind-${kind.key}`);
        const main = button("files-name");
        const more = button("files-more", undefined, "M6 12a1 1 0 1 0-2 0 1 1 0 1 0 2 0m7 0a1 1 0 1 0-2 0 1 1 0 1 0 2 0m7 0a1 1 0 1 0-2 0 1 1 0 1 0 2 0");
        main.dataset.name = entry.name;
        main.title = entry.name;
        const art = el("span", folder ? "files-thumb files-folder-icon" : "files-thumb");
        art.append(icon(folder ? FOLDER : kind.icon));
        const name = el("span", "files-label", entry.name);
        const meta = el("span", "files-meta", folder ? t("Folder") : bytes(entry.size));
        meta.append(el("span", "", day.format(new Date(entry.modified * 1000))));
        main.append(art, name, meta);
        const preview = !folder && previewKind(entry.name) && entry.size <= PREVIEW_LIMIT[previewKind(entry.name)];
        main.setAttribute("aria-label", folder ? t("Open folder {0}", entry.name) : preview ? t("Preview {0}", entry.name) : t("Download {0}", entry.name));
        meta.id = `files-meta-${tileCount++}`;
        main.setAttribute("aria-describedby", meta.id);
        main.onclick = () => folder ? navigate(getSpace(), here(entry.name)) : preview ? openPreview(entry, main) : download(entry, main);
        more.setAttribute("aria-label", t("Actions for {0}", entry.name));
        more.setAttribute("aria-haspopup", "menu"); more.setAttribute("aria-expanded", "false");
        more.onclick = () => openMenu(entry, more);
        row.append(main);
        if (!folder) {
            const pick = el("button", "files-pick");
            pick.type = "button"; pick.setAttribute("role", "checkbox");
            pick.setAttribute("aria-label", t("Select {0}", entry.name));
            pick.append(el("span", "files-pick-box"));
            pick.firstChild.append(icon(CHECK));
            pick.onclick = () => toggle(entry.name);
            row.append(pick);
            row.classList.toggle("is-selected", selected.has(entry.name));
            pick.setAttribute("aria-checked", String(selected.has(entry.name)));
            if (kind.key === "image" && entry.size <= THUMB_LIMIT) { row.dataset.thumb = "1"; seen?.observe(row); }
        }
        row.append(more);
        row.entry = entry;
        return row;
    }
    function draw() {
        const token = ++drawing;
        seen?.disconnect();
        waiting.length = 0;
        seen = "IntersectionObserver" in window ? new IntersectionObserver((hits) => {
            for (const hit of hits) if (hit.isIntersecting) { seen.unobserve(hit.target); thumbnail(hit.target, token); }
        }, { rootMargin: "240px" }) : null;
        const { dirs, files, needle } = shown();
        folders.replaceChildren(...dirs.map(tile));
        list.replaceChildren(...files.map(tile));
        folderHeading.hidden = !dirs.length;
        fileHeading.hidden = !files.length || !dirs.length;
        root.classList.toggle("files-as-list", view === "list");
        for (const [key, b] of Object.entries(viewButtons)) b.setAttribute("aria-pressed", String(key === view));
        const entries = getEntries();
        for (const name of [...selected]) if (!entries.some((entry) => entry.name === name)) selected.delete(name);
        drawSelection();
        return { needle, found: dirs.length + files.length };
    }

    // ---- thumbnails: the .NET side fetches the bytes with the signed-in session; small copies are cached per file ----
    function pump() {
        while (running < 2 && waiting.length) {
            const job = waiting.shift();
            running++;
            job().catch(() => {}).finally(() => { running--; pump(); });
        }
    }
    function thumbnail(node, token) {
        const entry = node.entry;
        const key = `${getSpace()}/${here(entry.name)}/${entry.modified}`;
        const place = (url) => {
            if (!url || token !== drawing || !node.isConnected) return;
            const image = el("img", "files-photo");
            image.alt = ""; image.decoding = "async"; image.src = url;
            image.onerror = () => image.remove();
            node.querySelector(".files-thumb").prepend(image);
            node.classList.add("has-photo");
        };
        if (thumbnails.has(key)) { place(thumbnails.get(key)); return; }
        waiting.push(async () => {
            if (token !== drawing) return;
            const blob = await readFile(entry, THUMB_LIMIT);
            if (!blob) return;
            let url = "";
            try {
                const bitmap = await createImageBitmap(blob);
                const scale = Math.min(1, 360 / bitmap.width);
                const canvas = document.createElement("canvas");
                canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
                canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
                bitmap.close?.();
                const small = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
                if (small) url = URL.createObjectURL(small);
            } catch { /* a format this device cannot decode keeps its type tile */ }
            if (url) thumbnails.set(key, url);
            place(url);
        });
        pump();
    }

    // ---- selection ----
    function toggle(name) {
        if (!selected.delete(name)) selected.add(name);
        const row = list.querySelector(`.files-name[data-name="${CSS.escape(name)}"]`)?.parentElement;
        row?.classList.toggle("is-selected", selected.has(name));
        row?.querySelector(".files-pick")?.setAttribute("aria-checked", String(selected.has(name)));
        drawSelection();
    }
    function drawSelection() {
        const count = selected.size;
        selbar.hidden = !count;
        root.classList.toggle("has-selection", count > 0);
        selCount.textContent = count ? t("{0} selected", count) : "";
        selShare.hidden = count !== 1;
    }
    const selectedEntries = () => getEntries().filter((entry) => selected.has(entry.name));
    function clearSelection(focusBack) {
        const first = [...selected][0];
        selected.clear();
        redraw();
        if (focusBack) (list.querySelector(`.files-name[data-name="${CSS.escape(first ?? "")}"]`) ?? search).focus();
    }
    // The search result message is announced once per pause in typing, never per key.
    function redraw() {
        const { needle, found } = draw();
        noMatch.textContent = needle && !found && getEntries().length ? t("Nothing in this folder matches “{0}”.", search.value.trim()) : "";
    }
    let typing = 0;
    search.addEventListener("input", () => { clearTimeout(typing); typing = setTimeout(redraw, 250); });
    search.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); clearTimeout(typing); redraw(); search.blur(); } });
    sort.addEventListener("change", redraw);
    for (const [key, b] of Object.entries(viewButtons)) {
        b.onclick = () => {
            view = key;
            try { localStorage.setItem(VIEW_KEY, key); } catch { /* storage can be unavailable */ }
            redraw();
        };
    }
    selDownload.onclick = async () => {
        for (const entry of selectedEntries()) await download(entry, selDownload);
    };
    selShare.onclick = () => { const [entry] = selectedEntries(); if (entry) shareSheet(entry, selShare); };
    selDelete.onclick = () => deleteMany(selectedEntries(), selDelete);
    selClear.onclick = () => clearSelection(true);

    // Arrow keys move between tiles; Up and Down step by one row of the visible grid, and the list continues into the folders.
    function arrows(event) {
        const tile = event.target.closest(".files-tile");
        if (!tile || menuContains(event.target)) return;
        const siblings = [...tile.parentElement.children];
        const columns = view === "list" ? 1 : getComputedStyle(tile.parentElement).gridTemplateColumns.split(" ").length;
        const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[event.key];
        if (!offset) return;
        event.preventDefault();
        const index = siblings.indexOf(tile);
        let next = siblings[index + offset];
        if (!next && offset > 0 && tile.parentElement === folders) next = list.children[0];
        if (!next && offset < 0 && tile.parentElement === list) next = folders.lastElementChild;
        const part = event.target.matches(".files-more") ? ".files-more" : event.target.matches(".files-pick") ? ".files-pick" : ".files-name";
        (next?.querySelector(part) ?? next?.querySelector(".files-name"))?.focus();
    }
    folders.addEventListener("keydown", arrows);
    list.addEventListener("keydown", arrows);

    function reset() {
        selected.clear(); search.value = ""; noMatch.textContent = "";
        list.replaceChildren(); folders.replaceChildren();
        folderHeading.hidden = fileHeading.hidden = true;
        drawSelection();
    }

    function close() {
        seen?.disconnect(); waiting.length = 0;
        for (const url of thumbnails.values()) URL.revokeObjectURL(url);
        thumbnails.clear();
    }

    return {
        currentCrumb, drawLocation, shown, redraw, reset, clearSelection, close, search, empty, emptyText,
        removeSelection: (name) => selected.delete(name)
    };
}

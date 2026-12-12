import { locale, serverError, text as t } from "./strings.js";

// Files: the family's shared folder and each profile's private folder, with share links.
// This module owns the screen. The .NET side owns the network, the file picker and the clipboard: it answers
// `FilesCall` (JSON endpoints), `FilesUpload`, `FilesDownload`, `FilesCopy` and `FilesShare`.

import { createServiceStatus } from "./service-status.js";
import { button, el, FOLDER, UPLOAD } from "./files-dom.js";
import { createFilesActions } from "./files-actions.js";
import { createFilesList } from "./files-list.js";
import { createFilesPreviewTransfer } from "./files-preview-transfer.js";
import { createFilesShare } from "./files-share.js";

function errorText(value, fallback = t("That did not work. Try again.")) {
    return typeof value === "string" && value.trim() &&
        !/\b(?:HTTP(?:\/\d(?:\.\d)?)?|status(?: code)?|error)\s*[:(]?\s*[1-5]\d{2}\b|^\s*[1-5]\d{2}(?:\s|:|$)/i.test(value) ? value : fallback;
}

export function openFiles(host, app, viewer) {
    const day = new Intl.DateTimeFormat(locale(), { day: "numeric", month: "short", year: "numeric" });
    const stamp = new Intl.DateTimeFormat(locale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    const life = new AbortController();
    let space = "mine", path = "", entries = [];
    let navigation = 0, listing = 0, uploadNavigation, busy = false;

    const root = el("div", "files");
    host.replaceChildren(root);

    // Older servers return the folder conflict as text.
    async function call(method, url, json) {
        let reply;
        try { reply = JSON.parse(await app.invokeMethodAsync("FilesCall", method, url, json === undefined ? null : JSON.stringify(json))); }
        catch { return { ok: false, unavailable: true, error: t("The server did not answer. Check the connection and try again.") }; }
        let body = null;
        try { body = reply.body ? JSON.parse(reply.body) : null; } catch { /* a non-JSON body */ }
        if (reply.status >= 200 && reply.status < 300) return { ok: true, body };
        const error = errorText(body?.error);
        return { ok: false, unavailable: reply.status === 0 || reply.status >= 500,
            notEmpty: body?.code === "folder_not_empty" || /not empty/i.test(body?.error ?? ""),
            error: serverError({code: body?.code, error}, error) };
    }
    const q = (p) => encodeURIComponent(p);
    const here = (name) => (path ? path + "/" : "") + name;
    const getSpace = () => space, getPath = () => path, getNavigation = () => navigation;
    const getSpaceLabel = () => spaceLabels[space] ?? space;
    const getEntries = () => entries;

    // ---- layout ----
    const toolbar = el("div", "files-toolbar");
    const tabs = el("div", "files-tabs");
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", t("Whose files"));
    const tabButtons = {}, spaceLabels = { mine: t("My files"), family: t("Family") };
    function addTab(key, label) {
        const b = el("button", "files-tab", label);
        b.type = "button"; b.setAttribute("role", "tab"); b.dataset.space = key;
        b.setAttribute("aria-selected", String(key === space)); b.tabIndex = key === space ? 0 : -1;
        b.onclick = () => { if (space !== key) navigate(key, "", b); };
        tabButtons[key] = b; tabs.append(b);
    }
    for (const [key, label] of Object.entries(spaceLabels)) addTab(key, label);
    // Imported folders the server opens to this profile only, such as an old drive (12 Dec 2026).
    function addSpaces(list) {
        for (const item of Array.isArray(list) ? list : []) {
            if (typeof item?.space !== "string" || tabButtons[item.space]) continue;
            spaceLabels[item.space] = t(String(item.label || item.space));
            addTab(item.space, spaceLabels[item.space]);
        }
    }
    const toolbarActions = el("div", "files-actions");
    const upload = button("files-primary", t("Upload files"), UPLOAD);
    const newFolder = button("files-quiet", t("New folder"), FOLDER + "M12 11v6m-3-3h6");
    const linksButton = button("files-quiet", t("Your links"), "m10 13 4-4M8 16l-1 1a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0m2 8a3.5 3.5 0 0 0 5 0l4-4a3.5 3.5 0 0 0-5-5l-1 1");
    toolbarActions.append(upload, newFolder, linksButton);
    toolbar.append(tabs, toolbarActions);
    const status = el("p", "files-status"); status.setAttribute("role", "status");
    const outage = createServiceStatus({
        detail: t("Reconnect to load this folder."), label: t("Retry folder listing"), retry: () => load(),
        focus: () => fileList.currentCrumb() || tabButtons[space], automatic: true, fullSection: true
    });
    const progress = el("div", "files-progress"); progress.hidden = true;
    progress.setAttribute("role", "progressbar"); progress.setAttribute("aria-valuemin", "0"); progress.setAttribute("aria-valuemax", "100");
    const bar = el("span", "files-progress-fill"), thumb = el("span", "files-progress-thumb");
    progress.append(bar, thumb);
    const emptyUpload = button("files-primary", t("Upload to this folder"), UPLOAD);

    const actions = createFilesActions({ root, signal: life.signal, call, q, here, getSpace, getPath, getNavigation, getEntries,
        removeSelection: (name) => fileList.removeSelection(name), load, currentCrumb: () => fileList.currentCrumb(), newFolder,
        download: (entry, opener) => transfer.download(entry, opener), shareSheet: (entry, opener) => shareSheet(entry, opener) });
    const shareSheet = createFilesShare({ app, viewer, call, getSpace, here, stamp, openSheet: actions.openSheet, linksButton });
    const transfer = createFilesPreviewTransfer({ root, app, signal: life.signal, here, getSpace, getNavigation,
        day, shown: () => fileList.shown(), openSheet: actions.openSheet, shareSheet, status });
    const fileList = createFilesList({ root, toolbar, tabButtons, status, outage, progress, day, emptyUpload,
        getSpace, getSpaceLabel, getPath, getEntries, navigate, here, readFile: transfer.readFile, openPreview: transfer.openPreview,
        download: transfer.download, openMenu: actions.openMenu, menuContains: actions.menuContains, shareSheet, deleteMany: actions.deleteMany });
    const { currentCrumb, drawLocation, empty, emptyText } = fileList;

    function navigate(nextSpace, nextPath, focusTarget) {
        if (space !== nextSpace || path !== nextPath) {
            space = nextSpace; path = nextPath; navigation++;
            actions.closeMenu();
            drawLocation();
            entries = [];
            fileList.reset();
            (focusTarget || currentCrumb()).focus();
            outage.clear();
            empty.hidden = true;
        }
        load({ focusTarget });
    }
    async function load({ focusName, focusTarget = currentCrumb(), notice = "" } = {}) {
        const request = ++listing;
        actions.closeMenu(true);
        const previousFocus = document.activeElement;
        if (outage.card.hidden) status.textContent = t("Loading…");
        const r = await call("GET", `/api/files/list?space=${space}&path=${q(path)}`);
        if (life.signal.aborted || request !== listing) return;
        if (r.unavailable) {
            status.textContent = notice;
            outage.show();
            return;
        }
        outage.clear();
        entries = r.ok ? r.body.entries : [];
        if (r.ok) addSpaces(r.body.spaces);
        status.textContent = r.ok ? notice : [r.error, notice].filter(Boolean).join(" ");
        const isEmpty = r.ok && !entries.length;
        const focused = document.activeElement;
        const focusedRow = focused.closest(".files-tile");
        const moveFocus = focusTarget && !actions.hasSheet() && focused === previousFocus;
        const restoreRow = !moveFocus && focusedRow;
        if (restoreRow) focusName = focusedRow.querySelector(".files-name").dataset.name;
        actions.closeMenu();
        fileList.redraw();
        if (moveFocus || focusedRow) {
            const rowButton = focusName && root.querySelector(`.files-name[data-name="${CSS.escape(focusName)}"]`);
            const action = restoreRow && !focused.matches(".files-name") && rowButton?.parentElement.querySelector(".files-more");
            (action || rowButton || focusTarget || currentCrumb()).focus();
        }
        if (!isEmpty && document.activeElement === emptyUpload) upload.focus();
        empty.hidden = !isEmpty;
        emptyText.textContent = isEmpty ? t("This folder is empty.") : "";
    }

    // ---- upload runs in .NET (file system, picker) ----
    upload.onclick = emptyUpload.onclick = async (event) => {
        if (busy) return;
        const opener = event.currentTarget;
        opener.focus();
        const uploadSpace = space, uploadPath = path;
        busy = true;
        for (const control of [upload, emptyUpload]) control.setAttribute("aria-disabled", "true");
        uploadNavigation = navigation;
        let result;
        try { result = JSON.parse(await app.invokeMethodAsync("FilesUpload", uploadSpace, uploadPath)); }
        catch { result = { uploaded: [], errors: [t("The upload did not finish. Try again.")] }; }
        busy = false;
        for (const control of [upload, emptyUpload]) control.removeAttribute("aria-disabled");
        progress.hidden = true;
        if (life.signal.aborted || uploadSpace !== space || uploadPath !== path) return;
        const sameVisit = uploadNavigation === navigation;
        const parts = [];
        if (result.uploaded.length) parts.push(t("{0} {1} uploaded.", result.uploaded.length, result.uploaded.length === 1 ? "file" : "files"));
        parts.push(...result.errors.map((error) => errorText(error, "A file could not be uploaded. Try again.")));
        if (sameVisit && document.activeElement === document.body) opener.focus();
        await load({
            focusTarget: sameVisit && document.activeElement === opener ? opener : null,
            notice: sameVisit ? parts.join(" ") : ""
        });
    };
    function showProgress(name, sent, total) {
        const percent = total ? Math.min(100, Math.round(sent * 100 / total)) : 0;
        progress.hidden = false;
        progress.setAttribute("aria-valuenow", String(percent)); progress.setAttribute("aria-label", t("Uploading {0}", name));
        progress.setAttribute("aria-valuetext", t("{0}: {1} percent", name, percent));
        bar.style.width = percent + "%"; thumb.style.left = percent + "%";
        if (uploadNavigation === navigation) status.textContent = t("Uploading {0}: {1}%", name, percent);
    }

    tabs.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        const keys = Object.keys(tabButtons), next = keys[(keys.indexOf(space) + (event.key === "ArrowRight" ? 1 : -1) + keys.length) % keys.length];
        navigate(next, "", tabButtons[next]);
    });

    drawLocation();
    load({ focusTarget: document.activeElement === document.body ? currentCrumb() : null });
    return {
        progress: showProgress,
        showHome() {
            if (space !== "mine" || path) navigate("mine", "", host.closest("main"));
            else {
                actions.closeMenu();
                fileList.search.value = "";
                fileList.clearSelection(false);
            }
        },
        close() {
            life.abort(); actions.closeMenu(); actions.closeSheet(); fileList.close(); root.remove();
        }
    };
}

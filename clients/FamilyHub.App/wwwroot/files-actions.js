// File menus, sheets, form validation and folder and file mutations.
import { text as t } from "./strings.js";
import { button, el } from "./files-dom.js";

export const field = (label, input) => {
    const l = el("label", "files-field");
    input.setAttribute("autocomplete", "off");
    l.append(el("span", "", label), input);
    return l;
};
const message = () => { const p = el("p", "files-error"); p.setAttribute("role", "alert"); return p; };

export function submitForm(body, input, label, validate, run) {
    const form = el("form", "files-sheet-body");
    const error = message(), go = button("files-primary", label);
    go.type = "submit";
    error.id = "files-field-error";
    input.setAttribute("aria-describedby", error.id);
    let pending = false;
    const update = (showError) => {
        const prompt = validate();
        go.disabled = Boolean(prompt);
        error.textContent = showError ? prompt : "";
        input.setAttribute("aria-invalid", String(Boolean(error.textContent)));
    };
    input.oninput = () => update(true);
    update(false);
    form.onsubmit = async (event) => {
        event.preventDefault();
        if (pending || go.disabled) return;
        pending = true;
        go.setAttribute("aria-disabled", "true");
        error.textContent = "";
        input.setAttribute("aria-invalid", "false");
        const failure = await run();
        pending = false;
        go.removeAttribute("aria-disabled");
        if (failure && form.isConnected) {
            error.textContent = failure;
            input.setAttribute("aria-invalid", "true");
            input.focus();
        }
    };
    body.append(form);
    return { form, error, go };
}

export function createFilesActions({ root, signal, call, q, here, getSpace, getPath, getNavigation, getEntries,
    removeSelection, load, currentCrumb, newFolder, download, shareSheet }) {
    let menu = null, sheet = null;

    // ---- one actions menu per tile ----
    function closeMenu(restore) {
        if (!menu) return;
        const { node, opener } = menu;
        menu = null; node.remove(); opener.setAttribute("aria-expanded", "false");
        if (restore) opener.focus();
    }
    function openMenu(entry, opener) {
        if (menu?.opener === opener) { closeMenu(true); return; }
        closeMenu();
        const node = el("div", "files-menu"); node.setAttribute("role", "menu");
        node.setAttribute("aria-label", opener.getAttribute("aria-label"));
        const item = (label, run) => {
            const b = button("files-item", label);
            b.setAttribute("role", "menuitem");
            b.tabIndex = -1;
            b.onclick = () => { closeMenu(true); run(); };
            node.append(b);
        };
        if (entry.type === "file") { item(t("Download"), () => download(entry, opener)); item(t("Share link"), () => shareSheet(entry, opener)); }
        item(t("Rename"), () => nameSheet(t("Rename"), entry.name, t("Rename"), (value) => call("POST", "/api/files/rename", { space: getSpace(), path: here(entry.name), name: value }), opener));
        item(t("Delete"), () => deleteSheet(entry, opener));
        opener.parentElement.append(node);
        opener.setAttribute("aria-expanded", "true");
        menu = { node, opener };
        const bounds = node.getBoundingClientRect();
        if (bounds.bottom > window.innerHeight && opener.getBoundingClientRect().top > bounds.height + 8) {
            node.classList.add("files-menu-above");
        }
        node.querySelector("button").focus();
        node.onkeydown = (event) => {
            const items = [...node.querySelectorAll("button")], at = items.indexOf(document.activeElement);
            if (event.key === "ArrowDown") { event.preventDefault(); items[(at + 1) % items.length].focus(); }
            else if (event.key === "ArrowUp") { event.preventDefault(); items[(at - 1 + items.length) % items.length].focus(); }
            else if (event.key === "Home" || event.key === "End") { event.preventDefault(); items[event.key === "Home" ? 0 : items.length - 1].focus(); }
            else if (event.key === "Tab") closeMenu(true);
        };
    }
    document.addEventListener("pointerdown", (event) => {
        if (menu && !menu.node.contains(event.target) && event.target !== menu.opener) closeMenu(true);
    }, { signal: signal });

    // ---- sheets: one named close control, Escape closes, focus returns to the opener ----
    function openSheet(heading, opener) {
        closeSheet();
        const card = el("dialog", "popup-panel popup-centered files-sheet");
        card.setAttribute("aria-label", heading);
        const head = el("div", "dialog-heading"), h = el("h2", "", heading);
        const close = button("files-close", undefined, "m5 5 14 14M19 5 5 19");
        close.setAttribute("aria-label", t("Close {0}", heading.toLowerCase()));
        close.onclick = () => closeSheet(true);
        head.append(h, close);
        const body = el("div", "files-sheet-body");
        card.append(head, body);
        card.oncancel = (event) => { event.preventDefault(); closeSheet(true); };
        card.onclick = (event) => {
            if (event.target !== card) return;
            const { left, right, top, bottom } = card.getBoundingClientRect();
            if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) closeSheet(true);
        };
        root.append(card);
        sheet = { card, opener };
        card.showModal();
        return { body, card, close };
    }
    function closeSheet(restore) {
        if (!sheet) return;
        const { card, opener } = sheet;
        sheet = null;
        card.close();
        card.remove();
        if (restore) (opener?.isConnected ? opener : currentCrumb()).focus();
    }

    function nameSheet(heading, value, verb, run, opener) {
        const { body, card } = openSheet(heading, opener);
        const input = el("input"); input.type = "text"; input.value = value; input.maxLength = 120;
        const validate = () => {
            const name = input.value.trim();
            if (!name) return t("Enter a name.");
            if (name.startsWith(".")) return t("Start the name with a character other than a dot.");
            if (/[<>:"/\\|?*\x00-\x1f\x7f]/.test(name)) return 'Remove / \\ : * ? " < > | and any control characters from the name.';
            return "";
        };
        const { form, error, go } = submitForm(body, input, verb, validate, async () => {
            const location = getNavigation();
            const name = input.value.trim();
            const r = await run(name);
            if (signal.aborted || location !== getNavigation()) return;
            if (!r.ok) return r.error;
            const ownsFocus = card.open;
            if (ownsFocus) closeSheet(true);
            await load({ focusName: r.body?.name ?? name, focusTarget: ownsFocus ? currentCrumb() : null });
        });
        form.append(field(t("Name"), input), error, go);
        input.focus(); input.select();
    }
    newFolder.onclick = () => nameSheet(t("New folder"), "", t("Create folder"), (value) => call("POST", "/api/files/folder", { space: getSpace(), path: getPath(), name: value }), newFolder);

    function deleteSheet(entry, opener, recursive = false) {
        const folder = entry.type === "dir";
        const { body, card } = openSheet(recursive ? t("Delete everything inside") : folder ? t("Delete folder") : t("Delete file"), opener);
        const warning = recursive ? "“{0}” and everything inside it will be deleted for good."
            : folder ? "“{0}” will be deleted for good." : "“{0}” will be deleted for good. Links to it stop working.";
        body.append(el("p", "", t(warning, entry.name)));
        const error = message(), go = el("button", "files-danger", t("Delete")); go.type = "button";
        const keep = el("button", "files-quiet", t("Keep it")); keep.type = "button"; keep.onclick = () => closeSheet(true);
        go.onclick = async () => {
            const location = getNavigation();
            if (go.hasAttribute("aria-disabled")) return;
            go.setAttribute("aria-disabled", "true");
            const r = await call("DELETE", `/api/files?space=${getSpace()}&path=${q(here(entry.name))}${recursive ? "&recursive=true" : ""}`);
            go.removeAttribute("aria-disabled");
            if (signal.aborted || location !== getNavigation()) return;
            if (!r.ok && card.open && folder && !recursive && r.notEmpty) { closeSheet(true); deleteSheet(entry, opener, true); return; }
            if (!r.ok) { error.textContent = r.error; return; }
            // The deleted row's neighbour gets focus, so keyboard focus never falls to the page.
            const entries = getEntries();
            const at = entries.findIndex((e) => e.name === entry.name);
            const next = entries[at + 1] ?? entries[at - 1];
            const ownsFocus = card.open;
            if (ownsFocus) closeSheet(true);
            await load({ focusName: next?.name, focusTarget: ownsFocus ? currentCrumb() : null, notice: t("Deleted {0}.", entry.name) });
        };
        body.append(error, el("div", "files-buttons"));
        body.lastChild.append(keep, go);
        keep.focus();
    }

    // Deleting a selection asks once, then removes the files one by one and reports any that stayed.
    function deleteMany(chosen, opener) {
        if (!chosen.length) return;
        if (chosen.length === 1) { deleteSheet(chosen[0], opener); return; }
        const { body, card } = openSheet(t("Delete {0} files", chosen.length), opener);
        body.append(el("p", "", t("These {0} files will be deleted for good. Links to them stop working.", chosen.length)));
        const error = message(), go = el("button", "files-danger", t("Delete")); go.type = "button";
        const keep = el("button", "files-quiet", t("Keep them")); keep.type = "button"; keep.onclick = () => closeSheet(true);
        go.onclick = async () => {
            const location = getNavigation();
            if (go.hasAttribute("aria-disabled")) return;
            go.setAttribute("aria-disabled", "true");
            const failed = [];
            for (const entry of chosen) {
                const r = await call("DELETE", `/api/files?space=${getSpace()}&path=${q(here(entry.name))}`);
                if (!r.ok) failed.push(`${entry.name}: ${r.error}`);
                else removeSelection(entry.name);
            }
            go.removeAttribute("aria-disabled");
            if (signal.aborted || location !== getNavigation()) return;
            const removed = chosen.length - failed.length;
            const notice = [removed ? t("Deleted {0} {1}.", removed, removed === 1 ? "file" : "files") : "", ...failed].filter(Boolean).join(" ");
            const ownsFocus = card.open;
            if (ownsFocus) closeSheet(true);
            const survivor = getEntries().find((entry) => !chosen.includes(entry) && entry.type === "file");
            await load({ focusName: survivor?.name, focusTarget: ownsFocus ? currentCrumb() : null, notice });
        };
        body.append(error, el("div", "files-buttons"));
        body.lastChild.append(keep, go);
        keep.focus();
    }

    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && menu && !sheet) {
            event.stopPropagation();
            closeMenu(true);
        }
    }, { signal: signal });

    return {
        openMenu, closeMenu, openSheet, closeSheet, deleteMany,
        menuContains: (target) => menu?.node.contains(target),
        hasSheet: () => Boolean(sheet)
    };
}

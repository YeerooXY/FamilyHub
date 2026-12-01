// Share-link creation, listing and revocation sheets.
import { text as t } from "./strings.js";
import { createServiceStatus } from "./service-status.js";
import { el } from "./files-dom.js";
import { field, submitForm } from "./files-actions.js";

const EXPIRY = [[1, "1 hour"], [24, "1 day"], [168, "7 days"], [720, "30 days"]];

export function createFilesShare({ app, viewer, call, getSpace, here, stamp, openSheet, linksButton }) {
    function shareSheet(entry, opener) {
        const { body, card } = openSheet(t("Share link"), opener);
        body.append(el("p", "", t("Anyone with the link can download “{0}” until it expires.", entry.name)));
        const expiry = el("select");
        for (const [hours, label] of EXPIRY) { const o = el("option", "", t(label)); o.value = String(hours); if (hours === 168) o.selected = true; expiry.append(o); }
        const password = el("input"); password.type = "password"; password.maxLength = 200;
        const once = el("input"); once.type = "checkbox";
        const onceLabel = el("label", "files-check"); onceLabel.append(once, el("span", "", t("One-off: works for a single download")));
        const result = el("div", "files-result"); result.hidden = true;
        const validate = () => password.value && password.value.length < 4 ? t("The password needs at least 4 characters.") : "";
        const { form, error, go } = submitForm(body, password, t("Create link"), validate, async () => {
            const r = await call("POST", "/api/files/links", { space: getSpace(), path: here(entry.name), expires_hours: Number(expiry.value), password: password.value || undefined, max_downloads: once.checked ? 1 : undefined });
            if (!card.open) return;
            if (!r.ok) return r.error;
            const url = r.body.url.startsWith("http") ? r.body.url : viewer.server.replace(/\/+$/, "") + r.body.url;
            result.hidden = false; result.replaceChildren();
            const address = el("input"); address.type = "text"; address.readOnly = true; address.value = url; address.autocomplete = "off"; address.setAttribute("aria-label", t("Link address"));
            const copy = el("button", "files-primary", t("Copy link")); copy.type = "button";
            copy.onclick = async () => { const ok = await app.invokeMethodAsync("FilesCopy", url).catch(() => false); message2.textContent = ok ? t("Copied.") : t("Select the link and copy it."); };
            const send = el("button", "files-quiet", t("Share…")); send.type = "button";
            send.onclick = () => app.invokeMethodAsync("FilesShare", url).catch(() => {});
            const message2 = el("p", "files-note"); message2.setAttribute("role", "status");
            const when = el("p", "files-note", t("Works until {0}. This is the only time the address is shown; make a new link if you lose it.", stamp.format(new Date(r.body.expires * 1000))));
            result.append(field(t("Link address"), address), el("div", "files-buttons"), message2, when);
            result.children[1].append(copy, send);
            form.hidden = true; address.focus(); address.select();
        });
        form.append(field(t("Link works for"), expiry), field(t("Password (optional)"), password), error, onceLabel, go);
        body.append(result);
        expiry.focus();
    }
    linksButton.onclick = async () => {
        const { body, card, close } = openSheet(t("Your links"), linksButton);
        const note = el("p", "files-note", t("Loading…"));
        note.setAttribute("role", "status");
        body.append(note);
        const unavailable = createServiceStatus({
            detail: t("Reconnect to load your share links."), label: t("Retry share links"),
            retry: loadLinks, focus: () => close, automatic: true
        });
        body.append(unavailable.card);
        async function loadLinks() {
            const r = await call("GET", "/api/files/links");
            if (!card.open) return;
            if (r.unavailable) {
                note.textContent = "";
                unavailable.show();
                return;
            }
            unavailable.clear();
            if (!r.ok) { note.textContent = r.error; return; }
            note.textContent = r.body.links.length ? t("Copy the address when you create a link.") : t("You have not made any links yet.");
            const ul = el("ul", "files-links");
            for (const link of r.body.links) {
                const li = el("li", "files-link");
                const details = el("div", "files-link-details");
                const expiration = el("span", "", `${link.name}: ${link.active ? "works until " + stamp.format(new Date(link.expires * 1000)) : "no longer works"}`);
                const count = el("span", "files-chip", `${link.downloads}${link.max_downloads ? " of " + link.max_downloads : ""} ${link.downloads === 1 ? "download" : "downloads"}`);
                details.append(expiration, count);
                if (link.protected) details.append(el("span", "files-chip", t("Password")));
                li.append(details);
                if (link.active) {
                    const revoke = el("button", "files-quiet", t("Revoke")); revoke.type = "button"; revoke.setAttribute("aria-label", t("Revoke link to {0}", link.name));
                    revoke.onclick = async () => {
                        if (revoke.hasAttribute("aria-disabled")) return;
                        revoke.setAttribute("aria-disabled", "true");
                        const done = await call("DELETE", `/api/files/links/${link.id}`);
                        if (!card.open) return;
                        if (!done.ok) { revoke.removeAttribute("aria-disabled"); note.textContent = done.error; return; }
                        const hadFocus = document.activeElement === revoke;
                        expiration.textContent = t("{0}: no longer works", link.name);
                        revoke.remove();
                        note.textContent = t("Revoked the link to {0}.", link.name);
                        if (hadFocus || document.activeElement === document.body) (ul.querySelector(".files-quiet:not([aria-disabled])") ?? close).focus();
                    };
                    li.append(revoke);
                }
                ul.append(li);
            }
            body.append(ul);
        }
        await loadLinks();
    };

    return shareSheet;
}

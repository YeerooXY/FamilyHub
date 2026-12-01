import { text as t } from "./strings.js";
import { movieDialog } from "./movie-audio-ui.js";
import { button, el, icon, select } from "./movie-dom.js";

// The Customise Home sheet: which rows show on Home, how Continue watching looks, and the title page layout.
// `ui()` reads the current preferences, `saveUi(changes)` stores them, and `hooks` lets the screen refresh the open sheet.
export function createCustomise({host, life, ui, currentNotice, saveUi, hooks, homeRowNames, titleSectionNames}) {
    function switchRow(label, checked, change, hiddenLabel) {
        const row = el("label"), input = el("input"), track = el("span");
        row.className = "movie-toggle-row";
        input.type = "checkbox";
        input.setAttribute("role", "switch");
        input.checked = checked;
        if (hiddenLabel) input.setAttribute("aria-label", hiddenLabel);
        input.addEventListener("change", () => change(input.checked));
        track.className = "movie-toggle-track";
        track.setAttribute("aria-hidden", "true");
        row.append(...(label ? [el("span", label)] : []), input, track);
        return {row, input};
    }
    // A list the user can reorder by dragging the handle or with the Up and Down buttons. Focus follows the moved row's handle.
    function reorderList(label, getEntries, save, hint) {
        const list = el("ul");
        list.className = "movie-customise-rows";
        list.setAttribute("aria-label", label);
        // TV: Up and Down move between rows and keep the column (handle, arrows, switch); the first and last rows hand off to the sheet.
        list.addEventListener("keydown", event => {
            if (innerWidth < 1920 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
            const row = event.target.closest?.("li");
            const sibling = event.key === "ArrowUp" ? row?.previousElementSibling : row?.nextElementSibling;
            if (!row || !sibling) return;
            const controls = node => [...node.querySelectorAll("button, input")];
            const column = controls(row).indexOf(event.target);
            const targets = controls(sibling);
            const target = targets[column] && !targets[column].disabled ? targets[column] : targets[0];
            event.preventDefault();
            event.stopPropagation();
            target?.focus({preventScroll: true});
        });
        function render(focusId) {
            const entries = getEntries(), current = document.activeElement?.closest?.("li");
            const kept = list.contains(current) ? [current.dataset.rowId, [...current.querySelectorAll("button, input")].indexOf(document.activeElement)] : null;
            function move(id, step) {
                const index = entries.findIndex(entry => entry.id === id), target = index + step;
                if (target < 0 || target >= entries.length) return;
                const next = [...entries];
                next.splice(target, 0, next.splice(index, 1)[0]);
                save(next);
                render(id);
            }
            list.replaceChildren(...entries.map((entry, index) => {
                const item = el("li"), handle = button("", () => hint(t("Drag this handle, or use the Up and Down buttons."))), name = el("span", entry.name);
                const up = button("", () => move(entry.id, -1)), down = button("", () => move(entry.id, 1));
                item.dataset.rowId = entry.id;
                handle.className = "movie-drag-handle";
                handle.setAttribute("aria-label", t("Drag {0}", entry.name));
                handle.append(icon("M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"));
                up.className = down.className = "movie-row-move";
                up.setAttribute("aria-label", t("Move {0} up", entry.name));
                down.setAttribute("aria-label", t("Move {0} down", entry.name));
                up.append(icon("m6 15 6-6 6 6"));
                down.append(icon("m6 9 6 6 6-6"));
                up.disabled = index === 0;
                down.disabled = index === entries.length - 1;
                // Plain arrows move focus on TV, so they only move the row on smaller screens.
                handle.addEventListener("keydown", event => {
                    if (!["ArrowUp", "ArrowDown"].includes(event.key) || event.ctrlKey || event.metaKey || event.shiftKey ||
                        innerWidth >= 1920 && !event.altKey) return;
                    event.preventDefault();
                    event.stopPropagation();
                    move(entry.id, event.key === "ArrowUp" ? -1 : 1);
                });
                handle.addEventListener("pointerdown", event => {
                    if (event.button > 0 || event.pointerType === "mouse" && event.buttons !== 1) return;
                    event.preventDefault();
                    const drag = new AbortController();
                    item.dataset.dragging = "";
                    document.addEventListener("pointermove", over => {
                        const before = [...list.children].filter(node => node !== item)
                            .find(node => over.clientY < node.getBoundingClientRect().top + node.offsetHeight / 2);
                        if ((before ?? null) !== item.nextElementSibling) list.insertBefore(item, before ?? null);
                    }, {signal: drag.signal});
                    const drop = () => {
                        drag.abort();
                        delete item.dataset.dragging;
                        const ids = [...list.children].map(node => node.dataset.rowId);
                        if (ids.join() !== entries.map(row => row.id).join())
                            save(ids.map(id => entries.find(row => row.id === id)));
                        render(entry.id);
                    };
                    document.addEventListener("pointerup", drop, {once: true, signal: drag.signal});
                    document.addEventListener("pointercancel", drop, {once: true, signal: drag.signal});
                });
                item.append(handle, name, up, down);
                if (entry.visible !== undefined) {
                    const {row} = switchRow("", entry.visible, visible => {
                        save(entries.map(other => other.id === entry.id ? {...other, visible} : other));
                        render();
                    }, t("Show {0}", entry.name));
                    row.className += " movie-row-toggle";
                    item.append(row);
                }
                return item;
            }));
            const find = id => [...list.children].find(node => node.dataset.rowId === id);
            if (focusId) find(focusId)?.querySelector(".movie-drag-handle").focus({preventScroll: true});
            else if (kept) {
                const controls = [...(find(kept[0])?.querySelectorAll("button, input") ?? [])];
                (controls[kept[1]]?.disabled === false ? controls[kept[1]] : controls[0])?.focus({preventScroll: true});
            }
        }
        render();
        return {list, render};
    }
    function openCustomise(opener) {
        const content = el("div"), head = el("header"), close = button(t("Close"), () => dialog.close());
        const notice = el("p"), noticeActions = el("div"), hint = text => { notice.textContent = text; };
        content.className = "movie-customise";
        notice.className = "movie-customise-notice";
        notice.setAttribute("role", "status");
        noticeActions.className = "movie-customise-actions";
        head.append(el("h2", t("Customise Home")), close);
        const section = (name, ...parts) => {
            const group = el("section"), heading = el("h3", name);
            group.append(heading, ...parts);
            return group;
        };
        const banner = switchRow(t("Show the banner"), ui().banner, checked => void saveUi({banner: checked}));
        const rows = reorderList(t("Home rows"), () => ui().rows.map(row => ({...row, name: t(homeRowNames[row.id])})),
            next => void saveUi({rows: next.map(({id, visible}) => ({id, visible}))}), hint);
        const choice = (name, key, options) => {
            const pick = select(name, options);
            pick.value = ui()[key];
            pick.addEventListener("change", () => void saveUi({[key]: pick.value}));
            return pick;
        };
        const style = choice(t("Card style"), "resumeStyle", [["landscape", t("Landscape stills")], ["poster", t("Posters")]]);
        const press = choice(t("When pressed"), "resumePress", [["resume", t("Resume")], ["title", t("Open the title page")]]);
        const prompt = switchRow(t("Resume prompt"), ui().resumePrompt, checked => void saveUi({resumePrompt: checked}));
        const spoilers = switchRow(t("Blur unwatched episode stills"), ui().spoilerBlur, checked => void saveUi({spoilerBlur: checked}));
        const sections = reorderList(t("Title page sections"), () => ui().titleSections.map(id => ({id, name: t(titleSectionNames[id])})),
            next => void saveUi({titleSections: next.map(entry => entry.id)}), hint);
        const background = choice(t("Title page background"), "titleBackground", [["backdrop", t("Backdrop")], ["blurred", t("Blurred")], ["plain", t("Plain")]]);
        const oled = switchRow(t("OLED black"), ui().oled, checked => void saveUi({oled: checked}));
        const reset = button(t("Reset to default"), () => {
            void saveUi(Object.fromEntries(["banner", "rows", "resumeStyle", "resumePress", "resumePrompt", "spoilerBlur",
                "titleSections", "titleBackground", "oled"].map(key => [key, null])));
            hint(t("Home is back to the default layout."));
            reset.focus({preventScroll: true});
        });
        reset.className = "movie-customise-reset";
        content.append(head,
            banner.row,
            section(t("Home rows"), rows.list),
            section(t("Continue watching"), ...[style, press].map(pick => pick.parentElement), prompt.row, spoilers.row),
            section(t("Title pages"), sections.list, background.parentElement),
            section(t("Appearance"), oled.row),
            notice, noticeActions, reset);
        let shownNotice = false;
        const refreshNotice = () => {
            const hadFocus = noticeActions.contains(document.activeElement);
            if (currentNotice() || shownNotice) notice.textContent = currentNotice()?.text ?? "";
            shownNotice = Boolean(currentNotice());
            noticeActions.replaceChildren(...(currentNotice()?.actions ?? []).map(([label, run]) => button(label, run)));
            if (hadFocus) (noticeActions.firstElementChild ?? reset).focus({preventScroll: true});
        };
        hooks.refresh = () => {
            banner.input.checked = ui().banner;
            style.value = ui().resumeStyle;
            press.value = ui().resumePress;
            prompt.input.checked = ui().resumePrompt;
            spoilers.input.checked = ui().spoilerBlur;
            background.value = ui().titleBackground;
            oled.input.checked = ui().oled;
            rows.render();
            sections.render();
        };
        hooks.noticeChanged = refreshNotice;
        const dialog = movieDialog(host, opener, t("Customise Home"), life.signal,
            {content, initialFocus: banner.input, className: "movie-audio-dialog movie-customise-dialog"});
        refreshNotice();
        // A bottom sheet closes with a downward swipe from the top of its content.
        let swipeFrom = null;
        dialog.addEventListener("touchstart", event => {
            swipeFrom = dialog.scrollTop <= 0 && !event.target.closest(".movie-drag-handle, select") ? event.touches[0].clientY : null;
        }, {passive: true});
        dialog.addEventListener("touchend", event => {
            if (swipeFrom !== null && event.changedTouches[0].clientY - swipeFrom > 90) dialog.close();
            swipeFrom = null;
        }, {passive: true});
        // On TV the arrow keys move between controls: up and down by row, left and right within a row.
        dialog.addEventListener("keydown", event => {
            const step = {ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0]}[event.key];
            if (!step || innerWidth < 1920 || event.defaultPrevented || event.altKey || event.target.matches("select")) return;
            const controls = [...dialog.querySelectorAll("button:not(:disabled), input, select")];
            const lines = [];
            for (const control of controls) {
                const top = Math.round(control.getBoundingClientRect().top / 8);
                const line = lines.find(entry => Math.abs(entry.top - top) <= 1) ?? lines[lines.push({top, controls: []}) - 1];
                line.controls.push(control);
            }
            const at = lines.findIndex(line => line.controls.includes(event.target));
            if (at < 0) return;
            const column = lines[at].controls.indexOf(event.target);
            const target = step[1] ? lines[at + step[1]]?.controls[Math.min(column, lines[at + step[1]].controls.length - 1)]
                : lines[at].controls[column + step[0]];
            if (!target) return;
            event.preventDefault();
            target.focus({preventScroll: false});
        });
        dialog.addEventListener("close", () => { hooks.refresh = undefined; hooks.noticeChanged = () => {}; }, {once: true});
        return dialog;
    }
    return openCustomise;
}

// What watching together looks like over the film (docs/ROADMAP.md has the owner's picks): a glass pill with everybody's face,
// the list to invite from, the card of a break and small chat bubbles. movie-watch.js decides what happens; this module draws it.
import { text as t } from "./strings.js";
import { clock, icon, make, paths } from "./movie-player-ui-dom.js";
import { createEndScreen } from "./movie-watch-end.js";
import { keepFaces, names } from "./movie-watch-parts.js";

const shapes = {
    invite: ["M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8", "M2 21v-1.500a6 6 0 0 1 6-6h2.500", "M18 13v8m-4-4h8"],
    chat: ["M21 11.500a8 8 0 0 1-11.600 7.100L4 20l1.400-5.200A8 8 0 1 1 21 11.500Z", "M9 11.500h.01M13 11.500h.01M17 11.500h.01"],
    send: "M4 11.500 20.500 4 14 20.500l-3-6ZM11 14.500 20.500 4",
    // From the side: the tank, the seat beside it, then the bowl on its foot.
    toilet: ["M4.700 2.400h2.600a1 1 0 0 1 1 1v6.900H3.700V3.400a1 1 0 0 1 1-1Z", "M10.900 9.400h9.300v.9h-9.300Z",
        "M4 12.900h16.200c-.2 2.900-2 4.900-4.700 5.700l1 3H6.800l1-3.200C5.500 17.500 4.100 15.500 4 12.900Z"]
};
const solid = shape => {
    const drawing = icon(shape);
    drawing.classList.add("movie-watch-solid");
    return drawing;
};
const inviteAgainAfter = 60_000; // the server takes one request a minute for the same person

/**
 * @param {object} ctx
 * @param {object} ctx.ui  the player's controls (movie-player-ui.js)
 * @param {AbortSignal} ctx.signal  aborts with this player
 * @param {string} ctx.me  profile id of the person here
 * @param {object} ctx.memory  what outlives one player: family, pictures, invited, chat, draft, writing and seen
 * @param {Function} ctx.face  draws a person
 * @param {Function} ctx.invite @param {Function} ctx.leave @param {Function} ctx.takeBreak @param {Function} ctx.say
 *   calls of the room; invite, takeBreak and say answer with the text of a problem, or "" when it worked
 * @param {object} ctx.end  what the screen at the end needs besides: item, media, hearts, pick and close (movie-watch-end.js)
 */
export function createWatchUi({ui, signal, me, app, memory, face, invite, leave, takeBreak, say, end: endParts}) {
    const {root, hint, playButton} = ui, {top, spinnerRoot, button, sheets, closers, hold, show} = ui.together;
    let room = null;
    const memberOf = id => room?.members.find(member => member.profile_id === id);
    const others = () => room?.members.filter(member => member.profile_id !== me) ?? [];
    const present = () => others().filter(member => member.status !== "lost");

    // The pill: everybody's face with a + (opens the list), a break and the chat. Without a room only one button shows.
    const openButton = button("movie-watch-open", t("Watch together"), shapes.invite, {}, () => sheets.toggleSheet("watch"));
    const pill = make("div", "movie-watch movie-watch-pill");
    const crowd = button("movie-watch-crowd", t("Invite someone"), null, {}, () => sheets.toggleSheet("watch"));
    const crowdFaces = make("span", "movie-watch-faces"), plus = make("span", "movie-watch-plus"), pillFaces = new Map();
    plus.append(icon(paths.plus));
    crowd.append(crowdFaces, plus);
    const restButton = button("movie-watch-tool", t("Take a break"), null, {}, rest);
    restButton.append(solid(shapes.toilet));
    const writeButton = button("movie-watch-tool", t("Write a message"), shapes.chat, {}, () => setWriting(form.hidden));
    writeButton.setAttribute("aria-expanded", "false");
    for (const opener of [openButton, crowd]) {
        opener.setAttribute("aria-haspopup", "dialog");
        opener.setAttribute("aria-expanded", "false");
    }
    pill.append(crowd, restButton, writeButton);
    pill.hidden = true;
    top.append(openButton, pill);

    function drawPill() {
        const focused = document.activeElement, resting = room?.reason === "break", listed = sheets.openSheet === "watch";
        pill.hidden = !room;
        openButton.hidden = !!room;
        crowdFaces.hidden = restButton.hidden = resting;
        // Nobody is there yet to take a break with or to write to.
        if (!others().length) restButton.hidden = true;
        writeButton.hidden = !others().length;
        if (writeButton.hidden) setWriting(false);
        sheets.sheets.watch.opener = room ? crowd : openButton;
        for (const opener of [openButton, crowd]) opener.setAttribute("aria-expanded", String(listed));
        keepFaces(crowdFaces, pillFaces, room?.members ?? [], member => face(member.profile_id, member.name));
        crowdFaces.dataset.many = String((room?.members.length ?? 0) > 3);
        const label = present().length ? t("Watching with you: {0}. Invite someone", names(present())) : t("Invite someone");
        if (crowd.getAttribute("aria-label") !== label) {
            crowd.setAttribute("aria-label", label);
            crowd.dataset.tooltip = label;
        }
        if (focused === openButton && openButton.hidden || focused === restButton && restButton.hidden && !resting ||
            focused === writeButton && writeButton.hidden) (end.open ? end.first : room ? crowd : playButton).focus({preventScroll: true});
        else if (pill.hidden && pill.contains(focused)) openButton.focus({preventScroll: true});
    }

    // The list: who watches and what each one does, and the rest of the family to invite.
    const sheet = sheets.makeSheet("watch", t("Watch together"), t("Close watch together"), openButton);
    sheet.classList.add("movie-sheet-tracks", "movie-watch-sheet");
    const {body, close} = sheets.sheets.watch;
    const rows = make("div", "movie-watch-people"), note = make("p", "movie-watch-note");
    note.setAttribute("role", "status");
    const stop = button("movie-watch-stop", "", null, {}, () => {
        sheets.closeSheet();
        void leave();
    });
    stop.removeAttribute("aria-label");
    stop.textContent = t("Stop watching together");
    body.append(rows, note, stop);
    root.append(sheet);
    let inviting = null, drawnRows, inviteTimer;
    const lately = id => performance.now() - (memory.invited.get(id) ?? -Infinity) < inviteAgainAfter;
    const states = {watching: t("Watching now"), loading: t("Loading"), away: t("On a break"), ready: t("Ready"), lost: t("No connection"), choosing: t("Choosing the next film")};

    sheets.sheets.watch.opened = () => {
        note.textContent = "";
        drawnRows = undefined;
        if (memory.family.length) drawSheet();
        else rows.replaceChildren(make("span", "fh-spinner"));
        void loadFamily();
    };
    async function loadFamily() {
        try { memory.family = await app.invokeMethodAsync("MovieWatchPeople") ?? memory.family; } catch {}
        if (signal.aborted) return;
        // The colours of the rings come with the family.
        crowdFaces.replaceChildren();
        circle.replaceChildren();
        pillFaces.clear();
        circleFaces.clear();
        end.forgetFaces();
        draw();
        if (memory.family.length) return;
        rows.replaceChildren();
        note.textContent = t("The family could not be loaded. Close this list and open it again.");
    }
    function row(person) {
        const member = memberOf(person.id), node = make(member ? "div" : "button", "movie-watch-person");
        const who = make("span", "movie-watch-name", person.me ? t("You") : person.name), does = make("span", "movie-watch-does");
        const picture = face(person.id, person.name);
        node.append(picture, who, does);
        if (member) {
            picture.dataset.state = member.status;
            // What the person here does needs no words.
            does.textContent = person.me ? "" : states[member.status] ?? "";
            return node;
        }
        const asked = lately(person.id), busy = inviting === person.id;
        node.type = "button";
        node.dataset.invite = person.id;
        node.setAttribute("aria-label", asked ? t("{0} is invited", person.name) : t("Invite {0}", person.name));
        node.setAttribute("aria-disabled", String(asked || busy));
        if (person.here) {
            const here = make("small", "", t("In the app now"));
            here.id = "movie-watch-here-" + person.id;
            who.append(here);
            node.setAttribute("aria-describedby", here.id);
        }
        if (busy) does.append(make("span", "fh-spinner"));
        else does.textContent = asked ? t("Invited") : t("Invite");
        node.addEventListener("click", () => void ask(person), {signal});
        return node;
    }
    function drawSheet() {
        clearTimeout(inviteTimer);
        if (sheets.openSheet !== "watch") return;
        stop.hidden = !room;
        const people = memory.family.filter(person => room || !person.me)
            .sort((one, two) => !!memberOf(two.id) - !!memberOf(one.id) || !!two.here - !!one.here);
        const wanted = JSON.stringify(people.map(person => [person.id, memberOf(person.id)?.status, person.here, lately(person.id), inviting === person.id]));
        const waits = people.filter(person => !memberOf(person.id) && lately(person.id)).map(person => memory.invited.get(person.id));
        if (waits.length) inviteTimer = setTimeout(drawSheet, Math.min(...waits) + inviteAgainAfter - performance.now() + 50);
        if (wanted === drawnRows) return;
        drawnRows = wanted;
        const focused = rows.contains(document.activeElement) ? document.activeElement.dataset.invite : null;
        rows.replaceChildren(...people.map(row));
        // Whoever was invited last may have come in: their row is no button any more.
        if (focused) (rows.querySelector(`[data-invite="${CSS.escape(focused)}"]`) ?? close).focus({preventScroll: true});
    }
    async function ask(person) {
        if (inviting || lately(person.id)) return;
        inviting = person.id;
        note.textContent = "";
        drawSheet();
        const problem = await invite(person.id);
        inviting = null;
        if (!problem) memory.invited.set(person.id, performance.now());
        if (signal.aborted) return;
        note.textContent = problem;
        drawSheet();
    }

    // A break: one card for everybody. Whoever is back presses once more, and the film goes on when all are.
    const card = make("section", "movie-watch movie-watch-break"), disc = make("div", "movie-watch-disc");
    const circle = make("ul", "movie-watch-circle"), circleFaces = new Map();
    card.hidden = true;
    card.setAttribute("aria-label", t("Break"));
    circle.setAttribute("role", "list");
    disc.append(solid(shapes.toilet));
    const backButton = button("movie-watch-back", "", null, {}, rest), backText = make("span");
    backButton.removeAttribute("aria-label");
    backButton.append(solid(shapes.toilet), backText);
    card.append(disc, circle, backButton);
    const news = make("p", "movie-player-sr");
    news.setAttribute("role", "status");
    root.append(card, news);
    let toggling = false;
    async function rest() {
        if (toggling) return;
        toggling = true;
        for (const node of [restButton, backButton]) node.setAttribute("aria-disabled", "true");
        const problem = await takeBreak();
        toggling = false;
        for (const node of [restButton, backButton]) node.removeAttribute("aria-disabled");
        if (problem && !signal.aborted) hint(problem);
    }
    function drawBreak() {
        const focused = document.activeElement, resting = room?.reason === "break", opening = resting && card.hidden;
        // The card covers the line of the messages.
        if (opening) hint("");
        if (!resting && card.contains(focused)) playButton.focus({preventScroll: true});
        card.hidden = !resting;
        root.classList.toggle("movie-on-break", resting);
        if (!resting) return;
        const away = memberOf(me)?.status === "away", text = away ? t("I'm back") : t("I need a break too");
        if (backText.textContent !== text) backText.textContent = text;
        keepFaces(circle, circleFaces, room.members, member => {
            const item = make("li"), badge = make("span", "movie-watch-check");
            badge.append(icon(paths.check));
            item.append(face(member.profile_id, member.name), badge);
            return item;
        });
        for (const member of room.members) circleFaces.get(member.profile_id).setAttribute("aria-label",
            member.status === "away" ? t("{0} is on a break", member.name) : member.status === "lost" ? t("{0} has no connection", member.name) : t("{0} is ready", member.name));
        // The card takes the place of the button that was pressed; everybody else keeps their place.
        if (opening && (focused === restButton || focused === document.body || focused.closest(".movie-segment-skip, .movie-watch-end, .movie-end-open"))) backButton.focus({preventScroll: true});
    }

    // Everybody starts at the same moment, so a device that is ready says for whom it waits.
    const waiting = make("p", "movie-watch-waiting");
    waiting.setAttribute("aria-hidden", "true");
    waiting.hidden = true;
    spinnerRoot.append(waiting);
    let held = null;
    function drawWaiting() {
        const loading = room?.reason === "loading", mine = memberOf(me)?.status === "loading";
        const slow = loading && !mine ? others().filter(member => member.status === "loading") : [];
        const text = slow.length ? t("Waiting for {0}", names(slow)) : "";
        const next = loading || room?.playing && room.starts - .1 > performance.now() / 1000 ? text || t("Loading") : null;
        if (next === held) return;
        held = next;
        waiting.textContent = text;
        waiting.hidden = !text;
        hold(next);
    }

    // The chat: nothing shows until somebody writes. A bubble leaves by itself after the time it takes to read it.
    const talk = make("div", "movie-watch movie-watch-talk"), bubbles = make("div", "movie-watch-bubbles");
    bubbles.setAttribute("role", "log");
    bubbles.setAttribute("aria-label", t("Messages"));
    const form = make("form", "movie-watch-write"), field = make("input"), problemLine = make("p", "movie-watch-problem");
    form.hidden = true;
    Object.assign(field, {type: "text", maxLength: 300, autocomplete: "off", enterKeyHint: "send", placeholder: t("Message to everyone"), value: memory.draft});
    field.setAttribute("aria-label", t("Message to everyone"));
    const sendButton = button("movie-watch-send", t("Send"), shapes.send, {}, () => {});
    sendButton.type = "submit";
    problemLine.setAttribute("role", "status");
    form.append(field, sendButton);
    talk.append(bubbles, problemLine, form);
    let sending = false, byPointer = false;
    const timers = new Set();
    function bubble(message, old) {
        const node = make("div", "movie-watch-bubble");
        const words = make("p"), text = make("span", "", message.text);
        text.prepend(make("span", "movie-player-sr", message.name + ": "));
        words.append(text);
        node.append(face(message.profile_id, message.name), words);
        node.classList.toggle("is-old", old);
        if (!old) {
            const timer = setTimeout(() => { timers.delete(timer); node.classList.add("is-old"); }, 6000 + message.text.length * 60);
            timers.add(timer);
        }
        return node;
    }
    bubbles.append(...memory.chat.slice(-5).map(message => bubble(message, true)));
    root.append(talk);
    /** New messages; the last five stay in the log and come back while the person here writes. */
    function messages(fresh) {
        bubbles.append(...fresh.map(message => bubble(message, false)));
        while (bubbles.children.length > 5) bubbles.firstElementChild.remove();
        makeRoom();
    }
    /** Where the free place is small, older messages leave it, oldest first, instead of standing there cut in half. */
    function makeRoom() {
        const all = [...bubbles.children], box = node => node.getBoundingClientRect(), shown = () => all.find(node => node.getClientRects().length);
        // After the film the messages start at the top and end above the tiles; over the film they grow upward from the seek row.
        const over = () => !shown() ? 0 : end.open ? box(bubbles).bottom - 24 - end.floor() : Math.max(0, box(bubbles).top) - box(shown()).top;
        const text = all.at(-1)?.querySelector("p > span");
        text?.style.removeProperty("-webkit-line-clamp");
        for (const node of all) node.classList.remove("is-cut");
        for (const node of all.slice(0, -1)) {
            if (over() <= 0) return;
            node.classList.add("is-cut");
        }
        // Even the newest one is too long for a small phone: it ends with dots after the last whole line.
        const line = text && parseFloat(getComputedStyle(text).lineHeight), extra = over();
        if (line && extra > 0) text.style.setProperty("-webkit-line-clamp", Math.max(1, Math.floor((box(text).height - extra) / line)));
    }
    function setWriting(open) {
        if (form.hidden === !open) return;
        const focused = document.activeElement;
        form.hidden = !open;
        memory.writing = open;
        problemLine.textContent = "";
        talk.classList.toggle("is-writing", open);
        writeButton.setAttribute("aria-expanded", String(open));
        if (open) {
            byPointer = root.classList.contains("movie-pointer");
            field.focus({preventScroll: true});
        } else if (form.contains(focused) || focused === document.body) {
            (!writeButton.hidden ? writeButton : end.open ? end.first : playButton).focus({preventScroll: true});
            // Typing is no steering with the keyboard: the controls leave the picture again as they did before.
            root.classList.toggle("movie-pointer", byPointer);
        }
        makeRoom();
        show();
    }
    form.addEventListener("submit", async event => {
        event.preventDefault();
        const text = field.value.trim();
        if (sending) return;
        if (!text) return setWriting(false);
        sending = true;
        problemLine.textContent = "";
        const problem = await say(text);
        sending = false;
        if (signal.aborted) return;
        problemLine.textContent = problem;
        if (problem || field.value.trim() !== text) return;
        field.value = memory.draft = "";
        setWriting(false);
    }, {signal});
    field.addEventListener("input", () => { memory.draft = field.value; }, {signal});
    field.addEventListener("keydown", event => {
        if (event.key !== "Escape" || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        setWriting(false);
    }, {signal});
    // An empty field leaves with the keyboard of the phone. One with words stays.
    form.addEventListener("focusout", () => setTimeout(() => {
        if (!signal.aborted && !form.hidden && !form.contains(document.activeElement) && !field.value.trim() && document.hasFocus()) setWriting(false);
    }, 200), {signal});
    closers.push(() => {
        if (form.hidden) return false;
        setWriting(false);
        return true;
    });
    const screen = window.visualViewport;
    const lift = () => talk.style.setProperty("--movie-keyboard", Math.max(0, Math.round(innerHeight - screen.height - screen.offsetTop)) + "px");
    for (const type of ["resize", "scroll"]) screen?.addEventListener(type, lift, {signal});

    // The free picture between the pill and the seek row, for the card, the bubbles and the messages.
    const seekRow = root.querySelector(".movie-ui-seekrow");
    const sizes = new ResizeObserver(() => {
        const all = root.getBoundingClientRect();
        root.style.setProperty("--watch-top", Math.round(top.getBoundingClientRect().bottom - all.top - parseFloat(getComputedStyle(top).paddingBottom)) + "px");
        root.style.setProperty("--watch-bottom", Math.round(all.bottom - seekRow.getBoundingClientRect().top) + "px");
    });
    for (const node of [root, top, seekRow.parentElement]) sizes.observe(node);

    /** The one button of the chat stands in the pill, or at the bottom of the screen after the film. */
    function placeWriteButton() {
        const place = end.open ? end.foot : pill, focused = document.activeElement === writeButton;
        if (writeButton.parentElement === place) return;
        place.append(writeButton);
        if (focused) writeButton.focus({preventScroll: true});
    }
    const end = createEndScreen({...endParts, ui, signal, me, memory, face, turned: placeWriteButton});
    root.append(talk);

    /** A few words when somebody comes, goes, stops the film or moves it; the picture alone would leave people guessing. */
    function tellChanges(before) {
        const was = id => before.members.find(member => member.profile_id === id), resting = room.reason === "break";
        // The faces on the card of a break and on the last screen already show it, so there the words are for screen readers.
        const tell = text => { if (resting || end.open) news.textContent = text; else hint(text); };
        for (const member of others()) {
            const old = was(member.profile_id);
            if (!old || old.status === "lost" && member.status !== "lost") tell(t("{0} is watching with you.", member.name));
            else if (member.status === "lost" && old.status !== "lost") tell(resting ? t("{0} has no connection", member.name) : t("{0} lost the connection.", member.name));
            else if (member.status === "choosing" && old.status !== "choosing") tell(t("Choosing now: {0}", member.name));
        }
        for (const member of before.members) if (!memberOf(member.profile_id)) tell(t("{0} left.", member.name));
        if (resting && before.reason !== "break") news.textContent = t("On a break: {0}", names(room.members.filter(member => member.status === "away")));
        else if (before.reason === "break" && !resting) news.textContent = t("Everyone is back.");
        const by = others().find(member => member.profile_id === room.changed_by);
        if (!by || before.item_id !== room.item_id || end.open) return;
        if ((before.playing || before.reason === "loading") && !room.playing && !room.reason) hint(t("{0} paused.", by.name));
        else if (room.reason === "loading" && before.reason !== "loading" && memberOf(me)?.status === "loading") hint(t("{0} went to {1}.", by.name, clock(room.position)));
    }

    function draw() {
        drawBreak();
        drawPill();
        drawWaiting();
        drawSheet();
        talk.hidden = !others().length;
        makeRoom();
    }
    function update(next) {
        const before = room;
        room = next;
        root.classList.toggle("movie-together", !!room);
        drawBreak();
        end.update(room);
        if (before && room) tellChanges(before);
        draw();
        if (!before && room && !memory.family.some(person => person.id === me)) void loadFamily();
        if (!before && room && memory.writing && !talk.hidden) setWriting(true);
    }
    signal.addEventListener("abort", () => {
        sizes.disconnect();
        clearTimeout(inviteTimer);
        for (const timer of timers) clearTimeout(timer);
    }, {once: true});
    talk.hidden = true;
    return {update, messages, running: drawWaiting, look: end.draw};
}

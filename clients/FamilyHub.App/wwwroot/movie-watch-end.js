// The screen after a film that people watched together (the owner's pick of 29 Nov 2026, picture A): everybody's face, and three large
// tiles: what comes next, leaving, and hearts for this title. It opens for everyone once the credits roll.
import { text as t } from "./strings.js";
import { icon, make } from "./movie-player-ui-dom.js";
import { heartPath } from "./movie-helpers.js";
import { keepFaces, names, numberOf, sameTitle } from "./movie-watch-parts.js";

const SVG = "http://www.w3.org/2000/svg";
const shapes = {
    next: ["M3.800 4.200 15 12 3.800 19.800Z", "M18.900 4.200h1.500v15.600h-1.500Z"],
    leave: "M12 3.900 3 11.900h2.700v8h3.500v-4.700h5.600v4.700h3.500v-8H21Z",
    rate: heartPath
};
/** A filled shape that turns from white to the blue of the light around it. */
function glyph(name) {
    const drawing = icon(shapes[name]), shade = document.createElementNS(SVG, "linearGradient"), id = "movie-end-" + name;
    drawing.classList.add("movie-end-glyph");
    for (const [key, value] of Object.entries({id, x1: 0, y1: 0, x2: 0, y2: 1})) shade.setAttribute(key, value);
    shade.append(document.createElementNS(SVG, "stop"), document.createElementNS(SVG, "stop"));
    shade.lastChild.setAttribute("offset", "1");
    for (const part of ["fill", "stroke"]) drawing.querySelector("g").setAttribute(part, `url(#${id})`);
    drawing.prepend(shade);
    return drawing;
}
const write = (node, text) => { if (node.textContent !== text) node.textContent = text; };

/**
 * @param {object} ctx
 * @param {object} ctx.ui  the player's controls (movie-player-ui.js)
 * @param {AbortSignal} ctx.signal  aborts with this player
 * @param {string} ctx.me  profile id of the person here
 * @param {object} ctx.item  the film or episode here, and @param {HTMLVideoElement} ctx.media  its video
 * @param {object} ctx.memory  what outlives one player; seen is the title whose screen was closed to go back to the film
 * @param {Function} ctx.face  draws a person
 * @param {object} ctx.hearts  movie-hearts.js for this title
 * @param {Function} ctx.pick  opens the library to choose for everyone @param {Function} ctx.close  leaves the others and the film
 * @param {Function} ctx.turned  the screen opened or closed
 */
export function createEndScreen({ui, signal, me, item, media, memory, face, hearts, pick, close, turned}) {
    const {root, hint, playButton} = ui, {button, sheets, closers, layerKeys, credits, next, playNext} = ui.together;
    const film = item.Type !== "Episode";
    let room = null, open = false, changedAt = -Infinity, family = [];
    const others = () => room?.members.filter(member => member.profile_id !== me) ?? [];
    const lately = time => performance.now() - changedAt < time;

    const layer = make("section", "movie-watch movie-watch-end"), panel = make("div", "movie-end-panel");
    layer.hidden = true;
    layer.setAttribute("role", "dialog");
    layer.setAttribute("aria-modal", "true");
    layer.setAttribute("aria-label", t("What next?"));
    const circle = make("ul", "movie-end-faces"), tiles = make("div", "movie-end-tiles"), foot = make("div", "movie-end-foot"), faces = new Map();
    circle.setAttribute("role", "list");
    function tile(shape, title, run) {
        // The screen may open right under a press that was meant for the film.
        const node = run ? button("movie-end-tile", "", null, {}, () => { if (!lately(600)) run(); }) : make("div", "movie-end-tile");
        const words = make("span", "movie-end-words"), label = make("strong", "", title), more = make("span", "movie-end-more");
        node.removeAttribute("aria-label");
        words.append(label, more);
        node.append(glyph(shape), words);
        return {node, words, label, more};
    }
    const nextTile = tile("next", "", () => next() ? playNext() : pick()), leaveTile = tile("leave", t("Leave"), close);
    const rateTile = tile("rate", film ? t("Rate the film") : t("Rate the series"));
    const back = button("movie-end-back", "", null, {}, goBack);
    back.removeAttribute("aria-label");
    back.textContent = film ? t("Back to the film") : t("Back to the episode");
    tiles.append(nextTile.node, leaveTile.node, rateTile.node);
    foot.append(back);
    panel.append(circle, tiles, foot);
    layer.append(panel);
    const openButton = button("movie-end-open", "", null, {}, () => {
        memory.seen = null;
        draw();
    });
    openButton.removeAttribute("aria-label");
    openButton.textContent = t("What next?");
    openButton.hidden = true;
    root.append(openButton, layer);

    // The hearts: the last press counts, however fast somebody presses. A title without a number outside has none.
    const row = make("div", "movie-end-hearts");
    row.setAttribute("role", "radiogroup");
    row.setAttribute("aria-label", rateTile.label.textContent);
    rateTile.more.replaceWith(row);
    rateTile.node.hidden = true;
    let saved = 0, wanted = 0, saving = false, readTimer;
    const choices = [1, 2, 3, 4, 5].map(count => {
        const heart = button("movie-end-heart", t("{0} of 5 hearts", count), heartPath, {}, () => { if (!lately(600)) void give(count); });
        heart.setAttribute("role", "radio");
        row.append(heart);
        return heart;
    });
    function drawHearts() {
        choices.forEach((heart, index) => {
            heart.classList.toggle("is-given", index < wanted);
            heart.setAttribute("aria-checked", String(index + 1 === wanted));
            heart.tabIndex = index === Math.max(0, wanted - 1) ? 0 : -1;
        });
        rateTile.node.classList.toggle("is-rated", wanted > 0);
    }
    function takeHearts(given) {
        family = given;
        saved = given.find(one => one.profile_id === me)?.hearts ?? 0;
        if (open) drawFaces();
    }
    async function give(count) {
        wanted = count;
        drawHearts();
        if (saving) return;
        saving = true;
        while (wanted !== saved && !signal.aborted) {
            const asked = wanted, reply = await hearts.give(asked);
            if (reply.family) takeHearts(reply.family);
            else if (wanted === asked) {
                wanted = saved;
                hint(reply.problem);
            }
        }
        saving = false;
        drawHearts();
    }
    async function readHearts() {
        clearTimeout(readTimer);
        const given = await hearts.read();
        if (signal.aborted) return;
        if (given && !saving) {
            takeHearts(given);
            wanted = saved;
            drawHearts();
        }
        if (given) rateTile.node.hidden = false;
        // The hearts of the others appear while everybody is on this screen.
        clearTimeout(readTimer);
        if (given !== false && (open || !given)) readTimer = setTimeout(readHearts, open ? 5000 : 20_000);
    }

    /** The person here stands in the middle and is the largest. */
    function drawFaces() {
        const rest = others(), half = Math.ceil(rest.length / 2), line = [...rest.slice(0, half), room.members.find(member => member.profile_id === me), ...rest.slice(half)].filter(Boolean);
        keepFaces(circle, faces, line, member => {
            const node = make("li"), given = make("span", "movie-end-given");
            given.append(icon(heartPath), make("b"));
            node.append(face(member.profile_id, member.name), given);
            return node;
        });
        line.forEach((member, index) => {
            const node = faces.get(member.profile_id), far = Math.abs(index - (line.length - 1) / 2), count = family.find(one => one.profile_id === member.profile_id)?.hearts;
            node.style.setProperty("--far", far);
            node.style.zIndex = String(9 - Math.round(far));
            node.querySelector(".movie-end-given").hidden = !count;
            write(node.querySelector("b"), String(count ?? ""));
            node.setAttribute("aria-label", count ? t("{0}, {1} of 5 hearts", member.name, count) : member.name);
        });
    }
    function drawTiles() {
        const episode = next(), choosing = others().filter(member => member.status === "choosing"), together = others().length > 0;
        write(nextTile.label, episode ? t("Next episode") : film ? t("Pick another film") : t("Pick something else"));
        write(nextTile.more, episode ? [numberOf(episode), episode.Name].filter(Boolean).join(" ")
            : choosing.length ? t("Choosing now: {0}", names(choosing)) : together ? t("It starts for everyone") : "");
        write(leaveTile.more, together ? t("The others stay") : "");
    }

    /** Everybody sees this screen at the same time. Going back to the film is each person's own choice. */
    function wants() {
        if (!room) return false;
        // Somebody chose the next title: the screen stays until it opens here.
        if (!sameTitle(item.Id, room.item_id)) return open;
        return room.credits && room.reason !== "break" && !sheets.openSheet && memory.seen !== room.item_id && credits() !== "after" &&
            (open || others().some(member => member.status !== "lost"));
    }
    function draw() {
        const now = wants(), focused = document.activeElement;
        if (room && !room.credits) memory.seen = null;
        openButton.hidden = now || !room?.credits || memory.seen !== room.item_id || !others().length || room.reason === "break";
        if (now) {
            drawFaces();
            drawTiles();
        }
        if (now !== open) turn(now, focused);
        else if (focused === openButton && openButton.hidden) playButton.focus({preventScroll: true});
        // The screen may open before the player is in the window, and what held the focus until then is gone by now.
        if (now && document.activeElement === document.body) nextTile.node.focus({preventScroll: true});
    }
    function turn(on, focused) {
        const within = layer.contains(focused) || focused === openButton || focused === document.body;
        open = on;
        changedAt = performance.now();
        layer.hidden = !on;
        root.classList.toggle("movie-ending", on);
        turned();
        if (!on) {
            if (within) (openButton.hidden ? playButton : openButton).focus({preventScroll: true});
            return ui.together.show();
        }
        hint("");
        void readHearts();
        // Whoever is writing goes on writing.
        if (!focused.closest(".movie-watch-write")) nextTile.node.focus({preventScroll: true});
    }
    function goBack() {
        if (lately(600)) return;
        memory.seen = room.item_id;
        draw();
    }
    closers.push(() => {
        if (!open) return false;
        changedAt = -Infinity;
        goBack();
        return true;
    });
    media.addEventListener("ended", () => {
        // There is nothing more to see.
        memory.seen = null;
        draw();
    }, {signal});
    // The second half of a double click on "Back to the film" would pause the film for everybody.
    root.addEventListener("click", event => {
        if (open || !lately(500) || !event.target.closest(".movie-ui-surface")) return;
        event.preventDefault();
        event.stopPropagation();
    }, {capture: true, signal});

    /** Arrows go to the nearest control in their direction. Nothing pressed here steers the film behind the screen. */
    layerKeys.push(event => {
        if (!open) return false;
        const across = {ArrowLeft: -1, ArrowRight: 1}[event.key], along = {ArrowUp: -1, ArrowDown: 1}[event.key];
        if (across || along) {
            event.preventDefault();
            const nodes = [...layer.querySelectorAll("button")].filter(node => node.getClientRects().length), from = document.activeElement.getBoundingClientRect();
            const apart = (start, end, first, last) => Math.max(0, first - end, start - last);
            const far = node => {
                const box = node.getBoundingClientRect();
                const ahead = across ? (box.left + box.width / 2 - from.left - from.width / 2) * across : (box.top + box.height / 2 - from.top - from.height / 2) * along;
                const aside = across ? apart(from.top, from.bottom, box.top, box.bottom) : apart(from.left, from.right, box.left, box.right);
                return ahead > 4 ? ahead + aside * 4 : Infinity;
            };
            const to = layer.contains(document.activeElement) ? nodes.reduce((best, node) => far(node) < far(best) ? node : best) : nextTile.node;
            if (!layer.contains(document.activeElement) || far(to) < Infinity) to.focus({preventScroll: true});
        } else if (event.key === " " && !event.target.closest("button")) event.preventDefault();
        return true;
    });

    // The bubbles of the chat take the free place beside the faces or above them, and the field the place of the last row.
    const sizes = new ResizeObserver(() => {
        const all = root.getBoundingClientRect(), line = circle.getBoundingClientRect();
        if (!line.width) return;
        for (const [name, size] of Object.entries({side: line.left - all.left, foot: all.bottom - foot.getBoundingClientRect().bottom}))
            root.style.setProperty("--end-" + name, Math.round(size) + "px");
    });
    for (const node of [root, circle, tiles]) sizes.observe(node);
    signal.addEventListener("abort", () => {
        sizes.disconnect();
        clearTimeout(readTimer);
    }, {once: true});

    return {
        foot, draw, first: nextTile.node,
        /** Where the faces end and the tiles begin. */
        floor: () => circle.getBoundingClientRect().bottom,
        get open() { return open; },
        /** The colours of the rings came. */
        forgetFaces() {
            circle.replaceChildren();
            faces.clear();
        },
        update(next) {
            const first = !room && next;
            room = next;
            if (first) void readHearts();
            draw();
        }
    };
}

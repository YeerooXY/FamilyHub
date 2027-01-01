// Choosing the next film for everybody. The library works as always; this bar says that the others wait for what is played here.
import { text as t } from "./strings.js";
import { icon, make, paths } from "./movie-player-ui-dom.js";
import { keepFaces, names } from "./movie-watch-parts.js";

/**
 * @param {object} ctx  the film screen (movie-session.js)
 * @param {string} me  profile id of the person here
 * @param {Function} face  draws a person
 * @param {Function} stop  goes back to the others
 */
export function createChoosingBar(ctx, me, face, stop) {
    const bar = make("section", "movie-choosing"), circle = make("span", "movie-watch-faces"), faces = new Map(), words = make("p");
    const close = make("button", "movie-choosing-stop");
    bar.hidden = true;
    words.setAttribute("role", "status");
    close.type = "button";
    close.setAttribute("aria-label", t("Stop choosing"));
    close.append(icon(paths.close));
    close.addEventListener("click", stop);
    bar.append(circle, words, close);
    ctx.host.append(bar);
    let others = [], message = null, messageTimer;
    function draw() {
        const shown = message ? others.filter(member => member.profile_id === message.profile_id) : others;
        const text = message?.text ?? (others.some(member => member.status !== "lost") ? t("Choose for everyone") : t("No connection to the others."));
        keepFaces(circle, faces, shown, member => face(member.profile_id, member.name));
        if (words.lastChild?.data !== text) words.replaceChildren(...(message ? [make("span", "movie-player-sr", message.name + ": ")] : []), text);
        // The round button for downloads makes room.
        ctx.positionDownloadTray();
    }
    return {
        update(room) {
            others = room.members.filter(member => member.profile_id !== me);
            bar.setAttribute("aria-label", t("Choosing for {0}", names(others)));
            bar.hidden = false;
            draw();
        },
        /** What somebody writes takes the place of the words for as long as it takes to read it. */
        messages(fresh) {
            message = fresh.at(-1);
            clearTimeout(messageTimer);
            messageTimer = setTimeout(() => { message = null; draw(); }, 6000 + message.text.length * 60);
            if (!bar.hidden) draw();
        },
        hide() {
            if (bar.contains(document.activeElement)) ctx.browse.focus({preventScroll: true});
            clearTimeout(messageTimer);
            message = null;
            bar.hidden = true;
            words.textContent = "";
            ctx.positionDownloadTray();
        }
    };
}

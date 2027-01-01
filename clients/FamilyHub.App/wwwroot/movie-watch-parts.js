// Small parts that the modules for watching together share: a film's name for the others, how much of it is loaded, and faces.
import { locale } from "./strings.js";
import { make } from "./movie-player-ui-dom.js";

export const sameTitle = (one, two) => !!one && !!two && one.replaceAll("-", "").toLowerCase() === two.replaceAll("-", "").toLowerCase();
export const names = members => new Intl.ListFormat(locale() ?? "en").format(members.map(member => member.name));

/** "S1:E2", or nothing for an episode without numbers. */
export const numberOf = item => item.ParentIndexNumber != null && item.IndexNumber != null ? `S${item.ParentIndexNumber}:E${item.IndexNumber}` : "";
export const titleOf = item => {
    const name = item.Type !== "Episode" ? item.Name : [item.SeriesName, numberOf(item) || item.Name].filter(Boolean).join(" ");
    return {item_id: item.Id, type: item.Type === "Episode" ? "episode" : "movie", title: (name || item.Id).slice(0, 300)};
};

/** This moment and the next two seconds are on the device. */
export function holds({buffered}, time) {
    for (let part = 0; part < buffered.length; part++)
        if (buffered.start(part) <= time + .1 && buffered.end(part) >= time + 2) return true;
    return false;
}
/** Enough of the film is here to start at once and go on for a moment. */
export function loaded({media, hls}) {
    if (media.seeking || media.readyState < 2) return false;
    // A film that stands still stops loading long before the browser calls it ready.
    return media.readyState > 3 || !hls && media.networkState === HTMLMediaElement.NETWORK_IDLE || holds(media, media.currentTime);
}

/** Draws people: a round picture, or the first letter on the person's own colour, inside a ring in that colour. */
export function createFaces({app, memory}) {
    return function face(id, name) {
        const ring = make("span", "movie-watch-face"), picture = make("span", "profile-avatar");
        const colour = memory.family.find(person => person.id === id)?.color;
        if (/^#[0-9a-f]{6}$/i.test(colour ?? "")) ring.style.setProperty("--avatar-color", colour);
        ring.setAttribute("aria-hidden", "true");
        picture.append(make("span", "", [...(name || "?")][0].toUpperCase()));
        ring.append(picture);
        if (!memory.pictures.has(id)) memory.pictures.set(id, app.invokeMethodAsync("MovieWatchPicture", id).catch(() => { memory.pictures.delete(id); }));
        void memory.pictures.get(id).then(source => {
            if (!source) return;
            const image = make("img");
            Object.assign(image, {alt: "", src: source});
            picture.replaceChildren(image);
        });
        return ring;
    };
}
/** One node for each person, so that a turning ring is never started again. */
export function keepFaces(parent, kept, members, create) {
    for (const [id, node] of kept) if (!members.some(member => member.profile_id === id)) {
        node.remove();
        kept.delete(id);
    }
    members.forEach((member, index) => {
        const id = member.profile_id;
        if (!kept.has(id)) kept.set(id, create(member));
        const node = kept.get(id);
        node.dataset.state = member.status;
        if (parent.children[index] !== node) parent.insertBefore(node, parent.children[index] ?? null);
    });
}

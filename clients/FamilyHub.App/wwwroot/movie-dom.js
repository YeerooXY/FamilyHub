// Small DOM helpers shared by the movie screens. They need nothing from the screen that uses them.

export function el(tag, text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
}

export function select(name, options) {
    const label = el("label", name), pick = el("select");
    for (const [value, text] of options) pick.add(new Option(text, value));
    label.append(pick);
    return pick;
}

export function button(label, run) {
    const b = el("button", label);
    b.type = "button";
    b.addEventListener("click", run);
    return b;
}

// Title-page glyphs: a film-play (trailer), a list with a minus (remove from Continue watching), a star (IMDb-style score).
export const filmPlayPath = "M4.5 6h15A2.5 2.5 0 0 1 22 8.5v7a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 15.5v-7A2.5 2.5 0 0 1 4.5 6ZM10 9l5 3-5 3Z";
export const listRemovePath = "M4 7h10.5M4 12h10.5M4 17h4.5M15.5 17h5.5";
export const starPath = "M12 3.5l2.6 5.3 5.9.9-4.2 4.1 1 5.8L12 17l-5.3 2.6 1-5.8-4.2-4.1 5.9-.9L12 3.5Z";

export const icon = path => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.setAttribute("class", "movie-icon");
    const shape = document.createElementNS(svg.namespaceURI, "path");
    shape.setAttribute("d", path);
    svg.append(shape);
    return svg;
};

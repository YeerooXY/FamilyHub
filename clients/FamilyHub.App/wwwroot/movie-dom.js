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

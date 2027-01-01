// Player icons, DOM helpers, time and byte formatting, and range tooltip placement.
import { fixed, text as t } from "./strings.js";

const SVG = "http://www.w3.org/2000/svg";
export const paths = {
    back: "M15 5l-7 7 7 7",
    close: "M6 6l12 12M18 6L6 18",
    check: "M5 12l4 4 10-10",
    download: "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
    resync: ["M4 11a8 8 0 0 1 13-6l3 3m0-5v5h-5", "M20 13a8 8 0 0 1-13 6l-3-3m0 5v-5h5"],
    minus: "M5 12h14",
    plus: "M5 12h14m-7-7v14",
    reset: "M4 11a8 8 0 1 1 2 7M4 5v6h6",
    play: "M8 4.5v15l12-7.5z",
    pause: "M5.5 4h4v16h-4zM14.5 4h4v16h-4z",
    skip: ["M12 5a8 8 0 1 1-7.4 5", "M14.5 2.5L12 5l2.5 2.5"],
    next: ["M5 5v14l10-7z", "M19 5v14"],
    episodes: ["M8 4h12v12H8z", "M4 8v12h12"],
    chapters: ["M12 6v14M12 6C9 3 5 3 2 4v14c4-1 7-1 10 2 3-3 6-3 10-2V4c-3-1-7-1-10 2", "M5 8h3m-3 4h3m8-4h3m-3 4h3"],
    subtitles: ["M4 5h16v11h-9l-4 4v-4H4z", "M7 9h10M7 12h6"],
    style: ["M4 8h16M4 16h16", "M9 5v6M15 13v6"],
    sound: ["M4 9v6h4l5 4V5L8 9z", "M16.5 9a4.5 4.5 0 0 1 0 6"],
    soundOff: ["M4 9v6h4l5 4V5L8 9z", "M17 9.5l4 5M21 9.5l-4 5"],
    expand: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
    collapse: "M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"
};

export function formatMovieBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return t("Unavailable");
    if (!bytes) return "0 MB";
    if (bytes < 1e6) return "< 1 MB";
    return bytes < 1e9 ? t("{0} MB", Math.round(bytes / 1e6)) : t("{0} GB", fixed(bytes / 1e9, 1));
}

export function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
}

/** On phones a sheet follows a finger that pulls it down, and closes when it was pulled far enough. */
export function pullToClose(sheet, close, signal) {
    let from = null, down = 0;
    const end = far => {
        if (from === null) return;
        from = null;
        sheet.style.translate = "";
        if (far) close();
    };
    sheet.addEventListener("touchstart", event => {
        end(false);
        if (event.touches.length > 1 || sheet.scrollTop > 0 || event.target.closest("input, select") || !matchMedia("(max-width: 599px)").matches) return;
        from = event.touches[0].clientY;
        down = 0;
    }, {passive: true, signal});
    sheet.addEventListener("touchmove", event => {
        if (from === null) return;
        const far = event.touches[0].clientY - from;
        if (far < 0 && down <= 6) return end(false);
        if (event.cancelable) event.preventDefault();
        down = Math.max(0, far);
        if (down > 6) sheet.style.translate = `0 ${down}px`;
    }, {passive: false, signal});
    sheet.addEventListener("touchend", () => end(down > 70), {signal});
    sheet.addEventListener("touchcancel", () => end(false), {signal});
}

export function icon(shape, { flip = false, label = "" } = {}) {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.setAttribute("class", "movie-icon");
    // Only the arrow mirrors; the number stays readable.
    const group = document.createElementNS(SVG, "g");
    if (flip) group.setAttribute("transform", "translate(24 0) scale(-1 1)");
    for (const d of [shape].flat()) {
        const path = document.createElementNS(SVG, "path");
        path.setAttribute("d", d);
        group.append(path);
    }
    svg.append(group);
    if (label) {
        const text = document.createElementNS(SVG, "text");
        text.setAttribute("x", "12");
        text.setAttribute("y", "16");
        text.setAttribute("text-anchor", "middle");
        text.setAttribute("class", "movie-icon-number");
        text.textContent = label;
        svg.append(text);
    }
    return svg;
}

export function clock(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
    const total = Math.floor(seconds), h = Math.floor(total / 3600), m = Math.floor(total % 3600 / 60), s = total % 60;
    return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

export function placeRangeTip(range, tip, fraction, thumbWidth) {
    const width = range.getBoundingClientRect().width;
    const half = tip.offsetWidth / 2;
    const center = thumbWidth / 2 + fraction * (width - thumbWidth);
    tip.style.left = Math.min(Math.max(center, half), Math.max(half, width - half)) + "px";
}

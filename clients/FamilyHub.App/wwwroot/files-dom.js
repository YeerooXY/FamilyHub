// Shared file icons, formatting and DOM helpers.
import { fixed } from "./strings.js";

export function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

export function bytes(n) {
    if (n < 1024) return `${n} B`;
    const units = ["KB", "MB", "GB", "TB"];
    let value = n / 1024, unit = 0;
    while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
    return `${value >= 100 ? Math.round(value) : fixed(value, 1)} ${units[unit]}`;
}

// Matches MusicIcon's outlined 24 px grid and 2 px stroke.
export const FOLDER = "M3 7V5a2 2 0 0 1 2-2h4l2 4h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z";
export const UPLOAD = "M12 16V3m-5 5 5-5 5 5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2";
export const DOWNLOAD = "M12 3v13m-5-5 5 5 5-5M4 20h16";
export const SHARE = "M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v13";
const FILE = "M6 3h8l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 1-2ZM14 3v5h5M9 12h6m-6 4h6";
// Each kind has its own colour and icon, drawn by CSS and SVG, so a shelf of files never shows one shared stock image.
const KINDS = {
    image: { ext: "jpg jpeg png gif webp bmp avif", icon: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M9 9h.01" },
    video: { ext: "mp4 mov m4v mkv webm avi", icon: "M4 6h11v12H4zM15 10l5-3v10l-5-3" },
    audio: { ext: "mp3 m4a flac wav ogg opus aac", icon: "M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0m11-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0" },
    pdf: { ext: "pdf", icon: FILE },
    sheet: { ext: "xls xlsx csv ods numbers", icon: "M5 4h14v16H5zM5 10h14M5 15h14M11 4v16" },
    archive: { ext: "zip rar 7z tar gz", icon: "M6 3h12v18H6zM12 3v4m0 2v2m0 2v2" },
    text: { ext: "txt md json log xml yml yaml ini", icon: FILE },
    doc: { ext: "doc docx odt rtf ppt pptx odp pages key", icon: FILE },
};
const TEXT_PREVIEW = new Set("txt md json log xml yml yaml ini csv".split(" "));
export const kindOf = (name) => {
    const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
    const kind = Object.keys(KINDS).find((key) => KINDS[key].ext.split(" ").includes(ext));
    return { key: kind ?? "file", icon: kind ? KINDS[kind].icon : FILE, ext };
};
export const previewKind = (name) => {
    const { key, ext } = kindOf(name);
    return key === "image" ? "image" : TEXT_PREVIEW.has(ext) ? "text" : "";
};
export const PREVIEW_LIMIT = { image: 25 * 1024 * 1024, text: 512 * 1024 };

export function icon(path) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("class", "files-icon");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const shape = document.createElementNS(svg.namespaceURI, "path");
    shape.setAttribute("d", path);
    svg.append(shape);
    return svg;
}

export function button(className, label, shape) {
    const node = el("button", className, label);
    node.type = "button";
    if (shape) node.prepend(icon(shape));
    return node;
}

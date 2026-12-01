// Caption text cleanup, picture-relative placement and timed rendering.
import { make } from "./movie-player-ui-dom.js";

// Subtitles are drawn here, not by the browser: the browser puts them at the bottom of the whole video box, which is far
// below the picture on a phone held upright and under the seek bar while the controls show. YouTube's ">>" speaker marks go.
export function cleanCue(text) {
    return String(text ?? "").replace(/<[^>]+>/g, "").split("\n").map(line => line.replace(/^\s*(?:&gt;|>){2,}\s*/, "").trim()).filter(Boolean).join("\n");
}
// Distance from the bottom of the window to the bottom edge of the subtitle block, in pixels.
export function subtitleBottom({ width, height, videoWidth, videoHeight, barTop = null }) {
    const scale = videoWidth && videoHeight ? Math.min(width / videoWidth, height / videoHeight) : 1;
    const picture = videoWidth && videoHeight ? videoHeight * scale : height;
    const pictureBottom = (height + picture) / 2;
    let edge = pictureBottom - Math.max(12, picture * 0.05);
    if (barTop !== null) edge = Math.min(edge, barTop - 8);
    return Math.max(8, Math.round(height - edge));
}

// Hides sound descriptions from a cue at render time; the subtitle file is never edited. Only whole lines go: a line of bracketed
// descriptions, a line of music notes, or a capitalised speaker label ("NARRATOR: "). Brackets or lyrics inside a sentence stay.
export function hideSoundDescriptions(text) {
    return String(text ?? "")
        .replace(/^[ \t]*(?:-[ \t]*)?(?:[[(][^[\]()]*[\])][ \t]*)+$/gm, "")
        .split("\n")
        .map(line => /^[\s♪♫♬#*]*$/.test(line) && /[♪♫♬]/.test(line) ? "" :
            line.replace(/^(\s*(?:-\s*)?)[A-Z][A-Z .'-]{1,24}:\s+/, "$1"))
        .filter(line => line.trim() && !/^\s*(?:-\s*)?[A-Z][A-Z .'-]{1,24}:\s*$/.test(line))
        .join("\n");
}

export function createPlayerCaptions({media, root, chapterStrip, seekRow, subs, signal, settings}) {
    // Subtitles: draw the active cues just above the bottom of the picture, and above the seek row while the controls show.
    const entities = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };
    let watched = [], frame, drawnText;
    function placeSubs() {
        const area = root.getBoundingClientRect();
        const hidden = root.classList.contains("movie-idle");
        const barTop = hidden ? null : (chapterStrip.hidden ? seekRow : chapterStrip).getBoundingClientRect().top - area.top;
        subs.style.bottom = subtitleBottom({ width: area.width, height: area.height, videoWidth: media.videoWidth, videoHeight: media.videoHeight, barTop }) + "px";
    }
    function drawCues() {
        const {shift, speed, subtitleStyle} = settings;
        const text = watched.flatMap(track => {
            if (!shift && !speed) return [...(track.activeCues ?? [])].map(cue => cue.text);
            const cues = track.cues;
            if (!cues?.length) return [];
            const anchor = cues[0].startTime;
            // Compare in the original cue timeline to apply the same transform to both edges.
            const time = anchor + (media.currentTime - shift / 10 - anchor) / (1 + speed / 10000);
            const active = [];
            for (const cue of cues) {
                if (cue.startTime > time) break;
                if (time < cue.endTime) active.push(cue.text);
            }
            return active;
        }).join("\n");
        if (text === drawnText) return;
        drawnText = text;
        const cleaned = cleanCue(text).replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, entity => entities[entity]);
        const lines = (subtitleStyle.hideSdh ? hideSoundDescriptions(cleaned) : cleaned).split("\n").filter(Boolean);
        subs.replaceChildren(...lines.map(line => make("span", "movie-ui-sub", line)));
        placeSubs();
    }
    function paintTimedFrame() {
        drawCues();
        if ((settings.shift || settings.speed) && watched.length && !media.paused && !media.ended)
            frame = requestAnimationFrame(paintTimedFrame);
    }
    function refreshCueTiming() {
        cancelAnimationFrame(frame);
        watchTracks();
        paintTimedFrame();
    }
    function watchTracks() {
        for (const track of watched) track.removeEventListener("cuechange", drawCues);
        watched = [...media.textTracks].filter(track => track.mode === "hidden");
        for (const track of watched) track.addEventListener("cuechange", drawCues);
        drawCues();
    }
    media.textTracks.addEventListener("change", watchTracks, { signal });
    media.textTracks.addEventListener("addtrack", watchTracks, { signal });
    media.textTracks.addEventListener("removetrack", watchTracks, { signal });
    for (const type of ["play", "pause", "ended"]) media.addEventListener(type, refreshCueTiming, { signal });
    for (const type of ["seeking", "seeked", "timeupdate"]) media.addEventListener(type, drawCues, { signal });
    for (const type of ["loadedmetadata", "resize"]) media.addEventListener(type, placeSubs, { signal });
    window.addEventListener("resize", placeSubs, { signal });
    for (const type of ["fullscreenchange", "webkitfullscreenchange"])
        document.addEventListener(type, placeSubs, { signal });
    const classWatcher = new MutationObserver(placeSubs);
    classWatcher.observe(root, { attributes: true, attributeFilter: ["class"] });
    signal.addEventListener("abort", () => {
        cancelAnimationFrame(frame);
        classWatcher.disconnect();
        for (const track of watched) track.removeEventListener("cuechange", drawCues);
    });
    function redrawCues() {
        drawnText = undefined;
        drawCues();
    }
    return {placeSubs, refreshCueTiming, redrawCues};
}

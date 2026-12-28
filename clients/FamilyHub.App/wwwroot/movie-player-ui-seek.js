// Seek bar, chapter navigation and trickplay previews.
import { text as t } from "./strings.js";
import { clock, make, placeRangeTip } from "./movie-player-ui-dom.js";

export function createPlayerSeek({ctx, root, button, chapterStrip, chaptersButton, seek, loaded, elapsed, remaining, tip, previewFrame,
    tipTime, chapterTrack, placeSubs, show, updatePlaybackOverlays, showShortcut}) {
    const {media, signal} = ctx;
    let dragging = false;
    // Seek bar.
    const duration = () => Number.isFinite(media.duration) && media.duration > 0 ? media.duration : 0;
    let chapters = [], chapterDuration, trickplay, previewIndex, hoverFraction, tipFraction;
    const previewTiles = new Map();
    function setChapterStrip(open) {
        if (!open && chapterStrip.contains(document.activeElement)) chaptersButton.focus({preventScroll: true});
        chapterStrip.hidden = !open;
        chaptersButton.setAttribute("aria-expanded", String(open));
        if (open) {
            const index = Math.max(0, chapters.filter(chapter => chapter.time <= media.currentTime).length - 1);
            chapterStrip.children[index]?.focus();
        }
        placeSubs();
        show();
    }
    function paintChapters(total) {
        if (chapterDuration === total) return;
        chapterDuration = total;
        const boundaries = chapters.filter(chapter => chapter.time > 0 && chapter.time < total);
        chapterTrack.hidden = !ctx.chapterMarks || !boundaries.length;
        seek.classList.toggle("movie-seek-chapters", !chapterTrack.hidden);
        const stops = boundaries.map(({time}) => {
            const at = (time / total * 100).toFixed(4) + "%";
            return `#000 calc(${at} - 1px), transparent calc(${at} - 1px) calc(${at} + 1px), #000 calc(${at} + 1px)`;
        });
        chapterTrack.style.setProperty("--chapter-mask", stops.length ? `linear-gradient(90deg, ${stops.join(", ")})` : "none");
    }
    // Where the film could play to without another byte (28 Dec 2026).
    function loadedUntil(at) {
        const parts = media.buffered;
        for (let index = 0; index < (parts?.length ?? 0); index++)
            if (parts.start(index) <= at + .5 && parts.end(index) > at) return parts.end(index);
        return at;
    }
    function paint() {
        const total = duration(), at = Number.isFinite(media.currentTime) ? media.currentTime : 0;
        seek.max = String(total || 1);
        if (!dragging) seek.value = String(total ? Math.min(at, total) : 0);
        const fraction = total ? Math.min(1, (dragging ? Number(seek.value) : at) / total) : 0;
        seek.style.setProperty("--pct", (fraction * 100).toFixed(2) + "%");
        chapterTrack.style.setProperty("--pct", seek.style.getPropertyValue("--pct"));
        const until = total ? Math.min(total, loadedUntil(at)) : 0, ahead = Math.floor(until - at);
        for (const bar of [seek, chapterTrack]) bar.style.setProperty("--loaded", (total ? until / total * 100 : 0).toFixed(2) + "%");
        // On a long film a minute is a sliver of the bar, so it stands there in figures too, until the rest is all here.
        const text = total && !dragging && until < total - 1 ? t("{0} loaded", clock(ahead)) : "";
        if (loaded.textContent !== text) loaded.textContent = text;
        loaded.style.setProperty("--at", fraction.toFixed(4));
        paintChapters(total);
        const left = total ? Math.max(0, total - (dragging ? Number(seek.value) : at)) : 0;
        remaining.textContent = clock(left);
        elapsed.textContent = clock(dragging ? Number(seek.value) : at);
        seek.setAttribute("aria-valuetext", `${clock(dragging ? Number(seek.value) : at)} of ${clock(total)}`);
        updatePlaybackOverlays();
    }
    function paintPreview() {
        if (!trickplay || previewIndex == null) return;
        const {width, height, columns, rows, url} = trickplay;
        const perTile = columns * rows, sheet = Math.floor(previewIndex / perTile), frame = previewIndex % perTile;
        let tile = previewTiles.get(sheet);
        if (!tile) {
            tile = new Image();
            previewTiles.set(sheet, tile);
            if (previewTiles.size > 6) previewTiles.delete(previewTiles.keys().next().value);
            tile.onload = () => {
                if (signal.aborted || tip.hidden) return;
                paintPreview();
                placeRangeTip(seek, tip, tipFraction, 14);
            };
            tile.onerror = () => { if (!signal.aborted) ctx.previewFailed?.("image_failed"); };
            tile.src = url(sheet);
        }
        previewFrame.hidden = !tile.complete || !tile.naturalWidth;
        if (previewFrame.hidden) return;
        previewFrame.style.aspectRatio = `${width} / ${height}`;
        previewFrame.style.backgroundImage = `url("${tile.src}")`;
        previewFrame.style.backgroundSize = `${columns * 100}% ${rows * 100}%`;
        previewFrame.style.backgroundPosition = `${columns === 1 ? 0 : frame % columns * 100 / (columns - 1)}% ${rows === 1 ? 0 : Math.floor(frame / columns) * 100 / (rows - 1)}%`;
    }
    function showTip(at = Number(seek.value)) {
        const total = duration();
        const fraction = total ? at / total : 0;
        tipFraction = fraction;
        tipTime.textContent = clock(at);
        tip.hidden = false;
        if (trickplay) {
            previewIndex = Math.min(trickplay.count - 1, Math.floor(at * 1000 / trickplay.interval));
            paintPreview();
        }
        placeRangeTip(seek, tip, fraction, 14);
    }
    seek.addEventListener("pointermove", event => {
        if (event.pointerType === "touch" || dragging || !duration()) return;
        const {left, width} = seek.getBoundingClientRect();
        hoverFraction = Math.min(1, Math.max(0, (event.clientX - left - 7) / Math.max(1, width - 14)));
        showTip(hoverFraction * duration());
    }, {signal, passive: true});
    seek.addEventListener("pointerleave", () => {
        hoverFraction = undefined;
        if (!dragging) tip.hidden = true;
    }, {signal});
    seek.addEventListener("input", () => { dragging = true; paint(); showTip(); show(); }, { signal });
    seek.addEventListener("change", () => {
        media.currentTime = Number(seek.value);
        dragging = false;
        if (hoverFraction != null) showTip(hoverFraction * duration());
        else tip.hidden = true;
        paint();
        show();
    }, { signal });
    for (const type of ["blur", "pointercancel"])
        seek.addEventListener(type, () => {
            dragging = false;
            hoverFraction = undefined;
            tip.hidden = true;
            paint();
        }, { signal });

    function setSeekImages(rows, images) {
        chapters = rows;
        trickplay = images;
        chaptersButton.hidden = !chapters.length;
        root.classList.toggle("movie-has-chapters", Boolean(chapters.length));
        chapterDuration = undefined;
        for (const chapter of chapters) {
            const action = button("movie-chapter", `${chapter.name}, ${clock(chapter.time)}`, null, {}, () => {
                if (!duration()) return;
                try { media.currentTime = Math.min(chapter.time, duration()); }
                catch { ctx.chapterFailed?.("seek_failed"); showShortcut(t("Could not open this chapter. Try again.")); return; }
                setChapterStrip(false);
            });
            if (chapter.image) {
                const image = make("img");
                image.alt = "";
                image.loading = "lazy";
                image.referrerPolicy = "no-referrer";
                image.onerror = () => { image.remove(); ctx.chapterFailed?.("image_failed"); };
                image.src = chapter.image;
                action.append(image);
            }
            action.append(make("strong", "", chapter.name), make("span", "", clock(chapter.time)));
            chapterStrip.append(action);
        }
        paint();
    }
    return {duration, paint, setChapterStrip, setSeekImages, get dragging() { return dragging; }};
}

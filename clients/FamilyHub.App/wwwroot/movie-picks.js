// Three recommended releases out of a long search result: the best quality that arrives soon, a 1080p middle ground, and a budget copy.
// Pure functions: the release list passes plain row objects in and draws what comes back.

import { CAMERA_COPY } from "./movie-releases-metadata.js";

const GB = 1e9;
export const FAST_ENOUGH_SECONDS = 2 * 24 * 3600;   // "best quality" must finish within two days
export const MIN_BEST_SEEDERS = 10;
const MIDDLE_GB_PER_HOUR = [6, 20];                  // about 12 to 40 GB for a two hour film
const BUDGET_MAX_GB_PER_HOUR = 6;

/** Whether a release may be recommended at all. Everything else stays under "Show all releases". */
export function eligible(row) {
    if (row.site || row.unavailable || row.upscaled || row.mismatch) return false;
    if (!(row.height >= 720 && row.height < 4320)) return false;          // no 8K screen, nothing below 720p
    if (row.quality?.tier === "poor" || CAMERA_COPY.test(row.title)) return false;
    if (/\b(?:fan[ ._-]?edit|sample|trailer)\b/i.test(row.title)) return false;
    return row.seeders >= 3 && row.size > 0;
}

/** Higher is better. Picture counts most, then the source, then HDR, then the sound, then the codec. */
export function score(row) {
    const title = row.title;
    let points = row.height >= 2160 ? 40 : row.height >= 1080 ? 25 : 10;
    points += /\bremux\b/i.test(title) ? 30 : /\b(?:blu[ ._-]?ray|bdrip|brrip)\b/i.test(title) ? 22
        : /\bweb[ ._-]?dl\b/i.test(title) ? 15 : /\bweb[ ._-]?rip\b/i.test(title) ? 10 : /\b[hp]dtv\b/i.test(title) ? 4 : 8;
    points += /\b(?:DV|DOVI|Dolby[ ._-]?Vision)\b/i.test(title) ? 8 : /\b(?:HDR(?:10)?(?:\+)?|HLG)\b/i.test(title) ? 6 : 0;
    points += /\batmos\b/i.test(title) || /\bdts[ ._:-]*x\b/i.test(title) ? 7
        : /\b(?:truehd|dts[ ._-]*hd)/i.test(title) ? 6 : /\b(?:ddp|dd\+|e[ ._-]?ac3)/i.test(title) ? 3 : /\bdts\b/i.test(title) ? 2 : 0;
    points += /\b(?:x265|h[ ._]?265|hevc|av1)\b/i.test(title) ? 3 : 0;
    // A crushed encode loses detail: compare its bitrate with what the picture size needs.
    if (row.minutes > 0) {
        const mbps = row.size * 8 / (row.minutes * 60 * 1e6);
        const needed = row.height >= 2160 ? 10 : row.height >= 1080 ? 4 : 2;
        if (mbps < needed) points -= Math.round((1 - mbps / needed) * 20);
    }
    if (row.audio?.includes("hu")) points += 10;
    return points;
}

const gigabytesPerHour = row => row.minutes > 0 ? row.size / GB / (row.minutes / 60) : null;
const byScore = (a, b) => score(b) - score(a) || a.size - b.size;

/**
 * Returns up to three picks as {slot, row}. Slots: "best", "middle", "budget".
 * A release is never picked twice: when two slots would choose the same file, only the first keeps it.
 */
export function pickReleases(rows) {
    const candidates = rows.filter(eligible);
    if (!candidates.length) return [];
    const picks = [], used = new Set();
    const take = (slot, list) => {
        const row = list.find(item => !used.has(item));
        if (!row) return;
        used.add(row);
        picks.push({slot, row});
    };
    take("best", candidates.filter(row => row.seeders >= MIN_BEST_SEEDERS && row.seconds <= FAST_ENOUGH_SECONDS).sort(byScore));

    const known = candidates.filter(row => gigabytesPerHour(row) !== null);
    let middle;
    if (known.length === candidates.length) {
        middle = candidates.filter(row => {
            const rate = gigabytesPerHour(row);
            return rate >= MIDDLE_GB_PER_HOUR[0] && rate <= MIDDLE_GB_PER_HOUR[1];
        });
    } else {
        // The length of the film or series is unknown: take the middle half by size.
        const sizes = candidates.map(row => row.size).sort((a, b) => a - b);
        const low = sizes[Math.floor(sizes.length * .25)], high = sizes[Math.ceil(sizes.length * .75) - 1];
        middle = candidates.filter(row => row.size >= low && row.size <= high);
    }
    // The middle ground is a 1080p copy: in the usual size range when one exists, otherwise any 1080p release.
    // It is always a smaller file than the best quality pick; a bigger one is no middle ground.
    const smaller = row => !picks.length || row.size < picks[0].row.size;
    const fullHd = row => row.height >= 1080 && row.height < 2160 && smaller(row);
    const middle1080 = middle.filter(fullHd);
    take("middle", (middle1080.length ? middle1080 : candidates.some(fullHd) ? candidates.filter(fullHd) : middle.filter(smaller)).sort(byScore));

    // Budget: the smallest file that still looks decent.
    const floor = known.length === candidates.length
        ? candidates.filter(row => gigabytesPerHour(row) <= BUDGET_MAX_GB_PER_HOUR && row.seconds <= FAST_ENOUGH_SECONDS)
        : candidates;
    const decent = floor.filter(row => !(row.minutes > 0) ||
        row.size * 8 / (row.minutes * 60 * 1e6) >= (row.height >= 1080 ? 2.5 : 1.2));
    take("budget", decent.sort((a, b) => a.size - b.size || score(b) - score(a)));
    return picks;
}

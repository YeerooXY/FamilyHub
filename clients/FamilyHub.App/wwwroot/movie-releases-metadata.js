// Release title parsing, quality, sound, ratings and download estimates.
import { fixed, locale, text as t } from "./strings.js";

export const gib = 1024 ** 3;
// Download times assume this connection; the real speed depends on the server's line and on how many people share the file.
export const ASSUMED_MBPS = 100;

export function number(value) {
    return Number.isFinite(value) && value >= 0 ? value : null;
}

export function resolution(title) {
    const height = title.match(/\b(4320|2160|1440|1080|720|576|540|480)[pi]\b/i)?.[1];
    if (height) return Number(height);
    if (/\b8K\b/i.test(title)) return 4320;
    if (/\b(?:4K|UHD)\b/i.test(title)) return 2160;
    if (/\bFHD\b/i.test(title)) return 1080;
    return /(?<!DTS[ ._-])\bHD\b/i.test(title) ? 720 : 0;
}

const audioFormats = {
    atmos: ["Atmos", "Dolby Atmos"],
    eac3: ["DDP", "Dolby Digital Plus"],
    ac3: ["AC3", "Dolby Digital"],
    truehd: ["TrueHD", "Dolby TrueHD"],
    dtsma: ["DTS-HD MA", "DTS-HD Master Audio"],
    dtshra: ["DTS-HD HRA", "DTS-HD High Resolution Audio"],
    dtsx: ["DTS:X", "DTS:X"],
    dts: ["DTS", "DTS"],
    aac: ["AAC", "AAC"],
    flac: ["FLAC", "FLAC"],
    opus: ["Opus", "Opus"],
    mp3: ["MP3", "MP3"]
};

function soundFormat(codec, channels) {
    const format = Object.prototype.hasOwnProperty.call(audioFormats, codec) ? audioFormats[codec] : null;
    if (!format && !channels) return null;
    const suffix = codec === "atmos" || codec === "dtsx" ? "" : channels;
    return {
        label: [format?.[0], suffix].filter(Boolean).join(" "),
        name: t("Sound: ") + [format?.[1], suffix].filter(Boolean).join(" ")
    };
}

export function releaseSound(title) {
    if (/\batmos\b/i.test(title)) return soundFormat("atmos");
    if (/\bdts[ ._:-]*x\b/i.test(title)) return soundFormat("dtsx");
    const match = title.match(/\b(dts[ ._-]*hd[ ._-]*(?:ma|hra)|ddp|dd\+|e[ ._-]?ac3|ac3|truehd|dts|aac|flac|opus|mp3)(?:[ ._-]*([12]\.0|[257]\.1)(?!\d|\.\d))?(?![a-z0-9])/i);
    if (!match) return null;
    const marker = match[1].toLowerCase().replace(/[ ._-]/g, "");
    const codec = {ddp: "eac3", "dd+": "eac3", dtshdma: "dtsma", dtshdhra: "dtshra"}[marker] ?? marker;
    return soundFormat(codec, match[2]);
}

export function librarySound(streams) {
    const audio = streams.find(stream => stream.Type === "Audio" && stream.IsDefault) ??
        streams.find(stream => stream.Type === "Audio");
    if (!audio) return null;
    const profile = audio.Profile ?? "";
    const details = [profile, audio.AudioSpatialFormat, audio.DisplayTitle].join(" ");
    const codec = audio.Codec?.toLowerCase();
    const channels = {1: "1.0", 2: "2.0", 6: "5.1", 8: "7.1"}[audio.Channels];
    if (/\batmos\b/i.test(details)) return soundFormat("atmos");
    if (/\bdts[ ._:-]*x\b/i.test(details)) return soundFormat("dtsx");
    if (codec === "dts") {
        if (/^(?:DTS-HD MA|DTS-HD Master Audio)$/i.test(profile)) return soundFormat("dtsma", channels);
        if (/^(?:DTS-HD HRA|DTS-HD High Resolution Audio)$/i.test(profile)) return soundFormat("dtshra", channels);
    }
    return soundFormat(codec, channels);
}

export function chip(className, text, level) {
    const node = document.createElement("span");
    node.className = className;
    node.textContent = text;
    if (level) node.dataset.level = level;
    return node;
}

export function appendSoundChip(target, sound, icon) {
    if (!sound) return;
    const badge = chip("movie-chip movie-sound-chip", sound.label);
    badge.setAttribute("role", "img");
    badge.setAttribute("aria-label", sound.name);
    badge.title = sound.name;
    badge.prepend(icon("M11 5 6 9H3v6h3l5 4V5Zm4 4a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"));
    target.append(badge);
}

/** What the release holds when it is a series: one episode, a whole season, or several seasons. */
export function releaseSeasons(title) {
    // "S01-S02-S03", "S01 S02 S03" and "S01+S02" name every season on their own.
    const named = [...title.matchAll(/\bS(\d{1,3})\b/gi)].map(match => Number(match[1]));
    if (new Set(named).size > 1) return [Math.min(...named), Math.max(...named)];
    const range = title.match(/\bS(\d{1,3})[ ._]*[-–][ ._]*S?(\d{1,3})\b/i) ||
        title.match(/\b(?:seasons?|series)[ ._-]*(\d{1,3})[ ._-]*(?:-|–|to)[ ._-]*(\d{1,3})\b/i);
    if (range && Number(range[1]) <= Number(range[2])) return [Number(range[1]), Number(range[2])];
    const hungarian = title.match(/(?<!\d)(\d{1,2})\.?[ ._]*(?:[-–][ ._]*(\d{1,2})\.?[ ._]*)?évad(?![a-záéíóöőúüű])/i);
    if (hungarian) return [Number(hungarian[1]), Number(hungarian[2] ?? hungarian[1])];
    const single = title.match(/\bS(\d{1,3})\b/i) ||
        title.match(/\b(?:season|(?:complete|full)[ ._-]+series)[ ._-]*(\d{1,3})\b/i) ||
        title.match(/\b(\d{1,2})(?:st|nd|rd|th)\b\D{0,12}\bseason\b/i);
    return single ? [Number(single[1]), Number(single[1])] : null;
}

/** The episodes a release names, as {season, first, last}, or null for whole seasons and films. */
export function releaseEpisodes(title) {
    const match = title.match(/\bS(\d{1,3})[ ._-]*E(\d{1,3})(?:(?:[ ._]*[-–][ ._]*E?|[ ._]*E|[ ._](?=\d{2}[ ._]+\d{3,4}[pi]\b))(\d{1,3}))?(?![\dpi])/i) ||
        title.match(/\b(\d{1,3})x(\d{2,3})\b/);
    if (!match) return null;
    const first = Number(match[2]), last = Number(match[3] ?? first);
    return {season: Number(match[1]), first, last: last > first ? last : first};
}

export function releaseKind(title, catalogue = []) {
    const episodes = releaseEpisodes(title);
    if (episodes) {
        const {season, first, last} = episodes, two = value => String(value).padStart(2, "0");
        return first === last ? t("One episode, S{0}E{1}", two(season), two(first))
            : t("Season {0}, episodes {1} to {2}", season, first, last);
    }
    const span = releaseSeasons(title);
    if (span) {
        const [first, last] = span;
        if (first === last) return t("Season {0}", first);
        if (catalogue.length && catalogue.every(number => number >= first && number <= last)) return "Complete series";
        return t("Seasons {0} to {1}", first, last);
    }
    return /\b(?:(?:complete|full)[ ._-]+series|teljes[ ._-]+sorozat)\b/i.test(title) ? "Complete series" : "";
}

export function cleanResultTitle(value) {
    // Parse only the entity token, so the parser never sees markup from a result.
    const decoded = value.replace(/&(?:#[0-9]+|#x[0-9a-f]+|[a-z][a-z0-9]*);/gi,
        entity => new DOMParser().parseFromString("<body>" + entity + "</body>", "text/html").body.textContent);
    return decoded.replace(/<!--[\s\S]*?-->|<\/?[a-z][\w:-]*(?=[\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi, "")
        .replace(/\s+/g, " ").trim();
}

function pictureTier(height) {
    if (height >= 4320) return "8k";
    if (height >= 2160) return "4k-web";
    if (height >= 1080) return "web";
    if (height >= 720) return "hd";
    return height ? "tv" : "unknown";
}

// A picture stretched up from a lower resolution (AI upscale, frame interpolation, fan edits). Never true 4K.
const UPSCALED = /\b(?:upscal(?:e|ed|ing)|(?:remaster|enhanc)(?:ed)?[ ._-]?(?:by[ ._-]?)?AI|AI[ ._-]?(?:upscal\w*|enhanc\w*|remaster\w*|restor\w*)|RIFE|Topaz|DLSS|fan[ ._-]?edit|(?:48|60)[ ._-]?fps)\b/i;
const AI_WORD = /\bAI\b/;   // the capitals only: "ai" is a word in other languages

// A copy filmed in a cinema or taken from a screener, whatever resolution the title claims ("1080p CAMRip").
export const CAMERA_COPY = /\b(?:(?:HD)?CAM(?:[ ._-]?RIP)?|(?:HD)?TS|TELESYNC|TELECINE|HDTC|SCR(?:EENER)?|DVDSCR|PRE[ ._-]?DVD)\b/i;

export function releaseQuality(title, height, size, length) {
    const upscaled = height >= 1080 && (UPSCALED.test(title) || AI_WORD.test(title.replace(/\bA\.I\./g, "")));
    const camera = CAMERA_COPY.test(title);
    const remux = /\bremux\b/i.test(title);
    const bluray = /\b(?:blu[ ._-]?ray|bdrip|brrip)\b/i.test(title);
    const web = /\b(?:web[ ._-]?dl|web[ ._-]?rip|web)\b/i.test(title);
    const tv = /\b(?:[hp]dtv|tvrip)\b/i.test(title);
    const dvd = /\b(?:dvd(?:[ ._-]?rip)?|dvd[59])\b/i.test(title);
    const sd = /\b(?:xvid|mpeg[ ._-]?4)\b/i.test(title);
    const premium = upscaled ? "" : height >= 2160 && height < 4320 ? /\b(?:DV|DOVI|Dolby[ ._-]?Vision)\b/i.test(title) ? "Dolby Vision" :
        /\b(?:HDR(?:10)?|HLG)\b/i.test(title) ? "HDR" : remux ? t("Remux") : "" : "";
    const source = camera ? "Camera copy" : tv ? "TV" : dvd ? "DVD" : remux ? "Remux" : bluray ? "Blu-ray" : web ? "Web" : "";
    let tier = pictureTier(height);
    if (camera) tier = "poor";
    else if (!height && (source || sd)) tier = "tv";
    else if (premium) {
        tier = videoQualityTier(height, true);
    } else if (upscaled) {
        tier = pictureTier(height);   // an upscale never ranks as a disc remux or HDR release
    } else if (height >= 1080 && height < 2160 && remux) {
        tier = "remux";
    } else if (height >= 1080 && height < 4320 && bluray) {
        tier = height >= 2160 ? "4k-bluray" : "bluray";
    }
    if (tier === "unknown" && length > 0 && size > 0) {
        const mbps = size * 8 / (length * 60 * 1e6);
        const steps = [[1.5, "about 480p or lower"], [3.5, "about 720p"], [12, "about 1080p"]];
        const estimate = steps.find(([limit]) => mbps < limit)?.[1]
            ?? (mbps <= 30 ? "high-quality 1080p" : "4K or untouched disc");
        return {tier: "estimated", label: t("Estimated: {0} (from size and length)", estimate), source};
    }
    const picture = height >= 4320 ? "8K" : height >= 2160 ? ["4K", premium].filter(Boolean).join(" ") : height ? `${height}p` : "";
    const label = camera ? t("Camera copy") : [picture || (tier === "tv" ? "SD" : ""), source !== premium && source].filter(Boolean).join(" ")
        || (length > 0 ? t("Size needed to estimate quality") : t("Quality unknown"));
    return {tier, label, source, picture, upscaled};
}

export function upscaleWarning() {
    const warning = chip("movie-chip movie-release-warning", t("AI upscaled"));
    warning.title = t("Upscaled from a lower resolution. The picture retains the source detail and may show artifacts.");
    return warning;
}

// A widescreen film is stored without its black bars, so a 1080p disc becomes 1920x1040 (or 1920x800).
// The width names the picture: show 1080p, not 1040p.
export function nominalHeight(width, height) {
    if (!(height > 0)) return 0;
    if (!(width > 0)) return height;
    for (const [minimumWidth, nominal] of [[7600, 4320], [3700, 2160], [2500, 1440], [1800, 1080], [1200, 720]]) {
        if (width >= minimumWidth) return nominal;
    }
    return height;
}

export function videoQualityTier(height, premium = false) {
    return premium && height >= 2160 && height < 4320 ? "4k-remux" : pictureTier(height);
}

export function ratingBadge(rawRating) {
    if (typeof rawRating !== "string" && typeof rawRating !== "number") return null;
    const rating = String(rawRating).trim().toUpperCase().replace(/^(?:US|GB|HU)[-\s]+/, "");
    const level = /^(?:KN|U|G|TV-Y|TV-G)$/.test(rating) ? "KN" :
        /^(?:6|PG|TV-Y7(?:-FV)?|TV-PG)$/.test(rating) ? "6" :
        /^(?:12A?|PG-13)$/.test(rating) ? "12" :
        /^(?:15|16|R|TV-14)$/.test(rating) ? "16" :
        /^(?:18|NC-17|TV-MA)$/.test(rating) ? "18" : /^(?:X|R18)$/.test(rating) ? "X" : null;
    if (!level) return null;
    const badge = chip("movie-chip movie-age-rating", level === "KN" || level === "X" ? "" : level, level);
    badge.setAttribute("role", "img");
    badge.setAttribute("aria-label", level === "KN" ? t("Suitable for all ages") : level === "X" ? t("Adults only") : t("Age rating {0}", level));
    return badge;
}

export function formatMinutes(value) {
    if (!(value > 0)) return "";
    const minutes = Math.max(1, Math.round(value));
    const hours = Math.floor(minutes / 60), remainder = minutes % 60;
    return [hours ? t("{0} h", hours) : "", remainder ? t("{0} min", remainder) : ""].filter(Boolean).join(" ");
}

export function downloadSeconds(bytes, seeders) {
    if (!(bytes > 0) || !(seeders > 0)) return Infinity;
    const mbps = Math.min(ASSUMED_MBPS, Math.max(1, seeders * 2));
    return bytes * 8 / (mbps * 1e6);
}

export function downloadTime(bytes, seeders) {
    const seconds = downloadSeconds(bytes, seeders);
    return Number.isFinite(seconds) ? t("about {0}", formatMinutes(seconds / 60)) : "";
}

export function availability(seeders) {
    if (seeders == null) return ["unknown", t("Availability unknown")];
    if (seeders >= 5) return ["ok", t("Available")];
    if (seeders >= 1) return ["slow", t("Few sources")];
    return ["none", t("Unavailable")];
}

/** A readable name for the tile: the title, then the year when the release name has one. */
export function displayTitle(name) {
    const spaced = name.replace(/[[(].*?[\])]/g, " ").replace(/[._]+/g, " ");
    const cut = spaced.search(/\b(?:19|20)\d{2}\b|\bS\d{1,3}(?:E\d{1,3})?\b|\b\d{3,4}[pi]\b|\bseasons?[ .-]*\d|\b(?:complete|full)[ .-]+series\b|\bcomplete(?=\s+S\d)|\b(?:[48]k|uhd|fhd|bluray|blu-ray|web[ -]?dl|web[ -]?rip|hdtv|dvdrip|xvid|mpeg4|remux|x26[45]|h26[45])\b|\bHD(?=$|[ -]+(?:web|blu|hdtv|x26[45]|h26[45]))/i);
    const title = (cut > 0 ? spaced.slice(0, cut) : spaced).replace(/\s+/g, " ").trim();
    const year = name.match(/(?:^|[ ._([])((?:19|20)\d{2})(?=[ ._)\]]|$)/)?.[1];
    return (title || name) + (year && cut > 0 ? ` (${year})` : "");
}

export function releaseStats(row) {
    // Torrents show how many people share the file; a site such as Videa has no seeders and is simply available.
    const [level, availableText] = row.site ? ["ok", t("Available")] : availability(row.seeders);
    const available = row.site || row.seeders == null ? availableText
        : t(row.seeders === 1 ? "{0} seeder" : "{0} seeders", row.seeders.toLocaleString(locale() ?? "en"));
    const cost = (value, thresholds) => Number.isFinite(value) && value > 0
        ? `movie-release-cost movie-release-cost-${["green", "amber", "orange", "red"][thresholds.filter(limit => value > limit).length]}`
        : "";
    const size = row.size / gib;
    const minutes = Math.round(row.seconds / 60);
    return [
        [t("Size"), row.size ? t("{0} GB", fixed(size, 1)) : t("Unknown"), "size", cost(size, [5, 15, 30])],
        [t("Download time"), row.seeders === 0 ? t("May never finish") : downloadTime(row.size, row.seeders) || t("Unknown"),
            "time", cost(Math.max(1, minutes), [10, 30, 60])],
        [t(row.site ? "Availability" : "Seeders"), available, "health", "", level]
    ];
}

// Which languages a release name lists for the sound and the subtitles, and their flags. Names that say nothing show nothing.
import { text as t } from "./strings.js";

const NAMES = {hu: "hun|hungarian|magyar", en: "eng|english|en"};
const ANY = "hun|hungarian|magyar|eng|english|en|hu|ger|deu|fre|fra|ita|spa|esp|cze|cz|pol|rus|rum|ro|nor|swe|dan|fin|por|dut|nl|kor|jpn|jap|chi|multi";
const SUBS = "(?:subs?|subbed|subtitles?|felirat(?:tal|os|ok)?)";
const GAP = "[ ._()\\[\\]]*";
// "Hun.Sub", "HunSub", "EN SUB", "Hun+Eng Subs", "Hun.Eng.Subs": "subs" after several languages belongs to all of them.
const BEFORE = new RegExp(`(?<![a-z0-9])((?:(?:${ANY})[ ._+&,/-]*)+)${SUBS}(?![a-z])`, "gi");
// "Sub Ita Eng", "Subs: Hun, Eng"
const AFTER = new RegExp(`(?<![a-z0-9])${SUBS}[ ._:+-]+((?:(?:${ANY})(?![a-z0-9])[ ._+&,/-]*)+)`, "gi");
const PLAIN = new RegExp(`(?<![a-z0-9])(?:${SUBS}|e-?subs?|m-?subs?)(?![a-z])`, "i");
const AUDIO = {
    hu: /\b(?:hun|magyarul|hungarian[ ._-]+audio|magyar[ ._-]+szinkron)\b/i,
    en: /\b(?:eng|english[ ._-]+audio)\b/i
};
// Behind the year, the season or the picture size a full word names the sound; before it, it can belong to the title.
const DETAILS = /\b(?:(?:19|20)\d{2}|S\d{1,3}(?:E\d{1,3})?|\d{3,4}[pi])\b/i, WORD = {hu: /\bhungarian\b/i, en: /\benglish\b/i};
const listed = words => Object.keys(NAMES).filter(language =>
    new RegExp(`(?<![a-z])(?:${NAMES[language]})(?![a-z])`, "i").test(words));

/** {audio, subtitles, hasSubtitles}: language codes in a fixed order, and whether subtitles are named at all. */
export function releaseLanguages(title) {
    const name = String(title ?? "");
    const subtitles = new Set();
    let sound = name.replace(BEFORE, (whole, words) => {
        // "ENG.HUN.Sub": without a joining sign and with a single "sub", only the last language is the subtitles'.
        // "HUN-ENG.Hun.Eng.Subs": a language that comes back starts the subtitles' list; the ones before it are the sound.
        const parts = [...words.matchAll(new RegExp(ANY, "gi"))], seen = new Set();
        let start = parts.length;
        while (start > 0) {
            const language = listed(parts[start - 1][0])[0] ?? parts[start - 1][0].toLowerCase();
            if (seen.has(language)) break;
            seen.add(language);
            start--;
        }
        const before = words.slice(0, parts[start].index);
        words = words.slice(parts[start].index);
        const several = /subs$|subtitles$|feliratok$/i.test(whole) || /[+&,/]/.test(words);
        const last = words.match(new RegExp(`(?:${ANY})[ ._+&,/-]*$`, "i"))[0];
        listed(several ? words : last).forEach(language => subtitles.add(language));
        return before + (several ? " " : words.slice(0, words.length - last.length) + " ");
    });
    sound = sound.replace(AFTER, (whole, words) => {
        listed(words).forEach(language => subtitles.add(language));
        return " ";
    });
    if (/(?<![a-z0-9])e-?subs?(?![a-z])/i.test(name)) subtitles.add("en");
    const order = Object.keys(NAMES), details = sound.slice(Math.max(0, sound.search(DETAILS)));
    const inDetails = language => DETAILS.test(sound) && WORD[language].test(details);
    return {
        audio: order.filter(language => AUDIO[language].test(sound) || inDetails(language)),
        subtitles: order.filter(language => subtitles.has(language)),
        hasSubtitles: subtitles.size > 0 || sound !== name || PLAIN.test(name)
    };
}

const FLAGS = {
    hu: '<path fill="#fff" d="M0 0h30v20H0z"/><path fill="#ce2939" d="M0 0h30v6.67H0z"/><path fill="#477050" d="M0 13.33h30V20H0z"/>',
    en: '<path fill="#012169" d="M0 0h30v20H0z"/><path stroke="#fff" stroke-width="4" d="m0 0 30 20M30 0 0 20"/>' +
        '<path stroke="#c8102e" stroke-width="1.6" d="m0 0 30 20M30 0 0 20"/><path stroke="#fff" stroke-width="6.6" d="M15 0v20M0 10h30"/>' +
        '<path stroke="#c8102e" stroke-width="4" d="M15 0v20M0 10h30"/>'
};
const SUBTITLE_SIGN = '<svg class="movie-release-cc" viewBox="0 0 28 20" aria-hidden="true"><rect x="1" y="1" width="26" height="18" rx="4" fill="none" stroke="currentColor" stroke-width="2"/>' +
    '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M12.3 8a3 3 0 1 0 0 4M21.3 8a3 3 0 1 0 0 4"/></svg>';
const flag = language => `<svg class="movie-release-flag" viewBox="0 0 30 20" aria-hidden="true">${FLAGS[language]}</svg>`;

function group(name, html) {
    const node = document.createElement("span");
    node.setAttribute("role", "img");
    node.setAttribute("aria-label", name);
    node.innerHTML = html;
    return node;
}

/** The flags of the sound, then the subtitle sign with the flags of the subtitles. Null when the name lists neither. */
export function languageFlags({audio, subtitles, hasSubtitles}) {
    if (!audio.length && !hasSubtitles) return null;
    const node = document.createElement("span");
    node.className = "movie-release-languages";
    const both = (list, hungarian, english, two) => list.length > 1 ? two : list[0] === "hu" ? hungarian : english;
    if (audio.length) node.append(group(both(audio, t("Hungarian audio"), t("English audio"), t("Hungarian and English audio")),
        audio.map(flag).join("")));
    if (hasSubtitles) node.append(group(subtitles.length ? both(subtitles, t("Hungarian subtitles"), t("English subtitles"),
        t("Hungarian and English subtitles")) : t("Subtitles"), SUBTITLE_SIGN + subtitles.map(flag).join("")));
    return node;
}

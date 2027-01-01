// What a release name says about sound, subtitles, episodes and seasons: node tests/movies_release_languages.cjs
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), os = require("node:os"), {pathToFileURL} = require("node:url");
const root = path.join(__dirname, "../clients/FamilyHub.App/wwwroot");

const languages = [
    ["Film.2021.1080p.HUN-ENG.Hun.Eng.Subs", "hu en", "hu en"],
    ["Film.2021.1080p.HUN.ENG.Hun.Sub", "hu en", "hu"],
    ["Film 2021 1080p HunSub", "", "hu"],
    ["Film 2021 1080p Hun Sub", "", "hu"],
    ["Film.2021.ENG.HUN.Sub", "en", "hu"],
    ["Film 2021 Hun+Eng Subs", "", "hu en"],
    ["Film.2021.DUAL.HUN.ENG.x264", "hu en", ""],
    ["Film 2021 1080p ESubs", "", "en"],
    ["Film 2021 1080p MSubs", "", "?"],
    ["Film 2021 1080p Multi-Subs", "", "?"],
    ["Film.2021.ITA.ENG.Sub.Ita.Eng", "en", "en"],
    ["Film 2021 magyar felirattal", "", "hu"],
    ["Film 2021 magyar szinkron", "hu", ""],
    ["Complete.Series.4.EN.SUB.MPEG4", "", "en"],
    ["Show S01 720p BRRip Hindi English ESUB", "en", "en"],
    ["Film 2019 1080p DDP 5 1 English", "en", ""],
    ["Show.S01-S05.1080p.BluRay.HUN.ENG-group HUN", "hu en", ""],
    ["Film.2019.BDRip.x264.Hunsub-group", "", "hu"],
    ["Show S01 1080p ENG-ITA MultiSub x264", "en", "?"],
    ["Subway.2021.1080p", "", ""],
    ["The English Patient 1996 1080p", "", ""],
    ["Film.2021.1080p.WEB-DL", "", ""]
];
const kinds = [
    ["Show S02E04 720p", "One episode, S02E04"],
    ["Show 2x04 720p", "One episode, S02E04"],
    ["Show.S02E01-E08.1080p", "Season 2, episodes 1 to 8"],
    ["Show.S02E01-08.1080p", "Season 2, episodes 1 to 8"],
    ["Show.S02E01E02.1080p", "Season 2, episodes 1 to 2"],
    ["Show.S02E01-1080p", "One episode, S02E01"],
    ["Show.S02E01-720p", "One episode, S02E01"],
    ["Show.S02.1080p", "Season 2"],
    ["Show S01-S03 1080p", "Seasons 1 to 3"],
    ["Show S01 S02 S03 1080p", "Seasons 1 to 3"],
    ["Show S01+S02 1080p", "Seasons 1 to 2"],
    ["Show.S01-S02-S03-S04-S05.1080p", "Seasons 1 to 5"],
    ["Show (2008) S01-5 S01-S05 (1080p", "Seasons 1 to 5"],
    ["Show S04E01 13 1080p NF WEB DL", "Season 4, episodes 1 to 13"],
    ["Show S04E01 1080p NF WEB DL", "One episode, S04E01"],
    ["Show - The Complete 4th Season [ 3 BD ] 2011", "Season 4"],
    ["Show - The Complete 5th and Final Season 2012-2013", "Season 5"],
    ["Show 2. évad 1080p", "Season 2"],
    ["Show 1-3. évad 1080p", "Seasons 1 to 3"],
    ["Show Complete Series 1080p", "Complete series"],
    ["Film 2021 1080p", ""]
];

(async () => {
    // The modules are plain .js files for the browser; Node reads them as modules from a copy with its own package.json.
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), "fh-languages-"));
    try {
        fs.writeFileSync(path.join(copy, "package.json"), '{"type":"module"}');
        for (const file of ["movie-releases-languages.js", "movie-releases-metadata.js", "strings.js"]) fs.copyFileSync(path.join(root, file), path.join(copy, file));
        const load = file => import(pathToFileURL(path.join(copy, file)).href);
        const {releaseLanguages} = await load("movie-releases-languages.js"), {releaseKind} = await load("movie-releases-metadata.js");
        for (const [name, audio, subtitles] of languages) {
            const found = releaseLanguages(name);
            assert.deepEqual([found.audio.join(" "), found.subtitles.join(" ") || (found.hasSubtitles ? "?" : "")], [audio, subtitles], name);
        }
        for (const [name, kind] of kinds) assert.equal(releaseKind(name), kind, name);
        console.log(`languages: ${languages.length} names, kinds: ${kinds.length} names`);
    } finally { fs.rmSync(copy, {recursive: true, force: true}); }
})().catch(error => { console.error(error); process.exitCode = 1; });

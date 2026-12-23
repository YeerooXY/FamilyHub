// The server needs minutes to read a big film's own subtitles the first time (23 Dec 2026: Dune, 69 GB). The player keeps asking.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { jellyfin, cors, moviePage, playMovieDetails, chromium, webkit, devices } = require("./movies_fixture.cjs");

const clip = fs.readFileSync(path.join(__dirname, "fixtures/movie-subtitles.mp4"));
const output = path.join(__dirname, "../.local/movies-subtitle-wait");
fs.mkdirSync(output, {recursive: true});
const wait = "Getting the subtitles ready. The first time can take a few minutes.";

async function verify(browser, profile, options) {
    const page = await browser.newPage(options);
    page.setDefaultTimeout(9000);
    const decodeVideo = browser.browserType().name() === "chromium";
    const asked = {3: 0, 4: 0};
    let body;
    try {
        if (!decodeVideo) await page.addInitScript(() => {
            HTMLMediaElement.prototype.play = () => Promise.resolve();
            document.addEventListener("error", event => {
                if (event.target instanceof HTMLVideoElement) event.stopImmediatePropagation();
            }, true);
        });
        await page.route(jellyfin + "/**", async route => {
            const req = route.request(), url = new URL(req.url());
            const reply = props => route.fulfill({headers: cors, ...props});
            if (req.method() === "OPTIONS") return reply({status: 204});
            if (url.pathname === "/Items/dune/PlaybackInfo") {
                body = req.postDataJSON();
                return reply({json: {PlaySessionId: "play-1", MediaSources: [{Id: "source", SupportsDirectPlay: true, MediaStreams: [
                    {Type: "Subtitle", IsTextSubtitleStream: true, Codec: "subrip", Language: "eng", DisplayTitle: "English", Index: 4},
                    {Type: "Subtitle", IsTextSubtitleStream: true, Codec: "subrip", Language: "hun", DisplayTitle: "Hungarian", Index: 3}]}]}});
            }
            const track = url.pathname.match(/^\/Videos\/dune\/source\/Subtitles\/([34])\/Stream\.vtt$/);
            if (track) {
                const count = ++asked[track[1]];
                if (track[1] === "3" || count < 3) return reply({status: 502, body: ""});
                return reply({contentType: "text/vtt", body: "WEBVTT\n\n00:00:00.000 --> 00:00:10.000\nEnglish fixture cue\n"});
            }
            if (url.pathname === "/Videos/dune/stream") {
                const headers = {...cors, "Content-Type": "video/mp4", "Accept-Ranges": "bytes"};
                const range = req.headers().range?.match(/^bytes=(\d+)-(\d*)$/);
                if (!range) return route.fulfill({headers, body: clip});
                const start = Number(range[1]), end = Math.min(clip.length - 1, Number(range[2] || clip.length - 1));
                headers["Content-Range"] = `bytes ${start}-${end}/${clip.length}`;
                return route.fulfill({headers, status: 206, body: clip.subarray(start, end + 1)});
            }
            if (url.pathname === "/Items") return reply({json: {Items: url.searchParams.get("includeItemTypes") === "Movie"
                ? [{Id: "dune", Name: "Harbour", Type: "Movie"}] : []}});
            return reply({status: 204});
        });
        await moviePage(page);
        await page.evaluate(async jellyfin => {
            const { openMovies, saveMoviePreferences } = await import("/movies.js");
            const viewer = {server: jellyfin + "/", profile: "fixture"};
            saveMoviePreferences(viewer, {subtitles: "off"});
            window.openMovieFixture(openMovies, document.querySelector("main"), {url: jellyfin, user: "viewer", token: "fixture", device: "test"},
                {invokeMethodAsync: async () => "{}"}, viewer);
        }, jellyfin);
        await playMovieDetails(page, page.getByRole("button", {name: "Harbour", exact: true}).first(), "Harbour");
        const video = page.locator("video");
        await video.waitFor();
        await video.evaluate(node => { node.muted = true; return node.play(); });
        await page.getByRole("button", {name: "Audio & Subtitles", exact: true}).press("Enter");
        const sheet = page.getByRole("dialog", {name: "Audio & Subtitles"});
        const rows = sheet.getByRole("radiogroup", {name: "Subtitle track", exact: true});
        const row = name => rows.getByRole("radio", {name, exact: true});
        const status = sheet.getByRole("status").filter({hasText: wait});

        // A choice that is not ready says so and stops asking when another one is made.
        await row("Hungarian").press("Enter");
        await status.waitFor();
        assert.equal(await sheet.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
        await page.screenshot({path: path.join(output, profile + ".png")});
        await row("English").press("Enter");
        await page.waitForFunction(() => [...document.querySelectorAll("track")].some(node => node.srclang === "eng" && node.readyState === 2),
            null, {timeout: 25000});
        assert.equal(await row("English").evaluate(node => node === document.activeElement), true, "focus stays on the choice");
        assert.equal(await row("English").getAttribute("aria-checked"), "true");
        await status.waitFor({state: "hidden"});
        assert.deepEqual(asked, {3: 1, 4: 3});
        assert.equal(await video.evaluate(node => [...node.textTracks].find(track => track.language === "eng").mode), "hidden");
        assert.equal(await video.evaluate(node => node.querySelectorAll("track").length), 2);
        // Jellyfin's own words stay English in every language.
        assert.equal(body.DeviceProfile.SubtitleProfiles[0].Method, "External");
        assert.deepEqual(body.DeviceProfile.CodecProfiles[0].Conditions.map(row => row.Property), ["Height", "Width"]);
    } finally {
        await page.close();
    }
}

// Each profile waits for real retries, so they run beside each other.
async function main() {
    for (const engine of [chromium, webkit]) {
        const browser = await engine.launch({headless: true});
        try {
            await Promise.all([["1280", {viewport: {width: 1280, height: 850}}], ["phone", devices[engine === webkit ? "iPhone 13" : "Pixel 7"]]]
                .map(([name, {defaultBrowserType, ...options}]) => verify(browser, engine.name() + "-" + name, {...options, reducedMotion: "reduce"})));
        } finally {
            await browser.close();
        }
    }
}

main().then(() => console.log("Subtitles that need time passed."))
    .catch(error => { console.error(error); process.exitCode = 1; });

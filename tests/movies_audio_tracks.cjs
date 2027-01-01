const assert = require("node:assert/strict");
const path = require("node:path");
const { jellyfin, cors, output, moviePage, verifyMovieProfiles, stubMovieHls } = require("./movies_fixture.cjs");

verifyMovieProfiles(async (browser, profile, options) => {
    if (profile.endsWith("2000")) return;
    const page = await browser.newPage(options);
    page.setDefaultTimeout(7000);
    await stubMovieHls(page);
    await page.addInitScript(() => {
        HTMLMediaElement.prototype.canPlayType = () => "probably";
        // The fixture clip may not decode in every engine; these checks cover the player screens, not stream recovery (movies_player does).
        document.addEventListener("error", event => { if (event.target instanceof HTMLMediaElement) event.stopImmediatePropagation(); }, true);
        HTMLMediaElement.prototype.play = function () {
            if (this.tagName === "AUDIO") {
                this.fixturePlaying = true;
                window.fixtureAudio = this;
            }
            return Promise.resolve();
        };
        HTMLMediaElement.prototype.pause = function () { this.fixturePlaying = false; };
        const create = document.createElement.bind(document);
        document.createElement = (tag, ...args) => {
            const el = create(tag, ...args);
            if (tag === "audio") {
                Object.defineProperties(el, {
                    readyState: { value: 4 }, duration: { value: 100 },
                    src: { value: "", writable: true },
                    currentTime: { value: 0, writable: true },
                    paused: { get: () => !el.fixturePlaying }
                });
            }
            return el;
        };
    });
    const movie = {Id: "a".repeat(32), Name: "In Time", Type: "Movie", Overview: "A man races against the clock."};
    const tracks = [{Type: "Audio", Index: 1, Language: "eng", Codec: "eac3", DisplayTitle: "English"},
        {Type: "Audio", Index: 7, Language: "hun", Codec: "dts", IsExternal: true, IsDefault: true}];
    const requested = [];
    let audioImported = false;
    await page.route(jellyfin + "/**", route => {
        const req = route.request(), url = new URL(req.url());
        if (req.method() === "OPTIONS") return route.fulfill({status: 204, headers: cors});
        if (url.pathname.endsWith("/stream"))
            return route.fulfill({headers: cors, path: path.join(__dirname, "fixtures/movie-subtitles.mp4"), contentType: "video/mp4"});
        let json = {Items: [], TotalRecordCount: 0};
        if (url.pathname === "/Items" && url.searchParams.get("includeItemTypes") === "Movie")
            json = {Items: [movie], TotalRecordCount: 1};
        if (url.pathname === "/Items/" + movie.Id) json = movie;
        if (url.pathname.endsWith("/PlaybackInfo")) {
            const body = req.postDataJSON(), index = body.AudioStreamIndex;
            if (index != null) requested.push(body);
            json = {PlaySessionId: "fixture", MediaSources: [{Id: movie.Id, SupportsDirectPlay: index == null,
                DefaultAudioStreamIndex: index ?? (audioImported ? 7 : 1), DefaultSubtitleStreamIndex: -1,
                MediaStreams: audioImported ? tracks : tracks.slice(0, 1),
                TranscodingUrl: "/Videos/" + movie.Id + "/stream"}]};
        }
        return route.fulfill({headers: cors, json});
    });
    await moviePage(page);
    await page.evaluate(async ({jellyfin, movie}) => {
        const {openMovies} = await import("/movies.js");
        const result = {id: "report", state: "Added", can_delete: true,
            report: {offset_ms: -1200, speed_ratio: 1.0427, confidence: "high", matched: true}};
        const job = {id: "job", item: movie.Id, name: "Adding Hungarian audio to In Time",
            state: "Added", progress: 1, results: [result]};
        let started = false;
        const handlers = {
            MovieDownloads: () => ({available: true, items: started ? [job] : []}),
            MovieAudioSources: (item, offset) => {
                if (item !== movie.Id || ![null, 0].includes(offset)) throw Error("Unexpected source request");
                const best = {id: "b".repeat(64), name: "In Time dub.mkv", location: "Imports",
                    streams: [{index: 1, language: "eng", codec: "aac", channels: 2, duration: 6000},
                        {index: 3, language: "hun", codec: "ac3", channels: 6, duration: 6000}]};
                const other = {...best, id: "c".repeat(64), name: "Happy Feet Two.mkv", location: "Completed downloads"};
                return offset === null ? {sources: [best], next: 0} : {sources: [other, best], next: null};
            },
            MovieAddAudio: (item, source, index, code, title) => {
                if (item !== movie.Id || source !== "b".repeat(64) || index !== 3 || code !== "hu" || title !== "Hungarian")
                    throw Error("Unexpected audio request");
                started = true;
                return {...job, state: "Waiting", progress: 0, results: []};
            },
            MovieDeleteAudioSource: (id, resultId) => {
                if (id !== "job" || resultId !== "report") throw Error("Unexpected delete request");
                window.removedAudio = true;
                result.can_delete = false;
                return job;
            }
        };
        window.movies = window.openMovieFixture(openMovies, document.querySelector("main"),
            {url: jellyfin, user: "owner", device: "fixture", token: "fixture", downloads_enabled: true, audio_tracks_enabled: true},
            {invokeMethodAsync: async (method, ...args) => JSON.stringify(handlers[method]?.(...args))},
            {profile: "owner"});
    }, {jellyfin, movie});
    const focused = async node => page.waitForFunction(el => el === document.activeElement, await node.elementHandle());
    const card = page.locator("button.movie-card").filter({hasText: "In Time"}).first();
    await card.waitFor();
    assert.equal(await page.getByRole("button", {name: "Add audio track for In Time", exact: true}).count(), 0);
    await card.press("Enter");
    const details = page.getByRole("region", {name: "In Time", exact: true});
    const library = details.locator(".movie-title-audio");
    assert.equal(await details.getByRole("button", {name: "Add audio track for In Time", exact: true}).count(), 0);
    const sheet = page.getByRole("dialog", {name: "Add audio track"});
    const close = sheet.getByRole("button", {name: "Close", exact: true});
    const language = sheet.getByRole("combobox", {name: "Track language"});
    const audio = page.getByRole("button", {name: "Audio & Subtitles", exact: true});
    const trackSheet = page.getByRole("dialog", {name: "Audio & Subtitles"});
    const play = details.getByRole("button", {name: "Play", exact: true});
    const back = page.getByRole("button", {name: "Back to movies"});
    const closeTracks = trackSheet.getByRole("button", {name: "Close audio and subtitles"});
    await play.press("Enter");
    await audio.press("Enter");
    const findAudio = trackSheet.getByRole("button", {name: "Find Hungarian audio", exact: true});
    await findAudio.press("Space");
    await focused(close);
    const start = sheet.getByRole("button", {name: "Start matching"});
    const sources = sheet.getByRole("combobox", {name: /Source and audio stream/});
    await sheet.getByRole("option", {name: /Hungarian.*AC3.*6 ch/}).first().waitFor({state: "attached"});
    assert.equal(await sources.inputValue(), "b".repeat(64) + ":3");
    assert.deepEqual(await sources.locator("optgroup").evaluateAll(nodes => nodes.map(node => node.label)),
        ["In Time dub.mkv (Imports)"]);
    assert.equal(await language.inputValue(), "hu");
    await page.screenshot({path: path.join(output, profile + "-sources.png")});
    await sheet.getByRole("button", {name: "Show more sources"}).press("Enter");
    await sources.locator('optgroup[label^="Happy Feet Two"]').waitFor({state: "attached"});
    assert.equal(await sources.locator("optgroup").count(), 2);
    assert.equal(await sources.inputValue(), "b".repeat(64) + ":3");
    await focused(sources);
    await start.press("Enter");
    await sheet.getByText("Audio moved 1.2 s earlier. Confidence high.").waitFor();
    await focused(start);
    await page.getByText("Audio track added.", {exact: true}).waitFor({state: "attached"});
    await page.screenshot({path: path.join(output, profile + "-result.png")});
    await close.press("Enter");
    await focused(findAudio);
    await closeTracks.press("Enter");
    await back.press("Enter");
    await focused(play);
    // A finished track leaves nothing on the film's page. Its source file can be deleted where the track was added.
    assert.equal(await library.isVisible(), false);
    await play.press("Enter");
    await audio.press("Enter");
    await findAudio.press("Enter");
    const remove = sheet.getByRole("button", {name: "Delete source file"});
    await remove.press("Enter");
    const keep = sheet.getByRole("button", {name: "Keep file"});
    await focused(keep);
    await keep.press("Enter");
    await focused(remove);
    await remove.press("Enter");
    await sheet.getByRole("button", {name: "Delete file", exact: true}).press("Enter");
    await sheet.getByText("Source file deleted.").waitFor();
    assert.equal(await page.evaluate(() => window.removedAudio), true);
    await close.press("Enter");
    await closeTracks.press("Enter");
    await back.press("Enter");
    await focused(play);
    audioImported = true;

    await play.press("Enter");
    await audio.press("Enter");
    const source = trackSheet.getByRole("radiogroup", {name: "Audio track"})
        .getByRole("radio", {name: "Hungarian", exact: true});
    function simulateVideo() {
        const video = page.locator("video");
        return video.evaluate(media => {
            Object.defineProperties(media, {
                duration: {value: 100}, currentTime: {value: 5, writable: true}, paused: {value: false}
            });
            media.dispatchEvent(new Event("loadedmetadata"));
            media.dispatchEvent(new Event("playing"));
            return media.currentTime;
        });
    }
    await simulateVideo();
    await source.press("Enter");
    await focused(source);
    assert.equal(await simulateVideo(), 5);
    assert.deepEqual(requested.map(request => request.AudioStreamIndex), [1, 7]);
    for (const flag of ["EnableDirectPlay", "EnableDirectStream", "AllowAudioStreamCopy", "AllowVideoStreamCopy"])
        assert.equal(requested[1][flag], false);
    // Audio delay lives in the Sound & subtitle style sheet (round 3): 25 ms steps, only for added audio tracks.
    await closeTracks.press("Enter");
    await focused(audio);
    const styleOpener = page.getByRole("button", {name: "Sound & subtitle style", exact: true});
    await styleOpener.press("Enter");
    const delayValue = page.getByRole("status", {name: "Audio delay value"}).or(page.locator(".movie-audio-delay output"));
    const plus = page.getByRole("button", {name: "Increase audio delay"});
    for (let step = 0; step < 4; step++) await plus.press("Enter");
    await focused(plus);
    await page.waitForFunction(() => document.querySelector(".movie-audio-delay output")?.textContent === "+100 ms");
    // Small changes are applied smoothly: the companion audio slows down (or speeds up) by up to 6% until it lines up.
    await page.waitForFunction(() => document.querySelector("video").muted && window.fixtureAudio?.playbackRate < 1);
    const minus = page.getByRole("button", {name: "Decrease audio delay"});
    for (let step = 0; step < 8; step++) {
        if (options.hasTouch) await minus.tap(); else await minus.press(step % 2 ? "Space" : "Enter");
    }
    await focused(minus);
    await page.waitForFunction(() => document.querySelector(".movie-audio-delay output")?.textContent === "−100 ms");
    await page.waitForFunction(() => document.querySelector("video").muted && window.fixtureAudio?.playbackRate > 1);
    await page.screenshot({path: path.join(output, profile + "-sync.png")});
    assert.equal(await findAudio.count(), 0);
    await page.getByRole("button", {name: "Close sound and subtitle style"}).press("Enter");
    await focused(styleOpener);
    await page.close();
}).catch(error => { console.error(error); process.exitCode = 1; });



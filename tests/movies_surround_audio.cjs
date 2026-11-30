const assert = require("node:assert/strict");
const path = require("node:path");
const { jellyfin, cors, moviePage, verifyMovieProfiles, stubMovieHls } = require("./movies_fixture.cjs");

// A film with 7.1 TrueHD, 5.1 E-AC-3 and a stereo commentary: large screens ask for 5.1 AAC output from the 5.1 track,
// phones ask for stereo, and a track the viewer picked is never swapped.
verifyMovieProfiles(async (browser, profile, options) => {
    if (profile.endsWith("2000")) return;
    const page = await browser.newPage(options);
    page.setDefaultTimeout(7000);
    await stubMovieHls(page);
    await page.addInitScript(() => {
        HTMLMediaElement.prototype.canPlayType = () => "probably";
        document.addEventListener("error", event => { if (event.target instanceof HTMLMediaElement) event.stopImmediatePropagation(); }, true);
        HTMLMediaElement.prototype.play = () => Promise.resolve();
        HTMLMediaElement.prototype.pause = () => {};
    });
    const movie = {Id: "a".repeat(32), Name: "Surround Test", Type: "Movie", Overview: "A film with 7.1 sound."};
    const tracks = [
        {Type: "Audio", Index: 1, Language: "eng", Codec: "truehd", Channels: 8, IsDefault: true, DisplayTitle: "English TrueHD Atmos 7.1"},
        {Type: "Audio", Index: 2, Language: "eng", Codec: "eac3", Channels: 6, DisplayTitle: "English E-AC-3 5.1"},
        {Type: "Audio", Index: 3, Language: "eng", Codec: "ac3", Channels: 2, Title: "Commentary by the director", DisplayTitle: "English commentary"}];
    const requests = [];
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
            const body = req.postDataJSON();
            requests.push(body);
            json = {PlaySessionId: "fixture", MediaSources: [{Id: movie.Id, SupportsDirectPlay: false,
                DefaultAudioStreamIndex: body.AudioStreamIndex ?? 1, DefaultSubtitleStreamIndex: -1,
                MediaStreams: tracks, TranscodingUrl: "/Videos/" + movie.Id + "/stream"}]};
        }
        return route.fulfill({headers: cors, json});
    });
    await moviePage(page);
    await page.evaluate(async ({jellyfin}) => {
        const {openMovies} = await import("/movies.js");
        window.movies = window.openMovieFixture(openMovies, document.querySelector("main"),
            {url: jellyfin, user: "owner", device: "fixture", token: "fixture", downloads_enabled: false},
            {invokeMethodAsync: async () => JSON.stringify({available: true, items: []})}, {profile: "owner"});
    }, {jellyfin});
    const card = page.locator("button.movie-card").filter({hasText: "Surround Test"}).first();
    await card.waitFor();
    await card.press("Enter");
    await page.getByRole("region", {name: "Surround Test", exact: true}).getByRole("button", {name: "Play", exact: true}).press("Enter");
    await page.waitForFunction(() => document.querySelector("video"));
    await page.waitForTimeout(800);
    const phone = !!options.hasTouch && Math.min(options.viewport.width, options.viewport.height) < 600;
    const channels = phone ? 2 : 6;
    assert.ok(requests.length > 0, profile + " asked for playback information");
    const last = requests.at(-1);
    assert.equal(last.MaxAudioChannels, channels, profile + " asks for " + channels + " output channels");
    assert.equal(last.DeviceProfile.TranscodingProfiles[0].MaxAudioChannels, String(channels), profile + " transcoding profile");
    assert.equal(last.AudioStreamIndex, 2, profile + " plays the 5.1 track instead of the 7.1 track, never the commentary");
    await page.close();
    console.log(profile + ": surround audio request passed");
}).catch(error => { console.error(error); process.exitCode = 1; });

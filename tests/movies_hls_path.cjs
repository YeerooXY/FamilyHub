const assert = require("node:assert/strict");
const { app, jellyfin, cors, moviePage, playMovieDetails, reviewMovieProfiles } = require("./movies_fixture.cjs");

const item = {Id: "fixture-film", Name: "Fixture Film", Type: "Movie"};
const manifestPath = "/Videos/fixture-film/master.m3u8";
const variantPath = "/Videos/fixture-film/main.m3u8";
const reportUrl = app + "/api/movies/report";
const windowsUa = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";

// An iPhone from iOS 17.1 on: Managed Media Source without Media Source. Apple's own player gets no film there.
async function managedPhone(browser, options) {
    const page = await browser.newPage(options);
    page.setDefaultTimeout(7000);
    const asked = [];
    try {
        await page.addInitScript(() => {
            const media = HTMLMediaElement.prototype;
            media.canPlayType = type => type === "application/vnd.apple.mpegurl" ? "maybe" : "probably";
            media.play = () => Promise.resolve();
            const buffer = class SourceBuffer extends EventTarget { appendBuffer() {} remove() {} abort() {} };
            Object.defineProperty(globalThis, "MediaSource", {value: undefined});
            Object.defineProperty(globalThis, "SourceBuffer", {value: buffer});
            Object.defineProperty(globalThis, "ManagedMediaSource", {value: class extends EventTarget {
                static isTypeSupported() { return true; }
                readyState = "closed"; sourceBuffers = []; streaming = true;
            }});
            const create = URL.createObjectURL;
            URL.createObjectURL = value => value instanceof ManagedMediaSource ? "blob:managed" : create.call(URL, value);
            window.nativeSources = [];
            Object.defineProperty(media, "src", {get() { return ""; }, set(url) { window.nativeSources.push(String(url)); }});
            document.addEventListener("error", event => {
                if (event.isTrusted && event.target instanceof HTMLElement && event.target.closest("video")) event.stopImmediatePropagation();
            }, true);
        });
        await moviePage(page);
        await page.route(reportUrl, route => route.fulfill({status: 204}));
        await page.route(jellyfin + "/**", route => {
            const request = route.request(), url = new URL(request.url());
            if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers: cors});
            if (url.pathname === manifestPath) {
                asked.push(url.pathname);
                return route.fulfill({headers: cors, contentType: "application/vnd.apple.mpegurl",
                    body: "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2500000\nmain.m3u8\n"});
            }
            if (url.pathname === variantPath) {
                asked.push(url.pathname);
                return route.fulfill({headers: cors, contentType: "application/vnd.apple.mpegurl",
                    body: "#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nsegment.ts\n#EXT-X-ENDLIST\n"});
            }
            const json = value => route.fulfill({headers: cors, json: value});
            if (url.pathname.endsWith("/PlaybackInfo")) return json({PlaySessionId: "1", MediaSources: [{
                Id: "source", SupportsDirectPlay: false, TranscodingUrl: manifestPath, DefaultSubtitleStreamIndex: -1}]});
            if (url.pathname === "/Items/" + item.Id) return json(item);
            const Items = url.pathname === "/Items" && url.searchParams.get("includeItemTypes") === "Movie" ? [item] : [];
            return json({Items, TotalRecordCount: Items.length});
        });
        await page.evaluate(async jellyfin => {
            const {openMovies} = await import("/movies.js");
            window.movies = window.openMovieFixture(openMovies, document.querySelector("main"),
                {url: jellyfin, user: "test", token: "fixture", device: "fixture"},
                {async invokeMethodAsync(name) { return name === "MovieConnectionKind" ? "wifi" : undefined; }});
        }, jellyfin);
        const variant = page.waitForRequest(request => new URL(request.url()).pathname === variantPath);
        await playMovieDetails(page, page.getByRole("button", {name: item.Name, exact: true}), item.Name);
        await variant;
        assert.equal(await page.evaluate(() => typeof globalThis.Hls), "function");
        const player = await page.locator(".movie-video").evaluate(video => ({sources: [...video.querySelectorAll("source")].map(source => source.src),
            remote: video.disableRemotePlayback, native: window.nativeSources}));
        assert.deepEqual(player, {sources: ["blob:managed"], remote: true, native: []});
        assert.ok(asked.includes(manifestPath));
        await page.evaluate(() => window.movies.close());
        console.log("PASS iPhone with Managed Media Source uses hls.js");
    } finally {
        await page.close();
    }
}

reviewMovieProfiles(async (browser, profile, options) => {
    if (profile === "windows-chromium-2000" || profile === "chromium-tablet-768") return;
    const chromium = browser.browserType().name() === "chromium";
    if (/iphone/i.test(profile)) await managedPhone(browser, options);
    const page = await browser.newPage(profile === "windows-chromium-1280" ? {...options, userAgent: windowsUa} : options);
    page.setDefaultTimeout(7000);
    const requests = [];
    const variantStatuses = [];
    let variantReadyAt;
    const pendingManifest = new Promise(resolve => page.once("close", resolve));
    try {
        await page.addInitScript(native => {
            const media = HTMLMediaElement.prototype;
            const canPlayType = media.canPlayType;
            media.canPlayType = function (type) {
                return type === "application/vnd.apple.mpegurl" ? "maybe" : canPlayType.call(this, type);
            };
            media.play = () => Promise.resolve();
            if (native) {
                for (const key of ["MediaSource", "ManagedMediaSource"])
                    Object.defineProperty(globalThis, key, {value: undefined});
                // Emulate source assignment and playback events without relying on platform codecs.
                window.nativeSources = [];
                window.nativeResets = 0;
                Object.defineProperties(media, {
                    src: {
                        get() { return this.fixtureSource ?? ""; },
                        set(url) { window.nativeSources.push(this.fixtureSource = String(url)); }
                    },
                    error: {get() { return this.fixtureError ?? null; }}
                });
                media.load = function () {
                    this.fixtureSource = "";
                    this.fixtureError = null;
                    window.nativeResets++;
                };
                media.play = function () {
                    if (window.nativeSources.length === 1) {
                        this.fixtureError = {code: 4};
                        this.dispatchEvent(new Event("error"));
                        return Promise.reject(new DOMException("Fixture startup error", "NotSupportedError"));
                    }
                    this.fixtureError = null;
                    this.dispatchEvent(new Event("playing"));
                    return Promise.resolve();
                };
            }
            document.addEventListener("error", event => {
                if (event.isTrusted && event.target instanceof HTMLVideoElement) event.stopImmediatePropagation();
            }, true);
        }, !chromium);
        await moviePage(page);
        await page.route(reportUrl, route => route.fulfill({status: 204}));
        await page.route(jellyfin + "/**", route => {
            const request = route.request(), url = new URL(request.url());
            if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers: cors});
            const playlist = (body, status = 200) => route.fulfill({
                headers: cors, contentType: "application/vnd.apple.mpegurl", body, status
            });
            if (url.pathname === manifestPath) {
                // Keep hls.js loading while the test injects the media error.
                if (chromium) return pendingManifest;
                assert.ok(url.searchParams.has("playSessionId") && url.searchParams.has("fhUsage"));
                return playlist("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2500000\nmain.m3u8\n");
            }
            if (url.pathname === variantPath) {
                variantReadyAt ??= Date.now() + 2200;
                const status = Date.now() < variantReadyAt ? 503 : 200;
                const body = variantStatuses.includes(200)
                    ? "#EXTM3U\n#EXTINF:4,\n\nsegment.ts\n"
                    : "#EXTM3U\n#EXT-X-TARGETDURATION:4\n";
                variantStatuses.push(status);
                return playlist(status === 503 ? "" : body, status);
            }
            const json = value => route.fulfill({headers: cors, json: value});
            if (url.pathname.endsWith("/PlaybackInfo")) {
                requests.push(request.postDataJSON());
                return json({PlaySessionId: String(requests.length), MediaSources: [{
                    Id: "source", SupportsDirectPlay: false, TranscodingUrl: manifestPath, DefaultSubtitleStreamIndex: -1
                }]});
            }
            if (url.pathname === "/Items/" + item.Id) return json(item);
            const Items = url.pathname === "/Items" && url.searchParams.get("includeItemTypes") === "Movie" ? [item] : [];
            return json({Items, TotalRecordCount: Items.length});
        });
        const features = await page.evaluate(async ({jellyfin, reportUrl}) => {
            const {openMovies} = await import("/movies.js");
            window.movies = window.openMovieFixture(openMovies, document.querySelector("main"),
                {url: jellyfin, user: "test", token: "fixture", device: "fixture"},
                {async invokeMethodAsync(name, kind, method, title, minutes, diagnostics) {
                    if (name === "MovieConnectionKind") return "wifi";
                    if (name === "MovieEvent") await fetch(reportUrl, {method: "POST", headers: {"Content-Type": "application/json"},
                        body: JSON.stringify({kind, method, title, minutes, diagnostics})});
                }});
            return {ua: navigator.userAgent, mediaSource: Boolean(globalThis.MediaSource),
                managedMediaSource: Boolean(globalThis.ManagedMediaSource), hls: typeof globalThis.Hls};
        }, {jellyfin, reportUrl});
        assert.equal(features.hls, "undefined");
        assert.equal(/\bChrome\//.test(features.ua), chromium);
        if (chromium) assert.equal(features.mediaSource, true);
        else {
            assert.match(features.ua, /Safari\//);
            assert.equal(features.mediaSource || features.managedMediaSource, false);
        }

        const vendorRequests = [];
        page.on("request", request => {
            if (new URL(request.url()).pathname === "/vendor/hls.light.min.js") vendorRequests.push(request.url());
        });
        const firstUnavailable = !chromium && page.waitForResponse(response =>
            new URL(response.url()).pathname === variantPath && response.status() === 503);
        const started = !chromium && page.waitForResponse(response => response.url() === reportUrl &&
            response.request().postDataJSON().kind === "started", {timeout: 12_000});
        await playMovieDetails(page, page.getByRole("button", {name: item.Name, exact: true}), item.Name);
        const video = page.locator(".movie-video");
        if (!chromium) {
            await firstUnavailable;
            const preparing = page.getByRole("status").filter({hasText: "Preparing the stream"});
            await preparing.waitFor();
            assert.equal(await video.evaluate(media => media.src), "");
            const play = await page.locator(".movie-ui-play").elementHandle();
            assert.equal(await page.evaluate(button => document.activeElement === button, play), true);
            await started;
            await preparing.waitFor({state: "hidden"});
            assert.equal(await page.evaluate(button => document.activeElement === button, play), true);
            assert.equal(await page.getByRole("button", {name: "Try again", exact: true}).isVisible(), false);
            assert.equal(await video.getAttribute("crossorigin"), null, "the second start goes without the cross-origin check");
            const sources = await page.evaluate(() => window.nativeSources);
            assert.equal(sources.length, 2);
            assert.equal(await page.evaluate(() => window.nativeResets), 1);
            assert.equal(sources[0], sources[1]);
            assert.equal(new URL(sources[0]).pathname, manifestPath);
            assert.ok(variantStatuses.filter(status => status === 503).length >= 2);
            assert.equal(variantStatuses.filter(status => status === 200).length, 3);
            assert.equal(requests.length, 1);
            assert.equal(requests[0].DeviceProfile.TranscodingProfiles[0].Protocol, "hls");
            assert.equal(await page.evaluate(() => typeof globalThis.Hls), "undefined");
            assert.deepEqual(vendorRequests, []);
            await page.evaluate(() => window.movies.close());
            console.log("PASS", profile, "native HLS waits for the variant and retries code 4");
            return;
        }
        const source = async previous => {
            await page.waitForFunction(previous => {
                const src = document.querySelector(".movie-video")?.src;
                return src && src !== previous;
            }, previous);
            return video.evaluate(media => media.src);
        };
        const firstSource = await source("");
        assert.equal(await page.evaluate(() => typeof globalThis.Hls), "function");
        assert.deepEqual(vendorRequests, [app + "/vendor/hls.light.min.js"]);
        assert.match(firstSource, /^blob:/);
        assert.equal(requests[0].DeviceProfile.TranscodingProfiles[0].Protocol, "hls");

        async function failPlayback(method, forced) {
            const response = page.waitForResponse(response => {
                if (response.url() !== reportUrl) return false;
                const body = response.request().postDataJSON();
                return body.kind === "playback-error" && body.method === method;
            });
            await video.evaluate(media => {
                Object.defineProperty(media, "error", {value: {code: 4}, configurable: true});
                media.dispatchEvent(new Event("error"));
            });
            const report = await response;
            assert.equal(report.status(), 204);
            const {diagnostics} = report.request().postDataJSON();
            assert.equal(diagnostics.mediaCode, 4);
            assert.equal(diagnostics.hlsLoaded, true);
            assert.equal(diagnostics.forced, forced);
        }
        await failPlayback("DirectStream", false);
        const retrySource = await source(firstSource);
        assert.match(retrySource, /^blob:/);
        assert.equal(requests.length, 2);
        for (const flag of ["EnableDirectPlay", "EnableDirectStream", "AllowVideoStreamCopy", "AllowAudioStreamCopy"])
            assert.equal(requests[1][flag], false);
        // Two quiet retries run before the error shows.
        await failPlayback("Transcode", true);
        assert.equal(await page.getByText("The video stream could not be decoded.", {exact: true}).count(), 0, profile + ' first failure stays quiet');
        const quietSource = await source(retrySource);
        await page.waitForTimeout(500);
        // Reports repeat at most once a minute, so the later failures are triggered without waiting for a report.
        const failQuietly = () => video.evaluate(media => {
            Object.defineProperty(media, "error", {value: {code: 4}, configurable: true});
            media.dispatchEvent(new Event("error"));
        });
        await failQuietly();
        assert.equal(await page.getByText("The video stream could not be decoded.", {exact: true}).count(), 0, profile + ' second failure stays quiet');
        await source(quietSource);
        await page.waitForTimeout(500);
        await failQuietly();
        await page.getByText("The video stream could not be decoded.", {exact: true}).waitFor();
        await page.evaluate(() => window.movies.close());
        console.log("PASS", profile, "hls.js");
    } finally {
        await page.close();
    }
}).catch(error => { console.error(error); process.exitCode = 1; });

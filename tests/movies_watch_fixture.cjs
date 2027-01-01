// Pages for watching together: the real room routes of the server, the real film screens, and a film that runs on a clock of its own,
// so the tests decide how long each device takes to load a moment.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { jellyfin, cors, moviePage } = require("./movies_fixture.cjs");

const id = letter => letter.repeat(32);
const film = (letter, Name, extra = {}) => ({Id: id(letter), Name, Type: "Movie", RunTimeTicks: 5400e7, Overview: "The crew follows a signal.",
    ProviderIds: {}, Genres: ["Drama"], ImageTags: {Primary: "poster"}, UserData: {}, ...extra});
// The number of a title in the outside catalogue: hearts belong to it. A home video has none.
const tmdb = number => ({ProviderIds: {Tmdb: String(number)}});
const films = [film("a", "First Orbit", tmdb(101)), film("b", "Second Orbit", tmdb(102)), film("d", "Holiday at the Lake")];
const show = {...film("c", "Night Signal", tmdb(103)), Type: "Series"};
const episodes = [1, 2, 3].map(IndexNumber => ({...film(String(IndexNumber), ["Pilot", "Return", "Farewell"][IndexNumber - 1], tmdb(900 + IndexNumber)), Type: "Episode",
    SeriesId: show.Id, SeriesName: show.Name, ParentIndexNumber: 1, IndexNumber}));
const library = [...films, show, ...episodes];
const family = {june: ["June", "#f2a65a"], kit: ["Kit", "#6fc3df"], grandma: ["Grandma", "#c792ea"], alex: ["Alex", "#7bd88f"], sam: ["Sam", "#ff8fa3"]};

/** Replaces the browser's video by a clock. window.film holds what a test changes: open and seek times, a stall, the length. */
function filmOnAClock() {
    const states = new WeakMap(), playing = new Set(), now = () => performance.now() / 1000;
    const settings = window.film = {open: 80, seek: 60, length: 5400};
    const of = media => {
        if (!states.has(media)) states.set(media, {at: 0, since: now(), rate: 1, paused: true, ready: 0, seeking: 0, stalled: false, src: ""});
        return states.get(media);
    };
    const runs = state => !state.paused && state.ready > 2 && !state.seeking && !state.stalled;
    const place = state => Math.min(settings.length, state.at + (runs(state) ? (now() - state.since) * state.rate : 0));
    const settle = state => Object.assign(state, {at: place(state), since: now()});
    const tell = (media, ...types) => setTimeout(() => types.forEach(type => media.dispatchEvent(new Event(type))));
    const define = (name, get, set) => Object.defineProperty(HTMLMediaElement.prototype, name, {configurable: true, get, set});
    define("currentTime", function () { return place(of(this)); }, function (to) {
        const state = of(this), turn = Math.random();
        Object.assign(settle(state), {at: Math.min(settings.length, Math.max(0, to)), seeking: turn});
        tell(this, "seeking");
        setTimeout(() => {
            if (state.seeking !== turn) return;
            Object.assign(state, {seeking: 0, since: now()});
            tell(this, "seeked", "canplay", ...(state.paused ? [] : ["playing"]));
        }, settings.seek);
    });
    define("duration", function () { return of(this).ready ? settings.length : NaN; });
    define("paused", function () { return of(this).paused; });
    define("ended", function () { return of(this).ready > 0 && place(of(this)) >= settings.length; });
    define("seeking", function () { return !!of(this).seeking; });
    define("readyState", function () { const state = of(this); return state.seeking ? 1 : state.stalled ? 2 : state.ready; });
    define("networkState", () => 2);
    define("error", () => null);
    define("playbackRate", function () { return of(this).rate; }, function (rate) { Object.assign(settle(of(this)), {rate}); });
    define("buffered", function () { const at = place(of(this)); return {length: 1, start: () => 0, end: () => Math.min(settings.length, at + 60)}; });
    define("seekable", () => ({length: 1, start: () => 0, end: () => settings.length}));
    define("src", function () { return of(this).src; }, function (src) {
        const state = of(this);
        state.src = String(src);
        this.poster = "/movie-art/movie.jpg";
        setTimeout(() => {
            if (state.src !== String(src)) return;
            Object.assign(state, {ready: 4, since: now()});
            playing.add(this);
            for (const type of ["durationchange", "loadedmetadata"]) this.dispatchEvent(new Event(type));
            tell(this, "loadeddata", "canplay", "canplaythrough", ...(state.paused ? [] : ["playing"]));
        }, settings.open);
    });
    HTMLMediaElement.prototype.canPlayType = () => "probably";
    HTMLMediaElement.prototype.load = function () { playing.delete(this); };
    HTMLMediaElement.prototype.play = async function () {
        const state = of(this);
        if (!state.paused) return;
        if (place(state) >= settings.length) this.currentTime = 0;
        Object.assign(settle(state), {paused: false, since: now()});
        tell(this, "play", ...(runs(state) ? ["playing"] : []));
    };
    HTMLMediaElement.prototype.pause = function () {
        const state = of(this);
        if (state.paused) return;
        Object.assign(settle(state), {paused: true});
        tell(this, "timeupdate", "pause");
    };
    setInterval(() => {
        for (const media of playing) {
            const state = of(media);
            if (!runs(state)) continue;
            media.dispatchEvent(new Event("timeupdate"));
            if (place(state) < settings.length) continue;
            Object.assign(settle(state), {paused: true});
            tell(media, "pause", "ended");
        }
    }, 250);
    settings.stall = on => {
        const media = document.querySelector("video"), state = of(media);
        Object.assign(settle(state), {stalled: on});
        tell(media, on ? "waiting" : "canplay", ...(on || state.paused ? [] : ["playing"]));
    };
}

/** The real room routes on a free port. */
async function watchServer() {
    const port = await new Promise(done => { const probe = net.createServer().listen(0, "127.0.0.1", () => { const {port} = probe.address(); probe.close(() => done(port)); }); });
    const server = spawn("python", [path.join(__dirname, "support/watch_together_server.py"), String(port)], {windowsHide: true, stdio: "ignore"});
    const base = `http://127.0.0.1:${port}`;
    for (let tries = 0; !await fetch(base, {signal: AbortSignal.timeout(500)}).then(() => true, () => false); tries++) {
        assert.ok(tries < 75, "the watch room server did not start");
        await new Promise(done => setTimeout(done, 200));
    }
    const call = async (person, method, route, body) => {
        const reply = await fetch(`${base}/api/watch/${route}`, {method, headers: {"X-Person": person, "Content-Type": "application/json"},
            body: method === "GET" ? undefined : JSON.stringify(body ?? {})});
        const answer = await reply.json();
        return reply.ok ? answer : {...answer, status: reply.status};
    };
    return {base, call, hearts: new Map(), stop: () => server.kill()};
}

/** One family member with the film screen open. */
async function viewer(browser, server, person, options = {}, {language = "en", clock = true} = {}) {
    const context = await browser.newContext(options), page = await context.newPage(), errors = [], calls = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error" && !/Failed to load resource/.test(message.text())) errors.push(message.text()); });
    let online = true;
    await page.exposeFunction("watchCall", async (method, route, body) => {
        calls.push([method, route.replace(/^[A-Za-z0-9_-]{16,}\//, ""), body]);
        if (!online) return JSON.stringify({error: "The server did not respond. Try again.", status: 0});
        return JSON.stringify(await server.call(person, method, route, body));
    });
    // The hearts of the family, as music_web/movie/movie_trakt.py answers.
    const hearts = {down: false, slow: 0, sent: []};
    await page.exposeFunction("heartsCall", async (kind, imdb, tmdb, count) => {
        if (count) {
            hearts.sent.push([kind, tmdb, count]);
            await new Promise(done => setTimeout(done, hearts.slow));
        }
        if (hearts.down) return JSON.stringify({error: "The server did not respond. Try again.", status: 0});
        const key = `${kind}:${tmdb || imdb}`, given = server.hearts.get(key) ?? server.hearts.set(key, {}).get(key);
        if (count) given[person] = count;
        const all = Object.values(given), value = String(Math.round(all.reduce((sum, one) => sum + one, 0) / all.length * 10) / 10);
        return JSON.stringify({ratings: all.length ? [{source: "family", name: "Family", value}] : [],
            family: Object.keys(family).filter(id => given[id]).map(id => ({profile_id: id, name: family[id][0], hearts: given[id]}))});
    });
    if (clock) await page.addInitScript(filmOnAClock);
    await page.route(jellyfin + "/**", route => {
        const url = new URL(route.request().url()), json = value => route.fulfill({headers: cors, json: value});
        const list = Items => json({Items, TotalRecordCount: Items.length});
        if (route.request().method() === "OPTIONS") return route.fulfill({status: 204, headers: cors});
        if (url.pathname.includes("/Images/")) return route.fulfill({headers: cors, path: path.join(__dirname, "../clients/FamilyHub.App/wwwroot/movie-art/movie.jpg")});
        if (url.pathname.endsWith("/PlaybackInfo")) return json({PlaySessionId: "p", MediaSources: [{Id: "source", Container: "mp4", SupportsDirectPlay: true,
            RunTimeTicks: 5400e7, DefaultSubtitleStreamIndex: -1, MediaStreams: [{Type: "Audio", Index: 1, Language: "eng"}]}]});
        if (url.pathname === `/Shows/${show.Id}/Episodes`) return list(episodes);
        if (url.pathname.startsWith("/MediaSegments/")) return json([{Type: "Intro", StartTicks: 60e7, EndTicks: 90e7}, {Type: "Outro", StartTicks: 5200e7, EndTicks: 5400e7}]);
        if (url.pathname === "/Items") {
            const types = url.searchParams.get("includeItemTypes")?.split(",") ?? [];
            return list(library.filter(item => types.includes(item.Type)));
        }
        const item = library.find(entry => url.pathname.replaceAll("-", "") === "/Items/" + entry.Id);
        if (item) return json(item);
        if (/^\/(UserItems|Genres)/.test(url.pathname)) return list([]);
        return route.fulfill({status: /^\/Sessions/.test(url.pathname) ? 204 : 404, headers: cors});
    });
    await moviePage(page, {shell: true, nested: true});
    // Every stylesheet of the app in the app's own order; the film styles come last, when Movies opens (area-loader.js).
    const styles = [...fs.readFileSync(path.join(__dirname, "../clients/FamilyHub.App/wwwroot/index.html"), "utf8").matchAll(/rel="stylesheet" href="([^"]+)"/g)].map(match => match[1]);
    await page.evaluate(async styles => {
        document.querySelectorAll('link[rel="stylesheet"]').forEach(link => link.remove());
        await Promise.all(styles.map(name => new Promise(done => {
            document.head.append(Object.assign(document.createElement("link"), {rel: "stylesheet", href: "/" + name, onload: done, onerror: done}));
        })));
    }, [...styles, "movies.css"]);
    await page.evaluate(async ({jellyfin, person, family, language}) => {
        if (language !== "en") await (await import("/strings.js")).setLanguage(language);
        const {openMovies} = await import("/movies.js");
        window.here = Object.keys(family).slice(0, 3);
        const face = colour => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="${colour}"/><circle cx="4" cy="3.200" r="1.600" fill="#fff"/><path d="M1 8a3 3 0 0 1 6 0" fill="#fff"/></svg>`)}`;
        const bridge = {async invokeMethodAsync(method, ...args) {
            if (method === "MovieWatch") return window.watchCall(...args);
            if (method === "MovieWatchPeople") return Object.entries(family).map(([id, [name, color]]) => ({id, name, color, me: id === person, here: window.here.includes(id)}));
            // One person without a picture: the first letter stands in.
            if (method === "MovieWatchPicture") return args[0] === "kit" ? "" : face(family[args[0]][1]);
            if (method === "MovieConnectionKind") return "wifi";
            if (method === "MovieRatings" || method === "MovieRate") return window.heartsCall(...args);
            return JSON.stringify(method === "MovieMatches" ? {matches: []} : {results: []});
        }};
        window.movies = window.openMovieFixture(openMovies, document.querySelector(".movie-library"), {url: jellyfin, user: person, token: "t"},
            bridge, {server: jellyfin + "/", profile: person});
    }, {jellyfin, person, family, language});
    await page.locator('.movie-search input:enabled').first().waitFor();
    return {
        page, person, calls, errors, hearts, close: () => context.close(), online: on => { online = on; },
        /** The film runs over the page of its title, as after a press on Play there. */
        play: letter => page.evaluate(route => window.movies.restoreNavigation(JSON.stringify(route)), (player => ({player, detail: player.Type === "Episode" ? show : player}))(library.find(item => item.Id === id(letter)))),
        join: room => page.evaluate(room => window.movies.joinWatch(room), room),
        /** Where the film is and whether it runs, for this very moment on the computer's clock. */
        film: () => page.evaluate(() => {
            const media = document.querySelector("video");
            return media ? {now: Date.now() / 1000, at: media.currentTime, paused: media.paused, rate: media.playbackRate, title: document.querySelector(".movie-ui-title")?.textContent} : null;
        })
    };
}

/** How far two films are apart, in seconds; a running film is compared at the same moment. */
async function apart(one, two) {
    const [a, b] = await Promise.all([one.film(), two.film()]);
    return Math.abs((a.at - (a.paused ? 0 : a.now)) - (b.at - (b.paused ? 0 : b.now)));
}
async function until(what, check, limit = 9000) {
    const end = Date.now() + limit;
    let last;
    while (Date.now() < end) {
        last = await check();
        if (last) return last;
        await new Promise(done => setTimeout(done, 60));
    }
    assert.fail("did not happen: " + what);
}

module.exports = {apart, episodes, family, filmOnAClock, films, id, until, viewer, watchServer};

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {app, reviewMovieProfiles} = require("./movies_fixture.cjs");

const assets = path.join(__dirname, "../music_web/admin_static");
const shared = path.join(__dirname, "../clients/FamilyHub.App/wwwroot");
const out = process.argv[2];
const gb = 1024 ** 3;
const snapshot = {
    available: true, goal: 2, public_extra_bytes: 10 * gb, remaining_upload: 46 * gb, global_ratio: 1.5, total_uploaded: 63 * gb, total_downloaded: 42 * gb,
    finished: {goal: 0, no_demand: 0},
    last_sample_at: "2026-11-25T22:45:00Z", posters_enabled: true,
    past: [
        {hash: "1".repeat(40), name: "Peaky.Blinders.S04.1080i.BluRay.REMUX.AVC.DTS-HD.MA.5.1-NOGRP", finished_at: "2026-11-30T09:00:00+00:00",
            outcome: "manual", ratio: 1.76, uploaded: 90 * gb, downloaded: 51 * gb, size: 51 * gb, private: false, tracker: "tracker.dler.org"},
        {hash: "2".repeat(40), name: "Mamma Mia! (2008) 2160p BRRip 5.1 10Bit x265 -YTS", finished_at: "2026-11-26T23:34:30+00:00",
            outcome: "goal", ratio: 2.0, uploaded: 10 * gb, downloaded: 5 * gb, size: 5 * gb, private: null, tracker: null},
        {hash: "3".repeat(40), name: "Rare Private Release 2020 1080p", finished_at: "2026-11-20T10:00:00+00:00",
            outcome: "no_demand", ratio: .4, uploaded: 4 * gb, downloaded: 10 * gb, size: 10 * gb, private: true, tracker: "tracker.czteam.me"}
    ],
    items: [
        {hash: "a".repeat(40), name: "Home Alone 2", complete: 1, state: "Stopped", ratio: 5.26,
            uploaded: Math.round(52.6 * gb), downloaded: 10 * gb, up_speed: 0},
        {hash: "e".repeat(40), name: "Queued season", complete: 1, state: "Waiting", size: 8 * gb, goal: 2, remaining_upload: 16 * gb,
            ratio: 0, uploaded: 0, downloaded: 8 * gb, up_speed: 0},
        {hash: "f".repeat(40), name: "Timed-out season", complete: 1, state: "Stopped, no demand",
            ratio: .2, uploaded: Math.round(.4 * gb), downloaded: 2 * gb, up_speed: 0},
        {hash: "4".repeat(40), name: "Public season at its upload limit", complete: 1, state: "Stopped",
            ratio: 1.5, goal: 1.5, remaining_upload: 0, uploaded: 30 * gb, size: 20 * gb, private: false},
        {hash: "5".repeat(40), name: "Stopped before its goal", complete: 1, state: "Stopped",
            ratio: .5, goal: 2, remaining_upload: 15 * gb, uploaded: 5 * gb, size: 10 * gb},
        {hash: "6".repeat(40), name: "Missing a season file", complete: 1, state: "Missing files",
            ratio: 2.2, goal: 2, remaining_upload: 0, uploaded: 22 * gb, size: 10 * gb},
        {hash: "b".repeat(40), name: "Archive of public domain films", complete: 1, state: "Seeding", size: 20 * gb, goal: 2, remaining_upload: 30 * gb,
            ratio: .5, uploaded: 10 * gb, downloaded: 20 * gb, up_speed: 3 * 1024 ** 2, private: true, tracker: "tracker.czteam.me"},
        {hash: "c".repeat(40), name: "An archive of restored public domain films – winter collection",
            complete: 0, state: "Downloading", ratio: 0, progress: .4, size: 5 * gb, downloaded: 2 * gb,
            dl_speed: 1024 * 600, paused: false, added_on: "2026-11-18T09:00:00+00:00"},
        {hash: "d".repeat(40), name: "Film preservation project", complete: 0, state: "Fetching metadata",
            ratio: 0, progress: 0, downloaded: 0}
    ]
};

const upgradeRows = () => [
    {id: "local-a", artist: "ZZ Top", title: "Blue Jean Blues", album: "Fandango!", old: "mp3 65 kbps, 22 kHz", new: "flac 16-bit, 44 kHz",
        duration_gap: -0.1, same_album: true, eligible: true, rip_verified: true, status: "proposed"},
    {id: "local-b", artist: "Queen", title: "Tear It Up", album: "The Works", old: "mp3 128 kbps", new: "flac 16-bit, 44 kHz",
        duration_gap: -5.7, same_album: true, eligible: true, rip_verified: false, status: "proposed"},
    {id: "local-c", artist: "Queen", title: "I Want To Break Free", album: "The Works", old: "mp3 128 kbps", new: "flac 16-bit, 44 kHz",
        duration_gap: 56, same_album: true, eligible: false, rip_verified: false, status: "proposed"},
    {id: "local-d", artist: "Beastie Boys", title: "Pass The Mic", album: "Check Your Head", old: "mp3 128 kbps", new: "flac 16-bit, 44 kHz",
        duration_gap: 0.6, same_album: true, eligible: true, rip_verified: false, status: "done"},
    {id: "local-e", artist: "Beastie Boys", title: "Gratitude", album: "Check Your Head", old: "mp3 160 kbps", new: "flac 16-bit, 44 kHz",
        duration_gap: 0.3, same_album: false, eligible: false, rip_verified: false, status: "skipped"}
];

const perfSnapshot = {
    since: "2026-11-24T00:00:00Z",
    server: {routes: [
        {route: "GET /api/playlists/<pid>", n: 120, p50_ms: 12, p95_ms: 80, bytes_out: 5400000, bytes_in: 20000, errors: 0},
        ...Array.from({length: 15}, (_, i) => ({route: `GET /fixture/${i + 1}`, n: 2, p50_ms: 4, p95_ms: 8,
            bytes_out: i === 14 ? 8000000 : 500}))
    ]},
    clients: [
        {platform: "android", version: "2.1.2", installs: 1, start: {}, screens: {}, requests: {}},
        {platform: "android", version: "2.2.0", installs: 3, start: {},
            screens: {home: {n: 2, p50: 20, p90: 30, long_tasks: 0, slow_frames: 0},
                search: {n: 12, p50: 80.2, p90: 140, long_tasks: 1, slow_frames: 3}},
            requests: {"GET /api/library": {n: 4, p50: 220, bytes_in: 1250000}}}
    ]
};

async function verify(browser, profile, options) {
    const page = await browser.newPage(options);
    const window_controls = [];
    try {
        page.setDefaultTimeout(8000);
        const errors = [];
        page.on("pageerror", error => { errors.push(error.message); if (process.env.ADMIN_DEBUG) console.log("PAGE ERROR", error.message); });
        let signedIn, unavailable = false, sample = snapshot, perf = perfSnapshot;
        let showPerf;
        const perfReady = new Promise(resolve => { showPerf = resolve; });
        const upgrades = upgradeRows(), upgradeCalls = [];
        await page.route(app + "/**", async route => {
            const resource = new URL(route.request().url()).pathname;
            if (resource === "/api/connect") return route.fulfill({json: {csrf_token: "fixture", profiles: [
                {id: "admin", name: "Alex"}, {id: "regular", name: "Sam"}
            ]}});
            if (resource === "/api/profile/select") {
                assert.equal(route.request().headers()["x-csrftoken"], "fixture");
                const {profile_id, password} = route.request().postDataJSON();
                if (password !== "fixture-password") return route.fulfill({status: 403, json: {error: "Incorrect password. Try again."}});
                signedIn = profile_id;
                return route.fulfill({json: {csrf_token: "signed-in"}});
            }
            if (resource === "/api/server/seeding/" + "c".repeat(40) + "/pause") {
                window_controls.push(route.request().headers()["x-csrftoken"] ? "pause" : "no-csrf");
                return route.fulfill({json: {paused: true}});
            }
            if (resource === "/api/server/upgrades") {
                if (signedIn !== "admin") return route.fulfill({status: 403, json: {}});
                return route.fulfill({json: {proposals: upgrades, scanned_at: 1, scanning: false, working: false, automatic: true,
                    albums: [{name: "Queen, The Works", status: "downloading", songs: 7}, {name: "Ben Harper, Burn To Shine", status: "no_release", songs: 3}]}});
            }
            if (resource === "/api/server/perf") {
                if (signedIn !== "admin") return route.fulfill({status: 403, json: {}});
                await perfReady;
                return perf ? route.fulfill({json: perf}) : route.fulfill({status: 503, json: {}});
            }
            if (resource.startsWith("/api/server/upgrades/")) {
                const [, , , , id, action] = resource.split("/");
                assert.equal(route.request().headers()["x-csrftoken"], "signed-in");
                upgradeCalls.push(id + ":" + action);
                const row = upgrades.find(item => item.id === id);
                row.status = action === "skip" ? "skipped" : "working";
                return route.fulfill({status: action === "skip" ? 200 : 202, json: {status: row.status}});
            }
            if (resource === "/api/server/seeding") {
                if (!signedIn) return route.fulfill({status: 401, json: {}});
                if (signedIn !== "admin") return route.fulfill({status: 403, json: {}});
                if (unavailable) return route.fulfill({status: 503, json: {}});
                const poster = new URL(route.request().url()).searchParams.get("poster");
                if (poster) return route.fulfill({json: {poster: poster === "c".repeat(40) ? app + "/fixture-poster.svg" : null}});
                return route.fulfill({json: sample});
            }
            if (resource === "/fixture-poster.svg") return route.fulfill({contentType: "image/svg+xml", body:
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 60"><path fill="#94534a" d="M0 0h40v60H0z"/><circle fill="#ffcd8b" cx="26" cy="20" r="9"/><path fill="#2d465a" d="M0 50 15 23 40 50v10H0z"/></svg>'});
            const asset = resource === "/admin" ? "admin.html" : path.basename(resource);
            return route.fulfill({path: path.join(/^(service-status|strings|tokens|components)\./.test(asset) ? shared : assets, asset), headers: {
                "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'"
            }});
        });
        await page.clock.install();
        await page.goto(app + "/admin");
        const focused = locator => locator.evaluate(node => document.activeElement === node);
        const phone = (options.viewport?.width ?? 390) <= 760 || Boolean(options.isMobile);
        const focusReturns = id => page.waitForFunction(id => document.activeElement?.id === id, id);
        const fitsScreen = () => page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1 && document.documentElement.scrollWidth <= innerWidth);
        const profileSelect = page.getByLabel("Profile");
        const password = page.getByLabel("Password");
        const signIn = page.getByRole("button", {name: "Sign in"});
        await profileSelect.waitFor();
        assert.equal(await focused(profileSelect), true);
        if (out) await page.screenshot({path: path.join(out, profile + "-admin-signin.png")});
        await password.fill("wrong");
        await password.press("Enter");
        await page.getByRole("alert").filter({hasText: "Incorrect password"}).waitFor();
        assert.equal(await focused(password), true);
        await profileSelect.selectOption("regular");
        await password.fill("fixture-password");
        await signIn.press("Space");
        await page.getByRole("alert").filter({hasText: "Choose an administrator profile."}).waitFor();
        await profileSelect.selectOption("admin");
        await password.fill("fixture-password");
        await password.press("Enter");
        const heading = page.getByRole("heading", {name: "Downloads", exact: true});
        await heading.waitFor();
        assert.equal(await focused(heading), true);
        // The board is one screen: the page itself never scrolls, and the tiles carry the totals.
        const text = id => page.locator("#" + id).textContent();
        assert.equal(await text("tile-down-count"), "2");
        assert.equal(await text("tile-down-detail"), "600 KB/s");
        assert.equal(await text("tile-up-count"), "1");
        assert.equal(await text("tile-up-detail"), "3.0 MB/s");
        assert.equal(await text("global-left"), "46.0 GB");
        assert.equal(await text("tile-ratio"), "1.50×");
        assert.equal(await text("tile-ratio-detail"), "63.0 GB up, 42.0 GB down");
        const meter = page.getByRole("progressbar", {name: "Upload still owed by seeding titles"});
        assert.equal(await meter.getAttribute("aria-valuenow"), "17");
        assert.equal(await fitsScreen(), true);
        if (out) await page.screenshot({path: path.join(out, profile + "-board-downloads.png")});
        // Downloads can be paused from the board.
        const pause = page.getByRole("button", {name: /^Pause An archive of restored/});
        await pause.press("Enter");
        const resume = page.getByRole("button", {name: /^Resume An archive of restored/});
        await resume.waitFor();
        assert.equal(await focused(resume), true);
        assert.deepEqual(window_controls, ["pause"]);
        // The seeding list shows the rows that fit and "View all" holds the rest.
        if (phone) await page.getByRole("button", {name: "Seeding", exact: true}).click();
        const seeds = page.locator("#seed-items > li");
        const shown = await seeds.count();
        assert.ok(shown >= 1 && shown <= 4, "seeding rows shown: " + shown);
        const more = page.locator("#seeds-more");
        assert.equal(await more.isVisible(), shown < 4);
        assert.equal(await fitsScreen(), true);
        assert.deepEqual(await page.locator("#seed-items .tag").allTextContents(),
            ["Missing files", "Seeding", "Waiting", "Stopped"].slice(0, shown));
        if (out) await page.screenshot({path: path.join(out, profile + "-board-seeding.png")});
        if (shown < 4) {
            await more.click();
            const all = page.getByRole("dialog", {name: "Seeding"});
            await all.waitFor();
            assert.equal(await all.locator("li").count(), 4);
            await all.getByRole("button", {name: "Close"}).click();
            await all.waitFor({state: "hidden"});
            await focusReturns("seeds-more");
        }
        // History: counted button, filter, and focus back on the opener.
        const history = page.getByRole("button", {name: /^History/});
        assert.equal(await page.locator("#past-count").textContent(), "6");
        await history.press("Enter");
        const past = page.getByRole("dialog", {name: "Seeding history"});
        await past.getByText("6 finished", {exact: true}).waitFor();
        assert.equal(await past.getByRole("heading", {level: 3}).count(), 6);
        assert.match(await past.locator("li").filter({hasText: "Public season at its upload limit"}).textContent(), /Goal reached.*1.50× of 1.50×/);
        await past.getByRole("button", {name: "Private trackers"}).click();
        await past.getByText("1 finished from private trackers", {exact: true}).waitFor();
        await past.getByRole("button", {name: "Public trackers"}).click();
        await past.getByText("2 finished from public trackers", {exact: true}).waitFor();
        await past.getByRole("button", {name: "All"}).click();
        if (out) await page.screenshot({path: path.join(out, profile + "-history.png")});
        await page.keyboard.press("Escape");
        await past.waitFor({state: "hidden"});
        await focusReturns("open-past");
        // Lossless upgrades: approve one, skip one, keep focus on a real control.
        const upgradesButton = page.getByRole("button", {name: "Lossless upgrades"});
        assert.equal(await page.locator("#upgrades-count").textContent(), "3");
        await upgradesButton.press("Enter");
        const lossless = page.getByRole("dialog", {name: "Lossless upgrades"});
        await lossless.getByText("2 ready to upgrade, 1 to check by hand, 1 upgraded", {exact: true}).waitFor();
        assert.equal(await lossless.getByRole("heading", {level: 3}).count(), 4);
        assert.equal(await lossless.getByRole("button", {name: /^Upgrade I Want To Break Free/}).count(), 0);
        await lossless.getByRole("button", {name: "Upgrade all 2 clean matches"}).waitFor();
        await lossless.getByRole("button", {name: "Upgrade Blue Jean Blues by ZZ Top"}).press("Enter");
        await lossless.getByText("1 ready to upgrade, 1 to check by hand, 1 in progress, 1 upgraded", {exact: true}).waitFor();
        assert.deepEqual(upgradeCalls, ["local-a:approve"]);
        assert.equal(await page.evaluate(() => document.activeElement?.closest("li")?.dataset.id), "local-a");
        await lossless.getByRole("button", {name: "Skip I Want To Break Free by Queen"}).click();
        await lossless.getByText("1 ready to upgrade, 1 in progress, 1 upgraded", {exact: true}).waitFor();
        assert.equal(await focused(lossless.getByRole("heading", {name: "Lossless upgrades"})), true);
        await lossless.getByRole("button", {name: "Close"}).click();
        await focusReturns("open-upgrades");
        // Performance opens in its own dialog.
        await page.getByRole("button", {name: "Performance", exact: true}).click();
        const performance = page.getByRole("dialog", {name: "Performance"});
        await performance.getByRole("status").filter({hasText: "Loading performance metrics."}).waitFor();
        showPerf();
        const routes = performance.getByRole("table", {name: "Server routes by total time"});
        await routes.waitFor();
        assert.equal(await routes.locator("tbody tr").count(), 15);
        assert.deepEqual(await routes.locator("tbody tr").first().locator("th[scope=row], td").allTextContents(),
            ["GET /api/playlists/<pid>", "120", "12.00", "80.00", "5.40"]);
        assert.deepEqual(await performance.getByRole("heading", {level: 3}).allTextContents(), ["android 2.2.0", "android 2.1.2"]);
        assert.equal(await performance.evaluate(node => node.scrollWidth <= node.clientWidth), true);
        await performance.getByRole("button", {name: "Close"}).click();
        // A lost connection overlays the board: the layout keeps its size and the last reading stays.
        const before = await page.locator(".tiles").boundingBox();
        unavailable = true;
        perf = {server: {routes: []}, clients: []};
        await page.clock.fastForward(31000);
        const retry = page.getByRole("button", {name: "Retry torrent activity"});
        await retry.waitFor();
        await page.getByRole("status").filter({hasText: "Showing the last reading"}).waitFor();
        assert.deepEqual(await page.locator(".tiles").boundingBox(), before);
        assert.equal(await fitsScreen(), true);
        assert.equal(await text("global-left"), "46.0 GB");
        if (out) await page.screenshot({path: path.join(out, profile + "-board-outage.png")});
        unavailable = false;
        perf = perfSnapshot;
        await retry.press("Enter");
        await retry.waitFor({state: "hidden"});
        assert.equal(await focused(phone ? page.locator("#global-title") : heading), true);
        // A stale reading hides speeds.
        sample = {...snapshot, stale: true};
        await page.clock.fastForward(31000);
        await page.getByRole("status").filter({hasText: "Showing a reading"}).waitFor();
        assert.equal(await text("tile-down-detail"), "1 active");
        assert.equal(await text("tile-up-detail"), "Not uploading");
        // Empty queues keep the same screen.
        sample = {...snapshot, past: [], items: []};
        await page.clock.fastForward(31000);
        if (phone) await page.getByRole("button", {name: "Downloads", exact: true}).click();
        await page.getByText("No downloads in the queue.").waitFor();
        assert.equal(await text("tile-down-count"), "0");
        assert.equal(await page.locator("#past-count").textContent(), "0");
        assert.equal(await fitsScreen(), true);
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
}

(async () => {
    if (out) fs.mkdirSync(out, {recursive: true});
    await reviewMovieProfiles(verify);
    console.log("Admin one-screen board, dialogs, sign-in and refresh recovery passed in six browser profiles.");
})().catch(error => { console.error(error); process.exitCode = 1; });

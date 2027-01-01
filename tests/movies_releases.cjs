const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {constants, setPriority} = require("node:os");
const {jellyfin, homeOutput, moviePage, verifyMovieProfiles} = require("./movies_fixture.cjs");
setPriority(constants.priority.PRIORITY_BELOW_NORMAL);
const output = process.argv[2] || homeOutput;
const title = "The Gentlemen S2";
const pack = "The.Gentlemen.S02.1080p.NF.WEB-DL.DDP5.1.ENG.Atmos.ITA.H265-TBK";
const soundCases = [
    ["Film.1080p.DDP5.1", "DDP 5.1"],
    ["Film DD+ 5.1", "DDP 5.1"],
    ["Film.DTS-HD.MA.7.1", "DTS-HD MA 7.1"],
    ["Film.DTS-X", "DTS:X"],
    ["Film.TrueHD.Atmos", "Atmos"],
    ["Film Atmos", "Atmos"],
    ["Film AAC 2.0", "AAC 2.0"],
    ["Film AC3 5.1", "AC3 5.1"],
    ["Film.FLAC", "FLAC"],
    ["Film.TrueHD.7.1", "TrueHD 7.1"],
    ["Film AAC 20", "AAC"],
    ["Film 1080p H265", null],
    ["Film AAC123", null]
];
const fixture = [
    { title: pack, source: "The Pirate Bay", size: 17244393718, seeders: 390, leechers: 157, guid: "reference-a", indexerId: 1 },
    { title: pack, source: "Knaben", size: 17244393718, seeders: 378, leechers: 145, guid: "reference-b", indexerId: 2 },
    { title: "The Gentlemen S02 720p WEB-DL", source: "The Pirate Bay", size: 2000000000, seeders: 22, leechers: 5 },
    { title: "The Gentlemen S02 2160p Remux", source: "Knaben", size: 30500000000, seeders: 0 },
    { title: "The Gentlemen S02 2160p BDRip x265", source: "LimeTorrents", size: 18000000000, seeders: 0 },
    { title: "The Gentlemen S02 2160p WEB-DL", source: "1337x", size: 15000000000, seeders: 0 },
    { title: "The Gentlemen S02 1080p Remux", source: "TheRARBG", size: 29000000000, seeders: 0 },
    { title: "The Gentlemen S02 1080p BluRay", source: "EZTV", size: 16000000000, seeders: 0 },
    { title: "The Gentlemen S02 DVDRip", source: "nCore", size: 5000000000, seeders: 0 },
    { title: "The Gentlemen S02 HDCAM", source: "Nebula Index", size: 3000000000, seeders: 0 }
];
const indexerBadges = [
    ["The Pirate Bay", "TPB", "rgb(87, 56, 42)"],
    ["Knaben", "K", "rgb(23, 107, 112)"],
    ["LimeTorrents", "L", "rgb(82, 115, 26)"],
    ["1337x", "13", "rgb(163, 67, 19)"],
    ["TheRARBG", "R", "rgb(35, 74, 145)"],
    ["EZTV", "E", "rgb(101, 68, 144)"],
    ["nCore", "n", "rgb(161, 47, 67)"],
    ["Nebula Index", "N", "rgb(22, 103, 90)"]
];

async function openReleaseFixture(page, {shell = false, sources = fixture} = {}) {
    await moviePage(page, {shell, nested: shell});
    await page.route(jellyfin + "/**", route => {
        const headers = {"Access-Control-Allow-Origin":"*", "Access-Control-Allow-Headers":"authorization,content-type"};
        if (route.request().method() === "OPTIONS") return route.fulfill({status:204, headers});
        const url = new URL(route.request().url());
        if (url.searchParams.get("searchTerm") === "Catalogued Show") {
            assert.equal(url.searchParams.get("includeItemTypes"), "Series");
            return route.fulfill({headers, json:{Items:[{Id:"show", Name:"Catalogued Show"}], TotalRecordCount:1}});
        }
        if (url.pathname === "/Shows/show/Episodes") {
            assert.equal(url.searchParams.get("season"), "2");
            return route.fulfill({headers, json:{Items:[
                {Id:"first", Name:"First Season", Type:"Episode", ParentIndexNumber:1},
                {Id:"second", Name:"Second Season", Type:"Episode", ParentIndexNumber:2}
            ]}});
        }
        return route.fulfill({headers, json:{Items:[], TotalRecordCount:0}});
    });
    await page.evaluate(async ({jellyfin, fixture}) => {
        const {openMovies, saveMoviePreferences} = await import("/movies.js");
        saveMoviePreferences({server:jellyfin + "/"}, {screen:"1080"});
        const title_details = {title:"The Gentlemen", kind:"tv", year:2024, season:2, runtime_minutes:440, official_rating:"TV-MA",
            episode_count:8, hungarian_title:"Úriemberek"};
        window.calls = [];
        window.movieSession = {url:jellyfin, user:"fixture", token:"fixture", device:"fixture", release_search_enabled:true, requests_enabled:true};
        window.startMovieFixture = () => window.openMovieFixture(openMovies, document.querySelector(".movie-library"), window.movieSession, {
            invokeMethodAsync: async (method, term, ...args) => {
                if (method === "MovieDownloads") return JSON.stringify({available:true, items:window.queueItems || []});
                window.calls.push([method, term, ...args]);
                const gentlemenSeason = /^The Gentlemen S0?2$/.test(term);
                if (method === "MovieDownload") {
                    if (!window.downloadAttempt) {
                        window.downloadAttempt = 1;
                        return JSON.stringify({error:"Prowlarr has no download client set up for this release."});
                    }
                    return new Promise(resolve => window.confirmGrab = () => resolve(JSON.stringify({state:"sent"})));
                }
                if (method === "MovieFind") return JSON.stringify({results: gentlemenSeason ? [
                    {title:"The Gentlemen trailer", url:"https://www.youtube.com/watch?v=fixture0000", label:"trailer", seconds:120}
                ] : []});
                if (method === "MovieRequestSearch") return JSON.stringify(gentlemenSeason ? {season:2, title_details, results:[
                    {kind:"tv", id:12, title:"The Gentlemen", year:"2024"}
                ]} : {results:[]});
                if (method === "MovieRequest") return JSON.stringify({state:"approved"});
                if (method === "MovieVideaSearch") return JSON.stringify({results: []});
                if (method === "MovieSourceIcon") return "";
                if (method === "MovieSlowReleases") return new Promise(resolve => window.finishMoreSites = () => resolve(JSON.stringify({results: [
                    {title:"First result 1080p", size:2e9, seeders:12},
                    {title:"Later result 1080p", size:3e9, seeders:5},
                    {title:"Later HD 720p", size:1e9, seeders:5}
                ]})));
                if (method === "MovieCancelSlowReleases") return "{}";
                if (method === "MovieMatches" && term === "Late artwork") return new Promise(resolve => {
                    window.finishArtwork = () => resolve(JSON.stringify({matches:[
                        {id:91, kind:"movie", title:"Late artwork", poster:"/movie-art/movie.jpg", runtime:95}
                    ]}));
                });
                if (method === "MovieMatches" && term === "Foreign harbour") return new Promise(resolve => {
                    window.finishRowArtwork = () => resolve(JSON.stringify({matches: [
                        {id: 92, kind: "movie", title: "Foreign Harbour", poster: "/movie-art/movie-alt.jpg"}
                    ]}));
                });
                if (method === "MovieMatches" && term === "Star Wars Episode VI Return of the Jedi") return JSON.stringify({matches: [
                    {id: 11, kind: "movie", title: "Star Wars", year: 1977},
                    {id: 1892, kind: "movie", title: "Return of the Jedi", year: 1983}]});
                if (method === "MovieMatches" && term === "tmdb:tv:74")
                    return JSON.stringify({seasons: [1, 2, 3, 4, 5].map(number => ({number}))});
                if (method === "MovieMatches") return JSON.stringify(term === "Browse releases" ? {matches:
                    Array.from({length:10}, (_, i) => ({id:50 + i, kind:"movie", title:`Browse film ${i + 1}`}))
                } : gentlemenSeason ? {matches:[
                    {id:12, kind:"tv", title:"The Gentlemen", year:2024, poster:"data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 2 3%27%3E%3Crect width=%272%27 height=%273%27 fill=%27%23355a6e%27/%3E%3C/svg%3E", overview:""},
                    {id:2, kind:"movie", title:"The Gentlemen", year:2019, poster:null, overview:""},
                    {id:3, kind:"movie", title:"Gentlemen Broncos", year:2009, poster:null, overview:""}]} : {matches:[]});
                if (method !== "MovieReleaseSearch") return "";
                if (term === "Late artwork releases") return JSON.stringify({results:[{title:"Late artwork 1080p AAC 2.0"}]});
                if (term === "Slow search") return new Promise(resolve => window.finishSlow = () => resolve(JSON.stringify({results:fixture})));
                if (term === "More sites") return JSON.stringify({slow_sources: 1, results: [
                    {title:"First result 1080p", size:2e9, seeders:2}
                ]});
                if (term === "Ripper Street") return JSON.stringify({
                    title_details: {title: term, kind: "tv", tmdb_id: 74},
                    results: [
                        "Ripper.Street.Complete.Series.4.EN.SUB.MPEG4.x264.WEBRIP.[MPup]",
                        "Ripper Street Season 1-3 S01-S03 720p BluRay x264-MIXED",
                        "Ripper.Street.Complete.S01-05.720p",
                        "Ripper Street S05 HDTV", "Ripper Street S04 DVDRip", "Ripper Street S04 XviD",
                        "Ripper Street S04 576p", "Ripper Street S04 540p", "Ripper Street S04 2160p",
                        "Ripper Street S04 UHD", "Ripper Street S04 1080i", "Ripper Street S04 FHD", "Ripper Street S04 HD",
                        "Ripper Street S04"
                    ].map(title => ({title}))
                });
                if (term === "Return of the Jedi" || term === "Star Wars Episode VI Return of the Jedi") return JSON.stringify({
                    results: [{title: "Star.Wars.Episode.VI.Return.of.the.Jedi.1983.1080p.BluRay.x264", size: 8e9, seeders: 40}]});
                if (term === "Server picks") return JSON.stringify({
                    results: ["Alpha 1080p BluRay x264", "Beta 1080p WEB-DL", "Gamma 720p WEBRip"]
                        .map(title => ({title, size: 3e9, seeders: 50})),
                    picks: [{slot: "best", index: 2}]
                });
                if (term === "Many releases") return JSON.stringify({results:Array.from({length: 10}, (_, index) =>
                    ({title: `Release ${index + 1} 1080p`, size: 1e9, seeders: 50}))});
                if (term === "Poster search") return JSON.stringify({
                    title_details: {title: "Poster search", poster: "/movie-art/movie.jpg", kind: "movie"},
                    results: ["Poster search 1080p WEB-DL", "Foreign harbour 1080p WEB-DL", "Foreign harbour 720p WEB-DL",
                        "Unknown port 1080p", "Blank sky 1080p",
                        ...Array.from({length: 5}, (_, i) => `Other port ${i + 1} 720p`)]
                        .map((title, i) => ({title, size: (i + 1) * 1e9, seeders: 50}))
                });
                if (term === "Unavailable" && !window.recovered) {
                    window.recovered = true;
                    return JSON.stringify({error:"The sources did not respond. Try again."});
                }
                if (term === "Unavailable") return JSON.stringify({results:fixture});
                if (term === "Game of Thrones") return JSON.stringify({
                    title_details:{title:"Game of Thrones", kind:"tv", runtime_minutes:3600, episode_count:73,
                        series_minutes:3600, hungarian_title:"Trónok harca"},
                    results:[
                        {title:"<b>Tr&oacute;nok Harca Full HUN</b>", size:11.1 * 1024 ** 3, seeders:10},
                        {title:"R&amp;D&#39;s &lt;b&gt;copy&lt;/b&gt; 1080p", size:2e9, seeders:1}
                    ]});
                return JSON.stringify(gentlemenSeason ? {results:fixture, title_details, unavailable:1} : {results:[], unavailable:0});
            }
        });
        window.movieScreen = window.startMovieFixture();
    }, {jellyfin, fixture: sources});
}

async function verify(browser, name, options) {
    const page = await browser.newPage(options);
    try {
        await openReleaseFixture(page);
        const query = page.getByRole("searchbox");
        const focus = locator => locator.evaluate(node => node === document.activeElement);
        const result = page.getByRole("list", {name:"Release results"});
        const matchingShelf = page.locator("[data-movie-matches]");
        const seriesCard = matchingShelf.getByRole("button", {name:"The Gentlemen (2024)", exact:true});
        const back = page.getByRole("button", {name:"Back to titles"});
        const search = async term => {
            await query.fill(term);
            await query.press("Enter");
        };
        const fallback = async term => {
            await search(term);
            await page.getByRole("button", {name:"Search for releases"}).press("Enter");
        };
        if (name === "chromium-1280") {
            const inputs = soundCases.map(([title]) => title);
            assert.deepEqual(await page.evaluate(async inputs => {
                const {releaseSound, librarySound} = await import("/movie-releases.js");
                return [
                    inputs.map(title => releaseSound(title)?.label ?? null),
                    librarySound([{Type:"Audio", Codec:"aac", Channels:2}, {Type:"Audio", IsDefault:true,
                        Codec:"dts", Profile:"DTS-HD MA", Channels:8}])?.label,
                    librarySound([{Type:"Audio", Codec:"unknown"}]),
                    librarySound([{Type:"Audio", Channels:6}])?.name
                ];
            }, inputs), [soundCases.map(([, label]) => label), "DTS-HD MA 7.1", null, "Sound: 5.1"]);
            assert.deepEqual(await page.evaluate(async () => {
                const {movieScreen, readMoviePreferences} = await import("/movies.js");
                Object.defineProperty(window, "screen", {value:{width:720, height:1280}});
                Object.defineProperty(window, "devicePixelRatio", {value:2});
                return [movieScreen("auto"), movieScreen("projector"), readMoviePreferences({server:"different profile"}).screen];
            }), [{width:2560, height:1440}, {width:7680, height:4320}, "auto"]);
        }
        await search(title);
        await seriesCard.waitFor();
        assert.equal(await matchingShelf.locator(".movie-card").count(), 3);
        await page.locator(".movie-search-progress.is-checking").waitFor({state:"hidden"});
        assert.deepEqual(await page.evaluate(() => calls.filter(([method]) =>
            ["MovieReleaseSearch", "MovieFind", "MovieVideaSearch", "MovieRequestSearch"].includes(method))), []);
        assert.equal(await result.count(), 0);
        await seriesCard.press("Enter");
        // The series page warms the search; Find opens the releases on their own page.
        await page.getByRole("button", {name:"Find The Gentlemen", exact:true}).press("Enter");
        const heading = page.locator(".movie-release-identity h2");
        await page.getByRole("heading", {name:"The Gentlemen (2024)", exact:true}).waitFor();
        const recommended = await result.locator(".movie-release:not([hidden])").count();
        assert.ok(recommended >= 1 && recommended <= 3, "at most three recommendations: " + recommended);
        assert.ok(await result.locator(".movie-release:not([hidden]) .movie-release-pick-label").first().textContent());
        assert.equal(await result.getAttribute("data-recommending"), "", "recommendations draw as full-screen rows");
        await result.locator(".movie-release:not([hidden])").first().scrollIntoViewIfNeeded();
        const pickHits = await result.locator(".movie-release:not([hidden])").evaluateAll(nodes => nodes.map(li => {
            const box = li.getBoundingClientRect();
            if (box.top < 0 || box.bottom > innerHeight) return true;
            // Tall cards stretch the button over the card; wide cards forward a click on the card to the button.
            return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest(".movie-release") === li;
        }));
        assert.ok(pickHits.every(Boolean), "a click anywhere on a recommended row reaches its download button");
        const names = await result.locator(".movie-release:not([hidden]) > .movie-release-name").evaluateAll(nodes =>
            nodes.map(node => node.getBoundingClientRect().height > 8 && getComputedStyle(node).visibility === "visible"));
        assert.ok(names.length && names.every(Boolean), "recommended cards show the file name");
        const cards = await result.locator(".movie-release:not([hidden])").evaluateAll(nodes => nodes.map(li => {
            const box = li.getBoundingClientRect(), file = li.querySelector(".movie-release-name > div > div"), from = li.querySelector(".movie-release-indexer");
            return {left: Math.round(box.left), top: Math.round(box.top), width: Math.round(box.width), from: from.checkVisibility() && from.textContent.length > 5,
                cut: file.scrollWidth > file.clientWidth + 1, cost: li.querySelector(".movie-release-size .movie-release-stat-value").className};
        }));
        assert.ok(cards.every(card => card.from && !card.cut && /cost-(green|amber|orange|red)/.test(card.cost)), "site, whole file name and the size's colour: " + JSON.stringify(cards));
        if (page.viewportSize().width > 700) assert.ok(cards.every(card => card.top === cards[0].top && card.width === cards[0].width), "equal columns: " + JSON.stringify(cards));
        else assert.ok(cards.every(card => card.left === cards[0].left), "phones stack the cards: " + JSON.stringify(cards));
        if (process.env.PICKS_SHOT) { await page.screenshot({path: path.join(process.env.PICKS_SHOT, "picks-" + name + ".png")}); }
        assert.equal(await page.getByRole("button", {name:/^Show all releases/}).count(), 1);
        await showAllReleases(page);
        assert.equal(await result.getAttribute("data-recommending"), null, "the full list uses the normal rows");
        assert.equal(await page.getByText(/\d+ releases found|source did not answer/).count(), 0);
        assert.equal(await page.locator(".movie-release-rail").getByRole("img", {name:"Age rating 18"}).textContent(), "18");
        // Find replaces the title page with the release page: the search field holds the searched season.
        assert.equal(await query.inputValue(), "The Gentlemen S02");
        assert.equal(await page.getByRole("heading", {name:"In your library", exact:true}).isVisible(), false);
        assert.equal(await page.locator(".movie-show-detail").count(), 0);
        assert.equal(await page.evaluate(() => document.activeElement !== document.body), true);
        assert.deepEqual((await page.evaluate(() => calls)).filter(([method]) => method === "MovieReleaseSearch"),
            [["MovieReleaseSearch", "The Gentlemen S02", "tv", 12]]);
        const guide = page.locator(".movie-quality-guide");
        const guideToggle = page.getByRole("button", {name:"Quality guide"});
        assert.equal(await guide.getByRole("table").isVisible(), false);
        await guideToggle.press("Space");
        await guide.getByText("HDR, Dolby Vision or original 4K disc video", {exact:true}).waitFor();
        assert.equal(await focus(guideToggle), true);
        await guideToggle.press("Enter");
        assert.equal(await guide.getByRole("table").isVisible(), false);
        const rows = result.getByRole("listitem");
        const first = rows.filter({has:page.getByRole("img", {name:"Sound: Dolby Atmos"})});
        assert.equal(await rows.count(), 9);
        assert.equal(await rows.first().getAttribute("data-tier"), "web");
        const text = await first.innerText();
        assert.match(text, /1080p/);
        assert.equal(await first.locator(".movie-release-source").textContent(), "Web");
        assert.match(text, /Season 2/);
        assert.match(text, /Size\s+16\.1 GB/);
        assert.match(text, /Download time\s+about 23 min/);
        assert.match(text, /Seeders\s+\d[\d,]* seeders/);
        assert.doesNotMatch(text, /leecher/);
        const indexers = rows.filter({hasNot: page.locator(".movie-release-indexer-badge svg")})
            .locator(".movie-release-block .movie-release-indexer");
        assert.equal(await indexers.count(), 9);
        await page.waitForFunction(() => calls.some(([method, id]) => method === "MovieSourceIcon" && id === 1));
        assert.equal(await first.locator(".movie-release-indexer-monogram").isVisible(), true);
        for (const [name, monogram, color] of indexerBadges) {
            const badges = indexers.filter({has: page.getByText(name, {exact: true})});
            const expectedCount = name === "The Pirate Bay" ? 2 : 1;
            assert.deepEqual(await badges.evaluateAll(nodes => nodes.map(node => {
                const disc = node.querySelector(".movie-release-indexer-badge");
                const description = [...node.children].filter(child => child.getAttribute("aria-hidden") !== "true")
                    .map(child => child.textContent).join("");
                const row = node.closest(".movie-release");
                return [disc.textContent, getComputedStyle(disc).backgroundColor, disc.getAttribute("aria-hidden"),
                    Boolean(node.id) && document.getElementById(row.getAttribute("aria-describedby")) === node, description];
            })), Array.from({length: expectedCount}, () => [monogram, color, "true", true, `From ${name}`]), name);
        }
        assert.equal(await first.locator(".movie-age-rating").count(), 0);
        const raw = first.locator(".movie-release-name");
        const expand = first.getByRole("button", {name:/File name for The Gentlemen/});
        assert.equal(await raw.isVisible(), false);
        await expand.press("Enter");
        await raw.waitFor();
        assert.equal(await raw.textContent(), pack);
        assert.equal(await focus(expand), true);
        await expand.press("Space");
        await raw.waitFor({state:"hidden"});
        assert.match(await rows.filter({has:page.locator(".movie-release-block > [data-level='4k-remux']")}).innerText(),
            /4K\s+Remux.*May never finish.*0 seeders/s);
        const action = first.getByRole("button", {name: /^Download The Gentlemen/});
        assert.equal(await action.getAttribute("aria-disabled"), "true");
        await page.screenshot({path:path.join(output, name + "-releases.png"), fullPage:true});
        const otherSources = page.getByText("Other watch and download options", {exact:true});
        const trailer = rows.filter({has: page.getByRole("heading", {name:"The Gentlemen trailer"})});
        await otherSources.press("Enter");
        assert.equal(await trailer.count(), 0);
        assert.deepEqual((await page.evaluate(() => calls)).filter(([method]) => method === "MovieFind" || method === "MovieVideaSearch"), []);
        const request = page.getByRole("button", {name:"Request season 2: The Gentlemen (2024)"});
        await request.press("Space");
        const approved = page.getByText("Request approved");
        await approved.waitFor();
        assert.equal(await focus(approved), true);
        assert.deepEqual(await page.evaluate(() => calls.at(-1)), ["MovieRequest", "tv", 12, 2]);
        // The release page replaced the title page; a new search brings the title cards back.
        await search(title);
        await seriesCard.waitFor();
        await fallback("Game of Thrones");
        await result.getByRole("heading", {name:"Trónok Harca Full HUN", exact:true}).waitFor();
        await result.getByText("Estimated: about 480p or lower (from size and length)", {exact:true}).waitFor();
        await result.getByRole("heading", {name:"R&D's copy", exact:true}).waitFor();
        await result.getByText(/unusually small for a 1080p video/).waitFor();
        assert.equal(await result.locator(".movie-release-name b").count(), 0);
        await fallback("Nothing matching");
        await page.getByRole("status").filter({hasText:"No watch or download options found"}).waitFor();
        assert.equal(await result.isVisible(), false);
        await fallback("Unavailable");
        const retry = page.getByRole("button", {name:"Retry release lookup"});
        await retry.waitFor();
        await page.waitForFunction(() => calls.some(([method, kind, eventMethod, title]) =>
            method === "MovieEvent" && kind === "releases-error" && eventMethod === "" && title === ""));
        await page.getByRole("status").filter({hasText:"Reconnect to search for releases."}).waitFor();
        await retry.press("Enter");
        await heading.waitFor();
        assert.equal(await focus(heading), true);
        await fallback("Many releases");
        await result.getByRole("heading", {name:"Release 10", exact:true}).waitFor();
        await showAllReleases(page);
        assert.equal(await rows.count(), 10);
        await search("Star Wars Episode VI Return of the Jedi");
        await matchingShelf.getByRole("button", {name:"Return of the Jedi (1983)", exact:true}).press("Enter");
        await page.getByRole("button", {name: "Find Return of the Jedi", exact: true}).press("Enter");
        await page.getByRole("heading", {name: "Return of the Jedi (1983)", exact: true}).waitFor();
        await fallback("Server picks");
        await result.getByRole("heading", {name: "Gamma", exact: true}).waitFor();
        assert.equal(await page.locator('li[data-pick="best"]').count(), 1);
        assert.match(await page.locator('li[data-pick="best"]').innerText(), /Gamma/);
        await fallback("Slow search");
        await page.waitForFunction(() => typeof finishSlow === "function");
        await page.getByRole("status").filter({hasText: /^Searching…$/}).waitFor();
        assert.equal(await page.locator(".is-checking").count(), 1);
        const spinner = await page.locator(".is-checking").evaluate(node => parseFloat(getComputedStyle(node, "::before").width));
        assert.ok(spinner >= 72, "the first wait shows one big spinner: " + spinner);
        await page.getByRole("button", {name:"Clear", exact:true}).click();
        await page.evaluate(() => finishSlow());
        assert.equal(await page.locator(".is-checking").count(), 0);
        assert.equal(await result.count(), 0);
        assert.equal(await focus(query), true);
        await fallback("More sites");
        const moreStatus = page.getByRole("status").filter({hasText: /^Searching 1 more site…$/});
        await moreStatus.waitFor();
        assert.deepEqual(await page.evaluate(() => calls.find(([method]) => method === "MovieSlowReleases").slice(3)), ["", 0]);
        assert.equal(await page.locator(".is-checking").count(), 1);
        await showAllReleases(page);
        const fullHD = page.getByRole("button", {name:/^1080p /});
        await fullHD.press("Enter");
        const firstDownload = rows.first().getByRole("button", {name:/^Download First result/});
        await firstDownload.focus();
        await page.evaluate(() => finishMoreSites());
        await page.getByRole("status").filter({hasText:/^2 results added\. 2 results$/}).waitFor();
        assert.equal(await focus(firstDownload), true);
        assert.equal(await rows.count(), 2);
        assert.equal(await result.locator(".movie-release").count(), 3);
        assert.equal(await page.getByRole("button", {name:/^720p 1$/}).count(), 1);
        await moreStatus.waitFor({state:"hidden"});
        await fallback("More sites");
        await moreStatus.waitFor();
        await page.getByRole("button", {name:"Clear", exact:true}).click();
        await page.waitForFunction(() => calls.some(([method]) => method === "MovieCancelSlowReleases"));
        await page.evaluate(() => finishMoreSites());
        assert.equal(await result.count(), 0);
        if (name === "chromium-1280") {
            await fallback("Ripper Street");
            await result.getByText("Complete series", {exact: true}).waitFor();
            const parsed = await rows.evaluateAll(nodes => Object.fromEntries(nodes.map(row => [
                row.querySelector(".movie-release-name").textContent.replace(/^Ripper[ .]Street[ .]/, ""),
                [[row.querySelector(".movie-release-block > .movie-release-quality").textContent,
                    row.querySelector(".movie-release-source")?.textContent].filter(Boolean).join(" "),
                    row.querySelector(".movie-release-kind").textContent]
            ])));
            assert.deepEqual(parsed["Complete.Series.4.EN.SUB.MPEG4.x264.WEBRIP.[MPup]"], ["SD Web", "Season 4"]);
            assert.deepEqual(parsed["Season 1-3 S01-S03 720p BluRay x264-MIXED"], ["720p Blu-ray", "Seasons 1 to 3"]);
            assert.deepEqual(parsed["Complete.S01-05.720p"], ["720p", "Complete series"]);
            for (const [tag, label] of Object.entries({HDTV:"SD TV", DVDRip:"SD DVD", XviD:"SD", "576p":"576p",
                "540p":"540p", "2160p":"4K", UHD:"4K", "1080i":"1080p", FHD:"1080p", HD:"720p"}))
                assert.equal(parsed[(tag === "HDTV" ? "S05 " : "S04 ") + tag][0], label, tag);
            assert.equal(parsed.S04[0], "Unknown quality");
        }
        const count = await page.evaluate(() => calls.filter(([method]) => method === "MovieReleaseSearch").length);
        await search("Catalogued Show Season 2");
        const local = page.getByRole("button", {name:"Catalogued Show", exact:true});
        await local.waitFor();
        await page.waitForFunction(() => calls.some(([method, kind]) => method === "MovieEvent" && kind === "releases-skipped"));
        assert.equal(await page.getByRole("button", {name:"First Season", exact:true}).count(), 0);
        assert.equal(await page.evaluate(() => calls.filter(([method]) => method === "MovieReleaseSearch").length), count);
        await page.screenshot({path:path.join(output, name + "-library.png"), fullPage:true});
        if (name === "chromium-1280") {
            await fallback("Late artwork releases");
            const lateAction = result.getByRole("button", {name:/^Download Late artwork/});
            await lateAction.focus();
            await page.waitForFunction(() => typeof finishArtwork === "function");
            await page.evaluate(() => finishArtwork());
            await page.locator(".movie-release-row-poster img[src]").waitFor();
            assert.equal(await focus(lateAction), true);
            await search("Browse releases");
            const cards = matchingShelf.locator(".movie-card");
            await cards.first().waitFor();
            assert.equal(await cards.count(), 10);
            for (const width of [1280, 1920, 2560]) {
                await page.setViewportSize({width, height:850});
                await matchingShelf.locator(".movie-shelf-scroll").evaluate(viewport => { viewport.scrollLeft = 0; });
                const edges = await cards.evaluateAll(nodes => {
                    const {left, right} = nodes[0].closest(".movie-shelf-scroll").getBoundingClientRect();
                    return nodes.slice(0, 8).map(node => {
                        const rect = node.getBoundingClientRect();
                        return rect.left >= left && rect.right <= right ? "full" : rect.left < right - 1 && rect.right > left ? "peek" : "hidden";
                    });
                });
                // Seven whole posters per page at every width; the eighth card waits off screen.
                assert.deepEqual(edges, [...Array(7).fill("full"), "hidden"], `matching cards at ${width}px`);
                assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
            }
            await cards.first().press("PageDown");
            assert.equal(await focus(cards.nth(7)), true);
            assert.equal(await cards.nth(7).evaluate(node => getComputedStyle(node).outlineColor), "rgb(255, 255, 255)");
            await page.setViewportSize({width:1280, height:850});
        }
        await page.evaluate(async () => {
            await movieScreen.close();
            movieSession.downloads_enabled = true;
            window.movieScreen = startMovieFixture();
        });
        await search(title);
        await seriesCard.press("Enter");
        await page.getByRole("button", {name:"Find The Gentlemen", exact:true}).press("Enter");
        const grab = first.getByRole("button", {name: /^Download The Gentlemen/});
        await grab.waitFor();
        await grab.focus();
        await page.keyboard.press("Tab");
        await page.keyboard.press("Shift+Tab");
        assert.equal(await focus(grab), true);
        await page.keyboard.press("Enter");
        const dialog = page.getByRole("dialog", {name: "Confirm download"});
        const submitOptions = dialog.getByRole("button", {name: "Download", exact: true});
        await dialog.waitFor();
        assert.equal(await focus(submitOptions), true);
        assert.equal(await dialog.getByRole("switch").count(), 0);
        await page.keyboard.press("Escape");
        await dialog.waitFor({state: "hidden"});
        assert.equal(await focus(grab), true);
        assert.equal(await page.evaluate(() => calls.some(call => call[0] === "MovieDownload")), false);
        await page.keyboard.press("Enter");
        await dialog.waitFor();
        await page.keyboard.press("Tab");
        assert.equal(await focus(dialog.getByRole("button", {name: "Cancel", exact: true})), true);
        await submitOptions.press("Enter");
        const retryGrab = first.getByRole("button", {name:/^Try again/});
        await retryGrab.waitFor();
        assert.equal(await focus(retryGrab), true);
        await page.getByRole("status").filter({hasText:"Prowlarr has no download client"}).waitFor();
        await page.clock.install();
        await page.keyboard.press("Space");
        await dialog.waitFor();
        await submitOptions.press("Enter");
        await page.waitForFunction(() => typeof confirmGrab === "function");
        await page.keyboard.press("Enter");
        await page.evaluate(pack => {
            window.queueItems = [{name:pack, progress:.42, size:17244393718, state:"Downloading", eta:null, speed:0}];
            confirmGrab();
        }, pack);
        const season = page.getByRole("button", {name:"Season 2", exact:true});
        await season.waitFor();
        assert.equal(await focus(season), true);
        assert.deepEqual(await page.evaluate(() => calls.filter(call => call[0] === "MovieDownload")),
            [["MovieDownload", "reference-a", 1, pack], ["MovieDownload", "reference-a", 1, pack]]);
        await page.clock.fastForward(3200);
        await page.waitForFunction(node => node.getAttribute("aria-description")?.startsWith("Downloading 42%"), await season.elementHandle());
        assert.equal(await focus(season), true);
    } finally { await page.close(); }
}

async function showAllReleases(page) {
    const all = page.getByRole("button", {name: /^Show all releases/});
    await all.waitFor({timeout: 3000}).catch(() => {});
    if (await all.isVisible()) await all.evaluate(button => button.click());   // a script click keeps focus where the test expects it
}
module.exports = {openReleaseFixture, fixture, pack, title, showAllReleases};
if (require.main === module) (async () => {
    fs.mkdirSync(output, {recursive:true});
    await verifyMovieProfiles(verify);
    console.log("Integrated release search passed in eight browser profiles.");
})().catch(error => { console.error(error); process.exitCode = 1; });

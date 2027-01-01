// The screen after a film that several people watched together (30 Dec 2026): it opens for everyone with the credits, takes hearts,
// goes on to the next title and lets one person pick a film in the library while the others wait.
const assert = require("node:assert/strict");
const { webkit } = require("./movies_fixture.cjs");
const { id, until } = require("./movies_watch_fixture.cjs");
const { focused, iphone, pc, pixel, press, runGroups, running, same, says, start, wait } = require("./movies_watch_steps.cjs");

const layer = who => who.page.locator(".movie-watch-end"), tile = number => `.movie-end-tile:nth-child(${number})`;
const textOf = (who, selector) => who.page.locator(selector).textContent();
const jump = (who, to) => who.page.evaluate(to => { document.querySelector("video").currentTime = to; }, to);
const title = async who => (await who.film())?.title;
const here = (who, selector) => who.page.evaluate(selector => !!document.activeElement.closest(selector), selector);
const bar = who => who.page.locator(".movie-choosing");
/** Everyone reaches the credits and sees the screen. */
async function credits(what, ...people) {
    await jump(people[0], 5210);
    await Promise.all(people.map(who => layer(who).waitFor()));
    await wait(650); // presses in the first moment are ignored
    for (const who of people) assert.ok(await here(who, tile(1)), `${what}: ${who.person} has ${await focused(who)}`);
}
/** Everything on the screen stands inside the window and its tile, and can be hit with a finger. */
async function fits(who) {
    const wrong = await who.page.evaluate(() => {
        const box = node => node.getBoundingClientRect(), shown = node => node.getClientRects().length > 0;
        const inside = (one, two) => box(one).left >= box(two).left - 1 && box(one).right <= box(two).right + 1 && box(one).top >= box(two).top - 1 && box(one).bottom <= box(two).bottom + 1;
        const layer = document.querySelector(".movie-watch-end"), wide = document.documentElement;
        return [
            ...[...layer.querySelectorAll(".movie-end-tile")].flatMap(tile => [...tile.querySelectorAll("strong, .movie-end-more, button, svg")].filter(part => shown(part) && !inside(part, tile)).map(part => "outside its tile: " + part.outerHTML.slice(0, 80))),
            ...[...layer.querySelectorAll("button")].filter(node => shown(node) && Math.min(box(node).width, box(node).height) < 44).map(node => "too small: " + node.outerHTML.slice(0, 80)),
            ...[...layer.querySelectorAll(".movie-end-panel > *")].filter(node => !inside(node, layer)).map(node => "outside the window: " + node.className),
            ...(wide.scrollWidth > wide.clientWidth || layer.scrollHeight > layer.clientHeight ? ["it scrolls"] : [])
        ];
    });
    assert.deepEqual(wrong, [], who.person);
}

const groups = {
    /** The screen itself on a computer: keys, hearts, going back to the film, the chat and people who leave. */
    async screen(server, open) {
        const {room, all: [june, kit, grandma]} = await start(server, open, "a", ["kit", "grandma"], pc), keys = june.page.keyboard;
        await jump(june, 5196);
        await same("all are close to the credits", june, kit);
        assert.equal(await layer(june).isVisible(), false);
        const opened = await Promise.all([june, kit, grandma].map(async who => { await layer(who).waitFor(); return Date.now(); }));
        assert.ok(Math.max(...opened) - Math.min(...opened) < 2500, "it opens for everyone at once: " + opened);
        assert.ok((await june.film()).at >= 5200);
        for (const who of [june, kit, grandma]) assert.equal(await focused(who), "Pick another filmIt starts for everyone");
        await fits(june);
        // Without motion a control keeps its size under the pointer, and its glow.
        const grown = async off => {
            await june.page.evaluate(off => { document.body.dataset.effects = off ? "off" : "on"; }, off);
            await june.page.locator(tile(2)).hover();
            await wait(400);
            return june.page.locator(tile(2)).evaluate(node => [getComputedStyle(node).scale, getComputedStyle(node).boxShadow !== "none"]);
        };
        assert.deepEqual([await grown(true), await grown(false)], [["none", true], ["1.03", true]]);
        assert.deepEqual(await june.page.locator(".movie-end-faces > li").evaluateAll(all => all.map(one => one.getAttribute("aria-label"))), ["Kit", "June", "Grandma"], "June stands in the middle");
        await wait(650);

        // The keyboard stays on the screen, and nothing pressed there steers the film.
        const reached = new Set();
        for (let count = 0; count < 9; count++) {
            await keys.press(count === 8 ? "Shift+Tab" : "Tab");
            assert.ok(await here(june, ".movie-watch-end"), "Tab leaves for " + await focused(june));
            reached.add(await focused(june));
        }
        assert.deepEqual([...reached].sort(), ["1 of 5 hearts", "Back to the film", "LeaveThe others stay", "Pick another filmIt starts for everyone", "Write a message"]);
        await june.page.locator(tile(1)).focus();
        for (const [key, name] of [["ArrowRight", "LeaveThe others stay"], ["ArrowRight", "1 of 5 hearts"], ["ArrowLeft", "LeaveThe others stay"], ["ArrowUp", "LeaveThe others stay"],
            ["ArrowDown", "Back to the film"], ["ArrowRight", "Write a message"], ["ArrowUp", "LeaveThe others stay"]]) {
            await keys.press(key);
            assert.equal(await focused(june), name, "after " + key);
        }
        await Promise.all(Array.from({length: 5}, () => keys.press("ArrowRight")));
        assert.equal(await focused(june), "5 of 5 hearts", "quick presses all count");
        await keys.press("ArrowLeft");
        await keys.press("k");
        await keys.press("Home");
        await same("the film goes on behind the screen", june, kit);
        assert.equal(june.calls.filter(([method, route]) => method === "PUT" && route === "state").length <= 2, true, "only the jump and the credits were told");

        // Hearts: saved at once, seen by the others, and the last of many quick presses counts.
        const given = () => server.hearts.get("movie:101") ?? {}, chosen = who => who.page.locator('.movie-end-heart[aria-checked="true"]').evaluateAll(all => all.map(one => one.getAttribute("aria-label")).join());
        await keys.press("Space");
        await until("June's hearts are saved", () => given().june === 4);
        assert.equal(await chosen(june), "4 of 5 hearts");
        await kit.page.locator('.movie-end-faces > [aria-label="June, 4 of 5 hearts"]').waitFor();
        june.hearts.slow = 250;
        for (const number of [1, 5, 2]) await press(june, `.movie-end-heart:nth-child(${number})`);
        await until("the last press counts", () => given().june === 2);
        await wait(400);
        assert.deepEqual([await chosen(june), june.hearts.sent.map(([, , count]) => count)], ["2 of 5 hearts", [4, 1, 2]]);
        june.hearts.down = true;
        await press(june, ".movie-end-heart:nth-child(5)");
        await says(june, "The server did not respond. Try again.");
        assert.equal(await chosen(june), "2 of 5 hearts");
        Object.assign(june.hearts, {down: false, slow: 0});

        // Back to the film is June's own choice. A small button brings the screen back, and so does the end of the film.
        await keys.press("Escape");
        await layer(june).waitFor({state: "hidden"});
        assert.equal(await focused(june), "What next?");
        assert.ok(await layer(kit).isVisible() && await running(june, kit));
        await keys.press("Enter");
        await layer(june).waitFor();
        assert.ok(await here(june, tile(1)));
        await wait(650);
        await press(june, ".movie-end-back");
        assert.equal(await focused(june), "What next?");
        await jump(june, 5397);
        await until("the film is over", async () => (await june.film()).at === 5400);
        await layer(june).waitFor();
        assert.ok(await here(june, tile(1)), "after the end: " + await focused(june));

        // The chat has its place on this screen.
        await wait(650);
        await press(june, ".movie-end-foot .movie-watch-tool");
        await keys.type("That was good");
        await keys.press("Enter");
        await kit.page.locator(".movie-watch-bubble", {hasText: "That was good"}).waitFor();
        await until("June has the button again", async () => await focused(june) === "Write a message");
        assert.ok(await here(june, ".movie-end-foot"));

        // The others leave while June writes: nothing is left to write to, and the screen stays.
        await press(june, ".movie-end-foot .movie-watch-tool");
        await keys.type("Bye");
        for (const who of [kit, grandma]) {
            await press(who, tile(2));
            await until(who.person + " is out", async () => await who.page.locator(".movie-ui").count() === 0);
            assert.notEqual(await focused(who), "BODY");
        }
        await until("June is alone", async () => await textOf(june, tile(2)) === "Leave");
        assert.ok(await layer(june).isVisible() && await here(june, tile(1)), "alone: " + await focused(june));
        assert.deepEqual((await server.call("june", "GET", room + "/state")).room.members.map(member => member.profile_id), ["june"]);
        await press(june, tile(2));
        await june.page.locator('.movie-rating-family[aria-label="The family gave it 2 of 5 hearts"]').waitFor();
        assert.notEqual(await focused(june), "BODY");
    },

    /** A scene after the credits: the screen steps aside for it and comes back at the end. */
    async scene(server, open) {
        const {all: [june, kit]} = await start(server, async (...args) => {
            const who = await open(...args);
            await who.page.route("**/MediaSegments/**", route => route.fulfill({headers: {"Access-Control-Allow-Origin": "*"}, json: [{Type: "Outro", StartTicks: 5200e7, EndTicks: 5300e7}]}));
            return who;
        }, "a", ["kit"], pc);
        await credits("the credits", june, kit);
        await jump(june, 5298);
        await until("the scene begins", async () => await layer(june).isHidden() && await layer(kit).isHidden());
        assert.ok((await june.film()).at >= 5299.5 && await running(june, kit));
        assert.equal(await focused(june), "Pause");
        assert.equal(await june.page.locator(".movie-end-open").isVisible(), false);
        await jump(kit, 5398);
        await Promise.all([june, kit].map(who => layer(who).waitFor()));
        assert.ok((await june.film()).at >= 5399, "it waits for the end: " + (await june.film()).at);
        // Somebody goes back into the film: the screen closes for everyone.
        await wait(650);
        await server.call("kit", "PUT", (await server.call("kit", "GET", "rooms")).room.id + "/state", {revision: (await server.call("kit", "GET", "rooms")).room.revision, position: 3000, playing: true});
        await until("both are in the film again", async () => await layer(june).isHidden() && await layer(kit).isHidden());
        await same("they watch on", june, kit);
    },

    /** One person picks the next film in the library while the others wait. */
    async pick(server, open) {
        const {room, all: [june, kit]} = await start(server, open, "a", ["kit"], pc);
        await credits("the first film", june, kit);
        await press(june, tile(1));
        await bar(june).waitFor();
        assert.equal(await june.page.locator(".movie-ui").count(), 0);
        assert.equal(await textOf(june, ".movie-choosing > p"), "Choose for everyone");
        assert.notEqual(await focused(june), "BODY");
        assert.equal(await june.page.locator(".movie-film-detail:not([hidden])").count(), 0, "the library, not the page of the last film");
        await until("Kit sees who chooses", async () => await textOf(kit, tile(1)) === "Pick another filmChoosing now: June");
        await until("and hears it", async () => (await kit.page.locator('.movie-ui [role="status"]').allTextContents()).includes("Choosing now: June"));
        await server.call("kit", "POST", room + "/chat", {text: "Something funny please"});
        await until("the bar shows what Kit writes", async () => await textOf(june, ".movie-choosing > p") === "Kit: Something funny please");
        assert.equal(await bar(june).locator(".movie-watch-face").count(), 1);

        // A trailer runs by itself and leaves the others where they are.
        const trailer = {Id: id("a"), Name: "First Orbit", Type: "Trailer"};
        await june.page.evaluate(item => window.movies.restoreNavigation(JSON.stringify({player: item})), trailer);
        await until("the trailer runs", async () => (await june.film())?.at > .3);
        assert.equal(await bar(june).isVisible(), false, "no bar over the player");
        await jump(june, 5399);
        await until("it closes at its end", async () => await june.page.locator(".movie-ui").count() === 0);
        await bar(june).waitFor();
        assert.ok(await layer(kit).isVisible());

        // The way of a person: a card, the title page, Play.
        await june.page.locator(".movie-card", {hasText: "Second Orbit"}).first().click();
        await bar(june).waitFor();
        await june.page.locator(".movie-film-detail .movie-hero-play").click();
        await until("both watch the next film", async () => /Second/.test(await title(june) ?? "") && /Second/.test(await title(kit) ?? ""));
        await same("it runs for both", june, kit);
        assert.equal(await bar(june).isVisible(), false);
        await says(kit, "June chose Second Orbit.");
        assert.equal(await layer(kit).isVisible(), false);

        // June changes their mind and goes back to the others.
        await credits("the second film", june, kit);
        await press(june, tile(1));
        await bar(june).waitFor();
        await until("Kit sees it", async () => /Choosing now: June/.test(await textOf(kit, tile(1))));
        await bar(june).getByRole("button", {name: "Stop choosing"}).click();
        await layer(june).waitFor();
        assert.ok(await here(june, tile(1)), "back with the others: " + await focused(june));
        assert.equal(await bar(june).isVisible(), false);
        await until("Kit sees that nobody chooses", async () => await textOf(kit, tile(1)) === "Pick another filmIt starts for everyone");

        // Both choose; whoever plays first decides.
        await wait(650);
        await Promise.all([press(june, tile(1)), press(kit, tile(1))]);
        await Promise.all([bar(june).waitFor(), bar(kit).waitFor()]);
        await kit.play("a");
        await until("June follows", async () => /First/.test(await title(june) ?? ""));
        await same("both watch what Kit chose", june, kit);
        assert.equal(await bar(june).isVisible() || await bar(kit).isVisible(), false);
        await says(june, "Kit chose First Orbit.");

        // Everybody else leaves while June chooses.
        await credits("the first film again", june, kit);
        await press(june, tile(1));
        await bar(june).waitFor();
        await press(kit, tile(2));
        await june.page.getByText("The others have left.").waitFor();
        assert.equal(await bar(june).isVisible(), false);
        assert.equal((await server.call("june", "GET", "rooms")).room ?? null, null);
    },

    /** Leaving Movies while choosing leaves the others too. */
    async away(server, open) {
        const {all: [june, kit, grandma], room} = await start(server, open, "a", ["kit", "grandma"], pixel);
        await credits("on phones", june, kit, grandma);
        for (const who of [june, kit]) await fits(who);
        await press(june, tile(1));
        await bar(june).waitFor();
        await june.page.evaluate(() => window.movies.close());
        await until("June is out", async () => !(await server.call("kit", "GET", room + "/state")).room.members.some(member => member.profile_id === "june"));
        assert.equal(await textOf(kit, tile(1)), "Pick another filmIt starts for everyone");
        // Without a connection the screen stays and says so.
        kit.online(false);
        await says(kit, "No connection to the others. You are watching on your own for now.");
        assert.ok(await layer(kit).isVisible());
        kit.online(true);
        await until("Grandma is there again", async () => await kit.page.locator('.movie-end-faces > [data-state="lost"]').count() === 0);
    },

    /** iPhones: a video that nobody can rate, then a series with its next episodes and hearts for all of it. */
    async series(server, open) {
        const {all: [june, kit]} = await start(server, open, "d", ["kit"], iphone);
        await credits("a video without a number outside", june, kit);
        assert.equal(await june.page.locator(tile(3)).isVisible(), false, "nothing to rate");
        await fits(june);
        await press(june, tile(1));
        await bar(june).waitFor();
        await june.play("1");
        await until("a series", async () => /Pilot/.test(await title(kit) ?? ""));
        await same("the first episode", june, kit);
        await credits("the first episode", june, kit);
        await fits(june);
        assert.equal(await focused(june), "Next episodeS1:E2 Return");
        assert.equal(await june.page.locator(".movie-next-card:visible, .movie-segment-skip.is-visible:visible").count(), 0, "one way to go on");
        await press(kit, ".movie-end-heart:nth-child(5)");
        await until("Kit's hearts belong to the series", () => server.hearts.get("tv:103")?.kit === 5);
        await Promise.all([press(june, tile(1)), press(kit, tile(1))]);
        await until("both go on", async () => /Return/.test(await title(june) ?? "") && /Return/.test(await title(kit) ?? ""));
        await same("the second episode", june, kit);
        await credits("the second episode", june, kit);
        assert.equal(await kit.page.locator(".movie-end-heart.is-given").count(), 5, "the hearts are still there");
        await press(kit, tile(1));
        await until("the last episode", async () => /Farewell/.test(await title(june) ?? "") && /Farewell/.test(await title(kit) ?? ""));
        await same("the last episode runs", june, kit);
        await credits("the last episode", june, kit);
        assert.equal(await focused(june), "Pick something elseIt starts for everyone");
    },

    /** Fingers: a press meant for the film, a double tap, the Back of a phone, and a break in the credits. */
    async phone(server, open) {
        const {room, all: [june, kit]} = await start(server, open, "a", ["kit"], pixel), page = june.page;
        await page.evaluate(() => {
            const layer = document.querySelector(".movie-watch-end");
            new MutationObserver(() => { if (!layer.hidden) for (const node of layer.querySelectorAll(".movie-end-tile")) node.click(); }).observe(layer, {attributes: true, attributeFilter: ["hidden"]});
        });
        await credits("a press in the first moment", june, kit);
        const box = await page.locator(".movie-end-back").boundingBox();
        for (let count = 0; count < 2; count++) await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
        await layer(june).waitFor({state: "hidden"});
        await same("the double tap leaves the film alone", june, kit);
        await wait(600);
        const again = await page.locator(".movie-end-open").boundingBox();
        await page.touchscreen.tap(again.x + again.width / 2, again.y + again.height / 2);
        await layer(june).waitFor();
        await page.evaluate(() => window.movies.stepBack());
        await layer(june).waitFor({state: "hidden"});
        assert.equal(await page.locator(".movie-ui").count(), 1, "Back goes to the film first");
        await wait(650);
        await press(june, ".movie-end-open");
        await layer(june).waitFor();

        await server.call("kit", "POST", room + "/break");
        await page.locator(".movie-watch-break").waitFor();
        assert.ok(await layer(june).isHidden() && await here(june, ".movie-watch-break"), "the break takes the screen: " + await focused(june));
        await server.call("kit", "POST", room + "/break");
        await layer(june).waitFor();
        assert.ok(await here(june, tile(1)), "after the break: " + await focused(june));
        await wait(650);
        await page.evaluate(() => window.movies.stepBack());
        await layer(june).waitFor({state: "hidden"});
        await page.evaluate(() => window.movies.stepBack());
        await until("Back leaves the film", async () => await page.locator(".movie-ui").count() === 0);
        assert.notEqual(await focused(june), "BODY");
        await until("Kit is alone", async () => (await server.call("kit", "GET", room + "/state")).room.members.length === 1);
    }
};

void runGroups(groups, {series: webkit});

// Watching together (30 Dec 2026): several people with the real film screen, the server's own rooms (watch_together.py) and films
// that load at different speeds. movies_watch_end.cjs has the screen after the film.
const assert = require("node:assert/strict");
const { webkit } = require("./movies_fixture.cjs");
const { apart, id, until } = require("./movies_watch_fixture.cjs");
const { escape, focused, iphone, pc, pixel, press, pulls, roomOf, runGroups, running, same, says, start, still, wait } = require("./movies_watch_steps.cjs");

const groups = {
    /** Pausing, playing, jumping and slow devices. */
    async together(server, open) {
        const june = await open("june", pc);
        await june.play("a");
        await until("June's film runs", async () => (await june.film())?.at > .5);
        await june.page.evaluate(() => {
            window.pauses = 0;
            document.querySelector("video").addEventListener("pause", () => window.pauses++);
        });
        await june.page.getByRole("button", {name: "Watch together", exact: true}).click();
        await june.page.getByRole("button", {name: "Invite Kit"}).click();
        await june.page.getByRole("button", {name: "Kit is invited"}).waitFor();
        const room = await roomOf(server, "kit"), kit = await open("kit", pixel);
        await kit.page.evaluate(() => { window.film.open = 900; });
        await kit.join(room);
        await same("Kit comes in", june, kit);
        assert.equal(await june.page.evaluate(() => window.pauses), 0, "nobody waits for a person who comes in");
        await says(june, "Kit is watching with you.");
        await june.page.keyboard.press("Escape");

        await press(kit, ".movie-ui-play");
        await until("both stop", () => still(june, kit));
        await says(june, "Kit paused.");
        await until("at one moment", async () => await apart(june, kit) < .12);
        await press(june, ".movie-ui-play");
        assert.ok(await until("June's film starts at once", () => running(june), 400));
        await same("both go on", june, kit);

        // Kit's device needs longer for a new moment. Nobody starts before it is there.
        await kit.page.evaluate(() => { window.film.seek = 1600; });
        await june.page.evaluate(() => { document.querySelector("video").currentTime = 1800; });
        await says(kit, "June went to 30:00.");
        await until("June waits for Kit", async () => await still(june) && await june.page.locator(".movie-watch-waiting").textContent() === "Waiting for Kit");
        assert.ok(await june.page.locator(".movie-ui-spinner").isVisible());
        await same("both start at the new moment", june, kit);
        assert.ok((await june.film()).at < 1804 && await june.page.locator(".movie-ui-spinner").isHidden());
        await kit.page.evaluate(() => { window.film.seek = 60; });

        // Kit's connection is too slow for a while: June waits, then both go on.
        await kit.page.evaluate(() => window.film.stall(true));
        await until("June waits for the slow film", () => still(june));
        await kit.page.evaluate(() => window.film.stall(false));
        await same("both go on after the stall", june, kit);

        // Both press at the same moment: they end up in the same state.
        await Promise.all([june.page.evaluate(() => { document.querySelector("video").currentTime = 600; }), press(kit, ".movie-ui-play")]);
        await wait(2500);
        const [one, two] = [await june.film(), await kit.film()];
        assert.ok(one.paused === two.paused && await apart(june, kit) < .3, `pressed at once: ${JSON.stringify([one, two])}`);
        if (one.paused) await press(june, ".movie-ui-play");
        await same("they go on", june, kit);

        // Quick presses: the last one counts for everybody.
        for (let count = 0; count < 5; count++) await press(june, ".movie-ui-play");
        await until("the last press counts", () => still(june, kit));
        await wait(900);
        assert.ok(await still(june, kit));
        await press(kit, ".movie-ui-play");
        await same("Kit starts it again", june, kit);

        // Ten seconds forward with the keyboard, twice, is one jump.
        const before = (await june.film()).at;
        await june.page.keyboard.press("ArrowRight");
        await june.page.keyboard.press("ArrowRight");
        await same("the jump forward", june, kit);
        const jumped = (await kit.film()).at - before;
        assert.ok(jumped > 18 && jumped < 26, `Kit jumped ${jumped}`);
        await kit.page.evaluate(() => { document.querySelector("video").playbackRate = 1; });
    },

    /** The break: anybody, everybody, and what the buttons do meanwhile. */
    async rest(server, open) {
        const {room, all: [june, kit]} = await start(server, open, "a", ["kit"], pc);
        const card = who => who.page.locator(".movie-watch-break");
        await june.page.locator(".movie-ui-play").focus();
        await kit.page.getByRole("button", {name: "Take a break"}).focus();
        await kit.page.keyboard.press("Enter");
        await Promise.all([card(june).waitFor(), card(kit).waitFor()]);
        await until("everything stands still", () => still(june, kit));
        assert.equal(await focused(kit), "I'm back", "the card takes the focus of the button that opened it");
        assert.match(await focused(june), /^(Play|Pause)/, "June's focus stays where it is");
        const states = who => who.page.locator(".movie-watch-circle > li").evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label")));
        assert.deepEqual(await states(june), ["June is ready", "Kit is on a break"]);
        await june.page.locator(".movie-ui-play").press("Enter");
        await says(june, "It goes on when everyone is ready.");
        assert.ok(await still(june, kit), "play starts nothing during a break");
        await june.page.getByRole("button", {name: "I need a break too"}).click();
        await until("both are away", async () => (await states(kit)).every(state => state.endsWith("is on a break")));
        await kit.page.keyboard.press("Space");
        await until("Kit is back", async () => (await states(june)).includes("Kit is ready"));
        assert.equal(await focused(kit), "I need a break too");
        await wait(700);
        assert.ok(await still(june, kit), "June is still away");
        const film = kit.page.locator(".movie-ui-play");
        await film.focus();
        await june.page.getByRole("button", {name: "I'm back"}).click();
        await same("both go on after the break", june, kit);
        assert.ok(await card(kit).isHidden() && await card(june).isHidden());
        assert.match(await focused(kit), /^(Play|Pause)/);
        assert.match(await focused(june), /^(Play|Pause)/, "the button left with the card; play takes its focus");
        // Whoever leaves during a break is not waited for.
        await press(kit, '[aria-label="Take a break"]');
        await card(june).waitFor();
        await press(kit, ".movie-watch-crowd");
        await kit.page.getByRole("button", {name: "Stop watching together"}).click();
        await until("June goes on alone", async () => await running(june) && await card(june).isHidden());
        await says(june, "Kit left.");
        assert.equal(await kit.page.locator(".movie-watch-pill").isVisible(), false);
        assert.ok((await kit.film()).paused, "a person on a break finds the film where it stopped");
        // June closes the film: the room is gone, and a late guest hears about it.
        await june.page.evaluate(() => document.querySelector(".movie-ui-back").click());
        await until("the room is over", async () => (await server.call("june", "GET", "rooms")).room === null);
        await kit.page.evaluate(() => document.querySelector(".movie-ui-back").click());
        await kit.page.locator(".movie-ui").waitFor({state: "detached"});
        await kit.join(room);
        await kit.page.getByText("This invitation has ended. Ask for a new one.").waitFor();
        assert.notEqual(await focused(kit), "BODY");
    },

    /** Everyone goes on to the next title, whoever starts it. */
    async titles(server, open) {
        const {room, all: [june, kit, grandma]} = await start(server, open, "1", ["kit", "grandma"], pixel);
        const title = async who => (await who.film())?.title;
        // A phone has no room for the button that skips the intro while somebody writes or takes a break.
        const skip = kit.page.locator(".movie-segment-skip"), write = kit.page.locator(".movie-watch-tool[aria-expanded]");
        await june.page.evaluate(() => { document.querySelector("video").currentTime = 62; });
        await same("the intro", june, kit);
        await skip.waitFor();
        await write.evaluate(button => button.click());
        await skip.waitFor({state: "hidden"});
        // A message that is longer than the free place ends with dots after a whole line, and is read out in full.
        const narrow = await kit.page.addStyleTag({content: ".movie-watch-bubble { width: 9rem; }"});
        const long = "This one is a long message. ".repeat(10).trim(), words = kit.page.locator(".movie-watch-bubble p > span").last();
        await server.call("grandma", "POST", room + "/chat", {text: long});
        await until("Kit has the message", async () => (await kit.page.locator(".movie-watch-bubble").last().textContent()).endsWith(long));
        const cut = await until("it is shorter", () => words.evaluate(node => node.scrollHeight > node.clientHeight + 4 &&
            {lines: node.clientHeight / parseFloat(getComputedStyle(node).lineHeight), top: node.parentElement.getBoundingClientRect().top}));
        assert.ok(Math.abs(cut.lines - Math.round(cut.lines)) < .06 && cut.top >= 0, "whole lines: " + JSON.stringify(cut));
        await narrow.evaluate(node => node.remove());
        await until("all of it where there is room", () => words.evaluate(node => node.scrollHeight <= node.clientHeight + 1));
        await write.evaluate(button => button.click());
        await skip.waitFor();
        await server.call("grandma", "POST", room + "/break");
        await skip.waitFor({state: "hidden"});
        await server.call("grandma", "POST", room + "/break");
        await same("after the break", june, kit);
        // Grandma's library cannot open the next episode: she is told and stays with this one.
        await grandma.page.route("**/Items/" + id("2") + "*", route => route.fulfill({status: 404, headers: {"Access-Control-Allow-Origin": "*"}}));
        await press(june, '.movie-ui [aria-label^="Next episode: "]');
        await until("Kit follows", async () => /Return/.test(await title(kit) ?? "") && /Return/.test(await title(june)));
        await says(kit, "June chose Night Signal S1:E2.");
        await says(grandma, "Night Signal S1:E2 could not be opened here. You are watching on your own now.");
        await until("Grandma's episode goes on", () => running(grandma));
        assert.match(await title(grandma), /Pilot/);
        await same("the next episode starts for both", june, kit);
        const changes = who => who.calls.filter(([method, route]) => method === "PUT" && route === "media").length;
        assert.deepEqual([changes(june), changes(kit)], [1, 0], "only the person who chose tells the room");
        // At the end nothing goes on by itself while others watch: somebody presses the next episode (movies_watch_end.cjs has the rest).
        await june.page.evaluate(() => { document.querySelector("video").currentTime = 5396; });
        await until("the episode is over", async () => (await kit.film())?.at === 5400);
        await wait(700);
        assert.match(await title(kit), /Return/);
        await press(kit, ".movie-end-tile:first-child");
        await until("the last episode plays for both", async () => /Farewell/.test(await title(june) ?? "") && /Farewell/.test(await title(kit) ?? ""), 15000);
        await same("both watch the last episode", june, kit);
        await pulls(june, ".movie-watch-crowd", ".movie-watch-sheet");
        await pulls(june, 'button[aria-label="Audio & Subtitles"]', ".movie-sheet-tracks:not(.movie-watch-sheet, .movie-sheet-style)");
    },

    /** The connection drops and comes back; a phone sleeps in between. */
    async connection(server, open) {
        const {all: [june, kit]} = await start(server, open, "a", ["kit"], iphone);
        kit.online(false);
        await until("Kit hears about it", async () => (await kit.page.locator(".movie-ui-line").allTextContents()).includes("No connection to the others. You are watching on your own for now."), 14000);
        assert.ok(await running(kit));
        await says(june, "Kit lost the connection.");
        assert.ok(await running(june), "June does not wait");
        // What Kit presses meanwhile stays here, without a message for each press.
        await kit.page.evaluate(() => { document.querySelector("video").currentTime = 900; });
        await press(kit, ".movie-ui-play");
        await wait(600);
        assert.ok(await still(kit) && await running(june));
        assert.equal(kit.calls.filter(([method]) => method === "PUT").length, 0);
        kit.online(true);
        await says(kit, "The connection is back.");
        await same("Kit is with June again", june, kit);
        assert.ok((await june.film()).at < 60, "June's film never moved");
        await pulls(kit, ".movie-watch-crowd", ".movie-watch-sheet");

        // A locked phone pauses the film. The others go on, and it asks nothing until it is open again.
        const hide = hidden => kit.page.evaluate(hidden => {
            Object.defineProperty(document, "hidden", {configurable: true, get: () => hidden});
            if (hidden) document.querySelector("video").pause();
            document.dispatchEvent(new Event("visibilitychange"));
        }, hidden);
        await hide(true);
        await wait(500);
        const asked = kit.calls.length;
        await wait(2500);
        assert.ok(kit.calls.length - asked <= 1, `a locked phone asked ${kit.calls.length - asked} times`);
        assert.ok(await running(june), "the others go on");
        await hide(false);
        await press(kit, ".movie-ui-play");
        await same("the phone catches up", june, kit);
    },

    /** Keyboard, focus, the chat and the names of everything, on Mac Safari's engine. */
    async controls(server, open) {
        const {room, all: [june, kit]} = await start(server, open, "1", ["kit"], pc);
        const page = june.page;
        const crowd = page.getByRole("button", {name: "Watching with you: Kit. Invite someone"});
        await crowd.focus();
        await page.keyboard.press("Enter");
        const sheet = page.getByRole("dialog", {name: "Watch together"});
        await sheet.waitFor();
        assert.equal(await crowd.getAttribute("aria-expanded"), "true");
        const invite = page.getByRole("button", {name: "Invite Grandma"});
        assert.equal(await invite.evaluate(node => document.getElementById(node.getAttribute("aria-describedby")).textContent), "In the app now");
        await invite.focus();
        await page.keyboard.press("Space");
        await until("invited", async () => await focused(june) === "Grandma is invited");
        assert.ok(await running(june, kit), "Space on a row pauses nothing");
        await server.call("grandma", "POST", room + "/join");
        await until("the row is no button any more", async () => await focused(june) === "Close watch together");
        await escape(june, sheet);
        await until("back on the faces", async () => await focused(june) === "Watching with you: Kit and Grandma. Invite someone");

        await page.keyboard.press("Tab");
        assert.equal(await focused(june), "Take a break");
        await page.keyboard.press("Tab");
        assert.equal(await focused(june), "Write a message");
        await page.keyboard.press("Enter");
        const field = page.getByRole("textbox", {name: "Message to everyone"});
        assert.ok(await field.evaluate(node => node === document.activeElement));
        // Letters that steer the player elsewhere are only letters here.
        await page.keyboard.type("k f m c Popcorn?");
        assert.ok(await running(june) && !await page.evaluate(() => document.querySelector("video").muted));
        await page.keyboard.press("Enter");
        await kit.page.locator(".movie-watch-bubble").filter({hasText: "June: k f m c Popcorn?"}).waitFor();
        await until("the field has closed", async () => await focused(june) === "Write a message");
        await page.locator(".movie-watch-bubble").waitFor();
        await page.keyboard.press("Space");
        await page.keyboard.type("half a sen");
        await escape(june, field);
        assert.equal(await page.locator(".movie-ui").count(), 1, "Escape closes the field and leaves the film alone");
        await page.keyboard.press("Enter");
        assert.equal(await field.inputValue(), "half a sen", "the words stay");
        await field.fill("");
        await page.keyboard.press("Enter");
        assert.ok(await field.isHidden(), "an empty message closes the field");
        // The controls hide, and the field stays while somebody writes.
        await page.keyboard.press("Enter");
        await page.keyboard.type("x");
        await page.evaluate(() => document.querySelector(".movie-ui").classList.add("movie-idle"));
        assert.ok(await field.isVisible() && await field.evaluate(node => getComputedStyle(node).pointerEvents) === "auto");
        // Android Back closes the field first.
        await page.evaluate(() => window.movies.stepBack());
        await until("Back closes the field", () => field.isHidden());
        assert.equal(await page.locator(".movie-ui").count(), 1);
        await server.call("kit", "POST", room + "/break");
        await page.locator(".movie-watch-break").waitFor();
        const names = await page.evaluate(() => [...document.querySelectorAll(".movie-ui button")].filter(node => node.getClientRects().length)
            .map(node => node.getAttribute("aria-label") || node.textContent.trim()));
        assert.equal(new Set(names).size, names.length, "two buttons share a name: " + names);
        assert.ok(!names.includes(""), "every button has a name");
        assert.equal(await page.evaluate(() => document.activeElement === document.body), false);
    }
};

void runGroups(groups, {controls: webkit, connection: webkit});

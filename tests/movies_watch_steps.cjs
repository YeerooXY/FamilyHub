// Steps that the tests for watching together share, and the runner that starts their groups side by side.
// GROUP=<name>,<name> runs only these; SHOTS=<folder> keeps a picture of a failure.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium, devices } = require("./movies_fixture.cjs");
const { apart, until, viewer, watchServer } = require("./movies_watch_fixture.cjs");

const plain = ({defaultBrowserType, ...options}) => options;
const pc = {viewport: {width: 1280, height: 720}}, pixel = plain(devices["Pixel 7"]), iphone = plain(devices["iPhone 13"]);
const wait = time => new Promise(done => setTimeout(done, time));
const press = (who, selector) => who.page.locator(selector).evaluate(button => button.click());
const says = (who, text) => until(`${who.person} reads "${text}"`, async () => (await who.page.locator(".movie-ui-line").allTextContents()).includes(text));
/** Safari leaves the full screen with the first Escape and hands the second one to the player. */
async function escape(who, layer) {
    await who.page.keyboard.press("Escape");
    await wait(150);
    if (await layer.isVisible()) await who.page.keyboard.press("Escape");
    await layer.waitFor({state: "hidden"});
}
/** A finger pulls the open sheet down: 40 px and it springs back, 120 px and it closes. */
async function pulls(who, opener, sheet) {
    await press(who, opener);
    const node = who.page.locator(sheet), box = await node.boundingBox(), x = box.x + 60, y = box.y + 30;
    const touch = !who.page.context().browser().browserType().name().includes("webkit") && await who.page.context().newCDPSession(who.page);
    for (const far of [40, 120]) {
        for (const [type, down] of [["touchStart", 0], ["touchMove", far / 2], ["touchMove", far], ["touchEnd", far]]) {
            if (touch) await touch.send("Input.dispatchTouchEvent", {type, touchPoints: type === "touchEnd" ? [] : [{x, y: y + down}]});
            else await node.evaluate((node, {type, clientY}) => node.querySelector("h3").dispatchEvent(Object.assign(new Event(type, {bubbles: true, cancelable: true}),
                {touches: type === "touchend" ? [] : [{clientY}]})), {type: type.toLowerCase(), clientY: y + down});
            if (down === far && type === "touchMove") assert.match(await node.evaluate(node => node.style.translate), new RegExp(`${far}px`));
        }
        assert.equal(await node.isVisible(), far < 70, `${sheet} after ${far} px`);
        assert.equal(await node.evaluate(node => node.style.translate), "");
    }
    assert.equal(await who.page.evaluate(opener => document.activeElement === document.querySelector(opener), opener), true, `${sheet} gives the focus back`);
}
const focused = who => who.page.evaluate(() => {
    const node = document.activeElement;
    return node === document.body ? "BODY" : node.getAttribute("aria-label") || node.textContent.trim() || node.tagName;
});
const running = async (...people) => (await Promise.all(people.map(who => who.film()))).every(film => film && !film.paused);
const still = async (...people) => (await Promise.all(people.map(who => who.film()))).every(film => film?.paused);
/** Both films run at the same moment, and stay there. */
async function same(what, one, two, limit = .3) {
    await until(what, async () => await running(one, two) && await apart(one, two) < limit);
    await wait(700);
    assert.ok(await apart(one, two) < limit && await running(one, two), `${what}: ${await apart(one, two)}`);
}
async function roomOf(server, person) {
    return (await until(person + " is invited", async () => (await server.call(person, "GET", "invites")).requests[0])).room_id;
}
/** June plays a title and invites; the others come in. */
async function start(server, open, title, guests, options) {
    const june = await open("june", options);
    await june.play(title);
    await until("June's film runs", async () => (await june.film())?.at > .2);
    let room;
    const all = [june];
    for (const guest of guests) {
        await press(june, room ? ".movie-watch-crowd" : ".movie-watch-open");
        await press(june, `[data-invite="${guest}"]`);
        room = await roomOf(server, guest);
        await press(june, ".movie-watch-sheet .movie-sheet-close");
        const who = await open(guest, options);
        await who.join(room);
        await same(guest + " comes in", june, who);
        all.push(who);
    }
    return {room, all};
}

/** Every group gets its own server and browser; engines names the ones that do not run in Chromium. */
async function runGroups(groups, engines = {}) {
    const chosen = Object.entries(groups).filter(([name]) => !process.env.GROUP || process.env.GROUP.split(",").includes(name));
    const results = await Promise.all(chosen.map(async ([name, run]) => {
        const server = await watchServer(), browser = await (engines[name] ?? chromium).launch({headless: true}), people = [];
        const open = async (person, options) => {
            const who = await viewer(browser, server, person, options);
            who.page.setDefaultTimeout(8000);
            people.push(who);
            return who;
        };
        try {
            await run(server, open);
            for (const who of people) assert.deepEqual(who.errors, [], `${name}: errors of ${who.person}`);
            console.log("ok", name);
            return true;
        } catch (error) {
            console.error("FAILED", name, error.stack.split("\n").slice(0, 6).join("\n"), JSON.stringify(await Promise.all(people.map(who => who.film().catch(() => null)))), people.map(who => who.errors));
            if (process.env.SHOTS) for (const who of people) await who.page.screenshot({path: path.join(process.env.SHOTS, `failed-${name}-${who.person}.png`)}).catch(() => {});
            return false;
        } finally {
            await browser.close();
            server.stop();
        }
    }));
    if (results.includes(false)) process.exitCode = 1;
}

module.exports = {escape, focused, iphone, pc, pixel, press, pulls, roomOf, runGroups, running, same, says, start, still, wait};

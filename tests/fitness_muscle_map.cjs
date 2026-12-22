// The Fitness Muscle map: both sides and both colourings, the muscle sheet by touch, mouse and keyboard, adding exercises to the
// plan, a strength test, and the muscles in an exercise card. Screenshots go to docs/verification/fitness-muscle-map.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage, touchDismiss} = require('./music_popup_unification.cjs');
const output = process.env.FITNESS_CAPTURE || path.join(root, 'docs/verification/fitness-muscle-map');

// Phones at 760 px: the height left on a 6.4 inch phone under its status and navigation bars.
const profiles = [
    ['windows-1280', chromium, {viewport: {width: 1280, height: 900}}],
    ['mac-webkit-850', webkit, {...devices['Desktop Safari'], viewport: {width: 850, height: 900}}],
    ['android-chrome-390', chromium, {...devices['Pixel 7'], viewport: {width: 390, height: 760}}],
    ['iphone-webkit-390', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 760}}]
];
// Days ago, exercise, kg, reps. Chest strong, lats weak, hamstrings stale, side delts trained but untested, calves never trained.
const lifts = [[1, 'Bench press', 70, 5], [2, 'Barbell squat', 80, 5], [3, 'Barbell row', 20, 5], [5, 'Overhead press', 35, 5],
    [5, 'Dumbbell curl', 8, 10], [14, 'Romanian deadlift', 60, 5]];
// With these, more than 60 percent of the body has a score.
const more = [[2, 'Barbell shrug', 60, 8], [2, 'Standing calf raise machine', 70, 8], [3, 'Cable crunch', 30, 8], [3, 'Dumbbell side bend', 20, 8], [3, 'Hip abduction machine', 50, 8]];

const pad = value => String(value).padStart(2, '0');
async function post(page, route, data) {
    const reply = await page.request.post(origin + '/fixture/fitness/' + route, data === undefined ? {} : {data: JSON.stringify(data), headers: {'content-type': 'application/json'}});
    assert.ok(reply.ok(), route + ' seeds the fixture');
}
async function seedLifts(page, list, from) {
    for (const [at, [days, exercise, kg, reps]] of list.entries())
        await post(page, 'entry/' + (from + at).toString(16).padStart(32, '0'), {kind: 'lift', at: Math.floor(Date.now() / 1000) - days * 86400,
            data: {exercise, sets: [{kg, reps, rir: 0, warmup: false}]}});
}
async function seed(page) {
    await post(page, 'reset');
    await post(page, 'seed/new');
    await seedLifts(page, lifts, 1);
    // This week's plan has a workout with room on every day, so the result does not depend on the weekday.
    const monday = new Date(); monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
    const items = ['bench-press', 'squat'].map(exercise => ({exercise, sets: 3, reps: 10, kg: 40, rest_s: 90}));
    await post(page, 'entry/' + 'c'.repeat(32), {kind: 'plan', at: Math.floor(Date.now() / 1000), data: {
        week: `${monday.getFullYear()}-${pad(monday.getMonth() + 1)}-${pad(monday.getDate())}`,
        days: [0, 1, 2, 3, 4, 5, 6].map(day => ({day, type: 'hypertrophy', items}))}});
}
// The exercises of every planned day, as the server has them.
const planned = async page => (await (await page.request.get(origin + '/fixture/cardio/entries/plan')).json())[0].data.days.map(day => day.items.map(item => item.exercise));

const expectFocus = async (page, id, label) => {
    await page.waitForFunction(expected => document.activeElement?.id === expected, id, {timeout: 4000}).catch(() => {});
    assert.equal(await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName), id, label);
};
const expectAttribute = async (page, selector, name, value, label) => {
    await page.waitForFunction(([selector, name, value]) => document.querySelector(selector)?.getAttribute(name) === value, [selector, name, value], {timeout: 4000}).catch(() => {});
    assert.equal(await page.locator(selector).first().getAttribute(name), value, label);
};
const fitsWidth = page => page.evaluate(() => [document.documentElement, document.querySelector('main'), document.querySelector('.fit-page')].every(el => el.scrollWidth <= el.clientWidth));
async function shoot(page, name, label) {
    fs.mkdirSync(output, {recursive: true});
    await page.waitForTimeout(450);
    await page.screenshot({path: path.join(output, `${name}-${label}.png`)});
}
const fill = (page, muscle) => page.locator(`.fit-fig-muscle[data-muscle="${muscle}"]`).getAttribute('data-fill');

// Each muscle has a button on it that lets taps through, so its middle is a point on the drawing.
async function spot(page, muscle) {
    const button = page.locator('#fit-mm-' + muscle);
    await button.evaluate(el => el.scrollIntoView({block: 'center'}));
    const box = await button.boundingBox();
    return [box.x + box.width / 2, box.y + box.height / 2];
}

async function run(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const phone = options.viewport.width < 500;
        const sheet = page.locator('#fit-mm-sheet');
        const tap = async muscle => {
            const [x, y] = await spot(page, muscle);
            await (phone ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
            await sheet.waitFor();
            await expectFocus(page, 'fit-mm-sheet-title', `${name} ${muscle} opens its sheet with focus on the name`);
        };
        const closed = async (opener, how) => {
            await sheet.waitFor({state: 'hidden'});
            await expectFocus(page, opener, `${name} ${how} returns to ${opener}`);
        };

        await seed(page);
        await page.goto(origin + '/outage/fitness');
        const tile = page.locator('#fit-tile-muscles');
        await tile.waitFor({timeout: 15000});
        assert.match(await tile.innerText(), /\d+% of your body tested/, name + ' home says how much is tested');
        const home = await page.evaluate(() => {
            const box = selector => document.querySelector(selector).getBoundingClientRect();
            return {scrolls: [document.scrollingElement, ...['.workspace', 'main', '.fit-page'].map(selector => document.querySelector(selector))].map(el => el.scrollHeight - el.clientHeight),
                bottom: box('.fit-shortcuts').bottom, height: innerHeight, cut: box('.fit-today').top - box('.fit-today-label').top};
        });
        assert.ok(home.scrolls.every(extra => extra <= 1) && home.bottom <= home.height, name + ' home fits without scrolling ' + JSON.stringify(home));
        assert.ok(home.cut <= 0, name + ' today’s card shows all its text ' + JSON.stringify(home));
        await shoot(page, name, '01-home');

        // The map opens on strength, front view.
        await tile.click();
        await expectFocus(page, 'fit-screen-title', name + ' focus on the map title');
        assert.match(await page.locator('#fit-mm-rank').innerText(), /% of your body tested[\s\S]*Test another \d+%/, name + ' shows what is left to test');
        const tier = async muscle => Number((await fill(page, muscle)).replace('tier-', ''));
        const chest = await tier('chest-mid');
        assert.ok(chest >= 5, name + ' a strong chest has a high tier, got ' + chest);
        assert.ok(await tier('lats') <= 2, name + ' weak lats have a low tier');
        assert.equal(await fill(page, 'delt-side'), 'none', name + ' side delts are untested');
        assert.equal(await page.locator('.fit-mm-legend li').count(), 10, name + ' nine tiers and Not tested are named');
        assert.equal(await fitsWidth(page), true, name + ' the map fits the width');
        await shoot(page, name, '02-strength-front');

        // Every muscle of a side takes a tap at its own middle; both sides together show all 25.
        const seen = new Set();
        for (const side of ['front', 'back']) {
            await page.locator('#fit-mm-' + side).click();
            await expectAttribute(page, '.fit-mm .fit-fig', 'data-side', side, `${name} shows the ${side}`);
            await page.waitForTimeout(350);
            for (const id of await page.locator('.fit-mm .fit-fig-muscle').evaluateAll(list => list.map(el => el.dataset.muscle))) {
                const [x, y] = await spot(page, id);
                const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('[data-muscle]')?.dataset.muscle, [x, y]);
                assert.equal(hit, id, `${name} ${side} ${id} takes the tap`);
                seen.add(id);
            }
        }
        assert.equal(seen.size, 25, name + ' all 25 muscles are on the body');
        await page.locator('#fit-screen-title').evaluate(el => document.querySelector('.fit-mm-rank').scrollIntoView({block: 'center'}));
        await shoot(page, name, '03-strength-back');

        // Last trained: one colour each for fresh, a few days, stale and never.
        await page.locator('#fit-mm-trained').click();
        await expectAttribute(page, '#fit-mm-trained', 'aria-pressed', 'true', name + ' Last trained is on');
        await expectAttribute(page, '.fit-fig-muscle[data-muscle="hamstrings"]', 'data-fill', 'stale', name + ' hamstrings are stale');
        assert.equal(await fill(page, 'glute-max'), 'fresh', name + ' glutes are fresh');
        assert.equal(await fill(page, 'calves'), 'never', name + ' calves were never trained');
        await shoot(page, name, '04-trained-back');
        await page.locator('#fit-mm-front').click();
        await expectAttribute(page, '.fit-fig-muscle[data-muscle="delt-side"]', 'data-fill', 'recent', name + ' side delts were trained days ago');
        await shoot(page, name, '05-trained-front');
        await page.locator('#fit-mm-strength').click();
        await expectAttribute(page, '#fit-mm-strength', 'aria-pressed', 'true', name + ' Strength is on again');

        // The sheet closes by swipe, the named button and Escape, and focus goes back to the muscle.
        await tap('chest-mid');
        assert.match(await sheet.innerText(), /of 100 points/, name + ' a scored muscle shows its score');
        assert.equal(await page.locator('#fit-mm-test').count(), 0, name + ' a scored muscle has no test');
        // Measure once the slide-in animation has finished.
        await sheet.evaluate(el => Promise.all(el.getAnimations({subtree: true}).map(a => a.finished.catch(() => {}))));
        const box = await sheet.boundingBox();
        assert.ok(box.y >= 0 && box.y + box.height <= options.viewport.height + 1 && box.x >= 0 && box.x + box.width <= options.viewport.width + 1, name + ' the sheet is inside the window ' + JSON.stringify(box));
        assert.ok(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth), name + ' the sheet fits its width');
        await shoot(page, name, '06-sheet-scored');
        if (phone) await touchDismiss(page, engine, sheet.locator('.dialog-heading')); else await page.keyboard.press('Escape');
        await closed('fit-mm-chest-mid', phone ? 'a downward swipe' : 'Escape');
        await page.locator('#fit-mm-biceps').press('Enter');
        await expectFocus(page, 'fit-mm-sheet-title', name + ' Enter opens the sheet');
        assert.equal(await page.locator('#fit-mm-sheet-close').getAttribute('aria-label'), 'Close Biceps', name + ' the close button is named');
        await page.locator('#fit-mm-sheet-close').click();
        await closed('fit-mm-biceps', 'the close button');
        await page.locator('#fit-mm-biceps').press('Space');
        await sheet.waitFor();
        await page.keyboard.press('Escape');
        await closed('fit-mm-biceps', 'Escape after Space');

        // Adding an exercise saves it to this week's plan; a failed save takes it back and says so.
        await page.locator('#fit-mm-back').click();
        await expectAttribute(page, '.fit-mm .fit-fig', 'data-side', 'back', name + ' shows the back');
        await tap('lats');
        assert.match(await sheet.innerText(), /Behind middle chest/, name + ' the sheet says why the lats are flagged');
        const add = sheet.locator('[id^="fit-mm-add-"]').first();
        const addId = await add.getAttribute('id'), exercise = addId.replace('fit-mm-add-', '');
        await post(page, 'api/fail');
        await add.press('Enter');
        await sheet.locator('.fit-mm-error:not([hidden])').waitFor({timeout: 12000});
        assert.equal(await add.getAttribute('aria-pressed'), 'false', name + ' a failed save adds nothing');
        await expectFocus(page, addId, name + ' focus stays on Add after a failure');
        await post(page, 'api/ok');
        // By pointer, because Safari does not focus a clicked button by itself.
        await add.click();
        await expectAttribute(page, '#' + addId, 'aria-pressed', 'true', name + ' the exercise is added');
        await expectFocus(page, addId, name + ' a click leaves focus on Add');
        await expectAttribute(page, '#' + addId, 'aria-disabled', null, name + ' Add is available again after the save');
        assert.ok((await planned(page)).flat().includes(exercise), name + ' the added exercise is in the saved plan');
        assert.match(await sheet.innerText(), /In today’s workout/, name + ' the sheet names the day');
        await shoot(page, name, '07-sheet-added');
        await add.press('Enter');
        await expectAttribute(page, '#' + addId, 'aria-pressed', 'false', name + ' a second press removes it');
        assert.ok(!(await planned(page)).flat().includes(exercise), name + ' the removed exercise left the plan');
        await page.keyboard.press('Escape');
        await closed('fit-mm-lats', 'Escape');

        // Gaps: one action per row.
        const gap = page.locator('.fit-mm-gaps .fit-mm-add').first();
        const gapId = await gap.getAttribute('id');
        await gap.press('Enter');
        await expectAttribute(page, '#' + gapId, 'data-added', 'true', name + ' a gap row adds its exercise');
        await expectFocus(page, gapId, name + ' focus stays on the row action');
        await page.locator('#fit-mm-gaps-title').evaluate(el => el.scrollIntoView({block: 'start'}));
        await page.mouse.wheel(0, -90).catch(() => {});
        await shoot(page, name, '08-gaps');
        await gap.click();
        await expectAttribute(page, '#' + gapId, 'data-added', null, name + ' the row action also removes it');
        await expectFocus(page, gapId, name + ' a click leaves focus on the row action');
        await page.locator('#fit-mm-gaps-all').click();
        await expectAttribute(page, '#fit-mm-gaps-all', 'aria-expanded', 'true', name + ' every gap can be shown');
        assert.ok(await page.locator('.fit-mm-gaps > li').count() > 4, name + ' the full list is longer');
        await page.locator('#fit-mm-gaps-all').click();

        // Regions list every muscle; one from the other side turns the body.
        assert.equal(await page.locator('.fit-mm-regions [id^="fit-mm-in-"]').count(), 25, name + ' the region lists hold all 25 muscles');
        await page.locator('#fit-mm-front').click();
        await page.locator('#fit-mm-region-legs').click();
        await page.locator('#fit-mm-in-hamstrings').waitFor();
        assert.equal(await page.locator('.fit-mm-regions [id^="fit-mm-in-"]:visible').count(), 6, name + ' Legs opens its six muscles');
        const bottom = await page.locator('.fit-mm-regions').evaluate(el => { el.scrollIntoView({block: 'end'}); return el.getBoundingClientRect().bottom; });
        assert.ok(bottom <= options.viewport.height + 1,name + ' the last region ends above the bottom edge');
        assert.equal(await page.locator('.player-bar:visible, .bottom-nav:visible').count(), 0, name + ' no bar covers the map');
        await shoot(page, name, '09-regions');
        await page.locator('#fit-mm-in-hamstrings').click();
        await expectFocus(page, 'fit-mm-sheet-title', name + ' a list row opens the sheet');
        assert.match(await sheet.innerText(), /Not trained for 14 days/, name + ' the sheet says how long hamstrings waited');
        await expectAttribute(page, '.fit-mm .fit-fig', 'data-side', 'back', name + ' the body turns to the hamstrings');
        await page.keyboard.press('Escape');
        await closed('fit-mm-in-hamstrings', 'Escape');

        // An untested muscle: the test goes first in today's workout, and Back returns to the map.
        await tap('calves');
        await page.locator('#fit-mm-test').waitFor();
        await shoot(page, name, '10-sheet-untested');
        await page.locator('#fit-mm-test').click();
        await page.locator('#fit-ex-0').waitFor({timeout: 8000});
        assert.match(await page.locator('#fit-ex-0').innerText(), /calf raise/i, name + ' the test is the first exercise');
        await expectFocus(page, 'fit-screen-title', name + ' focus on the workout title');
        assert.equal(await page.locator('dialog[open]').count(), 0, name + ' the sheet is gone after Test strength');

        // The card of an exercise shows the muscles it works.
        await page.locator('#fit-ex-1').click();
        const body = page.locator('#fit-ex-1-detail .fit-body');
        await body.waitFor();
        assert.match(await body.locator('[data-key="primary"]').innerText(), /Middle chest/, name + ' the card names the main muscles');
        assert.match(await body.locator('[data-key="secondary"]').innerText(), /Triceps/, name + ' the card names the helping muscles');
        assert.equal(await body.locator('[data-side="front"] [data-muscle="chest-mid"]').getAttribute('data-fill'), 'primary', name + ' the main muscle is coloured');
        assert.equal(await fitsWidth(page), true, name + ' the open card fits the width');
        await body.evaluate(el => el.scrollIntoView({block: 'center'}));
        await shoot(page, name, '11-exercise-card');
        await page.locator('#fit-back').click();
        await expectFocus(page, 'fit-screen-title', name + ' Back from a test focuses the map title');
        await page.locator('#fit-mm-rank').waitFor();
        await page.locator('#fit-back').click();
        await expectFocus(page, 'fit-tile-muscles', name + ' Back from the map returns to its button');

        // Enough of the body tested: the overall rank shows on the map and on the home screen. Reduced motion stops the turn.
        await seedLifts(page, more, 100);
        await page.emulateMedia({colorScheme: 'dark', reducedMotion: 'reduce'});
        await tile.click();
        await page.waitForFunction(() => /Overall rank/.test(document.getElementById('fit-mm-rank')?.textContent || ''), null, {timeout: 8000});
        assert.match(await page.locator('#fit-mm-rank').innerText(), /(Stone|Copper|Bronze|Iron|Steel|Silver|Gold|Titan) I{1,3}|Diamond/, name + ' the overall rank is written out');
        assert.equal(await page.locator('.fit-mm .fit-fig').evaluate(el => getComputedStyle(el).animationName), 'none', name + ' reduced motion stops the turn');
        await page.emulateMedia({colorScheme: 'dark', reducedMotion: 'no-preference'});
        const turn = () => page.locator('.fit-mm .fit-fig').evaluate(el => getComputedStyle(el).animationName);
        const effects = await page.evaluate(() => { const was = document.body.dataset.effects ?? null; document.body.dataset.effects = 'off'; return was; });
        assert.equal(await turn(), 'none', name + ' Effects off stops the turn');
        await page.evaluate(was => { if (was === null) delete document.body.dataset.effects; else document.body.dataset.effects = was; }, effects);
        await page.emulateMedia({colorScheme: 'dark', reducedMotion: 'reduce'});
        await shoot(page, name, '12-overall-rank');
        await page.locator('#fit-back').click();
        assert.match(await tile.innerText(), /Overall rank: /, name + ' home shows the overall rank');
        assert.deepEqual(errors, [], name + ' no page errors');
        console.log('PASS', name, 'muscle map, sheet, plan, gaps, regions, strength test, exercise card and overall rank');
    } finally {
        await browser.close();
    }
}

const [only] = process.argv.slice(2);
runWithFixture(async () => {
    for (const [name, engine, options] of profiles) if (!only || name.startsWith(only)) await run(name, engine, options);
}).catch(error => { console.error(error); process.exitCode = 1; });

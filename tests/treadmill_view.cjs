const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const output = process.env.FITNESS_CAPTURE;
const profiles = [
    ['windows-1280', chromium, {viewport: {width: 1280, height: 900}}],
    ['windows-2000', chromium, {viewport: {width: 2000, height: 1060}}],
    ['mac-webkit-850', webkit, {...devices['Desktop Safari'], viewport: {width: 850, height: 900}}],
    ['android-chrome-390', chromium, {...devices['Pixel 7'], viewport: {width: 390, height: 844}}],
    ['iphone-webkit-390', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 844}}]
];
const post = async (page, endpoint) => assert.ok((await page.request.post(origin + '/fixture/' + endpoint)).ok(), endpoint);
const entries = (page, kind) => page.request.get(origin + '/fixture/cardio/entries/' + kind).then(response => response.json());
const treadmill = page => page.request.get(origin + '/fixture/fitness/state').then(response => response.json());
const focus = (page, id) => page.waitForFunction(expected => document.activeElement?.id === expected, id);
const press = (page, id) => page.locator('#' + id).evaluate(button => button.click());
const text = (page, id) => page.locator('#' + id).innerText();
// The circuit answers a moment after a click; wait for the redraw before reading.
const shows = (page, id, pattern) => page.waitForFunction(([target, source]) => new RegExp(source).test(document.getElementById(target)?.innerText || ''), [id, pattern.source], {timeout: 5000});

async function check(page, name, state) {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    assert.equal(overflow, false, `${name}: ${state} fits its viewport`);
    if (output) {
        fs.mkdirSync(output, {recursive: true});
        await page.screenshot({path: path.join(output, `${name}-treadmill-${state}.png`), fullPage: true});
    }
}

async function run(name, engine, options, index) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark', reducedMotion: index % 2 ? 'reduce' : 'no-preference'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => { if (/error|fail|exception/i.test(message.text())) console.log('CON', message.text().slice(0, 400)); });
        await post(page, 'fitness/reset');
        await post(page, 'fitness/mode/normal');
        await page.goto(origin + '/outage/cardio');
        await page.locator('.tm-chart').waitFor();

        // The default is 5 km/h for 5 minutes, with the burn estimate and the family patterns visible.
        assert.equal(await page.locator('.tm-section').count(), 1, name + ' one section by default');
        assert.match(await text(page, 'tm-section-0'), /5\.0\s*km\/h/);
        assert.match(await text(page, 'tm-section-0'), /5:00/);
        await page.getByText('Sam hills').waitFor();
        assert.match(await text(page, 'tm-kcal'), /^\d+\s*kcal$/);
        const first = Number((await text(page, 'tm-kcal')).replace(/\D/g, ''));

        // Editing a value moves the chart and the calories; a new section follows the last one.
        await press(page, 'tm-speed-up-0');
        await focus(page, 'tm-speed-up-0');
        await shows(page, 'tm-section-0', /5\.5\s*km\/h/);
        await page.waitForFunction(start => Number(document.getElementById('tm-kcal').innerText.replace(/\D/g, '')) > start, first);
        await press(page, 'tm-add');
        await focus(page, 'tm-section-title-1');
        assert.equal(await page.locator('.tm-section').count(), 2);
        assert.equal(await page.locator('.tm-col').count(), 2, name + ' the chart has a column per section');
        await press(page, 'tm-incline-up-1'); await press(page, 'tm-incline-up-1');
        await shows(page, 'tm-section-1', /1\s*%/);
        await press(page, 'tm-time-up-1');
        await shows(page, 'tm-section-1', /5:30/);
        await check(page, name, 'builder');

        // Harder and easier step the whole program, then removing a section keeps focus on a section.
        const before = await text(page, 'tm-section-0');
        await press(page, 'tm-harder'); await focus(page, 'tm-harder');
        await page.waitForFunction(old => document.getElementById('tm-section-0').innerText !== old, before);
        await press(page, 'tm-easier'); await focus(page, 'tm-easier');
        await page.waitForFunction(old => document.getElementById('tm-section-0').innerText === old, before);
        await press(page, 'tm-remove-1');
        await focus(page, 'tm-section-title-0');
        assert.equal(await page.locator('.tm-section').count(), 1);
        assert.equal(await page.locator('#tm-remove-0').getAttribute('aria-disabled'), 'true', name + ' the last section cannot be removed');

        // The pattern is saved on its own after a pause.
        await page.getByText('Saved as a pattern.').waitFor({timeout: 6000});
        const [saved] = await entries(page, 'program');
        assert.equal(saved.data.blocks[0].kmh, 5.5);

        // A family pattern opens as a copy; changing it saves under this profile and leaves the original alone.
        await press(page, 'tm-use-ffffffffffffffffffffffffffffffff');
        await focus(page, 'tm-name');
        assert.equal(await page.locator('.tm-section').count(), 2);
        await press(page, 'tm-speed-up-0');
        await page.waitForFunction(async url => (await (await fetch(url)).json()).length === 2, origin + '/fixture/cardio/entries/program', {timeout: 6000});

        // A run starts with the 30 second warm-up and shows the section, the total time and the calories.
        await press(page, 'tm-start');
        await focus(page, 'cb-stop');
        await page.getByText('Warm-up', {exact: true}).waitFor();
        assert.equal(await page.locator('.tm-playhead').count(), 1);
        for (const label of ['Time left in section', 'Time left', 'Calories burned']) await page.getByText(label, {exact: true}).waitFor();
        await check(page, name, 'running');
        await page.locator('#cb-stop').click();
        await focus(page, 'cb-result');
        await page.getByText('Saved to your history.').waitFor();
        const [result] = await entries(page, 'cardio');
        assert.ok(result.data.seconds >= 1);
        await page.locator('#cb-done').click();
        await focus(page, 'tm-start');

        // Removing one of your own patterns asks first and moves focus to the next pattern.
        const ids = (await entries(page, 'program')).map(item => item.id);
        await page.locator('#tm-delete-' + ids[0]).scrollIntoViewIfNeeded();
        await page.locator('#tm-delete-' + ids[0]).click();
        await focus(page, 'tm-cancel-delete');
        await press(page, 'tm-confirm-delete');
        await page.waitForFunction(async url => (await (await fetch(url)).json()).length === 1, origin + '/fixture/cardio/entries/program');
        assert.deepEqual(errors, [], name + ': page errors');
    } finally {
        await browser.close();
    }
}

runWithFixture(async () => {
    for (const [index, [name, engine, options]] of profiles.entries()) await run(name, engine, options, index);
    console.log('PASS: treadmill programs on five emulated profiles');
}).catch(error => { console.error(error); process.exitCode = 1; });

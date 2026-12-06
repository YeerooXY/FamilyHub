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

const post = async (page, endpoint) => {
    const response = await page.request.post(origin + '/fixture/' + endpoint);
    assert.ok(response.ok(), `Fixture endpoint ${endpoint} returned ${response.status()}`);
};
const entries = (page, kind) => page.request.get(origin + '/fixture/cardio/entries/' + kind).then(response => response.json());
const treadmill = page => page.request.get(origin + '/fixture/fitness/state').then(response => response.json());
// The app moves focus after the redraw; the next action waits for the redraw to finish.
const settle = page => page.waitForTimeout(800);
const focus = (page, id) => page.waitForFunction(expected => document.activeElement?.id === expected, id);

async function checkView(page, name, state) {
    const overflow = await page.locator('.cb-page').evaluate(screen => {
        const bounds = screen.getBoundingClientRect();
        return document.documentElement.scrollWidth > document.documentElement.clientWidth ||
            [...screen.querySelectorAll('button, input, fieldset, svg')].some(element => {
                const rect = element.getBoundingClientRect();
                return rect.width && (rect.left < bounds.left - 1 || rect.right > bounds.right + 1);
            });
    });
    assert.equal(overflow, false, name + ': ' + state + ' fits its viewport');
    if (output) {
        fs.mkdirSync(output, {recursive: true});
        await page.screenshot({path: path.join(output, name + '-' + state + '.png'), fullPage: true});
    }
}

async function run(name, engine, options, index) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark', reducedMotion: index % 2 ? 'reduce' : 'no-preference'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await post(page, 'fitness/reset');
        await post(page, 'fitness/mode/normal');
        if (index !== 0) await post(page, 'cardio/weights');
        if (index === 0) await post(page, 'fitness/api/fail');
        await page.goto(origin + '/outage/cardio');

        if (index === 0) {
            await page.getByText('Programs could not load. Check the connection and try again.').waitFor();
            await checkView(page, name, 'load-error');
            await post(page, 'fitness/api/ok');
            await page.locator('#cb-retry-list').click();
            await focus(page, 'cb-list-title');
            await page.locator('#cb-retry-weight').click();
            await page.locator('#cb-weight').fill('82.5');
            await page.locator('#cb-save-weight').click();
            await page.getByText(/kcal at 82.5 kg/).waitFor();
            assert.equal((await entries(page, 'weighin'))[0].data.kg, 82.5);
        } else {
            await page.getByText(/kcal at 79 kg/).waitFor();
            assert.equal(await page.locator('#cb-weight').count(), 0, 'Latest saved weigh-in replaces the weight prompt');
        }

        await page.getByText('No saved programs.').waitFor();
        await page.locator('#cb-name').fill('Walk, run, walk');
        await page.locator('#cb-add').click();
        const rows = page.locator('.cb-block');
        const runSpeed = rows.nth(1).getByLabel('Speed (km/h)');
        await runSpeed.fill('8.55');
        await runSpeed.press('Tab');
        await page.getByText(/Use 10–14,400 seconds/).waitFor();
        assert.equal(await page.locator('#cb-save').getAttribute('aria-disabled'), 'true');
        assert.equal(await page.locator('#cb-start').getAttribute('aria-disabled'), 'true');
        await runSpeed.fill('8.5');
        await runSpeed.press('Tab');
        const incline = rows.nth(1).getByLabel('Incline (%)');
        await incline.fill('2');
        await incline.press('Tab');

        const up = page.getByRole('button', {name: 'Move block 2 up'});
        const moveId = await up.getAttribute('id');
        if (options.hasTouch) await up.tap();
        else await up.press('Enter');
        await focus(page, moveId);
        await settle(page);
        await page.getByRole('button', {name: 'Move block 1 down'}).press('Space');
        await settle(page);
        await page.getByRole('button', {name: 'Duplicate block 1'}).click();
        await settle(page);
        await page.getByRole('button', {name: 'Move block 2 down'}).press('Enter');
        await settle(page);
        const successor = await rows.nth(1).getByLabel('Duration (seconds)').getAttribute('id');
        await page.getByRole('button', {name: 'Delete block 3'}).click();
        await settle(page);
        await focus(page, successor);
        await settle(page);
        await page.getByRole('button', {name: 'Duplicate block 1'}).click();
        await settle(page);
        await page.getByRole('button', {name: 'Move block 2 down'}).click();
        await settle(page);
        await page.getByRole('img', {name: 'Speed profile'}).waitFor();
        assert.ok((await page.locator('#cb-chart-description').textContent()).includes('300 seconds at 8.5 km/h and 2% incline'));
        await page.locator('#cb-save').click();
        await page.getByText('Program saved.').waitFor();
        const [created] = await entries(page, 'program');
        assert.deepEqual(created.data.blocks.map(block => block.kmh), [4, 8.5, 4]);
        await page.getByRole('button', {name: 'Load program Walk, run, walk'}).click();
        await focus(page, 'cb-name');
        const editedName = 'Morning walk and run';
        await page.locator('#cb-name').fill(editedName);
        await page.locator('#cb-save').click();
        await page.getByRole('button', {name: 'Load program ' + editedName}).waitFor();
        const saved = await entries(page, 'program');
        assert.deepEqual(saved.map(item => [item.id, item.at, item.data.name]), [[created.id, created.at, editedName]]);
        await checkView(page, name, 'builder');

        await page.locator('#cb-start').click();
        await focus(page, 'cb-stop');
        await page.getByText('Block 1 of 3', {exact: true}).waitFor();
        assert.ok((await page.locator('#cb-stop').boundingBox()).height >= 44);
        assert.match(await page.locator('#cb-stop').evaluate(element => getComputedStyle(element).backgroundImage), /linear-gradient/);
        await checkView(page, name, 'running');
        if (index === 0) await post(page, 'fitness/api/fail');
        if (index === 3) await post(page, 'fitness/lose');
        else if (index !== 1) await page.locator('#cb-stop').click();
        await focus(page, 'cb-result');
        if (index === 0) {
            await page.getByText(/Result saved on this device/).waitFor();
            await post(page, 'fitness/api/ok');
        } else {
            await page.getByText('Saved to your history.').waitFor();
            const [result] = await entries(page, 'cardio');
            assert.equal(result.data.stoppedEarly, index !== 1);
            if (index === 1) assert.equal(result.data.seconds, 900);
            else assert.ok(result.data.seconds >= 1 && result.data.seconds < 900);
            assert.ok(result.data.kcal >= 0);
        }
        if (index !== 3) assert.equal((await treadmill(page)).writes.at(-1), '0801');
        await checkView(page, name, index === 1 ? 'completed' : 'result');
        await page.locator('#cb-done').click();
        await focus(page, index === 3 ? 'cb-title' : 'cb-start');
        if (index === 0) {
            await page.reload();
            await page.getByText(/kcal at 82.5 kg/).waitFor();
            await page.waitForFunction(async url => (await (await fetch(url)).json()).length === 1,
                origin + '/fixture/cardio/entries/cardio');
        }
        await page.getByRole('button', {name: 'Delete program ' + editedName}).click();
        await focus(page, 'cb-cancel-delete');
        await settle(page);
        if (options.hasTouch) await page.locator('#cb-confirm-delete').tap();
        else await page.locator('#cb-confirm-delete').click();
        await page.getByText('No saved programs.').waitFor();
        await focus(page, 'cb-list-title');
        assert.deepEqual(await entries(page, 'program'), []);
        assert.deepEqual(errors, [], name + ': page errors');
    } finally {
        await browser.close();
    }
}

runWithFixture(async () => {
    for (const [index, [name, engine, options]] of profiles.entries()) await run(name, engine, options, index);
    console.log('PASS: cardio builder and runner on five emulated profiles');
}).catch(error => { console.error(error); process.exitCode = 1; });

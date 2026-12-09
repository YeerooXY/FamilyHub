const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const output = process.env.FITNESS_CAPTURE;
const profiles = [
    ['windows-1280x720', chromium, {viewport: {width: 1280, height: 720}}],
    ['windows-tv-1920x1080', chromium, {viewport: {width: 1920, height: 1080}}],
    ['mac-webkit-1280x720', webkit, {...devices['Desktop Safari'], viewport: {width: 1280, height: 720}}],
    ['android-chrome-390x760', chromium, {...devices['Pixel 7'], viewport: {width: 390, height: 760}}],
    ['iphone-webkit-390x760', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 760}}]
];
const post = async (page, endpoint) => assert.ok((await page.request.post(origin + '/fixture/' + endpoint)).ok(), endpoint);
const entries = (page, kind) => page.request.get(origin + '/fixture/cardio/entries/' + kind).then(response => response.json());
const focus = (page, id) => page.waitForFunction(expected => document.activeElement?.id === expected, id);
async function text(page, id, expected) {
    try {
        await page.waitForFunction(([target, value]) =>
            document.getElementById(target)?.innerText.trim() === value, [id, expected], {timeout: 7000});
    } catch (error) {
        assert.equal(await page.locator('#' + id).textContent({timeout: 1000}).catch(() => null), expected, id);
        throw error;
    }
}
const click = (page, id) => page.locator('#' + id).click();
const stripCount = (page, n) => page.waitForFunction(count => document.querySelectorAll('.tm-strip-block').length === count, n);
const chooseProgram = async (page, id) => {
    await click(page, 'tm-tab-patterns');
    await click(page, 'tm-use-' + id);
    await focus(page, 'tm-tab-patterns');
};

async function assertLayout(page, name) {
    await page.waitForFunction(() => !document.querySelector('.tm-section-row').getAnimations({subtree: true})
        .some(animation => animation.playState === 'running'));
    const layout = await page.evaluate(() => {
        const main = document.querySelector('main');
        const setup = document.querySelector('.tm-setup');
        const row = [...setup.querySelector('.tm-section-row').children];
        const rects = row.map(node => node.getBoundingClientRect());
        const start = document.querySelector('#tm-start').getBoundingClientRect();
        const header = document.querySelector('.tm-program').getBoundingClientRect();
        const totals = document.querySelector('.tm-totals').getBoundingClientRect();
        const screen = setup.getBoundingClientRect();
        return {
            overflow: [document.scrollingElement, main, document.querySelector('.fit-page'), setup]
                .map(el => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight]),
            alignment: rects.map(({top, height, width}) => [top, height, width]),
            startHit: document.elementFromPoint(start.left + start.width / 2, start.top + start.height / 2)?.id,
            fits: start.bottom <= innerHeight && header.right <= totals.left + 1,
            edges: [screen.left, innerWidth - screen.right]
        };
    });
    assert(layout.overflow.flat().every(extra => extra <= 1), name + ' overflow ' + JSON.stringify(layout.overflow));
    assert.equal(layout.alignment.length, 4);
    for (const rect of layout.alignment) {
        assert(rect.every((value, i) => Math.abs(value - layout.alignment[0][i]) < 1), name + ' uneven section row');
    }
    assert.equal(layout.startHit, 'tm-start', name + ' Start button can receive a tap');
    assert(layout.fits, name + ' Start and header fit');
    assert(layout.edges.every(edge => Math.abs(edge) < 1), name + ' setup reaches both edges ' + layout.edges);
    for (const id of ['tm-time-down', 'tm-time-up', 'tm-speed-down', 'tm-speed-up', 'tm-incline-down', 'tm-incline-up']) {
        const box = await page.locator('#' + id).boundingBox();
        assert(box.width >= 44 && box.height >= 44, name + ' target size ' + id);
    }
}

async function checkGraph(page, name) {
    const plot = page.locator('.tm-plot');
    await plot.focus();
    await plot.press('ArrowRight');
    await page.waitForFunction(() => Number(document.querySelector('.tm-plot').dataset.time) > 0);
    await plot.press('+');
    await page.waitForFunction(() => Number(document.querySelector('.tm-plot').dataset.span) < 1);
    const box = await plot.boundingBox();
    if (!name.includes('390')) {
        await page.mouse.move(box.x + box.width * .75, box.y + box.height * .5);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * .3, box.y + box.height * .5, {steps: 4});
        await page.mouse.up();
        await page.waitForFunction(() => Number(document.querySelector('.tm-plot').dataset.offset) > 0.1);
        await page.keyboard.down('Control');
        await page.mouse.wheel(0, -180);
        await page.keyboard.up('Control');
        await page.waitForFunction(() => Number(document.querySelector('.tm-plot').dataset.span) < .6);
    }
    if (name.includes('android')) {
        const session = await page.context().newCDPSession(page);
        const before = Number(await plot.getAttribute('data-span'));
        const y = Math.round(box.y + box.height / 2);
        const x = Math.round(box.x + box.width / 2);
        const touch = (type, distances) => session.send('Input.dispatchTouchEvent', {
            type, touchPoints: distances.map((distance, id) => ({x: x + distance, y, id}))
        });
        await touch('touchStart', [-30, 30]);
        await touch('touchMove', [-60, 60]);
        await touch('touchEnd', []);
        await page.waitForFunction(value => Number(document.querySelector('.tm-plot').dataset.span) < value, before);
        await session.detach();
    }
    for (let step = 0; step < 8; step++) {
        if (Number(await plot.getAttribute('data-span')) === 1) break;
        const previous = Number(await plot.getAttribute('data-span'));
        await plot.press('-');
        await page.waitForFunction(value => Number(document.querySelector('.tm-plot').dataset.span) > value, previous);
    }
    if (name.includes('-tv-')) {
        await plot.press('ArrowDown');
        await focus(page, 'tm-section-select');
        await page.keyboard.press('ArrowDown');
        await focus(page, 'tm-time-down');
    }
    const last = page.locator('.tm-strip-block').last();
    if (name.includes('390')) await last.tap();
    else await last.click();
    await text(page, 'tm-section-select', 'Section 5');
    await assertLayout(page, name);
}

async function run(name, engine, options, index) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark', reducedMotion: index % 2 ? 'reduce' : 'no-preference'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await post(page, 'fitness/reset');
        await post(page, 'fitness/mode/' + (name.includes('iphone') ? 'no-incline' : 'normal'));
        await post(page, 'fitness/seed/new');
        await post(page, 'cardio/hills');
        await page.goto(origin + '/outage/fitness');
        await click(page, 'fit-tile-treadmill');
        await focus(page, 'fit-screen-title');
        await click(page, 'tm-tab-patterns');
        await click(page, 'tm-tab-connect');
        await click(page, 'fit-scan');
        await click(page, 'fit-device-0');
        await focus(page, 'fit-run');
        await click(page, 'tm-close-tools');
        await focus(page, 'tm-tab-patterns');
        await click(page, 'tm-tab-patterns');
        await click(page, 'tm-tab-heart');
        await focus(page, 'tm-close-tools');
        await click(page, 'tm-heart-easy');
        await page.locator('#tm-heart-easy[aria-pressed=true]').waitFor();
        await focus(page, 'tm-heart-easy');
        await click(page, 'tm-heart-off');
        await page.locator('#tm-heart-off[aria-pressed=true]').waitFor();
        await focus(page, 'tm-heart-off');
        await page.keyboard.press('Escape');
        await focus(page, 'tm-tab-patterns');

        await text(page, 'tm-start', 'Start');
        await text(page, 'tm-total', '5:00');
        await assertLayout(page, name);
        if (name.includes('390')) {
            await click(page, 'tm-tab-patterns');
            await page.locator('#tm-name').fill('Long treadmill program name for a phone');
            await page.locator('#tm-name').press('Tab');
            await click(page, 'tm-tab-patterns');
            await page.locator('#tm-panel-patterns').waitFor({state: 'detached'});
            await page.waitForFunction(() => {
                const title = document.querySelector('.tm-program > span');
                return title.textContent.startsWith('Long treadmill') && title.scrollWidth > title.clientWidth;
            }, null, {timeout: 5000});
            await assertLayout(page, name);
        }
        await chooseProgram(page, 'b'.repeat(32));
        await stripCount(page, 5);
        await text(page, 'tm-total', '48:00');
        await checkGraph(page, name);
        await click(page, 'tm-section-select');
        await focus(page, 'tm-section-option-4');
        await click(page, 'tm-section-option-1');
        await focus(page, 'tm-section-select');
        await text(page, 'tm-section-select', 'Section 2');
        await click(page, 'tm-speed-up');
        await text(page, 'tm-start', 'Save and start');
        await text(page, 'tm-value-speed', '5.5 km/h');
        await click(page, 'tm-speed-down');
        await text(page, 'tm-start', 'Start');
        await click(page, 'tm-level-up');
        await text(page, 'tm-start', 'Save and start');

        const secondAxis = page.locator('.tm-graph-head > span:last-child');
        if (name.includes('iphone')) {
            assert.equal(await secondAxis.innerText(), 'Heart rate (bpm)');
            assert.equal(await page.locator('#tm-incline-up').getAttribute('aria-disabled'), 'true');
        } else {
            assert.equal(await secondAxis.innerText(), 'Incline (%)');
            assert.notEqual(await page.locator('#tm-incline-up').getAttribute('aria-disabled'), 'true');
        }
        // Put the marker over the middle of the program and clear pointer hover for the visual record.
        await page.locator('.tm-strip-block').nth(2).click();
        await text(page, 'tm-section-select', 'Section 3');
        await page.mouse.move(0, 0);
        if (output) {
            await fs.mkdir(output, {recursive: true});
            await page.waitForFunction(() => !document.querySelector('.tm-readout').getAnimations().some(a => a.playState === 'running'));
            await page.screenshot({path: path.join(output, name + '.png'), animations: 'disabled', scale: 'css'});
        }

        await click(page, 'tm-repeat-more');
        await text(page, 'tm-repeat-count', '×2');
        await stripCount(page, 7);
        await text(page, 'tm-total', '1:10:00');
        await click(page, 'tm-repeat-less');
        await stripCount(page, 5);
        await text(page, 'tm-total', '48:00');
        await click(page, 'tm-tab-patterns');
        await click(page, 'tm-new');
        await focus(page, 'tm-add');
        assert.equal(await page.locator('.tm-section-row').locator(':scope > *').count(), 1);
        await click(page, 'tm-add');
        await focus(page, 'tm-section-select');
        await stripCount(page, 1);
        await assertLayout(page, name);
        if (index === 0) {
            const step = page.locator('#tm-time-up');
            await step.evaluate(button => {
                window.treadmillHold = {repeated: 0, release: 0};
                button.addEventListener('click', event => {
                    if (event.isTrusted) window.treadmillHold.release++;
                    else window.treadmillHold.repeated++;
                });
            });
            const target = await step.boundingBox();
            await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2);
            await page.mouse.down();
            await page.waitForFunction(() => window.treadmillHold.repeated >= 2);
            await page.mouse.up();
            assert.equal(await page.evaluate(() => window.treadmillHold.release), 0, 'Holding a step suppresses the release click');
        }
        await click(page, 'tm-remove');
        await focus(page, 'tm-add');
        await stripCount(page, 0);

        await chooseProgram(page, 'f'.repeat(32));
        await text(page, 'tm-start', 'Start');
        await click(page, 'tm-speed-up');
        await text(page, 'tm-start', 'Save and start');
        assert.equal((await entries(page, 'program')).length, 1, name + ' edits remain pending');
        if (index === 0) {
            await post(page, 'fitness/api/fail');
            await click(page, 'tm-start');
            await page.getByText('The program could not be saved. Try again.').waitFor();
            assert.equal(await page.locator('#cb-stop').count(), 0, 'Save failure keeps the belt stopped');
            await post(page, 'fitness/api/ok');
        }
        await click(page, 'tm-start');
        await focus(page, 'cb-stop');
        await page.getByText('Warm-up', {exact: true}).waitFor();
        assert.equal(await page.locator('.tm-playhead').count(), 1);
        assert.equal((await entries(page, 'program')).length, 2, name + ' family pattern saved as a copy');
        await click(page, 'cb-stop');
        await focus(page, 'cb-result');
        await page.getByText('Saved to your history.').waitFor();
        await click(page, 'cb-done');
        await focus(page, 'tm-start');
        await text(page, 'tm-start', 'Start');
        if (name.includes('iphone')) {
            const state = await page.request.get(origin + '/fixture/fitness/state').then(response => response.json());
            assert(!state.writes.some(command => command.startsWith('03')), 'No incline command sent to a flat treadmill');
        }
        if (index === 0) {
            const copy = (await entries(page, 'program')).find(entry => entry.id !== 'b'.repeat(32));
            await click(page, 'tm-tab-patterns');
            await click(page, 'tm-delete-' + copy.id);
            await focus(page, 'tm-cancel-delete');
            await click(page, 'tm-confirm-delete');
            await focus(page, 'tm-use-' + 'b'.repeat(32));
            assert.equal((await entries(page, 'program')).length, 1, 'Deleting the saved copy preserves the other pattern');
            await page.keyboard.press('Escape');
        }
        await click(page, 'fit-back');
        await focus(page, 'fit-tile-treadmill');
        assert.deepEqual(errors, [], name + ': page errors');
        console.log(name + ' passed');
    } finally {
        await browser.close();
    }
}

runWithFixture(async () => {
    for (const [index, [name, engine, options]] of profiles.entries()) await run(name, engine, options, index);
    console.log('PASS: treadmill setup on five browser profiles');
}).catch(error => { console.error(error); process.exitCode = 1; });

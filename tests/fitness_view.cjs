const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const output = process.env.FITNESS_CAPTURE;

// Windows Chromium, Mac Safari (WebKit), Android Chrome and iPhone Safari (WebKit) profiles, as emulated by Playwright.
const profiles = [
    ['windows-1280', chromium, {viewport: {width: 1280, height: 900}}],
    ['windows-2000', chromium, {viewport: {width: 2000, height: 1060}}],
    ['mac-webkit-850', webkit, {...devices['Desktop Safari'], viewport: {width: 850, height: 900}}],
    ['android-chrome-390', chromium, {...devices['Pixel 7'], viewport: {width: 390, height: 844}}],
    ['iphone-webkit-390', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 844}}]
];

const state = page => page.request.get(origin + '/fixture/fitness/state').then(response => response.json());
const mode = (page, value) => page.request.post(origin + '/fixture/fitness/mode/' + value);
const focusedId = page => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
// Focus is moved after the render, so wait for it, then report where it ended up.
const expectFocus = async (page, id, label) => {
    await page.waitForFunction(expected => document.activeElement?.id === expected, id, {timeout: 3000}).catch(() => {});
    assert.equal(await focusedId(page), id, label);
};
// Nothing inside the card may be wider than the card, and primary buttons keep their fill after a tap (hover state).
const contained = page => page.evaluate(() => {
    const card = document.querySelector('.fit-card:not(.bt-card)').getBoundingClientRect();
    return [...document.querySelectorAll('.fit-card:not(.bt-card) *')].filter(n => n.getClientRects().length)
        .filter(n => { const r = n.getBoundingClientRect(); return r.right > card.right + 0.5 || r.left < card.left - 0.5; }).map(n => n.className || n.tagName);
});
const filled = (page, selector) => page.locator(selector).evaluate(n => {
    const style = getComputedStyle(n);
    return style.backgroundImage === 'none' && style.backgroundColor !== 'rgba(0, 0, 0, 0)';
});
const noOverflow = page => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const openTool = async (page, id) => {
    // The beep test is one of the programs; Connect belongs to the program's own screen.
    const [screen, open] = id === 'tm-beep' ? ['#tm-panel-patterns', '#tm-tab-patterns'] : ['#tm-panel-program', '#tm-program-open'];
    if (await page.locator('.tm-screen').count()) { await page.locator('.tm-screen #tm-close-tools').click(); await page.locator(open).waitFor(); }
    await page.locator(open).click();
    await page.locator(screen).waitFor();
    await page.locator('#' + id).click();
};

async function shoot(page, name, label) {
    if (!output) return;
    fs.mkdirSync(output, {recursive: true});
    await page.screenshot({path: path.join(output, `${name}-${label}.png`)});
}

async function run(name, engine, options, full) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark'});
        const errors = [];
        page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
        await mode(page, 'normal');
        await page.request.post(origin + '/fixture/fitness/reset');
        await page.request.post(origin + '/fixture/fitness/seed/new');
        await page.goto(origin + '/outage/fitness');
        // The program menu also gives access to the treadmill connection controls.
        await page.locator('#fit-tile-treadmill').click();
        const player = page.getByRole('button', {name: 'Music player', exact: true});
        await player.waitFor();
        if (await player.getAttribute('aria-expanded') === 'true') {
            await player.press('Enter');
            await page.getByRole('button', {name: 'Music player', expanded: false}).waitFor();
            await page.locator('.player-bar').waitFor({state: 'hidden'});
        }
        await openTool(page, 'tm-tab-connect');

        // Before connecting: one clear action and a card that never stretches across a wide window.
        const scan = page.getByRole('button', {name: 'Find treadmill'});
        await scan.waitFor();
        const card = page.locator('.fit-card:not(.bt-card)');
        assert.ok((await card.boundingBox()).width <= 760, name + ' card width');
        assert.equal(await noOverflow(page), true, name + ' overflow before connecting');
        await shoot(page, name, '1-find');

        // Finding and connecting: the device list appears, then focus moves to the Start button.
        await mode(page, 'empty');
        await scan.click();
        await page.getByText(/No treadmill found/).waitFor();
        await expectFocus(page, 'fit-scan', name + ' focus after an empty search');
        await mode(page, 'normal');
        await scan.click();
        const device = page.getByRole('button', {name: /FS-26BC5F/});
        await device.waitFor();
        await expectFocus(page, 'fit-device-0', name + ' focus on the first device');
        assert.equal(await filled(page, '#fit-scan'), true, name + ' Find treadmill keeps its fill after a tap');
        assert.deepEqual(await contained(page), [], name + ' controls inside the card before connecting');
        await shoot(page, name, '2-devices');
        await device.click();
        const run = page.getByRole('button', {name: 'Start belt'});
        await run.waitFor();
        await expectFocus(page, 'fit-run', name + ' focus after connecting');
        assert.ok((await run.boundingBox()).height >= 44, name + ' run target');

        // Starting: the same button becomes Stop and keeps focus; the treadmill gets the exact speed bytes.
        await run.click();
        const stop = page.getByRole('button', {name: 'Stop belt'});
        await stop.and(page.locator(':not([aria-disabled=true])')).waitFor();
        await expectFocus(page, 'fit-run', name + ' focus stays on the run button');
        await page.getByText('Running', {exact: true}).waitFor();
        await page.locator('.fit-readout dd b').first().filter({hasText: '3.0'}).waitFor();
        let now = await state(page);
        assert.equal(now.running, true, name + ' started');
        assert.deepEqual(now.writes.slice(0, 3), ['00', '07', '022C01'], name + ' request control, start, 3.0 km/h');

        // Speed and incline steps send exact values and the readout follows.
        await page.getByRole('button', {name: 'Faster by 0.1 km/h'}).click();
        await page.getByRole('button', {name: 'Faster by 0.5 km/h'}).click();
        await page.locator('.fit-value').first().filter({hasText: '3.6 km/h'}).waitFor();
        await page.getByRole('button', {name: 'Incline up'}).click();
        await page.locator('.fit-value').nth(1).filter({hasText: '1 %'}).waitFor();
        now = await state(page);
        assert.equal(now.speed, 3.6, name + ' speed sent');
        assert.equal(now.incline, 1, name + ' incline sent');
        assert.ok(now.writes.includes('023601') && now.writes.includes('030A00'), name + ' exact bytes ' + now.writes);
        assert.equal(await noOverflow(page), true, name + ' overflow while running');
        assert.deepEqual(await contained(page), [], name + ' controls inside the card while running');
        assert.equal(await filled(page, '#fit-run'), true, name + ' Stop belt keeps its fill after a tap');
        for (const label of ['Slower by 0.5 km/h', 'Slower by 0.1 km/h', 'Faster by 0.1 km/h', 'Faster by 0.5 km/h', 'Incline down', 'Incline up'])
            assert.ok((await page.getByRole('button', {name: label}).boundingBox()).height >= 44, name + ' target ' + label);
        await shoot(page, name, '3-running');

        // A refused speed change explains what to do and leaves the belt as it was.
        await mode(page, 'refuse');
        await page.getByRole('button', {name: 'Faster by 0.1 km/h'}).click();
        const alert = page.getByRole('alert').filter({hasText: 'refused control'});
        await alert.waitFor();
        assert.match(await alert.innerText(), /Close other apps/, name + ' refusal text');
        assert.doesNotMatch(await alert.innerText(), /\b[45][0-9]{2}\b|0x|Exception/, name + ' no raw codes');
        assert.equal((await state(page)).speed, 3.6, name + ' speed unchanged after refusal');
        await shoot(page, name, '4-refused');
        await mode(page, 'normal');

        // Stop keeps focus on the same control.
        await stop.click();
        await page.getByRole('button', {name: 'Start belt'}).and(page.locator(':not([aria-disabled=true])')).waitFor();
        await expectFocus(page, 'fit-run', name + ' focus after stopping');
        assert.equal((await state(page)).running, false, name + ' stopped');

        await page.locator('#tm-close-tools').click();
        await page.locator('#tm-panel-program #tm-close-tools').click();
        await page.locator('#tm-tab-patterns').waitFor();
        if (full) {
            await page.locator('#tm-start').click();
            await page.locator('#cb-pause:not([aria-disabled=true])').waitFor();
            await page.locator('#cb-pause').click();
            await page.getByRole('button', {name:'Resume', exact:true}).waitFor();
            assert.equal((await state(page)).running, false, name + ' program pauses the belt');
            await page.locator('#cb-stop').click();
            await expectFocus(page, 'cb-result', name + ' End from pause focuses the result');
            await page.locator('#cb-done:not([aria-disabled=true])').click();
            await expectFocus(page, 'tm-start', name + ' Done restores the setup action');
        }

        // Beep test: its history is independent of the treadmill, so a failed load says so and a retry works.
        await mode(page, 'normal');
        await page.request.post(origin + '/fixture/fitness/api/fail');
        await openTool(page, 'tm-beep');
        await page.getByRole('alert').filter({hasText: 'results could not load'}).waitFor();
        assert.doesNotMatch(await page.getByRole('alert').filter({hasText: 'results could not load'}).innerText(), /[45][0-9]{2}|Exception/, name + ' no raw codes in the load error');
        await page.request.post(origin + '/fixture/fitness/api/ok');
        await page.locator('#bt-retry').click();
        await page.getByText(/No beep tests yet/).waitFor();
        await expectFocus(page, 'bt-title', name + ' focus after a successful retry');
        // Countdown walk, level speeds, a stop that saves where the runner got to, and history on the page.
        assert.equal(await page.getByText(/Rung 1 of 24/).count(), 1, name + ' starts on rung 1');
        assert.ok((await page.locator('.bt-card').boundingBox()).width <= 760, name + ' beep card width');
        const start = page.getByRole('button', {name: 'Start beep test'});
        await start.click();
        await expectFocus(page, 'bt-stop', name + ' focus moves to Stop test');
        assert.equal(await page.getByRole('button', {name: 'Start belt'}).count(), 0, name + ' treadmill controls hide during the test');
        await page.getByText(/Get ready\. Level 1 starts in/).waitFor();
        await page.locator('.bt-big').filter({hasText: /^Level [3-9]$/}).waitFor({timeout: 20000});
        assert.equal(await noOverflow(page), true, name + ' overflow during the test');
        assert.ok((await page.locator('#bt-stop').boundingBox()).height >= 44, name + ' Stop test target');
        await shoot(page, name, '6-test-running');
        await page.locator('#bt-stop').click();
        const result = page.locator('#bt-result');
        await result.waitFor();
        await expectFocus(page, 'bt-result', name + ' focus on the result');
        assert.match(await result.innerText(), /^Level [3-9], shuttle \d+$/, name + ' result names level and shuttle');
        await page.getByText('Saved to your history.').waitFor();
        await page.getByText(/Staying on rung 1 of 24/).waitFor();
        now = await state(page);
        assert.ok(now.writes.includes('029001') && now.writes.includes('022003') && now.writes.at(-1) === '0801', name + ' belt: 4.0 walk, 8.0 start, stop ' + now.writes.slice(-6));
        await shoot(page, name, '7-test-result');
        await page.getByRole('button', {name: 'Done'}).click();
        await expectFocus(page, 'bt-start', name + ' focus returns to Start beep test');
        assert.equal(await page.locator('.bt-history li').count(), 1, name + ' one result in the history');
        assert.match(await page.locator('.bt-history li b').first().innerText(), /^[3-9]\.\d+$/, name + ' history label');
        assert.equal(await noOverflow(page), true, name + ' overflow with history');
        await shoot(page, name, '8-test-history');

        if (full) {
            // Finishing the whole plan cools down, saves, and moves up a rung.
            await start.click();
            await page.getByText('Completed all 22 levels').waitFor({timeout: 90000});
            await page.getByText(/Next time: rung 2 of 24/).waitFor();
            await page.getByText('Saved to your history.').waitFor();
            now = await state(page);
            assert.equal(now.writes.at(-1), '0801', name + ' belt stopped after the cooldown');
            await page.getByRole('button', {name: 'Done'}).click();
            await page.getByText(/Rung 2 of 24/).waitFor();
            assert.equal(await page.locator('.bt-history li').count(), 2, name + ' two results after a second test');
        }

        // Losing the connection returns to the search screen and focus never falls to the page.
        await page.locator('#tm-beep-back').click();
        await page.locator('#tm-panel-patterns').waitFor();
        await openTool(page, 'tm-tab-connect');
        await page.getByRole('button', {name: 'Start belt'}).click();
        await page.getByRole('button', {name: 'Stop belt'}).waitFor();
        await page.request.post(origin + '/fixture/fitness/lose');
        await page.getByText('Connection lost').waitFor();
        await expectFocus(page, 'fit-scan', name + ' focus after losing the connection');
        assert.equal(await page.getByText(/No treadmill found/).count(), 0, name + ' no stale search result after losing the connection');
        await shoot(page, name, '5-lost');
        assert.deepEqual(errors, [], name + ' page errors');
    } finally {
        await browser.close();
    }
}

(async () => {
    await runWithFixture(async () => {
        for (const [index, [name, engine, options]] of profiles.entries()) await run(name, engine, options, index === 0);
    });
    console.log('PASS: fitness screen on 5 emulated profiles (Windows Chromium 1280 and 2000, Mac Safari engine, Android Chrome, iPhone Safari engine)');
})().catch(error => { console.error(error); process.exit(1); });

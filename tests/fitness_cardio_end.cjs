// Fitness: cardio after the lifting without a connected treadmill. The treadmill screen offers Connect, which searches at once and
// becomes Start, and Skip cardio or Back still end the workout on its summary with its time and energy (owner, 23 Dec 2026).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const openLift = require('./fitness_open.cjs');
const output = process.env.FITNESS_CAPTURE;
const profiles = [
    ['windows-1280', chromium, {viewport: {width: 1280, height: 720}}],
    ['mac-webkit-1280', webkit, {...devices['Desktop Safari'], viewport: {width: 1280, height: 800}}],
    ['android-chrome-390', chromium, {...devices['Pixel 7'], viewport: {width: 390, height: 760}}],
    ['iphone-webkit-390', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 760}}]
];

async function check(browser, name, options) {
    const page = await fixturePage(browser, {...options, colorScheme: 'dark'});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const post = route => page.request.post(origin + '/fixture/fitness/' + route);
    const focus = (id, label) => page.waitForFunction(expected => document.activeElement?.id === expected, id, {timeout: 5000})
        .catch(async () => assert.fail(`${name} ${label}: focus is on ${await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName)}`));
    const shoot = async label => {
        if (!output) return;
        fs.mkdirSync(output, {recursive: true});
        await page.waitForTimeout(500);
        await page.screenshot({path: path.join(output, `${name}-${label}.png`)});
    };
    const fits = label => page.evaluate(() => {
        const start = document.getElementById('tm-start').getBoundingClientRect(), last = (document.getElementById('tm-skip') ?? document.getElementById('tm-start')).getBoundingClientRect();
        return {bottom: innerHeight - last.bottom, scroll: document.scrollingElement.scrollHeight - innerHeight,
            top: document.elementFromPoint(start.left + start.width / 2, start.top + start.height / 2)?.closest('button')?.id};
    }).then(size => assert.ok(size.bottom >= 0 && size.scroll <= 1 && size.top === 'tm-start', `${name} ${label} fits ${JSON.stringify(size)}`));

    // One exercise, then cardio.
    async function toCardio() {
        await openLift(page);
        while (await page.locator('.fit-ex-card').count() > 1) {
            const before = await page.locator('.fit-ex-card').count();
            await page.locator('#fit-sum-exercises-down').click();
            await page.waitForFunction(count => document.querySelectorAll('.fit-ex-card').length < count, before);
        }
        if (await page.locator('#fit-cardio-add').getAttribute('aria-pressed') !== 'true') await page.locator('#fit-cardio-add').click();
        await page.locator('#fit-start-day').click();
        await page.locator('#fit-heart-start, .wk-stage').first().waitFor();
        if (await page.locator('#fit-heart-start').count()) await page.locator('#fit-heart-start').click();
        await page.locator('.wk-stage').waitFor();
        for (let i = 0; i < 40 && !(await page.locator('#wk-next').count()); i++) {
            if (await page.locator('#wk-pr-continue').count()) await page.locator('#wk-pr-continue').dispatchEvent('click');
            else if (await page.locator('#wk-sheet-save').count()) await page.locator('#wk-sheet-save').dispatchEvent('click');
            else if (await page.locator('#wk-set-done').count()) await page.locator('#wk-set-done').dispatchEvent('click');
            await page.waitForTimeout(250);
            if (i === 0) {
                // The weight and reps are readable the moment "How did it go?" opens.
                const faint = await page.evaluate(() => ['wk-sheet-kg', 'wk-sheet-reps'].map(id => document.getElementById(id)).filter(Boolean)
                    .filter(node => getComputedStyle(node).opacity !== '1' || node.getAnimations({subtree: true}).length).length);
                assert.equal(faint, 0, name + ' the numbers show at once');
            }
        }
        assert.match(await page.locator('#wk-next').innerText(), /Cardio|Kardió/, name + ' cardio follows the last exercise');
        await page.locator('#wk-next:not([aria-disabled=true])').click();
        await page.locator('.tm-setup').waitFor();
        // The floating player may still be up from the workout; its line hides it.
        const line = page.locator('#fit-player-handle');
        if (await line.count() && await line.getAttribute('aria-expanded') === 'true') {
            await line.press('Enter');
            await page.locator('#fit-player-handle[aria-expanded="false"]').waitFor();
            await page.waitForTimeout(500);
        }
    }
    async function summary(label) {
        await page.locator('.fit-summary').waitFor({timeout: 5000});
        await focus('fit-screen-title', label);
        const text = await page.locator('.fit-summary').innerText();
        assert.match(text, /Sets|Sorozat/i, `${name} ${label} shows the sets`);
        assert.ok(await page.locator('.fit-summary .fit-done-list li').count() >= 1, `${name} ${label} lists the exercise`);
    }

    // The cool-down still follows the summary (owner, 23 Dec 2026: it was skipped together with it).
    async function stretch() {
        await page.locator('#fit-summary-done').click();
        await page.locator('.st-stage').waitFor({timeout: 5000});
        await focus('st-pause', 'the cool-down after the summary');
    }

    await post('reset');
    await post('seed/new');
    await page.goto(origin + '/outage/fitness');
    await toCardio();
    assert.match(await page.locator('#tm-start').innerText(), /^\s*(Connect treadmill|Futópad csatlakoztatása)\s*$/, name + ' the main button connects');
    assert.equal(await page.locator('#tm-start').getAttribute('aria-disabled'), null, name + ' Connect is available');
    await fits('the treadmill screen');
    await shoot('1-connect');
    // The program's own screen and the list fit in every language (this test also runs in Hungarian).
    for (const [open, label] of [['tm-program-open', '1-program'], ['tm-tab-patterns', '1-programs']]) {
        await page.locator('#' + open).click();
        await focus('tm-panel-title', label);
        const cut = await page.evaluate(() => [...document.querySelectorAll('.tm-screen :is(button, h2, b, small, span)')]
            .filter(node => node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== 'inline' && !node.closest('[title]')).map(node => node.id || node.textContent));
        assert.deepEqual(cut, [], name + ' ' + label + ' has no cut text');
        await shoot(label);
        await page.keyboard.press('Escape');
        await focus(open, label + ' closes');
    }
    await page.locator('#tm-skip').click();
    await summary('Skip cardio');
    await shoot('2-summary');
    await stretch();

    // Back is the same as skipping, and connecting from the main button hands over to Start.
    await post('reset');
    await post('seed/new');
    await page.goto(origin + '/outage/fitness');
    await toCardio();
    await page.locator('#tm-start').click();
    await page.locator('#fit-device-0').waitFor();
    await focus('fit-device-0', 'the search starts by itself');
    await shoot('3-found');
    await page.locator('#fit-device-0').click();
    await page.waitForFunction(() => document.getElementById('tm-start')?.hasAttribute('aria-haspopup') === false);
    await page.locator('#tm-panel-connect').waitFor({state: 'detached'});
    await focus('tm-start', 'after connecting');
    await fits('the connected treadmill screen');
    await page.locator('#fit-back').click();
    await summary('Back from the treadmill');
    await stretch();
    assert.deepEqual(errors, [], name + ' no page errors');
    await page.context().close();
    console.log(name + ' passed');
}

const [only] = process.argv.slice(2);
runWithFixture(async () => {
    for (const [name, type, options] of profiles.filter(([name]) => !only || name.startsWith(only))) {
        const browser = await type.launch();
        try { await check(browser, name, options); } finally { await browser.close(); }
    }
}).catch(error => { console.error(error); process.exitCode = 1; });

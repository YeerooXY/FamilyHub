const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.FITNESS_CAPTURE;
const exercise = 'Flat dumbbell bench';
const profiles = [
    ['windows-1280', chromium, {viewport: {width: 1280, height: 900}}],
    ['windows-2000', chromium, {viewport: {width: 2000, height: 1060}}],
    ['mac-webkit-850', webkit, {...devices['Desktop Safari'], viewport: {width: 850, height: 900}}],
    ['android-chrome-390', chromium, {...devices['Pixel 7'], viewport: {width: 390, height: 844}}],
    ['iphone-webkit-390', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 844}, reducedMotion: 'reduce'}]
];

const focus = (page, id) => page.waitForFunction(expected => document.activeElement?.id === expected, id);
// The app moves focus after the redraw; a quick next key press would race that move, so wait for it to land.
const settle = page => page.waitForTimeout(800);
const post = async (page, route) => assert.ok((await page.request.post(origin + '/fixture/' + route)).ok(), route);
const entries = async page => (await page.request.get(origin + '/fixture/workout/entries')).json();
const open = page => page.goto(origin + '/outage/workout');

async function checkLayout(page, profile, stage) {
    const layout = await page.locator('.wk-page').evaluate(async panel => {
        // While a card slides in, Chromium can report its 44 px buttons as 43.99997 px.
        await Promise.all(panel.getAnimations({subtree: true}).filter(animation => animation.effect?.getComputedTiming().endTime < 5000)
            .map(animation => animation.finished.catch(() => {})));
        const bounds = panel.getBoundingClientRect();
        const controls = [...panel.querySelectorAll('button,input,textarea')];
        const outside = controls.filter(node => {
            const box = node.getBoundingClientRect();
            return box.left < bounds.left - 0.5 || box.right > bounds.right + 0.5 || box.height < 44;
        }).map(node => node.id || node.textContent);
        return {width: bounds.width, outside, overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth};
    });
    assert.ok(layout.width <= 704 && !layout.overflow, profile + ' panel and page width');
    assert.deepEqual(layout.outside, [], profile + ' contained touch targets');
    if (capture) {
        fs.mkdirSync(capture, {recursive: true});
        await page.screenshot({path: path.join(capture, `${profile}-${stage}.png`), fullPage: true});
    }
}

async function run(profile, engine, options, testOffline) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, locale: 'en-US', colorScheme: 'dark'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const activate = selector => options.hasTouch ? page.locator(selector).tap() : page.locator(selector).click();
        const target = text => page.locator('#wk-target').filter({hasText: text}).waitFor();
        await post(page, 'workout/reset');
        if (testOffline) await post(page, 'fitness/api/fail');
        await open(page);
        if (testOffline) {
            await page.getByRole('alert').filter({hasText: 'Workout history could not load'}).waitFor();
            await checkLayout(page, profile, 'history-error');
            await post(page, 'fitness/api/ok');
            await activate('#wk-retry');
            await focus(page, 'wk-history');
        }
        await page.getByRole('button', {name: exercise, exact: true}).waitFor();
        // Validate the name before moving to the weight. Recent selections also work by keyboard or touch.
        await activate('#wk-start');
        await focus(page, 'wk-exercise');
        await page.getByRole('alert').filter({hasText: 'Enter an exercise name'}).waitFor();
        await page.waitForFunction(([selector, name, value]) => document.querySelector(selector)?.getAttribute(name) === value, ['#wk-exercise', 'aria-describedby', 'wk-start-error']);
        await activate('#wk-recent-0');
        await focus(page, 'wk-recent-0');
        await page.waitForFunction(name => document.querySelector('#wk-exercise')?.value === name, exercise);
        await activate('#wk-start');
        await focus(page, 'wk-start-kg');
        await page.waitForFunction(([selector, name, value]) => document.querySelector(selector)?.getAttribute(name) === value, ['#wk-start-kg', 'aria-invalid', 'true']);
        await page.getByText('25 kg × 8 reps', {exact: true}).waitFor();
        await activate('#wk-use-estimate');
        await focus(page, 'wk-use-estimate');
        await page.waitForFunction(() => document.querySelector('#wk-start-kg')?.value === '25');
        await page.locator('#wk-start-kg').fill('27.5');
        await checkLayout(page, profile, 'setup');
        const started = Math.floor(Date.now() / 1000);
        await activate('#wk-start');
        await focus(page, 'wk-reps-up');
        await target('15 kg × 6 reps at 4 RIR');
        await page.getByRole('heading', {name: 'Warm-up plan'}).locator('..').filter({hasText: /20 kg × 5 reps.*25 kg × 3 reps/s}).waitFor();
        await checkLayout(page, profile, 'warmup');
        await activate('#wk-log');
        await focus(page, 'wk-reps-up');
        await target('20 kg × 5 reps');
        await activate('#wk-skip');
        await focus(page, 'wk-reps-up');
        await target('25 kg × 3 reps');
        await activate('#wk-skip');
        await target('27.5 kg × 8 reps at 2 RIR');
        await focus(page, 'wk-reps-up');
        await page.keyboard.press('Space');
        await page.waitForFunction(() => document.getElementById('wk-reps')?.textContent === '9 reps');
        await focus(page, 'wk-reps-up');
        await settle(page);
        await page.keyboard.press('Shift+Tab');
        await focus(page, 'wk-reps-down');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.getElementById('wk-reps')?.textContent === '8 reps');
        await focus(page, 'wk-reps-down');
        await settle(page);
        await page.keyboard.press('Tab');
        await focus(page, 'wk-reps-up');
        await activate('#wk-kg-down');
        await page.waitForFunction(() => document.getElementById('wk-kg')?.textContent === '25 kg');
        await activate('#wk-kg-up');
        await page.waitForFunction(() => document.getElementById('wk-kg')?.textContent === '27.5 kg');
        await activate('#wk-rir-0');
        await focus(page, 'wk-rir-0');
        await page.waitForFunction(([selector, name, value]) => document.querySelector(selector)?.getAttribute(name) === value, ['#wk-rir-0', 'aria-pressed', 'true']);
        const transition = await page.locator('#wk-rir-0').evaluate(button => getComputedStyle(button).transitionDuration);
        assert.equal(transition.includes('0.16s'), options.reducedMotion !== 'reduce', profile + ' transition preference');
        await activate('#wk-rir--1');
        await focus(page, 'wk-rir--1');
        await page.waitForFunction(() => document.getElementById('wk-rir--1')?.getAttribute('aria-pressed') === 'true');
        await activate('#wk-log');
        await focus(page, 'wk-reps-up');
        await target('25 kg × 8 reps at 2 RIR');
        await page.waitForFunction(() => document.querySelector('#wk-kg')?.innerText === '25 kg');
        await checkLayout(page, profile, 'next-set');
        for (let i = 0; i < 3; i++) {
            await activate('#wk-reps-down');
            await page.waitForFunction(reps => document.getElementById('wk-reps')?.textContent === reps, `${7 - i} reps`);
        }
        await activate('#wk-log');
        await focus(page, 'wk-save');
        assert.equal(await page.locator('#wk-log').count(), 0, 'engine ended the exercise');
        await page.getByText('27.5 kg × 8 reps, Failed', {exact: true}).waitFor();
        await page.locator('#wk-note').fill('Bench two');
        await checkLayout(page, profile, 'review');
        if (testOffline) await post(page, 'fitness/api/fail');
        await activate('#wk-save');
        await focus(page, 'wk-saved');
        await page.locator('#wk-saved').filter({hasText: testOffline ? /Saved on this device/ : /Saved to your history/}).waitFor();
        await checkLayout(page, profile, 'saved');
        await activate('#wk-done');
        await focus(page, 'wk-start');
        if (testOffline) {
            assert.equal((await entries(page)).length, 1, 'offline save is still queued');
            await post(page, 'fitness/api/ok');
            await open(page);
            await page.getByRole('button', {name: exercise, exact: true}).waitFor();
            await page.getByText('Loading workout history').waitFor({state: 'hidden'});
        }
        const history = await entries(page);
        assert.equal(history.length, 2, 'one fixture entry and one new workout');
        const saved = history.find(entry => entry.data.note === 'Bench two');
        assert.ok(saved && saved.at >= started && saved.at <= Math.floor(Date.now() / 1000));
        // Each set keeps the plan it was lifted against (goal_*): the warm-up its own, so Past workouts can grade it.
        assert.deepEqual([saved.data.sets[0].goal_kg, saved.data.sets[0].goal_reps], [15, 6], 'the warm-up keeps its plan');
        const lifted = {...saved.data, sets: saved.data.sets.map(({goal_kg, goal_reps, goal_max, ...set}) => set)};
        assert.deepEqual(lifted, {
            exercise, note: 'Bench two',
            sets: [
                {kg: 15, reps: 6, rir: 4, warmup: true},
                {kg: 27.5, reps: 8, rir: -1, warmup: false},
                {kg: 25, reps: 5, rir: 2, warmup: false}
            ]
        });
        if (testOffline) {
            await page.locator('#wk-exercise').fill('Single-leg squat');
            await page.getByText('No workouts for this exercise.').waitFor();
            await page.locator('#wk-start-kg').fill('0');
            await activate('#wk-start');
            await target('0 kg × 8 reps at 2 RIR');
            await page.waitForFunction(([selector, name, value]) => document.querySelector(selector)?.getAttribute(name) === value, ['#wk-kg-down', 'aria-disabled', 'true']);
            for (let reps = 7; reps >= 0; reps--) {
                await activate('#wk-reps-down');
                await page.waitForFunction(value => document.getElementById('wk-reps')?.textContent === value, `${reps} reps`);
            }
            assert.equal(await page.locator('#wk-rir--1').getAttribute('aria-pressed'), 'true');
            assert.equal(await page.locator('#wk-rir-0').getAttribute('aria-disabled'), 'true');
            for (let reps = 1; reps <= 8; reps++) {
                await activate('#wk-reps-up');
                await page.waitForFunction(value => document.getElementById('wk-reps')?.textContent === value, `${reps} reps`);
            }
            await activate('#wk-rir-2');
            await focus(page, 'wk-rir-2');
            await activate('#wk-log');
            await activate('#wk-finish');
            await focus(page, 'wk-save');
            await activate('#wk-save');
            await focus(page, 'wk-saved');
            const manual = (await entries(page)).find(entry => entry.data.exercise === 'Single-leg squat');
            assert.deepEqual(manual?.data, {
                exercise: 'Single-leg squat', sets: [{kg: 0, reps: 8, rir: 2, warmup: false}]
            });
        }
        assert.deepEqual(errors, [], profile + ' page errors');
    } finally {
        await browser.close();
    }
}

const [only] = process.argv.slice(2);
runWithFixture(async () => {
    for (const [index, [name, engine, options]] of profiles.entries()) if (!only || name.startsWith(only)) await run(name, engine, options, index === 0);
}).then(() => console.log('PASS: workout logging on five emulated fitness profiles'))
    .catch(error => { console.error(error); process.exitCode = 1; });

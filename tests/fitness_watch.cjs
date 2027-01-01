'use strict';
// Fitness, the heart rate of a watch that sends it only after the workout (31 Dec 2026): Health Connect is a device like the others,
// past workouts get the heart rate it holds, the summary draws it when it arrives, and refusals, errors and empty stores say so.
// FAMILYHUB_LANGUAGE=hu runs it in Hungarian, FITNESS_CAPTURE=<folder> saves pictures, PROFILES=<names> picks devices.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./support/music_popup_fixture.cjs');
const openLift = require('./fitness_open.cjs');
const {pressMain} = require('./workout_steps.cjs');
const output = process.env.FITNESS_CAPTURE;
const language = process.env.FAMILYHUB_LANGUAGE || 'en', hungarian = require('../clients/FamilyHub.App/wwwroot/strings.hu.json');
const t = (text, ...values) => (language === 'hu' ? hungarian[text] ?? assert.fail('no Hungarian text: ' + text) : text)
    .replace(/\{(\d+)\}/g, (_, index) => values[index]);
const profiles = [
    ['windows-chromium', chromium, {viewport: {width: 1280, height: 720}}, [[1280, 720], [2000, 1100], [640, 800]]],
    ['mac-webkit', webkit, {...devices['Desktop Safari'], viewport: {width: 1280, height: 800}}, [[1280, 800], [850, 700]]],
    ['android-360', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 640}}, [[360, 640], [412, 840], [750, 342]]],
    ['iphone-webkit', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 760}}, [[390, 760], [375, 667], [750, 342]]],
];
const day = 86400, seconds = () => Math.floor(Date.now() / 1000);
const midnight = Math.floor(new Date().setHours(0, 0, 0, 0) / 1000), noon = midnight + day / 2;
const id = number => String(number).padStart(32, 'e');
// An exercise from its start to its last set; the watch is asked about exactly that time.
const lift = (exercise, from, minutes) => ({kind: 'lift', at: from, data: {exercise, day: 'push', note: 'kept', sets: [1, minutes * 60].map(after => ({kg: 40, reps: 8, rir: 2, warmup: false, at: from + after}))}});

async function check(name, engine, options, sizes) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark'}), errors = [];
        page.setDefaultTimeout(9000);
        page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
        const send = (route, data) => page.request.post(origin + '/fixture/' + route, data ? {data: JSON.stringify(data), headers: {'content-type': 'application/json'}} : {});
        const store = {on: true, allowed: false, answer: 'allow', watch: 'minutes', wait: 0, broken: false};
        const phone = async change => (await send('fitness/health', Object.assign(store, change))).json();
        const counts = async () => (await page.request.get(origin + '/fixture/fitness/health')).json();
        const list = async kind => (await page.request.get(origin + '/fixture/fitness/list/' + kind)).json();
        const at = target => page.locator('#' + target), press = target => options.hasTouch ? at(target).tap() : at(target).click();
        const focused = (target, step) => page.waitForFunction(target => document.activeElement?.id === target, target).catch(async () =>
            assert.fail(`${name}, ${step}: the focus is on ${await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName)}, expected ${target}`));
        const says = (target, text) => page.waitForFunction(([target, text]) => document.getElementById(target)?.textContent.trim() === text, [target, text]).catch(async () =>
            assert.fail(`${name}: #${target} says "${await at(target).textContent({timeout: 500}).catch(() => 'nothing')}", expected "${text}"`));
        const settle = () => page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation.effect?.getComputedTiming().endTime < 5000).map(animation => animation.finished.catch(() => {}))));
        const shoot = async label => { if (!output) return; fs.mkdirSync(output, {recursive: true}); await settle(); await page.screenshot({path: path.join(output, `${name}-${language}-${label}.png`)}); };
        // A line about the pressed card is on the screen, also on a low window, and on top of everything there.
        const visible = async (target, step) => {
            const seen = () => page.evaluate(target => {
                const box = document.getElementById(target).getBoundingClientRect(), top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
                return box.height > 0 && box.top >= 0 && box.bottom <= innerHeight + 1 && !!top?.closest('#' + target);
            }, target);
            for (const end = Date.now() + 3000; !await seen(); await page.waitForTimeout(100)) if (Date.now() > end) assert.fail(`${name}, ${step}: #${target} is out of sight`);
        };
        // At every size: nothing scrolls sideways, no text is cut, and the cards keep one height.
        // With reduced motion nothing slides in.
        const still = async target => {
            await page.emulateMedia({reducedMotion: 'reduce'});
            assert.equal(await page.locator(target).first().evaluate(node => getComputedStyle(node).animationName), 'none', `${name} ${target} holds still`);
            await page.emulateMedia({reducedMotion: null});
        };
        const fits = async label => {
            for (const [width, height] of sizes) {
                await page.setViewportSize({width, height});
                await settle();
                const found = await page.evaluate(() => {
                    const page = document.documentElement, cut = [...document.querySelectorAll('.fit-devices :is(b, small, button, p), .fit-heart-step :is(p, h2, button), .fit-summary :is(p, h2, b)')]
                        .filter(node => node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== 'inline' && !node.matches('.fit-visually-hidden')).map(node => node.id || node.textContent);
                    const rows = [...document.querySelectorAll('#fit-dev-found li, #fit-dev-found .fit-dev-scan:not(:empty)')].map(row => row.getBoundingClientRect()).filter(box => box.height);
                    return {wide: page.scrollWidth - page.clientWidth, cut, gaps: rows.slice(1).map((box, index) => Math.round(box.top - rows[index].bottom)),
                        heights: [...new Set([...document.querySelectorAll('.fit-dev-list > li')].map(row => Math.round(row.getBoundingClientRect().height)))].length};
                });
                assert.ok(found.wide <= 0 && found.cut.length === 0 && found.heights <= 1 && found.gaps.every(gap => gap === 8), `${name} ${label} at ${width}x${height}: ${JSON.stringify(found)}`);
                await shoot(`${label}-${width}x${height}`);
            }
            await page.setViewportSize(options.viewport);
        };
        const open = async () => {
            await page.goto(origin + '/outage/fitness');
            await at('fit-tile-lift').waitFor({timeout: 20000});
            await page.waitForFunction(() => !document.querySelector('.fit-loading'));
        };
        const openDevices = async () => { await press('fit-tile-settings'); await press('fit-set-devices'); await focused('fit-screen-title', 'Devices opens'); };
        const card = page.locator('.fit-dev-card', {has: page.locator('#fit-dev-health-connect-toggle')});
        const state = async (want, button) => {
            await page.waitForFunction(want => document.getElementById('fit-dev-health-connect-toggle')?.closest('li').dataset.state === want, want);
            await says('fit-dev-health-connect-toggle', t(button));
        };
        // Comes back from another app, such as the watch's.
        const comeBack = async () => { await send('window/behind'); await send('window/front'); };
        const saved = async (number, kind = 'lift') => (await list(kind)).find(entry => entry.id === id(number)).data;
        const until = async (what, test) => { for (const end = Date.now() + 9000; !await test(); await page.waitForTimeout(100)) if (Date.now() > end) assert.fail(`${name}: ${what}`); };

        // Two workouts and a run without a heart rate, one that has it, one typed in at home, and one from before the 30 days.
        // The run before this one left Health Connect added on this device.
        await send('preferences/forget/fitness-health-');
        await send('fitness/reset'); await send('fitness/seed/new'); await send('fitness/mode/slow-search');
        const history = [[1, lift('Bench press', noon - 2 * day, 10)], [2, lift('Overhead press', noon - 2 * day + 900, 8)], [3, lift('Squat', noon - 6 * day, 12)], [5, lift('Lunge', noon - 4 * day, 0.5)], [6, lift('Squat', noon - 40 * day, 12)]];
        for (const [number, entry] of history) await send('fitness/entry/' + id(number), entry);
        await send('fitness/entry/' + id(4), {kind: 'cardio', at: noon - 5 * day, data: {name: 'Treadmill run', seconds: 1500, kcal: 212.4, kg: 82.5, stoppedEarly: false}});
        const strap = lift('Barbell row', noon - 7 * day, 10);
        await send('fitness/entry/' + id(7), {...strap, data: {...strap.data, bpm_avg: 101, bpm_max: 120}});

        // A phone without Health Connect offers nothing of it.
        await phone({on: false});
        await open(); await openDevices();
        await press('fit-dev-add');
        await at('fit-dev-found-fixture-strap').waitFor();
        assert.equal(await page.getByText('Health Connect').count(), 0, name + ' without a store nothing is offered');

        // With it, the offer stands there while the search for devices still runs. The phone asks; a no is said beside the card, which stays.
        await phone({on: true, answer: 'refuse'});
        await open(); await openDevices();
        await press('fit-dev-add');
        await at('fit-dev-found-health-connect').waitFor();
        assert.equal(await at('fit-dev-found-fixture-strap').count(), 0, name + ' the offer does not wait for the search');
        assert.equal((await at('fit-dev-found-health-connect').innerText()).replace(/\s+/g, ' ').trim(), 'Health Connect ' + t('Heart rate from your watch, after the workout'), name + ' the offer says what it brings');
        assert.equal(await page.locator('.fit-dev-scan .fh-spinner').count(), 1, name + ' the search shows the shared spinner');
        await at('fit-dev-found-fixture-strap').waitFor();
        await fits('1-offer');
        await still('#fit-dev-found li');
        await press('fit-dev-found-health-connect');
        await focused('fit-dev-health-connect-toggle', 'adding Health Connect');
        await state('off', 'Connect');
        await says('fit-dev-note', t('FamilyHub may not read your heart rate yet. Tap Connect and allow it.'));
        await visible('fit-dev-note', 'after a refusal');
        assert.deepEqual(await counts(), {asked: 1, read: 0, opened: 0, allowed: false}, name + ' nothing is read without a yes');
        await fits('2-refused');
        await still('.fit-dev-card');

        // After two refusals a phone no longer asks. The first press says where it can still be allowed, on a low window too; the next one goes there.
        const [low, silent] = [sizes.reduce((one, other) => other[1] < one[1] ? other : one), t('Android no longer asks. Tap Connect to open Health Connect. There choose App permissions, then FamilyHub, and turn on Heart rate.')];
        await page.setViewportSize({width: low[0], height: low[1]});
        await phone({answer: 'silent'});
        await press('fit-dev-health-connect-toggle');
        await says('fit-dev-note', silent);
        await visible('fit-dev-note', 'the phone no longer asks');
        assert.equal((await counts()).opened, 0, name + ' the note comes before the phone\'s own page');
        await fits('2-not-asked');
        await press('fit-dev-health-connect-toggle');
        await until('the phone\'s own page opens', async () => (await counts()).opened === 1);
        await comeBack();
        await state('off', 'Connect');
        await says('fit-dev-note', silent);
        await focused('fit-dev-health-connect-toggle', 'back without a yes');

        // The dialog fails, then it opens slowly and brings a yes. Two quick presses ask once, and the focus stays on the button.
        await phone({answer: 'broken'});
        await press('fit-dev-health-connect-toggle');
        await says('fit-dev-error', t('Health Connect did not answer. Try again.'));
        await visible('fit-dev-error', 'after a failed dialog');
        await phone({answer: 'allow', wait: 700});
        await at('fit-dev-health-connect-toggle').focus();
        await page.keyboard.press('Enter');
        await state('connecting', 'Connecting');
        assert.equal(await at('fit-dev-health-connect-toggle').getAttribute('aria-disabled'), 'true', name + ' the busy button keeps its focus');
        await page.keyboard.press('Enter');
        await state('connected', 'Disconnect');
        await says('fit-dev-note', t('Looking up the heart rate of your workouts'));
        assert.equal(await page.locator('#fit-dev-note .fh-spinner').count(), 1, name + ' the lookup shows the shared spinner');
        await says('fit-dev-note', t('Heart rate added to {0} workouts.', 3));
        await visible('fit-dev-note', 'after the lookup');
        await focused('fit-dev-health-connect-toggle', 'after connecting');
        const after = await counts();
        assert.deepEqual([after.asked, after.read], [1, 3], name + ' one question to the person and one look per workout');
        const [bench, run] = [await saved(1), await saved(4, 'cardio')];
        assert.ok(bench.bpm_avg > 90 && bench.bpm_max >= bench.bpm_avg && bench.bpm_line.length >= 8 && bench.note === 'kept' && bench.sets.length === 2, `${name} the exercise keeps its sets and gets its heart rate ${JSON.stringify(bench)}`);
        assert.ok(run.bpm_line.length >= 20 && run.kcal === 212.4, `${name} so does the run ${JSON.stringify(run)}`);
        assert.ok((await saved(2)).bpm_avg && (await saved(3)).bpm_avg, name + ' and the other workout');
        assert.deepEqual([(await saved(5)).bpm_avg, (await saved(6)).bpm_avg, (await saved(7)).bpm_avg], [undefined, undefined, 101], name + ' the others stay as they are');
        await fits('3-connected');

        // Connected survives a new start. Every opening looks again for what is still without one: nothing here.
        await phone({wait: 0, allowed: true});
        await open(); await openDevices();
        await state('connected', 'Disconnect');
        assert.equal((await counts()).asked, 0, name + ' the phone is not asked again');
        // Taken back in the phone's settings, and given again.
        await phone({allowed: false}); await comeBack();
        await state('off', 'Connect');
        await phone({allowed: true}); await comeBack();
        await state('connected', 'Disconnect');
        await says('fit-dev-note', t('Your next workouts get the heart rate your watch measures.'));

        // A workout whose heart rate has not arrived: the note says what is missing, and goes on by itself after the watch's app shared it.
        await phone({watch: 'nothing'});
        await send('fitness/entry/' + id(8), lift('Bench press', noon - 3 * day, 10));
        await comeBack();
        await says('fit-dev-note', t("Health Connect has no heart rate for {0} of your workouts. Let your watch's app, such as Garmin Connect, share it there.", 1));
        await visible('fit-dev-note', 'nothing shared yet');
        await fits('4-nothing-shared');
        await phone({broken: true}); await comeBack();
        await says('fit-dev-error', t('The heart rate of your workouts could not be looked up. Fitness tries again when you open it.'));
        assert.equal((await at('fit-dev-note').innerText()).trim(), '', name + ' one line at a time');
        await phone({broken: false, watch: 'seconds'}); await comeBack();
        await says('fit-dev-note', t('Heart rate added to {0} workout.', 1));
        assert.equal((await saved(8)).bpm_line.length, 80, name + ' a watch that recorded every second gives the full line');
        assert.equal(await at('fit-dev-error').isVisible(), false, name + ' the error is gone');

        // Disconnect ends the reading and keeps the card; the bin takes it away and hands the focus on.
        await press('fit-dev-health-connect-toggle');
        await state('off', 'Connect');
        await focused('fit-dev-health-connect-toggle', 'Disconnect');
        assert.equal((await at('fit-dev-note').innerText()).trim(), '', name + ' the old line leaves');
        const reads = (await counts()).read;
        await comeBack(); await page.waitForTimeout(400);
        assert.equal((await counts()).read, reads, name + ' nothing is read any more');
        await press('fit-dev-health-connect-toggle');
        await state('connected', 'Disconnect');
        await press('fit-dev-health-connect-forget');
        await card.waitFor({state: 'detached'});
        await focused('fit-dev-add', 'the bin');
        // Bluetooth is off: the offer stays usable beside the error.
        await send('fitness/mode/no-bluetooth');
        await press('fit-dev-add');
        await says('fit-dev-error', t('Turn Bluetooth on and try again.'));
        await at('fit-dev-found-health-connect').waitFor();
        await fits('5-no-bluetooth');

        // Someone else on this phone decides for themselves.
        await press('fit-dev-found-health-connect');
        await state('connected', 'Disconnect');
        await send('next-user/june');
        await open(); await openDevices();
        assert.equal(await card.count(), 0, name + ' another person has no Health Connect card');
        await send('next-user/fixture');
        await open(); await openDevices();
        await state('connected', 'Disconnect');
        await press('fit-dev-health-connect-forget');
        await focused('fit-dev-add', 'the bin again');
        // Chosen while the search still runs: the choice ends it, and no list or "No devices found" comes up under the new card.
        await send('fitness/mode/slow-search');
        await press('fit-dev-add');
        await page.locator('.fit-dev-scan .fh-spinner').waitFor();
        await press('fit-dev-found-health-connect');
        await state('connected', 'Disconnect');
        await at('fit-dev-found').waitFor({state: 'hidden', timeout: 1000});
        await page.waitForTimeout(1700);
        assert.deepEqual([await at('fit-dev-found').isVisible(), await at('fit-dev-add').getAttribute('aria-expanded')], [false, 'false'], name + ' the search ended with the choice');
        await focused('fit-dev-health-connect-toggle', 'chosen while the search ran');
        await press('fit-dev-health-connect-forget');
        await focused('fit-dev-add', 'the bin once more');

        // The step before a workout offers it as well; its button then says Start workout.
        await phone({watch: 'nothing', allowed: false});
        // An exercise right before, long enough to be looked up. In the first minutes of a day there is none. This morning's workout has its heart rate.
        const [early, morning] = [seconds() - 900, seconds() - 4 * 3600], today = early > midnight + 60;
        if (today) await send('fitness/entry/' + id(9), lift('Bench press', early, 10));
        if (morning > midnight + 60) {
            const done = lift('Squat', morning, 10);
            await send('fitness/entry/' + id(10), {...done, data: {...done.data, bpm_avg: 111, bpm_max: 131, bpm_line: [0, 111, 300, 131, 600, 101]}});
        }
        await open(); await openLift(page);
        for (let left = await page.locator('.fit-ex-card').count(); left > 1; left = await page.locator('.fit-ex-card').count()) {
            await press('fit-sum-exercises-down');
            await page.waitForFunction(left => document.querySelectorAll('.fit-ex-card').length < left, left);
        }
        await press('fit-start-day');
        await focused('fit-heart-title', 'the heart rate step');
        assert.equal((await page.locator('.fit-heart-help').innerText()).trim(), t('Garmin: turn on Broadcast heart rate on the watch. For other watches add Health Connect: their heart rate joins the workout afterwards.'));
        await says('fit-heart-start', t('Start without heart rate'));
        await press('fit-dev-add');
        await at('fit-dev-found-fixture-strap').waitFor();
        await fits('6-step');
        await still('.fit-heart-step');
        await press('fit-dev-found-health-connect');
        await state('connected', 'Disconnect');
        await says('fit-heart-start', t('Start workout'));
        await focused('fit-dev-health-connect-toggle', 'adding it in the step');
        await fits('7-step-connected');
        await press('fit-heart-start');
        await page.locator('.wk-stage').waitFor();
        const end = page.locator('.wk-stage:has(.wk-finished) #wk-end:not([aria-disabled="true"])');
        for (let step = 0; step < 400 && !await end.count(); step++) {
            for (const target of ['wk-sheet-save', 'wk-pr-continue', 'wk-set-done'])
                if (await at(target).count()) { if (target === 'wk-set-done') await pressMain(page); else await at(target).dispatchEvent('click').catch(() => {}); break; }
            await page.waitForTimeout(100);
        }
        await end.dispatchEvent('click');
        await page.locator('.fit-summary').waitFor();
        await focused('fit-screen-title', 'the summary');
        assert.equal(await page.locator('.fit-summary .hr-chart').count(), 0, name + ' the watch has not sent this workout yet, and the summary shows no other one');
        assert.deepEqual((await page.locator('.fit-summary-stats dd').allInnerTexts()).filter(number => ['111', '131'].includes(number.trim())), [], name + ' nor the numbers of this morning');
        await shoot('8-summary-before');
        if (today) {
            // The watch synced while the summary was open: the line appears, screen readers hear it, and the focus stays.
            await phone({allowed: true, watch: 'seconds'}); await comeBack();
            await page.locator('.fit-summary .hr-chart').waitFor();
            assert.equal(await page.locator('.fit-summary [role="status"]').textContent(), t('Heart rate added'), name + ' the arrival is announced');
            assert.equal(await page.locator('.fit-summary > .hr-chart').evaluate(node => getComputedStyle(node).animationName), 'hr-open', name + ' the line comes in softly');
            await still('.fit-summary > .hr-chart');
            await focused('fit-screen-title', 'the arrival of the heart rate');
            await fits('9-summary');
        } else console.log('SKIPPED', name, 'the summary, because the day has just begun');

        // With Health Connect and no strap the next workout starts without the step. Past workouts draw the line.
        await open();
        await press('fit-tile-history');
        await page.locator('.fit-hist-day').first().waitFor();
        await page.locator('.fit-hist-day', {hasText: /./}).nth(today ? 1 : 0).click();
        await page.locator('.hr-chart').first().waitFor();
        await shoot('10-past-workout');
        await open(); await openLift(page);
        await until('today opens again', async () => await at('fit-start-day').count() === 1);
        await press('fit-start-day');
        await page.locator('.wk-stage').waitFor();
        assert.equal(await page.locator('.fit-heart-step').count(), 0, name + ' no step for someone whose watch sends it later');
        assert.deepEqual(errors, [], name + ' no page errors');
        console.log('PASS', name, language, 'Health Connect as a device, past workouts, the step before a workout and its summary');
    } catch (error) {
        if (output) await browser.contexts()[0]?.pages()[0]?.screenshot({path: path.join(output, `${name}-${language}-failed.png`)}).catch(() => {});
        throw error;
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    const chosen = process.env.PROFILES?.split(',');
    for (const [name, engine, options, sizes] of profiles.filter(([name]) => !chosen || chosen.includes(name))) await check(name, engine, options, sizes);
}).catch(error => { console.error(error); process.exitCode = 1; });

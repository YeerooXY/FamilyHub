// Timed exercises on the workout stage: a farmer carry has a weight and seconds, battle ropes only seconds. Start gives time to get ready,
// Stop asks how it went with the counted seconds, and the overview, the summary and past workouts show seconds.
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
    ['android-chrome-360', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 700}}],
    ['iphone-webkit-390', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 760}}]
];

async function run(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const post = (route, data) => page.request.post(origin + '/fixture/fitness/' + route,
            data ? {data: JSON.stringify(data), headers: {'content-type': 'application/json'}} : {});
        const list = kind => page.request.get(origin + '/fixture/fitness/list/' + kind).then(response => response.json());
        const text = async selector => (await page.locator(selector).innerText()).replace(/\s+/g, ' ').trim();
        // A rolling number holds its reels and then its whole value, so the value is the last word.
        const is = async (selector, value, label) => {
            await page.waitForFunction(([target, expected]) => (' ' + document.querySelector(target)?.innerText.replace(/\s+/g, ' ').trim()).toLowerCase().endsWith(' ' + expected.toLowerCase()), [selector, value], {timeout: 4000}).catch(() => {});
            assert.ok((' ' + await text(selector)).toLowerCase().endsWith(' ' + value.toLowerCase()), `${name} ${label}: ${await text(selector)}`);
        };
        const focused = async (id, label) => {
            await page.waitForFunction(expected => document.activeElement?.id === expected, id, {timeout: 3000}).catch(() => {});
            assert.equal(await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName), id, `${name} ${label}`);
        };
        const settle = () => page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation.effect?.getComputedTiming().endTime < 5000)
            .map(animation => animation.finished.catch(() => {}))));
        const shoot = async label => { if (!output) return; fs.mkdirSync(output, {recursive: true}); await settle(); await page.screenshot({path: path.join(output, `${name}-${label}.png`)}); };
        // Nothing on the stage is cut or overlaps: the ring, the plates and the button keep to their own space inside the window.
        const fits = async label => {
            await settle();
            const issues = await page.evaluate(() => {
                const box = selector => document.querySelector(selector)?.getBoundingClientRect();
                const parts = ['.wk-nums', '.wk-hold', '.wk-stage .fit-plates', '#wk-set-done'].map(selector => [selector, box(selector)]).filter(([, rect]) => rect);
                const found = [];
                for (let at = 1; at < parts.length; at++) if (parts[at][1].top < parts[at - 1][1].bottom - 1) found.push(`${parts[at][0]} over ${parts[at - 1][0]}`);
                if (parts.at(-1)[1].bottom > innerHeight) found.push('button below the window');
                if (document.documentElement.scrollWidth > document.documentElement.clientWidth) found.push('sideways scroll');
                return found;
            });
            assert.deepEqual(issues, [], `${name} ${label}`);
        };
        const running = () => page.waitForFunction(() => /^0:0[1-9]/.test(document.getElementById('wk-hold-time')?.textContent ?? ''), null, {timeout: 12000});

        await post('reset'); await post('seed/new');
        const setup = (await list('setup'))[0];
        await post('entry/' + setup.id, {kind: 'setup', at: setup.at, data: {...setup.data, days: [0, 1, 2, 3, 4, 5, 6], exercises: {arms: ['farmer-carry'], core: ['battle-ropes']}}});
        // This week's plan was saved with reps, before carries were timed.
        const monday = new Date(); monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
        const week = [monday.getFullYear(), monday.getMonth() + 1, monday.getDate()].map(part => String(part).padStart(2, '0')).join('-');
        await post('entry/' + 'd'.repeat(32), {kind: 'plan', at: Math.floor(Date.now() / 1000), data: {week, days: [0, 1, 2, 3, 4, 5, 6].map(day => ({day, type: 'hypertrophy',
            items: [{exercise: 'farmer-carry', sets: 3, reps: 8, kg: 17.5, rest_s: 30}, {exercise: 'battle-ropes', sets: 3, reps: 30, kg: 0, rest_s: 30}]}))}});
        // The last carry was logged in reps, before carries were timed: its weight counts and its reps stay reps.
        await post('entry/' + 'c'.repeat(32), {kind: 'lift', at: Math.floor(Date.now() / 1000) - 3 * 86400,
            data: {exercise: 'Farmer carry', sets: [{kg: 17.5, reps: 15, rir: 2, warmup: false}]}});
        await page.goto(origin + '/outage/fitness');
        await page.locator('#fit-tile-lift').waitFor({timeout: 20000});
        await page.waitForFunction(() => !document.querySelector('.fit-loading'));
        await openLift(page);
        await page.locator('.fit-ex-card').nth(1).waitFor();
        const names = (await page.locator('.fit-ex-card b').allInnerTexts()).map(item => item.trim());
        assert.deepEqual([...names].sort(), ['Battle ropes', 'Farmer carry'], name + ' both are planned');
        const at = names.indexOf('Farmer carry');
        await page.locator('.fit-ex-card').nth(at).click();
        const table = page.locator('.fit-ex').nth(at).locator('.fit-sets');
        assert.deepEqual((await table.locator('thead th').allInnerTexts()).map(item => item.trim().toLowerCase()), ['set', 'kg', 'seconds'], name + ' the carry is planned in kilos and seconds');
        assert.deepEqual((await table.locator('tbody tr').first().locator('td').allInnerTexts()).map(item => item.trim()), ['17.5', '40'], name + ' at the last weight, in seconds although the saved plan was in reps');
        await shoot('1-plan');
        await page.locator('.fit-ex-card').nth(at).click();
        await page.locator('#fit-start-day').click();
        await page.locator('#fit-heart-start').click();
        await page.locator('.wk-stage').waitFor();
        // The fixture's floating player would take the clicks; the app lets the lifter move it away.
        await page.addStyleTag({content: '.fixture-player { display:none !important; }'});

        for (let exercise = 0; exercise < 2; exercise++) {
            const carry = names[exercise] === 'Farmer carry', seconds = carry ? '0:40' : '0:30';
            await is('#wk-exercise', names[exercise], 'the exercise');
            if (await page.locator('#wk-rest').count()) { await page.locator('#wk-set-done').click(); await is('#wk-set-done', 'Cancel', 'Start set starts the clock'); await page.locator('#wk-set-done').click(); }
            await is('#wk-set-done', 'Start', 'a timed set starts on Start');
            await is('#wk-num-reps', seconds, 'the planned time');
            assert.equal(await page.locator('#wk-num-kg').count(), carry ? 1 : 0, name + ' only a carry has a weight');
            assert.equal(await page.locator('.wk-reserve').count(), 0, name + ' no reps in reserve');
            assert.equal(await page.locator('.wk-figure').count(), 1, name + ' the drawing shows before the start');
            await fits('ready'); await shoot(`2-ready-${exercise}`);
            // The start can be called off, by keyboard too, and focus stays on the button.
            await page.locator('#wk-set-done').focus();
            await page.keyboard.press('Enter');
            await is('.wk-hold .wk-rest-label', 'Get ready', 'the lead');
            await fits('getting ready');
            await page.keyboard.press('Space');
            await is('#wk-set-done', 'Start', 'the start is called off');
            await focused('wk-set-done', 'focus stays');
            await page.locator('#wk-set-done').click();
            await running();
            await is('#wk-set-done', 'Stop', 'the running set stops on Stop');
            await fits('running'); await shoot(`3-running-${exercise}`);
            if (exercise === 0) {
                // A pause holds the time.
                await page.locator('#wk-back').click();
                await page.locator('#wk-resume').waitFor();
                const held = await text('#wk-hold-time');
                await page.waitForTimeout(2200);
                assert.equal(await text('#wk-hold-time'), held, name + ' a pause holds the time');
                await page.locator('#wk-resume').click();
                await page.waitForFunction(before => document.getElementById('wk-hold-time').textContent !== before, held, {timeout: 4000});
            }
            await page.locator('#wk-set-done').click();
            await page.locator('#wk-sheet-save').waitFor();
            await is('#wk-sheet-reps-name', 'Seconds completed', 'the sheet asks for seconds');
            const counted = Number((await text('#wk-sheet-reps')).split(' ').at(-1));
            assert.ok(counted >= 1 && counted < 12, `${name} the counted time is filled in (${counted})`);
            assert.equal(await page.locator('#wk-sheet-kg').count(), carry ? 1 : 0, name + ' a weight only for the carry');
            assert.equal(await page.locator('[id^="wk-sheet-rir"]').count(), 0, name + ' no reps in reserve on the sheet');
            // Steps of five from the counted time.
            const goal = carry ? 40 : 30;
            for (let value = Math.floor(counted / 5) * 5 + 5; ; value += 5) { await page.locator('#wk-sheet-reps-up').click(); await is('#wk-sheet-reps', String(value), 'five seconds a step'); if (value >= goal + 5) break; }
            await page.locator('#wk-sheet-reps-down').click();
            await is('#wk-sheet-reps', String(goal), 'five seconds back');
            await shoot(`4-sheet-${exercise}`);
            await page.locator('#wk-sheet-save').click();
            await page.locator('#wk-rest').waitFor();
            const label = await page.locator('.wk-stage button.fit-plate').first().getAttribute('aria-label');
            assert.equal(label, carry ? 'Set 1: 17.5 kg, 40 s, as planned' : 'Set 1: 30 s, as planned', name + ' the plate');
            if (exercise === 0) {
                await page.locator('#wk-overview-open').click();
                const figures = (await page.locator('.wk-stage [role="dialog"]').innerText()).replace(/\s+/g, ' ');
                assert.match(figures, /3 × 40 s/); assert.match(figures, /3 × 30 s/);
                await shoot('5-overview');
                await focused('wk-overview-close', 'the overview takes focus');
                await page.keyboard.press('Escape');
                await focused('wk-overview-open', 'the overview returns focus');
            }
            // The other two sets, a second each, are short of the time.
            for (let set = 2; set <= 3; set++) {
                await page.locator('#wk-set-done').click();
                await running();
                await page.locator('#wk-set-done').click();
                await page.locator('#wk-sheet-save').click();
                await page.locator('#wk-sheet-save').waitFor({state: 'detached'});
            }
            await page.locator('#wk-end:not([aria-disabled="true"])').waitFor({timeout: 9000});
            if (exercise === 0) await page.locator('#wk-next').click(); else await page.locator('#wk-end').click();
        }

        const lifts = (await list('lift')).filter(entry => entry.data.timed);
        assert.equal(lifts.length, 2, name + ' both are saved as timed');
        const saved = lifts.find(entry => entry.data.exercise === 'Farmer carry').data;
        assert.deepEqual([saved.sets[0].kg, saved.sets[0].reps, saved.sets[0].goal_reps, saved.sets.length], [17.5, 40, 40, 3], name + ' the saved carry');
        assert.ok(saved.sets[2].kg < 17.5, name + ' a set well short lowers the weight');

        await page.locator('#fit-summary-done').waitFor();
        const summary = (await page.locator('.fit-summary').innerText()).replace(/\s+/g, ' ');
        assert.match(summary, /17\.5 kg × 40 s/); assert.match(summary, /30, \d+, \d+ s/);
        await shoot('6-summary');
        // Past workouts: seconds for the timed carry, reps for the old one.
        await page.goto(origin + '/outage/fitness');
        await page.locator('#fit-tile-history').click();
        await page.locator('.fit-hist-day').first().click();
        const row = page.locator('.fit-done-ex').filter({hasText: 'Farmer carry'});
        assert.match(await row.innerText(), /17\.5 kg × 40 s/, name + ' past workouts');
        await row.click();
        await page.locator('#fit-hist-set-0').waitFor();
        assert.doesNotMatch(await text('#fit-hist-hero'), /Estimated max|Total kg/i, name + ' no estimated max for seconds');
        await shoot('7-history');
        await page.locator('#fit-hist-set-0').click();
        await page.locator('#fit-set-edit[open]').waitFor();
        assert.match(await text('#fit-set-edit'), /Weight 17\.5 kg.*Seconds 40/, name + ' a carry is corrected in kilos and seconds');
        await shoot('8-correct');
        await page.locator('#fit-set-edit-close').click();
        await focused('fit-hist-set-0', 'the correction returns focus');
        await page.locator('#fit-back').click(); await page.locator('.fit-done-ex').first().waitFor();
        await page.locator('#fit-back').click();
        await page.locator('.fit-hist-day').nth(1).click();
        assert.match(await page.locator('.fit-done-ex').innerText(), /17\.5 kg × 15(?! ?s)/, name + ' the old carry stays in reps');
        assert.deepEqual(errors, [], name + ' no page errors');
        console.log('PASS', name, 'timed sets on the stage, the sheet, the summary and past workouts');
    } finally { await browser.close(); }
}

const [only] = process.argv.slice(2);
runWithFixture(async () => { for (const profile of profiles.filter(([name]) => !only || name.startsWith(only))) await run(...profile); })
    .catch(error => { console.error(error); process.exitCode = 1; });

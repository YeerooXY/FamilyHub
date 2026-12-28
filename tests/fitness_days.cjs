// Fitness, concept A (20 Dec 2026): the week's workouts to pick from with what changed since last time, sets as plates that can be
// corrected during and after a workout, a celebration that never covers Next, the summary before the cool-down, and Past workouts
// by day (a day opens to its exercises, an exercise to its sets, Back returns focus to what was opened). Checked on four profiles,
// with reduced motion, and for sideways scroll at every size.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const openLift = require('./fitness_open.cjs');
const {pressMain} = require('./workout_steps.cjs');
const output = process.env.FITNESS_CAPTURE;

const sideways = [750, 342];
const profiles = [
    ['windows-1280', chromium, {viewport: {width: 1280, height: 900}}, [[1280, 720], [1920, 1080]]],
    ['mac-webkit-1280', webkit, {...devices['Desktop Safari'], viewport: {width: 1280, height: 800}}, [[1280, 800]]],
    ['android-chrome-390', chromium, {...devices['Pixel 7'], viewport: {width: 390, height: 760}}, [[390, 760], [360, 700], sideways]],
    ['iphone-webkit-390', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 760}}, [[390, 760], [375, 667], sideways]]
];
const now = () => Math.floor(Date.now() / 1000);
const set = (kg, reps, goal = [kg, reps], warmup = false) => ({kg, reps, rir: 2, warmup, goal_kg: goal[0], goal_reps: goal[1]});

async function run(name, engine, options, sizes) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark'});
        const errors = [];
        page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
        const post = (route, data) => page.request.post(origin + '/fixture/fitness/' + route,
            data ? {data: JSON.stringify(data), headers: {'content-type': 'application/json'}} : {});
        const list = kind => page.request.get(origin + '/fixture/fitness/list/' + kind).then(response => response.json());
        const text = async selector => (await page.locator(selector).innerText()).replace(/\s+/g, ' ').trim();
        const focused = async (id, label) => {
            await page.waitForFunction(expected => document.activeElement?.id === expected, id, {timeout: 4000}).catch(() => {});
            assert.equal(await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName), id, `${name} ${label}`);
        };
        const settle = () => page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation.effect?.getComputedTiming().endTime < 5000)
            .map(animation => animation.finished.catch(() => {}))));
        const shoot = async label => { if (!output) return; fs.mkdirSync(output, {recursive: true}); await settle(); await page.screenshot({path: path.join(output, `${name}-${label}.png`)}); };
        // No screen scrolls sideways at any size (compared with clientWidth, as Chromium widens innerWidth on phones).
        const fits = async label => {
            for (const [width, height] of sizes) {
                await page.setViewportSize({width, height});
                await settle();
                const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
                assert.ok(wide <= 0, `${name} ${label} at ${width}x${height} scrolls sideways by ${wide}px`);
            }
            await page.setViewportSize(options.viewport);
        };
        // From the workout, Back leads to the three choices.
        const openChoices = async () => { await page.locator('#fit-back').click(); await page.locator('#fit-start-choose').click(); };
        const open = async () => {
            await page.goto(origin + '/outage/fitness');
            await page.locator('#fit-tile-lift').waitFor({timeout: 20000});
            await page.waitForFunction(() => !document.querySelector('.fit-loading'));
        };

        // A week of training before today: the bench press twice, and a cardio run and a weigh-in that stay out of the workouts.
        await post('reset'); await post('seed/new');
        const day = 86400, noon = Math.floor(new Date().setHours(12, 0, 0, 0) / 1000); // Near midnight, minutes before now are another date.
        // Yesterday's bench press and run have a heart rate over time, last week's bench press only its numbers; as do yesterday's push-ups.
        const lifts = [[8, 'Bench press', [set(20, 8, [20, 8], true), set(40, 8), set(40, 8), set(40, 6)], {bpm_avg: 119, bpm_max: 141}], [1, 'Bench press', [set(42.5, 8), set(42.5, 9, [42.5, 8]), set(42.5, 7, [42.5, 8])], {bpm_avg: 128, bpm_max: 157, bpm_line: [0, 96, 60, 118, 120, 141, 180, 122, 240, 152, 270, 157, 330, 131, 420, 126]}],
            [1, 'Push-up', [set(0, 12), set(0, 10)], {bpm_avg: 112, bpm_max: 130}]];
        for (const [index, [ago, exercise, sets, heart]] of lifts.entries())
            await post('entry/' + String(index + 1).padStart(32, 'a'), {kind: 'lift', at: noon - ago * day + index * 600, data: {exercise, sets, day: 'push', ...heart}});
        await post('entry/' + '1'.padStart(32, 'c'), {kind: 'cardio', at: noon - day + 18000, data: {name: 'Treadmill run', seconds: 1500, kcal: 212.4, kg: 82.5, stoppedEarly: false, bpm_avg: 142, bpm_max: 171, bpm_line: [0, 92, 200, 128, 500, 149, 520, 0, 700, 140, 1000, 171, 1300, 155, 1500, 138]}});

        // The plan: Back from the day leads to the other workouts; each day of the week is one of them.
        await open();
        await openLift(page);
        await page.locator('.fit-ex-card').first().waitFor();
        const title = await text('#fit-screen-title');
        await openChoices();
        await page.locator('.fit-choose-card').first().waitFor();
        assert.equal(await page.locator('[id^="fit-choose-day-"]').count(), 7, `${name} every lift day can be chosen`);
        const today = await page.locator('.fit-choose-card[aria-current="true"]').getAttribute('id');
        // Push day (today may be another workout): the bench press says what changed since last time, then today's choice returns.
        await page.locator('[id^="fit-choose-day-"]', {hasText: 'Push'}).first().click();
        await focused('fit-screen-title', 'the chosen day takes focus at its title');
        await page.waitForFunction(() => /Bench press/.test(document.querySelector('.fit-plan')?.innerText || ''));
        // Every fourth week the first workout is a max check: one set, not compared with last time.
        assert.match(await text('.fit-plan'), /Bench press ([45] sets, [^]*?Last time: ?(\+|−|Same)|Max check, )/, `${name} the bench press says what changed since last time`);
        await shoot('1-plan');
        await openChoices();
        await page.locator('#' + today).click();
        await focused('fit-screen-title', 'and so does the first day');
        assert.equal(await text('#fit-screen-title'), title, `${name} today's workout returns`);
        await fits('the plan');

        // The workout: plates under the drawing. The celebration and Next never show together. A done plate opens its set;
        // Cancel keeps it and returns focus, Save changes it and the saved exercise.
        await page.evaluate(() => {
            window.__both = false;
            new MutationObserver(() => { if (document.querySelector('.wk-cheer') && document.querySelector('#wk-next')) window.__both = true; })
                .observe(document.body, {subtree: true, childList: true});
        });
        await page.locator('#fit-start-day').click();
        // A strap measures this workout, so its summary draws the heart rate.
        await page.waitForFunction(() => document.activeElement?.id === 'fit-heart-title');
        if (await page.locator('.fit-heart-step .fit-dev-card').count() === 0) {
            await page.locator('#fit-dev-add').click();
            await page.locator('#fit-dev-found-fixture-strap').click();
        }
        await page.locator('.fit-heart-step .fit-dev-bpm').waitFor();
        await page.locator('#fit-heart-start').click();
        await page.locator('.wk-stage .fit-plates li').first().waitFor();
        assert.ok(await page.locator('.wk-stage .fit-plates li[data-now]').count() === 1, `${name} one plate is current`);
        for (let step = 0; step < 400 && !(await page.locator('#wk-next').count()); step++) {
            for (const id of ['wk-sheet-save', 'wk-pr-continue', 'wk-set-done'])
                if (await page.locator('#' + id).count()) { if (id === 'wk-set-done') await pressMain(page); else await page.locator('#' + id).dispatchEvent('click').catch(() => {}); break; }
            if (step === 6) await shoot('2-stage');
            await page.waitForTimeout(120);
        }
        await page.locator('#wk-next:not([aria-disabled="true"])').waitFor({timeout: 9000});
        assert.equal(await page.evaluate(() => window.__both), false, `${name} the celebration never covers Next`);
        // A max check is one set, so its record page can still be open here.
        if (await page.locator('#wk-pr-continue').count()) await page.locator('#wk-pr-continue').dispatchEvent('click');
        const plate = page.locator('.wk-finished .fit-plates button.fit-plate').last();
        const plateId = await plate.getAttribute('id');
        await plate.click();
        await page.locator('#wk-sheet-cancel').waitFor();
        assert.match(await text('#wk-sheet-title'), /^Set \d+$/, `${name} the sheet names the set`);
        await page.locator('#wk-sheet-cancel').dispatchEvent('click');
        await focused(plateId, 'Cancel returns focus to the plate');
        const before = Number(await page.locator(`#${plateId} b`).innerText());
        await plate.click();
        await page.locator('#wk-sheet-rir-0').waitFor();
        assert.equal(await page.locator('.wk-rir-steps [role="radio"]').count(), 5, `${name} five reserve choices`);
        await page.locator('#wk-sheet-rir-0').click();
        await focused('wk-sheet-rir-0', 'zero reserve keeps focus');
        // The click focuses the button at once; the checked state follows when the app has drawn it.
        await page.locator('#wk-sheet-rir-0[aria-checked="true"]').waitFor({timeout: 5000});
        await page.locator('#wk-sheet-rir--1').click();
        await focused('wk-sheet-rir--1', 'Failed keeps focus');
        // The click focuses the button at once; the checked state follows when the app has drawn it.
        await page.locator('#wk-sheet-rir--1[aria-checked="true"]').waitFor({timeout: 5000});
        await shoot('2-failure-choice');
        await page.locator('#wk-sheet-reps-up').dispatchEvent('click');
        await page.locator('#wk-sheet-save').dispatchEvent('click');
        await focused(plateId, 'Save returns focus to the plate');
        await page.locator('#wk-next:not([aria-disabled="true"])').waitFor({timeout: 9000});
        await shoot('3-done');
        const exercise = (await text('#wk-exercise'));
        const saved = (await list('lift')).filter(entry => entry.data.exercise === exercise && entry.at > now() - 3600);
        assert.equal(saved.length, 1, `${name} the correction replaces the saved exercise`);
        const index = Number(plateId.split('-').pop());
        assert.equal(saved[0].data.sets[index].reps, before + 1, `${name} the server has the corrected set`);
        assert.equal(saved[0].data.sets[index].rir, -1, `${name} the server distinguishes failure from zero reserve`);
        assert.match(await page.locator(`#${plateId}`).getAttribute('aria-label'), /Failed/, `${name} the plate names failure`);

        // Finish: the summary, then the cool-down.
        await page.locator('#wk-end').dispatchEvent('click');
        await page.locator('.fit-summary').waitFor();
        await focused('fit-screen-title', 'the summary takes focus at its title');
        assert.equal(await page.locator('.fit-summary .fit-done-ex').count(), 1, `${name} the summary lists today's exercise`);
        assert.match(await text('.fit-summary-stats'), /Minutes[\s\S]*Sets[\s\S]*kcal/i, `${name} the summary adds up the day`);
        const heart = await page.evaluate(() => {
            const box = selector => document.querySelector('.fit-summary ' + selector).getBoundingClientRect(), dot = box('.hr-peak'), line = box('.hr-stroke');
            return {charts: document.querySelectorAll('.fit-summary .hr-chart').length, height: box('.hr-area').height, onLine: Math.abs(dot.top + 6 - line.top) < 4,
                text: document.querySelector('.hr-head').innerText, tiles: document.querySelector('.fit-summary-stats').innerText};
        });
        assert.ok(heart.charts === 1 && heart.height > 100 && heart.onLine && /^\s*1\d\d/.test(heart.text), `${name} the summary draws the heart rate ${JSON.stringify(heart)}`);
        assert.doesNotMatch(heart.tiles, /bpm/i, `${name} the average shows once`);
        // Finish rests on the bottom edge of the screen (above a desktop player), painted on top, and the last row scrolls clear of it: always on phones, and on any
        // window shorter than the summary.
        const phone = options.viewport.width <= 520;
        for (const height of [options.viewport.height, 420]) {
            await page.setViewportSize({width: options.viewport.width, height});
            await settle();
            const finish = await page.evaluate(() => {
                const main = document.querySelector('main'), button = document.getElementById('fit-summary-done'), bar = button.parentElement;
                const top = () => { const box = button.getBoundingClientRect(); return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('#fit-summary-done') === button; };
                main.scrollTop = 0;
                const tall = main.scrollHeight > main.clientHeight + 1, gap = Math.round(main.getBoundingClientRect().bottom - bar.getBoundingClientRect().bottom), first = top();
                main.scrollTop = main.scrollHeight;
                const last = [...document.querySelectorAll('.fit-summary > :not(.fit-summary-actions)')].at(-1).getBoundingClientRect().bottom;
                const result = {tall, gap, first, end: top(), clear: last <= bar.getBoundingClientRect().top + 1, width: Math.round(button.getBoundingClientRect().width)};
                main.scrollTop = 0;
                return result;
            });
            assert.ok(height > 420 || finish.tall, `${name} a ${height} px window is shorter than the summary`);
            assert.ok((!phone && !finish.tall || Math.abs(finish.gap) <= 2) && finish.first && finish.end && finish.clear && finish.width === 280, `${name} Finish rests at the bottom edge at ${height} px ${JSON.stringify(finish)}`);
            if (height === 420) await shoot('4-summary-short');
        }
        await page.setViewportSize(options.viewport);
        await shoot('4-summary');
        await fits('the summary');
        await page.locator('#fit-summary-done').click();
        await page.locator('.fit-page[data-screen="stretch"]').waitFor();

        // Past workouts: one card per day; the run and the weigh-in are on their own tabs.
        await open();
        await page.locator('#fit-tile-history').click();
        await page.locator('.fit-hist-day').first().waitFor();
        assert.equal(await page.locator('.fit-hist-day').count(), 3, `${name} three days, one card each`);
        assert.doesNotMatch(await text('.fit-hist-panel'), /Treadmill|Weigh-in/, `${name} workouts only`);
        await shoot('5-history');
        await fits('Past workouts');
        await page.locator('#fit-hist-tab-workouts').focus();
        await page.keyboard.press('ArrowRight');
        await focused('fit-hist-tab-activities', 'the arrow key moves to Activities');
        assert.match(await text('.fit-hist-panel'), /Treadmill run[\s\S]*142 bpm average/, `${name} the run is under Activities with its heart rate`);
        // A run with a saved heart rate opens its line under the row; the same button closes it.
        const run = page.locator('.fit-run-open'), chart = page.locator('.fit-list .hr-chart');
        await run.focus(); await page.keyboard.press('Enter');
        await chart.waitFor();
        assert.equal(await run.getAttribute('aria-expanded'), 'true', `${name} the run says it is open`);
        assert.match(await text('.fit-list .hr-head'), /142 Avg bpm/, `${name} the past run shows its average`);
        assert.equal(await text('.fit-list .hr-peak'), '171', `${name} the past run marks its highest point`);
        assert.ok((await page.locator('.fit-list .hr-peak b').boundingBox()).height < 30, `${name} the highest number stays on one line`);
        assert.deepEqual([await chart.locator('.hr-stroke:not(.hr-gap)').count(), await chart.locator('.hr-gap').count()], [2, 1], `${name} the gap is dotted`);
        await page.waitForTimeout(450);
        const spot = await page.locator('#fit-run-heart').boundingBox();
        await page.mouse.move(spot.x + 2, spot.y + spot.height / 2);
        assert.match(await text('.fit-list .hr-read'), /^0:00 92 bpm$/, `${name} the pointer reads a past run`);
        await shoot('5-run-heart');
        await fits('a past run');
        await run.focus(); await page.keyboard.press(' ');
        await chart.waitFor({state: 'detached'});
        await focused(await run.getAttribute('id'), 'closing the run keeps focus');
        await page.locator('#fit-hist-tab-workouts').click();
        const card = page.locator('.fit-hist-day').nth(1);
        const cardId = await card.getAttribute('id');
        await card.click();
        await focused('fit-screen-title', 'a day takes focus at its title');
        assert.match(await text('#fit-screen-title'), /Push day/, `${name} the day keeps its workout's name`);
        assert.equal(await page.locator('.fit-done-ex').count(), 2, `${name} the day lists its exercises`);
        assert.match(await text('.fit-summary-stats'), /kg/i, `${name} the day shows its numbers`);
        assert.deepEqual([await text('.hr-head'), await text('.hr-peak')], ['128 Avg bpm', '157'], `${name} the day draws its heart rate, without the evening run`);
        assert.deepEqual([await page.locator('.hr-gap').count(), await page.locator('.hr-mean').count()], [1, 1], `${name} a dotted line leads to the average of an exercise without readings`);
        await shoot('6-day');
        await fits('a day');
        await page.locator('#fit-hist-ex-0').click();
        await page.locator('#fit-hist-set-0').waitFor();
        await focused('fit-screen-title', 'an exercise takes focus at its title');
        assert.match(await text('.fit-plates'), /42,5|42\.5/, `${name} each plate shows its weight`);
        assert.equal(await page.locator('.fit-hist-sets, table').count(), 0, `${name} the sets are listed once, as plates`);
        assert.match(await text('.fit-summary-stats'), /Heaviest set/i, `${name} the exercise shows its numbers`);
        assert.deepEqual([await text('.hr-head'), await text('.hr-peak')], ['128 Avg bpm', '157'], `${name} the exercise draws its heart rate`);
        await shoot('7-exercise');
        await fits('an exercise');
        await page.locator('#fit-hist-set-2').click();
        await page.locator('#fit-set-edit[open]').waitFor();
        await page.locator('#fit-set-edit-reps-up').click();
        await page.locator('#fit-set-edit-save').click();
        await page.locator('#fit-set-edit').waitFor({state: 'detached'});
        await focused('fit-hist-set-2', 'a corrected set returns focus to its plate');
        const fixed = (await list('lift')).find(entry => entry.id === '2'.padStart(32, 'a'));
        assert.equal(fixed?.data.sets[2].reps, 8, `${name} the server has the corrected set`);
        assert.deepEqual([fixed.data.bpm_avg, fixed.data.bpm_max, fixed.data.bpm_line?.length], [128, 157, 16], `${name} a corrected set keeps the heart rate`);
        await page.locator('#fit-back').click();
        await focused('fit-hist-ex-0', 'Back returns to the exercise');
        await page.locator('#fit-back').click();
        await focused(cardId, 'Back returns to the day');
        // A workout saved before the line was kept shows its average and highest as numbers.
        await page.locator('.fit-hist-day').nth(2).click();
        await focused('fit-screen-title', 'the older day takes focus at its title');
        assert.match(await text('.fit-summary-stats'), /119 Avg bpm 141 Max bpm/i, `${name} an older workout shows its heart rate as numbers`);
        assert.equal(await page.locator('.hr-chart').count(), 0, `${name} an older workout has no line`);
        await page.locator('#fit-back').click();

        // Reduced motion: the cards and plates appear without moving; the record flame stops.
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.locator('#fit-hist-tab-weighins').click(); await page.locator('#fit-hist-tab-workouts').click();
        const moving = await page.evaluate(() => [...document.querySelectorAll('.fit-hist-days li, .fit-plate-bar, .fit-skull-flame')].flatMap(node => node.getAnimations()).length);
        assert.equal(moving, 0, `${name} nothing moves under reduced motion`);
        await page.emulateMedia({reducedMotion: 'no-preference'});

        assert.deepEqual(errors, [], `${name} no page errors`);
        console.log('PASS', name, 'day picker, plates and corrections, summary, past workouts by day');
    } finally { await browser.close(); }
}

const [only] = process.argv.slice(2);
runWithFixture(async () => { for (const profile of profiles.filter(([name]) => !only || name.startsWith(only))) await run(...profile); })
    .catch(error => { console.error(error); process.exitCode = 1; });

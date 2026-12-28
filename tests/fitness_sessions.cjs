// Fitness: what a saved session changes. A finished exercise shows on every screen at once and after reopening, changes made while
// the server is down are kept and sent later, how the lifter feels changes the day, other activities can be added, changed and
// removed, the weigh-in's buttons stay in the window, and Hungarian shows its own exercise names and decimal commas.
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
    ['windows-1280', chromium, {viewport: {width: 1280, height: 900}}, [[1280, 720], [1280, 900], [1920, 1080]]],
    ['mac-webkit-1280', webkit, {...devices['Desktop Safari'], viewport: {width: 1280, height: 800}}, [[1280, 800], [850, 900]]],
    ['android-chrome-390', chromium, {...devices['Pixel 7'], viewport: {width: 390, height: 760}}, [[390, 760], [360, 700], sideways]],
    ['iphone-webkit-390', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 760}}, [[390, 760], [375, 667], sideways]]
];
const now = () => Math.floor(Date.now() / 1000);
const set = (kg, reps) => ({kg, reps, rir: 2, warmup: false});
const weekday = (new Date().getDay() + 6) % 7;

async function screen(browser, options) {
    const page = await fixturePage(browser, {...options, colorScheme: 'dark'});
    const errors = [];
    page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
    const post = (route, data) => page.request.post(origin + '/fixture/fitness/' + route,
        data ? {data: JSON.stringify(data), headers: {'content-type': 'application/json'}} : {});
    const list = kind => page.request.get(origin + '/fixture/fitness/list/' + kind).then(response => response.json());
    return {
        page, errors, post, list,
        text: async selector => (await page.locator(selector).innerText()).replace(/\s+/g, ' ').trim(),
        // Focus moves after the render, so wait for it and then report where it is.
        async focus(id, label) {
            await page.waitForFunction(expected => document.activeElement?.id === expected, id, {timeout: 3000}).catch(() => {});
            assert.equal(await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName), id, label);
        },
        async open() {
            await page.goto(origin + '/outage/fitness');
            await page.locator('#fit-tile-lift').waitFor({timeout: 20000});
            await page.waitForFunction(() => !document.querySelector('.fit-loading'));
        },
        async go(tile) { if (tile === 'lift') await openLift(page); else await page.locator('#fit-tile-' + tile).click(); await page.locator('#fit-screen-title').waitFor(); },
        // Up to Home, through the three choices when the day was open.
        async back() { await page.locator('#fit-back').click(); await page.locator('#fit-start-choose, #fit-tile-lift').first().waitFor(); if (await page.locator('#fit-start-choose').count()) await page.locator('#fit-back').click(); await page.locator('#fit-tile-lift').waitFor(); },
        // Past workouts on one of its tabs; the workouts tab lists days, which open to their exercises.
        async history(tab) { await this.go('history'); if (tab) { await page.locator('#fit-hist-tab-' + tab).click(); await page.locator(`#fit-hist-tab-${tab}[aria-selected="true"]`).waitFor(); } },
        async day() { await page.locator('.fit-hist-day').first().click(); await page.locator('.fit-done-ex').first().waitFor(); return page.locator('.fit-done-ex').allInnerTexts(); },
        async leaveDay() { await page.locator('#fit-back').click(); await page.locator('.fit-hist-tabs').waitFor(); await this.back(); },
        // The server gets a change in the background; wait until it has it.
        async sent(kind, matches, label) {
            for (const end = Date.now() + 8000; Date.now() < end; await page.waitForTimeout(150)) if ((await list(kind)).some(matches)) return;
            assert.fail(label + ' reaches the server: ' + JSON.stringify(await list(kind)));
        },
        sets: () => page.locator('.fit-ex-card small').allInnerTexts().then(all => all.reduce((sum, line) => sum + Number(line.match(/^\d+/)?.[0] ?? 1), 0)),
        async shoot(name, label) {
            if (!output) return;
            fs.mkdirSync(output, {recursive: true});
            // Pictures show the settled screen; loops such as the flame keep going.
            await page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation.effect?.getComputedTiming().endTime < 5000)
                .map(animation => animation.finished.catch(() => {}))));
            await page.screenshot({path: path.join(output, `${name}-${label}.png`)});
        }
    };
}
const pressed = (page, id) => page.locator('#' + id).getAttribute('aria-pressed');
const press = async (page, id, value = 'true') => { await page.locator('#' + id).click(); await page.locator(`#${id}[aria-pressed="${value}"]`).waitFor(); };
// Nothing on the sheet is wider than the sheet, Save is inside the window, and each row's label is level with its control.
const sheetFits = page => page.evaluate(async () => {
    const sheet = document.getElementById('fit-act-sheet'), save = document.getElementById('fit-act-save');
    await Promise.all(sheet.getAnimations().map(animation => animation.finished.catch(() => {})));
    const middle = node => { const box = node.getBoundingClientRect(); return (box.top + box.bottom) / 2; };
    const uneven = Math.max(...[...sheet.querySelectorAll('.fit-act-row')].map(row => Math.abs(middle(row.firstElementChild) - middle(row.lastElementChild))));
    return {wide: sheet.scrollWidth - sheet.clientWidth, uneven, below: Math.max(0, Math.round(save.getBoundingClientRect().bottom - innerHeight))};
});

// Every set done as planned, until the exercise is finished and the next one is offered.
async function finishExercise(page) {
    for (let step = 0; step < 400 && !(await page.locator('#wk-next').count()); step++) {
        for (const id of ['wk-sheet-save', 'wk-pr-continue', 'wk-set-done'])
            if (await page.locator('#' + id).count()) { if (id === 'wk-set-done') await pressMain(page); else await page.locator('#' + id).dispatchEvent('click').catch(() => {}); break; }
        await page.waitForTimeout(120);
    }
    // Saving ends by itself: Next and Finish workout open up again.
    for (const id of ['wk-next', 'wk-end']) await page.locator(`#${id}:not([aria-disabled="true"])`).waitFor({timeout: 9000});
}

async function run(name, engine, options, sizes) {
    const browser = await engine.launch();
    try {
        const app = await screen(browser, options), {page, post} = app;

        // Weigh-in: Save and Later are in the window at every size, without scrolling.
        await post('reset'); await post('seed/old');
        for (const [days, kg] of [[33, 81.8], [26, 81], [19, 80.6], [12, 79.9]]) await post(`weigh/${days}/${kg}`);
        await page.goto(origin + '/outage/fitness');
        await page.locator('#fit-weigh-ruler[data-ready="true"]').waitFor({timeout: 20000});
        for (const [width, height] of sizes) {
            await page.setViewportSize({width, height});
            const weigh = await page.evaluate(async () => {
                const dialog = document.getElementById('fit-weigh-dialog');
                await Promise.all(dialog.getAnimations().map(animation => animation.finished.catch(() => {})));
                return {scroll: dialog.scrollHeight - dialog.clientHeight, below: Math.round(document.getElementById('fit-weigh-save').getBoundingClientRect().bottom) - innerHeight};
            });
            assert.ok(weigh.scroll <= 1 && weigh.below <= 0, `${name} ${width}x${height} weigh-in buttons stay in the window ${JSON.stringify(weigh)}`);
        }
        await page.setViewportSize(options.viewport);

        // Set up today with yesterday as the only lift day: today rests, and nothing from before the goal is made up.
        await post('reset'); await post('seed/new');
        const [setup] = await app.list('setup');
        await post('entry/' + setup.id, {kind: 'setup', at: setup.at, data: {...setup.data, days: [(weekday + 6) % 7]}});
        await app.open();
        assert.match(await app.text('.fit-today'), /^Rest day Next workout .*Start workout$/, name + ' Home names the next workout on a rest day');
        await app.go('lift');
        assert.equal(await app.text('#fit-screen-title'), 'Rest day', name + ' the first day is a rest day');
        assert.equal(await page.locator('.fit-makeup').count(), 0, name + ' nothing is made up from before the goal');
        // A rest day offers another activity; Escape returns to the button, and a saved one is announced.
        await page.locator('#fit-activity-add').click();
        await app.focus('fit-act-cycling', name + ' the sheet focuses the chosen sport');
        for (const [width, height] of sizes) {
            await page.setViewportSize({width, height});
            const fit = await sheetFits(page);
            assert.ok(fit.wide <= 1 && fit.below === 0 && fit.uneven <= 1.5, `${name} ${width}x${height} the activity sheet fits ${JSON.stringify(fit)}`);
        }
        await page.setViewportSize(options.viewport);
        await app.shoot(name, '1-activity-sheet');
        await page.keyboard.press('Escape');
        await app.focus('fit-activity-add', name + ' Escape returns to Add an activity');
        await page.keyboard.press('Enter');
        await app.focus('fit-act-cycling', name + ' Enter opens the sheet');
        await page.locator('#fit-act-hard').focus();
        await page.keyboard.press('Space');
        await page.locator('#fit-act-hard[aria-pressed="true"]').waitFor();
        await page.locator('#fit-act-minutes-up').click();
        await page.locator('#fit-act-minutes').filter({hasText: '35'}).waitFor();
        await page.locator('#fit-act-km').fill('2000');
        await page.locator('#fit-act-save').click();
        await page.locator('#fit-act-error:not([hidden])').waitFor();
        await app.focus('fit-act-km', name + ' a wrong distance focuses its field');
        await page.locator('#fit-act-km').fill('12,5');
        await page.keyboard.press('Enter');
        await page.locator('#fit-act-sheet').waitFor({state: 'detached'});
        await app.focus('fit-activity-add', name + ' saving returns to Add an activity');
        assert.equal(await app.text('.fit-saved-note'), 'Activity saved', name + ' the save is announced');
        await app.sent('activity', entry => entry.data.sport === 'cycling' && entry.data.effort === 'hard' && entry.data.seconds === 2100 && entry.data.km === 12.5, name + ' the bike ride');
        await app.back();

        // Past workouts: the ride can be changed and removed. A failed removal keeps the sheet open and says what to do.
        await app.history('activities');
        const row = page.locator('.fit-row-open');
        assert.match(await app.text('.fit-list li[data-open]'), /^Cycling 35 min, 12\.5 km, \d+ kcal/, name + ' the ride is listed');
        const rowId = await row.getAttribute('id');
        await row.click();
        await page.locator('#fit-act-walking').click();
        assert.equal(await page.locator('#fit-act-km').inputValue(), '12.5', name + ' the sheet opens with the saved distance');
        await page.locator('#fit-act-save').click();
        await page.locator('#fit-act-sheet').waitFor({state: 'detached'});
        await app.focus(rowId, name + ' changing returns to the row');
        assert.match(await app.text('.fit-list li[data-open]'), /^Walking 35 min/, name + ' the change shows at once');
        assert.equal((await app.list('activity')).length, 1, name + ' a change replaces the entry');
        await post('api/fail');
        await row.click();
        await page.locator('#fit-act-remove').click();
        await app.focus('fit-act-keep', name + ' Remove asks once more');
        await page.locator('#fit-act-remove-yes').click();
        await page.locator('#fit-act-error:not([hidden])').waitFor();
        assert.match(await app.text('#fit-act-error'), /Check your connection and try again/, name + ' a failed removal explains itself');
        await post('api/ok');
        await page.locator('#fit-act-remove-yes').click();
        await page.locator('#fit-act-sheet').waitFor({state: 'detached'});
        await app.focus('fit-screen-title', name + ' removing hands focus to the title');
        assert.equal(await row.count(), 0, name + ' the removed ride is gone');
        assert.equal((await app.list('activity')).length, 0, name + ' the server removed it');

        // How the lifter feels: one choice at a time, each changes the sets, and choosing it again returns to the usual plan.
        await post('reset'); await post('seed/new');
        await app.open(); await app.go('lift');
        await page.locator('.fit-ex-card').first().waitFor();
        const usual = await app.sets();
        assert.deepEqual([await pressed(page, 'fit-light'), await pressed(page, 'fit-strong')], ['false', 'false'], name + ' neither is chosen at first');
        await press(page, 'fit-light');
        const light = await app.sets();
        assert.ok(light < usual, `${name} under the weather lowers the sets (${usual} to ${light})`);
        await app.shoot(name, '2-under-the-weather');
        await press(page, 'fit-strong');
        assert.equal(await pressed(page, 'fit-light'), 'false', name + ' the two exclude each other');
        assert.ok(await app.sets() >= usual, name + ' a strong day is not an easier one');
        assert.match(await page.locator('#fit-strong').evaluate(node => getComputedStyle(node).backgroundImage), /gradient/, name + ' Feeling strong burns');
        await app.shoot(name, '3-feeling-strong');
        await press(page, 'fit-strong', 'false');
        assert.equal(await app.sets(), usual, name + ' the usual plan comes back');
        await press(page, 'fit-light');
        await app.sent('plan', entry => entry.data.days.some(day => day.light === true), name + ' under the weather');

        // One of the exercises, done as planned: it counts everywhere without reopening Fitness.
        const planned = await page.locator('.fit-ex-card').count();
        const exercise = await app.text('.fit-ex-card >> nth=0 >> b');
        await page.locator('#fit-start-day').click();
        // Start workout opens the heart rate step first: it offers to add a strap or watch, and its button says what will happen.
        const start = page.locator('#fit-heart-start');
        await page.waitForFunction(() => document.activeElement?.id === 'fit-heart-title');
        // Paired devices are kept per device, and the host shares them between profiles: one paired elsewhere connects by itself.
        if (await page.locator('.fit-heart-step .fit-dev-card').count() === 0) {
            assert.equal((await start.textContent()).trim(), 'Start without heart rate', name + ' with no heart rate the button says so');
            await page.locator('#fit-dev-add').click();
            await page.locator('#fit-dev-found-fixture-strap').click();
        }
        await page.locator('.fit-heart-step .fit-dev-bpm').waitFor();
        await page.waitForFunction(() => document.getElementById('fit-heart-start')?.textContent.trim() === 'Start workout');
        const step = await page.evaluate(() => { const box = document.getElementById('fit-heart-start').getBoundingClientRect();
            return {inside: box.bottom <= innerHeight + 1, top: document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.id === 'fit-heart-start',
                scroll: document.scrollingElement.scrollHeight <= innerHeight + 1}; });
        assert.ok(step.inside && step.top && step.scroll, name + ' the start button sits on screen, on top, with no page scroll ' + JSON.stringify(step));
        await page.waitForTimeout(400);
        await app.shoot(name, '0-heart-step');
        await start.click();
        await page.locator('.wk-stage').waitFor();
        assert.ok(await page.locator('.wk-stat-heart').count() === 1, name + ' the workout shows the heart rate');
        // Five readings, one a second, are enough for an average.
        await page.waitForTimeout(5500);
        await finishExercise(page);
        await app.sent('lift', entry => entry.data.exercise === exercise && entry.data.light === true, name + ' the lighter exercise');
        const beats = (await app.list('lift')).find(entry => entry.data.exercise === exercise).data;
        assert.ok(beats.bpm_avg >= 116 && beats.bpm_avg <= beats.bpm_max && beats.bpm_max <= 164, name + ' the exercise is saved with its heart rate ' + JSON.stringify([beats.bpm_avg, beats.bpm_max]));
        assert.ok(beats.bpm_line?.length >= 10 && beats.bpm_line.length % 2 === 0, name + ' and with its line ' + JSON.stringify(beats.bpm_line));
        // The next exercise opens with the rest that is left, and its dots have their own colours, the current one too.
        await page.locator('#wk-next').click();
        await page.locator('#wk-rest').waitFor();
        assert.equal(await app.text('#wk-set-done'), 'Start set', name + ' the rest before the next exercise can be skipped');
        await app.shoot(name, '3-rest-before-next');
        await page.locator('#wk-set-done').dispatchEvent('click');
        await page.locator('#wk-rest').waitFor({state: 'detached'});
        const workingNow = page.locator('.wk-stage .fit-plates li[data-now]:not([data-intensity="warmup"])');
        for (let i = 0; i < 6 && !(await workingNow.count()); i++) {
            if (await page.locator('#wk-rest').count()) { await page.locator('#wk-set-done').dispatchEvent('click'); await page.locator('#wk-rest').waitFor({state: 'detached'}); }
            await page.locator('#wk-set-done').dispatchEvent('click');
            await page.locator('#wk-sheet-save').waitFor();
            await page.locator('#wk-sheet-save').dispatchEvent('click');
            await page.locator('#wk-sheet-save').waitFor({state: 'detached'});
            await page.locator('#wk-rest').waitFor();
        }
        await workingNow.waitFor();
        // Plates: the current one keeps its own colour (a copy marked done shows it) and is wider than the others.
        const dots = await page.evaluate(async () => {
            const list = [...document.querySelectorAll('.wk-stage .fit-plates li:not([data-intensity="warmup"])')];
            await Promise.all(list.flatMap(dot => dot.querySelector('.fit-plate-bar').getAnimations()).map(animation => animation.finished.catch(() => {})));
            const bar = dot => dot.querySelector('.fit-plate-bar');
            const probe = dot => { const copy = dot.cloneNode(true); copy.removeAttribute('data-now'); copy.dataset.done = 'true'; bar(copy).style.transition = bar(copy).style.animation = 'none'; dot.parentNode.append(copy); const colour = getComputedStyle(bar(copy)).backgroundColor; copy.remove(); return colour; };
            const now = list.find(dot => dot.dataset.now), other = list.find(dot => !dot.dataset.now);
            return {now: getComputedStyle(bar(now)).backgroundColor, own: probe(now), size: bar(now).offsetWidth, rest: bar(other).offsetWidth};
        });
        assert.equal(dots.now, dots.own, name + ' the current dot keeps its own colour');
        assert.ok(dots.size > dots.rest, name + ' the current dot is larger');
        await app.shoot(name, '3-current-dot');
        // The muscles button opens the body drawing with this exercise's muscles lit, named beside it, and fits the window.
        await page.locator('#wk-muscles').click();
        const sheet = page.locator('.wk-muscle-sheet');
        await sheet.locator('.fit-body [data-key="primary"] dd').waitFor();
        assert.ok(await sheet.locator('.fit-fig [data-fill="primary"]').count() > 0, name + ' the main muscles are lit');
        assert.ok((await sheet.locator('.fit-body [data-key="primary"] dd').textContent()).trim().length > 0, name + ' the info sheet names the main muscles');
        const box = await sheet.boundingBox(), view = page.viewportSize();
        assert.ok(box.y >= 0 && box.y + box.height <= view.height + 1, `${name} the info sheet fits the window (${Math.round(box.y)}+${Math.round(box.height)} of ${view.height})`);
        assert.ok(await sheet.locator('#wk-muscles-close').isVisible(), name + ' Close stays visible');
        await page.waitForTimeout(400);
        await app.shoot(name, '3-info-muscles');
        await page.waitForFunction(() => document.activeElement?.id === 'wk-muscles-close', null, {timeout: 8000})
            .catch(async () => assert.fail(name + ' focus is on ' + await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120))));
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => document.activeElement?.id === 'wk-muscles');
        const head = await page.evaluate(() => { const box = id => document.getElementById(id).getBoundingClientRect(), title = box('wk-exercise');
            const card = document.querySelector('.wk-card').getBoundingClientRect();
            return {left: box('wk-muscles').left - card.left, right: card.right - box('wk-info').right, middle: title.left + title.width / 2 - card.left - card.width / 2, clear: title.left >= box('wk-muscles').right - 1 && title.right <= box('wk-info').left + 1}; });
        assert.ok(Math.abs(head.left - head.right) < 2 && Math.abs(head.middle) < 1 && head.clear, name + ' the name is centred between the two round buttons ' + JSON.stringify(head));
        // The overview lists the day's exercises with the current one marked, fits the window, and hands focus back to its button.
        await page.locator('#wk-overview-open').click();
        const overview = page.locator('.wk-overview');
        await overview.locator('.wk-overview-row').first().waitFor();
        assert.ok(await overview.locator('.wk-overview-row').count() > 1, name + ' the overview lists the day');
        assert.equal(await overview.locator('.wk-overview-row[data-state="current"]').count(), 1, name + ' one exercise is current');
        await page.waitForFunction(() => document.activeElement?.id === 'wk-overview-close');
        await page.waitForFunction(() => document.querySelector('.wk-overview').getAnimations().every(animation => animation.playState !== 'running'));
        const sheetBox = await overview.boundingBox(), viewBox = page.viewportSize();
        assert.ok(sheetBox.y >= 0 && sheetBox.y + sheetBox.height <= viewBox.height + 1, name + ' the overview fits the window');
        const closeHit = await page.evaluate(() => { const box = document.getElementById('wk-overview-close').getBoundingClientRect();
            return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('#wk-overview-close') !== null; });
        assert.ok(closeHit, name + ' Close is painted on top, clear of the music bar');
        await page.waitForTimeout(400);
        await app.shoot(name, '3-overview');
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => document.activeElement?.id === 'wk-overview-open');
        await page.locator('#wk-back').click();
        await page.locator('#wk-quit').click();
        const lift = async when => {
            await page.locator('#fit-start-day').waitFor();
            assert.equal(await app.text('#fit-start-day'), 'Next exercise', `${name} Lift goes on with the next exercise ${when}`);
            assert.equal(await page.locator('.fit-ex[data-done="true"]').count(), 1, `${name} the finished exercise is ticked ${when}`);
        };
        const everywhere = async when => {
            assert.match(await app.text('.fit-today'), new RegExp(`1 of ${planned} exercises done Start workout`), `${name} Home shows how far the workout is ${when}`);
            await app.history();
            assert.ok((await app.day()).some(line => line.startsWith(exercise)), `${name} Past workouts lists it ${when}`);
            await app.leaveDay(); await app.go('results');
            assert.equal(await app.text('#fit-week-days b'), '1', `${name} Results counts the day ${when}`);
            assert.ok(Number(await app.text('#fit-week-kcal b')) > 0, `${name} lifting burns calories ${when}`);
            await app.back(); await app.go('records');
            assert.match(await app.text('.fit-rec-card >> nth=0'), new RegExp('^' + exercise), `${name} Records has it ${when}`);
            await app.back();
        };
        await lift('after leaving');
        await app.back(); await everywhere('at once');
        await app.open(); await everywhere('after reopening');
        await app.go('lift'); await lift('after reopening');

        // A change while the server is down is shown, named as waiting, kept after reopening and sent once the server answers.
        const before = await app.sets();
        await post('api/fail');
        await page.locator('#fit-sum-sets-up').click();
        await page.locator('#fit-plan-unsent:not(:empty)').waitFor({timeout: 12000});
        assert.equal(await app.text('#fit-plan-unsent'), 'Saved on this device. It uploads when the server answers.', name + ' a waiting change says so');
        const more = await app.sets();
        assert.ok(more > before, name + ' the added sets show');
        await app.shoot(name, '4-waiting');
        await app.back(); await app.history('activities');
        await page.locator('#fit-activity-add').click();
        await page.locator('#fit-act-swimming').click();
        await page.locator('#fit-act-save').click();
        await page.locator('#fit-act-sheet').waitFor({state: 'detached', timeout: 12000});
        assert.match(await app.text('.fit-saved-note'), /^Saved on this device/, name + ' a waiting activity says so');
        assert.equal(await page.locator('.fit-row-open').count(), 1, name + ' a waiting activity is listed');
        await post('api/ok');
        await app.open();
        await app.sent('activity', entry => entry.data.sport === 'swimming', name + ' the waiting activity');
        await app.go('lift');
        await page.locator('.fit-ex-card').first().waitFor();
        assert.equal(await app.sets(), more, name + ' the added sets are there after reopening');
        await app.back();

        // Three more exercises, a run and the swim on the same day are still one training day.
        const extra = [['lift', {exercise: 'Deadlift', sets: [set(80, 5)]}], ['lift', {exercise: 'Push-up', sets: [set(0, 12), set(0, 10)]}],
            ['lift', {exercise: 'Barbell row', sets: [set(40, 8)]}], ['cardio', {name: 'Treadmill run', seconds: 1500, kcal: 212.4, kg: 82.5, stoppedEarly: false}]];
        for (const [index, [kind, data]] of extra.entries()) await post('entry/' + String(index + 1).padStart(32, '0'), {kind, at: now() - 60, data});
        await app.open(); await app.go('results');
        assert.equal(await app.text('#fit-week-days b'), '1', name + ' one day is one training day');
        assert.equal(await app.text('#fit-week-cardio b'), '55', name + ' the run and the swim add up');
        await app.shoot(name, '5-results');
        await app.back(); await app.history();
        const rows = await app.day();
        assert.ok(rows.some(line => /^Push-up\s+12, 10 reps/.test(line)), name + ' push-ups show reps without a weight: ' + rows.join(' / '));
        assert.deepEqual(app.errors, [], name + ' no page errors');
        console.log('PASS', name, 'weigh-in sizes, rest day, activities, how the lifter feels, saving and results');
    } finally { await browser.close(); }
}

async function hungarian(name, engine, options) {
    const browser = await engine.launch();
    try {
        const app = await screen(browser, options), {page, post} = app;
        await post('reset'); await post('seed/new');
        for (const [index, data] of [{exercise: 'Bench press', sets: [set(42.5, 8), set(42.5, 7)]}, {exercise: 'Push-up', sets: [set(0, 12)]}].entries())
            await post('entry/' + String(index + 1).padStart(32, '0'), {kind: 'lift', at: now() - 86400, data});
        await app.open();
        for (const [tile, expected] of [['history', /Fekvenyomás[\s\S]*42,5 kg × 8/], ['weighins', /82,5 kg/], ['records', /Fekvenyomás[\s\S]*Fekvőtámasz/], ['results', /82,5 kg/]]) {
            if (tile === 'history') await app.history(), await app.day();
            else if (tile === 'weighins') await app.history('weighins');
            else await app.go(tile);
            await page.locator('.fit-done-ex, .fit-list li, .fit-rec-card, .fit-resultsum section').first().waitFor();
            const text = await app.text('.fit-page');
            assert.match(text, expected, `${name} ${tile} in Hungarian`);
            assert.doesNotMatch(text, /Bench press|Push-up|\d\.\d/, `${name} ${tile} has no English names or decimal points`);
            await app.shoot(name, 'hu-' + tile);
            if (tile === 'history') await app.leaveDay(); else await app.back();
        }
        await app.go('lift');
        assert.deepEqual((await page.locator('.fit-feel button').allInnerTexts()).map(label => label.trim()), ['Gyengélkedem', 'Erősnek érzem magam'], name + ' how you feel in Hungarian');
        // One long word keeps to its line: a name is never cut in the middle of a word.
        const cut = await page.evaluate(() => [...document.querySelectorAll('.fit-ex-card b')].filter(name => name.textContent.split(' ').some((word, at, all) => {
            const start = all.slice(0, at).join(' ').length + (at ? 1 : 0), range = document.createRange();
            range.setStart(name.firstChild, start); range.setEnd(name.firstChild, start + word.length);
            return range.getClientRects().length > 1;
        })).map(name => name.textContent));
        assert.deepEqual(cut.filter(text => /^(Fekvenyomás|Fekvőtámasz)$/.test(text)), [], name + ' exercise names stay whole');
        assert.deepEqual(app.errors, [], name + ' no page errors');
        console.log('PASS', name, 'Hungarian names and numbers');
    } finally { await browser.close(); }
}

const [only] = process.argv.slice(2);
const chosen = profiles.filter(([name]) => !only || name.startsWith(only));
(async () => {
    if (process.env.FAMILYHUB_LANGUAGE !== 'hu') await runWithFixture(async () => { for (const profile of chosen) await run(...profile); });
    // Hungarian needs a host of its own; one that is already running keeps the language it started with.
    if (process.env.POPUP_URL && process.env.FAMILYHUB_LANGUAGE !== 'hu') return;
    process.env.FAMILYHUB_LANGUAGE = 'hu';
    while (!process.env.POPUP_URL && await fetch(origin + '/fixture/update-check').then(() => true, () => false)) await new Promise(resolve => setTimeout(resolve, 100));
    await runWithFixture(async () => { for (const profile of chosen) await hungarian(...profile); });
})().catch(error => { console.error(error); process.exitCode = 1; });

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const openLift = require('./fitness_open.cjs');
const {pressMain} = require('./workout_steps.cjs');
const output = process.env.FITNESS_CAPTURE;

const profiles = [
    ['windows-1280', chromium, {viewport: {width: 1280, height: 900}}],
    ['mac-webkit-850', webkit, {...devices['Desktop Safari'], viewport: {width: 850, height: 900}}],
    ['android-chrome-390', chromium, {...devices['Pixel 7'], viewport: {width: 390, height: 844}}],
    ['iphone-webkit-390', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 844}}]
];
const focusedId = page => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
const expectFocus = async (page, id, label) => {
    await page.waitForFunction(expected => document.activeElement?.id === expected, id, {timeout: 3000}).catch(() => {});
    assert.equal(await focusedId(page), id, label);
};
const noOverflow = page => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
async function shoot(page, name, label) {
    if (!output) return;
    fs.mkdirSync(output, {recursive: true});
    await page.screenshot({path: path.join(output, `${name}-${label}.png`)});
}
const next = page => page.locator('#fit-setup-next').click();
// A ruler moves by keyboard; the keys are the same on every device.
async function ruler(page, id, key, times) {
    await page.locator('#' + id + '[data-ready="true"]').waitFor();
    await page.locator('#' + id).focus();
    for (let i = 0; i < times; i++) await page.keyboard.press(key);
}

async function run(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark'});
        const errors = [];
        page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
        await page.request.post(origin + '/fixture/fitness/reset');
        await page.request.post(origin + '/fixture/fitness/mode/normal');
        await page.goto(origin + '/outage/fitness');

        // Setup: every screen fits the window without scrolling; screens are captured as they appear.
        await page.locator('#fit-birth-year[data-ready="true"]').waitFor();
        // The app shell draws the page title; the Fitness screens add no second one.
        assert.equal(await page.locator('.fit-page h1').count(), 0, name + ' no second page title');
        const seen = [];
        const fits = () => page.evaluate(() => {
            const body = document.querySelector('.fit-setup'); const list = [...document.querySelectorAll('.fit-setup, .fit-step-body, .fit-picks, .fit-page')];
            // Name what scrolls, so a failure says where the extra height is.
            const extra = [[document.documentElement, document.documentElement.scrollHeight - window.innerHeight],
                ...list.map(el => [el, el.scrollHeight - el.clientHeight])].filter(([, over]) => over > 1);
            return body && !extra.length ? true : extra.map(([el, over]) => (el.className || el.tagName) + ' +' + over + 'px').join(', ') || 'no setup screen';
        });
        // The progress bar only moves forward, and answers on a page never move it (ticking a barbell added steps in 3.0.0).
        const progress = () => page.locator('.fit-progress').getAttribute('aria-valuenow').then(Number);
        let lastProgress = 0, backTried = false;
        for (let guard = 0; guard < 60; guard++) {
            await page.locator('.fit-setup[data-step]').waitFor();
            const step = await page.locator('.fit-setup').getAttribute('data-step');
            if (step === 'done') break;
            const kind = step.startsWith('ladder-') ? 'ladder' : step.startsWith('strength-') ? 'strength' : step;
            assert.ok(['birth', 'sex', 'weight', 'height', 'devices', 'days', 'equipment', 'gear', 'ladder', 'machines', 'strength', 'goal', 'target', 'time'].includes(kind), name + ' known setup step ' + step);
            // Android Back (fitnessBack) steps back one question and stays in Fitness; it left the whole setup in 3.0.0.
            if (kind === 'sex' && !backTried) {
                backTried = true;
                assert.equal(await page.evaluate(() => window.fitnessBack()), true, name + ' Back is handled inside Fitness');
                await page.locator('.fit-setup[data-step="birth"]').waitFor({timeout: 4000});
                await next(page);
                await page.locator('.fit-setup[data-step="sex"]').waitFor({timeout: 4000});
            }
            const opened = await progress();
            assert.ok(opened >= lastProgress, name + ' ' + step + ' progress moves forward (' + lastProgress + ' to ' + opened + ')');
            lastProgress = opened;
            if (kind === 'sex') await page.locator('#fit-sex-female').click();
            if (kind === 'devices') await page.locator('#fit-device-phone').click();
            if (kind === 'days') { await page.locator('#fit-days').focus(); await page.keyboard.press('ArrowDown'); }
            if (kind === 'days') {
                // Tapping a day adds or removes it and the count follows; the last day stays on.
                const state = () => page.evaluate(() => [document.getElementById('fit-day-6').getAttribute('aria-pressed'), document.getElementById('fit-days').getAttribute('aria-valuenow')].join(' '));
                const settle = async want => { await page.waitForFunction(w => [document.getElementById('fit-day-6').getAttribute('aria-pressed'), document.getElementById('fit-days').getAttribute('aria-valuenow')].join(' ') === w, want, { timeout: 3000 }).catch(() => {}); return state(); };
                const [sundayBefore, before] = (await state()).split(' ');
                assert.equal(sundayBefore, 'false', name + ' Sunday starts as a rest day');
                await page.locator('#fit-day-6').click();
                assert.equal(await settle('true ' + (Number(before) + 1)), 'true ' + (Number(before) + 1), name + ' tapping Sunday turns it on and the count follows');
                await page.locator('#fit-day-6').press('Enter');
                assert.equal(await settle('false ' + before), 'false ' + before, name + ' Enter turns Sunday off and the count drops back');
                assert.equal(await page.evaluate(() => document.activeElement?.id), 'fit-day-6', name + ' focus stays on the day');
            }
            if (kind === 'equipment') await page.locator('#fit-preset-gym').click();
            if (kind === 'ladder' && await page.locator('#fit-plates-25-up').count()) { await page.locator('#fit-plates-25-up').click(); assert.match(await page.locator('#fit-heaviest').innerText(), /kg/, name + ' heaviest load shows'); }
            if (kind === 'ladder' && await page.locator('#fit-dumbbells-15-up').count()) { await page.locator('#fit-dumbbells-15-up').click(); await page.waitForFunction(() => document.querySelector('#fit-dumbbells-15 .roll-sr')?.textContent === '1', null, {timeout: 3000}).catch(() => {}); assert.equal(await page.locator('#fit-dumbbells-15 .roll-sr').textContent(), '1', name + ' a lone dumbbell shows a count of one'); }
            if (kind === 'strength') await page.locator('[id^="fit-strength-"]').nth(2).click();
            if (kind === 'goal') await page.locator('#fit-goal-lose').click();
            if (kind === 'weight') await ruler(page, 'fit-weight', 'ArrowRight', 15);
            if (kind === 'target') await ruler(page, 'fit-target', 'ArrowLeft', 10);
            if (kind === 'time') await ruler(page, 'fit-weeks', 'ArrowRight', 4);
            await page.waitForTimeout(800);
            assert.equal(await progress(), opened, name + ' ' + step + ' answers keep the progress bar still');
            const label = String(seen.length + 1).padStart(2, '0') + '-' + step;
            assert.equal(await fits(), true, name + ' ' + label + ' fits one screen without scrolling');
            // The step fills the window: Continue sits on the bottom edge (it collapsed mid-screen inside the app's view slot in 3.0.0).
            const gap = await page.evaluate(() => document.querySelector('main').getBoundingClientRect().bottom - document.querySelector('#fit-setup-next').getBoundingClientRect().bottom);
            assert.ok(gap < 60, name + ' ' + label + ' Continue on the bottom edge (' + Math.round(gap) + ' px above)');
            assert.equal(await noOverflow(page), true, name + ' ' + label + ' fits the width');
            if (await page.locator('.fit-picks .fit-pick').count()) {
                const tiles = await page.locator('.fit-picks .fit-pick').evaluateAll(list => list.map(el => Math.min(el.getBoundingClientRect().width, el.getBoundingClientRect().height)));
                assert.ok(Math.min(...tiles) >= 40, name + ' ' + label + ' tiles keep a touch size');
            }
            await shoot(page, name, label);
            seen.push(kind);
            await next(page);
            await page.waitForFunction(() => document.activeElement?.id === 'fit-step-title' || document.querySelector('.fit-setup')?.dataset.step === 'done' || document.activeElement?.id === 'fit-setup-error', null, {timeout: 4000}).catch(() => {});
        }
        for (const kind of ['birth', 'sex', 'weight', 'height', 'days', 'equipment', 'gear', 'ladder', 'strength', 'goal', 'target', 'time']) assert.ok(seen.includes(kind), name + ' visited ' + kind);
        assert.equal(await page.locator('.player-bar:visible, .bottom-nav:visible').count(), 0, name + ' no player bar or navigation during setup');
        // The finish: rings and a checkmark draw, Start opens the home screen.
        await page.locator('.fit-done').waitFor();
        await shoot(page, name, '20-done');
        await page.locator('#fit-setup-start').click();
        await page.locator('#fit-tile-lift').waitFor({timeout: 8000});
        if (await page.locator('#fit-weigh-later').count()) await page.locator('#fit-weigh-later').click();
        assert.equal(await page.locator('.fit-shortcut').count(), 6, name + ' six shortcuts');
        await shoot(page, name, '21-home');
        assert.equal(await noOverflow(page), true, name + ' home fits the viewport');
        // Home never scrolls: nothing on it reaches past the window, and the shortcuts end above the bottom edge.
        // Phones are checked again at 760 px, the height left on a 6.4 inch Android phone under its status and navigation bars.
        const viewport = page.viewportSize();
        for (const height of viewport.width < 500 ? [viewport.height, 760] : [viewport.height]) {
            await page.setViewportSize({width: viewport.width, height});
            await page.waitForTimeout(300);
            const homeFit = await page.evaluate(() => {
                const scrolls = [document.scrollingElement, document.querySelector('.workspace'), document.querySelector('main'), document.querySelector('.fit-page')].map(el => el.scrollHeight - el.clientHeight);
                return {scrolls, bottom: Math.round(document.querySelector('.fit-shortcuts').getBoundingClientRect().bottom), height: innerHeight};
            });
            assert.ok(homeFit.scrolls.every(extra => extra <= 1) && homeFit.bottom <= homeFit.height, name + ' home fits without scrolling ' + JSON.stringify(homeFit));
        }
        await page.setViewportSize(viewport);

        // Lift: the day's plan, a favourite star when the day has exercises, then back to the tile that opened it.
        await openLift(page);
        await expectFocus(page, 'fit-screen-title', name + ' focus on the lift title');
        await page.waitForTimeout(600);
        await shoot(page, name, '22-lift');
        assert.equal(await noOverflow(page), true, name + ' lift fits the viewport');
        const star = page.locator('[id^="fit-ex-"][id$="-star"]').first();
        if (await star.count()) {
            await page.locator('[aria-controls="fit-ex-0-detail"]').click();
            await star.waitFor();
            const before = await star.getAttribute('aria-pressed');
            await star.click();
            await page.waitForFunction(([id, was]) => document.getElementById(id)?.getAttribute('aria-pressed') !== was, [await star.getAttribute('id'), before], {timeout: 3000}).catch(() => {});
            assert.notEqual(await star.getAttribute('aria-pressed'), before, name + ' the star toggles a favourite');
        }
        await page.locator('#fit-back').click();
        await expectFocus(page, 'fit-start-recommended', name + ' back returns to the choices');
        await page.locator('#fit-back').click();
        await expectFocus(page, 'fit-tile-lift', name + ' and then to the lift tile');
        for (const tile of ['muscles', 'results','records', 'history', 'treadmill']) {
            await page.locator('#fit-tile-' + tile).click();
            await page.locator('#fit-back').waitFor();
            assert.equal(await noOverflow(page), true, name + ' ' + tile + ' fits the viewport');
            if (tile === 'treadmill') {
                // The treadmill builder fits the window without scrolling, also at a real phone's 760 px.
                await page.locator('.tm-setup').waitFor();
                const viewport = page.viewportSize();
                for (const height of viewport.width < 500 ? [viewport.height, 760] : [viewport.height]) {
                    await page.setViewportSize({width: viewport.width, height}); await page.waitForTimeout(300);
                    const extra = await page.evaluate(() => [document.scrollingElement, document.querySelector('main'), document.querySelector('.fit-page')].map(el => el.scrollHeight - el.clientHeight));
                    assert.ok(extra.every(value => value <= 1), name + ` treadmill fits ${height} px without scrolling ` + JSON.stringify(extra));
                }
                await page.setViewportSize(viewport);
                await shoot(page, name, '22-treadmill');
            }
            await page.locator('#fit-back').click();
            await expectFocus(page, 'fit-tile-' + tile, name + ' back from ' + tile);
        }

        // Settings: six tiles with names only, no scrolling; each opens its own section.
        await page.locator('#fit-tile-settings').click();
        await expectFocus(page, 'fit-screen-title', name + ' focus on the settings title');
        for (const tile of ['you', 'goal', 'schedule', 'equipment', 'strength', 'devices']) assert.equal(await page.locator('#fit-set-' + tile).count(), 1, name + ' settings tile ' + tile);
        assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1), name + ' settings fit without scrolling');
        await shoot(page, name, '23-settings');
        await page.locator('#fit-set-you').click();
        await page.locator('.fit-setup[data-step="birth"]').waitFor();
        await page.locator('#fit-setup-back').click();
        await expectFocus(page, 'fit-set-you', name + ' leaving a section returns to its tile');
        // Start over: a warning covers the tiles; Escape cancels and returns to the red pill.
        await page.locator('#fit-set-restart').click();
        await expectFocus(page, 'fit-set-confirm-no', name + ' the warning focuses Cancel');
        assert.equal(await page.getByRole('alertdialog').count(), 1, name + ' the warning is an alert dialog');
        await shoot(page, name, '24-start-over');
        await page.keyboard.press('Escape');
        await expectFocus(page, 'fit-set-restart', name + ' Escape returns to Start over');
        assert.equal(await page.locator('#fit-redo-setup').count(), 0, name + ' the warning closes');

        // Devices: one card size, pair a strap, disconnect it, remove it; focus always lands on a named control.
        await page.locator('#fit-set-devices').click();
        await expectFocus(page, 'fit-screen-title', name + ' focus on the devices title');
        const oldStrap = page.locator('#fit-dev-fixture-strap-forget');
        if (await oldStrap.count()) await oldStrap.click();
        await oldStrap.waitFor({state:'detached'});
        await page.locator('#fit-dev-add').click();
        await page.locator('#fit-dev-found-fixture-strap').waitFor();
        await shoot(page, name, '25-devices-found');
        await page.locator('#fit-dev-found-fixture-strap').click();
        await expectFocus(page, 'fit-dev-fixture-strap-toggle', name + ' pairing focuses the new card');
        await page.waitForFunction(() => document.getElementById('fit-dev-fixture-strap-toggle')?.textContent.trim() === 'Disconnect', null, {timeout: 4000});
        const heights = await page.locator('.fit-dev-list > li').evaluateAll(list => list.map(el => Math.round(el.getBoundingClientRect().height)));
        assert.equal(new Set(heights).size, 1, name + ' device cards and Add a device share one height');
        assert.equal(await noOverflow(page), true, name + ' devices fit the width');
        await shoot(page, name, '26-devices');
        await page.locator('#fit-back').click();
        await page.locator('#fit-back').click();
        await page.locator('#fit-tile-treadmill').click();
        await page.locator('#tm-program-open').click();
        await page.locator('#tm-tab-connect').click();
        await page.locator('#fit-scan').click();
        await page.locator('#fit-device-0').click();
        await page.locator('#fit-run').waitFor();
        await page.locator('#tm-close-tools').click();
        await page.locator('#tm-panel-program #tm-close-tools').click();
        await page.locator('#tm-start').click();
        await page.locator('#cb-pause:not([aria-disabled=true])').waitFor();
        await page.locator('.tm-stage #tm-value-heart').waitFor();
        const runSize = await page.evaluate(() => {
            const stage = document.querySelector('.tm-stage');
            const bottom = document.querySelector('#cb-stop').getBoundingClientRect().bottom;
            return {overflow: stage.scrollHeight - stage.clientHeight, bottom, window: innerHeight};
        });
        assert(runSize.overflow <= 1 && runSize.bottom <= runSize.window, name + ' heart rate fits ' + JSON.stringify(runSize));
        // The fixture's clock runs fast, so a short pattern can end by itself while the readings come in.
        await page.waitForTimeout(5500);
        if (await page.locator('#cb-stop').count()) await page.locator('#cb-stop').click({timeout: 3000}).catch(() => {});
        await page.locator('#cb-done:not([aria-disabled=true])').waitFor();
        assert.match((await page.locator('.tm-result .hr-head').innerText()).replace(/\s+/g, ' '), /^1[2-5]\d Avg bpm/, name + ' the run result shows its average heart rate');
        const plot = await page.evaluate(() => {
            const box = selector => document.querySelector('.tm-result ' + selector).getBoundingClientRect();
            const area = box('.hr-area'), dot = box('.hr-peak'), number = box('.hr-peak b'), done = box('#cb-done'), line = box('.hr-stroke');
            return {height: area.height, onLine: Math.abs(dot.top + 6 - line.top) < 4, number: number.top > box('.hr-head').bottom - 4 && number.right <= innerWidth && number.left >= 0, done: done.bottom <= innerHeight && done.top > area.bottom};
        });
        assert(plot.height > 80 && plot.onLine && plot.number && plot.done, name + ' the heart rate line fits, with its highest point marked ' + JSON.stringify(plot));
        // Arrow keys and the pointer read any moment of it.
        await page.locator('#cb-heart').focus();
        await page.keyboard.press('Home');
        await page.keyboard.press('ArrowRight');
        const readout = () => page.locator('.tm-result .hr-read').innerText();
        const early = await readout();
        assert.match(early, /^0:0\d\s+1\d\d bpm$/, name + ' the arrow keys read the line');
        const area = await page.locator('#cb-heart').boundingBox();
        await page.mouse.move(area.x + area.width - 3, area.y + area.height / 2);
        assert.notEqual(await readout(), early, name + ' the pointer reads the line');
        assert.equal(await noOverflow(page), true, name + ' the run result fits the width');
        await shoot(page, name, '26-run-result');
        await page.locator('#cb-done').click();
        await page.locator('#fit-back').click();
        await page.locator('#fit-tile-settings').click();
        await page.locator('#fit-set-devices').click();
        await page.locator('#fit-dev-fixture-strap-toggle').click();
        await page.waitForFunction(() => document.getElementById('fit-dev-fixture-strap-toggle')?.textContent.trim() === 'Connect', null, {timeout: 4000});
        await expectFocus(page, 'fit-dev-fixture-strap-toggle', name + ' focus stays on Connect');
        await page.locator('#fit-dev-fixture-strap-forget').click();
        await expectFocus(page, 'fit-dev-add', name + ' removing the last device focuses Add a device');
        await page.locator('#fit-back').click();
        await expectFocus(page, 'fit-set-devices', name + ' back returns to the Devices tile');
        await page.locator('#fit-back').click();
        await expectFocus(page, 'fit-tile-settings', name + ' back from settings');

        // Weigh-in: full screen with history, Save shows the green check and closes by itself.
        await page.request.post(origin + '/fixture/fitness/reset');
        await page.request.post(origin + '/fixture/fitness/seed/old');
        for (const [days, kg] of [[33, 81.8], [26, 81.0], [19, 80.6], [12, 79.9], [5, 79.4]]) await page.request.post(origin + `/fixture/fitness/weigh/${days}/${kg}`);
        await page.goto(origin + '/outage/fitness');
        await page.locator('#fit-weigh-dialog').waitFor();
        assert.equal(await noOverflow(page), true, name + ' weigh-in fits the width');
        await shoot(page, name, '27-weigh-in');
        await page.locator('#fit-weigh-ruler').focus();
        for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');
        await page.locator('#fit-weigh-save').click();
        await page.locator('#fit-weigh-done').waitFor({timeout: 4000});
        await page.waitForTimeout(1200);
        await shoot(page, name, '28-weigh-saved');
        await page.locator('#fit-weigh-dialog').waitFor({state: 'detached', timeout: 5000});

        // Lift: the Music choice above Start, then a workout with the floating music sheet, Finish workout and the cool-down.
        await openLift(page);
        await expectFocus(page, 'fit-screen-title', name + ' focus on the lift title before the workout');
        await page.locator('#fit-music').click();
        await page.locator('#fit-music-list .fit-music-row').first().waitFor();
        await page.locator('#fit-music-list .fit-music-row').first().click();
        await expectFocus(page, 'fit-music', name + ' choosing music returns to the Music button');
        // The old exercise picker (Workout log, Start workout) never shows, not even for a frame, while the planned exercise loads.
        await page.evaluate(() => {
            window.__pickerSeen = false;
            new MutationObserver(() => { if (document.querySelector('.wk-page:not(.wk-starting), #wk-start, input#wk-exercise')) window.__pickerSeen = true; })
                .observe(document.body, {childList: true, subtree: true});
        });
        await page.locator('#fit-start-day').click();
        await page.locator('#fit-heart-start').click();
        await page.locator('.wk-stage').waitFor();
        assert.equal(await page.evaluate(() => window.__pickerSeen), false, name + ' the exercise picker flashed before the workout');
        await expectFocus(page, 'wk-title', name + ' the workout focuses its title');
        await page.waitForTimeout(900);
        await shoot(page, name, '29-workout');
        assert.equal(await noOverflow(page), true, name + ' the workout fits the width');
        const handle = page.locator('#fit-player-handle');
        await handle.waitFor();
        // The hidden state is remembered, so an earlier run may have left the player hidden: show it first.
        if (await handle.getAttribute('aria-expanded') === 'false') {
            await handle.click();
            await page.waitForFunction(() => document.getElementById('fit-player-handle')?.getAttribute('aria-expanded') === 'true', null, {timeout: 3000});
            await expectFocus(page, 'fit-player-handle', name + ' showing the player keeps focus on its line');
        }
        await handle.click();
        await page.waitForFunction(() => document.getElementById('fit-player-handle')?.getAttribute('aria-expanded') === 'false', null, {timeout: 3000});
        await expectFocus(page, 'fit-player-handle', name + ' hiding the player keeps focus on its line');
        // Failed sets end the exercise quickly; the loop stops at Finish workout.
        for (let i = 0; i < 120 && !(await page.locator('#wk-end').count()); i++) {
            if (await page.locator('#wk-sheet-save').count()) {
                while (await page.locator('#wk-sheet-reps-down').getAttribute('aria-disabled') !== 'true') await page.locator('#wk-sheet-reps-down').dispatchEvent('click');
                await page.locator('#wk-sheet-save').dispatchEvent('click'); await page.waitForTimeout(900); continue;
            }
            if (await page.locator('#wk-pr-continue').count()) { await page.locator('#wk-pr-continue').dispatchEvent('click'); await page.waitForTimeout(500); continue; }
            if (await page.locator('#wk-next').count()) { await page.locator('#wk-next').dispatchEvent('click'); await page.waitForTimeout(900); continue; }
            await pressMain(page); await page.waitForTimeout(700);
        }
        await page.locator('#wk-end').click();
        // The day's summary comes first; Finish goes on to the cool-down.
        await page.locator('#fit-summary-done').click();
        await page.locator('.st-stage').waitFor();
        await expectFocus(page, 'st-pause', name + ' the cool-down focuses Pause');
        assert.match(await page.locator('.st-count').innerText(), /^1 of 6$/, name + ' six stretches');
        assert.equal(await noOverflow(page), true, name + ' the cool-down fits the width');
        await page.waitForTimeout(900);
        await shoot(page, name, '30-stretch');
        // No frames; the drawing takes the room that is left, and everything fits the window at any height without scrolling.
        const stretchSize = page.viewportSize();
        for (const size of [stretchSize, {width: 390, height: 640}, {width: 844, height: 390}]) {
            await page.setViewportSize(size);
            await page.waitForTimeout(250);
            const fit = await page.evaluate(() => {
                const box = selector => document.querySelector(selector).getBoundingClientRect(), body = document.querySelector('.st-body');
                return {scroll: body.scrollHeight - body.clientHeight, figure: box('.st-figure').height, clear: box('.st-hold').bottom <= box('.st-actions').top, bottom: box('#st-pause').bottom <= innerHeight - 12,
                    ringClear: box('.st-ring').top >= box('.wk-top').bottom && box('.st-ring b').width < box('.st-ring').width * .78, frames: ['.st-card', '.st-next', '.st-thumb', '.st-side'].filter(part => { const style = getComputedStyle(document.querySelector(part) ?? document.body); return document.querySelector(part) && (style.backgroundColor !== 'rgba(0, 0, 0, 0)' || style.backgroundImage !== 'none' || style.boxShadow !== 'none'); })};
            });
            assert(fit.scroll <= 1 && fit.figure > 110 && fit.ringClear && fit.clear && fit.bottom && fit.frames.length === 0, `${name} the cool-down fits ${size.width} x ${size.height} without frames ${JSON.stringify(fit)}`);
            if (size !== stretchSize) await shoot(page, name, '30-stretch-' + size.height);
        }
        await page.setViewportSize(stretchSize);
        await page.locator('#st-pause').click();
        await page.waitForFunction(() => document.getElementById('st-pause')?.getAttribute('aria-pressed') === 'true', null, {timeout: 3000}).catch(() => {});
        assert.equal(await page.locator('#st-pause').getAttribute('aria-pressed'), 'true', name + ' Pause holds the timer');
        await expectFocus(page, 'st-pause', name + ' focus stays on Pause');
        await page.locator('#st-pause').click();
        await page.waitForFunction(() => document.getElementById('st-pause')?.getAttribute('aria-pressed') === 'false', null, {timeout: 3000}).catch(() => {});
        await page.locator('#st-skip').click();
        await expectFocus(page, 'st-skip', name + ' focus stays on Skip');
        await page.waitForFunction(() => document.querySelector('.st-count')?.textContent.trim() === '2 of 6', null, {timeout: 3000}).catch(() => {});
        assert.match(await page.locator('.st-count').innerText(), /^2 of 6$/, name + ' Skip moves past both sides');
        for (let i = 0; i < 6 && await page.locator('#st-skip').count(); i++) { await page.locator('#st-skip').click(); await page.waitForTimeout(300); }
        await expectFocus(page, 'st-done', name + ' the last stretch hands focus to Done');
        await page.waitForTimeout(600);
        await shoot(page, name, '31-stretch-done');
        await page.locator('#st-done').click();
        await expectFocus(page, 'fit-tile-lift', name + ' Done returns to the Lift tile');
        assert.deepEqual(errors, [], name + ' no page errors');
        console.log('PASS', name, 'fitness setup, home, lift, settings, devices, weigh-in, workout, music and cool-down');
    } finally {
        await browser.close();
    }
}

const [only] = process.argv.slice(2);
runWithFixture(async () => {
    for (const [name, engine, options] of profiles) if (!only || name.startsWith(only)) await run(name, engine, options);
}).catch(error => { console.error(error); process.exitCode = 1; });

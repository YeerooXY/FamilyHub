// Starting a workout (owner, 22 Dec 2026): Start workout on Home asks which workout to do. The recommended one, one of the lifter's or
// the family's, or one they put together, which they can share, change and remove. Four profiles, in both languages: page scroll,
// sideways scroll, cut words, touch sizes and where focus lands.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const output = process.env.FITNESS_CAPTURE, english = !process.env.FAMILYHUB_LANGUAGE;
const profiles = [
    ['windows-1280', chromium, {viewport: {width: 1280, height: 720}}],
    ['mac-webkit-1280', webkit, {...devices['Desktop Safari'], viewport: {width: 1280, height: 800}}],
    ['android-chrome-384', chromium, {...devices['Pixel 7'], viewport: {width: 384, height: 760}, reducedMotion: 'reduce'}],
    ['iphone-webkit-390', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 760}}]
];

async function run(name, engine, options) {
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
        const phone = options.viewport.width < 500;
        const sizes = phone ? [[360, 640], [options.viewport.width, 760], [844, 390]] : [[options.viewport.width, options.viewport.height], [1920, 1080]];
        // Every size: no sideways scroll, no word cut or broken, buttons of 40 px and up; screens that must not scroll do not.
        const fits = async (label, still, at = sizes) => {
            for (const [width, height] of at) {
                await page.setViewportSize({width, height});
                await settle();
                const found = await page.evaluate(() => {
                    const seen = [...document.querySelectorAll('.fit-page button, .fit-page b, .fit-page small, .fit-page h2')].filter(node => node.checkVisibility() && node.getBoundingClientRect().width > 1);
                    const broken = seen.filter(node => node.matches('b, small')).flatMap(node => [...node.childNodes].filter(part => part.nodeType === 3).flatMap(part =>
                        [...part.data.matchAll(/[^\s-]+/g)].filter(word => {
                            const range = document.createRange(); range.setStart(part, word.index); range.setEnd(part, word.index + word[0].length);
                            return new Set([...range.getClientRects()].map(box => Math.round(box.top))).size > 1;
                        }).map(word => word[0])));
                    return {
                        across: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                        down: Math.max(...[document.scrollingElement, document.querySelector('main'), document.querySelector('.fit-page')].map(node => node.scrollHeight - node.clientHeight)),
                        small: seen.filter(node => node.matches('button') && Math.min(node.offsetWidth, node.offsetHeight) < 40).map(node => node.id), broken
                    };
                });
                assert.ok(found.across <= 0, `${name} ${label} at ${width}x${height} scrolls sideways by ${found.across}px`);
                if (still) assert.ok(found.down <= 1, `${name} ${label} at ${width}x${height} scrolls by ${found.down}px`);
                assert.deepEqual([found.small, found.broken], [[], []], `${name} ${label} at ${width}x${height}: small buttons, broken words`);
            }
            await page.setViewportSize(options.viewport);
        };
        const open = async () => {
            await page.goto(origin + '/outage/fitness');
            await page.locator('#fit-tile-lift').waitFor({timeout: 20000});
            await page.waitForFunction(() => !document.querySelector('.fit-loading'));
        };

        await post('reset'); await post('seed/new');
        await post('family-days/june', {days: [{day: 2, type: 'hypertrophy', exercises: ['squat', 'leg-press', 'lunge']}]});
        await post('family-workout/june/' + 'e'.repeat(32), {name: 'Gym visit', shared: true, items: [{exercise: 'lat-pulldown', sets: 4, reps: 10}, {exercise: 'barbell-row', sets: 3, reps: 8}]});
        await open();
        if (await page.locator('#fit-weigh-later').count()) await page.locator('#fit-weigh-later').click();
        if (english) assert.equal(await text('#fit-tile-lift'), 'Start workout', `${name} Home's one button`);
        // "Days left" and "days left" are two texts; the compiled resources kept only one of them.
        else assert.match(await text('#fit-stat-days'), /Nap maradt/, `${name} Days left is in Hungarian`);
        // The four figures: each label and value inside its column, and the columns inside the card, also at 360 px.
        for (const width of phone ? [360, options.viewport.width] : [options.viewport.width]) {
            await page.setViewportSize({width, height: options.viewport.height});
            const crowded = await page.evaluate(() => { const card = document.querySelector('.fit-goal-facts').parentElement.getBoundingClientRect().right;
                return [...document.querySelectorAll('[id^="fit-stat-"] :is(dt, dd)')].filter(part => { const range = document.createRange(); range.selectNodeContents(part);
                    const right = range.getBoundingClientRect().right; return right > part.parentElement.getBoundingClientRect().right + 1 || right > card - 8; }).map(part => part.textContent); });
            assert.deepEqual(crowded, [], `${name} the figures stay in their columns at ${width}`);
        }
        await shoot('1-home');
        await fits('home', true, phone ? sizes.slice(0, 2) : sizes);

        // Three choices, all in the window; Back returns to the button on Home.
        await page.locator('#fit-tile-lift').click();
        await focused('fit-screen-title', 'the start screen focuses its title');
        assert.equal(await page.locator('.fit-start-card').count(), 3, `${name} three choices`);
        await page.waitForFunction(() => [...document.querySelectorAll('.fit-start-card img')].every(image => image.complete && image.naturalWidth > 0));
        await shoot('2-start');
        await fits('start', true);
        await page.locator('#fit-back').click();
        await focused('fit-tile-lift', 'Back returns to Start workout');
        await page.locator('#fit-tile-lift').click();

        // Choosing: this lifter's week first, then a family member's; the search looks through everyone's and says when nothing fits.
        await page.locator('#fit-start-choose').click();
        await focused('fit-screen-title', 'the choices open at their title, never in the search field');
        assert.equal(await page.locator('.fit-choose-card').count(), 7, `${name} the seven days of the week`);
        assert.equal(await page.locator('.fit-choose-card[aria-current="true"]').count(), 1, `${name} today's workout is marked`);
        await shoot('3-choose');
        await fits('choose', false);
        await page.locator('#fit-choose-search').fill('zzz');
        await page.locator('.fit-choose .fit-empty').waitFor();
        await page.locator('#fit-choose-search').fill('gym vis');
        await page.waitForFunction(() => document.querySelectorAll('.fit-choose-card').length === 1);
        await shoot('4-search');
        await page.locator('#fit-choose-search').fill('');
        await page.locator('.fit-choose-people button', {hasText: 'June'}).click();
        await page.waitForFunction(() => document.querySelectorAll('.fit-choose-card').length === 2);
        await page.locator('.fit-choose-card', {hasText: 'Gym visit'}).click();
        await focused('fit-screen-title', 'the chosen workout opens at its title');
        assert.equal(await text('#fit-screen-title'), 'Gym visit', `${name} the family's workout opens`);
        await shoot('5-day');
        await fits('the day', false);
        // The size of the session: − takes an exercise off and + brings the same one back; the buttons keep focus.
        const cards = () => page.locator('.fit-ex-card b').allInnerTexts();
        const before = await cards();
        assert.ok(before.length > 1, `${name} the workout has more than one exercise`);
        await page.locator('#fit-sum-exercises-down').click();
        await page.waitForFunction(count => document.querySelectorAll('.fit-ex-card').length === count, before.length - 1);
        await page.locator('#fit-sum-exercises-up').click();
        await page.waitForFunction(count => document.querySelectorAll('.fit-ex-card').length === count, before.length);
        assert.deepEqual(await cards(), before, `${name} + brings back the exercise − took off`);
        const sets = Number(await page.locator('#fit-sum-sets').getAttribute('aria-label') || (await page.locator('#fit-sum-sets').innerText()).match(/\d+/)[0]);
        await page.locator('#fit-sum-sets-up').click();
        await page.waitForFunction(was => Number(document.querySelector('#fit-sum-sets').innerText.match(/\d+/)?.[0]) > was, sets);
        const changed = await text('#fit-sum-sets');
        // Back goes one step up at a time: the three choices, with today's workout first, then Home.
        await page.locator('#fit-back').click();
        await focused('fit-start-continue', 'Back leads to the choices, on the chosen workout');
        assert.match(await text('#fit-start-continue'), /Gym visit/, `${name} it is named`);
        assert.equal(await page.locator('.fit-start-cards .fit-start-card').count(), 3, `${name} the three choices stay`);
        await shoot('5-start-chosen');
        await fits('start with a chosen workout', true);
        await page.locator('#fit-back').click();
        await focused('fit-tile-lift', 'and Home');
        if (english) assert.equal(await text('#fit-tile-lift'), 'Start workout', `${name} Home's button never changes`);
        // Closing the app keeps today's workout with its changes.
        await open();
        await page.locator('#fit-tile-lift').click();
        await page.locator('#fit-start-continue').click();
        await page.locator('.fit-lift').waitFor();
        assert.equal(await text('#fit-screen-title'), 'Gym visit', `${name} the chosen workout is there after reopening`);
        assert.equal(await text('#fit-sum-sets'), changed, `${name} with its changes`);
        // The recommended one replaces it.
        await page.locator('#fit-back').click();
        await page.locator('#fit-start-recommended').click();
        await page.locator('.fit-lift').waitFor();
        await page.locator('#fit-back').click();
        await focused('fit-start-recommended', 'Back from the recommended workout');
        assert.equal(await page.locator('#fit-start-continue').count(), 0, `${name} nothing else to continue`);

        // Putting one together, from a fresh start.
        await open();
        await page.locator('#fit-tile-lift').click();
        await page.locator('#fit-start-create').click();
        await focused('fit-screen-title', 'the new workout opens at its title');
        await page.locator('#fit-create-save').click();
        await focused('fit-create-name', 'a missing name goes to its field');
        assert.notEqual(await text('#fit-create-error'), '', `${name} and says so`);
        await page.locator('#fit-create-name').fill('Garage day');
        const tiles = page.locator('.fit-create-card');
        await tiles.nth(0).click(); await tiles.nth(1).click();
        await page.locator('.fit-create-groups button').nth(2).click();
        await page.locator('.fit-create-card[aria-pressed="true"]').first().waitFor({state: 'detached'});
        await tiles.nth(0).click();
        await page.waitForFunction(() => /^3/.test(document.querySelector('#fit-create-count').innerText));
        await page.locator('#fit-create-share').click();
        await page.locator('#fit-create-share[aria-pressed="true"]').waitFor();
        await page.waitForFunction(() => [...document.querySelectorAll('.fit-create-card img')].slice(0, 4).every(image => image.complete && image.naturalWidth > 0));
        const row = await page.evaluate(() => ['fit-back', 'fit-create-name'].map(id => document.getElementById(id).getBoundingClientRect()).map(box => box.top + box.height / 2));
        assert.ok(Math.abs(row[0] - row[1]) <= 1.5, `${name} the name stands in the back arrow's row ` + row);
        await shoot('6-create');
        await fits('create', false);
        // Save stays on the bottom edge while the exercises scroll under it.
        const edge = await page.evaluate(() => { const save = document.getElementById('fit-create-save').getBoundingClientRect();
            return {gap: innerHeight - save.bottom, top: document.elementFromPoint(save.left + save.width / 2, save.top + save.height / 2)?.closest('button')?.id}; });
        assert.ok(edge.gap >= 0 && edge.gap < 60 && edge.top === 'fit-create-save', `${name} Save on the bottom edge ` + JSON.stringify(edge));
        // Leaving keeps what was put together.
        await page.locator('#fit-back').click();
        await focused('fit-start-create', 'Back returns to Create');
        assert.match(await text('#fit-start-unfinished'), /Garage day/, `${name} Create names the unsaved workout`);
        await shoot('6-start-unsaved');
        await fits('start with an unsaved workout', true);
        // It is still there after the app was closed, and an empty one is one question away.
        await open();
        await page.locator('#fit-tile-lift').click();
        await page.locator('#fit-start-create').click();
        assert.equal(await page.locator('#fit-create-name').inputValue(), 'Garage day', `${name} an unsaved workout stays`);
        assert.match(await text('#fit-create-count'), /^3/, `${name} with its exercises`);
        await shoot('6-create-resumed');
        await fits('create, resumed', false);
        await page.locator('#fit-create-fresh').click();
        await focused('fit-create-fresh-no', 'starting a new one asks first, on Cancel');
        await page.locator('#fit-create-fresh-no').click();
        await focused('fit-create-fresh', 'Cancel returns to its button');
        await page.locator('#fit-create-save').click();
        await focused('fit-screen-title', 'the saved workout opens');
        assert.equal(await text('#fit-screen-title'), 'Garage day', `${name} it opens for today`);
        assert.equal(await page.locator('.fit-ex-card').count(), 3, `${name} with its three exercises`);
        let saved = [];
        for (const end = Date.now() + 8000; Date.now() < end && !saved.length; await page.waitForTimeout(150)) saved = await list('workout');
        assert.equal(saved[0]?.data.name, 'Garage day', `${name} it reaches the server`);
        assert.ok(saved[0].data.shared === true && saved[0].data.items.length === 3 && saved[0].data.items.every(item => item.sets > 0 && item.reps > 0), `${name} shared, with sets and reps ` + JSON.stringify(saved[0].data));

        // Changing it keeps its id; an unsaved change is offered on the start screen; removing it asks first.
        await page.locator('#fit-back').click();
        await focused('fit-start-continue', 'the saved workout is today\'s');
        assert.equal(await page.locator('#fit-start-unfinished').count(), 0, `${name} a saved workout leaves nothing unfinished`);
        await page.locator('#fit-start-choose').click();
        await page.locator('[id^="fit-choose-edit-"]').click();
        await focused('fit-screen-title', 'the workout opens for changes at its title');
        await page.locator('#fit-create-name').fill('Garage day 3');
        await page.locator('#fit-back').click();
        await focused('fit-choose-edit-' + saved[0].id, 'Back returns to the pencil');
        await page.locator('#fit-back').click();
        await page.locator('#fit-start-create').click();
        assert.equal(await page.locator('#fit-create-name').inputValue(), 'Garage day 3', `${name} Create opens the unsaved change`);
        await page.locator('#fit-create-fresh').click();
        await page.locator('#fit-create-fresh-yes').click();
        await page.waitForFunction(() => document.getElementById('fit-create-name').value === '');
        await focused('fit-screen-title', 'a new workout opens at its title');
        assert.equal(await page.locator('#fit-create-fresh').count(), 0, `${name} an empty workout has nothing to discard`);
        await page.locator('#fit-back').click();
        await page.locator('#fit-start-choose').click();
        await page.locator('[id^="fit-choose-edit-"]').click();
        // The screen moves focus to its title once drawn, and WebKit types into whatever has focus.
        await focused('fit-screen-title', 'the workout opens for changes again');
        assert.equal(await page.locator('#fit-create-name').inputValue(), 'Garage day', `${name} the saved workout is as it was`);
        await page.locator('#fit-create-name').fill('Garage day 2');
        await page.locator('#fit-create-save').click();
        await page.locator('.fit-choose-card', {hasText: 'Garage day 2'}).waitFor();
        await focused('fit-choose-own-' + saved[0].id, 'the changed workout has focus among the choices');
        await shoot('7-own');
        await page.locator('[id^="fit-choose-edit-"]').click();
        await page.locator('#fit-create-remove').click();
        await focused('fit-create-keep', 'removing asks first, on Cancel');
        await shoot('8-remove');
        await page.locator('#fit-create-keep').click();
        await focused('fit-create-remove', 'Cancel returns to the bin');
        await page.locator('#fit-create-remove').click();
        await page.locator('#fit-create-remove-yes').click();
        await page.locator('.fit-choose').waitFor();
        await focused('fit-screen-title', 'after removing, the choices take focus at their title');
        assert.equal(await page.locator('[id^="fit-choose-own-"]').count(), 0, `${name} the workout is gone`);
        assert.equal((await list('workout')).length, 0, `${name} from the server as well`);
        assert.deepEqual(errors, [], `${name} no page errors`);
        console.log('PASS', name, 'home, the three choices, choosing, searching and putting a workout together');
    } finally { await browser.close(); }
}

const [only] = process.argv.slice(2);
runWithFixture(async () => { for (const profile of profiles.filter(([name]) => !only || name.startsWith(only))) await run(...profile); })
    .catch(error => { console.error(error); process.exitCode = 1; });

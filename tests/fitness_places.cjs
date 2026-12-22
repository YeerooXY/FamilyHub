// Fitness places and borrowed workouts (owner, 21 Dec 2026): a family workout place chosen and edited in Settings > Equipment, with
// the edit saved once for everyone, and today's workout swapped for another, including a family member's day that the place can only
// partly do. Checked on four profiles for page scroll, sideways scroll and where focus lands.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const output = process.env.FITNESS_CAPTURE;

const profiles = [
    ['windows-1280', chromium, {viewport: {width: 1280, height: 720}}],
    ['mac-webkit-1280', webkit, {...devices['Desktop Safari'], viewport: {width: 1280, height: 800}}],
    ['android-chrome-390', chromium, {...devices['Pixel 7'], viewport: {width: 390, height: 760}}],
    ['iphone-webkit-390', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 760}}]
];
const PLACE = 'd'.repeat(32);
const HOME_GYM = {name: 'Home gym', equipment: ['barbell', 'bench', 'dumbbell', 'rack'],
    exercises: {chest: ['bench-press', 'push-up'], back: ['barbell-row'], shoulders: ['overhead-press'], arms: ['bicep-curl'], legs: ['squat', 'lunge'], core: ['plank']},
    kit: {bar: 20, plates: {'5': 4, '10': 4}, dumbbells: {'10': 2, '12.5': 2}}};

async function run(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark'});
        const errors = [];
        page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
        const post = (route, data) => page.request.post(origin + '/fixture/fitness/' + route,
            data ? {data: JSON.stringify(data), headers: {'content-type': 'application/json'}} : {});
        const get = route => page.request.get(origin + '/fixture/fitness/' + route).then(response => response.json());
        const text = async selector => (await page.locator(selector).innerText()).replace(/\s+/g, ' ').trim();
        const focused = async (id, label) => {
            await page.waitForFunction(expected => document.activeElement?.id === expected, id, {timeout: 4000}).catch(() => {});
            assert.equal(await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName), id, `${name} ${label}`);
        };
        const notOnBody = async label => assert.notEqual(await page.evaluate(() => document.activeElement?.tagName), 'BODY', `${name} ${label}: focus fell to the page`);
        const settle = () => page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation.effect?.getComputedTiming().endTime < 5000)
            .map(animation => animation.finished.catch(() => {}))));
        const shoot = async label => { if (!output) return; fs.mkdirSync(output, {recursive: true}); await settle(); await page.screenshot({path: path.join(output, `places-${name}-${label}.png`)}); };
        // Neither the page nor the content panel scrolls, down or sideways.
        const still = async label => {
            await settle();
            const over = await page.evaluate(() => [document.scrollingElement, document.getElementById('content')].filter(Boolean)
                .map(node => [node.scrollHeight - node.clientHeight, node.scrollWidth - node.clientWidth]));
            for (const [down, across] of over) assert.ok(down <= 1 && across <= 0, `${name} ${label} scrolls by ${down}px down and ${across}px across`);
        };
        const open = async () => {
            await page.goto(origin + '/outage/fitness');
            await page.locator('#fit-tile-lift').waitFor({timeout: 20000});
            await page.waitForFunction(() => !document.querySelector('.fit-loading'));
        };

        await post('reset'); await post('seed/new');
        await post('place/' + PLACE, HOME_GYM);
        await post('family-days/june', {days: [{day: 2, type: 'hypertrophy', exercises: ['squat', 'leg-press', 'lunge']}]});

        // Settings > Equipment lists the family's places beside the lifter's own equipment.
        await open();
        await page.locator('#fit-tile-settings').click();
        await page.locator('#fit-set-equipment').click();
        await page.locator('#fit-place-' + PLACE).waitFor();
        await focused('fit-step-title', 'the equipment step takes focus at its title');
        assert.match(await text('#fit-place-' + PLACE), /^Home gym Family place$/, `${name} the family place is a card`);
        assert.equal(await page.locator('.fit-places > button').count(), 4, `${name} the place and the three own-equipment cards`);
        assert.equal(await page.locator('#fit-place-edit').count(), 0, `${name} own equipment has nothing to edit as a place`);
        // No card overlaps the next, and none is squashed below a readable height.
        const cards = await page.locator('.fit-places > button').evaluateAll(items => items.map(item => item.getBoundingClientRect()).map(box => [box.top, box.bottom, box.height]));
        for (let at = 1; at < cards.length; at++) assert.ok(cards[at][0] >= cards[at - 1][1] - 0.5, `${name} card ${at} overlaps the one above`);
        assert.ok(cards.every(card => card[2] >= 56), `${name} every card is at least 56 px tall ` + JSON.stringify(cards));
        await still('the equipment step');
        await shoot('1-equipment');

        // Choosing the place selects its card; Edit opens its name, then its equipment.
        await page.locator('#fit-place-' + PLACE).click();
        await page.locator('#fit-place-edit').waitFor();
        assert.equal(await page.locator('#fit-place-' + PLACE).getAttribute('aria-pressed'), 'true', `${name} the chosen place is selected`);
        assert.equal(await text('#fit-place-edit'), 'Edit Home gym', `${name} Edit names the place`);
        await page.locator('#fit-place-edit').click();
        await focused('fit-place-name', 'Edit place focuses the name');
        assert.equal(await page.locator('#fit-place-name').inputValue(), 'Home gym', `${name} the name is filled in`);
        await page.locator('#fit-place-name').fill('');
        await page.locator('#fit-setup-next').click();
        await focused('fit-setup-error', 'an empty name is reported at the error');
        assert.equal(await text('#fit-setup-error'), 'Enter a place name.', `${name} the error says what to do`);
        await page.locator('#fit-place-name').fill('Home gym 2');
        await still('editing a place');
        await shoot('2-edit-place');

        // Save goes through the place's own equipment steps and saves the place once, for everyone, then this profile's choice.
        for (let step = 0; step < 12 && !(await page.locator('#fit-set-equipment').count()); step++) {
            await page.locator('#fit-setup-next').click().catch(() => {});
            await page.waitForTimeout(260);
            await notOnBody('a setup step');
        }
        await focused('fit-set-equipment', 'saving returns focus to the Equipment tile');
        const [saved] = await get('places');
        assert.equal(saved.data.name, 'Home gym 2', `${name} the place keeps its new name`);
        assert.ok(saved.at > 1700000000, `${name} the place has a new revision`);
        assert.deepEqual([...saved.data.equipment].sort(), [...HOME_GYM.equipment].sort(), `${name} the place keeps its equipment`);
        const setup = (await get('list/setup'))[0];
        assert.equal(setup.data.place, PLACE, `${name} the profile chose the place`);

        // Today's workout keeps the recommended day as its main action and offers other days, June's among them.
        await page.locator('#fit-back').click();
        await page.locator('#fit-tile-lift').click();
        await page.locator('.fit-ex-card').first().waitFor();
        const recommended = await text('#fit-screen-title');
        assert.match(await text('#fit-start-day'), /Start workout/, `${name} starting the recommended day stays the main action`);
        await page.locator('#fit-other-days').click();
        await page.locator('#fit-other-dialog[open]').waitFor();
        await focused('fit-other-title', 'the choice opens at its title');
        const june = page.locator('.fit-other-option', {hasText: "June's"});
        assert.equal(await june.count(), 1, `${name} June's day is offered`);
        assert.match((await june.innerText()).replace(/\s+/g, ' '), /Barbell squat[^]*instead of Leg press/, `${name} what the place cannot do is swapped, and the swap is named`);
        await shoot('3-choice');
        // Every workout row shows its whole name and exercise line (a grid let the rows shrink and cut the lines).
        const clipped = await page.locator('.fit-other-option').evaluateAll(rows => rows.filter(row => [...row.children].some(part => part.getBoundingClientRect().height < 14)).length);
        assert.equal(clipped, 0, `${name} no workout row cuts its lines`);
        await settle();
        const box = await page.locator('#fit-other-dialog').boundingBox();
        const viewport = page.viewportSize();
        assert.ok(box.y >= 0 && box.y + box.height <= viewport.height + 0.5 && box.x >= 0 && box.x + box.width <= viewport.width, `${name} the choice fits the window ` + JSON.stringify(box));
        // The Lift page behind may scroll; the sheet's own list scrolls inside it.

        // Picking June's day trains her exercises with this lifter's weights at this place.
        await june.click();
        await page.locator('#fit-other-dialog').waitFor({state: 'detached'});
        await focused('fit-screen-title', 'the chosen day takes focus at its title');
        assert.match(await text('#fit-screen-title'), /^June's /, `${name} the day is named after June`);
        const plan = await text('.fit-plan');
        assert.match(plan, /Barbell squat/, `${name} June's squat is planned`);
        assert.match(plan, /Instead of Leg press/, `${name} the leg press the place lacks is swapped and named`);
        assert.equal(await page.locator('.fit-day-pick [aria-checked="true"]').count(), 0, `${name} no week day is marked while another day is chosen`);
        await shoot('4-june');

        // Escape closes the choice without changing it; the recommended day comes back from the same list.
        await page.locator('#fit-other-days').click();
        await page.locator('#fit-other-dialog[open]').waitFor();
        await page.keyboard.press('Escape');
        await page.locator('#fit-other-dialog[open]').waitFor({state: 'detached'}).catch(() => {});
        await notOnBody('Escape');
        assert.match(await text('#fit-screen-title'), /^June's /, `${name} Escape keeps June's day`);
        if (await page.locator('#fit-other-dialog').count()) await page.locator('#fit-other-dialog').waitFor({state: 'detached'});
        await page.locator('#fit-other-days').click();
        await page.locator('#fit-recommended').click();
        await page.locator('#fit-other-dialog').waitFor({state: 'detached'});
        await focused('fit-screen-title', 'the recommended day takes focus at its title');
        assert.equal(await text('#fit-screen-title'), recommended, `${name} the recommended day returns`);

        assert.deepEqual(errors, [], `${name} no page errors`);
        console.log('PASS', name, 'shared places, the place editor and borrowed workouts');
    } finally { await browser.close(); }
}

const [only] = process.argv.slice(2);
runWithFixture(async () => { for (const profile of profiles.filter(([name]) => !only || name.startsWith(only))) await run(...profile); })
    .catch(error => { console.error(error); process.exitCode = 1; });

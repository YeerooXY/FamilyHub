// Fitness places and borrowed workouts (owner, 21 Dec 2026): a family workout place chosen and edited in Settings > Equipment, with
// the edit saved once for everyone, and today's workout swapped for another, including a family member's day that the place can only
// partly do. Checked on four profiles for page scroll, sideways scroll and where focus lands.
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
        const openChoices = async () => { await page.locator('#fit-back').click(); await page.locator('#fit-start-choose').click(); };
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
        // No card overlaps the next, and none is squashed below a readable height.
        const cards = await page.locator('.fit-places > button').evaluateAll(items => items.map(item => item.getBoundingClientRect()).map(box => [box.top, box.bottom, box.height]));
        for (let at = 1; at < cards.length; at++) assert.ok(cards[at][0] >= cards[at - 1][1] - 0.5, `${name} card ${at} overlaps the one above`);
        assert.ok(cards.every(card => card[2] >= 56), `${name} every card is at least 56 px tall ` + JSON.stringify(cards));
        await still('the equipment step');
        await shoot('1-equipment');

        // Choosing and editing are apart (owner, 27 Dec 2026): Edit places lists the places and opens one place's equipment.
        const place = async () => (await get('list/setup'))[0].data;
        const leaveEditor = async label => {
            for (let step = 0; step < 12 && await page.locator('.fit-setup[data-step="gear"], .fit-setup[data-step^="ladder"], .fit-setup[data-step="machines"], .fit-setup[data-step="place-name"]').count(); step++) {
                await page.locator('#fit-setup-next').click().catch(() => {});
                await page.waitForTimeout(300);
                await notOnBody(label);
            }
        };
        await page.locator('#fit-places-edit').click();
        await page.locator('.fit-place-list').waitFor();
        await focused('fit-step-title', 'Edit places takes focus at its title');
        assert.equal(await page.locator('.fit-place-list button').count(), 3, `${name} the family place, the gym and home can be edited`);
        await still('Edit places');
        await shoot('2-edit-places');
        await page.locator('#fit-edit-' + PLACE).click();
        await page.locator('#fit-place-name').waitFor();
        await focused('fit-step-title', 'the place opens at its title');
        assert.equal(await page.locator('#fit-place-name').inputValue(), 'Home gym', `${name} the name is filled in`);
        await page.locator('#fit-place-name').fill('');
        await page.locator('#fit-setup-next').click();
        await focused('fit-setup-error', 'an empty name is reported at the error');
        assert.equal(await text('#fit-setup-error'), 'Enter a place name.', `${name} the error says what to do`);
        await page.locator('#fit-place-name').fill('Home gym 2');
        await still('editing a place');
        await shoot('3-place-name');
        const before = await place();
        await page.locator('#fit-setup-next').click();
        await page.locator('#fit-gear').waitFor();
        assert.equal(await text('#fit-section'), 'Home gym 2', `${name} the steps say whose equipment it is`);
        await shoot('4-gear');
        await leaveEditor('a family place step');
        await focused('fit-edit-' + PLACE, 'saving a place returns to it in the list');
        const [saved] = await get('places');
        assert.equal(saved.data.name, 'Home gym 2', `${name} the place keeps its new name`);
        assert.ok(saved.at > 1700000000, `${name} the place has a new revision`);
        assert.deepEqual([...saved.data.equipment].sort(), [...HOME_GYM.equipment].sort(), `${name} the place keeps its equipment`);
        await page.waitForFunction(id => document.getElementById(id)?.textContent.includes('Home gym 2'), 'fit-edit-' + PLACE);
        assert.deepEqual(await place(), before, `${name} editing a place does not choose it`);

        // Home gets its equipment once; the place trained at stays the same until another is chosen.
        await page.locator('#fit-edit-home').click();
        await page.locator('#fit-gear').waitFor();
        await page.locator('#fit-setup-back').click();
        await focused('fit-edit-home', 'Back leaves the editor to its row');
        await page.locator('#fit-edit-home').press('Enter');
        await page.locator('#fit-gear').waitFor();
        await page.locator('#fit-equip-dumbbell[aria-pressed="true"]').click();
        await page.locator('#fit-equip-dumbbell[aria-pressed="false"]').waitFor();
        await leaveEditor('a home step');
        await focused('fit-edit-home', 'saving home returns to it in the list');
        let mine = await place();
        assert.deepEqual([mine.equipment, mine.place], [before.equipment, before.place], `${name} entering home changes nothing else`);
        assert.ok(mine.own.home.equipment.includes('bands') && !mine.own.home.equipment.includes('dumbbell'), `${name} home is saved on its own`);
        await page.evaluate(() => window.fitnessBack());
        await focused('fit-places-edit', 'Android Back returns to the choice');

        // Choosing home, then body weight, then home again: one press and Save, and home still has what was entered.
        const choose = async card => {
            await page.locator(card).click();
            await page.locator(card + '[aria-pressed="true"]').waitFor();
            assert.equal(await page.locator('.fit-places [aria-pressed="true"]').count(), 1, `${name} one place is selected`);
            assert.equal(await text('#fit-setup-next'), 'Save', `${name} a place with equipment is saved at once`);
            await page.locator('#fit-setup-next').click();
            await focused('fit-set-equipment', 'saving returns focus to the Equipment tile');
            return place();
        };
        const reopen = async () => { await page.locator('#fit-set-equipment').click(); await page.locator('.fit-places').waitFor(); };
        const home = mine.own.home.equipment;
        await shoot('5-choice');
        mine = await choose('#fit-preset-home');
        assert.deepEqual([mine.own_id, mine.equipment], ['home', home], `${name} home is trained at`);
        await reopen();
        mine = await choose('#fit-preset-none');
        assert.deepEqual([mine.own_id, mine.equipment, mine.own.home.equipment], ['none', [], home], `${name} body weight keeps home as it was`);
        await reopen();
        assert.equal(await page.locator('#fit-preset-none').getAttribute('aria-pressed'), 'true', `${name} the saved choice is selected`);
        await page.locator('#fit-preset-home').click(); await page.locator('#fit-preset-home[aria-pressed="true"]').waitFor();
        await shoot('6-home-selected');
        mine = await choose('#fit-preset-home');
        assert.deepEqual(mine.equipment, home, `${name} home comes back whole`);
        // A place never entered asks for its equipment once.
        if (!mine.own?.gym) {
            await reopen();
            await page.locator('#fit-preset-gym').click(); await page.locator('#fit-preset-gym[aria-pressed="true"]').waitFor();
            assert.equal(await text('#fit-setup-next'), 'Continue', `${name} the gym has no equipment yet`);
            await page.locator('#fit-setup-next').click();
            await page.locator('#fit-gear').waitFor();
            await page.locator('#fit-setup-back').click();
            await focused('fit-preset-gym', 'Back returns to the card');
            await page.locator('#fit-setup-back').click();
            await focused('fit-set-equipment', 'Back leaves for Settings');
            assert.deepEqual((await place()).equipment, home, `${name} leaving changes nothing`);
        }
        await reopen();
        mine = await choose('#fit-place-' + PLACE);
        assert.equal(mine.place, PLACE, `${name} the profile chose the place`);

        // Today's workout keeps the recommended day as its main action and offers other days, June's among them.
        await page.locator('#fit-back').click();
        await openLift(page);
        await page.locator('.fit-ex-card').first().waitFor();
        const recommended = await text('#fit-screen-title');
        assert.match(await text('#fit-start-day'), /Start workout/, `${name} starting the recommended day stays the main action`);
        await openChoices();
        await focused('fit-screen-title', 'the choice opens at its title');
        await page.locator('.fit-choose-people button', {hasText: 'June'}).click();
        const june = page.locator('.fit-choose-card[id^="fit-choose-family-"]');
        await june.first().waitFor();
        assert.equal(await june.count(), 1, `${name} June's day is offered`);
        await shoot('3-choice');

        // Picking June's day trains her exercises with this lifter's weights at this place.
        await june.click();
        await focused('fit-screen-title', 'the chosen day takes focus at its title');
        assert.match(await text('#fit-screen-title'), /^June's /, `${name} the day is named after June`);
        const plan = await text('.fit-plan');
        assert.match(plan, /Barbell squat/, `${name} June's squat is planned`);
        assert.match(plan, /Instead of Leg press/, `${name} the leg press the place lacks is swapped and named`);
        await shoot('4-june');

        // Back from the choices keeps June's day first; the recommended one comes back from the start screen.
        await openChoices();
        await page.locator('.fit-choose').waitFor();
        await page.locator('#fit-back').click();
        await focused('fit-start-choose', 'Back returns to Choose');
        await page.locator('#fit-start-continue').click();
        await page.locator('.fit-lift').waitFor();
        assert.match(await text('#fit-screen-title'), /^June's /, `${name} Back keeps June's day`);
        await openChoices();
        await page.locator('.fit-choose-card[id^="fit-choose-day-"]', {hasText: recommended}).first().click();
        await focused('fit-screen-title', 'the recommended day takes focus at its title');
        assert.equal(await text('#fit-screen-title'), recommended, `${name} the recommended day returns`);

        assert.deepEqual(errors, [], `${name} no page errors`);
        console.log('PASS', name, 'shared places, the place editor and borrowed workouts');
    } finally { await browser.close(); }
}

const [only] = process.argv.slice(2);
runWithFixture(async () => { for (const profile of profiles.filter(([name]) => !only || name.startsWith(only))) await run(...profile); })
    .catch(error => { console.error(error); process.exitCode = 1; });

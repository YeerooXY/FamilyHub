// The exercise cards of the workout screen (28 Dec 2026): the name never runs into the drawing, the text keeps clear of the card's
// edges, and a max check says so and does not compare its single with last week's sets.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const openLift = require('./fitness_open.cjs');
const output = process.env.FITNESS_CAPTURE, hungarian = process.env.FAMILYHUB_LANGUAGE === 'hu';
const profiles = [
    ['windows-1280', chromium, {viewport: {width: 1280, height: 720}}],
    ['mac-webkit-1280', webkit, {...devices['Desktop Safari'], viewport: {width: 1280, height: 800}}],
    ['android-chrome-360', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 760}}],
    ['android-sideways', chromium, {...devices['Pixel 7'], viewport: {width: 760, height: 360}}],
    ['iphone-webkit-390', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 760}}]
];

async function run(name, engine, options, type) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark'});
        const post = (route, data) => page.request.post(origin + '/fixture/fitness/' + route,
            data ? {data: JSON.stringify(data), headers: {'content-type': 'application/json'}} : {});
        await post('reset'); await post('seed/new');
        const monday = new Date(); monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
        const week = [monday.getFullYear(), monday.getMonth() + 1, monday.getDate()].map(part => String(part).padStart(2, '0')).join('-');
        const one = type === 'max', items = ['decline-dumbbell-press', 'dumbbell-skull-crusher', 'single-leg-bridge', 'reverse-wrist-curl'];
        await post('entry/' + 'd'.repeat(32), {kind: 'plan', at: Math.floor(Date.now() / 1000), data: {week, days: [0, 1, 2, 3, 4, 5, 6].map(day => ({day, type: 'strength',
            items: items.map((exercise, place) => one && !place ? {exercise, sets: 1, reps: 1, kg: 27.5, rest_s: 300} : {exercise, sets: 4, reps: 8, kg: 20, rest_s: 120})}))}});
        await post('entry/' + 'c'.repeat(32), {kind: 'lift', at: Math.floor(Date.now() / 1000) - 8 * 86400,
            data: {exercise: 'Decline dumbbell press', sets: [1, 2, 3, 4].map(() => ({kg: 22.5, reps: 6, rir: 2, warmup: false}))}});
        await page.goto(origin + '/outage/fitness');
        await page.locator('#fit-tile-lift').waitFor({timeout: 20000});
        await page.waitForFunction(() => !document.querySelector('.fit-loading'));
        await openLift(page);
        const cards = page.locator('.fit-ex-card');
        await cards.first().waitFor();
        assert.equal(await cards.count(), items.length, `${name} ${type} cards`);
        await page.waitForTimeout(500);
        const issues = await cards.evaluateAll(all => all.flatMap(card => {
            const box = card.getBoundingClientRect(), art = card.querySelector('.fit-level-art').getBoundingClientRect(), text = document.createRange();
            text.selectNodeContents(card.querySelector('span'));
            const lines = [...text.getClientRects()], label = card.querySelector('b').textContent, found = [];
            if (lines.some(line => line.right > art.left + 1 && line.bottom > art.top && line.top < art.bottom)) found.push(label + ' runs into the drawing');
            if (Math.min(...lines.map(line => line.top)) < box.top + 8 || Math.max(...lines.map(line => line.bottom)) > box.bottom - 8) found.push(label + ' touches the card\'s edge');
            return found;
        }));
        assert.deepEqual(issues, [], `${name} ${type}`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${name} sideways scroll`);
        const first = (await cards.first().innerText()).replace(/\s+/g, ' ');
        if (!hungarian) assert.match(first, one ? /press Max check, Lower/ : /press 4 sets, Lower/);
        assert.equal(await cards.first().locator('.fit-ex-change').count() > 0, !one, `${name} ${type} change since last time`);
        if (output) { fs.mkdirSync(output, {recursive: true}); await cards.first().scrollIntoViewIfNeeded(); await page.screenshot({path: path.join(output, `${name}-${type}${hungarian ? '-hu' : ''}.png`)}); }
        console.log(`${name} ${type} cards passed`);
    } finally {
        await browser.close();
    }
}

runWithFixture(async () => { for (const profile of profiles) if (!process.env.PROFILE || profile[0].startsWith(process.env.PROFILE)) for (const type of ['max', 'strength']) await run(...profile, type); });

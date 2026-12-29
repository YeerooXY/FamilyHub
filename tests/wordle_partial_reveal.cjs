// A player who has finished sees the other finished boards while a third profile is still playing.
const assert = require('node:assert/strict');
const {goHome} = require('./support/home.cjs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');

async function check(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, reducedMotion: 'reduce'});
        await page.request.post(origin + '/fixture/startup/wordle-partial');
        await page.request.post(origin + '/fixture/wordle-reset/86400');
        await page.request.post(origin + '/fixture/wordle-member/-1/false');
        await page.goto(origin);
        await page.getByRole('button', {name: /^Games\b/}).click();
        await page.getByRole('button', {name: /^Daily Wordle\b/}).click();
        await page.getByRole('button', {name: 'Submit guess', exact: true}).waitFor();
        const panel = page.locator('.daily-wordle');
        const june = panel.getByRole('button', {name: /^June,/});
        await panel.getByText('Results appear when everyone has finished.', {exact: true}).waitFor();
        assert.equal(await june.count(), 0, name + ' June stays hidden until Alex has finished');
        const keys = panel.getByRole('group', {name: 'On-screen keyboard'});
        for (const letter of 'CRATE') await keys.getByRole('button', {name: letter, exact: true}).click();
        await panel.getByRole('group', {name: /C, R, A, T, E/}).waitFor();
        await panel.getByRole('button', {name: 'Submit guess', exact: true}).click();
        await panel.getByText('More results appear when everyone has finished.', {exact: true}).waitFor();
        await june.waitFor();
        assert.equal(await panel.getByRole('button', {name: /^Zoe,/}).count(), 0, name + ' a profile still playing stays hidden');
        // Today on the Leaderboard stays private even when the puzzle shows another finished board.
        await goHome(page);
        await page.locator('.hub-card.hub-leaderboard').click();
        const leaderboard = page.locator('.leaderboard-page');
        await leaderboard.locator('#lb-board-wordle').click();
        await leaderboard.locator('.lb-race[data-board=wordle]').waitFor();
        await leaderboard.locator('#lb-period').click();
        await leaderboard.locator('#lb-period-today').click();
        await leaderboard.getByText('Results appear when everyone has finished.', {exact: true}).waitFor();
        assert.deepEqual(await leaderboard.locator('#lb-results > .lb-results-content .lb-lane').evaluateAll(rows => rows.map(row => row.dataset.profileKey)), ['fixture']);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, name + ' fits the viewport');
        console.log(name + ': partial reveal passed');
    } finally {
        await browser.close();
        await fetch(origin + '/fixture/startup/default', {method: 'POST'});
    }
}

runWithFixture(async () => {
    for (const [name, engine, profile] of [
        ['windows-chromium', chromium, {viewport: {width: 1280, height: 900}}],
        ['android-chromium', chromium, {...devices['Pixel 7']}],
        ['iphone-webkit', webkit, {...devices['iPhone 13']}]
    ]) await check(name, engine, profile);
}).catch(error => { console.error(error); process.exitCode = 1; });

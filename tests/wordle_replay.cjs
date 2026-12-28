// A finished word turns its tiles once (owner, 25 Dec 2026: "the first frame has the other finishing, then it gets dropped").
// The board turned them again as it slid away for the next word and when Past words closed, and playing the same word twice
// opened its meaning before the tiles had turned. Runs with normal motion on a Chromium and a WebKit phone.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');

// The same scrambling as SharedGames.cs.
const mask = Buffer.from('FamilyHub shared puzzle');
const shared = word => 'https://music.fixture.test/api/play/wordle/' + Buffer.from(Buffer.from(word + '~june').map((byte, i) => byte ^ mask[i % mask.length])).toString('base64url');

// A page left this way ends at once, so it cannot take the next page's shared word.
const leave = async page => { await page.goto('about:blank'); await page.waitForTimeout(1000); };

// Today's result takes four seconds to save. A shared word started meanwhile stays on the board with its guess.
async function overtaken(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark', reducedMotion: 'reduce'});
        page.setDefaultTimeout(12000);
        await page.goto(origin);
        await page.getByRole('button', {name: /^Games\b/}).click();
        await page.getByRole('button', {name: /^Daily Wordle\b/}).click();
        const playing = value => page.waitForFunction(expected => document.querySelector('.daily-wordle')?.dataset.playing === expected, String(value));
        const words = () => page.evaluate(() => [...document.querySelectorAll('.dw-board .dw-row')].map(row => row.textContent.trim().slice(0, 5)).filter(Boolean));
        await page.getByRole('button', {name: 'Submit guess', exact: true}).waitFor();
        await playing(true);
        await page.waitForTimeout(400);   // The board takes keys about 0.1 s after it is drawn.
        await page.keyboard.type('crate'); await page.keyboard.press('Enter');
        await playing(false);
        await page.request.post(origin + '/fixture/game-link?url=' + encodeURIComponent(shared('slate')));
        await playing(true);
        await page.keyboard.type('crane'); await page.keyboard.press('Enter');
        const until = Date.now() + 6000;
        while (Date.now() < until) {
            await page.waitForTimeout(250);
            assert.deepEqual(await words(), ['CRANE'], name + ': today\'s finished word took the board');
        }
        assert.equal(await page.locator('.daily-wordle').getAttribute('data-playing'), 'true');
        assert.match(await page.locator('.dw-family-card[title*="(you)"]').getAttribute('aria-label'), /1 of 6 guesses/, name + ': the daily result is lost');
        await leave(page);
        console.log('PASS ' + name + ' shared word');
    } finally { await browser.close(); }
}

async function check(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark'});
        await page.request.post(origin + '/fixture/wordle-reset/86400');
        await page.goto(origin);
        await page.getByRole('button', {name: /^Games\b/}).click();
        await page.getByRole('button', {name: /^Daily Wordle\b/}).click();
        const panel = page.locator('.daily-wordle'), opener = panel.getByRole('button', {name: 'Play a random word'});
        await opener.waitFor({timeout: 15000});
        for (let quiet = 0; quiet < 2;) {
            await page.waitForTimeout(700);
            if (await page.locator('dialog[open]').count()) { quiet = 0; await page.keyboard.press('Escape'); } else quiet++;
        }
        await page.evaluate(() => {
            window.turned = [];
            document.addEventListener('animationstart', event => { if (/^dw-(flip-in|bubble-in)$/.test(event.animationName)) window.turned.push(event.animationName); }, true);
        });
        const turned = () => page.evaluate(() => window.turned.splice(0));
        const started = () => page.waitForFunction(() => document.querySelector('.daily-wordle')?.dataset.playing === 'true' && !document.querySelector('.dw-board-new, .dw-board-leaving'));
        const meaning = page.locator('dialog.dw-explanation-dialog[open]');
        const solve = async () => {
            await page.keyboard.type('crate', {delay: 20});
            await page.keyboard.press('Enter');
            await meaning.waitFor({timeout: 15000});
            const seen = await turned();
            assert.equal(seen.filter(animation => animation === 'dw-flip-in').length, 5, `${name}: the meaning waits until all five tiles turned, saw ${seen}`);
            assert.equal(seen.filter(animation => animation === 'dw-bubble-in').length, 1, `${name}: the badge came before the meaning`);
        };
        await opener.click();
        await started();
        await solve();
        const end = await panel.locator('.dw-board .dw-tile').first().evaluate(tile => getComputedStyle(tile).backgroundColor);
        await page.keyboard.press('Escape');
        await meaning.waitFor({state: 'detached'});

        await panel.locator('#dw-menu-open').click();
        await panel.locator('#dw-past-open').click();
        await panel.locator('.dw-past').waitFor();
        await panel.locator('.dw-past button').first().click();
        await panel.locator('.dw-past').waitFor({state: 'detached'});
        await page.waitForTimeout(500);
        assert.deepEqual(await turned(), [], name + ': closing Past words turned the finished word again');
        assert.equal(await panel.locator('.dw-board .dw-tile').first().evaluate(tile => getComputedStyle(tile).backgroundColor), end, name + ': the finished word changed colour');

        // The copy that slides away looks like the board did.
        await page.evaluate(() => new MutationObserver(changes => { for (const change of changes) for (const node of change.addedNodes)
            if (node.classList?.contains('dw-board-leaving')) window.leaving = getComputedStyle(node.querySelector('.dw-tile')).backgroundColor; })
            .observe(document.querySelector('.dw-play-area'), {childList: true}));
        await opener.click();
        await started();
        assert.equal(await page.evaluate(() => window.leaving), end, name + ': the old word is on the board that slides away');
        assert.deepEqual(await turned(), [], name + ': the old word finished again while it slid away');
        await solve();
        await leave(page);
        console.log('PASS ' + name);
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    await fetch(origin + '/fixture/startup/wordle-recap', {method: 'POST'});
    await fetch(origin + '/fixture/wordle-member/-1/false', {method: 'POST'});
    await Promise.all([check('android-chromium', chromium, devices['Pixel 7']), check('iphone-webkit', webkit, devices['iPhone 13'])]);
    for (const [name, engine, options] of [['android-chromium', chromium, devices['Pixel 7']], ['iphone-webkit', webkit, devices['iPhone 13']]]) {
        await fetch(origin + '/fixture/startup/wordle-delayed', {method: 'POST'});
        await overtaken(name, engine, options);
    }
}).catch(error => { console.error(error); process.exitCode = 1; });

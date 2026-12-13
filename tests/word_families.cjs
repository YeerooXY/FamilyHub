// Word Families on the four default browser profiles: the Games tile, layout, picking, a wrong guess, a near miss,
// keyboard use, a full solve, statistics, a new random puzzle and a lost game. Set WORDFAMILIES_CAPTURE to keep screenshots.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.WORDFAMILIES_CAPTURE;

const profiles = [
    ['windows-chromium', chromium, {viewport: {width: 1280, height: 800}}, 'no-preference'],
    ['mac-webkit', webkit, {viewport: {width: 1280, height: 800}, deviceScaleFactor: 2}, 'reduce'],
    ['android-chromium', chromium, devices['Pixel 7'], 'no-preference'],
    ['iphone-webkit', webkit, devices['iPhone 13'], 'reduce'],
];

async function check(name, engine, options, reducedMotion) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark', reducedMotion});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const shot = async label => { if (capture) await page.screenshot({path: path.join(capture, `${name}-${label}.png`)}); };
        const noSideScroll = async label => assert.ok(await page.evaluate(() =>
            document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${name}: ${label} scrolls sideways`);
        // The previous profile's page saves its game as it closes; give it a moment before clearing.
        await page.waitForTimeout(1000);
        await page.request.post(origin + '/fixture/startup/default');
        await page.request.post(origin + '/fixture/fitness/reset');
        await page.request.post(origin + '/fixture/preferences/forget/wordfamilies-');
        const groups = await (await page.request.get(origin + '/fixture/word-families/today')).json();
        assert.equal(groups.length, 4);
        await page.goto(origin);
        await page.evaluate(() => localStorage.clear());
        await page.getByRole('button', {name: /^Games\b/}).click();
        const tile = page.getByRole('button', {name: /^Word Families\b/});
        await tile.waitFor();
        await noSideScroll('Games');
        await shot('1-games');
        await tile.click();

        const screen = page.locator('.word-families');
        await page.waitForFunction(() => document.activeElement?.id === 'word-families-title');
        const tiles = screen.locator('.wf-tile');
        await page.waitForFunction(() => document.querySelectorAll('.wf-tile').length === 16);
        const word = w => screen.getByRole('button', {name: w, exact: true});
        const pick = async words => {
            for (const w of words) await word(w).click();
            await page.waitForFunction(count => document.querySelectorAll('.wf-tile[aria-pressed="true"]').length === count, words.length);
        };
        const check = screen.getByRole('button', {name: 'Check', exact: true});
        const status = screen.locator('.sd-status');
        const lives = screen.locator('.wf-lives');
        assert.equal(await check.getAttribute('aria-disabled'), 'true', name + ': Check waits for four words');

        // Board and buttons fit in the window, and long words stay inside their tiles.
        const height = await page.evaluate(() => innerHeight);
        const board = await screen.locator('.wf-board').boundingBox();
        const pad = await screen.locator('.wf-pad').boundingBox();
        assert.ok(board.y + board.height <= pad.y, `${name}: board overlaps the buttons`);
        assert.ok(pad.y + pad.height <= height + .5, `${name}: buttons below the window (${pad.y + pad.height} > ${height})`);
        assert.ok(await tiles.evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth + 1)), name + ': a word overflows its tile');
        await noSideScroll('board');
        await shot('2-board');

        // One word from each group is wrong; three of one group is a near miss; each costs one of four mistakes.
        await pick(groups.map(group => group.words[0]));
        await page.waitForFunction(() => document.querySelectorAll('.wf-tile[aria-pressed="true"]').length === 4);
        await check.click();
        await status.getByText('These four are not a group.').waitFor();
        await lives.and(page.getByRole('img', {name: '3 mistakes left'})).waitFor();
        await screen.getByRole('button', {name: 'Clear', exact: true}).click();
        await page.waitForFunction(() => !document.querySelector('.wf-tile[aria-pressed="true"]'));
        await pick([...groups[1].words.slice(0, 3), groups[2].words[0]]);
        await check.click();
        await status.getByText('Close: three of these four belong together.').waitFor();
        await lives.and(page.getByRole('img', {name: '2 mistakes left'})).waitFor();
        // The same four again costs nothing.
        await check.click();
        await status.getByText('You already tried these four.').waitFor();
        await lives.and(page.getByRole('img', {name: '2 mistakes left'})).waitFor();
        await screen.getByRole('button', {name: 'Clear', exact: true}).click();
        await page.waitForFunction(() => !document.querySelector('.wf-tile[aria-pressed="true"]'));

        // Keyboard: arrows move between words, Space picks one.
        await tiles.first().focus();
        await page.keyboard.press('ArrowRight');
        await page.waitForFunction(() => document.activeElement === document.querySelectorAll('.wf-tile')[1]);
        await page.keyboard.press('ArrowDown');
        await page.waitForFunction(() => document.activeElement === document.querySelectorAll('.wf-tile')[5]);
        await page.keyboard.press('Space');
        await page.waitForFunction(() => document.querySelectorAll('.wf-tile')[5].getAttribute('aria-pressed') === 'true');
        await page.keyboard.press('Space');
        await page.waitForFunction(() => !document.querySelector('.wf-tile[aria-pressed="true"]'));
        await pick(groups[3].words.slice(0, 2));
        await page.waitForTimeout(300);
        await shot('3-playing');
        await screen.getByRole('button', {name: 'Clear', exact: true}).click();
        await page.waitForFunction(() => !document.querySelector('.wf-tile[aria-pressed="true"]'));

        // Each group found turns into a bar in its colour; solving all four finishes the game.
        for (const [index, group] of groups.entries()) {
            await pick(group.words);
            await check.click();
            await screen.getByRole('group', {name: new RegExp(': ' + group.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.')}).waitFor();
            if (index === 0) {
                await page.waitForFunction(() => document.querySelectorAll('.wf-tile').length === 12);
                await shot('4-found');
            }
        }
        await screen.locator('#wf-done-title').getByText('Solved with 2 mistakes').waitFor();
        await page.waitForFunction(() => document.activeElement?.id === 'wf-done-title');
        assert.equal(await screen.locator('.wf-group').count(), 4);
        await noSideScroll('solved');
        await shot('5-solved');
        assert.ok(errors.length === 0, name + ': page errors ' + errors.join('; '));

        // The result is saved for every device, and the statistics count it.
        for (let wait = 0; ; wait++) {
            const saved = await (await page.request.get(origin + '/fixture/fitness/list/wordfamilies')).json();
            if (saved.some(entry => entry.data.won === true && entry.data.mistakes === 2 && entry.data.daily === true)) break;
            assert.ok(wait < 40, name + ': the result never reached the server ' + JSON.stringify(saved));
            await page.waitForTimeout(250);
        }
        await screen.getByRole('button', {name: 'Statistics'}).click();
        const stats = page.getByRole('dialog', {name: 'Statistics'});
        await stats.waitFor();
        assert.deepEqual(await stats.locator('.wf-totals dd').allTextContents(), ['1', '100', '1', '1']);
        await stats.getByText('2 mistakes', {exact: true}).waitFor();
        await shot('6-statistics');
        await page.keyboard.press('Escape');
        await stats.waitFor({state: 'hidden'});
        await page.waitForFunction(() => document.activeElement?.id === 'wf-stats-open');

        // A random puzzle starts with focus on the first word.
        await screen.getByRole('button', {name: 'Play another puzzle'}).click();
        const dialog = page.getByRole('dialog', {name: 'New puzzle'});
        await dialog.waitFor();
        await dialog.getByRole('button', {name: /^Today's puzzle/}).getByText('Finished').waitFor();
        await dialog.getByRole('button', {name: /^Random puzzle/}).click();
        await dialog.waitFor({state: 'hidden'});
        await screen.getByText('Free play', {exact: true}).waitFor();
        await page.waitForFunction(() => document.querySelectorAll('.wf-tile').length === 16 && document.activeElement?.classList.contains('wf-tile'));

        // Four mistakes lose, and every group is then shown, plainest first.
        if (name === 'windows-chromium' || name === 'iphone-webkit') {
            // The closing page saves its game as it goes, so clear the saved games only after it has gone.
            await page.goto('about:blank');
            await page.waitForTimeout(1500);
            await page.request.post(origin + '/fixture/fitness/reset');
            await page.request.post(origin + '/fixture/preferences/forget/wordfamilies-');
            await page.goto(origin);
            await page.getByRole('button', {name: /^Games\b/}).click();
            await page.getByRole('button', {name: /^Word Families\b/}).click();
            await page.waitForFunction(() => document.querySelectorAll('.wf-tile').length === 16);
            for (let round = 0; round < 4; round++) {
                await pick(groups.map(group => group.words[round]));
                await check.click();
                await lives.and(page.getByRole('img', {name: round === 3 ? '0 mistakes left' : (3 - round) + (round === 2 ? ' mistake left' : ' mistakes left')})).waitFor();
                if (round < 3) await screen.getByRole('button', {name: 'Clear', exact: true}).click();
            }
            await screen.locator('#wf-done-title').getByText('Not solved this time').waitFor();
            await page.waitForFunction(() => document.activeElement?.id === 'wf-done-title');
            assert.deepEqual(await screen.locator('.wf-group').evaluateAll(bars => bars.map(bar => bar.className.match(/wf-level-(\d)/)[1])), ['1', '2', '3', '4']);
            await shot('7-lost');
        }
        console.log(name + ': word families passed');
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    for (const [name, engine, options, motion] of profiles) await check(name, engine, options, motion);
}).catch(error => { console.error(error); process.exitCode = 1; });

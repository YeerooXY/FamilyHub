// Word Families on the four default browser profiles: the Games tile, layout, picking, a wrong guess, a near miss,
// keyboard use, a full solve, the comparison with your other games, statistics, a new random puzzle
// (straight away once today's is finished) and a lost game. Set WORDFAMILIES_CAPTURE to keep screenshots.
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
        const shot = async label => { if (capture) await page.screenshot({path: path.join(capture, `${name}-${label}.png`), scale: 'css', animations: 'disabled'}); };
        const noSideScroll = async label => assert.ok(await page.evaluate(() =>
            document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${name}: ${label} scrolls sideways`);
        // The previous profile's page saves its game as it closes; give it a moment before clearing.
        await page.waitForTimeout(1000);
        await page.request.post(origin + '/fixture/startup/default');
        await page.request.post(origin + '/fixture/fitness/reset');
        await page.request.post(origin + '/fixture/preferences/forget/wordfamilies-');
        const time = async utc => assert.ok((await page.request.post(origin + '/fixture/word-families/time?utc=' + utc)).ok());
        const today = async () => (await page.request.get(origin + '/fixture/word-families/today')).json();
        await page.goto(origin);
        await page.evaluate(() => localStorage.clear());
        await page.getByRole('button', {name: /^Games\b/}).click();
        const tile = page.getByRole('button', {name: /^Word Families\b/});
        await tile.waitFor();
        await noSideScroll('Games');
        await shot('1-games');
        const overnight = name === 'windows-chromium';
        await time(overnight ? '2026-12-23T22:59:55Z' : '2026-12-24T11:00:00Z');
        await tile.click();

        const screen = page.locator('.word-families');
        await page.waitForFunction(() => document.activeElement?.id === 'word-families-title');
        const tiles = screen.locator('.wf-tile');
        const reopen = async () => {
            await page.reload();
            await page.getByRole('button', {name: /^Games\b/}).click();
            await tile.click();
            await page.waitForFunction(() => document.activeElement?.id === 'word-families-title');
        };
        await page.waitForFunction(() => document.querySelectorAll('.wf-tile').length === 16);
        const word = w => screen.getByRole('button', {name: w, exact: true});
        if (overnight) {
            // Leave a tile focused through Budapest midnight without triggering a visibility event.
            await word('PUMPKIN').focus();
            await page.keyboard.press('Enter');
            await word('PUMPKIN').and(screen.locator('[aria-pressed=true]')).waitFor();
            // The picked word keeps yesterday's board (owner, 27 Dec 2026); an untouched board moves on when the person comes back.
            await screen.locator('.sd-chip').first().getByText('Wed 23 Dec').waitFor({timeout: 8500});
            await word('PUMPKIN').and(screen.locator('[aria-pressed=true]')).waitFor();
            await word('PUMPKIN').click();
            await screen.locator('.wf-tile[aria-pressed=true]').waitFor({state: 'detached'});
            await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
            await word('BEJGLI').waitFor({timeout: 8500});
            await page.waitForFunction(() => document.activeElement?.id === 'word-families-title');
            assert.equal(await screen.locator('.wf-picked').count(), 0);
        }
        const groups = await today();
        assert.equal(groups.length, 4);
        assert.ok(groups[0].words.includes('BEJGLI'), name + ': the dated board opened');
        assert.deepEqual((await tiles.allTextContents()).sort(), groups.flatMap(group => group.words).sort());
        const motion = await tiles.first().evaluate(node => getComputedStyle(node).animationName);
        assert.equal(motion, reducedMotion === 'reduce' ? 'none' : 'wf-deal', name + ': tile entry');
        const pick = async words => {
            for (const w of words) await word(w).click();
            await page.waitForFunction(count => document.querySelectorAll('.wf-tile[aria-pressed="true"]').length === count, words.length);
        };
        const check = screen.getByRole('button', {name: 'Check', exact: true});
        const status = screen.locator('.sd-status');
        const lives = screen.locator('.wf-lives');
        assert.equal(await check.getAttribute('aria-disabled'), 'true', name + ': Check waits for four words');

        const checkFit = async () => {
            const viewport = page.viewportSize();
            const label = name + ' ' + viewport.width + '×' + viewport.height;
            const board = await screen.locator('.wf-board').boundingBox();
            for (const selector of ['.sd-header', '.sd-context', '.wf-pad, .sd-done', ...(await screen.locator('.wf-compare').isVisible() ? ['.wf-compare'] : [])]) {
                if (selector === '.wf-compare') {
                    // The comparison sits below or beside the board, and the result below it, all inside the window.
                    const compare = await screen.locator(selector).boundingBox(), done = await screen.locator('.sd-done').boundingBox();
                    assert.ok(compare.y + compare.height <= done.y + .5 || compare.x >= done.x + done.width, label + ': the comparison overlaps the result');
                    assert.ok(compare.y + compare.height <= viewport.height + .5, label + ': the comparison runs below the window');
                    continue;
                }
                const control = await screen.locator(selector).boundingBox();
                assert.ok(board.y + board.height <= control.y || control.y + control.height <= board.y ||
                    board.x + board.width <= control.x, label + ': board overlaps ' + selector);
                assert.ok(control.y + control.height <= viewport.height + .5, label + ': controls below the window');
            }
            assert.ok(board.y + board.height <= viewport.height + .5, label + ': board below the window');
            assert.ok(await screen.locator('.sd-header button').evaluateAll(nodes =>
                nodes.every(node => node.offsetWidth >= 44 && node.offsetHeight >= 44)), label + ': compressed header buttons');
            const broken = await tiles.evaluateAll(nodes => nodes.filter(node => {
                const range = document.createRange();
                range.selectNodeContents(node);
                return node.scrollWidth > node.clientWidth + 1 || range.getClientRects().length > 1;
            }).map(node => node.textContent));
            assert.deepEqual(broken, [], label + ': split words');
            await noSideScroll('board');
        };
        await checkFit();
        assert.equal(await screen.locator('.sd-status').textContent(), '', name + ': mode shown once');
        await shot('2-board');
        if (options.isMobile) {
            for (const viewport of [{width: 320, height: 600}, {width: 568, height: 320}, {width: 844, height: 390}]) {
                await page.setViewportSize(viewport);
                await checkFit();
                await shot('board-' + viewport.width);
            }
            await page.setViewportSize(options.viewport);
        }

        // One word from each group is wrong; three of one group is a near miss; each costs one of four mistakes.
        await pick(groups.map(group => group.words[0]));
        await check.click();
        if (reducedMotion !== 'reduce') {
            await screen.locator('.wf-hop').first().waitFor();
            assert.equal(await screen.locator('#wf-new-open').getAttribute('aria-disabled'), 'true');
            assert.equal(await screen.locator('.wf-hop').first().evaluate(node => getComputedStyle(node).animationName), 'wf-hop');
        }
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
        await page.keyboard.press('Tab');
        await page.waitForFunction(() => document.activeElement === document.querySelectorAll('.wf-tile')[1]);
        await page.keyboard.press('Shift+Tab');
        await page.waitForFunction(() => document.activeElement === document.querySelector('.wf-tile'));
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.activeElement?.getAttribute('aria-pressed') === 'true');
        await page.keyboard.press('Space');
        await page.waitForFunction(() => document.activeElement?.getAttribute('aria-pressed') === 'false');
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
                const entry = await screen.locator('.wf-group').evaluate(node => getComputedStyle(node).animationName);
                assert.equal(entry, reducedMotion === 'reduce' ? 'none' : 'wf-group-in');
                await shot('4-found');
                if (overnight) {
                    const remaining = await tiles.allTextContents();
                    await reopen();
                    assert.deepEqual(await tiles.allTextContents(), remaining);
                    await lives.and(page.getByRole('img', {name: '2 mistakes left'})).waitFor();
                }
            }
        }
        await screen.locator('#wf-done-title').getByText('Solved with 2 mistakes').waitFor();
        await page.waitForFunction(() => document.activeElement?.id === 'wf-done-title');
        assert.equal(await screen.locator('.wf-group').count(), 4);
        await noSideScroll('solved');
        // Beside the board: this game against your other games. The first game has nothing to beat yet.
        const compare = screen.getByRole('region', {name: 'Against your other games'});
        await compare.getByText('Your first game. The next ones show here against it.').waitFor();
        assert.equal(await compare.locator('.wf-bar.wf-yours').count(), 2, name + ': one lit bar for time and one for mistakes');
        assert.equal(await compare.locator('.wf-measure-head b').nth(1).textContent(), '2');
        await compare.getByRole('img', {name: 'Mistakes per game.'}).waitFor();
        await checkFit();
        await shot('5-solved');
        if (options.isMobile) {
            for (const viewport of [{width: 568, height: 320}, {width: 844, height: 390}]) {
                await page.setViewportSize(viewport);
                await checkFit();
                await shot('solved-' + viewport.width);
            }
            await page.setViewportSize(options.viewport);
        }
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

        // Play another puzzle opens the choices, which include puzzles the family sent. A random one starts with focus on the first word.
        const dialog = page.getByRole('dialog', {name: 'New puzzle'});
        const again = screen.getByRole('button', {name: 'Play another puzzle'});
        assert.equal(await again.getAttribute('aria-haspopup'), 'dialog', name + ': the button says that a window opens');
        if (options.isMobile) await again.tap();
        else await again.click();
        await dialog.getByRole('button', {name: /^Today's puzzle/}).getByText('Finished', {exact: true}).waitFor();
        await dialog.getByRole('button', {name: 'Random puzzle'}).click();
        if (reducedMotion !== 'reduce') {
            await screen.locator('.wf-leaving').waitFor();
            assert.equal(await screen.locator('.wf-group').first().evaluate(node => getComputedStyle(node).animationName), 'wf-leave');
        }
        await screen.getByText('Free play', {exact: true}).waitFor();
        await page.waitForFunction(() => document.querySelectorAll('.wf-tile').length === 16 && document.activeElement?.classList.contains('wf-tile'));
        assert.equal(await dialog.isVisible(), false, name + ': the choices close with the choice');
        assert.equal(await tiles.nth(15).evaluate(node => getComputedStyle(node).animationName), reducedMotion === 'reduce' ? 'none' : 'wf-deal');
        await shot('8-new');

        // A free-play board survives the day change. Returning to Today opens the new date, not yesterday's result.
        const free = await tiles.allTextContents();
        if (name === 'iphone-webkit') {
            await reopen();
            await screen.getByText('Free play', {exact: true}).waitFor();
            assert.deepEqual(await tiles.allTextContents(), free);
        }
        await time('2026-12-24T23:01:00Z');
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        await screen.locator('#wf-new-open').click();
        await dialog.getByRole('button', {name: /^Today's puzzle/}).getByText('Not finished').waitFor();
        assert.deepEqual(await tiles.allTextContents(), free);
        await dialog.getByRole('button', {name: /^Today's puzzle/}).press('Enter');
        await dialog.waitFor({state: 'hidden'});
        await word('TINSEL').waitFor();
        await page.waitForFunction(() => document.activeElement === document.querySelector('.wf-tile'));
        assert.deepEqual((await tiles.allTextContents()).sort(), (await today()).flatMap(group => group.words).sort());
        await shot('9-next-day');

        if (name === 'mac-webkit') {
            // A second device has no local game, but the same day's result is on the family server.
            await page.goto('about:blank');
            await page.request.post(origin + '/fixture/preferences/forget/wordfamilies-');
            await time('2026-12-24T11:00:00Z');
            await page.goto(origin);
            await page.getByRole('button', {name: /^Games\b/}).click();
            await tile.click();
            await screen.locator('#wf-done-title').getByText('Solved on another device').waitFor();
            await page.waitForFunction(() => document.activeElement?.id === 'wf-done-title');
            assert.deepEqual(await screen.locator('.wf-group strong').allTextContents(), groups.map(group => group.name));
            await shot('10-synced');
        }

        // Four mistakes lose, and every group is then shown, plainest first.
        if (name === 'windows-chromium' || name === 'iphone-webkit') {
            // The closing page saves its game as it goes, so clear the saved games only after it has gone.
            await page.goto('about:blank');
            await page.waitForTimeout(1500);
            await page.request.post(origin + '/fixture/fitness/reset');
            await page.request.post(origin + '/fixture/preferences/forget/wordfamilies-');
            await time('2026-12-24T11:00:00Z');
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
            await screen.locator('#wf-again:not([aria-disabled=true])').waitFor();
            assert.deepEqual(await screen.locator('.wf-group').evaluateAll(bars => bars.map(bar => bar.className.match(/wf-level-(\d)/)[1])), ['1', '2', '3', '4']);
            await shot('7-lost');
            await screen.getByRole('region', {name: 'Against your other games'}).locator('.wf-measure-head b').first().getByText('Not solved').waitFor();
            await screen.locator('#wf-again').click();
            await dialog.getByRole('button', {name: 'Random puzzle'}).click();
            await screen.getByText('Free play', {exact: true}).waitFor();
            await page.waitForFunction(() => document.activeElement?.classList.contains('wf-tile'));
            // After midnight today's puzzle is new and unplayed.
            await time('2026-12-25T01:00:00Z');
            await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
            await screen.locator('#wf-new-open').click();
            await dialog.getByText('Not finished', {exact:true}).waitFor();
            await page.keyboard.press('Escape');
            await page.waitForFunction(() => document.activeElement?.id === 'wf-new-open');
            await screen.locator('#wf-new-open').click();
            await dialog.getByRole('button', {name: /^Today's puzzle/}).click();
            await word('TINSEL').waitFor();
        }
        assert.deepEqual(errors, [], name + ': uncaught page errors');
        console.log(name + ': word families passed');
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    const only = process.env.WORDFAMILIES_PROFILES?.split(',');
    for (const [name, engine, options, motion] of profiles.filter(([name]) => !only || only.includes(name))) await check(name, engine, options, motion);
}).catch(error => { console.error(error); process.exitCode = 1; });

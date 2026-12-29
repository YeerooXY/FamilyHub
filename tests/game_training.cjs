// The training of Sudoku, Topple and Shapes on the four default browser profiles, a small phone and a phone on its side: the switch and the
// list fit, every lesson board can be played to its end, wrong answers, Show me, Back, focus, and what was learned stays after a reload.
// TRAINING_CAPTURE keeps screenshots, TRAINING_PROFILES (comma separated) runs only some profiles.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.TRAINING_CAPTURE;
const phone = (width, height) => ({viewport: {width, height}, isMobile: true, hasTouch: true, deviceScaleFactor: 2});
// Which profile plays which games to the end; every profile opens every lesson of its games.
const profiles = [
    ['windows-chromium', chromium, {viewport: {width: 1280, height: 720}}, 'dark', ['Sudoku', 'Topple']],
    ['mac-webkit', webkit, {viewport: {width: 1280, height: 800}, deviceScaleFactor: 2}, 'light', ['Shapes']],
    ['android-chromium', chromium, devices['Pixel 7'], 'dark', ['Shapes']],
    ['iphone-webkit', webkit, devices['iPhone 13'], 'dark', ['Sudoku', 'Topple']],
    ['wide-window', chromium, {viewport: {width: 2000, height: 1100}}, 'dark', []],
    ['small-phone', chromium, phone(360, 640), 'light', []],
    ['phone-on-its-side', chromium, phone(750, 342), 'dark', []],
].filter(([name]) => !process.env.TRAINING_PROFILES || process.env.TRAINING_PROFILES.split(',').includes(name));
const games = [['Sudoku', 'sd'], ['Topple', 'tp'], ['Shapes', 'sh']];
// Hungarian: the longer words fit on every lesson of every game.
const hungarian = () => process.env.FAMILYHUB_LANGUAGE === 'hu';

// The strategies and boards from the app's own lists.
const listed = game => [...fs.readFileSync(path.join(root, `clients/FamilyHub.Client.Core/${game}Training.Boards.cs`), 'utf8')
    .matchAll(/new\("([a-z-]+)", \d, [^\n]*\n\s*\[([\s\S]*?)\n\s*\]\)/g)].map(([, id, boards]) => ({id, boards: [...boards.matchAll(/"([^"]+)"/g)].map(found => found[1])}));

// The shortest way to the hole, with weak tiles, the bridge, lifts and falling tiles.
function solve(text) {
    const [rows, from] = text.split('|'), floor = rows.split('/'), [r, c] = from.split(',').map(Number);
    const tips = [[[-2, 0, 2], [0, 1, 1], [1, 0, 2], [0, -2, 1]], [[-1, 0, 1], [0, 2, 0], [1, 0, 1], [0, -1, 0]], [[-1, 0, 0], [0, 1, 2], [2, 0, 0], [0, -1, 2]]];
    const lifts = floor.flatMap((line, row) => [...line].flatMap((kind, column) => kind === 'O' ? [[row, column]] : []));
    const seen = new Set(), line = [[[r, c, 0, false, ''], []]], under = (y, x, lie) => [[y, x], ...lie === 1 ? [[y, x + 1]] : lie === 2 ? [[y + 1, x]] : []];
    for (const [[row, column, lie, bridge, gone], way] of line) for (const [move, [down, right, next]] of tips[lie].entries()) {
        let at = [row + down, column + right];
        const kinds = under(...at, next).map(([y, x]) => gone.includes(`(${y} ${x})`) ? '.' : floor[y]?.[x] ?? '.');
        if (kinds.some(kind => kind === '.' || kind === '=' && !bridge || kind === '~' && next === 0)) continue;
        if (next === 0 && kinds[0] === 'X') return [...way, move];
        if (next === 0 && kinds[0] === 'O') at = lifts.find(([y, x]) => y !== at[0] || x !== at[1]);
        const state = [...at, next, kinds.includes('o') ? !bridge : bridge, gone + under(row, column, lie).filter(([y, x]) => floor[y][x] === 'v').map(([y, x]) => `(${y} ${x})`).join('')];
        if (!seen.has(state.join())) { seen.add(state.join()); line.push([state, [...way, move]]); }
    }
}

async function check(name, engine, options, colorScheme, full) {
    if (hungarian()) [name, full] = [name + '-hu', []];
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme, reducedMotion: 'reduce'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const shot = async label => { if (capture) await page.screenshot({path: path.join(capture, `${name}-${label}.png`)}); };
        const focused = id => page.waitForFunction(id => document.activeElement?.id === id, id, {timeout: 5000})
            .catch(async () => assert.fail(`${name}: focus is on ${await page.evaluate(() => document.activeElement?.id || document.activeElement?.className || document.activeElement?.tagName)}, not ${id}`));
        // Nothing of the lesson is cut off, and no text runs out of its box.
        const fits = async label => assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.tr-lesson *')].filter(node => {
            const box = node.getBoundingClientRect();
            if (!box.width || node.closest('.tp-board, .sr')) return false;
            return box.right > innerWidth + 1 || box.left < -1 || box.bottom > innerHeight + 1 || node.matches('button, p, h2') && node.scrollWidth > node.clientWidth + 1;
        }).map(node => (node.id || node.className || node.tagName) + ': ' + node.textContent.trim().slice(0, 30)).slice(0, 4)), [], `${name}: ${label} is cut`);
        // A long name wraps between its words, never inside one.
        const whole = async label => assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.tr-strategy, .tr-lesson :is(h2, .tr-say, .sd-tool span)')].flatMap(node => {
            const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT), broken = [];
            while (walk.nextNode()) for (const word of walk.currentNode.data.matchAll(/[^\s-]+/g)) {
                const range = document.createRange(); range.setStart(walk.currentNode, word.index); range.setEnd(walk.currentNode, word.index + word[0].length);
                if (new Set([...range.getClientRects()].map(box => Math.round(box.top))).size > 1) broken.push(word[0]);
            }
            return broken;
        })), [], `${name}: ${label} breaks a word`);
        const apart = async label => assert.deepEqual(await page.evaluate(() => {
            const parts = [...document.querySelectorAll('.tr-lesson .tr-header, .tr-lesson .tr-steps, .tr-lesson .tr-say, .tr-lesson .sd-grid, .tr-lesson .sd-digits, .tr-lesson .sh-board, .tr-lesson .sh-tray, .tr-lesson .sh-pad, .tr-lesson .tp-pad, .tr-actions')].map(node => [node.className, node.getBoundingClientRect()]);
            return parts.flatMap(([one, a], i) => parts.slice(i + 1).filter(([, b]) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1).map(([two]) => one + ' / ' + two));
        }), [], `${name}: ${label} overlaps`);

        for (const [game, prefix] of games) {
            const id = part => page.locator(`#${prefix}-${part}`);
            const start = async () => {
                await page.goto(origin);
                await page.getByRole('button', {name: hungarian() ? /^Játékok/ : /^Games\b/}).click();
                await page.locator('#game-' + game.toLowerCase()).click();
                await id('new-open').click();
                await id('tab-play').waitFor();
            };
            await start();
            const sheet = async label => {
                const over = await page.evaluate(() => { const sheet = document.querySelector('.pc-sheet[open]'); return [sheet.scrollHeight - sheet.clientHeight, sheet.scrollWidth - sheet.clientWidth]; });
                assert.ok(over.every(size => size <= 0), `${name}: ${game} ${label} scrolls by ${over}`);
            };
            await page.waitForTimeout(400);
            await shot(`${prefix}-play`);
            await sheet('start window');
            await id('tab-training').click();
            const strategies = listed(game);
            await id('train-' + strategies[0].id).waitFor();
            assert.equal(await page.locator('.tr-strategy').count(), strategies.length, `${name}: ${game} lists its strategies`);
            await shot(`${prefix}-list`);
            await sheet('training'); await whole(game + ' list');
            await focused(`${prefix}-tab-training`).catch(error => { if (engine === chromium) throw error; });

            const say = page.locator('.tr-say'), next = id('lesson-next'), show = id('lesson-show'), title = id('lesson-title');
            const step = () => page.locator('.tr-steps').getAttribute('aria-label');
            // The wings and the forcing chain are explained step by step: on the first board at once, on the others with Show me.
            const steps = {'x-wing': 5, 'y-wing': 4, 'forcing-chain': 6}, later = {'forcing-chain': 7};
            const walk = async (strategy, count) => {
                for (let at = 1; at <= count; at++) {
                    await page.waitForFunction(label => document.querySelector('.tr-steps')?.getAttribute('aria-label') === label, `Step ${at} of ${count}`);
                    await fits(`${strategy.id} step ${at}`); await apart(`${strategy.id} step ${at}`); await whole(`${strategy.id} step ${at}`);
                    if (at === 3) { // one step back and forth again
                        await id('lesson-step-back').press('Space');
                        await page.waitForFunction(() => document.querySelector('.tr-steps').getAttribute('aria-label').startsWith('Step 2'));
                        await focused(`${prefix}-lesson-step-back`);
                        await next.press('Enter');
                        await page.waitForFunction(() => document.querySelector('.tr-steps').getAttribute('aria-label').startsWith('Step 3'));
                    }
                    if (at === 2) { await id('lesson-step-back').click(); await focused(`${prefix}-lesson-next`); await page.keyboard.press('Enter'); await id('lesson-step-back').waitFor(); }
                    if (at < count) { await next.focus(); await page.keyboard.press('Enter'); await focused(`${prefix}-lesson-next`); }
                }
                assert.ok(await page.locator('.tr-lesson :is(.tr-gone, .tr-solved .sd-digit)').count() > 0, `${name}: ${strategy.id} shows what follows`);
            };
            const solveBoard = async (strategy, number) => {
                if (steps[strategy.id] && (number === 0 || number === 2)) {
                    if (number) { await show.click(); await focused(`${prefix}-lesson-next`); }
                    await walk(strategy, number && later[strategy.id] || steps[strategy.id]);
                } else if (game === 'Sudoku') {
                    await page.locator('.tr-lesson .sd-grid[data-keys]').waitFor(); // it listens to keys from here on
                    if (await page.locator('.tr-lesson .sd-digits').count()) for (const key of await page.locator('.tr-hot').allTextContents()) await page.keyboard.press(key.trim());
                    else for (const cell of strategy.boards[number].split('|').at(-1).split(',')) await page.locator(`.tr-lesson [data-cell="${cell}"]`).click();
                } else if (game === 'Topple') {
                    await page.waitForFunction(() => !document.querySelector('.tr-lesson .tp-key[aria-disabled]'), null, {timeout: 15000});
                    const [first, ...rest] = solve(strategy.boards[number]);
                    await page.locator(`.tr-lesson .tp-key[data-move="${first}"]`).click();
                    await page.locator('.tr-lesson .tp-board').focus();
                    for (const move of rest) { await page.keyboard.press(['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'][move]); await page.waitForTimeout(60); }
                } else for (let turn = 0; turn < 8 && !await next.count(); turn++) {
                    if (await page.locator('.sh-misplaced').count()) {
                        await page.locator('.sh-misplaced').first().click();
                        await page.locator('.tr-lesson').getByRole('button', {name: 'Take back'}).click();
                        await page.waitForFunction(() => !document.querySelector('.sh-misplaced'));
                    }
                    if (!await page.locator('.tr-lesson .sh-hint').count()) { await show.click(); await page.locator('.tr-lesson :is(.sh-hint, .sh-misplaced)').first().waitFor(); }
                    if (await page.locator('.sh-misplaced').count()) continue;
                    const left = await page.locator('.tr-lesson .sh-piece').count();
                    await page.locator('.tr-lesson .sh-hint').first().click();
                    await page.waitForFunction(left => document.querySelectorAll('.tr-lesson .sh-piece').length < left, left);
                }
                await next.waitFor({timeout: 15000}).catch(() => assert.fail(`${name}: ${game} ${strategy.id} board ${number + 1} was not solved`));
            };
            for (const [at, strategy] of strategies.entries()) {
                // The page of the last lesson leads on to the next one where every board is played.
                if (at === 0 || !full.includes(game)) await id('train-' + strategy.id).click();
                await title.waitFor();
                if (!hungarian()) assert.equal(await step(), steps[strategy.id] ? `Step 1 of ${steps[strategy.id]}` : 'Board 1 of 4');
                assert.equal(await page.locator('.tr-lesson').getAttribute('data-theme'), colorScheme, `${name}: ${strategy.id} has the colours of the game`);
                assert.ok((await say.textContent()).length > 10 && !/\{\d\}/.test(await say.textContent()), `${name}: ${strategy.id} says its rule`);
                await fits(strategy.id); await apart(strategy.id); await whole(strategy.id);
                // The rule fits the room kept for it, so the board stays where it is when the text changes.
                if (game === 'Topple' && !name.startsWith('phone-on-its-side')) assert.ok(await say.evaluate(node => node.offsetHeight <= Math.ceil(parseFloat(getComputedStyle(node).minHeight)) + 1), `${name}: the rule of ${strategy.id} is too long`);
                if (capture && game === 'Topple') await page.waitForTimeout(800);
                if (at % 3 === 1) await shot(`${prefix}-${strategy.id}`);
                if (full.includes(game)) for (let number = 0; number < 4; number++) {
                    if (number === 1 && at === 1 && game === 'Sudoku') {
                        // A wrong square says so and changes nothing.
                        const answer = strategy.boards[1].split('|').at(-1), wrong = await page.locator('.tr-lesson .sd-cell[aria-label$="empty"]').evaluateAll((cells, answer) => cells.find(cell => cell.dataset.cell !== answer).dataset.cell, answer);
                        await page.locator(`.tr-lesson [data-cell="${wrong}"]`).click();
                        await page.locator('.tr-lesson .tr-wrong').waitFor();
                        assert.match(await say.textContent(), /^Not this square/);
                        await show.click();
                        await page.locator('.tr-lesson .tr-because').first().waitFor();
                    }
                    if (number > 0 && game === 'Sudoku' && await page.locator('.tr-lesson .sd-digits').count()) { await show.click(); await page.locator('.tr-hot').first().waitFor(); }
                    await solveBoard(strategy, number);
                    await focused(`${prefix}-lesson-next`);
                    await fits(`${strategy.id} solved`);
                    if (number === 0 && at % 3 === 1) await shot(`${prefix}-${strategy.id}-solved`);
                    if (number === 3 && at === strategies.length - 1) break;
                    // Enter goes on, and the focus is on the new board.
                    await page.keyboard.press('Enter');
                    await page.waitForFunction(label => document.querySelector('.tr-steps')?.getAttribute('aria-label') === label, number === 3 && steps[strategies[at + 1].id] ? `Step 1 of ${steps[strategies[at + 1].id]}` : `Board ${(number + 1) % 4 + 1} of 4`);
                    await page.waitForFunction(() => document.activeElement?.closest('.tr-lesson') && document.activeElement.matches('.sd-cell, .tp-board, .sh-piece'), null, {timeout: 5000}).catch(() => assert.fail(`${name}: ${strategy.id} lost the focus`));
                }
                else {
                    if (at % 2) await page.keyboard.press('Escape'); else await id('lesson-back').click();
                    await title.waitFor({state: 'detached'});
                    await focused(`${prefix}-train-${strategy.id}`);
                }
            }
            if (!full.includes(game)) continue;
            await next.click();
            await title.waitFor({state: 'detached'});
            assert.equal(await page.locator('.tr-strategy[data-state="learned"]').count(), strategies.length, `${name}: ${game} is learned`);
            await shot(`${prefix}-learned`);
            await start();
            await id('tab-training').click();
            await page.locator('.tr-strategy').first().waitFor();
            assert.equal(await page.locator('.tr-strategy[data-state="learned"]').count(), strategies.length, `${name}: ${game} stays learned after a reload`);
        }
        assert.deepEqual(errors, [], name);
        console.log(`PASS ${name}`);
    } finally { await browser.close(); }
}

const run = () => runWithFixture(async () => {
    const results = await Promise.allSettled(profiles.map(profile => check(...profile)));
    for (const result of results) if (result.status === 'rejected') { console.error(result.reason.message); process.exitCode = 1; }
});
(async () => {
    if (!hungarian()) await run();
    // Hungarian needs a host of its own.
    process.env.FAMILYHUB_LANGUAGE = 'hu';
    while (await fetch(origin + '/fixture/update-check').then(() => true, () => false)) await new Promise(resolve => setTimeout(resolve, 100));
    await run();
})().catch(error => { console.error(error); process.exitCode = 1; });

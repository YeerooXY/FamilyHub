// Every action in the games starts its own sound, once, and the switch in Settings silences all of them. Chromium only: WebKit on
// Windows has no Web Audio, so iPhone and Mac playback is not covered here.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');

// Notes which recording each sound came from.
const listen = () => {
    window.played = [];
    const fetched = window.fetch, decode = AudioContext.prototype.decodeAudioData, start = AudioBufferSourceNode.prototype.start, tone = OscillatorNode.prototype.start;
    window.fetch = async (...asked) => {
        const answer = await fetched(...asked), file = String(asked[0]).match(/sounds\/(.*)\.wav/);
        if (file) { const read = answer.arrayBuffer.bind(answer); answer.arrayBuffer = async () => Object.assign(await read(), {file: file[1]}); }
        return answer;
    };
    AudioContext.prototype.decodeAudioData = async function (data) { const {file} = data; return Object.assign(await decode.call(this, data), {file}); };
    AudioBufferSourceNode.prototype.start = function (...when) { played.push(this.buffer.file); return start.apply(this, when); };
    OscillatorNode.prototype.start = function (...when) { if (played.at(-1) !== 'plop') played.push('plop'); return tone.apply(this, when); };
};

runWithFixture(async () => {
    const browser = await chromium.launch();
    try {
        const page = await fixturePage(browser, {viewport: {width: 1280, height: 800}, colorScheme: 'dark'});
        const errors = [], wrong = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(listen);
        const post = async url => assert.ok((await page.request.post(origin + url)).ok(), url);
        // What was heard since the last look; `expected` lists the sounds in order.
        const heard = async (action, expected, wait = 450) => {
            await page.waitForTimeout(wait);
            const sounds = (await page.evaluate(() => played.splice(0))).join(' ');
            console.log(`${sounds === expected ? 'ok  ' : 'DIFF'} ${action}: ${sounds || 'silent'}${sounds === expected ? '' : '   expected ' + (expected || 'silent')}`);
            if (sounds !== expected) wrong.push(action);
        };
        const clear = () => page.evaluate(() => { played.length = 0; });
        const open = async game => {
            await page.goto(origin);
            await page.getByRole('button', {name: /^Games\b/}).click();
            await page.locator('#game-' + game).click();
            await page.waitForTimeout(1500);
        };
        // The first press loads the sounds.
        const load = async () => { await page.locator('h1').last().click({force: true}); await page.waitForTimeout(1200); await clear(); };
        const press = name => page.getByRole('button', {name, exact: typeof name === 'string'}).first();
        await post('/fixture/startup/default');
        for (const prefix of ['sudoku-', 'shapes-', 'topple-', 'wordfamilies-', 'wordle']) await post('/fixture/preferences/forget/' + prefix);
        await post('/fixture/wordle-reset/86400');

        // Wordle.
        await open('wordle');
        await load();
        const board = page.locator('.daily-wordle');
        await board.focus();
        await page.keyboard.press('c'); await heard('Wordle, a letter', 'word-type');
        await page.keyboard.press('Backspace'); await heard('Wordle, delete', 'word-delete');
        await page.keyboard.press('Enter'); await heard('Wordle, not enough letters', 'not-word');
        await page.keyboard.type('zzzzz', {delay: 70}); await clear();
        await page.keyboard.press('Enter'); await heard('Wordle, not a word', 'not-word');
        for (let at = 0; at < 5; at++) await page.keyboard.press('Backspace');
        await page.keyboard.type('eerie', {delay: 70}); await clear();
        await page.keyboard.press('Enter'); await heard('Wordle, a guess', 'word-new-word tile tile tile tile tile', 1900);
        await page.keyboard.type('slove', {delay: 70}); await clear();
        await page.keyboard.press('Enter'); await heard('Wordle, a rare word', 'word-rare-word tile tile tile tile tile', 1900);
        await page.locator('.dw-key', {hasText: /^C$/}).click(); await heard('Wordle, a key on the screen', 'word-type');
        await page.keyboard.type('rate', {delay: 70}); await clear();
        await page.keyboard.press('Enter'); {
            await page.waitForTimeout(2300);
            const found = await page.evaluate(() => played.splice(0).join(' '));
            console.log('     Wordle, found:', found);
            if (!/^word-new-word tile tile tile tile tile word-win-\d$/.test(found)) wrong.push('Wordle, found: ' + found);
        }

        // Word Families.
        await open('word-families');
        await load();
        const tile = index => page.locator('.wf-tile').nth(index);
        await tile(0).click(); await heard('Families, pick', 'card-pick');
        await tile(0).click(); await heard('Families, put back', 'card-drop');
        await tile(0).click(); await tile(1).click(); await page.waitForTimeout(200); await clear();
        await press(/Clear/).click(); await heard('Families, clear', 'card-sweep');
        await press(/Shuffle/).click(); await heard('Families, shuffle', 'card-shuffle');
        const groups = await (await page.request.get(origin + '/fixture/word-families/today')).json();
        const guess = async words => { for (const word of words) await page.locator('.wf-tile', {hasText: new RegExp(`^\\s*${word}\\s*$`)}).click(); await page.waitForTimeout(150); await clear(); await press('Check').click(); };
        const words = groups.map(group => group.words);
        await guess([words[0][0], words[1][0], words[2][0], words[3][0]]); await heard('Families, wrong four', 'tap wrong', 1500);
        await press(/Clear/).click(); await page.waitForTimeout(300);
        await guess([...words[0].slice(0, 3), words[1][0]]); await heard('Families, one away', 'tap almost', 1500);
        await press(/Clear/).click(); await page.waitForTimeout(300);
        await guess(words[0]); await heard('Families, a group', 'tap group', 1500);
        await guess(words[1]); await page.waitForTimeout(1500); await guess(words[2]); await page.waitForTimeout(1500);
        await guess(words[3]); await heard('Families, solved', 'tap solved', 1800);
        await page.locator('#wf-stats-open').click(); await heard('a window opens', 'open');
        await page.keyboard.press('Escape'); await heard('a window closes', 'close');

        // Sudoku.
        await open('sudoku');
        await load();
        const cells = page.locator('.sd-grid').first().locator('.sd-cell');
        const labels = await cells.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')));
        const grid = labels.map(label => Number((label.match(/: (\d), given$/) || [0, 0])[1]));
        const allowed = (at, digit, of = grid) => of.every((value, other) => value !== digit || other === at || (Math.floor(at / 9) !== Math.floor(other / 9) && at % 9 !== other % 9
            && !(Math.floor(at / 27) === Math.floor(other / 27) && Math.floor(at % 9 / 3) === Math.floor(other % 9 / 3))));
        const solve = of => { const at = of.indexOf(0); if (at < 0) return of; for (let digit = 1; digit < 10; digit++) if (allowed(at, digit, of)) { const done = solve(of.with(at, digit)); if (done) return done; } return null; };
        const solution = solve(grid), empty = grid.flatMap((value, at) => value ? [] : [at]);
        await cells.nth(empty[0]).click(); await heard('Sudoku, a cell', 'tap');
        await page.keyboard.press(String(solution[empty[0]])); await heard('Sudoku, a number', 'pencil-write');
        await press('Undo').click(); await heard('Sudoku, undo', 'undo');
        await press('Notes').click(); await heard('Sudoku, notes on', 'notes-switch');
        await page.keyboard.press('1'); await heard('Sudoku, a note', 'pencil-note');
        await press('Notes').click(); await page.waitForTimeout(200); await clear();
        await page.locator('.sd-checkpoint').click(); await heard('Sudoku, checkpoint', 'flag');
        await page.keyboard.press(String(grid.slice(Math.floor(empty[0] / 9) * 9).find(Boolean))); await heard('Sudoku, a number that repeats', 'pencil-write wrong');
        await page.locator('.sd-back').click(); await heard('Sudoku, back to the checkpoint', 'go-back');
        await page.locator('.sd-checkpoint').click(); await page.waitForTimeout(200); await clear();
        await page.locator('.sd-back').click(); await heard('Sudoku, clear the board', 'wipe');
        // Every number of the board: one, two or all three of its row, column and box full, each with its own sound.
        const box = at => Math.floor(at / 27) * 3 + Math.floor(at % 9 / 3), units = [at => Math.floor(at / 9), at => at % 9, box];
        const last = empty.at(-1), third = empty.findLast(at => units.every(unit => unit(at) !== unit(last)));
        const now = [...grid], sizes = new Set();
        // A wrong number that repeats nothing stays on the board for the first half: what it is part of is not cheered.
        const bad = empty.find(at => at !== last && at !== third && [1, 2, 3, 4, 5, 6, 7, 8, 9].some(digit => digit !== solution[at] && allowed(at, digit)));
        const order = [...empty.filter(at => at !== last && at !== third && at !== bad), bad, third];
        const lie = [1, 2, 3, 4, 5, 6, 7, 8, 9].find(digit => digit !== solution[bad] && allowed(bad, digit));
        await cells.nth(bad).click(); await page.waitForTimeout(110); await clear();
        await page.keyboard.press(String(lie)); now[bad] = lie;
        await heard('Sudoku, a wrong number', 'pencil-write');
        for (const at of order) {
            await cells.nth(at).click(); await page.waitForTimeout(110); await clear();
            await page.keyboard.press(String(solution[at]));
            now[at] = solution[at];
            const size = units.filter(unit => now.every((value, other) => value === solution[other] || unit(other) !== unit(at))).length;
            const nine = solution.every((value, other) => value !== solution[at] || now[other] === value), repeats = !allowed(at, solution[at], now);
            await page.waitForTimeout(size || nine || repeats ? 420 : 260);
            const sounds = (await page.evaluate(() => played.splice(0))).join(' '), expected = 'pencil-write' + (repeats ? ' wrong' : size ? ' line-' + size : nine ? ' nine' : '');
            sizes.add(size);
            if (sounds !== expected) wrong.push(`Sudoku, square ${at}: ${sounds}, expected ${expected}`);
        }
        console.log('     Sudoku, filled at once:', [...sizes].sort().join(' '));
        assert.ok([1, 2, 3].every(size => sizes.has(size)), 'the board fills one, two and three at once');
        await cells.nth(last).click(); await page.keyboard.press(String(solution[last]));
        await page.waitForTimeout(900);
        const end = (await page.evaluate(() => played.splice(0))).slice(-1)[0];
        console.log('     Sudoku, solved:', end);
        if (!/^sudoku-(easy|medium|hard)$/.test(end)) wrong.push('Sudoku, solved: ' + end);
        await page.locator('#sd-new-open').click(); await heard('the start window', 'open');
        await page.locator('.pc-free button').first().click(); await heard('a new board', 'new-game', 900);

        // Shapes.
        await open('shapes');
        await load();
        await page.locator('#sh-hint').click(); await heard('Shapes, hint', 'hint');
        await page.locator('.sh-hint').first().click(); await heard('Shapes, place', 'plop');

        // Topple.
        await open('topple');
        await load();
        await page.locator('.tp-board').focus();
        let moved = false;
        for (const key of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) {
            const before = await page.locator('.tp-board').getAttribute('data-at');
            await page.keyboard.press(key); await page.waitForTimeout(1300);
            if (await page.locator('.tp-board').getAttribute('data-at') !== before) { moved = true; break; }
        }
        assert.ok(moved);
        await clear();
        await press(/Start again/).click(); await heard('Topple, start again', 'stone-stand', 900);
        await page.locator('#tp-new-open').click(); await heard('the start window', 'open');
        await page.locator('#tp-tab-training').click(); await heard('a tab', 'tap');
        await page.locator('[id^="tp-train-"]').first().click(); await page.waitForTimeout(1600);
        assert.match((await page.evaluate(() => played.splice(0))).join(' '), /gold/, 'the way lights up');

        // The fewest moves: the block hits the bottom of the hole with a blow.
        const topple = await (await page.request.get(origin + '/fixture/topple/today')).json();
        await post('/fixture/preferences/forget/topple-');
        await open('topple');
        await load();
        await page.locator('.tp-board').focus();
        for (const [step, move] of topple.path.entries()) {
            await page.keyboard.press(['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'][move]);
            await page.waitForFunction(at => document.querySelector('.tp-board').dataset.at === at, topple.places[step].join(','), {timeout: 6000}).catch(() => null);
        }
        await page.locator('.topple[data-fewest]').waitFor({timeout: 15000});
        await page.waitForTimeout(1500);
        const fewest = await page.evaluate(() => played.splice(0).filter(name => ['hole', 'gold', 'slam', 'best'].includes(name)).join(' '));
        console.log('     Topple, the fewest moves:', fewest);
        if (!/^hole gold (best slam|slam best)$/.test(fewest)) wrong.push('Topple, the fewest moves: ' + fewest);

        // A strategy of Sudoku to its end.
        await open('sudoku');
        await load();
        await page.locator('#sd-new-open').click();
        await page.locator('#sd-tab-training').click();
        await page.locator('[id^="sd-train-"]').first().click();
        const next = page.locator('#sd-lesson-next');
        for (let board = 0; board < 4; board++) {
            await page.locator('.tr-lesson .sd-grid[data-keys]').waitFor();
            await page.waitForTimeout(500); await clear();
            if (board === 1) { await page.locator('#sd-lesson-show').click(); await heard('Show me', 'show'); }
            else if (board) { await page.locator('#sd-lesson-show').click(); await page.waitForTimeout(200); await clear(); }
            for (const key of await page.locator('.tr-hot').allTextContents()) await page.keyboard.press(key.trim());
            await next.waitFor();
            if (board === 3) { await heard('a strategy learned', 'right learned', 1100); break; }
            await page.waitForTimeout(400); await clear();
            await next.click(); await heard('the next board', 'next', 300);
        }

        // Sending a puzzle.
        await page.keyboard.press('Escape'); await page.waitForTimeout(300); await page.keyboard.press('Escape'); await page.waitForTimeout(300);
        await page.locator('#gm-share-sudoku').click(); await page.waitForTimeout(400); await clear();
        await press('Send to the family').click(); await page.waitForTimeout(500);
        const sent = await page.evaluate(() => played.splice(0).at(-1));
        if (sent !== 'sent') wrong.push('sent: ' + sent);

        // A lost word: the reel covers the board, ticks and rings, and only then come the notes of the end.
        await post('/fixture/startup/wordle-unlucky');
        await open('wordle');
        await load();
        await board.focus();
        for (const word of ['eerie', 'geese', 'bound', 'light', 'flown', 'party']) { await page.keyboard.type(word, {delay: 60}); await clear(); await page.keyboard.press('Enter'); word === 'party' ? await page.waitForFunction(() => document.querySelector('.dw-roulette-dialog')?.dataset.stage === 'done', null, {timeout: 20000}).then(() => page.waitForTimeout(1500)) : await page.waitForTimeout(2600);
            // The badge of a guess is heard during the game, once its last tile has turned (owner, 28 Dec 2026).
            if (word !== 'party') { const live = await page.evaluate(() => played.join(' ')); console.log('     Wordle, badge:', live); if (!/tile tile tile tile tile (badge-[a-z]+|word-badge(-top)?)$/.test(live)) wrong.push(`Wordle, the badge of ${word}: ${live}`); }
        }
        const lost = (await page.evaluate(() => played.splice(0))).filter((name, at, all) => name !== all[at - 1]).join(' ');
        console.log('     Wordle, lost:', lost);
        if (!/^(open word-new-word|word-new-word open) wheel word-land word-lost$/.test(lost)) wrong.push('Wordle, lost: ' + lost);

        // The luckier the win, the bigger its sound: five steps by the words that were left, and the last guess has its own.
        for (const [ending, words] of [['win-1', ['above']], ['win-2', ['bound']], ['win-3', ['stood']], ['win-4', ['bursa']], ['win-5', []], ['last', ['bound', 'abuse', 'adobe', 'roods', 'oaken']]]) {
            await post('/fixture/wordle-reset/86400');
            await post('/fixture/startup/wordle-badges-abode');
            await open('wordle');
            await load();
            await board.focus();
            for (const word of [...words, 'abode']) { await page.keyboard.type(word, {delay: 60}); await clear(); await page.keyboard.press('Enter'); await page.waitForTimeout(word === 'abode' ? 2600 : 2400); }
            const end = await page.evaluate(() => played.splice(0).filter(name => name.startsWith('word-') && !/new-word|rare-word|type|badge/.test(name)).join(' '));
            const left = await page.locator('.dw-row-grade').last().evaluate(node => node.style.getPropertyValue('--from'));
            console.log(`     Wordle, ${left} words left: ${end}`);
            if (end !== 'word-' + ending) wrong.push(`Wordle, ${ending}: ${end}, ${left} left`);
        }
        await post('/fixture/wordle-reset/86400');
        await post('/fixture/startup/default');

        // Off means silent.
        await page.evaluate(() => localStorage.setItem('familyhub:game-sounds', 'off'));
        await open('wordle');
        await load();
        await page.locator('#dw-menu-open').click();
        await page.locator('#dw-new-open').click();
        await page.waitForTimeout(400);
        await page.keyboard.press('Escape');
        await heard('switched off', '');
        // The slider in Settings: the old switch reads as 0, a new value stays, and letting go plays one sound.
        const loud = await page.evaluate(async () => {
            const sounds = await import('./game-sounds.js'), before = sounds.volume();
            sounds.setVolume(35, true);
            return [before, sounds.volume(), sounds.enabled(), localStorage.getItem('familyhub:game-sounds')];
        });
        assert.deepEqual(loud, [0, 35, true, null], 'the volume of the games');
        await heard('the slider let go', 'line-2', 900);
        assert.deepEqual(errors, []);
        assert.deepEqual(wrong, [], 'sounds that differ');
        console.log('Game sounds passed.');
    } finally { await browser.close(); }
});

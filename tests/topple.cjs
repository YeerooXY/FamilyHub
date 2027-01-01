// Topple on the four default browser profiles: the Games tile, layout, quick arrow keys, swipes and the arrow buttons, a fall, a game kept
// after a reload, solving, the family's solution and the shortest one, trying again, statistics, an earlier board, the next day, a new
// board, the dialogs' focus and a phone on its side. Set TOPPLE_CAPTURE to keep screenshots and TOPPLE_PROFILES (comma separated) to run
// only some profiles.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.TOPPLE_CAPTURE;
const KEYS = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'];

const profiles = [
    ['windows-chromium', chromium, {viewport: {width: 1280, height: 800}}, 'no-preference'],
    ['mac-webkit', webkit, {viewport: {width: 1280, height: 800}, deviceScaleFactor: 2}, 'reduce'],
    ['android-chromium', chromium, devices['Pixel 7'], 'no-preference'],
    ['iphone-webkit', webkit, devices['iPhone 13'], 'reduce'],
];

// The moves over plain tiles that end as asked: `ends` gets the kinds of tile under the block, their places and how it lies.
function route({floor, start}, ends) {
    const tips = [[[-2, 0, 2], [0, 1, 1], [1, 0, 2], [0, -2, 1]], [[-1, 0, 1], [0, 2, 0], [1, 0, 1], [0, -1, 0]], [[-1, 0, 0], [0, 1, 2], [2, 0, 0], [0, -1, 2]]];
    const seen = new Set([start.join()]), line = [[start, []]];
    for (const [[row, column, lie], way] of line) for (const [move, [down, right, next]] of tips[lie].entries()) {
        const at = [row + down, column + right, next], tiles = [[at[0], at[1]], ...next === 1 ? [[at[0], at[1] + 1]] : next === 2 ? [[at[0] + 1, at[1]]] : []];
        const kinds = tiles.map(([r, c]) => floor[r]?.[c] ?? '.');
        if (ends(kinds, tiles, next)) return [...way, move];
        if (seen.has(at.join()) || !kinds.every(kind => '#~'.includes(kind)) || next === 0 && kinds[0] === '~') continue;
        seen.add(at.join());
        line.push([at, [...way, move]]);
    }
    return null;
}

async function check(name, engine, options, reducedMotion) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark', reducedMotion});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const shot = async label => { if (capture) { await page.waitForTimeout(300); await page.screenshot({path: path.join(capture, `${name}-${label}.png`)}); } };
        const noSideScroll = async label => assert.ok(await page.evaluate(() =>
            document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${name}: ${label} scrolls sideways`);
        const post = url => page.request.post(origin + url);
        const day = async when => { await post('/fixture/word-families/time?utc=' + encodeURIComponent(when + 'T10:00:00Z')); return (await page.request.get(origin + '/fixture/topple/today')).json(); };
        await page.waitForTimeout(1000);
        await post('/fixture/startup/default');
        await post('/fixture/fitness/reset');
        await post('/fixture/preferences/forget/topple-');
        // Saturday 19 December 2026 opens on its hard board (one daily per level, the weekday's first). June has solved it, and the listener solved the two days before.
        const today = await day('2026-12-19');
        await post('/fixture/topple/solve/june/0');
        await post('/fixture/topple/solve/fixture/1');
        await post('/fixture/topple/solve/fixture/2');
        assert.equal(today.level, 'Hard');
        await page.goto(origin);
        await page.evaluate(() => localStorage.clear());
        await page.getByRole('button', {name: /^Games\b/}).click();
        const tile = page.getByRole('button', {name: /^Topple\b/});
        await tile.waitFor();
        await noSideScroll('Games');
        await shot('0-games-top');
        await tile.scrollIntoViewIfNeeded();
        await shot('1-games');
        await tile.click();

        const screen = page.locator('.topple'), board = screen.locator('.tp-board'), status = screen.locator('.sd-status');
        const button = label => screen.getByRole('button', {name: label, exact: true});
        const at = place => page.waitForFunction(place => document.querySelector('.tp-board')?.dataset.at === place, place.join(','), {timeout: 15000})
            .catch(async () => assert.fail(`${name}: the block is at ${await board.getAttribute('data-at')}, not ${place}`));
        const moves = count => page.waitForFunction(count => document.querySelector('#tp-moves')?.textContent === String(count), count)
            .catch(async () => assert.fail(`${name}: ${await screen.locator('#tp-moves').textContent()} moves, not ${count}`));
        const focused = selector => page.waitForFunction(selector => document.activeElement?.matches(selector), selector)
            .catch(async () => assert.fail(`${name}: focus is on ${await page.evaluate(() => document.activeElement.outerHTML.slice(0, 160))}, not ${selector}`));
        const same = (before, after, what) => { for (const side of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(before[side] - after[side]) < 1, `${name}: ${what}: ${JSON.stringify([before, after])}`); };
        const fits = async label => {
            const spill = await page.evaluate(() => [...document.querySelectorAll('.tp-board, .tp-pad button, .tp-done button, .tp-done')].filter(element => {
                const box = element.getBoundingClientRect();
                return box.width && (box.bottom > innerHeight + 1 || box.right > document.documentElement.clientWidth + 1 || box.left < -1);
            }).map(element => element.id || element.className || element.textContent));
            // The list of solvers may scroll sideways inside its own box.
            assert.deepEqual(spill.filter(what => !what.includes('tp-solve')), [], `${name}: ${label} does not fit`);
            const hidden = await page.evaluate(() => [...document.querySelectorAll('.tp-solves')].filter(list => list.scrollHeight > list.clientHeight + 1).length);
            assert.equal(hidden, 0, `${name}: ${label} cuts the names of the solvers`);
            assert.ok(await page.evaluate(() => { const main = document.querySelector('.workspace > main'); return main.scrollHeight <= main.clientHeight + 1 && document.scrollingElement.scrollHeight <= innerHeight + 1; }), `${name}: ${label} scrolls`);
        };
        // The drawing holds both the floor and the block's colour.
        const painted = () => page.evaluate(() => {
            const canvas = document.querySelector('.tp-board canvas'), data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
            let block = 0, floor = 0, gold = 0;
            for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 200) { data[i] > data[i + 2] + 60 ? block++ : data[i + 2] > data[i] + 12 ? floor++ : 0; if (data[i] > 190 && data[i + 1] > 140 && data[i + 2] < 170) gold++; }
            return {block: block / (data.length / 4), floor: floor / (data.length / 4), gold: gold / (data.length / 4)};
        });

        await page.waitForFunction(() => document.activeElement?.id === 'topple-title');
        await at(today.start);
        await page.waitForTimeout(800);
        await noSideScroll('Topple');
        await fits('the start');
        const drawn = await painted();
        assert.ok(drawn.block > .002 && drawn.floor > .05, `${name}: the board is drawn (${JSON.stringify(drawn)})`);
        assert.ok(await status.evaluate(line => line.getBoundingClientRect().width < 2), name + ': messages are only read out');
        assert.equal(await screen.locator('#tp-floor li').count(), today.floor.length, name + ': every row in words');
        for (const key of await screen.locator('.tp-pad button').all()) {
            const box = await key.boundingBox();
            assert.ok(box.width >= 44 && box.height >= 44, `${name}: ${await key.getAttribute('class')} is ${box.width} by ${box.height}`);
        }
        await shot('2-start');
        const boardBox = await board.boundingBox();

        // Arrow keys with no pause between them: every press counts.
        const first = Math.min(4, today.path.length - 1);
        for (const move of today.path.slice(0, first)) await page.keyboard.press(KEYS[move]);
        await at(today.places[first - 1]);
        await moves(first);
        await page.waitForFunction(() => document.querySelector('.topple .sd-status').textContent.startsWith('Row'));

        // Start again goes back to the first tile and hands focus to the board.
        await button('Start again').click();
        await at(today.start);
        await moves(0);
        await focused('.tp-board');
        assert.equal(await button('Start again').getAttribute('aria-disabled'), 'true');

        // Over the edge: the block comes back to its tile and the move counts.
        assert.notEqual(today.fall, null, 'the first tile has an edge beside it');
        await page.keyboard.press(KEYS[today.fall]);
        await status.getByText(/^The block fell/).waitFor();
        await at(today.start);
        await moves(1);
        await page.waitForFunction(() => !document.querySelector('.tp-board[data-falling]'));
        // Presses that were waiting when it fell, and those made while it falls, are forgotten (owner, 1 Jan 2027).
        await page.evaluate(keys => { for (const key of keys) document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true})); }, [today.fall, ...today.path.slice(0, 3)].map(move => KEYS[move]));
        // Without motion a fall is over at once.
        if (!await page.evaluate(() => matchMedia('(prefers-reduced-motion:reduce)').matches)) {
            await page.locator('.tp-board[data-falling]').waitFor();
            await page.keyboard.press(KEYS[today.path[0]]);
        }
        await page.waitForFunction(() => !document.querySelector('.tp-board[data-falling]'));
        await page.waitForTimeout(500);
        await moves(2);
        await at(today.start);

        // A weak tile breaks under the upright block. The block is put back where it came from and the tile is whole again, so the board can still be solved (owner, 25 Dec 2026).
        let edges = 0;
        const weak = route(today, (kinds, tiles, lie) => lie === 0 && kinds[0] === '~');
        assert.ok(weak, 'the board has a weak tile in reach');
        await button('Start again').click();
        await moves(0);
        // A few at a time: the board keeps at most eight presses waiting.
        const tipAll = async way => { for (const [step, move] of way.entries()) { await page.keyboard.press(KEYS[move]); if (step % 5 === 4 || step === way.length - 1) await moves(step + 1); } };
        await tipAll(weak.slice(0, -1));
        await page.waitForTimeout(900);
        const picture = () => page.evaluate(() => { const canvas = document.querySelector('.tp-board canvas'); return [...canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data].filter((_, i) => i % 16 === 0); });
        const before = await board.getAttribute('data-at'), whole = await picture();
        await page.keyboard.press(KEYS[weak.at(-1)]);
        await moves(weak.length);
        await status.getByText(/^The block fell/).waitFor();
        await at(before.split(','));
        await page.waitForTimeout(1800);
        const mended = await picture(), changed = mended.filter((value, i) => Math.abs(value - whole[i]) > 24).length / whole.length;
        assert.ok(changed < .002, `${name}: the weak tile is whole again (${changed})`);

        // Half over the outer edge, at the near and the far end: the block tips off, comes back, and the next move is played (25 Dec 2026: the board froze).
        for (const beyond of [row => row < 0, row => row >= today.floor.length]) {
            const off = route(today, (kinds, tiles) => kinds.filter(kind => kind !== '.').length === 1 && kinds.length === 2 && tiles.some(([row]) => beyond(row)));
            if (!off) continue;
            edges++;
            await button('Start again').click();
            await moves(0);
            await tipAll(off.slice(0, -1));
            await page.waitForTimeout(500);
            const last = await board.getAttribute('data-at');
            await page.keyboard.press(KEYS[off.at(-1)]);
            await moves(off.length);
            await page.waitForTimeout(1300);
            await at(last.split(','));
            await page.keyboard.press(KEYS[off.length > 1 ? (off.at(-2) + 2) % 4 : today.path[0]]);
            await page.waitForFunction(last => document.querySelector('.tp-board').dataset.at !== last, last, {timeout: 5000}).catch(() => assert.fail(name + ': the board froze after a fall over the edge'));
        }
        assert.ok(edges, 'the board has an outer edge in reach');
        await button('Start again').click();
        await moves(0);
        await page.keyboard.press(KEYS[today.fall]);
        await moves(1);
        await at(today.start);
        await page.waitForFunction(() => !document.querySelector('.tp-board[data-falling]'));

        // Swipes on the board, then the arrow buttons. However long a swipe is, it is one move (owner, 24 Dec 2026).
        const middle = {x: boardBox.x + boardBox.width / 2, y: boardBox.y + boardBox.height / 2}, along = [[0, -1], [1, 0], [0, 1], [-1, 0]];
        for (const [step, length] of [45, 150].entries()) {
            const [x, y] = along[today.path[step]];
            await page.mouse.move(middle.x - x * length / 2, middle.y - y * length / 2);
            await page.mouse.down();
            await page.mouse.move(middle.x + x * length / 2, middle.y + y * length / 2, {steps: 12});
            await page.waitForTimeout(length);
            await page.mouse.move(middle.x + x * (length / 2 + 40), middle.y + y * (length / 2 + 40), {steps: 4});
            await page.mouse.up();
            await at(today.places[step]);
        }
        await page.waitForTimeout(300);
        await moves(3);
        const arrow = move => screen.locator(`.tp-key[data-move="${move}"]`);
        await (options.hasTouch ? arrow(today.path[2]).tap() : arrow(today.path[2]).click());
        await at(today.places[2]);
        await moves(4);
        await shot('3-playing');

        // The game is kept when the app opens again.
        await page.goto(origin);
        await page.getByRole('button', {name: /^Games\b/}).click();
        await page.getByRole('button', {name: /^Topple\b/}).click();
        await at(today.places[2]);
        await moves(4);

        // Solved, one move more than the fewest because of the fall. The floor keeps its place.
        await page.waitForTimeout(800);
        const half = Math.floor(today.path.length / 2) + 1;
        for (let step = 3; step < today.path.length; step++) {
            await page.keyboard.press(KEYS[today.path[step]]);
            if (step % 5 === 0 || step === half) await at(today.places[step]);
            if (step === half) await shot('4-halfway');
        }
        await focused('#tp-done-title');
        assert.equal(await screen.locator('#tp-done-title').textContent(), `${today.best + 1} moves`);
        await screen.locator('.tp-result').getByText('1 more than the fewest', {exact: true}).waitFor();
        assert.equal(await screen.locator('.tp-count').isVisible(), false, name + ': the result is shown once');
        same(boardBox, await board.boundingBox(), 'the board moved when it was solved');
        // One move too many: the plain finish, with no gold.
        assert.equal(await page.locator('.topple[data-fewest], .tp-board[data-gold]').count(), 0, name + ': gold only for the fewest moves');
        const plain = await painted();
        const june = screen.locator('.tp-solve').filter({hasText: 'June'}), fewest = screen.locator('.tp-solve').filter({hasText: 'Fewest'});
        await june.waitFor();
        await fits('the solved board');
        await noSideScroll('the solved board');
        await shot('5-solved');
        if (options.isMobile) {
            const upright = page.viewportSize();
            for (const height of [342, 312]) {
                await page.setViewportSize({width: 750, height});
                await page.waitForTimeout(400);
                await fits('the solved board on its side, ' + height + ' high');
                await noSideScroll('the solved board on its side');
                await shot('5-side-' + height);
            }
            await page.setViewportSize(upright);
            await page.waitForTimeout(300);
        }
        for (const key of await screen.locator('.tp-done button').all()) assert.ok((await key.boundingBox()).height >= 44, name + ': small button in the result');
        const saved = (await (await page.request.get(origin + '/fixture/fitness/list/topple')).json()).find(entry => entry.data.seed === 'daily-2026-12-19-hard');
        assert.equal(saved?.data.path.length, today.best + 1, name + ': the solve reached the server');

        // Watching June's way moves the block from the start to the hole, and the count follows.
        await june.click();
        await page.waitForFunction(end => document.querySelector('.tp-board').dataset.at !== end, today.places.at(-1).join(','));
        await moves(today.best);
        assert.equal(await june.getAttribute('aria-pressed'), 'true');
        await page.waitForTimeout(900);
        await shot('6-june');
        await at(today.places.at(-1));
        await fewest.click();
        await page.waitForFunction(end => document.querySelector('.tp-board').dataset.at !== end, today.places.at(-1).join(','));

        // Again for fewer moves, also while a solution is still playing: from the start, and the better result replaces the first.
        await button('Try again').click();
        await at(today.start);
        await focused('.tp-board');
        await moves(0);
        await page.waitForTimeout(500);
        await page.evaluate(() => { const shell = document.querySelector('.topple .sd-shell'), animate = shell.animate; window.toppleShakes = []; shell.animate = function (frames, how) { window.toppleShakes.push(how.duration); return animate.call(this, frames, how); }; });
        for (let step = 0; step < today.path.length; step++) {
            await page.keyboard.press(KEYS[today.path[step]]);
            if (step % 5 === 0) await at(today.places[step]);
        }
        await focused('#tp-done-title');
        assert.equal(await screen.locator('#tp-done-title').textContent(), `${today.best} moves`);
        await screen.locator('.tp-result').getByText('The fewest possible, 1 fewer than before', {exact: true}).waitFor();
        // The block hits the bottom with a blow that shakes the screen, and everything stands where it was afterwards.
        if (reducedMotion !== 'reduce') await page.waitForFunction(() => window.toppleShakes.length && !document.querySelector('.topple .sd-shell').getAnimations().length, null, {timeout: 5000});
        assert.deepEqual(await page.evaluate(() => window.toppleShakes), reducedMotion === 'reduce' ? [] : [420], name + ': one shake of the screen');
        assert.equal(await screen.locator('#tp-again').count(), 0, name + ': nothing left to improve');
        assert.equal(await fewest.count(), 0, name + ': your own way is the shortest');
        await june.waitFor();
        // The fewest moves are celebrated (owner, 25 Dec 2026): the way and the block in gold, the result and the counts too, and paper over the
        // screen that lets every press through and is gone after a few seconds. Without motion the gold is there at once and no paper falls.
        await screen.and(page.locator('[data-fewest]')).waitFor();
        same(boardBox, await board.boundingBox(), 'the board moved in the celebration');
        const paper = () => page.evaluate(() => { const canvas = document.querySelector('.tp-confetti'); if (!canvas.width || canvas.width === 300) return 0; const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data; let some = 0; for (let i = 3; i < data.length; i += 64) if (data[i]) some++; return some; });
        if (reducedMotion === 'reduce') assert.equal(await paper(), 0, name + ': no paper without motion');
        else {
            assert.ok(await paper() > 20, name + ': paper flies');
            assert.ok(await screen.locator('.tp-actions .sd-primary').evaluate(node => { const box = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)); }), name + ': the paper takes the press');
            await shot('7-paper');
            await page.waitForFunction(() => !document.querySelector('.tp-confetti').width, null, {timeout: 20000});
        }
        // The app's own hover fill must not cover the main button's green.
        if (!options.isMobile) {
            const main = screen.locator('.tp-actions .sd-primary'), fill = () => main.evaluate(node => getComputedStyle(node).backgroundColor), rest = await fill();
            await main.hover();
            await page.waitForTimeout(250);
            assert.equal(await fill(), rest, name + ': the main button keeps its colour under the pointer');
            await page.mouse.move(4, 4);
        }
        const gold = async when => { const now = await painted(); assert.ok(now.gold > plain.gold + .04, `${name}: ${when} is not in gold (${JSON.stringify([plain, now])})`); };
        await gold('the way');
        const title = await screen.locator('#tp-done-title').evaluate(node => { const style = getComputedStyle(node), box = node.getBoundingClientRect(); return {clip: style.webkitBackgroundClip || style.backgroundClip, image: style.backgroundImage, size: style.backgroundSize, wide: box.left >= 0 && box.right <= document.documentElement.clientWidth}; });
        assert.ok(title.clip === 'text' && title.image.includes('gradient') && title.size.startsWith('300%') && title.wide, `${name}: the gold title ${JSON.stringify(title)}`);
        await fits('the gold board');
        await noSideScroll('the gold board');
        await shot('7-fewest');
        await page.waitForTimeout(300);
        const better = (await (await page.request.get(origin + '/fixture/fitness/list/topple')).json()).filter(entry => entry.data.seed === 'daily-2026-12-19-hard');
        assert.deepEqual(better.map(entry => entry.data.path.length), [today.best], name + ': the better result is the one on the server');

        // Watching a way that is as short ends in gold as well, and the board is still gold when the app opens again.
        await june.click();
        await page.waitForFunction(() => !document.querySelector('.tp-board').hasAttribute('data-gold'));
        await page.waitForFunction(() => document.querySelector('.tp-board').hasAttribute('data-gold'), null, {timeout: 20000});
        await page.waitForTimeout(2300);
        await gold("June's way");
        await page.goto(origin);
        await page.getByRole('button', {name: /^Games\b/}).click();
        await page.getByRole('button', {name: /^Topple\b/}).click();
        await screen.and(page.locator('[data-fewest]')).waitFor();
        await page.waitForTimeout(900);
        await gold('the board after a restart');
        // On its side, a phone shows the whole result beside a floor of the same size.
        if (options.isMobile) {
            const upright = page.viewportSize();
            await page.setViewportSize({width: 750, height: 342});
            await page.waitForTimeout(400);
            await fits('the gold board on its side');
            assert.ok(await page.evaluate(() => { const [title, button] = ['#tp-done-title', '.tp-actions .sd-primary'].map(part => document.querySelector(part).getBoundingClientRect()); return title.top >= document.querySelector('.tp-play').getBoundingClientRect().top && button.bottom <= innerHeight; }), name + ': the result is whole on its side');
            await shot('7-side');
            await page.setViewportSize(upright);
            await page.waitForTimeout(300);
        }

        // Statistics and the rules, with focus back on their buttons.
        await page.locator('#tp-stats-open').click();
        const stats = page.getByRole('dialog', {name: 'Statistics'});
        await stats.waitFor();
        assert.deepEqual(await stats.locator('.sh-totals dd').allTextContents(), ['3', '3', '3', '3']);
        await shot('8-stats');
        await page.keyboard.press('Escape');
        await stats.waitFor({state: 'hidden'});
        await focused('#tp-stats-open');
        await page.locator('#tp-help-open').click();
        const help = page.getByRole('dialog', {name: 'How to play'});
        await help.waitFor();
        await shot('9-help');
        await page.keyboard.press('Escape');
        await help.waitFor({state: 'hidden'});
        await focused('#tp-help-open');

        // An earlier board opens solved.
        const choose = page.getByRole('dialog', {name: 'New puzzle'});
        await button('Play a new puzzle').click();
        await choose.waitFor();
        // Today's solved board is gold there, its pictures are drawn, and nothing scrolls (owner, 25 Dec 2026).
        const chooser = page.locator('dialog[open]');
        const whole2 = async label => assert.deepEqual(await chooser.evaluate(node => [node.scrollHeight - node.clientHeight, node.scrollWidth - node.clientWidth, node.getBoundingClientRect().bottom <= innerHeight + .5]), [0, 0, true], `${name}: ${label} scrolls`);
        await page.waitForFunction(() => { const boards = [...document.querySelectorAll('dialog[open] .pc-board canvas')]; return boards.length === 4 && boards.every(canvas => canvas.width && canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some(value => value)); });
        assert.equal(await choose.locator('.pc-row[data-solved][data-fewest]').count(), 1, name + ": today's hard board is gold");
        await page.waitForTimeout(400);
        await whole2('New puzzle');
        await shot('10-new-puzzle');
        // Earlier boards wait behind a button. Escape goes back to it, and the next Escape closes the window.
        const earlier = page.getByRole('dialog', {name: 'Earlier boards'});
        await choose.getByRole('button', {name: 'Earlier boards'}).press('Enter');
        await earlier.waitFor();
        await focused('#tp-new-back');
        assert.equal(await earlier.locator('.sh-day').count(), 2, name + ': two earlier boards');
        await whole2('Earlier boards');
        await shot('10-earlier');
        await page.keyboard.press('Escape');
        await focused('#tp-new-more');
        await choose.waitFor();
        await page.keyboard.press('Escape');
        await chooser.waitFor({state: 'hidden'});
        await page.waitForFunction(() => document.querySelector('.topple').contains(document.activeElement));
        await button('Play a new puzzle').click();
        await choose.getByRole('button', {name: 'Earlier boards'}).click();
        await earlier.getByRole('button', {name: 'Back', exact: true}).click();
        await focused('#tp-new-more');
        // On a phone the sheet closes when it is pulled down, and stays after a short pull.
        if (options.hasTouch && name.includes('chromium')) {
            const touch = await page.context().newCDPSession(page), top = (await chooser.boundingBox()).y + 40;
            const pull = async far => {
                await touch.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: 150, y: top}]});
                for (let step = 1; step <= 8; step++) { await touch.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x: 150, y: top + far * step / 8}]}); await page.waitForTimeout(16); }
                await touch.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
                await page.waitForTimeout(300);
            };
            await pull(50);
            assert.equal(await chooser.count(), 1, name + ': a short pull keeps the sheet');
            await pull(200);
            assert.equal(await chooser.count(), 0, name + ': a long pull closes the sheet');
            await page.waitForFunction(() => document.querySelector('.topple').contains(document.activeElement));
            await button('Play a new puzzle').click();
        }
        await choose.getByRole('button', {name: 'Earlier boards'}).click();
        await earlier.getByRole('button', {name: /18 Dec|Dec 18/}).click();
        await chooser.waitFor({state: 'hidden'});
        await focused('#tp-done-title');
        assert.match(await screen.locator('.sd-chip').first().textContent(), /18/);

        // Coming back to the app the next day opens that day's board; focus stays on the screen.
        const tomorrow = await day('2026-12-20');
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        await screen.locator('.sd-chip').first().getByText("Today's puzzle").waitFor();
        await at(tomorrow.start);
        await page.waitForFunction(() => document.activeElement !== document.body && document.querySelector('.topple').contains(document.activeElement));

        // Today's other boards and free play at the other levels, in the light theme too.
        assert.equal(await (async () => { await page.locator('#tp-new-open').click(); await choose.waitFor(); const n = await choose.getByRole('group', {name: "Today's puzzles"}).getByRole('button').count(); await page.keyboard.press('Escape'); await choose.waitFor({state: 'hidden'}); return n; })(), 4, name + ': four daily boards');
        for (const level of ['Easy', 'Medium']) {
            await page.locator('#tp-new-open').click();
            await choose.waitFor();
            await choose.getByRole('group', {name: 'Free play'}).getByRole('button', {name: new RegExp('^' + level + '\\b')}).click();
            await choose.waitFor({state: 'hidden'});
            await focused('.tp-board');
            await screen.locator('.sd-chip').nth(1).getByText(level).waitFor();
            await screen.getByRole('button', {name: 'Share this puzzle'}).waitFor();
            if (level === 'Medium') await screen.locator('.sd-theme').click();
            await page.waitForTimeout(900);
            await fits(level);
            await noSideScroll(level);
            await shot('11-' + level.toLowerCase());
        }
        // Tab reaches the board and the arrows, and Enter on an arrow tips the block.
        await board.focus();
        for (let step = 0; step < 6 && !(await page.evaluate(() => document.activeElement?.matches('.tp-key'))); step++) await page.keyboard.press(name.includes('webkit') ? 'Alt+Tab' : 'Tab');
        await focused('.tp-key');
        await page.keyboard.press('Enter');
        await moves(1);

        // A phone on its side.
        if (options.isMobile) {
            await page.setViewportSize({width: options.viewport.height > 800 ? 844 : 750, height: 360});
            await page.waitForTimeout(400);
            await fits('on its side');
            await noSideScroll('on its side');
            assert.ok((await board.boundingBox()).height >= 160, `${name}: on its side the board is ${(await board.boundingBox()).height} px tall`);
            await shot('12-side');
        }
        assert.deepEqual(errors, [], name + ': page errors');
        console.log(name + ': topple passed');
    } finally { await browser.close(); }
}

// Hungarian on a phone and a PC: the longer words fit, and nothing on the screen stays English.
async function hungarian(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark', reducedMotion: 'reduce'});
        const shot = async label => { if (capture) await page.screenshot({path: path.join(capture, `${name}-hu-${label}.png`)}); };
        const post = url => page.request.post(origin + url);
        await page.waitForTimeout(1000);
        await post('/fixture/startup/default');
        await post('/fixture/fitness/reset');
        await post('/fixture/preferences/forget/topple-');
        await post('/fixture/word-families/time?utc=' + encodeURIComponent('2026-12-19T10:00:00Z'));
        const today = await (await page.request.get(origin + '/fixture/topple/today')).json();
        await page.goto(origin);
        await page.getByRole('button', {name: /^Játékok\b/}).click();
        await page.locator('#game-topple').click();
        await page.waitForFunction(place => document.querySelector('.tp-board')?.dataset.at === place, today.start.join(','));
        const check = async label => {
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${name}: ${label} scrolls sideways`);
            const cut = await page.evaluate(() => [...document.querySelectorAll('.topple button, .topple .tp-count span')].filter(element => element.scrollWidth > element.clientWidth + 1 && element.clientWidth > 0).map(element => element.textContent));
            assert.deepEqual(cut, [], `${name}: ${label} cuts words`);
            assert.doesNotMatch(await page.locator('.topple').innerText(), /Moves|Fewest|Start again|Solved|Play a|Try again|The fewest|more than|Tip the|Weak|Switch|Bridge/, `${name}: ${label} has English words`);
        };
        await check('the start');
        await shot('1-start');
        await page.locator('#tp-help-open').click();
        await page.locator('.tp-legend').waitFor();
        await check('the rules');
        await shot('2-help');
        await page.keyboard.press('Escape');
        await page.locator('.tp-legend').waitFor({state: 'hidden'});
        for (const [step, move] of [today.fall, ...today.path].entries()) {
            await page.keyboard.press(KEYS[move]);
            await page.waitForFunction(count => document.querySelector('#tp-moves').textContent === String(count), step + 1);
            await page.waitForFunction(() => !document.querySelector('.tp-board[data-falling]'));
        }
        await page.locator('#tp-again').waitFor();
        await check('the result');
        assert.ok(await page.evaluate(() => { const done = document.querySelector('.tp-done'); return done.scrollHeight <= done.clientHeight + 1 && done.getBoundingClientRect().bottom <= innerHeight; }), name + ': the Hungarian result fits');
        await shot('3-solved');
        console.log(name + ': topple in Hungarian passed');
    } finally { await browser.close(); }
}

const only = process.env.TOPPLE_PROFILES?.split(',');
const chosen = profiles.filter(([name]) => !only || only.includes(name));
(async () => {
    if (process.env.FAMILYHUB_LANGUAGE !== 'hu') await runWithFixture(async () => { for (const profile of chosen) await check(...profile); });
    if (process.env.POPUP_URL && process.env.FAMILYHUB_LANGUAGE !== 'hu') return;
    // Hungarian needs a host of its own.
    process.env.FAMILYHUB_LANGUAGE = 'hu';
    while (!process.env.POPUP_URL && await fetch(origin + '/fixture/update-check').then(() => true, () => false)) await new Promise(resolve => setTimeout(resolve, 100));
    await runWithFixture(async () => { for (const profile of chosen) await hungarian(...profile); });
})().catch(error => { console.error(error); process.exitCode = 1; });

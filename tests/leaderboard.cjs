// The race leaderboard: the first page, every board, records, the person and choice sheets, focus, fit and the hidden, empty,
// slow, stale and error states. Every step finds its controls by id, so FAMILYHUB_LANGUAGE=hu runs the same checks in Hungarian.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {origin, runWithFixture, fixturePage, touchDismiss} = require('./music_popup_unification.cjs');
const {chromium, webkit, devices} = require(process.env.PLAYWRIGHT_MODULE ||
    require.resolve('playwright', {paths: [__dirname, path.resolve(__dirname, '../../agent-dock')]}));

const english = (process.env.FAMILYHUB_LANGUAGE ?? 'en') === 'en';
const profiles = [
    ['windows-chromium', chromium, {viewport: {width: 1280, height: 720}}],
    ['mac-safari', webkit, devices['Desktop Safari']],
    ['android-360', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 740}}],
    ['iphone13-safari', webkit, {...devices['iPhone 13'], reducedMotion: 'reduce'}],
    ['phone-on-its-side', chromium, {...devices['Pixel 7 landscape'], viewport: {width: 750, height: 342}}],
    ['television', chromium, {viewport: {width: 1920, height: 1080}}]
];
const boards = ['records', 'wordle', 'sudoku', 'topple', 'shapes', 'wordfamilies', 'music', 'movies', 'all'];
const shots = path.join(__dirname, '../.local/leaderboard');

function tools([name, engine, profile], page) {
    const at = {name, engine, profile, page, phone: (profile.viewport?.width ?? 1280) <= 720, side: name === 'phone-on-its-side'};
    at.id = id => page.locator('#' + id);
    at.focus = async id => page.waitForFunction(id => document.activeElement?.id === id, id, {timeout: 4000}).catch(async () =>
        assert.fail(`${name}: focus is on ${await page.evaluate(() => document.activeElement.id || document.activeElement.tagName)}, expected ${id}`));
    at.ready = async (board, period = 'all') => {
        await page.locator(`.leaderboard-page[data-category="${board}"] #lb-results[aria-busy=false][data-period="${period}"]`).waitFor();
        await page.waitForFunction(() => {
            const stage = document.querySelector('#lb-results > .lb-results-content');
            return stage && !stage.inert && stage.dataset.loading === 'false';
        });
    };
    at.still = id => page.waitForFunction(id => document.getElementById(id).open && document.getElementById(id).getAnimations().every(run => run.playState === 'finished'), id);
    at.open = async () => {
        await page.goto(origin);
        await page.locator('.hub-card.hub-leaderboard').click();
        await page.locator('.leaderboard-page').waitFor();
        // The app gives a page that has just opened the focus; keys pressed before that are lost.
        await page.waitForFunction(() => document.activeElement?.id === 'view-title');
    };
    at.board = async (board, period) => { await at.id('lb-board-' + board).press('Enter'); await at.ready(board, period); };
    at.period = async period => {
        await at.id('lb-period').press('Enter');
        // The sheet gives its current choice the focus once it is open.
        await page.waitForFunction(() => document.querySelector('#lb-period-sheet[open]')?.contains(document.activeElement));
        await at.id('lb-period-' + period).press('Enter');
    };
    at.capture = state => page.screenshot({path: path.join(shots, `${name}-${state}${english ? '' : '-hu'}.png`), animations: 'disabled', scale: 'css'});
    // Nothing scrolls sideways, the page itself scrolls only on a phone on its side, and no text is cut or lies on another.
    at.fits = async state => {
        const found = await page.evaluate(side => {
            const out = [], root = document.documentElement, content = document.querySelector('#content');
            for (const node of [root, content, document.querySelector('#lb-results > .lb-results-content')])
                if (node.scrollWidth > node.clientWidth + 1) out.push('sideways ' + (node.id || node.className || node.tagName));
            if (!side && (root.scrollHeight > innerHeight + 1 || content.scrollHeight > content.clientHeight + 1)) out.push('the page scrolls');
            for (const node of document.querySelectorAll('#lb-results > .lb-results-content :is(.lb-lane strong,.lb-gap,.lb-people strong,.lb-lane b,.lb-medals,.lb-record strong)'))
                if (node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== 'inline') out.push('cut: ' + node.textContent.trim());
            for (const lane of document.querySelectorAll('#lb-results > .lb-results-content .lb-lane')) {
                const crown = lane.querySelector('.lb-crown')?.getBoundingClientRect(), score = lane.querySelector('b').getBoundingClientRect();
                if (crown && crown.top < score.bottom - 3) out.push('the crown touches the score');
            }
            for (const button of document.querySelectorAll('.leaderboard-page button')) {
                const box = button.getBoundingClientRect();
                if (box.width && Math.min(box.width, box.height) < 43.5) out.push('small target: ' + (button.id || button.textContent.trim()));
            }
            return out;
        }, at.side);
        assert.deepEqual(found, [], `${name} ${state}`);
    };
    return at;
}

async function ready(at) {
    const {page, name, id, focus, phone} = at;
    await at.open();
    await at.ready('all');
    assert.equal(await page.locator('.lb-people li').count(), 5);
    assert.equal(await page.locator('.lb-board').count(), 7);
    assert.equal(await page.locator('.lb-people .lb-crown').count(), 1);
    await at.fits('first page');
    await at.capture('all');

    // Who is online: a sheet on phones, a column elsewhere, on the first page only.
    if (phone) {
        const button = page.locator('.lb-online-mobile > button'), sheet = id('lb-online-sheet');
        for (const close of [() => page.keyboard.press('Escape'), () => touchDismiss(page, at.engine, sheet.locator('header.dialog-heading'))]) {
            await button.tap();
            await sheet.getByText('Station Lights').waitFor();
            await at.still('lb-online-sheet');
            await close();
            await sheet.waitFor({state: 'hidden'});
            assert(await button.evaluate(node => node === document.activeElement), name + ' online sheet returns the focus');
        }
    } else await page.locator('.lb-online').getByText('Station Lights').waitFor();

    // A row on the first page opens its board, and the board's button takes the focus.
    await page.locator('.lb-board[data-board=music]').click();
    await at.ready('music');
    await focus('lb-board-music');
    assert.equal(await page.locator('.lb-online').count(), 0);

    for (const board of boards) {
        await at.board(board);
        await focus('lb-board-' + board);
        assert.equal(await id('lb-board-' + board).getAttribute('aria-pressed'), 'true');
        await at.fits(board);
        const inside = await id('lb-board-' + board).evaluate(node => {
            const box = node.getBoundingClientRect(); return box.left >= -1 && box.right <= document.documentElement.clientWidth + 1; });
        assert(inside, `${name} ${board} is in view in the row of boards`);
        if (board !== 'all') await at.capture(board);
        if (['all', 'records'].includes(board)) continue;
        assert.equal(await page.locator('#lb-results > .lb-results-content .lb-lane').count(), 5);
        if (name === 'windows-chromium') {
            const end = await page.evaluate(() => document.querySelector('#lb-results > .lb-results-content li:last-child .lb-lane').getBoundingClientRect().bottom
                - document.querySelector('#lb-results > .lb-results-content').getBoundingClientRect().bottom);
            assert(end <= 1, `five people fit a 720 px window on ${board}: ${end}`);
        }
    }

    await at.board('records');
    assert.equal(await page.locator('#lb-results > .lb-results-content .lb-record').count(), 13);
    assert.equal(await page.locator('#lb-results > .lb-results-content .lb-newest').count(), 1);
    assert.equal(await id('lb-period').count(), 0, 'records are all time');

    // Equal scores share a place and a crown.
    await at.board('wordle');
    assert.deepEqual(await page.locator('#lb-results > .lb-results-content .lb-rank [aria-hidden]').allInnerTexts(), ['1', '1', '3', '4', '5']);
    assert.equal(await page.locator('#lb-results > .lb-results-content .lb-lane .lb-crown').count(), 2);
    if (english) assert.deepEqual(await page.locator('#lb-results > .lb-results-content .lb-lane .lb-gap').allInnerTexts(), ['', 'Level with you', '3 behind Sam', '1 behind June', '24 behind Kit']);

    // A lane opens that person. Escape and the close button both return to the lane.
    const sheet = id('lb-person-sheet');
    await id('lb-lane-june').press('Enter');
    await focus('lb-person-close');
    await sheet.getByText('SLATE', {exact: true}).waitFor();
    assert(await sheet.locator('[data-stat]').count() >= 5);
    assert(await sheet.evaluate(node => node.scrollWidth <= node.clientWidth), name + ' the person sheet has no sideways scroll');
    await at.still('lb-person-sheet');
    await at.capture('person');
    await page.keyboard.press('Escape');
    await focus('lb-lane-june');
    await id('lb-lane-kit').click();
    await sheet.getByRole('heading', {name: 'Kit'}).waitFor();
    await id('lb-person-close').click();
    await focus('lb-lane-kit');

    // Another statistic, remembered for this board while the page is open. Pressing the current one changes nothing.
    await id('lb-stat').click();
    await focus('lb-stat-hard_won');
    await at.still('lb-stat-sheet');
    await at.capture('stat');
    await id('lb-stat-avg_guesses').click();
    await page.locator('.lb-race li:first-child #lb-lane-robin').waitFor();
    await focus('lb-stat');
    await at.board('topple');
    await at.board('wordle');
    await page.locator('.lb-race li:first-child #lb-lane-robin').waitFor();
    await id('lb-stat').press('Enter');
    await focus('lb-stat-avg_guesses');
    await page.keyboard.press('Escape');
    await focus('lb-stat');
    for (const period of ['today', 'week', 'month', 'all']) {
        await at.period(period);
        await at.ready('wordle', period);
        await focus('lb-period');
        await at.fits('wordle ' + period);
    }
    if (phone) {
        await id('lb-period').tap();
        await at.still('lb-period-sheet');
        await touchDismiss(page, at.engine, id('lb-period-sheet').locator('.dialog-heading'));
        await id('lb-period-sheet').waitFor({state: 'hidden'});
        await focus('lb-period');
    }

    // Arrow keys walk along the row of boards and along the choices; Tab leaves in order.
    await id('lb-board-wordle').press('ArrowRight');
    await focus('lb-board-sudoku');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await focus('lb-board-records');
    await id('lb-stat').press('ArrowRight');
    await focus('lb-period');
    if (at.engine === chromium) {
        await page.keyboard.press('Shift+Tab');
        await focus('lb-stat');
        await page.keyboard.press('Tab');
        await focus('lb-period');
    }
    // Quick presses end on the last board asked for.
    for (const board of ['sudoku', 'topple', 'shapes', 'movies', 'music']) await id('lb-board-' + board).click();
    await at.ready('music');
    await page.locator('.lb-race[data-board=music]').waitFor();

    if (name === 'television') {
        await id('lb-board-music').press('ArrowDown');
        await focus('lb-stat');
        await page.keyboard.press('ArrowDown');
        await focus('lb-lane-fixture');
        assert((await id('lb-period').boundingBox()).height >= 60);
        await page.keyboard.press('ArrowDown');
        await focus('lb-lane-june');
        await page.keyboard.press('ArrowLeft');
        await focus('lb-board-music');
    }
}

// Each state is set on the one test server, then every window looks at it at the same time.
const states = [
    ['leaderboard-hidden', async at => {
        await at.open(); await at.board('wordle'); await at.period('today'); await at.ready('wordle', 'today');
        assert.deepEqual(await at.page.locator('#lb-results > .lb-results-content .lb-lane').evaluateAll(rows => rows.map(row => row.dataset.profileKey)), ['fixture']);
        assert.equal(await at.page.locator('.lb-rank,.lb-lane .lb-crown').count(), 0);
        await at.id('lb-lane-fixture').press('Enter');
        await at.focus('lb-person-close');
        assert.equal(await at.page.locator('#lb-person-sheet .lb-gap').count(), 0, 'no place while others still play');
        await at.page.keyboard.press('Escape');
        await at.fits('hidden');
        await at.capture('hidden');
    }],
    ['leaderboard-empty', async at => {
        await at.open(); await at.period('today'); await at.ready('all', 'today');
        for (const board of boards) {
            await at.board(board, board === 'records' ? 'all' : 'today');
            if (board === 'records') continue;
            assert.equal(await at.page.locator('#lb-results > .lb-results-content :is(.lb-lane,.lb-board)').count(), 0);
            await at.page.locator('#lb-results > .lb-results-content .lb-empty-period').waitFor();
            await at.fits('empty ' + board);
        }
        await at.capture('empty');
    }],
    ['leaderboard-movie-minutes', async at => { await at.open(); await at.board('movies'); await at.page.locator('.lb-message[role=note]').waitFor(); await at.fits('film details missing'); }],
    ['leaderboard-error', async at => {
        await at.open();
        await at.page.locator('.lb-feedback button').waitFor();
        assert.doesNotMatch(await at.page.locator('.lb-feedback').innerText(), /503|HTTP/i);
        await at.capture('error');
    }],
    ['leaderboard-ready', async at => {
        await at.page.locator('.lb-feedback button').press('Space');
        await at.ready('all');
        assert(await at.page.evaluate(() => document.activeElement !== document.body), at.name + ' keeps the focus after a retry');
    }],
    ['leaderboard-slow', async at => {
        await at.id('lb-board-music').press('Enter');
        await at.page.locator('#lb-results[aria-busy=true]').waitFor();
        await at.board('movies');
        await at.focus('lb-board-movies');
        await at.page.waitForTimeout(1200);
        assert.equal(await at.page.locator('.lb-race').getAttribute('data-board'), 'movies', 'a late answer does not replace the board');
    }],
    ['leaderboard-stale', async at => {
        if (at.name !== 'windows-chromium') return;
        await at.period('week'); await at.ready('movies', 'week');
        const stale = at.page.locator('.lb-results-content > .lb-message[role=status]');
        assert.equal(await stale.count(), 0);
        await stale.waitFor({timeout: 11000});
        await at.focus('lb-period');
    }]
];

if (require.main === module) runWithFixture(async () => {
    fs.mkdirSync(shots, {recursive: true});
    const only = process.argv[2]?.split(','), browsers = [];
    const scenario = async name => assert((await fetch(origin + '/fixture/startup/' + name, {method: 'POST'})).ok);
    try {
        const windows = await Promise.all(profiles.filter(([name]) => !only || only.includes(name)).map(async entry => {
            const browser = await entry[1].launch();
            browsers.push(browser);
            const page = await fixturePage(browser, entry[2]);
            page.setDefaultTimeout(8000);
            const at = tools(entry, page);
            at.errors = [];
            page.on('pageerror', failure => at.errors.push(failure.message));
            return at;
        }));
        const failures = [];
        const all = async (state, step) => {
            await scenario(state);
            for (const result of await Promise.allSettled(windows.map(at => step(at).catch(error => { throw new Error(`${at.name} ${state}: ${error.message}`); }))))
                if (result.status === 'rejected') failures.push(result.reason.message);
        };
        await all('leaderboard-ready', ready);
        for (const [state, step] of states) await all(state, step);
        for (const at of windows) assert.deepEqual(at.errors, [], at.name);
        assert.equal(failures.length, 0, '\n' + failures.join('\n\n'));
        console.log('PASS', windows.map(at => at.name).join(', '), english ? '' : 'in Hungarian');
    } finally {
        await scenario('default');
        await Promise.all(browsers.map(browser => browser.close()));
    }
}).catch(error => { console.error(error.message); process.exitCode = 1; });

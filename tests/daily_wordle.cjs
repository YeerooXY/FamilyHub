const assert = require('node:assert/strict');
const {goHome, openProfile} = require('./support/home.cjs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.WORDLE_CAPTURE;

async function openWordle(page, finished = false) {
    await page.goto(origin);
    await page.getByRole('button', {name: /^Games\b/}).click();
    await page.getByRole('button', {name: /^Daily Wordle\b/}).click();
    await page.getByRole('heading', {name: 'Wordle', exact: true}).waitFor();
    await page.getByRole('button', {name: 'Submit guess', exact: true}).waitFor();
    await page.waitForFunction(expected => document.querySelector('.daily-wordle')?.dataset.playing === expected, String(!finished));
    await page.waitForFunction(() => document.querySelector('.daily-wordle')?.dataset.theme);
    return page.locator('.daily-wordle');
}

async function dailyPlay(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'light', reducedMotion: 'reduce'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.request.post(origin + '/fixture/startup/default');
        await page.request.post(origin + '/fixture/wordle-reset/86400');
        await page.request.post(origin + '/fixture/wordle-member/-1/false');
        const panel = await openWordle(page);
        // Phones show the family in a panel from the top (owner, 28 Dec 2026), wider windows beside the puzzle.
        const june = options.isMobile ? panel.locator('#dw-mate-june') : panel.getByRole('button', {name: /^June,/});
        const waiting = panel.locator('.dw-visually-hidden').getByText(/^(?:More r|R)esults appear when everyone has finished\.$/);
        await waiting.waitFor();
        assert.equal(await june.count(), 0);
        const keyboard = panel.getByRole('group', {name: 'On-screen keyboard'});
        const theme = panel.locator('.dw-theme'), menuButton = panel.locator('#dw-menu-open'), menu = panel.getByRole('dialog', {name: 'Menu'});
        const status = panel.locator('.dw-message');
        const row = number => panel.locator('.dw-row').nth(number - 1);
        const typed = async word => {
            await panel.focus();
            await page.keyboard.type(word);
            await panel.getByRole('group', {name: new RegExp(word.toUpperCase().split('').join(', '))}).waitFor();
        };
        const erase = async () => { for (let i = 0; i < 5; i++) await keyboard.getByRole('button', {name: 'Delete last letter'}).click(); };

        assert.equal(await theme.getAttribute('aria-pressed'), 'false');
        assert.equal(await panel.evaluate(node => node.scrollWidth <= node.clientWidth), true);
        assert.equal(await keyboard.locator('.dw-key').count(), 28);
        const checkKeyboard = async () => {
            const bounds = await keyboard.boundingBox();
            const bottomEdge = await page.evaluate(() => {
                const sidebar = document.querySelector('.sidebar');
                return sidebar?.getClientRects().length ? sidebar.getBoundingClientRect().top : innerHeight;
            });
            const bottomGap = bottomEdge - bounds.y - bounds.height;
            assert(bottomGap >= 0 && bottomGap <= 20, name + ' keyboard gap ' + bottomGap);
            assert.deepEqual(await keyboard.getByRole('button', {name: 'Q', exact: true})
                .evaluate(el => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor]),
                ['rgb(255, 255, 255)', 'rgb(129, 131, 132)']);
        };
        await checkKeyboard();
        await panel.focus();
        if (!options.isMobile) {
            await page.keyboard.press('Tab');
            assert(await panel.getByRole('button', {name: /^Alex \(you\),/}).evaluate(node => node === document.activeElement));
        }
        const member = panel.getByRole('dialog', {name: 'June'});
        await page.keyboard.press('Tab');
        // One button opens the menu, which holds everything the header used to (owner, 28 Dec 2026).
        assert(await menuButton.evaluate(node => node === document.activeElement));
        await page.keyboard.press('Space');
        await menu.waitFor();
        assert.deepEqual((await menu.locator('.dw-menu-item').allTextContents()).map(text => text.trim()), ['Start with the family word', 'New puzzle', 'Past words', 'Your words', 'How to play', 'Dark theme']);
        assert(await menu.evaluate(node => [...node.querySelectorAll('.dw-menu-item')].every(item => item.offsetHeight >= 44 && item.scrollWidth <= item.clientWidth)), name + ' the menu fits');
        for (const id of ['dw-opener', 'dw-new-open', 'dw-past-open', 'dw-words-open', 'dw-help-open']) {
            await page.keyboard.press('Tab');
            assert.equal(await page.evaluate(() => document.activeElement.id), id);
        }
        if (capture) await page.screenshot({path: path.join(capture, name + '-menu.png')});
        await page.keyboard.press('Enter');
        const help = panel.getByRole('dialog', {name: 'How to play'});
        await help.waitFor();
        await page.keyboard.press('Escape');
        await help.waitFor({state: 'hidden'});
        assert(await menuButton.evaluate(node => node === document.activeElement), name + ' what the menu opened gives the focus back to its button');
        await menuButton.press('Enter');
        await menu.waitFor();
        await page.keyboard.type('q');
        await theme.press('Enter');
        assert.equal(await theme.getAttribute('aria-pressed'), 'true');
        assert(await theme.evaluate(node => node === document.activeElement));
        await page.keyboard.press('Escape');
        await menu.waitFor({state: 'hidden'});
        assert(await menuButton.evaluate(node => node === document.activeElement));
        assert.equal(await panel.locator('.dw-board .dw-filled').count(), 0, name + ' a letter typed in the menu reached the board');
        await checkKeyboard();
        if (capture) await panel.screenshot({path: path.join(capture, name + '-dark.png')});
        assert.equal(await panel.locator('.dw-stats-page').count(), 0, name + ' statistics moved to Leaderboard');
        assert(await panel.evaluate(node => node.getBoundingClientRect().bottom <= innerHeight + 1));

        // Nothing under the board can be pressed by a slip on the keys (owner, 30 Dec 2026).
        const familyWord = menu.getByRole('button', {name: 'Start with the family word'});
        assert.equal(await panel.locator('.dw-freeplay button:visible').count(), 0, name + ' the row over the keys is empty');
        if (options.isMobile) {
            // Phones start with the family's word of the day (SLATE in the fixture): it types itself and submits.
            await menuButton.tap();
            await familyWord.tap();
            await familyWord.waitFor({state: 'detached'});
            await page.waitForFunction(() => document.activeElement && document.activeElement !== document.body);
        } else {
            await menuButton.focus();
            await page.keyboard.type('slate');
            await page.keyboard.press('Enter');
            assert.equal(await menu.isVisible(), false, name + ' Enter sends the word instead of opening the menu');
        }
        await row(1).getByText('S').waitFor();
        await row(1).locator('.dw-reveal').first().waitFor();
        const dayText = await panel.locator('.dw-context').boundingBox();
        assert(!dayText || (dayText.width <= 1 && dayText.height <= 1), `${name} the day text is not drawn`);
        assert.match(await row(1).getAttribute('aria-label'), /S, absent.*A, right spot/);
        assert.deepEqual(await row(1).locator('.dw-tile span').evaluateAll(letters =>
            letters.map(letter => getComputedStyle(letter).color)), Array(5).fill('rgb(255, 255, 255)'));
        assert.equal(await row(1).locator('.dw-reveal').first().evaluate(node => getComputedStyle(node).animationName), 'none');
        if (capture) await panel.screenshot({path: path.join(capture, name + '-guess.png')});
        await typed('zzzzz');
        await page.keyboard.press('Enter');
        await panel.locator('.dw-toast', {hasText: 'Not in word list'}).waitFor();
        // The pill stands between the title and the board: not over the letters (owner, 13 Dec 2026), not over the title (28 Dec 2026).
        const pill = await panel.locator('.dw-toast').first().boundingBox(), title = await panel.locator('#daily-wordle-title').boundingBox();
        assert.ok(pill.y >= title.y + title.height - 2 && pill.height >= 28, `${name}: the warning covers the title or is squeezed (${JSON.stringify([pill, title])})`);
        const firstRow = await panel.locator('.dw-row').first().boundingBox();
        assert.ok(pill.y + pill.height <= firstRow.y + 1, `${name}: the warning covers the first row (${pill.y + pill.height} > ${firstRow.y})`);
        if (capture) await page.screenshot({path: path.join(capture, name + '-not-in-list.png')});
        assert.equal(await row(2).locator('.dw-filled').count(), 5);
        await erase();
        await typed('plate');
        await page.keyboard.press('Enter');
        await status.getByText('The puzzle changed. Check your guesses and try again.').waitFor();
        assert.match(await row(2).getAttribute('aria-label'), /B, absent/);
        await erase();
        await typed('crate');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.activeElement?.classList.contains('dw-board'));
        assert.equal(await panel.getByText('Solved in 3 guesses', {exact: true}).isVisible(), false);
        assert.equal(await panel.getByRole('button', {name: 'View results'}).count(), 0);
        await waiting.waitFor();
        assert.equal(await june.count(), 0);
        await page.request.post(origin + '/fixture/wordle-member/-1/true');
        // The family snapshot re-renders the cards once June finishes; retry if the key press landed on the old card.
        for (let attempt = 0; attempt < 3 && !await member.isVisible(); attempt++) {
            if (options.isMobile && !await panel.locator('.dw-family-panel').isVisible()) await panel.locator('#dw-family-open').click();
            await panel.getByRole('button', {name: /^June, 2 of 6 guesses/}).press('Enter');
            await member.waitFor({timeout: 2000}).catch(() => {});
        }
        await waiting.waitFor({state: 'hidden'});
        assert.equal(await june.locator('.dw-mini i').count(), 30);
        await member.locator('.dw-inspect li[aria-label*="G, absent"]').waitFor();
        await member.getByText(options.isMobile ? '12' : '(12 left)', {exact: true}).waitFor();
        await member.getByText('0:11 active time').waitFor();
        const bounds = await member.boundingBox();
        const viewport = page.viewportSize();
        assert(bounds.width >= Math.min(610, viewport.width - 30), `${name} member dialog is ${bounds.width}px wide`);
        assert(await member.evaluate(node => node.scrollWidth === node.clientWidth));
        await member.getByRole('heading', {name: 'June'}).click();
        assert(await member.isVisible());
        if (capture) await member.screenshot({path: path.join(capture, name + '-member.png')});
        if (options.isMobile) await page.touchscreen.tap(4, 4);
        else await page.mouse.click(4, 4);
        await member.waitFor({state: 'hidden'});
        await page.waitForFunction(id => document.activeElement?.id === id, options.isMobile ? 'dw-family-open' : 'dw-board-june');
        await goHome(page);
        await page.locator('.hub-card.hub-leaderboard').click();
        const leaderboard = page.locator('.leaderboard-page');
        await leaderboard.locator('#lb-board-wordle').click();
        await leaderboard.locator('.lb-race[data-board=wordle]').waitFor();
        await leaderboard.locator('#lb-period').click();
        await leaderboard.locator('#lb-period-today').click();
        await leaderboard.locator('#lb-results[data-period=today] #lb-lane-june').waitFor();
        if (capture) await leaderboard.screenshot({path: path.join(capture, name + '-leaderboard.png')});
        assert.deepEqual(errors, []);
        console.log(name + ' Wordle board, guesses, conflict, results, theme and focus passed');
    } finally { await browser.close(); }
}

async function privacySettings() {
    const browser = await chromium.launch();
    try {
        const page = await fixturePage(browser);
        await page.request.post(origin + '/fixture/wordle-reset/86400');
        await page.goto(origin);
        await openProfile(page);
        await page.locator('#open-settings').click();
        await page.locator('#settings-wordle').click();
        await page.getByText('Results appear when everyone has finished.', {exact: true}).waitFor();
        await page.getByRole('button', {name: 'Close settings'}).click();
        await goHome(page);
        await page.locator('.hub-card.hub-games').click();
        await page.getByRole('button', {name: /^Daily Wordle\b/}).click();
        await page.waitForFunction(() => document.querySelector('.daily-wordle')?.dataset.playing === 'true');
        assert.equal(await page.getByRole('button', {name: /^June,/}).count(), 0);
        console.log('Wordle settings explain the shared reveal rule');
    } finally { await browser.close(); }
}

async function recapOnce() {
    const browser = await chromium.launch();
    try {
        const page = await fixturePage(browser, {reducedMotion: 'reduce'});
        await page.request.post(origin + '/fixture/startup/wordle-recap');
        await page.request.post(origin + '/fixture/wordle-reset/86400');
        await page.request.post(origin + '/fixture/wordle-member/-1/false');
        await openWordle(page, true);
        const recap = page.getByRole('dialog', {name: 'Yesterday’s results'});
        await recap.waitFor();
        await recap.getByText('GRAPE', {exact: true}).waitFor();
        await recap.getByText('Hard Mode rules', {exact: true}).waitFor();
        assert.match(await recap.getByRole('listitem').first().getAttribute('aria-label'), /^1\. June, solved in 3 guesses, 0:41 active time, Hard Mode rules, won the round/);
        await recap.getByText('Did not play: Sam').waitFor();
        const explanation = recap.getByRole('region', {name: 'About the word'});
        await explanation.getByText('grape', {exact: true}).waitFor();
        await explanation.getByText('Fürtökben termő, apró gyümölcs.').waitFor();
        assert(await recap.getByRole('button', {name: 'Close yesterday’s results'}).evaluate(node => node === document.activeElement));
        await page.keyboard.press('Escape');
        await recap.waitFor({state: 'hidden'});
        assert(await page.evaluate(() => document.activeElement !== document.body), 'closing the recap keeps focus on the page');
        // The same day shows it once: leaving and coming back does not open it again.
        await goHome(page);
        await page.getByRole('heading', {name: 'FamilyHub', exact: true}).waitFor();
        await goHome(page);
        await page.locator('.hub-card.hub-games').click();
        await page.getByRole('button', {name: /^Daily Wordle\b/}).click();
        await page.getByRole('heading', {name: 'Wordle', exact: true}).waitFor();
        assert.equal(await recap.waitFor({timeout: 1000}).then(() => true, () => false), false);
        const secondPage = await fixturePage(browser, {reducedMotion: 'reduce'});
        await openWordle(secondPage, true);
        assert.equal(await secondPage.getByRole('dialog', {name: 'Yesterday’s results'}).waitFor({timeout: 1000})
            .then(() => true, () => false), false);
        console.log('Yesterday’s results opened once and returned focus');
    } finally {
        await browser.close();
        await fetch(origin + '/fixture/startup/default', {method: 'POST', redirect: 'error'});
    }
}

async function rollover() {
    const browser = await chromium.launch();
    try {
        const page = await fixturePage(browser);
        await page.request.post(origin + '/fixture/wordle-reset/8');
        const panel = await openWordle(page);
        const before = await panel.locator('.dw-context span').first().textContent();
        await panel.focus();
        await page.keyboard.type('crate');
        await panel.getByRole('group', {name: 'Guess 1: C, R, A, T, E'}).waitFor();
        await page.keyboard.press('Enter');
        await panel.locator('.dw-win').first().waitFor();
        await page.waitForFunction(previous => {
            const wordle = document.querySelector('.daily-wordle');
            return wordle?.dataset.playing === 'true' && wordle.querySelector('.dw-context span')?.textContent !== previous;
        }, before, {timeout: 10000});
        assert.equal(await panel.locator('.dw-row .dw-tile span').allTextContents().then(letters => letters.join('')), '');
        await page.waitForFunction(() => document.querySelector('.daily-wordle')?.contains(document.activeElement));
        console.log('Open finished puzzle advanced automatically at reset');
    } finally { await browser.close(); }
}

async function localScoring() {
    const browser = await chromium.launch();
    try {
        const page = await fixturePage(browser);
        await page.request.post(origin + '/fixture/startup/wordle-delayed');
        const panel = await openWordle(page);
        const submit = async word => {
            await panel.focus();
            await page.keyboard.type(word);
            await panel.getByRole('group', {name: new RegExp(word.toUpperCase().split('').join(', '))}).waitFor();
            await page.keyboard.press('Enter');
        };
        await submit('zzzzz');
        await panel.locator('.dw-toast', {hasText: 'Not in word list'}).waitFor({timeout: 1000});
        for (let i = 0; i < 5; i++) await page.keyboard.press('Backspace');
        await submit('eerie');
        const started = Date.now();
        await panel.locator('.dw-row').first().locator('.dw-reveal').first().waitFor({timeout: 1000});
        assert.match(await panel.locator('.dw-row').first().getAttribute('aria-label'), /E, absent, E, absent, R, different spot, I, absent, E, right spot/);
        await submit('eerie');
        await panel.locator('.dw-toast', {hasText: 'Already guessed'}).waitFor({timeout: 1000});
        assert.equal(await panel.locator('.dw-row').nth(1).locator('.dw-filled').count(), 5);
        for (let i = 0; i < 5; i++) await page.keyboard.press('Backspace');
        await submit('crate');
        await panel.locator('.dw-row').nth(1).locator('.dw-win').first().waitFor({timeout: 1000});
        assert(Date.now() - started < 4000, 'Second guess waited for the first save');
        console.log('Local scoring accepted two rows before the delayed server save.');
    } finally {
        await browser.close();
        await fetch(origin + '/fixture/startup/default', {method: 'POST', redirect: 'error'});
    }
}

async function privateFamilyProgress() {
    const browser = await chromium.launch();
    try {
        const page = await fixturePage(browser, {reducedMotion: 'no-preference'});
        const member = (count, submitted = false) => page.request.post(`${origin}/fixture/wordle-member/${count}/${submitted}`);
        await page.request.post(origin + '/fixture/wordle-reset/86400');
        await member(-1);
        const panel = await openWordle(page);
        const june = panel.getByRole('button', {name: /^June,/});
        const menuButton = panel.locator('#dw-menu-open');
        await menuButton.focus();
        await member(3, true);
        assert.equal(await june.count(), 0);
        assert(await menuButton.evaluate(node => node === document.activeElement));

        await panel.focus();
        const outgoing = count => page.waitForFunction(async ({ origin, count }) => {
            const state = await fetch(origin + '/fixture/wordle-activity').then(response => response.json());
            return state.row === 0 && state.draft_count === count && !Object.hasOwn(state, 'word');
        }, {origin, count}, {timeout: 1000, polling: 50});
        await page.keyboard.type('sl');
        await outgoing(2);
        await page.keyboard.press('Backspace');
        await outgoing(1);
        await page.keyboard.press('Backspace');
        await outgoing(0);
        await page.keyboard.type('slate');
        await page.keyboard.press('Enter');
        const flip = panel.locator('.dw-row').first().locator('.dw-reveal');
        await flip.last().waitFor();
        assert.deepEqual(await flip.evaluateAll(nodes => nodes.map(node => {
            const style = getComputedStyle(node);
            return [style.animationDuration, style.animationDelay];
        })), [['0.25s, 0.25s', '0s, 0.25s'], ['0.25s, 0.25s', '0.3s, 0.55s'],
            ['0.25s, 0.25s', '0.6s, 0.85s'], ['0.25s, 0.25s', '0.9s, 1.15s'], ['0.25s, 0.25s', '1.2s, 1.45s']]);
        await page.keyboard.type('audio');
        await page.keyboard.press('Enter');
        await panel.locator('.dw-row').nth(1).locator('.dw-reveal').last().waitFor();
        await page.keyboard.type('crate');
        await page.keyboard.press('Enter');
        await panel.locator('.dw-row').nth(2).locator('.dw-win').last().waitFor();
        await june.waitFor();
        assert.equal(await june.locator('.dw-mini .correct').count(), 6);
        assert.equal(await panel.locator('.dw-family-card').first().getAttribute('id'), 'dw-board-june');
        // The win opens the player's own results; close them before moving focus to June's card.
        await panel.getByRole('dialog', {name: 'Alex'}).getByRole('button', {name: 'Close family board'}).press('Space');
        await panel.getByRole('dialog', {name: 'Alex'}).waitFor({state: 'hidden'});
        await june.focus();
        await member(-1);
        await june.waitFor({state: 'detached'});
        assert(await panel.evaluate(node => node === document.activeElement));
        assert.equal(await panel.locator('.dw-stats-page').count(), 0);
        console.log('Family reveal, private drafts, focus and flip timing passed');
    } finally {
        await browser.close();
        await fetch(origin + '/fixture/wordle-member/-1/false', {method: 'POST', redirect: 'error'});
    }
}

async function resultsPopup(scenario, reducedMotion) {
    const browser = await chromium.launch();
    try {
        const page = await fixturePage(browser, {viewport: {width: 1280, height: 900}, reducedMotion});
        await page.request.post(origin + '/fixture/startup/' + scenario);
        await page.request.post(origin + '/fixture/wordle-reset/86400');
        const panel = await openWordle(page);
        const lucky = scenario === 'wordle-lucky';
        const guesses = lucky ? ['crate'] : ['slate', 'brave', 'audio', 'whisk', 'frost', 'roast'];
        for (const [index, word] of guesses.entries()) {
            await panel.focus();
            await page.keyboard.type(word);
            await page.keyboard.press('Enter');
            await panel.locator('.dw-row').nth(index).locator('.dw-reveal').first().waitFor();
        }
        const result = panel.getByRole('dialog', {name: 'Alex'});
        if (reducedMotion !== 'reduce') assert.equal(await result.isVisible(), false);
        if (!lucky) {
            // A lost puzzle spins the roulette over the words that still fitted (owner, 18 Dec 2026); its button opens the board.
            const roulette = panel.getByRole('dialog', {name: 'Out of guesses'});
            await roulette.waitFor();
            await roulette.getByRole('status').getByText(/CRATE/).waitFor();
            assert.equal(await panel.getByRole('dialog', {name: 'About the word'}).isVisible(), false, 'popups never stack');
            await roulette.getByRole('button', {name: 'See your board'}).press('Enter');
            await roulette.waitFor({state: 'hidden'});
        }
        await result.getByRole('heading', {name: lucky ? 'Lucky guess' : 'Unlucky finish'}).waitFor();
        await result.getByText('0:23 active time').waitFor();
        await result.getByText(lucky ? '(0 left)' : '(1 left)', {exact: true}).waitFor();
        if (!lucky) {
            await result.getByRole('button', {name: 'Guess 2: Inaccuracy'}).press('Enter');
            await result.getByText('Speed rank 1 of 5 among Inaccuracy guesses.').waitFor();
            await result.getByText('Suggested guess CRANE.').waitFor();
        }
        if (capture) await result.screenshot({path: path.join(capture, scenario + '.png')});
        await result.getByRole('button', {name: 'Close family board'}).press('Space');
        await result.waitFor({state: 'hidden'});
        if (!lucky) {
            // The word's meaning waits until the board is closed, then returns focus to its own button.
            const about = panel.getByRole('dialog', {name: 'About the word'});
            await about.waitFor();
            await about.getByText('crate', {exact: true}).waitFor();
            await page.keyboard.press('Escape');
            await about.waitFor({state: 'hidden'});
            await page.waitForFunction(() => document.activeElement?.id === 'dw-menu-open');
        } else await page.waitForFunction(() => document.activeElement?.classList.contains('dw-board'));
        if (lucky) {
            assert.equal(await panel.locator('.dw-family-card').first().getAttribute('id'), 'dw-board-june');
            await panel.locator('#dw-board-june').press('Enter');
            await panel.getByRole('dialog', {name: 'June'}).getByText('0:11 active time').waitFor();
        }
        console.log(scenario + ' result, active time, guess counts and focus passed');
    } finally { await browser.close(); }
}

async function ordinaryWinReview(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark', reducedMotion: name === 'iphone-webkit' ? 'reduce' : 'no-preference'});
        await page.request.post(origin + '/fixture/startup/default');
        await page.request.post(origin + '/fixture/wordle-reset/86400');
        const panel = await openWordle(page);
        for (const [index, word] of ['slate', 'crate'].entries()) {
            await panel.focus();
            await page.keyboard.type(word);
            await page.keyboard.press('Enter');
            await panel.locator('.dw-row').nth(index).locator('.dw-reveal').first().waitFor();
        }
        const result = panel.getByRole('dialog', {name: 'Alex'});
        assert.equal(await result.isVisible(), false);
        await result.getByText('Solved in 2 guesses').waitFor();
        await result.getByText('Played with hard-mode rules', {exact: true}).waitFor();
        await result.locator('.dw-guess-time').filter({hasText: '0:04'}).waitFor();
        await result.locator('.dw-guess-time').filter({hasText: '0:18'}).waitFor();
        const book = result.getByRole('button', {name: 'Guess 1: Book'});
        const best = result.getByRole('button', {name: 'Guess 2: Best'});
        await page.keyboard.press('Tab');
        assert(await book.evaluate(node => node === document.activeElement));
        await page.keyboard.press('Enter');
        await result.getByText('A strong opening word. It tests common letters in useful places.').waitFor();
        assert(await book.evaluate(node => node === document.activeElement));
        // The open meaning offers the words that were possible, between the two badges.
        await page.keyboard.press('Tab');
        assert.equal(await page.evaluate(() => document.activeElement.id), 'dw-inspect-possible-open', name + ' reaches the possible words');
        await page.keyboard.press('Tab');
        assert(await best.evaluate(node => node === document.activeElement));
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Shift+Tab');
        assert(await book.evaluate(node => node === document.activeElement));
        await page.keyboard.press('Space');
        await result.locator('.dw-grade-detail').waitFor({state: 'hidden'});
        if (options.hasTouch) {
            await best.tap();
            await result.getByText('Solved with 5 or fewer words still possible.').waitFor();
            await best.tap();
        }
        assert(await result.evaluate(node => node.scrollWidth <= node.clientWidth));
        assert.equal(await page.request.get(origin + '/wordle-grades.png').then(r => r.status()), 200);
        if (capture) await result.screenshot({path: path.join(capture, name + '-review.png')});
        await result.getByRole('button', {name: 'Close family board'}).press('Space');
        await result.waitFor({state: 'hidden'});
        await page.waitForFunction(() => document.activeElement?.classList.contains('dw-board'));
        console.log(name + ' ordinary win opened review with ratings, per-guess time and preserved keyboard focus');
    } finally { await browser.close(); }
}

async function wordleExplanation(engine, profile, scenario, word, {effectsOff = false} = {}) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...profile, reducedMotion: effectsOff ? 'no-preference' : 'reduce'});
        await page.request.post(origin + '/fixture/startup/wordle-explanation-' + scenario);
        await page.request.post(origin + '/fixture/wordle-reset/86400');
        await page.request.post(origin + '/fixture/wordle-member/-1/false');
        const calls = () => page.request.get(origin + '/fixture/wordle-explanation-calls').then(response => response.json());
        const panel = await openWordle(page);
        const popup = panel.getByRole('dialog', {name: 'About the word'});
        const card = popup.getByRole('region', {name: 'About the word'});
        if (effectsOff) await page.evaluate(() => { document.body.dataset.effects = 'off'; });
        assert.equal(await card.count(), 0);
        assert.equal(await calls(), 0);
        // A day with a chosen word says so, in vague terms, and never names the word.
        const special = panel.getByRole('note').filter({hasText: 'Special day'});
        if (scenario === 'special') {
            await special.getByText('Special day. Today’s word may follow a theme, and it may not be English.', {exact: true}).waitFor();
            assert.equal(await special.getByText(/lunda/i).count(), 0);
            assert.equal(await special.evaluate(node => getComputedStyle(node).borderTopWidth), '1px');
        } else {
            assert.equal(await special.count(), 0, scenario + ' ordinary days show no special note');
        }
        await panel.focus();
        await page.keyboard.type(word);
        await page.keyboard.press('Enter');
        if (scenario === 'forbidden') {
            await panel.getByRole('dialog', {name: 'Alex'}).waitFor();
            assert.equal(await calls(), 1);
            assert.equal(await panel.locator('.dw-explanation').count(), 0);
            return;
        }
        if (scenario === 'pending') {
            await page.waitForFunction(() => document.querySelector('.dw-explanation-dialog .dw-explanation')?.textContent.includes('Looking up the word...'));
            assert.equal(await popup.isVisible(), false, 'the popup waits for the meaning');
            assert.equal(await calls(), 1);
            await page.locator('#header-back').focus();
        }

        const definition = word === 'worth' ? 'The value or importance of something.'
            : word === 'lunda' ? 'An owl in a family story.' : 'A sturdy box for transporting goods.';
        await popup.waitFor();
        await card.getByText(word, {exact: true}).waitFor();
        await card.getByText('noun', {exact: true}).waitFor();
        await card.getByText(definition, {exact: true}).waitFor();
        assert.equal(await panel.locator('[role="status"][aria-live="polite"]').textContent().then(text => text.trim()), 'About the word is ready');
        if (scenario === 'pending') {
            assert.equal(await calls(), 2);
            assert(await popup.evaluate(node => node.contains(document.activeElement)), 'the popup takes the focus');
        }
        if (word === 'crate') {
            await card.getByText('/kreɪt/', {exact: true}).waitFor();
            await card.getByText('Erős láda áruk szállítására.').waitFor();
            assert.equal(await card.locator('.dw-explanation-hu [lang="hu"]').innerText(), 'láda, rekesz', 'the Hungarian words show under the word');
            await card.getByText('To pack goods into boxes so they can be stored, shipped or handled safely.').waitFor();
            assert.equal(await card.getByRole('listitem').count(), 2);
            await card.getByText('Fixture illustration').waitFor();
            const picture = card.getByRole('img', {name: 'Illustration of crate'});
            assert.match(await picture.getAttribute('src'), /^data:image\/png;base64,/);
            await page.waitForFunction(() => document.querySelector('.dw-explanation img')?.naturalWidth > 0);
            const art = await picture.boundingBox();
            const copy = await card.locator('.dw-explanation-copy').boundingBox();
            assert(art.y + art.height <= copy.y, 'the picture sits above the word');
            assert(art.width >= 240, 'the picture is shown large, not ' + art.width + ' px wide');
            if (capture) await page.screenshot({path: require('node:path').join(capture, `explanation-${profile.viewport?.width || 'default'}.png`)});
        } else {
            assert.equal(await card.locator('figure').count(), 0);
            if (word === 'worth') await card.getByText('Valaminek az értéke vagy jelentősége.').waitFor();
            else assert.doesNotMatch(await card.innerText(), /special/i);
        }
        assert(await card.evaluate(node => getComputedStyle(node).animationName === 'none' && node.getAnimations().length === 0));
        assert(await card.evaluate(node => [node, node.closest('.daily-wordle'), node.closest('main'), document.documentElement]
            .every(element => element.scrollWidth <= element.clientWidth)));
        assert(await card.evaluate(node => [node, node.closest('.daily-wordle')]
            .every(element => element.scrollHeight <= element.clientHeight)));
        assert(await popup.evaluate(node => node.contains(document.activeElement)), 'the popup holds the focus');
        await page.keyboard.press('Escape');
        await popup.waitFor({state: 'hidden'});
        await page.waitForFunction(() => document.activeElement?.id === 'dw-menu-open');
        await page.keyboard.press('Enter');
        await panel.locator('#dw-explanation-open').waitFor();
        await panel.locator('#dw-explanation-open').press('Enter');
        await popup.waitFor();
        assert(await page.evaluate(() => document.activeElement !== document.body));
    } finally { await browser.close(); }
}

async function wordleExplanations() {
    const desktop = {viewport: {width: 1280, height: 900}};
    for (const [scenario, word] of [['picture', 'crate'], ['abstract', 'worth'], ['pending', 'crate'],
        ['forbidden', 'crate'], ['special', 'lunda']]) {
        await wordleExplanation(chromium, desktop, scenario, word, {effectsOff: scenario === 'abstract'});
    }
    await wordleExplanation(chromium, devices['Pixel 7'], 'picture', 'crate');
    await wordleExplanation(webkit, devices['iPhone 14'], 'picture', 'crate');
    await wordleExplanation(webkit, {...devices['Desktop Safari'], viewport: {width: 850, height: 900}}, 'picture', 'crate');
    console.log('Wordle explanations passed on desktop, tablet and phone profiles');
}

async function boardFit() {
    if (capture) require('node:fs').mkdirSync(capture, {recursive: true});
    const profiles = [
        ['pixel7-412x915', chromium, {...devices['Pixel 7'], viewport: {width: 412, height: 915}}],
        ['iphone-390x844', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 844}}],
        ['iphone-se-375x667', webkit, {...devices['iPhone 13'], viewport: {width: 375, height: 667}}],
        ['desktop-1280x800', chromium, {viewport: {width: 1280, height: 800}}]
    ];
    for (const [name, engine, options] of profiles) {
        const browser = await engine.launch();
        try {
            const page = await fixturePage(browser, {...options, colorScheme: 'light', reducedMotion: 'reduce'});
            await page.request.post(origin + '/fixture/wordle-reset/86400');
            await page.request.post(origin + '/fixture/wordle-member/-1/false');
            const panel = await openWordle(page);
            await page.waitForTimeout(300);
            const m = await page.evaluate(() => {
                const rect = selector => document.querySelector(selector).getBoundingClientRect();
                const area = document.querySelector('.dw-play-area');
                const wordle = document.querySelector('.daily-wordle');
                const rows = document.querySelectorAll('.dw-row');
                const tile = rect('.dw-tile');
                return {
                    row6Bottom: rows[5].getBoundingClientRect().bottom, keyboardTop: rect('.dw-keyboard').top,
                    keyboardBottom: rect('.dw-keyboard').bottom, innerHeight,
                    docScroll: document.documentElement.scrollHeight - document.documentElement.clientHeight,
                    areaScroll: area.scrollHeight - area.clientHeight,
                    overflowX: wordle.scrollWidth - wordle.clientWidth, docOverflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                    tile: Math.round(tile.width * 10) / 10, tileSquare: Math.abs(tile.width - tile.height) < 0.6,
                    keyHeight: rect('.dw-key').height, boardTop: rect('.dw-board').top
                };
            });
            console.log(name, JSON.stringify(m));
            assert(m.row6Bottom <= m.keyboardTop, `${name} row 6 bottom ${m.row6Bottom} is below keyboard top ${m.keyboardTop}`);
            assert(m.docScroll <= 0, `${name} document scrolls by ${m.docScroll}px`);
            assert(m.areaScroll <= 0, `${name} play area scrolls by ${m.areaScroll}px`);
            assert(m.overflowX <= 0 && m.docOverflowX <= 0, `${name} has horizontal overflow`);
            assert(m.tileSquare && m.tile >= 36, `${name} tile ${m.tile}px`);
            assert(m.keyboardBottom <= m.innerHeight, `${name} keyboard is cut off`);
            if (capture) await page.screenshot({path: path.join(capture, name + '.png')});
        } finally { await browser.close(); }
    }
    console.log('Wordle six rows fit above the keyboard without scrolling on four viewports');
}

// One profile or one part on its own: node tests/daily_wordle.cjs mac-webkit | explanation | fit | rest
const part = process.argv[2];
runWithFixture(async () => {
    if (process.env.WORDLE_ONLY === 'fit' || part === 'fit') { await boardFit(); return; }
    if (process.env.WORDLE_ONLY === 'explanation' || part === 'explanation') { await wordleExplanations(); await recapOnce(); return; }
    for (const [name, engine, profile] of [
        ['windows-chromium', chromium, {viewport: {width: 1280, height: 900}}],
        ['mac-webkit', webkit, {...devices['Desktop Safari'], viewport: {width: 850, height: 900}}],
        ['android-chromium', chromium, {...devices['Pixel 7'], viewport: {width: 390, height: 844}}],
        ['iphone-webkit', webkit, {...devices['iPhone 13'], viewport: {width: 320, height: 750}}]
    ].filter(([name]) => !part || name === part)) {
        if (process.env.WORDLE_ONLY !== 'grades') await dailyPlay(name, engine, profile);
        await ordinaryWinReview(name, engine, profile);
    }
    if (process.env.WORDLE_ONLY === 'grades' || part && part !== 'rest') return;
    if (!part) {
        await wordleExplanations();
        await boardFit();
        await recapOnce();
    }
    await rollover();
    await localScoring();
    await privateFamilyProgress();
    await privacySettings();
    await resultsPopup('wordle-lucky', 'no-preference');
    await resultsPopup('wordle-unlucky', 'reduce');
}).catch(error => { console.error(error); process.exitCode = 1; });

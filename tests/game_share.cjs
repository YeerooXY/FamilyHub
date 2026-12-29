// Shared free-play puzzles on the four default browser profiles. Sharing copies a server link (the fixture stands in for the
// computer's clipboard); a link that comes in opens its game from another screen and starts the puzzle, or waits while
// today's puzzle is half done and takes the result's button once today's is finished. Wordle plays a shared word before
// today's and then leads back to today's word. Set GAMESHARE_PROFILES (comma separated) to run some profiles and
// GAMESHARE_CAPTURE to keep screenshots.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.GAMESHARE_CAPTURE;
const only = (process.argv[2] ?? process.env.GAMESHARE_PROFILES)?.split(',');

const profiles = [
    ['windows-chromium', chromium, {viewport: {width: 1280, height: 800}}, 'no-preference'],
    ['mac-webkit', webkit, {viewport: {width: 1280, height: 800}, deviceScaleFactor: 2}, 'reduce'],
    ['android-chromium', chromium, devices['Pixel 7'], 'no-preference'],
    ['iphone-webkit', webkit, devices['iPhone 13'], 'reduce'],
];

// The same scrambling as SharedGames.cs, so the test can send a link as another profile and read the one it copied.
const mask = Buffer.from('FamilyHub shared puzzle');
const scramble = bytes => Buffer.from(bytes.map((byte, i) => byte ^ mask[i % mask.length]));
const code = (puzzle, from) => scramble(Buffer.from(puzzle + '~' + from)).toString('base64url');
const read = link => scramble(Buffer.from(link.split('/').pop(), 'base64url')).toString();
const link = (game, puzzle, from = 'june') => `https://music.fixture.test/api/play/${game}/${code(puzzle, from)}`;

async function check(name, engine, options, reducedMotion) {
    const browser = await engine.launch();
    let page;
    try {
        page = await fixturePage(browser, {...options, colorScheme: 'dark', reducedMotion});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const shot = async label => { if (capture) await page.screenshot({path: path.join(capture, `${name}-${label}.png`), scale: 'css', animations: 'disabled'}); };
        const noSideScroll = async label => assert.ok(await page.evaluate(() =>
            document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${name}: ${label} scrolls sideways`);
        const focused = () => page.evaluate(() => {
            const node = document.activeElement;
            return node === document.body || !node ? 'body' : node.id || node.className || node.tagName;
        });
        const receive = async url => assert.equal(await (await page.request.post(origin + '/fixture/game-link?url=' + encodeURIComponent(url))).json(), true);
        await page.waitForTimeout(1000);
        await page.request.post(origin + '/fixture/startup/default');
        for (const prefix of ['sudoku-', 'shapes-', 'topple-', 'wordfamilies-', 'shared-', 'wordle-new-only'])
            await page.request.post(origin + '/fixture/preferences/forget/' + prefix);
        await page.request.post(origin + '/fixture/word-families/time?utc=' + encodeURIComponent('2026-12-24T11:00:00Z'));
        await page.request.post(origin + '/fixture/wordle-reset/86400');
        await page.request.post(origin + '/fixture/wordle-member/-1/false');
        await page.request.post(origin + '/fixture/game-inbox/reset');
        await page.goto(origin);
        await page.evaluate(() => localStorage.clear());
        await page.getByRole('button', {name: /^Games\b/}).click();

        // Sudoku: today's puzzle has no share button. A move makes it half done, so a link that comes in waits.
        await page.getByRole('button', {name: /^Sudoku\b/}).click();
        const sudoku = page.locator('.sudoku');
        const board = page.getByRole('grid', {name: 'Sudoku grid'});
        await board.waitFor();
        // The previous profile's page may save its random board after the reset; go back to today's puzzle.
        if (!/Today's puzzle/.test(await sudoku.locator('.sd-chip').first().textContent())) {
            await page.getByRole('button', {name: 'New puzzle', exact: true}).click();
            await page.getByRole('dialog').locator('.pc-row').first().click();
            await sudoku.locator('.sd-chip', {hasText: "Today's puzzle"}).waitFor();
        }

        assert.equal(await sudoku.locator('.gm-share').count(), 0, name + ': no share button on the daily');
        const empty = await board.locator('.sd-cell:not(.sd-given)').first();
        await empty.click();
        await page.locator('.sd-digits').getByRole('button', {name: /^1,/}).click();
        // The link arrives through the host at once; wait until the move is on the board, so today's is half done.
        await board.locator('.sd-cell.sd-entered').first().waitFor();
        await page.waitForTimeout(300);
        await receive(link('sudoku', 'easy.' + 'ab'.repeat(16)));
        await sudoku.locator('.gm-next').getByText("June's puzzle is next").waitFor();
        await sudoku.locator('.sd-status').getByText("June sent you a puzzle. It opens when you finish today's.").waitFor();
        assert.match(await sudoku.locator('.sd-chip').first().textContent(), /Today's puzzle/, name + ': the daily stays');
        await noSideScroll('queued chip');
        await shot('1-sudoku-queued');

        // A new random board shows Share. Share opens two choices: Send to the family puts the board in everyone else's
        // inbox; Share a link copies the link, the button shows a tick and focus stays on the choice.
        await page.getByRole('button', {name: 'New puzzle', exact: true}).click();
        await page.getByRole('dialog').getByRole('group', {name: 'Free play'}).getByRole('button', {name: /^Easy\b/}).click();
        const share = sudoku.getByRole('button', {name: 'Share this puzzle'});
        await share.waitFor();
        const shareBox = await share.boundingBox(), chipBox = await sudoku.locator('.sd-chip').first().boundingBox();
        assert.ok(shareBox.height >= 44 && Math.abs(shareBox.y + shareBox.height / 2 - chipBox.y - chipBox.height / 2) <= 1,
            `${name}: Share ${shareBox.height}px at ${shareBox.y}, chips ${chipBox.height}px at ${chipBox.y}`);
        await share.click();
        const shareDialog = sudoku.getByRole('dialog', {name: 'Share this puzzle'});
        const status = shareDialog.locator('.gm-inbox-status');
        await shareDialog.getByRole('button', {name: 'Send to the family'}).click();
        await status.getByText('Puzzle sent to the family.').waitFor();
        const sent = await (await page.request.get(origin + '/fixture/game-inbox/sent')).json();
        assert.ok(sent.length === 1 && /^sudoku easy\.[0-9a-f]{32}$/.test(sent[0]), name + ': sent ' + JSON.stringify(sent));
        assert.ok(await shareDialog.getByRole('button', {name: 'Send to the family'}).evaluate(node => node === document.activeElement),
            name + ': focus stays on Send to the family, not ' + await focused());
        await noSideScroll('Sudoku share dialog');
        await shot('2-sudoku-share-dialog');
        const linkChoice = shareDialog.getByRole('button', {name: 'Share a link'});
        await linkChoice.click();
        await sudoku.locator('.gm-share.gm-copied').waitFor(); // a tick on the icon
        const copied = await (await page.request.get(origin + '/fixture/clipboard')).text();
        assert.match(copied, /^Try this Sudoku puzzle: https:\/\/music\.fixture\.test\/api\/play\/sudoku\/[A-Za-z0-9_-]+$/, name + ': ' + copied);
        assert.match(read(copied), /^easy\.[0-9a-f]{32}~fixture$/, name + ': the link holds the board and the sender');
        assert.ok(await linkChoice.evaluate(node => node === document.activeElement), name + ': focus stays on Share a link, not ' + await focused());
        assert.equal(await status.textContent(), 'Link copied. Paste it into a message to send it.');
        await shot('2-sudoku-copied');
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('dialog[open]'));
        await page.waitForFunction(() => document.activeElement?.classList.contains('gm-share'));

        // Shapes from another screen: the link opens Shapes and starts June's board, since today's is untouched.
        await receive(link('shapes', 'medium.0123456789abcdef'));
        const shapes = page.locator('.shapes');
        await shapes.locator('.sd-chip', {hasText: "June's puzzle"}).first().waitFor();
        assert.match(await shapes.locator('.sd-chip').nth(1).textContent(), /Medium/);
        await shapes.getByRole('button', {name: 'Share this puzzle'}).waitFor();
        await page.waitForFunction(() => document.activeElement && document.activeElement !== document.body);
        await noSideScroll('Shapes shared');
        await shot('3-shapes-shared');

        // The family inbox: a board June sent shows in Shapes' New puzzle dialog and opens in one tap, focus on the pieces.
        await page.request.post(origin + `/fixture/game-inbox/shapes?puzzle=hard.8eea242361d448a1&from=june&name=June`);
        const newPuzzle = async () => {
            await shapes.getByRole('button', {name: 'New puzzle', exact: true}).click();
            const dialog = shapes.getByRole('dialog', {name: 'New puzzle'});
            await dialog.getByRole('button', {name: 'Paste a puzzle link'}).waitFor();
            return dialog;
        };
        let dialog = await newPuzzle();
        const sentRow = dialog.getByRole('button', {name: 'June sent you a Shapes puzzle'});
        await sentRow.waitFor();
        await noSideScroll('Shapes inbox');
        await shot('3b-shapes-inbox');
        await sentRow.click();
        await page.waitForFunction(() => !document.querySelector('dialog[open]'));
        await shapes.locator('.sd-chip', {hasText: "June's puzzle"}).first().waitFor();
        assert.match(await shapes.locator('.sd-chip').nth(1).textContent(), /Hard/);
        await page.waitForFunction(() => document.activeElement?.classList.contains('sh-piece'));
        dialog = await newPuzzle();
        assert.equal(await dialog.getByRole('button', {name: 'June sent you a Shapes puzzle'}).count(), 0, name + ': an opened puzzle leaves the inbox');

        // Paste a puzzle link: anything else asks for a link; a Topple link opens Topple at June's board.
        await page.request.post(origin + '/fixture/clipboard?text=' + encodeURIComponent('hello'));
        await dialog.getByRole('button', {name: 'Paste a puzzle link'}).click();
        await dialog.locator('.gm-inbox-status').getByText('Copy a FamilyHub puzzle link first.').waitFor();
        await page.request.post(origin + '/fixture/clipboard?text=' + encodeURIComponent('Try this Topple puzzle: ' + link('topple', 'easy.0123456789abcdef')));
        await dialog.getByRole('button', {name: 'Paste a puzzle link'}).click();
        const topple = page.locator('.topple');
        await topple.locator('.sd-chip', {hasText: "June's puzzle"}).first().waitFor();
        assert.match(await topple.locator('.sd-chip').nth(1).textContent(), /Easy/);

        // Topple: its own link holds the board that came in.
        await topple.getByRole('button', {name: 'Share this puzzle'}).click();
        await topple.getByRole('dialog', {name: 'Share this puzzle'}).getByRole('button', {name: 'Share a link'}).click();
        await topple.getByText('Copied', {exact: true}).waitFor();
        assert.equal(read(await (await page.request.get(origin + '/fixture/clipboard')).text()), 'easy.0123456789abcdef~fixture', name + ': the Topple link');
        await page.waitForFunction(() => document.activeElement && document.activeElement !== document.body);
        await noSideScroll('Topple shared');

        // Word Families: one wrong guess makes today's half done; the link waits, then takes the result's button.
        const openGame = async tile => {
            await page.goto(origin);
            await page.getByRole('button', {name: /^Games\b/}).click();
            await page.getByRole('button', {name: tile}).click();
        };
        // Each profile gets its own day: the fixture keeps one family's daily results for every profile.
        const day = 26 + profiles.findIndex(profile => profile[0] === name);
        assert.ok((await page.request.post(origin + `/fixture/word-families/time?utc=2026-12-${day}T11:00:00Z`)).ok());
        await openGame(/^Word Families\b/);
        const families = page.locator('.word-families');
        await page.waitForFunction(() => document.querySelectorAll('.wf-tile').length === 16);
        if (!/Today's puzzle/.test(await families.locator('.sd-chip').first().textContent())) {
            await families.getByRole('button', {name: 'New puzzle', exact: true}).click();
            await page.getByRole('dialog').getByRole('button', {name: /Today's puzzle/}).click();
            await families.locator('.sd-chip', {hasText: "Today's puzzle"}).waitFor();
            await page.waitForFunction(() => document.querySelectorAll('.wf-tile').length === 16);
        }
        const groups = await (await page.request.get(origin + '/fixture/word-families/today')).json();
        const word = w => families.getByRole('button', {name: w, exact: true});
        const pick = async words => {
            for (const w of words) await word(w).click();
            await page.waitForFunction(count => document.querySelectorAll('.wf-tile[aria-pressed="true"]').length === count, words.length);
        };
        const checkButton = families.getByRole('button', {name: 'Check', exact: true});
        await pick(groups.map(group => group.words[0]));
        await checkButton.click();
        await families.locator('.sd-status').getByText('These four are not a group.').waitFor();
        await families.getByRole('button', {name: 'Clear', exact: true}).click();
        await page.waitForFunction(() => !document.querySelector('.wf-tile[aria-pressed="true"]'));
        await receive(link('word-families', 'fedcba9876543210'));
        await families.locator('.gm-next').getByText("June's puzzle is next").waitFor();
        await noSideScroll('Word Families queued');
        await shot('4-families-queued');
        for (const group of groups) {
            await pick(group.words);
            await checkButton.click();
            await families.getByRole('group', {name: new RegExp(': ' + group.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.')}).waitFor();
        }
        const offer = families.getByRole('button', {name: "Play June's puzzle"});
        await offer.waitFor();
        assert.equal(await families.locator('#wf-again').count(), 0, name + ': the shared puzzle takes the button');
        await noSideScroll('Word Families offer');
        await shot('5-families-offer');
        await offer.click();
        await families.locator('.sd-chip', {hasText: "June's puzzle"}).first().waitFor();
        await page.waitForFunction(() => document.querySelectorAll('.wf-tile').length === 16);
        await page.waitForFunction(() => document.activeElement?.classList.contains('wf-tile'));
        assert.equal(await families.locator('.gm-next').count(), 0);
        await families.getByRole('button', {name: 'Share this puzzle'}).waitFor();
        await shot('6-families-shared');

        // Wordle before today's word: the shared word plays at once, then leads back to today's word.
        await openGame(/^Daily Wordle\b/);
        const wordle = page.locator('.daily-wordle');
        await page.getByRole('button', {name: 'Submit guess', exact: true}).waitFor();
        await page.waitForFunction(() => document.querySelector('.daily-wordle')?.dataset.playing === 'true');
        const keyboardTop = async () => {
            await page.waitForFunction(() => !document.querySelector('.dw-board-leaving, .dw-board-new'));
            return (await wordle.locator('.dw-keyboard').boundingBox()).y;
        };
        const before = await keyboardTop();
        await receive(link('wordle', 'slate'));
        await page.waitForFunction(() => document.querySelector('.dw-message')?.textContent.includes("June's puzzle. "));
        assert.equal(await wordle.locator('.dw-freeplay :visible').count(), 0, name + ': nothing under the board');
        assert.ok(Math.abs(await keyboardTop() - before) <= 1.5, name + ': the keyboard stays put');
        await noSideScroll('Wordle shared');
        await shot('7-wordle-shared');
        // Share and New puzzle are in the menu, so nothing stands under the board (owner, 29 Dec 2026).
        const menu = wordle.getByRole('dialog', {name: 'Menu'});
        for (const [row, title] of [['#gm-share-wordle', 'Share this puzzle'], ['#dw-new-open', 'New puzzle']]) {
            await wordle.locator('#dw-menu-open').click();
            await menu.waitFor();
            assert.ok(await menu.locator('.dw-menu-item').evaluateAll(items => items.every(item => item.offsetHeight >= 44 && item.scrollWidth <= item.clientWidth)), name + ': the menu fits');
            await shot('7b-wordle-menu');
            await menu.locator(row).focus();
            await page.keyboard.press('Enter');
            const opened = wordle.getByRole('dialog', {name: title});
            await opened.waitFor();
            assert.equal(await menu.isVisible(), false, name + ': the menu closed');
            assert.ok(await opened.evaluate(node => node.contains(document.activeElement)), name + ': focus is in ' + title);
            await shot('7c' + row.slice(1) + '-window');
            await page.keyboard.press('Escape');
            await page.waitForFunction(() => document.activeElement?.id === 'dw-menu-open');
        }
        await wordle.focus();
        await page.keyboard.type('slate');
        await page.keyboard.press('Enter');
        // The word page opens with the free-play stats and one button that goes on: here back to today's unfinished word.
        const wordPage = page.getByRole('dialog', {name: 'About the word'});
        const wordNext = wordPage.locator('#dw-word-next');
        await wordNext.waitFor({timeout: 20000});
        await wordPage.getByRole('heading', {name: 'Free play stats'}).waitFor();
        assert.equal(await wordNext.textContent(), "Back to today's word");
        const nextBox = await wordNext.boundingBox();
        assert.ok(nextBox.y + nextBox.height <= page.viewportSize().height + 0.5, name + ': the next button is on screen');
        assert.deepEqual(await wordle.locator('.dw-row').first().locator('.dw-tile').evaluateAll(tiles =>
            [...new Set(tiles.map(tile => getComputedStyle(tile).boxShadow))].filter(shadow => shadow !== 'none' && !/0px 0px 0px 0px/.test(shadow))), [],
            name + ': no lasting glow around the winning row');
        await shot('8-wordle-word-page');
        await page.keyboard.press('Escape');
        const back = wordle.getByRole('button', {name: "Back to today's word"});
        await back.waitFor();
        assert.ok(Math.abs(await keyboardTop() - before) <= 1.5, name + ': the keyboard stays put after the word');
        await shot('9-wordle-back');
        await back.click();
        await page.waitForFunction(() => document.querySelector('.daily-wordle')?.dataset.playing === 'true');
        await page.waitForFunction(() => document.activeElement && document.activeElement !== document.body);
        assert.equal(await wordle.locator('.dw-row').first().textContent().then(text => text.trim()), '', name + ': today is untouched');

        // A guess makes today's word half done: the next shared word waits and takes the free-play button afterwards.
        await wordle.focus();
        await page.keyboard.type('slate');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.querySelectorAll('.dw-row')[0]?.textContent.trim().length === 5 && !document.querySelector('.dw-row .dw-filled'));
        await receive(link('wordle', 'spore'));
        await wordle.locator('.dw-toast', {hasText: "June's puzzle is next"}).waitFor();
        assert.equal(await wordle.locator('.dw-freeplay :visible').count(), 0, name + ': the waiting puzzle leaves nothing under the board');
        await shot('10-wordle-queued');
        await wordle.focus();
        await page.keyboard.type('crate');
        await page.keyboard.press('Enter');
        const play = wordle.locator('.dw-freeplay').getByRole('button', {name: "Play June's puzzle"});
        await play.waitFor({timeout: 20000});
        await page.waitForFunction(() => !document.querySelector('dialog[open]'), null, {timeout: 20000}).catch(() => page.keyboard.press('Escape'));
        await page.waitForFunction(() => !document.querySelector('dialog[open]'));
        await play.click();
        await page.waitForFunction(() => document.querySelector('.dw-message')?.textContent.includes("June's puzzle. "));
        assert.equal(await wordle.locator('.dw-freeplay :visible').count(), 0, name + ': nothing under the board');
        assert.ok(Math.abs(await keyboardTop() - before) <= 1.5, name + ': the keyboard stays put for the queued word');
        await noSideScroll('Wordle queued word');

        // With today's word done, New words only asks the server for answers nobody in the family has guessed, and the
        // word page's button starts the next word in one press with the same choice.
        await wordle.focus();
        await page.keyboard.type('spore');
        await page.keyboard.press('Enter');
        await wordNext.waitFor({timeout: 20000});
        assert.equal(await wordNext.textContent(), 'Next word');
        await shot('11-wordle-next-word');
        await page.keyboard.press('Escape');
        const newOnly = wordle.locator('#dw-new-only');
        await newOnly.waitFor();
        assert.equal(await newOnly.getAttribute('aria-pressed'), 'false');
        await newOnly.click();
        await page.waitForFunction(() => document.querySelector('#dw-new-only')?.getAttribute('aria-pressed') === 'true');
        await wordle.locator('.dw-toast', {hasText: "Only words the family hasn't guessed"}).waitFor();
        assert.ok(await newOnly.evaluate(node => node === document.activeElement), name + ': focus stays on the toggle');
        await shot('12-wordle-new-only');
        // Extra hard sits beside it with its name, keeps the focus, and goes to the server together with New words only.
        const extraHard = wordle.locator('#dw-extra-hard');
        await extraHard.click();
        await page.waitForFunction(() => document.querySelector('#dw-extra-hard')?.getAttribute('aria-pressed') === 'true');
        await wordle.locator('.dw-toast', {hasText: 'Rare words can be the answer too'}).waitFor();
        assert.ok(await extraHard.evaluate(node => node === document.activeElement), name + ': focus stays on Extra hard');
        const row = await wordle.locator('.dw-freeplay').evaluate(node => [...node.querySelectorAll('button')].filter(button => button.getClientRects().length).map(button => { const box = button.getBoundingClientRect(); return [box.left, box.right, button.scrollWidth - button.clientWidth, box.height]; }));
        assert.equal(row.length, 3, name);
        row.forEach(([left, right, cut], index) => { assert.ok(cut <= 0, `${name}: a name in the free play row is cut`); if (index) assert.ok(left >= row[index - 1][1], name + ': free play buttons touch'); });
        await noSideScroll('Wordle free play row');
        await shot('12b-wordle-extra-hard');
        if (page.viewportSize().width < 500) {
            // The Hungarian names are longer; they fit the smallest phone.
            const usual = page.viewportSize();
            await page.setViewportSize({width: 360, height: 640});
            const cut = await wordle.locator('.dw-freeplay').evaluate(node => {
                const play = node.querySelector('#dw-practice-open'), hard = node.querySelector('#dw-extra-hard span'), was = [play.textContent, hard.textContent];
                play.textContent = 'Véletlen szó játszása'; hard.textContent = 'Extra nehéz';
                const box = play.getBoundingClientRect(), range = document.createRange();
                range.selectNodeContents(play);
                const text = range.getBoundingClientRect(), result = [text.width <= box.width - 4 && text.height <= box.height, node.getBoundingClientRect().right <= innerWidth, Math.round(text.width), Math.round(box.width), Math.round(text.height)];
                window.freePlayNames = was;
                return result;
            });
            await shot('12c-wordle-extra-hard-hungarian');
            await wordle.locator('.dw-freeplay').evaluate(node => { [node.querySelector('#dw-practice-open').textContent, node.querySelector('#dw-extra-hard span').textContent] = window.freePlayNames; });
            await page.setViewportSize(usual);
            assert.ok(cut[0] && cut[1], `${name}: Hungarian free play names ${cut}`);
        }
        await wordle.getByRole('button', {name: 'Play a random word'}).click();
        await page.waitForFunction(() => document.querySelector('.daily-wordle')?.dataset.playing === 'true');
        assert.equal(await wordle.locator('.dw-freeplay :visible').count(), 0, name + ': nothing under the board');
        assert.ok(Math.abs(await keyboardTop() - before) <= 1.5, name + ': the keyboard stays put with nothing under the board');
        await shot('13-wordle-random');
        assert.equal(await (await page.request.get(origin + '/fixture/wordle-random-query')).text(), '?new=1&hard=1');
        await page.waitForFunction(() => !document.querySelector('dialog[open]'));
        await wordle.focus();
        await page.keyboard.type('crate');
        await page.keyboard.press('Enter');
        await wordNext.waitFor({timeout: 20000});
        await wordNext.click();
        await page.waitForFunction(() => !document.querySelector('dialog[open]'));
        await page.waitForFunction(() => document.querySelectorAll('.dw-row')[0]?.textContent.trim() === '');
        await page.waitForFunction(() => document.activeElement && document.activeElement !== document.body);
        await noSideScroll('Wordle next word');
        assert.deepEqual(errors, []);
        console.log(`${name}: ok`);
    } catch (error) {
        if (capture && page) await page.screenshot({path: path.join(capture, `${name}-failed.png`), scale: 'css'}).catch(() => {});
        throw error;
    } finally {
        await browser.close();
    }
}

runWithFixture(async () => {
    for (const profile of profiles) if (!only || only.includes(profile[0])) await check(...profile);
});

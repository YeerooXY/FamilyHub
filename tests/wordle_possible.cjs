// The words that were still possible (26 Dec 2026), with the owner's game: STAMP left 154 words then, 192 since every Wordle word counts, TRACK one, then REACT. A few words stand
// under the badge's meaning, more open in a window, and thousands go by letter. One profile: node tests/wordle_possible.cjs phone.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const hu = process.env.FAMILYHUB_LANGUAGE === 'hu', capture = process.env.WORDLE_CAPTURE, part = process.argv[2];
const hungarian = JSON.parse(fs.readFileSync(path.join(root, 'clients/FamilyHub.App/wwwroot/strings.hu.json'), 'utf8'));
const t = (text, ...values) => {
    assert(!hu || hungarian[text], 'no Hungarian text for: ' + text);
    return (hu ? hungarian[text] : text).replace(/\{(\d)[^}]*\}/g, (_, i) => values[i]);
};
if (capture) fs.mkdirSync(capture, {recursive: true});
const profiles = [
    ['windows', chromium, {viewport: {width: 1280, height: 720}, colorScheme: 'dark'}],
    ['wide', chromium, {viewport: {width: 2000, height: 1200}, colorScheme: 'light'}],
    ['mac', webkit, {...devices['Desktop Safari'], colorScheme: 'light'}],
    ['phone', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 640}, colorScheme: 'dark'}],
    ['iphone', webkit, {...devices['iPhone 13'], colorScheme: 'light'}],
    ['iphone-side', webkit, {...devices['iPhone 13 landscape'], colorScheme: 'dark'}],
];

async function check(name, engine, options) {
    const browser = await engine.launch(), touch = !!options.hasTouch;
    const page = await fixturePage(browser, {...options, reducedMotion: 'reduce'}), errors = [];
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => errors.push(error.message));
    const press = target => touch ? target.tap() : target.click();
    const shot = async what => { if (capture) await page.screenshot({path: path.join(capture, `${name}${hu ? '-hu' : ''}-${what}.png`)}); };
    const panel = page.locator('.daily-wordle'), list = panel.locator('dialog[open] .dw-inspect');
    const play = async (scenario, words) => {
        await page.request.post(origin + '/fixture/startup/' + scenario);
        await page.request.post(origin + '/fixture/wordle-reset/86400');
        await page.goto(origin);
        await page.getByRole('button', {name: new RegExp('^' + t('Games') + '\\b')}).first().click();
        await page.getByRole('button', {name: new RegExp('^' + t('Daily Wordle'))}).first().click();
        await page.locator('.startup-screen').waitFor({state: 'detached', timeout: 15000});
        await page.waitForFunction(() => document.querySelector('.daily-wordle')?.dataset.playing === 'true' && document.querySelector('.daily-wordle').dataset.theme);
        for (const [row, word] of words.entries()) {
            for (const letter of word) await press(panel.locator('button.dw-key', {hasText: new RegExp('^' + letter + '$', 'i')}));
            await press(panel.locator('button.dw-enter'));
            await panel.locator('.dw-row').nth(row).locator('.dw-reveal').first().waitFor();
        }
        await list.waitFor({timeout: 15000});
    };
    const badge = row => list.locator('.dw-grade').nth(row - 1);
    const words = place => place.locator('.dw-words-list li').allTextContents();
    const fits = async (what, dialog) => {
        const size = await dialog.evaluate(node => { const box = node.getBoundingClientRect(); return {left: box.left, right: box.right, top: box.top, bottom: box.bottom, wide: node.scrollWidth - node.clientWidth,
            page: document.documentElement.scrollWidth - document.documentElement.clientWidth, cut: [...node.querySelectorAll('.dw-words-list li')].slice(0, 300).filter(item => item.scrollWidth > item.clientWidth + 1).length}; });
        const {width, height} = page.viewportSize();
        assert(size.left >= 0 && size.right <= width && size.top >= 0 && size.bottom <= height && size.wide <= 0 && size.page <= 0 && !size.cut, `${name}: ${what} ${JSON.stringify(size)}`);
    };
    const focused = target => target.evaluate(node => node === document.activeElement);
    try {
        await play('wordle-badges-react', ['stamp', 'track', 'react']);
        const possible = list.locator('.dw-possible'), window = panel.locator('dialog[open].dw-possible-dialog');
        await press(badge(3));
        await list.locator('.dw-grade-detail').waitFor();
        assert.equal(await possible.count(), 0, name + ': one possible word before the answer needs no list');
        await press(badge(2));
        await list.getByText(t('Many words were still possible, and this guess ruled out almost all of them.')).waitFor();
        assert.deepEqual(await words(possible), ['REACT'], name + ': the word TRACK left');
        await shot('one');
        await press(badge(1));
        const open = possible.getByRole('button', {name: t('Show {0:N0} words', 192), exact: true});
        await open.waitFor();
        await press(open);
        await window.getByRole('heading', {level: 2, name: t('{0:N0} words left after {1}', 192, 'STAMP')}).waitFor();
        const all = await words(window);
        assert.equal(all.length, 192);
        assert.equal(new Set(all).size, 192);
        assert.deepEqual(await window.locator('li.is-answer').allTextContents(), ['REACT']);
        assert.equal(await window.locator('.dw-words-letters').count(), 0, name + ': 192 words need no letters');
        const gold = await window.locator('.dw-words-list').last().locator('li:not(.is-answer)').evaluateAll(nodes => nodes.every(node => node.classList.contains('is-rare')));
        assert(gold && await window.locator('.dw-words-list').first().locator('.is-rare').count() === 0, name + ': only the rare words are gold');
        await fits('192 words', window);
        const seen = () => window.evaluate(node => { const box = node.getBoundingClientRect(), head = node.querySelector('h2').getBoundingClientRect(), shut = node.querySelector('.dw-icon').getBoundingClientRect();
            return head.top >= box.top && shut.top >= box.top && shut.bottom <= box.bottom; });
        assert(await seen(), name + ': the title and the close button are in sight');
        await window.evaluate(node => node.scrollTo(0, node.scrollHeight));
        assert(await seen(), name + ': they stay in sight at the end of the list');
        await window.evaluate(node => node.scrollTo(0, 0));
        await shot('many');
        await page.keyboard.press('Escape');
        await window.waitFor({state: 'hidden'});
        assert(await list.isVisible(), name + ': only the words close');
        await page.waitForFunction(() => document.activeElement?.id === 'dw-inspect-possible-open');
        if (!touch) {
            await page.keyboard.press('Enter');
            await window.waitFor();
            await press(window.getByRole('button', {name: t('Close the words')}));
            await window.waitFor({state: 'hidden'});
            assert(await focused(open), name + ': focus returns to the button');
        }

        // The answer picked out of thousands: the window opens at its letter and stays quick on a slow phone.
        await play('wordle-badges-crane', ['mummy', 'crane']);
        await press(badge(2));
        const lots = possible.getByRole('button');
        await lots.waitFor();
        const count = Number((await lots.innerText()).replace(/\D/g, ''));
        assert(count > 4000, name + ': ' + count + ' words');
        const slow = engine === chromium && touch ? await page.context().newCDPSession(page) : null;
        if (slow) await slow.send('Emulation.setCPUThrottlingRate', {rate: 6});
        const started = Date.now();
        await press(lots);
        await window.locator('li.is-answer').waitFor();
        const took = Date.now() - started;
        assert(took < 1500, `${name}: ${took} ms to open`);
        const letter = key => window.locator('.dw-words-letters button', {hasText: new RegExp('^' + key)});
        assert.equal(await letter('C').getAttribute('aria-pressed'), 'true');
        assert((await words(window)).every(word => word.startsWith('C')));
        await window.getByRole('heading', {name: t('{0:N0} words were possible', (count).toLocaleString(hu ? 'hu' : 'en')).replace(/\s/g, ' ')}).waitFor().catch(async () => {
            assert.equal(Number((await window.locator('h2').innerText()).replace(/\D/g, '')), count); });
        await fits('thousands of words', window);
        const next = Date.now();
        await press(letter('S'));
        await window.locator('li', {hasText: /^S/}).first().waitFor();
        const change = Date.now() - next;
        const under = await words(window);
        assert(under.every(word => word.startsWith('S')));
        assert.equal(under.length, Number((await letter('S').locator('small').innerText()).replace(/\D/g, '')));
        assert(await focused(letter('S')) || engine === webkit, name + ': the letter keeps the focus');
        assert(change < 1500, `${name}: ${change} ms to change the letter`);
        if (slow) await slow.send('Emulation.setCPUThrottlingRate', {rate: 1});
        await shot('letters');
        await page.keyboard.press('Escape');
        await window.waitFor({state: 'hidden'});

        // The badge on the board behind it opens the same words.
        await press(panel.locator('dialog[open]').getByRole('button', {name: t('Close family board')}));
        const about = panel.locator('dialog[open]');
        await page.waitForTimeout(700);
        if (await about.count()) { await shot('word'); await page.keyboard.press('Escape'); await about.waitFor({state: 'hidden'}); }
        await press(panel.locator('#dw-grade-1'));
        const pop = panel.locator('#dw-grade-pop');
        await pop.waitFor({timeout: 12000});
        await shot('board');
        await pop.scrollIntoViewIfNeeded();
        await fits('the badge on the board', pop);
        await press(pop.getByRole('button'));
        await window.locator('li.is-answer').waitFor();
        await page.keyboard.press('Escape');
        await window.waitFor({state: 'hidden'});
        assert(await pop.isVisible(), name + ': the meaning is still open');
        await page.waitForFunction(() => document.activeElement?.id === 'dw-possible-open');
        await page.keyboard.press('Escape');
        await pop.waitFor({state: 'detached'});
        await page.waitForFunction(() => document.activeElement?.id === 'dw-grade-1');
        // The page about the word shows them too.
        const word = panel.locator('dialog .dw-possible:has(#dw-word-possible-open)');
        assert.equal(await word.count(), 1, name + ': the words on the page about the word');
        assert.deepEqual(errors, []);
        console.log(`${name}${hu ? ' in Hungarian' : ''}: ${count} words opened in ${took} ms, another letter in ${change} ms`);
    } catch (error) { await shot('failed'); throw error; } finally { await browser.close(); }
}

runWithFixture(async () => { for (const profile of profiles) if (!part || profile[0] === part) await check(...profile); })
    .catch(error => { console.error(error); process.exit(1); });

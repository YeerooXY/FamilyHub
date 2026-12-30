// Badges of a finished Wordle board (24 Dec 2026), with the owner's game: ADOBE had every letter of ABODE, so it is Unlucky. The board
// and the list show the same badges, each badge says what it means, and the words left, the badge and the time never cover each other.
// One profile: node tests/wordle_badges.cjs iphone. FAMILYHUB_LANGUAGE=hu checks the Hungarian screens.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const hu = process.env.FAMILYHUB_LANGUAGE === 'hu', capture = process.env.WORDLE_CAPTURE || process.env.FITNESS_CAPTURE, part = process.argv[2];
const hungarian = JSON.parse(fs.readFileSync(path.join(root, 'clients/FamilyHub.App/wwwroot/strings.hu.json'), 'utf8'));
const t = (text, ...values) => {
    assert(!hu || hungarian[text], 'no Hungarian text for: ' + text);
    return (hu ? hungarian[text] : text).replace(/\{(\d)[^}]*\}/g, (_, i) => values[i]);
};
if (capture) fs.mkdirSync(capture, {recursive: true});

const profiles = [
    ['windows', chromium, {viewport: {width: 1280, height: 900}}],
    ['mac', webkit, {...devices['Desktop Safari'], viewport: {width: 850, height: 900}}],
    ['android', chromium, devices['Pixel 7']],
    ['android-small', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 740}}],
    ['iphone', webkit, devices['iPhone 13']],
    ['iphone-tall', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 780}}],
    ['iphone-small', webkit, {...devices['iPhone 13'], viewport: {width: 320, height: 640}}],
    ['iphone-side', webkit, devices['iPhone 13 landscape']],
];

// Where a list's parts are painted, row by row, with the widest number of words left and the longest time put in the first row.
const measure = list => list.evaluate(node => {
    const box = element => { const {left, right, top, bottom} = element.getBoundingClientRect(); return {left, right, top, bottom, middle: (left + right) / 2}; };
    const seen = [...node.children].map(row => ({
        tiles: box([...row.querySelectorAll('.dw-inspect-tile')].at(-1)), count: box(row.querySelector('.dw-inspect-count')),
        badge: box(row.querySelector('.dw-grade')), icon: box(row.querySelector('.dw-grade-icon')), time: box(row.querySelector('.dw-guess-time')),
        text: row.querySelector('.dw-inspect-count').innerText, all: box(row)}));
    return {seen, list: box(node), wide: node.scrollWidth - node.clientWidth};
});

async function apart(name, list, touch) {
    const plain = await measure(list);
    const kept = await list.evaluate(node => {
        const count = node.querySelector('.dw-inspect-count'), time = node.querySelector('.dw-guess-time').lastChild, was = [count.innerHTML, time.data];
        for (const part of count.children) part.textContent = part.textContent.replace(/[\d\s.,\u00a0\u202f]*\d/, '12,345');
        time.data = '123:45';
        return was;
    });
    const widest = await measure(list);
    await list.evaluate((node, [count, time]) => {
        node.querySelector('.dw-inspect-count').innerHTML = count; node.querySelector('.dw-guess-time').lastChild.data = time;
    }, kept);
    for (const {seen, list: whole, wide} of [plain, widest]) {
        assert(wide <= 0, `${name}: the list is ${wide}px too wide`);
        for (const row of seen) {
            const said = `${name}, ${row.text}: ` + JSON.stringify(row);
            assert(row.count.left >= row.tiles.right + 2, 'the words left run over the tiles, ' + said);
            assert(row.badge.left >= row.count.right - 1, 'the badge covers the words left, ' + said);
            assert(row.time.left >= row.badge.right - 1, 'the badge covers the time, ' + said);
            assert(row.time.right <= whole.right + 1, 'the time leaves the list, ' + said);
            assert(Math.abs(row.icon.middle - row.badge.middle) <= 1, 'the badge sits in the middle of its button, ' + said);
            assert(Math.abs(row.icon.middle - seen[0].icon.middle) <= 1 && Math.abs(row.time.right - seen[0].time.right) <= 1, 'one column each, ' + said);
            if (touch) assert(row.badge.right - row.badge.left >= 43.5 && row.badge.bottom - row.badge.top >= 43.5, 'a target for a finger, ' + said);
        }
    }
    return plain.seen.map(row => row.text);
}

// On the board a badge, its number and a suggested word stay with their own row, on every window height.
async function ownRow(name, page) {
    const rows = await page.locator('.dw-row').evaluateAll(rows => rows.filter(row => row.querySelector('.dw-row-grade')).map(row => {
        const box = node => { const {left, right, top, bottom} = node.getBoundingClientRect(); return {left, right, top, bottom, what: node.className + ' ' + node.textContent}; };
        const parts = [...row.querySelectorAll('.dw-row-grade > :is(.dw-grade-icon, .dw-left, .dw-try)')].filter(node => node.getClientRects().length).map(box);
        const tile = box(row.querySelector('.dw-tile'));
        return {parts, off: (Math.min(...parts.map(part => part.top)) + Math.max(...parts.map(part => part.bottom)) - tile.top - tile.bottom) / 2};
    }));
    const window = page.viewportSize();
    for (const [index, row] of rows.entries()) {
        assert(Math.abs(row.off) <= 2, `${name}: the badge of row ${index + 1} is ${row.off}px off its row`);
        for (const part of row.parts) {
            assert(part.right <= window.width, `${name}: ${part.what} leaves the window`);
            for (const next of rows[index + 1]?.parts ?? [])
                assert(part.right <= next.left || next.right <= part.left || part.bottom <= next.top + 1, `${name}: ${part.what} (row ${index + 1}) covers ${next.what}`);
        }
    }
}

async function open(page, scenario) {
    await page.request.post(origin + '/fixture/startup/' + scenario);
    await page.request.post(origin + '/fixture/wordle-reset/86400');
    await page.goto(origin);
    await page.getByRole('button', {name: new RegExp('^' + t('Games') + '\\b')}).first().click();
    await page.getByRole('button', {name: new RegExp('^' + t('Daily Wordle'))}).first().click();
    await page.locator('.startup-screen').waitFor({state: 'detached', timeout: 15000});
    await page.waitForFunction(() => document.querySelector('.daily-wordle')?.dataset.playing === 'true' && document.querySelector('.daily-wordle').dataset.theme);
    return page.locator('.daily-wordle');
}

async function check(name, engine, options) {
    const browser = await engine.launch(), touch = !!options.hasTouch;
    const page = await fixturePage(browser, {...options, colorScheme: 'dark', reducedMotion: 'reduce'}), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const press = target => touch ? target.tap() : target.click();
    const shot = async what => { if (capture) await page.screenshot({path: path.join(capture, `${name}${hu ? '-hu' : ''}-${what}.png`)}); };
    try {
        let panel = await open(page, 'wordle-badges-abode');
        const guess = async (word, row) => {
            for (const letter of word) await press(panel.locator('button.dw-key', {hasText: new RegExp('^' + letter + '$', 'i')}));
            await press(panel.locator('button.dw-enter'));
            await panel.locator('.dw-row').nth(row).locator('.dw-reveal').first().waitFor();
        };
        const list = () => panel.locator('dialog[open] .dw-inspect');
        const kinds = icons => icons.evaluateAll(nodes => nodes.map(node => node.className.replace('dw-grade-icon', '').trim()));
        const badge = (row, title) => list().getByRole('button', {name: t('Guess {0}: {1}', row, t(title)), exact: true});

        for (const [row, word] of ['patch', 'slare', 'adobe', 'abode'].entries()) await guess(word, row);
        await list().waitFor({timeout: 15000});
        for (const [index, title] of ['Good', 'Excellent', 'Unlucky', 'Best'].entries()) await badge(index + 1, title).waitFor();
        const numbers = await apart(name, list(), touch);
        const words = page.viewportSize().width > 620;
        assert.deepEqual(numbers.slice(1), [54, 1, 0].map(left => words ? t('({0:N0} left)', left) : String(left)), name + ': the words left');
        assert.match(numbers[0], words ? /^\(2\D?640 / : /^2\D?640$/);

        const unlucky = badge(3, 'Unlucky');
        await press(unlucky);
        const meaning = list().locator('.dw-grade-detail');
        await meaning.getByText(t('All five letters were right, only in the wrong order.')).waitFor();
        assert.equal(await unlucky.getAttribute('aria-expanded'), 'true');
        assert.equal(await unlucky.evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)', name + ': a tapped badge glows, without a box');
        const picture = await unlucky.locator('.dw-grade-icon').evaluate(async node => {
            const image = new Image(); image.src = getComputedStyle(node).backgroundImage.slice(5, -2); await image.decode(); return [image.src, image.naturalWidth];
        });
        assert(picture[0].endsWith('/wordle-grade-unlucky.svg') && picture[1] > 0, name + ': the picture of the badge, ' + picture);
        await shot('unlucky');
        if (!touch) {
            // The keyboard opens and closes a meaning, and the badge keeps the focus.
            const still = title => page.waitForFunction(label => document.activeElement?.getAttribute('aria-label') === label, title);
            await unlucky.focus();
            await page.keyboard.press('Space');
            await meaning.waitFor({state: 'detached'});
            await page.keyboard.press('Shift+Tab');
            await still(t('Guess {0}: {1}', 2, t('Excellent')));
            await page.keyboard.press('Enter');
            await meaning.getByText(t('This guess left very few words: at most 6% of those still possible.')).waitFor();
            await still(t('Guess {0}: {1}', 2, t('Excellent')));
        }
        const listed = await kinds(list().locator('.dw-grade-icon'));
        assert.deepEqual(listed, ['good', 'excellent', 'unlucky', 'best']);

        // The board behind it carries the same badges, and there a badge explains itself too.
        await press(panel.locator('dialog[open]').getByRole('button', {name: t('Close family board')}));
        const about = panel.locator('dialog[open]');
        await page.waitForTimeout(700);
        if (await about.count()) { await page.keyboard.press('Escape'); await about.waitFor({state: 'hidden'}); }
        assert.deepEqual(await kinds(panel.locator('.dw-row-grade .dw-grade-icon')), listed, name + ': the board and the list agree');
        await ownRow(name, page);
        await press(panel.locator('#dw-grade-2'));
        const pop = panel.locator('#dw-grade-pop');
        await pop.waitFor({timeout: 12000});
        assert.match(await pop.innerText(), new RegExp('^' + t('Unlucky') + '\\. '));
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), name + ': no sideways scroll');
        await shot('board');

        // A game with suggested words, the tallest badges there are.
        panel = await open(page, 'wordle-badges-learn');
        for (const [row, word] of ['hefts', 'tryst', 'moans', 'heady', 'banjo', 'learn'].entries()) await guess(word, row);
        // The last guess goes through the full-screen reel first; the results follow once it is closed.
        const reel = panel.locator('dialog.dw-roulette-dialog[open]');
        await page.waitForFunction(() => document.querySelector('.dw-roulette-dialog')?.dataset.stage === 'done', null, {timeout: 20000});
        await press(reel.getByRole('button', {name: t('Close'), exact: true}));
        await list().waitFor({timeout: 15000});
        await press(badge(5, 'Blunder'));
        await meaning.getByText(t('Suggested guess') + ' LEARN.').waitFor();
        await press(panel.locator('dialog[open]').getByRole('button', {name: t('Close family board')}));
        await page.waitForTimeout(700);
        if (await about.count()) { await page.keyboard.press('Escape'); await about.waitFor({state: 'hidden'}); }
        await ownRow(name + ' with suggested words', page);
        await shot('suggested');

        // A poor first word that the app picked itself is the family's word and no mistake of the player's.
        panel = await open(page, 'wordle-badges-crate');
        await press(panel.locator('#dw-menu-open'));
        await press(panel.getByRole('button', {name: t('Start with the family word')}));
        await panel.locator('.dw-row').first().locator('.dw-reveal').first().waitFor();
        await guess('crate', 1);
        await list().waitFor({timeout: 15000});
        await badge(2, 'Legendary').waitFor();
        await press(badge(1, 'Family word'));
        await meaning.getByText(t("The family's first word of the day. The app picked it, so it gets no rating.")).waitFor();
        await shot('family-word');

        // A past day's boards explain their badges in the same way.
        panel = await open(page, 'wordle-results');
        await press(panel.locator('#dw-menu-open'));
        await press(panel.locator('#dw-past-open'));
        const day = panel.locator('.dw-past-day').first();
        await day.waitFor();
        await press(day);
        const past = panel.locator('.dw-past-board:not([hidden]) .dw-inspect');
        await past.locator('li').first().waitFor();
        await apart(name + ' past words', past, touch);
        assert(await panel.locator('.dw-past-day').evaluateAll(days => days.every(day => day.scrollWidth <= day.clientWidth + 1 &&
            (!day.getClientRects().length || day.lastElementChild.getBoundingClientRect().right <= day.closest('.dw-past-days').getBoundingClientRect().right + 1))), name + ': a day row is cut off');
        const pill = past.locator('.dw-inspect-count b').first();
        if (await pill.isVisible()) assert.notEqual(await pill.evaluate(node => getComputedStyle(node).backgroundColor),
            await past.evaluate(node => getComputedStyle(node.closest('.dw-past-player')).backgroundColor), name + ': the number has its own pill on the card');
        await press(past.locator('.dw-grade').last());
        await past.locator('.dw-grade-detail').waitFor();
        await shot('past');
        assert.deepEqual(errors, []);
        console.log(`${name}${hu ? ' in Hungarian' : ''}: Unlucky, the family's word, the list's columns and past words passed`);
    } catch (error) { await shot('failed'); throw error; } finally { await browser.close(); }
}

runWithFixture(async () => { for (const profile of profiles) if (!part || profile[0] === part) await check(...profile); })
    .catch(error => { console.error(error); process.exitCode = 1; });

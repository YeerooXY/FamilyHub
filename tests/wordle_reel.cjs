// The reel of the last guess (29 Dec 2026): it covers the screen before a tile shows its colour, for a loss and for a win; the words that
// still fitted stand there, drop into the roller, and it stops on the answer. One profile: node tests/wordle_reel.cjs phone.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const hu = process.env.FAMILYHUB_LANGUAGE === 'hu', capture = process.env.WORDLE_CAPTURE, part = process.argv[2], only = process.env.GAME;
const hungarian = JSON.parse(fs.readFileSync(path.join(root, 'clients/FamilyHub.App/wwwroot/strings.hu.json'), 'utf8'));
const t = (text, ...values) => (hu ? hungarian[text] ?? assert.fail('no Hungarian text for: ' + text) : text).replace(/\{(\d)[^}]*\}/g, (_, i) => values[i]);
if (capture) fs.mkdirSync(capture, {recursive: true});
const profiles = [
    ['windows', chromium, {viewport: {width: 1280, height: 720}, colorScheme: 'dark'}], ['wide', chromium, {viewport: {width: 2000, height: 1100}, colorScheme: 'light'}],
    ['mac', webkit, {viewport: {width: 1280, height: 800}, colorScheme: 'light'}], ['phone', chromium, {...devices['Pixel 7'], colorScheme: 'dark'}],
    ['small', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 640}, colorScheme: 'dark'}], ['iphone', webkit, {...devices['iPhone 13'], colorScheme: 'light'}],
    ['side', chromium, {...devices['Pixel 7'], viewport: {width: 750, height: 342}, colorScheme: 'dark'}], ['calm', chromium, {...devices['Pixel 7'], colorScheme: 'dark', reducedMotion: 'reduce'}],
];
// The guesses before the last one leave a few words, or a long list.
const GAMES = {lost: ['fully', ['donut', 'crisp', 'whisk', 'blimp', 'jumbo'], 'gully'], won: ['fully', ['donut', 'crisp', 'whisk', 'blimp', 'jumbo'], 'fully'], many: ['raise', ['fuzzy', 'mummy', 'puppy', 'buddy', 'fluff'], 'stare']};

async function check(name, engine, options, game) {
    const browser = await engine.launch(), touch = !!options.hasTouch, [answer, before, last] = GAMES[game], label = `${name} ${game}`;
    try {
        const page = await fixturePage(browser, options), errors = [];
        page.setDefaultTimeout(12000);
        page.on('pageerror', error => errors.push(error.message));
        const press = target => touch ? target.tap() : target.click();
        const shot = async what => { if (capture) await page.screenshot({path: path.join(capture, `${name}${hu ? '-hu' : ''}-${game}-${what}.png`)}); };
        const panel = page.locator('.daily-wordle'), reel = panel.locator('.dw-roulette-dialog');
        await page.request.post(origin + '/fixture/startup/wordle-badges-' + answer);
        await page.request.post(origin + '/fixture/wordle-reset/86400');
        await page.goto(origin);
        await page.getByRole('button', {name: new RegExp('^' + t('Games') + '\\b')}).first().click();
        await page.getByRole('button', {name: new RegExp('^' + t('Daily Wordle'))}).first().click();
        await page.locator('.startup-screen').waitFor({state: 'detached', timeout: 15000});
        await page.waitForFunction(() => document.querySelector('.daily-wordle')?.dataset.playing === 'true' && document.querySelector('.daily-wordle').dataset.theme);
        const type = async word => { await page.evaluate(async letters => { for (const letter of [...letters, 'Enter']) {
            (letter === 'Enter' ? document.querySelector('.dw-enter') : [...document.querySelectorAll('.dw-key')].find(key => key.textContent.trim().toLowerCase() === letter)).click(); await new Promise(done => setTimeout(done, 25)); } }, [...word]); };
        for (const [row, word] of before.entries()) { await type(word); await panel.locator('.dw-row').nth(row).locator('.dw-reveal').first().waitFor(); }
        await page.waitForTimeout(name === 'calm' ? 200 : 2300);
        // Watches every frame: did a tile of the last row show a colour while the screen was not covered?
        await page.evaluate(() => {
            const plain = getComputedStyle(document.querySelector('.dw-row:last-child .dw-tile')).backgroundColor, seen = window.reelSeen = {early: 0, frames: 0, stages: []};
            const look = () => {
                const dialog = document.querySelector('.dw-roulette-dialog'), row = document.querySelectorAll('.dw-row')[5];
                if (!dialog.open && !seen.stages.length && [...row.querySelectorAll('.dw-tile')].some(tile => getComputedStyle(tile).backgroundColor !== plain)) seen.early++;
                const stage = dialog.open && dialog.dataset.stage;
                if (stage && seen.stages.at(-1) !== stage) seen.stages.push(stage);
                seen.frames++;
                if (seen.stages.at(-1) !== 'done') requestAnimationFrame(look);
            };
            look();
        });
        await type(last);
        if (name !== 'calm') {
            await reel.locator('.dw-cloud').waitFor();
            await page.waitForTimeout(1250);
            await shot('1-words');
            const cloud = await reel.evaluate(node => {
                const frame = node.getBoundingClientRect(), list = node.querySelector('.dw-cloud'), box = list.getBoundingClientRect();
                return {full: frame.left <= 0 && frame.top <= 0 && frame.right >= innerWidth && frame.bottom >= innerHeight, over: list.scrollHeight - list.clientHeight,
                    cut: [...list.children].filter(word => !word.hidden).filter(word => { const own = word.getBoundingClientRect(); return own.left < box.left - 1 || own.right > box.right + 1 || own.top < box.top - 1 || own.bottom > box.bottom + 1; }).length,
                    words: [...list.children].filter(word => !word.hidden).map(word => word.textContent), count: Number(list.dataset.count), mine: [...list.querySelectorAll('.dw-mine')].map(word => word.textContent), size: parseFloat(getComputedStyle(list).fontSize),
                    title: node.querySelector('h2').innerText, line: getComputedStyle(node.querySelector('.dw-roulette-line')).visibility};
            });
            assert(cloud.full, label + ': the reel leaves part of the screen free');
            const left = cloud.words.at(-1).startsWith('+') ? Number(cloud.words.pop().replace(/\D/g, '')) : 0;
            assert(cloud.words.length > 1 && (left || cloud.words.includes(answer.toUpperCase())), label + ': ' + cloud.words);
            assert.equal(cloud.words.length + left, cloud.count, label + ': words went missing');
            assert.equal(cloud.cut, 0, `${label}: ${cloud.cut} of ${cloud.words.length} words are cut at ${cloud.size}px`);
            assert(cloud.size >= 11, label + ': words of ' + cloud.size + 'px');
            assert.deepEqual([cloud.title, cloud.line, cloud.mine], [t('Last guess'), 'hidden', cloud.words.includes(last.toUpperCase()) ? [last.toUpperCase()] : []]);
            await page.waitForFunction(() => window.reelSeen.stages.includes('gather'));
            await page.waitForTimeout(450);
            await shot('2-drop');
            await page.waitForFunction(() => window.reelSeen.stages.includes('spin'));
            await page.waitForTimeout(500);
            assert.equal(await page.evaluate(() => window.reelSeen.stages.at(-1)), 'spin', label + ': the roller stopped at once');
            await shot('3-spin');
        }
        await page.waitForFunction(() => window.reelSeen.stages.includes('done'));
        await page.waitForTimeout(1500);
        await shot('4-answer');
        const seen = await page.evaluate(() => window.reelSeen);
        if (name !== 'calm') {
            assert.equal(seen.early, 0, `${label}: the board showed colours before the reel covered it`);
            assert.deepEqual(seen.stages, ['words', 'gather', 'spin', 'done']);
        }
        const won = last === answer, title = t(won ? 'You got it' : 'Out of guesses');
        const end = await reel.evaluate(node => {
            const line = node.querySelector('.dw-reel').getBoundingClientRect(), win = [...node.querySelectorAll('.dw-reel-win .dw-reel-tile')], box = win.map(tile => tile.getBoundingClientRect());
            const button = node.querySelector('.dw-roulette-actions button').getBoundingClientRect(), text = node.querySelector('.dw-roulette-line').getBoundingClientRect();
            return {title: node.querySelector('h2').innerText, word: win.map(tile => tile.textContent).join(''), middle: Math.abs((box[0].top + box[0].bottom) / 2 - (line.top + line.bottom) / 2), wide: box[0].left >= 0 && box[4].right <= innerWidth,
                button: button.bottom <= innerHeight && button.height >= 44, apart: text.top >= line.bottom - 1 && button.top >= text.bottom - 1, text: node.querySelector('.dw-roulette-line').textContent, over: node.scrollHeight - node.clientHeight, side: node.scrollWidth - node.clientWidth,
                focus: node.contains(document.activeElement)};
        });
        assert.deepEqual([end.title, end.word, end.wide, end.button, end.apart, end.focus], [title, answer.toUpperCase(), true, true, true, true], `${label}: ${JSON.stringify(end)}`);
        assert(end.middle < 2 && end.over <= 0 && end.side <= 0 && end.text.includes(answer.toUpperCase()), `${label}: ${JSON.stringify(end)}`);
        if (won) {
            // Closing it leads on to the player's own results.
            await page.keyboard.press('Escape');
            await reel.waitFor({state: 'hidden'});
            await panel.locator('dialog[open] .dw-inspect').waitFor();
        } else {
            await press(reel.getByRole('button', {name: t('See your board')}));
            await reel.waitFor({state: 'hidden'});
            await panel.locator('dialog[open] .dw-inspect').waitFor();
        }
        assert.equal(await panel.locator('dialog[open]').count(), 1, label + ': two windows at once');
        assert.deepEqual(errors, []);
        console.log('ok', label, hu ? 'hu' : '');
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    for (const [name, engine, options] of profiles) if (!part || name === part)
        for (const game of Object.keys(GAMES)) if (!only || only === game) await check(name, engine, options, game);
}).catch(error => { console.error(error); process.exitCode = 1; });

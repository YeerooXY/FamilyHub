'use strict';
// Special days (31 Dec 2026): an administrator gives a day its own word, texts and picture, through the app to the server's own code
// (tests/support/special_days_server.py), and the family sees them on Past words when the day is over.
// FAMILYHUB_LANGUAGE=hu runs it in Hungarian, WORDLE_CAPTURE=<folder> saves pictures, PROFILES=<names> picks devices.
const assert = require('node:assert/strict');
const net = require('node:net');
const path = require('node:path');
const {spawn} = require('node:child_process');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const language = process.env.FAMILYHUB_LANGUAGE || 'en', hungarian = require('../clients/FamilyHub.App/wwwroot/strings.hu.json');
const t = (text, ...values) => (language === 'hu' ? hungarian[text] ?? assert.fail('no Hungarian text: ' + text) : text)
    .replace(/\{(\d+)\}/g, (_, index) => values[index]);
const photo = name => path.join(root, 'clients/FamilyHub.App/wwwroot/movie-art', name);
const profiles = [
    ['windows-chromium', chromium, {viewport: {width: 1280, height: 720}}],
    ['mac-webkit', webkit, {...devices['Desktop Safari'], viewport: {width: 1180, height: 760}}],
    ['android-360', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 640}}],
    ['iphone-webkit', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 760}}],
];

/** The real routes on a free port. */
async function wordleServer() {
    const port = await new Promise(done => { const probe = net.createServer().listen(0, '127.0.0.1', () => { const {port} = probe.address(); probe.close(() => done(port)); }); });
    const server = spawn('python', [path.join(__dirname, 'support/special_days_server.py'), String(port)], {windowsHide: true, stdio: 'ignore'});
    const base = `http://127.0.0.1:${port}`;
    for (let tries = 0; !await fetch(base, {signal: AbortSignal.timeout(500)}).then(() => true, () => false); tries++) {
        assert.ok(tries < 75, 'the Wordle server did not start');
        await new Promise(done => setTimeout(done, 200));
    }
    const call = async (person, method, route, body) => {
        const reply = await fetch(base + route, {method, headers: {'X-Person': person, 'Content-Type': 'application/json'}, body: body && JSON.stringify(body)});
        return reply.json();
    };
    return {base, call, days: async () => (await call('fixture', 'GET', '/api/wordle/overrides')).overrides, stop: () => server.kill()};
}

const iso = date => date.toLocaleDateString('sv');
const start = new Date(), day = add => iso(new Date(start.getFullYear(), start.getMonth(), start.getDate() + add));

async function check(name, engine, options, origin, server) {
    const browser = await engine.launch(), phone = Boolean(options.isMobile);
    try {
        const page = await browser.newPage({...options, colorScheme: phone ? 'light' : 'dark', serviceWorkers: 'block'}), errors = [];
        page.setDefaultTimeout(9000);
        page.on('pageerror', error => errors.push(String(error)));
        const post = route => page.request.post(origin + '/fixture/' + route), trouble = kind => post('special-days/' + kind);
        const press = node => options.hasTouch ? node.tap() : node.click();
        const back = async () => (await post('back')).json(); // the phone's Back, all the way through the app
        const at = id => page.locator('#' + id), cell = add => at('dw-plan-' + day(add)), row = add => at('dw-plan-row-' + day(add));
        const focused = id => page.waitForFunction(id => document.activeElement?.id === id, id).catch(async () =>
            assert.fail(`${name}: the focus is on ${await page.evaluate(() => document.activeElement?.id || document.activeElement?.outerHTML.slice(0, 80))}, expected ${id}`));
        const kept = async step => assert.notEqual(await page.evaluate(() => document.activeElement?.tagName), 'BODY', `${name}: the focus is lost: ${step}`);
        const says = (id, text) => page.waitForFunction(([id, text]) => document.getElementById(id)?.textContent.trim() === text, [id, text]).catch(async () =>
            assert.fail(`${name}: #${id} says "${await at(id).textContent().catch(() => 'nothing')}", expected "${text}"`));
        const letters = () => page.locator('.dw-plan-word .dw-tile').allTextContents().then(all => all.map(text => text.trim()).join(''));
        const tiles = word => page.waitForFunction(word => [...document.querySelectorAll('.dw-plan-word .dw-tile')].map(tile => tile.textContent.trim()).join('') === word, word)
            .catch(async () => assert.fail(`${name}: the tiles say "${await letters()}", expected "${word}"`));
        // Through the file window, as a person does it: a press empties the field, so the same picture can be chosen again.
        const choose = async file => {
            const [window] = await Promise.all([page.waitForEvent('filechooser'), press(at('dw-plan-picture'))]);
            await window.setFiles(photo(file));
        };
        const shot = async step => {
            if (!process.env.WORDLE_CAPTURE) return;
            await page.waitForTimeout(400);
            await page.screenshot({path: path.join(process.env.WORDLE_CAPTURE, `special-${language}-${name}-${step}.png`)});
        };
        /** Nothing is wider than its place, too small to press or hidden under something else. */
        const lies = async step => {
            const faults = await page.evaluate(() => {
                const faults = [], seen = node => node.checkVisibility();
                if (document.documentElement.scrollWidth > document.documentElement.clientWidth) faults.push('the page scrolls sideways');
                for (const part of document.querySelectorAll('.dw-past-days, .dw-past-detail')) if (part.scrollWidth > part.clientWidth) faults.push(part.className + ' scrolls sideways');
                for (const node of document.querySelectorAll('.dw-plan :is(button, input, textarea)')) {
                    if (!seen(node)) continue;
                    const box = node.getBoundingClientRect(), after = parseFloat(getComputedStyle(node, '::after').inset) || 0;
                    if (Math.min(box.width, box.height) - 2 * after < 43.5) faults.push(`${node.id} is ${box.width} by ${box.height}`);
                }
                for (const node of document.querySelectorAll('.dw-plan :is(button:not(.dw-plan-month *), .dw-note, label, h3, .dw-past-date)'))
                    if (seen(node) && node.scrollWidth > node.clientWidth + 1) faults.push('cut: ' + node.textContent.trim());
                return faults;
            });
            assert.deepEqual(faults, [], `${name}: ${step}`);
        };
        const open = async () => {
            await page.goto(origin);
            await press(page.locator('.hub-card').filter({hasText: t('Games')}).first());
            await press(page.locator('button').filter({hasText: 'Wordle'}).first());
            await at('dw-menu-open').waitFor();
            await page.locator('.startup-screen').waitFor({state: 'detached', timeout: 15000});
        };
        const special = async () => { await press(at('dw-menu-open')); await press(at('dw-special-open')); await page.locator('.dw-plan').waitFor(); };

        for (const date of Object.keys(await server.days())) await server.call('fixture', 'PUT', '/api/wordle/overrides', {date, word: null});
        await server.call('fixture', 'POST', '/day/' + day(0));
        await trouble('none');
        await post('wordle-reset/86400');

        // Only an administrator has the page.
        await post('startup/default');
        await open();
        await press(at('dw-menu-open'));
        assert.equal(await at('dw-special-open').count(), 0, name + ': only administrators see the entry');

        // Without a connection the page says so, and Retry finds the days. There are none yet.
        await post('startup/health-admin');
        await open();
        await trouble('cut');
        await special();
        const retry = page.locator('.dw-plan .fh-notice button');
        await retry.waitFor();
        await focused('dw-plan-title');
        await trouble('none');
        await retry.press('Enter');
        await cell(0).waitFor();
        await focused('dw-plan-title');
        assert.equal(await page.locator('.dw-plan .dw-past-day').count(), 0);
        await lies('no special day');
        await shot('none');
        assert.equal(await page.locator('#header-back').evaluate(node => getComputedStyle(node).visibility), 'hidden', name + ': one arrow at a time');

        // The month: one stop for Tab, the arrow keys go on. Days gone by cannot be chosen, and the first arrow says why.
        await at('dw-plan-after').focus();
        await page.keyboard.press('Tab');
        await focused('dw-plan-' + day(0));
        if (iso(start).slice(0, 7) === day(8).slice(0, 7)) {
            await page.keyboard.press('ArrowRight');
            await focused('dw-plan-' + day(1));
            await page.keyboard.press('ArrowDown');
            await focused('dw-plan-' + day(8));
            await page.keyboard.press('Shift+Tab');
            await focused('dw-plan-after');
        }
        await press(at('dw-plan-before'));
        await page.getByText(t('The word of an earlier day stays.'), {exact: true}).waitFor();
        await press(at('dw-plan-after'));
        await at('dw-plan-' + iso(new Date(start.getFullYear(), start.getMonth() + 1, 1))).focus();
        await page.keyboard.press('ArrowDown');
        assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), '8', name + ': a week down');
        await page.keyboard.press('ArrowLeft');
        assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), '7', name + ': the day before');
        await page.keyboard.press('Shift+Tab');
        await focused('dw-plan-after');
        await press(at('dw-plan-before'));

        // Today gets a word. A word that is too short stays here, and only letters reach the tiles, however fast they come.
        await cell(0).focus();
        await page.keyboard.press('Enter');
        await focused('dw-plan-day');
        await page.keyboard.press('Tab');
        await focused('dw-plan-word');
        await page.keyboard.type('Lú 9n');
        await tiles('LUN');
        await page.keyboard.press('Enter');
        await says('dw-plan-word-note', t('The word needs five letters.'));
        await focused('dw-plan-word');
        assert.deepEqual(await server.days(), {}, name + ': a short word is not sent');
        await shot('short');
        await page.keyboard.type('gix');
        await tiles('LUNGI'); // five fit
        await says('dw-plan-word-note', '');
        await at('dw-plan-word').fill('');
        await page.keyboard.type('pigon');
        await says('dw-plan-word-note', t('The game does not know this word. Check the spelling.'));
        await lies('an unknown word');
        await at('dw-plan-word').fill('');
        await page.keyboard.type('lunda');
        await tiles('LUNDA');
        await at('dw-plan-hungarian').fill('A madár, amelyet nyáron láttunk.');

        // The server is slow: what is typed meanwhile stays, and is not said to be saved.
        await trouble('slow');
        await press(at('dw-plan-save'));
        await page.locator('#dw-plan-save[aria-disabled] .fh-spinner').waitFor();
        await at('dw-plan-phonetic').click();
        await page.keyboard.type('/lunda/');
        await page.locator('#dw-plan-save:not([aria-disabled])').waitFor();
        assert.deepEqual(await server.days(), {[day(0)]: {word: 'lunda', meaning_hu: 'A madár, amelyet nyáron láttunk.'}});
        assert.equal(await at('dw-plan-phonetic').inputValue(), '/lunda/');
        await says('dw-plan-result', '');
        await focused('dw-plan-phonetic');
        await trouble('none');
        // Enter in a field saves too. "Discard changes" had the focus when the answer came: the line with the result takes it.
        await trouble('slow');
        await page.keyboard.press('Enter');
        await page.locator('#dw-plan-save[aria-disabled]').waitFor();
        await focused(phone ? 'dw-plan-save' : 'dw-plan-phonetic'); // a phone's keyboard leaves
        await at('dw-plan-discard').focus();
        await focused('dw-plan-result');
        await says('dw-plan-result', t('Saved'));
        await trouble('none');
        assert.equal((await server.days())[day(0)].phonetic, '/lunda/');

        // A picture is on the page at once and in the day only after Save.
        const picture = page.locator('.dw-plan-picture img');
        await choose('movie.jpg');
        await picture.waitFor();
        await focused('dw-plan-picture');
        assert.equal((await server.days())[day(0)].picture, undefined);
        await lies('a picture that is not saved');
        await shot('picture');
        await press(at('dw-plan-picture-off'));
        await picture.waitFor({state: 'detached'});
        await focused('dw-plan-picture');
        assert.equal(await at('dw-plan-discard').count(), 0, name + ': as saved again');
        await choose('movie.jpg');
        await picture.waitFor();

        // A page that is left keeps what was not saved. Back goes one step up, by the page's arrow and by the phone's Back.
        if (phone) {
            await press(at('dw-plan-back'));
            await focused('dw-plan-' + day(0));
            await row(0).waitFor();
            assert.match(await row(0).getAttribute('aria-label'), new RegExp(t('{0}, the word is {1}, not saved yet', '.*', 'LUNDA')));
            await lies('the list');
            await shot('list');
        }
        assert.equal(await back(), true);
        await page.locator('.dw-plan').waitFor({state: 'detached'});
        await focused('dw-menu-open');
        assert.equal(await page.evaluate(() => window.wordleBack()), false, name + ': the game itself has nothing to close');
        assert.equal(await page.locator('.dw-screen .dw-row').first().locator('.dw-filled').count(), 0, name + ': no letter was typed into the game');
        await special();
        await row(0).waitFor();
        if (phone) { await press(row(0)); await focused('dw-plan-day'); } else await focused('dw-plan-title');
        await picture.waitFor();

        // The line is cut: the message is on the screen and everything stays. Then it is saved.
        await trouble('cut');
        await press(at('dw-plan-save'));
        await at('dw-plan-problem').waitFor();
        const told = await at('dw-plan-problem').evaluate(node => {
            const box = node.getBoundingClientRect(), top = document.elementFromPoint(box.left + 30, box.top + box.height / 2);
            return node.contains(top) && box.top >= 0 && box.bottom <= innerHeight;
        });
        assert.ok(told, name + ': the message is in sight');
        await lies('the message');
        await kept('the message');
        await shot('cut');
        await trouble('none');
        await press(at('dw-plan-save'));
        await says('dw-plan-result', t('Saved'));
        const saved = (await server.days())[day(0)];
        assert.match(saved.picture, new RegExp(`^${day(0)}-[0-9a-f]{8}\\.jpg$`));
        await lies('saved');
        await shot('saved');

        // Back to the normal word, and Undo.
        await at('dw-plan-remove').focus();
        await page.keyboard.press('Enter');
        await focused('dw-plan-result');
        await says('dw-plan-result', t('This day has its normal word again.'));
        assert.deepEqual(await server.days(), {});
        await tiles('');
        await lies('the normal word');
        await shot('normal');
        await at('dw-plan-undo').focus();
        await page.keyboard.press('Enter');
        await focused('dw-plan-result');
        await picture.waitFor();
        assert.deepEqual(await server.days(), {[day(0)]: saved});

        // "Discard changes" goes back to what is saved.
        await at('dw-plan-english').fill('Something else.');
        await at('dw-plan-discard').focus();
        await page.keyboard.press('Enter');
        await focused('dw-plan-result');
        await page.waitForFunction(() => document.getElementById('dw-plan-english').value === '');

        // June opens today's puzzle, so its word stays. The app hears it when it asks again.
        await server.call('june', 'GET', '/api/wordle/today');
        await at('dw-plan-english').fill('Too late.');
        await press(at('dw-plan-save'));
        await page.getByText(t("That day's puzzle has already started. Choose a later day."), {exact: true}).waitFor();
        await press(at('dw-plan-discard'));
        for (let step = phone ? 2 : 1; step--;) { await press(at('dw-plan-back')); await kept('back'); }
        await page.locator('.dw-plan').waitFor({state: 'detached'});
        await special();
        await at('dw-plan-month').waitFor();
        assert.equal(await cell(0).count(), 0, name + ': today cannot change any more');

        // The next days: the family sees the word, the text in its own language and the picture. A day with a word alone has no card.
        await server.call('june', 'POST', '/api/wordle/guess', {date: day(0), word: 'lunda', guess_count: 0});
        await server.call('fixture', 'POST', '/day/' + day(1));
        await server.call('fixture', 'PUT', '/api/wordle/overrides', {date: day(1), word: 'lunda'});
        await server.call('june', 'GET', '/api/wordle/today');
        await server.call('fixture', 'POST', '/day/' + day(2));
        await press(at('dw-plan-back'));
        await press(at('dw-menu-open'));
        await trouble('cut');
        await press(at('dw-past-open'));
        const again = page.locator('.dw-past-days').getByRole('button', {name: t('Retry'), exact: true});
        await again.waitFor();
        await trouble('none');
        await again.press('Enter');
        await at('dw-day-' + day(0)).waitFor();
        await focused('dw-past-title');
        const card = page.locator('.dw-past .dw-explanation');
        if (phone) await press(at('dw-day-' + day(1)));
        await at('dw-past-day-title').waitFor();
        await page.waitForTimeout(700);
        assert.equal(await card.count(), 0, name + ': nothing to say about the word');
        if (phone) await press(page.locator('.dw-past [data-dw-back]'));
        await press(at('dw-day-' + day(0)));
        await card.locator('img').waitFor();
        assert.equal(await card.locator('.dw-explanation-meanings [lang=hu]').textContent(), 'A madár, amelyet nyáron láttunk.');
        assert.equal(await card.getByText('/lunda/', {exact: true}).count(), 1);
        await shot('family');
        assert.equal(await page.locator('#header-back').evaluate(node => getComputedStyle(node).visibility), 'hidden', name + ': one arrow on Past words as well');
        if (phone) { assert.equal(await back(), true); await focused('dw-day-' + day(0)); }
        assert.equal(await back(), true);
        await page.locator('.dw-past').waitFor({state: 'detached'});
        await focused('dw-menu-open');
        assert.equal(await page.locator('#header-back').evaluate(node => getComputedStyle(node).visibility), 'visible');
        assert.equal(await back(), true, name + ': the next Back leaves the game');
        await page.locator('.daily-wordle').waitFor({state: 'detached'});
        assert.deepEqual(errors, [], name + ': script errors');
        console.log(`${name} ${language}: special days passed`);
    } finally { await browser.close(); }
}

(async () => {
    const {origin, runWithFixture} = require('./support/music_popup_fixture.cjs');
    const only = process.env.PROFILES?.split(',');
    // A server and a host of its own for each device, because a day that somebody has opened stays opened.
    for (const [name, engine, {defaultBrowserType, ...options}] of profiles) {
        if (only && !only.includes(name)) continue;
        const server = await wordleServer();
        process.env.WORDLE_SERVER = server.base;
        try { await runWithFixture(() => check(name, engine, options, origin, server)); }
        finally { server.stop(); }
    }
})().catch(error => { console.error(error); process.exitCode = 1; });

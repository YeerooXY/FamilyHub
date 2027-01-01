'use strict';
// An invitation to watch together, in the app itself: the popup on the home screen, the film that opens where the others are, and every
// call of a room from the film screen through the app to the server's own code (tests/support/watch_together_server.py).
// FAMILYHUB_LANGUAGE=hu runs it in Hungarian, SHOTS=<folder> saves a picture per step, PROFILES=<names> picks devices.
const assert = require('node:assert/strict');
const path = require('node:path');
const {filmOnAClock, until, watchServer} = require('./movies_watch_fixture.cjs');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const language = process.env.FAMILYHUB_LANGUAGE || 'en', hungarian = require('../clients/FamilyHub.App/wwwroot/strings.hu.json');
const t = (text, ...values) => (language === 'hu' ? hungarian[text] ?? assert.fail('no Hungarian text: ' + text) : text)
    .replace(/\{(\d+)\}/g, (_, index) => values[index]);
const film = require('./fixtures/music-popup-host/movie-titles.json').films[0];
const profiles = [
    ['pc-chromium', chromium, {viewport: {width: 1280, height: 720}}],
    ['mac-webkit', webkit, {...devices['Desktop Safari'], viewport: {width: 1440, height: 900}}],
    ['android-360', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 722}}],
    ['iphone-webkit', webkit, {...devices['iPhone 13']}],
];

async function check(name, engine, {defaultBrowserType, ...options}, origin, server, june, second) {
    const browser = await engine.launch();
    let beat;
    try {
        const page = await browser.newPage({...options, serviceWorkers: 'block'}), errors = [];
        page.setDefaultTimeout(9000);
        page.on('pageerror', error => errors.push(String(error)));
        await page.addInitScript(filmOnAClock);
        await page.route(/fixture\.test/, route => /\/(Images|movie-art)\//.test(route.request().url())
            ? route.fulfill({path: path.join(root, 'clients/FamilyHub.App/wwwroot/movie-art/movie.jpg')}) : route.abort());
        const shot = async step => {
            if (!process.env.SHOTS) return;
            await page.waitForTimeout(450); // sheets and bubbles have arrived
            await page.screenshot({path: path.join(process.env.SHOTS, `invite-${language}-${name}-${step}.png`)});
        };
        const press = async (scope, label) => {
            const button = scope.getByRole('button', {name: label, exact: true});
            await button.waitFor();
            return options.hasTouch ? button.tap() : button.click();
        };
        let room;
        const invite = async (item_id, title) => {
            room = (await server.call(june, 'POST', 'rooms', {item_id, type: 'movie', title, position: 600, playing: true})).room;
            await server.call(june, 'POST', room.id + '/invite', {target: 'fixture'});
        };
        const state = async () => (await server.call(june, 'GET', room.id + '/state?since=0&after=0')).room;
        await invite(film.Id, film.Name);
        beat = setInterval(state, 1500);
        await page.goto(origin);
        const popup = page.locator('#watch-invite');
        await popup.waitFor();
        await until('the popup has arrived', () => popup.evaluate(node => node.getAnimations({subtree: true}).every(motion => motion.playState === 'finished')));
        const sender = (await state()).members[0].name;
        assert.equal(await popup.locator('h2').textContent(), t('{0} invites you to watch {1}', sender, film.Name));
        // It lies inside the window, above the row at the bottom, and leaves the focus where it was.
        const at = await popup.evaluate(node => {
            const box = node.getBoundingClientRect(), row = document.querySelector('.sidebar'), join = node.querySelector('#watch-invite-join').getBoundingClientRect();
            return {left: box.left, right: innerWidth - box.right, below: (row?.checkVisibility() && row.getBoundingClientRect().top > innerHeight / 2 ? row.getBoundingClientRect().top : innerHeight) - box.bottom,
                button: [join.width, join.height], top: document.elementFromPoint(join.left + join.width / 2, join.top + join.height / 2)?.id, focused: node.contains(document.activeElement),
                cut: [...node.querySelectorAll('h2, button')].some(part => part.scrollWidth > part.clientWidth + 1)};
        });
        assert.ok(at.left >= 0 && at.right >= 0 && at.below > -1, `${name}: the popup lies in the window: ${JSON.stringify(at)}`);
        assert.ok(at.button[1] >= 44 && at.top === 'watch-invite-join' && !at.focused && !at.cut, `${name}: the popup's button: ${JSON.stringify(at)}`);
        await shot('popup');
        await press(popup, t('Watch together'));

        const player = page.locator('.movie-ui');
        await player.waitFor();
        const together = async () => {
            const now = await state(), at = await page.evaluate(() => { const video = document.querySelector('video'); return video && !video.paused ? video.currentTime : null; });
            return at !== null && Math.abs(at - now.position) < .6 && now;
        };
        const joined = await until(name + ': the film runs where the others are', together);
        assert.deepEqual(joined.members.map(member => [member.profile_id, member.status]), [[june, 'watching'], ['fixture', 'watching']]);
        assert.equal(await popup.count(), 0);
        assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('.movie-ui'))), true, name + ': the focus is in the player');

        const wake = async () => {
            if (!options.hasTouch) { await page.mouse.move(300 + Math.random() * 90, 300); return; }
            if (await player.evaluate(node => node.classList.contains('movie-idle'))) await page.touchscreen.tap(options.viewport.width / 2, options.viewport.height * .62);
        };
        await wake();
        await (options.hasTouch ? page.locator('.movie-watch-crowd').tap() : page.locator('.movie-watch-crowd').click());
        const sheet = page.locator('.movie-watch-sheet');
        await sheet.locator('.movie-watch-person').first().waitFor();
        const rows = await sheet.locator('.movie-watch-person .movie-watch-name').allTextContents();
        assert.ok(rows[0] === t('You') || rows.includes(t('You')), 'the list has the person here: ' + rows);
        await shot('list');
        await press(sheet, t('Close watch together'));
        await wake();
        await press(player, t('Take a break'));
        const rest = await until('the break reaches the others', async () => { const now = await state(); return now.reason === 'break' && now; });
        assert.deepEqual(rest.members.map(member => member.status), ['watching', 'away']);
        await press(player, t("I'm back"));
        await until('the film goes on for everyone', together);
        await wake();
        await press(player, t('Write a message'));
        await page.locator('.movie-watch-write input').fill('Popcorn is ready');
        await page.keyboard.press('Enter');
        await until('the message arrives', async () => (await state()).messages.some(message => message.text === 'Popcorn is ready' && message.profile_id === 'fixture'));
        if (options.hasTouch) assert.equal(await page.locator('.app-tooltip.is-visible').count(), 0, name + ': no hover label after typing on a touch screen');
        await shot('message');
        await wake();
        await press(player, t('Pause'));
        await until('everyone pauses', async () => !(await state()).playing);

        // The credits roll: the screen with what comes next, hearts, and the way into the library and back.
        const {revision} = await state();
        await server.call(june, 'PUT', room.id + '/state', {revision, position: 4000, playing: true, credits: true});
        const end = page.locator('.movie-watch-end'), choosing = page.locator('.movie-choosing');
        await end.waitFor();
        await page.waitForTimeout(700); // presses in the first moment are ignored
        const heart = end.getByRole('radio', {name: t('{0} of 5 hearts', 4)});
        await (options.hasTouch ? heart.tap() : heart.click());
        await until('the hearts are on the server and on the face', async () => await end.locator(`[aria-label="${t('{0}, {1} of 5 hearts', 'Alex', 4)}"]`).count() === 1);
        const kept = await (await fetch(server.base + '/api/movies/ratings?kind=movie&tmdb=' + film.ProviderIds.Tmdb, {headers: {'X-Person': june}})).json();
        assert.deepEqual(kept.family, [{profile_id: 'fixture', name: 'Alex', hearts: 4}]);
        await shot('end');
        const tile = end.locator('.movie-end-tile').first();
        await (options.hasTouch ? tile.tap() : tile.click());
        await choosing.waitFor();
        await until('the others see who chooses', async () => (await state()).members[1]?.status === 'choosing');
        await player.waitFor({state: 'detached'});
        await shot('choosing');
        const lies = await choosing.evaluate(node => {
            const box = node.getBoundingClientRect(), stop = node.querySelector('button').getBoundingClientRect();
            const top = (x, y) => node.contains(document.elementFromPoint(x, y));
            return {inside: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight, size: Math.min(stop.width, stop.height),
                free: top(stop.left + stop.width / 2, stop.top + stop.height / 2) && top(box.left + 12, box.top + box.height / 2), focus: document.activeElement.tagName,
                sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth};
        });
        assert.ok(lies.inside && lies.free && lies.size >= 44 && lies.sideways <= 0 && lies.focus !== 'BODY', `${name}: the bar in the library: ${JSON.stringify(lies)}`);
        await press(choosing, t('Stop choosing'));
        await end.waitFor();
        await until('the others see that nobody chooses', async () => (await state()).members[1]?.status === 'watching');
        await page.waitForTimeout(700);
        await press(end, t('Back to the film'));
        await end.waitFor({state: 'hidden'});
        await wake();
        await page.locator('.movie-ui-back').click();
        await player.waitFor({state: 'detached'});
        await until('the others see that this person left', async () => (await state()).members.length === 1);

        // A film that this device cannot open: the invitation comes on the film screen this time, and the answer is a line there.
        await server.call(june, 'POST', room.id + '/leave');
        june = second; // one person may invite the same person once a minute
        await invite('f'.repeat(32), 'Lost Reel');
        await popup.waitFor();
        await press(popup, t('Watch together'));
        const line = page.getByText(t('{0} could not be opened here.', 'Lost Reel'), {exact: true});
        await line.waitFor();
        await shot('missing');
        await page.waitForFunction(() => document.activeElement !== document.body); // the focus moves with the next frame
        const told = await line.evaluate(node => {
            const box = node.getBoundingClientRect(), top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
            return {seen: node === top || node.contains(top) || top?.contains(node), inside: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight, focus: document.activeElement.tagName};
        });
        assert.ok(told.seen && told.inside && told.focus !== 'BODY', `${name}: the line is on the screen: ${JSON.stringify(told)}`);
        await until('the others see it too', async () => (await state()).members.length === 1);
        assert.deepEqual(errors, [], name + ': script errors');
        console.log(`${name} ${language} ok`);
    } finally {
        clearInterval(beat);
        await browser.close();
    }
}

(async () => {
    const server = await watchServer();
    process.env.WATCH_SERVER = server.base;
    const {origin, runWithFixture} = require('./support/music_popup_fixture.cjs');
    const only = process.env.PROFILES?.split(','), hosts = [['june', 'nell'], ['kit', 'robin'], ['grandma', 'zoe'], ['sam', 'noor']];
    try {
        await runWithFixture(async () => {
            await fetch(origin + '/fixture/startup/movies-titles', {method: 'POST'});
            for (const [index, [name, ...profile]] of profiles.entries())
                if (!only || only.includes(name)) await check(name, ...profile, origin, server, ...hosts[index]);
        });
    } finally { server.stop(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

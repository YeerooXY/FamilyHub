'use strict';
// "Reconnecting to the server" and "The server will restart" lie over the page: no screen moves, starts to scroll or loses a control
// to them (owner, 25 Dec 2026: reconnecting made many screens on the phone scrollable). STRIP_CAPTURE saves a picture per screen.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.STRIP_CAPTURE, only = process.env.STRIP_PROFILES?.split(',');
const texts = process.env.FAMILYHUB_LANGUAGE === 'hu' ? require('../clients/FamilyHub.App/wwwroot/strings.hu.json') : {}, t = text => texts[text] ?? text;
const profiles = [
    ['android-chromium', chromium, {...devices['Pixel 7'], viewport: {width: 412, height: 800}}],
    ['android-360', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 640}}],
    ['iphone-webkit', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 664}}],
    ['phone-landscape', chromium, {viewport: {width: 844, height: 390}, isMobile: true, hasTouch: true}],
    ['windows-chromium', chromium, {viewport: {width: 1280, height: 720}}],
    ['mac-webkit', webkit, {viewport: {width: 1280, height: 800}}],
];
const screens = [
    ['hub', []],
    ['games', ['.hub-games']], ['wordle', ['.hub-games', '#game-wordle']], ['sudoku', ['.hub-games', '#game-sudoku']],
    ['word-families', ['.hub-games', '#game-word-families']], ['shapes', ['.hub-games', '#game-shapes']], ['topple', ['.hub-games', '#game-topple']],
    ['three-heroes', ['.hub-games', '#game-three-heroes']], ['bricks-away', ['.hub-games', '#game-bricks-away']],
    ['fitness-setup', ['.hub-fitness']], ['fitness', ['.hub-fitness']], ['fitness-start', ['.hub-fitness', '#fit-tile-lift']], ['groceries', ['.hub-groceries']], ['movies', ['.hub-movies']], ['files', ['.hub-files']], ['leaderboard', ['.hub-leaderboard']],
    ['music', ['.hub-music']], ['settings', ['#profile-toggle', '#open-settings']],
];

async function check(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark', reducedMotion: 'reduce'}), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const server = async state => { await page.request.post(origin + '/fixture/server-status/' + state); await page.waitForFunction(on => (document.querySelector('#server-restart-status')?.hidden === false) === on, state !== 'none'); };
        const measure = () => page.evaluate(() => {
            const main = document.querySelector('main#content'), root = document.scrollingElement, strip = document.querySelector('.server-strip');
            const shown = node => node.checkVisibility({visibilityProperty: true, opacityProperty: true}) && node.getClientRects().length;
            const box = node => { const {left, top, right, bottom} = node.getBoundingClientRect(); return [left, top, right, bottom].map(Math.round); };
            const inner = [...main.querySelectorAll('*')].filter(node => node.scrollHeight - node.clientHeight > 1 && /auto|scroll/.test(getComputedStyle(node).overflowY) && shown(node)).map(node => node.className + ' ' + (node.scrollHeight - node.clientHeight));
            const text = strip && shown(strip.firstElementChild) ? strip.querySelector('.fh-notice-copy') : null;
            // Everything a person can press or read that the message would lie on, apart from content that scrolls under it.
            const at = text && box(text), under = text ? [...document.querySelectorAll('button, a, input, h1')].filter(node => { if (!shown(node) || strip.contains(node)) return false; const b = box(node); return b[0] < at[2] && b[2] > at[0] && b[1] < at[3] && b[3] > at[1]; }).filter(node => node.id !== 'dw-board-fixture')
                // On phones the message stands in for the title: it covers all of it, never a part.
                .filter(node => { const a = box(strip), b = box(node); return !(node.tagName === 'H1' && a[0] <= b[0] + 40 && a[1] <= b[1] && a[2] >= b[2] && a[3] >= b[3]); }).map(node => node.id || node.getAttribute('aria-label') || node.textContent.trim().slice(0, 30)) : [];
            return {main: main.scrollHeight - main.clientHeight, page: root.scrollHeight - root.clientHeight, wide: root.scrollWidth - root.clientWidth, inner,
                places: [...main.querySelectorAll('button, h1, h2, input')].filter(shown).slice(0, 40).map(node => box(node).join()).join(' '),
                strip: at, under, focus: document.activeElement?.id || document.activeElement?.tagName, cut: text ? [...text.children].some(node => node.scrollWidth > node.clientWidth + 1) || at[0] < 0 || at[2] > innerWidth || at[1] < 0 || at[3] > innerHeight : false, bar: strip && box(strip), scrolls: main.scrollHeight - main.clientHeight > 1};
        });
        for (const [screen, way] of screens) {
            // Movies hides its own "Retry movies" strip while the app reconnects, and that strip replaces the restart message; Fitness fills the window while an exercise is chosen.
            const cardLeaves = screen === 'movies', fullWindow = screen === 'fitness-start';
            if (screen === 'fitness-setup') await page.request.post(origin + '/fixture/fitness/reset');
            if (screen === 'fitness') await page.request.post(origin + '/fixture/fitness/seed/new');
            await page.goto(origin);
            await page.locator('.hub-games').waitFor();
            for (const step of way) await page.locator(step).first().click();
            await page.locator(screen === 'hub' ? '.hub-games' : 'main#content').first().waitFor();
            await page.waitForTimeout(900);
            await page.locator('main#content').focus();
            // The screen has finished loading once nothing on it has moved for a while; Home's buttons come in with its last shelf.
            let before = await measure();
            for (let calm = 0, turn = 0; calm < 3 && turn < 30; turn++) { await page.waitForTimeout(200); const next = await measure(); calm = next.places === before.places && next.main === before.main ? calm + 1 : 0; before = next; }
            if (cardLeaves) {
                // "Can't reach your server" and its button are in sight, not behind the phone's bottom row.
                const retry = await page.locator('#content .service-status[data-server-outage] button').filter({visible: true}).first().evaluate(node => { const box = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)); });
                assert.ok(retry, `${name} ${screen}: the Retry button is covered`);
            }
            await server('reconnecting'); await page.waitForTimeout(250);
            const during = await measure();
            if (capture) await page.screenshot({path: path.join(capture, `${name}-${screen}.png`)});
            await server('restart'); await page.waitForTimeout(150);
            const restart = await measure();
            if (capture && ['shapes', 'music', 'hub', 'movies'].includes(screen)) await page.screenshot({path: path.join(capture, `${name}-${screen}-restart.png`)});
            await server('none');
            for (const [state, now] of [['reconnecting', during], ['restart', restart]]) {
                const say = `${name} ${screen} ${state}`;
                if (process.env.STRIP_REPORT) { const bad = []; if (now.main !== before.main) bad.push(`main scrolls ${before.main} > ${now.main}`); if (now.page !== before.page) bad.push('page scrolls'); if (now.wide > 0) bad.push('sideways'); if (now.places !== before.places) bad.push('moved'); if (now.inner.join() !== before.inner.join()) bad.push('inner ' + now.inner); if (now.cut) bad.push('cut ' + now.strip); if (now.under.length) bad.push('over ' + now.under.join(' / ')); if (now.focus !== before.focus) bad.push('focus'); if (!now.strip) bad.push('no strip'); console.log(say, now.bar?.join(), bad.join('; ') || 'ok'); continue; }
                if (!fullWindow && !(cardLeaves && state === 'restart')) assert.ok(now.strip, `${say}: the message is not on the screen`);
                assert.equal(now.main, before.main, `${say}: the screen scrolls ${now.main}px instead of ${before.main}px`);
                assert.equal(now.page, before.page, `${say}: the page scrolls`);
                assert.equal(now.wide, 0, `${say}: the page scrolls sideways`);
                assert.deepEqual(now.inner, before.inner, `${say}: a part of the screen starts to scroll`);
                if (!cardLeaves) assert.equal(now.places, before.places, `${say}: controls moved`);
                assert.equal(now.cut, false, `${say}: the message is cut off`);
                if (!before.scrolls) assert.deepEqual(now.under, [], `${say}: the message lies on a control`);
                assert.equal(now.focus, before.focus, `${say}: focus moved`);
            }
        }
        assert.deepEqual(errors, []);
        console.log(`${name}${texts.Hint ? ' (Hungarian)' : ''}: ok`);
    } finally { await browser.close(); }
}

runWithFixture(async () => { for (const profile of profiles) if (!only || only.includes(profile[0])) await check(...profile); }).catch(error => { console.error(error); process.exitCode = 1; });

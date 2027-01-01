// How the games site looks: node tests/games_site_looks.cjs [output folder] [pc|narrow|wide|mac|android|iphone|small|all]
// Every window with the emptiest and the fullest room, in English and Hungarian. Checks sideways scroll, cut and touching parts, contrast, small buttons and equal labels.
const assert = require('node:assert/strict'), path = require('node:path'), {pathToFileURL} = require('node:url'), root = path.resolve(__dirname, '..');
const playwright = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]})), {devices} = playwright, site = (process.env.SITE || path.resolve(root, 'games_site')).replaceAll('\\', '/'), out = process.argv[2] || require('node:os').tmpdir(), wanted = process.argv[3] ?? 'all';
const plain = (width, height) => ({viewport: {width, height}}), PROFILES = {
    pc: ['chromium', plain(1280, 720)], narrow: ['chromium', plain(360, 740)], wide: ['chromium', plain(2000, 1200)], mac: ['webkit', {...devices['Desktop Safari'], ...plain(1440, 900)}],
    android: ['chromium', devices['Pixel 7'], devices['Pixel 7 landscape']], iphone: ['webkit', devices['iPhone 14'], devices['iPhone 14 landscape']], small: ['chromium', devices['Galaxy S5'], devices['Galaxy S5 landscape']],
};
const NAMES = ['Bartholomew Long', 'Wilhelmina WWWWW', 'Ödön', 'Mia', 'Kristóf-Benedek', 'iiiiiiii', 'Zoé', 'Alexandrosz', 'Jo', 'Maximilian', 'Szörénke']; // As long as a name can be.
const wait = ms => new Promise(done => setTimeout(done, ms)), found = [];

/** Runs in the page. Returns what is wrong with what can be seen now. */
function faults() {
    const all = [], touch = document.documentElement.classList.contains('touch'), open = document.querySelector('dialog[open]'), place = open ?? document.querySelector('.bar'), seen = one => one.checkVisibility({visibilityProperty: true, opacityProperty: true}) && !one.closest('.unseen'), name = one => (one.getAttribute('aria-label') || one.textContent).trim().replace(/\s+/g, ' ');
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) all.push('the page scrolls sideways');
    const sheet = open?.querySelector('.sheet'), frame = sheet?.getBoundingClientRect(); if (sheet) { if (frame.left < 0 || frame.top < 0 || frame.right > innerWidth + .5 || frame.bottom > innerHeight + .5) all.push('the window is larger than the screen'); if (sheet.scrollWidth > sheet.clientWidth) all.push('the window scrolls sideways'); }
    const controls = [...place.querySelectorAll('button, .choice, input:not([type=radio])')].filter(seen), box = one => one.getBoundingClientRect(), labels = new Map();
    for (const one of controls) {
        const {left, right, width, height} = box(one), says = name(one) || one.id; if (left < -.5 || right > innerWidth + .5) all.push(`beside the screen: ${says}`); if (one.tagName !== 'INPUT' && one.scrollWidth > one.clientWidth + 1 && !one.matches('.heroes .tool')) all.push(`cut: ${says}`);
        if (touch && (width < 43.5 || height < 43.5)) all.push(`small: ${says} ${width.toFixed(0)} × ${height.toFixed(0)}`); if (one.tagName === 'BUTTON') { if (labels.has(says)) all.push(`twice: ${says}`); labels.set(says, one); }
    }
    controls.forEach((a, i) => controls.slice(i + 1).forEach(b => { if (a.contains(b) || b.contains(a) || !!a.closest('#lobby .ends') !== !!b.closest('#lobby .ends')) return; const p = box(a), q = box(b); if (p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1) all.push(`on top of each other: ${name(a)} and ${name(b)}`); }));
    // Contrast of every text with what lies behind it.
    const paint = document.createElement('canvas').getContext('2d', {willReadFrequently: true}), rgb = words => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = words; paint.fillRect(0, 0, 1, 1); const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
    const behind = one => { const list = []; for (let at = one; at; at = at.parentElement) { const [r, g, b, a] = rgb(getComputedStyle(at).backgroundColor); if (a) list.push([r, g, b, a]); if (a === 1) break; } return list.reduceRight((under, [r, g, b, a]) => [r, g, b].map((v, i) => v * a + under[i] * (1 - a)), [12, 24, 36]); };
    const light = ([r, g, b]) => { const [x, y, z] = [r, g, b].map(v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * x + .7152 * y + .0722 * z; };
    const walk = document.createTreeWalker(place, NodeFilter.SHOW_TEXT); for (let node; (node = walk.nextNode());) {
        const one = node.parentElement, words = node.textContent.trim(); if (!words || !seen(one)) continue; const back = behind(one), [r, g, b, a] = rgb(getComputedStyle(one).color), fore = [r, g, b].map((v, i) => v * a + back[i] * (1 - a)), [x, y] = [light(fore), light(back)], ratio = (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
        if (ratio < 4.5) all.push(`contrast ${ratio.toFixed(1)}: ${words.slice(0, 40)}`); if (words.includes('\u00b7')) all.push(`middle dot: ${words}`);
        const {scrollWidth, clientWidth} = one; if (clientWidth && scrollWidth > clientWidth + 1 && getComputedStyle(one).textOverflow !== 'ellipsis') all.push(`cut: ${words.slice(0, 40)}`);
    }
    return [...new Set(all)];
}

(async () => {
    const {makeSite} = await import(pathToFileURL(site + '/local.mjs')), here = makeSite(), rooms = []; await new Promise(done => here.server.listen(0, '127.0.0.1', done)); const at = `localhost:${here.server.address().port}`;
    /** Somebody who is only in the room. */
    const guest = (code, name) => new Promise(done => { const one = new WebSocket(`ws://${at}/room/${code}`); one.onopen = () => one.send(JSON.stringify({t: 'hi', v: 2, name, key: 'guest-' + name})); one.onmessage = event => { if (JSON.parse(event.data).t === 'you') done(one); }; rooms.push(one); });
    async function round(browser, label, options, language) {
        const context = await browser.newContext({...options, locale: language === 'hu' ? 'hu-HU' : 'en-GB'}), page = await context.newPage(); page.setDefaultTimeout(6000); page.on('pageerror', error => found.push(`${label}: ${error.message}`));
        const shot = async name => { await page.waitForTimeout(230); for (const fault of await page.evaluate(faults)) found.push(`${label} ${name}: ${fault}`); await page.screenshot({path: `${out}/l-${label}-${name}.png`, caret: 'initial'}); }, phase = (what, hidden) => page.waitForFunction(([what, hidden]) => (GAME.shown || '') === what && (!hidden || GAME.running), [what, hidden]);
        await page.goto(`http://${at}/#ABCDEF`); await phase('welcome'); await shot('0-link'); await page.goto('about:blank'); await page.goto(`http://${at}/`); await page.fill('#name', 'Bartholomew Long'); await page.fill('#code', 'QQQQQ2'); await page.click('#by-code button'); await page.waitForSelector('#wrong:not([hidden])'); await shot('1-welcome');
        await page.click('#together'); await phase('lobby'); await shot('2-lobby-one'); const code = await page.evaluate(() => GAME.code), room = here.rooms.get(code).room; for (const name of NAMES.slice(0, 5)) await guest(code, name); await wait(400); const lines = rooms.slice(-5);
        await page.waitForFunction(() => document.querySelectorAll('.card').length === 5 && !document.getElementById('watching').hidden); await shot('3-lobby-many'); await page.click('#go'); await phase('', true); await page.waitForTimeout(2000); await shot('4-game'); await page.click('#whole'); await shot('5-whole'); await page.click('#whole');
        for (const name of NAMES.slice(5)) await guest(code, name); await page.click('#pause'); await phase('menu'); await page.waitForFunction(() => document.querySelectorAll('.people li').length === 12); await shot('6-menu-host');
        const me = room.pack().host, other = room.pack().people[1].n; await page.evaluate(n => GAME.act('lead', n), other); await page.waitForFunction(() => !GAME.device.host); await shot('7-menu-guest'); lines[0].send(JSON.stringify({t: 'on'})); await phase('', true); await page.click('#pause'); await phase('menu'); await shot('8-menu-running');
        lines[0].send(JSON.stringify({t: 'won', run: room.pack().run, at: 9000, time: 251000, gems: 17, falls: 128, resets: 11})); await phase('done'); await shot('9-done-guest'); lines[0].send(JSON.stringify({t: 'lead', n: me})); await page.waitForFunction(() => GAME.device.host); await shot('a-done-host');
        lines[0].send(JSON.stringify({t: 'lead', n: other})); await page.click('#change'); await phase('lobby'); await page.evaluate(n => GAME.act('lead', n), other); await page.waitForFunction(() => !GAME.device.host); await shot('b-lobby-guest');
        for (const one of rooms.splice(0)) one.close(); await context.close();
    }
    const names = wanted === 'all' ? Object.keys(PROFILES) : [wanted];
    for (const name of names) {
        const [engine, ...sets] = PROFILES[name], browser = await playwright[engine].launch(), from = Date.now(), jobs = sets.flatMap((options, i) => ['en', 'hu'].map(language => [`${name}${sets.length > 1 ? ['-up', '-side'][i] : ''}-${language}`, options, language]));
        for (const [label, options, language] of jobs) await round(browser, label, options, language); await browser.close(); console.log(`${name}: ${jobs.length * 12} pictures, ${((Date.now() - from) / 1000).toFixed(0)} s`);
    }
    here.stop(); for (const fault of found) console.log('  ' + fault); assert.equal(found.length, 0, `${found.length} faults`); process.exit(0);
})().catch(error => { if (!found.length) console.error(error); else console.error(error.message); process.exit(1); });

// The games site with several people: node tests/games_site.cjs [output folder] [chromium|webkit] [people|trouble|touch|frame|slow]
// It starts games_site/local.mjs on this PC only. Without a part all of them run, two at a time.
const assert = require('node:assert/strict'), path = require('node:path'), {createServer} = require('node:http'), net = require('node:net'), {pathToFileURL} = require('node:url'), root = path.resolve(__dirname, '..');
const engines = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const site = (process.env.SITE || path.resolve(root, 'games_site')).replaceAll('\\', '/'), out = process.argv[2] || require('node:os').tmpdir(), engine = process.argv[3] || 'chromium', only = process.argv[4];
const RULES = require(site + '/public/rules.js'), MAPS = require(site + '/public/maps.js'), ROOM = require(site + '/public/room.js'), PROOFS = require(site + '/maker/proofs.json'), {lengthen} = require(site + '/maker/build.cjs');
const wait = ms => new Promise(done => setTimeout(done, ms)), wrong = [], asked = new Set(); let photos = 0;

(async () => {
    const {makeSite} = await import(pathToFileURL(site + '/local.mjs')), browser = await engines[engine].launch();
    const serve = async (options, port = 0) => { const one = makeSite(options); await new Promise(done => one.server.listen(port, '127.0.0.1', done)); one.base = `http://localhost:${one.server.address().port}/`; return one; };
    /** Somebody with a browser of their own. */
    const person = async (more = {}) => {
        const context = await browser.newContext({viewport: {width: 1280, height: 720}, locale: 'en-GB', ...more}), page = await context.newPage(); page.setDefaultTimeout(5000);
        page.on('pageerror', error => wrong.push(error.message)); page.on('console', one => { if (one.type() === 'error' && !/WebSocket|ERR_CONNECTION|Could not connect/.test(one.text()) && !(photos && /apply a stylesheet/.test(one.text()))) wrong.push(one.text()); }); page.on('request', one => asked.add(new URL(one.url()).host)); page.on('websocket', one => asked.add(new URL(one.url()).host));
        return page;
    };
    /** Closes the pages before their server. Otherwise their tries to come back hold up the other pages of Safari's engine for seconds. */
    const end = async (here, ...pages) => { for (const page of pages) await page.context().close(); here.stop(); };
    const look = page => page.evaluate(() => {
        const {device, shown, running} = GAME, room = device?.room, one = document.activeElement, seen = id => { const place = document.getElementById(id); return place.hidden || id === 'note' && !place.classList.contains('on') ? '' : place.textContent; };
        return {shown, running, focus: one.id || one.dataset.hero || one.name || one.tagName, phase: room?.phase, size: room?.size, day: room?.day, hero: room?.heroes.indexOf(device.me), me: device?.me, host: device?.host, people: room?.people.map(one => one.name + (one.on ? '' : ' away')), run: room?.run, note: seen('note'), said: document.getElementById('status').textContent, trouble: seen('trouble'), wrong: seen('wrong'), at: device?.match?.at};
    });
    const until = async (page, test, what) => { for (let i = 0; i < 160; i++) { const now = await look(page); if (now.focus === 'BODY') throw new Error('the focus fell to the page while waiting for: ' + what); if (test(now)) return now; await wait(50); } throw new Error(`waited in vain for: ${what}\n${JSON.stringify(await look(page))}`); };
    const enter = async (page, address, name) => { await page.goto(address); await page.fill('#name', name); await page.keyboard.press('Enter'); return until(page, now => now.shown === 'lobby', name + ' in the lobby'); };
    const place = page => page.evaluate(() => Object.fromEntries(Object.entries(GAME.device.match.state.heroes).map(([name, {x, y}]) => [name, [x, y]])));
    /** Waits until the game is certain up to now, then compares what everybody sees. */
    const same = async (pages, what) => { await wait(1500); const all = await Promise.all(pages.map(place)); for (const one of all) assert.deepEqual(one, all[0], what); return all[0]; };
    // For its pictures the test tool puts a style sheet of its own into Safari's engine, which the page's rules refuse.
    const shot = async (page, name) => { photos++; await page.screenshot({path: `${out}/g-${name}.png`, caret: 'initial'}); await wait(30); photos--; };
    /** Puts the game of a room to its last step but one. */
    const finish = one => { const room = one.room.pack(), map = MAPS[room.size][room.day], state = RULES.start(map), tape = lengthen(map.heroes, PROOFS[room.size][room.day]); for (const [hero, keys] of tape) RULES.step(state, map, {[hero]: keys}); state.done = false; Object.assign(room, {from: {at: tape.length, sum: '', game: {at: tape.length, state, keys: map.heroes.map(() => 0), undo: null}}, log: [], last: [], base: performance.now() - (tape.length + 1) / ROOM.PACE}); };

    const parts = {
        async people() {
            const here = await serve(), [a, b, c] = await Promise.all([person(), person(), person({viewport: {width: 1000, height: 700}})]);
            await a.goto(here.base); await until(a, now => now.focus === 'name', 'the field for the name'); await a.keyboard.press('Enter'); assert.equal((await look(a)).shown, 'welcome');
            let now = await enter(a, here.base, 'Anna'); assert.equal(now.focus, 'go'); const link = await a.inputValue('#link'), code = link.slice(-6); assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
            now = await enter(b, link, 'Anna'); assert.equal(now.focus, 'lobby-title'); assert.deepEqual(now.people, ['Anna', 'Anna 2']); assert.equal(await b.locator('#go').isVisible(), false);
            // With the code: a wrong one first.
            await c.goto(here.base); await c.fill('#name', 'Csaba'); await c.fill('#code', 'no'); await c.keyboard.press('Enter'); now = await look(c); assert.ok(now.wrong.includes('six letters') && now.focus === 'code');
            await c.fill('#code', 'zzzzz2'); await c.keyboard.press('Enter'); now = await until(c, now => now.wrong.includes('no room with this code'), 'a room that is not there'); assert.equal(now.shown, 'welcome'); assert.equal(here.rooms.get('ZZZZZ2')?.room.pack().people.length ?? 0, 0);
            await c.fill('#code', ` ${code.toLowerCase()} `); await c.click('#by-code button'); now = await until(c, now => now.shown === 'lobby', 'Csaba in the lobby'); assert.equal(now.size, 3); await until(a, now => now.said === 'Csaba is here.' && !now.note, 'Csaba read out');
            // Who plays what: a tap on somebody's hero swaps both.
            await b.click('.card[data-hero=ember]'); await Promise.all([until(a, now => now.hero === 1, 'swapped'), until(b, now => now.hero === 0, 'swapped')]); await a.focus('.card[data-hero=quartz]'); await a.keyboard.press('Enter'); await until(c, now => now.hero === 1, 'swapped again'); assert.equal((await look(a)).focus, 'quartz');
            await a.focus('input[name=size]:checked'); await a.keyboard.press('ArrowRight'); await a.keyboard.press('ArrowRight'); await Promise.all([a, b, c].map(page => until(page, now => now.size === 2, 'two heroes'))); assert.equal((await look(a)).focus, 'size'); await shot(a, 'lobby-watcher');
            const without = (await Promise.all([a, b, c].map(look))).filter(one => one.hero < 0); assert.equal(without.length, 1); assert.match(await b.textContent('#watching'), /^Watching: /);
            await a.check('input[name=size][value=auto]', {force: true}); await until(b, now => now.size === 3, 'one hero for each'); await a.check('input[name=day][value="3"]', {force: true}); await until(b, now => now.day === 3, 'another map'); await shot(b, 'lobby-guest');
            await a.focus('#go'); await a.keyboard.press('Enter'); await Promise.all([a, b, c].map(page => until(page, now => now.running && now.focus === 'room' && now.at > 2, 'the game')));
            // All three move at the same time and end at the same places on every screen.
            const from = await place(a); await Promise.all([a.keyboard.down('ArrowRight'), b.keyboard.down('KeyD'), c.keyboard.down('ArrowRight')]); await wait(260); await b.keyboard.press('Space'); await wait(160); await Promise.all([a.keyboard.up('ArrowRight'), b.keyboard.up('KeyD'), c.keyboard.up('ArrowRight')]);
            const to = await same([a, b, c], 'after running together'); assert.ok(Object.keys(to).every(name => to[name][0] !== from[name][0])); await shot(a, 'three-play');
            const mine = (await look(a)).hero, taken = (mine + 1) % 3; await a.keyboard.press(String(taken + 1)); now = await look(a); assert.ok(now.hero === mine && / plays /.test(now.note)); await a.click('#whole'); assert.equal((await look(a)).focus, 'room'); await a.keyboard.press('m');
            // The menu of a guest leaves the game running; the host stops it for everybody.
            await b.click('#pause'); now = await look(b); assert.ok(now.shown === 'menu' && now.focus === 'go-on'); const time = now.at; await wait(200); assert.ok((await look(b)).at > time && (await look(a)).running); await b.keyboard.press('Escape'); assert.ok((await look(b)).running);
            await a.keyboard.press('p'); await Promise.all([a, b, c].map(page => until(page, now => now.shown === 'menu', 'the pause'))); assert.equal((await look(b)).focus, 'menu-title'); assert.equal(await b.locator('#go-on').isVisible(), false); await b.keyboard.press('Escape'); await b.keyboard.press('Escape'); await wait(80); assert.equal((await look(b)).shown, 'menu'); await shot(a, 'pause-host'); await shot(b, 'pause-guest');
            await a.keyboard.press('Enter'); await Promise.all([a, b].map(page => until(page, now => now.running && now.focus === 'room', 'going on')));
            // Reset, undo, and a guest who asks for it.
            await wait(1700); const before = await same([a, b, c], 'before the reset'); await b.click('#reset'); await until(a, now => /asks for a reset/.test(now.note), 'the request'); await a.keyboard.press('Backspace'); await until(b, now => now.note === 'The map is reset.', 'the reset'); assert.notDeepEqual(await place(b), before);
            await a.click('#undo'); await until(b, now => now.note === 'The reset is taken back.', 'the undo'); assert.equal((await look(a)).focus, 'room'); assert.deepEqual(await same([a, b, c], 'after the undo'), before);
            // Somebody leaves; the free hero can be taken and given back.
            const left = (await look(c)).hero; await c.click('#pause'); await c.click('#menu [data-leave]'); now = await until(c, now => now.shown === 'welcome', 'outside'); assert.equal(now.phase, undefined); await until(b, now => now.note === 'Csaba left.', 'the note'); await b.keyboard.press(String(left + 1)); await until(b, now => now.hero === left, 'the free hero'); await b.keyboard.press('q'); await until(b, now => now.hero !== left && now.hero >= 0, 'the next free hero');
            // Another host.
            await a.keyboard.press('p'); await until(a, now => now.shown === 'menu', 'the pause'); await a.click('.people button:visible:has-text("Make host")'); await until(b, now => now.host && now.note === 'You are the host now.', 'the new host'); now = await until(a, now => !now.host, 'Anna as a guest'); assert.equal(now.focus, 'menu-title'); await b.click('#end'); await Promise.all([a, b].map(page => until(page, now => now.shown === 'lobby', 'the lobby')));
            // The end of a map.
            await b.focus('#go'); await b.keyboard.press('Enter'); await until(a, now => now.running && now.at > 2, 'the next game'); const one = here.rooms.get(code); finish(one); await Promise.all([a, b].map(page => page.evaluate(() => GAME.line.send({t: 'again'})))); await Promise.all([a, b].map(page => until(page, now => now.shown === 'done', 'the result')));
            assert.equal((await look(b)).focus, 'next'); assert.equal((await look(a)).focus, 'done-title'); assert.match(await a.textContent('#next-by'), /starts the next map/); await shot(a, 'done-guest'); await shot(b, 'done-host'); await b.keyboard.press('Enter'); now = (await Promise.all([a, b].map(page => until(page, now => now.running, 'the next map'))))[0]; assert.equal(now.day, 4);
            // Out of the room.
            await b.keyboard.press('p'); await until(b, now => now.shown === 'menu', 'the pause'); await b.click('.people button:visible:has-text("Remove")'); now = await until(a, now => now.shown === 'welcome', 'removed'); assert.match(now.wrong, /removed you/); assert.equal(await a.locator('#by-code').isVisible(), true); assert.equal((await look(b)).focus, 'menu-title');
            await end(here, a, b, c); return 'three people: joining, swapping, playing, pause, reset, leaving, another host, the end of a map';
        },
        async trouble() {
            let here = await serve(); const port = here.server.address().port, [a, b] = await Promise.all([person(), person()]); await enter(a, here.base, 'Anna'); const link = await a.inputValue('#link'), code = link.slice(-6); await enter(b, link, 'Ben');
            await a.click('#go'); await until(b, now => now.running && now.at > 2, 'the game'); const {hero, me} = await look(b);
            // The line breaks and comes back.
            [...here.lines][1].close(1001); await until(b, now => /Connection lost/.test(now.trouble) || now.running, 'the notice'); let now = await until(b, now => now.running && !now.trouble, 'the line'); assert.deepEqual([now.hero, now.me], [hero, me]);
            await b.keyboard.down('ArrowRight'); await wait(300); await b.keyboard.up('ArrowRight'); await same([a, b], 'after the break');
            // Loading the page again leads straight back into the game.
            await b.reload(); now = await until(b, now => now.running, 'the game after loading again'); assert.deepEqual([now.hero, now.me, now.people.length], [hero, me, 2]); await same([a, b], 'after loading again');
            // Back opens the menu in a game, closes it, and leaves only from the lobby.
            await b.goBack().catch(() => {}); now = await until(b, now => now.shown === 'menu', 'the menu with Back'); await b.goBack().catch(() => {}); await until(b, now => now.running, 'the game with Back');
            // The host closes the browser: the other one takes over after a moment.
            await a.context().close(); await until(b, now => now.people[0] === 'Anna away', 'Anna away'); now = await until(b, now => now.host, 'the new host'); assert.equal(now.note, 'You are the host now.');
            // Alone in the room, the game waits while you look away.
            await b.evaluate(() => dispatchEvent(new Event('blur'))); await until(b, now => now.shown === 'menu', 'the pause'); await b.click('#end'); await until(b, now => now.shown === 'lobby', 'the lobby');
            // The server is gone for a moment. Whoever only joined learns that the room is no longer there.
            here.stop(); await until(b, now => /Connection lost/.test(now.trouble), 'the notice'); await shot(b, 'lost'); await wait(200); here = await serve({}, port); now = await until(b, now => now.shown === 'welcome', 'the start'); assert.match(now.wrong, /no room with this code/);
            await b.click('#together'); await until(b, now => now.shown === 'lobby', 'a new room'); await b.goBack().catch(() => {}); await until(b, now => now.shown === 'welcome', 'the start with Back');
            await b.click('#alone'); await until(b, now => now.shown === 'lobby', 'alone'); assert.equal(await b.locator('#link-line').isVisible(), false); await b.click('#go'); now = await until(b, now => now.running, 'alone in the game'); assert.equal(now.size, 2);
            await end(here, b); return 'a broken line, loading again, Back, a host who is gone, a server that is gone, alone';
        },
        async touch() {
            const here = await serve(), phone = engines.devices[engine === 'webkit' ? 'iPhone 14 landscape' : 'Pixel 7 landscape'], page = await person({...phone, locale: 'hu-HU'}), other = await person(); await page.goto(here.base); await page.waitForTimeout(100);
            assert.equal(await page.textContent('#welcome-title'), 'Három hős'); let now = await look(page); assert.equal(now.focus, 'welcome-title'); // No keyboard jumps up by itself.
            await page.fill('#name', 'Dóra'); await page.tap('#together'); await until(page, now => now.shown === 'lobby', 'the lobby'); await enter(other, `${here.base}#${await page.evaluate(() => GAME.code)}`, 'Ede'); await page.tap('.card[data-hero=tide]'); await until(page, now => now.hero === 1, 'Tide'); await shot(page, 'phone-lobby'); await page.tap('#go'); await until(page, now => now.running && now.at > 2, 'the game');
            assert.equal(await page.locator('#pads').isVisible(), true); assert.equal(await page.locator('.bar kbd').first().isVisible(), false);
            const finger = (type, id, bits, dx = 0) => page.evaluate(([type, id, bits, dx]) => { const pads = document.getElementById('pads'), box = pads.querySelector(`[data-bits="${bits}"]`).getBoundingClientRect(); pads.dispatchEvent(new PointerEvent(type, {pointerId: id, pointerType: 'touch', bubbles: true, cancelable: true, clientX: box.left + box.width / 2 + dx, clientY: box.top + box.height / 2})); }, [type, id, bits, dx]);
            const x = async () => (await place(page)).tide[0], y = async () => (await place(page)).tide[1], first = await x(), ground = await y();
            await finger('pointerdown', 1, 2); await wait(300); const second = await x(); assert.ok(second > first, 'to the right'); await finger('pointerdown', 2, 4); await wait(120); assert.ok(await y() < ground, 'running and jumping'); await finger('pointerup', 2, 4);
            await finger('pointermove', 1, 1); await wait(900); assert.ok(await x() < second + 600, 'the thumb slides to the left'); await finger('pointerup', 1, 1); await wait(500); const rest = await x(); await wait(200); assert.equal(await x(), rest); await shot(page, 'phone-game');
            await page.tap('#pause'); await until(page, now => now.shown === 'menu', 'the menu'); assert.equal(await page.locator('#menu-reset').isVisible(), true); await page.tap('#menu-reset'); await until(page, now => now.running, 'the game after the reset'); await until(other, now => now.note === 'The map is reset.', 'the reset');
            await same([page, other], 'after the reset'); await end(here, page, other); return 'a phone: thumbs, sliding, two fingers, reset in the menu, Hungarian';
        },
        async frame() {
            // As inside Discord: the page lies in a frame of another site, which allows nothing but the page's own address.
            const here = await serve({headers: {'Content-Security-Policy': "default-src 'self'; connect-src 'self' ws:; img-src 'self' data:"}}), outside = createServer((_, answer) => { answer.writeHead(200, {'Content-Type': 'text/html'}); answer.end(`<!doctype html><title>Outside</title><style>body{margin:0}iframe{width:100vw;height:100vh;border:0}</style><iframe src="${here.base}"></iframe>`); });
            await new Promise(done => outside.listen(0, '127.0.0.1', done)); const page = await person(); asked.clear(); await page.goto(`http://127.0.0.1:${outside.address().port}/`); const inner = page.frames()[1]; await inner.waitForSelector('#welcome[open]'); await inner.fill('#name', 'Fanni'); await inner.click('#together'); await inner.waitForSelector('#lobby[open]'); await inner.click('#go'); await inner.waitForFunction(() => GAME.running && GAME.device.match?.at > 2);
            const first = await inner.evaluate(() => GAME.device.match.state.heroes.ember.x); await page.keyboard.down('ArrowRight'); await wait(300); await page.keyboard.up('ArrowRight'); assert.ok(await inner.evaluate(() => GAME.device.match.state.heroes.ember.x) > first); assert.deepEqual([...asked].filter(host => !host.startsWith('localhost') && !host.startsWith('127.0.0.1')), []);
            outside.close(); await end(here, page); return 'inside a frame of another site';
        },
    };
    /** Two people far apart: every message takes 90 to 130 ms each way. */
    parts.slow = async () => {
        const here = await serve(), delay = (from, to) => { let due = 0; from.on('data', data => { due = Math.max(due, performance.now() + 90 + Math.random() * 40); setTimeout(() => { if (!to.destroyed) to.write(data); }, due - performance.now()); }); from.on('error', () => {}); from.on('close', () => setTimeout(() => to.destroy(), 200)); };
        const far = net.createServer(one => { const other = net.connect(here.server.address().port, '127.0.0.1'); delay(one, other); delay(other, one); }); await new Promise(done => far.listen(0, '127.0.0.1', done)); const base = `http://localhost:${far.address().port}/`, [a, b] = await Promise.all([person(), person()]);
        await enter(a, base, 'Anna'); await enter(b, await a.inputValue('#link'), 'Ben'); await a.click('#go'); await Promise.all([a, b].map(page => until(page, now => now.running && now.at > 2, 'the game'))); const start = await place(a);
        for (let i = 0; i < 3; i++) { const from = (await place(a)).ember[0]; await a.keyboard.down('ArrowRight'); await wait(110); assert.ok((await place(a)).ember[0] > from, 'your own hero moves at once'); await b.keyboard.down('ArrowRight'); await wait(180); await a.keyboard.press('Space'); await a.keyboard.up('ArrowRight'); await b.keyboard.up('ArrowRight'); await wait(150); }
        const last = await same([a, b], 'over a slow line'); assert.notDeepEqual(last, start); await a.keyboard.press('p'); await until(b, now => now.shown === 'menu', 'the pause'); await same([a, b], 'in the pause'); await a.keyboard.press('Enter'); await Promise.all([a, b].map(page => until(page, now => now.running, 'going on'))); await same([a, b], 'after the pause');
        await end(here, a, b); far.close(); return 'two people over a slow line';
    };
    const work = async name => { const from = Date.now(); console.log(`${engine}, ${await parts[name]()} (${((Date.now() - from) / 1000).toFixed(0)} s)`); };
    if (only) await work(only); else { await Promise.all([work('people'), work('touch')]); await Promise.all([work('trouble'), work('frame').then(() => work('slow'))]); }
    assert.deepEqual(wrong, []); assert.deepEqual([...asked].filter(host => !/^(localhost|127\.0\.0\.1)(:|$)/.test(host)), [], 'nothing is loaded from elsewhere'); await browser.close(); console.log('all passed in', engine); process.exit(0);
})().catch(error => { console.error(error); process.exit(1); });

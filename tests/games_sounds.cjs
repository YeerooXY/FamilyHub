// What the games site lets you hear: node tests/games_sounds.cjs [chromium|webkit]
// Safari's engine for Windows plays nothing, so there only the order of the sounds is checked, not the recordings.
const assert = require('node:assert/strict'), path = require('node:path'), {pathToFileURL} = require('node:url'), root = path.resolve(__dirname, '..');
const engines = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]})), site = (process.env.SITE || path.resolve(root, 'games_site')).replaceAll('\\', '/'), engine = process.argv[2] || 'chromium';
const RULES = require(site + '/public/rules.js'), MAPS = require(site + '/public/maps.js'), PROOFS = require(site + '/maker/proofs.json'), {lengthen} = require(site + '/maker/build.cjs');
const wait = ms => new Promise(done => setTimeout(done, ms)), wrong = [];

(async () => {
    const {makeSite} = await import(pathToFileURL(site + '/local.mjs')), here = makeSite(); await new Promise(done => here.server.listen(0, '127.0.0.1', done)); const base = `http://localhost:${here.server.address().port}/`;
    const browser = await engines[engine].launch();
    const person = async (address = base) => { const page = await (await browser.newContext({viewport: {width: 1280, height: 720}, locale: 'en-GB'})).newPage(); page.setDefaultTimeout(6000); page.on('pageerror', error => wrong.push(error.message)); await page.goto(address); return page; };
    const log = page => page.evaluate(() => GAME.sounds.log.splice(0)), until = async (page, test, what) => { for (let i = 0; i < 120; i++) { if (await page.evaluate(test)) return; await wait(50); } throw new Error(`waited for ${what}: ${await page.evaluate(() => JSON.stringify([GAME.shown, GAME.code, document.getElementById('wrong').textContent, document.activeElement.id, GAME.sounds.log.slice(-9)]))}`); };
    const running = page => until(page, () => GAME.running && GAME.device.match?.at > 5, 'the game');

    // Everything that can happen in a map has a sound, and every sound has a recording.
    const events = new Map(); for (const size in MAPS) Object.entries(MAPS[size]).forEach(([day, map]) => { const state = RULES.start(map); for (const [hero, keys] of lengthen(map.heroes, PROOFS[size][day])) { RULES.step(state, map, {[hero]: keys}); for (const one of state.events) events.set(one.what, one); } });
    for (const what of ['pool', 'spikes', 'ball']) events.set(what, {what, who: 'ember'});
    const a = await person(); await a.click('#alone'); await until(a, () => GAME.shown === 'lobby', 'the lobby'); await wait(120); assert.deepEqual(await log(a), ['button']);
    await a.click('#go'); await running(a); assert.ok((await log(a)).includes('start'));
    const silent = await a.evaluate(all => { const {match, map} = GAME.device, none = []; all.forEach((one, i) => { const old = GAME.sounds.log.length; GAME.sounds.fresh(); GAME.sounds.heard([one], i * 100, 0, map, match.state, 'ember'); if (GAME.sounds.log.length === old) none.push(one.what); }); GAME.sounds.log.length = 0; return none; }, [...events.values()]);
    assert.ok(events.size > 18, [...events.keys()].join()); assert.deepEqual(silent, [], 'these make no sound'); console.log(engine, events.size, 'kinds of events are heard');
    await until(a, () => !!globalThis.SOUNDS, 'the recordings'); assert.deepEqual(await a.evaluate(() => GAME.sounds.names.filter(name => !SOUNDS[name])), []);
    if (engine === 'chromium') await until(a, () => GAME.sounds.ready.length === GAME.sounds.names.length, 'every recording to be read');

    // A jump and its landing, a fall in the menu's silence, a reset, and one tick for a button.
    await wait(300); await log(a); await a.keyboard.press('Space', {delay: 200}); await wait(900); const jump = await log(a); assert.equal(jump.length, 2, jump.join()); assert.match(jump[0], /^jump-/); assert.equal(jump[1], 'land');
    await a.keyboard.press('Backspace'); await wait(300); assert.deepEqual(await log(a), ['reset']); await a.keyboard.press('p'); await until(a, () => GAME.shown === 'menu', 'the menu'); await wait(150); assert.deepEqual(await log(a), ['button']);

    // Off: silent, said on the button, kept on the device, and the focus stays.
    await a.focus('#menu [data-sound]'); assert.equal(await a.textContent('#menu [data-sound]'), 'Sound: on'); await a.keyboard.press('Enter'); assert.equal(await a.textContent('#menu [data-sound]'), 'Sound: off'); assert.ok(await a.evaluate(() => document.activeElement.matches('#menu [data-sound]')));
    await wait(150); await a.click('#go-on'); await running(a); await a.keyboard.press('Space', {delay: 150}); await wait(700); assert.deepEqual(await log(a), []);
    await a.reload(); assert.equal(await a.textContent('#welcome [data-sound]'), 'Sound: off'); await a.focus('#welcome [data-sound]'); await a.keyboard.press('Space'); assert.equal(await a.textContent('#welcome [data-sound]'), 'Sound: on'); await wait(150); assert.deepEqual(await log(a), ['button']);
    await a.click('#welcome [data-language]'); assert.equal(await a.textContent('#welcome [data-sound]'), 'Hang: be'); await a.context().close();

    // Two people: each press of the other is heard once, although it always arrives late.
    const b = await person(); await b.fill('#name', 'Bea'); await b.keyboard.press('Enter'); await until(b, () => GAME.shown === 'lobby', 'the lobby'); await wait(150); await log(b); const c = await person(await b.inputValue('#link')); await c.fill('#name', 'Cili'); await c.keyboard.press('Enter'); await until(c, () => GAME.shown === 'lobby', 'the lobby');
    await until(b, () => GAME.sounds.log.includes('join'), 'the guest to be heard'); await b.click('#go'); await Promise.all([running(b), running(c)]); await wait(400); await Promise.all([log(b), log(c)]);
    const who = await c.evaluate(() => 'jump-' + RULES.NAMES[GAME.device.hero]); for (let i = 0; i < 4; i++) { await c.keyboard.press('Space', {delay: 120}); await wait(900); }
    for (const page of [b, c]) { const all = await log(page); assert.equal(all.filter(one => one === who).length, 4, all.join()); assert.equal(all.filter(one => one === 'land').length, 4, all.join()); }
    await c.close(); await until(b, () => GAME.sounds.log.includes('leave'), 'the guest to leave');
    await b.context().close(); await browser.close(); here.stop(); assert.deepEqual(wrong, []); console.log(engine, 'passed'); process.exit(0);
})().catch(error => { console.error(error.message, wrong); process.exit(1); });

// The heroes game for one person, opened as a file: node tests/three_heroes_maps.cjs [output folder] [chromium|webkit]
// Sizes, focus, the choice of team and map, whole map, reset with undo, pause, and a map finished by the page itself.
const assert = require('node:assert/strict'), path = require('node:path'), root = path.resolve(__dirname, '..');
const engines = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const site = (process.env.SITE || path.resolve(root, 'games_site')).replaceAll('\\', '/'), out = process.argv[2] || require('node:os').tmpdir(), engine = process.argv[3] || 'chromium';
const PROOFS = require(site + '/maker/proofs.json'), {lengthen} = require(site + '/maker/build.cjs'), TEAM = ['ember', 'tide', 'quartz', 'volt', 'gale'];
(async () => {
    const browser = await engines[engine].launch(), wrong = [];
    const open = async (size, more = {}) => { const page = await browser.newPage({viewport: size, locale: 'en-GB', ...more}); page.on('pageerror', e => wrong.push(e.message)); page.on('console', m => m.type() === 'error' && wrong.push(m.text())); await page.goto('file:///' + site + '/public/index.html'); await page.waitForSelector('#lobby[open]'); return page; };
    const shot = (page, name) => page.screenshot({path: `${out}/m-${name}.png`, caret: 'initial'});
    const look = page => page.evaluate(() => {
        const {device, whole, running, shown} = GAME, {room, match, map} = device, name = map?.heroes[device.hero], one = document.activeElement;
        return {focus: one.id || one.dataset.hero || one.name || one.tagName, side: document.documentElement.scrollWidth - document.documentElement.clientWidth, down: document.documentElement.scrollHeight - innerHeight, running, whole, shown, team: room.size, day: room.day, chosen: name, x: name && match.state.heroes[name].x / RULES.U, resets: match?.state.resets, time: match?.state.time};
    });
    /** Puts the game to the moment after these steps of a stored solution. open: as if the last hero had not arrived yet. */
    const jump = (page, list, open = false) => page.evaluate(([list, open]) => {
        const {map} = GAME.device, room = GAME.line.room.pack(), state = RULES.start(map); for (const [hero, keys] of list) if (!state.done) RULES.step(state, map, {[hero]: keys}); if (open) state.done = false;
        Object.assign(room, {from: {at: list.length, sum: '', game: {at: list.length, state, keys: map.heroes.map(() => 0), undo: null}}, log: [], last: [], base: performance.now() - (list.length + 1) / ROOM.PACE}); GAME.line.send({t: 'again'});
    }, [list, open]);

    const sizes = Promise.all([[1280, 720], [1920, 1080], [2000, 1200], [1260, 700], [1024, 640], [820, 620]].map(async ([width, height]) => {
        const page = await open({width, height}); await page.check('input[name=size][value="5"]'); await page.waitForTimeout(80); await shot(page, 'menu-' + width);
        const menu = await page.evaluate(() => { const d = document.querySelector('dialog[open] .sheet'), b = d.getBoundingClientRect(); return {inside: b.top >= 0 && b.bottom <= innerHeight, scroll: d.scrollHeight - d.clientHeight, tall: [...d.querySelectorAll('.choice, .main, .card')].every(e => !e.offsetParent || e.getBoundingClientRect().height >= 44)}; });
        await page.click('#go'); await page.waitForTimeout(300); await shot(page, 'map-' + width); await page.keyboard.press('m'); await page.waitForTimeout(150); await shot(page, 'whole-' + width);
        const now = await look(page), cut = await page.evaluate(() => [...document.querySelectorAll('.bar button:not([hidden]), .score dd')].filter(e => { const b = e.getBoundingClientRect(); return e.scrollWidth > e.clientWidth + 1 || b.right > innerWidth || b.left < 0 || e.matches('dd') && b.height > 30; }).map(e => e.textContent));
        const clash = await page.evaluate(() => { const all = [...document.querySelectorAll('.bar button:not([hidden]), .score div')].map(e => e.getBoundingClientRect()); return all.some((a, i) => all.some((b, j) => i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)); });
        console.log(width, JSON.stringify(menu), 'sideways', now.side, 'down', now.down, 'cut', JSON.stringify(cut), 'on top of each other', clash);
        assert.ok(menu.inside && menu.tall && now.side <= 0 && now.down <= 0 && !cut.length && !clash && now.whole && now.team === 5); await page.close();
    }));

    const buttons = async () => {
        const page = await open({width: 1280, height: 720}), key = page.keyboard; await page.check('input[name=size][value="3"]'); await page.focus('#go'); assert.equal((await look(page)).focus, 'go'); assert.equal(await page.locator('#lobby [data-invite]').isVisible(), false);
        // The team and the map can be chosen with the keys.
        await page.focus('input[name=size]:checked'); await key.press('ArrowRight'); assert.equal((await look(page)).team, 4); await key.press('ArrowLeft'); assert.equal((await look(page)).team, 3);
        await key.press('Tab'); let now = await look(page); assert.equal(now.focus, 'day'); await key.press('ArrowRight'); assert.notEqual((await look(page)).day, now.day);
        await key.press('Escape'); await page.waitForTimeout(100); assert.equal((await look(page)).shown, 'lobby'); await page.focus('#go'); await key.press('Enter'); await page.waitForTimeout(120); now = await look(page); assert.ok(now.running && now.focus === 'room');
        await key.down('d'); await page.waitForTimeout(260); await key.up('d'); await page.waitForTimeout(200); const moved = (await look(page)).x;
        for (let i = 0; i < 8; i++) await key.press('Backspace'); await page.waitForTimeout(80); now = await look(page); assert.ok(now.resets === 1 && now.x < moved && now.focus === 'room');
        await page.click('#undo'); await page.waitForTimeout(80); now = await look(page); assert.ok(Math.abs(now.x - moved) < .1 && now.resets === 0 && now.focus === 'room'); assert.equal(await page.locator('#undo').isVisible(), false);
        await page.click('#whole'); now = await look(page); assert.ok(now.whole && now.focus === 'room'); await key.press('m'); assert.equal((await look(page)).whole, false);
        await key.press('3'); assert.equal((await look(page)).chosen, 'quartz'); await key.press('5'); assert.equal((await look(page)).chosen, 'quartz'); await key.press('q'); assert.equal((await look(page)).chosen, 'ember');
        await page.focus('button[data-hero=tide]'); await key.press('Space'); await page.waitForTimeout(60); now = await look(page); assert.ok(now.chosen === 'tide' && now.focus === 'room');
        await key.press('p'); await page.waitForTimeout(80); now = await look(page); assert.ok(!now.running && now.focus === 'go-on'); assert.equal(await page.textContent('#go-on'), 'Go on'); await page.waitForTimeout(200); assert.equal((await look(page)).time, now.time);
        await key.press('Enter'); await page.waitForTimeout(80); now = await look(page); assert.ok(now.running && now.focus === 'room' && now.chosen === 'tide');
        // A key pressed in the same moment as Go on counts.
        await key.press('p'); await page.waitForTimeout(80); const stood = (await look(page)).x; await page.click('#go-on'); await key.down('a'); await page.waitForTimeout(260); await key.up('a'); assert.ok(Math.abs((await look(page)).x - stood) > .5);
        await key.press('p'); await page.waitForTimeout(60); await key.press('Escape'); await page.waitForTimeout(60); assert.ok((await look(page)).running); // Escape goes on as well.
        await page.focus('button[data-hero=ember]'); const stops = []; for (let i = 0; i < 7; i++) { stops.push((await look(page)).focus); await key.press('Tab'); } console.log('tab order', stops.join(' ')); assert.ok(!stops.includes('BODY'));
        await page.close(); console.log('buttons passed');
    };

    // The stored solution up to its middle, then to the end, on the first map of every team.
    const ends = Promise.all([1, 2, 3, 4, 5].map(async size => {
        const page = await open({width: 1280, height: 720}, {reducedMotion: size === 4 ? 'reduce' : 'no-preference'}); await page.check(`input[name=size][value="${size}"]`); const {day} = await look(page);
        await page.click('#go'); await page.waitForTimeout(100); const tape = lengthen(TEAM.slice(0, size), PROOFS[size][day]);
        await jump(page, tape.slice(0, Math.floor(tape.length / 2))); await page.keyboard.press(String(size)); await page.waitForTimeout(700); await shot(page, 'half-' + size);
        await jump(page, tape, true); await page.waitForSelector('#done[open]', {timeout: 5000}); const now = await look(page); assert.equal(now.focus, 'next'); await shot(page, 'done-' + size); console.log(size, 'heroes:', await page.textContent('#done-text'));
        await page.keyboard.press('Enter'); await page.waitForTimeout(150); const after = await look(page); assert.ok(after.running && after.focus === 'room' && after.team === size); assert.notEqual(after.day, now.day); await page.close();
    }));

    await Promise.all([sizes, buttons(), ends]); assert.deepEqual(wrong, []); await browser.close(); console.log('all passed in', engine);
})().catch(error => { console.error(error); process.exit(1); });

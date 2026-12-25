// The made maps of the three-hero game in a browser: node tests/three_heroes_maps.cjs [output folder] [chromium|webkit]
// Sizes, focus, the choice of team and map, whole map, reset with undo, pause, and a map finished by the page itself.
const assert = require('node:assert/strict'), path = require('node:path'), root = path.resolve(__dirname, '..');
const engines = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const dir = path.resolve(root, 'docs/plans/three-heroes/maps').replaceAll('\\', '/'), out = process.argv[2] || require('node:os').tmpdir(), engine = process.argv[3] || 'chromium';
const PROOFS = require(dir + '/proofs.json'), {lengthen} = require(dir + '/build.cjs'), TEAM = ['ember', 'tide', 'quartz', 'volt', 'gale'];
(async () => {
    const browser = await engines[engine].launch(), wrong = [];
    const open = async (size, more = {}) => { const page = await browser.newPage({viewport: size, ...more}); page.on('pageerror', e => wrong.push(e.message)); page.on('console', m => m.type() === 'error' && wrong.push(m.text())); await page.goto('file:///' + dir + '/index.html'); await page.waitForTimeout(150); return page; };
    const look = page => page.evaluate(() => ({focus: document.activeElement.id || document.activeElement.dataset.hero || document.activeElement.name || document.activeElement.tagName, side: document.documentElement.scrollWidth - document.documentElement.clientWidth, down: document.documentElement.scrollHeight - innerHeight, running: GAME.running, chosen: GAME.chosen, whole: GAME.whole, x: GAME.state.heroes[GAME.chosen].x / 4096, resets: GAME.state.resets, team: GAME.map.heroes.length}));

    const sizes = Promise.all([[1280, 720], [1920, 1080], [2000, 1200], [1024, 640], [820, 620]].map(async ([width, height]) => {
        const page = await open({width, height}); await page.check('input[name=size][value="5"]'); await page.waitForTimeout(80); await page.screenshot({path: `${out}/m-menu-${width}.png`});
        const menu = await page.evaluate(() => { const d = document.querySelector('dialog[open]'), b = d.getBoundingClientRect(); return {inside: b.top >= 0 && b.bottom <= innerHeight, scroll: d.scrollHeight - d.clientHeight, tall: [...d.querySelectorAll('.choice, .main')].every(e => e.getBoundingClientRect().height >= 44)}; });
        await page.click('#go'); await page.waitForTimeout(300); await page.screenshot({path: `${out}/m-map-${width}.png`}); await page.keyboard.press('m'); await page.waitForTimeout(150); await page.screenshot({path: `${out}/m-whole-${width}.png`});
        const now = await look(page), cut = await page.evaluate(() => [...document.querySelectorAll('.bar button:not([hidden]), .score dd')].filter(e => { const b = e.getBoundingClientRect(); return e.scrollWidth > e.clientWidth + 1 || b.right > innerWidth || b.left < 0; }).map(e => e.textContent));
        const clash = await page.evaluate(() => { const all = [...document.querySelectorAll('.bar button:not([hidden]), .score div')].map(e => e.getBoundingClientRect()); return all.some((a, i) => all.some((b, j) => i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)); });
        console.log(width, JSON.stringify(menu), 'sideways', now.side, 'down', now.down, 'cut', JSON.stringify(cut), 'on top of each other', clash);
        assert.ok(menu.inside && menu.tall && now.side <= 0 && now.down <= 0 && !cut.length && !clash && now.whole && now.team === 5); await page.close();
    }));

    const buttons = async () => {
        const page = await open({width: 1280, height: 720}), key = page.keyboard; assert.equal((await look(page)).focus, 'go');
        // The team and the map can be chosen with the keys, and the text on the button follows.
        await page.focus('input[name=size]:checked'); await key.press('ArrowRight'); assert.equal((await look(page)).team, 4); await key.press('ArrowLeft'); assert.equal((await look(page)).team, 3);
        await key.press('Tab'); assert.equal((await look(page)).focus, 'day'); const before = await page.evaluate(() => GAME.map.seed); await key.press('ArrowRight'); assert.notEqual(await page.evaluate(() => GAME.map.seed), before);
        await key.press('Escape'); await page.waitForTimeout(120); let now = await look(page); assert.ok(now.running && now.focus === 'room');
        await key.down('d'); await page.waitForTimeout(260); await key.up('d'); await page.waitForTimeout(200); const moved = (await look(page)).x;
        for (let i = 0; i < 8; i++) await key.press('Backspace'); await page.waitForTimeout(80); now = await look(page); assert.ok(now.resets === 1 && now.x < moved && now.focus === 'room');
        await page.click('#undo'); await page.waitForTimeout(80); now = await look(page); assert.ok(Math.abs(now.x - moved) < .1 && now.resets === 0 && now.focus === 'room'); assert.equal(await page.locator('#undo').isVisible(), false);
        await page.click('#whole'); now = await look(page); assert.ok(now.whole && now.focus === 'room'); await key.press('m'); assert.equal((await look(page)).whole, false);
        await key.press('3'); assert.equal((await look(page)).chosen, 'quartz'); await key.press('5'); assert.equal((await look(page)).chosen, 'quartz'); await key.press('q'); assert.equal((await look(page)).chosen, 'ember');
        await page.focus('button[data-hero=tide]'); await key.press('Space'); await page.waitForTimeout(60); now = await look(page); assert.ok(now.chosen === 'tide' && now.focus === 'room');
        await key.press('p'); await page.waitForTimeout(80); now = await look(page); assert.ok(!now.running && now.focus === 'go'); assert.equal(await page.textContent('#go'), 'Go on'); const time = await page.evaluate(() => GAME.state.time); await page.waitForTimeout(200); assert.equal(await page.evaluate(() => GAME.state.time), time);
        await key.press('Enter'); await page.waitForTimeout(80); now = await look(page); assert.ok(now.running && now.focus === 'room' && now.chosen === 'tide');
        await page.focus('button[data-hero=ember]'); const stops = []; for (let i = 0; i < 7; i++) { stops.push((await look(page)).focus); await key.press('Tab'); } console.log('tab order', stops.join(' ')); assert.ok(!stops.includes('BODY'));
        await page.close(); console.log('buttons passed');
    };

    // The stored solution up to the last second, then real keys, on the first map of every team.
    const ends = Promise.all([1, 2, 3, 4, 5].map(async size => {
        const page = await open({width: 1280, height: 720}, {reducedMotion: size === 4 ? 'reduce' : 'no-preference'}); await page.check(`input[name=size][value="${size}"]`); const today = await page.evaluate(() => MAPS[GAME.map.heroes.length].findIndex(map => map.seed === GAME.map.seed));
        await page.click('#go'); await page.waitForTimeout(100); const tape = lengthen(TEAM.slice(0, size), PROOFS[size][today]), half = Math.floor(tape.length / 2);
        const jump = (from, to) => page.evaluate(list => { const next = RULES.copy(GAME.state); for (const [hero, keys] of list) RULES.step(next, GAME.map, {[hero]: keys}); GAME.state = next; }, tape.slice(from, to));
        await jump(0, half); await page.keyboard.press(String(size)); await page.waitForTimeout(700); await page.screenshot({path: `${out}/m-half-${size}.png`});
        await page.keyboard.press('Backspace'); await jump(0, tape.length - 40); await page.evaluate(list => { const next = RULES.copy(GAME.state); for (const [hero, keys] of list) if (!next.done) { RULES.step(next, GAME.map, {[hero]: keys}); } next.done = false; GAME.state = next; }, tape.slice(-40));
        await page.waitForSelector('#done[open]', {timeout: 5000}); const now = await look(page); assert.equal(now.focus, 'other'); await page.screenshot({path: `${out}/m-done-${size}.png`}); console.log(size, 'heroes:', await page.textContent('#done-text'));
        const seed = await page.evaluate(() => GAME.map.seed); await page.keyboard.press('Enter'); await page.waitForTimeout(150); const after = await look(page); assert.ok(after.running && after.focus === 'room' && after.team === size); assert.notEqual(await page.evaluate(() => GAME.map.seed), seed); await page.close();
    }));

    await Promise.all([sizes, buttons(), ends]); assert.deepEqual(wrong, []); await browser.close(); console.log('all passed in', engine);
})().catch(error => { console.error(error); process.exit(1); });

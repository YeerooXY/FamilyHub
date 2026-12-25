// The first room of the three-hero game in a browser: node tests/three_heroes.cjs [output folder] [chromium|webkit]
// Two pages at once: buttons, sizes, focus, reset with undo and pause; and the whole room solved with key presses.
const assert = require('node:assert/strict'), path = require('node:path'), root = path.resolve(__dirname, '..');
const engines = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const dir = path.resolve(__dirname, '../docs/plans/three-heroes/play').replaceAll('\\', '/'), out = process.argv[2] || require('node:os').tmpdir(), engine = process.argv[3] || 'chromium';
(async () => {
    const browser = await engines[engine].launch(), wrong = [];
    const open = async size => { const page = await browser.newPage({viewport: size}); page.on('pageerror', e => wrong.push(e.message)); page.on('console', m => m.type() === 'error' && wrong.push(m.text())); await page.goto('file:///' + dir + '/index.html'); await page.waitForTimeout(250); return page; };
    const look = page => page.evaluate(() => ({focus: document.activeElement.id || document.activeElement.dataset.hero || document.activeElement.tagName, over: document.documentElement.scrollWidth - document.documentElement.clientWidth, tall: document.documentElement.scrollHeight - innerHeight, running: GAME.running, chosen: GAME.chosen, resets: GAME.state.resets, x: Object.fromEntries(RULES.NAMES.map(n => [n, GAME.state.heroes[n].x / 4096]))}));

    async function buttons() {
        // Sizes: nothing scrolls sideways, nothing is cut, the dialog fits.
        await Promise.all([[1280, 720], [1920, 1080], [2560, 1300], [1024, 640], [900, 600]].map(async ([width, height]) => {
            const page = await open({width, height}); await page.screenshot({path: `${out}/h-menu-${width}.png`});
            const fits = await page.evaluate(() => { const d = document.querySelector('dialog[open]'), b = d.getBoundingClientRect(), g = document.getElementById('go').getBoundingClientRect(); return {inside: b.top >= 0 && b.bottom <= innerHeight, scroll: d.scrollHeight - d.clientHeight, go: g.bottom <= b.bottom}; });
            await page.keyboard.press('Enter'); await page.waitForTimeout(250); await page.screenshot({path: `${out}/h-room-${width}.png`});
            const seen = await look(page), cut = await page.evaluate(() => [...document.querySelectorAll('.bar button:not([hidden]), .score dd')].filter(e => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > innerWidth || e.getBoundingClientRect().height < (e.tagName === 'BUTTON' ? 44 : 0)).map(e => e.textContent));
            console.log(width, JSON.stringify(fits), 'sideways', seen.over, 'down', seen.tall, 'cut', JSON.stringify(cut), 'focus', seen.focus);
            await page.close();
        }));
        const page = await open({width: 1280, height: 720}), key = page.keyboard;
        assert.equal((await look(page)).focus, 'go'); assert.equal(await page.locator('#undo').isVisible(), false);
        await key.press('Escape'); await page.waitForTimeout(100); let now = await look(page); assert.ok(now.running && now.focus === 'room', 'Escape starts the game');
        // Move, reset, undo by mouse and by key; focus stays on the room.
        await key.down('d'); await page.waitForTimeout(500); await key.up('d'); await page.waitForTimeout(200);
        const moved = (await look(page)).x.ember; assert.ok(moved > 5);
        await key.press('Backspace'); await page.waitForTimeout(100); now = await look(page); assert.ok(now.resets === 1 && now.x.ember < 3.5 && now.focus === 'room'); assert.ok(await page.locator('#undo').isVisible());
        await page.click('#undo'); await page.waitForTimeout(100); now = await look(page); assert.ok(Math.abs(now.x.ember - moved) < .1 && now.resets === 0 && now.focus === 'room', JSON.stringify(now)); assert.equal(await page.locator('#undo').isVisible(), false);
        await page.click('#reset'); await page.focus('#undo'); await page.waitForTimeout(5300); now = await look(page); assert.ok(now.focus === 'room' && now.resets === 1, 'the undo button leaves and the room has the focus: ' + now.focus);
        // Pause by key, button and leaving the window; the clock stands still; Space on a button presses that button.
        for (const way of [() => key.press('p'), () => page.click('#pause'), () => page.evaluate(() => dispatchEvent(new Event('blur')))]) { await way(); const at = await page.evaluate(() => GAME.state.time); await page.waitForTimeout(150); assert.equal(await page.evaluate(() => GAME.state.time), at); assert.equal((await look(page)).focus, 'go'); await key.press('Enter'); await page.waitForTimeout(100); assert.equal((await look(page)).focus, 'room'); }
        await key.press('3'); assert.equal((await look(page)).chosen, 'quartz'); await key.press('q'); assert.equal((await look(page)).chosen, 'ember');
        await page.focus('button[data-hero=tide]'); await key.press('Space'); await page.waitForTimeout(60); now = await look(page); assert.ok(now.chosen === 'tide' && now.focus === 'room');
        const stops = []; await page.focus('button[data-hero=ember]'); for (let i = 0; i < 6; i++) { if (i) await key.press('Tab'); stops.push((await look(page)).focus); } console.log('tab order', stops.join(' '));
        // Quick repeated presses of reset and undo do not break it.
        await page.focus('#room'); await key.press('1'); await key.down('d'); await page.waitForTimeout(400); await key.up('d'); await page.waitForTimeout(200); const far = (await look(page)).x.ember; for (let i = 0; i < 12; i++) await key.press('Backspace'); assert.equal((await look(page)).resets, 2); await page.click('#undo'); now = await look(page); assert.ok(now.resets === 1 && Math.abs(now.x.ember - far) < .1, 'undo after many presses: ' + JSON.stringify(now)); await key.press('Backspace');
        console.log('buttons and sizes passed');
    }

    async function room() {
        const page = await open({width: 1280, height: 720}), key = page.keyboard; let now; await key.press('Enter'); await page.waitForTimeout(150);
        // The whole room with the keys a person would press.
        const at = f => page.waitForFunction(f, null, {timeout: 12000, polling: 'raf'}).catch(async e => { console.log('STUCK at', f.slice(f.indexOf('return')), await page.evaluate(() => JSON.stringify({run: GAME.running, lit: GAME.state.lit, gate: GAME.state.gate, h: Object.entries(GAME.state.heroes).map(([n, h]) => [n, h.x / 4096, h.y / 4096, h.back]), b: GAME.state.balls.map(b => [b.mood, b.x / 4096]), l: GAME.state.lifts}))); await page.screenshot({path: out + '/h-stuck.png'}); throw e; }), hold = async (code, f) => { await key.down(code); await at(f); await key.up(code); };
        const G = "const s=GAME.state,h=s.heroes,X=n=>h[n].x/4096,Y=n=>h[n].y/4096,L=i=>s.lifts[i];", when = text => `(()=>{${G}return ${text}})()`;
        await key.press('3'); await hold('ArrowRight', when("X('quartz')>4.32")); await at(when("s.lit&&s.gate===30"));
        await key.press('2'); await hold('ArrowRight', when("X('tide')>20.4")); await page.waitForTimeout(200); await key.press('e'); await at(when('s.lever'));
        await key.press('1'); await hold('ArrowRight', when("X('ember')>4.2")); await page.waitForTimeout(150); await key.down('Space'); await hold('ArrowRight', when("X('ember')>6.7")); await key.up('Space'); await page.waitForTimeout(400);
        await key.down('Space'); await hold('ArrowRight', when("X('ember')>8.7")); await key.up('Space'); await page.waitForTimeout(400); await page.screenshot({path: `${out}/h-mid.png`});
        await hold('ArrowRight', when("X('ember')>21.6")); await hold('ArrowLeft', when("X('ember')<18.7")); await at(when("s.balls[0].mood==='gone'")); await hold('ArrowRight', when("X('ember')>22")); await at(when('s.bridge===40'));
        await key.press('3'); await at(when("Y('quartz')&&L(0).y===16*4096&&L(0).wait>60")); await hold('ArrowLeft', when("X('quartz')<2.6")); await at(when("Y('quartz')===6")); await hold('ArrowRight', when("X('quartz')>9.4")); await at(when("s.balls[1].mood==='air'")); await page.screenshot({path: `${out}/h-top.png`}); await hold('ArrowRight', when("X('quartz')>11.4")); await at(when("s.balls[1].mood==='gone'"));
        await hold('ArrowRight', when("X('quartz')>18.6")); await at(when('s.held')); await hold('ArrowLeft', when("X('quartz')<17.6")); await key.down('ArrowRight'); await at(when("X('quartz')>19.5")); await key.down('Space'); await at(when("X('quartz')>22.6")); await key.up('Space'); await at(when("X('quartz')>25.95")); await key.up('ArrowRight');
        await key.press('1'); await hold('ArrowRight', when("X('ember')>26.1")); await key.press('2'); await hold('ArrowRight', when("X('tide')>26.6")); await at(when('L(1).y===16*4096&&L(1).wait>60')); await hold('ArrowRight', when("X('tide')>28.3")); await key.press('1'); await at(when('L(1).y===11*4096&&L(1).wait>60')); await hold('ArrowRight', when("X('ember')>29.2")); await at(when("Y('ember')===6&&Y('tide')===6"));
        await key.press('2'); await hold('ArrowLeft', when("X('tide')<24.9")); await key.press('1'); await key.down('ArrowLeft'); await at(when('s.done')); await key.up('ArrowLeft'); await page.screenshot({path: `${out}/h-end.png`}); await page.waitForTimeout(900);
        now = await look(page); assert.equal(now.focus, 'again'); console.log(await page.textContent('#done-text')); await page.screenshot({path: `${out}/h-done.png`});
        await key.press('Enter'); await page.waitForTimeout(150); now = await look(page); assert.ok(now.running && now.focus === 'room' && now.resets === 0);
        console.log('room solved by keys');
    }

    await Promise.all([buttons(), room()]);
    assert.deepEqual(wrong, []);
    await browser.close();
})().catch(error => { console.error(error); process.exit(1); });

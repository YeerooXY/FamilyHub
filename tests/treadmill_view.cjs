const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const output = process.env.TREADMILL_SETUP_CAPTURE ?? process.env.FITNESS_CAPTURE;
const runOutput = process.env.TREADMILL_RUN_CAPTURE;
const profiles = [
    ['windows-1280x720', chromium, {viewport: {width: 1280, height: 720}}],
    ['windows-tv-1920x1080', chromium, {viewport: {width: 1920, height: 1080}}],
    ['mac-webkit-1280x720', webkit, {...devices['Desktop Safari'], viewport: {width: 1280, height: 720}}],
    ['android-chrome-390x760', chromium, {...devices['Pixel 7'], viewport: {width: 390, height: 760}}],
    ['iphone-webkit-390x760', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 760}}],
    ['iphone-webkit-412x915', webkit, {...devices['iPhone 13'], viewport: {width: 412, height: 915}}]
];
const post = async (page, endpoint) => assert.ok((await page.request.post(origin + '/fixture/' + endpoint)).ok(), endpoint);
const entries = (page, kind) => page.request.get(origin + '/fixture/cardio/entries/' + kind).then(response => response.json());
const focus = (page, id) => page.waitForFunction(expected => document.activeElement?.id === expected, id);
async function text(page, id, expected) {
    try {
        await page.waitForFunction(([target, value]) => {
            const element = document.getElementById(target);
            if (!element?.querySelector('.roll')) return element?.innerText.trim() === value;
            const copy = element.cloneNode(true);
            copy.querySelectorAll('.roll-sr').forEach(node => node.remove());
            return copy.textContent.trim() === value;
        }, [id, expected], {timeout: 7000});
    } catch (error) {
        assert.equal(await page.locator('#' + id).textContent({timeout: 1000}).catch(() => null), expected, id);
        throw error;
    }
}
const click = (page, id) => page.locator('#' + id).click();
const stripCount = (page, n) => page.waitForFunction(count => document.querySelectorAll('.tm-strip-block').length === count, n);
const chooseProgram = async (page, id) => {
    await click(page, 'tm-tab-patterns');
    await click(page, 'tm-use-' + id);
    await focus(page, 'tm-tab-patterns');
};

async function assertStepperRow(page, screen) {
    const rows = await page.locator(screen + ' .tm-value-cell').evaluateAll(nodes => nodes.map(node => {
        const box = child => { const {left, top, width, height, bottom} = child.getBoundingClientRect(); return {left, top, width, height, bottom}; };
        const [minus, plus] = node.querySelectorAll('.tm-step');
        return {field: node.dataset.field, minus: box(minus), value: box(node.querySelector('output')), plus: box(plus)};
    }));
    assert(rows.length >= 2, screen + ' has its steppers');
    for (const {field, minus, value, plus} of rows) {
        assert(minus.top === plus.top && minus.height === plus.height && minus.left < plus.left, screen + ' stepper buttons align');
        assert(Math.abs((minus.left + plus.left + plus.width) / 2 - value.left - value.width / 2) < 1.5, screen + ' the value is centred over its buttons ' + field);
        if (field === 'time') assert(Math.abs(minus.top + minus.height / 2 - value.top - value.height / 2) < 1, screen + ' the time sits between its buttons');
        else assert(value.bottom <= minus.top, screen + ' the buttons sit under the value');
        assert(value.left >= 0 && value.left + value.width <= page.viewportSize().width, screen + ' the value fits');
    }
}

async function checkStep(page, field) {
    const height = () => page.locator('.tm-strip-block[aria-pressed="true"]').first().evaluate(bar => bar.style.getPropertyValue('--tm-height'));
    const setup = await page.locator('.tm-setup').count();
    const before = setup ? await height() : null, value = await page.locator('#tm-value-' + field).innerText();
    await click(page, 'tm-' + field + '-up');
    await page.waitForFunction(([id, old]) => document.getElementById(id).innerText !== old, ['tm-value-' + field, value]);
    // A value read while running changes at once: its digits never roll (owner, 22 Dec 2026).
    assert.equal(await page.locator('#tm-value-' + field + ' .roll').count(), 0, field + ' changes without rolling digits');
    if (setup) assert(parseFloat(await height()) > parseFloat(before), field + ' raises the section\'s bar');
}

async function assertLayout(page, name) {
    const layout = await page.evaluate(() => {
        const main = document.querySelector('main');
        const setup = document.querySelector('.tm-setup');
        const box = selector => document.querySelector(selector).getBoundingClientRect();
        const start = box('#tm-start'), title = box('.tm-program'), screen = setup.getBoundingClientRect();
        const parts = ['.tm-header', '.tm-sums', '.tm-figure', '.tm-values', '.tm-timeline', '.tm-section-row', '.tm-actions'].map(box);
        const bars = box('.tm-section-strip'), add = box('#tm-add');
        return {
            overflow: [document.scrollingElement, main, document.querySelector('.fit-page'), setup]
                .map(el => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight]),
            startHit: document.elementFromPoint(start.left + start.width / 2, start.top + start.height / 2)?.closest('button')?.id,
            order: parts.slice(1).every((part, at) => part.top >= parts[at].bottom - 1),
            inside: parts.every(part => part.left >= 16 && part.right <= innerWidth - 16),
            title: Math.abs(title.left + title.width / 2 - innerWidth / 2), fits: start.bottom <= innerHeight && bars.right <= add.left && bars.width > 100,
            frames: [...setup.children].filter(part => !part.matches('button, .wk-overlay')).map(part => getComputedStyle(part).backgroundColor),
            edges: [screen.left, innerWidth - screen.right]
        };
    });
    assert(layout.overflow.flat().every(extra => extra <= 1), name + ' overflow ' + JSON.stringify(layout.overflow));
    assert.equal(layout.startHit, 'tm-start', name + ' Start button can receive a tap');
    assert(layout.order && layout.inside && layout.fits, name + ' parts follow each other inside the margins ' + JSON.stringify(layout));
    assert(layout.title < 1, name + ' the program name is centred ' + layout.title);
    assert(layout.frames.every(color => color === 'rgba(0, 0, 0, 0)'), name + ' no frame around a part ' + layout.frames);
    assert(layout.edges.every(edge => Math.abs(edge) < 1), name + ' setup reaches both edges ' + layout.edges);
    assert.equal(await page.locator('#tm-time-down').innerText(), '−', 'The minus glyph renders');
    for (const id of ['tm-time-down', 'tm-time-up', 'tm-speed-down', 'tm-speed-up', 'tm-incline-down', 'tm-incline-up', 'tm-add', 'tm-section-select']) {
        const box = await page.locator('#' + id).boundingBox();
        assert(box.width >= 44 && box.height >= 44, name + ' target size ' + id);
    }
}

async function checkBars(page, name) {
    if (name.includes('-tv-')) {
        await page.locator('#tm-speed-down').focus();
        await page.keyboard.press('ArrowRight');
        await focus(page, 'tm-speed-up');
        await page.keyboard.press('ArrowDown');
        await page.waitForFunction(() => document.activeElement.matches('.tm-strip-block, #tm-add'));
    }
    const last = page.locator('.tm-strip-block').last();
    if (/android|iphone/.test(name)) await last.tap();
    else await last.click();
    await text(page, 'tm-section-select', 'Section 5');
    await assertLayout(page, name);
}

// Repeat and Remove live in the section's menu, Level up in the program's (owner, 23 Dec 2026: the screen was crowded).
async function openMenu(page, button, control) {
    const sheet = button === 'tm-section-select', panel = sheet ? '.tm-section-sheet' : '.tm-screen';
    if (!await page.locator(panel).count()) {
        await click(page, button);
        await focus(page, sheet ? 'tm-sheet-title' : 'tm-panel-title');
    }
    await page.locator('#' + control).waitFor();
    await page.waitForFunction(selector => !document.querySelector(selector).getAnimations({subtree: true}).some(animation => animation.playState === 'running'), panel);
    const box = await page.locator('#' + control).boundingBox();
    assert(box.width >= 44 && box.height >= 44, 'target size ' + control);
    const last = {'tm-section-select': 'tm-remove', 'tm-tab-patterns': 'tm-beep', 'tm-program-open': 'tm-program-done'}[button];
    const layout = await page.evaluate(([selector, last]) => {
        const panel = document.querySelector(selector), end = document.getElementById(last).getBoundingClientRect(), box = panel.getBoundingClientRect();
        return {inside: box.left >= 0 && box.right <= innerWidth && end.bottom <= box.bottom && box.bottom <= innerHeight, overflow: panel.scrollWidth - panel.clientWidth,
            hit: document.elementFromPoint(end.left + end.width / 2, end.top + end.height / 2)?.closest('button')?.id,
            scroll: [...panel.querySelectorAll('.tm-program-body')].some(node => node.scrollHeight > node.clientHeight + 1),
            cut: [...panel.querySelectorAll('button')].filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.id)};
    }, [panel, last]);
    assert(layout.inside && layout.overflow <= 1 && layout.hit === last && !layout.cut.length && !layout.scroll, control + ' screen fits ' + JSON.stringify(layout));
}
async function closeMenu(page, button) {
    await page.keyboard.press('Escape');
    await page.locator('.tm-section-sheet, .tm-screen').waitFor({state: 'detached'});
    await focus(page, button);
}

async function rename(page, name) {
    await openMenu(page, 'tm-program-open', 'tm-more');
    await click(page, 'tm-more');
    await focus(page, 'tm-rename');
    await click(page, 'tm-rename');
    await focus(page, 'tm-name');
    await page.locator('#tm-name').fill(name);
    await page.locator('#tm-name').press('Enter');
    await page.locator('.tm-ask').waitFor({state: 'detached'});
    await focus(page, 'tm-more');
    await text(page, 'tm-panel-title', name);
}

async function checkRepeats(page) {
    const choose = async at => {
        await openMenu(page, 'tm-section-select', 'tm-remove');
        const title = () => page.locator('#tm-sheet-title').innerText().then(label => Number(label.match(/\d+/)[0]) - 1);
        for (let now = await title(); now !== at; now = await title()) {
            const step = Math.sign(at - now);
            await click(page, step > 0 ? 'tm-section-after' : 'tm-section-before');
            await text(page, 'tm-sheet-title', 'Section ' + (now + step + 1));
        }
        await click(page, 'tm-section-close');
        await focus(page, 'tm-section-select');
        await text(page, 'tm-section-select', 'Section ' + (at + 1));
    };
    const sections = count => page.waitForFunction(expected => new Set([...document.querySelectorAll('.tm-strip-block')].map(bar => bar.getAttribute('aria-label').match(/\d+/)[0])).size === expected, count);
    const more = async count => {
        await openMenu(page, 'tm-section-select', 'tm-repeat-more');
        assert.equal(await page.locator('#tm-repeat-more').getAttribute('aria-disabled'), null, 'The repeat + is available');
        await click(page, 'tm-repeat-more');
        await text(page, 'tm-repeat-count', count);
        await focus(page, 'tm-repeat-more');
        await closeMenu(page, 'tm-section-select');
    };
    await choose(4); await more('×2'); await more('×3'); await sections(5);
    await choose(1); await more('×2');
    // Sections 2 and 3 are a pair now, so section 1 gets an easy walk to repeat with.
    await choose(0); await more('×2'); await sections(6);
    // Harder sections bring the heart rate near the maximum, and the screen says so before the run starts.
    const warning = page.locator('#tm-heart-warning');
    await openMenu(page, 'tm-program-open', 'tm-level-up');
    const level = async () => Number(await page.locator('#tm-level').innerText());
    for (let now = await level(); await page.locator('#tm-level-up').getAttribute('aria-disabled') !== 'true'; now = await level()) {
        await click(page, 'tm-level-up');
        await text(page, 'tm-level', String(now + 1));
        await focus(page, 'tm-level-up');
    }
    assert.match(await page.locator('#tm-level-warning').innerText(), /bpm expected/, 'The difficulty stops near the maximum heart rate, and says so');
    await closeMenu(page, 'tm-program-open');
    assert.match(await warning.innerText(), /^Up to 1\d\d bpm expected\. Your maximum is about 1\d\d\.$/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight <= 1), 'The warning does not make the page scroll');
    await assertLayout(page, 'with the warning');
    if (output) await page.screenshot({path: path.join(output, 'warning-' + page.viewportSize().width + '.png'), animations: 'disabled', scale: 'css'});
    await chooseProgram(page, 'b'.repeat(32));
    await stripCount(page, 5);
    await text(page, 'tm-total', '48:00');
    await choose(2);
}

async function checkSectionMotion(page, reduced) {
    const settled = () => page.waitForFunction(() => !document.querySelector('.tm-section-strip').getAnimations({subtree:true}).some(animation => animation.playState === 'running'));
    await settled();
    await page.evaluate(() => {
        window.tmMotion = [];
        const strip = document.querySelector('.tm-section-strip');
        const frame = () => {
            const added = strip.querySelector('[data-section]:nth-child(6)');
            window.tmMotion.push({
                added: added && parseFloat(getComputedStyle(added).width),
                addedTarget: added && parseFloat(added.style.getPropertyValue('--tm-width')) / 100 * strip.getBoundingClientRect().width,
                removed: Boolean(strip.querySelector('.tm-strip-ghosts .tm-strip-block'))
            });
            window.tmMotionFrame = requestAnimationFrame(frame);
        };
        frame();
    });
    await click(page, 'tm-add');
    await stripCount(page, 6);
    await page.waitForFunction(() => window.tmMotion.some(frame => frame.added > 0));
    await settled();
    await openMenu(page, 'tm-section-select', 'tm-remove');
    await click(page, 'tm-remove');
    await stripCount(page, 5);
    await settled();
    const frames = await page.evaluate(() => { cancelAnimationFrame(window.tmMotionFrame); return window.tmMotion; });
    assert.equal(frames.some(frame => frame.added && frame.added < frame.addedTarget - 1), !reduced, 'New section width animates');
    assert.equal(frames.some(frame => frame.removed), !reduced, 'Deleted section collapses before leaving');
}

async function checkRun(page, name) {
    const belt = () => page.request.get(origin + '/fixture/fitness/state').then(response => response.json());
    const pause = page.locator('#cb-pause');
    const allowed = await pause.getAttribute('aria-disabled');
    assert.notEqual(allowed, 'true', 'The belt has reached its first section');
    await page.waitForFunction(() => parseFloat(document.querySelector('.tm-progress-parts b').style.width) > 0);
    const bar = await page.evaluate(() => {
        const bounds = selector => document.querySelector(selector).getBoundingClientRect();
        const stage = document.querySelector('.tm-stage');
        const pause = bounds('#cb-pause'), end = bounds('#cb-stop'), ring = bounds('.tm-ring'), title = bounds('#cb-run-title');
        const parts = ['.tm-header', '.tm-progress', '.tm-ring', '.tm-values', '.fit-vitals', '.tm-run-actions'].map(bounds);
        const inside = [...document.querySelectorAll('.tm-ring > :is(p, strong)')].map(node => node.getBoundingClientRect());
        return {
            overflow: [document.scrollingElement, document.querySelector('main'), document.querySelector('.fit-page'), stage]
                .map(el => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight]),
            edges: [stage.getBoundingClientRect().left, innerWidth - stage.getBoundingClientRect().right],
            aligned: pause.top === end.top && pause.height === end.height && end.bottom <= innerHeight &&
                getComputedStyle(document.getElementById('cb-pause')).borderRadius === getComputedStyle(document.getElementById('cb-stop')).borderRadius,
            order: parts.slice(1).every((part, at) => part.top >= parts[at].bottom - 1) && parts.every(part => part.left >= 16 && part.right <= innerWidth - 16),
            centred: [ring, title].map(box => Math.abs(box.left + box.width / 2 - innerWidth / 2)),
            ring: [ring.width, ring.height], text: inside.every((box, at) => box.left > ring.left + 14 && box.right < ring.right - 14 && (!at || box.top >= inside[at - 1].bottom - 1)),
            target: document.elementFromPoint(end.x + end.width / 2, end.y + end.height / 2)?.id
        };
    });
    assert(bar.overflow.flat().every(extra => extra <= 1), name + ' run overflow ' + JSON.stringify(bar.overflow));
    assert(bar.edges.every(edge => Math.abs(edge) < 1));
    assert(bar.aligned && bar.order && bar.text && bar.target === 'cb-stop', name + ' the run screen lines up ' + JSON.stringify(bar));
    assert(bar.centred.every(off => off < 1) && bar.ring[0] >= 170 && Math.abs(bar.ring[0] - bar.ring[1]) < 1, name + ' a round ring in the middle ' + JSON.stringify(bar));
    await assertStepperRow(page, '.tm-stage');
    // Every value shows once (owner, 23 Dec 2026).
    const shown = await page.locator('.tm-stage').innerText();
    for (const unit of [/km\/h/g, /\bkm\b(?!\/)/g, /kcal/g, /bpm/g, /Section \d/g]) {
        const count = (shown.replace(/Next:.*/g, '').match(unit) ?? []).length;
        assert(count <= 1, name + ' repeats ' + unit + ': ' + shown.replace(/\s+/g, ' '));
    }
    await page.waitForFunction(() => document.querySelector('#tm-now').textContent === 'Section 1');
    const before = await belt();
    await checkStep(page, 'speed');
    await text(page, 'tm-value-speed', (before.speed + .5).toFixed(1) + ' km/h');
    const stepped = await belt();
    assert.equal(stepped.speed, before.speed + .5, 'The speed step reaches the belt');
    if (!name.includes('iphone')) {
        await checkStep(page, 'incline');
        await text(page, 'tm-value-incline', '1%');
        assert((await belt()).incline > 0, 'The incline step reaches the belt');
    }
    if (name.includes('-tv-')) {
        await pause.focus();
        await pause.press('ArrowRight');
        await focus(page, 'cb-stop');
        await page.keyboard.press('ArrowLeft');
        await focus(page, 'cb-pause');
    }
    async function capture(label) {
        if (!runOutput) return;
        await fs.mkdir(runOutput, {recursive:true});
        await page.mouse.move(0, 0);
        await page.screenshot({path:path.join(runOutput, name + '-' + label + '.png'), animations:'disabled', scale:'css'});
    }
    await capture('playing');
    await pause.click();
    await text(page, 'cb-pause', 'Resume');
    await focus(page, 'cb-pause');
    assert.equal(await page.getByRole('button', {name:'Pause', exact:true}).count(), 0);
    assert.equal((await belt()).writes.at(-1), '0802', 'Pause reaches the belt');
    const clock = await page.locator('#cb-time-left').innerText();
    const distance = (await page.locator('#tm-value-distance').innerText()).trim();
    await capture('paused');
    await page.waitForTimeout(1100);
    await text(page, 'cb-time-left', clock);
    await text(page, 'tm-value-distance', distance);
    if (!name.includes('-tv-')) {
        await pause.click();
        await text(page, 'cb-pause', 'Pause');
        await focus(page, 'cb-pause');
        // The test clock runs 60 times faster, so the next section can start just before the pause or just after Resume.
        // The first speed sent after the pause is the last one sent before it.
        const {writes} = await belt(), at = writes.lastIndexOf('0802');
        const speeds = commands => commands.filter(command => command.startsWith('02'));
        assert.equal(speeds(writes.slice(at))[0], speeds(writes.slice(0, at)).at(-1), 'Resume restores the speed from before the pause');
        await page.waitForFunction(value => document.querySelector('#cb-time-left').innerText !== value, clock);
    }
    if (name === 'windows-1280x720') await text(page, 'tm-now', 'Section 2');
}

async function run(name, engine, options, index) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark', reducedMotion: index % 2 ? 'reduce' : 'no-preference'});
        const errors = [];
        page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
        await post(page, 'fitness/reset');
        await post(page, 'fitness/mode/' + (name.includes('iphone') ? 'no-incline' : 'normal'));
        await post(page, 'fitness/seed/new');
        await post(page, 'cardio/hills');
        await page.goto(origin + '/outage/fitness');
        const withHeart = name.includes('android');
        if (withHeart) {
            for (const id of ['fit-tile-settings', 'fit-set-devices']) await click(page, id);
            await focus(page, 'fit-screen-title');
            const oldStrap = page.locator('#fit-dev-fixture-strap-forget');
            if (await oldStrap.count()) await oldStrap.click();
            await oldStrap.waitFor({state:'detached'});
            for (const id of ['fit-dev-add', 'fit-dev-found-fixture-strap']) await click(page, id);
            await text(page, 'fit-dev-fixture-strap-toggle', 'Disconnect');
            await click(page, 'fit-back');
            await focus(page, 'fit-set-devices');
            await click(page, 'fit-back');
            await focus(page, 'fit-tile-settings');
        }
        await click(page, 'fit-tile-treadmill');
        await focus(page, 'fit-screen-title');
        await click(page, 'tm-program-open');
        await click(page, 'tm-tab-connect');
        await click(page, 'fit-scan');
        await click(page, 'fit-device-0');
        await focus(page, 'fit-run');
        await click(page, 'tm-close-tools');
        await focus(page, 'tm-tab-connect');
        await click(page, 'tm-tab-heart');
        await focus(page, 'tm-panel-title');
        await click(page, 'tm-heart-easy');
        await page.locator('#tm-heart-easy[aria-pressed=true]').waitFor();
        await focus(page, 'tm-heart-easy');
        await click(page, 'tm-heart-off');
        await page.locator('#tm-heart-off[aria-pressed=true]').waitFor();
        await focus(page, 'tm-heart-off');
        // Back and Escape go one step up: the program, then the setup.
        await page.keyboard.press('Escape');
        await focus(page, 'tm-tab-heart');
        assert.equal(await page.evaluate(() => window.fitnessBack()), true, 'Android Back closes the program');
        await focus(page, 'tm-program-open');

        await text(page, 'tm-start', 'Start');
        await text(page, 'tm-total', '5:00');
        await assertLayout(page, name);
        if (/android|iphone/.test(name)) {
            await rename(page, 'Long treadmill program with WWWWWWWWWWWW');
            await click(page, 'tm-close-tools');
            await page.locator('#tm-panel-program').waitFor({state: 'detached'});
            await page.waitForFunction(() => {
                const title = document.querySelector('.tm-program > span');
                return title.textContent.startsWith('Long treadmill') && title.scrollWidth > title.clientWidth;
            }, null, {timeout: 5000});
            await assertLayout(page, name);
        }
        await chooseProgram(page, 'b'.repeat(32));
        await stripCount(page, 5);
        await text(page, 'tm-total', '48:00');
        await checkBars(page, name);
        await openMenu(page, 'tm-section-select', 'tm-section-before');
        assert.equal(await page.locator('#tm-section-after').getAttribute('aria-disabled'), 'true', 'No section follows the last');
        await page.locator('#tm-section-after').click({force: true}); // nothing happens at the end
        for (let at = 4; at > 1; at--) { await click(page, 'tm-section-before'); await text(page, 'tm-sheet-title', 'Section ' + at); await focus(page, 'tm-section-before'); }
        await page.keyboard.press('Escape');
        await focus(page, 'tm-section-select');
        await text(page, 'tm-section-select', 'Section 2');
        await assertStepperRow(page, '.tm-setup');
        await checkStep(page, 'speed');
        await text(page, 'tm-start', 'Save and start');
        await text(page, 'tm-value-speed', '5.5 km/h');
        await click(page, 'tm-speed-down');
        await text(page, 'tm-start', 'Start');
        await openMenu(page, 'tm-program-open', 'tm-level-up');
        const was = Number(await page.locator('#tm-level').innerText());
        await click(page, 'tm-level-up');
        await text(page, 'tm-level', String(was + 1));
        await focus(page, 'tm-level-up');
        const picture = async label => { if (output) { await fs.mkdir(output, {recursive: true}); await page.waitForTimeout(300); await page.screenshot({path: path.join(output, name + label + '.png'), animations: 'disabled', scale: 'css'}); } };
        await picture('-program');
        await click(page, 'tm-more');
        await focus(page, 'tm-rename');
        await picture('-options');
        await page.keyboard.press('Escape');
        await focus(page, 'tm-more');
        await closeMenu(page, 'tm-program-open');
        // The list: who made each program, the beep test among them, and a search over names and people.
        await openMenu(page, 'tm-tab-patterns', 'tm-search');
        await picture('-programs');
        const listed = () => page.locator('.tm-row b').allInnerTexts();
        const all = await listed();
        assert(all.includes('Beep test') && all.length >= 3, name + ' programs ' + all);
        assert.match(await page.locator('#tm-use-' + 'b'.repeat(32) + ' small').innerText(), /^\d+ min, by you$/);
        assert.equal(await page.locator('.tm-row[aria-pressed=true]').count(), 1, name + ' the current program is marked');
        await page.locator('#tm-search').fill('sam');
        await page.waitForFunction(() => document.querySelectorAll('.tm-row').length === 1);
        assert.match(await page.locator('.tm-row small').innerText(), /by Sam$/);
        await page.locator('#tm-search').fill('beep');
        await page.waitForFunction(() => document.querySelector('.tm-row')?.id === 'tm-beep');
        await page.locator('#tm-search').fill('zzz');
        await page.getByText('No programs found').waitFor();
        await closeMenu(page, 'tm-tab-patterns');
        await text(page, 'tm-start', 'Save and start');

        if (name.includes('iphone')) assert.equal(await page.locator('#tm-incline-up').getAttribute('aria-disabled'), 'true');
        else assert.notEqual(await page.locator('#tm-incline-up').getAttribute('aria-disabled'), 'true');
        await page.locator('.tm-strip-block').nth(2).click();
        await text(page, 'tm-section-select', 'Section 3');
        await page.mouse.move(0, 0);
        if (output) {
            await fs.mkdir(output, {recursive: true});
            await page.screenshot({path: path.join(output, name + '.png'), animations: 'disabled', scale: 'css'});
        }

        await openMenu(page, 'tm-section-select', 'tm-repeat-more');
        if (output) await page.screenshot({path: path.join(output, name + '-section.png'), animations: 'disabled', scale: 'css'});
        await click(page, 'tm-repeat-more');
        await text(page, 'tm-repeat-count', '×2');
        await stripCount(page, 7);
        await text(page, 'tm-total', '1:10:00');
        await click(page, 'tm-repeat-less');
        await stripCount(page, 5);
        await focus(page, 'tm-repeat-less');
        await closeMenu(page, 'tm-section-select');
        await text(page, 'tm-total', '48:00');
        // The + also works on the last section, which repeats with the one before it, and on a section whose neighbours are taken.
        await checkRepeats(page);
        await checkSectionMotion(page, index % 2 !== 0);
        await click(page, 'tm-tab-patterns');
        await click(page, 'tm-new');
        await focus(page, 'tm-add');
        assert.equal(await page.locator('.tm-section-row').count(), 0);
        await click(page, 'tm-add');
        await focus(page, 'tm-section-select');
        await stripCount(page, 1);
        await assertLayout(page, name);
        if (index === 0) {
            const step = page.locator('#tm-time-up');
            await step.evaluate(button => {
                window.treadmillHold = {repeated: 0, release: 0};
                button.addEventListener('click', event => {
                    if (event.isTrusted) window.treadmillHold.release++;
                    else window.treadmillHold.repeated++;
                });
            });
            const target = await step.boundingBox();
            await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2);
            await page.mouse.down();
            await page.waitForFunction(() => window.treadmillHold.repeated >= 2);
            await page.mouse.up();
            assert.equal(await page.evaluate(() => window.treadmillHold.release), 0, 'Holding a step suppresses the release click');
        }
        await openMenu(page, 'tm-section-select', 'tm-remove');
        await click(page, 'tm-remove');
        await focus(page, 'tm-add');
        await stripCount(page, 0);

        await chooseProgram(page, 'f'.repeat(32));
        await text(page, 'tm-start', 'Start');
        await click(page, 'tm-speed-up');
        await text(page, 'tm-start', 'Save and start');
        assert.equal((await entries(page, 'program')).length, 1, name + ' edits remain pending');
        if (index === 0) {
            await post(page, 'fitness/api/fail');
            await click(page, 'tm-start');
            await page.getByText('The program could not be saved. Try again.').waitFor();
            assert.equal(await page.locator('#cb-stop').count(), 0, 'Save failure keeps the belt stopped');
            await post(page, 'fitness/api/ok');
        }
        await click(page, 'tm-start');
        await focus(page, 'cb-stop');
        await text(page, 'tm-now', 'Warm-up');
        if (withHeart) await page.locator('#tm-value-heart').waitFor();
        else assert.equal(await page.locator('#tm-value-heart').count(), 0, 'Heart rate requires a connected sensor');
        assert.equal((await entries(page, 'program')).length, 2, name + ' family pattern saved as a copy');
        await checkRun(page, name);
        await click(page, index === 1 ? 'cb-back' : 'cb-stop');
        await focus(page, 'cb-result');
        await page.getByText('Saved to your history.').waitFor();
        await click(page, 'cb-done');
        await focus(page, 'tm-start');
        await text(page, 'tm-start', 'Start');
        if (name.includes('iphone')) {
            const state = await page.request.get(origin + '/fixture/fitness/state').then(response => response.json());
            assert(!state.writes.some(command => command.startsWith('03')), 'No incline command sent to a flat treadmill');
        }
        if (index === 0) {
            const copy = (await entries(page, 'program')).find(entry => entry.id !== 'b'.repeat(32));
            await chooseProgram(page, copy.id);
            await rename(page, 'Renamed copy');
            assert.equal((await entries(page, 'program')).find(entry => entry.id === copy.id).data.name, 'Renamed copy', 'A new name is saved at once');
            await click(page, 'tm-more');
            await click(page, 'tm-delete');
            await focus(page, 'tm-ask-cancel');
            await click(page, 'tm-ask-ok');
            await focus(page, 'tm-panel-title');
            await text(page, 'tm-panel-title', 'Programs');
            assert.deepEqual((await entries(page, 'program')).map(entry => entry.id), ['b'.repeat(32)], 'Removing the saved copy preserves the other program');
            await page.keyboard.press('Escape');
            await focus(page, 'tm-tab-patterns');
        }
        await click(page, 'fit-back');
        await focus(page, 'fit-tile-treadmill');
        if (withHeart) {
            for (const id of ['fit-tile-settings', 'fit-set-devices', 'fit-dev-fixture-strap-forget']) await click(page, id);
            await focus(page, 'fit-dev-add');
        }
        assert.deepEqual(errors, [], name + ': page errors');
        console.log(name + ' passed');
    } finally {
        await browser.close();
    }
}

const [only] = process.argv.slice(2);
runWithFixture(async () => {
    for (const [index, [name, engine, options]] of profiles.entries()) if (!only || name.startsWith(only)) await run(name, engine, options, index);
    console.log('PASS: treadmill setup and running on six browser profiles');
}).catch(error => { console.error(error); process.exitCode = 1; });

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
    const rows = await page.locator(screen + ' .tm-value-controls[data-step]').evaluateAll(nodes => nodes.map(node =>
        [...node.children].slice(0, 3).map(child => {
            const {left, top, width, height} = child.getBoundingClientRect();
            return {left, top, width, height, radius: getComputedStyle(child).borderRadius};
        })));
    for (const [minus, value, plus] of rows) {
        assert(minus.left < value.left && value.left < plus.left, screen + ' stepper order');
        assert(Math.abs(minus.top + minus.height / 2 - value.top - value.height / 2) < 1, screen + ' stepper centered');
        assert(minus.top === plus.top && minus.height === plus.height && minus.radius === plus.radius, screen + ' stepper buttons align');
    }
}

async function checkStepMotion(page, field, reduced) {
    const line = field === 'speed' ? '.tm-speed-line' : '.tm-right-line';
    const before = await page.locator('.tm-plan-lines ' + line).getAttribute('data-curve');
    await page.evaluate(({line, field, before}) => {
        const preview = document.querySelector('.tm-preview');
        const paths = [...preview.querySelectorAll(line)];
        const output = document.getElementById('tm-value-' + field);
        window.stepMotion = new Promise(resolve => {
            const observer = new MutationObserver(() => {
                if (paths[0].dataset.curve === before) return;
                observer.disconnect();
                resolve({
                    curves: paths.map(path => path.getAttribute('d') !== path.dataset.curve),
                    digits: !!output.querySelector('.roll') || output.getAnimations({subtree: true}).length > 0
                });
            });
            observer.observe(preview, {subtree:true, attributes:true, attributeFilter:['data-curve']});
        });
    }, {line, field, before});
    await click(page, 'tm-' + field + '-up');
    await page.waitForFunction(({line, before}) => {
        const path = document.querySelector('.tm-plan-lines ' + line);
        return path.dataset.curve !== before && path.getAttribute('d') === path.dataset.curve;
    }, {line, before});
    const motion = await page.evaluate(() => window.stepMotion);
    assert(motion.curves.every(morph => morph === !reduced), field + ' morphs both layers when motion is enabled');
    // A value read while running changes at once: its digits never roll (owner, 22 Dec 2026).
    assert.equal(motion.digits, false, field + ' changes without rolling digits');
}

async function assertLayout(page, name) {
    await page.waitForFunction(() => !document.querySelector('.tm-section-row').getAnimations({subtree: true})
        .some(animation => animation.playState === 'running'));
    const layout = await page.evaluate(() => {
        const main = document.querySelector('main');
        const setup = document.querySelector('.tm-setup');
        const row = [...setup.querySelector('.tm-section-row').children];
        const rects = row.map(node => node.getBoundingClientRect());
        const start = document.querySelector('#tm-start').getBoundingClientRect();
        const header = document.querySelector('.tm-program').getBoundingClientRect();
        const totals = document.querySelector('.tm-totals').getBoundingClientRect();
        const screen = setup.getBoundingClientRect();
        const difficulty = setup.querySelector('.tm-difficulty').getBoundingClientRect();
        return {
            overflow: [document.scrollingElement, main, document.querySelector('.fit-page'), setup]
                .map(el => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight]),
            alignment: rects.map(({top, height, width}, index) => [top, height, width,
                parseFloat(getComputedStyle(row[index].querySelector('button') ?? row[index]).borderRadius)]),
            startHit: document.elementFromPoint(start.left + start.width / 2, start.top + start.height / 2)?.closest('button')?.id,
            actionGap: setup.querySelector('.tm-actions').getBoundingClientRect().top - difficulty.bottom,
            fits: start.bottom <= innerHeight && header.right <= totals.left + 1,
            edges: [screen.left, innerWidth - screen.right]
        };
    });
    assert(layout.overflow.flat().every(extra => extra <= 1), name + ' overflow ' + JSON.stringify(layout.overflow));
    assert.equal(layout.alignment.length, 4);
    for (const rect of layout.alignment) {
        assert(rect.every((value, i) => Math.abs(value - layout.alignment[0][i]) < 1), name + ' uneven section row');
    }
    assert.equal(layout.startHit, 'tm-start', name + ' Start button can receive a tap');
    assert(layout.actionGap >= 0 && layout.actionGap <= 10, name + ' Start follows Difficulty');
    assert(layout.fits, name + ' Start and header fit');
    assert(layout.edges.every(edge => Math.abs(edge) < 1), name + ' setup reaches both edges ' + layout.edges);
    assert.equal(await page.locator('#tm-time-down').innerText(), '−', 'The minus glyph renders');
    for (const id of ['tm-time-down', 'tm-time-up', 'tm-speed-down', 'tm-speed-up', 'tm-incline-down', 'tm-incline-up']) {
        const box = await page.locator('#' + id).boundingBox();
        assert(box.width >= 44 && box.height >= 44, name + ' target size ' + id);
    }
}

async function checkGraph(page, name) {
    const plot = page.locator('.tm-plot');
    await plot.focus();
    await plot.press('ArrowRight');
    await page.waitForFunction(() => Number(document.querySelector('.tm-plot').dataset.time) > 0);
    await plot.press('+');
    await page.waitForFunction(() => Number(document.querySelector('.tm-plot').dataset.span) < 1);
    const box = await plot.boundingBox();
    if (!/android|iphone/.test(name)) {
        await page.mouse.move(box.x + box.width * .75, box.y + box.height * .5);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * .3, box.y + box.height * .5, {steps: 4});
        await page.mouse.up();
        await page.waitForFunction(() => Number(document.querySelector('.tm-plot').dataset.offset) > 0.1);
        await page.keyboard.down('Control');
        await page.mouse.wheel(0, -180);
        await page.keyboard.up('Control');
        await page.waitForFunction(() => Number(document.querySelector('.tm-plot').dataset.span) < .6);
    }
    if (name.includes('android')) {
        const session = await page.context().newCDPSession(page);
        const before = Number(await plot.getAttribute('data-span'));
        const y = Math.round(box.y + box.height / 2);
        const x = Math.round(box.x + box.width / 2);
        const touch = (type, distances) => session.send('Input.dispatchTouchEvent', {
            type, touchPoints: distances.map((distance, id) => ({x: x + distance, y, id}))
        });
        await touch('touchStart', [-30, 30]);
        await touch('touchMove', [-60, 60]);
        await touch('touchEnd', []);
        await page.waitForFunction(value => Number(document.querySelector('.tm-plot').dataset.span) < value, before);
        await session.detach();
    }
    for (let step = 0; step < 8; step++) {
        if (Number(await plot.getAttribute('data-span')) === 1) break;
        const previous = Number(await plot.getAttribute('data-span'));
        await plot.press('-');
        await page.waitForFunction(value => Number(document.querySelector('.tm-plot').dataset.span) > value, previous);
    }
    if (name.includes('-tv-')) {
        await plot.press('ArrowDown');
        await focus(page, 'tm-section-select');
        await page.keyboard.press('ArrowDown');
        await focus(page, 'tm-time-down');
    }
    const last = page.locator('.tm-strip-block').last();
    if (/android|iphone/.test(name)) await last.tap();
    else await last.click();
    await text(page, 'tm-section-select', 'Section 5');
    await assertLayout(page, name);
}

async function checkRepeats(page) {
    const choose = async at => { await click(page, 'tm-section-select'); await click(page, 'tm-section-option-' + at); await text(page, 'tm-section-select', 'Section ' + (at + 1)); };
    const sections = async count => { await click(page, 'tm-section-select'); await page.locator('#tm-section-option-0').waitFor(); assert.equal(await page.locator('[id^="tm-section-option-"]').count(), count); await click(page, 'tm-section-select'); await page.locator('.tm-dismiss').waitFor({state: 'detached'}); };
    const more = async count => {
        assert.equal(await page.locator('#tm-repeat-more').getAttribute('aria-disabled'), null, 'The repeat + is available');
        await click(page, 'tm-repeat-more');
        await text(page, 'tm-repeat-count', count);
        await focus(page, 'tm-repeat-more');
    };
    await choose(4); await more('×2'); await more('×3'); await sections(5);
    await choose(1); await more('×2');
    // Sections 2 and 3 are a pair now, so section 1 gets an easy walk to repeat with.
    await choose(0); await more('×2'); await sections(6);
    // Harder sections bring the heart rate near the maximum, and the screen says so before the run starts.
    const warning = page.locator('#tm-heart-warning');
    for (let step = 0; step < 14 && !(await warning.innerText()); step++) { await click(page, 'tm-level-up'); await page.waitForTimeout(120); }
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
    await page.waitForFunction(() => !document.querySelector('.tm-preview').getAnimations({subtree:true})
        .some(animation => animation.playState === 'running'));
    await page.evaluate(() => {
        window.tmMotion = [];
        const preview = document.querySelector('.tm-preview');
        const read = () => {
            const added = preview.querySelector('[data-section]:nth-child(6)');
            const removed = preview.querySelector('.tm-strip-ghosts .tm-strip-block');
            const line = preview.querySelector('.tm-speed-line');
            window.tmMotion.push({
                added: added && parseFloat(getComputedStyle(added).width),
                addedTarget: added && parseFloat(added.style.getPropertyValue('--tm-width')) / 100 *
                    added.parentElement.getBoundingClientRect().width,
                removed: Boolean(removed), morph: line.getAttribute('d') !== line.dataset.curve
            });
        };
        const frame = () => { read(); window.tmMotionFrame = requestAnimationFrame(frame); };
        frame();
    });
    await click(page, 'tm-add');
    await stripCount(page, 6);
    await page.waitForFunction(() => window.tmMotion.some(frame => frame.added > 0) &&
        !document.querySelector('.tm-preview').getAnimations({subtree:true}).some(a => a.playState === 'running'));
    await click(page, 'tm-remove');
    await stripCount(page, 5);
    await page.waitForFunction(() => !document.querySelector('.tm-preview').getAnimations({subtree:true})
        .some(animation => animation.playState === 'running'));
    const frames = await page.evaluate(() => {
        cancelAnimationFrame(window.tmMotionFrame);
        return window.tmMotion;
    });
    assert.equal(frames.some(frame => frame.added && frame.added < frame.addedTarget - 1), !reduced, 'New section width animates');
    assert.equal(frames.some(frame => frame.removed), !reduced, 'Deleted section collapses before leaving');
    assert.equal(frames.some(frame => frame.morph), !reduced, 'The path morphs with the strip');
}

async function checkRun(page, name, reduced) {
    const belt = () => page.request.get(origin + '/fixture/fitness/state').then(response => response.json());
    const pause = page.locator('#cb-pause');
    const plot = page.locator('.tm-plot');
    const allowed = await pause.getAttribute('aria-disabled');
    assert.notEqual(allowed, 'true', 'The belt has reached its first section');
    await page.waitForFunction(() => Number(document.querySelector('#tm-elapsed-clip rect').getAttribute('width')) > 0);
    const bar = await page.evaluate(() => {
        const bounds = id => document.getElementById(id).getBoundingClientRect();
        const stage = document.querySelector('.tm-stage');
        const pause = bounds('cb-pause'), end = bounds('cb-stop');
        const totals = [...stage.querySelectorAll('.tm-run-totals > div')].map(node => node.getBoundingClientRect());
        const cells = [...stage.querySelectorAll('.tm-value-cell')].map(node => node.getBoundingClientRect());
        return {
            overflow: [document.scrollingElement, document.querySelector('main'), document.querySelector('.fit-page'), stage]
                .map(el => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight]),
            edges: [stage.getBoundingClientRect().left, innerWidth - stage.getBoundingClientRect().right],
            aligned: pause.top === end.top && pause.height === end.height && end.bottom <= innerHeight &&
                getComputedStyle(document.getElementById('cb-pause')).borderRadius === getComputedStyle(document.getElementById('cb-stop')).borderRadius,
            totalsAlign: totals.length === 3 && totals.every(cell => cell.top === totals[0].top &&
                (innerWidth >= 900 || Math.abs(cell.width - totals[0].width) < 1)),
            heights: cells.map(cell => cell.height),
            target: document.elementFromPoint(end.x + end.width / 2, end.y + end.height / 2)?.id
        };
    });
    assert(bar.overflow.flat().every(extra => extra <= 1), name + ' run overflow ' + JSON.stringify(bar.overflow));
    assert(bar.edges.every(edge => Math.abs(edge) < 1));
    assert(bar.aligned && bar.totalsAlign && bar.target === 'cb-stop', name + ' run actions and header align');
    if (!/android|iphone/.test(name)) assert(Math.max(...bar.heights) - Math.min(...bar.heights) < 1);
    await assertStepperRow(page, '.tm-stage');
    await plot.focus();
    await plot.press('ArrowRight');
    await page.locator('.tm-cursor').waitFor();
    await page.waitForFunction(() => document.querySelector('#tm-now').textContent === 'Section 1');
    const warmup = page.getByRole('img', {name: 'Warm-up', exact: true});
    assert.equal(await warmup.locator('span:visible').count(), 1);
    assert.match(await warmup.locator('span:visible').innerText(), /^(W|Warm-up)$/);
    const before = await belt();
    await checkStepMotion(page, 'speed', reduced);
    await text(page, 'tm-value-speed', (before.speed + .5).toFixed(1) + ' km/h');
    const stepped = await belt();
    assert.equal(stepped.speed, before.speed + .5, 'The speed step reaches the belt');
    if (!name.includes('iphone')) {
        await checkStepMotion(page, 'incline', reduced);
        await text(page, 'tm-value-incline', '1%');
        assert((await belt()).incline > 0, 'The incline step reaches the belt');
    }
    const adjustedCurve = await page.locator('.tm-plan-lines .tm-speed-line').getAttribute('data-curve');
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
    if (name === 'windows-1280x720') {
        await text(page, 'tm-now', 'Section 2');
        await page.waitForFunction(previous => {
            const line = document.querySelector('.tm-plan-lines .tm-speed-line');
            return line.dataset.curve !== previous && line.getAttribute('d') === line.dataset.curve;
        }, adjustedCurve);
    }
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
        await click(page, 'tm-tab-patterns');
        await click(page, 'tm-tab-connect');
        await click(page, 'fit-scan');
        await click(page, 'fit-device-0');
        await focus(page, 'fit-run');
        await click(page, 'tm-close-tools');
        await focus(page, 'tm-tab-patterns');
        await click(page, 'tm-tab-patterns');
        await click(page, 'tm-tab-heart');
        await focus(page, 'tm-close-tools');
        await click(page, 'tm-heart-easy');
        await page.locator('#tm-heart-easy[aria-pressed=true]').waitFor();
        await focus(page, 'tm-heart-easy');
        await click(page, 'tm-heart-off');
        await page.locator('#tm-heart-off[aria-pressed=true]').waitFor();
        await focus(page, 'tm-heart-off');
        await page.keyboard.press('Escape');
        await focus(page, 'tm-tab-patterns');

        await text(page, 'tm-start', 'Start');
        await text(page, 'tm-total', '5:00');
        await assertLayout(page, name);
        if (/android|iphone/.test(name)) {
            await click(page, 'tm-tab-patterns');
            await focus(page, 'tm-new'); // the menu's own focus comes first
            await page.locator('#tm-name').fill('Long treadmill program with WWWWWWWWWWWW');
            await page.locator('#tm-name').press('Tab');
            await click(page, 'tm-tab-patterns');
            await page.locator('#tm-panel-patterns').waitFor({state: 'detached'});
            await page.waitForFunction(() => {
                const title = document.querySelector('.tm-program > span');
                return title.textContent.startsWith('Long treadmill') && title.scrollWidth > title.clientWidth;
            }, null, {timeout: 5000});
            await assertLayout(page, name);
        }
        await chooseProgram(page, 'b'.repeat(32));
        await stripCount(page, 5);
        await text(page, 'tm-total', '48:00');
        await checkGraph(page, name);
        await click(page, 'tm-section-select');
        await focus(page, 'tm-section-option-4');
        await click(page, 'tm-section-option-1');
        await focus(page, 'tm-section-select');
        await text(page, 'tm-section-select', 'Section 2');
        await assertStepperRow(page, '.tm-setup');
        await checkStepMotion(page, 'speed', index % 2 !== 0);
        await text(page, 'tm-start', 'Save and start');
        await text(page, 'tm-value-speed', '5.5 km/h');
        await click(page, 'tm-speed-down');
        await text(page, 'tm-start', 'Start');
        await click(page, 'tm-level-up');
        await text(page, 'tm-start', 'Save and start');

        const secondAxis = page.locator('.tm-graph-head > .tm-right-label');
        if (name.includes('iphone')) {
            assert.equal(await secondAxis.innerText(), 'Heart rate (bpm)');
            assert.equal(await page.locator('#tm-incline-up').getAttribute('aria-disabled'), 'true');
        } else {
            assert.equal(await secondAxis.innerText(), 'Incline (%)');
            assert.notEqual(await page.locator('#tm-incline-up').getAttribute('aria-disabled'), 'true');
        }
        // Put the marker over the middle of the program and clear pointer hover for the visual record.
        await page.locator('.tm-strip-block').nth(2).click();
        await text(page, 'tm-section-select', 'Section 3');
        await page.mouse.move(0, 0);
        if (output) {
            await fs.mkdir(output, {recursive: true});
            await page.waitForFunction(() => [...document.querySelectorAll('.tm-plan-lines path')]
                .every(line => line.getAttribute('d') === line.dataset.curve));
            await page.screenshot({path: path.join(output, name + '.png'), animations: 'disabled', scale: 'css'});
        }

        await click(page, 'tm-repeat-more');
        await text(page, 'tm-repeat-count', '×2');
        await stripCount(page, 7);
        await text(page, 'tm-total', '1:10:00');
        await click(page, 'tm-repeat-less');
        await stripCount(page, 5);
        await text(page, 'tm-total', '48:00');
        // The + also works on the last section, which repeats with the one before it, and on a section whose neighbours are taken.
        await checkRepeats(page);
        await checkSectionMotion(page, index % 2 !== 0);
        await click(page, 'tm-tab-patterns');
        await click(page, 'tm-new');
        await focus(page, 'tm-add');
        assert.equal(await page.locator('.tm-section-row').locator(':scope > *').count(), 1);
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
        assert.equal(await page.locator('.tm-playhead').count(), 1);
        assert.equal(await page.locator('.tm-stage .tm-plan-lines').evaluate(el => getComputedStyle(el).opacity), '0.32');
        if (withHeart) await page.locator('[data-field="heart"] .fit-chip').waitFor();
        else assert.equal(await page.locator('#tm-value-heart').count(), 0, 'Heart rate requires a connected sensor');
        assert.equal((await entries(page, 'program')).length, 2, name + ' family pattern saved as a copy');
        await checkRun(page, name, index % 2 !== 0);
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
            await click(page, 'tm-tab-patterns');
            await click(page, 'tm-delete-' + copy.id);
            await focus(page, 'tm-cancel-delete');
            await click(page, 'tm-confirm-delete');
            await focus(page, 'tm-use-' + 'b'.repeat(32));
            assert.equal((await entries(page, 'program')).length, 1, 'Deleting the saved copy preserves the other pattern');
            await page.keyboard.press('Escape');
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

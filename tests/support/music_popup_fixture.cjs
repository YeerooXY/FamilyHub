const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const fs = require('node:fs');
const {constants, setPriority} = require('node:os');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');
const root = path.resolve(__dirname, '../..');
const {chromium, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const fixtureAddress = new URL(process.env.POPUP_URL || 'http://127.0.0.1:38869');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(fixtureAddress.hostname), 'Use a loopback popup fixture');
const origin = fixtureAddress.origin;
const before = process.env.POPUP_BASELINE === '1';
const output = process.env.POPUP_CAPTURE;
const styleProperties = ['backgroundColor', 'backgroundImage', 'borderTopWidth', 'borderTopLeftRadius',
    'borderBottomLeftRadius', 'boxShadow', 'backdropFilter', 'color', 'animationName'];

function artwork(url) {
    const address = new URL(url);
    const artworkPath = address.searchParams.get('u') || address.pathname;
    const seed = [...artworkPath]
        .reduce((value, char) => (value * 31 + char.charCodeAt(0)) % 360, 0);
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 360"><rect width="360" height="360" fill="hsl(' +
        seed + ' 31% 30%)"/><circle cx="158" cy="145" r="112" fill="hsl(' + ((seed + 45) % 360) +
        ' 46% 64%)"/><path d="M0 274Q158 136 360 254V360H0Z" fill="hsl(' + ((seed + 165) % 360) +
        ' 34% 16%)"/><path d="M0 311Q175 244 360 279V360H0Z" fill="hsl(' + ((seed + 205) % 360) + ' 30% 24%)"/></svg>';
}

async function geometry(surface) {
    return surface.evaluate((node, properties) => {
        const px = element => {
            const {x,y,width,height} = element.getBoundingClientRect();
            return {x,y,width,height};
        };
        const firstText = element => {
            const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) {
                const text = walker.currentNode;
                const first = text.textContent.search(/\S/);
                if (first < 0) continue;
                const range = new Range();
                range.setStart(text, first);
                range.setEnd(text, first + 1);
                if (range.getBoundingClientRect().width) return px(range);
            }
            return null;
        };
        const css = getComputedStyle(node);
        const header = node.querySelector('.dialog-heading,.connect-header,.lyrics-header,.report-dialog header,.settings-profile');
        const title = header?.querySelector('h2,strong');
        const close = header?.querySelector('button');
        const rows = [...node.querySelectorAll(':scope > button')].filter(row =>
            row.getClientRects().length && row.querySelector(':scope > .icon') && !row.classList.contains('player-tools-close'));
        const avatar = document.getElementById('profile-toggle');
        return {
            style: Object.fromEntries(properties.map(property => [property, css[property]])),
            backdrop: node.matches('dialog') ? getComputedStyle(node, '::backdrop').backgroundColor : null,
            viewport: [innerWidth, innerHeight],
            anchor: node.id === 'profile-menu' && avatar ? px(avatar) : null,
            box: px(node), header: header ? px(header) : null, title: title ? {...px(title), text: firstText(title)} : null,
            close: close ? {...px(close), icon: px(close.querySelector('.icon'))} : null,
            rows: rows.map(row => ({
                box: px(row), icon: px(row.querySelector(':scope > .icon')),
                label: row.textContent.trim() || row.getAttribute('aria-label'),
                text: firstText(row), font: getComputedStyle(row).fontSize, line: getComputedStyle(row).lineHeight,
                gap: getComputedStyle(row).columnGap, padding: getComputedStyle(row).padding
            }))
        };
    }, styleProperties);
}

function sceneSurfaceName(name) { return name.endsWith('/update'); }

function checkGeometry(metrics, name, phone, connect) {
    const {style, box, title, close, rows} = metrics;
    const anchored = name.endsWith('/profile-menu');
    const centered = /\/(song-playlist-picker|playlist-coauthors|genre)$/.test(name);
    const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 0.11,
        name + ' ' + label + ' was ' + actual + ', expected ' + expected);
    if (connect && !anchored && !centered) {
        // The update dialog keeps its night-sky scene instead of the standard dark panel fill.
        const sceneSurface = name.endsWith('/update');
        const {backgroundColor, backgroundImage, ...shape} = style;
        const {backgroundColor: panelColor, backgroundImage: panelImage, ...panelShape} = connect.style;
        if (sceneSurface) assert.deepEqual(shape, panelShape, name + ' surface');
        else assert.deepEqual(style, connect.style, name + ' surface');
        if (metrics.backdrop !== null) assert.equal(metrics.backdrop, connect.backdrop, name + ' backdrop');
        near(close.width, connect.close.width, 'close target width');
        near(close.height, connect.close.height, 'close target height');
        near(close.icon.width, connect.close.icon.width, 'close icon width');
        if (title.height === connect.title.height) {
            const baseline = title.text.y - metrics.header.y;
            const connectBaseline = connect.title.text.y - connect.header.y;
            assert.ok(Math.abs(baseline - connectBaseline) <= 0.5, name + ' heading baseline');
        }
    }
    if (!sceneSurfaceName(name)) assert.equal(style.backgroundColor, 'rgb(31, 31, 31)', name + ': popups share the raised surface');
    assert.equal(style.borderTopLeftRadius, anchored || centered ? '12px' : phone ? '18px' : '10px', name);
    assert.equal(style.borderTopWidth, '0px', name);
    assert.equal(style.animationName, 'none', name + ' reduced motion');
    near(title.x - box.x, phone ? 24 : 16, 'heading left inset');
    near(box.x + box.width - close.x - close.width, phone ? 12 : 8, 'close right inset');
    near(title.y + title.height / 2, close.y + close.height / 2, 'close center');
    const textRow = rows.find(row => row.text);
    if (rows.length) near(box.width, anchored ? 264 : phone ? 390 : 340, 'menu width');
    const [viewportWidth, viewportHeight] = metrics.viewport;
    if (centered) {
        near(box.x + box.width / 2, viewportWidth / 2, 'horizontal center');
        near(box.y + box.height / 2, viewportHeight / 2, 'vertical center');
        assert.ok(box.x >= 16 && box.y >= 16, name + ' viewport inset');
    }
    if (anchored) {
        const {anchor} = metrics;
        if (phone) {
            near(viewportHeight - box.y - box.height, 74, 'phone menu bottom inset');
            assert.ok(box.y + box.height < anchor.y, name + ' menu opens above the avatar');
        } else {
            near(box.y - anchor.y - anchor.height, 8, 'gap below avatar');
        }
        near(box.x + box.width, Math.min(viewportWidth - 8, anchor.x + anchor.width), 'right edge at avatar');
        assert.ok(box.y + box.height < viewportHeight - 7 && box.height < 340,
            `${name} compact height (${box.height}px at y=${box.y}px in a ${viewportHeight}px viewport)`);
    }
    const rowHeight = phone ? (anchored ? 52 : 56) : 44;
    for (const row of rows) {
        near(row.icon.width, 20, row.label + ' icon width');
        near(row.icon.height, 20, row.label + ' icon height');
        near(row.icon.x, title.x, row.label + ' icon column');
        near(row.icon.y + 10, row.box.y + row.box.height / 2, row.label + ' icon center');
        near(row.box.height, rowHeight, row.label + ' row height');
        assert.equal(row.gap, '12px', name + ' ' + row.label + ' gap');
        assert.equal(row.padding, phone ? '0px 12px' : '0px 8px', name + ' ' + row.label + ' padding');
        if (row.text) {
            near(row.text.x - row.icon.x, 32, row.label + ' label column');
            near(row.text.y - row.box.y, textRow.text.y - textRow.box.y, row.label + ' baseline');
        }
    }
}

async function touchDismiss(page, engine, header) {
    const box = await header.boundingBox();
    const x = Math.round(box.x + box.width / 2);
    const y = Math.round(box.y + 12);
    if (engine === chromium) {
        const client = await page.context().newCDPSession(page);
        await client.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x,y}]});
        for (const dy of [12, 36, 62, 96, 116]) {
            await client.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x, y: y + dy}]});
        }
        await client.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
        await client.detach();
    } else {
        await header.evaluate((target, {x,y}) => {
            const send = (type, distance) => {
                const event = new Event(type, {bubbles: true, cancelable: true});
                const touch = {identifier: 1, target, clientX: x, clientY: y + distance};
                Object.defineProperty(event, 'touches', {value: type === 'touchend' ? [] : [touch]});
                target.dispatchEvent(event);
            };
            send('touchstart', 0);
            send('touchmove', 116);
            send('touchend', 116);
        }, {x,y});
    }
}

const ready = address => fetch(address + '/fixture/update-check', {signal: AbortSignal.timeout(500), redirect: 'error'})
    .then(response => response.ok, () => false);

/** Starts a host on an address and returns how to stop it. */
async function startHost(address, env = {}) {
    const executable = path.join(root, 'tests/fixtures/music-popup-host/bin/Debug/net10.0-windows10.0.19041.0/MusicPopupHost.exe');
    assert.ok(fs.existsSync(executable), 'Build the existing Windows music popup fixture before running its browser checks');
    if (!before) {
        const native = path.join(root, 'clients/FamilyHub.App/bin/x64/Debug/net10.0-windows10.0.19041.0/win-x64');
        for (const name of ['FamilyHub.App.dll', 'FamilyHub.Client.Core.dll']) {
            const source = path.join(native, name);
            const target = path.join(path.dirname(executable), name);
            assert.ok(fs.existsSync(source), 'Build the Windows Debug app before running its browser checks');
            // The fixture serves current wwwroot files directly. Load the matching Razor build even if the host was built first.
            if (!fs.existsSync(target) || !fs.readFileSync(source).equals(fs.readFileSync(target)))
                fs.copyFileSync(source, target);
        }
    }
    // Hosts side by side share the app data folder otherwise, and one test sends the changes another keeps waiting.
    const ownData = (process.env.POPUP_START || address !== origin) && !process.env.FAMILYHUB_FIXTURE_DATA
        ? {FAMILYHUB_FIXTURE_DATA: fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'familyhub-fixture-'))} : {};
    const host = spawn(executable, {
        cwd: root, windowsHide: true, stdio: 'inherit', env: {...process.env, POPUP_URL: address, ...ownData, ...env}
    });
    let startupError;
    host.on('error', error => { startupError = error; });
    const stop = async () => {
        host.kill();
        if (ownData.FAMILYHUB_FIXTURE_DATA) await fs.promises.rm(ownData.FAMILYHUB_FIXTURE_DATA, {recursive: true, force: true, maxRetries: 10}).catch(() => {});
    };
    try {
        const deadline = Date.now() + 15000;
        while (!await ready(address)) {
            if (startupError) throw startupError;
            if (host.exitCode !== null || Date.now() >= deadline)
                throw Error(`MusicPopupHost did not start at ${address}`);
            await delay(200);
        }
    } catch (error) { await stop(); throw error; }
    return stop;
}

async function runWithFixture(run) {
    setPriority(constants.priority.PRIORITY_BELOW_NORMAL);
    if (await ready(origin)) return run();
    // POPUP_START=1: start a host on that address too, so several tests can run side by side.
    assert.ok(!process.env.POPUP_URL || process.env.POPUP_START, `Popup fixture did not respond at ${origin}`);
    const stop = await startHost(origin);
    try { await run(); } finally { await stop(); }
}

async function fixturePage(browser, options, address = origin) {
    const page = await browser.newPage({...options, serviceWorkers: 'block'});
    await page.route('**/*', route => new URL(route.request().url()).origin === address
        ? route.continue() : route.abort());
    return page;
}

async function playbackRecovery() {
    const browser = await chromium.launch({headless: true});
    const page = await fixturePage(browser, devices['Pixel 7']);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const trigger = name => page.locator('#fixture-' + name).evaluate(button => button.click());
    const first = '00000000001', next = '00000000002';
    const playing = (opens, position, track = first, state = 'playing') =>
        page.waitForFunction(([opens, position, track, state]) => {
            const value = document.getElementById('fixture-playback')?.dataset;
            return value && Number(value.opens) === opens && Number(value.position) === position &&
                value.track === track && value.state === state;
        }, [opens, position, track, state], {timeout: 13000});
    const diagnostics = async () => (await page.request.get(origin + '/fixture/playback-diagnostics')).json();
    try {
        assert((await page.request.post(origin + '/fixture/startup/playback-recovery')).ok());
        assert((await page.request.get(origin + '/fixture/playback-diagnostics')).ok(),
            'Rebuild MusicPopupHost with the playback recovery fixture before running this suite');
        assert((await page.goto(origin + '/outage/playback')).ok());
        await page.locator('#fixture-playback').waitFor();
        await page.locator('.hub-card.hub-music').tap();
        await page.locator('#play').waitFor();
        await trigger('start');
        await playing(1, 0);
        await page.waitForFunction(async () => {
            const result = await fetch('/fixture/playback-diagnostics');
            return (await result.json()).some(event => event.stage === 'play');
        }, null, {polling: 100});
        await trigger('background');
        await page.evaluate(() => familyhub.setNativeActive(false));
        for (const [opens, position] of [[2, 37], [3, 44], [4, 44]]) {
            await trigger('interrupt');
            await playing(opens, position);
        }
        await trigger('interrupt');
        await playing(5, 0, next);
        assert(!(await diagnostics()).some(event => ['stream_failed', 'stream_retry', 'failed', 'stream_skipped'].includes(event.stage)));

        await page.evaluate(() => familyhub.setNativeActive(true));
        await trigger('resume');
        await page.locator('#play').click();
        await playing(5, 0, next, 'paused');
        await page.waitForFunction(async () => {
            const result = await fetch('/fixture/playback-diagnostics');
            return (await result.json()).some(event => event.stage === 'stream_skipped');
        }, null, {polling: 100});
        const rows = await diagnostics();
        const action = rows.find(event => event.stage === 'stream_skipped').action;
        const stages = rows.filter(event => event.action === action);
        assert(stages.some(event => event.stage === 'stream_failed'));
        assert(stages.some(event => event.stage === 'failed'));
        assert.deepEqual(stages.filter(event => event.stage === 'stream_retry').map(event => event.position_ms), [37000, 44000, 44000]);
        assert.deepEqual(errors, []);
        console.log('PASS Android fixture: stream resume, skip and queued diagnostics');
    } finally {
        try {
            await page.request.post(origin + '/fixture/startup/none');
        } finally {
            await browser.close();
        }
    }
}

module.exports = {origin, runWithFixture, startHost, fixturePage, touchDismiss, artwork, geometry, checkGeometry, before, output, playbackRecovery};


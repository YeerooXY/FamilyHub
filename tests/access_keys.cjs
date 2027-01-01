'use strict';
// Access keys (31 Dec 2026): the panel in Settings that makes, shows once and removes them, and a program that plays music by name with
// one, on the server's own code. PROFILES=<names>, PARTS=<names>, FAMILYHUB_LANGUAGE=hu and MUSIC_CAPTURE=<folder> as in device_controls.cjs.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {withDevices, openMusic, player, until} = require('./devices_fixture.cjs');
const {openProfile} = require('./support/home.cjs');
const language = process.env.FAMILYHUB_LANGUAGE || 'en', hungarian = require('../clients/FamilyHub.App/wwwroot/strings.hu.json');
const t = (text, ...values) => (language === 'hu' ? hungarian[text] ?? assert.fail('no Hungarian text: ' + text) : text)
    .replace(/\{(\d+)\}/g, (_, index) => values[index]);
const profiles = [
    ['windows-chromium', chromium, {viewport: {width: 1280, height: 720}}],
    ['mac-webkit', webkit, {...devices['Desktop Safari'], viewport: {width: 1180, height: 760}}],
    ['android-360', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 640}}],
    ['iphone-webkit', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 760}}],
];
const pause = ms => new Promise(done => setTimeout(done, ms));
const LONG = 'Grandma’s old tablet in the kitchen left'; // forty characters

function panelOf(page, name, options, server) {
    const at = id => page.locator('#' + id);
    const on = {
        at,
        focused: id => page.waitForFunction(id => document.activeElement?.id === id, id).catch(async () =>
            assert.fail(`${name}: the focus is on ${await page.evaluate(() => document.activeElement?.id || document.activeElement?.outerHTML.slice(0, 90))}, expected ${id}`)),
        text: async (id, expected) => {
            for (const end = Date.now() + 5000; ; await pause(40)) {
                const found = (await at(id).textContent().catch(() => null))?.trim().replace(/\s+/g, ' ');
                if (found === expected) return;
                if (Date.now() > end) assert.fail(`${name}: #${id} says "${found}", expected "${expected}"`);
            }
        },
        trouble: async (dialog, expected) => {
            const shown = page.locator(`#${dialog} .fh-notice[data-level=error] .fh-notice-text`);
            for (const end = Date.now() + 5000; ; await pause(40)) {
                const found = await shown.isVisible() ? (await shown.textContent()).trim() : '';
                if (found === expected) return;
                if (Date.now() > end) assert.fail(`${name}: the window says "${found}", expected "${expected}"`);
            }
        },
        names: () => page.locator('.access-keys li > span').evaluateAll(rows => rows.map(row => row.firstChild.textContent.trim())),
        uses: () => page.locator('.access-keys li small').allTextContents(),
        rows: async expected => {
            for (const end = Date.now() + 5000; ; await pause(40)) {
                const found = await on.names();
                if (JSON.stringify(found) === JSON.stringify(expected)) return;
                if (Date.now() > end) assert.fail(`${name}: the keys are ${JSON.stringify(found)}, expected ${JSON.stringify(expected)}`);
            }
        },
        settings: async (close = false) => {
            if (close) for (let step = 0; step < 4 && !await at('open-settings').count(); step++) { await page.keyboard.press('Escape'); await pause(250); }
            await openProfile(page);
            await page.locator('#profile-menu[open] #open-settings').click();
            await at('settings-accounts').click();
        },
        /** Nothing is cut, hangs out, or is too small for a finger. */
        lies: async (step, scope) => {
            const faults = await page.evaluate(([scope, touch]) => {
                const faults = [], page = document.documentElement, seen = node => node.checkVisibility() && node.getBoundingClientRect().width > 0;
                if (page.scrollWidth > page.clientWidth) faults.push(`sideways scroll ${page.scrollWidth} of ${page.clientWidth}`);
                const box = document.querySelector(scope), around = box.getBoundingClientRect();
                if (box.scrollWidth > box.clientWidth) faults.push(`${scope} scrolls sideways: ${box.scrollWidth} of ${box.clientWidth}`);
                if (box.matches('dialog') && (around.bottom > innerHeight || around.top < 0)) faults.push(`${scope} hangs out of the window`);
                const labels = [];
                for (const node of box.querySelectorAll('button, input')) {
                    if (!seen(node)) continue;
                    const area = node.getBoundingClientRect(), label = (node.getAttribute('aria-label') || node.labels?.[0]?.textContent || node.textContent).trim();
                    labels.push(label);
                    if (touch && Math.min(area.width, area.height) < 43.5) faults.push(`"${label}" is ${area.width} by ${area.height}`);
                    if (node.matches('button') && node.scrollWidth > node.clientWidth + 1) faults.push(`cut: "${label}"`);
                }
                if (new Set(labels).size !== labels.length || labels.includes('')) faults.push('labels: ' + labels.join(' | '));
                return faults;
            }, [scope, Boolean(options.hasTouch)]);
            assert.deepEqual(faults, [], `${name}: ${step}`);
        },
        shot: async step => {
            if (!process.env.MUSIC_CAPTURE) return;
            await pause(400);
            await page.screenshot({path: path.join(process.env.MUSIC_CAPTURE, `keys-${language}-${name}-${step}.png`)});
        },
        open: async () => { await page.press('#access-key-new'); await on.focused('access-key-name'); },
        make: async title => {
            await on.open();
            await at('access-key-name').pressSequentially(title);
            await page.press('#access-key-make');
            await on.focused('access-key-copy');
            return (await at('access-key-value').textContent()).trim();
        },
        closed: id => page.waitForFunction(id => !document.getElementById(id).open, id),
        /** Requests since the last look. */
        sent: async (method = 'POST') => (await server.log()).filter(entry => entry.path.startsWith('/api/access-keys') && entry.method === method).length,
    };
    return on;
}

/** What a program with a key gets. */
async function ask(address, key, where, data, headers = {}) {
    const reply = await fetch(address + where, {method: data ? 'POST' : 'GET', body: data && JSON.stringify(data),
        headers: {...(key && {Authorization: 'Bearer ' + key}), ...(data && {'Content-Type': 'application/json'}), ...headers}});
    return {status: reply.status, ...await reply.json().catch(() => ({}))};
}

async function panel(page, name, options, {server, pc: host}) {
    const {address} = server;
    const on = panelOf(page, name, options, server), {at} = on;
    await on.settings();
    await at('access-key-new').waitFor();
    await on.rows([]);
    await on.lies('no key yet', '.access-keys');
    await on.shot('1-none');

    // Without a name, and with Escape.
    await on.open();
    await on.lies('a new key', '#access-key-dialog');
    await on.shot('2-new');
    await page.press('#access-key-make');
    await on.trouble('access-key-dialog', t('Enter the name of the program.'));
    await on.focused('access-key-name');
    await at('access-key-name').press('H');
    await on.trouble('access-key-dialog', '');
    await page.keyboard.press('Escape');
    await on.closed('access-key-dialog');
    await on.focused('access-key-new');
    assert.equal(await on.sent(), 0, `${name}: nothing was made`);

    // The server is away for a moment: the name stays.
    await server.set('fail', 'on');
    await on.open();
    assert.equal(await at('access-key-name').inputValue(), '', `${name}: the window starts empty`);
    await at('access-key-name').pressSequentially('Home Assistant');
    await page.keyboard.press('Enter');
    await on.trouble('access-key-dialog', t('The server is busy. Wait a moment and try again.'));
    await on.focused('access-key-name');
    assert.equal(await at('access-key-name').inputValue(), 'Home Assistant');
    await on.lies('an error', '#access-key-dialog');
    await on.shot('3-error');
    await server.set('fail', 'off');

    // A slow server and an impatient person: one key.
    await server.set('slow', 1);
    await server.log();
    await page.keyboard.press('Enter');
    await page.locator('#access-key-make[aria-disabled=true] .fh-spinner').waitFor();
    await page.keyboard.press('Enter');
    await at('access-key-make').dispatchEvent('click');
    await on.focused('access-key-copy');
    assert.equal(await on.sent(), 1, `${name}: one key for several presses`);
    await server.set('slow', 0);
    const key = (await at('access-key-value').textContent()).trim();
    assert.match(key, /^fhk_[\w-]{43}$/);
    await on.text('access-key-title', t('Key for {0}', 'Home Assistant'));
    await on.lies('the key', '#access-key-dialog');
    await on.shot('4-key');

    // Both go to the clipboard, and the button says so.
    const clipboard = async () => (await page.request.get(host + '/fixture/clipboard')).text();
    await page.keyboard.press('Enter');
    await on.text('access-key-copy', t('Key copied'));
    assert.equal(await clipboard(), key);
    await on.focused('access-key-copy');
    await page.press('#access-key-address');
    await on.text('access-key-address', t('Address copied'));
    await on.text('access-key-copy', t('Copy the key'));
    assert.equal(await clipboard(), 'https://music.fixture.test/');
    assert.equal((await page.locator('#access-key-dialog [role=status]').textContent()).trim(), t('Address copied'));

    // After closing the key is nowhere in the app.
    await page.press('#access-key-dialog [data-popup-close]');
    await on.closed('access-key-dialog');
    await on.focused('access-key-new');
    await on.rows(['Home Assistant']);
    assert.deepEqual(await on.uses(), [t('Not used yet')]);
    for (const end = Date.now() + 1500; (await page.content()).includes(key); await pause(50)) assert.ok(Date.now() < end, `${name}: the key is still in the page`);
    await on.open();
    assert.equal(await at('access-key-value').count(), 0);

    // The same name twice, written differently.
    await at('access-key-name').pressSequentially('home assistant');
    await page.keyboard.press('Enter');
    await on.trouble('access-key-dialog', t('You already have a key with this name.'));
    await page.keyboard.press('Escape');
    await on.closed('access-key-dialog');

    // The longest name there can be, and what the list says about a key that was used.
    const second = await on.make(LONG);
    await on.lies('a long name', '#access-key-dialog');
    await page.keyboard.press('Escape');
    await on.closed('access-key-dialog');
    await on.rows(['Home Assistant', LONG]);
    assert.equal((await ask(address, key, '/api/playback/devices')).status, 200);
    await on.settings(true);
    await at('access-key-new').waitFor();
    await on.rows(['Home Assistant', LONG]);
    assert.deepEqual(await on.uses(), [t('Used today'), t('Not used yet')]);
    await on.lies('two keys', '.access-keys');
    await on.shot('5-list');

    // Removing asks first; then the focus goes to the next key, and after the last one to "New key".
    const bins = page.locator('.access-keys li button');
    assert.deepEqual(await bins.evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label'))), ['Home Assistant', LONG].map(title => t('Remove {0}', title)));
    const [firstBin, secondBin] = await bins.evaluateAll(buttons => buttons.map(button => button.id));
    await page.press('#' + firstBin);
    await on.focused('access-key-keep');
    await on.lies('the question', '#access-key-remove-dialog');
    await on.shot('6-remove');
    await page.keyboard.press('Escape');
    await on.closed('access-key-remove-dialog');
    await on.focused(firstBin);
    await page.press('#' + firstBin);
    await on.focused('access-key-keep');
    await page.press('#access-key-keep');
    await on.closed('access-key-remove-dialog');
    await on.rows(['Home Assistant', LONG]);
    await server.set('fail', 'on');
    await page.press('#' + firstBin);
    await page.press('#access-key-remove');
    await on.trouble('access-key-remove-dialog', t('The server is busy. Wait a moment and try again.'));
    await server.set('fail', 'off');
    await page.press('#access-key-remove');
    await on.closed('access-key-remove-dialog');
    await on.rows([LONG]);
    await on.focused(secondBin);
    assert.equal((await ask(address, key, '/api/playback/devices')).status, 401, `${name}: a removed key opens nothing`);
    // Another device was faster.
    const listed = await ask(address, null, '/api/access-keys', null, {'X-Person': 'fixture'});
    assert.equal((await fetch(address + '/api/access-keys/' + listed.keys[0].id, {method: 'DELETE', headers: {'X-Person': 'fixture'}})).status, 200);
    assert.equal((await ask(address, second, '/api/playback/devices')).status, 401);
    await page.keyboard.press('Enter');
    await on.focused('access-key-keep');
    await page.press('#access-key-remove');
    await on.closed('access-key-remove-dialog');
    await on.rows([]);
    await on.focused('access-key-new');
}

/** The first look fails, and an older server that has no keys. */
async function trouble(page, name, options, {server}) {
    const on = panelOf(page, name, options, server), {at} = on;
    await server.set('fail', 'on');
    await on.settings();
    await at('access-keys-retry').waitFor();
    assert.equal(await at('access-key-new').count(), 0);
    await on.lies('the list did not load', '.access-keys');
    await on.shot('7-trouble');
    await page.press('#access-keys-retry');
    await pause(300);
    await on.focused('access-keys-retry');
    await server.set('fail', 'off');
    await page.press('#access-keys-retry');
    await at('access-key-new').waitFor();
    await on.focused('access-key-new');
    assert.equal(await page.locator('.access-keys .fh-notice:visible').count(), 0);
    await server.set('older', 'on');
    await on.settings(true);
    await page.locator('#trakt-link').waitFor();
    await pause(500);
    assert.equal(await page.locator('.access-keys').count(), 0, `${name}: an older server shows no empty panel`);
}

/** A program plays music by name on this device, while its window lies behind others. */
async function program(page, name, options, {server, names}) {
    const {address} = server;
    const on = panelOf(page, name, options, server), computer = !options.isMobile;
    await on.settings();
    const key = await on.make('Home Assistant');
    await page.keyboard.press('Escape');
    const devices = async () => (await ask(address, key, '/api/playback/devices')).devices.map(device => device.name);
    const play = (data, headers) => ask(address, key, '/api/playback/play', data, headers);
    if (computer) {
        await page.locator('#fixture-window').evaluate(button => button.click());
        await until(page, {window: 'behind'});
        await pause(17000); // a device that stopped reporting leaves the list after fifteen seconds
        assert.deepEqual(await devices(), [names.pc], `${name}: a computer stays reachable behind other windows`);
    }
    let answer = await play({query: 'first light', device: names.pc});
    assert.deepEqual([answer.status, answer.device?.name, answer.message], [202, names.pc, `Playing First Light by North Atlas on ${names.pc}.`]);
    await until(page, {playing: true, song: 'First Light'}, 6000);

    // With the key alone: what plays, another volume, the next song and a pause.
    const [device] = (await ask(address, key, '/api/playback/devices')).devices;
    assert.deepEqual([device.track?.title, device.playing], ['First Light', true]);
    const press = (action, value) => ask(address, key, '/api/playback/control', {to: device.id, action, ...(value !== undefined && {value})});
    if (computer) { assert.equal((await press('volume', .3)).status, 202); await until(page, {volume: '0.3'}); }
    assert.equal((await press('shuffle', true)).status, 202);
    await until(page, {shuffle: true});
    assert.equal((await press('shuffle', false)).status, 202);
    await until(page, {shuffle: false});
    assert.equal((await press('pause')).status, 202);
    await until(page, {playing: false});

    // A playlist in its own order; then an id from the search, asked for in Hungarian.
    answer = await play({query: 'Sunday cooking', device: device.id});
    assert.deepEqual([answer.status, answer.playing.type, answer.playing.songs], [202, 'playlist', 3]);
    await until(page, {playing: true, song: 'Northbound'}, 6000);
    assert.equal((await player(page)).queue, '00000000031|00000000001|00000000012');
    const {results} = await ask(address, key, '/api/playback/find?type=artist&query=glass+harbour');
    assert.deepEqual(results.map(result => [result.type, result.name]), [['artist', 'Glass Harbor']]);
    answer = await play({id: results[0].id}, {'Accept-Language': 'hu'});
    assert.deepEqual([answer.status, answer.playing.type, answer.device.name], [202, 'artist', names.pc], 'the device that plays is meant');
    assert.match(answer.message, /Glass Harbor.*Desk PC/);
    await until(page, {playing: true}, 6000);
    await page.waitForFunction(() => document.getElementById('fixture-device').dataset.queue.split('|').length === 6, null, {timeout: 6000});

    answer = await play({query: 'nothing like this exists'});
    assert.equal(answer.status, 404);
    // It was sent and could not start: the message fits somebody who asked for music, not somebody who moved it.
    await server.set('lost', 'on');
    assert.equal((await play({query: 'midwinter'})).status, 202);
    await page.locator('.fh-notice-text:visible').filter({hasText: t('The music you asked for could not start. Ask for it again.')}).first().waitFor({timeout: 25000});
    await server.set('lost', 'off');
    assert.equal((await ask(address, key, '/api/access-keys')).status, 403, 'a key opens no other door');
    if (computer) {
        await page.locator('#fixture-window').evaluate(button => button.click());
        await until(page, {window: 'front', playing: true});
    }
}

async function check([name, engine, options], part, run) {
    await withDevices(async around => {
        const browser = await engine.launch();
        try {
            const page = await openMusic(browser, around.pc, options);
            await run(page, name, options, around);
            assert.deepEqual(page.errors, [], `${name}: errors in the page`);
            console.log(`PASS ${name} ${part} ${language}`);
        } finally { await browser.close(); }
    }, {pc: {DEVICE_NAME: 'Desk PC', DEVICE_KIND: name.startsWith('mac') ? 'mac' : 'windows'}});
}

const wanted = (process.env.PROFILES || profiles.map(([name]) => name).join(' ')).split(/[ ,]+/);
const parts = {panel, trouble, program}, asked = (process.env.PARTS || Object.keys(parts).join(' ')).split(/[ ,]+/);
(async () => {
    let failed = false;
    for (const profile of profiles.filter(([name]) => wanted.includes(name)))
        for (const part of asked) await check(profile, part, parts[part]).catch(error => { failed = true; console.error(`FAIL ${profile[0]} ${part} ${language}\n`, error); });
    process.exit(failed ? 1 : 0);
})();

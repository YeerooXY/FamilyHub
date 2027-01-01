'use strict';
// Volume, shuffle, repeat and Stop on another device of the profile (31 Dec 2026): two apps, each in a host of its own, on the server's
// own device list, presses and bell. PROFILES=<names> picks the device that controls, PARTS=<names> the parts, FAMILYHUB_LANGUAGE=hu
// runs it in Hungarian, MUSIC_CAPTURE=<folder> saves pictures.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {withDevices, openMusic, player, until, PC, PHONE} = require('./devices_fixture.cjs');
const language = process.env.FAMILYHUB_LANGUAGE || 'en', hungarian = require('../clients/FamilyHub.App/wwwroot/strings.hu.json');
const t = (text, ...values) => (language === 'hu' ? hungarian[text] ?? assert.fail('no Hungarian text: ' + text) : text)
    .replace(/\{(\d+)\}/g, (_, index) => values[index]);
const ROOM = {DEVICE_NAME: 'Living room PC', DEVICE_KIND: 'windows'}, IPHONE = {DEVICE_NAME: "Alex's iPhone", DEVICE_KIND: 'iphone'};
const profiles = [
    ['windows-chromium', chromium, {viewport: {width: 1280, height: 720}}],
    ['mac-webkit', webkit, {...devices['Desktop Safari'], viewport: {width: 1180, height: 760}}],
    ['android-360', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 640}}],
    ['iphone-webkit', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 760}}],
];
const pause = ms => new Promise(done => setTimeout(done, ms));

/** The page that controls, with what every part needs. */
function controller(page, name, options, there, server) {
    const small = Boolean(options.isMobile), at = id => page.locator('#' + id);
    const tools = {
        small, at,
        /** The bar for another device has every control on a computer; on a phone they are in Connect. */
        id: what => (small ? 'connect-' : 'remote-') + (what === 'toggle' || small ? what : {shuffle: 'shuffle', repeat: 'repeat', volume: 'volume', next: 'next', previous: 'previous'}[what]),
        focused: id => page.waitForFunction(id => document.activeElement?.id === id, id).catch(async () =>
            assert.fail(`${name}: the focus is on ${await page.evaluate(() => document.activeElement?.id || document.activeElement?.outerHTML.slice(0, 90))}, expected ${id}`)),
        says: (id, text) => page.waitForFunction(([id, text]) => document.getElementById(id)?.textContent.trim().replace(/\s+/g, ' ') === text, [id, text]).catch(async () =>
            assert.fail(`${name}: #${id} says "${await at(id).textContent().catch(() => 'nothing')}", expected "${text}"`)),
        toast: text => page.locator('.fh-toast-stack .fh-notice-text').filter({hasText: text}).first().waitFor().catch(async () =>
            assert.fail(`${name}: no message "${text}", but: ${await page.locator('.fh-toast-stack').allTextContents()}`)),
        /** A control that is off can be pressed all the same: it says why. */
        pressOff: id => options.hasTouch ? at(id).tap({force: true}) : at(id).click({force: true}),
        /** Presses as fast as an impatient person. */
        quick: (id, times) => page.evaluate(async ([id, times]) => {
            for (let press = 0; press < times; press++) { document.getElementById(id).click(); await new Promise(done => setTimeout(done, 90)); }
        }, [id, times]),
        /** Notes every state a control shows from now on: a choice may not jump back while the other device answers. */
        watch: (id, attribute) => page.evaluate(([id, attribute]) => {
            const node = document.getElementById(id), read = () => attribute === '--volume-level' ? node.parentElement.style.getPropertyValue(attribute) : node.getAttribute(attribute);
            const seen = (window.seen ??= {})[id + attribute] = [read()];
            new MutationObserver(() => { const now = read(); if (now !== seen.at(-1)) seen.push(now); })
                .observe(attribute === '--volume-level' ? node.parentElement : node, {attributes: true});
        }, [id, attribute]),
        seen: (id, attribute) => page.evaluate(key => window.seen[key], id + attribute),
        /** The other device has it well before its next check-in would have brought it. */
        arrives: async expected => {
            const from = Date.now();
            await until(there, expected, 4000);
            return Date.now() - from;
        },
        /** Nothing is wider than its place, too small to press, cut or under something else. */
        lies: async (step, scope) => {
            const faults = await page.evaluate(([scope, touch]) => {
                const faults = [], seen = node => node.checkVisibility();
                if (document.documentElement.scrollWidth > document.documentElement.clientWidth) faults.push('the page scrolls sideways');
                for (const node of document.querySelectorAll(scope + ' :is(button, input)')) {
                    if (!seen(node)) continue;
                    const box = node.getBoundingClientRect(), after = getComputedStyle(node, '::after'), grown = after.content !== 'none' && after.position === 'absolute';
                    const area = grown ? {width: parseFloat(after.width), height: parseFloat(after.height)} : box;
                    if (touch && Math.min(area.width, area.height) < 43.5 && !node.matches('input')) faults.push(`${node.id || node.textContent.trim()} is ${area.width} by ${area.height}`);
                    if (box.bottom > innerHeight + .5 && !node.closest('dialog')) faults.push(`${node.id} hangs below the window`);
                }
                for (const node of document.querySelectorAll(scope + ' :is(.remote-clock, .connect-note, .connect-stop span, #remote-connect > span)')) {
                    if (!seen(node)) continue;
                    if (node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== 'inline') faults.push('cut: ' + node.textContent.trim());
                    if (!node.closest('dialog') && node.getBoundingClientRect().bottom > innerHeight + .5) faults.push('below the window: ' + node.textContent.trim());
                }
                return faults;
            }, [scope, small]);
            assert.deepEqual(faults, [], `${name}: ${step}`);
        },
        shot: async step => {
            if (!process.env.MUSIC_CAPTURE) return;
            await pause(500);
            await page.screenshot({path: path.join(process.env.MUSIC_CAPTURE, `devices-${language}-${name}-${step}.png`)});
        },
        openConnect: async () => {
            await page.press('#remote-connect');
            await at('connect-current').waitFor(); await tools.focused('audio-output-close');
            await at('connect-stop').waitFor();
        },
        closeConnect: async () => { await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.getElementById('audio-output-dialog').open); },
        log: server.log,
    };
    return tools;
}

/** Another device plays while this one is idle: its bar and its card in Connect control it. */
async function idle(page, there, name, options, {server, names}) {
    const on = controller(page, name, options, there, server), {small, at, id} = on;
    // Two apps in which nothing has played yet: each shows its own song, and its Play button plays that one.
    await pause(5000);
    for (const app of [page, there]) assert.equal(await app.locator('#remote-now-playing').count(), 0, `${name}: an app that has played nothing shows the song of the other`);
    await there.press('#play'); await until(there, {playing: true});
    await page.locator('#remote-now-playing').waitFor();
    await on.says('remote-connect', `${t('Playing on')} ${names.phone}`);
    await on.lies('the bar', '#remote-now-playing');
    await on.shot('bar');
    if (small) { await on.openConnect(); await on.lies('Connect', '#audio-output-dialog'); await on.shot('connect'); }

    // One press each: it shows at once, arrives at once and does not jump back.
    await on.watch(id('shuffle'), 'aria-pressed');
    await server.log();
    await page.press('#' + id('shuffle'));
    const first = await on.arrives({shuffle: true});
    // Quick presses: the last choice counts.
    await on.watch(id('repeat'), 'aria-label');
    await on.quick(id('repeat'), 2);
    await on.arrives({repeat: 'one'});
    assert.equal(await at(id('repeat')).getAttribute('aria-pressed'), 'true', `${name}: repeat shows as on`);
    // Twenty steps down on the slider.
    await at(id('volume')).focus();
    if (!small) await on.watch(id('volume'), '--volume-level');
    for (let step = 0; step < 20; step++) await page.keyboard.press('ArrowLeft');
    await on.arrives({volume: '0.8'});
    const sent = (await server.log()).filter(entry => entry.path === '/api/playback/control' && entry.action === 'volume');
    assert.ok(sent.length < 15, `${name}: a drag sends its latest value now and then, not ${sent.length} requests for 20 steps`);
    await pause(2600); // the device has reported it more than once by now
    assert.deepEqual(await on.seen(id('shuffle'), 'aria-pressed'), ['false', 'true'], `${name}: shuffle stays on`);
    assert.deepEqual(await on.seen(id('repeat'), 'aria-label'), ['Repeat off', 'Repeat all', 'Repeat one'].map(text => t(text)), `${name}: repeat goes through its steps once`);
    if (!small) {
        const levels = (await on.seen('remote-volume', '--volume-level')).map(parseFloat);
        assert.deepEqual(levels, [...levels].sort((a, b) => b - a), `${name}: the volume only went down: ${levels}`);
        assert.equal(levels.at(-1), 80);
        // Mute and back to the volume before it, faster than the other device answers.
        await page.press('#remote-mute');
        await page.waitForFunction(label => document.getElementById('remote-mute').getAttribute('aria-label') === label, t('Unmute'), {timeout: 500, polling: 20});
        await on.arrives({volume: '0'});
        await on.quick('remote-mute', 3);
        await on.arrives({volume: '0.8'});
        assert.equal(await at('remote-mute').getAttribute('aria-pressed'), 'false');
    }
    assert.equal((await player(page)).volume, '1', `${name}: this device keeps its own volume`);
    await until(there, {saved: '0.8'}); // the device remembers it

    // The rest of the transport.
    const song = (await player(there)).song;
    await page.press('#' + id('next'));
    await there.waitForFunction(song => document.getElementById('fixture-device').dataset.song !== song, song, {timeout: 4000});
    await page.press(small ? '#connect-toggle' : '#remote-toggle');
    await on.arrives({playing: false});
    if (!small) await on.says('remote-connect', `${t('Paused on')} ${names.phone}`);
    await page.press(small ? '#connect-toggle' : '#remote-toggle');
    await on.arrives({playing: true});

    // Connect: opened from the line, closed back to it.
    if (small) await on.closeConnect(); else { await on.openConnect(); await on.lies('Connect', '#audio-output-dialog'); await on.shot('connect'); await on.closeConnect(); }
    await on.focused('remote-connect');
    await on.openConnect();
    if (!small) {
        assert.equal(await page.locator('.connect-transport').isVisible(), false, `${name}: the bar has the transport buttons already`);
        await at('connect-volume').focus(); await page.keyboard.press('ArrowRight');
        await on.arrives({volume: '0.81'});
    }

    // Stop: silent there, gone here, and nothing of the song or the list is lost.
    const before = await player(there);
    await page.press('#connect-stop');
    await on.arrives({playing: false});
    await on.toast(t('Stopped on {0}.', names.phone));
    await page.waitForFunction(() => !document.getElementById('audio-output-dialog').open);
    await page.locator('#remote-now-playing').waitFor({state: 'detached'});
    await on.focused('play');
    await on.shot('stopped');
    await pause(6500); // the stopped device has checked in at least once more
    assert.equal(await page.locator('#remote-now-playing').count(), 0, `${name}: a stopped device does not come back by itself`);
    const after = await player(there);
    assert.deepEqual([after.song, after.queue], [before.song, before.queue], `${name}: the stopped device keeps its song and list`);
    await there.press('#play'); await until(there, {playing: true, song: before.song});
    await page.locator('#remote-now-playing').waitFor();
    await on.focused('remote-toggle'); // its bar takes the place of this one's, and the focus of its Play button
    return first;
}

/** This device's own music plays on the other device: the player bar controls it. */
async function remote(page, there, name, options, {server, names}) {
    const on = controller(page, name, options, there, server), {small, at} = on;
    await page.press('#play'); await until(page, {playing: true});
    const connect = async () => {
        if (small) { await page.press('#player-more'); await at('player-options-close').waitFor(); }
        await page.press('#connect-device'); await on.focused('audio-output-close');
    };
    await connect();
    await page.press(page.locator('.device-option').filter({hasText: names.phone}));
    await until(there, {playing: true}); await until(page, {remote: names.phone, playing: false});
    await page.waitForFunction(() => !document.getElementById('audio-output-dialog').open);
    if (!small) await on.focused('connect-device');
    const own = await player(page);

    // The bar's own buttons are the other device's now. On a phone they are on the full player and in its options.
    if (small) { await page.press('#player-options-close'); await page.press('#show-queue'); await at('player-collapse').waitFor(); }
    await on.shot('remote');
    await on.watch('shuffle-toggle', 'aria-pressed');
    await page.press('#shuffle-toggle');
    await on.arrives({shuffle: true});
    if (small) { await page.press('#player-more'); await at('player-options-close').waitFor(); }
    await on.quick(small ? 'sheet-repeat-toggle' : 'repeat-toggle', 4);
    await on.arrives({repeat: 'all'});
    if (small) { await page.press('#player-options-close'); await on.focused('player-more'); }
    else {
        await at('volume').focus();
        for (let step = 0; step < 10; step++) await page.keyboard.press('ArrowLeft');
        await on.arrives({volume: '0.9'});
        assert.equal(await at('volume').inputValue(), '0.9');
    }
    assert.deepEqual(await on.seen('shuffle-toggle', 'aria-pressed'), ['false', 'true'], `${name}: shuffle stays on`);

    // What changes there shows here too: a press on that device, its next song and its list.
    await there.press('#shuffle-toggle'); await until(there, {shuffle: false});
    await page.waitForFunction(() => document.getElementById('shuffle-toggle').getAttribute('aria-pressed') === 'false', null, {timeout: 12000});
    await page.evaluate(() => familyhub.focus?.('play')); await at('play').focus();
    await there.locator('.transport-buttons button').nth(3).click(); // next
    await there.waitForFunction(song => document.getElementById('fixture-device').dataset.song !== song, own.song);
    const now = await player(there);
    await until(page, {song: now.song, queue: now.queue}, 12000);
    await on.focused('play');

    if (small) { await page.press('#player-collapse'); }
    await connect();
    assert.equal(await page.locator('.connect-transport').count(), 0, `${name}: the player has the transport buttons already`);
    await at('connect-volume').waitFor(); await on.lies('Connect', '#audio-output-dialog');
    await on.shot('remote-connect');
    await page.press('#connect-stop');
    await on.arrives({playing: false});
    await until(page, {remote: ''});
    await on.toast(t('Stopped on {0}.', names.phone));
    await on.focused('play');
    const back = await player(page);
    assert.deepEqual([back.song, back.volume, back.playing], [now.song, own.volume, 'false'], `${name}: this device is itself again, at the song that played there`);
    assert.equal(back.saved, own.saved, `${name}: nothing of the other device was saved here`);
}

/** An Android phone gives its volume too: in its own few steps, without the slider jumping to them, and its own buttons show here. */
async function phone(page, there, name, options, {server}) {
    const on = controller(page, name, options, there, server), {small, at, id} = on, slider = at(id('volume'));
    const shows = (value, timeout = 3000) => page.waitForFunction(([id, value]) => document.getElementById(id)?.value === value, [id('volume'), value], {timeout}).catch(async () =>
        assert.fail(`${name}: the volume shows ${await slider.inputValue()}, expected ${value}`));
    await there.press('#play'); await until(there, {playing: true, step: 6});
    await page.locator('#remote-now-playing').waitFor();
    if (small) await on.openConnect();
    await slider.waitFor();
    await shows('0.4');
    if (small) assert.equal(await at('connect-note').count(), 0, `${name}: nothing to explain`);
    await on.lies('an Android phone', small ? '#audio-output-dialog' : '#remote-now-playing');
    await on.shot('phone-volume');

    // Between two steps the phone takes the nearest one, and the slider stays where it was put, also after the next check-ins.
    await slider.focus();
    for (let step = 0; step < 10; step++) await page.keyboard.press('ArrowRight');
    await on.arrives({step: 8});
    await pause(6500);
    await shows('0.5');
    assert.equal((await player(there)).step, '8', `${name}: the phone keeps its step`);
    if (!small) {
        await page.press('#remote-mute'); await on.arrives({step: 0});
        await page.press('#remote-mute'); await on.arrives({step: 8});
        await shows('0.5');
        await slider.focus();
    }
    // The loudest, silent, and quiet, which can still be heard.
    await page.keyboard.press('End'); await on.arrives({step: 15});
    await page.keyboard.press('Home'); await on.arrives({step: 0});
    await page.keyboard.press('ArrowRight'); await on.arrives({step: 1});
    // The button at its side: the slider follows with the phone's next check-in, and nothing takes the focus.
    const before = Number((await player(there)).step);
    await there.evaluate(() => document.getElementById('fixture-louder').click());
    await until(there, {step: before + 1});
    await shows(String(Math.round((before + 1) / 15 * 100) / 100), 12000);
    await on.focused(id('volume'));
    assert.equal((await player(there)).volume, '1', `${name}: the app there plays at full volume, the phone sets how loud that is`);
}

/** Limits and trouble: an iPhone keeps its own volume, an older app takes nothing, and a press that does not arrive says so. */
async function limits(page, there, name, options, {server, names}) {
    const on = controller(page, name, options, there, server), {small, at, id} = on;
    const own = t('{0} uses its own volume buttons.', names.phone), older = t('Update FamilyHub on {0} to change this from here.', names.phone);
    await there.press('#play'); await until(there, {playing: true});
    await page.locator('#remote-now-playing').waitFor();
    if (!small) {
        assert.equal(await at('remote-volume').count(), 0, `${name}: no slider that does nothing`);
        await on.pressOff('remote-mute'); await on.toast(own);
        await page.mouse.move(600, 200); await at('remote-mute').hover();
        await page.locator('.app-tooltip.is-visible').filter({hasText: own}).waitFor();
    }
    await on.openConnect();
    await on.says('connect-note', own);
    assert.equal(await at('connect-volume').count(), 0);
    await on.lies('Connect for a phone', '#audio-output-dialog');
    await on.shot('phone-connect');
    if (small) { await page.press('#connect-shuffle'); await on.arrives({shuffle: true}); await page.press('#connect-shuffle'); await on.arrives({shuffle: false}); }
    await at('connect-stop').focus();

    // The app there is an older one: every new control says so, and Stop hands its focus on when it goes.
    await server.set('older', 'on');
    await on.says('connect-note', older);
    await on.focused('audio-output-close');
    assert.equal(await at('connect-stop').count(), 0);
    if (small) assert.equal(await at('connect-shuffle').getAttribute('aria-disabled'), 'true');
    await on.shot('older-connect');
    await on.closeConnect(); await on.focused('remote-connect');
    if (!small) {
        await on.pressOff('remote-shuffle'); await on.toast(older);
        assert.equal((await player(there)).shuffle, 'false');
        const song = (await player(there)).song;
        await page.press('#remote-next'); // what older apps know still works, with their next check-in
        await there.waitForFunction(song => document.getElementById('fixture-device').dataset.song !== song, song, {timeout: 9000});
    }
    await server.set('older', 'off');
    await page.waitForFunction(([id, small]) => small || document.getElementById(id).getAttribute('aria-disabled') === 'false', ['remote-shuffle', small], {timeout: 14000});
    if (small) { await page.press('#remote-connect'); await at('connect-stop').waitFor({timeout: 14000}); }

    // The server does not answer: the button goes back and the page says what to do.
    await server.set('fail', 'on');
    await page.press('#' + id('shuffle'));
    const unreached = t('The change did not reach {0}. Check that FamilyHub is open there and try again.', names.phone);
    await page.locator(small ? '#audio-output-dialog .fh-notice-text' : '#feedback .fh-notice-text').filter({hasText: unreached}).waitFor();
    assert.equal(await at(id('shuffle')).getAttribute('aria-pressed'), 'false', `${name}: a choice that did not arrive is taken back`);
    assert.ok(await page.locator(small ? '#connect-trouble' : '#feedback').evaluate(node => { const box = node.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight; }), `${name}: the message is on the screen`);
    await on.shot('unreached');
    // Slow, and pressed three times: one request at a time, and the last choice wins.
    await server.set('fail', 'off'); await server.set('slow', '0.8'); await server.log();
    await on.watch(id('shuffle'), 'aria-pressed');
    await at(id('shuffle')).focus();
    await on.quick(id('shuffle'), 3);
    await until(there, {shuffle: true}, 9000);
    await pause(2500);
    const sent = (await server.log()).filter(entry => entry.action === 'shuffle').map(entry => entry.value);
    assert.ok(sent.length <= 2 && sent.at(-1) === true, `${name}: requests for three quick presses: ${sent}`);
    assert.deepEqual(await on.seen(id('shuffle'), 'aria-pressed'), ['false', 'true', 'false', 'true'], `${name}: the button follows the presses and stays`);
    await on.focused(id('shuffle'));
    await server.set('slow', '0');
}

/** A phone in a pocket: FamilyHub plays there in the background. Paused from here it can go on from here; paused there it goes quiet. */
async function pocket(page, there, name, options, {server, names}) {
    const on = controller(page, name, options, there, server), {at} = on, bar = page.locator('#remote-now-playing');
    const listed = async () => (await server.devices()).find(device => device.name === names.phone);
    await there.press('#play'); await until(there, {playing: true});
    await bar.waitFor();
    await there.evaluate(() => document.getElementById('fixture-window').click());
    await until(there, {window: 'behind'});

    // Paused on the phone itself: it says so and stops listening. A press after that says that it did not arrive.
    await there.press('#play'); await until(there, {playing: false});
    await on.says('remote-connect', `${t('Paused on')} ${names.phone}`);
    await at('remote-toggle').focus(); await page.keyboard.press('Enter');
    await page.locator('#feedback .fh-notice-text').filter({hasText: t('The change did not reach {0}. Check that FamilyHub is open there and try again.', names.phone)}).waitFor({timeout: 20000});
    await bar.waitFor({state: 'detached'});
    await on.focused('play');
    assert.equal((await player(there)).playing, 'false');
    await on.shot('lost');

    // Paused from here: twenty seconds later it is still there, and Play works.
    await there.press('#play'); await until(there, {playing: true});
    await bar.waitFor();
    await page.press('#remote-toggle');
    await on.arrives({playing: false});
    await on.says('remote-connect', `${t('Paused on')} ${names.phone}`);
    await pause(20000);
    assert.equal((await listed())?.status, 'paused', `${name}: a phone paused from here stays in the list`);
    await on.says('remote-connect', `${t('Paused on')} ${names.phone}`);
    await page.press('#remote-toggle');
    const again = await on.arrives({playing: true});
    await on.says('remote-connect', `${t('Playing on')} ${names.phone}`);

    // Stopped from here: gone at once, and it does not come back by itself.
    await on.openConnect();
    await page.press('#connect-stop');
    await on.arrives({playing: false});
    await bar.waitFor({state: 'detached'});
    await pause(1500);
    assert.equal((await listed())?.track ?? null, null, `${name}: a stopped phone in the background says so`);
    await pause(5000);
    assert.equal(await bar.count(), 0, `${name}: a stopped phone does not come back by itself`);
    assert.equal((await at('feedback').textContent()).trim(), '', `${name}: no trouble with a press that arrived`);
    return again;
}

/** A computer whose window is behind others: its paused song leaves the bar here, and music can still be sent to it. */
async function rest(page, there, name, options, {server, names}) {
    const on = controller(page, name, options, there, server), {small, at} = on, bar = page.locator('#remote-now-playing');
    const ownButton = () => there.evaluate(() => document.getElementById('play').click());
    await there.press('#play'); await until(there, {playing: true});
    await there.evaluate(() => document.getElementById('fixture-window').click()); await until(there, {window: 'behind'});
    await bar.waitFor();

    // Paused from here, it can go on from here.
    await page.press('#remote-toggle'); await on.arrives({playing: false});
    await pause(12000);
    await on.says('remote-connect', `${t('Paused on')} ${names.phone}`);
    await page.press('#remote-toggle'); await on.arrives({playing: true});
    await pause(2000); // seen here: from now on what happens there counts

    // Paused there, it rests: this device shows itself again, and the focus goes to its Play button.
    await ownButton(); await until(there, {playing: false});
    await on.says('remote-connect', `${t('Paused on')} ${names.phone}`);
    await at('remote-toggle').focus();
    await bar.waitFor({state: 'detached', timeout: 14000});
    await on.focused('play');
    assert.ok((await server.devices()).find(device => device.name === names.phone).track, `${name}: a program still sees the song that rests there`);
    await page.press('#play'); await until(page, {playing: true});
    const {song} = await player(page);
    assert.equal((await player(there)).playing, 'false', `${name}: Play is for this device again`);

    // Music from here starts there although nobody looks at that window. Paused there, it comes back to this device after a moment.
    if (small) { await page.press('#player-more'); await at('player-options-close').waitFor(); }
    await page.press('#connect-device');
    await page.press(page.locator('.device-option').filter({hasText: names.phone}));
    await until(there, {playing: true, song, window: 'behind'}); await until(page, {remote: names.phone, playing: false});
    await ownButton(); await until(there, {playing: false});
    await until(page, {remote: '', song}, 30000);
    if (small) await page.press('#player-options-close'); // Connect was opened from the song's options
    await page.press('#play'); await until(page, {playing: true, song});
    assert.equal((await player(there)).playing, 'false');
}

/** The device this one controls goes away. */
async function gone(page, there, name, options, {server, names}) {
    const on = controller(page, name, options, there, server), {small, at} = on;
    await page.press('#play'); await until(page, {playing: true});
    if (small) { await page.press('#player-more'); await at('player-options-close').waitFor(); }
    await page.press('#connect-device');
    await page.press(page.locator('.device-option').filter({hasText: names.phone}));
    await until(there, {playing: true}); await until(page, {remote: names.phone});
    // Another list plays there: this device goes on with that one, and never puts its place onto a song of its own.
    await there.press(there.locator('.hub-card, [data-view-slot="Home"] .playlist-card, [data-view-slot="Home"] .music-card').first()).catch(() => {});
    const last = await player(there);
    await until(page, {song: last.song, queue: last.queue}, 12000);
    if (!small) await at('volume').focus();
    await there.goto('about:blank');
    await until(page, {remote: ''}, 45000);
    const mine = await player(page);
    assert.deepEqual([mine.song, mine.queue, mine.playing], [last.song, last.queue, 'false'], `${name}: it stands at the song that played there`);
    if (!small) await on.focused('volume');
    assert.equal(await page.locator('#device-strip').count(), 0);
}

const parts = {idle: [idle, ROOM], remote: [remote, ROOM], phone: [phone, PHONE], limits: [limits, IPHONE], pocket: [pocket, PHONE], rest: [rest, ROOM], gone: [gone, ROOM]};
(async () => {
    const wanted = (list, all) => list ? all.filter(name => list.split(',').includes(name)) : all;
    for (const [name, engine, options] of profiles.filter(([name]) => wanted(process.env.PROFILES, profiles.map(([name]) => name)).includes(name))) {
        for (const part of wanted(process.env.PARTS, Object.keys(parts))) {
            const [run, other] = parts[part];
            await withDevices(async places => {
                const browser = await engine.launch(), elsewhere = await chromium.launch();
                try {
                    const there = await openMusic(elsewhere, places.phone, {viewport: {width: 1280, height: 720}});
                    const page = await openMusic(browser, places.pc, options);
                    const first = await run(page, there, name, options, places).catch(async error => {
                        if (process.env.MUSIC_CAPTURE) await page.screenshot({path: path.join(process.env.MUSIC_CAPTURE, `failed-${name}-${part}.png`)});
                        throw error;
                    });
                    assert.deepEqual([...page.errors, ...there.errors], []);
                    console.log(`PASS ${name} ${part} (${language})${first ? `, a press arrived after ${first} ms` : ''}`);
                } finally { await browser.close(); await elsewhere.close(); }
            }, {pc: options.isMobile ? PHONE : PC, phone: other === PHONE && options.isMobile ? {...PHONE, DEVICE_NAME: "Kit's phone"} : other});
        }
    }
})().catch(error => { console.error(error); process.exitCode = 1; });

// Two devices of one profile, each an app host of its own, on the server's own device list and presses (support/playback_server.py).
const {spawn} = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');
const {startHost, fixturePage} = require('./support/music_popup_fixture.cjs');

const freePort = () => new Promise((resolve, reject) => {
    const probe = net.createServer().once('error', reject);
    probe.listen(0, '127.0.0.1', () => { const {port} = probe.address(); probe.close(() => resolve(port)); });
});

const PC = {DEVICE_NAME: 'Desk PC', DEVICE_KIND: 'windows'}, PHONE = {DEVICE_NAME: "Alex's phone", DEVICE_KIND: 'android'};

/** Runs a test with a computer and a phone. server.set changes how the server behaves, server.log gives the requests since the last call. */
async function withDevices(run, {pc = PC, phone = PHONE} = {}) {
    const address = `http://127.0.0.1:${await freePort()}`;
    const server = spawn(process.env.PYTHON || 'python', [path.join(__dirname, 'support/playback_server.py'), new URL(address).port], {windowsHide: true, stdio: ['ignore', 'ignore', process.env.SERVER_LOG ? 'inherit' : 'ignore']});
    const stops = [async () => { server.kill(); }];
    try {
        const deadline = Date.now() + 15000;
        while (!await fetch(address + '/fixture/devices').then(reply => reply.ok, () => false)) {
            if (server.exitCode !== null || Date.now() > deadline) throw Error('The playback server did not start');
            await delay(100);
        }
        const hosts = await Promise.all([pc, phone].map(async env => {
            const host = `http://127.0.0.1:${await freePort()}`;
            stops.push(await startHost(host, {...env, PLAYBACK_SERVER: address}));
            return host;
        }));
        const json = (where, method = 'GET') => fetch(address + where, {method}).then(reply => reply.json());
        await run({pc: hosts[0], phone: hosts[1], names: {pc: pc.DEVICE_NAME, phone: phone.DEVICE_NAME},
            server: {address, set: (name, value) => json(`/fixture/state/${name}/${value}`, 'POST'), log: () => json('/fixture/log'), devices: () => json('/fixture/devices')}});
    } finally { for (const stop of stops) await stop(); }
}

/** Opens the music area of one of the two apps. */
async function openMusic(browser, address, options) {
    const page = await fixturePage(browser, {colorScheme: 'dark', ...options}, address);
    page.setDefaultTimeout(10000);
    page.press = target => { const node = typeof target === 'string' ? page.locator(target) : target; return options.hasTouch ? node.tap() : node.click(); };
    page.errors = [];
    page.on('pageerror', error => page.errors.push(error.message));
    await page.goto(address);
    await page.locator('.startup-screen').waitFor({state: 'detached', timeout: 20000});
    await page.press(page.locator('.hub-card.hub-music'));
    await page.locator('#play').or(page.locator('#remote-now-playing')).first().waitFor();
    return page;
}

/** What the app of a page plays (PlaybackLinkFixture.razor). */
const player = page => page.locator('#fixture-device').evaluate(node => ({...node.dataset}));

/** Waits until the player of a page is as described. */
async function until(page, expected, timeout = 8000) {
    const wanted = Object.entries(expected).map(([key, value]) => [key, String(value)]);
    await page.waitForFunction(wanted => { const now = document.getElementById('fixture-device')?.dataset; return now && wanted.every(([key, value]) => now[key] === value); }, wanted, {timeout, polling: 50})
        .catch(async error => { throw Error(`Expected ${JSON.stringify(expected)}, found ${JSON.stringify(await player(page))}`, {cause: error}); });
}

module.exports = {withDevices, openMusic, player, until, PC, PHONE};

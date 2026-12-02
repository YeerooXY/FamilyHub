const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [process.cwd(), '../agent-dock']}));
const origin = process.env.POPUP_URL || 'http://127.0.0.1:38869';
const screenshots = path.join(process.cwd(), '.local', 'music-navigation');

const profiles = [
    ['windows-chromium', chromium, {viewport: {width: 1280, height: 900}}],
    ['mac-webkit-emulated', webkit, {viewport: {width: 1440, height: 900}}],
    ['android-chromium-emulated', chromium, devices['Pixel 7']],
    ['iphone-webkit-emulated', webkit, devices['iPhone 13']],
    ['windows-1920-chromium', chromium, {viewport: {width: 1920, height: 1080}}]
];

async function checkNavigation(browser, profile, name) {
    const page = await browser.newPage(profile);
    await page.goto(origin);
    const expectView = view => page.waitForFunction(view =>
        document.querySelector('.workspace')?.dataset.appView === view && document.activeElement?.id === 'view-title', view);
    await page.locator('.hub-grid .hub-music').click();
    await expectView('Home');
    await page.locator('#discovery-shelf .discovery-card').first().waitFor();
    const discoveryRequests = async () => (await page.request.get(origin + '/fixture/navigation-discovery-requests')).json();
    const initialDiscoveryRequests = await discoveryRequests();
    const library = '#open-library';
    const playlists = '#music-navigation button[aria-label="Playlists"]';
    const search = '#music-navigation button[aria-label="Search"]';
    // Both navigation layouts share these callbacks. Dispatch the other layout's tab
    // where a viewport exposes the action through the library switch or search field.
    for (const [view, selector] of [['Library', library], ['Playlists', playlists], ['Search', search]]) {
        await page.locator(selector).first().dispatchEvent('click');
        await expectView(view);
    }

    await page.evaluate(async () => {
        const probe = await import('/perf-probe.js');
        probe.start(null, false);
        window.readNavigationMetrics = probe.flush;
        const content = document.querySelector('.workspace');
        const main = content.querySelector('main');
        const landmarks = {Home: '.home-shortcuts', Library: '.library-toolbar', Playlists: '.playlist-tools', Search: '#view-title', Hub: '.hub-grid'};
        const snapshots = new Map(Array.from(main.querySelectorAll('[data-view-slot]'), node => [node, node.firstElementChild]));
        window.navigationFrames = {states: [], problems: [], snapshots, watching: true};
        const check = () => {
            const trace = window.navigationFrames;
            if (!trace.watching) return;
            if (trace.states.at(-1) !== content.dataset.appView) trace.states.push(content.dataset.appView);
            const shown = [...main.querySelectorAll('[data-view-slot]:not([inert])')];
            const landmark = main.querySelector(landmarks[content.dataset.appView]);
            if (shown.length !== 1 || !landmark?.getClientRects().length) trace.problems.push('Blank or multiple visible views');
            if (document.activeElement === document.body || document.activeElement.closest('[data-view-slot][inert]'))
                trace.problems.push('Lost focus');
            const viewport = document.documentElement;
            if (viewport.scrollWidth > viewport.clientWidth || main.scrollWidth > main.clientWidth)
                trace.problems.push('Horizontal overflow');
            requestAnimationFrame(check);
        };
        check();
    });

    const burst = ['#open-home', library, playlists, search, library, '#open-home', search, playlists, library, '#switcher-hub'];
    await page.evaluate(async selectors => {
        for (const selector of selectors) {
            document.querySelector(selector).click();
            await new Promise(resolve => setTimeout(resolve, 5));
        }
    }, burst);
    await expectView('Hub');
    assert.deepEqual(await page.evaluate(() => window.navigationFrames.states), ['Search', 'Hub'], name);

    const back = await page.request.post(origin + '/fixture/native-back');
    assert.equal(await back.json(), true, name);
    await expectView('Search');
    const state = await page.evaluate(() => {
        const trace = window.navigationFrames;
        trace.watching = false;
        const slots = [...document.querySelectorAll('[data-view-slot]')];
        return {
            problems: trace.problems,
            states: trace.states,
            retained: slots.every(node => trace.snapshots.get(node) === node.firstElementChild),
            hidden: slots.filter(node => node.inert).every(node =>
                getComputedStyle(node).display === 'none' && node.getAttribute('aria-hidden') === 'true'),
            count: slots.length
        };
    });
    assert.deepEqual(state.problems, [], name);
    assert.deepEqual(state.states, ['Search', 'Hub', 'Search'], name);
    assert(state.retained && state.hidden && state.count === 3, name + ': retained screen nodes changed');
    await page.waitForFunction(() => window.readNavigationMetrics().screens.hub?.n === 1);
    await page.screenshot({path: path.join(screenshots, name + '.png')});
    await page.locator('#open-home').click();
    await expectView('Home');
    assert(await page.locator('#discovery-shelf .discovery-card').first().isVisible(), name + ': cached discovery shelf missed the first Home render');
    assert.equal(await discoveryRequests(), initialDiscoveryRequests, name + ': fresh discovery was fetched again');
    console.log(name + ' passed');
}

(async () => {
    await fs.mkdir(screenshots, {recursive: true});
    assert((await fetch(origin + '/fixture/startup/navigation', {method: 'POST'})).ok);
    try {
        for (const [name, engine, profile] of profiles) {
            const browser = await engine.launch({headless: true});
            try { await checkNavigation(browser, profile, name); }
            finally { await browser.close(); }
        }
    } finally {
        await fetch(origin + '/fixture/startup/none', {method: 'POST'});
    }
})().catch(error => { console.error(error); process.exitCode = 1; });

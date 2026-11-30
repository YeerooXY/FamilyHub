const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');

async function check(page, touch) {
    const panel = page.locator('#app-switcher');
    const opener = page.getByRole('button', {name: 'Switch apps', exact: true});
    const activate = control => touch ? control.tap() : control.click();
    const choose = async (app, title, screen) => {
        await activate(opener);
        await activate(panel.getByRole('button', {name: app, exact: true}));
        await panel.waitFor({state: 'hidden'});
        const heading = page.getByRole('heading', {name: title, exact: true, level: 1});
        await heading.waitFor();
        await page.locator(screen).waitFor();
        await page.waitForFunction(id => document.activeElement?.id === id ||
            document.activeElement?.matches('main#content'), await heading.getAttribute('id'));
        assert.equal(await page.evaluate(() => !!document.activeElement && document.activeElement !== document.body), true);
    };

    await page.goto(origin);
    await activate(page.locator('.hub-card.hub-music'));
    await activate(page.getByRole('button', {name: 'Playlists', exact: true}));
    await page.locator('.workspace[data-app-view="Playlists"]').waitFor();
    await choose('Music', 'Home', '.home-view');
    await choose('Daily Wordle', 'Wordle', '.daily-wordle');
    await choose('Movies & TV', 'Movies & TV', '.movie-browse');

    await activate(page.getByRole('button', {name: 'Harbour Town', exact: true}).first());
    const detail = page.getByRole('region', {name: 'Harbour Town', exact: true});
    await detail.waitFor();
    if (!touch) {
        await activate(opener);
        await panel.waitFor();
        await page.goBack();
        await panel.waitFor({state: 'hidden'});
        assert.equal(await detail.isVisible(), true);
    }
    await choose('Movies & TV', 'Movies & TV', '.movie-browse');
    // The home hero shares the film's name, so check the detail view by its class.
    await page.locator('.movie-series').waitFor({state: 'detached'});

    await choose('Files', 'Files', '.files');
    const family = page.getByRole('tab', {name: 'Family', exact: true});
    await activate(family);
    assert.equal(await family.getAttribute('aria-selected'), 'true');
    await choose('Files', 'Files', '.files');
    await page.waitForFunction(() => [...document.querySelectorAll('[role=tab]')].some(tab => tab.textContent.trim() === 'My files' && tab.getAttribute('aria-selected') === 'true'));
    await choose('Leaderboard', 'Leaderboard', '.leaderboard-page');
    await choose('FamilyHub home', 'FamilyHub', '.hub-apps');
}

runWithFixture(async () => {
    const profiles = [
        ['Chromium desktop', chromium, {viewport: {width: 1280, height: 900}}],
        ['Pixel 7', chromium, devices['Pixel 7']],
        ['iPhone 14 WebKit', webkit, devices['iPhone 14']],
    ];
    assert.ok((await fetch(origin + '/fixture/startup/movies-polish', {method: 'POST', redirect: 'error'})).ok);
    try {
        for (const [name, engine, options] of profiles) {
            const browser = await engine.launch({headless: true});
            try {
                await check(await fixturePage(browser, options), options.hasTouch);
                console.log(`${name}: switcher navigation passed`);
            } finally { await browser.close(); }
        }
    } finally {
        await fetch(origin + '/fixture/startup/none', {method: 'POST', redirect: 'error'});
    }
}).catch(error => { console.error(error); process.exitCode = 1; });

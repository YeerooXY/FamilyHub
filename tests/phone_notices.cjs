// Phone notifications (27 Dec 2026): the steps in Settings, a test message, and a tapped notification that opens the
// shopping list, across PC, Mac, Android and iPhone profiles, 2000 px, phone landscape, light theme and Hungarian.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.GROCERIES_CAPTURE;
if (capture) fs.mkdirSync(capture, {recursive: true});

const profiles = [
    ['windows-chromium-1280', chromium, {viewport: {width: 1280, height: 720}}],
    ['mac-webkit-1280', webkit, {viewport: {width: 1280, height: 800}, deviceScaleFactor: 2}],
    ['android-chrome-360', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 760}}],
    ['iphone-safari-13', webkit, devices['iPhone 13']],
];

async function verifyLayoutAndLabels(page, panel, tag) {
    assert.equal(await panel.locator('li').count(), 4, tag + ' steps');
    const labels = [];
    for (const button of await panel.locator('button').all()) {
        const box = await button.boundingBox();
        assert(box && box.height >= 44 && box.width >= 44, `${tag} touch size ${box?.width}x${box?.height}`);
        const label = ((await button.getAttribute('aria-label')) || (await button.textContent()) || '').trim();
        assert(label.length > 0, tag + ' empty label');
        labels.push(label);
    }
    assert.equal(new Set(labels).size, labels.length, `${tag} duplicate labels: ${labels.join(', ')}`);
    const fit = await panel.evaluate(node => ({
        panelScroll: node.scrollWidth,
        panelClient: node.clientWidth,
        docScroll: document.documentElement.scrollWidth,
        docClient: document.documentElement.clientWidth
    }));
    assert(fit.panelScroll <= fit.panelClient + 1 && fit.docScroll <= fit.docClient, `${tag} sideways ${JSON.stringify(fit)}`);
}

async function check(name, engine, options) {
    const browser = await engine.launch();
    try {
        const scheme = name === 'mac-webkit-1280' ? 'light' : 'dark';
        const page = await fixturePage(browser, {...options, colorScheme: scheme});
        page.setDefaultTimeout(15000);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.request.post(origin + '/fixture/startup/default');
        await page.request.post(origin + '/fixture/groceries/default');
        await page.goto(origin);
        await page.getByRole('button', {name: /^(Open profile menu|Profile)/}).first().click();
        await page.getByRole('button', {name: /^Settings$/}).or(page.getByRole('menuitem', {name: /^Settings$/})).first().click();
        await page.locator('#settings-general').click();
        const panel = page.locator('.phone-notices');
        await panel.scrollIntoViewIfNeeded();
        await verifyLayoutAndLabels(page, panel, name);

        await page.locator('#phone-notices-server').click();
        await panel.getByRole('status').getByText('Copied').waitFor();
        assert.equal((await page.locator('#phone-notices-server').textContent()).trim(), 'Copied', name);
        await page.locator('#phone-notices-channel').click();
        await page.locator('#phone-notices-channel', {hasText: 'Copied'}).waitFor();
        assert.equal((await page.locator('#phone-notices-server').textContent()).trim(), 'Copy the address', name);

        await page.locator('#phone-notices-test').focus();
        await page.keyboard.press('Enter');
        await page.keyboard.press('Enter'); // quick second press while or right after sending
        await panel.getByText('Sent. It should reach your phone within a few seconds.').waitFor();
        assert.equal(await page.evaluate(() => document.activeElement?.id), 'phone-notices-test', name + ' focus stays');
        if (capture) await page.screenshot({path: path.join(capture, `${name}-phone-notices.png`)});

        if (name === 'windows-chromium-1280') {
            await page.setViewportSize({width: 2000, height: 900});
            await panel.scrollIntoViewIfNeeded();
            await verifyLayoutAndLabels(page, panel, name + '-2000');
            if (capture) await page.screenshot({path: path.join(capture, `${name}-2000-phone-notices.png`)});
        }
        if (name === 'android-chrome-360') {
            await page.locator('#settings-language').selectOption('hu');
            await panel.getByRole('heading', {name: 'Értesítések a telefonon'}).waitFor();
            await panel.scrollIntoViewIfNeeded();
            await verifyLayoutAndLabels(page, panel, name + '-hu');
            if (capture) await page.screenshot({path: path.join(capture, `${name}-hu-phone-notices.png`)});
            await page.setViewportSize({width: 760, height: 360});
            await panel.scrollIntoViewIfNeeded();
            await verifyLayoutAndLabels(page, panel, name + '-landscape-hu');
            if (capture) await page.screenshot({path: path.join(capture, `${name}-landscape-hu-phone-notices.png`)});
            await page.locator('#settings-language').selectOption('en');
            await panel.getByRole('heading', {name: 'Phone notifications'}).waitFor();
        }

        await page.request.post(origin + '/fixture/game-link?url=' + encodeURIComponent('familyhub://groceries'));
        await page.locator('.gro-page .gro-item').first().waitFor();
        assert.notEqual(await page.evaluate(() => document.activeElement?.tagName), 'BODY', name);
        assert.deepEqual(errors, [], name);
        console.log(`ok ${name}`);
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    const only = process.env.PROFILE || process.argv[2];
    for (const [name, engine, options] of profiles) if (!only || name.startsWith(only)) await check(name, engine, options);
});

// Prices the family enters, loyalty cards and the barcode scanner in Groceries (28 Dec 2026), on the four default browser
// profiles. Chromium gets a made-up camera that shows a barcode; WebKit has none, so it types the number. PROFILE=<name> runs one
// profile, GROCERIES_CAPTURE=<folder> saves screenshots and FAMILYHUB_LANGUAGE=hu checks the layout in Hungarian.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.GROCERIES_CAPTURE;

const profiles = [
    ['windows-chromium-1280', chromium, {viewport: {width: 1280, height: 720}}],
    ['mac-webkit-1280', webkit, {viewport: {width: 1280, height: 800}, deviceScaleFactor: 2}],
    ['android-chrome-360', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 700}}],
    ['iphone-safari-13', webkit, devices['iPhone 13']],
    ['android-sideways', chromium, {...devices['Pixel 7'], viewport: {width: 780, height: 360}}],
];
const plain = text => text.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
const set = state => fetch(origin + '/fixture/' + state, {method: 'POST'});

// A camera picture with an EAN-13 barcode in its middle, as a y4m film.
function film(code) {
    const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
    const R = L.map(bits => bits.replace(/./g, bit => bit === '0' ? '1' : '0')), G = R.map(bits => [...bits].reverse().join(''));
    const parity = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'][code[0]];
    const bars = '101' + [...code.slice(1, 7)].map((digit, i) => (parity[i] === 'L' ? L : G)[digit]).join('') + '01010' + [...code.slice(7)].map(digit => R[digit]).join('') + '101';
    const width = 640, height = 480, scale = 3, left = (width - bars.length * scale) >> 1, luma = Buffer.alloc(width * height, 200);
    for (let y = 170; y < 310; y++) for (let x = 0; x < bars.length * scale; x++) if (bars[Math.floor(x / scale)] === '1') luma[y * width + left + x] = 20;
    const frame = Buffer.concat([Buffer.from('FRAME\n'), luma, Buffer.alloc(width * height / 2, 128)]);
    const file = path.join(os.tmpdir(), `familyhub-barcode-${process.pid}.y4m`);
    fs.writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${width} H${height} F10:1 Ip A1:1 C420\n`), frame, frame, frame]));
    return file;
}

async function check(name, engine, options) {
    const camera = engine === chromium, picture = camera ? film('5991234567894') : null, hungarian = process.env.FAMILYHUB_LANGUAGE === 'hu';
    const browser = await engine.launch(camera ? {args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${picture}`]} : {});
    try {
        await set('groceries/shops');
        const page = await fixturePage(browser, {...options, colorScheme: 'dark'});
        page.setDefaultTimeout(8000);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const at = id => page.locator('#' + id);
        const active = id => page.waitForFunction(id => document.activeElement?.id === id, id, {timeout: 6000})
            .catch(async () => assert.fail(`${name}: focus is on ${await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName)}, not on ${id}`));
        const shot = async part => { if (capture) { await page.waitForTimeout(600); await page.screenshot({path: path.join(capture, `${name}-${part}.png`)}); } };
        const fits = async part => { await page.waitForTimeout(350); assert.deepEqual(await page.evaluate(() => {
            const wrong = [], width = document.documentElement.clientWidth, content = document.getElementById('content'), sheet = document.querySelector('dialog[open]');
            if (document.documentElement.scrollWidth > width + 1 || content.scrollWidth > content.clientWidth + 1) wrong.push('scrolls sideways');
            if (sheet && sheet.scrollWidth > sheet.clientWidth + 1) wrong.push('the sheet scrolls sideways');
            for (const button of (sheet ?? document).querySelectorAll('.gro-page button, dialog[open] button')) {
                const box = button.getBoundingClientRect();
                if (box.width && !button.matches('.shelf-arrow, .dialog-heading button') && (box.width < 43.5 || box.height < 43.5)) wrong.push(`${button.id} is ${box.width | 0} x ${box.height | 0}`);
                if (sheet && box.width && (box.right > width + 1 || box.left < -1)) wrong.push(`${button.id} leaves the window`);
            }
            for (const text of document.querySelectorAll('.gro-good-price, .gro-good-with, .gro-table :is(th, td:not(:has(.gro-link))), .gro-link, dialog[open] button, .gro-scan-prices li'))
                if (text.scrollWidth > text.clientWidth + 1 && getComputedStyle(text).display !== 'inline') wrong.push('cut: ' + text.textContent.trim());
            return wrong;
        }), [], `${name} ${part}`); };
        const text = async selector => plain(await page.locator(selector).first().innerText());
        const rows = async () => (await page.locator('.gro-table').first().locator('tr').allInnerTexts()).map(row => plain(row).replace(/before ?/, 'before '));
        const wait = async (find, wanted, what) => {
            let seen;
            for (let turn = 0; turn < 40; turn++) { seen = await find(); if (JSON.stringify(seen) === JSON.stringify(wanted)) return; await page.waitForTimeout(150); }
            assert.deepEqual(seen, wanted, `${name} ${what}`);
        };

        await page.route('**/fh-art/**', route => route.fulfill({contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#c64"/></svg>'}));
        await page.request.post(origin + '/fixture/startup/default');
        await page.goto(origin);
        await page.getByRole('button', {name: hungarian ? /^Bevásárlás\b/ : /^Groceries\b/}).click();
        await page.locator('.gro-shelf').first().waitFor();

        // A loyalty card changes the price on the card, on the product's page and nowhere else.
        await page.waitForFunction(() => document.getElementById('gro-meat-p-ham'));
        if (!hungarian) assert.match(await text('#gro-meat-p-ham'), /^419 Ft Sliced ham/);
        await at('gro-place').click();
        await active('gro-place-near');
        await fits('place sheet');
        await at('gro-cards-open').click();
        await active('gro-cards-title');
        await at('gro-card-lidl').waitFor();
        assert.equal(await page.locator('.gro-loyalty-cards [role=switch]').count(), 3);
        await fits('cards');
        await at('gro-card-lidl').focus();
        await page.keyboard.press('Space');
        await active('gro-card-lidl');
        assert.equal(await at('gro-card-lidl').isChecked(), true, name + ' the card is on');
        await shot('cards');
        await page.waitForTimeout(400);
        await at('gro-back').click();
        await active('gro-place');
        await page.waitForFunction(() => document.querySelector('#gro-meat-p-ham .gro-good-with'));
        if (!hungarian) assert.match(await text('#gro-meat-p-ham'), /^299 Ft before ?419 Ft with Lidl Plus Sliced ham/);
        await at('gro-meat-p-ham').click();
        await active('gro-good-title');
        if (!hungarian) await wait(rows, ['Lidl with Lidl Plus, until 31 December before 419 Ft299 Ft', 'Penny 459 Ft'], 'the offers of the ham');
        await fits('offer');
        await shot('offer');
        await at('gro-back').click();
        await active('gro-meat-p-ham');

        // Something without a price: found by the search, priced at a shop for a kilo and for a pack.
        await at('gro-goods-find').fill('sweet');
        await at('gro-found-fresh-1003').waitFor();
        await fits('search');
        await shot('search');
        await at('gro-found-fresh-1003').click();
        await active('gro-good-title');
        await at('gro-enter-lidl-1').waitFor();
        if (!hungarian) assert.deepEqual(await rows(), ['Lidl Enter a price', 'Spar Enter a price', 'Penny Enter a price']);
        assert.equal(await at('gro-wrong').count(), 0, name + ' no wrong price to report yet');
        await fits('no price');
        await shot('no-price');
        await at('gro-enter-lidl-1').focus();
        await page.keyboard.press('Enter');
        await active('gro-price-value');
        await fits('price sheet');
        await page.keyboard.press('Enter');
        await active('gro-price-value');
        await page.locator('#gro-price-problem:not(:empty)').waitFor();
        await page.keyboard.type('798');
        await shot('price-sheet');
        await at('gro-price-save').evaluate(node => { node.click(); node.click(); });
        await active('gro-good-title');
        if (!hungarian) {
            await wait(async () => (await rows()).map(row => row.replace(/on \d+ \w+/, 'on DAY')), ['Lidl entered on DAY 798 Ft', 'Spar Enter a price', 'Penny Enter a price'], 'the entered price');
            assert.match(await text('.gro-good-cost'), /^399 Ft/);
        }
        await at('gro-enter-spar-1').click();
        await active('gro-price-value');
        await page.keyboard.type('600');
        await at('gro-per-pack').click();
        await at('gro-price-save').click();
        await active('gro-price-grams');
        await page.keyboard.type('500');
        await fits('pack sheet');
        await shot('price-pack');
        await page.keyboard.press('Enter');
        await active('gro-good-title');
        await page.waitForFunction(() => document.querySelectorAll('.gro-table .gro-link').length === 1);
        if (!hungarian) assert.match((await rows())[1], /^Spar entered on .* 1 200 Ft$/);

        // A wrong price: which shop, a failure that keeps what was typed, then removing it. The focus returns to its button.
        await at('gro-wrong').click();
        await active('gro-wrong-lidl-1');
        await fits('which price');
        await shot('wrong-price');
        await page.keyboard.press('Enter');
        await active('gro-price-value');
        await page.keyboard.type('13');
        await page.keyboard.press('Enter');
        await page.locator('#gro-price-problem:not(:empty)').waitFor();
        assert.equal(await at('gro-price-value').inputValue(), '13', name + ' a failure keeps the price');
        await at('gro-price-forget').click();
        await active('gro-wrong');
        await page.waitForFunction(() => document.querySelectorAll('.gro-table .gro-link').length === 2);
        await at('gro-wrong').click();
        await active('gro-price-value');
        await page.keyboard.press('Escape');
        await active('gro-wrong');
        await at('gro-back').click();
        await active('gro-found-fresh-1003');
        await at('gro-goods-find-clear').click();

        // The scanner: the camera finds the milk by itself; without a camera the number is typed.
        await at('gro-scan-open').click();
        if (camera) {
            await shot('scan');
            await active('gro-scan-name').catch(async problem => { await shot('scan-failed'); throw problem; });
            assert.equal(await page.evaluate(() => document.querySelectorAll('#gro-scan video').length && document.querySelector('#gro-scan video').srcObject?.active), false, name + ' the camera stops with the product');
        } else {
            await active('gro-scan-title');
            await page.waitForFunction(() => document.querySelector('.gro-camera').hidden);
            await fits('no camera');
            await shot('no-camera');
            await at('gro-scan-code').fill('5991234567893');
            await page.keyboard.press('Enter');
            await page.locator('.gro-scan .gro-problem:not(:empty)').waitFor();
            await active('gro-scan-code');
            await at('gro-scan-code').fill('5991234567894');
            await page.keyboard.press('Enter');
            await active('gro-scan-name');
        }
        if (!hungarian) {
            assert.equal(await text('#gro-scan-name'), 'Fresh milk 2.8%');
            assert.deepEqual((await page.locator('.gro-scan-prices li').allInnerTexts()).map(plain), ['Lidl 295 Ft', 'Spar 295 Ft', 'Penny 335 Ft']);
        }
        await fits('found');
        await at('gro-scan-add-more').click();
        await page.waitForFunction(() => document.querySelector('#gro-scan .gro-count-value')?.textContent === '1');
        await shot('found');
        // Its page, and Back to the scanner's button.
        await at('gro-scan-page').click();
        await active('gro-good-title');
        await at('gro-back').click();
        await active('gro-scan-open');

        // A bag from the scales, and a product that nobody knows. The made-up camera would read the milk again, so it is off here.
        await page.evaluate(() => Object.defineProperty(navigator, 'mediaDevices', {value: {getUserMedia: () => Promise.reject(new DOMException('no', 'NotAllowedError')), enumerateDevices: async () => []}, configurable: true}));
        await at('gro-scan-open').click();
        await active('gro-scan-title');
        await page.waitForFunction(() => document.querySelector('.gro-camera').hidden);
        if (!hungarian) assert.match(await text('.gro-scan .gro-hint'), /may not use the camera/);
        await fits('refused');
        await at('gro-scan-code').fill('2812345000007');
        await page.keyboard.press('Enter');
        await active('gro-scan-other');
        await fits('scales');
        await shot('scales');
        await at('gro-scan-back').click();
        await active('gro-scan-title');
        await at('gro-scan-code').fill('4001234567891');
        await at('gro-scan-go').click();
        await active('gro-scan-new');
        await fits('new product');
        await shot('new-product');
        await page.keyboard.press('Enter');
        await page.locator('.gro-scan .gro-problem:not(:empty)').waitFor();
        await active('gro-scan-new');
        await page.keyboard.type('Plum jam');
        await page.keyboard.press('Enter');
        await active('gro-scan-name');
        assert.equal(await text('#gro-scan-name'), 'Plum jam');
        await page.keyboard.press('Escape');
        await active('gro-scan-open');
        assert.deepEqual(errors, [], name + ' page errors');
        console.log(`ok ${name}`);
    } finally {
        await browser.close();
        if (picture) fs.rmSync(picture, {force: true});
    }
}

runWithFixture(async () => {
    if (capture) fs.mkdirSync(capture, {recursive: true});
    const only = process.env.PROFILE || process.argv[2];
    for (const [name, engine, options] of profiles) if (!only || name.startsWith(only)) await check(name, engine, options);
});

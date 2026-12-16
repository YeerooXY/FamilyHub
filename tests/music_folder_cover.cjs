// Playlist picture from an uploaded folder's pictures (16 Dec 2026): one fills the square, two sit side by side,
// three put the first on the left, four make a 2x2 grid. Checked by sampling each cell's colour.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const origin = process.env.POPUP_URL || 'http://127.0.0.1:38869';

async function check(name, engine) {
    const browser = await engine.launch();
    const page = await browser.newPage();
    try {
        await page.goto(origin);
        await page.waitForFunction(() => typeof window.familyhub?.composeCover === 'function');
        const result = await page.evaluate(async () => {
            const colours = ['#ff0000', '#00ff00', '#0000ff', '#ffff00'];
            const solid = colour => { const c = document.createElement('canvas'); c.width = 300; c.height = 200; const x = c.getContext('2d'); x.fillStyle = colour; x.fillRect(0, 0, 300, 200); return c.toDataURL('image/png'); };
            const sample = async (url, points) => {
                const image = new Image(); image.src = url; await image.decode();
                const c = document.createElement('canvas'); c.width = image.naturalWidth; c.height = image.naturalHeight;
                const x = c.getContext('2d'); x.drawImage(image, 0, 0);
                return {size: [image.naturalWidth, image.naturalHeight], jpeg: url.startsWith('data:image/jpeg'),
                    colours: points.map(([px, py]) => Array.from(x.getImageData(px, py, 1, 1).data.slice(0, 3)).map(v => v > 128 ? 1 : 0).join(''))};
            };
            const out = {};
            out.one = await sample(await window.familyhub.composeCover([solid(colours[0])]), [[100, 100], [400, 400]]);
            out.two = await sample(await window.familyhub.composeCover(colours.slice(0, 2).map(solid)), [[128, 256], [384, 256]]);
            out.three = await sample(await window.familyhub.composeCover(colours.slice(0, 3).map(solid)), [[128, 400], [384, 128], [384, 384]]);
            out.four = await sample(await window.familyhub.composeCover(colours.map(solid)), [[128, 128], [384, 128], [128, 384], [384, 384]]);
            out.broken = await window.familyhub.composeCover(['data:image/png;base64,AAAA']);
            return out;
        });
        for (const key of ['one', 'two', 'three', 'four']) assert.deepEqual(result[key].size, [512, 512], name + ' ' + key + ' size');
        assert.ok(result.four.jpeg, name + ' JPEG');
        assert.deepEqual(result.one.colours, ['100', '100']);
        assert.deepEqual(result.two.colours, ['100', '010']);
        assert.deepEqual(result.three.colours, ['100', '010', '001']);
        assert.deepEqual(result.four.colours, ['100', '010', '001', '110']);
        assert.equal(result.broken, null, name + ' unreadable picture');
        console.log(name + ' passed');
    } finally {
        await browser.close();
    }
}

(async () => {
    await check('chromium', chromium);
    await check('webkit', webkit);
})().catch(error => { console.error(error); process.exit(1); });

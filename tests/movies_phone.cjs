'use strict';
// Movies & TV on phones, inside the app's own shell (owner, 25 Dec 2026: a film's screen on mobile looked off). Every
// row, heading and text starts at one margin, shelves run to the window's edge, title pages keep their artwork at the
// top and use the whole width. PHONE_CAPTURE saves a picture per screen.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..'), art = path.join(root, 'clients/FamilyHub.App/wwwroot/movie-art');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture} = require('./music_popup_unification.cjs');
const capture = process.env.PHONE_CAPTURE, pixel = devices['Pixel 7'];
const profiles = [
    ['android-320', chromium, {...pixel, viewport: {width: 320, height: 640}}],
    ['android-360', chromium, {...pixel, viewport: {width: 360, height: 722}}],
    ['android-412', chromium, {...pixel, viewport: {width: 412, height: 800}}],
    ['iphone-webkit', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 664}}],
    ['phone-landscape', chromium, {viewport: {width: 844, height: 390}, isMobile: true, hasTouch: true}],
];
const logo = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 130"><text x="4" y="92" textLength="390" font-family="Georgia" font-size="84" fill="#ffd24a">Snowbound</text></svg>';
const near = (a, b, slack = 1.5) => Math.abs(a - b) <= slack;

async function check(name, engine, options) {
    const browser = await engine.launch(), width = options.viewport.width, portrait = width < 721;
    try {
        const page = await browser.newPage({...options, reducedMotion: 'reduce', serviceWorkers: 'block'}), errors = [];
        page.setDefaultTimeout(12000);
        page.on('pageerror', error => errors.push(String(error)));
        await page.route(/fixture\.test/, route => {
            const url = route.request().url();
            return url.includes('/Logo') ? route.fulfill({contentType: 'image/svg+xml', body: logo})
                : url.includes('/Images/') ? route.fulfill({path: path.join(art, url.includes('/Backdrop') ? 'movie.jpg' : 'movie-alt.jpg')}) : route.abort();
        });
        // The library's preferences are stored per server and profile; the page only knows them once Movies opens.
        await page.addInitScript(() => {
            const get = Storage.prototype.getItem;
            Storage.prototype.getItem = function (key) {
                if (key.startsWith('familyhub:movie-tracks:{')) try { window.movieFixtureViewer ??= JSON.parse(key.slice('familyhub:movie-tracks:'.length).replace(/:[a-z]+$/, '')); } catch {}
                return get.call(this, key);
            };
        });
        const shot = screen => capture ? page.screenshot({path: path.join(capture, `${name}-${screen}.png`)}) : null;
        const sideways = () => page.evaluate(() => [document.documentElement, document.querySelector('main#content')].map(node => node.scrollWidth - node.clientWidth));
        // The last line of a page can be scrolled clear of the bottom row.
        const endsAboveBottomRow = () => page.evaluate(async () => {
            const main = document.querySelector('main#content'), row = document.querySelector('.sidebar'), at = main.scrollTop;
            // A row that arrives late makes the page longer: go on to the end until the length stays the same for ten frames.
            for (let length = -1, same = 0, tries = 0; same < 10 && tries < 200; tries++) {
                same = main.scrollHeight === length ? same + 1 : 0;
                length = main.scrollHeight;
                main.scrollTo(0, length);
                await new Promise(requestAnimationFrame);
            }
            const last = Math.max(...[...main.querySelectorAll('.movie-card, .movie-episode-body, .movie-cast li')].filter(node => node.checkVisibility()).map(node => node.getBoundingClientRect().bottom));
            const top = row.checkVisibility() ? row.getBoundingClientRect().top : innerHeight;
            main.scrollTo(0, at);
            return last - top;
        });
        const home = async (screen, edge, panel) => {
            await page.locator('.movie-shelf .movie-card').first().waitFor();
            const box = await page.evaluate(() => {
                const rect = selector => { const node = [...document.querySelectorAll(selector)].find(node => node.checkVisibility()); if (!node) return null; let box = node.getBoundingClientRect(); if (/^H\d/.test(node.tagName)) { const range = document.createRange(); range.selectNodeContents(node); box = range.getBoundingClientRect(); } return [box.left, box.right]; };
                const dots = [...document.querySelectorAll('.movie-hero-pager .movie-hero-dot')].filter(node => node.checkVisibility()).map(node => node.getBoundingClientRect());
                // The middle of the arrow, the search field, the three dots on a card and the circle drawn behind them.
                const middle = node => { const box = node.getBoundingClientRect(); return [box.left + box.width / 2, box.top + box.height / 2]; };
                const button = [...document.querySelectorAll('.movie-continue-menu-button')].find(node => node.checkVisibility()), spot = button.appendChild(document.createElement('i'));
                const [, left, top] = getComputedStyle(button).backgroundImage.match(/circle at (calc\([^)]*\)|\S+) (calc\([^)]*\)|[^\s,]+)/);
                Object.assign(spot.style, {position: 'absolute', width: 0, height: 0, left, top});
                const circle = middle(spot); spot.remove();
                return {arrow: middle(document.querySelector('#header-back svg'))[1], field: middle(document.querySelector('.header-search .movie-search'))[1], circle, menu: middle(button.querySelector('svg')),
                    gaps: dots.slice(1).map((dot, index) => dot.left - dots[index].right),
                    title: rect('.movie-hero-slide:not([inert]) .movie-hero-title'), heading: rect('.movie-shelf h2'), card: rect('.movie-shelf .movie-card'), lane: rect('.movie-shelf-scroll'),
                    dots: dots.length ? (dots[0].left + dots.at(-1).right) / 2 : null};
            });
            for (const part of ['title', 'heading', 'card']) if (box[part]) assert.ok(near(box[part][0], edge), `${name} ${screen}: the ${part} starts at ${edge}: ${box[part]}`);
            assert.ok(near(box.lane[1], panel), `${name} ${screen}: the shelf runs to ${panel}: ${box.lane}`);
            if (box.dots !== null && portrait) {
                assert.ok(near(box.dots, width / 2, .6), `${name} ${screen}: the row of dots is centred: ${box.dots}`);
                assert.ok(Math.max(...box.gaps) - Math.min(...box.gaps) < .6, `${name} ${screen}: the dots and the bar stand at equal distances: ${box.gaps}`);
            }
            if (portrait) assert.ok(near(box.arrow, box.field, .6), `${name} ${screen}: the back arrow is level with the search field: ${box.arrow} and ${box.field}`);
            assert.ok(near(box.menu[0], box.circle[0], .6) && near(box.menu[1], box.circle[1], .6), `${name} ${screen}: the three dots stand in the middle of their circle: ${box.menu} in ${box.circle}`);
            assert.deepEqual(await sideways(), [0, 0], `${name} ${screen}: no sideways scroll`);
            if (portrait) assert.ok(await endsAboveBottomRow() <= 0, `${name} ${screen}: the last row clears the bottom row`);
            if (capture) await page.waitForTimeout(300);
            await shot(screen);
        };
        const open = async title => {
            await page.locator('.movie-shelf .movie-card').and(page.getByRole('button', {name: title})).filter({visible: true}).last().press('Enter');
            const back = page.locator('.movie-title-back').filter({visible: true});
            await back.waitFor();
            await page.locator('.movie-title-ratings').filter({visible: true}).waitFor();
            await page.waitForFunction(() => { const image = [...document.querySelectorAll('.movie-hero-art')].find(node => node.checkVisibility() && node.closest('.movie-series')); return image?.complete && image.naturalWidth; });
            return back;
        };
        const titlePage = async (screen, title) => {
            const back = await open(title);
            const page1 = await page.evaluate(() => {
                const section = [...document.querySelectorAll(':is(.movie-film-detail, .movie-show-detail)')].find(node => node.checkVisibility()), find = selector => section.querySelector(selector);
                const rect = selector => { const box = find(selector).getBoundingClientRect(); return {left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height}; };
                const tops = [...section.querySelectorAll('.movie-rating-chip')].map(node => Math.round(node.getBoundingClientRect().top));
                const lines = node => { const range = document.createRange(); range.selectNodeContents(node); return new Set([...range.getClientRects()].map(box => Math.round(box.top))).size; };
                return {above: section.getBoundingClientRect().top - document.querySelector('main#content').getBoundingClientRect().top, bar: document.querySelector('.header-search').getBoundingClientRect().height,
                    art: rect(':scope > .movie-hero-art'), poster: rect('.movie-title-intro .movie-art'), actions: rect('.movie-title-actions'), text: rect('.movie-film-description'), arrow: rect('.movie-title-back svg'),
                    ratings: new Set(tops).size, chips: tops.length, wrapped: [...section.querySelectorAll('.movie-title-actions button')].filter(node => node.checkVisibility() && node.textContent.trim() && lines(node) > 1 && node.offsetHeight > 60).map(node => node.textContent),
                    names: [...section.querySelectorAll('.movie-cast strong')].filter(node => node.checkVisibility() && lines(node) > node.textContent.trim().split(/[\s-]+/).length).map(node => node.textContent),
                    focus: document.activeElement?.tagName};
            });
            const at = `${name} ${screen}`;
            assert.ok(near(page1.above, 0), `${at}: nothing stands above the artwork: ${page1.above}`);
            assert.deepEqual([page1.chips, page1.ratings], [3, 1], `${at}: the three scores share a line`);
            assert.deepEqual(page1.names, [], `${at}: no name breaks inside a word`);
            assert.deepEqual(await sideways(), [0, 0], `${at}: no sideways scroll`);
            assert.equal(page1.focus, 'H2', `${at}: the heading has the focus`);
            if (portrait) {
                assert.equal(page1.bar, 0, `${at}: the hidden search field leaves no black strip`);
                assert.ok(near(page1.art.width, width) && page1.art.height < width, `${at}: the artwork keeps its shape at the top: ${JSON.stringify(page1.art)}`);
                for (const part of ['poster', 'actions', 'text', 'arrow']) assert.ok(near(page1[part].left, 16, 4), `${at}: the ${part} starts at the margin: ${page1[part].left}`);
                assert.ok(near(page1.text.right, width - 16) && near(page1.actions.right, width - 16), `${at}: the description and the buttons use the whole width`);
                assert.deepEqual(page1.wrapped, [], `${at}: button labels stay on one line`);
                assert.ok(await endsAboveBottomRow() <= 0, `${at}: the end of the page clears the bottom row`);
            }
            await shot(screen);
            if (capture) { await page.evaluate(() => document.querySelector('main#content').scrollTo(0, 480)); await page.waitForTimeout(150); await shot(screen + '-lower'); }
            await back.click();
            await page.locator('.movie-shelf .movie-card').first().waitFor();
        };
        await page.goto(origin);
        await page.locator('.hub-movies').click();
        const edge = portrait ? 16 : null;
        if (portrait) await home('home', edge, width);
        else {
            await page.locator('.movie-shelf .movie-card').first().waitFor();
            assert.deepEqual(await sideways(), [0, 0], `${name} home: no sideways scroll`);
            await shot('home');
        }
        await titlePage('film', /^The Snowbound Clockman/);
        await titlePage('long-title', /^The Golden Hour/);
        await titlePage('series', /^Harbour Town/);
        if (portrait) {
            // Without the banner the page keeps its panel; the rows run to the panel's edge.
            await page.evaluate(async () => {
                const {uiKey, normalizeMovieUi} = await import('/movie-preferences.js');
                localStorage.setItem(uiKey(window.movieFixtureViewer), JSON.stringify(normalizeMovieUi({banner: false})));
            });
            await page.goto(origin);
            await page.locator('.hub-movies').click();
            await page.locator('.movie-browse[data-banner-off="true"]').waitFor();
            await home('no-banner', 24, width - 8);
        }
        assert.deepEqual(errors, [], `${name}: script errors`);
    } finally { await browser.close(); }
}

async function main() {
    await fetch(origin + '/fixture/startup/movies-titles', {method: 'POST'});
    const only = process.env.PHONE_PROFILES?.split(','), failed = [];
    await Promise.all(profiles.filter(([name]) => !only || only.includes(name)).map(profile => check(...profile).catch(error => failed.push(error))));
    for (const error of failed) console.error(error.message.slice(0, 700));
    assert.equal(failed.length, 0, 'phone film screens');
    console.log('movies on phones ok');
}
if (require.main === module) runWithFixture(main).catch(error => { console.error(error); process.exitCode = 1; });

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const {goHome} = require('./support/home.cjs');
const capture = process.env.GAMES_PHONE_CAPTURE;
const profiles = [
    ['windows-1280x720', chromium, {viewport:{width:1280, height:720}}],
    ['mac-webkit-1280x720', webkit, {...devices['Desktop Safari'], viewport:{width:1280, height:720}}],
    ['android-390x760', chromium, {...devices['Pixel 7'], viewport:{width:390, height:760}}],
    ['android-412x915', chromium, {...devices['Pixel 7'], viewport:{width:412, height:915}}],
    ['iphone-390x760', webkit, {...devices['iPhone 13'], viewport:{width:390, height:760}}],
    ['iphone-412x915', webkit, {...devices['iPhone 13'], viewport:{width:412, height:915}}]
];

async function layout(page, game, mobile) {
    const bounds = await page.evaluate(game => {
        const rect = selector => document.querySelector(selector)?.getBoundingClientRect()?.toJSON();
        const keys = rect(game === 'Wordle' ? '.dw-keyboard' : '.sd-digits');
        const board = rect(game === 'Wordle' ? '.dw-board' : '.sd-grid');
        const play = document.querySelector(game === 'Wordle' ? '.dw-play-area' : '.sd-play');
        const scroll = [document.scrollingElement, document.querySelector('main'), play]
            .map(el => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight]);
        return {
            keys, board, scroll, arrow: rect('#header-back'),
            family: rect('#dw-family-open'), title: rect(game === 'Wordle' ? '.dw-header' : '.sd-header'),
            gone: ['#open-hub', '#profile-toggle', '#header-update'].filter(id => document.querySelector(id)?.checkVisibility()),
            sidebar: getComputedStyle(document.querySelector('.sidebar')).display, window: innerHeight
        };
    }, game);
    assert(bounds.scroll.flat().every(extra => extra <= 1), game + ' overflows ' + JSON.stringify(bounds.scroll));
    assert(bounds.board.bottom <= bounds.keys.top && bounds.keys.bottom <= bounds.window + 1, game + ' board and keys fit');
    if (!mobile) return;
    assert.equal(bounds.sidebar, 'none');
    // Only the arrow stands beside the game's title: no bar above the board, no picture, no update button (owner, 29 Dec 2026).
    assert.deepEqual(bounds.gone, [], game);
    assert(bounds.title.top < 12 && bounds.arrow.left === 0 && bounds.arrow.width === 44 && bounds.arrow.height === 44, game + ' ' + JSON.stringify(bounds));
    assert(Math.abs(bounds.arrow.top + 22 - (bounds.title.top + bounds.title.height / 2)) <= 3, game + ' arrow level with the title ' + JSON.stringify(bounds));
    if (game === 'Wordle') {
        // The family's button is part of Wordle's own header; the row pinned to the window went missing on iPhones.
        assert(bounds.family?.width >= 44 && bounds.family.height >= 44 && bounds.family.right <= bounds.title.right + 1, 'Family button ' + JSON.stringify(bounds));
    }
}

async function check(name, engine, profile) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...profile, colorScheme:'dark', reducedMotion:'reduce'});
        const mobile = Boolean(profile.isMobile);
        const update = name === 'android-412x915' || name === 'iphone-390x760';
        await page.request.post(origin + '/fixture/startup/' + (update ? 'update-current' : 'default'));
        await page.request.post(origin + '/fixture/wordle-reset/86400');
        await page.request.post(origin + '/fixture/wordle-member/-1/false');
        await page.goto(origin);
        if (update) {
            await page.waitForFunction(async () => (await (await fetch('/fixture/update-check')).json()).count === 1);
            await page.request.post(origin + '/fixture/startup/update-background');
            await page.evaluate(() => window.dispatchEvent(new Event('online')));
            await page.getByRole('button', {name:'Later', exact:true}).click();
            await page.getByRole('button', {name:'Update available', exact:true}).waitFor();
        }
        for (const [game, tile, board] of [['Wordle', 'Daily Wordle', '.dw-board'], ['Sudoku', 'Sudoku', '.sd-grid']]) {
            await page.getByRole('button', {name:/^Games\b/}).click();
            await page.getByRole('button', {name:new RegExp('^' + tile + '\\b')}).click();
            await page.locator(board).waitFor();
            if (game === 'Wordle') await page.locator('.dw-family-card').first().waitFor({state:'attached'});
            const surface = page.locator(game === 'Wordle' ? '.daily-wordle' : '.sudoku');
            await page.waitForFunction(selector => document.querySelector(selector)?.dataset.theme, await surface.evaluate(el => '.' + el.classList[0]));
            if (await surface.getAttribute('data-theme') !== 'dark') {
                if (game === 'Wordle') await page.locator('#dw-menu-open').click();
                await page.getByRole('button', {name:'Dark theme'}).click();
                if (game === 'Wordle') await page.keyboard.press('Escape');
            }
            await page.waitForFunction(selector => document.querySelector(selector)?.dataset.theme === 'dark',
                await surface.evaluate(el => '.' + el.classList[0]));
            await page.mouse.move(0, 0);
            await layout(page, game, mobile);
            if (capture) {
                await fs.mkdir(capture, {recursive:true});
                await page.screenshot({path:path.join(capture, `${game.toLowerCase()}-${name}.png`), animations:'disabled', scale:'css'});
            }
            if (mobile) {
                await page.locator('#header-back').press('Enter'); // one step up is Games
                await page.locator('.workspace[data-app-view="Games"]').waitFor();
                await page.waitForFunction(() => document.activeElement !== document.body);
                await page.getByRole('button', {name:new RegExp('^' + tile + '\\b')}).click();
                await page.locator(board).waitFor();
            }
            if (game === 'Wordle' && name === 'android-412x915') {
                await page.request.post(origin + '/fixture/wordle-member/2/true');
                await surface.focus();
                await page.keyboard.type('crate');
                await page.keyboard.press('Enter');
                const recap = page.getByRole('dialog', {name:'Alex'});
                await recap.getByRole('button', {name:'Close family board'}).click();
                await page.locator('#dw-family-open').click();
                await page.locator('#dw-mate-june').waitFor();
                const chips = await page.locator('.dw-mate').evaluateAll(nodes =>
                    nodes.map(node => node.getBoundingClientRect().toJSON()));
                assert.equal(chips.length, 2);
                assert(chips[0].right <= chips[1].left && chips[1].right <= profile.viewport.width);
                if (capture) await page.screenshot({path:path.join(capture, 'wordle-android-412x915-family.png'), animations:'disabled', scale:'css'});
                await page.keyboard.press('Escape');
            }
            await goHome(page);
            await page.locator('.workspace[data-app-view="Hub"]').waitFor();
            if (mobile) {
                const picture = await page.locator('#profile-toggle').boundingBox();
                assert(picture.y > profile.viewport.height / 2, 'Hub keeps its bottom navigation');
            }
        }
        console.log(name + ' Wordle and Sudoku passed');
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    for (const profile of profiles) await check(...profile);
}).catch(error => { console.error(error); process.exitCode = 1; });

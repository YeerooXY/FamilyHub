const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {origin, runWithFixture, fixturePage, touchDismiss} = require('./music_popup_unification.cjs');
const {chromium, webkit, devices} = require(process.env.PLAYWRIGHT_MODULE ||
    require.resolve('playwright', {paths: [__dirname, path.resolve(__dirname, '../../agent-dock')]}));

const profiles = [
    ['windows-chromium', chromium, {viewport: {width: 1280, height: 900}}],
    ['mac-safari', webkit, devices['Desktop Safari']],
    ['android-pixel7', chromium, devices['Pixel 7']],
    ['iphone13-safari', webkit, {...devices['iPhone 13'], reducedMotion: 'reduce'}],
    ['television', chromium, {viewport: {width: 1920, height: 1080}}]
];
const periods = {Today: 'today', Weekly: 'week', Monthly: 'month', 'All time': 'all'};
const categories = {Wordle: 'wordle', Music: 'music', Movies: 'movies', Records: 'records'};
const shots = path.join(__dirname, '../.local/leaderboard');

async function check(name, engine, profile) {
    const browser = await engine.launch();
    const page = await fixturePage(browser, profile);
    const errors = [];
    page.on('pageerror', failure => errors.push(failure.message));
    const board = page.locator('.leaderboard-page');
    const results = board.locator('#lb-results > .lb-results-content');
    const categoryRail = board.getByRole('navigation', {name: 'Leaderboard categories'});
    const periodSwitch = board.getByRole('group', {name: 'Leaderboard period'});
    const rows = results.locator('.lb-ranking-row');
    const podium = board.getByRole('list', {name: 'Top three', exact: true});
    const categoryButton = label => categoryRail.getByRole('button', {name: label, exact: true});
    const periodButton = label => periodSwitch.getByRole('button', {name: label, exact: true});
    const focused = locator => locator.evaluate(node => node === document.activeElement);
    const ready = async (category, period) => {
        await page.locator(`.leaderboard-page[data-category="${category}"] #lb-results[aria-busy=false][data-period="${period}"]`).waitFor();
        await page.waitForFunction(() => {
            const stage = document.querySelector('.lb-results-content');
            return stage && !stage.inert && stage.dataset.loading === 'false';
        });
    };
    const scenario = async name => assert((await page.request.post(origin + '/fixture/startup/' + name)).ok());
    const open = async state => {
        await scenario(state);
        await page.goto(origin);
        await page.getByRole('button', {name: /^Leaderboard\b/}).click();
        await page.getByRole('heading', {name: 'Leaderboard', level: 1, exact: true}).waitFor();
    };
    const capture = state => page.screenshot({path: path.join(shots, name + '-' + state + '.png'), animations: 'disabled', scale: 'css'});
    const checkWidth = () => page.evaluate(() => {
        const content = document.querySelector('#content');
        return document.documentElement.scrollWidth <= document.documentElement.clientWidth &&
            content.scrollWidth <= content.clientWidth;
    });

    try {
        await page.request.post(origin + '/fixture/outage/off');
        await open('leaderboard-ready');
        await ready('wordle', 'month');
        await rows.nth(3).waitFor();
        const disc = podium.locator('.lb-disc').first();
        assert.equal(await disc.evaluate(node => getComputedStyle(node).animationName),
            profile.reducedMotion === 'reduce' ? 'none' : 'lb-rise');
        const stats = board.getByRole('group', {name: 'Rank by'});
        const average = stats.getByRole('button', {name: 'Average guesses'});
        await average.press('Space');
        await podium.locator('[data-place="1"]').getByText('Kit').waitFor();
        assert(await focused(average));
        await stats.getByRole('button', {name: 'Hard mode'}).press('Enter');
        await podium.locator('[data-place="1"]').getByText('Sam').waitFor();
        await stats.getByRole('button', {name: 'Win rate'}).click();
        await podium.locator('[data-place="1"]').getByText('Alex').waitFor();
        await capture('wordle');

        if (profile.isMobile) {
            const summary = rows.first().getByRole('button');
            await summary.tap();
            assert((await summary.boundingBox()).height >= 44);
            await page.waitForFunction(node => node.getAttribute('aria-expanded') === 'true', await summary.elementHandle());
            assert.equal(await summary.getAttribute('aria-expanded'), 'true');
            await rows.first().getByText('Favourite word').waitFor();
            await summary.press('Enter');
            await page.waitForFunction(node => node.getAttribute('aria-expanded') === 'false', await summary.elementHandle());
            assert.equal(await summary.getAttribute('aria-expanded'), 'false');
            const openSheet = board.getByRole('button', {name: 'Online now', exact: true});
            await openSheet.tap();
            const sheet = board.getByRole('dialog', {name: 'Online now'});
            await sheet.getByText('Listening to Station Lights').waitFor();
            await sheet.getByRole('button', {name: 'Close online list'}).press('Escape');
            await sheet.waitFor({state: 'hidden'});
            assert(await focused(openSheet));
            await openSheet.tap();
            await sheet.getByText('Listening to Station Lights').waitFor();
            await sheet.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished.catch(() => null))));
            await touchDismiss(page, engine, sheet.locator('header.dialog-heading'));
            await sheet.waitFor({state: 'hidden'});
            assert(await focused(openSheet));
        } else {
            const online = board.getByRole('region', {name: 'Online now'});
            await online.getByText('Listening to Station Lights').waitFor();
            await board.getByRole('button', {name: 'Hide online list'}).click();
            await online.waitFor({state: 'hidden'});
            await board.getByRole('button', {name: 'Show online list'}).click();
            await online.waitFor();
            await categoryRail.getByRole('button', {name: 'Collapse categories'}).press('Enter');
            await categoryRail.getByRole('button', {name: 'Expand categories'}).press('Enter');
        }

        await categoryButton('Wordle').press(profile.isMobile ? 'ArrowRight' : 'ArrowDown');
        assert(await focused(categoryButton('Music')));
        await periodButton('Monthly').press('ArrowLeft');
        assert(await focused(periodButton('Weekly')));
        await page.keyboard.press('Tab');
        assert(await focused(periodButton('Monthly')));
        await page.keyboard.press('Shift+Tab');
        assert(await focused(periodButton('Weekly')));

        if (name === 'television') {
            await categoryButton('Wordle').press('ArrowRight');
            assert(await focused(periodButton('Monthly')));
            await page.keyboard.press('ArrowDown');
            assert(await focused(rows.first()));
            await page.waitForFunction(node => getComputedStyle(node).boxShadow !== 'none',
                await rows.first().elementHandle());
            assert((await periodButton('Monthly').boundingBox()).height >= 60);
            await page.keyboard.press('ArrowDown');
            assert(await focused(rows.nth(1)));
            await page.keyboard.press('ArrowLeft');
            assert(await focused(categoryButton('Wordle')));
        }

        for (const [label, category] of Object.entries(categories)) {
            await categoryButton(label).press('Enter');
            for (const [range, period] of Object.entries(periods)) {
                await periodButton(range).press('Enter');
                await ready(category, period);
                assert(await focused(periodButton(range)));
                assert.equal(await podium.getByRole('listitem').count(), 3);
                assert(await checkWidth(), `${name} ${label} ${range} fits the viewport`);
            }
            if (category === 'music') await results.getByText(/Genre, song and artist use the last 12 months/).waitFor();
            if (category === 'records') {
                const plaques = results.locator('.lb-plaque');
                assert.equal(await plaques.count(), 10);
                assert.equal(await results.locator('.lb-newest').count(), 1);
                assert.equal(await plaques.first().locator('dt').count(), 2);
            }
            if (category !== 'wordle') await capture(category);
        }

        await categoryButton('Wordle').click();
        await ready('wordle', 'all');
        await board.getByRole('button', {name: 'Me', exact: true}).press('Enter');
        const me = board.getByRole('region', {name: 'My rankings'});
        const guesses = me.getByRole('row').filter({hasText: 'Average guesses'});
        await guesses.waitFor();
        assert.deepEqual(await guesses.getByRole('cell').allInnerTexts(), ['3.8', '4', '1.2']);
        await capture('me');

        await open('leaderboard-hidden');
        await periodButton('Today').click();
        await results.getByText('Results appear when everyone has finished.', {exact: true}).waitFor();
        assert.equal(await rows.count(), 1);
        assert.equal(await podium.count(), 0);
        assert.equal(await results.getByText('June', {exact: true}).count(), 0);
        await board.getByRole('button', {name: 'Me', exact: true}).click();
        assert.equal(await me.getByRole('columnheader', {name: 'Rank', exact: true}).count(), 0);
        await capture('hidden');

        await open('leaderboard-empty');
        await categoryButton('Music').click();
        await periodButton('Today').click();
        await results.getByText('Listen with history enabled to appear for this period.').waitFor();
        assert.equal(await rows.count(), 0);
        assert.equal(await podium.count(), 0);
        await capture('empty');

        await open('leaderboard-movie-minutes');
        await categoryButton('Movies').click();
        await results.getByText('Jellyfin details are unavailable. Showing watch time.').waitFor();
        assert.equal(await results.getByText('Most rewatched title', {exact: true}).count(), 0);

        await open('leaderboard-error');
        const retry = board.getByRole('button', {name: 'Try again', exact: true});
        await retry.waitFor();
        assert.doesNotMatch(await board.locator('.lb-feedback').innerText(), /503|HTTP/i);
        await capture('error');
        await scenario('leaderboard-ready');
        await retry.press('Space');
        await ready('wordle', 'month');
        assert(await page.evaluate(() => document.activeElement !== document.body));

        if (name === 'windows-chromium') {
            await scenario('leaderboard-slow');
            await categoryButton('Music').press('Enter');
            await board.locator('#lb-results[aria-busy=true]').waitFor();
            await categoryButton('Movies').press('Enter');
            await ready('movies', 'month');
            assert(await focused(categoryButton('Movies')));
            await results.getByText('Minutes watched', {exact: true}).first().waitFor();
            await scenario('leaderboard-stale');
            await periodButton('Weekly').press('Enter');
            await ready('movies', 'week');
            const stale = results.getByText('Showing the last loaded statistics.');
            assert.equal(await stale.count(), 0);
            await stale.waitFor({timeout: 11000});
            assert(await focused(periodButton('Weekly')));
            await scenario('leaderboard-ready');
            await periodButton('Monthly').press('Enter');
            await ready('movies', 'month');
            assert.equal(await stale.count(), 0);
        }
        assert.deepEqual(errors, []);
        console.log('PASS', name);
    } finally {
        await scenario('default');
        await browser.close();
    }
}

runWithFixture(async () => {
    fs.mkdirSync(shots, {recursive: true});
    for (const [name, engine, profile] of profiles) await check(name, engine, profile);
}).catch(error => { console.error(error); process.exitCode = 1; });

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage, touchDismiss, artwork, geometry, checkGeometry, before, output, playbackRecovery} =
    require('./support/music_popup_fixture.cjs');
const {auditSettings} = require('./support/music_popup_settings.cjs');
module.exports = {origin, runWithFixture, fixturePage, touchDismiss};

const profiles = [
    ['windows-1280', chromium, {viewport: {width: 1280, height: 900}}],
    ['windows-2000', chromium, {viewport: {width: 2000, height: 1060}}],
    ['mac-webkit-850', webkit, {...devices['Desktop Safari'], viewport: {width: 850, height: 900}}],
    ['android-chrome-390', chromium, {...devices['Pixel 7'], viewport: {width: 390, height: 844}}],
    ['iphone-webkit-390', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 844}}]
];
async function audit(name, engine, options) {
    const browser = await engine.launch({headless: true});
    const phone = Boolean(options.isMobile);
    const page = await fixturePage(browser, {...options, reducedMotion: 'reduce'});
    const captures = {};
    let connect;
    const pageErrors = [];
    const target = id => page.locator('#' + id);
    const heading = text => page.getByRole('heading', {name: text, exact: true});
    const select = async node => { if (phone) await node.tap(); else await node.click(); };
    const openMusic = () => select(page.locator('.hub-card.hub-music'));
    const closeByEscape = async surface => { await page.keyboard.press('Escape'); await surface.waitFor({state: 'hidden'}); };
    const focused = id => page.waitForFunction(expected => document.activeElement?.id === expected, id);
    const open = async (opener, id) => {
        await select(opener);
        const surface = target(id);
        await surface.waitFor();
        return surface;
    };
    const nav = async label => {
        if (phone && label === 'Server work') await open(target('profile-toggle'), 'profile-menu');
        await select(page.getByRole('button', {name: label, exact: true}).first());
        await heading(label).waitFor();
        await page.waitForFunction(view => document.body.dataset.view === view,
            label === 'Server work' ? 'stats' : label.toLowerCase());
    };
    // The Server page is the admin-only Server section of Settings.
    const openServerSettings = async () => {
        await open(target('profile-toggle'), 'profile-menu');
        await select(target('open-settings'));
        await heading('Settings').waitFor();
        await select(target('settings-server'));
    };
    const capture = async (state, surface, menu = false) => {
        const scene = surface || page.locator('main#content');
        await scene.waitFor();
        if (!phone) await page.mouse.move(2, 2);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const metrics = surface ? await geometry(surface) : await scene.evaluate((node, state) => {
            const root = document.documentElement, box = node.getBoundingClientRect();
            const starts = {
                // In Settings the title belongs to the Settings window; the section lines up with the Settings content edge.
                'server-work': document.querySelector('.settings-page .server-work-page') ? ['.settings-page .server-work-page', '.settings-page .server-work-page > :first-child'] : ['#view-title', '.server-work-page'],
                leaderboard: ['#view-title', '.leaderboard-page'],
                'artist-mappings': ['.artist-mappings > .music-admin-heading > p', '#artist-mapping-results']
            }[state];
            return {viewport: [innerWidth, innerHeight], content: [box.x, box.y, box.width, box.height],
                contentWidth: node.scrollWidth, horizontalOverflow: root.scrollWidth - innerWidth,
                headingAlignment: starts?.map(selector => node.querySelector(selector).getBoundingClientRect().x)};
        }, state);
        if (!before && !surface) assert.equal(metrics.horizontalOverflow, 0, name + '/' + state);
        if (!before && metrics.headingAlignment) assert.equal(...metrics.headingAlignment, name + '/' + state + ' left alignment');
        captures[state] = metrics;
        if (!before && surface) checkGeometry(menu ? metrics : {...metrics, rows: []}, name + '/' + state, phone, connect);
        if (output) {
            const folder = path.join(output, name);
            fs.mkdirSync(folder, {recursive: true});
            await page.screenshot({path: path.join(folder, state + '.png'), scale: 'css', animations: 'disabled'});
            fs.writeFileSync(path.join(folder, 'measurements.json'), JSON.stringify(captures, null, 2));
        }
        console.log(name, state);
        return metrics;
    };

    try {
        page.setDefaultTimeout(10000);
        page.on('pageerror', error => pageErrors.push(error.message));
        for (const pattern of ['**/fh-art/**', '**/test/**', 'https://art.fixture.test/**']) {
            await page.route(pattern, route => route.fulfill({contentType: 'image/svg+xml', body: artwork(route.request().url())}));
        }
        if (!before) assert.ok((await page.request.post(origin + '/fixture/startup/health-admin')).ok());
        await page.goto(origin);
        if (!before) await openMusic();
        await page.locator('#open-quick-play').waitFor();
        await capture('home');
        const tools = async () => {
            if (phone && !await target('player-options').isVisible()) await open(target('player-more'), 'player-options');
        };
        await tools();
        const device = await open(target('connect-device'), 'audio-output-dialog');
        await device.getByText('Living room PC').waitFor();
        connect = await capture('connect', device);
        if (!before) {
            // The selected device uses the person's accent, never Spotify's green (owner, 8 Dec 2026).
            assert.equal(await device.locator('.audio-output-option[aria-pressed=true]').evaluate(node => {
                const probe = document.createElement('span');
                probe.style.color = 'var(--fh-accent)';
                document.body.append(probe);
                const accent = getComputedStyle(probe).color;
                probe.remove();
                return getComputedStyle(node).color === accent ? 'accent' : getComputedStyle(node).color;
            }), 'accent', name + ' selected audio output color');
            await page.emulateMedia({reducedMotion: 'no-preference'});
            assert.equal(await device.evaluate(node => getComputedStyle(node).animationName), phone ? 'popup-sheet-in' : 'popup-side-in');
            await page.emulateMedia({reducedMotion: 'reduce'});
            const close = target('audio-output-close');
            assert.equal(await close.evaluate(node => node === document.activeElement), true);
            await page.keyboard.press('Shift+Tab');
            await page.waitForFunction(() => document.activeElement.id === 'connect-bluetooth');
            await page.keyboard.press('Tab');
            await page.waitForFunction(() => document.activeElement.id === 'audio-output-close');
            if (phone) await touchDismiss(page, engine, device.locator('.dialog-heading'));
            else await page.mouse.click(30, 200);
            await device.waitFor({state: 'hidden'});
            await page.waitForFunction(() => document.activeElement.id === 'connect-device');
        } else {
            await select(target('audio-output-close'));
            await device.waitFor({state: 'hidden'});
        }
        await tools();
        const together = await open(target('listen-together'), 'listen-together-dialog');
        await capture('listen-together', together);
        if (before) {
            await select(target('close-listening'));
            await together.waitFor({state: 'hidden'});
        } else await closeByEscape(together);
        if (phone && await target('player-options').isVisible()) await closeByEscape(target('player-options'));
        if (phone) await select(page.getByRole('button', {name: 'Search', exact: true}));
        await target('q').fill('North Atlas');
        await target('clear-search').waitFor();
        await target('q').press('Enter');
        await target('pick').waitFor();
        await page.locator('#results .song-row').first().waitFor();
        await capture('search');

        const playlists = page.locator('#music-navigation button[aria-label=Playlists]:visible');
        if (phone) {
            await select(playlists);
            await select(page.getByRole('button', {name:'Songs', exact:true}));
        } else await select(target('open-library'));
        await target('library-add-songs').waitFor();
        await capture('library');
        if (!before) {
            const songSearch = page.getByRole('searchbox', {name: 'Search songs', exact: true});
            const rows = page.locator('.library-list:not([inert] *) [data-recording-id]');
            await songSearch.fill('first light');
            await rows.filter({hasText: 'First Light'}).waitFor();
            await page.waitForFunction(() => document.querySelectorAll('.library-list:not([inert] *) [data-recording-id]').length === 1);
            await select(page.getByRole('button', {name: 'Clear song search'}));
            await focused('library-filter');
            await songSearch.fill('missing recording');
            await page.getByText('No songs match these filters.', {exact: true}).waitFor();
            await select(page.getByRole('button', {name: 'Reset song filters'}));
            await focused('library-filter');

            const genres = await open(target('genre-toggle'), 'genre-dialog');
            await capture('genre', genres);
            await focused('genre-close');
            await page.keyboard.press('Tab');
            await focused('genre-search');
            const genreSearch = genres.getByRole('combobox', {name: 'Search genres'});
            await genreSearch.fill('missing genre');
            await genres.getByText('No genres match this search.', {exact: true}).waitFor();
            await genreSearch.fill('rnb');
            const alias = genres.getByRole('option', {name: 'R&B / Soul', exact: true});
            await alias.waitFor();
            await genres.getByRole('option', {name: 'All genres', exact: true}).waitFor({state: 'hidden'});
            await page.keyboard.press('ArrowDown');
            await page.waitForFunction(() => document.getElementById('genre-search').getAttribute('aria-activedescendant') === 'genre-option-0');
            await page.keyboard.press('Enter');
            await genres.waitFor({state: 'hidden'});
            await focused('genre-toggle');
            await page.waitForFunction(() => document.querySelectorAll('.library-list:not([inert] *) [data-recording-id]').length === 6);
            await open(target('genre-toggle'), 'genre-dialog');
            await select(genres.getByRole('option', {name: 'All genres', exact: true}));
            await genres.waitFor({state: 'hidden'});
            await focused('genre-toggle');

            const libraryToolbar = await target('library-filter').boundingBox();
            await select(page.getByRole('button', {name: 'Downloaded', exact: true}).filter({visible: true}));
            const kept = page.getByRole('button', {name: /^Kept downloads/});
            await kept.waitFor();
            await focused('view-title');
            const downloadedToolbar = await target('library-filter').boundingBox();
            assert.deepEqual([libraryToolbar.x, libraryToolbar.height], [downloadedToolbar.x, downloadedToolbar.height], name + ' shared song search');
            assert.equal(await kept.getAttribute('aria-pressed'), 'true');
            assert.match(await kept.locator('.device-size').innerText(), /^1 song, 2[.,]0 MB$/);
            await rows.filter({hasText: 'Winter Sessions – Part 3'}).waitFor();
            assert.equal(await rows.count(), 1);
            const cache = page.getByRole('button', {name: /^Playback cache/});
            assert.match(await cache.locator('.device-size').innerText(), /^1 song, 1[.,]0 MB$/);
            await cache.press('Space');
            await rows.filter({hasText: 'Sand and Stone'}).waitFor();
            assert.equal(await rows.count(), 1);
            assert.equal(await cache.getAttribute('aria-pressed'), 'true');
            await focused('cached-downloads');
            await open(target('genre-toggle'), 'genre-dialog');
            await genres.getByRole('option', {name: 'Ambient', exact: true}).waitFor();
            await closeByEscape(genres);
            await focused('genre-toggle');
            await capture('downloaded');
            if (phone) await select(page.getByRole('button', {name: 'Songs', exact: true}));
            else await select(target('open-library'));
        }

        const add = await open(target('library-add-songs'), 'add-songs-dialog');
        await capture('add-songs', add);
        if (!before) {
            const tiles = await add.locator('.create-file-choice').evaluateAll(nodes => nodes.map(node => {
                const {y, x, width, height} = node.getBoundingClientRect();
                const icon = node.querySelector('.icon').getBoundingClientRect();
                const text = node.querySelector('strong').getBoundingClientRect();
                return [y, width, height, icon.x - x, icon.y - y, text.x - x, text.y - y];
            }));
            assert.deepEqual(tiles[0], tiles[1], name + ' upload card and label alignment');
        }
        await target('add-songs-upload-audio-file').setInputFiles({
            name: 'North Atlas - Station Lights.wav', mimeType: 'audio/wav', buffer: Buffer.from('RIFF0000WAVE')
        });
        await add.getByText('North Atlas - Station Lights.wav').waitFor();
        await capture('upload', add);
        await closeByEscape(add);

        const firstSong = page.locator('.song-row').first();
        await select(firstSong.locator('.song-primary'));
        await page.waitForFunction(() => document.getElementById('now-title').textContent.includes('First Light'));
        const rowOpener = firstSong.locator('.row-more');
        const rowId = await rowOpener.getAttribute('id');
        const song = await open(rowOpener, rowId + '-menu');
        await capture('song-menu', song, true);
        if (!before) {
            const report = song.getByRole('button', {name: 'Report problem'});
            assert.equal(await report.locator('.icon').count(), 1);
            await open(report, 'report-song-dialog');
            await capture('report', target('report-song-dialog'));
            assert.equal(await target('report-song-track').textContent(), 'First Light');
            await closeByEscape(target('report-song-dialog'));
            await page.waitForFunction(id => document.activeElement.id === id, await report.getAttribute('id'));
        }
        const picker = await open(song.getByRole('button', {name: 'Add to playlist', exact: true}), 'song-playlist-dialog');
        await capture('song-playlist-picker', picker);
        await closeByEscape(picker);
        await select(song.getByRole('button', {name: 'Needs trimming', exact: true}));
        await song.getByRole('button', {name: 'Added to trimming pool'}).waitFor();
        await capture('trim-request', song, true);
        await closeByEscape(song);
        if (!before) await page.waitForFunction(id => document.activeElement.id === id, rowId);
        await tools();
        if (phone) {
            const playerMenu = target('player-options');
            await capture('player-menu', playerMenu, true);
            if (!before) {
                assert.equal(await playerMenu.evaluate(menu => ['open-hub', 'profile-toggle'].every(id => {
                    const {x, y, width, height} = document.getElementById(id).getBoundingClientRect();
                    return menu.contains(document.elementFromPoint(x + width / 2, y + height / 2));
                })), true, name + ' player menu covers both bottom navigation buttons');
                await open(target('report-song'), 'report-song-dialog');
                await closeByEscape(target('report-song-dialog'));
                await page.waitForFunction(() => document.activeElement.id === 'report-song');
            }
        }
        if (before) {
            await open(target('report-song'), 'report-song-dialog');
            await capture('report', target('report-song-dialog'));
            await select(target('report-song-dialog').locator('.report-close'));
            await target('report-song-dialog').waitFor({state: 'hidden'});
        }
        const lyrics = await open(target('sheet-lyrics'), 'lyrics-view');
        await lyrics.locator('.lyric-line.is-active').waitFor();
        await capture('lyrics', lyrics);
        const [lyricBox, bar] = await Promise.all([lyrics.boundingBox(), page.locator('.player-bar').boundingBox()]);
        assert.ok(lyricBox.y + lyricBox.height <= bar.y + .11, name + ' Lyrics overlaps the player');
        if (phone && !before) {
            await touchDismiss(page, engine, lyrics.locator('.dialog-heading'));
            await lyrics.waitFor({state: 'hidden'});
            await page.waitForFunction(() => document.activeElement.id === 'player-more');
        } else await closeByEscape(lyrics);
        if (phone) {
            await select(target('show-queue'));
            await page.locator('.player-bar.is-expanded').waitFor();
            await capture('now-playing');
            await select(target('player-queue'));
        } else {
            await capture('now-playing');
            await select(target('show-queue'));
        }
        await page.locator('.workspace[data-app-view="Queue"] #content').waitFor();
        await heading('Queue').waitFor({state: options.viewport.width <= 860 ? 'hidden' : 'visible'});
        await capture('queue');

        await select(playlists);
        const playlistCard = key => page.locator(`[data-playlist-key="${key}"]`);
        const filterPlaylists = label => select(page.getByRole('button', {name: label, exact: true}));
        if (!before) {
            await heading('Playlists').waitFor();
            const shared = playlistCard('june:shared');
            await filterPlaylists('Mine');
            await shared.waitFor({state: 'hidden'});
            const playlistSearch = target('playlist-search');
            await playlistSearch.fill('cafe');
            await shared.waitFor();
            await playlistCard('fixture:mix0').waitFor({state: 'hidden'});
            await select(page.getByRole('button', {name: 'Clear playlist search'}));
            await focused('playlist-search');
            await playlistSearch.fill('missing playlist');
            await page.getByText('No playlists match.', {exact: true}).waitFor();
            await select(page.getByRole('button', {name: 'Clear playlist search'}));
            await filterPlaylists('Shared with me');
            await shared.waitFor();
            await playlistCard('fixture:mix0').waitFor({state: 'hidden'});
            await filterPlaylists('Radio & mixes');
            await playlistCard('fixture:radio').waitFor();
            await playlistCard('fixture:old-radio').waitFor();
            await playlistCard('fixture:mix0').waitFor();
            await shared.waitFor({state: 'hidden'});
            await filterPlaylists('All');
            await shared.waitFor();
            await capture('playlist-collection');
        }
        const sort = await open(target('playlist-sort'), 'playlist-sort-options');
        await capture('playlist-sort', sort, true);
        await closeByEscape(sort);
        const create = await open(target('create-playlist'), 'create-playlist-dialog');
        await capture('create-playlist', create);
        if (!before) {
            await focused('create-playlist-heading');
            await page.keyboard.press('Shift+Tab');
            await focused('create-playlist-submit');
            await page.keyboard.press('Tab');
            assert.equal(await create.getByRole('button', {name:'Close create playlist'}).evaluate(button => button === document.activeElement), true);
            await page.emulateMedia({reducedMotion: 'no-preference'});
            assert.equal(await create.evaluate(node => getComputedStyle(node).animationName), 'popup-fade-in');
        }
        await closeByEscape(create);
        if (!before) {
            await focused('create-playlist');
            await page.emulateMedia({reducedMotion: 'reduce'});
        }
        await select(playlistCard('fixture:mix0'));
        await heading('Late Night Mix').waitFor();
        await page.locator('.playlist-hero[data-tint-source]').waitFor();
        await capture('playlist');
        const playlistMenu = () => open(target('playlist-menu-toggle'), 'playlist-options');
        const preload = await open(target('keep-playlist'), 'preload-dialog');
        await capture('playlist-download', preload);
        await closeByEscape(preload);
        const menu = await playlistMenu();
        await capture('playlist-menu', menu, true);
        await open(target('playlist-saved-songs'), 'add-song-dialog');
        await capture('choose-saved-songs', target('add-song-dialog'));
        await closeByEscape(target('add-song-dialog'));
        for (const [button, id, state] of [
            ['playlist-details-open', 'playlist-details-dialog', 'playlist-details'],
            ['playlist-coauthors', 'playlist-coauthors-dialog', 'playlist-coauthors'],
            ['delete-playlist', 'delete-playlist-dialog', 'delete-playlist']
        ]) {
            await playlistMenu();
            await open(target(button), id);
            await capture(state, target(id));
            await closeByEscape(target(id));
        }
        await playlistMenu();
        await select(target('playlist-import-link'));
        const transfer = target('add-songs-dialog').or(target('transfer-import-dialog')).filter({visible:true});
        await capture('playlist-import', transfer);
        await closeByEscape(transfer);
        if (before) {
            const songSort = await open(target('playlist-song-sort'), 'playlist-song-sort-options');
            await capture('song-sort', songSort, true);
            await closeByEscape(songSort);
        } else {
            const titleSort = page.locator('.playlist-column-headings [data-sort="Title"]');
            for (const direction of ['ascending', 'descending', null]) {
                await select(titleSort);
                await page.waitForFunction(value => document.querySelector('[data-sort="Title"]').getAttribute('data-direction') === value, direction);
            }
        }
        await select(target('open-home'));
        await select(page.locator('#home-albums-shelf .home-card').first());
        await target('play-album').waitFor();
        await capture('album');

        await auditSettings({page, phone, name, target, heading, select, openMusic, closeByEscape, focused, open, nav,
            openServerSettings, capture, playlists, playlistCard, playlistMenu});
        if (!before) assert.deepEqual(pageErrors, []);
    } catch (error) {
        if (output) {
            console.error('Visible content:', (await page.locator('body').innerText()).slice(0, 1500));
            await page.screenshot({path: path.join(output, name, 'failure.png'), scale: 'css'});
        }
        throw error;
    } finally {
        try {
            if (!before) await page.request.post(origin + '/fixture/startup/none');
        } finally {
            await browser.close();
        }
    }
}

if (require.main === module) {
    runWithFixture(async () => {
        const requested = process.env.POPUP_PROFILES?.split(',');
        if (!before && (!requested || requested.includes('android-chrome-390'))) await playbackRecovery();
        for (const profile of profiles.filter(([name]) => !requested || requested.includes(name))) await audit(...profile);
    }).catch(error => { console.error(error); process.exitCode = 1; });
}

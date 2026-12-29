const assert = require('node:assert/strict');
const {goHome} = require('./home.cjs');
const path = require('node:path');
const { origin, before, output } = require('./music_popup_fixture.cjs');

async function auditSettings({page, phone, name, target, heading, select, openMusic, closeByEscape, focused, open, nav,
    openServerSettings, capture, playlists, playlistCard, playlistMenu}) {
    if (before) await nav('Server work'); else await openServerSettings();
    if (before) await page.locator('.server-page[aria-busy=false]').waitFor();
    else await page.locator('.srv-automatic[aria-busy=false] .srv-worker-summary').waitFor();
    if (!before) await target('catalogue-filter-metadata').waitFor();
    await capture('server-work');
    if (!before) {
        assert.equal(await target('catalogue-category-panel').count(), 0);
        const automatic = page.getByRole('region', {name: 'Automatic work', exact: true});
        assert.equal(await automatic.locator('details').getAttribute('open'), null);
        assert.equal(await page.locator('.srv-review-links button').count(), 8);
        const workers = automatic.locator('summary');
        await workers.focus();
        await workers.press('Space');
        assert(await workers.evaluate(node => node.parentElement.open && document.activeElement === node));
        await workers.press('Enter');
        assert(await workers.evaluate(node => !node.parentElement.open && document.activeElement === node));
        const queue = target('catalogue-view-queue');
        await queue.focus();
        await queue.press('Enter');
        await focused('review-action-heading');
        await select(target('catalogue-filter-playlists'));
        await heading('Queued recording').waitFor();
        await page.getByText(/No verified recording match/).waitFor();
        await focused('catalogue-category-title');
        await page.keyboard.press('Shift+Tab');
        await focused('catalogue-back');
        await page.keyboard.press('Space');
        await focused('catalogue-filter-playlists');
        await page.keyboard.press('Shift+Tab');
        await focused('catalogue-back');
        await page.keyboard.press('Enter');
        await focused('catalogue-view-queue');
        await page.keyboard.press('Tab');
        await focused('catalogue-view-fixed');
        await page.keyboard.press('Enter');
        await heading('Fixed recordings and details').waitFor();
        await select(target('catalogue-back'));
        await focused('catalogue-view-fixed');
    }
    await select(page.getByRole('button', {name: /Song details/}));
    await target('metadata-00000000001').waitFor();
    await target('catalogue-review-title').evaluate(node => {
        const main = node.closest('main');
        main.scrollTop += node.getBoundingClientRect().top - main.getBoundingClientRect().top - 16;
    });
    await capture('song-review');
    await open(target('metadata-00000000001'), 'metadata-review-dialog');
    await capture('song-metadata', target('metadata-review-dialog'));
    await closeByEscape(target('metadata-review-dialog'));
    await select(target('artist-mappings-title'));
    await page.locator('.artist-mapping-row').first().waitFor();
    await page.locator('.artist-mappings').scrollIntoViewIfNeeded();
    if (!before) {
        const clearance = await target('artist-mapping-search').evaluate(input => {
            const css = getComputedStyle(input);
            const left = input.getBoundingClientRect().left;
            const icon = input.form.querySelector('.music-icon').getBoundingClientRect();
            return left + parseFloat(css.borderLeftWidth) + parseFloat(css.paddingLeft) - icon.right;
        });
        assert.ok(clearance >= 8, name + ' artist search icon clears the text');
    }
    await capture('artist-mappings');
    if (!before) await select(target('catalogue-back'));
    await select(page.getByRole('button', {name: /Missing from playlists/}));
    await open(page.getByRole('button', {name: /Review the recording of Station Lights/}), 'transfer-review-dialog');
    await target('transfer-review-dialog').getByText('Station Lights', {exact: true}).first().waitFor();
    await capture('review-recording', target('transfer-review-dialog'));
    await closeByEscape(target('transfer-review-dialog'));

    if (before) await nav('Leaderboard');
    else {
        // The leaderboard is its own app, opened from the Hub (the home button goes there).
        await goHome(page);
        await select(page.locator('.hub-card.hub-leaderboard'));
    }
    if (before) {
        await page.locator('.leaderboard-page[aria-busy=false]').waitFor();
        await capture('leaderboard');
        await target('lb-wrapped-title').scrollIntoViewIfNeeded();
        await capture('wrapped');
    } else {
        await target('lb-results').locator('.lb-board').first().waitFor();
        await capture('leaderboard');
    }
    if (!before) {
        await goHome(page);
        await page.locator('.hub-icons').waitFor();
        assert.equal(await page.locator('.hub-home .online-now').count(), 0, 'Online now lives on the leaderboard, not on the hub');
    }
    const listener = page.locator('.listener-options').first();
    if (await listener.count()) {
        const id = (await listener.getAttribute('id')) + '-dialog';
        await open(listener, id);
        await capture('listener-menu', target(id), true);
        await closeByEscape(target(id));
    }
    await goHome(page);
    const profile = await open(target('profile-toggle'), 'profile-menu');
    await capture('profile-menu', profile, true);
    if (!before) {
        await focused('profile-menu-close');
        await page.keyboard.press('Shift+Tab');
        await focused('open-feedback'); // Feedback is the last control in the menu, so focus wraps to it.
        await page.keyboard.press('Tab');
        await focused('profile-menu-close');
        await closeByEscape(profile);
        await focused('profile-toggle');
        await page.waitForFunction(() => document.getElementById('profile-toggle').getAttribute('aria-expanded') === 'false');
        await open(target('profile-toggle'), 'profile-menu');
    }
    await select(target('open-settings'));
    await heading('Settings').waitFor();
    await page.waitForFunction(() => document.body.dataset.view === 'preferences');
    await capture('settings');
    if (!before) {
        const backToCategories = async category => {
            if (!phone) return;
            await select(page.getByRole('button', {name: 'Back to settings categories'}));
            await focused(category);
        };
        await target('settings-general').focus();
        await page.keyboard.press('Tab');
        await focused('settings-music');
        await page.keyboard.press('Tab');
        await focused('settings-movies');
        await page.keyboard.press('Space');
        // Streaming quality moved to Settings > Data (round 4); settings_shell covers it there.
        await target('movie-preferred-audio').and(page.locator(':enabled')).waitFor();
        if (output) await page.screenshot({path: path.join(output, name,
            name + '-movie-settings.png'), scale: 'css', animations: 'disabled'});
        const audio = target('movie-preferred-audio');
        await audio.selectOption('hu');
        await page.waitForFunction(() => JSON.parse(localStorage.getItem(
            'familyhub:movie-tracks:' + JSON.stringify({server: 'https://music.fixture.test/', profile: 'fixture'})))?.audio === 'hu');
        const subtitles = target('movie-preferred-subtitles');
        await subtitles.selectOption('off');
        await page.waitForFunction(() => JSON.parse(localStorage.getItem(
            'familyhub:movie-tracks:' + JSON.stringify({server: 'https://music.fixture.test/', profile: 'fixture'})))?.subtitles === 'off');
        await backToCategories('settings-movies');
        await target('settings-movies').focus();
        await page.keyboard.press('Shift+Tab');
        await focused('settings-music');
        await page.keyboard.press('Enter');
        await heading('Music playback').waitFor();
        await focused(phone ? 'settings-category' : 'settings-music');
        await backToCategories('settings-music');
        await target('settings-movies').press('Enter');
        await page.waitForFunction(() => document.getElementById('movie-preferred-audio')?.value === 'hu');
        assert.equal(await subtitles.inputValue(), 'off');
        await backToCategories('settings-movies');
        await target('settings-music').press('Enter');
        // The phone shell focuses the new category after rendering it.
        await focused(phone ? 'settings-category' : 'settings-music');
        const diagnostics = page.getByRole('region', {name: 'Playback diagnostics'});
        await diagnostics.getByRole('button', {name: 'Load attempts'}).press('Enter');
        const refreshAttempts = diagnostics.getByRole('button', {name: 'Refresh attempts'});
        const action = diagnostics.locator('summary').filter({hasText: 'Started, then stopped unexpectedly.'});
        await action.waitFor();
        assert.match(await action.innerText(), /First Light\s*, \d{1,2}:\d{2}.*:\s+Started, then stopped unexpectedly\./);
        const older = diagnostics.locator('summary').filter({hasText: 'Unknown song, Time unavailable'});
        assert.match(await older.nth(0).innerText(), /Time unavailable:\s+The retry loaded\. Playback start is unconfirmed\./);
        assert.match(await older.nth(1).innerText(), /Time unavailable:\s+Started playing\./);
        assert.doesNotMatch(await diagnostics.innerText(), /fedcba98|adb80533|cdb80533/);
        assert.equal(await refreshAttempts.evaluate(node => node === document.activeElement), true,
            name + '/settings: loading diagnostics should retain focus on Refresh attempts');
        const firstAttempt = diagnostics.locator('summary').first();
        await page.keyboard.press('Tab');
        assert.equal(await firstAttempt.evaluate(node => node === document.activeElement), true);
        await page.keyboard.press('Shift+Tab');
        assert.equal(await refreshAttempts.evaluate(node => node === document.activeElement), true);
        await action.focus();
        await page.keyboard.press('Space');
        await diagnostics.getByText(/stream response ready/i).waitFor();
        assert.equal(await action.evaluate(node => node === document.activeElement), true);
        const persisted = diagnostics.locator('summary').filter({hasText: 'Playback interrupted at 0:49.'});
        assert.match(await persisted.innerText(), /City Lights/);
        await persisted.press('Enter');
        await diagnostics.getByText('Stream ended early', {exact: true}).waitFor();
        await diagnostics.getByText(/song position 0:49/).waitFor();
        const mirrored = diagnostics.locator('summary').filter({hasText: 'Playback interrupted at 0:50.'});
        await mirrored.press('Enter');
        await diagnostics.getByText('Audio player reported an error (the player timed out)', {exact: true}).waitFor();
        await diagnostics.getByText(/song position 0:50/).waitFor();
        assert.doesNotMatch(await diagnostics.innerText(), /fedcba98|adb80533|cdb80533|edcba987|ddcba987/);
    }
    const clearHistory = await open(target('clear-history'), 'clear-history-dialog');
    await capture('clear-history', clearHistory);
    if (!before) assert.equal(await clearHistory.getByRole('button', {name: 'Close clear listening history', exact: true}).count(), 1);
    await closeByEscape(clearHistory);
    if (!before) {
        await focused('clear-history');
        if (phone) {
            await select(target('settings-exit'));
            await focused('settings-music');
        }
        await select(target('settings-exit'));
        await target('settings-exit').waitFor({state: 'hidden'});
        await focused('profile-toggle');
    }

    if (output) {
        await page.request.post(origin + '/fixture/listening-request/true');
        const request = page.locator('.listening-poke');
        try {
            await request.waitFor();
            await capture('listening-request', request);
        } finally {
            await page.request.post(origin + '/fixture/listening-request/false');
        }
    }
    if (!before) {
        await openMusic();
        await select(playlists);
        const recent = page.getByRole('region', {name: 'Recent', exact: true});
        const pinned = page.getByRole('region', {name: 'Pinned', exact: true});
        await recent.locator('[data-playlist-key="fixture:mix0"]').waitFor();
        await select(playlistCard('fixture:mix0'));
        await focused('view-title');
        await playlistMenu();
        assert.equal(await target('pin-playlist').innerText(), 'Pin playlist');
        await select(target('pin-playlist'));
        await focused('playlist-menu-toggle');
        await select(page.getByRole('button', {name: 'All playlists', exact: true}));
        await pinned.locator('[data-playlist-key="fixture:mix0"]').waitFor();
        await focused('playlist-card-fixture:mix0');
        await page.reload();
        await openMusic();
        await select(playlists);
        await pinned.locator('[data-playlist-key="fixture:mix0"]').waitFor();
        await select(playlistCard('fixture:mix0'));
        await playlistMenu();
        assert.equal(await target('pin-playlist').innerText(), 'Unpin playlist');
        await select(target('pin-playlist'));
        await focused('playlist-menu-toggle');
        await select(page.getByRole('button', {name: 'All playlists', exact: true}));
        await recent.locator('[data-playlist-key="fixture:mix0"]').waitFor();
    }
    for (const [scenario, id, state] of [
        ['update', 'update-dialog', 'update'],
        ['spotify', 'spotify-question-dialog', 'spotify-question']
    ]) {
        await page.request.post(origin + '/fixture/startup/' + scenario);
        try {
            await page.reload();
            await capture(state, target(id));
            await closeByEscape(target(id));
        } finally {
            await page.request.post(origin + '/fixture/startup/none');
        }
    }
}

module.exports = {auditSettings};

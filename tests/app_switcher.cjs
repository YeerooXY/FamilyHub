const assert = require('node:assert/strict');
const {verifyShell, focused, fits} = require('./app_shell_fixture.cjs');

// Music keeps the home button, which opens the home screen at once (owner, 8 Dec 2026). Every other app has only a back arrow,
// and the profile picture is on the home screen (owner, 29 Dec 2026).
verifyShell(async (page, phone) => {
    const opener = page.locator('#open-hub');
    assert.equal(await opener.getAttribute('aria-label'), 'FamilyHub home');
    assert.equal(await page.getByRole('dialog', {name: 'Switch apps', exact: true}).count(), 0);
    assert.equal(await opener.getAttribute('aria-haspopup'), null, 'The home button opens no popup');
    const box = await opener.boundingBox();
    assert.ok(box && box.width >= 44 && box.height >= 44, 'The home button keeps a 44 px target');
    if (phone) {
        // Phones: the home button is the left end of the bottom row.
        assert.ok(box.x < 16 && box.y + box.height > page.viewportSize().height - 80, JSON.stringify(box));
    }
    if (page.viewportSize().width === 1280) {
        const shortcut = await page.locator('#q').evaluate(input => {
            const chrome = window.chrome ??= {};
            const previousWebView = chrome.webview;
            chrome.webview = {};
            const methods = [];
            window.familyhub.bindAppFullscreen({invokeMethodAsync: async method => { methods.push(method); }});
            const f11 = repeat => input.dispatchEvent(new KeyboardEvent('keydown', {
                key: 'F11', bubbles: true, cancelable: true, repeat
            }));
            const defaultAllowed = [f11(false), f11(true)];
            input.dispatchEvent(new KeyboardEvent('keydown', {
                key: 'Escape', bubbles: true, cancelable: true
            }));
            window.familyhub.bindAppFullscreen(null);
            if (previousWebView === undefined) delete chrome.webview;
            else chrome.webview = previousWebView;
            return {methods, defaultAllowed};
        });
        assert.deepEqual(shortcut, {methods: ['ToggleAppFullscreen'], defaultAllowed: [false, false]});
    }
    const picture = page.locator('#profile-toggle');
    assert.equal(await picture.isVisible(), false, 'No profile picture in Music');
    const goHome = async (key, way = opener) => {
        if (key) await way.press(key); else if (phone) await way.tap(); else await way.click();
        await page.locator('.hub-card.hub-music').waitFor();
        await focused(page, 'view-title');
        assert.equal(await picture.isVisible(), true, 'The profile picture is on the home screen');
        for (const id of ['open-hub', 'header-back', 'header-forward']) assert.equal(await page.locator('#' + id).isVisible(), false, id + ' on the home screen');
        await fits(page, page.locator('#content'));
    };
    await goHome('Enter');
    await page.locator('.hub-card.hub-files').click();
    await page.locator('.workspace[data-app-view="Files"]').waitFor();
    await focused(page, 'view-title'); // the page moves focus there; a key pressed before that goes to the heading
    const arrow = page.locator('#header-back');
    for (const gone of [opener, picture]) assert.equal(await gone.isVisible(), false, 'Files has only the arrow');
    const place = await arrow.boundingBox();
    assert.ok(place.width >= 44 && place.height >= (phone ? 44 : 32) && place.x < 24 && place.y < 24, JSON.stringify(place));
    await goHome('Space', arrow);
    await page.locator('.hub-card.hub-music').click();
    await page.locator('.workspace[data-app-view="Home"]').waitFor();
    await goHome();

    if (page.viewportSize().width === 1280) {
        const geometry = await page.evaluate(() => {
            // Model the CSS metrics supplied by the WinUI bridge. The browser has no native caption buttons.
            const style = document.documentElement.style;
            style.setProperty('--caption-height', '48px');
            style.setProperty('--window-controls-width', '139.2px');
            document.body.classList.add('native-titlebar');
            const header = document.querySelector('.app-header');
            const {top, height} = header.getBoundingClientRect();
            const avatar = document.getElementById('profile-toggle').getBoundingClientRect();
            const reserved = innerWidth - avatar.right;
            return {top, height, reserved, aligned: Math.abs(avatar.top + avatar.height / 2 - (top + height / 2)) <= 1,
                background: getComputedStyle(header).backgroundColor};
        });
        assert.equal(geometry.top, 0);
        assert.equal(geometry.height, 48);
        assert.ok(geometry.reserved >= 139.2);
        assert.equal(geometry.aligned, true);
        assert.equal(geometry.background, 'rgb(0, 0, 0)');
    }
}, [320, 360, 390, 1280, 1920]).catch(error => { console.error(error); process.exitCode = 1; });

const assert = require('node:assert/strict');
const {verifyShell, focused, fits} = require('./app_shell_fixture.cjs');

// The top-left FamilyHub button opens the Hub at once; the app switcher popup was removed (owner, 8 Dec 2026).
verifyShell(async (page, phone) => {
    const opener = page.locator('#open-hub');
    assert.equal(await opener.getAttribute('aria-label'), 'FamilyHub home');
    assert.equal(await page.getByRole('dialog', {name: 'Switch apps', exact: true}).count(), 0);
    assert.equal(await opener.getAttribute('aria-haspopup'), null, 'The home button opens no popup');
    const box = await opener.boundingBox();
    assert.ok(box && box.width >= 44 && box.height >= 44, 'The home button keeps a 44 px target');
    if (phone) {
        // Phones: the home button is the left end of the bottom row, level with the profile picture at the right end.
        const profile = await page.locator('#profile-toggle').boundingBox();
        const viewport = page.viewportSize();
        assert.ok(box.x < 16 && box.y + box.height > viewport.height - 80, JSON.stringify(box));
        assert.ok(profile && Math.abs(profile.y + profile.height / 2 - (box.y + box.height / 2)) <= 2, 'Home and profile share the bottom row centre');
        assert.ok(profile.x + profile.width > viewport.width - 16);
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
    const goHome = async key => {
        if (key) await opener.press(key); else if (phone) await opener.tap(); else await opener.click();
        await page.locator('.hub-card.hub-music').waitFor();
        await focused(page, 'view-title');
        await fits(page, page.locator('#content'));
    };
    await goHome('Enter');
    await page.locator('.hub-card.hub-files').click();
    await page.locator('.workspace[data-app-view="Files"]').waitFor();
    await focused(page, 'view-title'); // the page moves focus there; a key pressed before that goes to the heading
    await goHome('Space');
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
            const switcher = document.getElementById('open-hub').getBoundingClientRect();
            const reserved = innerWidth - avatar.right;
            return {top, height, reserved, aligned: avatar.top + avatar.height / 2 === switcher.top + switcher.height / 2,
                background: getComputedStyle(header).backgroundColor};
        });
        assert.equal(geometry.top, 0);
        assert.equal(geometry.height, 48);
        assert.ok(geometry.reserved >= 139.2);
        assert.equal(geometry.aligned, true);
        assert.equal(geometry.background, 'rgb(0, 0, 0)');
    }
}, [320, 360, 390, 1280, 1920]).catch(error => { console.error(error); process.exitCode = 1; });

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(require.resolve('playwright', { paths: [process.cwd(), '../agent-dock'] }));

const origin = process.env.POPUP_URL || 'http://127.0.0.1:38869';
const reportPath = path.join(process.cwd(), 'docs', 'verification', 'render-light.md');

async function ensureLightAssets(page) {
    await page.evaluate(async () => {
        const addCss = href => new Promise((resolve, reject) => {
            if (document.querySelector(`link[href$="${href}"]`)) return resolve();
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = href;
            link.dataset.lightTestAsset = '1';
            link.onload = () => resolve();
            link.onerror = () => reject(new Error(`Failed to load ${href}`));
            document.head.appendChild(link);
        });
        await addCss('/render-light.css');
        await addCss('/tv-remote.css');
        if (!window.familyhubIdle) {
            await new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = '/tv-remote.js';
                script.onload = () => resolve();
                script.onerror = () => reject(new Error('Failed to load /tv-remote.js'));
                document.head.appendChild(script);
            });
        }
    });
}

async function setLightEnabled(page, enabled) {
    await page.evaluate(on => {
        for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
            if (link.href.includes('render-light.css') || link.href.includes('tv-remote.css')) {
                link.disabled = !on;
            }
        }
        if (on) {
            document.documentElement.dataset.device = 'tv';
        } else {
            delete document.documentElement.dataset.device;
            delete document.documentElement.dataset.lite;
        }
    }, enabled);
}

async function measureFrames(page, actionFn) {
    await page.evaluate(() => {
        window.__lightFrames = [];
        window.__lightMeasuring = true;
        let last = performance.now();
        const step = now => {
            window.__lightFrames.push(now - last);
            last = now;
            if (window.__lightMeasuring) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
    });
    await actionFn();
    const deltas = await page.evaluate(() => {
        window.__lightMeasuring = false;
        return window.__lightFrames.slice(1);
    });
    const sorted = [...deltas].sort((a, b) => a - b);
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] || 0;
    const max = sorted[sorted.length - 1] || 0;
    return { count: sorted.length, p95Ms: Math.round(p95 * 10) / 10, maxMs: Math.round(max * 10) / 10 };
}

async function navigateKeys(page) {
    const first = page.locator('.hub-icons .hub-card').first();
    await first.focus();
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) {
        await page.keyboard.press(key);
        await page.waitForTimeout(80);
    }
}

async function run() {
    const browser = await chromium.launch();
    try {
        // 1. Desktop PC check: must remain completely untouched.
        const pcPage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
        await pcPage.goto(origin, { waitUntil: 'networkidle' });
        await ensureLightAssets(pcPage);
        await pcPage.locator('.hub-icons .hub-card').first().waitFor();
        await pcPage.waitForFunction(() => document.querySelector('.hub-icon img')?.naturalWidth);
        const pcState = await pcPage.evaluate(() => {
            const card = document.querySelector('.hub-icon');
            const cs = getComputedStyle(card);
            return {
                device: document.documentElement.dataset.device || null,
                liteAttr: document.documentElement.dataset.lite || null,
                liteFlag: Boolean(window.familyhubLite),
                boxShadow: cs.boxShadow,
                picture: card.querySelector('img').naturalWidth
            };
        });
        assert.equal(pcState.liteAttr, null, 'PC must not set data-lite');
        assert.equal(pcState.liteFlag, false, 'PC must not set familyhubLite');
        assert.notEqual(pcState.boxShadow, 'none', 'the icon keeps its shadow on a PC');
        assert.equal(pcState.picture, 640, 'the icon keeps its full picture on a PC');
        await pcPage.close();

        // 2. Android TV 1920x1080 with 4x CPU throttling: Before vs After.
        const tvContext = await browser.newContext({
            viewport: { width: 1920, height: 1080 },
            deviceScaleFactor: 1,
            userAgent: 'Mozilla/5.0 (Linux; Android 13; FamilyHubTV) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36'
        });
        const page = await tvContext.newPage();
        const cdp = await tvContext.newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        await page.goto(origin, { waitUntil: 'networkidle' });
        await ensureLightAssets(page);
        await page.locator('.hub-icons .hub-card').first().waitFor();

        await setLightEnabled(page, false);
        const beforeHub = await measureFrames(page, () => navigateKeys(page));

        await setLightEnabled(page, true);
        const afterHub = await measureFrames(page, () => navigateKeys(page));

        // 3. Idle 2.2s measurement on Hub after light mode active.
        const idleStats = await page.evaluate(() => new Promise(resolve => {
            let mutations = 0;
            const obs = new MutationObserver(list => { mutations += list.length; });
            obs.observe(document.body, { attributes: true, childList: true, subtree: true });
            const card = document.querySelector('.hub-icons .hub-card');
            const cs = getComputedStyle(card);
            setTimeout(() => {
                obs.disconnect();
                resolve({
                    mutations,
                    device: document.documentElement.dataset.device,
                    lite: document.documentElement.dataset.lite,
                    ambient: document.body.dataset.ambient,
                    boxShadow: cs.boxShadow,
                    outlineWidth: cs.outlineWidth,
                    transform: cs.transform,
                    horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
                });
            }, 2200);
        }));
        assert.equal(idleStats.device, 'tv');
        assert.equal(idleStats.lite, '1');
        assert.equal(idleStats.ambient, 'off');
        // The focused card carries the one accent glow (8 Dec focus rule); light mode allows that single layer and nothing heavier.
        assert.ok(idleStats.boxShadow === 'none' || !idleStats.boxShadow.includes('), '), `unexpected stacked shadows: ${idleStats.boxShadow}`);
        assert.equal(idleStats.horizontalOverflow, false);

        // 4. Open Music -> Home, Library, Playlists, Quick play and check keep-alive slots + covers.
        await page.locator('.hub-card.hub-music').click();
        await page.locator('#music-navigation').waitFor();
        for (const selector of [
            '#open-library',
            '#music-navigation button[aria-label="Playlists"]',
            '#music-navigation button[aria-label="Quick play"]'
        ]) {
            const target = page.locator(selector).first();
            if (await target.count()) {
                await target.dispatchEvent('click');
                await page.waitForTimeout(150);
            }
        }
        const slotCheck = await page.evaluate(() => {
            const inertSlots = Array.from(document.querySelectorAll('[data-view-slot][inert]'));
            const hiddenOk = inertSlots.every(el => getComputedStyle(el).contentVisibility === 'hidden');
            const runningInertAnims = inertSlots.reduce((n, el) => n + el.getAnimations({ subtree: true }).filter(a => a.playState === 'running').length, 0);
            const cover = document.querySelector('.cover');
            const coverRect = cover ? cover.getBoundingClientRect() : null;
            return {
                inertCount: inertSlots.length,
                hiddenOk,
                runningInertAnims,
                coverSquare: !coverRect || Math.abs(coverRect.width - coverRect.height) <= 1,
                overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth
            };
        });
        assert.equal(slotCheck.hiddenOk, true, 'Inert view slots must use content-visibility: hidden');
        assert.equal(slotCheck.runningInertAnims, 0, 'Inert view slots must have zero running animations');
        assert.equal(slotCheck.coverSquare, true, 'Covers must stay square');
        assert.equal(slotCheck.overflowX, false, 'No horizontal overflow on TV');

        // 5. Reduced-motion check on TV.
        await page.emulateMedia({ reducedMotion: 'reduce' });
        const reducedOk = await page.evaluate(() => {
            const targets = document.querySelectorAll('button, .hub-card, .playlist-card, .song-row');
            return Array.from(targets).every(el => {
                const cs = getComputedStyle(el);
                return cs.animationName === 'none' && cs.transitionDuration === '0s';
            });
        });
        assert.equal(reducedOk, true, 'Reduced motion must disable TV animations and transitions');

        const summary = [
            '',
            '## Automated Playwright run (1920x1080 TV, 4x CPU throttle)',
            `- PC check untouched: device=${pcState.device || 'none'}, familyhubLite=${pcState.liteFlag}, card shadow preserved=${pcState.boxShadow !== 'none'}`,
            `- Hub arrow navigation before light styles: ${beforeHub.count} frames, p95 ${beforeHub.p95Ms} ms, max ${beforeHub.maxMs} ms`,
            `- Hub arrow navigation after light styles: ${afterHub.count} frames, p95 ${afterHub.p95Ms} ms, max ${afterHub.maxMs} ms`,
            `- Hub 2.2s idle DOM mutations: ${idleStats.mutations}, shadow=${idleStats.boxShadow}, transform=${idleStats.transform}`,
            `- Keep-alive inert slots checked=${slotCheck.inertCount}, running animations=${slotCheck.runningInertAnims}, reduced motion=${reducedOk}`
        ].join('\n');
        console.log(summary);
        await fs.appendFile(reportPath, summary + '\n', 'utf8');
        await tvContext.close();
    } finally {
        await browser.close();
    }
}

run().catch(err => {
    console.error(err);
    process.exit(1);
});

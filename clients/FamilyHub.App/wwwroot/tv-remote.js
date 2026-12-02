// Android WebViews: phones and television boxes both struggle with animated skies, so effects start off there.
// A wide, low-density Android window is a television box: it gets remote-friendly focus styles (tv-remote.css).
(function () {
    const root = document.documentElement;
    const android = /Android/i.test(navigator.userAgent);
    window.familyhubTv = android && Math.max(screen.width, screen.height) >= 1280 && window.devicePixelRatio <= 1.5;
    if (!root.dataset.device) {
        if (window.familyhubTv) root.dataset.device = 'tv';
        else if (android) root.dataset.device = 'phone';
    }

    function silenceHiddenSlots() {
        if (!window.familyhubLite || !document.body) return;
        const view = document.querySelector('.workspace')?.dataset.appView;
        const hideChrome = view === 'Hub' || view === 'Wordle' || view === 'Movies & TV' || view === 'Files' || view === 'Leaderboard';
        const roots = [
            ...document.querySelectorAll('[data-view-slot][inert], [data-view-slot][aria-hidden="true"]'),
            ...(hideChrome ? document.querySelectorAll('.sidebar, .player-bar, .remote-mini, .device-strip') : [])
        ];
        for (const el of roots) {
            if (typeof el.getAnimations !== 'function') continue;
            for (const anim of el.getAnimations({ subtree: true })) {
                if (anim.playState === 'running') anim.pause();
            }
        }
    }

    let silencePending = false;
    function scheduleSilence() {
        if (!window.familyhubLite || silencePending) return;
        silencePending = true;
        queueMicrotask(() => {
            silencePending = false;
            silenceHiddenSlots();
        });
    }

    function syncDevice() {
        const device = root.dataset.device;
        const lite = android || device === 'tv' || device === 'phone';
        window.familyhubLite = lite;
        if (lite) root.dataset.lite = '1';
        else delete root.dataset.lite;
        if (!lite || !document.body) return;
        document.body.dataset.stars = 'off';
        document.body.dataset.ambient = 'off';
        window.PaddockEffects?.setSkyLevel(0, false);
        scheduleSilence();
    }

    function watchSlots() {
        const app = document.getElementById('app') || document.body;
        if (!app) return;
        new MutationObserver(scheduleSilence).observe(app, {
            attributes: true,
            attributeFilter: ['inert', 'aria-hidden', 'data-app-view'],
            subtree: true
        });
        scheduleSilence();
    }

    syncDevice();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            syncDevice();
            watchSlots();
        }, { once: true });
    } else {
        watchSlots();
    }
    new MutationObserver(syncDevice).observe(root, { attributes: true, attributeFilter: ['data-device'] });

    window.familyhubIdle = timeout => new Promise(resolve => {
        const ms = typeof timeout === 'number' && timeout > 0 ? timeout : 2500;
        const finish = () => resolve(true);
        const schedule = () => typeof requestIdleCallback === 'function'
            ? requestIdleCallback(finish, { timeout: ms })
            : setTimeout(finish, Math.min(ms, 1200));
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(schedule);
        else schedule();
    });
})();

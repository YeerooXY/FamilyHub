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

    function syncDevice() {
        const device = root.dataset.device;
        const lite = android || device === 'tv' || device === 'phone';
        window.familyhubLite = lite;
        if (!lite || !document.body) return;
        document.body.dataset.stars = 'off';
        window.PaddockEffects?.setSkyLevel(0, false);
    }

    syncDevice();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', syncDevice, { once: true });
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

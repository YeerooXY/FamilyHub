// Android WebViews: phones and television boxes both struggle with animated skies, so effects start off there.
// A wide, low-density Android window is a television box: it gets remote-friendly focus styles (tv-remote.css).
(function () {
    const android = /Android/i.test(navigator.userAgent);
    window.familyhubLite = android;
    window.familyhubTv = android && Math.max(screen.width, screen.height) >= 1280 && window.devicePixelRatio <= 1.5;
    if (window.familyhubTv) document.documentElement.dataset.device = 'tv';
})();

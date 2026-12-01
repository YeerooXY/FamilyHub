// Android TV and other remote-driven boxes: no touch screen. Marks the body so tv-remote.css applies,
// and app-window-appearance.js starts with theme effects off (the boxes cannot afford the starfield).
(function () {
    window.familyhubTv = /FamilyHubTV/.test(navigator.userAgent);
    if (window.familyhubTv) document.documentElement.dataset.device = 'tv';
})();

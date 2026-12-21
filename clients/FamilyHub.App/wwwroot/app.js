// Register interop and install listeners in startup order before Blazor starts.
appDialogsFocus.trackLastFocus();
appRecovery.watchHealthFocus();
document.addEventListener("keydown", event => {
    const arrow = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key];
    if (!arrow || !matchMedia("(min-width:1920px)").matches || event.defaultPrevented) return;
    if (event.target.id === "settings-search" && event.key === "ArrowDown") {
        const first = document.querySelector(".settings-search-result");
        if (first) { event.preventDefault(); first.focus(); }
        return;
    }
    const region = event.target.closest?.(".health-dashboard, .settings-sections, .settings-search-results");
    if (!region) return;
    const origin = event.target.closest("button,input");
    const [x, y] = arrow;
    if (!origin || (x && !origin.matches(".health-table-button"))) return;
    const controls = [...region.querySelectorAll(x ? ".health-table-button" : "button, input:checked")];
    const bounds = origin.closest("label,button").getBoundingClientRect();
    const centered = rect => (rect.left + rect.right) / 2;
    const candidates = controls.map(control => {
        const rect = control.closest("label,button").getBoundingClientRect();
        const horizontal = centered(rect) - centered(bounds);
        const vertical = rect.top - bounds.top;
        return { control, distance: horizontal * x + vertical * y, sideways: Math.abs(horizontal * y + vertical * x) };
    }).filter(item => item.distance > 10 && (!x || item.sideways < 80))
      .sort((a, b) => a.distance - b.distance || a.sideways - b.sideways);
    if (candidates.length) {
        event.preventDefault();
        candidates[0].control.focus();
    } else if (region.classList.contains("settings-search-results") && event.key === "ArrowUp") {
        event.preventDefault();
        document.getElementById("settings-search").focus();
    }
});

window.familyhub = {
    press(id) { document.getElementById(id)?.click(); },
    retainFocus(id) { if (document.activeElement === document.body) document.getElementById(id)?.focus(); },
    restoreFocus: appDialogsFocus.restoreFocus,
    view(name) {
        document.body.dataset.view = name;
        familyhub.feedback?.screen();
        const content = document.getElementById("content");
        if (content) content.scrollTop = 0;
        if (document.activeElement === document.body) document.getElementById("content")?.focus();
    },
    // A render can land a few frames after the call that asked for it (a timer redraw in between), so wait up to ten frames.
    focus(id, tries = 10) {
        const target = document.getElementById(id);
        if (target) target.focus();
        else if (tries > 0) requestAnimationFrame(() => familyhub.focus(id, tries - 1));
    }
};

appRecovery.registerReloadRecovery();

// Moves each target from the place of its source (centre and height) to its own place, so a number appears to travel.
familyhub.flipNumbers = pairs => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.dataset.effects === 'off') return;
    for (const [from, to] of pairs) {
        const source = document.getElementById(from)?.getBoundingClientRect(), target = document.getElementById(to);
        if (!source?.height || !target) continue;
        const end = target.getBoundingClientRect();
        const dx = source.x + source.width / 2 - (end.x + end.width / 2), dy = source.y + source.height / 2 - (end.y + end.height / 2);
        target.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${source.height / end.height})` }, { transform: 'none' }],
            { duration: 650, easing: 'cubic-bezier(.2,.85,.25,1)' });
    }
};

// A card's place on screen, so the next view can grow out of it (null when motion is off).
familyhub.rectOf = id => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.dataset.effects === 'off') return null;
    const box = document.getElementById(id)?.getBoundingClientRect();
    return box?.width ? [box.x, box.y, box.width, box.height] : null;
};
// Grows (or shrinks) an element from a remembered place into its own, with its corners kept round.
familyhub.morphFrom = ([x, y, width, height], id) => {
    const target = document.getElementById(id);
    if (!target) return;
    const end = target.getBoundingClientRect();
    if (!end.width || !end.height) return;
    target.animate([
        { transformOrigin: 'top left', transform: `translate(${x - end.x}px, ${y - end.y}px) scale(${width / end.width}, ${height / end.height})` },
        { transformOrigin: 'top left', transform: 'none' }
    ], { duration: 480, easing: 'cubic-bezier(.2,.85,.25,1)' });
};

familyhub.profileAvatarBounds = id => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.dataset.effects === 'off') return null;
    const bounds = document.getElementById(id)?.querySelector('.profile-avatar')?.getBoundingClientRect();
    return bounds?.width ? [bounds.x, bounds.y, bounds.width] : null;
};
familyhub.centerProfileAvatar = ([x, y, width]) => {
    const avatar = document.querySelector('.profile-sign-in-identity .profile-avatar');
    if (!avatar) return;
    const end = avatar.getBoundingClientRect();
    avatar.animate([
        {transform: `translate(${x - end.x}px, ${y - end.y}px) scale(${width / end.width})`, transformOrigin: 'top left'},
        {transform: 'none', transformOrigin: 'top left'}
    ], {duration: 280, easing: 'cubic-bezier(.2,.75,.25,1)'});
};

appRecovery.registerFeedback();
document.addEventListener('click', event => { if(event.target.closest('[aria-disabled="true"]')) { event.preventDefault(); event.stopImmediatePropagation(); } },true);

appWindowAppearance.registerChromeAndAppearance();
appPlaylistsLibrary.registerCollectionStorage();
appWindowAppearance.registerPanelObserver();
appDialogsFocus.registerDialogs();
appPlaylistsLibrary.registerImageImport();
appWindowAppearance.registerSidebarResize();
appPlaylistsLibrary.registerTransitionsAndPaging();
appMusicPlayer.registerSeek();

(() => {
    let active, tip, observer;
    const hide = () => {
        tip?.classList.remove('is-visible');
        if (active?.getAttribute('aria-describedby') === 'app-control-tooltip') active.removeAttribute('aria-describedby');
        observer?.disconnect(); active = null;
    };
    const paint = () => {
        if (!active?.isConnected) return hide();
        const title = active.getAttribute('title');
        if (title) { active.dataset.tooltip = title; active.removeAttribute('title'); }
        const text = title || active.dataset.tooltip || active.getAttribute('aria-label');
        if (!text) return hide();
        tip.classList.toggle('is-stats-point', active.classList.contains('stats-chart-point-button'));
        tip.textContent = text;
        // clientWidth leaves out the page scrollbar, which innerWidth counts; a tip clamped to innerWidth ran under it.
        const r = active.getBoundingClientRect(), t = tip.getBoundingClientRect(), width = document.documentElement.clientWidth;
        tip.style.left = Math.max(6, Math.min(width - t.width - 6, r.left + (r.width - t.width) / 2)) + 'px';
        tip.style.top = (r.top > t.height + 12 ? r.top - t.height - 9 : r.bottom + 9) + 'px';
        tip.classList.add('is-visible');
    };
    const show = target => {
        const button = target.closest?.('button[title],button[data-tooltip],button[aria-label],.storage-state[title],.storage-state[data-tooltip],.playlist-column-label,.playlist-track-album,.playlist-track-date');
        if (!button || (!button.hasAttribute('title') && !button.dataset.tooltip && button.textContent.trim())) return;
        // The movie player names its transport buttons itself, above the seek row (movie-player.css); the workout's music
        // grab line moves under the pointer while dragged, so a tooltip would be left behind. Shapes squares and pieces are
        // dragged too, and their names are for screen readers; the board itself shows what they are. Topple's arrows need no label.
        if (button.closest('.movie-ui-transport, .fit-player-handle, .sh-board, .sh-tray, .tp-pad')) return;
        if (active === button) return;
        hide(); active = button;
        if (!tip) { tip = document.createElement('div'); tip.id = 'app-control-tooltip'; tip.className = 'app-tooltip'; tip.setAttribute('role','tooltip'); document.body.append(tip); }
        if (!button.hasAttribute('aria-describedby')) button.setAttribute('aria-describedby', tip.id);
        paint();
        observer = new MutationObserver(paint); observer.observe(button, {attributes:true,attributeFilter:['title','aria-label','data-tooltip']});
    };
    document.addEventListener('pointerover', event => { if (event.pointerType !== 'touch') show(event.target); });
    document.addEventListener('pointerout', event => {
        if (active?.contains(event.target) && !active.contains(event.relatedTarget)
            && !(active.classList.contains('stats-chart-point-button') && active === document.activeElement)) hide();
    });
    // Touch screens: a popup that moves focus to its close button would show the label under the finger (Wordle's
    // About the word on iPhone, 16 Dec 2026), so there focus shows labels only after a real key press.
    let keyedAt = 0;
    document.addEventListener('keydown', () => { keyedAt = Date.now(); }, true);
    const touchOnly = matchMedia('(hover: none)');
    document.addEventListener('focusin', event => {
        if (!event.target.matches?.(':focus-visible')) return;
        if (touchOnly.matches && Date.now() - keyedAt > 1500) return;
        show(event.target);
    });
    document.addEventListener('focusout', event => { if (active?.contains(event.target)) hide(); });
    document.addEventListener('pointerdown', hide);
    document.addEventListener('click', event => { if (event.target.closest?.('.stats-chart-point-button')) show(event.target); });
    document.addEventListener('keydown', event => { if (event.key === 'Escape') hide(); });
    document.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
})();

appDialogsFocus.registerFocusHandoffs();
appActivityFocus.registerStatsFocus();
appRecovery.registerUpdatePolling();
appPlaylistsLibrary.registerArtworkTint();

// The app's own effects setting and the system's reduced-motion setting both mean "no animation".
window.familyhub.motionOff = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.dataset.effects === 'off';

appDialogsFocus.registerGridFocus();
appActivityFocus.registerOnlineAndLeaderboard();
appPlaylistsLibrary.registerStickyHeader();
appActivityFocus.registerSectionReveal();
appDialogsFocus.registerResponsiveFocus();
appMusicPlayer.registerLyricsAndTransport();
appDialogsFocus.registerPopupSheets();
appPlaylistsLibrary.registerArtworkAndShelves();
appMusicPlayer.watchTitleMotion();
appRecovery.registerNativeActivity();
appMusicPlayer.startRemoteClock();

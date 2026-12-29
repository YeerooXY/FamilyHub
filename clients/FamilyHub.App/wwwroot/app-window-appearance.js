function syncPanelSkies() {
    if (!window.PaddockEffects || !document.body.dataset.theme) return;
    let changed = false;
    document.querySelectorAll('.workspace,.sidebar').forEach((panel, index) => {
        const theme = document.body.dataset.theme;
        if (panel.dataset.frame !== theme || !panel.querySelector(':scope > .panel-sky')) {
            panel.dataset.frame = theme;
            PaddockEffects.mountSky(panel, index + 2);
            changed = true;
        }
    });
    if (changed) PaddockEffects.refreshSky();
}

const appWindowAppearance = {
    registerChromeAndAppearance() {
        window.familyhub.holdViewFocus = appDialogsFocus.holdViewFocus;
        const applyView = window.familyhub.view;
        let measuredWorkspace, viewObserver;
        window.familyhub.view = name => {
            const workspace = document.querySelector('.workspace[data-app-view]');
            if (workspace !== measuredWorkspace) {
                viewObserver?.disconnect();
                measuredWorkspace = workspace;
                if (workspace) {
                    // The performance probe observes body view changes. Mark this DOM update before the next paint.
                    viewObserver = new MutationObserver(() => {
                        const next = workspace.dataset.appView.toLowerCase();
                        if (document.body.dataset.view !== next) document.body.dataset.view = next;
                    });
                    viewObserver.observe(workspace, {attributes:true, attributeFilter:['data-app-view']});
                }
            }
            applyView(name);
        };
        function applyWindowChrome(chrome) {
            document.body.classList.toggle('native-titlebar',chrome.supported);
            const style = document.documentElement.style;
            if (chrome.supported) {
                style.setProperty('--window-controls-width',`${chrome.rightInset}px`);
                style.setProperty('--window-controls-left',`${chrome.leftInset}px`);
                style.setProperty('--caption-height',`${chrome.height}px`);
            } else {
                style.removeProperty('--window-controls-width');
                style.removeProperty('--window-controls-left');
                style.removeProperty('--caption-height');
            }
        }
        window.familyhub.prepareChrome = async () => {
            if (!window.chrome?.webview) return;
            for (let attempt=0;attempt<12;attempt++) {
                try {
                    const chrome=await DotNet.invokeMethodAsync('FamilyHub.App','UpdateWindowChrome',[],devicePixelRatio,false);
                    if(chrome.supported) { applyWindowChrome(chrome); return; }
                } catch { }
                await new Promise(requestAnimationFrame);
            }
        };
        let chromeSettle, chromeSlim = false;
        let chromeHeader, chromeObserver, chromeSignature, chromeScheduled = false, chromeRequest = 0;
        window.familyhub.syncChrome = () => {
            if (document.activeElement !== document.body && !document.activeElement.getClientRects().length)
                (document.getElementById('view-title') || document.getElementById('content'))?.focus({preventScroll:true});
            const header = document.querySelector('.app-header');
            if (header !== chromeHeader) {
                chromeObserver?.disconnect(); chromeHeader = header;
                if (header) { chromeObserver = new ResizeObserver(() => window.familyhub.syncChrome()); chromeObserver.observe(header); }
            }
            if (chromeScheduled) return;
            chromeScheduled = true;
            requestAnimationFrame(async () => {
                chromeScheduled = false;
                positionAnchoredPopup(document.querySelector('[data-popup-anchor][open]'));
                if (!window.chrome?.webview) return;
                const rects = [...document.querySelectorAll('.app-header button,.app-header input,.app-header a,.app-header form,.skip:focus')]
                    .map(element => element.getBoundingClientRect()).filter(rect => rect.width && rect.height)
                    .map(({x,y,width,height}) => ({x:x-4,y:y-4,width:width+8,height:height+8}));
                // Screens with only a back arrow use the low title bar.
                const slim = ['title', 'low'].includes(document.querySelector('.workspace')?.dataset.bar);
                const signature = JSON.stringify([rects,devicePixelRatio,innerWidth,innerHeight,slim]);
                if (signature === chromeSignature) return;
                chromeSignature = signature;
                const request = ++chromeRequest;
                try {
                    const chrome = await DotNet.invokeMethodAsync('FamilyHub.App','UpdateWindowChrome',rects,devicePixelRatio,slim);
                    if (slim !== chromeSlim) { chromeSlim = slim; clearTimeout(chromeSettle); chromeSettle = setTimeout(window.familyhub.refreshChrome, 300); }
                    if (request !== chromeRequest) return;
                    applyWindowChrome(chrome);
                    // The insets can move controls without changing the header's size.
                    window.familyhub.syncChrome();
                } catch { if (request === chromeRequest) chromeSignature = null; }
            });
        };
        window.familyhub.refreshChrome = () => {
            chromeSignature = null;
            chromeRequest++;
            window.familyhub.syncChrome();
        };
        function refreshAfterWindowChange() {
            window.familyhub.refreshChrome();
            // Caption metrics can settle after the presenter and WebView size change.
            clearTimeout(chromeSettle);
            chromeSettle = setTimeout(window.familyhub.refreshChrome, 300);
        }
        window.addEventListener('resize', refreshAfterWindowChange);
        window.addEventListener('chrome-refresh', refreshAfterWindowChange);
        window.familyhub.refreshAppFullscreen = fullscreen => window.dispatchEvent(new CustomEvent('chrome-refresh', {detail: fullscreen}));
        window.familyhub.prepareAppFullscreenExit = async () => {
            const active = document.activeElement;
            if (!active?.closest('.app-header.app-fullscreen')) return;
            const successor = document.querySelector('.movie-expanded-page .movie-player.movie-expanded, #settings-exit');
            if (!successor) return;
            const dialog = active.closest('dialog[open]');
            if (dialog) await window.familyhub.closeDialog(dialog.id);
            successor.focus({preventScroll:true});
        };
        document.addEventListener('focusin', () => window.familyhub.syncChrome());

        let appFullscreenReference;
        window.familyhub.bindAppFullscreen = reference => { appFullscreenReference = reference; };
        document.addEventListener('keydown', event => {
            if (event.key !== 'F11' || !appFullscreenReference || !window.chrome?.webview) return;
            event.preventDefault();
            if (!event.repeat) appFullscreenReference.invokeMethodAsync('ToggleAppFullscreen').catch(() => {});
        }, true);

        function normalizeTheme(theme) {
            const aliases = {stars:'classic',black:'normal',pink:'hot-pink',purple:'violet'};
            const id = aliases[theme] ?? theme;
            return PaddockEffects.themes.some(option => option.id === id) ? id : 'classic';
        }
        function applyAppearance(theme, collapsed, effects, width = 232) {
            PaddockEffects.apply(normalizeTheme(theme),effects && !window.familyhubLite);
            syncPanelSkies();
            document.body.dataset.navigation = collapsed ? 'compact' : 'expanded';
            document.body.style.setProperty('--sidebar-width', `${collapsed ? 72 : Math.max(180,Math.min(420,width))}px`);
            window.familyhub.syncChrome();
        }
        // Accent colours (8 Dec 2026): the picker changes only the accent; tokens.css keeps backgrounds and text the same.
        // Theme ids stay the package's so saved choices still apply. Never Spotify's green (owner, 8 Dec 2026).
        const accents = [
            ['redline', 'Red', '#ff4d5e'], ['fiery', 'Amber', '#ffb700'], ['hot-pink', 'Pink', '#ff6ad5'],
            ['violet', 'Lilac', '#c7a3ff'], ['void', 'Indigo', '#8f80ff'], ['classic', 'Periwinkle', '#89b4ff'],
            ['blue', 'Blue', '#80c7ff'], ['icy', 'Ice', '#7fe9ff'], ['cyber', 'Cyan', '#00e1ff'],
            ['normal', 'Silver', '#c4cedc'], ['gamer', 'Rainbow', 'conic-gradient(#ff7895, #ffbd80, #e6ff85, #85ffb1, #80dfff, #b79bff, #ff7895)'],
        ];
        window.familyhub.themeOptions = () => accents
            .filter(([id]) => PaddockEffects.themes.some(option => option.id === id))
            .map(([id, label, color]) => ({id, label, color}));
        window.familyhub.loadAppearance = key => {
            let appearance = {theme:'classic',collapsed:false,effects:!window.familyhubLite,width:232};
            try { appearance = {...appearance,...JSON.parse(localStorage.getItem('familyhub:appearance:'+key) || '{}')}; } catch {}
            appearance.theme = normalizeTheme(appearance.theme);
            applyAppearance(appearance.theme,appearance.collapsed,appearance.effects,appearance.width);
            return appearance;
        };
        window.familyhub.saveAppearance = (key,theme,collapsed,effects,width=232) => {
            applyAppearance(theme,collapsed,effects,width);
            try { localStorage.setItem('familyhub:appearance:'+key,JSON.stringify({theme,collapsed,effects,width})); } catch {}
        };
    },

    registerPanelObserver() {
        let observedPanel;
        function updatePanel() {
            if (!observedPanel) return;
            const pills = observedPanel.querySelector('.genre-pills');
            const stuck = !!pills && observedPanel.scrollTop > 0 && pills.getBoundingClientRect().top <= observedPanel.getBoundingClientRect().top + 1;
            pills?.classList.toggle('is-stuck',stuck);
        }
        window.familyhub.observePanel = () => {
            syncPanelSkies();
            const panel = document.querySelector('.workspace>main');
            if (panel !== observedPanel) {
                observedPanel?.removeEventListener('scroll',updatePanel);
                observedPanel = panel;
                observedPanel?.addEventListener('scroll',updatePanel,{passive:true});
            }
            updatePanel();
        };
    },

    registerSidebarResize() {
        window.familyhub.bindSidebarResize = reference => {
            const handle = document.getElementById('sidebar-resize');
            if (!handle || handle._bound) return;
            handle._bound = true;
            let expanded = 232, dragging = false;
            const resize = raw => {
                const collapsed = raw < 150;
                if (!collapsed) expanded = Math.max(180, Math.min(420, innerWidth * .45, raw));
                document.body.dataset.navigation = collapsed ? 'compact' : 'expanded';
                document.body.style.setProperty('--sidebar-width', `${collapsed ? 72 : expanded}px`);
                handle.setAttribute('aria-valuenow', collapsed ? 72 : Math.round(expanded));
            };
            const save = () => reference.invokeMethodAsync('ResizeSidebar', Math.round(expanded), document.body.dataset.navigation === 'compact');
            handle.addEventListener('pointerdown', e => { if (e.button !== 0) return; e.preventDefault(); handle.focus(); dragging = true; document.body.classList.add('sidebar-resizing'); expanded = Math.max(180,parseInt(getComputedStyle(document.body).getPropertyValue('--sidebar-width')) || 232); handle.setPointerCapture(e.pointerId); });
            handle.addEventListener('pointermove', e => { if (dragging) resize(e.clientX - document.querySelector('.sidebar').getBoundingClientRect().left); });
            for (const event of ['pointerup','pointercancel','lostpointercapture']) handle.addEventListener(event, () => { if (dragging) { dragging = false; document.body.classList.remove('sidebar-resizing'); save(); } });
            handle.addEventListener('keydown', e => {
                const current = Number(handle.getAttribute('aria-valuenow'));
                const values = {ArrowLeft:current - 36,ArrowRight:current === 72 ? 180 : current + 24,Home:72,End:420};
                if (!(e.key in values)) return;
                e.preventDefault(); resize(values[e.key]); save();
            });
        };
    },
};

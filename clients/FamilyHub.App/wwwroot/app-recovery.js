const appRecovery = {
    watchHealthFocus() {
        let healthFocus;
        document.addEventListener("focusin", event => {
            healthFocus?.disconnect();
            const control = event.target.closest?.(".health-table-button");
            if (!control) return;
            const panel = control.closest(".health-panel");
            const observer = new MutationObserver(() => {
                if (control.isConnected) return;
                observer.disconnect();
                if (document.activeElement === document.body) panel.querySelector(".health-header button")?.focus();
            });
            healthFocus = observer;
            observer.observe(panel, { childList: true, subtree: true });
        });
    },

    registerReloadRecovery() {
        (() => {
            const panel = document.getElementById("blazor-error-ui");
            if (!panel) return;
            const button = panel.querySelector("button");
            const announcement = document.getElementById("blazor-error-announcement");
            const app = document.getElementById("app");
            const reloadKey = "familyhub:reload-requested";
            const visible = () => getComputedStyle(panel).display !== "none";
            const show = () => { panel.style.display = "block"; };

            const announce = () => {
                if (!visible()) {
                    if (announcement.textContent) { announcement.textContent = ""; app.inert = false; }
                    return;
                }
                if (announcement.textContent) return;
                for (const dialog of app.querySelectorAll("dialog[open]")) dialog.close();
                app.inert = true;
                announcement.textContent = panel.querySelector("h2").textContent + ". " + panel.querySelector("p").textContent;
                button.focus({ preventScroll: true });
            };
            new MutationObserver(announce).observe(panel, { attributes: true, attributeFilter: ["style", "class"] });
            announce();

            async function fallback() {
                try { sessionStorage.removeItem(reloadKey); } catch { }
                if (!visible() && !document.getElementById("blazor-startup")) return;
                show();
                const timeout = new AbortController();
                const timer = setTimeout(() => timeout.abort(), 3500);
                try {
                    await fetch("/_familyhub/ReloadApp", {
                        method: "POST", headers: { "X-FamilyHub-WebView": "reload" },
                        mode: "same-origin", credentials: "omit", redirect: "error", signal: timeout.signal
                    });
                } catch { }
                finally {
                    clearTimeout(timer);
                    button.removeAttribute("aria-disabled");
                }
            }

            try {
                const requested = Number(sessionStorage.getItem(reloadKey));
                const elapsed = Date.now() - requested;
                if (requested && elapsed >= 0 && elapsed < 15000) setTimeout(fallback, Math.max(0, 3000 - elapsed));
                else sessionStorage.removeItem(reloadKey);
            } catch { }
            button.addEventListener("click", () => {
                if (button.hasAttribute("aria-disabled")) return;
                button.setAttribute("aria-disabled", "true");
                try { sessionStorage.setItem(reloadKey, String(Date.now())); } catch { }
                setTimeout(fallback, 3000);
                location.reload();
            });

            let hiddenSince = document.hidden ? Date.now() : null;
            familyhub.checkReloadOnResume = async active => {
                if (!active) { hiddenSince ??= Date.now(); return; }
                const away = hiddenSince === null ? 0 : Date.now() - hiddenSince;
                hiddenSince = null;
                if (away < 60000 || visible()) return;
                const timer = setTimeout(() => { if (!document.hidden && familyhub.nativeActive !== false) show(); }, 3000);
                try {
                    await window.DotNet.invokeMethodAsync("FamilyHub.App", "CheckAppResponse");
                    clearTimeout(timer);
                } catch { /* The timeout also handles an interop call that never settles. */ }
            };
        })();
    },

    registerFeedback() {
        // Collect control actions only. Never read text, form values, paths, URLs, or key characters.
        window.familyhub.feedback = (() => {
            const keys = new Set(['Enter', 'Escape', ' ', 'Tab', 'Backspace', 'Delete', 'Home', 'End', 'PageUp', 'PageDown',
                'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);
            const known = new Set(['open-hub', 'profile-toggle', 'open-settings', 'open-feedback', 'open-library', 'search-form',
                'q', 'play', 'previous', 'next', 'volume', 'show-queue', 'create-playlist', 'keep-playlist', 'report-song',
                'profile-display-name', 'profile-save-name', 'feedback-description', 'feedback-attach']);
            const controls = 'button,a,input,textarea,select,summary,[role=button],label,video,audio';
            const week = 7 * 86400;
            let storageKey, events = [], timer, pointer;
            const scrollTimes = new WeakMap();
            const now = () => Math.floor(Date.now() / 1000);
            const currentScreen = () => document.querySelector('.feedback-screen[open]') ? 'feedback' : document.body.dataset.view || 'app';
            function flush() {
                clearTimeout(timer);
                timer = undefined;
                if (storageKey) try { localStorage.setItem(storageKey, JSON.stringify(events)); } catch {}
            }
            function add(event, control, key) {
                if (!storageKey) return;
                const at = now();
                const screen = currentScreen();
                events.push({at, event, screen, control, key});
                while (events.length > 1600 || events[0].at < at - week) events.shift();
                timer ??= setTimeout(flush, 750);
            }
            function target(element) {
                const control = element?.closest?.(controls) || element?.closest?.('form,section,main,dialog,footer');
                if (!control) return 'area';
                if (known.has(control.id)) return control.id;
                if (control.matches('.seek-control input')) return 'seek-bar';
                if (control.matches('.dw-enter')) return 'wordle-submit';
                if (control.matches('.dw-key')) return 'wordle-key';
                if (control.matches('.song-primary')) return 'song-row';
                const level = Array.from(control.parentElement?.children || []).indexOf(control) + 1;
                return `${control.localName}-${level}`;
            }
            document.addEventListener('click', event => { if (event.isTrusted) add('click', target(event.target)); }, true);
            document.addEventListener('change', event => { if (event.isTrusted) add('change', target(event.target)); }, true);
            document.addEventListener('submit', event => { if (event.isTrusted) add('submit', target(event.submitter || event.target)); }, true);
            document.addEventListener('keydown', event => {
                if (!event.isTrusted || event.repeat || event.isComposing || !keys.has(event.key)) return;
                if (event.target?.closest?.('textarea,input:not([type=range]):not([type=checkbox]):not([type=radio]):not([type=button]),[contenteditable=true]') && !['Enter', 'Escape', 'Tab'].includes(event.key)) return;
                add('key', target(event.target), event.key === ' ' ? 'Space' : event.key);
            }, true);
            document.addEventListener('pointerdown', event => {
                if (event.isTrusted) pointer = {id: event.pointerId, x: event.clientX, y: event.clientY, control: target(event.target)};
            }, true);
            document.addEventListener('pointerup', event => {
                if (event.isTrusted && pointer?.id === event.pointerId && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 10)
                    add('drag', pointer.control);
                pointer = undefined;
            }, true);
            document.addEventListener('pointercancel', () => { pointer = undefined; }, true);
            document.addEventListener('scrollend', event => {
                if (!event.isTrusted || Date.now() - (scrollTimes.get(event.target) || 0) < 1000) return;
                scrollTimes.set(event.target, Date.now());
                add('scroll', target(event.target));
            }, true);
            window.addEventListener('error', () => add('error', 'client'));
            window.addEventListener('unhandledrejection', () => add('error', 'request'));
            window.addEventListener('pagehide', flush);
            return {
                useProfile(identity) {
                    const next = identity ? 'familyhub:feedback-events:' + identity : undefined;
                    if (next === storageKey) return;
                    flush();
                    storageKey = next;
                    events = [];
                    pointer = undefined;
                    if (next) try {
                        const parsed = JSON.parse(localStorage.getItem(next) || '[]');
                        if (Array.isArray(parsed)) events = parsed.filter(item => item?.at >= now() - week).slice(-1600);
                    } catch {}
                    add('screen');
                },
                screen() { add('screen'); },
                context(control) {
                    if (['import-failed', 'playback-failed'].includes(control)) add('context', control);
                },
                recent() { return events.filter(item => item.at >= now() - 900).slice(-200); }
            };
        })();
    },

    registerUpdatePolling() {
        window.familyhub.bindUpdatePolling = reference => {
            familyhub.stopUpdatePolling?.();
            const check = event => { if (!document.hidden) reference.invokeMethodAsync('CheckForBackgroundUpdate', event?.type === 'online').catch(() => {}); };
            const timer = setInterval(check, 5 * 60 * 1000);
            document.addEventListener('visibilitychange', check);
            window.addEventListener('focus', check);
            window.addEventListener('online', check);
            familyhub.stopUpdatePolling = () => { clearInterval(timer); document.removeEventListener('visibilitychange', check); window.removeEventListener('focus', check); window.removeEventListener('online', check); };
        };
    },

    registerNativeActivity() {
        document.addEventListener('visibilitychange',()=>familyhub.setNativeActive(familyhub.nativeActive??true));
        window.familyhub.setNativeActive = active => {
         familyhub.nativeActive=active;
         document.body.classList.toggle('native-hidden',!active||document.hidden);
         familyhub.checkReloadOnResume?.(active && !document.hidden);
         familyhub.fitTitle();
        };
    },
};

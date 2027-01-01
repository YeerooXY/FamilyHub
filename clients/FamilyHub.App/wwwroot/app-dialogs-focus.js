let lastFocusId;
let openDialogs;

function positionAnchoredPopup(dialog) {
    if (!dialog?.dataset.popupAnchor) return;
    const anchor = document.getElementById(dialog.dataset.popupAnchor);
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    dialog.style.setProperty('--popup-anchor-top', `${rect.bottom + 8}px`);
    dialog.style.setProperty('--popup-anchor-left', `${Math.max(8, rect.left)}px`);
    dialog.style.setProperty('--popup-anchor-right', `${Math.max(8, innerWidth - rect.right)}px`);
}

const appDialogsFocus = {
    holdViewFocus(view) {
        const workspace = document.querySelector(".workspace");
        const content = document.getElementById("content");
        if (workspace?.dataset.appView === view && content &&
            (content.contains(document.activeElement) || document.activeElement === document.body))
            content.focus({preventScroll: true});
    },
    trackLastFocus() {
        lastFocusId = "";
        document.addEventListener("focusin", event => { if (event.target !== document.body) lastFocusId = event.target.id; });
    },

    restoreFocus(removedId, successorId) {
            if (document.activeElement?.id === removedId || (document.activeElement === document.body && lastFocusId === removedId)) document.getElementById(successorId)?.focus();
    },

    registerDialogs() {
        openDialogs = [];
        window.familyhub.showDialog = (id, focusId, openerId) => {
            const dialog = document.getElementById(id);
            if (!dialog || dialog.open) return;
            // The profile picture is on the home screen only; elsewhere it is in the page but cannot take the focus.
            const fallback = () => [dialog.dataset.returnFocus, 'profile-toggle', 'header-back', 'server', 'content']
                .map(name => document.getElementById(name)).find(node => node?.getClientRects().length);
            const previous = document.getElementById(openerId)
                || (document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : fallback());
            if (document.activeElement === document.body) previous?.focus({preventScroll:true});
            dialog._returnFocus = previous;
            openDialogs = openDialogs.filter(node => node.isConnected && node.open);
            openDialogs.push(dialog);
            if (dialog.classList.contains('popup-panel')) familyhub.bindPopupSheet(id);
            if (!dialog._focusBound) {
                dialog._focusBound = true;
                // Route Escape through the same close path to restore explicit openers on touch browsers.
                dialog.addEventListener('cancel', event => {
                    if (!dialog.matches('.popup-panel,.animated-dialog')) return;
                    event.preventDefault();
                    if (!dialog.matches('.update-dialog.is-updating')) window.familyhub.closeDialog(dialog.id);
                });
                dialog.addEventListener('close', () => {
                    // A menu action can close one dialog and open another before this event.
                    if (dialog.open) return;
                    openDialogs = openDialogs.filter(node => node !== dialog);
                    if (document.activeElement !== document.body && !dialog.contains(document.activeElement)) return;
                    const target = dialog._returnFocus;
                    (target?.isConnected && target.getClientRects().length ? target : fallback())?.focus({preventScroll:true});
                });
            }
            positionAnchoredPopup(dialog);
            dialog.showModal();
            (document.getElementById(focusId) || dialog.querySelector('button,input'))?.focus({preventScroll:true});
        };
        // Leaving for another page: nothing stays open on top of it.
        window.familyhub.closeDialogs = () => { for (const dialog of [...document.querySelectorAll('dialog[open]')].reverse()) dialog.close(); };
        window.familyhub.closeDialog = (id, successorId) => {
            const dialog = document.getElementById(id);
            if (!dialog) return;
            const successor = document.getElementById(successorId);
            if (successor) dialog._returnFocus = successor;
            if (dialog._closing) return dialog._closing;
            // Dialogs marked animated-dialog play their closing animation first, unless motion is reduced.
            if (dialog.classList.contains('animated-dialog') && dialog.open
                && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
                dialog.classList.add('is-closing');
                dialog._closing = new Promise(resolve => {
                    const ended = event => { if (event.target === dialog) finish(); };
                    const finish = () => {
                        clearTimeout(timeout);
                        dialog._closing = null;
                        dialog.removeEventListener('animationend', ended);
                        dialog.classList.remove('is-closing');
                        if (dialog.open) dialog.close();
                        const target = dialog._returnFocus;
                        if (target?.isConnected && target.getClientRects().length) target.focus({preventScroll:true});
                        resolve();
                    };
                    const timeout = setTimeout(finish, 260);
                    dialog.addEventListener('animationend', ended);
                });
                return dialog._closing;
            }
            dialog.close();
            const target = dialog._returnFocus;
            if (target?.isConnected && target.getClientRects().length) target.focus({preventScroll:true});
        };
    },

    registerFocusHandoffs() {
        // Focus inside an element that is about to go moves to a successor that may still be hidden: the
        // main area holds it until the successor shows, so focus never falls to the page body.
        window.familyhub.handFocusTo = (selector, successor) => {
         if (!document.activeElement?.closest(selector)) return;
         (document.getElementById('content') || document.querySelector('main'))?.focus({preventScroll:true});
         let tries = 0;
         const step = () => { const target = document.getElementById(successor); if (target?.getClientRects().length) target.focus({preventScroll:true}); else if (++tries < 30) requestAnimationFrame(step); };
         requestAnimationFrame(step);
        };
        window.familyhub.focusIfWithin = (selector, successor) => { if (document.activeElement?.closest(selector)) document.getElementById(successor)?.focus({preventScroll:true}); };
    },

    registerGridFocus() {
        // Arrow keys in a grid of buttons (the Apps screen, the app switcher) move to the nearest sibling in that direction
        // as the tiles are laid out, so rows of different lengths work: the closest one along the arrow, then the most aligned.
        window.familyhub.moveGridFocus = (from, key) => {
            // The Games cards stand in several rows of their own, so the arrows look at all of them.
            const games = typeof from === 'string';
            if (games) from = document.getElementById(from);
            const grid = from?.parentElement;
            if (!grid) return;
            const a = from.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2;
            const horizontal = key === 'ArrowLeft' || key === 'ArrowRight', sign = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1;
            let best, bestScore = Infinity;
            for (const node of games ? grid.parentElement.querySelectorAll('.games-card') : grid.children) {
                if (node === from || node.tagName !== 'BUTTON' || node.hidden) continue;
                const b = node.getBoundingClientRect(), bx = b.left + b.width / 2, by = b.top + b.height / 2;
                const along = (horizontal ? bx - ax : by - ay) * sign;
                // Same row (or column) only: the other tile must overlap this one across the arrow.
                const overlap = horizontal ? Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) : Math.min(a.right, b.right) - Math.max(a.left, b.left);
                if (along <= 1 || (horizontal && overlap <= 0)) continue;
                const score = along + Math.abs(horizontal ? by - ay : bx - ax) * 2;
                if (score < bestScore) { bestScore = score; best = node; }
            }
            best?.focus();
        };
    },

    registerResponsiveFocus() {
        const phoneLayout = matchMedia('(max-width:720px)');
        window.familyhub.isPhone = () => phoneLayout.matches;
        window.familyhub.focusSetting = selector => {
            const page = document.getElementById("settings-category");
            if (!page) return;
            page.focus({preventScroll:true});
            const targets = selector.split(",");
            const focus = (fallback = false) => {
                if (!page.isConnected || document.activeElement !== page) return true;
                const target = targets.map(value => page.querySelector(value)).find(node =>
                    node?.getClientRects().length && !node.matches(":disabled"));
                if (!target && !fallback) return false;
                if (!target) {
                    const control = page.querySelector(targets[0]);
                    const row = control?.closest("label, .setting-row, fieldset, .settings-panel");
                    if (row?.getClientRects().length) { row.tabIndex = -1; row.focus(); }
                    return true;
                }
                if (!target.matches("a[href], button, input, select, summary, textarea, [tabindex]")) target.tabIndex = -1;
                target.focus();
                return true;
            };
            if (focus()) return;
            let timeout;
            const observer = new MutationObserver(() => {
                if (focus()) { observer.disconnect(); clearTimeout(timeout); }
            });
            observer.observe(page.parentElement, {subtree:true, childList:true, attributes:true, attributeFilter:["disabled"]});
            timeout = setTimeout(() => { observer.disconnect(); focus(true); }, 5000);
        };
        document.addEventListener('keydown', event => {
            if (event.target.closest?.('.hub-icons') && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
                event.preventDefault();
            }
            if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) {
                const exit = document.getElementById('settings-search-clear') ?? document.getElementById('settings-exit');
                if (exit) {
                    event.preventDefault();
                    if (!event.repeat) exit.click();
                }
            }
        });
        phoneLayout.addEventListener('change', event => {
            if (!event.matches) document.getElementById('player-options-close')?.click();
            const exit = document.getElementById('settings-exit');
            if (exit && !document.querySelector('dialog[open]') &&
                (document.activeElement === document.body || !document.activeElement.getClientRects().length)) exit.focus();
        });
        window.familyhub.dismissKeyboard = (input, successor) => {
            if (!familyhub.isPhone()) return;
            document.getElementById(input)?.blur();
            familyhub.focus(successor);
        };
        // A background phone tab reports "hidden" so a dialog that polls can pause instead of polling unseen.
        window.familyhub.dialogState = id => document.getElementById(id)?.open ? (document.hidden ? 'hidden' : 'open') : 'closed';
        window.familyhub.searchSubmitted =() => familyhub.dismissKeyboard('q', 'view-title');
        window.familyhub.bindGenreSearch = () => {
            const input = document.getElementById('genre-search');
            input?.addEventListener('keydown', event => {
                const expanded = input.getAttribute('aria-expanded') === 'true';
                if (expanded && ['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) event.preventDefault();
            });
        };
        window.familyhub.revealGenreOption = id => {
            const option = document.getElementById(id);
            if (!option) return;
            const list = option.parentElement;
            if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
            const bottom = option.offsetTop + option.offsetHeight;
            if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
        };
        window.familyhub.focusInOpenDialog = (id, onlyIfOutside = false) => {
            const target = document.getElementById(id);
            const dialog = target?.closest('dialog[open]');
            if (!dialog) return false;
            if (onlyIfOutside && dialog.contains(document.activeElement)) return false;
            target.focus();
            return true;
        };
        window.familyhub.restoreUploadFocus = (removed, successor) => requestAnimationFrame(() => {
            const target = document.getElementById(successor);
            if (target?.closest('dialog[open]')) familyhub.restoreFocus(removed, successor);
        });
        // Focuses the first of these controls that is on screen, after the next render.
        window.familyhub.focusVisible = (...ids) => requestAnimationFrame(() => { for(const id of ids){ const target=document.getElementById(id); if(target&&target.getClientRects().length){ target.focus(); return; } } });
        // Brings a line that appeared below the edge of a low window into view; the focus stays where it is.
        window.familyhub.reveal = id => requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({block:'nearest', behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'}));
    },

    registerPopupSheets() {
        // Modal dialogs and inline player sheets use the same keyboard and drag handling.
        window.familyhub.bindPopupSheet = (id, closeId) => {
            const panel = document.getElementById(id);
            if (!panel || panel.dataset.sheetBound) return;
            panel.dataset.sheetBound = '1';
            const native = panel instanceof HTMLDialogElement;
            const isOpen = () => native ? panel.open : panel.classList.contains('is-open');
            const close = () => native ? familyhub.closeDialog(id) : document.getElementById(closeId)?.click();
            const inPanel = target => target.closest('.popup-panel') === panel;
            let start = null, moved = 0, draggedAt = 0, onBackdrop = false;
            const outside = event => {
                const box = panel.getBoundingClientRect();
                return event.clientX < box.left || event.clientX >= box.right || event.clientY < box.top || event.clientY >= box.bottom;
            };
            panel.addEventListener('click', event => {
                if (!inPanel(event.target)) return;
                if (event.detail > 0 && Date.now() - draggedAt < 350) {
                    event.stopImmediatePropagation();
                    event.preventDefault();
                } else if (event.target.closest('[data-popup-close]') || (onBackdrop && event.target === panel && outside(event))) {
                    close();
                }
            }, true);
            panel.addEventListener('keydown', event => {
                if (!inPanel(event.target)) return;
                if (event.key === 'Escape') {
                    event.stopPropagation();
                    if (!native) {
                        event.preventDefault();
                        close();
                    }
                    return;
                }
                if (event.key !== 'Tab') return;
                const controls = [...panel.querySelectorAll('button,input,select,textarea,a[href],summary,[tabindex]')]
                    .filter(node => inPanel(node) && node.tabIndex >= 0 && !node.matches(':disabled') &&
                        !node.closest('[inert]') && node.getClientRects().length && getComputedStyle(node).visibility === 'visible');
                const index = controls.indexOf(document.activeElement);
                if (event.shiftKey ? index <= 0 : index === controls.length - 1) {
                    event.preventDefault();
                    (event.shiftKey ? controls[controls.length - 1] : controls[0])?.focus();
                }
            });
            const begin = (y, target) => {
                start = null;
                if (!familyhub.isPhone() || !isOpen() || panel.matches('.popup-centered,[data-popup-anchor]:not(.lb-choice-sheet),.update-dialog.is-updating') ||
                    !inPanel(target) || panel.scrollTop > 0 && !target.closest('.dialog-heading') ||
                    target.closest('input,select,textarea,[contenteditable=true],.whats-new ul')) return;
                start = y;
                moved = 0;
            };
            const move = y => {
                moved = Math.max(0, y - start);
                if (moved > 6) panel.style.transform = `translateY(${moved}px)`;
            };
            const end = cancelled => {
                if (start === null) return;
                start = null;
                panel.style.transform = '';
                if (moved > 6) draggedAt = Date.now();
                if (!cancelled && moved > 90) close();
            };
            panel.addEventListener('touchstart', event => {
                if (event.touches.length === 1) begin(event.touches[0].clientY, event.target);
                else end(true);
            }, {passive:true});
            panel.addEventListener('touchmove', event => {
                if (start === null) return;
                const y = event.touches[0].clientY;
                if (y < start && moved <= 6) { end(true); return; }
                if (event.cancelable) event.preventDefault();
                move(y);
            }, {passive:false});
            panel.addEventListener('touchend', () => end(false));
            panel.addEventListener('touchcancel', () => end(true));
            panel.addEventListener('pointerdown', event => {
                onBackdrop = native && event.target === panel && outside(event);
                if (event.pointerType !== 'touch' && event.button === 0 && !onBackdrop) begin(event.clientY, event.target);
            });
            panel.addEventListener('pointermove', event => {
                if (event.pointerType !== 'touch' && start !== null) move(event.clientY);
            });
            panel.addEventListener('pointerup', event => { if (event.pointerType !== 'touch') end(false); });
            panel.addEventListener('pointercancel', event => { if (event.pointerType !== 'touch') end(true); });
        };

        document.addEventListener('click', event => {
            if (!event.target.closest('.player-bar') && document.getElementById('lyrics-view') &&
                !openDialogs.some(dialog => dialog.open && dialog.contains(event.target))) {
                document.getElementById('lyrics-close')?.click();
            }
        });

        window.familyhub.closeTopLayer = id => {
            const movie = !id && document.querySelector(".movie-player.movie-expanded .movie-ui");
            if (movie) { movie.dispatchEvent(new CustomEvent("movie-back")); return true; }
            const dialog = openDialogs.filter(node => node.isConnected && node.open).pop();
            if (!dialog || (id && dialog.id !== id)) return false;
            if (dialog.requestClose) dialog.requestClose();
            else familyhub.closeDialog(dialog.id);
            return true;
        };
    },
};

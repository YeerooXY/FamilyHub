import {hush, play, quiet} from './game-sounds.js';
export {grade, reveal, wheel} from './wordle-sounds.js';

const handles = new WeakMap();
const themeKey = 'familyhub:wordle-theme';

export function bind(surface, receiver) {
    unbind(surface);
    const abort = new AbortController();
    const handle = {abort, timer: null, lastRefresh: 0, refreshing: false};
    handles.set(surface, handle);
    handle.refresh = () => {
        if (document.hidden || handle.refreshing || Date.now() - handle.lastRefresh < 750) return;
        handle.lastRefresh = Date.now();
        handle.refreshing = true;
        receiver.invokeMethodAsync('RefreshToday').catch(() => {}).finally(() => { handle.refreshing = false; });
    };
    window.addEventListener('focus', handle.refresh, {signal: abort.signal});
    window.addEventListener('online', handle.refresh, {signal: abort.signal});
    document.addEventListener('visibilitychange', handle.refresh, {signal: abort.signal});
    const updateLiveFamily = () => receiver.invokeMethodAsync('UpdateLiveFamily', !document.hidden).catch(() => {});
    const familyTimer = setInterval(() => {
        if (!document.hidden) updateLiveFamily();
    }, 4000);
    document.addEventListener('visibilitychange', updateLiveFamily, {signal: abort.signal});
    updateLiveFamily();
    abort.signal.addEventListener('abort', () => clearInterval(familyTimer), {once: true});
    const themeButton = surface.querySelector('.dw-theme');
    const systemTheme = matchMedia('(prefers-color-scheme: dark)');
    let preference;
    try { preference = localStorage.getItem(themeKey); } catch {}
    const updateTheme = () => {
        const dark = preference === 'dark' || (preference !== 'light' && systemTheme.matches);
        surface.dataset.theme = dark ? 'dark' : 'light';
        themeButton.setAttribute('aria-pressed', String(dark));
    };
    updateTheme();
    themeButton.addEventListener('click', event => {
        preference = surface.dataset.theme === 'dark' ? 'light' : 'dark';
        try { localStorage.setItem(themeKey, preference); } catch {}
        updateTheme();
        if (event.detail > 0 && surface.dataset.playing === 'true') surface.focus({preventScroll: true});
    }, {signal: abort.signal});
    systemTheme.addEventListener('change', updateTheme, {signal: abort.signal});
    if (!surface.contains(document.activeElement)) surface.focus({preventScroll: true});
    fitFamilyRail(surface, abort.signal);

    const onKey = event => {
        // Past words covers the board, so keys never reach the game while it is open.
        if (surface.dataset.playing !== 'true' || surface.querySelector('.dw-past') || event.defaultPrevented || event.isComposing ||
            event.altKey || event.ctrlKey || event.metaKey || event.target.closest('dialog,input,textarea,select,[contenteditable=true],.dw-stats-page,.dw-past')) return;
        const key = event.key;
        if (key === 'Enter' && event.target.closest('button,a')) return;
        if (!(key === 'Enter' || key === 'Backspace' || /^[a-z]$/i.test(key))) return;
        event.preventDefault();
        if (key !== 'Enter' && event.target.closest('button,a')) surface.focus({preventScroll: true});
        receiver.invokeMethodAsync('TypeKey', key.length === 1 ? key.toUpperCase() : key).catch(() => {});
    };
    surface.addEventListener('keydown', onKey, {signal: abort.signal});
    // A redraw can leave focus on the page itself (seen in WebKit after a shared word arrived): keys typed then still reach the
    // game, and focus returns to the board.
    document.addEventListener('keydown', event => {
        const target = event.target instanceof Element ? event.target : document.body;
        if (surface.contains(target) || !surface.isConnected || document.querySelector('dialog[open]')
            || target.closest('dialog,input,textarea,select,[contenteditable=true],button,a,[role="menu"]')) return;
        surface.focus({preventScroll: true});
        onKey(event);
    }, {signal: abort.signal});
}

// Phones keep the family row in one line between Home and the profile button. When the full cards do not all fit, every
// card shows just the avatar, so the whole family stays in view with no hidden sideways scrolling (owner, 13 Dec 2026).
function fitFamilyRail(surface, signal) {
    let frame = 0;
    const fit = () => {
        const rail = surface.querySelector('.dw-family-rail');
        if (!rail) return;
        rail.classList.remove('dw-rail-compact');
        if (getComputedStyle(rail).flexWrap === 'nowrap' && rail.scrollWidth > rail.clientWidth + 1) rail.classList.add('dw-rail-compact');
    };
    const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(fit); };
    const rail = surface.querySelector('.dw-family-rail');
    const changes = new MutationObserver(later);
    if (rail) changes.observe(rail, {childList: true});
    window.addEventListener('resize', later, {signal});
    fit();
    signal.addEventListener('abort', () => { changes.disconnect(); cancelAnimationFrame(frame); }, {once: true});
}

export function unbind(surface) {
    const handle = handles.get(surface);
    if (handle) {
        clearTimeout(handle.timer);
        handle.abort.abort();
    }
    handles.delete(surface);
    hush();
}

export function updateReset(surface, nextReset) {
    const handle = handles.get(surface);
    if (!handle) return;
    clearTimeout(handle.timer);
    const reset = Date.parse(nextReset);
    if (Number.isFinite(reset) && reset > Date.now())
        handle.timer = setTimeout(handle.refresh, reset - Date.now() + 250);
}

// Some browsers treat Backspace as Back. A dialog that takes typing keeps the key for deleting a letter.
export function keepBackspace(dialog) {
    if (!dialog || dialog.dataset.keepBackspace) return;
    dialog.dataset.keepBackspace = 'true';
    dialog.addEventListener('keydown', event => {
        if (event.key === 'Backspace' && !event.target.closest?.('input, textarea, [contenteditable]')) event.preventDefault();
    });
}

export const dialogOpen = () => document.querySelector('dialog[open]') !== null;

export function closePuzzleDialog(dialog, surface) {
    if (!dialog?.open) return restoreBoard(surface);
    dialog.addEventListener('close', () => restoreBoard(surface), {once: true});
    dialog.close();
}

// On a phone the sheet follows a finger that pulls it down from its top, and closes once it was pulled far enough.
function followSwipe(sheet, signal) {
    let from = null, down = 0;
    const end = close => {
        if (from === null) return;
        from = null;
        sheet.style.translate = '';
        if (close && down > 90) sheet.close();
    };
    sheet.addEventListener('touchstart', event => {
        const {top} = sheet.getBoundingClientRect(), {clientY} = event.touches[0];
        if (event.touches.length > 1 || clientY < top || sheet.scrollTop > 0 || !matchMedia('(max-width:560px)').matches) return end(false);
        from = clientY;
        down = 0;
    }, {passive: true, signal});
    sheet.addEventListener('touchmove', event => {
        if (from === null) return;
        const far = event.touches[0].clientY - from;
        if (far < 0 && down <= 6) return end(false);
        if (event.cancelable) event.preventDefault();
        down = Math.max(0, far);
        if (down > 6) sheet.style.translate = `0 ${down}px`;
    }, {passive: false, signal});
    sheet.addEventListener('touchend', () => end(true), {signal});
    sheet.addEventListener('touchcancel', () => end(false), {signal});
}

// A choice in the closed menu cannot take the focus back, so the menu button does.
function openerFor(id) {
    const node = id ? document.getElementById(id) : null, menu = node?.closest('.dw-menu-dialog');
    return menu && !menu.open ? document.getElementById('dw-menu-open') : node;
}

export function open(dialog, openerId) {
    if (!dialog || dialog.open) return;
    const opener = openerFor(openerId) ?? document.activeElement;
    // Safari does not focus a button on click, so on close it returns focus to whatever held it before the click.
    const before = document.activeElement;
    const backdrop = new AbortController();
    if (dialog.hasAttribute('data-dismiss-backdrop')) {
        const outside = event => {
            const rect = dialog.getBoundingClientRect();
            return event.target === dialog && (event.clientX < rect.left || event.clientX >= rect.right ||
                event.clientY < rect.top || event.clientY >= rect.bottom);
        };
        let startedOutside = false;
        dialog.addEventListener('pointerdown', event => { startedOutside = outside(event); }, {signal: backdrop.signal});
        dialog.addEventListener('click', event => {
            if (startedOutside && outside(event)) dialog.close();
            startedOutside = false;
        }, {signal: backdrop.signal});
    }
    if (dialog.hasAttribute('data-sheet')) followSwipe(dialog, backdrop.signal);
    // Escape and Android's Back go one page back in a window with pages.
    dialog.addEventListener('cancel', event => {
        const back = dialog.querySelector('[data-step-back]');
        if (event.target !== dialog || !back) return;
        event.preventDefault();
        back.click();
    }, {signal: backdrop.signal});
    dialog.addEventListener('close', () => {
        backdrop.abort();
        quiet('close');
        const restoredByBrowser = document.activeElement === before && before !== opener;
        if (document.activeElement === document.body || dialog.contains(document.activeElement) || restoredByBrowser
            || dialog.hasAttribute('data-return-focus')) {
            // Look the opener up again: a button that appeared while the dialog was open is a better destination.
            const later = openerFor(openerId);
            const target = later?.isConnected ? later : opener;
            const destination = target?.isConnected && target !== document.body ? target : dialog.closest('.daily-wordle');
            destination?.focus({preventScroll: true});
        }
    }, {once: true});
    dialog.showModal();
    play('open');
    dialog.querySelector('button')?.focus({preventScroll: true});
}

export function canOpenRecap(surface) {
    const active = document.activeElement;
    return surface.isConnected && !document.hidden && !document.querySelector('dialog[open]') &&
        (active === document.body || active === surface.closest('main') || surface.contains(active));
}

export function openRecap(surface, dialog) {
    if (canOpenRecap(surface)) open(dialog);
    return Boolean(dialog?.open);
}

export async function afterReveal(surface, remaining, won) {
    const handle = handles.get(surface);
    if (!handle) return false;
    if (remaining > 0 && (won || !matchMedia('(prefers-reduced-motion: reduce)').matches)) {
        await new Promise(resolve => {
            const cancel = () => { clearTimeout(timer); resolve(); };
            const timer = setTimeout(() => {
                handle.abort.signal.removeEventListener('abort', cancel);
                resolve();
            }, remaining);
            handle.abort.signal.addEventListener('abort', cancel, {once: true});
        });
    }
    const active = document.activeElement;
    return surface.isConnected && !handle.abort.signal.aborted && !document.hidden &&
        (active === document.body || surface.contains(active)) && !document.querySelector('dialog[open]');
}

export function restoreInside(dialog, successor) {
    if (dialog?.open && !dialog.contains(document.activeElement)) successor.focus({preventScroll: true});
}

export function restoreBoard(surface) {
    if (document.activeElement === document.body)
        surface?.focus({preventScroll: true});
}

export function familyFocus(surface) {
    const active = document.activeElement;
    return surface.contains(active) && active?.matches('.dw-family-card') ? active.id : null;
}

export function restoreFamilyFocus(surface, id) {
    if (document.activeElement === document.body)
        (document.getElementById(id) ?? surface).focus({preventScroll: true});
}

export function protectFamilyFocus(surface, closeMember) {
    const recap = surface.querySelector('.dw-recap-dialog[open]');
    const member = closeMember && surface.querySelector('.dw-member-dialog[open]');
    if (recap || member) (recap || member).close();
    const active = document.activeElement;
    if (active.closest('.dw-family-card') || ((recap || member) && active === document.body))
        surface.focus({preventScroll: true});
    else if (active.closest('.dw-stats-group'))
        surface.querySelector('#dw-stats-title').focus({preventScroll: true});
}

export function isOpen(dialog) {
    return Boolean(dialog?.open);
}

// Free play (13 Dec 2026): the finished board slides away while the new empty board slides in. The copy is a picture of
// the old board: inert, hidden from assistive technology, removed when its animation ends.
export function leaveBoard(surface) {
    const board = surface?.querySelector('.dw-board');
    if (!board || matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.dataset.effects === 'off') return;
    const area = board.parentElement;
    const from = board.getBoundingClientRect(), within = area.getBoundingClientRect();
    const copy = board.cloneNode(true);
    copy.removeAttribute('tabindex');
    copy.setAttribute('aria-hidden', 'true');
    copy.inert = true;
    copy.classList.add('dw-board-leaving');
    Object.assign(copy.style, {top: `${from.top - within.top + area.scrollTop}px`, left: `${from.left - within.left}px`, width: `${from.width}px`, height: `${from.height}px`});
    area.append(copy);
    const remove = () => copy.remove();
    copy.addEventListener('animationend', event => { if (event.target === copy) remove(); });
    setTimeout(remove, 900);
}

// Word Families screen: theme (shared with Wordle and Sudoku), arrow keys between words, focus and visibility for the play clock.
import {open as openDialog} from './daily-wordle.js';
import {bindTheme} from './sudoku.js';

const bound = new WeakMap();

export function bind(surface, receiver) {
    unbind(surface);
    const abort = new AbortController();
    bound.set(surface, abort);
    const signal = abort.signal;
    bindTheme(surface, signal);

    // Arrows move between the words as they sit on the board, four to a row.
    surface.addEventListener('keydown', event => {
        if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || !/^Arrow(Up|Down|Left|Right)$/.test(event.key)) return;
        const tile = event.target.closest?.('.wf-tile');
        if (!tile) return;
        const tiles = [...surface.querySelectorAll('.wf-tile')];
        const index = tiles.indexOf(tile);
        const step = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4}[event.key];
        const next = tiles[index + step];
        event.preventDefault();
        next?.focus({preventScroll: true});
    }, {signal});

    const visibility = () => receiver.invokeMethodAsync('Visible', !document.hidden).catch(() => {});
    document.addEventListener('visibilitychange', visibility, {signal});
    return matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.dataset.effects === 'off';
}

export function unbind(surface) {
    bound.get(surface)?.abort();
    bound.delete(surface);
}

export function isVisible() { return !document.hidden; }

export function open(dialog, openerId) {
    openDialog(dialog, openerId);
    // At midnight the results panel and its Play another puzzle button can disappear under the dialog.
    if (openerId === 'wf-again') dialog.addEventListener('close', () => {
        const surface = dialog.closest('.word-families');
        const active = document.activeElement;
        if (active === surface || active === document.body || dialog.contains(active)) focus(surface, '#wf-new-open');
    }, {once: true});
}

export function focus(surface, selector, afterChoice = false) {
    if (!surface?.isConnected || surface.closest('[inert]') || document.querySelector('dialog[open]')) return;
    // A midnight change or a synced result must leave focus on a surviving toolbar or navigation button.
    const active = document.activeElement;
    if (!afterChoice && active !== document.body && (!surface.contains(active) || active.closest('.sd-header button'))) return;
    surface.querySelector(selector)?.focus({preventScroll: true});
}

// After a new puzzle starts, focus goes to the board instead of back to the button that opened the dialog.
// This listener runs after the one open() added, so it has the last word.
export function closeDialog(dialog, surface, selector) {
    if (!dialog?.open) return focus(surface, selector, true);
    dialog.addEventListener('close', () => focus(surface, selector, true), {once: true});
    dialog.close();
}

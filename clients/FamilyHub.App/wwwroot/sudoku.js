// Sudoku screen: theme (shared with Wordle), keyboard input, cell focus and visibility for the play clock.
export {open} from './daily-wordle.js';
export {play} from './game-sounds.js';
export {newBest} from './puzzle-best.js';
import {ready} from './game-sounds.js';

const themeKey = 'familyhub:wordle-theme';
const bound = new WeakMap();

export function bind(surface, receiver) {
    unbind(surface);
    const abort = new AbortController();
    bound.set(surface, abort);
    const signal = abort.signal;

    bindTheme(surface, signal);
    // A browser lets a page make sounds only after the first press.
    surface.addEventListener('pointerdown', () => ready('write', 'note', 'erase'), {signal, once: true});

    surface.addEventListener('keydown', event => {
        if (event.defaultPrevented || event.isComposing || event.altKey || event.target.closest('dialog,input,textarea,select')) return;
        const key = event.key;
        const full = surface.dataset.full, modified = event.ctrlKey || event.metaKey;
        if (key === 'Escape' && full || key.toLowerCase() === 'f' && !modified && (full || surface.querySelector('#sd-full')?.getClientRects().length)) {
            event.preventDefault();
            if (!event.repeat) receiver.invokeMethodAsync('Full').catch(() => {});
            return;
        }
        const undo = (event.ctrlKey || event.metaKey) && key.toLowerCase() === 'z';
        if (event.ctrlKey || event.metaKey) { if (!undo) return; }
        const handled = undo || /^[1-9]$/.test(key) || /^Arrow(Up|Down|Left|Right)$/.test(key) ||
            key === 'Backspace' || key === 'Delete' || key === '0' || /^[nbcu]$/i.test(key);
        if (!handled) return;
        // Buttons other than the cells keep Enter and Space; arrows and digits always reach the grid.
        event.preventDefault();
        receiver.invokeMethodAsync('Key', undo ? 'Undo' : key, inGrid(surface)).catch(() => {});
    }, {signal});

    const visibility = () => receiver.invokeMethodAsync('Visible', !document.hidden).catch(() => {});
    document.addEventListener('visibilitychange', visibility, {signal});
}

// Back leaves the full screen first.
window.sudokuBack = () => {
    const button = document.querySelector('.sudoku[data-full] #sd-full');
    button?.click();
    return Boolean(button);
};

// The light or dark setting, shared by Wordle, Sudoku and Word Families.
export function bindTheme(surface, signal) {
    const themeButton = surface.querySelector('.sd-theme');
    const systemTheme = matchMedia('(prefers-color-scheme: dark)');
    let preference;
    try { preference = localStorage.getItem(themeKey); } catch {}
    const updateTheme = () => {
        const dark = preference === 'dark' || (preference !== 'light' && systemTheme.matches);
        surface.dataset.theme = dark ? 'dark' : 'light';
        themeButton?.setAttribute('aria-pressed', String(dark));
    };
    updateTheme();
    themeButton?.addEventListener('click', () => {
        preference = surface.dataset.theme === 'dark' ? 'light' : 'dark';
        try { localStorage.setItem(themeKey, preference); } catch {}
        updateTheme();
    }, {signal});
    systemTheme.addEventListener('change', updateTheme, {signal});
}

export function unbind(surface) {
    bound.get(surface)?.abort();
    bound.delete(surface);
}

function inGrid(surface) {
    return Boolean(document.activeElement?.closest?.('.sd-grid')) && surface.contains(document.activeElement);
}

// Keyboard focus follows the selected cell only while focus is already on the grid, so taps never pull focus around.
export function focusCell(surface, index, force) {
    if (!force && !inGrid(surface)) return;
    surface.querySelector(`.sd-cell[data-cell="${index}"]`)?.focus({preventScroll: true});
}

export function isVisible() { return !document.hidden; }

// After a new puzzle starts, focus goes to the grid instead of back to the button that opened the dialog.
// This listener runs after the one open() added, so it has the last word.
export function closeDialog(dialog, surface, index) {
    if (!dialog?.open) return focusCell(surface, index, true);
    dialog.addEventListener('close', () => focusCell(surface, index, true), {once: true});
    dialog.close();
}

// The lesson page of a game's training: a full-screen window over the start window, in the light or dark colours of the games.
import {open as openDialog} from './daily-wordle.js';
export {play} from './game-sounds.js';

// Coming back, the focus is on the strategy again. The page starts on its board, so the keys work at once.
export function open(dialog, openerId) {
    openDialog(dialog, openerId);
    focusBoard(dialog);
}
export function focusBoard(page) { page.querySelector('.tp-board, .sh-piece, .sd-cell[tabindex="0"]')?.focus({preventScroll: true}); }
export function close(dialog) { if (dialog?.open) dialog.close(); }
export function focus(id) { document.getElementById(id)?.focus({preventScroll: true}); }

// The setting the games share; the start window behind the page has it already.
export function theme() { return document.querySelector('.sudoku[data-theme]:not(.tr-lesson)')?.dataset.theme ?? null; }

const boards = new WeakMap();
// A Sudoku board: arrows move here at once, numbers go to .NET.
export function bindGrid(grid, receiver) {
    const abort = new AbortController();
    boards.set(grid, abort);
    grid.closest('.tr-lesson').addEventListener('keydown', event => {
        if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
        const cell = event.target.closest?.('.sd-cell'), step = {ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1]}[event.key];
        if (step) {
            event.preventDefault();
            const at = Number(cell?.dataset.cell ?? grid.querySelector('[tabindex="0"]').dataset.cell);
            const next = cell ? (Math.floor(at / 9) + step[0] + 9) % 9 * 9 + (at % 9 + step[1] + 9) % 9 : at;
            for (const other of grid.querySelectorAll('[tabindex="0"]')) other.tabIndex = -1;
            const target = grid.querySelector(`[data-cell="${next}"]`);
            target.tabIndex = 0;
            target.focus({preventScroll: true});
        } else if (/^[1-9]$/.test(event.key)) {
            event.preventDefault();
            receiver.invokeMethodAsync('Digit', Number(event.key)).catch(() => {});
        }
    }, {signal: abort.signal});
    grid.dataset.keys = 'on';
}
export function unbindGrid(grid) { boards.get(grid)?.abort(); }

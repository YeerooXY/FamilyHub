// Shapes screen: theme (shared with Wordle and Sudoku), dragging pieces with mouse or touch, board keys and the play clock.
export {open} from './daily-wordle.js';
import {bindTheme} from './sudoku.js';

const bound = new WeakMap();
const DRAG_START = 6;

export function bind(surface, receiver) {
    unbind(surface);
    const abort = new AbortController();
    bound.set(surface, abort);
    const signal = abort.signal;
    bindTheme(surface, signal);

    // Board keys go to .NET: arrows move on the board; R turns, F flips and Delete takes back, anywhere outside a dialog.
    surface.addEventListener('keydown', event => {
        if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.target.closest?.('dialog')) return;
        const onBoard = !!event.target.closest?.('.sh-cell');
        const arrow = /^Arrow(Up|Down|Left|Right)$/.test(event.key);
        if (arrow ? !onBoard : !/^(r|R|f|F|Delete|Backspace)$/.test(event.key)) return;
        event.preventDefault();
        receiver.invokeMethodAsync('OnKey', event.key, onBoard).catch(() => {});
    }, {signal});

    fitTray(surface, signal);

    let drag = null;
    let suppressUntil = 0;
    const cellAt = (x, y) => {
        const cell = document.elementFromPoint(x, y)?.closest?.('.sh-cell');
        return cell && surface.contains(cell) ? cell : null;
    };
    const clearMarks = () => surface.querySelectorAll('.sh-drop-ok, .sh-drop-bad').forEach(cell => cell.classList.remove('sh-drop-ok', 'sh-drop-bad'));

    // A piece picked up from the tray or the board: its squares relative to its top-left, and which square the pointer holds.
    surface.addEventListener('pointerdown', event => {
        if (event.button !== 0 || drag) return;
        const source = event.target.closest?.('.sh-piece, .sh-cell.sh-filled');
        if (!source || !surface.contains(source)) return;
        const piece = Number(source.dataset.piece);
        let cells, grab;
        if (source.classList.contains('sh-piece')) {
            cells = source.dataset.cells.split(';').map(pair => pair.split(',').map(Number));
            const columns = Math.max(...cells.map(([, column]) => column)) + 1;
            const rows = Math.max(...cells.map(([row]) => row)) + 1;
            const box = source.getBoundingClientRect();
            const style = getComputedStyle(source);
            const inner = {left: box.left + parseFloat(style.paddingLeft), top: box.top + parseFloat(style.paddingTop),
                width: box.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
                height: box.height - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)};
            grab = [clamp(Math.floor((event.clientY - inner.top) / (inner.height / rows)), 0, rows - 1),
                clamp(Math.floor((event.clientX - inner.left) / (inner.width / columns)), 0, columns - 1)];
        } else {
            const own = [...surface.querySelectorAll(`.sh-cell[data-piece="${piece}"]`)].map(cell => [Number(cell.dataset.row), Number(cell.dataset.col)]);
            const top = Math.min(...own.map(([row]) => row));
            const left = Math.min(...own.map(([, column]) => column));
            cells = own.map(([row, column]) => [row - top, column - left]);
            grab = [Number(source.dataset.row) - top, Number(source.dataset.col) - left];
        }
        drag = {piece, cells, grab, source, x: event.clientX, y: event.clientY, id: event.pointerId, ghost: null};
    }, {signal});

    const move = event => {
        if (!drag || event.pointerId !== drag.id) return;
        if (!drag.ghost) {
            if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < DRAG_START) return;
            drag.ghost = ghost(surface, drag);
            drag.source.classList.add('sh-lifted');
        }
        event.preventDefault();
        place(drag.ghost, drag, event.clientX, event.clientY);
        clearMarks();
        const target = cellAt(event.clientX, event.clientY);
        if (!target) return;
        const top = Number(target.dataset.row) - drag.grab[0];
        const left = Number(target.dataset.col) - drag.grab[1];
        const covered = drag.cells.map(([row, column]) => surface.querySelector(`.sh-cell[data-row="${top + row}"][data-col="${left + column}"]`));
        const fits = covered.every(cell => cell && (!cell.dataset.piece || Number(cell.dataset.piece) === drag.piece));
        covered.forEach(cell => cell?.classList.add(fits ? 'sh-drop-ok' : 'sh-drop-bad'));
    };
    const end = event => {
        if (!drag || event.pointerId !== drag.id) return;
        const done = drag;
        drag = null;
        clearMarks();
        if (!done.ghost) return;
        done.ghost.remove();
        done.source.classList.remove('sh-lifted');
        suppressUntil = performance.now() + 400;
        if (event.type === 'pointercancel') return;
        const target = cellAt(event.clientX, event.clientY);
        const fromBoard = done.source.classList.contains('sh-cell');
        // A tray piece dropped off the board stays in the tray; a board piece dropped off the board goes back to it.
        if (!target && !fromBoard) return;
        receiver.invokeMethodAsync('Drop', done.piece, target ? Number(target.dataset.row) - done.grab[0] : -1,
            target ? Number(target.dataset.col) - done.grab[1] : -1, !!target).catch(() => {});
    };
    document.addEventListener('pointermove', move, {signal, passive: false});
    document.addEventListener('pointerup', end, {signal});
    document.addEventListener('pointercancel', end, {signal});
    // The click the browser sends after a drag would pick the piece again; it is dropped.
    surface.addEventListener('click', event => {
        // Keyboard clicks have no detail count and always go through.
        if (event.detail === 0 || performance.now() >= suppressUntil) return;
        suppressUntil = 0;
        event.stopPropagation();
        event.preventDefault();
    }, {signal, capture: true});

    const visibility = () => receiver.invokeMethodAsync('Visible', !document.hidden).catch(() => {});
    document.addEventListener('visibilitychange', visibility, {signal});
}

function clamp(value, low, high) { return Math.max(low, Math.min(high, value)); }

function ghost(surface, drag) {
    const size = surface.querySelector('.sh-cell')?.getBoundingClientRect().width || 40;
    const element = document.createElement('div');
    element.className = 'sh-ghost';
    element.setAttribute('aria-hidden', 'true');
    const rows = Math.max(...drag.cells.map(([row]) => row)) + 1;
    const columns = Math.max(...drag.cells.map(([, column]) => column)) + 1;
    element.style.gridTemplateRows = `repeat(${rows}, ${size}px)`;
    element.style.gridTemplateColumns = `repeat(${columns}, ${size}px)`;
    element.style.setProperty('--piece', getComputedStyle(drag.source).getPropertyValue('--piece'));
    element.dataset.size = size;
    for (const [row, column] of drag.cells) {
        const square = document.createElement('i');
        square.style.gridRow = row + 1;
        square.style.gridColumn = column + 1;
        element.append(square);
    }
    document.body.append(element);
    return element;
}

function place(element, drag, x, y) {
    const size = Number(element.dataset.size);
    element.style.translate = `${x - (drag.grab[1] + .5) * size}px ${y - (drag.grab[0] + .5) * size}px`;
}

// The tray's squares get the largest size at which every piece shows whole, so the tray never scrolls or cuts a piece off.
// The size only shrinks while playing: placing pieces leaves it alone, so the pieces left never jump in size. A piece coming back,
// a new board or a new window size works it out again from the largest size.
const TRAY_MIN = 10;
function fitTray(surface, signal) {
    let count = -1, width = 0, height = 0, frame = 0;
    const fit = force => {
        const tray = surface.querySelector('.sh-tray');
        const play = surface.querySelector('.sh-play');
        if (!tray || !play) { count = -1; return; }
        const pieces = tray.querySelectorAll('.sh-piece').length;
        const resized = play.clientWidth !== width || play.clientHeight !== height;
        if (!force && !resized && pieces <= count) { count = pieces; return; }
        count = pieces; width = play.clientWidth; height = play.clientHeight;
        tray.style.removeProperty('--sh-tray-cell');
        const largest = Math.floor(parseFloat(getComputedStyle(tray).getPropertyValue('--sh-tray-cell')) || 26);
        for (let size = largest; size > TRAY_MIN && tray.scrollHeight > tray.clientHeight + 1; size--)
            tray.style.setProperty('--sh-tray-cell', (size - 1) + 'px');
    };
    const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => fit(false)); };
    const resize = new ResizeObserver(later);
    const watch = () => { const play = surface.querySelector('.sh-play'); if (play) resize.observe(play); };
    const changes = new MutationObserver(() => { watch(); later(); });
    changes.observe(surface, {childList: true, subtree: true});
    watch();
    fit(true);
    signal.addEventListener('abort', () => { resize.disconnect(); changes.disconnect(); cancelAnimationFrame(frame); });
}

export function unbind(surface) {
    bound.get(surface)?.abort();
    bound.delete(surface);
    document.querySelectorAll('.sh-ghost').forEach(element => element.remove());
}

export function isVisible() { return !document.hidden; }
export function motionAllowed() { return !matchMedia('(prefers-reduced-motion: reduce)').matches && document.body.dataset.effects !== 'off'; }

export function focus(surface, selector) {
    surface.querySelector(selector)?.focus({preventScroll: true});
}

export function focusCell(surface, row, column) {
    surface.querySelector(`.sh-cell[data-row="${row}"][data-col="${column}"]`)?.focus({preventScroll: true});
}

// After a new puzzle starts, focus goes to the tray instead of back to the button that opened the dialog.
export function closeDialog(dialog, surface, selector) {
    if (!dialog?.open) return focus(surface, selector);
    dialog.addEventListener('close', () => focus(surface, selector), {once: true});
    dialog.close();
}

// Shapes screen: theme (shared with Wordle and Sudoku), dragging pieces with mouse or touch, board keys and the play clock.
export {open} from './daily-wordle.js';
export {plop, link, play, tumble} from './game-sounds.js';
import {play, ready} from './game-sounds.js';
import {bindTheme} from './sudoku.js';
export {newBest} from './puzzle-best.js';

const bound = new WeakMap();
const DRAG_START = 6;

export function bind(surface, receiver) {
    unbind(surface);
    const abort = new AbortController();
    bound.set(surface, abort);
    const signal = abort.signal;
    bindTheme(surface, signal);
    // A browser lets a page make sounds only after the first press.
    surface.addEventListener('pointerdown', () => ready('pick', 'back', 'turn', 'flip', 'nofit', 'sweep', 'hint', 'solved'), {signal, once: true});

    // Arrows move the focus on the board here, at once: a round trip to .NET lost presses that came quickly one after another.
    // The other keys go to .NET: R turns, F flips, H gives a hint and Delete takes back, anywhere outside a dialog, and on a solved board the
    // arrows step through the order. While a piece is dragged, R and F turn it in the hand and Escape lets it go.
    surface.addEventListener('keydown', event => {
        if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.target.closest?.('dialog') !== surface.closest('dialog')) return;
        if (drag?.ghost) {
            if (/^[rf]$/i.test(event.key)) { event.preventDefault(); turn(/f/i.test(event.key)); }
            else if (event.key === 'Escape') { event.preventDefault(); letGo(); }
            return;
        }
        const onBoard = !!event.target.closest?.('.sh-cell');
        const solved = 'solved' in surface.dataset;
        const arrow = /^Arrow(Up|Down|Left|Right)$/.test(event.key);
        if (solved ? !/^Arrow(Left|Right)$/.test(event.key) : arrow ? !onBoard : !/^(r|f|h|Delete|Backspace)$/i.test(event.key)) return;
        event.preventDefault();
        if (arrow && !solved) {
            const at = event.target.closest('.sh-cell').dataset, last = [...surface.querySelectorAll('.sh-cell')].at(-1).dataset;
            const step = (from, size, back, on) => (from + (event.key === back ? size - 1 : event.key === on ? 1 : 0)) % size;
            focusCell(surface, step(+at.row, +last.row + 1, 'ArrowUp', 'ArrowDown'), step(+at.col, +last.col + 1, 'ArrowLeft', 'ArrowRight'));
            return;
        }
        // With nothing picked, the keys act on the piece the keyboard is on, or else the one under the mouse.
        const under = event.target.closest?.('.sh-piece:focus-visible') || surface.querySelector(':is(.sh-piece, .sh-cell.sh-filled):hover');
        receiver.invokeMethodAsync('OnKey', event.key, onBoard, under ? Number(under.dataset.piece) : null).catch(() => {});
    }, {signal});

    fitTray(surface, signal);

    let drag = null;
    let suppressUntil = 0;
    const cellAt = (x, y) => {
        const cell = document.elementFromPoint(x, y)?.closest?.('.sh-cell');
        return cell && surface.contains(cell) ? cell : null;
    };
    const clearMarks = () => surface.querySelectorAll('.sh-drop-ok, .sh-drop-bad, .sh-drop-near').forEach(cell => cell.classList.remove('sh-drop-ok', 'sh-drop-bad', 'sh-drop-near'));

    // A piece picked up from the tray or the board: its squares relative to its top-left, the one with a dot, and which square the pointer holds.
    surface.addEventListener('pointerdown', event => {
        if (event.button !== 0 || drag) return;
        const source = event.target.closest?.('.sh-piece, .sh-cell.sh-filled');
        if (!source || !surface.contains(source)) return;
        const piece = Number(source.dataset.piece);
        let cells, grab, dot = null;
        if (source.classList.contains('sh-piece')) {
            cells = source.dataset.cells.split(';').map(pair => pair.split(',').map(Number));
            dot = source.dataset.dot?.split(',').map(Number) ?? null;
            const columns = Math.max(...cells.map(([, column]) => column)) + 1;
            const rows = Math.max(...cells.map(([row]) => row)) + 1;
            const inner = source.querySelector('.sh-shape').getBoundingClientRect();
            grab = [clamp(Math.floor((event.clientY - inner.top) / (inner.height / rows)), 0, rows - 1),
                clamp(Math.floor((event.clientX - inner.left) / (inner.width / columns)), 0, columns - 1)];
        } else {
            const covers = [...surface.querySelectorAll(`.sh-cell[data-piece="${piece}"]`)];
            const own = covers.map(cell => [Number(cell.dataset.row), Number(cell.dataset.col)]);
            const top = Math.min(...own.map(([row]) => row));
            const left = Math.min(...own.map(([, column]) => column));
            cells = own.map(([row, column]) => [row - top, column - left]);
            dot = cells[covers.findIndex(cell => cell.classList.contains('sh-dot'))] ?? null;
            grab = [Number(source.dataset.row) - top, Number(source.dataset.col) - left];
        }
        drag = {piece, cells, dot, grab, source, x: event.clientX, y: event.clientY, id: event.pointerId, ghost: null, turns: ''};
    }, {signal});

    // Turns the dragged piece a quarter clockwise, or flips it left to right, around the square it is held by.
    const turn = flip => {
        const around = ([row, column]) => flip ? [row, -column] : [column, -row];
        const cells = drag.cells.map(around);
        const top = Math.min(...cells.map(([row]) => row));
        const left = Math.min(...cells.map(([, column]) => column));
        const grab = around(drag.grab);
        drag.cells = cells.map(([row, column]) => [row - top, column - left]);
        drag.grab = [grab[0] - top, grab[1] - left];
        if (drag.dot) { const dot = around(drag.dot); drag.dot = [dot[0] - top, dot[1] - left]; }
        drag.turns += flip ? 'F' : 'R';
        play(flip ? 'flip' : 'turn');
        draw(drag.ghost, drag);
        follow();
        if (!motionAllowed()) return;
        const size = Number(drag.ghost.dataset.size);
        drag.ghost.style.transformOrigin = `${(drag.grab[1] + .5) * size}px ${(drag.grab[0] + .5) * size}px`;
        drag.ghost.animate(flip ? {scale: ['-1 1', '1 1']} : {rotate: ['-90deg', '0deg']}, {duration: 150, easing: 'ease-out'});
    };
    // The dragged piece under the pointer, and the squares it would cover.
    const follow = () => {
        place(drag.ghost, drag, drag.x, drag.y);
        clearMarks();
        const target = cellAt(drag.x, drag.y);
        if (!target) return;
        const top = Number(target.dataset.row) - drag.grab[0];
        const left = Number(target.dataset.col) - drag.grab[1];
        const covered = drag.cells.map(([row, column]) => surface.querySelector(`.sh-cell[data-row="${top + row}"][data-col="${left + column}"]`));
        const fits = covered.every(cell => cell && !('wall' in cell.dataset) && (!cell.dataset.piece || Number(cell.dataset.piece) === drag.piece));
        covered.forEach(cell => cell?.classList.add(fits ? 'sh-drop-ok' : 'sh-drop-bad'));
        // A ring lights up while the piece would put its dot next to it.
        if (fits && drag.dot) for (const [row, column] of [[-1, 0], [1, 0], [0, -1], [0, 1]])
            surface.querySelector(`.sh-cell[data-ring][data-row="${top + drag.dot[0] + row}"][data-col="${left + drag.dot[1] + column}"]`)?.classList.add('sh-drop-near');
    };
    // Ends a drag and returns it, or null when the piece never left its place.
    const letGo = () => {
        const done = drag;
        drag = null;
        clearMarks();
        if (!done.ghost) return null;
        done.ghost.remove();
        done.source.classList.remove('sh-lifted');
        surface.style.removeProperty('--sh-dragged');
        suppressUntil = performance.now() + 400;
        return done;
    };

    const move = event => {
        if (!drag || event.pointerId !== drag.id) return;
        if (!drag.ghost) {
            if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < DRAG_START) return;
            drag.ghost = ghost(surface, drag);
            drag.source.classList.add('sh-lifted');
            surface.style.setProperty('--sh-dragged', drag.ghost.style.getPropertyValue('--piece'));
            play('pick');
            receiver.invokeMethodAsync('Lifted').catch(() => {});
        }
        event.preventDefault();
        [drag.x, drag.y] = [event.clientX, event.clientY];
        follow();
    };
    const end = event => {
        if (!drag || event.pointerId !== drag.id) return;
        const done = letGo();
        if (!done || event.type === 'pointercancel') return;
        const target = cellAt(event.clientX, event.clientY);
        const fromBoard = done.source.classList.contains('sh-cell');
        // A tray piece dropped off the board stays in the tray, turned as it was in the hand; a board piece goes back to the tray.
        if (!target && !fromBoard) play('back');
        if (!target && !fromBoard && !done.turns) return;
        // The press focused the tray piece, whose button goes away with the drop. The game takes the focus, so the keys keep acting on
        // the piece under the mouse.
        if (target && document.activeElement === done.source) surface.focus({preventScroll: true});
        receiver.invokeMethodAsync('Drop', done.piece, target ? Number(target.dataset.row) - done.grab[0] : -1,
            target ? Number(target.dataset.col) - done.grab[1] : -1, !!target, done.turns).catch(() => {});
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
    element.style.setProperty('--piece', getComputedStyle(drag.source).getPropertyValue('--piece'));
    element.dataset.size = size;
    draw(element, drag);
    document.body.append(element);
    return element;
}

function draw(element, {cells, dot}) {
    const size = element.dataset.size;
    element.style.gridTemplateRows = `repeat(${Math.max(...cells.map(([row]) => row)) + 1}, ${size}px)`;
    element.style.gridTemplateColumns = `repeat(${Math.max(...cells.map(([, column]) => column)) + 1}, ${size}px)`;
    element.replaceChildren(...cells.map(([row, column]) => {
        const square = document.createElement('i');
        square.classList.toggle('sh-dot', row === dot?.[0] && column === dot[1]);
        square.style.gridRow = row + 1;
        square.style.gridColumn = column + 1;
        return square;
    }));
}

function place(element, drag, x, y) {
    const size = Number(element.dataset.size);
    element.style.translate = `${x - (drag.grab[1] + .5) * size}px ${y - (drag.grab[0] + .5) * size}px`;
}

// The tray's squares get the largest size at which every piece's place shows whole, so the tray never scrolls or cuts a piece off.
// The places stay while playing, so the size is worked out again only for a new board or a new window size.
const TRAY_MIN = 8;
function fitTray(surface, signal) {
    let fitted = '', frame = 0;
    const fit = () => {
        const tray = surface.querySelector('.sh-tray');
        const play = surface.querySelector('.sh-play');
        if (!tray || !play) { fitted = ''; return; }
        const places = [surface.clientWidth, surface.clientHeight, play.clientWidth, play.clientHeight, ...[...tray.children].map(slot => slot.style.getPropertyValue('--n'))].join(' ');
        if (places === fitted) return;
        fitted = places;
        tray.style.removeProperty('--sh-tray-cell');
        const largest = Math.floor(parseFloat(getComputedStyle(tray).getPropertyValue('--sh-tray-cell')) || 26);
        for (let size = largest; size > TRAY_MIN && tray.scrollHeight > tray.clientHeight + 1; size--)
            tray.style.setProperty('--sh-tray-cell', (size - 1) + 'px');
    };
    const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(fit); };
    const resize = new ResizeObserver(later);
    const watch = () => { const play = surface.querySelector('.sh-play'); if (play) resize.observe(play); };
    const changes = new MutationObserver(() => { watch(); later(); });
    changes.observe(surface, {childList: true, subtree: true});
    resize.observe(surface);
    watch();
    fit();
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

// Whether focus is on the board, the pieces or the buttons below them, which change with the board.
export function onBoard(surface) {
    return !!document.activeElement?.closest('.sh-play, .sh-pad, .sh-steps') && surface.contains(document.activeElement);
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

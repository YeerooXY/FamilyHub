// Topple screen: tips the block with arrow keys, swipes and the arrow buttons, shows every move, and plays back solutions.
// .NET holds the game. Every move is asked for in turn and shown before the next one, so quick presses all count.
export {open} from './daily-wordle.js';
export {closeDialog, focus, isVisible} from './shapes.js';
import {motionAllowed} from './shapes.js';
import {bindTheme} from './sudoku.js';
import {UP, RIGHT, DOWN, LEFT, UPRIGHT, ACROSS, ALONG, paint} from './topple-draw.js';

const KEYS = {ArrowUp: UP, ArrowRight: RIGHT, ArrowDown: DOWN, ArrowLeft: LEFT};
const SWIPE = 24;
const screens = new WeakMap();

export function bind(surface, receiver) {
    unbind(surface);
    const abort = new AbortController(), signal = abort.signal;
    const screen = {surface, board: surface.querySelector('.tp-board'), abort, queue: [], run: 0, floor: null, pose: null, effects: {}};
    screen.canvas = screen.board.querySelector('canvas');
    screens.set(surface, screen);
    bindTheme(surface, signal);

    const pump = async () => {
        if (screen.pumping) return;
        screen.pumping = true;
        try {
            while (screen.queue.length && !signal.aborted) {
                const run = screen.run, reply = await receiver.invokeMethodAsync('Move', screen.queue.shift());
                if (!reply || run !== screen.run) continue;
                await tip(screen, reply.step, run, screen.queue.length > 1 ? 90 : 170);
                if (!reply.solved || run !== screen.run) continue;
                screen.queue.length = 0;
                await sink(screen, run);
                if (run === screen.run) await receiver.invokeMethodAsync('Landed');
            }
        } catch { screen.queue.length = 0; }
        finally { screen.pumping = false; }
    };
    const press = move => {
        if ('solved' in surface.dataset || screen.queue.length > 8) return;
        screen.queue.push(move);
        pump();
    };

    surface.addEventListener('keydown', event => {
        if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || !(event.key in KEYS) || event.target.closest?.('dialog')) return;
        event.preventDefault();
        press(KEYS[event.key]);
    }, {signal});
    surface.addEventListener('click', event => {
        const key = event.target.closest?.('.tp-key');
        if (key) press(Number(key.dataset.move));
    }, {signal});

    // One swipe is one move (owner, 24 Dec 2026): the block tips as soon as the swipe is long enough and its direction is clear,
    // and nothing more happens until the finger comes up. Another finger on the board is left alone.
    let from = null;
    screen.board.addEventListener('pointerdown', event => {
        if (event.button !== 0 || !event.isPrimary) return;
        from = {x: event.clientX, y: event.clientY, id: event.pointerId};
        try { screen.board.setPointerCapture(event.pointerId); } catch { /* the pointer is already up */ }
    }, {signal});
    screen.board.addEventListener('pointermove', event => {
        if (!from || event.pointerId !== from.id) return;
        const x = event.clientX - from.x, y = event.clientY - from.y, along = Math.max(Math.abs(x), Math.abs(y)), aside = Math.min(Math.abs(x), Math.abs(y));
        if (along < SWIPE || aside > along * .7 && along < SWIPE * 2) return;
        from = null;
        press(Math.abs(x) > Math.abs(y) ? x > 0 ? RIGHT : LEFT : y > 0 ? DOWN : UP);
    }, {signal});
    for (const type of ['pointerup', 'pointercancel']) screen.board.addEventListener(type, event => { if (event.pointerId === from?.id) from = null; }, {signal});

    const sizes = new ResizeObserver(() => paint(screen));
    sizes.observe(screen.board);
    const theme = new MutationObserver(() => { screen.colours = null; paint(screen); });
    theme.observe(surface, {attributes: true, attributeFilter: ['data-theme']});
    signal.addEventListener('abort', () => { sizes.disconnect(); theme.disconnect(); screen.run++; });
    document.addEventListener('visibilitychange', () => receiver.invokeMethodAsync('Visible', !document.hidden).catch(() => {}), {signal});
}

export function unbind(surface) {
    screens.get(surface)?.abort.abort();
    screens.delete(surface);
}

// Whether the keyboard is on the board or on the buttons under it, which change with the board.
export function onControls(surface) {
    return !!document.activeElement?.closest('.tp-play') && surface.contains(document.activeElement);
}

// A new board: the tiles rise into place from the far end, and the block drops onto its tile. The same board again: only the block drops.
export function show(surface, floor, at) {
    const screen = screens.get(surface);
    if (!screen) return;
    const fresh = screen.floor?.join() !== floor.join(), run = ++screen.run;
    screen.queue.length = 0;
    screen.floor = floor;
    screen.effects = {};
    rest(screen, at);
    const sunk = floor[at.row][at.column] === 'X' && at.lie === UPRIGHT;
    if (sunk) screen.effects.sunk = 2;
    animate(screen, run, fresh ? 620 : 220, t => {
        screen.effects.rise = fresh ? t : 1;
        screen.effects.drop = sunk ? 0 : fresh ? Math.max(0, 1 - Math.max(0, t - .55) / .45) ** 2 * 5 : (1 - t) ** 2 * 1.5;
    });
}

// Plays a whole solution from the first tile.
export function watch(surface, start, steps) {
    const screen = screens.get(surface);
    if (screen) play(screen, ++screen.run, start, steps);
}

async function play(screen, run, start, steps) {
    screen.queue.length = 0;
    screen.effects = {};
    rest(screen, start);
    paint(screen);
    const pace = Math.max(110, Math.min(240, 6000 / steps.length));
    await wait(350);
    for (const step of steps) {
        if (run !== screen.run) return;
        await tip(screen, step, run, pace);
        await wait(motionAllowed() ? 40 : pace + 120);
    }
    await sink(screen, run);
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Where the block rests. The board element carries it for tests.
function rest(screen, at) {
    screen.pose = {at, turn: 0};
    screen.effects.span = at.bridge ? 1 : 0;
    screen.board.dataset.at = [at.row, at.column, at.lie].join(',');
}

// The tile a tip leaves the block on. A step that ends somewhere else went on by lift.
const landed = ({row, column, lie}, move) => ({
    row: row + (move === UP ? lie === UPRIGHT ? -2 : -1 : move === DOWN ? lie === ALONG ? 2 : 1 : 0),
    column: column + (move === LEFT ? lie === UPRIGHT ? -2 : -1 : move === RIGHT ? lie === ACROSS ? 2 : 1 : 0)
});

async function tip(screen, step, run, ms) {
    const from = screen.pose.at, {move} = step;
    await animate(screen, run, ms, t => { screen.pose = {at: from, move, turn: t * (2 - t) * Math.PI / 2}; });
    if (run !== screen.run) return;
    if (step.fell) {
        await animate(screen, run, 380, t => { screen.effects.fall = t * t * 7; screen.effects.fade = 1 - t; });
        if (run !== screen.run) return;
        screen.effects.fall = 0;
        screen.effects.fade = 1;
        rest(screen, step);
        await animate(screen, run, 200, t => { screen.effects.drop = (1 - t) ** 2 * 1.2; });
        return;
    }
    const lift = landed(from, move);
    if (lift.row !== step.row || lift.column !== step.column) {
        // The block goes down into the lift it stands on and comes up out of the other one.
        rest(screen, {...step, ...lift});
        await animate(screen, run, ms + 60, t => { screen.effects.sunk = t * 2; });
        if (run !== screen.run) return;
        rest(screen, step);
        await animate(screen, run, ms + 60, t => { screen.effects.sunk = (1 - t) * (1 - t) * 2; });
        if (run !== screen.run) return;
    }
    rest(screen, step);
    if (from.bridge !== step.bridge) await animate(screen, run, 260, t => { screen.effects.span = step.bridge ? t : 1 - t; });
    else paint(screen);
}

// Solved: the block sinks into the hole and a wave runs out over the floor.
async function sink(screen, run) {
    await animate(screen, run, 420, t => { screen.effects.sunk = t * t * 2; });
    await animate(screen, run, 700, t => { screen.effects.wave = t < 1 ? t : 0; });
}

// Runs a change over time and draws each frame; without motion, or in the background, it goes straight to the end.
function animate(screen, run, ms, change) {
    return new Promise(resolve => {
        if (run !== screen.run) return resolve();
        const end = () => { change(1); paint(screen); resolve(); };
        if (!motionAllowed() || document.hidden) return end();
        let began = 0;
        const frame = now => {
            if (run !== screen.run) return resolve();
            began ||= now;
            const t = (now - began) / ms;
            if (t >= 1) return end();
            change(t);
            paint(screen);
            requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
    });
}

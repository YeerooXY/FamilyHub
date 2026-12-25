// Topple screen: tips the block with arrow keys, swipes and the arrow buttons, shows every move, and plays back solutions.
// .NET holds the game. Every move is asked for in turn and shown before the next one, so quick presses all count.
export {open} from './daily-wordle.js';
export {closeDialog, focus, isVisible} from './shapes.js';
import {motionAllowed} from './shapes.js';
import {bindTheme} from './sudoku.js';
import {UP, RIGHT, DOWN, LEFT, UPRIGHT, ACROSS, ALONG, SOCKET, colours, holeAt, paint} from './topple-draw.js';
import {confetti} from './topple-confetti.js';

const KEYS = {ArrowUp: UP, ArrowRight: RIGHT, ArrowDown: DOWN, ArrowLeft: LEFT};
const SWIPE = 24;
const screens = new WeakMap();

export function bind(surface, receiver) {
    unbind(surface);
    const abort = new AbortController(), signal = abort.signal;
    const screen = {surface, board: surface.querySelector('.tp-board'), abort, queue: [], run: 0, floor: null, pose: null, effects: {}, tweens: new Set()};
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
                const landed = async () => { if (run === screen.run) await receiver.invokeMethodAsync('Landed'); };
                if (reply.way) await celebrate(screen, run, reply.way, landed);
                else { await finish(screen, run); await landed(); }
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
    signal.addEventListener('abort', () => { sizes.disconnect(); theme.disconnect(); stop(screen); });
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

// Ends whatever still moves on the board, the paper too.
function stop(screen) {
    screen.party?.clear();
    screen.party = null;
    screen.queue.length = 0;
    return ++screen.run;
}

// A new board: the tiles rise into place from the far end, and the block drops onto its tile. The same board again: only the block
// drops. A board solved in the fewest moves comes with its way there, which lies in gold.
export function show(surface, floor, at, way) {
    const screen = screens.get(surface);
    if (!screen) return;
    const fresh = screen.floor?.join() !== floor.join(), run = stop(screen);
    screen.floor = floor;
    screen.effects = {};
    rest(screen, at);
    const sunk = floor[at.row][at.column] === 'X' && at.lie === UPRIGHT;
    if (way) gild(screen, way);
    else if (sunk) screen.effects.sunk = 3;
    animate(screen, run, fresh ? 620 : 220, t => {
        screen.effects.rise = fresh ? t : 1;
        screen.effects.drop = sunk ? 0 : fresh ? Math.max(0, 1 - Math.max(0, t - .55) / .45) ** 2 * 5 : (1 - t) ** 2 * 1.5;
    });
}

// Plays a whole solution from the first tile; one in the fewest moves ends in gold.
export function watch(surface, start, steps, fewest) {
    const screen = screens.get(surface);
    if (screen) play(screen, stop(screen), start, steps, fewest);
}

async function play(screen, run, start, steps, fewest) {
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
    if (!fewest) return finish(screen, run);
    await sink(screen, run);
    await light(screen, run, [start, ...steps]);
    if (run === screen.run) await leap(screen, run);
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Where the block rests. The board element carries it for tests.
function rest(screen, at) {
    screen.pose = {at, turn: 0};
    screen.effects.span = at.bridge ? 1 : 0;
    screen.board.dataset.at = [at.row, at.column, at.lie].join(',');
}

// The tiles under a block.
const under = ({row, column, lie}) => [[row, column], ...lie === ACROSS ? [[row, column + 1]] : lie === ALONG ? [[row + 1, column]] : []];

// The block has come down: its tiles light up, and dust drifts out from under the edge that hit the floor.
// The next move goes on meanwhile.
function thud(screen, at, move, run, weight = 1) {
    if (!motionAllowed()) return;
    const mark = {tiles: under(at), glow: 0}, wide = at.lie === ACROSS ? 2 : 1, tall = at.lie === ALONG ? 2 : 1, dust = [];
    for (let puff = 0; puff < 8; puff++) {
        const along = (puff % 4 + .5 + Math.random() * .4 - .2) / 4, out = (.22 + Math.random() * .3) * (puff > 3 ? -.35 : 1), aside = (along - .5) * .5;
        const [x, y, dx, dy] = move === RIGHT ? [at.column + wide, at.row + along * tall, out, aside] : move === LEFT ? [at.column, at.row + along * tall, -out, aside]
            : move === DOWN ? [at.column + along * wide, at.row + tall, aside, out] : [at.column + along * wide, at.row, aside, -out];
        dust.push({x, y, dx: dx * weight, dy: dy * weight, size: (.16 + Math.random() * .12) * weight, age: 0});
    }
    Object.assign(screen.effects, {thud: mark, dust});
    animate(screen, run, 420, t => {
        mark.glow = (1 - t) ** 2 * .3 * weight;
        for (const puff of dust) puff.age = t;
        if (t < 1) return;
        if (screen.effects.thud === mark) screen.effects.thud = null;
        if (screen.effects.dust === dust) screen.effects.dust = null;
    });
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
        // It keeps turning on its way down, behind the tiles nearer to you.
        screen.effects.edge = from.row + (from.lie === ALONG ? 1 : 0) + (move === DOWN ? 1 : 0) - .5;
        await animate(screen, run, 460, t => { screen.effects.fall = t * t * 7; screen.effects.fade = 1 - t * t; screen.pose = {at: from, move, turn: (1 + t * .9) * Math.PI / 2}; });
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
    thud(screen, step, move, run);
    if (from.bridge !== step.bridge) await animate(screen, run, 260, t => { screen.effects.span = step.bridge ? t : 1 - t; });
    else paint(screen);
}

// The block sinks into the hole, which lights up.
const sink = (screen, run) => animate(screen, run, 440, t => { screen.effects.sunk = t * t * 3; screen.effects.charge = t * .6; });

// Solved: a ring of light and a wave run out over the floor.
async function finish(screen, run) {
    await sink(screen, run);
    await animate(screen, run, 700, t => { screen.effects.wave = screen.effects.ring = t < 1 ? t : 0; screen.effects.charge = (1 - t) * .6; });
}

// The way to the hole in gold, and the gold block standing in it.
function gild(screen, way) {
    const trail = new Map(), columns = screen.floor[0].length;
    way.forEach((at, step) => under(at).forEach(([row, column]) => { const tile = row * columns + column; if (!trail.has(tile)) trail.set(tile, step); }));
    Object.assign(screen.effects, {trail, steps: way.length, lit: 1, gild: 1, sunk: SOCKET});
}

// The way from the first tile to the hole turns to gold, tile after tile.
async function light(screen, run, way) {
    if (run !== screen.run) return;
    gild(screen, way);
    Object.assign(screen.effects, {lit: 0, gild: 0, sunk: 3});
    await animate(screen, run, Math.max(560, Math.min(980, way.length * 46)), t => { screen.effects.lit = t; screen.effects.charge = .6 + t * .4; });
}

// The block shoots out of the hole in gold, turns over once, comes down into the hole and stays there.
async function leap(screen, run) {
    const {effects} = screen, {leap: top} = holeAt(screen), sway = t => t * t * (3 - 2 * t);
    effects.gild = 1;
    animate(screen, run, 900, t => { effects.wave = effects.ring = t < 1 ? t : 0; });
    animate(screen, run, 1500, t => { effects.beam = (1 - t) ** 1.5; effects.charge = 1 - t; });
    await animate(screen, run, 1050, t => {
        const up = t / .5, down = (t - .5) / .5, turned = sway(Math.min(1, Math.max(0, (t - .17) / .62)));
        const z = t < .5 ? -2.9 + (top + 2.9) * (1 - (1 - up) ** 2.4) : top - (top + SOCKET) * down ** 2.2;
        Object.assign(effects, t < 1 ? {sunk: 0, leap: {z, flip: turned * Math.PI * 2, twist: turned * Math.PI}} : {sunk: SOCKET, leap: null});
    });
    if (run !== screen.run) return;
    thud(screen, screen.pose.at, DOWN, run, 1.5);
    animate(screen, run, 320, t => { effects.shake = Math.sin(t * Math.PI * 3) * (1 - t) ** 2 * .07; });
    animate(screen, run, 760, t => { effects.wave = effects.ring = t < 1 ? t * .8 + .02 : 0; });
    animate(screen, run, 950, t => { effects.gleam = t < 1 ? t : 0; });
}

// Solved in the fewest moves: the way lights up, and the block leaps out of the hole in a shower of paper. The result shows as it leaps.
async function celebrate(screen, run, way, landed) {
    await sink(screen, run);
    await light(screen, run, way);
    if (run !== screen.run) return;
    const shown = landed(), paper = screen.surface.querySelector('.tp-confetti'), leapt = leap(screen, run);
    if (motionAllowed() && !document.hidden) {
        const {gold, block, bridge} = colours(screen), white = [255, 255, 255], from = screen.board.getBoundingClientRect(), over = paper.getBoundingClientRect(), {spot: [x, y]} = holeAt(screen);
        const party = screen.party = confetti(paper), place = {x: from.left - over.left + x, y: from.top - over.top + y}, power = Math.min(1500, Math.max(640, over.height * 1.6)), count = over.width > 700 ? 140 : 90;
        party.toss({...place, count, power, spread: 1.5, colours: [gold, gold, gold, white, block, bridge]});
        leapt.then(() => { if (screen.party === party && run === screen.run) party.toss({...place, count: count * .6, power: power * .62, spread: 2.7, colours: [gold, gold, white]}); });
    }
    await shown;
}

// Runs a change over time. Everything that moves at once shares one frame and one drawing; without motion, or in the background, it
// goes straight to the end.
function animate(screen, run, ms, change) {
    return new Promise(resolve => {
        if (run !== screen.run) return resolve();
        if (!motionAllowed() || document.hidden) { change(1); paint(screen); return resolve(); }
        screen.tweens.add({run, ms, change, resolve, began: 0});
        screen.frame ||= requestAnimationFrame(now => advance(screen, now));
    });
}

function advance(screen, now) {
    screen.frame = 0;
    for (const tween of [...screen.tweens]) {
        if (tween.run === screen.run) {
            tween.began ||= now;
            const t = Math.min(1, (now - tween.began) / tween.ms);
            tween.change(t);
            if (t < 1) continue;
        }
        screen.tweens.delete(tween);
        tween.resolve();
    }
    paint(screen);
    if (screen.tweens.size) screen.frame ||= requestAnimationFrame(now => advance(screen, now));
}

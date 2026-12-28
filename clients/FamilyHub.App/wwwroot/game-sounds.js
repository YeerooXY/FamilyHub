// Small game sounds made on the device (owner, 21 Dec 2026: cute sounds when a piece goes down and when a board is done).
// Shapes' "plop" and its ring notes are synthesized. The stone, wood and pencil sounds are recordings in sounds/ (made with Codex's sound model,
// 26 Dec 2026). All of them are quiet enough to sit under music. Every action in every game has one (owner, 27 Dec 2026).
let context;

// Off in the settings of this device: no game makes a sound.
const KEY = 'familyhub:game-sounds';
const VOLUME = 'familyhub:game-volume', USUAL = 70;
let output;

/** How loud the games are on this device, 0 to 100. 70 is how the sounds were made; 0 is silent. */
export function volume() {
    try {
        const kept = localStorage.getItem(VOLUME);
        return kept === null ? (localStorage.getItem(KEY) === 'off' ? 0 : USUAL) : Math.min(100, Math.max(0, Number(kept) || 0));
    } catch { return USUAL; }
}
export const enabled = () => volume() > 0;
const level = () => (volume() / USUAL) ** 1.5;

/** Sets the volume while the slider moves; once it is let go (`done`) one sound shows how loud that is. */
export function setVolume(value, done) {
    try { localStorage.setItem(VOLUME, String(value)); localStorage.removeItem(KEY); } catch { }
    if (output) output.gain.value = level();
    if (done && value > 0 && audio()) load(RECORDED.line2[0]).then(() => play('line2'));
}

function audio() {
    if (!enabled()) return null;
    try {
        context ??= new (window.AudioContext || window.webkitAudioContext)();
        if (!output) { output = context.createGain(); output.gain.value = level(); output.connect(context.destination); }
        if (context.state === 'suspended') context.resume();
        return context;
    } catch { return null; }
}

// One soft tone: a sine that slides from one pitch to another and fades out.
function tone(at, from, to, length, volume) {
    const ctx = audio();
    note();
    if (!ctx) return;
    const start = ctx.currentTime + at;
    const oscillator = ctx.createOscillator(), gain = ctx.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, start + length * .8);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
    oscillator.connect(gain).connect(output);
    oscillator.start(start);
    oscillator.stop(start + length + 0.02);
}

// What the games ask for: the recording and how loud it plays.
const RECORDED = {
    tip: ['stone-tip', .5], stand: ['stone-stand', .4], crack: ['stone-crack', .5], fall: ['stone-fall', .35], bridge: ['bridge', .55], lift: ['lift', .4], hole: ['hole', .5], slam: ['slam', .85], slamsoft: ['slam', .5],
    wood: ['wood-place', .8], pick: ['wood-pick', .5], back: ['wood-back', .6], flip: ['wood-flip', .5], sweep: ['wood-sweep', .6], nofit: ['wood-nofit', .5], hint: ['hint', .5], turn: ['wood-turn', .5], ring: ['ring', .35], write: ['pencil-write', .55], note: ['pencil-note', .55], erase: ['eraser', .45],
    type: ['word-type', .22], delete: ['word-delete', .13], notword: ['not-word', .4], tile: ['tile', .4], lost: ['lost', .45], wheel: ['wheel', .22], land: ['word-land', .31], brilliant: ['word-badge', .33], legendary: ['word-badge-top', .31], newword: ['word-new-word', .27], rareword: ['word-rare-word', .33],
    win1: ['word-win-1', .42], win2: ['word-win-2', .47], win3: ['word-win-3', .62], win4: ['word-win-4', .76], win5: ['word-win-5', .87], lastguess: ['word-last', .43], wordlost: ['word-lost', .36],
    // One for each badge of a guess; brilliant and legendary stand above.
    'badge-good': ['badge-good', .3], 'badge-excellent': ['badge-excellent', .27], 'badge-best': ['badge-best', .33], 'badge-great': ['badge-great', .36], 'badge-book': ['badge-book', .27], 'badge-opener': ['badge-opener', .26], 'badge-inaccuracy': ['badge-inaccuracy', .17], 'badge-mistake': ['badge-mistake', .17], 'badge-blunder': ['badge-blunder', .28], 'badge-miss': ['badge-miss', .18], 'badge-unlucky': ['badge-unlucky', .16], 'badge-dice': ['badge-dice', .4], 'badge-donut': ['badge-donut', .27], 'badge-zebra': ['badge-zebra', .5], 'badge-ebony': ['badge-ebony', .32], 'badge-bangi': ['badge-bangi', .18],
    cardpick: ['card-pick', .5], carddrop: ['card-drop', .5], cardsweep: ['card-sweep', .45], cardshuffle: ['card-shuffle', 1], group: ['group', .5], almost: ['almost', .4],
    notes: ['notes-switch', .4], flag: ['flag', .5], goback: ['go-back', .9], undo: ['undo', .35], wipe: ['wipe', .45], line1: ['line-1', .45], line2: ['line-2', .71], line3: ['line-3', .84],
    sudokueasy: ['sudoku-easy', .76], sudokumedium: ['sudoku-medium', .83], sudokuhard: ['sudoku-hard', .94], sudokubest: ['sudoku-best', .93], nine: ['nine', .4],
    gold: ['gold', .4], show: ['show', .4], next: ['next', .7], learned: ['learned', .5], missing: ['missing', .4], takeoff: ['take-off', .5],
    tap: ['tap', .13], open: ['open', .2], close: ['close', .2], newboard: ['new-game', .42], sent: ['sent', .8], received: ['received', .5],
    right: ['right', 1], wrong: ['wrong', .35], solved: ['solved', .55], best: ['best', .55]
};
const loaded = new Map();
const load = file => {
    if (!loaded.has(file)) loaded.set(file, fetch(`./sounds/${file}.wav`).then(answer => answer.arrayBuffer()).then(data => audio().decodeAudioData(data)).catch(() => { loaded.delete(file); return null; }));
    return loaded.get(file);
};

/** Fetches a screen's sounds, so the first one is not late. */
export function ready(...names) { if (audio()) for (const name of names) load(RECORDED[name][0]); }

// Melodies keep their pitch.
const TUNES = new Set(['right', 'solved', 'best', 'ring', 'hint', 'lost', 'land', 'brilliant', 'legendary', 'newword', 'rareword', 'win1', 'win2', 'win3', 'win4', 'win5', 'lastguess', 'wordlost', 'group', 'almost', 'line1', 'line2', 'line3', 'sudokueasy', 'sudokumedium', 'sudokuhard', 'sudokubest', 'nine', 'gold', 'show', 'learned', 'missing', 'received', 'newboard']);
const timers = new Set();

/** Forgets the sounds that were still to come: the screen they belong to has closed. */
export function hush() { for (const timer of timers) clearTimeout(timer); timers.clear(); }
export function later(action, ms) {
    const timer = setTimeout(() => { timers.delete(timer); action(); }, ms);
    timers.add(timer);
}

/** Plays a recording, each time at a slightly different pitch, so many in a row do not sound like a machine. */
export async function play(name, after = 0, pitch = 0) {
    if (after > 0) return later(() => play(name, 0, pitch), after);
    if (document.hidden) return;
    note();
    const [file, volume] = RECORDED[name], ctx = audio(), asked = performance.now();
    const sound = ctx && await load(file);
    // One that took long to load would come after what it belongs to.
    if (!sound || performance.now() - asked > 250) return;
    const source = ctx.createBufferSource(), gain = ctx.createGain();
    source.buffer = sound;
    source.playbackRate.value = pitch || (TUNES.has(name) || name.startsWith('badge-') ? 1 : .96 + Math.random() * .08);
    gain.gain.value = volume;
    source.connect(gain).connect(output);
    source.start();
}

/** The board cleared: pieces knock into the tray one after another, at most six of them. */
export function tumble(count) { for (let at = 0; at < Math.min(count, 6); at++) setTimeout(() => play('back'), at * 95 + Math.random() * 30); }

/** A piece set down: a short bubbly drop in pitch, a little higher with each piece so a board fills up in a tune. */
export function plop(step = 0) {
    const lift = Math.pow(2, (Math.min(step, 12) % 13) / 24);
    tone(0, 620 * lift, 240 * lift, 0.13, 0.16);
    tone(0.02, 1240 * lift, 900 * lift, 0.06, 0.03);
}

/** A block growing in a ring: the plop with two quick notes on top, going up. */
export function link(step = 0) {
    plop(step);
    tone(0.09, 659.25, 661, 0.16, 0.09);
    tone(0.17, 987.77, 990, 0.26, 0.09);
}

// A button without a sound of its own ticks softly, and a window that closes slides shut. Both wait a moment and stay out when
// something else was heard, so one press never makes two sounds.
let heard = 0, waiting = 0;
function note() { heard = performance.now(); }
export function quiet(name) {
    clearTimeout(waiting);
    const asked = performance.now();
    waiting = setTimeout(() => { if (heard < asked - 150) play(name); }, 90);
}

const GAMES = '.games-apps, .daily-wordle, .sudoku';
const pressed = event => {
    const button = event.target.closest?.('button, summary');
    // The arrows of Topple are heard when the block lands.
    return button?.closest(GAMES) && !button.disabled && button.ariaDisabled !== 'true' && !button.closest('.tp-pad') ? button : null;
};
document.addEventListener('pointerdown', event => { if (event.target.closest?.(GAMES)) ready(...Object.keys(RECORDED)); }, {capture: true, passive: true});
document.addEventListener('click', event => { if (pressed(event)) quiet('tap'); }, {capture: true});
globalThis.gameSounds = {play};

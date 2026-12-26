// Small game sounds made on the device (owner, 21 Dec 2026: cute sounds when a piece goes down and when a board is done).
// Shapes' "plop" and its ring notes are synthesized. The stone, wood and pencil sounds are recordings in sounds/ (made with Codex's sound model,
// 26 Dec 2026). All of them are quiet enough to sit under music.
let context;

// Off in the settings of this device: no game makes a sound.
const KEY = 'familyhub:game-sounds';
export function enabled() { try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; } }
export function enable(on) {
    try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { }
    if (on) load(RECORDED.right[0]).then(() => play('right'));
}

function audio() {
    if (!enabled()) return null;
    try {
        context ??= new (window.AudioContext || window.webkitAudioContext)();
        if (context.state === 'suspended') context.resume();
        return context;
    } catch { return null; }
}

// One soft tone: a sine that slides from one pitch to another and fades out.
function tone(at, from, to, length, volume) {
    const ctx = audio();
    if (!ctx) return;
    const start = ctx.currentTime + at;
    const oscillator = ctx.createOscillator(), gain = ctx.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, start + length * .8);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
    oscillator.connect(gain).connect(ctx.destination);
    oscillator.start(start);
    oscillator.stop(start + length + 0.02);
}

// What the games ask for: the recording and how loud it plays.
const RECORDED = {
    tip: ['stone-tip', .5], stand: ['stone-stand', .4], crack: ['stone-crack', .5], fall: ['stone-fall', .35], bridge: ['bridge', .55], lift: ['lift', .4], hole: ['hole', .5],
    wood: ['wood-place', .8], pick: ['wood-pick', .5], back: ['wood-back', .6], flip: ['wood-flip', .5], sweep: ['wood-sweep', .6], nofit: ['wood-nofit', .5], hint: ['hint', .5], turn: ['wood-turn', .5], ring: ['ring', .35], write: ['pencil-write', .55], note: ['pencil-note', .55], erase: ['eraser', .45],
    right: ['right', 1], wrong: ['wrong', .35], solved: ['solved', .55], best: ['best', .55]
};
const loaded = new Map();
const load = file => {
    if (!loaded.has(file)) loaded.set(file, fetch(`./sounds/${file}.wav`).then(answer => answer.arrayBuffer()).then(data => audio().decodeAudioData(data)).catch(() => { loaded.delete(file); return null; }));
    return loaded.get(file);
};

/** Fetches a screen's sounds, so the first one is not late. */
export function ready(...names) { if (audio()) for (const name of names) load(RECORDED[name][0]); }

/** Plays a recording, each time at a slightly different pitch, so many in a row do not sound like a machine. */
export async function play(name) {
    const [file, volume] = RECORDED[name], ctx = audio(), asked = performance.now();
    const sound = ctx && await load(file);
    // One that took long to load would come after what it belongs to.
    if (!sound || performance.now() - asked > 250) return;
    const source = ctx.createBufferSource(), gain = ctx.createGain();
    source.buffer = sound;
    source.playbackRate.value = ['right', 'solved', 'best', 'ring', 'hint'].includes(name) ? 1 : .96 + Math.random() * .08;
    gain.gain.value = volume;
    source.connect(gain).connect(ctx.destination);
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

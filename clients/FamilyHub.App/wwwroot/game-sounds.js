// Small game sounds made on the device (owner, 21 Dec 2026: cute sounds when a piece goes down and when a board is done).
// No sound files: a short synthesized "plop" and a little rising chime, quiet enough to sit under music.
let context;

function audio() {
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

/** A board done: four rising notes and a soft sparkle on top. */
export function cheer() {
    [523.25, 659.25, 783.99, 1046.5].forEach((note, at) => tone(at * 0.09, note, note * 1.002, 0.32, 0.12));
    tone(0.38, 2093, 2093, 0.5, 0.03);
}

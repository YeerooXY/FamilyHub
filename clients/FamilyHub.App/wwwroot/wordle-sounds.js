// What a guess sounds like: every tile clicks as it turns, brighter the closer the letter is, then the end of the game.
import {later, play} from './game-sounds.js';

const PITCH = {absent: .86, present: 1.06, correct: 1.3};
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.dataset.effects === 'off';

export function reveal(surface, marks, status) {
    // The tiles turn 300 ms apart and show their colour halfway; without motion they show at once.
    const [first, step, end] = still() ? [0, 70, 450] : [150, 300, 1700];
    marks.forEach((mark, column) => play('tile', first + column * step + 1, PITCH[mark] ?? 1));
    if (status === 'playing') return;
    play(status === 'won' ? 'solved' : 'lost', end);
    // The badges of the guesses come one row after another; the best ones ring.
    later(() => surface.querySelectorAll('.dw-row').forEach((row, index) => {
        if (row.querySelector('.dw-grade-icon.brilliant, .dw-grade-icon.legendary')) play('brilliant', index * 520 + 1);
    }), 2800);
}

/** The reel after a lost word: a tick for every word that passes, and a bell when it stops. */
export function wheel(dialog) {
    const strip = dialog?.querySelector('.dw-reel-strip'), spin = strip?.getAnimations()[0];
    if (!spin) return play('land', 200);
    let word = null, ticked = 0;
    const height = strip.firstElementChild.offsetHeight;
    const watch = () => {
        if (!strip.isConnected || !dialog.open) return;
        if (spin.playState === 'finished') return play('land');
        const now = performance.now(), at = Math.round(parseFloat(getComputedStyle(strip).translate.split(' ')[1] ?? 0) / height);
        if (at !== word && now - ticked > 60) { if (word !== null) play('wheel'); word = at; ticked = now; }
        requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
}

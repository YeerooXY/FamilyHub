// What a guess sounds like: every tile clicks as it turns, brighter the closer the letter is, then the end of the game.
import {later, play} from './game-sounds.js';

const PITCH = {absent: .86, present: 1.06, correct: 1.3};
const GRADES = ['legendary', 'brilliant', 'great', 'best', 'excellent', 'good', 'book', 'opener', 'inaccuracy', 'mistake', 'blunder', 'miss', 'unlucky', 'dice', 'donut', 'zebra', 'ebony', 'bangi'];
const sound = grade => grade === 'legendary' || grade === 'brilliant' ? grade : 'badge-' + grade;
let turned = 0;
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.dataset.effects === 'off';

// `ending` names the sound of a finished game: win1 to win5 by luck, lastguess or wordlost. Empty while the game goes on.
export function reveal(surface, marks, ending) {
    // The tiles turn 300 ms apart and show their colour halfway; without motion they show at once.
    const [first, step, end] = still() ? [0, 70, 450] : [150, 300, 1700];
    turned = performance.now() + end;
    // Each right letter is a little higher than the one before it.
    let right = 0;
    marks.forEach((mark, column) => play('tile', first + column * step + 1, (PITCH[mark] ?? 1) * (mark === 'correct' ? 1.06 ** right++ : 1)));
    if (!ending) return;
    play(ending, end);
    // The badges of the guesses come one row after another, each with its sound. A big win is still
    // sounding when its own badge comes, so that one stays quiet; after a loss the reel takes over, so only the best ones ring.
    const big = /^win[3-5]$/.test(ending), heard = ending === 'wordlost' ? GRADES.slice(0, 2) : GRADES;
    later(() => surface.querySelectorAll('.dw-row:has(.dw-row-grade)').forEach((row, index, rows) => {
        if (big && index === rows.length - 1) return;
        const name = heard.find(grade => row.querySelector('.dw-grade-icon.' + grade));
        if (name) play(sound(name), index * 520 + 1);
    }), 2800);
}

/** How good the guess was, once its last tile has turned (owner, 28 Dec 2026). */
export function grade(kind) { if (GRADES.includes(kind)) play(sound(kind), Math.max(1, turned - performance.now())); }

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

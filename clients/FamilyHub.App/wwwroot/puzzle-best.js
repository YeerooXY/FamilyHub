// A new best time in Sudoku or Shapes (owner, 28 Dec 2026): the time runs down from the old best to the new one, and paper flies from
// the board (`source`) and then from the time. Without motion the finished screen simply stands there.
import {confetti} from './topple-confetti.js';

export async function newBest(surface, source, from, to) {
    const {motionAllowed} = await import('./shapes.js');
    if (!motionAllowed() || document.hidden) return;
    const paper = surface.querySelector('.sd-confetti'), time = surface.querySelector('.sd-result-time'), text = time?.firstChild;
    if (!paper || !text) return;
    const shown = text.data, party = confetti(paper), over = paper.getBoundingClientRect(), gold = [255, 211, 107], deep = [214, 160, 48], white = [255, 255, 255];
    const count = over.width > 700 ? 130 : 85, power = Math.min(1400, Math.max(620, over.height * 1.4));
    const toss = (from, more) => {
        const box = from?.getBoundingClientRect();
        if (box && paper.isConnected) party.toss({x: box.left - over.left + box.width / 2, y: box.top - over.top + box.height / 2, colours: [gold, gold, deep, white], ...more});
    };
    let began = 0, thrown = false;
    const step = now => {
        if (!paper.isConnected) return party.clear();
        began ||= now;
        const at = Math.min(1, (now - began) / RUN);
        text.data = at < 1 ? clock(from + (to - from) * (1 - (1 - at) ** 3)) : shown;
        if (!thrown && now - began > 260) { thrown = true; toss(surface.querySelector(source), {count, power, spread: 1.7}); }
        if (at < 1) return requestAnimationFrame(step);
        toss(time, {count: count * .6, power: power * .5, spread: 3});
    };
    requestAnimationFrame(step);
}

const RUN = 1100;
function clock(ms) {
    const seconds = Math.floor(ms / 1000), two = value => String(value).padStart(2, '0');
    return seconds >= 3600 ? `${Math.floor(seconds / 3600)}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}` : `${Math.floor(seconds / 60)}:${two(seconds % 60)}`;
}

// "Better than planned!" and "Heavy lift done!": the words come down hard, a wave of light runs out from them, and everything on the
// workout screen is pushed away when the wave reaches it, then swings back.
(() => {
    // The words hit after HIT ms (wk-land in fitness-workout.css); the wave covers PACE px a millisecond.
    const HIT = 240, PACE = .85, THINGS = '.wk-top > *, .wk-card-head > *, .wk-nums > *, .wk-finished > h3, .fit-plates li, .wk-reserve, .wk-set-done';
    window.familyhub = window.familyhub || {};
    familyhub.cheer = id => {
        const cheer = document.getElementById(id), stage = cheer?.closest('.wk-stage'), wave = cheer?.querySelector('i');
        if (!stage || matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.dataset.effects === 'off') return;
        const middle = box => [box.left + box.width / 2, box.top + box.height / 2], [x, y] = middle(cheer.getBoundingClientRect()), field = stage.getBoundingClientRect();
        const far = Math.hypot(Math.max(x - field.left, field.right - x), Math.max(y - field.top, field.bottom - y));
        wave.style.width = wave.style.height = `${far * 2}px`;
        wave.animate([{scale: 0, opacity: 1}, {opacity: .8, offset: .6}, {scale: 1, opacity: 0}], {delay: HIT, duration: far / PACE});
        const near = document.querySelector('.player-bar');
        for (const thing of [...stage.querySelectorAll(THINGS), ...near ? [near] : []]) {
            const box = thing.getBoundingClientRect();
            if (box.width < 2 || !box.height) continue;
            const [tx, ty] = middle(box), away = Math.hypot(tx - x, ty - y) || 1, power = 30 * Math.max(.3, 1 - away / far * .7), [dx, dy] = [(tx - x) / away * power, (ty - y) / away * power];
            const to = (part, light, easing) => ({translate: `${dx * part}px ${dy * part}px`, rotate: `${dx * part * .09}deg`, filter: `brightness(${light})`, easing});
            thing.animate([to(0, 1, 'cubic-bezier(.1,.8,.3,1)'), {...to(1, 1.7, 'ease-in-out'), offset: .16}, {...to(-.34, 1.1, 'ease-in-out'), offset: .46}, {...to(.13, 1, 'ease-in-out'), offset: .72}, to(0, 1)],
                {delay: HIT + away / PACE, duration: 760});
        }
    };
})();

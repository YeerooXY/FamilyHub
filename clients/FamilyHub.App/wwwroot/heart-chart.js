// Heart rate chart (HeartChart.razor): reads the moment under the pointer or finger, or the one chosen with the arrow keys.
(() => {
    if (window.heartChart) return;
    window.heartChart = true;
    const range = event => event.target.matches?.('.hr-range') ? event.target : null;
    const points = input => JSON.parse(input.closest('.hr-chart').dataset.points);
    let x = null;

    const show = (input, index) => {
        const chart = input.closest('.hr-chart'), [left, top, time, bpm] = points(input)[index];
        chart.dataset.reading = '';
        chart.querySelector('.hr-read').textContent = time + '  ' + bpm;
        chart.querySelector('.hr-cursor').style.left = left + '%';
        Object.assign(chart.querySelector('.hr-at').style, {left: left + '%', top: top + '%'});
        input.setAttribute('aria-valuetext', time + ', ' + bpm);
    };
    const hide = input => { delete input.closest('.hr-chart').dataset.reading; };
    const nearest = input => {
        const box = input.getBoundingClientRect(), at = (x - box.left) / box.width * 100, all = points(input);
        return all.reduce((best, point, index) => Math.abs(point[0] - at) < Math.abs(all[best][0] - at) ? index : best, 0);
    };
    const follow = event => {
        const input = range(event);
        if (!input) return;
        x = event.clientX;
        input.value = nearest(input);
        show(input, Number(input.value));
    };
    document.addEventListener('pointerdown', follow);
    document.addEventListener('pointermove', follow);
    document.addEventListener('keydown', event => { if (range(event)) x = null; });
    // Points are not spaced evenly after a gap, so a drag goes by the finger's place, not by the browser's own step.
    document.addEventListener('input', event => {
        const input = range(event);
        if (!input) return;
        if (x !== null) input.value = nearest(input);
        show(input, Number(input.value));
    });
    document.addEventListener('pointerout', event => { const input = range(event); if (input && !input.matches(':focus-visible')) hide(input); });
    document.addEventListener('focusin', event => { const input = range(event); if (input?.matches(':focus-visible')) show(input, Number(input.value)); });
    document.addEventListener('focusout', event => { const input = range(event); if (input) hide(input); });
})();

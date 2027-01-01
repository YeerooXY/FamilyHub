// Keys, touch and gamepad. All three give the same thing: which of left, right, jump and down are pressed, and a few commands.
(root => {
    const LEFT = 1, RIGHT = 2, JUMP = 4, DOWN = 8, KEYS = {ArrowLeft: LEFT, KeyA: LEFT, ArrowRight: RIGHT, KeyD: RIGHT, Space: JUMP, ArrowUp: JUMP, KeyW: JUMP, ArrowDown: DOWN, KeyS: DOWN};

    /** change(bits): something is pressed or let go. command(name, value): hero, next, before, whole, reset, menu, press. active(): a game is running and no window is over it. */
    root.makeControls = ({pads, change, command, active}) => {
        const keys = new Set(), fingers = new Map(); let pad = 0, stale = 0, last = 0, held = new Set();
        const tell = () => { const bits = [...keys].reduce((sum, code) => sum | KEYS[code], 0) | [...fingers.values()].reduce((sum, bits) => sum | bits, 0) | pad; if (bits !== last) { last = bits; change(bits); } };
        const release = () => { keys.clear(); fingers.clear(); pad = 0; last = 0; light(); };

        addEventListener('keydown', event => {
            if (!active() || event.ctrlKey || event.altKey || event.metaKey || event.target.closest?.('input')) return;
            if (event.target.closest?.('button') && ['Space', 'Enter'].includes(event.code)) return; // The button itself is meant.
            if (KEYS[event.code]) { event.preventDefault(); touching(false); if (!event.repeat) { keys.add(event.code); tell(); } return; }
            if (event.repeat) return;
            const digit = /^(?:Digit|Numpad)([1-5])$/.exec(event.code)?.[1];
            if (digit) command('hero', digit - 1); else if (event.code === 'KeyQ') command('next'); else if (event.code === 'KeyM') command('whole');
            else if (event.code === 'Backspace') { event.preventDefault(); command('reset'); } else if (event.code === 'KeyP' || event.code === 'Escape') { event.preventDefault(); command('menu'); }
        });
        addEventListener('keyup', event => { if (keys.delete(event.code)) tell(); });

        // A finger may slide from one button to the next without letting go, as on a real pad. Near the way buttons counts as well.
        const places = [...pads.querySelectorAll('[data-bits]')], light = () => { const bits = [...fingers.values()].reduce((sum, one) => sum | one, 0); for (const one of places) one.classList.toggle('on', !!(bits & one.dataset.bits)); };
        const under = event => { let best = 0, near = 34; for (const one of places) { const box = one.getBoundingClientRect(), far = Math.hypot(Math.max(box.left - event.clientX, 0, event.clientX - box.right), Math.max(box.top - event.clientY, 0, event.clientY - box.bottom)); if (far < near) { near = far; best = +one.dataset.bits; } } return best; };
        const touch = event => { if (event.type === 'pointerdown') { touching(true); try { pads.setPointerCapture(event.pointerId); } catch { } } else if (!fingers.has(event.pointerId)) return; event.preventDefault(); fingers.set(event.pointerId, under(event)); light(); tell(); };
        const lift = event => { if (fingers.delete(event.pointerId)) { light(); tell(); } };
        pads.addEventListener('pointerdown', touch); pads.addEventListener('pointermove', touch); for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) pads.addEventListener(end, lift);
        for (const kind of ['contextmenu', 'touchstart', 'touchmove']) pads.addEventListener(kind, event => event.preventDefault(), {passive: false}); // No menu, no zoom and no text selection under a thumb.

        const shown = matchMedia('(hover: none) and (pointer: coarse)'), touching = on => { document.documentElement.classList.toggle('touch', on); }; touching(shown.matches); shown.addEventListener('change', () => touching(shown.matches));
        addEventListener('touchstart', () => touching(true), {passive: true});

        /** Once for each picture: a gamepad tells nothing by itself. */
        function poll() {
            const one = [...navigator.getGamepads?.() ?? []].find(Boolean); if (!one) { if (pad) { pad = 0; tell(); } return; }
            const is = i => !!one.buttons[i]?.pressed, [x = 0, y = 0] = one.axes, now = new Set([0, 4, 5, 8, 9].filter(is));
            const pressed = (is(14) || x < -.4 ? LEFT : 0) | (is(15) || x > .4 ? RIGHT : 0) | (is(0) || is(12) ? JUMP : 0) | (is(13) || y > .6 ? DOWN : 0), bits = active() ? pressed & ~stale : 0; stale = active() ? stale & pressed : pressed; if (bits !== pad) { pad = bits; tell(); }
            for (const i of now) if (!held.has(i)) { if (i === 9) command('menu'); else if (active() ? i : !i) command({0: 'press', 4: 'before', 5: 'next', 8: 'whole'}[i]); } held = now; // What was pressed in a window counts in the game only when it is pressed again.
        }
        addEventListener('blur', () => { if (last) { release(); change(0); } });
        return {release, poll};
    };
})(globalThis);

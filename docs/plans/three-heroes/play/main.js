// Keys, the clock and the host's buttons. One person plays: the keys move the chosen hero and the two others wait where they are.
(() => {
    const {NAMES, start, step, reset, copy, HEROES} = RULES, LABEL = {ember: 'Ember', tide: 'Tide', quartz: 'Quartz'};
    const find = id => document.getElementById(id), canvas = find('room'), menu = find('menu'), done = find('done'), undoButton = find('undo');
    const draw = drawRoom(canvas, ROOM);
    const KEYS = {ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', Space: 'jump', ArrowUp: 'jump', KeyW: 'jump', KeyE: 'use', ArrowDown: 'use'};
    let state = start(ROOM), before = null, chosen = 'ember', running = false, undo = null, undoTimer = 0, last = 0, owed = 0;
    const down = new Set(), tapped = new Set(); // tapped: pressed since the last step, so a very quick press counts too
    const release = () => { down.clear(); tapped.clear(); };

    const say = text => { find('status').textContent = text; };
    const show = (id, text) => { const place = find(id); if (place.textContent !== text) place.textContent = text; };
    const clock = steps => `${Math.floor(steps / 3600)}:${String(Math.floor(steps / 60) % 60).padStart(2, '0')}`;
    const count = (number, one, many) => `${number} ${number === 1 ? one : many}`;
    const TOLD = {lever: () => 'The lever is pulled. The lifts run.', lit: () => 'The light reaches the eye. The gate opens.', dark: () => 'The gate closes.', torch: () => 'A torch burns.', bridge: () => 'A bridge crosses the black pool.',
        open: () => 'The doors are open.', shut: () => 'The doors are shut.', gem: () => 'A gem.', pool: who => `${who} fell into a pool and is back at the start.`, spikes: who => `${who} touched a spiky ball and is back at the start.`, splash: () => 'A spiky ball sank.'};

    function choose(name) {
        chosen = name; release();
        for (const button of document.querySelectorAll('button[data-hero]')) button.setAttribute('aria-pressed', button.dataset.hero === name);
        say(LABEL[name]);
    }

    function pause() {
        if (!running) return;
        running = false; release();
        find('menu-title').textContent = 'Paused'; find('menu-text').hidden = true; find('go').textContent = 'Go on';
        menu.showModal();
    }
    function resume() { running = true; before = null; owed = 0; canvas.focus({preventScroll: true}); }

    // Everything goes back to the start of the room. For five seconds it can be taken back, so nothing is asked first.
    function resetRoom() {
        if (!running) return;
        // Pressed twice in a row it is one reset, and the undo still goes back to before the first press.
        undo ??= copy(state); state = {...reset(state, ROOM), resets: undo.resets + 1}; before = null; release();
        undoButton.hidden = false;
        clearTimeout(undoTimer); undoTimer = setTimeout(endUndo, 5000);
        say('The room is reset. Undo reset takes it back.');
        canvas.focus({preventScroll: true});
    }
    function endUndo() {
        clearTimeout(undoTimer);
        if (document.activeElement === undoButton) canvas.focus({preventScroll: true});
        undo = null; undoButton.hidden = true;
    }
    function takeBack() {
        if (!undo) return;
        state = {...undo, time: state.time}; before = null;
        endUndo(); say('The reset is taken back.');
        canvas.focus({preventScroll: true});
    }

    function finish() {
        running = false; endUndo();
        const gems = state.gems.filter(Boolean).length;
        find('done-text').textContent = `${clock(state.time)}, ${gems} of ${ROOM.gems.length} gems, ${count(state.falls, 'fall', 'falls')}, ${count(state.resets, 'reset', 'resets')}.`;
        setTimeout(() => done.showModal(), 700);
    }

    function frame(now) {
        requestAnimationFrame(frame);
        // At most a tenth of a second is caught up, so a stutter never makes a hero jump ahead.
        owed = Math.min(owed + (now - last) * .06, 6); last = now;
        while (running && owed >= 1) {
            owed--;
            before = {lifts: state.lifts.map(lift => ({y: lift.y})), balls: state.balls.map(({x, y}) => ({x, y})), heroes: Object.fromEntries(NAMES.map(name => [name, {x: state.heroes[name].x, y: state.heroes[name].y}]))};
            step(state, ROOM, {[chosen]: Object.fromEntries([...down, ...tapped].map(code => [KEYS[code], true]))});
            tapped.clear();
            for (const {what, who} of state.events) if (TOLD[what]) say(TOLD[what](LABEL[who]));
            if (state.done) finish();
        }
        show('time', clock(state.time)); show('gems', `${state.gems.filter(Boolean).length} of ${ROOM.gems.length}`); show('falls', String(state.falls)); show('resets', String(state.resets));
        draw(state, before, running ? owed : 1, chosen, now / 1000);
    }

    addEventListener('keydown', event => {
        if (!running || event.ctrlKey || event.altKey || event.metaKey) return;
        const onButton = event.target.closest?.('button');
        if (onButton && ['Space', 'Enter'].includes(event.code)) return; // The button itself is meant.
        if (KEYS[event.code]) { event.preventDefault(); if (!event.repeat) { down.add(event.code); tapped.add(event.code); } return; }
        if (event.repeat) return;
        const digit = ['Digit1', 'Digit2', 'Digit3'].indexOf(event.code);
        if (digit >= 0) choose(NAMES[digit]);
        else if (event.code === 'KeyQ') choose(NAMES[(NAMES.indexOf(chosen) + 1) % 3]);
        else if (event.code === 'Backspace') { event.preventDefault(); resetRoom(); }
        else if (event.code === 'KeyP' || event.code === 'Escape') { event.preventDefault(); pause(); }
    });
    addEventListener('keyup', event => down.delete(event.code));
    addEventListener('blur', () => { release(); pause(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

    for (const button of document.querySelectorAll('button[data-hero]')) button.addEventListener('click', () => { choose(button.dataset.hero); canvas.focus({preventScroll: true}); });
    find('reset').addEventListener('click', resetRoom);
    find('pause').addEventListener('click', pause);
    undoButton.addEventListener('click', takeBack);
    find('go').addEventListener('click', () => menu.close());
    menu.addEventListener('close', resume);
    find('again').addEventListener('click', () => done.close());
    done.addEventListener('close', () => { state = start(ROOM); choose('ember'); resume(); });

    // For the test in the browser only.
    globalThis.GAME = {get state() { return state; }, get chosen() { return chosen; }, get running() { return running; }};
    menu.showModal();
    requestAnimationFrame(now => { last = now; frame(now); });
})();

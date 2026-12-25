// Keys, the clock and the choice of the map. One person plays: the keys move the chosen hero and the others wait where they are.
(() => {
    const {U, start, step, reset, copy, NAMES} = RULES, LABEL = {ember: 'Ember', tide: 'Tide', quartz: 'Quartz', volt: 'Volt', gale: 'Gale'};
    const CAN = {ember: 'crosses lava, runs fastest', tide: 'crosses water, jumps highest', quartz: 'crosses acid, moves stone', volt: 'crosses current, closes circuits', gale: 'crosses thorns, glides while Jump is held'};
    const find = id => document.getElementById(id), canvas = find('room'), menu = find('menu'), done = find('done'), undoButton = find('undo'), draw = drawMap(canvas);
    const KEYS = {ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', Space: 'jump', ArrowUp: 'jump', KeyW: 'jump', ArrowDown: 'down', KeyS: 'down'};
    const DAYS = MAPS[1].length, now = new Date(), today = ((Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(2026, 11, 25)) / 864e5) % DAYS) + DAYS) % DAYS;
    let size = 3, day = today, map, state, before = null, chosen, running = false, whole = false, undo = null, undoTimer = 0, last = 0, owed = 0, booms = [];
    const down = new Set(), tapped = new Set(), release = () => { down.clear(); tapped.clear(); }; // tapped: pressed since the last step, so a very quick press counts too

    const say = text => { find('status').textContent = text; }, show = (id, text) => { const place = find(id); if (place.textContent !== text) place.textContent = text; };
    const clock = steps => `${Math.floor(steps / 3600)}:${String(Math.floor(steps / 60) % 60).padStart(2, '0')}`, count = (number, one, many) => `${number} ${number === 1 ? one : many}`;
    const TOLD = {lever: 'A lever is pulled.', key: 'A key is taken.', torch: 'A torch burns.', bowl: 'A bowl is full.', gap: 'A circuit is closed.', wheel: 'A wheel turns.', light: 'The light reaches the eye.', flip: 'A switch is flipped.', open: 'A gate opens.', balance: 'The scale is level.', boom: 'Spiky balls blew up.', gem: 'A gem.'};
    const FELL = {pool: 'fell into a pool', spikes: 'touched spikes', ball: 'touched a spiky ball'};

    function choose(name) {
        chosen = name; release();
        for (const button of find('heroes').children) button.setAttribute('aria-pressed', button.dataset.hero === name);
        say(LABEL[name]);
    }
    function load() {
        map = MAPS[size][day]; state = start(map); before = null; booms = []; draw.learn(map); see(false); endUndo();
        find('heroes').replaceChildren(...map.heroes.map((name, i) => {
            const button = document.createElement('button'); button.type = 'button'; button.className = 'tool'; button.dataset.hero = name;
            button.innerHTML = `<i aria-hidden="true"></i>${LABEL[name]}<kbd aria-hidden="true">${i + 1}</kbd>`;
            button.addEventListener('click', () => { choose(name); toMap(); }); return button;
        }));
        find('kinds').replaceChildren(...map.heroes.map(name => { const row = document.createElement('li'); row.dataset.hero = name; row.innerHTML = `<i aria-hidden="true"></i><b>${LABEL[name]}</b><span>${CAN[name]}</span>`; return row; }));
        choose(map.heroes[0]);
    }
    const toMap = () => canvas.focus({preventScroll: true});
    function see(all) { whole = all; find('whole').setAttribute('aria-pressed', all); }

    function pause() {
        if (!running) return;
        running = false; release(); find('menu-title').textContent = 'Paused'; find('go').textContent = 'Go on'; menu.showModal(); find('go').focus();
    }
    function resume() { running = true; before = null; owed = 0; toMap(); }

    // Everything goes back to the start of the map. For five seconds it can be taken back, so nothing is asked first.
    function resetMap() {
        if (!running) return;
        undo ??= copy(state); state = {...reset(state, map), resets: undo.resets + 1}; before = null; release();
        undoButton.hidden = false; clearTimeout(undoTimer); undoTimer = setTimeout(endUndo, 5000);
        say('The map is reset. Undo reset takes it back.'); toMap();
    }
    function endUndo() { clearTimeout(undoTimer); if (document.activeElement === undoButton) toMap(); undo = null; undoButton.hidden = true; }
    function takeBack() { if (!undo) return; state = {...undo, time: state.time}; before = null; endUndo(); say('The reset is taken back.'); toMap(); }

    function finish() {
        running = false; endUndo(); release();
        find('done-text').textContent = `${clock(state.time)}, ${state.gems.filter(Boolean).length} of ${map.gems.length} gems, ${count(state.falls, 'fall', 'falls')}, ${count(state.resets, 'reset', 'resets')}.`;
        setTimeout(() => done.showModal(), 700);
    }

    function frame(at) {
        requestAnimationFrame(frame);
        // At most a tenth of a second is caught up, so a stutter never makes a hero jump ahead.
        owed = Math.min(owed + (at - last) * .06, 6); last = at;
        while (running && owed >= 1) {
            owed--;
            const spots = list => list.map(({x, y}) => ({x, y})), balls = state.balls.map(ball => ball.mood);
            before = {lifts: spots(state.lifts), balls: spots(state.balls), crates: spots(state.crates), heroes: Object.fromEntries(map.heroes.map(name => [name, {x: state.heroes[name].x, y: state.heroes[name].y}]))};
            step(state, map, {[chosen]: Object.fromEntries([...down, ...tapped].map(code => [KEYS[code], true]))}); tapped.clear();
            state.balls.forEach((ball, i) => { if (ball.mood === 'gone' && balls[i] !== 'gone') booms.push({x: ball.x / U, y: ball.y / U - .4, at: at / 1000}); });
            for (const {what, who} of state.events) if (FELL[what]) say(`${LABEL[who]} ${FELL[what]}.`); else if (TOLD[what]) say(TOLD[what]);
            if (state.done) finish();
        }
        booms = booms.filter(boom => at / 1000 - boom.at < .5);
        show('time', clock(state.time)); show('gems', `${state.gems.filter(Boolean).length} of ${map.gems.length}`); show('falls', String(state.falls));
        draw.draw({...state, booms}, before, running ? owed : 1, chosen, at / 1000, whole);
    }

    addEventListener('keydown', event => {
        if (!running || event.ctrlKey || event.altKey || event.metaKey) return;
        if (event.target.closest?.('button') && ['Space', 'Enter'].includes(event.code)) return; // The button itself is meant.
        if (KEYS[event.code]) { event.preventDefault(); if (!event.repeat) { down.add(event.code); tapped.add(event.code); } return; }
        if (event.repeat) return;
        const digit = +(/^(?:Digit|Numpad)([1-5])$/.exec(event.code)?.[1] ?? 0), team = map.heroes;
        if (digit) { if (team[digit - 1]) choose(team[digit - 1]); }
        else if (event.code === 'KeyQ') choose(team[(team.indexOf(chosen) + 1) % team.length]);
        else if (event.code === 'KeyM') see(!whole);
        else if (event.code === 'Backspace') { event.preventDefault(); resetMap(); }
        else if (event.code === 'KeyP' || event.code === 'Escape') { event.preventDefault(); pause(); }
    });
    addEventListener('keyup', event => down.delete(event.code));
    addEventListener('blur', () => { release(); pause(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

    // The choice of the team and the map. A change starts that map from the beginning, so Go on becomes Start.
    const options = (place, name, list, picked, change) => {
        for (const [value, text] of list) {
            const label = document.createElement('label'); label.className = 'choice'; label.innerHTML = `<input type="radio" name="${name}" value="${value}">${text}`;
            const input = label.firstChild; input.checked = value === picked; input.addEventListener('change', () => { change(value); load(); find('menu-title').textContent = 'Three heroes'; find('go').textContent = 'Start'; }); find(place).append(label);
        }
    };
    options('sizes', 'size', [1, 2, 3, 4, 5].filter(n => MAPS[n]?.length).map(n => [n, n]), size, value => { size = value; });
    options('days', 'day', Array.from({length: DAYS}, (_, i) => [(today + i) % DAYS, i ? i + 1 : 'Today']), day, value => { day = value; });

    find('whole').addEventListener('click', () => { see(!whole); toMap(); });
    find('reset').addEventListener('click', resetMap);
    find('pause').addEventListener('click', pause);
    undoButton.addEventListener('click', takeBack);
    find('go').addEventListener('click', () => menu.close());
    menu.addEventListener('close', resume);
    find('other').addEventListener('click', () => { day = (day + 1) % DAYS; document.querySelector(`input[name=day][value="${day}"]`).checked = true; done.close(); });
    find('again').addEventListener('click', () => done.close());
    done.addEventListener('close', () => { load(); resume(); });

    // For the test in the browser only.
    globalThis.GAME = {get state() { return state; }, set state(to) { state = to; }, get map() { return map; }, get chosen() { return chosen; }, get running() { return running; }, get whole() { return whole; }};
    load(); menu.showModal();
    requestAnimationFrame(at => { last = at; frame(at); });
})();

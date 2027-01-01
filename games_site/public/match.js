// One game over time on one device. The screen runs ahead with the presses known so far, so your own hero moves at once. When an earlier
// press of a teammate arrives, the moments since then are played again. What can no longer change is kept apart and is the same everywhere.
(root => {
    const RULES = root.RULES ?? require('./rules.js'), {KEYS, RESET, BACK, UNDO} = root.ROOM ?? require('./room.js');
    const EVERY = 8, MARK = 600, MOST = 3000, KEY = ['left', 'right', 'jump', 'down'], PRESSED = Array.from({length: 16}, (_, bits) => Object.fromEntries(KEY.flatMap((key, i) => bits >> i & 1 ? [[key, true]] : [])));

    const twin = ({at, state, keys, undo}) => ({at, state: RULES.copy(state), keys: [...keys], undo}); // What undo holds never changes, so it needs no copy.
    const spots = ({state}) => { const all = list => list.map(({x, y}) => ({x, y})); return {lifts: all(state.lifts), balls: all(state.balls), crates: all(state.crates), heroes: Object.fromEntries(Object.entries(state.heroes).map(([name, {x, y}]) => [name, {x, y}]))}; };
    /** A checksum, to notice a device that went wrong. */
    const sumOf = game => { const text = JSON.stringify([game.at, {...game.state, events: 0}, game.keys]); let sum = 0x811c9dc5; for (let i = 0; i < text.length; i++) sum = Math.imul(sum ^ text.charCodeAt(i), 0x01000193); return (sum >>> 0).toString(36); };

    /**
     * from: the copy of a running game, or nothing for its start. log: the events since then.
     * tell.fresh(events): something happened for the first time on this screen. tell.sure(events): it is certain now.
     * tell.heard(events, at, late, state): something happened at this step, for the ears. It may come again when moments are played again. late: how many steps ago it was.
     * tell.mark({at, game, sum}): every ten seconds. tell.done(state): everybody is home, for certain.
     */
    function makeMatch(map, {from = null, log = []} = {}, tell = {}) {
        let sure = [...log], guess = [], base = from ? twin(from) : {at: 0, state: RULES.start(map), keys: map.heroes.map(() => 0), undo: null}, now = twin(base), snaps = [], dirty = Infinity, seen = base.at, before = null, off = {}, anew = false;
        const own = []; // Your last press for each hero: its step and keys.

        const first = (list, at) => { let i = list.length; while (i && list[i - 1][0] >= at) i--; return i; };
        function act(game, [, kind, hero, bits]) {
            if (kind === KEYS) game.keys[hero] = bits;
            // Pressed again within five seconds it is still one reset, and undo goes back to before the first press.
            else if (kind === RESET) { const old = game.undo && game.at <= game.undo.until ? game.undo.state : RULES.copy(game.state); game.undo = {state: old, until: game.at + UNDO}; game.state = {...RULES.reset(game.state, map), resets: old.resets + 1}; }
            else if (kind === BACK && game.undo) { game.state = {...RULES.copy(game.undo.state), time: game.state.time}; game.undo = null; }
        }
        // One step: first the events of this moment, then the rules.
        function step(game, mine) {
            for (let i = first(sure, game.at); i < sure.length && sure[i][0] === game.at; i++) act(game, sure[i]);
            if (mine) for (let i = first(guess, game.at); i < guess.length && guess[i][0] === game.at; i++) act(game, guess[i]);
            RULES.step(game.state, map, Object.fromEntries(map.heroes.map((name, i) => [name, PRESSED[game.keys[i]]]))); game.at++;
        }
        function ahead(to) { while (now.at < to) { if (now.at % EVERY === 0 && !snaps.some(({at}) => at === now.at)) snaps.push(twin(now)); if (now.at === to - 1) before = spots(now); step(now, true); if (now.state.events.length) tell.heard?.(now.state.events, now.at, to - now.at, now.state); if (now.at > seen) { seen = now.at; if (now.state.events.length) tell.fresh?.(now.state.events); } } }
        function redo() {
            const to = now.at, old = spots(now); snaps = snaps.filter(({at}) => at <= dirty); now = twin(snaps.at(-1) ?? base); dirty = Infinity; ahead(to);
            if (anew) { anew = false; off = {}; return; } // After a reset everything is in its place at once.
            // Teammates and things glide from where they were shown to where they are, also over a slow line.
            const right = spots(now); for (const kind of ['balls', 'crates', 'heroes']) for (const id in right[kind]) { const dx = old[kind][id].x - right[kind][id].x, dy = old[kind][id].y - right[kind][id].y; if (!dx && !dy) continue; const one = (off[kind] ??= {})[id] ??= {x: 0, y: 0}; one.x += dx; one.y += dy; if (Math.hypot(one.x, one.y) > 9 * RULES.U) one.x = one.y = 0; }
        }
        const touch = at => { dirty = Math.min(dirty, at); }, insert = (list, event) => { let i = list.length; while (i && list[i - 1][0] > event[0]) i--; list.splice(i, 0, event); };

        return {
            /** Your own press. It counts at once and is only a guess until the room has answered. Returns the step it belongs to. */
            press(i, hero, bits) {
                const [last, held] = own[hero] ?? [0, 0], at = Math.max(now.at, last) + (last >= now.at && held & ~bits ? 1 : 0); // Pressed and let go within one step still counts.
                const event = [at, KEYS, hero, bits]; event.i = i; own[hero] = [at, bits]; insert(guess, event); return at;
            },
            /** From the room: an event is certain. i: it was your own guess. */
            add(event, i) { const at = i === undefined ? -1 : guess.findIndex(one => one.i === i), mine = guess[at]; if (mine) guess.splice(at, 1); insert(sure, event); if (event[1] !== KEYS) anew = true; if (!mine || mine[0] !== event[0]) touch(Math.min(event[0], mine?.[0] ?? Infinity)); },
            refuse(i) { const at = guess.findIndex(one => one.i === i); if (at >= 0) touch(guess.splice(at, 1)[0][0]); },
            /** Nothing before this step can change any more. */
            settle(until) {
                for (let i = 0; base.at < until && i < MOST; i++) {
                    const done = base.state.done; step(base, false); if (base.state.events.length) tell.sure?.(base.state.events);
                    if (base.at % MARK === 0 && !base.state.done) tell.mark?.({at: base.at, game: twin(base), sum: sumOf(base)}); if (base.state.done && !done) tell.done?.(base.state, base.at);
                }
                const old = guess.length; guess = guess.filter(([at]) => at >= base.at - 60); if (guess.length < old) touch(base.at);
                sure = sure.slice(first(sure, base.at)); snaps = snaps.filter(({at}) => at >= base.at); if (now.at < base.at) { now = twin(base); before = null; seen = base.at; dirty = Infinity; } else if (dirty < base.at) dirty = base.at;
            },
            /** The game at this step. */
            run(to) { if (dirty < now.at) redo(); dirty = Infinity; ahead(Math.min(to, now.at + MOST)); },
            /** How far teammates and things are still shown beside their place. It fades within a moment. mine: your hero never lags. */
            drift(seconds, mine) { const keep = Math.exp(-seconds * 8); for (const kind in off) for (const id in off[kind]) { const one = off[kind][id]; one.x *= keep; one.y *= keep; if (id === mine || Math.abs(one.x) + Math.abs(one.y) < 20) delete off[kind][id]; } return off; },
            /** Everything after this step is taken back, because the clock was stopped there. The room still answers every guess. */
            halt(at) { own.length = 0; if (now.at <= at) return; snaps = snaps.filter(one => one.at <= Math.min(at, dirty)); now = twin(snaps.at(-1) ?? base); dirty = Infinity; ahead(Math.max(at, base.at)); },
            get state() { return now.state; }, get at() { return now.at; }, get before() { return before; }, get sureAt() { return base.at; }, get sureState() { return base.state; }, get undo() { return now.undo && now.at <= now.undo.until; }, sum: () => sumOf(base),
        };
    }

    const MATCH = {makeMatch, sumOf, KEY}; if (typeof module === 'object') module.exports = MATCH; else root.MATCH = MATCH;
})(globalThis);

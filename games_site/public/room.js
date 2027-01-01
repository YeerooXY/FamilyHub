// A room: who is in it, who holds which hero, the clock, and the list of key presses. It knows neither the rules of the game nor networks:
// whoever runs it passes messages in and out. The same file runs in the page for one player alone, on this PC and at Cloudflare.
(root => {
    // PACE: steps of the game in a millisecond. A press may arrive LATE steps after its time; what is older than that can no longer change.
    const PACE = .042, LATE = 18, EARLY = 21, UNDO = 210, PEOPLE = 12, SIZES = 5, MANY = [0, 7, 16, 7, 7, 7], LEAD = 1500, HANDOVER = 8e3, AWAY = 10 * 60e3, VERSION = 2;
    const KEYS = 0, RESET = 1, BACK = 2; // The kinds of events: [step, KEYS, hero, keys as bits], [step, RESET], [step, BACK].

    const whole = (value, from, to) => Number.isInteger(value) && value >= from && value <= to;
    const clean = name => [...String(name ?? '').normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, 16).join('').trim();

    /** now(): milliseconds. send(line, message) and drop(line) reach one device. saved: what pack() gave earlier. */
    function makeRoom({code, now, send, drop, saved}) {
        const room = saved ?? {code, phase: 'lobby', run: 0, size: 1, auto: true, day: 0, host: 0, heroes: [null], people: [], count: 0, base: 0, least: 0, stop: null, from: null, log: [], last: [], undo: 0, result: null};
        const lines = new Map(), marks = new Map(); // line → number of the person; number → the last checksum

        const step = () => room.stop ?? Math.max(room.least, Math.floor((now() - room.base) * PACE)), here = () => room.people.filter(one => one.on), by = n => room.people.find(one => one.n === n);
        const lead = code ? LEAD : 0; // Everybody begins at the same moment, so the message has to be everywhere before it. The room in the page has no code and no way to go.
        const all = message => { for (const line of lines.keys()) send(line, message); };
        const open = () => ({t: 'room', code: room.code, phase: room.phase, run: room.run, size: room.size, auto: room.auto, day: room.day, host: room.host, heroes: room.heroes, base: room.base, stop: room.stop, undo: room.undo, result: room.result, people: room.people.map(({n, name, on}) => ({n, name, on}))});
        const game = () => ({t: 'run', run: room.run, size: room.size, day: room.day, from: room.from, log: room.log});
        const tell = () => all(open());

        /** Puts an event into the list, behind the ones of the same step, and tells everybody. */
        function write(event, more) {
            let at = room.log.length; while (at && room.log[at - 1][0] > event[0]) at--;
            room.log.splice(at, 0, event); all({t: 'e', run: room.run, e: event, ...more});
        }
        function letGo(hero) { if (room.phase !== 'play') return; const at = Math.max(step(), room.last[hero] ?? 0); room.last[hero] = at; write([at, KEYS, hero, 0]); }

        /** Everybody who is here gets a hero, their last one if it is free. More people than heroes: the others watch until one is free. */
        function seat() {
            const people = here(); if (room.auto && room.phase === 'lobby') room.size = Math.max(1, Math.min(SIZES, people.length));
            const held = Array.from({length: room.size}, (_, hero) => people.some(one => one.n === room.heroes[hero]) ? room.heroes[hero] : null);
            room.heroes.forEach((n, hero) => { if (n !== null && held[hero] !== n) letGo(hero); });
            for (const one of people) if (!held.includes(one.n)) { const hero = held[one.last] === null ? one.last : held.indexOf(null); if (hero >= 0) { held[hero] = one.n; one.last = hero; } }
            room.heroes = held; room.day %= MANY[room.size]; // Each size has its own number of maps.
        }
        function start() {
            Object.assign(room, {phase: 'play', run: room.run + 1, base: now() + lead, least: 0, stop: null, from: null, log: [], last: [], undo: 0, result: null});
            marks.clear(); seat(); tell(); all(game());
        }
        function hold() { if (room.phase !== 'play' || room.stop !== null) return; const at = step(); room.heroes.forEach((_, hero) => letGo(hero)); room.stop = at; tell(); }
        function forget(n) { room.people = room.people.filter(one => one.n !== n); marks.delete(n); if (room.host === n) room.host = here()[0]?.n ?? 0; seat(); }
        function shut(line, why) { send(line, {t: 'off', why}); lines.delete(line); drop(line); }

        /** make: open the room if nobody is in it, with this size and map. Without it a wrong code would open an empty room. */
        function join(line, {key, name, v, make, size, day}) {
            if (v !== VERSION) return shut(line, 'old');
            if (typeof key !== 'string' || key.length < 8 || key.length > 64) return shut(line, 'wrong');
            if (!room.people.length) { if (make !== true) return shut(line, 'none'); room.auto = !whole(size, 1, SIZES); if (!room.auto) room.size = size; if (whole(day, 0, MANY[room.size] - 1)) room.day = day; }
            let me = room.people.find(one => one.key === key);
            if (me) for (const [other, n] of lines) if (n === me.n && other !== line) shut(other, 'twice');
            if (!me) {
                if (room.people.length >= PEOPLE) { const gone = room.people.filter(one => !one.on).sort((a, b) => a.gone - b.gone)[0]; if (!gone) return shut(line, 'full'); forget(gone.n); }
                me = {n: ++room.count, key, name: '', last: 0}; room.people.push(me);
            }
            call(me, name); me.on = true; me.gone = 0; lines.set(line, me.n); if (!by(room.host)?.on && !(by(room.host) && now() - by(room.host).gone < HANDOVER)) room.host = me.n;
            seat(); send(line, {t: 'you', n: me.n, ms: now()}); tell(); if (room.phase !== 'lobby') send(line, game());
        }
        function call(me, name) {
            const wanted = clean(name), taken = text => room.people.some(one => one !== me && one.name === text); if (!wanted) return;
            let text = wanted; for (let i = 2; taken(text); i++) text = `${wanted} ${i}`; me.name = text;
        }

        // What everybody may do.
        const MAY = {
            p: (me, {c}, line) => send(line, {t: 'q', c, ms: now()}),
            name(me, {name}) { call(me, name); tell(); },
            again: (me, _, line) => { send(line, open()); if (room.phase !== 'lobby') send(line, game()); },
            // A free hero is taken at once. Before a game two people can also swap, because there may be no free one to step aside to.
            take(me, {h}, line) {
                const mine = room.heroes.indexOf(me.n), other = room.heroes[h]; if (!whole(h, 0, room.size - 1) || h === mine) return;
                if (other !== null && (room.phase === 'play' || mine < 0)) return send(line, open());
                if (mine >= 0) { letGo(mine); room.heroes[mine] = other; if (other !== null) by(other).last = mine; }
                room.heroes[h] = me.n; me.last = h; tell();
            },
            k(me, {i, at, h, m, run}, line) {
                const time = step(); if (room.phase !== 'play' || room.stop !== null || run !== room.run || !whole(h, 0, room.size - 1) || room.heroes[h] !== me.n || !whole(m, 0, 15) || !Number.isInteger(at)) return send(line, {t: 'no', i});
                const when = Math.max(0, room.last[h] ?? 0, time - LATE, Math.min(at, time + EARLY)); room.last[h] = when; write([when, KEYS, h, m], {i, n: me.n});
            },
            // The first device that is here keeps a copy of the game for those who come later. The others send a checksum of the same step.
            mark(me, {run, at, game: copy, sum}, line) {
                if (run !== room.run || room.phase === 'lobby' || !whole(at, 1, step()) || typeof sum !== 'string') return;
                if (me === here()[0] && copy && at > (room.from?.at ?? 0)) { room.from = {at, sum, game: copy}; room.log = room.log.filter(([when]) => when >= at); for (const [other, n] of lines) if (marks.get(n)?.at === at && marks.get(n).sum !== sum) send(other, game()); }
                else if (room.from?.at === at && room.from.sum !== sum) send(line, game());
                marks.set(me.n, {at, sum});
            },
            won(me, {run, at, time, gems, falls, resets}) {
                if (run !== room.run || room.phase !== 'play' || ![at, time, gems, falls, resets].every(value => whole(value, 0, 1e8))) return;
                room.phase = 'done'; room.stop = at; room.result = {time, gems, falls, resets}; tell();
            },
            ask(me) { for (const [line, n] of lines) if (n === room.host && n !== me.n) send(line, {t: 'ask', n: me.n}); },
            bye(me, _, line) { lines.delete(line); drop(line); forget(me.n); tell(); },
        };
        // What only the host may do.
        const HOST = {
            set(me, {size, auto, day}) {
                if (room.phase === 'play') return;
                if (auto === true) room.auto = true; else if (whole(size, 1, SIZES)) { room.size = size; room.auto = false; }
                if (whole(day, 0, MANY[room.size] - 1)) room.day = day; seat(); tell();
            },
            go(me, {next}) { if (room.phase === 'play') return; if (next === true) room.day = (room.day + 1) % MANY[room.size]; start(); },
            /** Another map, also in the middle of a game. */
            map(me, {day}) { if (!whole(day, 0, MANY[room.size] - 1)) return; room.day = day; start(); },
            hold, on() { if (room.phase !== 'play' || room.stop === null) return; room.least = room.stop; room.base = now() + lead - room.stop / PACE; room.stop = null; tell(); },
            reset() { if (room.phase !== 'play' || room.stop !== null) return; room.undo = step() + UNDO; write([step(), RESET]); },
            undo() { const at = step(); if (room.phase !== 'play' || room.stop !== null || !room.undo || at > room.undo) return; room.undo = 0; write([at, BACK]); },
            end() { Object.assign(room, {phase: 'lobby', stop: null, from: null, log: [], last: [], result: null}); seat(); tell(); },
            out(me, {n}) { if (n === me.n || !by(n)) return; for (const [line, one] of lines) if (one === n) shut(line, 'out'); forget(n); tell(); },
            lead(me, {n}) { if (!by(n)?.on) return; room.host = n; tell(); },
        };

        return {
            hear(line, message) {
                if (!message || typeof message !== 'object') return;
                const me = by(lines.get(line)), {t} = message;
                if (!me) { if (t === 'hi') join(line, message); return; }
                if (Object.hasOwn(MAY, t)) MAY[t](me, message, line); else if (Object.hasOwn(HOST, t) && me.n === room.host) HOST[t](me, message, line);
            },
            /** A line broke. The person keeps the place in the room for ten minutes, and their hero is free for somebody else meanwhile. */
            leave(line) {
                const me = by(lines.get(line)); lines.delete(line); if (!me) return;
                me.on = false; me.gone = now(); seat(); if (here().length) tell(); else hold();
            },
            /** Twice a second while somebody is here. */
            beat() {
                const ms = now(), host = by(room.host), gone = room.people.filter(one => !one.on && ms - one.gone > AWAY); let changed = gone.length > 0; for (const one of gone) forget(one.n);
                if (here().length && !host?.on && ms - (host?.gone ?? 0) > HANDOVER) { room.host = here()[0].n; changed = true; }
                if (changed) tell(); if (room.phase === 'play' && room.stop === null) all({t: 't', ms});
            },
            get busy() { return room.phase === 'play' && room.stop === null || here().length > 0 && !by(room.host)?.on; }, get empty() { return !lines.size; }, pack: () => room,
        };
    }

    const ROOM = {makeRoom, PACE, LATE, UNDO, KEYS, RESET, BACK, SIZES, MANY, VERSION, clean};
    if (typeof module === 'object') module.exports = ROOM; else root.ROOM = ROOM;
})(globalThis);

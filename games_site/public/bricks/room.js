// A room of the block game: two seats, the level, the clock and the list of shots. Whoever sits may choose, restart and go on.
// Every shot gets a tick a little ahead of now, so it is everywhere before anybody has to play it, and all screens show the same.
(root => {
    const CUSTOM = root.CUSTOM ?? require('./custom.js'), PEOPLE = 8, AHEAD = 10, PACE = .06, LEAD = 500, AWAY = 10 * 60e3, VERSION = 3, LEVELS = 18, GAP = 12, SPEED = 75; // the SPEED of rules.js
    const KINDS = ['small', 'medium', 'large', 'blast', 'remote', 'frost', 'eraser', 'vortex'];
    const whole = (value, from, to) => Number.isInteger(value) && value >= from && value <= to, real = (value, most) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= most;
    const clean = name => [...String(name ?? '').normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, 16).join('').trim();

    /** now(): milliseconds. send(line, message) and drop(line) reach one device. A room without a code runs in the page for one player. */
    function makeRoom({code, now, send, drop}) {
        const room = {code, phase: 'lobby', run: 0, level: 0, custom: null, mode: 'team', seats: [null, null], people: [], count: 0, base: 0, log: [], result: null}, lines = new Map(), last = [0, 0];
        const ahead = code ? AHEAD : 1, step = () => Math.max(0, Math.floor((now() - room.base) * PACE)), here = () => room.people.filter(one => one.on), by = n => room.people.find(one => one.n === n);
        const all = (message, but) => { for (const line of lines.keys()) if (line !== but) send(line, message); };
        const open = () => ({t: 'room', code, phase: room.phase, run: room.run, level: room.level, custom: room.custom, mode: room.mode, seats: room.seats, result: room.result, people: room.people.map(({n, name, on}) => ({n, name, on}))});
        const game = () => ({t: 'run', run: room.run, level: room.level, custom: room.custom, mode: room.mode, players: room.players, base: room.base, ms: now(), ahead, log: room.log}), tell = () => all(open());
        /** Whoever is here gets a seat. A seat of somebody who is away goes to the next one who watches. */
        function seat() { room.seats = room.seats.map(n => by(n)?.on ? n : null); for (const one of here()) if (!room.seats.includes(one.n)) { const free = room.seats.indexOf(null); if (free >= 0) room.seats[free] = one.n; } }
        function start(level = room.level, quiet = false, custom = room.custom) { seat(); Object.assign(room, {phase: 'play', run: room.run + 1, level, custom: level < 0 ? custom : null, base: now() + (code ? LEAD : 0), log: [], result: null, players: Math.max(1, room.seats.filter(n => n !== null).length)}); if (room.seats[0] === null) room.seats.reverse(); last.fill(0); tell(); all({...game(), quiet}); }
        function shut(line, why) { send(line, {t: 'off', why}); lines.delete(line); drop(line); }
        function join(line, {key, name, v, make, level}) {
            if (v !== VERSION) return shut(line, 'old'); if (typeof key !== 'string' || key.length < 8 || key.length > 64) return shut(line, 'wrong');
            if (!room.people.length) { if (make !== true) return shut(line, 'none'); if (whole(level, 0, LEVELS - 1)) room.level = level; }
            let me = room.people.find(one => one.key === key); if (me) for (const [other, n] of lines) if (n === me.n && other !== line) shut(other, 'twice');
            if (!me) { if (room.people.length >= PEOPLE) { const gone = room.people.findIndex(one => !one.on); if (gone < 0) return shut(line, 'full'); room.people.splice(gone, 1); } me = {n: ++room.count, key, name: ''}; room.people.push(me); }
            const wanted = clean(name); let text = wanted; for (let i = 2; wanted && room.people.some(one => one !== me && one.name === text); i++) text = `${wanted} ${i}`; me.name = text; me.on = true; me.gone = 0; lines.set(line, me.n);
            const before = room.players; seat(); send(line, {t: 'you', n: me.n, ms: now()}); tell();
            // The second player gets a circle at once: the level begins again for both.
            if (room.phase === 'play' && before < 2 && room.seats.every(n => n !== null)) start(); else if (room.phase !== 'lobby') send(line, game());
        }
        function write(event) { room.log.push(event); all({t: 'e', run: room.run, e: event}); }
        const MAY = {
            p: (me, {c}, line) => send(line, {t: 'q', c, ms: now()}),
            again: (me, _, line) => { send(line, open()); if (room.phase !== 'lobby') send(line, game()); },
            aim(me, {at}, line) { const seat = room.seats.indexOf(me.n); if (seat < 0 || at !== null && !(Array.isArray(at) && at.length === 5 && at.slice(0, 4).every(value => real(value, 99)) && KINDS.includes(at[4]))) return; all({t: 'aim', seat, at}, line); },
            bye(me, _, line) { lines.delete(line); drop(line); room.people = room.people.filter(one => one !== me); seat(); tell(); },
        };
        // For the two who play.
        const SEAT = {
            shot(me, {run, k, x, y, vx, vy}, line, seat) {
                if (run !== room.run || room.phase !== 'play' || !KINDS.includes(k) || ![x, y].every(value => real(value, 40)) || ![vx, vy].every(value => real(value, SPEED + .1)) || vx * vx + vy * vy > (SPEED + .1) * (SPEED + .1) || room.log.length > 2000) return;
                const at = Math.max(step() + ahead, room.log.at(-1)?.[0] ?? 0); if (at - last[seat] < GAP && last[seat]) return; last[seat] = at; write([at, 'shot', seat, k, x, y, vx, vy]);
            },
            burst(me, {run}, line, seat) { if (run !== room.run || room.phase !== 'play' || room.log.length > 2000) return; write([Math.max(step() + ahead, room.log.at(-1)?.[0] ?? 0), 'burst', seat]); },
            /** level: -1 with custom is a level that somebody built. */
            go(me, {level, custom}) { if (level === undefined || whole(level, 0, LEVELS - 1)) start(level); else if (level === -1 && CUSTOM.read(custom)) start(-1, false, custom); },
            mode(me, {mode}) { if (!['team', 'duel'].includes(mode) || mode === room.mode) return; room.mode = mode; if (room.phase === 'play') start(room.level, true); else tell(); },
            lobby() { room.phase = 'lobby'; room.log = []; room.result = null; tell(); },
            won(me, {run, result}) { if (run !== room.run || room.phase !== 'play' || !result || !Array.isArray(result.points) || !result.points.every(value => whole(value, -1e5, 1e5))) return; const {points, total, goal, shots, seconds, star, winner} = result; room.phase = 'done'; room.result = {points: points.slice(0, 2), total: +total || 0, goal: +goal || 0, shots: +shots || 0, seconds: +seconds || 0, star: star === true, winner: whole(winner, -1, 1) ? winner : null}; tell(); },
        };
        return {
            hear(line, message) {
                if (!message || typeof message !== 'object') return; const me = by(lines.get(line)), {t} = message; if (!me) { if (t === 'hi') join(line, message); return; }
                if (Object.hasOwn(MAY, t)) return MAY[t](me, message, line); const seat = room.seats.indexOf(me.n); if (seat >= 0 && Object.hasOwn(SEAT, t)) SEAT[t](me, message, line, seat);
            },
            leave(line) { const me = by(lines.get(line)); lines.delete(line); if (!me) return; me.on = false; me.gone = now(); all({t: 'aim', seat: room.seats.indexOf(me.n), at: null}); tell(); },
            beat() { const ms = now(), old = room.people.length; room.people = room.people.filter(one => one.on || ms - one.gone < AWAY); if (room.people.length < old) { seat(); tell(); } else if (room.people.some(one => one.on && !room.seats.includes(one.n)) && room.seats.some(n => !by(n)?.on && ms - (by(n)?.gone ?? 0) > 8e3)) { seat(); tell(); } },
            /** Many times a second: up to when nothing new can come. */
            pulse() { if (room.phase === 'play') all({t: 't', ms: now()}); },
            get empty() { return !lines.size; }, pack: () => room,
        };
    }
    const ROOM = {makeRoom, VERSION, SPEED, AHEAD, PACE, LEVELS, clean}; if (typeof module === 'object') module.exports = ROOM; else root.ROOM = ROOM;
})(globalThis);

// The room of the games site without a browser: node tests/games_room.cjs [manners|solutions 0|solutions 1|chaos from to]
// Several devices play in one room over simulated lines with delay, jitter and breaks. In the end everybody must have the same game.
const assert = require('node:assert/strict'), path = require('node:path'), site = process.env.SITE || path.resolve(__dirname, '../games_site');
const RULES = require(site + '/public/rules.js'), MAPS = require(site + '/public/maps.js'), ROOM = require(site + '/public/room.js'), {KEY} = require(site + '/public/match.js'), {makeDevice} = require(site + '/public/device.js');
const PROOFS = require(site + '/maker/proofs.json'), {lengthen} = require(site + '/maker/build.cjs'), {random} = require(site + '/maker/solve.js');
const which = process.argv[2], wire = message => JSON.parse(JSON.stringify(message));

/** A room, its clock and the lines to it. Time is counted here, so an hour takes seconds. */
function world(seed) {
    const roll = random(seed), queue = [], count = {up: 0, down: 0, repairs: 0}; let time = 1000, order = 0;
    const later = (wait, work) => { const at = time + wait; let i = queue.length; while (i && queue[i - 1].at > at) i--; queue.splice(i, 0, {at, order: order++, work}); };
    const run = until => { while (queue.length && queue[0].at <= until) { const next = queue.shift(); time = next.at; next.work(); } time = Math.max(time, until); };
    const room = ROOM.makeRoom({code: 'TEST22', now: () => time, send: (line, message) => { if (message.t === 'run') count.repairs++; count.down++; line.bring(message); }, drop: line => line.close(true)});
    const beat = () => { room.beat(); later(500, beat); }; later(500, beat);

    /** slow: the shortest delay one way. shake: how much longer it can take. frames: milliseconds between two pictures. */
    function device(name, {slow = 20, shake = 10, skew = Math.floor(roll() * 1e6), frames = 4} = {}) {
        const one = {name, slow, shake, line: null, seen: [], fresh: [], sure: [], quiet: false, clock: () => time}; let lastUp = 0, lastDown = 0;
        one.connect = () => {
            const line = {open: true, bring(message) { const text = wire(message); lastDown = Math.max(lastDown, time + one.slow + roll() * one.shake); later(lastDown - time, () => { if (line.open && one.line === line) one.device.hear(text); }); }, close(byRoom) { if (!line.open) return; if (byRoom) later(Math.max(one.slow, lastDown - time + .1), () => { line.open = false; }); else line.open = false; }}; // What the room said last still arrives.
            one.line = line; one.device.hello(name, `${name}-key-long`, {make: true});
        };
        one.cut = () => { const {line} = one; line.open = false; one.line = null; later(300, () => room.leave(line)); };
        one.device = makeDevice({maps: MAPS, now: () => time + skew, send: message => { const {line} = one; if (!line) return; count.up++; const text = wire(message); lastUp = Math.max(lastUp, time + one.slow + roll() * one.shake); later(lastUp - time, () => { if (line.open) room.hear(line, text); }); },
            tell: {fresh: events => one.fresh.push(...events.map(event => event.what)), sure: events => one.sure.push(...events.map(event => event.what)), off: why => one.seen.push(why), ask: who => one.seen.push('ask ' + who)}});
        const picture = () => { if (!one.quiet) one.picture = one.device.frame(frames / 1000); one.play?.(one.picture); later(frames, picture); }; later(roll() * frames, picture);
        return one;
    }
    return {room, device, run, later, count, roll, get time() { return time; }};
}
const bitsOf = keys => KEY.reduce((sum, key, i) => sum + (keys[key] ? 1 << i : 0), 0);

/** Every stored solution, each hero on a device of its own. Presses keep the step they were made in, so the game must end exactly as it was proven. */
function solutions(part) {
    let played = 0, steps = 0; const ups = [];
    for (const size of [1, 2, 3, 4, 5]) MAPS[size].forEach((map, day) => {
        if (day % 2 !== part) return;
        const all = world(size * 100 + day), tape = lengthen(map.heroes, PROOFS[size][day]), team = map.heroes.map((_, i) => all.device('P' + i, {slow: 15 + all.roll() * 120, shake: all.roll() * 80}));
        for (const one of team) { one.connect(); all.run(all.time + 400); }
        const send = message => all.room.hear(team[0].line, message); send({t: 'set', size, day}); send({t: 'go'}); all.run(all.time + 300);
        team.forEach((one, i) => {
            const h = one.device.hero; assert.ok(h >= 0); let done = 0; const list = []; tape.forEach(([hero, keys], at) => { const bits = hero === map.heroes[h] ? bitsOf(keys) : 0; if (bits !== (list.at(-1)?.[1] ?? 0)) list.push([at, bits]); });
            one.play = () => { const {match} = one.device; while (match && done < list.length && match.at >= list[done][0]) one.device.press(list[done++][1]); };
        });
        const from = all.time; for (let i = 0; i < 100 && all.room.pack().phase === 'play'; i++) all.run(all.time + 10e3); all.run(all.time + 2000);
        const {phase, result, stop} = all.room.pack(), told = `${size} heroes, map ${day + 1}`, alone = RULES.start(map); for (const [hero, keys] of tape) RULES.step(alone, map, {[hero]: keys});
        assert.equal(phase, 'done', told); assert.deepEqual(result, {time: alone.time, gems: alone.gems.filter(Boolean).length, falls: alone.falls, resets: 0}, told);
        const ends = team.map(one => JSON.stringify({...one.device.match.sureState, events: 0})); assert.equal(new Set(ends).size, 1, told); assert.equal(all.count.repairs, team.length, told + ': nobody needed a repair');
        for (const one of team) { assert.ok(one.device.match.sureState.done); assert.deepEqual(one.sure.filter(what => what === 'open').length, team[0].sure.filter(what => what === 'open').length); }
        played++; steps += stop; ups.push(all.count.up / size / ((all.time - from) / 1000));
    });
    console.log(`solutions ${part}: ${played} maps finished together, ${(steps / 3600).toFixed(0)} minutes of play, ${(ups.reduce((a, b) => a + b) / ups.length).toFixed(1)} messages a second from each device`);
}

/** Random presses on bad lines, with everything that can go wrong. In the end nobody may differ. */
function chaos(from, to) {
    let repairs = 0, redone = 0;
    for (let seed = from; seed < to; seed++) {
        const all = world(seed), {roll} = all, people = 2 + Math.floor(roll() * 5), size = 1 + Math.floor(roll() * 5), team = Array.from({length: people}, (_, i) => all.device('P' + i, {slow: 10 + roll() * 250, shake: roll() * 200, frames: 8 + roll() * 60}));
        for (const one of team) { one.connect(); all.run(all.time + 700); }
        const host = message => { const line = team.find(one => one.line && one.device.host)?.line; if (line) all.room.hear(line, message); };
        host({t: 'set', size, day: Math.floor(roll() * 7)}); host({t: 'go'}); all.run(all.time + 1500);
        for (const one of team) one.play = () => { if (one.quiet || roll() > .08) return; one.device.press(roll() < .25 ? 0 : (roll() < .7 ? 2 : 1) | (roll() < .4 ? 4 : 0) | (roll() < .05 ? 8 : 0)); if (roll() < .3) one.device.press(0); };
        for (let i = 0; i < 40; i++) {
            const one = team[Math.floor(roll() * people)], r = roll();
            if (r < .12 && one.line) one.cut(); else if (r < .3 && !one.line) one.connect();
            else if (r < .4) host({t: 'reset'}); else if (r < .46) host({t: 'undo'}); else if (r < .52) { host({t: 'hold'}); all.run(all.time + roll() * 3000); host({t: 'on'}); }
            else if (r < .66 && one.line) all.room.hear(one.line, {t: 'take', h: Math.floor(roll() * size)}); else if (r < .7 && one.line) all.room.hear(one.line, {t: 'lead', n: team[0].device.me});
            else if (r < .76) { one.quiet = true; all.later(4000 + roll() * 9000, () => { one.quiet = false; }); }
            all.run(all.time + 200 + roll() * 2500);
        }
        for (const one of team) { one.quiet = false; one.play = null; if (!one.line) one.connect(); } all.run(all.time + 14e3); host({t: 'on'}); all.run(all.time + 12e3); host({t: 'hold'}); all.run(all.time + 6000);
        const {stop, phase, run, people: now} = all.room.pack(), at = Math.min(...team.map(one => one.device.match.sureAt)); assert.equal(phase, 'play'); assert.ok(at >= stop - ROOM.LATE - 60, `seed ${seed}: ${at} of ${stop}`);
        // The room stands still, so what is on the screens is the same moment everywhere.
        const shown = team.map(one => JSON.stringify({...one.device.match.state, events: 0})); assert.equal(team.filter(one => one.device.match.at !== stop).length, 0, `seed ${seed}: ${team.map(one => one.device.match.at)} instead of ${stop}`);
        if (new Set(shown).size > 1) differ(seed, team, all.room.pack()); assert.equal(new Set(shown).size, 1, `seed ${seed}: the devices differ`); assert.equal(now.filter(one => one.on).length, people); repairs += all.count.repairs; redone++;
    }
    console.log(`chaos ${from} to ${to - 1}: ${redone} rooms, everybody had the same game in the end`);
}
/** Who may do what, and what happens to people who come, go, or send nonsense. */
function manners() {
    const open = (n, seed = 7) => { const all = world(seed), team = Array.from({length: n}, (_, i) => all.device('P' + i)); for (const one of team) { one.connect(); all.run(all.time + 300); } const say = (one, message) => { all.room.hear(one.line, message); all.run(all.time + 200); }; return {all, team, say, room: all.room.pack(), later: ms => all.run(all.time + ms)}; };
    const names = room => room.people.map(one => one.name);
    { // Coming in, names, swapping.
        const {all, team: [a, b], say, room, later} = open(2); assert.deepEqual([room.size, room.heroes, room.host], [2, [1, 2], 1]); say(b, {t: 'take', h: 0}); assert.deepEqual(room.heroes, [2, 1]); say(a, {t: 'set', size: 1}); assert.deepEqual(room.heroes, [2]); say(a, {t: 'take', h: 0}); assert.deepEqual(room.heroes, [2], 'nobody is pushed off a hero'); say(a, {t: 'set', auto: true}); assert.deepEqual(room.heroes, [2, 1], 'the last hero again');
        for (const [name, clean] of [['  Ann\u0000a\u202E \n B ', 'Ann a B'], ['x'.repeat(40), 'x'.repeat(16)], ['P0', 'P0 2'], ['', 'P0 2'], [{}, '[object Object]'], ['<b>', '<b>']]) { say(b, {t: 'name', name}); assert.equal(names(room)[1], clean); }
        const c = all.device('C'); c.connect(); later(300); assert.equal(room.size, 3); say(c, {t: 'bye'}); assert.deepEqual([room.size, room.people.length], [2, 2]);
    }
    { // No room behind a wrong code, an old page, a key twice, a full room.
        const all = world(1), one = all.device('A'), hello = (line, more) => all.room.hear(line, {t: 'hi', v: ROOM.VERSION, name: 'A', key: 'A-key-long', ...more}), line = () => { const said = []; return {said, bring: message => said.push(message.t === 'off' ? message.why : message.t), close() { said.push('closed'); }}; }; void one;
        const none = line(); hello(none); assert.deepEqual(none.said, ['none', 'closed']); const old = line(); hello(old, {v: 0, make: true}); assert.deepEqual(old.said, ['old', 'closed']); const bad = line(); hello(bad, {key: 5, make: true}); assert.deepEqual(bad.said, ['wrong', 'closed']); assert.equal(all.room.pack().people.length, 0);
        const first = line(), second = line(); hello(first, {make: true, size: 4, day: 5}); hello(second); assert.deepEqual(first.said.slice(-2), ['twice', 'closed']); const room = all.room.pack(); assert.deepEqual([room.people.length, room.size, room.day, room.auto], [1, 4, 5, false]);
        const more = Array.from({length: 11}, line); more.forEach((it, i) => hello(it, {key: 'person-' + i})); assert.equal(room.people.length, 12); const last = line(); hello(last, {key: 'one-too-many'}); assert.deepEqual(last.said, ['full', 'closed']); all.room.leave(more[3]); const now = line(); hello(now, {key: 'one-too-many'}); assert.ok(now.said.includes('you')); assert.equal(room.people.length, 12, 'the place of somebody who is away');
    }
    { // The host goes, comes back in time, stays away. The place is kept for ten minutes.
        const {team: [a, b], say, room, later} = open(2); a.cut(); later(5000); assert.equal(room.host, 1); a.connect(); later(400); assert.equal(room.host, 1); a.cut(); later(7900); assert.equal(room.host, 1); later(1200); assert.equal(room.host, 2); a.connect(); later(400); assert.deepEqual([room.host, room.people.length], [2, 2]);
        say(a, {t: 'out', n: 2}); say(a, {t: 'go'}); say(a, {t: 'set', size: 5}); say(a, {t: 'lead', n: 1}); assert.deepEqual([room.people.length, room.phase, room.size, room.host], [2, 'lobby', 2, 2], 'a guest cannot do what the host does');
        say(b, {t: 'lead', n: 1}); assert.equal(room.host, 1); b.cut(); later(9 * 60e3); assert.equal(room.people.length, 2); later(70e3); assert.equal(room.people.length, 1); b.connect(); later(400); say(a, {t: 'out', n: room.people[1].n}); later(200); assert.ok(b.seen.includes('out') && room.people.length === 1);
    }
    { // In a game: a free hero, a taken one, presses too late and too early, pause, reset and undo.
        const {team: [a, b, c], say, room, later} = open(3); say(a, {t: 'go'}); later(1500); say(c, {t: 'take', h: 0}); assert.deepEqual(room.heroes, [1, 2, 3]); say(c, {t: 'bye'}); assert.equal(room.heroes[2], null); say(b, {t: 'take', h: 2}); assert.deepEqual(room.heroes, [1, null, 2]);
        const time = Math.floor((a.clock() - room.base) * ROOM.PACE); say(a, {t: 'k', run: 1, i: 1, at: 0, h: 0, m: 2}); say(a, {t: 'k', run: 1, i: 2, at: 1e6, h: 0, m: 0}); say(b, {t: 'k', run: 1, i: 1, at: time, h: 0, m: 2}); const mine = room.log.filter(([, kind, hero]) => kind === ROOM.KEYS && hero === 0).slice(-2); assert.ok(mine[0][0] === time - ROOM.LATE && mine[1][0] > time && mine[1][0] < time + 50, JSON.stringify([time, mine]));
        const x = one => one.device.match.state.heroes.ember.x; later(1500); a.device.press(2); later(400); a.device.press(0); later(1500); const there = x(a); say(b, {t: 'ask'}); assert.ok(a.seen.includes('ask P1')); say(a, {t: 'reset'}); later(500); assert.ok(x(a) < there); say(a, {t: 'reset'}); later(200); say(a, {t: 'undo'}); later(700); assert.deepEqual([x(a), x(b), a.device.match.state.resets], [there, there, 0], 'back to before the first of two resets'); say(a, {t: 'reset'}); later(5200); say(a, {t: 'undo'}); later(600); assert.ok(x(a) < there, 'after five seconds it stays');
        say(a, {t: 'hold'}); const {stop, log} = room, many = log.length; assert.ok(stop > 0); a.device.press(2); say(a, {t: 'k', run: 1, i: 9, at: stop, h: 0, m: 2}); assert.equal(room.log.length, many, 'nothing counts in a pause'); later(3000); assert.equal(a.device.match.at, stop); say(a, {t: 'on'}); later(100); assert.equal(a.device.match.at, stop); later(2500); assert.ok(a.device.match.at > stop && a.device.match.at === b.device.match.at || Math.abs(a.device.match.at - b.device.match.at) < 4);
        say(b, {t: 'won', run: 1, at: 9, time: 1, gems: 0, falls: 0, resets: 0}); assert.equal(room.phase, 'done'); say(a, {t: 'go', next: true}); assert.deepEqual([room.phase, room.day, room.run], ['play', 1, 2]); say(a, {t: 'end'}); assert.deepEqual([room.phase, room.size], ['lobby', 2]);
    }
    { // Nonsense from a guest and from the host changes nothing that must hold.
        const {all, team: [a, b], room} = open(2, 99), {roll} = all, kinds = ['hi', 'p', 'name', 'again', 'take', 'k', 'mark', 'won', 'ask', 'set', 'go', 'hold', 'on', 'reset', 'undo', 'end', 'lead', 'you', 'constructor', '__proto__', 'toString', 5, null], values = [undefined, null, -1, 0, 1, 2, 3, 1.5, 1e9, NaN, Infinity, '', 'x', 'ember', true, false, [], [1], {}, {at: 1}], any = list => list[Math.floor(roll() * list.length)];
        for (let i = 0; i < 20000; i++) {
            const message = roll() < .03 ? any(values) : {t: any(kinds)}; if (message?.t !== undefined) for (const key of ['v', 'name', 'key', 'size', 'day', 'auto', 'next', 'run', 'i', 'at', 'h', 'm', 'n', 'c', 'sum', 'time', 'gems', 'falls', 'resets']) if (roll() < .5) message[key] = roll() < .3 ? room[key] : any(values);
            all.room.hear(roll() < .5 ? a.line : b.line, message === undefined ? null : wire(message)); if (i % 20 === 0) all.run(all.time + 40);
            assert.ok(['lobby', 'play', 'done'].includes(room.phase) && Number.isInteger(room.size) && room.size >= 1 && room.size <= 5 && Number.isInteger(room.day) && room.day >= 0 && room.day < 7 && room.heroes.length === room.size && room.heroes.every(n => n === null || room.people.some(one => one.n === n)) && new Set(room.heroes.filter(Boolean)).size === room.heroes.filter(Boolean).length && [1, 2].includes(room.host) && Number.isFinite(room.base) && names(room).every(name => name.length <= 19) && room.log.every(([at, kind]) => Number.isInteger(at) && [0, 1, 2].includes(kind)), JSON.stringify([message, {...room, log: room.log.length}]));
        }
    }
    console.log('manners: people, host, pause, reset, late presses and 20,000 senseless messages');
}
function differ(seed, team, {stop, log, from}) { // What is not the same, for the search of a fault.
    const states = team.map(one => one.device.match.state); for (const key in states[0]) { const kinds = states.map(state => JSON.stringify(state[key])); if (key !== 'events' && new Set(kinds).size > 1) console.log(seed, key, kinds.map(text => text.slice(0, 260)).join('\n    ')); }
    console.log('stop', stop, 'copy of', from?.at, 'last events', JSON.stringify(log.slice(-8)), team.map(one => `${one.name} certain to ${one.device.match.sureAt} sum ${one.device.match.sum()}`).join(', '));
}
module.exports = {world, solutions, chaos, manners};
if (require.main === module) {
    const from = Date.now(), first = +(process.argv[3] ?? 1), last = +(process.argv[4] ?? first + 39);
    if (which === 'manners') manners(); else if (which === 'solutions') solutions(+(process.argv[3] ?? 0)); else if (which === 'chaos') chaos(first, last + 1); else { manners(); solutions(0); solutions(1); chaos(1, 41); }
    console.log(`${((Date.now() - from) / 1000).toFixed(1)} s`);
}

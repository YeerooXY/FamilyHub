// node maps.check.cjs: plays every stored map to its end with the stored key presses, and tries the rules one by one.
const assert = require('node:assert/strict'), R = require('../public/rules.js'), S = require('./solve.js'), MAPS = require('../public/maps.js'), PROOFS = require('./proofs.json'), {lengthen} = require('./build.cjs'), {U} = R;
const ROOM = (rows, more = {}) => ({rows, heroes: ['ember'], start: {ember: [2, rows.length - 2]}, doors: {ember: [-9, -9]}, balls: [], pits: [], crates: [], gates: [], lifts: [], lamps: [], gems: [], sources: [], ...more});
const hall = (wide, floor = {}, tall = 6) => { const rows = Array.from({length: tall}, (_, y) => Array.from({length: wide}, (_, x) => x === 0 || x === wide - 1 || y === 0 || y === tall - 1 ? '#' : '.')); for (const [at, tile] of Object.entries(floor)) { const [x, y] = at.split(',').map(Number); rows[y][x] = tile; } return rows.map(row => row.join('')); };
const run = (map, state, keys, steps, test) => { for (let i = 0; i < steps && !test?.(state); i++) R.step(state, map, keys); return state; };
let checks = 0; const check = (name, work) => { work(); checks++; };

check('every map ends with everybody home, the same way each time', () => {
    for (const [size, maps] of Object.entries(MAPS)) maps.forEach((map, i) => {
        const tape = lengthen(map.heroes, PROOFS[size][i]), state = R.start(map); assert.equal(map.heroes.length, +size);
        for (const [hero, keys] of tape) R.step(state, map, {[hero]: keys});
        assert.ok(state.done, `${size} heroes, map ${i + 1}`); assert.ok(state.falls <= 2, `${size} heroes, map ${i + 1} falls`);
        const again = R.start(map); for (const [hero, keys] of tape) R.step(again, map, {[hero]: keys}); assert.deepEqual(again, state);
    });
});
check('the room knows how many maps there are', () => { const {MANY} = require('../public/room.js'); for (const size in MAPS) assert.equal(MANY[size], MAPS[size].length); });
check('every gem can be reached by its hero', () => {
    for (const map of Object.values(MAPS).flat()) map.gems.forEach((gem, i) => { const state = R.start(map); let floor = gem.y; while (map.rows[floor][gem.x] === '.') floor++; state.heroes[gem.who] = R.fresh(gem.x * U + U / 2, floor * U); run(map, state, {[gem.who]: {jump: true}}, 60, now => now.gems[i]); assert.ok(state.gems[i], `${gem.who} ${gem.x},${gem.y}`); });
});
check('maps differ and grow with the team', () => {
    const all = Object.values(MAPS).flat().map(map => map.rows.join('')); assert.equal(new Set(all).size, all.length);
    const area = n => MAPS[n].reduce((sum, map) => sum + map.rows.length * map.rows[0].length, 0) / MAPS[n].length; for (const n of [3, 4, 5]) assert.ok(area(n) > area(n - 1), `${n}`);
});
check('every lane has the pool of its hero, and nobody else gets through it', () => {
    for (const hero of R.NAMES) { const pool = R.HEROES[hero].pool, floor = Object.fromEntries(Array.from({length: 9}, (_, i) => [`${6 + i},5`, pool])); for (const who of R.NAMES) { const map = ROOM(hall(24, floor), {heroes: [who], start: {[who]: [2, 4]}, doors: {[who]: [-9, -9]}}), state = run(map, R.start(map), {[who]: {right: true, jump: true}}, 400, s => s.falls || s.heroes[who].x > 18 * U); assert.equal(state.falls > 0, who !== hero, `${who} in ${hero}'s pool`); } }
});
check('a fall costs only the one who fell, and brings them back to the last safe floor', () => {
    const map = ROOM(hall(24, {'8,5': 'B', '9,5': 'B'}), {heroes: ['ember', 'tide'], start: {ember: [2, 4], tide: [3, 4]}, doors: {ember: [-9, -9], tide: [-9, -9]}}), state = R.start(map);
    run(map, state, {ember: {right: true}}, 200, s => s.falls); assert.equal(state.falls, 1); const tide = {...state.heroes.tide}; run(map, state, {}, 120);
    assert.ok(!state.heroes.ember.back && state.heroes.ember.x > 5 * U && state.heroes.ember.x < 8 * U); assert.equal(state.heroes.tide.x, tide.x); assert.equal(state.resets, 0);
});
check('gates wait for all their signs, plates let go, levers stay', () => {
    const map = ROOM(hall(24), {gates: [{x: 12, top: 1, bottom: 4, needs: ['a', 'b']}], sources: [{id: 'a', kind: 'lever', x: 5, y: 4}, {id: 'b', kind: 'plate', x: 8, y: 4}]}), state = R.start(map);
    run(map, state, {ember: {right: true}}, 200, s => s.heroes.ember.x > 5.5 * U); assert.ok(state.on.a && !state.on.b); run(map, state, {ember: {right: true}}, 200, s => s.heroes.ember.x > 8.4 * U); assert.ok(state.on.b);
    run(map, state, {ember: {right: true}}, 200, s => s.heroes.ember.x > 10 * U); assert.ok(state.on.a && !state.on.b);
});
check('only the red ball runs, only the yellow one jumps high, and two that meet blow up', () => {
    const top = kind => { const map = ROOM(hall(24, {'5,4': '#', '16,4': '#'}, 12).map((row, y) => y === 10 ? `#....#${'.'.repeat(10)}#......#` : y === 4 ? '#' + '.'.repeat(22) + '#' : row), {start: {ember: [8, 10]}, balls: [{kind, x: 14, y: 10, pit: 0}], pits: [{x0: 6, x1: 15, y: 10}]}), state = R.start(map); let high = 11 * U, fast = 0; for (let i = 0; i < 400; i++) { R.step(state, map, {}); high = Math.min(high, state.balls[0].y); fast = Math.max(fast, Math.abs(state.balls[0].vx)); } return {high: (11 * U - high) / U, fast}; };
    const red = top('red'), yellow = top('yellow'), green = top('green'); assert.equal(red.high, 0); assert.ok(red.fast > yellow.fast && red.fast > green.fast, JSON.stringify([red, yellow, green])); assert.ok(yellow.high > 2.5 && green.high > .3 && green.high < yellow.high, JSON.stringify([red, yellow, green]));
    const map = ROOM(hall(24), {start: {ember: [2, 4]}, balls: [{kind: 'red', x: 9, y: 4, pit: 0}, {kind: 'green', x: 9, y: 4, pit: 0}], pits: [{x0: 7, x1: 16, y: 4, breaks: 'wall'}]}), state = R.start(map); R.step(state, map, {}); assert.ok(state.balls.every(ball => ball.mood === 'gone') && state.kept.wall && state.events.some(event => event.what === 'boom'));
});
check('a scale needs exactly its weight', () => {
    const map = ROOM(hall(24), {heroes: ['ember', 'quartz'], start: {ember: [8, 4], quartz: [2, 4]}, doors: {ember: [-9, -9], quartz: [-9, -9]}, sources: [{id: 's', kind: 'scale', x: 8, y: 4, w: 4, target: 3}]}), state = R.start(map);
    run(map, state, {}, 90); assert.ok(!state.on.s); run(map, state, {quartz: {right: true}}, 200, s => s.heroes.quartz.x > 8 * U); run(map, state, {}, 90); assert.ok(state.on.s);
});
check('the short way of moving one hero is the same as the full one', () => {
    const roll = S.random(9); for (let m = 0; m < 12; m++) for (const hero of R.NAMES) {
        const rows = Array.from({length: 13}, (_, y) => Array.from({length: 40}, (_, x) => x < 1 || y < 1 || x > 38 || y > 11 ? '#' : y > 10 || roll() < .12 ? roll() < .75 ? '#' : 'LWAETB^='[Math.floor(roll() * 8)] : '.').join('')), map = ROOM(rows, {heroes: [hero], start: {[hero]: [3, 2]}, doors: {[hero]: [-9, -9]}}), a = R.start(map), b = R.start(map); let keys = {};
        for (let i = 0; i < 600; i++) { if (roll() < .1) keys = {left: roll() < .4, right: roll() < .5, jump: roll() < .5, down: roll() < .1}; R.step(a, map, {[hero]: keys}); R.lone(b, map, hero, keys); assert.deepEqual(b.heroes, a.heroes); }
    }
});
console.log(`${checks} checks passed, ${Object.values(MAPS).flat().length} maps played to the end`);

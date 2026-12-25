// Plays the first room as a person with one keyboard would, and checks the rules on the way: node play.test.cjs
const assert = require('node:assert/strict');
const RULES = require('./rules.js'), ROOM = require('./room.js');
const {U, start, step, reset, copy} = RULES, sq = value => Math.round(value / U * 1000) / 1000;
const game = () => { let state = start(ROOM); const log = [], seen = [];
    const go = keys => { step(state, ROOM, keys); log.push(keys); seen.push(...state.events); };
    const until = (what, keys, test, most = 900) => { for (let i = 0; i < most; i++) { if (test()) return; go(typeof keys === 'function' ? keys() : keys); } assert.fail(`${what}: not within ${most} steps; ${where()}`); };
    const where = () => RULES.NAMES.map(name => `${name} ${sq(state.heroes[name].x).toFixed(2)},${sq(state.heroes[name].y).toFixed(2)}${state.heroes[name].back ? ' fallen' : ''}`).join(' | ') + ' | ' + state.balls.map(ball => `${ball.kind} ${ball.mood} ${sq(ball.x).toFixed(2)}`).join(' | ');
    const to = (name, x, extra = () => ({}), most) => { const right = sq(state.heroes[name].x) < x;
        until(`${name} to ${x}`, () => ({[name]: {right, left: !right, ...extra()}}), () => right ? sq(state.heroes[name].x) >= x : sq(state.heroes[name].x) <= x, most); until(name + ' stops', {}, () => state.heroes[name].vx === 0); };
    const wait = steps => { for (let i = 0; i < steps; i++) go({}); };
    return {get state() { return state; }, set state(value) { state = value; }, log, seen, go, until, to, wait, where, events: what => seen.filter(event => event.what === what).length}; };

// The whole room, one hero at a time.
const g = game(), h = name => g.state.heroes[name];
g.to('quartz', 4.45);
assert.ok(g.state.lit, 'Quartz in the light opens the eye: ' + g.where());
g.wait(35);
assert.equal(g.state.gate, 30);
// Tide through the gate, over the water, to the lever.
g.to('tide', 20.6);
g.go({tide: {use: true}});
assert.ok(g.state.lever, 'the lever is pulled');
assert.equal(g.state.falls, 0);
// Ember up the step to the middle floor, both torches, the red ball into the lava.
g.to('ember', 4.3);
const jump = (name, x, hold = 30) => { let n = 0; g.to(name, x, () => ({jump: n++ < hold})); };
jump('ember', 6.9);
assert.equal(sq(h('ember').y), 13.4, 'Ember on the step: ' + g.where());
jump('ember', 9);
assert.equal(sq(h('ember').y), 11, 'Ember on the middle floor: ' + g.where());
g.to('ember', 21.8);
assert.ok(g.state.balls[0].mood === 'wind', 'the red ball gets angry: ' + g.where());
g.to('ember', 18.5);
g.until('the red ball rolls into the lava', {}, () => g.state.balls[0].mood === 'gone');
assert.equal(g.state.falls, 0, g.where());
g.to('ember', 22.4);
assert.deepEqual(g.state.torches, [true, true]);
g.until('the bridge', {}, () => g.state.bridge === 40);
// Quartz on the left lift, over the acid; the yellow ball jumps at Quartz and lands in it.
g.until('the left lift is down', {}, () => sq(g.state.lifts[0].y) === 16 && g.state.lifts[0].wait > 60, 2000);
g.to('quartz', 2.3);
g.until('Quartz is up', {}, () => sq(h('quartz').y) === 6 && g.state.lifts[0].wait > 0);
g.to('quartz', 6.9);
g.to('quartz', 9.6);
g.until('the yellow ball jumps', {}, () => g.state.balls[1].mood === 'air');
g.to('quartz', 11.6);
g.until('the yellow ball lands in the acid', {}, () => g.state.balls[1].mood === 'gone', 400);
assert.equal(g.state.falls, 0, g.where());
// Quartz over the bridge draws the green ball into the hollow, onto the button.
g.to('quartz', 18.8);
g.until('the green ball holds the button', {}, () => g.state.held && g.state.balls[2].mood !== 'gone');
g.to('quartz', 17.4);
let held30 = 0;
g.to('quartz', 22.9, () => ({jump: sq(h('quartz').x) > 19.5 && held30++ < 30}));
g.to('quartz', 26.1);
assert.ok(RULES.atDoor(g.state, ROOM, 'quartz'), g.where());
// Ember and Tide on the right lift, from two floors.
g.to('ember', 26.4);
g.to('tide', 26.8);
g.until('the right lift is down', {}, () => sq(g.state.lifts[1].y) === 16 && g.state.lifts[1].wait > 60, 3000);
g.to('tide', 28.6);
g.until('the right lift is at the middle', {}, () => sq(g.state.lifts[1].y) === 11 && g.state.lifts[1].wait > 60);
g.to('ember', 29.6);
g.until('both are up', {}, () => sq(h('ember').y) === 6 && sq(h('tide').y) === 6 && g.state.lifts[1].wait > 60);
g.to('tide', 24.7);
g.until('Ember at the door', {ember: {left: true}}, () => g.state.done);
assert.ok(g.state.done, 'solved: ' + g.where());
assert.equal(g.state.falls, 0);
console.log(`solved in ${(g.state.time / 60).toFixed(0)} seconds, ${g.state.gems.filter(Boolean).length} of ${ROOM.gems.length} gems`);

// The same presses give the same room, also after a trip through text (as between two devices).
let again = start(ROOM);
g.log.forEach((keys, at) => { step(again, ROOM, keys); if (at % 500 === 0) again = JSON.parse(JSON.stringify(again)); });
assert.equal(JSON.stringify(again), JSON.stringify(g.state), 'the same presses give the same room');
const whole = value => typeof value === 'number' ? Number.isInteger(value) : value === null || typeof value !== 'object' || Object.values(value).every(whole);
assert.ok(whole(g.state), 'whole numbers only');

// Each pool takes the two others and carries its own hero; nobody crosses the black one without the bridge.
const drop = (name, x, y) => { const one = game(); Object.assign(one.state.heroes[name], {x: Math.round(x * U), y: Math.round(y * U)}); one.state.balls.forEach(ball => ball.mood = 'gone'); one.wait(90); return one; };
for (const [pool, x, y, own] of [['lava', 17, 10], ['water', 15, 15], ['acid', 10.5, 5], ['black', 17, 5]].map(([kind, x, y]) => [kind, x, y, RULES.NAMES.find(name => RULES.HEROES[name].pool === kind)]))
    for (const name of RULES.NAMES) assert.equal(drop(name, x, y).state.falls, name === own ? 0 : 1, `${name} in ${pool}`);

// Every gem can be reached by somebody who can be there.
[['ember', 6.9, 13.4], ['tide', 15, 16], ['ember', 17, 11], ['tide', 25.9, 16], ['quartz', 10.5, 6], ['quartz', 2.3, 6]].forEach(([name, x, y], at) => {
    const one = game(), hero = one.state.heroes[name]; one.state.balls.forEach(ball => ball.mood = 'gone'); if (at === 5) one.state.lifts[0].y = y * U;
    Object.assign(hero, {x: Math.round(x * U), y: Math.round(y * U)}); one.wait(3); for (let i = 0; i < 50; i++) one.go({[name]: {jump: true}});
    assert.ok(one.state.gems[at] && !one.state.falls, `gem ${at + 1} by ${name}: ${one.where()}`);
});

// Nobody jumps over the wide pools, however well they run up.
const leap = (name, from, y, edge, far) => { for (let hold = 5; hold <= 40; hold += 5) for (let off = 0; off < 40; off++) {
    const one = game(), hero = one.state.heroes[name]; Object.assign(hero, {x: Math.round(from * U), y: y * U}); one.state.balls.forEach(ball => ball.mood = 'gone'); one.state.gate = 30; one.state.lit = false;
    let since = -1;
    for (let i = 0; i < 260 && !hero.back; i++) { one.state.gate = 30; if (since < 0 && sq(hero.x) > edge - 1.2 + off * .05) since = 0; one.go({[name]: {right: true, jump: since >= 0 && since++ < hold}}); if (sq(hero.x) > far + .4 && hero.ground && sq(hero.y) === y) return true; }
} return false; };
assert.equal(leap('tide', 8.6, 11, 13, 21), false, 'Tide jumps over the lava');
assert.equal(leap('ember', 9.6, 16, 11, 19), false, 'Ember jumps over the water');
assert.equal(leap('quartz', 13, 6, 15, 19), false, 'Quartz jumps over the black pool');

// Who can climb the step, and the shut gate.
const climbs = name => { const one = game(); one.to(name, 4.3); let n = 0; for (let i = 0; i < 60; i++) one.go({[name]: {right: true, jump: n++ < 30}}); return sq(one.state.heroes[name].y) === 13.4; };
assert.deepEqual(RULES.NAMES.map(climbs), [true, true, false]);
const shut = game(); for (let i = 0; i < 300; i++) shut.go({tide: {right: true}}); assert.ok(sq(shut.state.heroes.tide.x) < 8.6, 'the gate is shut without light');
// Ember and Tide are in the way of the light. The gate waits for whoever stands in it and then closes.
const shade = game(); shade.to('quartz', 4.45); shade.to('ember', 6); assert.equal(shade.state.lit, false, 'Ember stands in the light');
const held = game(); held.to('quartz', 4.45); held.wait(40); held.to('tide', 8.8); held.to('quartz', 3); held.wait(200); assert.ok(held.state.gate > 20 && !held.state.lit, 'the gate waits'); held.to('tide', 10); held.wait(70); assert.equal(held.state.gate, 0);

// Touching a ball sends a hero back to the start after a moment; the others stay. The green ball never leaves its floor.
const touch = game(); Object.assign(touch.state.heroes.ember, {x: 23 * U, y: 6 * U}); touch.wait(120); assert.equal(touch.events('spikes'), 1); assert.equal(sq(touch.state.heroes.ember.x), ROOM.start.ember[0]);
const edge = game(); Object.assign(edge.state.heroes.ember, {x: Math.round(29 * U), y: 6 * U}); edge.state.lifts[1].y = 6 * U; edge.wait(400); assert.equal(edge.state.balls[2].mood, 'idle'); assert.ok(sq(edge.state.balls[2].x) < 27 && edge.state.heroes.ember.back === 0, edge.where());

// Without the lever the lifts stand still, so Ember has no way down to it from the lava side.
const alone = game(); Object.assign(alone.state.heroes.ember, {x: 24 * U, y: 11 * U}); alone.state.balls[0].mood = 'gone'; for (let i = 0; i < 300 && !alone.state.falls; i++) alone.go({ember: {right: true}}); assert.equal(alone.state.falls, 1, alone.where());

// Reset puts the room back and counts; a copy from before is the undo.
const kept = copy(g.state), fresh = reset(g.state, ROOM);
assert.ok(!fresh.done && fresh.resets === 1 && fresh.time === g.state.time && !fresh.lever && sq(fresh.heroes.tide.x) === 2.5);
assert.deepEqual(kept, copy(g.state));
console.log('rules passed');

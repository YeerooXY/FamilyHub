// The rules: a map, one to five heroes, 42 steps a second (PACE in room.js). Whole numbers only, so every device gets the same result from the same
// presses. The state is plain data that can be copied, sent and put back. A map is made of squares; things stand in a square.
(root => {
    const U = 4096, GRAVITY = 50, FALL = 1000, int = Math.trunc, u = squares => Math.round(squares * U), down = Math.floor;
    const HEROES = {
        ember: {speed: 512, jump: 1145, pool: 'L', weight: 1},               // runs fastest
        tide: {speed: 430, jump: 1312, pool: 'W', weight: 1},                // jumps highest
        quartz: {speed: 380, jump: 970, pool: 'A', weight: 2, heavy: true},  // heavy: pushes stone, holds heavy plates
        volt: {speed: 470, jump: 1145, pool: 'E', weight: 1},                // closes circuits
        gale: {speed: 430, jump: 1145, pool: 'T', weight: 1, glide: 380},    // glides while jump is held
    };
    const POOLS = {L: 'ember', W: 'tide', A: 'quartz', E: 'volt', T: 'gale', B: null};
    const HALF = u(.34), TALL = u(.9), BALL = u(.4), BALL_TALL = u(.84), FOOT = u(.12), CRATE = u(.48), CRATE_FOOT = u(.3);
    const COYOTE = 6, EARLY = 7, BACK = 45, SHIELD = 70, ROOMY = u(1), OPEN = 20, LIFT = 180, REST = 70;

    const cell = (map, x, y) => map.rows[y]?.[x] ?? '#';
    const feet = y => (y + 1) * U, middle = x => x * U + U / 2;
    const met = (gate, on) => gate.any ? gate.needs.some(id => on[id]) : gate.needs.every(id => on[id]);

    function start(map) {
        const heroes = {};
        for (const name of map.heroes) { const [x, y] = map.start[name]; heroes[name] = fresh(middle(x), feet(y)); }
        return {
            tick: 0, time: 0, falls: 0, resets: 0, done: false, heroes,
            balls: map.balls.map(ball => ({kind: ball.kind, x: middle(ball.x), y: feet(ball.y), vx: 0, vy: 0, mood: 'idle', wait: 0, face: -1, ground: true})),
            crates: map.crates.map(crate => ({x: middle(crate.x), y: feet(crate.y), vx: 0, vy: 0, push: 0, ground: true})),
            on: Object.fromEntries(map.lamps.map(lamp => [lamp.id, lamp.start])), kept: {}, flips: {}, pressed: {}, weigh: {},
            gates: map.gates.map(() => 0), lifts: map.lifts.map(lift => ({y: feet(lift.bottom), up: true, wait: REST})), gems: map.gems.map(() => false), events: [],
        };
    }
    const fresh = (x, y) => ({x, y, vx: 0, vy: 0, ground: true, face: 1, late: 0, early: 0, rising: false, held: false, back: 0, shield: 0, still: 0, safe: [x, y], drop: 0, fell: 0, numb: 0});

    // The part of a gate that is still shut. It opens upwards.
    const shut = (gate, open) => ({l: gate.x * U, r: (gate.x + 1) * U, t: gate.top * U, b: gate.top * U + int((gate.bottom + 1 - gate.top) * U * (OPEN - open) / OPEN)});

    // Moves a body sideways, then up or down. foot: how much of its width has to stand on something. Returns the wall or crate it ran into.
    function move(map, state, body, half, tall, foot, pool, self) {
        const side = body.x, from = body.y;
        let hit = null;
        body.x += body.vx;
        const top = down((body.y - tall) / U), low = down((body.y - 1) / U), things = [];
        map.gates.forEach((gate, at) => { if (state.gates[at] < OPEN && Math.abs(gate.x * U - body.x) < 3 * U) things.push(shut(gate, state.gates[at])); });
        state.crates.forEach((crate, at) => { if (crate !== self && Math.abs(crate.x - body.x) < 3 * U) things.push({l: crate.x - CRATE, r: crate.x + CRATE, t: crate.y - U, b: crate.y, crate: at}); });
        const solid = (x, y) => { const tile = cell(map, x, y); return tile === '#' || pool !== null && tile === pool; };
        if (body.vx) {
            const right = body.vx > 0, column = down((right ? body.x + half - 1 : body.x - half) / U);
            for (let y = top; y <= low; y++) if (solid(column, y)) { body.x = right ? column * U - half : (column + 1) * U + half; hit = {wall: true}; break; }
            for (const thing of things) {
                if (body.y <= thing.t || body.y - tall >= thing.b || body.x + half <= thing.l || body.x - half >= thing.r) continue;
                if (right && side + half <= thing.l) { body.x = thing.l - half; hit = thing; } else if (!right && side - half >= thing.r) { body.x = thing.r + half; hit = thing; }
            }
        }
        body.y += body.vy;
        body.ground = false;
        const l = down((body.x - foot) / U), r = down((body.x + foot - 1) / U);
        if (body.vy >= 0) {
            const row = down((body.y - 1) / U);
            if (from <= row * U) for (let x = l; x <= r; x++) if (solid(x, row) || cell(map, x, row) === '=' && !body.drop) { body.y = row * U; body.vy = 0; body.ground = true; break; }
        } else {
            const row = down((body.y - tall) / U);
            for (let x = l; x <= r; x++) if (solid(x, row)) { body.y = (row + 1) * U + tall; body.vy = 0; break; }
        }
        for (const thing of things) {
            if (body.x + foot <= thing.l || body.x - foot >= thing.r) continue;
            if (body.vy >= 0 && from <= thing.t && body.y > thing.t) { body.y = thing.t; body.vy = 0; body.ground = true; }
            else if (body.vy < 0 && from - tall >= thing.b && body.y - tall < thing.b) { body.y = thing.b + tall; body.vy = 0; }
        }
        map.lifts.forEach((lift, at) => {
            const {y} = state.lifts[at];
            if (body.vy < 0 || body.x + foot <= lift.x * U || body.x - foot >= (lift.x + lift.w) * U || from > y || body.y < y) return;
            body.y = y; body.vy = 0; body.ground = true;
        });
        return hit;
    }

    /** One step. keys: {ember: {left, right, jump, down}, ...}; a hero without keys stands still. */
    function step(state, map, keys = {}) {
        state.events = [];
        if (state.done) return state;
        const say = (what, who) => state.events.push(who ? {what, who} : {what}), names = map.heroes;
        state.tick++; state.time++;

        // A lift runs while it has power and goes back down without it. It carries whoever stands on it.
        map.lifts.forEach((lift, at) => {
            const one = state.lifts[at], before = one.y, power = met(lift, state.on), bottom = feet(lift.bottom), top = feet(lift.top);
            if (power && one.wait > 0) one.wait--;
            else {
                const goal = power && one.up ? top : bottom, gap = goal - one.y;
                one.y = Math.abs(gap) <= LIFT ? goal : one.y + Math.sign(gap) * LIFT;
                if (one.y === goal && before !== goal) { one.up = goal === bottom; one.wait = REST; }
                if (!power) one.up = true;
            }
            for (const name of names) {
                const hero = state.heroes[name];
                if (!hero.back && hero.vy >= 0 && hero.x + HALF > lift.x * U && hero.x - HALF < (lift.x + lift.w) * U && (hero.y === before || hero.y < before && hero.y >= one.y)) hero.y = one.y;
            }
        });

        for (const name of names) moveHero(state, map, name, keys[name] ?? {}, say);
        state.crates.forEach((crate, at) => moveCrate(state, map, crate, map.crates[at], say));
        state.balls.forEach((ball, at) => moveBall(state, map, ball, map.balls[at], say));
        // Two spiky balls that touch blow each other up, and the cracked wall of their pit with them.
        for (let a = 0; a < state.balls.length; a++) for (let b = a + 1; b < state.balls.length; b++) {
            const one = state.balls[a], two = state.balls[b];
            if (one.mood === 'gone' || two.mood === 'gone' || Math.abs(one.x - two.x) > 2 * BALL || Math.abs(one.y - two.y) > BALL_TALL) continue;
            one.mood = two.mood = 'gone'; say('boom');
            const {pit} = map.balls[a]; if (map.pits[pit].breaks) state.kept[map.pits[pit].breaks] = true;
        }
        power(state, map, say);

        // A gate opens quickly, closes slowly and waits for whoever stands in it.
        map.gates.forEach((gate, at) => {
            if (met(gate, state.on)) { if (state.gates[at] < OPEN && (state.gates[at] += 2) >= OPEN) say('open'); return; }
            if (!state.gates[at] || state.tick % 2) return;
            const inside = names.some(name => { const one = state.heroes[name]; return !one.back && one.x + HALF > gate.x * U && one.x - HALF < (gate.x + 1) * U && one.y > gate.top * U && one.y <= (gate.bottom + 1) * U; });
            if (!inside) state.gates[at]--;
        });
        map.gems.forEach((gem, at) => {
            const one = state.heroes[gem.who];
            if (!state.gems[at] && !one.back && Math.abs(one.x - middle(gem.x)) < u(.65) && Math.abs(one.y - TALL / 2 - gem.y * U - U / 2) < u(.75)) { state.gems[at] = true; say('gem', gem.who); }
        });
        if (names.every(name => home(state, map, name))) { state.done = true; say('done'); }
        return state;
    }

    /** Only the hero, for a map without anything that moves. The same movement as step(), and much quicker. */
    const nobody = () => {};
    const lone = (state, map, name, keys) => moveHero(state, map, name, keys, nobody);

    const home = (state, map, name) => { const one = state.heroes[name], [x, y] = map.doors[name]; return !one.back && one.ground && Math.abs(one.x - middle(x)) < u(.45) && one.y === feet(y); };

    function moveHero(state, map, name, keys, say) {
        const one = state.heroes[name], kind = HEROES[name];
        if (one.back) { // Fallen: back on the last safe floor after a moment. Nobody else has to wait and nothing else changes.
            if (--one.back === 0) { const [x, y] = one.safe; Object.assign(one, fresh(x, y), {shield: SHIELD, fell: one.fell, numb: -1}); }
            return;
        }
        if (one.shield) one.shield--;
        // A key that was still held when the hero came back counts only after it was let go, so nobody runs into the same spikes again.
        if (one.numb) {
            const bits = (keys.left ? 1 : 0) | (keys.right ? 2 : 0) | (keys.jump ? 4 : 0); if (one.numb < 0) one.numb = bits;
            if (bits & ~one.numb) one.numb = 0; else if (one.numb &= bits) keys = {};
        }
        const way = (keys.right ? 1 : 0) - (keys.left ? 1 : 0), push = int(kind.speed / (one.ground ? 6 : 9));
        one.vx += Math.max(-push, Math.min(push, way * kind.speed - one.vx));
        if (way) one.face = way;
        // A press a little too early or a little too late still jumps. Letting go early makes a small jump.
        one.late = one.ground ? COYOTE : Math.max(0, one.late - 1);
        one.early = keys.jump && !one.held ? EARLY : Math.max(0, one.early - 1);
        one.held = !!keys.jump;
        one.drop = keys.down ? 8 : Math.max(0, one.drop - 1);
        if (one.early && one.late) { one.vy = -kind.jump; one.early = one.late = 0; one.rising = true; say('jump', name); }
        if (one.rising && !keys.jump && one.vy < 0) { one.vy = int(one.vy / 2); one.rising = false; }
        if (one.vy >= 0) one.rising = false;
        one.vy = Math.min(kind.glide && keys.jump && one.vy > 0 ? kind.glide : FALL, one.vy + GRAVITY);
        const hit = move(map, state, one, HALF, TALL, HALF, kind.pool, null);
        if (hit?.crate !== undefined && one.ground && way && (map.crates[hit.crate].kind !== 'stone' || kind.heavy)) state.crates[hit.crate].push = way;

        const under = cell(map, down(one.x / U), down(one.y / U)), pit = map.pits.find(({x0, x1, y}) => one.x > x0 * U && one.x < (x1 + 1) * U && Math.abs(one.y - feet(y)) < 4 * U);
        // The last safe floor: plain ground, outside a pit and a square away from spikes and pools, stood or walked on for a moment.
        const gate = map.gates.some(({x, top, bottom}) => Math.abs(middle(x) - one.x) < U && one.y > top * U && one.y <= (bottom + 1) * U);
        const crate = state.crates.some(({x, y}) => Math.abs(x - one.x) < u(1.2) && Math.abs(y - one.y) < u(1.2));
        let danger = false; for (let x = down((one.x - ROOMY) / U); x <= down((one.x + ROOMY - 1) / U); x++) { const y = down(one.y / U), floor = cell(map, x, y); if (cell(map, x, y - 1) === '^' || floor === '^' || floor in POOLS && floor !== kind.pool) danger = true; }
        one.still = one.ground && !danger && under === '#' && one.y % U === 0 && !pit && !gate && !crate ? one.still + 1 : 0;
        if (one.still >= 8) one.safe = [one.x, one.y];

        const fall = why => { one.back = BACK; one.vx = one.vy = 0; one.fell++; state.falls++; say(why, name); };
        for (let x = down((one.x - HALF) / U); x <= down((one.x + HALF - 1) / U); x++) {
            const y = down((one.y - 1) / U), tile = cell(map, x, y);
            if (tile in POOLS && tile !== kind.pool && one.y > y * U + u(.15)) return fall('pool');
            if (tile === '^' && one.y > y * U + u(.35)) return fall('spikes');
        }
        if (!one.shield && state.balls.some(ball => ball.mood !== 'gone' && Math.abs(ball.x - one.x) < int((HALF + BALL) * 4 / 5) && one.y > ball.y - int(BALL_TALL * 4 / 5) && one.y - int(TALL * 4 / 5) < ball.y)) return fall('ball');
    }

    // A crate moves while it is pushed. A round stone rolls on until something stops it. Both fill a hole in the floor.
    function moveCrate(state, map, crate, {kind, x: first, y: level}, say) {
        const round = kind === 'round';
        if (round) { if (crate.push) crate.vx = crate.push * 230; } else crate.vx = crate.push * 170;
        crate.push = 0;
        if (!crate.vx && crate.ground && crate.vy === 0) return;
        crate.vy = Math.min(FALL, crate.vy + GRAVITY);
        if (!crate.ground) { crate.vx = 0; crate.x = middle(down(crate.x / U)); }
        const air = !crate.ground;
        if (move(map, state, crate, CRATE, U, CRATE_FOOT, null, crate)) crate.vx = 0;
        if (air && crate.ground) { crate.vx = 0; say('thud'); if (map.one && crate.y > feet(level) && !map.sources.some(it => it.kind === 'plate' && it.x === down(crate.x / U) && feet(it.y) === crate.y)) say('lost'); } // In a hole without a plate it is of no use any more.
        if (!(map.one && round) && crate.x < middle(first)) { crate.x = middle(first); crate.vx = 0; } // It never goes back past its first place, so it cannot get stuck in a corner.
        if (round && crate.vx) state.balls.forEach(ball => { if (ball.mood !== 'gone' && Math.abs(ball.x - crate.x) < BALL + CRATE && Math.abs(ball.y - crate.y) < U) { ball.mood = 'gone'; say('squash'); } });
    }

    function moveBall(state, map, ball, {pit}, say) {
        if (ball.mood === 'gone') return;
        const {x0, x1} = map.pits[pit], left = x0 * U + BALL, right = (x1 + 1) * U - BALL;
        const prey = map.heroes.map(name => state.heroes[name]).filter(one => !one.back && !one.shield && one.x > (x0 - .4) * U && one.x < (x1 + 1.4) * U && Math.abs(one.y - ball.y) < 4 * U)
            .sort((a, b) => Math.abs(a.x - ball.x) - Math.abs(b.x - ball.x))[0];
        const far = prey ? Math.abs(prey.x - ball.x) : 0;
        if (ball.wait > 0) ball.wait--;
        if (ball.kind === 'red') {
            // Fast, cannot jump. Shakes, then rolls faster and faster and cannot turn or stop: the edge of its pit dazes it.
            if (ball.mood === 'idle' && !ball.wait && prey) { ball.mood = 'wind'; ball.wait = 24; ball.face = Math.sign(prey.x - ball.x) || 1; say('angry'); }
            else if (ball.mood === 'wind' && !ball.wait) ball.mood = 'roll';
            else if (ball.mood === 'dazed' && !ball.wait) ball.mood = 'idle';
            if (ball.mood === 'roll') ball.vx = ball.face * Math.min(620, Math.abs(ball.vx) + 16);
        } else if (ball.kind === 'yellow') {
            // Jumps to where its prey was when it left the ground, and at once at whoever jumps over it. Run below it while it is in the air.
            if (ball.mood === 'idle' && prey && !prey.ground && far < u(2.4)) { ball.mood = 'crouch'; ball.wait = 4; }
            else if (ball.mood === 'idle' && !ball.wait && prey) { ball.mood = 'crouch'; ball.wait = 26; }
            else if (ball.mood === 'crouch' && !ball.wait) { ball.mood = 'air'; ball.vy = -1150; ball.vx = prey ? Math.max(-560, Math.min(560, int((prey.x - ball.x) / 44))) : 0; ball.face = Math.sign(ball.vx) || ball.face; say('leap'); }
            else if (ball.mood === 'air' && ball.ground && ball.vy === 0) { ball.mood = 'idle'; ball.wait = 45; ball.vx = 0; }
        } else {
            // Neither fast nor a jumper: walks after its prey and hops when it is close.
            ball.vx = prey && far > 200 ? Math.sign(prey.x - ball.x) * 170 : 0;
            if (ball.vx) ball.face = Math.sign(ball.vx);
            if (prey && ball.ground && !ball.wait && far < u(2.6)) { ball.vy = -640; ball.wait = 70; }
        }
        ball.vy = Math.min(FALL, ball.vy + GRAVITY);
        const hit = move(map, state, ball, BALL, BALL_TALL, FOOT, null, null), edge = ball.x < left || ball.x > right;
        if (edge) { ball.x = Math.max(left, Math.min(right, ball.x)); }
        if ((hit || edge) && ball.kind === 'red' && ball.mood === 'roll') { ball.mood = 'dazed'; ball.wait = 110; ball.vx = 0; say('bump'); }
    }

    // What is switched on now: things that stay on once done, plates and spots that work while held, scales, and lamps that switches flip.
    function power(state, map, say) {
        const alive = map.heroes.filter(name => !state.heroes[name].back), was = state.on, on = {};
        for (const it of map.sources) {
            const x = middle(it.x), y = feet(it.y);
            if (state.kept[it.id]) { on[it.id] = true; continue; }
            const at = alive.filter(name => { const one = state.heroes[name]; return Math.abs(one.x - x) < u((it.w ?? 1) / 2) && (it.kind === 'plate' || it.kind === 'scale' || it.kind === 'switch' ? one.ground && one.y === y : Math.abs(one.y - y) < u(.9)); });
            if (it.kind === 'plate') on[it.id] = at.some(name => HEROES[name].weight >= (it.heavy ? 2 : 1)) || state.crates.some(crate => crate.y === y && Math.abs(crate.x - x) < u(.35));
            else if (it.kind === 'scale') {
                const sum = at.reduce((all, name) => all + HEROES[name].weight, 0), old = state.weigh[it.id];
                state.weigh[it.id] = {sum, steps: sum === it.target ? (old?.steps ?? 0) + 1 : 0};
                if (state.weigh[it.id].steps >= 45) { on[it.id] = state.kept[it.id] = true; say('balance'); }
            } else if (it.kind === 'switch') {
                const pressed = at.length > 0;
                if (pressed && !state.pressed[it.id]) { state.flips[it.id] = !state.flips[it.id]; say('flip', at[0]); }
                state.pressed[it.id] = pressed;
            } else if (it.kind !== 'boom') {
                const who = at.find(name => !it.who || it.who === name);
                on[it.id] = !!who;
                if (who && !it.hold) { state.kept[it.id] = true; say(it.kind, who); }
            }
        }
        for (const lamp of map.lamps) on[lamp.id] = lamp.by.reduce((lit, id) => lit !== !!state.flips[id], lamp.start);
        for (const id in on) if (!!was[id] !== on[id]) { if (on[id]) say('on'); }
        state.on = on;
    }

    /** Everything back to the start of the map. The clock goes on, and it counts as a reset. */
    const reset = (state, map) => ({...start(map), time: state.time, falls: state.falls, resets: state.resets + 1});

    const RULES = {U, HALF, TALL, HEROES, POOLS, OPEN, NAMES: Object.keys(HEROES), start, step, lone, reset, move, met, home, cell, feet, middle, fresh, copy: state => JSON.parse(JSON.stringify(state))};
    if (typeof module === 'object') module.exports = RULES; else root.RULES = RULES;
})(globalThis);

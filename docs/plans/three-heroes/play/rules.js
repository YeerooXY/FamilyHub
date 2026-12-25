// The rules of the game: a room, three heroes, three spiky balls, 60 steps a second. Whole numbers only, so every device gets the same
// result from the same key presses. The state is plain data: it can be copied, sent and put back.
(root => {
    const U = 4096; // one square
    const GRAVITY = 50, FALL = 1000;
    const HEROES = {
        ember: {speed: 512, jump: 1090, pool: 'lava'},   // 7.5 squares a second, jumps 2.9 squares
        tide: {speed: 430, jump: 1264, pool: 'water'},   // 6.3 and 3.9
        quartz: {speed: 341, jump: 882, pool: 'acid', heavy: true}, // 5 and 1.9
    };
    const NAMES = Object.keys(HEROES);
    const HALF = Math.round(.34 * U), TALL = Math.round(.9 * U);
    const BALL = Math.round(.4 * U), BALL_TALL = Math.round(.84 * U), FOOT = Math.round(.12 * U);
    const COYOTE = 6, EARLY = 7, BACK = 48;
    const LIFT = 210, REST = 80; // three squares a second, and a stop of 1.3 seconds
    const int = Math.trunc, u = squares => Math.round(squares * U);
    const box = ([x, y, w, h]) => ({l: u(x), t: u(y), r: u(x + w), b: u(y + h)});

    // Everything that never changes in a room, measured once.
    const cache = new WeakMap();
    function shape(room) {
        if (cache.has(room)) return cache.get(room);
        const made = {
            solids: [...room.solids, ...room.glass].map(box), dark: room.solids.map(box),
            pools: room.pools.map(({kind, at: [x, y, w]}) => ({kind, l: u(x), t: u(y), r: u(x + w), b: u(y + .75)})),
            gate: box(room.gate), bridge: box([...room.bridge, .3]), button: {l: u(room.button[0]), t: u(room.button[1]), r: u(room.button[0] + room.button[2])},
            lifts: room.lifts.map(lift => ({l: u(lift.x), r: u(lift.x + lift.w), stops: lift.stops.map(u)})),
        };
        cache.set(room, made);
        return made;
    }

    function start(room) {
        const heroes = {};
        for (const name of NAMES) heroes[name] = hero(room, name);
        return {
            tick: 0, time: 0, falls: 0, resets: 0, done: false, heroes,
            balls: room.balls.map(({kind, at: [x, y]}) => ({kind, x: u(x), y: u(y), vx: 0, vy: 0, mood: 'idle', wait: 0, face: -1})),
            lit: false, gate: 0, lever: false, lifts: room.lifts.map(lift => ({y: u(lift.stops[0]), to: 1, way: 1, wait: 60})),
            torches: room.torches.map(() => false), bridge: 0, held: false, gems: room.gems.map(() => false), beam: [], events: [],
        };
    }

    function hero(room, name) {
        const [x, y] = room.start[name];
        return {x: u(x), y: u(y), vx: 0, vy: 0, ground: true, lift: -1, wading: false, face: 1, late: 0, early: 0, rising: false, used: false, back: 0};
    }

    // What stops a body now: walls, the closed part of the gate, the finished bridge, and for a hero the surface of the right pool.
    function walls(state, room, pool) {
        const map = shape(room), all = [...map.solids];
        const shut = map.gate.b - int((map.gate.b - map.gate.t) * state.gate / 30);
        if (shut > map.gate.t) all.push({...map.gate, b: shut});
        if (state.bridge >= 40) all.push(map.bridge);
        if (pool) for (const one of map.pools) if (one.kind === pool) all.push(one);
        return all;
    }

    // Moves a body: first sideways, then up or down. foot is how much of its width has to stand on something.
    function move(body, half, tall, foot, stops, platforms) {
        const from = body.y, side = body.x;
        body.x += body.vx;
        let hit = 0;
        for (const wall of stops) {
            if (body.y <= wall.t || body.y - tall >= wall.b || body.x + half <= wall.l || body.x - half >= wall.r) continue;
            // Only a wall it was beside before: a ball that tips over an edge still overlaps the floor it leaves.
            if (body.vx > 0 && side + half <= wall.l) { body.x = wall.l - half; hit = 1; } else if (body.vx < 0 && side - half >= wall.r) { body.x = wall.r + half; hit = -1; }
        }
        body.y += body.vy;
        body.ground = false; body.lift = -1;
        for (const wall of stops) {
            if (body.x + foot <= wall.l || body.x - foot >= wall.r || body.y <= wall.t || body.y - tall >= wall.b) continue;
            if (body.vy >= 0 && from <= wall.t) { body.y = wall.t; body.vy = 0; body.ground = true; }
            else if (body.vy < 0 && from - tall >= wall.b) { body.y = wall.b + tall; body.vy = 0; }
        }
        platforms.forEach((lift, at) => {
            if (body.vy < 0 || body.x + foot <= lift.l || body.x - foot >= lift.r || from > lift.y || body.y < lift.y) return;
            body.y = lift.y; body.vy = 0; body.ground = true; body.lift = at;
        });
        return hit;
    }

    const near = (a, b, dx, dy) => Math.abs(a.x - b.x) < dx && Math.abs(a.y - b.y) < dy;

    /** One sixtieth of a second. keys: {ember: {left, right, jump, use}, ...}; a hero without keys stands still. */
    function step(state, room, keys = {}) {
        state.events = [];
        if (state.done) return state;
        const map = shape(room), say = (what, who) => state.events.push(who ? {what, who} : {what});
        state.tick++; state.time++;

        // Lifts carry whoever stands on them. They run once the lever is pulled.
        const platforms = state.lifts.map((lift, at) => ({l: map.lifts[at].l, r: map.lifts[at].r, y: lift.y}));
        if (state.lever) state.lifts.forEach((lift, at) => {
            const {stops} = map.lifts[at], before = lift.y;
            if (lift.wait > 0) { lift.wait--; return; }
            const goal = stops[lift.to], gap = goal - lift.y;
            lift.y = Math.abs(gap) <= LIFT ? goal : lift.y + Math.sign(gap) * LIFT;
            if (lift.y === goal) {
                lift.wait = REST;
                if (lift.to + lift.way < 0 || lift.to + lift.way >= stops.length) lift.way = -lift.way;
                lift.to += lift.way;
            }
            platforms[at].y = lift.y;
            for (const name of NAMES) {
                const one = state.heroes[name];
                if (one.back || one.vy < 0 || one.x + HALF <= platforms[at].l || one.x - HALF >= platforms[at].r) continue;
                if (one.lift === at || one.y <= before && one.y >= lift.y) one.y = lift.y;
            }
        });

        for (const name of NAMES) moveHero(state, room, map, name, keys[name] ?? {}, platforms, say);
        state.balls.forEach(ball => moveBall(state, room, map, ball, say));

        // The light runs left from the lamp. Quartz bends it up; everyone else is in its way.
        const lamp = {x: u(room.lamp[0]), y: u(room.lamp[1])}, eye = {x: u(room.eye[0]), y: u(room.eye[1])};
        const alive = NAMES.filter(name => !state.heroes[name].back);
        const across = alive.filter(name => { const one = state.heroes[name]; return one.x < lamp.x && one.y > lamp.y && one.y - TALL < lamp.y; }).sort((a, b) => state.heroes[b].x - state.heroes[a].x)[0];
        const stop = Math.max(...map.dark.filter(wall => wall.r <= lamp.x && wall.t < lamp.y && wall.b > lamp.y).map(wall => wall.r));
        const was = state.lit;
        state.lit = false;
        if (across !== 'quartz') state.beam = [[lamp.x, lamp.y], [across ? state.heroes[across].x + HALF : stop, lamp.y]];
        else {
            const {x} = state.heroes.quartz;
            let top = Math.max(...map.dark.filter(wall => wall.l < x && wall.r > x && wall.b <= lamp.y).map(wall => wall.b));
            for (const name of alive) { const one = state.heroes[name]; if (name !== 'quartz' && Math.abs(one.x - x) < HALF && one.y < lamp.y) top = Math.max(top, one.y); }
            state.beam = [[lamp.x, lamp.y], [x, lamp.y], [x, top]];
            state.lit = top <= eye.y && Math.abs(x - eye.x) < u(.5);
        }
        if (state.lit !== was) say(state.lit ? 'lit' : 'dark');

        // The gate opens in half a second and closes in one. It waits for whoever stands in it.
        const between = alive.some(name => { const one = state.heroes[name]; return one.x + HALF > map.gate.l && one.x - HALF < map.gate.r && one.y > map.gate.t; });
        if (state.lit) state.gate = Math.min(30, state.gate + 1);
        else if (!between && state.tick % 2 === 0) state.gate = Math.max(0, state.gate - 1);

        if (state.torches.every(Boolean) && state.bridge < 40 && ++state.bridge === 40) say('bridge');
        const heavy = body => body.y >= map.button.t - 8 && body.x > map.button.l && body.x < map.button.r;
        const held = state.balls.some(ball => ball.mood !== 'gone' && heavy(ball)) || !state.heroes.quartz.back && heavy(state.heroes.quartz);
        if (held !== state.held) { state.held = held; say(held ? 'open' : 'shut'); }
        room.gems.forEach(([x, y], at) => {
            if (!state.gems[at] && alive.some(name => near({x: state.heroes[name].x, y: state.heroes[name].y - TALL / 2}, {x: u(x), y: u(y)}, u(.6), u(.7)))) { state.gems[at] = true; say('gem'); }
        });
        if (held && NAMES.every(name => atDoor(state, room, name))) { state.done = true; say('done'); }
        return state;
    }

    function atDoor(state, room, name) {
        const one = state.heroes[name], [x, y] = room.doors[name];
        return !one.back && one.ground && near(one, {x: u(x), y: u(y)}, u(.45), 8);
    }

    function moveHero(state, room, map, name, keys, platforms, say) {
        const one = state.heroes[name], kind = HEROES[name];
        if (one.back) { // Fallen: back at the start of the room after a moment.
            if (--one.back === 0) Object.assign(one, hero(room, name));
            return;
        }
        const way = (keys.right ? 1 : 0) - (keys.left ? 1 : 0), goal = way * kind.speed, push = int(kind.speed / (one.ground ? 6 : 9));
        one.vx += Math.max(-push, Math.min(push, goal - one.vx));
        if (way) one.face = way;
        // A press a little too early or a little too late still jumps. Letting go early makes a small jump.
        one.late = one.ground ? COYOTE : Math.max(0, one.late - 1);
        one.early = keys.jump && !one.pressed ? EARLY : Math.max(0, one.early - 1);
        one.pressed = !!keys.jump;
        if (one.early && one.late) { one.vy = -kind.jump; one.early = one.late = 0; one.rising = true; say('jump', name); }
        if (one.rising && !keys.jump && one.vy < 0) { one.vy = int(one.vy / 2); one.rising = false; }
        if (one.vy >= 0) one.rising = false;
        one.vy = Math.min(FALL, one.vy + GRAVITY);
        move(one, HALF, TALL, HALF, walls(state, room, kind.pool), platforms);
        one.wading = one.ground && one.lift < 0 && map.pools.some(pool => pool.kind === kind.pool && one.y === pool.t && one.x > pool.l && one.x < pool.r);

        const fall = why => { one.back = BACK; one.vx = one.vy = 0; state.falls++; say(why, name); };
        if (map.pools.some(pool => pool.kind !== kind.pool && one.x + HALF > pool.l && one.x - HALF < pool.r && one.y > pool.t + u(.15) && one.y - TALL < pool.b)) return fall('pool');
        if (state.balls.some(ball => ball.mood !== 'gone' && Math.abs(ball.x - one.x) < int((HALF + BALL) * 4 / 5) && one.y > ball.y - int(BALL_TALL * 4 / 5) && one.y - int(TALL * 4 / 5) < ball.y)) return fall('spikes');

        if (keys.use && !one.used && !state.lever && near(one, {x: u(room.lever[0]), y: u(room.lever[1])}, u(.9), u(.5))) { state.lever = true; say('lever', name); }
        one.used = !!keys.use;
        if (name === 'ember') room.torches.forEach(([x, y], at) => {
            if (!state.torches[at] && near(one, {x: u(x), y: u(y)}, u(.5), u(1.2))) { state.torches[at] = true; say('torch', name); }
        });
    }

    function moveBall(state, room, map, ball, say) {
        if (ball.mood === 'gone') return;
        const stops = walls(state, room, null);
        // The nearest hero a ball can see on about its own height.
        const sees = (far, high, wading) => NAMES.map(name => state.heroes[name])
            .filter(one => !one.back && (wading || !one.wading) && (one.ground || ball.kind === 'green') && near(one, ball, far, high)).sort((a, b) => Math.abs(a.x - ball.x) - Math.abs(b.x - ball.x))[0];
        if (ball.wait > 0) ball.wait--;
        if (ball.kind === 'red') {
            // Shakes, then rolls faster and faster and cannot turn or stop: a wall dazes it.
            const prey = ball.mood === 'idle' && !ball.wait && sees(u(9), u(.6), false);
            if (prey) { ball.mood = 'wind'; ball.wait = 26; ball.face = Math.sign(prey.x - ball.x) || 1; say('angry'); }
            else if (ball.mood === 'wind' && !ball.wait) ball.mood = 'roll';
            else if (ball.mood === 'dazed' && !ball.wait) ball.mood = 'idle';
            if (ball.mood === 'roll') ball.vx = ball.face * Math.min(640, Math.abs(ball.vx) + 16);
        } else if (ball.kind === 'yellow') {
            // Crouches, then jumps to where its prey stood at that moment.
            if (ball.mood === 'idle' && !ball.wait && sees(u(6.5), u(1.5), true)) { ball.mood = 'crouch'; ball.wait = 30; }
            else if (ball.mood === 'crouch' && !ball.wait) {
                const prey = sees(u(9), u(4.5), true);
                ball.mood = 'air'; ball.vy = -1180;
                ball.vx = prey ? Math.max(-700, Math.min(700, int((prey.x - ball.x) / 47))) : 0;
                say('leap');
            } else if (ball.mood === 'air' && ball.ground && ball.vy === 0) { ball.mood = 'idle'; ball.wait = 40; ball.vx = 0; }
        } else {
            // Walks after the nearest hero and looks where it goes: it takes a step down of one square, never a pool or an edge.
            const prey = sees(u(30), u(1.2), true);
            ball.vx = 0;
            if (prey && ball.ground && Math.abs(prey.x - ball.x) > 200) {
                const face = Math.sign(prey.x - ball.x), ahead = ball.x + face * u(.45);
                const floor = stops.some(wall => ahead > wall.l && ahead < wall.r && wall.t >= ball.y && wall.t <= ball.y + u(1));
                const wet = map.pools.some(pool => ahead > pool.l && ahead < pool.r && pool.t >= ball.y && pool.t <= ball.y + u(1)) && !(state.bridge >= 40 && ahead > map.bridge.l && ahead < map.bridge.r);
                ball.face = face;
                if (floor && !wet) ball.vx = face * 150;
            }
        }
        ball.vy = Math.min(FALL, ball.vy + GRAVITY);
        const hit = move(ball, BALL, BALL_TALL, FOOT, stops, []);
        if (hit && ball.kind === 'red' && ball.mood === 'roll') { ball.mood = 'dazed'; ball.wait = 120; ball.vx = 0; say('bump'); }
        if (map.pools.some(pool => ball.x > pool.l && ball.x < pool.r && ball.y > pool.t + u(.1) && ball.y - BALL_TALL < pool.b)) { ball.mood = 'gone'; say('splash'); }
    }

    /** Everything back to the start of the room. The clock goes on, and it counts as a reset. */
    function reset(state, room) {
        const fresh = start(room);
        return {...fresh, time: state.time, falls: state.falls, resets: state.resets + 1};
    }

    const RULES = {U, NAMES, HEROES, start, step, reset, atDoor, copy: state => JSON.parse(JSON.stringify(state))};
    if (typeof module === 'object') module.exports = RULES; else root.RULES = RULES;
})(globalThis);

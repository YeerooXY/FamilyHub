// Proves a map. paths(): where each hero can go, measured by running the real movement. solve(): every state a team can get into.
// play(): a player made of code that carries the solution out with key presses, so that nothing on the map is only possible on paper.
const R = require('../public/rules.js'), {U, HALF, TALL, HEROES, cell, feet, middle} = R, down = Math.floor;

const bare = (map, hero) => ({rows: map.rows, heroes: [hero], start: {[hero]: [1, 1]}, doors: {[hero]: [-9, -9]}, balls: [], pits: [], crates: [], gates: [], lifts: [], lamps: [], gems: [], sources: []});
const stands = (map, hero, x, y) => { const here = cell(map, x, y), under = cell(map, x, y + 1), own = HEROES[hero].pool; return here !== '#' && here !== '^' && !(here in R.POOLS) && (under === '#' || under === '=' || under === own); };

// The presses tried from a place: walk off, run and jump, jump up and over, drop down.
const MOVES = [];
for (const d of [-1, 1]) {
    for (const run of [14, 26, 60]) MOVES.push({d, run});
    for (const run of [0, 9, 15]) for (const hold of [5, 40]) for (const air of [9, 18, 34, 70]) MOVES.push({d, run, hold, air, wait: 0});
    for (const hold of [2, 9]) for (const air of [13, 16, 21]) MOVES.push({d, run: 0, hold, air, wait: 0});
    for (const wait of [10, 18]) for (const air of [6, 14, 40]) MOVES.push({d, run: 0, hold: 40, air, wait});
}
MOVES.push({d: 0, run: 0, hold: 40, air: 0, wait: 0}, {d: 0, run: 0, hold: 12, air: 0, wait: 0}, {drop: true, d: 0, run: 0});
const press = (move, t) => {
    if (move.drop) return t < 3 ? {down: true} : {};
    const keys = {}, on = move.hold === undefined ? t < move.run : t < move.run || t >= move.run + move.wait && t < move.run + move.wait + move.air;
    if (on && move.d) keys[move.d > 0 ? 'right' : 'left'] = true;
    if (move.hold !== undefined && t >= move.run && t < move.run + move.hold) keys.jump = true;
    return keys;
};

const memory = new Map(), WIDE = 11, NEAR = 4;
function trial(map, hero, x, y, move, off = 0) {
    const state = R.start(map), one = state.heroes[hero] = R.fresh(middle(x) + off, feet(y)), cells = new Set(), floor = new Set();
    let last = -1;
    for (let t = 0; t < 190; t++) {
        R.lone(state, map, hero, press(move, t));
        if (state.falls) return null;
        const l = down((one.x - HALF) / U) - x + 32, r = down((one.x + HALF - 1) / U) - x + 32, a = down((one.y - TALL) / U) - y + 64, b = down((one.y - 1) / U) - y + 64, at = l * 262144 + r * 4096 + a * 64 + b;
        if (l < 32 - WIDE || r > 32 + WIDE) return null; // Farther than anything has to be jumped.
        if (at !== last) { last = at; cells.add(l + a * 64); cells.add(r + a * 64); cells.add(l + b * 64); cells.add(r + b * 64); }
        if (one.ground) floor.add(down(one.x / U) - x + 32 + b * 64);
        if (t > (move.run ?? 0) + (move.wait ?? 0) + 3 && one.ground && one.vx === 0 && !Object.keys(press(move, t + 1)).length) {
            const to = [down(one.x / U) - x, down((one.y - 1) / U) - y];
            return one.y % U ? null : {to, cells: [...cells], floor: [...floor], cost: t, move};
        }
    }
    return null;
}

// Every move from one square, remembered for the same surroundings.
function moves(map, plain, hero, x, y, switches) {
    let near = '', level = true;
    for (let cy = y - 6; cy <= y + 7; cy++) for (let cx = x - WIDE; cx <= x + WIDE; cx++) near += switches.has(cy * 4096 + cx) ? 's' : cell(map, cx, cy);
    const key = hero + near, known = memory.get(key); if (known) return known;
    for (let cx = x - NEAR; cx <= x + NEAR && level; cx++) { const under = cell(map, cx, y + 1); if (under !== '#' && under !== HEROES[hero].pool || switches.has(y * 4096 + cx)) level = false; for (let cy = y - 3; cy <= y && level; cy++) if (cell(map, cx, cy) !== '.') level = false; }
    const found = [];
    for (const d of [-1, 1]) if (stands(map, hero, x + d, y)) found.push({to: [d, 0], cells: [32 + 64 * 64, 32 + d + 64 * 64], floor: [32 + 64 * 64, 32 + d + 64 * 64], cost: 9, walk: d});
    let deep = false;
    if (!level) {
        const best = new Map(), pressing = edge => edge.floor.some(at => at !== 32 + 64 * 64 && switches.has((down(at / 64) - 64 + y) * 4096 + at % 64 - 32 + x));
        for (const move of MOVES) {
            const got = trial(plain, hero, x, y, move); if (!got || !got.to[0] && !got.to[1]) continue;
            if (got.to[1] > 6) deep = true;
            const name = got.to + (pressing(got) ? 's' : ''), old = best.get(name) ?? []; old.push(got); best.set(name, old);
        }
        for (const list of best.values()) {
            list.sort((a, b) => a.cost - b.cost);
            const steady = list.find(one => [-140, 140].every(off => { const again = trial(plain, hero, x, y, one.move, off); return again && again.to[0] === one.to[0] && again.to[1] === one.to[1]; }));
            if (steady) found.push(steady);
        }
    }
    if (!deep) memory.set(key, found);
    return found;
}

/** All squares a hero can stand on and the moves between them, each with the gates and lifts it needs. */
function paths(map, hero) {
    const plain = bare(map, hero), wide = map.rows[0].length, switches = new Set(map.sources.filter(it => it.kind === 'switch').map(it => it.y * 4096 + it.x)), edges = new Map(), id = (x, y) => y * wide + x;
    const gateAt = new Map(); map.gates.forEach((gate, at) => { for (let y = gate.top; y <= gate.bottom; y++) gateAt.set(id(gate.x, y), at); });
    for (let y = 0; y < map.rows.length; y++) for (let x = 0; x < wide; x++) {
        if (!stands(map, hero, x, y)) continue;
        const list = [];
        for (const one of moves(map, plain, hero, x, y, switches)) {
            const needs = new Set(), touch = []; for (const at of one.cells) { const gate = gateAt.get(id(x + at % 64 - 32, y + down(at / 64) - 64)); if (gate !== undefined) needs.add(gate); }
            for (const at of one.floor) { const cx = x + at % 64 - 32, cy = y + down(at / 64) - 64; if ((cx !== x || cy !== y) && switches.has(cy * 4096 + cx)) touch.push(id(cx, cy)); }
            list.push({to: id(x + one.to[0], y + one.to[1]), needs: [...needs], touch, cost: one.cost, walk: one.walk, move: one.move});
        }
        edges.set(id(x, y), list);
    }
    map.lifts.forEach((lift, at) => edges.get(id(lift.off, lift.bottom))?.push({to: id(lift.off, lift.top), needs: [map.gates.length + at], touch: [], cost: 200, lift: at}));
    // Squares that can reach each other without help are one region.
    const region = new Map(), order = [], seen = new Set(), back = new Map();
    for (const [from, list] of edges) for (const {to, needs} of list) if (!needs.length && edges.has(to)) (back.get(to) ?? back.set(to, []).get(to)).push(from);
    for (const root of edges.keys()) { if (seen.has(root)) continue; seen.add(root); const stack = [[root, 0]]; while (stack.length) { const top = stack[stack.length - 1], list = edges.get(top[0]); if (top[1] < list.length) { const {to, needs} = list[top[1]++]; if (!needs.length && edges.has(to) && !seen.has(to)) { seen.add(to); stack.push([to, 0]); } } else { order.push(top[0]); stack.pop(); } } }
    let count = 0; for (let i = order.length - 1; i >= 0; i--) { if (region.has(order[i])) continue; const stack = [order[i]]; region.set(order[i], count); while (stack.length) for (const from of back.get(stack.pop()) ?? []) if (!region.has(from)) { region.set(from, count); stack.push(from); } count++; }
    const doors = Array.from({length: count}, () => new Map());
    for (const [from, list] of edges) for (const {to, needs} of list) { if (!edges.has(to)) continue; const a = region.get(from), b = region.get(to); if (a !== b) doors[a].set(b + ':' + needs, {to: b, needs}); }
    const next = doors.map(all => [...all.values()]), reached = new Map();
    const reach = (from, open) => { const key = from + '/' + open; let got = reached.get(key); if (got) return got; got = new Set([from]); for (const at of got) for (const {to, needs} of next[at]) if (needs.every(gate => open[gate] === '1')) got.add(to); reached.set(key, got); return got; };
    return {id, wide, edges, region, reach, next};
}

const barriers = map => [...map.gates, ...map.lifts];

/**
 * Finds the shortest plan. goal: the square everyone has to reach. What somebody can do on the way and come back from is done at once,
 * which never hurts and keeps the number of states small. walks: that many times the team first does things at random and then has to
 * be able to finish all the same, so that nobody can spoil the map.
 */
function solve(map, nets, team, jobs, from, goal, {most = 60000, walks = 0, roll} = {}) {
    const stay = jobs.filter(job => job.kind === 'stay' || job.kind === 'scale'), flip = jobs.filter(job => job.kind === 'flip'), walls = barriers(map), bit = jobs.map(job => 1 << stay.indexOf(job));
    const place = team.map(name => jobs.map(job => nets[name].region.get(nets[name].id(job.x, job.y)))), end = team.map(name => nets[name].region.get(nets[name].id(...goal))), first = team.map(name => nets[name].region.get(nets[name].id(...from)));
    if (end.includes(undefined) || first.includes(undefined)) return {why: 'no footing at the start or the goal'};
    const lamps = map.lamps.map(lamp => ({...lamp, mask: lamp.by.reduce((sum, id) => { const i = flip.findIndex(job => job.id === id); return i < 0 ? sum : sum | 1 << i; }, 0)}));
    const useful = team.map((name, h) => new Set([end[h], ...place[h].filter(at => at !== undefined), ...nets[name].next.flatMap((list, at) => list.some(({needs}) => needs.length) ? [at] : [])]));
    const regionOf = (h, pos) => pos >= 1000 ? place[h][pos - 1000] : pos, odd = bits => { let count = 0; while (bits) { bits &= bits - 1; count++; } return count & 1; };
    const openFor = (state, but) => {
        const on = {}; stay.forEach((job, i) => { if (state.kept >> i & 1) on[job.id] = true; });
        state.pos.forEach((pos, h) => { if (h !== but && pos >= 1000 && jobs[pos - 1000].kind === 'hold') on[jobs[pos - 1000].id] = true; });
        for (const lamp of lamps) on[lamp.id] = lamp.start !== !!odd(state.flips & lamp.mask);
        return walls.map(gate => R.met(gate, on) ? '1' : '0').join('');
    };
    // Regions joined by gates that stay open count as one place: where somebody stands inside it makes no difference.
    const joined = new Map(), lasting = state => openFor({pos: [], kept: state.kept, flips: state.flips}, -1);
    const spot = (h, region, open) => { const name = h + '/' + region + '/' + open; let got = joined.get(name); if (got === undefined) { got = region; for (const at of nets[team[h]].reach(region, open)) if (at < got && nets[team[h]].reach(at, open).has(region)) got = at; joined.set(name, got); } return got; };
    const tidy = state => { const open = lasting(state); return {...state, pos: state.pos.map((pos, h) => pos >= 1000 ? pos : spot(h, pos, open))}; };
    const key = state => state.pos + '|' + state.kept + '|' + state.flips, won = state => { const open = lasting(state); return state.pos.every((pos, h) => spot(h, regionOf(h, pos), open) === spot(h, end[h], open)); };
    const able = (h, j) => (!jobs[j].who || jobs[j].who.includes(team[h])) && place[h][j] !== undefined;
    const settle = (state, steps) => { // Free work: there and back.
        for (let again = true; again;) {
            again = false;
            for (let h = 0; h < team.length; h++) {
                const here = regionOf(h, state.pos[h]), open = openFor(state, h), can = nets[team[h]].reach(here, open);
                jobs.forEach((job, j) => { if (job.kind !== 'stay' || state.kept & bit[j] || !able(h, j) || !can.has(place[h][j]) || !nets[team[h]].reach(place[h][j], open).has(here)) return; state = {...state, kept: state.kept | bit[j]}; steps.push({hero: team[h], job: j}); again = true;
                    const then = lasting(state); if (state.pos[h] >= 1000) steps.push({hero: team[h], job: state.pos[h] - 1000}); else if (spot(h, place[h][j], then) !== spot(h, here, then)) steps.push({hero: team[h], region: here}); });
                if (again) break;
            }
        }
        return tidy(state);
    };
    const filled = (state, id) => stay.some((job, i) => job.id === id && state.kept >> i & 1); // A crate holds it down already.
    const after = state => {
        const list = [], open = lasting(state);
        for (let h = 0; h < team.length; h++) {
            const seen = new Set(state.pos[h] >= 1000 ? [] : [spot(h, state.pos[h], open)]), can = nets[team[h]].reach(regionOf(h, state.pos[h]), openFor(state, h));
            const go = (pos, kept, flips, step) => list.push({state: {pos: state.pos.map((old, i) => i === h ? pos : old), kept, flips}, step: {hero: team[h], ...step}});
            jobs.forEach((job, j) => {
                if (!able(h, j) || !can.has(place[h][j])) return;
                if (job.kind === 'stay') { if (!(state.kept & bit[j])) go(place[h][j], state.kept | bit[j], state.flips, {job: j}); }
                else if (job.kind === 'flip') go(place[h][j], state.kept, state.flips ^ 1 << flip.indexOf(job), {job: j});
                else if (state.pos[h] !== 1000 + j && !(job.kind === 'hold' && filled(state, job.id))) {
                    let {kept} = state;
                    if (job.kind === 'scale') { const sum = team.reduce((total, name, i) => total + (i === h || state.pos[i] === 1000 + j ? HEROES[name].weight : 0), 0); if (sum === job.target) kept |= bit[j]; }
                    go(1000 + j, kept, state.flips, {job: j});
                }
            });
            for (const at of can) { if (!useful[h].has(at)) continue; const there = spot(h, at, open); if (seen.has(there)) continue; seen.add(there); go(there, state.kept, state.flips, there === spot(h, end[h], open) ? {goal: true} : {region: at}); }
        }
        return list;
    };
    const search = begin => {
        const steps = [], root = settle(begin, steps), seen = new Set([key(root)]), states = [root], came = [{at: -1, steps}];
        for (let at = 0; at < states.length; at++) {
            if (won(states[at])) { let plan = []; for (let i = at; i >= 0; i = came[i].at) plan = [...came[i].steps, ...plan]; return {plan, states: states.length}; }
            if (states.length > most) return {why: 'too many states', states: states.length};
            for (const {state, step} of after(states[at])) { const steps = [step], then = settle(state, steps), name = key(then); if (seen.has(name)) continue; seen.add(name); states.push(then); came.push({at, steps}); }
        }
        return {why: 'cannot be solved', states: states.length};
    };
    const got = search({pos: first, kept: 0, flips: 0}); if (!got.plan) return got;
    for (let walk = 0; walk < walks; walk++) {
        let state = {pos: first, kept: 0, flips: 0}; const length = 2 + Math.floor(roll() * got.plan.length * 1.6);
        for (let i = 0; i < length && !won(state); i++) { const list = after(state); if (!list.length) break; state = list[Math.floor(roll() * list.length)].state; }
        if (!won(state) && !search(state).plan) return {...got, stuck: true};
    }
    return got;
}

const random = seed => () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

/** Plays a plan with key presses. Each step: {hero, job} or {hero, to: [x, y]}. */
function play(map, nets, steps, jobs, {seed = 1, keep = false} = {}) {
    const state = R.start(map), roll = random(seed), log = [], times = [];
    const go = (hero, keys) => { R.step(state, map, {[hero]: keys}); if (keep) log.push([hero, keys]); };
    const squareOf = one => [down(one.x / U), down((one.y - 1) / U)];
    class Lost extends Error {}
    const wait = (hero, test, most, what) => { for (let i = 0; i < most; i++) { if (test()) return; go(hero, {}); } if (!test()) throw new Lost(what); };
    // Stands still in the middle of a square.
    const settle = (hero, x) => { const one = state.heroes[hero]; for (let i = 0; i < 90; i++) { if (one.back) return; const gap = middle(x) - one.x, stop = one.vx * Math.abs(one.vx) / (HEROES[hero].speed / 3); if (Math.abs(gap) < 150 && !one.vx) return; const want = gap - stop; go(hero, Math.abs(want) < 100 ? {} : want > 0 ? {right: true} : {left: true}); } };
    const route = (hero, to, avoid) => {
        const net = nets[hero], one = state.heroes[hero], here = net.id(...squareOf(one)), open = barriers(map).map(gate => R.met(gate, state.on)), cost = new Map([[here, 0]]), came = new Map(), queue = [[0, here]];
        while (queue.length) {
            let best = 0; for (let i = 1; i < queue.length; i++) if (queue[i][0] < queue[best][0]) best = i;
            const [far, at] = queue[best]; queue[best] = queue[queue.length - 1]; queue.pop(); if (at === to) break; if (far > cost.get(at)) continue;
            for (const edge of net.edges.get(at) ?? []) { if (!edge.needs.every(gate => open[gate]) || edge.touch.some(tile => tile !== to && avoid) || !net.edges.has(edge.to)) continue; const sum = far + edge.cost + (edge.walk ? 0 : 14); if (sum < (cost.get(edge.to) ?? Infinity)) { cost.set(edge.to, sum); came.set(edge.to, {at, edge}); queue.push([sum, edge.to]); } }
        }
        if (here !== to && !came.has(to)) return null;
        const way = []; for (let at = to; at !== here; at = came.get(at).at) way.unshift({from: came.get(at).at, ...came.get(at).edge});
        return way;
    };
    // Past spiky balls: tries many ways on a copy and takes the shortest one that works.
    const past = (hero, pit, test, right = state.heroes[hero].x < (pit.x0 + pit.x1 + 1) * U / 2) => {
        for (const most of [250, 900]) {
            let best = null; const before = JSON.stringify(state);
            for (let i = 0; i < most; i++) {
                const copy = JSON.parse(before), falls = copy.falls, tape = [], limit = best ? best.length : 800, ahead = right ? 'right' : 'left', other = right ? 'left' : 'right';
                while (tape.length < limit && copy.falls === falls && !test(copy)) { const r = roll(), way = r < .6 ? ahead : r < .8 ? other : null, long = 6 + roll() * 40, jump = roll() < .42; for (let n = 0; n < long && copy.falls === falls && !test(copy); n++) { const keys = {}; if (way) keys[way] = true; if (jump && n < 26) keys.jump = true; R.step(copy, map, {[hero]: keys}); tape.push(keys); } }
                if (copy.falls === falls && test(copy) && (!best || tape.length < best.length)) best = tape;
                if (best && i > 120) break;
            }
            if (best) { best.forEach(keys => go(hero, keys)); return; }
        }
        throw new Lost(`${hero} does not get past ${pit.kinds}`);
    };
    const travel = (hero, x, y, avoid = true) => {
        const net = nets[hero], to = net.id(x, y), one = state.heroes[hero]; let toward = 'right';
        for (let tries = 0; tries < 400; tries++) {
            wait(hero, () => !one.back && one.ground, 300, `${hero} never lands`);
            let [cx, cy] = squareOf(one); if (cx === x && cy === y) { settle(hero, x); [cx, cy] = squareOf(one); if (cx === x && cy === y && !one.back) return; if (one.back) continue; }
            let way = route(hero, to, avoid) ?? route(hero, to, false);
            if (!way) { // Between two squares or on a crate: shuffle to the next real one.
                const sure = net.edges.has(net.id(cx, cy)); if (sure && tries > 60) throw new Lost(`${hero} finds no way from ${cx},${cy} to ${x},${y}`);
                for (let i = 0; i < 12; i++) go(hero, sure ? {} : {[tries % 20 < 15 ? toward : toward === 'right' ? 'left' : 'right']: true, jump: tries % 3 === 2 && i < 8}); continue;
            }
            // Spiky balls on the way: get past them on the side where the way goes on.
            const pitOf = tile => { const px = tile % net.wide, py = down(tile / net.wide); return map.pits.findIndex((pit, at) => py <= pit.y && py > pit.y - 4 && px >= pit.x0 - 1 && px <= pit.x1 + 1 && state.balls.some((ball, i) => map.balls[i].pit === at && ball.mood !== 'gone')); };
            const first = way[0], here = pitOf(net.id(cx, cy)), into = pitOf(first.to), danger = here >= 0 ? here : into >= 0 && cy > map.pits[into].y - 4 ? into : -1; // From a floor above it is a jump like any other.
            if (danger >= 0) { const out = way.find((edge, i) => (here >= 0 || i) && pitOf(edge.to) !== danger); if (out) { const pit = map.pits[danger], right = out.to % net.wide > pit.x1; past(hero, pit, copy => { const it = copy.heroes[hero]; return it.ground && !it.back && down((it.y - 1) / U) <= pit.y && down((it.y - 1) / U) > pit.y - 4 && (right ? it.x > (pit.x1 + 2.2) * U : it.x < (pit.x0 - 1.2) * U); }, right); continue; } }
            if (first.walk) { // Straight on as far as the floor goes.
                let last = 0; while (last + 1 < way.length && way[last + 1].walk === first.walk && pitOf(way[last + 1].to) < 0) last++;
                const goal = way[last].to % net.wide, side = first.walk > 0 ? 'right' : 'left'; let still = 0; toward = side;
                for (let i = 0; i < 900; i++) {
                    const gap = (middle(goal) - one.x) * first.walk; if (one.back || gap < U * .35 || !one.ground && i > 20 && one.vy > 300) break;
                    const before = one.x; go(hero, {[side]: true, jump: still > 14 && still < 40}); still = Math.abs(one.x - before) < 100 ? still + 1 : 0; if (still > 60) still = 0;
                }
                if (!one.back && one.ground) settle(hero, squareOf(one)[0]);
            } else if (first.lift !== undefined) {
                const lift = map.lifts[first.lift]; settle(hero, cx);
                wait(hero, () => state.lifts[first.lift].y === feet(lift.bottom) && state.lifts[first.lift].wait > 40, 1500, `${hero} waits for a lift`);
                for (let i = 0; i < 60 && one.x > middle(lift.x + 1); i++) go(hero, {left: true}); settle(hero, lift.x + 1);
                wait(hero, () => state.lifts[first.lift].y === feet(lift.top) && one.y === feet(lift.top), 1500, `${hero} waits for a lift`);
                const side = middle(lift.off) > one.x ? 'right' : 'left'; for (let i = 0; i < 90 && down(one.x / U) !== lift.off; i++) go(hero, {[side]: true}); settle(hero, lift.off);
            } else {
                settle(hero, cx); if (one.held) go(hero, {}); if (one.back) continue;
                for (let t = 0; t < 190; t++) { const keys = press(first.move, t); go(hero, keys); if (one.back || t > (first.move.run ?? 0) + (first.move.wait ?? 0) + 3 && one.ground && one.vx === 0 && !Object.keys(press(first.move, t + 1)).length) break; }
            }
        }
        throw new Lost(`${hero} does not arrive at ${x},${y}`);
    };
    try {
        for (const step of steps) {
            const began = state.time, {hero} = step, job = step.job;
            const filled = job?.kind === 'hold' && state.on[job.id] && state.crates.some(crate => down(crate.x / U) === job.x && crate.y === feet(job.y)); // A crate already does it.
            if (!job) travel(hero, ...step.to);
            else if (filled) travel(hero, job.x - 1, job.y - 1);
            else if (job.pit !== undefined) { const pit = map.pits[job.pit]; travel(hero, pit.x0 - 2, pit.y); past(hero, pit, copy => copy.kept[job.id] && copy.heroes[hero].ground); }
            else if (job.kind === 'flip') { // On, and once more if the landing stepped off and on again.
                const was = !!state.flips[job.id]; travel(hero, job.x, job.y);
                for (let i = 0; i < 4 && !!state.flips[job.id] === was; i++) { travel(hero, job.x + 1, job.y); travel(hero, job.x, job.y); }
                if (!!state.flips[job.id] === was) throw new Lost(`${hero} cannot flip ${job.id}`);
            } else {
                travel(hero, job.x + (job.spread ? job.spread[hero] ?? 0 : 0), job.y);
                if (job.crate !== undefined) { for (let i = 0, still = 0; i < 1200 && !state.on[job.id]; i++) { const one = state.heroes[hero], before = one.x; go(hero, {[job.way < 0 ? 'left' : 'right']: true, jump: still > 200 && still < 230}); still = one.x === before ? still + 1 : 0; } wait(hero, () => state.on[job.id], 120, `${hero} pushes ${map.crates[job.crate].kind} and nothing happens`); }
                else if (job.kind === 'stay' || job.kind === 'hold') wait(hero, () => state.on[job.id], 60, `${hero} at ${job.id} changes nothing`);
            }
            times.push({hero, steps: state.time - began});
        }
        for (let i = 0; i < 90 && !state.done; i++) go(map.heroes[0], {});
        return {ok: state.done, state, times, log};
    } catch (error) { if (!(error instanceof Lost)) throw error; return {ok: false, why: error.message, state, times, log, steps}; }
}

module.exports = {paths, solve, play, random, stands};

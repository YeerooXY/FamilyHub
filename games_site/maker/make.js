// Makes maps. A map is a row of stages between halls. A stage has one lane for each hero, with a pool only that hero can cross, and the
// gates of a lane open through what is done in the other lanes. Wires are drawn at random, solved, rated, and only the best are kept.
const R = require('../public/rules.js'), S = require('./solve.js');
const OWN = {ember: 'torch', tide: 'bowl', quartz: 'light', volt: 'gap', gale: 'wheel'}, STEP = 6, HALL = 5;

function sketch(tall) { // Everything is rock until it is dug out.
    const rows = Array.from({length: tall}, () => []);
    return {rows, sources: [], gates: [], lifts: [], crates: [], balls: [], pits: [], lamps: [], gems: [], jobs: [],
        dig(x, y, w, h, tile = '.') { for (let cy = y; cy < y + h; cy++) for (let cx = x; cx < x + w; cx++) this.rows[cy][cx] = tile; }};
}

/** heroes: names, one for each lane. A lane is a list of parts; each part has a width and draws itself. */
function maker(roll, map, tag) {
    const pick = list => list[Math.floor(roll() * list.length)], between = (a, b) => a + Math.floor(roll() * (b - a + 1)), shuffle = list => { const all = [...list]; for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(roll() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; } return all; };
    let number = 0; const name = () => `${tag}${++number}`;
    const flat = w => ({w, draw() {}});
    const parts = {
        flat,
        pool: hero => ({w: 9, draw(x, f) { map.dig(x, f, 9, 1, R.HEROES[hero].pool); map.gems.push({x: x + 4, y: f - 3, who: hero}); }}),
        hole: () => { const w = between(1, 2); return {w: w + 2, draw(x, f) { map.dig(x + 1, f, w, 1, 'B'); }}; },
        spikes: () => { const w = between(1, 2); return {w: w + 2, draw(x, f) { map.dig(x + 1, f - 1, w, 1, '^'); }}; },
        bump: () => { const w = between(2, 4); return {w: w + 2, draw(x, f) { map.dig(x + 1, f - 1, w, 1, '#'); }}; },
        gate: (needs, look = {}) => ({w: 3, draw(x, f) { map.gates.push({x: x + 1, top: f - 4, bottom: f - 1, needs, ...look}); }}),
        lever: id => ({w: 1, draw(x, f) { map.sources.push({id, kind: 'lever', x, y: f - 1}); map.jobs.push({id, kind: 'stay', x, y: f - 1}); }}),
        key: id => ({w: 1, draw(x, f) { map.sources.push({id, kind: 'key', x, y: f - 1}); map.jobs.push({id, kind: 'stay', x, y: f - 1}); }}),
        plate: id => ({w: 2, draw(x, f) { map.sources.push({id, kind: 'plate', x, y: f - 1}); map.jobs.push({id, kind: 'hold', x, y: f - 1}); }}),
        spot: (id, hero) => ({w: 2, draw(x, f) { map.sources.push({id, kind: OWN[hero], x, y: f - 1, who: hero, hold: true}); map.jobs.push({id, kind: 'hold', x, y: f - 1, who: [hero]}); }}),
        device: (id, hero) => ({w: 2, draw(x, f) { map.sources.push({id, kind: OWN[hero], x, y: f - 1, who: hero}); map.jobs.push({id, kind: 'stay', x, y: f - 1, who: [hero]}); }}),
        flip: id => ({w: 3, draw(x, f) { map.sources.push({id, kind: 'switch', x: x + 1, y: f - 1}); map.jobs.push({id, kind: 'flip', x: x + 1, y: f - 1}); }}),
        // A crate or a stone and the hole it belongs in. The plate at the bottom needs weight.
        crate: (id, kind) => { const far = between(3, 6); return {w: far + 5, draw(x, f) {
            map.dig(x + 2 + far, f, 1, 1); map.sources.push({id, kind: 'plate', heavy: true, x: x + 2 + far, y: f}); map.crates.push({kind, x: x + 2, y: f - 1});
            map.jobs.push({id, kind: 'stay', x: x + 1, y: f - 1, who: kind === 'stone' ? ['quartz'] : undefined, crate: map.crates.length - 1}, {id, kind: 'hold', x: x + 2 + far, y: f, who: ['quartz']});
        }}; },
        pit: (kinds, id) => ({w: id ? 16 : 13, draw(x, f) {
            map.dig(x, f - 1, 1, 1, '#'); map.dig(x + 11, f - 1, 1, 1, '#');
            const at = map.pits.length; map.pits.push({x0: x + 1, x1: x + 10, y: f - 1, kinds: kinds.join(' and '), ...(id ? {breaks: id} : {})});
            kinds.forEach((kind, i) => map.balls.push({kind, x: x + (kinds.length > 1 ? 5 + i * 3 : 6), y: f - 1, pit: at}));
            if (id) { map.sources.push({id, kind: 'boom', x: x + 6, y: f - 1}); map.jobs.push({id, kind: 'stay', x: x + 6, y: f - 1, pit: at}); map.gates.push({x: x + 13, top: f - 4, bottom: f - 1, needs: [id], crack: true}); }
        }}),
        scale: (id, target, w) => ({w: w + 2, draw(x, f) { const mid = x + 1 + (w - 1) / 2; map.sources.push({id, kind: 'scale', x: mid, y: f - 1, w, target}); map.jobs.push({id, kind: 'scale', x: Math.round(mid), y: f - 1, target}); }}),
    };
    return {parts, name, pick, between, shuffle, roll};
}

// Something small in the way.
const small = make => make.parts[make.pick(['hole', 'spikes', 'bump', 'hole', 'spikes'])]();
const ball = make => make.parts.pit([make.pick(['red', 'yellow', 'green'])]);

/** Lanes that open each other's gates. rounds: how many times everyone depends on somebody else. */
function weave(make, lanes, team, {rounds, hard}) {
    const {parts, name, pick, shuffle, roll} = make, n = lanes.length, solo = team.length === 1;
    const crosswise = () => { for (;;) { const order = shuffle(lanes.map((_, i) => i)); if (order.every((to, i) => to !== i)) return order; } };
    let holds = n > 3 ? 2 : 3;
    const outs = lanes.map((hero, i) => Array.from({length: rounds}, () => {
        const id = name(); let r = roll(); if (r < .34 && !solo && holds-- <= 0) r += .34;
        if (!solo && r < .34) return {id, part: () => hero === 'quartz' || hero === 'volt' ? parts.spot(id, hero) : parts.plate(id), hold: true};
        if (r < .52) return {id, part: () => parts.lever(id)};
        if (r < .64) return {id, part: () => parts.key(id), key: true};
        return {id, part: () => parts.crate(id, hero === 'quartz' && roll() < .7 ? 'stone' : pick(['wood', 'round']))};
    }));
    const ends = lanes.map(() => name()), help = Array.from({length: rounds}, crosswise);
    const built = lanes.map((hero, i) => {
        const line = [parts.flat(2)]; if (roll() < .7) line.push(small(make));
        line.push(parts.pool(hero), parts.flat(2));
        for (let k = 0; k < rounds; k++) {
            const from = outs[help[k][i]][k];
            line.push(outs[i][k].part(), parts.flat(2)); if (roll() < .35) line.push(small(make));
            line.push(parts.gate([from.id], from.key ? {door: true} : {}));
            const r = roll(); if (r < hard * .45) line.push(ball(make), parts.flat(1)); else if (r < hard * .7) line.push(parts.pit(pick([['green', 'red'], ['yellow', 'red'], ['green', 'red']]), name()), parts.flat(1)); else if (r < .8) line.push(small(make));
        }
        line.push(parts.flat(1), parts.device(ends[i], hero), parts.flat(1));
        return line;
    });
    // Sometimes the way up to the top lane is a lift that somebody else has to power.
    return {lanes: built, exit: ends, lift: !solo && roll() < .55 ? [outs[pick(lanes.map((_, i) => i).slice(0, -1))][0].id] : null};
}

/** Switches that flip lamps. The exit opens when all lamps burn; every lane has a right and a wrong switch or needs both. */
function circuits(make, lanes) {
    const {parts, name, between, shuffle, roll} = make, switches = lanes.map(() => [name(), name()]), all = switches.flat(), lamps = [0, 0, 3, 5, 6, 8][lanes.length], fewest = 1 << all.length - lamps; // With fewer lamps some answers never need every lane.
    for (;;) {
        const wires = all.map(() => { const some = shuffle(Array.from({length: lamps}, (_, i) => i)).slice(0, between(1, Math.min(3, lamps - 1))); return some.reduce((sum, i) => sum | 1 << i, 0); });
        // Start from the lit state and undo one chosen solution, then look for shorter ones.
        const wanted = switches.map(() => 1 + Math.floor(roll() * 3)), mask = wanted.reduce((sum, two, i) => sum | two << i * 2, 0), sum = bits => wires.reduce((lit, wire, i) => bits >> i & 1 ? lit ^ wire : lit, 0), dark = sum(mask);
        if (new Set(wires).size < all.length || !dark || mask === (1 << all.length) - 1) continue;
        const answers = []; for (let bits = 0; bits < 1 << all.length && answers.length <= fewest; bits++) if (sum(bits) === dark) answers.push(bits);
        if (answers.length > fewest || answers.some(bits => switches.some((_, i) => !(bits >> i * 2 & 3)))) continue; // Everybody has to flip something in every answer.
        const ids = Array.from({length: lamps}, () => name());
        return {lamps: ids.map((id, i) => ({id, start: !(dark >> i & 1), by: all.filter((_, at) => wires[at] >> i & 1)})), exit: ids,
            lanes: lanes.map((hero, i) => { const line = [parts.flat(2)]; if (roll() < .6) line.push(small(make)); line.push(parts.pool(hero), parts.flat(2), parts.flip(switches[i][0]), parts.flat(2)); if (roll() < .5) line.push(small(make), parts.flat(1)); line.push(parts.flip(switches[i][1]), parts.flat(2)); if (new Set(lanes).size > 1) line.push(parts.pool(hero), parts.flat(1)); return line; })}; // The second pool keeps the others out from the far side.
    }
}

/** One opens the way to the scales, the others are the weight that opens the way back. */
function scales(make, team) {
    const {parts, name} = make, lone = team[0], rest = team.length > 2 ? team.slice(1) : team, target = rest.reduce((sum, hero) => sum + R.HEROES[hero].weight, 0), first = name(), id = name(), end = name();
    if (team.length === 2) return {exit: [id, end], lanes: [[parts.flat(2), small(make), parts.scale(id, target, 4), parts.flat(1), parts.gate([id]), small(make), parts.flat(2)], [parts.flat(2), parts.pool(lone), parts.flat(1), parts.gate([id]), parts.flat(1), parts.device(end, lone), parts.flat(1)]]};
    return {exit: [id, end], lanes: [[parts.flat(2), small(make), parts.gate([first]), parts.scale(id, target, Math.max(3, rest.length + 1)), parts.flat(1), parts.gate([id]), small(make), parts.flat(2)],
        [parts.flat(2), parts.pool(lone), parts.flat(2), parts.lever(first), parts.flat(1), parts.gate([id]), parts.flat(1), parts.device(end, lone), parts.flat(1)]]};
}

// Digs a stage into the map from column x on and returns the first column behind its exit gate.
function dig(make, map, stage, x, tall) {
    const {between, roll} = make, floor = k => tall - 2 - k * STEP, count = stage.lanes.length, width = Math.max(...stage.lanes.map(line => line.reduce((sum, part) => sum + part.w, 0)));
    const top = floor(count - 1) - 4, jobs = map.jobs.length;
    for (const hall of [x, x + HALL + width]) map.dig(hall, top, HALL, floor(0) - top);
    stage.lanes.forEach((line, k) => {
        const f = floor(k), left = x + HALL; map.dig(left, f - 4, width, 4);
        let spare = width - line.reduce((sum, part) => sum + part.w, 0); const extra = line.map(() => 0); while (spare > 0) { const add = Math.min(spare, between(1, 3)); extra[Math.floor(roll() * line.length)] += add; spare -= add; }
        let at = left; line.forEach((part, i) => { part.draw(at, f); at += part.w + extra[i]; });
    });
    for (let k = 0; k + 1 < count; k++) {
        const f = floor(k), lifted = stage.lift && k + 2 === count; // It starts beside the lane below.
        if (lifted) map.lifts.push({x: x + 3, w: 2, bottom: f - 1, top: f - 1 - STEP, off: x + HALL, needs: stage.lift}); else for (const up of [2, 4]) map.dig(x + 3, f - up, 2, 1, '=');
        for (const up of [2, 4]) map.dig(x + HALL + width, f - up, 2, 1, '=');
    }
    const wall = x + 2 * HALL + width; map.dig(wall, floor(0) - 4, 1, 4); map.gates.push({x: wall, top: floor(0) - 4, bottom: floor(0) - 1, needs: stage.exit, exit: true});
    if (stage.lamps) map.lamps.push(...stage.lamps);
    return {next: wall + 1, from: [x + 1, floor(0) - 1], goal: [wall + 1, floor(0) - 1], jobs: [jobs, map.jobs.length]};
}

const finish = (map, tall) => { const wide = Math.max(...map.rows.map(row => row.length)) + 1; map.rows = map.rows.map(row => Array.from({length: wide}, (_, x) => row[x] ?? '#').join('')); return map; };

// One stage on its own: solved, checked without each hero, and rated.
function judge(kind, team, options, seed) {
    const lanes = team.length === 1 ? [team[0], team[0]] : team, tall = 1 + STEP * lanes.length, map = sketch(tall), make = maker(S.random(seed), map, 'a');
    const order = make.shuffle(lanes), stage = kind === 'weave' ? weave(make, order, team, options) : kind === 'circuits' ? circuits(make, order) : scales(make, make.shuffle(team));
    map.dig(0, 0, 1, tall, '#'); const spot = dig(make, map, stage, 1, tall); map.dig(spot.next, tall - 6, HALL, 4); finish(map, tall);
    map.heroes = team; const nets = Object.fromEntries(team.map(hero => [hero, S.paths(map, hero)]));
    const flips = kind === 'circuits', got = S.solve(map, nets, team, map.jobs, spot.from, spot.goal, {most: flips ? 200000 : 20000, walks: flips ? 0 : 60, roll: S.random(seed + 1)});
    if (!got.plan) return {why: got.why}; if (got.stuck) return {why: 'can get stuck'};
    const needed = team.length === 1 ? team : team.filter(hero => { const others = team.filter(one => one !== hero); return !S.solve(map, nets, others, map.jobs, spot.from, spot.goal, {most: 60000}).plan; });
    const work = Object.fromEntries(team.map(hero => [hero, got.plan.filter(step => step.hero === hero && step.job !== undefined).length])), counts = Object.values(work);
    const changes = got.plan.filter((step, i) => i && step.hero !== got.plan[i - 1].hero).length, kinds = new Set([...map.sources.map(it => it.kind), ...map.crates.map(it => it.kind), ...map.balls.map(it => it.kind)]).size;
    if (needed.length < team.length && kind !== 'scales') return {why: 'somebody is not needed'};
    if (Math.min(...counts) < 1 || Math.max(...counts) - Math.min(...counts) > 2) return {why: 'unfair'}; // Everybody has something to do, and about as much as the others.
    return {score: changes + kinds * 1.5 + map.jobs.filter(job => job.kind === 'hold').length - 3 * (Math.max(...counts) - Math.min(...counts)), needed, work, plan: got.plan.length, states: got.states};
}

/** The best stage out of several tries. */
function best(kind, team, options, seed, tries) {
    let top = null; const why = {};
    for (let i = 0; i < tries; i++) { const got = judge(kind, team, options, seed + i * 7919); if (got.why) { why[got.why] = (why[got.why] ?? 0) + 1; continue; } if (!top || got.score > top.score) top = {...got, seed: seed + i * 7919}; }
    return top ? {...top, why} : {failed: true, why};
}

/** A whole map for a team, proven and played through. */
function create(team, seed, {tries = 10} = {}) {
    const roll = S.random(seed), n = team.length, lanes = Math.max(2, n), tall = 1 + STEP * lanes, map = sketch(tall), notes = [], why = {};
    const kinds = n === 1 ? [['weave', {rounds: 1, hard: .5}], ['circuits'], ['weave', {rounds: 2, hard: .9}]] : [['weave', {rounds: 1, hard: .6}], roll() < .5 ? ['circuits'] : ['scales'], ['weave', {rounds: 2, hard: .8}]];
    map.dig(0, 0, 1, tall, '#'); let x = 1; const spots = [];
    for (const [at, [kind, options]] of kinds.entries()) {
        const found = best(kind, team, options, Math.floor(roll() * 1e9), tries); for (const [key, count] of Object.entries(found.why)) why[key] = (why[key] ?? 0) + count;
        if (found.failed) return {failed: `stage ${at + 1} (${kind})`, why};
        // The same seed digs the same stage again, now behind the ones before it.
        const make = maker(S.random(found.seed), map, 'abcdefgh'[at]), order = make.shuffle(n === 1 ? [team[0], team[0]] : team);
        const stage = kind === 'weave' ? weave(make, order, team, options) : kind === 'circuits' ? circuits(make, order) : scales(make, make.shuffle(team));
        const spot = dig(make, map, stage, x, tall); spots.push(spot); x = spot.next; notes.push({kind, ...found, why: undefined});
    }
    const floor = tall - 2, room = 3 + n * 2; map.dig(x, floor - 4, room, 4); finish(map, tall);
    map.heroes = team; map.start = Object.fromEntries(team.map((hero, i) => [hero, [1 + i % HALL, floor - 1]])); map.doors = Object.fromEntries(team.map((hero, i) => [hero, [x + 2 + i * 2, floor - 1]]));
    for (const job of map.jobs) if (job.kind === 'scale') job.spread = Object.fromEntries(team.map((hero, i) => [hero, i % 3 - 1]));
    // The whole plan, stage by stage, carried out with key presses.
    const nets = Object.fromEntries(team.map(hero => [hero, S.paths(map, hero)])), steps = [];
    for (const [at, spot] of spots.entries()) {
        const jobs = map.jobs.slice(...spot.jobs), flips = kinds[at][0] === 'circuits', got = S.solve(map, nets, team, jobs, spot.from, spot.goal, {most: 200000});
        if (!got.plan) return {failed: `stage ${at + 1} in place: ${got.why}`, why};
        for (const step of got.plan) {
            if (step.job !== undefined) { steps.push({hero: step.hero, job: jobs[step.job], stage: at}); continue; }
            if (step.goal) { steps.push({hero: step.hero, to: spot.goal, stage: at}); continue; }
            // Somewhere in that region, as near as possible to where the hero was, and away from spiky balls.
            const net = nets[step.hero], before = steps.findLast(one => one.hero === step.hero), [bx, by] = before?.job ? [before.job.x, before.job.y] : before?.to ?? spot.from, risky = (px, y) => map.pits.some(pit => y <= pit.y && y > pit.y - 4 && px >= pit.x0 - 2 && px <= pit.x1 + 2);
            let tile = null, near = Infinity; for (const [id, region] of net.region) if (region === step.region) { const y = Math.floor(id / net.wide), px = id % net.wide, far = Math.abs(px - bx) + Math.abs(y - by) * 5 + (risky(px, y) ? 1000 : 0) + (map.sources.some(it => it.kind === 'switch' && it.x === px && it.y === y) ? 2000 : 0); if (far < near) { near = far; tile = [px, y]; } }
            steps.push({hero: step.hero, to: tile, stage: at});
        }
    }
    for (const hero of team) steps.push({hero, to: map.doors[hero], stage: kinds.length});
    const run = S.play(map, nets, steps, map.jobs, {seed});
    if (!run.ok) return {failed: `played: ${run.why ?? 'not at the doors'}`, why, map, run};
    const {jobs, dig: _, ...plain} = map;
    return {map: {...plain, seed}, notes, why, steps: steps.length, falls: run.state.falls, seconds: Math.round(run.state.time / 60), run, all: map};
}

module.exports = {create, judge, best};

// Maps for two that fit on one screen, drawn by hand: node screens.js [number] solves one and shows it, node screens.js write puts all of them into maps.js.
// Every map has floors on the rows 5, 9, 13 and 17. The solver proves each map and plays it to the end, like the made ones.
const R = require('../public/rules.js'), S = require('./solve.js'), TEAM = ['ember', 'tide'], WIDE = 34, TALL = 18;

function sheet() {
    const rows = Array.from({length: TALL}, (_, y) => Array.from({length: WIDE}, (_, x) => !x || !y || x === WIDE - 1 || y === TALL - 1 ? '#' : '.'));
    const map = {rows, sources: [], gates: [], lifts: [], crates: [], balls: [], pits: [], lamps: [], gems: [], jobs: []}, dig = (x0, x1, y, tile) => { for (let x = x0; x <= x1; x++) rows[y][x] = tile; };
    const own = {torch: 'ember', bowl: 'tide'};
    return Object.assign(map, {
        rock: (x0, x1, y) => dig(x0, x1, y, '#'), ledge: (x0, x1, y) => dig(x0, x1, y, '='), open: (x0, x1, y) => dig(x0, x1, y, '.'), spikes: (x0, x1, y) => dig(x0, x1, y, '^'),
        /** A pool in the floor of row y, with rock below it. */
        pool(kind, x, y, n) { dig(x, x + n - 1, y, kind); if (y + 1 < TALL) dig(x - 1, x + n, y + 1, '#'); if (kind !== 'B') map.gems.push({x: x + Math.floor(n / 2), y: y - 3, who: kind === 'L' ? 'ember' : 'tide'}); },
        gate(x, y, needs, more = {}) { map.gates.push({x, top: y - 2, bottom: y, needs: [needs].flat(), ...more}); },
        /** Something to use, standing in row y. */
        use(kind, id, x, y) { map.sources.push({id, kind, x, y, ...own[kind] && {who: own[kind]}}); map.jobs.push({id, kind: kind === 'plate' ? 'hold' : kind === 'switch' ? 'flip' : 'stay', x, y, ...own[kind] && {who: [own[kind]]}}); },
        /** A crate on row y and, that many squares further right or left, the hole with the plate it belongs in. */
        crate(kind, id, x, y, far) { const at = x + far; dig(at, at, y + 1, '.'); if (y + 2 < TALL) dig(at - 1, at + 1, y + 2, '#'); map.sources.push({id, kind: 'plate', heavy: true, x: at, y: y + 1}); map.crates.push({kind, x, y}); map.jobs.push({id, kind: 'stay', x: x - Math.sign(far), y, way: Math.sign(far), crate: map.crates.length - 1}); },
        /** A hole without a plate. A stone that rolls in there is lost, and the team has to start again. */
        trap(x, y) { dig(x, x, y + 1, '.'); if (y + 2 < TALL) dig(x - 1, x + 1, y + 2, '#'); },
        /** A pit of ten squares between two rims. boom: what the explosion opens. */
        pit(kinds, x, y, boom) { dig(x, x, y, '#'); dig(x + 11, x + 11, y, '#'); map.pits.push({x0: x + 1, x1: x + 10, y, kinds: kinds.join(' and '), ...boom && {breaks: boom}}); kinds.forEach((kind, i) => map.balls.push({kind, x: x + (kinds.length > 1 ? 5 + i * 3 : 6), y, pit: map.pits.length - 1})); if (boom) { map.sources.push({id: boom, kind: 'boom', x: x + 6, y}); map.jobs.push({id: boom, kind: 'stay', x: x + 6, y, pit: map.pits.length - 1}); } },
        scale(id, x, y, w) { const mid = x + (w - 1) / 2; map.sources.push({id, kind: 'scale', x: mid, y, w, target: 2}); map.jobs.push({id, kind: 'scale', x: Math.round(mid), y, target: 2, spread: {ember: 0, tide: -1}}); },
        lift(x, bottom, top, needs, more = {}) { map.lifts.push({x, w: 2, bottom, top, off: x + 2, needs: [needs].flat(), ...more}); },
        from(x, y) { map.at = [x, y]; }, doors(x, y) { map.to = [x, y]; },
    });
}

const MAPS = [
    // Two lanes, one above the other. Each lever opens the gate of the other lane.
    m => {
        m.from(2, 16); m.rock(6, 7, 15); m.rock(9, 28, 13); m.pool('L', 12, 13, 7); m.pool('W', 13, 17, 7); m.use('lever', 'a', 22, 12); m.use('lever', 'b', 22, 16); m.gate(26, 12, 'b'); m.gate(26, 16, 'a');
        m.rock(31, 32, 15); m.rock(31, 32, 11); m.rock(1, 28, 9); m.pool('B', 6, 9, 2); m.spikes(16, 16, 8); m.rock(1, 2, 7); m.rock(5, 32, 5); m.pool('W', 11, 5, 3); m.pool('L', 19, 5, 3); m.doors(28, 4);
    },
    // Down from the top. One holds the gate for the other, and then the other way round.
    m => {
        m.from(2, 4); m.rock(1, 26, 5); m.use('plate', 'a', 9, 4); m.use('plate', 'b', 21, 4); m.gate(16, 4, ['a', 'b'], {any: true, top: 1}); m.pool('B', 12, 5, 2);
        m.rock(7, 32, 9); m.pool('L', 20, 9, 3); m.ledge(12, 14, 7); m.use('torch', 'c', 10, 8); m.use('bowl', 'd', 16, 8);
        m.rock(1, 26, 13); m.pit(['red'], 8, 12); m.gate(23, 12, ['c', 'd']); m.pool('W', 20, 17, 3); m.pool('L', 12, 17, 3); m.doors(3, 16);
    },
    // Two ways down that need each other, and a crate that everybody needs.
    m => {
        m.from(2, 4); m.rock(1, 26, 5); m.crate('wood', 'a', 6, 4, 6); m.gate(20, 4, 'a', {top: 1}); m.spikes(23, 23, 4);
        m.rock(7, 29, 9); m.pool('L', 18, 9, 7); m.use('torch', 'b', 14, 8); m.gate(10, 8, 'c');
        m.rock(7, 32, 13); m.use('bowl', 'c', 29, 12); m.pool('W', 18, 13, 7); m.gate(13, 12, 'b');
        m.pool('B', 11, 17, 2); m.crate('round', 'd', 16, 16, 7); m.rock(22, 22, 17); m.gate(26, 16, 'd'); m.doors(29, 16);
    },
    // Lifts: somebody stays below and powers the first one, then helps from above.
    m => {
        m.from(8, 16); m.rock(5, 32, 13); m.lift(3, 16, 12, ['a', 'b'], {any: true}); m.use('plate', 'a', 14, 16); m.use('plate', 'b', 9, 12); m.pool('L', 13, 13, 3); m.use('torch', 'c', 19, 12); m.use('bowl', 'd', 24, 12); m.spikes(21, 22, 12);
        m.rock(5, 28, 9); m.rock(31, 32, 9); m.lift(29, 12, 8, ['c', 'd']); m.pit(['yellow'], 11, 8); m.rock(1, 2, 9); m.rock(1, 2, 7); m.rock(5, 32, 5); m.pool('W', 12, 5, 4); m.pool('L', 20, 5, 4); m.gate(26, 4, ['c', 'd'], {top: 1}); m.doors(28, 4);
    },
    // Three lamps over four switches.
    m => {
        m.from(2, 16); m.rock(6, 7, 15); m.rock(9, 28, 13); m.pool('L', 11, 13, 7); m.pool('W', 12, 17, 7); m.use('switch', 's', 19, 12); m.use('switch', 't', 21, 12); m.use('switch', 'u', 20, 16); m.use('switch', 'v', 22, 16); m.pool('L', 23, 13, 6); m.pool('W', 24, 17, 6);
        m.lamps.push({id: 'x', start: false, by: ['s']}, {id: 'y', start: true, by: ['s', 'u']}, {id: 'z', start: true, by: ['t', 'u', 'v']});
        m.rock(31, 32, 15); m.rock(31, 32, 11); m.rock(1, 28, 9); m.gate(24, 8, ['x', 'y', 'z']); m.pit(['green'], 8, 8); m.rock(1, 2, 7); m.rock(5, 32, 5); m.spikes(14, 15, 4); m.pool('B', 20, 5, 3); m.doors(28, 4);
    },
    // A cracked wall: the two balls have to meet.
    m => {
        m.from(2, 16); m.pit(['green', 'red'], 6, 16, 'k'); m.gate(20, 16, 'k', {crack: true}); m.pool('W', 23, 17, 3); m.rock(31, 32, 15); m.rock(9, 28, 13); m.rock(31, 32, 11);
        m.use('lever', 'a', 11, 12); m.pool('L', 15, 13, 7); m.rock(5, 28, 9); m.gate(23, 8, 'a'); m.pool('W', 18, 9, 3); m.use('bowl', 'b', 7, 8); m.use('torch', 'e', 10, 8); m.rock(1, 2, 9); m.rock(1, 2, 7); m.rock(5, 32, 5); m.crate('wood', 'c', 10, 4, 5); m.gate(22, 4, ['b', 'c', 'e'], {top: 1}); m.doors(28, 4);
    },
    // Scales want both, whatever else there is to do.
    m => {
        m.from(2, 4); m.rock(1, 26, 5); m.pool('L', 7, 5, 4); m.pool('W', 14, 5, 4); m.scale('a', 20, 4, 3); m.gate(25, 4, 'a', {top: 1});
        m.rock(7, 32, 9); m.pit(['yellow'], 14, 8); m.use('torch', 'b', 13, 8); m.use('bowl', 'c', 10, 8);
        m.rock(1, 28, 13); m.gate(8, 12, ['b', 'c']); m.pool('B', 12, 13, 3); m.spikes(19, 20, 12); m.use('lever', 'd', 26, 12); m.scale('e', 22, 16, 3); m.gate(15, 16, ['d', 'e']); m.pool('L', 8, 17, 3); m.doors(3, 16);
    },
    // A little of everything.
    m => {
        m.from(2, 16); m.crate('round', 'a', 5, 16, 6); m.gate(14, 16, 'a'); m.pool('L', 18, 17, 3); m.rock(31, 32, 15); m.use('lever', 'b', 25, 16); m.gate(28, 16, 'b');
        m.rock(5, 28, 13); m.rock(31, 32, 11); m.use('plate', 'c', 25, 12); m.gate(19, 12, ['c', 'd'], {any: true}); m.use('lever', 'd', 15, 12); m.lift(3, 12, 8, 'e'); m.rock(1, 4, 13); m.use('torch', 'e', 9, 12);
        m.rock(5, 32, 9); m.pit(['red'], 8, 8); m.use('bowl', 'f', 22, 8); m.gate(26, 8, 'f'); m.rock(31, 32, 7); m.rock(1, 28, 5); m.pool('W', 21, 5, 3); m.pool('L', 8, 5, 2); m.doors(3, 4);
    },
    // Which way? Whoever just pushes the stones on loses them.
    m => {
        m.from(30, 4); m.rock(5, 32, 5); m.crate('round', 'a', 17, 4, 6); m.trap(11, 4); m.gate(8, 4, 'a', {top: 1});
        m.rock(1, 28, 9); m.crate('round', 'b', 14, 8, -6); m.trap(20, 8); m.gate(25, 8, 'b');
        m.rock(5, 32, 13); m.use('torch', 'c', 26, 12); m.use('bowl', 'd', 19, 12); m.pool('W', 22, 13, 3); m.gate(9, 12, ['c', 'd']); m.spikes(14, 14, 12);
        m.pool('L', 9, 17, 3); m.pool('W', 16, 17, 3); m.doors(28, 16);
    },
];

/** Solves a map and plays it to the end with key presses. */
function make(at) {
    const m = sheet(); MAPS[at](m); for (const gem of m.gems) if (m.rows[gem.y][gem.x] === '#') gem.y++; // Rock hangs there.
    const map = {rows: m.rows.map(row => row.join('')), ...Object.fromEntries(['sources', 'gates', 'lifts', 'crates', 'balls', 'pits', 'lamps', 'gems'].map(key => [key, m[key]])), heroes: TEAM, start: {ember: m.at, tide: [m.at[0] + 1, m.at[1]]}, doors: {ember: m.to, tide: [m.to[0] + 2, m.to[1]]}, one: true, seed: 9000 + at};
    const nets = Object.fromEntries(TEAM.map(hero => [hero, S.paths(map, hero)])), all = {map, m};
    const got = S.solve(map, nets, TEAM, m.jobs, m.at, m.to, {most: 200000, walks: m.lamps.length ? 0 : 60, roll: S.random(at + 1)}); if (!got.plan) return {...all, failed: got.why, nets}; 
    const stuck = !!got.stuck, alone = TEAM.filter(hero => S.solve(map, nets, [hero], m.jobs, m.at, m.to, {most: 60000}).plan), steps = [];
    for (const step of got.plan) {
        if (step.job !== undefined) { steps.push({hero: step.hero, job: m.jobs[step.job]}); continue; } if (step.goal) { steps.push({hero: step.hero, to: m.to}); continue; }
        const net = nets[step.hero], before = steps.findLast(one => one.hero === step.hero), [bx, by] = before?.job ? [before.job.x, before.job.y] : before?.to ?? m.at, risky = (x, y) => map.pits.some(pit => y <= pit.y && y > pit.y - 4 && x >= pit.x0 - 2 && x <= pit.x1 + 2); let tile = null, near = Infinity;
        for (const [id, region] of net.region) if (region === step.region) { const y = Math.floor(id / net.wide), x = id % net.wide, far = Math.abs(x - bx) + Math.abs(y - by) * 5 + (risky(x, y) ? 1000 : 0) + (map.sources.some(it => it.kind === 'switch' && it.x === x && it.y === y) ? 2000 : 0); if (far < near) { near = far; tile = [x, y]; } }
        steps.push({hero: step.hero, to: tile});
    }
    for (const hero of TEAM) steps.push({hero, to: map.doors[hero]});
    let run; for (let seed = 1; seed < 6; seed++) { run = S.play(map, nets, steps, m.jobs, {seed, keep: true}); if (run.ok && run.state.falls <= 1) break; }
    return {...all, nets, alone, stuck, steps, run, failed: run.ok ? undefined : `played: ${run.why ?? 'not at the doors'}`};
}

/** Puts these maps in front of the made ones for two heroes, with their proofs. */
function write() {
    const fs = require('node:fs'), path = require('node:path'), {shorten} = require('./build.cjs'), at = path.join(__dirname, '../public/maps.js'), proofs = path.join(__dirname, 'proofs.json');
    const text = fs.readFileSync(at, 'utf8').replaceAll('\r\n', '\n'), start = text.indexOf('{'), MADE = JSON.parse(text.slice(start, text.indexOf(';\nif (typeof'))), known = JSON.parse(fs.readFileSync(proofs, 'utf8')), old = MADE[2].filter(map => map.one).length;
    const got = MAPS.map((_, i) => make(i)); for (const [i, one] of got.entries()) if (one.failed || one.alone.length) throw new Error(`map ${i + 1}: ${one.failed ?? 'one hero can do it alone'}`);
    MADE[2] = [...got.map(one => one.map), ...MADE[2].slice(old)]; known[2] = [...got.map(one => shorten(TEAM, one.run.log)), ...known[2].slice(old)];
    fs.writeFileSync(at, text.slice(0, start) + JSON.stringify(MADE).replaceAll('},{"rows"', '},\n{"rows"') + text.slice(text.indexOf(';\nif (typeof'))); fs.writeFileSync(proofs, JSON.stringify(known, null, 1) + '\n'); console.log(`${got.length} maps written`);
}

if (require.main === module && process.argv[2] === 'write') write();
else if (require.main === module) {
    const at = +(process.argv[2] ?? 1) - 1, got = make(at), {map} = got, rows = map.rows.map(row => [...row]); for (const it of map.sources) rows[it.y][Math.round(it.x)] = it.id; for (const it of map.gates) for (let y = it.top; y <= it.bottom; y++) rows[y][it.x] = '|'; for (const it of map.lifts) for (let x = it.x; x < it.x + it.w; x++) { rows[it.bottom][x] = '_'; rows[it.top][x] = '-'; } for (const it of map.crates) rows[it.y][it.x] = 'o'; for (const it of map.balls) rows[it.y][it.x] = '*'; for (const [x, y] of Object.values(map.doors)) rows[y][x] = 'D'; rows[map.start.ember[1]][map.start.ember[0]] = '1';
    console.log(`map ${at + 1}: ${got.failed ?? 'fine'}${got.alone?.length ? ', one can do it alone: ' + got.alone : ''}${got.stuck ? ', a wrong move can lose it' : ''}${got.run ? `, ${got.steps.length} steps, falls ${got.run.state.falls}, ${Math.round(got.run.state.time / 42)} s` : ''}`); if (got.failed || process.argv[3]) console.log(rows.map(row => row.join('')).join('\n'));
    if (got.failed && got.steps) console.log(got.run.times.length, 'of', got.steps.map(step => step.hero[0] + ':' + (step.job?.id ?? step.to)).join(' ')); 
}
module.exports = {make, COUNT: MAPS.length};

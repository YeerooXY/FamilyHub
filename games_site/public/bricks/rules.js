// The rules of the block game: shots, points, special balls, challenges and the end of a level. It needs physics.js and no page.
// The stage is 32 squares wide and 18 high, y goes down. 60 ticks a second, two steps of the physics in each.
(root => {
    const PHYSICS = root.PHYSICS ?? require('./physics.js'), WIDE = 32, HIGH = 18, TICKS = 60, SPEED = 75, GRAVITY = 4.2, PULL = 4.5, COUNT = 3 * TICKS, REST = 3 * TICKS;
    // Speed, gravity and weights follow measurements of the game this one is modelled on, in stage widths (owner, 1 Jan 2027: its balls
    // feel much more powerful): a full shot crosses the stage in less than half a second, and blocks fall slowly.
    // What a ball costs, how many stars it needs, and what it does. All are heavier than blocks.
    const BALLS = {
        small: {r: .26, cost: 5, stars: 0}, medium: {r: .42, cost: 10, stars: 0}, large: {r: .72, cost: 30, stars: 0},
        blast: {r: .4, cost: 20, stars: 2}, remote: {r: .4, cost: 20, stars: 5}, frost: {r: .4, cost: 15, stars: 8}, eraser: {r: .4, cost: 20, stars: 11}, vortex: {r: .46, cost: 30, stars: 14},
    };
    // worth: points when it leaves the stage. breaks: how hard a hit has to be.
    const BLOCKS = {
        green: {worth: 10}, red: {worth: -10}, steel: {dense: 3}, wood: {dense: .8}, bomb: {breaks: 3.5}, balloon: {dense: .5, lift: -6, breaks: 1.8, drag: 3}, glass: {breaks: 1.5, dense: .7},
        stone: {fixed: true}, spring: {fixed: true, bounce: 1.02, rub: .2},
    };
    const BLAST = 3.3, KICK = 15, FROST = 2.6, SWIRL = 5, SWIRLING = 3 * TICKS;

    /** Collects the blocks of a level. All places are middles. */
    function draft() {
        const list = [], put = (kind, x, y, w = 1, h = .5, more = {}) => { list.push({kind, x, y, w, h, ...more}); };
        return {
            list, put,
            /** A platform whose upper side is at y. */
            floor: (x0, x1, y, more) => put('stone', (x0 + x1) / 2, y + .25, x1 - x0, .5, more),
            /** Rows of blocks that stand on y, the first one at the bottom. kinds: one kind, or one for each row from below, or a function of column and row. bond: every other row is moved by half a block. */
            wall(kinds, x0, y, columns, rows, {w = 1, h = .5, bond = false, gap = .012} = {}) {
                for (let row = 0; row < rows; row++) for (let at = 0; at < columns - (bond && row % 2 ? 1 : 0); at++) { const kind = typeof kinds === 'function' ? kinds(at, row) : Array.isArray(kinds) ? kinds[row] : kinds; if (kind) put(kind, x0 + w / 2 + at * (w + gap) + (bond && row % 2 ? w / 2 : 0), y - h / 2 - row * h, w, h); }
            },
            /** A house of cards: pillars with beams on them. */
            cards(kind, x, y, wide, {w = 1.5, h = 1.5, beam = kind} = {}) { for (let row = 0; row < wide; row++) { const many = wide - row, left = x - many * w / 2; for (let i = 0; i <= many; i++) put(kind, left + i * w, y - row * (h + .3) - h / 2, .3, h); for (let i = 0; i < many; i++) put(beam, left + (i + .5) * w, y - row * (h + .3) - h - .15, w - .02, .3); } },
        };
    }
    function build(level) { const sheet = draft(); level.make?.(sheet); for (const [kind, x, y, w, h, more] of level.blocks ?? []) sheet.put(kind, x, y, w, h, more ?? {}); return sheet.list; }

    /** The places of the circles, one for each player: [x, y, r]. Without a second one it lies on the other side. */
    const circles = (level, players) => players < 2 ? [level.at] : [level.at, level.two ?? [WIDE - level.at[0], level.at[1], level.at[2]]];
    const reachFor = (level, mode) => mode === 'duel' ? Math.ceil(level.goal / 20) * 10 : level.goal;

    /** mode: 'team' shares the points, 'duel' counts them for each. tell(what, more): something happened. */
    function makeGame(level, {players = 1, mode = 'team', tell = () => {}} = {}) {
        const duel = mode === 'duel' && players > 1, goal = reachFor(level, duel ? 'duel' : 'team'), hits = [], bursts = []; let time = 0, count = null, done = false, shots = 0, lastShot = -999;
        const world = PHYSICS.makeWorld({pull: GRAVITY, tell: (a, b, hard, fresh) => { if (hard > .02 || fresh) hits.push([a, b, hard, fresh]); }}), points = [0, 0], seen = {red: 0, green: 0, booms: 0, kinds: new Set()};
        for (const {kind, x, y, w, h, c = 1, s = 0, spin = 0, held = false} of build(level)) { const {dense, lift, drag, fixed, bounce, rub} = BLOCKS[kind]; const one = world.add({x, y, hw: w / 2, hh: h / 2, c, s, spin, fixed: !!fixed, asleep: !level.custom, kind, w0: w, h0: h, ...dense && {dense}, ...lift && {lift, asleep: false}, ...drag && {drag}, ...bounce && {bounce}, ...rub && {rub}}); if (held) { one.held = true; one.asleep = false; } }
        const green = world.bodies.filter(one => one.kind === 'green').length, total = () => points[0] + points[1], hurry = one => one.vx * one.vx + one.vy * one.vy;

        /** Everything around a point is pushed away. */
        function boom(x, y, by, strength = 1) {
            tell('boom', {x, y}); seen.booms++;
            for (const one of world.bodies) {
                if (one.fixed || one.gone) continue; const dx = one.x - x, dy = one.y - y, far = Math.sqrt(dx * dx + dy * dy); if (far > BLAST) continue;
                if (one.kind === 'bomb') { one.fuse ??= 7; one.by = by; continue; } if (one.kind === 'balloon' || one.kind === 'glass') { shatter(one); continue; }
                const force = KICK * strength * (1 - far / BLAST * .75) / Math.max(1, Math.sqrt(one.mass)), d = far || 1; one.by = by; world.shove(one, dx / d * force, dy / d * force - force * .15, dx * .6);
            }
        }
        function shatter(one) { if (one.gone) return; one.gone = true; tell('shatter', {x: one.x, y: one.y, kind: one.kind, w: one.w0, h: one.h0, c: one.c, s: one.s}); wakeAround(one); }
        const wakeAround = one => { for (const other of world.bodies) if (other !== one && !other.fixed && !other.held && Math.abs(other.x - one.x) < one.reach + other.reach + .2 && Math.abs(other.y - one.y) < one.reach + other.reach + .2) world.wake(other); };
        function used(ball) { if (ball.gone) return; ball.gone = true; }

        function struck() {
            for (const [a, b, hard, fresh] of hits) {
                if (a.gone || b.gone) continue;
                if (fresh) { // Whoever set a block moving gets its points.
                    const [quick, slow] = hurry(a) > hurry(b) ? [a, b] : [b, a]; if (quick.by !== undefined && !slow.ball) slow.by = quick.by; if (a.ball && !b.ball) b.by = a.by; if (b.ball && !a.ball) a.by = b.by;
                    if (hard > .25) tell('hit', {hard, kind: a.ball ? b.kind : a.kind, ball: !!(a.ball || b.ball)});
                }
                for (const one of [a, b]) { const most = BLOCKS[one.kind]?.breaks; if (most && hard > most) { if (one.kind === 'bomb') one.fuse ??= 1; else shatter(one); } }
                const ball = a.ball ? a : b.ball ? b : null, other = ball === a ? b : a; if (!ball || !fresh || other.ball) continue;
                if (ball.ball === 'blast') { used(ball); bursts.push([ball.x, ball.y, ball.by]); }
                else if (ball.ball === 'frost' && !other.fixed) {
                    used(ball); tell('frost', {x: ball.x, y: ball.y}); for (const one of world.bodies) if (!one.fixed && !one.ball && !one.gone && (one.x - ball.x) * (one.x - ball.x) + (one.y - ball.y) * (one.y - ball.y) < FROST * FROST) { one.held = true; one.asleep = false; one.vx = one.vy = one.w = 0; one.iced = true; }
                } else if (ball.ball === 'eraser' && !other.fixed) { other.gone = true; wakeAround(other); tell('erase', {x: other.x, y: other.y, w: other.w0, h: other.h0, c: other.c, s: other.s, kind: other.kind}); if (++ball.used >= 4) used(ball); }
                else if (ball.ball === 'vortex' && !ball.swirl) { ball.swirl = SWIRLING; tell('vortex', {x: ball.x, y: ball.y}); }
            }
            hits.length = 0; for (const [x, y, by] of bursts.splice(0)) boom(x, y, by);
        }

        /** One tick. events: [['shot', player, kind, x, y, vx, vy], ['burst', player]] of this moment. */
        function tick(events = []) {
            if (done) return; time++;
            for (const [what, by, kind, x, y, vx, vy] of events) {
                if (what === 'shot') {
                    const {r, cost} = BALLS[kind], one = world.add({x, y, r, dense: 7, bounce: .25, rub: .4, ball: kind, by, used: 0}); one.vx = vx; one.vy = vy; one.bornAt = time; points[by] -= cost; shots++; seen.kinds.add(kind); lastShot = time; if (count !== null) count = COUNT; tell('shot', {by, kind, x, y});
                } else if (what === 'burst') { const one = world.bodies.findLast(ball => ball.ball === 'remote' && ball.by === by && !ball.gone); if (one) { used(one); bursts.push([one.x, one.y, by]); } }
            }
            // The faster the quickest ball, the shorter the steps: none moves further than about the thickness of a block.
            let quick = 0; for (const one of world.bodies) if (!one.asleep && !one.fixed) quick = Math.max(quick, hurry(one)); const parts = quick > 45 * 45 ? 5 : quick > 22 * 22 ? 3 : 2;
            for (let i = 0; i < parts; i++) { world.step(1 / TICKS / parts); struck(); }
            for (const one of world.bodies) {
                if (one.gone) continue; if (!one.held) one.iced = false;
                if (one.fuse && --one.fuse === 0) { one.gone = true; boom(one.x, one.y, one.by); }
                if (one.swirl) { // It draws everything around it in and lets go at the end.
                    one.vx *= .9; one.vy *= .9; for (const other of world.bodies) { if (other.fixed || other.ball || other.gone) continue; const dx = one.x - other.x, dy = one.y - other.y, far = Math.sqrt(dx * dx + dy * dy); if (far > SWIRL || far < .3) continue; const force = .62 * (1 - far / SWIRL) + .12; world.shove(other, dx / far * force - dy / far * .16, dy / far * force + dx / far * .16); other.by = one.by; }
                    if (--one.swirl === 0) { used(one); boom(one.x, one.y, one.by, .8); }
                }
                if (one.ball && one.asleep && (one.rest = (one.rest ?? 0) + 1) > REST) used(one);
                if (one.x > -1.6 && one.x < WIDE + 1.6 && one.y < HIGH + 1.4 && one.y > (one.kind === 'balloon' ? -2 : -45)) continue;
                one.gone = true; const worth = BLOCKS[one.kind]?.worth; if (!worth) continue;
                points[one.by ?? 0] += worth; seen[one.kind]++; tell('points', {by: one.by ?? 0, worth, x: Math.max(.8, Math.min(WIDE - .8, one.x)), y: Math.max(1, Math.min(HIGH - .8, one.y)), chain: time - (tick.last ?? -99) < 45 ? tick.chain = (tick.chain ?? 0) + 1 : tick.chain = 0}); tick.last = time;
            }
            // At the goal a countdown runs once the stage is calm. Another shot starts it anew, and lost points stop it.
            const reached = duel ? Math.max(...points) >= goal : total() >= goal, over = duel && seen.green >= green; if (!reached && !over) { if (count !== null) tell('stopped'); count = null; }
            else { count ??= COUNT; if (calm() || time - lastShot > 6 * TICKS) { if (count % TICKS === 0 && count) tell('count', {left: count / TICKS}); if (--count < 0) { done = true; tell('done', result()); } } }
        }
        const calm = () => world.bodies.every(one => one.fixed || one.asleep || one.held || one.kind === 'balloon' || one.lift < 0 || !one.ball && hurry(one) < .4);
        /** Whether the challenge of the level is met so far. */
        const met = () => !!level.star && meets(level.star, {shots, red: seen.red, green: seen.green, of: green, booms: seen.booms, points: total(), kinds: seen.kinds, seconds: time / TICKS});
        const result = () => ({points: [...points], total: total(), goal, shots, seconds: Math.round(time / TICKS), star: met(), winner: duel ? points[0] === points[1] ? -1 : points[0] > points[1] ? 0 : 1 : null});
        return {world, tick, points, result, met, goal, duel, green, seen, get total() { return total(); }, get time() { return time; }, /** The seconds left, or null. */ get count() { return count === null ? null : Math.ceil(count / TICKS); }, get done() { return done; }, get shots() { return shots; },
            /** A checksum, to compare two devices. */
            sum() { let sum = 0x811c9dc5; for (const one of world.bodies) for (const value of [one.x, one.y, one.s, one.vx]) sum = Math.imul(sum ^ Math.round(value * 1e6), 0x01000193); return (sum >>> 0).toString(36); }};
    }
    function meets(star, {shots, red, green, of, booms, points, kinds, seconds}) {
        return (star.shots === undefined || shots <= star.shots) && (!star.clean || red === 0) && (!star.all || green === of) && (!star.quiet || booms === 0) && (star.points === undefined || points >= star.points) && (!star.only || [...kinds].every(kind => kind === star.only)) && (star.seconds === undefined || seconds <= star.seconds);
    }
    /** From where the finger went down to where it is: the shot goes the other way. Returns [vx, vy, power 0..1]. */
    function aim(x, y, px, py) { const dx = x - px, dy = y - py, far = Math.sqrt(dx * dx + dy * dy), power = Math.min(1, far / PULL); if (far < .25) return [0, 0, 0]; const round = value => Math.round(value * 1000) / 1000; return [round(dx / far * power * SPEED), round(dy / far * power * SPEED), power]; }

    const BRICKS = {makeGame, build, circles, reachFor, aim, BALLS, BLOCKS, WIDE, HIGH, TICKS, SPEED, GRAVITY, PULL, SWIRL}; if (typeof module === 'object') module.exports = BRICKS; else root.BRICKS = BRICKS;
})(globalThis);

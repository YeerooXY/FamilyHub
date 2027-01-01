// Levels that people build: as short text for a link and for the room, as a level for rules.js, and what is wrong with one.
// A model: {name, at: [x, y], two: [x, y], goal, star: null or [what, value], blocks: [{kind, x, y, w, h, turn, held, spin}]}. turn counts steps of 22.5 degrees.
(root => {
    const KINDS = ['green', 'red', 'steel', 'wood', 'bomb', 'balloon', 'glass', 'stone', 'spring'], FIXED = new Set(['stone', 'spring']), SQUARE = new Set(['bomb', 'balloon']), STARS = ['shots', 'clean', 'all', 'quiet', 'points', 'only', 'seconds'], BALLS = ['small', 'medium', 'large'];
    const MOST = 200, NAME = 24, RADIUS = 2.4, WIDE = 32, HIGH = 18, GOAL = 1200, LONGEST = 1900, MARK = 1, STEP = {points: 5, seconds: 5};
    // Written out, so that every device has exactly the same directions.
    const TURNS = [[1, 0], [.9238795325112867, .3826834323650898], [.7071067811865476, .7071067811865476], [.3826834323650898, .9238795325112867], [0, 1], [-.3826834323650898, .9238795325112867], [-.7071067811865476, .7071067811865476], [-.9238795325112867, .3826834323650898]];
    const biggest = kind => FIXED.has(kind) ? 20 : SQUARE.has(kind) ? 2 : 8, within = (value, from, to) => value >= from && value <= to, clean = name => [...String(name ?? '').normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, NAME).join('').trim();

    function write({name, at, two, goal, star, blocks}) {
        const letters = new TextEncoder().encode(clean(name)), what = star ? STARS.indexOf(star[0]) + 1 : 0, value = !what ? 0 : star[0] === 'only' ? BALLS.indexOf(star[1]) : Math.round((star[1] ?? 0) / (STEP[star[0]] ?? 1));
        const bytes = [MARK, at[0] * 4, at[1] * 4, two[0] * 4, two[1] * 4, goal / 5, what, value, letters.length, ...letters]; for (const one of blocks) bytes.push(KINDS.indexOf(one.kind) | (one.held ? 16 : 0) | (one.spin ? 32 : 0), one.x * 8, one.y * 8, one.w * 4, one.h * 4, one.turn);
        return btoa(String.fromCharCode(...bytes.map(Math.round))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    }
    /** The model, or null when the text is not a level. It may come from anybody. */
    function read(text) {
        if (typeof text !== 'string' || text.length > LONGEST || !/^[\w-]+$/.test(text)) return null; let bytes; try { bytes = Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), one => one.charCodeAt(0)); } catch { return null; }
        const [mark, ax, ay, bx, by, goal, what, value, long] = bytes, from = 9 + long; if (bytes.length < 9 || mark !== MARK || bytes.length < from || (bytes.length - from) % 6 || (bytes.length - from) / 6 > MOST || !goal || goal * 5 > GOAL || what > STARS.length) return null;
        const inside = (x, y) => within(x / 4, RADIUS, WIDE - RADIUS) && within(y / 4, RADIUS, HIGH - RADIUS); if (!inside(ax, ay) || !inside(bx, by)) return null;
        const kind = STARS[what - 1], star = !what ? null : [kind, kind === 'only' ? BALLS[value] : ['clean', 'all', 'quiet'].includes(kind) ? true : value * (STEP[kind] ?? 1)]; if (star && !star[1]) return null;
        const blocks = []; for (let i = from; i < bytes.length; i += 6) { const [sort, x, y, w, h, turn] = bytes.subarray(i, i + 6), one = {kind: KINDS[sort & 15], x: x / 8, y: y / 8, w: w / 4, h: h / 4, turn, held: !!(sort & 16), spin: !!(sort & 32)}; if (!one.kind || sort > 63 || turn > 7 || y > HIGH * 8 || !w || !h || Math.max(one.w, one.h) > biggest(one.kind) || SQUARE.has(one.kind) && w !== h || one.held && FIXED.has(one.kind) || one.spin && !FIXED.has(one.kind)) return null; blocks.push(one); }
        let name; try { name = clean(new TextDecoder('utf-8', {fatal: true}).decode(bytes.subarray(9, from))); } catch { return null; } return {name, at: [ax / 4, ay / 4], two: [bx / 4, by / 4], goal: goal * 5, star, blocks};
    }
    /** For rules.js. Blocks are a hair narrower than drawn, so that neighbours do not rub, and they are awake: what nothing holds falls down. */
    function level(model) {
        const {name, at, two, goal, star, blocks} = model;
        return {custom: true, name, at: [...at, RADIUS], two: [...two, RADIUS], goal, star: star && {[star[0]]: star[1]}, blocks: blocks.map(({kind, x, y, w, h, turn, held, spin}) => [kind, x, y, FIXED.has(kind) ? w : w - .012, h, {c: TURNS[turn][0], s: TURNS[turn][1], held, spin: spin ? 1.5 : 0}])};
    }

    const corners = ({x, y, w, h, turn}) => { const [c, s] = TURNS[turn]; return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [x + c * a * w / 2 - s * b * h / 2, y + s * a * w / 2 + c * b * h / 2]); };
    /** How far two blocks reach into each other: at least this much along every direction. */
    function overlap(a, b) { const p = corners(a), q = corners(b); let least = Infinity; for (const {turn} of [a, b]) for (const [ux, uy] of [TURNS[turn], [-TURNS[turn][1], TURNS[turn][0]]]) { const on = dots => dots.map(([x, y]) => x * ux + y * uy), m = on(p), n = on(q); least = Math.min(least, Math.min(Math.max(...m), Math.max(...n)) - Math.max(Math.min(...m), Math.min(...n))); if (least <= .03) return 0; } return least; }
    /** The distance from a point to a block; 0 inside. */
    function away({x, y, w, h, turn}, px, py) { const [c, s] = TURNS[turn], dx = px - x, dy = py - y, a = Math.max(0, Math.abs(c * dx + s * dy) - w / 2), b = Math.max(0, Math.abs(-s * dx + c * dy) - h / 2); return Math.sqrt(a * a + b * b); }
    const possible = model => model.blocks.filter(one => one.kind === 'green').length * 10;
    /** What keeps a level from being played: [what, the numbers of the blocks]. An empty list when all is well. */
    function faults(model) {
        const {blocks, at, two, goal} = model, found = [], clash = new Set(), under = new Set(); if (!possible(model)) found.push(['green', []]); else if (goal > possible(model) - 5) found.push(['goal', []]);
        blocks.forEach((a, i) => { for (let j = i + 1; j < blocks.length; j++) { const b = blocks[j]; if (!(FIXED.has(a.kind) && FIXED.has(b.kind)) && Math.abs(a.x - b.x) < 21 && overlap(a, b)) clash.add(i).add(j); } for (const [x, y] of [at, two]) if (away(a, x, y) < RADIUS) under.add(i); });
        if (clash.size) found.push(['clash', [...clash]]); if (under.size) found.push(['circle', [...under]]); if (Math.hypot(at[0] - two[0], at[1] - two[1]) < RADIUS * 2) found.push(['circles', []]); return found;
    }
    const CUSTOM = {KINDS, FIXED, SQUARE, STARS, BALLS, TURNS, MOST, NAME, RADIUS, GOAL, biggest, clean, write, read, level, corners, overlap, away, possible, faults}; if (typeof module === 'object') module.exports = CUSTOM; else root.CUSTOM = CUSTOM;
})(globalThis);

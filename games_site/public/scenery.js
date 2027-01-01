// The part of the stage that stands still: the wall of the cave in two sheets that glide behind, the rock, and what hangs and grows
// there. It is painted in blocks of eight squares when they first come into the picture.
(root => {
    const {mix, light, dark, dice, spot, poly, box, disc, outline, grain, knife, hollow} = root.PAPER;
    const ROCK = '#43597a', FLOOR = '#7488a4', DEEP = '#0b2d43', PLANT = '#185a60', BRACKET = '#2a425e';
    const BLOCK = 8, ROUGH = 12, WALL = {wide: 28, high: 20};
    const FLUID = {L: '#f0601c', W: '#1c74e0', A: '#7d3ed6', E: '#c83a86', T: '#1f7f6c', B: '#10151c'};
    root.FLUID = FLUID;

    /** One sheet of the cave's wall with squares of the given size. It fits to itself on all sides. depth 0 lies behind and is closed, 1 lies in front of it. */
    function wall(depth, size) {
        const {wide, high} = WALL, sheet = document.createElement('canvas'), pen = sheet.getContext('2d', {alpha: depth > 0}), roll = dice(41 + depth * 17);
        sheet.width = wide * size; sheet.height = high * size; pen.scale(size, size);
        const {cut} = knife(pen, size), tints = depth ? ['#103d56', '#0f364e', '#13465a'] : ['#0a2639', '#0d3349', '#0b2c41', '#0f394f'];
        if (!depth) { pen.fillStyle = DEEP; pen.fillRect(0, 0, wide, high); }
        for (let i = 0, many = depth ? 4 : 7; i < many; i++) {
            const x = (i + .2 + roll() * .6) * wide / many, half = depth ? .7 + roll() * 1 : 1.2 + roll() * 1.6, left = [], right = [], tint = tints[Math.floor(roll() * tints.length)];
            for (let y = roll() * 2; y < high - 1; y += 1.4 + roll() * 2.6) { left.push([-half * (.65 + roll() * .8), y]); right.push([half * (.65 + roll() * .8), y + .7 * roll()]); }
            const around = side => [-high, 0, high].flatMap(more => side.map(([a, b]) => [a, b + more]));
            for (const side of [-wide, 0, wide]) cut(poly([...around(left), ...around(right).reverse()].map(([a, b]) => [x + a + side, b]), .16), tint, {lift: 1.6, dim: depth ? .9 : .6, rim: depth ? .035 : .02});
        }
        grain(pen, size);
        return sheet;
    }
    let walls = {}; // The same two for every map, in one size.

    root.makeScenery = map => {
        const high = map.rows.length, wide = map.rows[0].length, tile = (x, y) => map.rows[y]?.[x] ?? '#', rock = (x, y) => tile(x, y) === '#', free = (x, y) => tile(x, y) === '.';
        const blocks = new Map(); let size = 0, rough = null;

        // How many squares of rock lie around a square: thick rock gets more sheets on top.
        const thick = map.rows.map(row => Array.from(row, () => 9));
        for (let y = 0; y < high; y++) for (let x = 0; x < wide; x++) if (!rock(x, y)) for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) if (thick[y + b]?.[x + a] !== undefined) thick[y + b][x + a] = Math.min(thick[y + b][x + a], Math.max(Math.abs(a), Math.abs(b)));
        const within = (at, end) => Math.max(0, Math.min(end - 1, at)), depth = (x, y) => thick[within(y, high)][within(x, wide)] + Math.max(0, -x, x - wide + 1, -y, y - high + 1), NEXT = [-1, 0, 1];
        const thicker = than => (x, y) => depth(x, y) >= than && NEXT.some(b => NEXT.some(a => depth(x + a, y + b) >= 3));

        // Plants, boulders and stones that hang down keep away from everything a hero uses.
        const things = [...map.sources.map(it => [it.x + .5, it.y, 1.7 + (it.w ?? 1) / 2]), ...map.gates.map(it => [it.x + .5, it.bottom, 1.6]), ...map.lifts.flatMap(it => [it.top, it.bottom].map(y => [it.x + it.w / 2, y, it.w])), ...Object.values(map.doors).map(([x, y]) => [x + .5, y, 1.6]),
            ...map.crates.map(it => [it.x + .5, it.y, 1.4]), ...map.gems.map(it => [it.x + .5, it.y + 2, 1.2])];
        const quiet = (x, y) => !things.some(([a, b, far]) => Math.abs(a - x) < far && Math.abs(b - y) < 4.5), growth = [], roll = dice(map.seed * 31 + 7);
        const plant = one => { if (!growth.some(({kind, x, y}) => kind === one.kind && y === one.y && Math.abs(x - one.x) < 2.6)) growth.push(one); };
        for (let y = 0; y < high; y++) for (let x = 1; x < wide - 1; x++) {
            const [what, big, tint, lean] = [roll(), roll(), roll(), roll()]; if (!free(x, y) || !quiet(x + .5, y)) continue;
            const row = test => test(x - 1) && test(x) && test(x + 1);
            if (row(a => rock(a, y + 1) && free(a, y))) { if (what < .16) plant({kind: 'plant', x: x + .5, y: y + 1.1, big: .7 + big * .6, tint, lean}); else if (what < .23) plant({kind: 'boulder', x: x + .5, y: y + 1.1, big: .6 + big * .8, tint, lean}); }
            if (row(a => rock(a, y - 1) && free(a, y))) { if (what > .66) plant({kind: 'shard', x: x + .5, y: y - .1, big: .8 + big * big * 1.1, tint, lean}); else if (what > .6) plant({kind: 'bracket', x: x + .5, y: y - .1, big: 1 + big * .3, tint, lean}); }
        }
        function grow({cut}, {kind, x, y, big, tint, lean}) {
            if (kind === 'plant') {
                const path = new Path2D();
                for (let i = 0, many = 5; i < many; i++) { const a = (i - (many - 1) / 2) * .52 + (lean - .5) * .2, l = big * (1 - Math.abs(i - 2) * .13); path.ellipse(x + Math.sin(a) * l * .55, y - .05 - Math.cos(a) * l * .55, l * .16, l * .5, a, 0, Math.PI * 2); path.closePath(); }
                cut(path, mix(PLANT, '#23756f', tint), {lift: .8});
            } else if (kind === 'boulder') cut(poly([[-.75, 0], [-.62, -.5], [-.2 + lean * .2, -.92], [.3, -.8 + tint * .2], [.7, -.35], [.78, 0]].map(([a, b]) => [x + a * big, y + b * big]), .1), mix('#1a4a65', '#2c4c69', tint), {lift: 1.2, fade: [y - big, y]});
            else if (kind === 'shard') cut(poly([[-.42, 0], [-.34, .45], [-.12 + lean * .2, 1], [.12, .62], [.36, .3], [.42, 0]].map(([a, b]) => [x + a * (.7 + big * .4), y + b * big]), .05), mix('#174a66', '#1d5f68', tint), {lift: 1.3, fade: [y, y + big]});
            else cut(poly([[-.62, 0], [-.36, .46], [.36, .46], [.62, 0]].map(([a, b]) => [x + a * big, y + b * big]), .04), BRACKET, {lift: 1.2, fade: [y, y + .5]});
        }
        // Runs of the same square in one row, as [first, end] pairs.
        function runs(y, x0, x1, test) { const list = []; for (let x = x0; x <= x1; x++) if (test(x, y)) { if (list.length && list.at(-1)[1] === x) list.at(-1)[1]++; else list.push([x, x + 1]); } return list; }

        function door({cut, pen}, name, [x, y]) {
            const colour = root.COLOUR[name], arch = more => { const path = new Path2D(), r = .5 + more; path.moveTo(x + .5 - r, y + 1.1); path.lineTo(x + .5 - r, y - .2); path.arc(x + .5, y - .2, r, Math.PI, 0); path.lineTo(x + .5 + r, y + 1.1); path.closePath(); return path; };
            cut(arch(.13), colour, {lift: 1.2, rim: .06}); cut(arch(-.04), dark(colour, .74), {lift: 0, rim: 0});
            // Whose door it is shows without colours too: the hero's own shape in the back of the arch.
            pen.save(); pen.translate(x + .5, y + .86); pen.scale(.72, .72); pen.fillStyle = dark(colour, .5); pen.fill(root.heroShape(name)); pen.restore();
        }
        function rail({cut}, x, top, bottom) {
            cut(box(x - .11, top, .22, bottom - top, .06), '#18222f', {lift: .8, rim: .02});
            for (let y = top + .2; y < bottom - .3; y += .5) cut(box(x - .055, y, .11, .28, .05), '#4a586d', {lift: 0, rim: .02});
        }

        /** Paints one part of the stage on a canvas of its own. */
        function paint(pen, S, left, top, across, tall) {
            const x0 = Math.floor(left) - 2, y0 = Math.floor(top) - 2, x1 = Math.ceil(left + across) + 2, y1 = Math.ceil(top + tall) + 2, table = knife(pen, S), {cut} = table;
            pen.setTransform(S, 0, 0, S, -left * S, -top * S);
            for (const it of growth) if (it.x > x0 && it.x < x1 && it.y > y0 - 1 && it.y < y1 + 1) grow(table, it);
            for (const name of map.heroes) if (map.doors[name][0] > x0 - 1 && map.doors[name][0] < x1 + 1) door(table, name, map.doors[name]);
            for (const lift of map.lifts) if (lift.x + lift.w > x0 && lift.x < x1) for (const x of [lift.x - .02, lift.x + lift.w + .02]) rail(table, x, lift.top - .9, lift.bottom + 1.1);

            // The rock: a sheet with its floor seen from slightly above, and more sheets on top where it is thick.
            const under = (x, y) => rock(x, y) || tile(x, y) in FLUID, sheet = outline(under, x0, y0, x1, y1, .1), side = (x, y) => under(x, y) ? 0 : .1;
            cut(sheet, ROCK, {lift: 2.8, rim: .05});
            pen.save(); pen.clip(sheet);
            for (let y = y0; y <= y1; y++) {
                for (const [from, end] of runs(y, x0, x1, (a, b) => rock(a, b) && !under(a, b - 1))) {
                    const l = from - side(from - 1, y - 1), r = end + side(end, y - 1), shade = pen.createLinearGradient(0, y, 0, y + 1); shade.addColorStop(0, 'rgba(190,215,245,.18)'); shade.addColorStop(1, 'rgba(190,215,245,0)'); pen.fillStyle = shade; pen.fillRect(from, y, end - from, 1);
                    cut(box(l, y - .2, r - l, .38, 0), FLOOR, {lift: .7, rim: .035}); pen.fillStyle = light(FLOOR, .34); pen.fillRect(from, y, end - from, .035);
                }
                for (const [from, end] of runs(y, x0, x1, (a, b) => under(a, b) && !under(a, b + 1))) { const shade = pen.createLinearGradient(0, y - .2, 0, y + 1); shade.addColorStop(0, 'rgba(3,14,26,0)'); shade.addColorStop(1, 'rgba(3,14,26,.42)'); pen.fillStyle = shade; pen.fillRect(from, y - .2, end - from, 1.2); }
            }
            // A pool lies in a hollow of the floor.
            for (let y = y0; y <= y1; y++) for (const kind in FLUID) for (const [from, end] of runs(y, x0 - 12, x1 + 12, (a, b) => tile(a, b) === kind)) {
                pen.fillStyle = FLOOR; pen.fill(hollow(from, y, end - from, .1, .17)); pen.fillStyle = light(FLOOR, .34); pen.fill(hollow(from, y, end - from, .1, .035));
                pen.save(); pen.clip(hollow(from, y, end - from, .3)); pen.fillStyle = DEEP; pen.fillRect(from, y - .3, end - from, 1); pen.fillStyle = dark(FLUID[kind], kind === 'B' ? .4 : .55); pen.fillRect(from, y + .12, end - from, 1); pen.restore();
            }
            pen.restore();
            [[2, '#4a6385'], [3, '#527094']].forEach(([than, colour]) => cut(outline(thicker(than), x0 - 4, y0 - 4, x1 + 4, y1 + 4, .4, .5), colour, {lift: 1.7, rim: .05}));

            for (let y = y0; y <= y1; y++) {
                for (const [from, end] of runs(y, x0 - 6, x1 + 6, (a, b) => tile(a, b) === '=')) {
                    for (const x of [from + .3, end - .3]) cut(poly([[x - .26, y + .1], [x - .13, y + .44], [x + .13, y + .44], [x + .26, y + .1]], .03), BRACKET, {lift: .8});
                    cut(box(from, y, end - from, .22, .05), '#8b9cb6', {lift: 1.3});
                }
                for (let x = x0; x <= x1; x++) if (tile(x, y) === '^') for (let i = 0; i < 3; i++) {
                    const l = x + i / 3 + .01, m = x + (i + .5) / 3, r = x + (i + 1) / 3 - .01, tip = y + .36 + spot(x * 3 + i, y) * .1;
                    cut(poly([[l, y + 1.03], [m, tip], [r, y + 1.03]], .02), '#dfe6ef', {lift: .7, rim: .02}); cut(poly([[m, tip + .03], [r, y + 1.03], [m, y + 1.03]], .01), '#a3b0c4', {lift: 0, rim: 0});
                }
            }
            grain(pen, S);
        }

        function sheetOf(S, from, to, back) {
            const sheet = document.createElement('canvas'), pen = sheet.getContext('2d'); sheet.width = Math.ceil((to - from) * S); sheet.height = Math.ceil(high * S);
            if (back) { pen.fillStyle = back; pen.fillRect(0, 0, sheet.width, sheet.height); }
            paint(pen, S, from, 0, to - from, high);
            return sheet;
        }

        return {
            /** The stage behind everything that moves. left and top: the corner of the picture in squares. aim: the corner it is on its way to. still: the walls do not glide. */
            draw(pen, S, left, top, across, tall, still, aim) {
                // Walls in the size they are shown in need no scaling, which costs much where the browser draws without the graphics card.
                const grid = Math.min(S, 128); if (S !== size) { blocks.clear(); size = S; } if (walls.grid !== grid) walls = {grid, sheets: [wall(0, grid), wall(1, grid)]};
                walls.sheets.forEach((sheet, i) => {
                    const part = still ? 1 : i ? .7 : .45, w = WALL.wide * S, h = WALL.high * S, x = Math.round(left * (1 - part) * S), y = Math.round(top * (1 - part) * S), lx = Math.round(left * S), ly = Math.round(top * S);
                    for (let a = Math.floor((lx - x) / w); a * w + x < lx + across * S; a++) for (let b = Math.floor((ly - y) / h); b * h + y < ly + tall * S; b++) pen.drawImage(sheet, a * w + x, b * h + y, w, h);
                });
                // The blocks a part of the map lies in. more: that many squares around it as well. Beyond the edge of the map there is only rock, and it is painted where the view shows it.
                const span = (at, size, all, more) => { const list = []; for (let i = Math.max(Math.min(0, Math.floor(at / BLOCK)), Math.floor((at - more) / BLOCK)); i * BLOCK < Math.min(Math.max(all, at + size), at + size + more); i++) list.push(i); return list; };
                const cover = (x, y, more = 0) => span(y, tall, high, more).flatMap(b => span(x, across, wide, more).map(a => [a, b, a + ' ' + b])), beyond = (a, b) => a < 0 || b < 0 || a * BLOCK >= wide || b * BLOCK >= high;
                rough ??= sheetOf(ROUGH, 0, wide);
                for (const [a, b, key] of cover(left, top)) {
                    const block = blocks.get(key);
                    if (block) { pen.drawImage(block, a * BLOCK * S, b * BLOCK * S); blocks.delete(key); blocks.set(key, block); }
                    else if (beyond(a, b)) { pen.fillStyle = '#4a6385'; pen.fillRect(a * BLOCK * S, b * BLOCK * S, BLOCK * S, BLOCK * S); }
                    else pen.drawImage(rough, a * BLOCK * ROUGH, b * BLOCK * ROUGH, BLOCK * ROUGH, BLOCK * ROUGH, a * BLOCK * S, b * BLOCK * S, BLOCK * S, BLOCK * S);
                }
                // Painting a block takes a moment, so it is done for one or two in each picture, first where the view will be, then around it.
                // Until then a small picture of the whole map stands in, which nobody sees while the view flies to another hero.
                const wanted = cover(aim.left, aim.top, BLOCK), far = ([a, b]) => Math.hypot((a + .5) * BLOCK - aim.left - across / 2, (b + .5) * BLOCK - aim.top - tall / 2), from = performance.now();
                for (const [a, b, key] of wanted.filter(([, , key]) => !blocks.has(key)).sort((one, two) => far(one) - far(two)).slice(0, 2)) {
                    const block = document.createElement('canvas'); block.width = block.height = BLOCK * S; paint(block.getContext('2d'), S, a * BLOCK, b * BLOCK, BLOCK, BLOCK); blocks.set(key, block);
                    if (performance.now() - from > 5) break;
                }
                // The blocks seen last stay, so walking back and forth paints nothing again.
                for (const key of blocks.keys()) { if (blocks.size <= wanted.length * 1.6) break; blocks.delete(key); }
            },
            /** A whole stage of the map as one picture, for the view of everything. */
            whole: (S, from, to) => sheetOf(S, from, to, DEEP),
        };
    };
})(globalThis);

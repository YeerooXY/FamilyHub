// Draws a Topple board on its canvas: the floor with its special tiles, and the block at rest, tipping, falling, sinking or leaping.
// One tile is one unit; x runs right, y towards you and z up. The floor's top is at z 0. The light comes from the far left.
export const UP = 0, RIGHT = 1, DOWN = 2, LEFT = 3;
export const UPRIGHT = 0, ACROSS = 1, ALONG = 2;
// How deep the block stands in the hole of a board solved in the fewest moves.
export const SOCKET = .85;
// The canvas reaches this many pixels past the board on every side, so light near its edge fades out. topple.css has the same number.
const ROOM = 56;
const THICK = .36, TILT = 40 * Math.PI / 180, EYE = 24, GAP = .03, BEVEL = .05;
// How far the block stays inside its tiles, and the opening of the hole and of a lift. The opening is the wider one, so the block goes
// through it whole.
const BODY = .1, OPENING = .07;
const NAMES = ['floor', 'floor-2', 'weak', 'bridge', 'lift', 'hole', 'rim', 'block', 'gold'];

// The colours come from topple.css, so both themes and the tokens apply; shading the sides needs them as numbers.
export function colours(screen) {
    if (screen.colours) return screen.colours;
    const probe = document.createElement('i'), dot = Object.assign(document.createElement('canvas'), {width: 1, height: 1}).getContext('2d', {willReadFrequently: true});
    screen.board.append(probe);
    const found = {};
    for (const name of NAMES) {
        probe.style.color = `var(--tp-${name})`;
        dot.fillStyle = getComputedStyle(probe).color;
        dot.fillRect(0, 0, 1, 1);
        found[name] = [...dot.getImageData(0, 0, 1, 1).data].slice(0, 3);
    }
    probe.remove();
    return screen.colours = found;
}

// Below 1 a colour darkens, above 1 it goes towards white.
export function shade(rgb, light, alpha = 1) {
    return `rgba(${rgb.map(value => Math.round(light > 1 ? value + (255 - value) * (light - 1) : value * light)).join(',')},${alpha})`;
}
const mix = (from, to, part) => part <= 0 ? from : part >= 1 ? to : from.map((value, at) => value + (to[at] - value) * part);
// Brighter in its own colour; only what no longer fits goes towards white.
const bright = (rgb, light) => {
    const over = Math.max(1, Math.max(...rgb) * light / 255), white = Math.min(.5, (over - 1) * .9);
    return rgb.map(value => { const lit = value * light / over; return lit + (255 - lit) * white; });
};
const clamp = value => Math.min(1, Math.max(0, value));

// The block's eight corners, tipped over the edge it turns on: the four at the bottom, then the four above them. A block that lies half
// over a gap turns on its middle (over), and slides on as it falls (slip).
function corners({at, move, turn, over = 0, slip = 0}) {
    const x0 = at.column, y0 = at.row, x1 = x0 + (at.lie === ACROSS ? 2 : 1), y1 = y0 + (at.lie === ALONG ? 2 : 1);
    const sin = Math.sin(turn), cos = Math.cos(turn), height = at.lie === UPRIGHT ? 2 : 1;
    // As it tips, the gap at its side closes and the one at its end opens, so it lands exactly where it rests.
    const tipping = move === LEFT || move === RIGHT, part = turn ? turn < Math.PI / 2 ? sin : 1 : 0, wide = BODY * (tipping ? 1 - part : 1), tall = BODY * (tipping || !turn ? 1 : 1 - part), low = BODY * part;
    const tipped = (x, y, z) => {
        if (!turn) return [x, y, z];
        const along = over + (move === RIGHT ? x - x1 : move === LEFT ? x0 - x : move === DOWN ? y - y1 : y0 - y);
        const moved = along * cos + z * sin - over + slip, up = z * cos - along * sin;
        return move === RIGHT ? [x1 + moved, y, up] : move === LEFT ? [x0 - moved, y, up] : move === DOWN ? [x, y1 + moved, up] : [x, y0 - moved, up];
    };
    const flat = [[x0 + wide, y0 + tall], [x1 - wide, y0 + tall], [x1 - wide, y1 - tall], [x0 + wide, y1 - tall]];
    return [...flat.map(([x, y]) => tipped(x, y, low)), ...flat.map(([x, y]) => tipped(x, y, height - low))];
}
const FACES = [[4, 5, 6, 7], [3, 2, 1, 0], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
const EDGES = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];

// A leap turns the standing block about its own middle: head over heels, and round.
function spun(points, {row, column}, {flip, twist}) {
    const x = column + .5, y = row + .5, [fs, fc, ts, tc] = [Math.sin(flip), Math.cos(flip), Math.sin(twist), Math.cos(twist)];
    return points.map(([px, py, pz]) => {
        const [a, b, c] = [px - x, (py - y) * fc - (pz - 1) * fs, (py - y) * fs + (pz - 1) * fc];
        return [x + a * tc - b * ts, y + a * ts + b * tc, 1 + c];
    });
}

// The camera looks down the board from the near side, so up on the screen is always away from you. The board with a block
// standing on any of its tiles fits the canvas.
function camera(floor, width, height) {
    const rows = floor.length, columns = floor[0].length, sin = Math.sin(TILT), cos = Math.cos(TILT);
    const view = (x, y, z) => {
        const across = x - columns / 2, along = y - rows / 2, near = EYE / (EYE - along * sin - z * cos);
        return [across * near, (along * cos - z * sin) * near];
    };
    const xs = [], ys = [];
    floor.forEach((row, r) => [...row].forEach((kind, c) => {
        if (kind === '.') return;
        for (const z of [-THICK, 2]) for (const [x, y] of [[c, r], [c + 1, r], [c + 1, r + 1], [c, r + 1]]) {
            const [px, py] = view(x, y, z);
            xs.push(px); ys.push(py);
        }
    }));
    const [west, east, north, south] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const scale = Math.min((width - 12) / (east - west), (height - 12) / (south - north), 92);
    const left = width / 2 - scale * (west + east) / 2, top = height / 2 - scale * (north + south) / 2;
    return {scale, spot: (x, y, z) => { const [px, py] = view(x, y, z); return [left + px * scale, top + py * scale]; }};
}

export function paint(screen) {
    const {canvas, board, floor, pose, effects} = screen;
    const width = board.clientWidth, height = board.clientHeight;
    if (!floor || !pose || !width || !height) return;
    const dense = Math.min(devicePixelRatio || 1, 3), [wide, tall] = [Math.round((width + ROOM * 2) * dense), Math.round((height + ROOM * 2) * dense)];
    if (canvas.width !== wide || canvas.height !== tall) { canvas.width = wide; canvas.height = tall; }
    const key = [width, height, floor.join()].join();
    if (screen.camera?.key !== key) {
        const holeRow = floor.findIndex(row => row.includes('X'));
        screen.camera = {key, ...camera(floor, width, height), hole: {row: holeRow, column: floor[holeRow]?.indexOf('X') ?? 0}};
    }
    // The light behind the floor (topple.css) turns gold with the block.
    board.toggleAttribute('data-gold', !!effects.gild);
    const pen = canvas.getContext('2d');
    pen.setTransform(dense, 0, 0, dense, ROOM * dense, ROOM * dense);
    pen.lineJoin = pen.lineCap = 'round';
    pen.globalAlpha = 1;
    pen.clearRect(-ROOM, -ROOM, width + ROOM * 2, height + ROOM * 2);
    const switches = floor.flatMap((row, r) => [...row].flatMap((kind, c) => kind === 'o' ? [covered(pose, r, c)] : []));
    const scene = {pen, floor, pose, effects, width, height, colour: colours(screen), dark: screen.surface.dataset.theme === 'dark', ...screen.camera, rows: floor.length, columns: floor[0].length};
    if (effects.shake) pen.translate(0, effects.shake * scene.scale);

    // Far rows first. A block that goes down in a gap is drawn before the row of the gap, so the tiles there and nearer to you hide
    // what is below them; what is still above the floor comes on top at the end.
    const {gap} = effects, falling = gap !== undefined, before = Math.max(0, gap);
    const tiles = to => {
        for (let r = 0; r < scene.rows; r++) {
            if (r === before) block(scene);
            for (let c = 0; c < scene.columns; c++) tile({...scene, pen: to}, r, c);
        }
        if (before >= scene.rows) block(scene);
    };
    // While only the block moves, the floor is a finished picture under it. A picture is made once the floor has stood still for a frame.
    const still = [key, wide, scene.dark, effects.span, effects.rise, effects.quakes?.map(({time}) => time), effects.broken?.time, effects.lit, effects.gild, effects.charge, effects.sunk ? pose.at.row * scene.columns + pose.at.column : '', switches].join('|');
    const layer = screen.layer ??= {canvas: document.createElement('canvas')};
    if (falling || effects.shake || layer.still !== still && layer.last !== still || layer.colour !== scene.colour) tiles(pen);
    else {
        if (layer.still !== still) {
            Object.assign(layer.canvas, {width: wide, height: tall});
            const to = layer.canvas.getContext('2d');
            to.setTransform(dense, 0, 0, dense, ROOM * dense, ROOM * dense);
            to.lineJoin = to.lineCap = 'round';
            tiles(to);
            layer.still = still;
        }
        pen.save();
        pen.setTransform(1, 0, 0, 1, 0, 0);
        pen.drawImage(layer.canvas, 0, 0);
        pen.restore();
    }
    Object.assign(layer, {last: still, colour: scene.colour});
    if (layer.still !== still) layer.still = '';
    for (const [r, c] of effects.thud?.tiles ?? []) tile({...scene, thud: effects.thud.glow}, r, c);
    lights(scene);
    for (const puff of effects.dust ?? []) dust(scene, puff);
    block(scene, falling);
    if (effects.broken) pieces(scene, true);
}

// Where the middle of the hole is on the board, and how high above it the block can leap in full view.
export function holeAt({camera: {spot, hole}}) {
    const [x, y] = [hole.column + .5, hole.row + .5];
    let leap = 2.6;
    while (leap > .5 && spot(x, y, leap + 2.1)[1] < 0) leap -= .1;
    return {spot: spot(x, y, 0), leap};
}

function trace(pen, points) {
    pen.beginPath();
    points.forEach(([x, y], at) => at ? pen.lineTo(x, y) : pen.moveTo(x, y));
}
function shape(pen, points, fill, stroke, line = 1) {
    trace(pen, points);
    pen.closePath();
    if (fill) { pen.fillStyle = fill; pen.fill(); }
    if (stroke) { pen.strokeStyle = stroke; pen.lineWidth = line; pen.stroke(); }
}
// The same with its corners rounded.
function soft(pen, points, radius, fill) {
    const middle = ([ax, ay], [bx, by]) => [(ax + bx) / 2, (ay + by) / 2];
    pen.beginPath();
    pen.moveTo(...middle(points.at(-1), points[0]));
    points.forEach((point, at) => pen.arcTo(...point, ...middle(point, points[(at + 1) % points.length]), radius));
    pen.closePath();
    pen.fillStyle = fill;
    pen.fill();
}
function fade(pen, [x0, y0], [x1, y1], ...stops) {
    const paint = pen.createLinearGradient(x0, y0, x1, y1);
    stops.forEach((stop, at) => paint.addColorStop(at / (stops.length - 1), stop));
    return paint;
}
// A pool of light lying on the floor. Each quarter ends inside the canvas, so no side of it is cut off.
function pool({pen, scale, spot, width, height}, x, y, reach, rgb, alpha) {
    const [px, py] = spot(x, y, 0), size = reach * scale, paint = pen.createRadialGradient(0, 0, 0, 0, 0, 1);
    paint.addColorStop(0, shade(rgb, 1, alpha)); paint.addColorStop(.45, shade(rgb, 1, alpha * .42)); paint.addColorStop(1, shade(rgb, 1, 0));
    pen.fillStyle = paint;
    for (const across of [-1, 1]) for (const along of [-1, 1]) {
        pen.save();
        pen.translate(px, py);
        pen.scale(across * Math.min(size, ROOM + (across < 0 ? px : width - px)), along * Math.min(size * Math.cos(TILT), ROOM + (along < 0 ? py : height - py)));
        pen.fillRect(0, 0, 1, 1);
        pen.restore();
    }
}

// A blow at the hole runs out over the floor: each tile is thrown up when it gets there, falls back and bounces once. The throws get
// lower on the way out. A quake holds the seconds since the blow and its power.
export const QUAKE = {pace: 11, toss: .42, bounce: .2};
function thrown({hole, effects}, x, y) {
    let high = 0;
    const far = Math.hypot(x - hole.column - .5, y - hole.row - .5);
    for (const {time, power} of effects.quakes ?? []) {
        const since = time - far / QUAKE.pace, top = power * (.24 + .56 / (1 + far * .45));
        if (since > 0 && since < QUAKE.toss) high += top * Math.sin(since / QUAKE.toss * Math.PI);
        else if (since > QUAKE.toss && since < QUAKE.toss + QUAKE.bounce) high += top * .16 * Math.sin((since - QUAKE.toss) / QUAKE.bounce * Math.PI);
    }
    return high;
}

// The four pieces a cracked tile breaks into, along its cracks. They jump up around the block, turn and fall; the near ones pass in
// front of it.
const CRACKS = [[[.09, .3], [.34, .42], [.46, .3], [.62, .58], [.91, .7]], [[.46, .3], [.56, .09]], [[.62, .58], [.5, .9]]];
const PIECES = [
    {edge: [[.04, .04], [.56, .04], [.46, .3], [.34, .42], [.04, .3]], spin: [2.6, -4.4], up: 3.4},
    {edge: [[.56, .04], [.96, .04], [.96, .7], [.62, .58], [.46, .3]], spin: [4.8, 2.2], up: 4.1},
    {edge: [[.62, .58], [.96, .7], [.96, .96], [.5, .96]], spin: [5.6, 4], up: 4.6, near: true},
    {edge: [[.04, .3], [.34, .42], [.46, .3], [.62, .58], [.5, .96], [.04, .96]], spin: [-4.4, 5], up: 3.7, near: true}
];
const breaks = ({broken}, r, c) => broken?.row === r && broken.column === c;
// What is above the floor, or shows through the opening of one tile.
function throughOpening({pen, spot}, row, column, edge) {
    const opening = level => [[column + edge, row + edge], [column + 1 - edge, row + edge], [column + 1 - edge, row + 1 - edge], [column + edge, row + 1 - edge]].map(([x, y]) => spot(x, y, level));
    shape(pen, hull([...opening(0), ...opening(9)]));
    pen.clip();
}
function pieces(scene, near) {
    const {pen, colour, dark, spot, effects} = scene, {row, column, time} = effects.broken;
    for (const {edge, spin, up, near: front} of PIECES) {
        if (!front !== !near) continue;
        const [mx, my] = [0, 1].map(axis => edge.reduce((sum, point) => sum + point[axis], 0) / edge.length);
        const high = up * time - 11 * time * time, away = 3 * time / (1 + time), [a, b] = spin.map(speed => speed * time);
        const face = level => edge.map(([x, y]) => {
            const dx = x - mx, dy = y - my;
            return spot(column + mx + dx * Math.cos(a) + (mx - .5) * away * 2, row + my + dy * Math.cos(b) + (my - .5) * away * 2, high + level + dx * Math.sin(a) + dy * Math.sin(b));
        });
        pen.save();
        if (high < 0) throughOpening(scene, row, column, 0);
        pen.globalAlpha = clamp(2.4 - time * 3);
        const top = face(0), base = mix(colour.weak, colour.hole, clamp(-high * .7));
        shape(pen, hull([...top, ...face(-THICK * .45)]), shade(base, dark ? .42 : .62));
        shape(pen, top, shade(base, 1 + .22 * Math.sin(a)), shade(base, 1.3), 1);
        pen.restore();
    }
    pen.globalAlpha = 1;
}

function tile(scene, r, c) {
    const {pen, floor, effects, colour, dark, scale, rows, columns} = scene, kind = floor[r]?.[c] ?? '.'; // a block can come down half beside the board
    if (kind === '.') return;
    if (breaks(effects, r, c)) return pieces({...scene, pen}, false);
    // A new board rises from the far end; the blow of a solved one throws the tiles up; the tiles under the landing block light up.
    const risen = effects.rise === undefined ? 1 : clamp(effects.rise * 2.2 - (r + c) / (rows + columns) * 1.2);
    const toss = kind === 'X' ? 0 : thrown(scene, c + .5, r + .5);
    // The way of a board solved in the fewest moves turns to gold, tile by tile.
    const turn = effects.trail?.get(r * columns + c), gold = turn === undefined ? 0 : clamp(effects.lit * (effects.steps + 3) / 3 - turn / 3), hop = gold > 0 && gold < 1 ? Math.sin(gold * Math.PI) : 0;
    let z = toss + hop * .2 - (1 - risen) ** 2 * 3, alpha = risen;
    const glow = toss * .5 + hop * .3 + (scene.thud ?? 0);
    // A thrown tile leans: the side nearer to the hole goes up first and comes down first.
    const lean = toss ? [[.5, 0], [0, .5]].map(([x, y]) => (thrown(scene, c + .5 + x, r + .5 + y) - thrown(scene, c + .5 - x, r + .5 - y)) * .8) : [0, 0];
    const spot = (x, y, level) => scene.spot(x, y, level + lean[0] * (x - c - .5) + lean[1] * (y - r - .5));

    const solid = (row, column) => { const near = floor[row]?.[column] ?? '.'; return z < .01 && near !== '.' && (near !== '=' || effects.span > .98) && !breaks(effects, row, column); };
    const flat = (inset, level = z) => [[c + inset, r + inset], [c + 1 - inset, r + inset], [c + 1 - inset, r + 1 - inset], [c + inset, r + 1 - inset]].map(([x, y]) => spot(x, y, level));
    const on = (points, level = z) => points.map(([x, y]) => spot(c + x, r + y, level));
    if (kind === '=') {
        // The raised bridge shows only where it will be.
        if (effects.span < 1) {
            pen.globalAlpha = alpha * (1 - effects.span) * .8;
            pen.setLineDash([scale * .12, scale * .1]);
            shape(pen, flat(.1), null, shade(colour.bridge, 1), 1.5);
            pen.setLineDash([]);
        }
        if (effects.span <= 0) return;
        z -= (1 - effects.span) * 1.2;
        alpha *= effects.span;
    }
    pen.globalAlpha = alpha;
    const odd = (r + c) % 2, plain = kind === '~' ? colour.weak : kind === '=' ? colour.bridge : odd ? colour['floor-2'] : colour.floor;
    // The light of the hole goes along with the throw.
    const base = bright(mix(mix(plain, colour.gold.map(value => value * (odd ? .88 : 1)), gold * (kind === '~' ? .8 : .94)), mix(colour.rim, colour.gold, effects.gild ?? 0), Math.min(.6, toss * 1.3)), 1 + glow);
    const deep = kind === '~' ? THICK * .45 : THICK;
    // The sides darken downwards and end in the haze.
    const side = (x0, y0, x1, y1, light) => shape(pen, [spot(x0, y0, z), spot(x1, y1, z), spot(x1, y1, z - deep), spot(x0, y0, z - deep)],
        fade(pen, spot(x0, y0, z), spot(x0, y0, z - deep), shade(base, light), shade(base, light * (dark ? .42 : .8), dark ? 1 : .85)));
    const low = GAP + .02;
    if (!solid(r, c + 1) && c + 1 < columns / 2) side(c + 1 - GAP, r + low, c + 1 - GAP, r + 1 - low, .7);
    if (!solid(r, c - 1) && c > columns / 2) side(c + GAP, r + low, c + GAP, r + 1 - low, .78);
    if (!solid(r + 1, c)) side(c + low, r + 1 - GAP, c + 1 - low, r + 1 - GAP, .6);

    const outer = flat(kind === 'X' ? .01 : GAP), round = scale * .09;
    if (kind === 'X') {
        const charge = effects.charge ?? 0, rim = mix(colour.rim, colour.gold, Math.max(charge, effects.gild ?? 0));
        soft(pen, outer, round, fade(pen, outer[0], outer[3], shade(rim, 1.3), shade(rim, .86)));
        const inside = flat(OPENING), deepest = flat(OPENING, z - 1.5);
        pen.save();
        trace(pen, inside);
        pen.closePath();
        pen.clip();
        shape(pen, inside, shade(mix(colour.hole, rim, charge * .7), 1));
        // The walls inside, lit at the rim and dark further down, so it reads as an opening.
        const wall = (a, b, light) => shape(pen, [inside[a], inside[b], deepest[b], deepest[a]], fade(pen, inside[a], deepest[a], shade(rim, light), shade(mix(rim, colour.hole, .8 - charge * .6), light), shade(mix(rim, colour.hole, .97 - charge * .6), light)));
        wall(3, 0, .4); wall(1, 2, .4); wall(0, 1, .55);
        pen.restore();
        pen.strokeStyle = shade(rim, .5);
        pen.lineWidth = Math.max(1, scale * .025);
        trace(pen, inside);
        pen.closePath();
        pen.stroke();
        return;
    }
    // A light upper edge and a dark lower one around a softly lit top.
    soft(pen, outer, round, fade(pen, outer[0], outer[3], shade(base, 1.26), shade(base, .74)));
    const inner = flat(GAP + BEVEL);
    soft(pen, inner, round * .7, fade(pen, inner[0], inner[2], shade(base, 1.09 + gold * .14), shade(base, .93 - gold * .06)));
    if (kind === '~') {
        // Thinner than the floor, with a crack from edge to edge, cut in: dark, with light on its lower lip.
        for (const [shift, light] of [[.022, 1.25], [0, .42]])
            for (const line of CRACKS) {
                trace(pen, on(line.map(([x, y]) => [x, y + shift])));
                pen.strokeStyle = shade(base, light, shift ? .7 : 1);
                pen.lineWidth = Math.max(1.3, scale * .034);
                pen.stroke();
            }
    }
    if (kind === 'o') {
        // A round button in a dark ring. It goes down under the block and stays lit while the bridge is out.
        const ring = size => Array.from({length: 28}, (_, at) => [.5 + size * Math.cos(at * Math.PI / 14), .5 + size * Math.sin(at * Math.PI / 14)]), down = covered(scene.pose, r, c);
        shape(pen, on(ring(.37)), shade(base, .5));
        const cap = on(ring(.3), z + (down ? 0 : .09));
        if (!down) shape(pen, on(ring(.3)), shade(colour.bridge, .55));
        shape(pen, cap, fade(pen, cap[21], cap[7], shade(colour.bridge, 1.35 + effects.span * .2), shade(colour.bridge, .85 + effects.span * .2)), shade(colour.bridge, 1.45), 1.2);
    }
    if (kind === 'O') {
        // A square plate in a dark shaft; the one the block is riding lights up.
        const riding = effects.sunk && scene.pose.at.row === r && scene.pose.at.column === c;
        const plate = inset => on([[inset, inset], [1 - inset, inset], [1 - inset, 1 - inset], [inset, 1 - inset]]), top = plate(.15);
        soft(pen, plate(OPENING), round * .7, shade(colour.lift, .36));
        soft(pen, top, round * .6, fade(pen, top[0], top[2], shade(colour.lift, riding ? 1.5 : 1.2), shade(colour.lift, riding ? 1.25 : .88)));
        for (const y of [.64, .46]) {
            trace(pen, on([[.35, y], [.5, y - .15], [.65, y]]));
            pen.strokeStyle = shade(colour.lift, riding ? .7 : 1.8);
            pen.lineWidth = Math.max(1.6, scale * .055);
            pen.stroke();
        }
    }
    if (kind === '=') for (const y of [.35, .65]) { trace(pen, on([[GAP, y], [1 - GAP, y]])); pen.strokeStyle = shade(base, .58); pen.lineWidth = Math.max(1.4, scale * .03); pen.stroke(); }
}

function covered({at, turn}, r, c) {
    return !turn && (at.row === r && at.column === c || at.lie === ACROSS && at.row === r && at.column + 1 === c || at.lie === ALONG && at.row + 1 === r && at.column === c);
}

// The light that falls from the hole, and the beam above it.
function lights(scene) {
    const {pen, effects, colour, dark, spot, scale, hole, width, height} = scene, x = hole.column + .5, y = hole.row + .5, charge = effects.charge ?? 0, gild = effects.gild ?? 0;
    const shown = effects.rise === undefined ? 1 : clamp(effects.rise * 2 - 1), rgb = mix(colour.rim, colour.gold, Math.max(charge, gild));
    pen.globalAlpha = shown;
    pen.lineCap = 'butt';
    if (dark) pen.globalCompositeOperation = 'lighter';
    pool(scene, x, y, 1.7 + charge * 1.6 + gild * .7, rgb, (dark ? .3 : .24) + charge * .4 + gild * .16);
    if (effects.beam > 0) {
        const foot = [[-.34, 0], [.34, 0]].map(([dx]) => spot(x + dx, y, 0)), height = Math.min(4.2 * scale, foot[0][1]), spread = scale * .22;
        for (const [narrow, alpha] of [[1, .4], [.55, .55]]) {
            const middle = (foot[0][0] + foot[1][0]) / 2, half = (foot[1][0] - foot[0][0]) / 2 * narrow;
            shape(pen, [[middle - half, foot[0][1]], [middle - half - spread * narrow, foot[0][1] - height], [middle + half + spread * narrow, foot[0][1] - height], [middle + half, foot[0][1]]],
                fade(pen, foot[0], [foot[0][0], foot[0][1] - height], shade(rgb, 1.3, alpha * effects.beam), shade(rgb, 1.1, alpha * effects.beam * .4), shade(rgb, 1, 0)));
        }
    }
    pen.globalCompositeOperation = 'source-over';
    pen.lineCap = 'round';
    pen.globalAlpha = 1;
}

function block(scene, above = false) {
    const {pen, floor, pose, effects, colour, spot, scale} = scene;
    const sunk = effects.sunk ?? 0, leap = effects.leap, riding = floor[pose.at.row]?.[pose.at.column] === 'O';
    if (sunk >= (riding ? 1.98 : 2.9)) return;
    const base = leap ? leap.z : (effects.drop ?? 0) - (effects.fall ?? 0) - sunk;
    const entering = effects.rise === undefined ? 1 : clamp((effects.rise - .5) * 4);
    const placed = (leap ? spun(corners(pose), pose.at, leap) : corners(pose)).map(([x, y, z]) => [x, y, z + base]);
    const body = mix(colour.block, colour.gold, effects.gild ?? 0);
    const falling = effects.gap !== undefined, high = placed.filter(([, , z]) => z > .001), steep = falling ? Math.max(0, 1 - pose.turn / 1.2) : 1;
    if (above && !high.length) return;
    if (falling ? above && !effects.fall : base > -1.95) shadow(scene, placed.map(([x, y, z]) => [x, y, Math.max(0, z)]), steep * entering / (1 + Math.max(0, base) * .9));

    pen.save();
    if (falling && !above) {
        // Under the floor it shows through the gaps, not through the joints between the tiles.
        pen.beginPath();
        pen.rect(-ROOM, -ROOM, scene.width + ROOM * 2, scene.height + ROOM * 2);
        cells(scene);
        pen.clip('evenodd');
    }
    if (above && high.length < 8) {
        const cuts = EDGES.map(edge => edge.map(at => placed[at])).filter(([a, b]) => a[2] > .001 !== b[2] > .001).map(([a, b]) => a.map((value, axis) => value + (b[axis] - value) * a[2] / (a[2] - b[2])));
        shape(pen, hull([...high, ...cuts].map(point => spot(...point))));
        pen.clip();
    }
    if (base < -.01 && !falling && (sunk || leap)) {
        // In the hole, in a lift or under a broken tile only what shows through the opening and above it is drawn.
        const {row, column} = pose.at;
        throughOpening(scene, row, column, breaks(effects, row, column) ? 0 : OPENING);
    }
    pen.globalAlpha = (effects.fade ?? 1) * entering;
    const faces = [];
    for (const face of FACES) {
        const corner = face.map(at => placed[at]), flat = corner.map(point => spot(...point));
        if (area(flat) <= 0) continue;
        const [a, b, d] = corner, u = b.map((value, at) => value - a[at]), v = d.map((value, at) => value - b[at]);
        const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], length = Math.hypot(...normal) || 1;
        faces.push({corner, flat, light: .72 + .36 * Math.max(0, normal[2] / length) - .13 * normal[0] / length, long: [Math.hypot(...u), Math.hypot(...v)]});
    }
    // One rounded body in the colour of its edges; each face lies a little inside it, so the edges catch the light.
    const outline = hull(faces.flatMap(({flat}) => flat)), ys = outline.map(([, y]) => y), skin = fade(pen, [0, Math.min(...ys)], [0, Math.max(...ys)], shade(body, 1.5), shade(body, 1.12), shade(body, .72));
    const line = scale * .05;
    shape(pen, outline, skin, skin, line);
    for (const {corner: [a, b, , d], flat, light, long} of faces) {
        const place = (s, t) => a.map((value, axis) => value + (b[axis] - value) * s + (d[axis] - value) * t), at = (s, t) => spot(...place(s, t));
        // The thinner a face looks from here, the closer it keeps to its edges and the sharper its corners are.
        const thick = area(flat) / 2 / Math.max(...flat.map(([x, y], n) => Math.hypot(flat[(n + 1) % 4][0] - x, flat[(n + 1) % 4][1] - y))), wide = clamp(thick / (scale * .5));
        const [s, t] = long.map(size => .045 * wide / size), inside = [at(s, t), at(1 - s, t), at(1 - s, 1 - t), at(s, 1 - t)];
        // Level faces darken away from the light, the others from their highest edge down.
        const edges = [[.5, 0], [1, .5], [.5, 1], [0, .5]], heights = edges.map(edge => place(...edge)[2]), highest = heights.indexOf(Math.max(...heights)), level = Math.max(...heights) - Math.min(...heights) < .3;
        const [from, to] = level ? [inside[0], inside[2]] : [at(...edges[highest]), at(...edges[(highest + 2) % 4])];
        const cover = fade(pen, from, to, shade(body, light + (level ? .16 : .1)), shade(body, light - (level ? .02 : .2)));
        if (wide < .3) { shape(pen, inside, cover); continue; }
        soft(pen, inside, scale * .07 * wide, cover);
        // A fine groove shows where the two halves meet.
        const half = long[0] > 1.5 ? [at(.5, t), at(.5, 1 - t)] : long[1] > 1.5 ? [at(s, .5), at(1 - s, .5)] : null;
        if (half) { trace(pen, half); pen.strokeStyle = shade(body, light * .66, .55); pen.lineWidth = Math.max(1, scale * .022); pen.stroke(); }
    }
    if (effects.gleam > 0 && effects.gleam < 1) {
        // A band of light goes over the gold block once.
        const xs = outline.map(([x]) => x), [west, east, north, south] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], reach = (south - north) * .5, x = west - reach + (east - west + reach * 2) * effects.gleam;
        shape(pen, outline);
        pen.clip();
        shape(pen, [[x - reach * .3, south], [x + reach * .2, north], [x + reach * .55, north], [x + reach * .05, south]], fade(pen, [x - reach * .1, 0], [x + reach * .4, 0], 'rgba(255,255,255,0)', 'rgba(255,255,255,.75)', 'rgba(255,255,255,0)'));
    }
    pen.restore();
    pen.globalAlpha = 1;
}

// Adds every tile that is there, with its joints, to the path.
function cells({pen, floor, effects, spot}, without = '') {
    floor.forEach((row, r) => [...row].forEach((kind, c) => {
        if (kind === '.' || kind === without || kind === '=' && effects.span < .98 || breaks(effects, r, c)) return;
        [[c, r], [c + 1, r], [c + 1, r + 1], [c, r + 1]].forEach(([x, y], at) => at ? pen.lineTo(...spot(x, y, 0)) : pen.moveTo(...spot(x, y, 0)));
        pen.closePath();
    }));
}

// The shadow falls on floor tiles only, not into the gaps, and has a soft edge.
function shadow(scene, placed, strength) {
    const {pen, spot, scale} = scene;
    pen.save();
    pen.beginPath();
    cells(scene, 'X');
    pen.clip();
    const cast = hull(placed.map(([x, y, z]) => spot(x + z * .26, y + z * .12, 0))), [mx, my] = [0, 1].map(axis => cast.reduce((sum, point) => sum + point[axis], 0) / cast.length);
    for (let layer = 0; layer < 9; layer++) {
        const grow = .15 - layer * .022;
        pen.globalAlpha = strength * .047;
        shape(pen, cast.map(([x, y]) => { const far = 1 + grow * scale / Math.hypot(x - mx, y - my); return [mx + (x - mx) * far, my + (y - my) * far]; }), '#000');
    }
    pen.restore();
}

// Dust from under the landing block: soft round puffs that drift out over the floor.
function dust({pen, colour, dark, spot, scale}, {x, y, dx, dy, size, age}) {
    const away = 1 - (1 - age) ** 2, [px, py] = spot(x + dx * away, y + dy * away, .06 + away * .16), reach = scale * size * (.5 + away);
    const paint = pen.createRadialGradient(px, py, 0, px, py, reach), rgb = mix(colour.floor, [255, 255, 255], dark ? .45 : .2);
    paint.addColorStop(0, shade(rgb, 1, .34 * (1 - age))); paint.addColorStop(1, shade(rgb, 1, 0));
    pen.fillStyle = paint;
    pen.fillRect(px - reach, py - reach, reach * 2, reach * 2);
}

function area(points) {
    return points.reduce((sum, [x, y], at) => { const [nx, ny] = points[(at + 1) % points.length]; return sum + x * ny - nx * y; }, 0);
}

// The outline around a set of points.
function hull(points) {
    const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const half = list => {
        const line = [];
        for (const point of list) {
            while (line.length > 1 && (line.at(-1)[0] - line.at(-2)[0]) * (point[1] - line.at(-2)[1]) <= (line.at(-1)[1] - line.at(-2)[1]) * (point[0] - line.at(-2)[0])) line.pop();
            line.push(point);
        }
        return line.slice(0, -1);
    };
    return [...half(sorted), ...half(sorted.reverse())];
}

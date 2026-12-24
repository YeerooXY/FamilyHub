// Draws a Topple board on its canvas: the floor with its special tiles, and the block at rest, tipping, falling or sinking.
// One tile is one unit; x runs right, y towards you and z up. The floor's top is at z 0.
export const UP = 0, RIGHT = 1, DOWN = 2, LEFT = 3;
export const UPRIGHT = 0, ACROSS = 1, ALONG = 2;
const THICK = .3, TILT = 40 * Math.PI / 180, EYE = 24, GAP = .035;
const NAMES = ['floor', 'floor-2', 'weak', 'bridge', 'lift', 'hole', 'rim', 'block'];

// The colours come from topple.css, so both themes and the tokens apply; shading the sides needs them as numbers.
function colours(screen) {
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
function shade(rgb, light) {
    return `rgb(${rgb.map(value => Math.round(light > 1 ? value + (255 - value) * (light - 1) : value * light)).join(',')})`;
}

// The block's eight corners, tipped over the edge it turns on: the four at the bottom, then the four above them.
function corners({at, move, turn}) {
    const x0 = at.column, y0 = at.row, x1 = x0 + (at.lie === ACROSS ? 2 : 1), y1 = y0 + (at.lie === ALONG ? 2 : 1);
    const sin = Math.sin(turn), cos = Math.cos(turn), inset = .04, height = at.lie === UPRIGHT ? 2 : 1;
    const tipped = (x, y, z) => {
        if (!turn) return [x, y, z];
        const along = move === RIGHT ? x - x1 : move === LEFT ? x0 - x : move === DOWN ? y - y1 : y0 - y;
        const moved = along * cos + z * sin, up = z * cos - along * sin;
        return move === RIGHT ? [x1 + moved, y, up] : move === LEFT ? [x0 - moved, y, up] : move === DOWN ? [x, y1 + moved, up] : [x, y0 - moved, up];
    };
    const flat = [[x0 + inset, y0 + inset], [x1 - inset, y0 + inset], [x1 - inset, y1 - inset], [x0 + inset, y1 - inset]];
    return [...flat.map(([x, y]) => tipped(x, y, 0)), ...flat.map(([x, y]) => tipped(x, y, height))];
}
const FACES = [[4, 5, 6, 7], [3, 2, 1, 0], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];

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
    const dense = Math.min(devicePixelRatio || 1, 3), [wide, tall] = [Math.round(width * dense), Math.round(height * dense)];
    if (canvas.width !== wide || canvas.height !== tall) { canvas.width = wide; canvas.height = tall; }
    const key = [width, height, floor.join()].join();
    if (screen.camera?.key !== key) screen.camera = {key, ...camera(floor, width, height)};
    const pen = canvas.getContext('2d');
    pen.setTransform(dense, 0, 0, dense, 0, 0);
    pen.lineJoin = pen.lineCap = 'round';
    pen.globalAlpha = 1;
    pen.clearRect(0, 0, width, height);
    const scene = {pen, floor, pose, effects, colour: colours(screen), ...screen.camera, rows: floor.length, columns: floor[0].length};

    // Far rows first. A block that falls goes down behind the rows nearer to you.
    const behind = effects.fall ? Math.min(scene.rows - 1, Math.max(0, Math.floor(Math.max(...corners(pose).map(([, y]) => y)) - .5))) : -1;
    for (let r = 0; r < scene.rows; r++) {
        for (let c = 0; c < scene.columns; c++) tile(scene, r, c);
        if (r === behind) block(scene);
    }
    if (behind < 0) block(scene);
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

function tile(scene, r, c) {
    const {pen, floor, effects, colour, spot, scale, rows, columns} = scene, kind = floor[r][c];
    if (kind === '.') return;
    const solid = (row, column) => { const near = floor[row]?.[column] ?? '.'; return near !== '.' && (near !== '=' || effects.span > .98); };
    // A new board rises from the far end; once solved, a wave runs out from the hole.
    const risen = effects.rise === undefined ? 1 : Math.min(1, Math.max(0, effects.rise * 2.2 - (r + c) / (rows + columns) * 1.2));
    let wave = 0;
    if (effects.wave) {
        const holeRow = floor.findIndex(row => row.includes('X'));
        const since = effects.wave * 1.6 - Math.hypot(r - holeRow, c - floor[holeRow].indexOf('X')) / Math.hypot(rows, columns);
        wave = since > 0 && since < .6 ? Math.sin(since / .6 * Math.PI) * .22 : 0;
    }
    let z = wave - (1 - risen) ** 2 * 3, alpha = risen;
    const flat = inset => [[c + inset, r + inset], [c + 1 - inset, r + inset], [c + 1 - inset, r + 1 - inset], [c + inset, r + 1 - inset]].map(([x, y]) => spot(x, y, z));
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
    const base = kind === '~' ? colour.weak : kind === '=' ? colour.bridge : (r + c) % 2 ? colour['floor-2'] : colour.floor, deep = kind === '~' ? THICK * .45 : THICK;
    const side = (x0, y0, x1, y1, light) => shape(pen, [spot(x0, y0, z), spot(x1, y1, z), spot(x1, y1, z - deep), spot(x0, y0, z - deep)], shade(base, light));
    if (!solid(r, c + 1) && c + 1 < columns / 2) side(c + 1 - GAP, r + GAP, c + 1 - GAP, r + 1 - GAP, .72);
    if (!solid(r, c - 1) && c > columns / 2) side(c + GAP, r + GAP, c + GAP, r + 1 - GAP, .72);
    if (!solid(r + 1, c)) side(c + GAP, r + 1 - GAP, c + 1 - GAP, r + 1 - GAP, .58);
    if (kind === 'X') {
        shape(pen, flat(GAP), shade(colour.rim, 1 + wave));
        const inside = flat(.13);
        shape(pen, inside, shade(colour.hole, 1));
        // The far wall inside the hole, so it reads as an opening and not as a dark tile.
        pen.save();
        trace(pen, inside);
        pen.clip();
        shape(pen, [inside[0], inside[1], ...on([[.87, .13], [.13, .13]], z - .5)], shade(colour.rim, .45));
        pen.restore();
        return;
    }
    shape(pen, flat(GAP), shade(base, 1 + wave), shade(base, 1.14));
    if (kind === '~') {
        // Thinner than the floor, with a crack from edge to edge.
        for (const line of [[[.08, .3], [.34, .42], [.46, .3], [.62, .58], [.92, .7]], [[.46, .3], [.56, .08]]]) {
            trace(pen, on(line));
            pen.strokeStyle = shade(base, .5);
            pen.lineWidth = Math.max(1.4, scale * .035);
            pen.stroke();
        }
    }
    if (kind === 'o') {
        const ring = size => Array.from({length: 28}, (_, at) => [.5 + size * Math.cos(at * Math.PI / 14), .5 + size * Math.sin(at * Math.PI / 14)]);
        shape(pen, on(ring(.36)), shade(base, .6));
        shape(pen, on(ring(.3), z + (covered(scene.pose, r, c) ? 0 : .08)), shade(colour.bridge, 1), shade(colour.bridge, 1.35), 1.2);
    }
    if (kind === 'O') {
        // A square plate in a dark shaft; the one the block is riding lights up.
        const riding = effects.sunk && scene.pose.at.row === r && scene.pose.at.column === c;
        const plate = inset => [[inset, inset], [1 - inset, inset], [1 - inset, 1 - inset], [inset, 1 - inset]];
        shape(pen, on(plate(.12)), shade(colour.lift, .42));
        shape(pen, on(plate(.18)), shade(colour.lift, riding ? 1.35 : 1), shade(colour.lift, 1.3), 1.2);
        for (const y of [.62, .44]) {
            trace(pen, on([[.34, y], [.5, y - .16], [.66, y]]));
            pen.strokeStyle = shade(colour.lift, riding ? .7 : 1.75);
            pen.lineWidth = Math.max(1.6, scale * .05);
            pen.stroke();
        }
    }
    if (kind === '=') for (const y of [.34, .66]) { trace(pen, on([[GAP, y], [1 - GAP, y]])); pen.strokeStyle = shade(base, .62); pen.lineWidth = 1.5; pen.stroke(); }
}

function covered({at, turn}, r, c) {
    return !turn && (at.row === r && at.column === c || at.lie === ACROSS && at.row === r && at.column + 1 === c || at.lie === ALONG && at.row + 1 === r && at.column === c);
}

function block({pen, floor, pose, effects, colour, spot, scale}) {
    const sunk = effects.sunk ?? 0, lift = (effects.drop ?? 0) - (effects.fall ?? 0);
    if (sunk >= 1.98) return;
    const entering = effects.rise === undefined ? 1 : Math.min(1, Math.max(0, (effects.rise - .5) * 4));
    const placed = corners(pose).map(([x, y, z]) => [x, y, sunk ? Math.max(0, z - sunk) : z + lift]);
    if (!effects.fall && !sunk) {
        // The shadow falls on floor tiles only, not into the gaps.
        pen.save();
        pen.beginPath();
        floor.forEach((row, r) => [...row].forEach((kind, c) => {
            if (kind === '.' || kind === 'X' || kind === '=' && effects.span < .98) return;
            [[c, r], [c + 1, r], [c + 1, r + 1], [c, r + 1]].forEach(([x, y], at) => at ? pen.lineTo(...spot(x, y, 0)) : pen.moveTo(...spot(x, y, 0)));
            pen.closePath();
        }));
        pen.clip();
        pen.globalAlpha = entering * .34 / (1 + lift);
        shape(pen, hull(placed.map(([x, y, z]) => spot(x + z * .22, y + z * .1, 0))), '#000');
        pen.restore();
    }
    pen.globalAlpha = (effects.fade ?? 1) * entering;
    for (const face of FACES) {
        const corner = face.map(at => placed[at]), flat = corner.map(point => spot(...point));
        if (area(flat) <= 0) continue;
        const [a, b, d] = corner, u = b.map((value, at) => value - a[at]), v = d.map((value, at) => value - b[at]);
        const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], length = Math.hypot(...normal) || 1;
        const light = .74 + .42 * Math.abs(normal[2]) / length - .1 * normal[0] / length;
        shape(pen, flat, shade(colour.block, light), shade(colour.block, Math.min(1.45, light + .22)), Math.max(1.2, scale * .035));
    }
    pen.globalAlpha = 1;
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

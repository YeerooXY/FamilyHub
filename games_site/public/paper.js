// Paper: everything on the stage is cut from coloured sheets. A sheet lies on a soft shadow and shows a light upper and a dark lower
// edge, so it looks as thick as cardboard. All measures are squares of the map. Each piece is cut once and then only put in its
// place, because blurred shadows in every frame cost most in Safari.
(root => {
    const parts = colour => [1, 3, 5].map(at => parseInt(colour.slice(at, at + 2), 16));
    const mix = (from, to, part) => { const b = parts(to); return '#' + parts(from).map((v, i) => Math.round(v + (b[i] - v) * part).toString(16).padStart(2, '0')).join(''); };
    const light = (colour, part) => mix(colour, '#ffffff', part), dark = (colour, part) => mix(colour, '#04101c', part);

    /** Numbers from 0 to 1, the same ones for the same seed. */
    const dice = seed => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    /** One such number for a place on the map. */
    const spot = (x, y) => dice(x * 7349 + y * 9151 + 13)();

    /** A shape from its corners. round: how much each corner is rounded off. */
    function poly(dots, round = .04) {
        const path = new Path2D(), n = dots.length;
        dots.forEach(([x, y], i) => {
            const [px, py] = dots[(i + n - 1) % n], [nx, ny] = dots[(i + 1) % n], a = Math.hypot(px - x, py - y) || 1, b = Math.hypot(nx - x, ny - y) || 1, r = Math.min(round, a / 2, b / 2);
            path[i ? 'lineTo' : 'moveTo'](x + (px - x) / a * r, y + (py - y) / a * r);
            path.quadraticCurveTo(x, y, x + (nx - x) / b * r, y + (ny - y) / b * r);
        });
        path.closePath();
        return path;
    }
    const box = (x, y, w, h, r = .05) => { const path = new Path2D(); path.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2))); return path; };
    const disc = (x, y, r) => { const path = new Path2D(); path.arc(x, y, r, 0, Math.PI * 2); return path; };

    /** The outline of all squares inside the given corners for which full(x, y) holds. wobble: cut by hand, never quite straight. */
    function outline(full, x0, y0, x1, y1, round, wobble = 0) {
        const next = new Map(), key = (x, y) => (y + 64) * 4096 + x + 64, inside = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && full(x, y);
        const edge = (ax, ay, bx, by) => { const at = key(ax, ay); if (!next.has(at)) next.set(at, []); next.get(at).push([bx, by]); };
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (inside(x, y)) {
            if (!inside(x, y - 1)) edge(x, y, x + 1, y);
            if (!inside(x + 1, y)) edge(x + 1, y, x + 1, y + 1);
            if (!inside(x, y + 1)) edge(x + 1, y + 1, x, y + 1);
            if (!inside(x - 1, y)) edge(x, y + 1, x, y);
        }
        const path = new Path2D();
        while (next.size) {
            const [first] = next.keys(), dots = []; let x = first % 4096 - 64, y = Math.floor(first / 4096) - 64, way = null;
            for (let list; (list = next.get(key(x, y)));) {
                // Where two squares touch at a corner only, each keeps an outline of its own.
                const turn = way && list.length > 1 ? Math.max(0, list.findIndex(([bx, by]) => bx - x === -way[1] && by - y === way[0])) : 0, [bx, by] = list.splice(turn, 1)[0];
                if (!list.length) next.delete(key(x, y));
                const now = [bx - x, by - y], bend = !way || now[0] !== way[0] || now[1] !== way[1];
                if (bend || wobble && !((x + y) % 3)) dots.push([x + wobble * (spot(x, y + 500) - .5), y + wobble * (spot(x + 500, y) - .5)]);
                way = now; x = bx; y = by;
            }
            path.addPath(poly(dots, round));
        }
        return path;
    }

    // The grain of the paper: specks and short fibres, light and dark.
    let fibres = null;
    function grain(pen, S) {
        if (!fibres) {
            fibres = document.createElement('canvas'); fibres.width = fibres.height = 256;
            const on = fibres.getContext('2d'), roll = dice(11), dots = on.createImageData(256, 256);
            for (let i = 0; i < dots.data.length; i += 4) { const v = roll(); dots.data.fill(v < .5 ? 0 : 255, i, i + 3); dots.data[i + 3] = Math.abs(v - .5) * 24; }
            on.putImageData(dots, 0, 0); on.lineWidth = .9;
            for (let i = 0; i < 300; i++) {
                const x = roll() * 256, y = roll() * 256, a = roll() * 6.3, l = 3 + roll() * 9;
                on.strokeStyle = roll() < .5 ? 'rgba(255,255,255,.06)' : 'rgba(0,0,0,.08)';
                on.beginPath(); on.moveTo(x, y); on.quadraticCurveTo(x + Math.cos(a) * l / 2 + roll() * 2, y + Math.sin(a) * l / 2 + roll() * 2, x + Math.cos(a) * l, y + Math.sin(a) * l); on.stroke();
            }
        }
        const sheet = pen.createPattern(fibres, 'repeat'), size = Math.max(1, S / 48);
        sheet.setTransform(new DOMMatrix([size, 0, 0, size, 0, 0]));
        pen.save(); pen.setTransform(1, 0, 0, 1, 0, 0); pen.globalCompositeOperation = 'source-atop'; pen.fillStyle = sheet; pen.fillRect(0, 0, pen.canvas.width, pen.canvas.height); pen.restore();
    }

    /** Cuts sheets on a canvas whose pen counts in squares of S pixels. */
    function knife(pen, S) {
        /** lift: how far the sheet lies above what is behind it. dim: a shadow on all sides, for the sheets far behind. rim: how thick its edges look. fade: [top, bottom], from lighter to darker. */
        function cut(path, colour, {lift = 1, dim = 0, rim = .045, fade = null, rule = 'nonzero'} = {}) {
            pen.save(); pen.fillStyle = dark(colour, .38);
            if (dim) { pen.shadowColor = 'rgba(1,9,17,.8)'; pen.shadowBlur = dim * S; pen.fill(path, rule); }
            // The shadow is measured in pixels, whatever the pen counts in.
            if (lift) { pen.shadowColor = 'rgba(1,9,17,.62)'; pen.shadowBlur = .2 * S * lift; pen.shadowOffsetX = .035 * S * lift; pen.shadowOffsetY = .085 * S * lift; }
            pen.fill(path, rule); pen.restore();
            pen.save(); pen.clip(path, rule);
            if (rim) { pen.translate(0, -rim * .7); pen.clip(path, rule); pen.fillStyle = light(colour, .3); pen.fill(path, rule); pen.translate(0, rim * 1.6); }
            if (fade) { const from = pen.createLinearGradient(0, fade[0], 0, fade[1]); from.addColorStop(0, light(colour, .1)); from.addColorStop(1, dark(colour, .2)); pen.fillStyle = from; } else pen.fillStyle = colour;
            pen.fill(path, rule); pen.restore();
        }
        /** Thin strips of paper along a line. */
        function strip(dots, width, colour, options) {
            for (let i = 1; i < dots.length; i++) {
                const [ax, ay] = dots[i - 1], [bx, by] = dots[i], l = Math.hypot(bx - ax, by - ay) || 1, nx = (by - ay) / l * width / 2, ny = (ax - bx) / l * width / 2;
                cut(poly([[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax - nx, ay - ny]], width * .3), colour, options);
            }
        }
        /** Light that fades out before its edge. */
        function glow(x, y, r, colour, strength = .5) {
            const from = pen.createRadialGradient(x, y, 0, x, y, r), [a, b, c] = parts(colour);
            for (const [at, part] of [[0, 1], [.35, .55], [.7, .16], [1, 0]]) from.addColorStop(at, `rgba(${a},${b},${c},${strength * part})`);
            pen.fillStyle = from; pen.fillRect(x - r, y - r, r * 2, r * 2);
        }
        return {pen, cut, strip, glow};
    }

    /** Keeps the cut pieces of one size and puts them down. */
    function shelf() {
        const pieces = new Map(); let S = 0;
        return {
            get S() { return S; },
            fit(size) { if (size !== S) { S = size; pieces.clear(); } },
            /** box: [left, top, right, bottom] around the point (x, y). cutter cuts the piece the first time it is needed. */
            put(pen, key, [l, t, r, b], cutter, x, y, turn = 0, wide = 1, tall = wide) {
                let piece = pieces.get(key);
                if (!piece) {
                    piece = document.createElement('canvas'); piece.width = Math.ceil((r - l) * S); piece.height = Math.ceil((b - t) * S);
                    const on = piece.getContext('2d'); on.setTransform(S, 0, 0, S, -l * S, -t * S); cutter(knife(on, S)); grain(on, S); pieces.set(key, piece);
                }
                if (!turn && wide === 1 && tall === 1) { pen.drawImage(piece, (x + l) * S, (y + t) * S); return; }
                pen.save(); pen.translate(x * S, y * S); pen.rotate(turn); pen.scale(wide, tall); pen.drawImage(piece, l * S, t * S); pen.restore();
            },
        };
    }

    /** How deep the floor of a pool of n squares lies at x. It slopes down from both ends, so its hero walks through it. */
    const DEEP = .56, dip = (n, x) => { const slope = Math.min(1.2, n * .42), part = Math.max(0, Math.min(1, x / slope, (n - x) / slope)); return DEEP * part * part * (3 - 2 * part); };
    /** The hollow of a pool as a path, open at the top. more: that much lower. */
    const hollow = (x, y, n, up, more = 0) => { const path = new Path2D(), many = Math.max(12, n * 8); path.moveTo(x, y - up); path.lineTo(x + n, y - up); for (let i = many; i >= 0; i--) path.lineTo(x + n * i / many, y + dip(n, n * i / many) + more); path.closePath(); return path; };
    root.PAPER = {dip, hollow, mix, light, dark, dice, spot, poly, box, disc, outline, grain, knife, shelf};
})(globalThis);

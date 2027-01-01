// Boxes and balls that push each other. Only + - * / and square roots are used, which every browser rounds the same way, and everything
// happens in a fixed order. So the same shots give the same result on every device, and only the shots have to be sent.
(root => {
    const ROUNDS = 10, SLOP = .012, PUSH = .2, STILL = .5, LINEAR = .09, SPIN = .09;

    /** kind: 'box' with half sizes hw, hh, or 'ball' with r. fixed: never moves; with spin it turns at that speed. c, s: its direction. */
    function body({x, y, hw = 0, hh = 0, r = 0, c = 1, s = 0, dense = 1, rub = .55, bounce = .08, fixed = false, spin = 0, asleep = false, ...more}) {
        const mass = r ? Math.PI * r * r * dense : 4 * hw * hh * dense, turn = r ? mass * r * r / 2 : mass * (hw * hw + hh * hh) / 3;
        return {x, y, c, s, vx: 0, vy: 0, w: fixed ? spin : 0, hw, hh, r, im: fixed ? 0 : 1 / mass, ii: fixed ? 0 : 1 / turn, mass, rub, bounce, fixed, spin, asleep: fixed || asleep, slow: 0, reach: r || Math.sqrt(hw * hw + hh * hh), ...more};
    }

    // ---- Where two bodies touch: at most two points, each with a name, so the push of the last step can be used again.
    function balls(a, b, out) {
        const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy, r = a.r + b.r; if (d2 >= r * r) return;
        const d = Math.sqrt(d2), nx = d ? dx / d : 0, ny = d ? dy / d : 1; out.push({x: a.x + nx * a.r, y: a.y + ny * a.r, nx, ny, deep: r - d, id: 0});
    }
    function boxBall(a, b, out, flip) { // The normal points from a to b.
        const dx = b.x - a.x, dy = b.y - a.y, lx = a.c * dx + a.s * dy, ly = -a.s * dx + a.c * dy, qx = Math.max(-a.hw, Math.min(a.hw, lx)), qy = Math.max(-a.hh, Math.min(a.hh, ly)); let ex = lx - qx, ey = ly - qy, deep, px = qx, py = qy;
        const d2 = ex * ex + ey * ey; if (d2 >= b.r * b.r) return;
        if (d2 > 1e-12) { const d = Math.sqrt(d2); ex /= d; ey /= d; deep = b.r - d; }
        else { const gx = a.hw - Math.abs(lx), gy = a.hh - Math.abs(ly); if (gx < gy) { ex = lx < 0 ? -1 : 1; ey = 0; deep = gx + b.r; px = ex * a.hw; } else { ex = 0; ey = ly < 0 ? -1 : 1; deep = gy + b.r; py = ey * a.hh; } }
        const sign = flip ? -1 : 1; out.push({x: a.x + a.c * px - a.s * py, y: a.y + a.s * px + a.c * py, nx: (a.c * ex - a.s * ey) * sign, ny: (a.s * ex + a.c * ey) * sign, deep, id: 0});
    }
    const span = (o, nx, ny) => o.hw * Math.abs(o.c * nx + o.s * ny) + o.hh * Math.abs(-o.s * nx + o.c * ny);
    function boxes(a, b, out) {
        const dx = b.x - a.x, dy = b.y - a.y; let best = Infinity, axis = -1, nx = 0, ny = 0;
        for (let i = 0; i < 4; i++) {
            const o = i < 2 ? a : b, ux = i & 1 ? -o.s : o.c, uy = i & 1 ? o.c : o.s, along = dx * ux + dy * uy, gap = span(a, ux, uy) + span(b, ux, uy) - Math.abs(along);
            if (gap <= 0) return; if (gap < best * .95 - .01 || axis < 0) { best = gap; axis = i; const sign = along < 0 ? -1 : 1; nx = ux * sign; ny = uy * sign; }
        }
        // The side of one box that faces the other cuts the opposite side of that one.
        const one = axis < 2 ? a : b, two = axis < 2 ? b : a, fx = axis < 2 ? nx : -nx, fy = axis < 2 ? ny : -ny, wide = axis & 1 ? one.hw : one.hh, tall = axis & 1 ? one.hh : one.hw, tx = -fy, ty = fx;
        const lx = two.c * fx + two.s * fy, ly = -two.s * fx + two.c * fy; let p, q, face;
        if (Math.abs(lx) > Math.abs(ly)) { const sx = lx > 0 ? -1 : 1; face = sx > 0 ? 0 : 1; p = [sx * two.hw, -two.hh]; q = [sx * two.hw, two.hh]; } else { const sy = ly > 0 ? -1 : 1; face = sy > 0 ? 2 : 3; p = [-two.hw, sy * two.hh]; q = [two.hw, sy * two.hh]; }
        const place = ([u, v]) => [two.x + two.c * u - two.s * v - one.x, two.y + two.s * u + two.c * v - one.y], ends = [place(p), place(q)], t = ends.map(([x, y]) => x * tx + y * ty), n = ends.map(([x, y]) => x * fx + y * fy), run = t[1] - t[0];
        for (let i = 0; i < 2; i++) {
            let at = t[i], high = n[i], cut = 0; if (at > wide || at < -wide) { const edge = at > wide ? wide : -wide; if (Math.abs(run) < 1e-9) continue; const part = (edge - t[0]) / run; if (part < 0 || part > 1) continue; high = n[0] + (n[1] - n[0]) * part; at = edge; cut = at > 0 ? 1 : 2; }
            const deep = tall - high; if (deep > 0) out.push({x: one.x + tx * at + fx * (tall - deep / 2), y: one.y + ty * at + fy * (tall - deep / 2), nx, ny, deep, id: axis * 64 + face * 16 + i * 4 + cut});
        }
    }
    function touch(a, b) { const out = []; if (a.r && b.r) balls(a, b, out); else if (a.r) boxBall(b, a, out, true); else if (b.r) boxBall(a, b, out, false); else boxes(a, b, out); return out; }

    /** A place where bodies move. pull: gravity. tell(a, b, hard): two bodies hit each other, hard: how much push it took. */
    function makeWorld({pull = 4.2, tell = () => {}} = {}) {
        const bodies = []; let known = new Map(), ids = 0;
        const wake = one => { if (!one.fixed) { one.asleep = false; one.slow = 0; one.held = false; } };
        function add(more) { const one = body(more); one.id = ids++; bodies.push(one); return one; }
        /** Gives a body a push at once, as an explosion does. */
        function shove(one, vx, vy, w = 0) { if (one.fixed) return; wake(one); one.vx += vx; one.vy += vy; one.w += w; }

        /** dt: the time it covers. Shorter steps keep a fast ball from jumping into or over a thin block. */
        function step(dt = 1 / 120) {
            for (const one of bodies) if (!one.asleep && !one.held) one.vy += pull * (one.lift ?? 1) * dt;
            // Which ones touch. A body at rest wakes when a moving one touches it.
            const now = new Map(), pairs = [];
            for (let i = 0; i < bodies.length; i++) {
                const a = bodies[i];
                for (let j = i + 1; j < bodies.length; j++) {
                    const b = bodies[j]; if (a.asleep && b.asleep && !(a.spin && !b.fixed) && !(b.spin && !a.fixed)) continue;
                    const far = a.reach + b.reach, dx = a.x - b.x, dy = a.y - b.y; if (dx > far || dx < -far || dy > far || dy < -far || a.gone || b.gone) continue;
                    if (a.r && b.r && a.ghost && b.ghost) continue;
                    const dots = touch(a, b); if (!dots.length) continue;
                    for (const [one, two] of [[a, b], [b, a]]) if (one.asleep && !one.fixed && (!two.asleep || two.spin)) wake(one); else if (one.held && !two.asleep && !two.held) wake(one);
                    const key = a.id * 65536 + b.id, old = known.get(key), rub = Math.sqrt(a.rub * b.rub), bounce = Math.max(a.bounce, b.bounce);
                    for (const dot of dots) {
                        const ax = dot.x - a.x, ay = dot.y - a.y, bx = dot.x - b.x, by = dot.y - b.y, {nx, ny} = dot, tx = -ny, ty = nx, an = ax * ny - ay * nx, bn = bx * ny - by * nx, at = ax * ty - ay * tx, bt = bx * ty - by * tx, sum = a.im + b.im;
                        const vn = (b.vx - b.w * by - a.vx + a.w * ay) * nx + (b.vy + b.w * bx - a.vy - a.w * ax) * ny, same = old?.dots.find(one => one.id === dot.id);
                        Object.assign(dot, {ax, ay, bx, by, tx, ty, mn: 1 / (sum + an * an * a.ii + bn * bn * b.ii), mt: 1 / (sum + at * at * a.ii + bt * bt * b.ii), want: PUSH / dt * Math.max(0, dot.deep - SLOP) + (vn < -1 ? -bounce * vn : 0), pn: same?.pn ?? 0, pt: same?.pt ?? 0});
                    }
                    const pair = {a, b, dots, rub, fresh: !old}; now.set(key, pair); pairs.push(pair);
                }
            }
            known = now;
            const give = (a, b, dot, px, py) => { a.vx -= px * a.im; a.vy -= py * a.im; a.w -= (dot.ax * py - dot.ay * px) * a.ii; b.vx += px * b.im; b.vy += py * b.im; b.w += (dot.bx * py - dot.by * px) * b.ii; };
            for (const {a, b, dots} of pairs) for (const dot of dots) give(a, b, dot, dot.nx * dot.pn + dot.tx * dot.pt, dot.ny * dot.pn + dot.ty * dot.pt);
            for (let round = 0; round < ROUNDS; round++) for (const {a, b, dots, rub} of pairs) for (const dot of dots) {
                let vx = b.vx - b.w * dot.by - a.vx + a.w * dot.ay, vy = b.vy + b.w * dot.bx - a.vy - a.w * dot.ax, old = dot.pn; dot.pn = Math.max(0, old + dot.mn * (dot.want - vx * dot.nx - vy * dot.ny)); let p = dot.pn - old; give(a, b, dot, dot.nx * p, dot.ny * p);
                vx = b.vx - b.w * dot.by - a.vx + a.w * dot.ay; vy = b.vy + b.w * dot.bx - a.vy - a.w * dot.ax; old = dot.pt; const most = rub * dot.pn; dot.pt = Math.max(-most, Math.min(most, old - dot.mt * (vx * dot.tx + vy * dot.ty))); p = dot.pt - old; give(a, b, dot, dot.tx * p, dot.ty * p);
            }
            for (const {a, b, dots, fresh} of pairs) { let hard = 0; for (const dot of dots) hard += dot.pn; tell(a, b, hard, fresh); }
            for (const one of bodies) {
                if (one.asleep && !one.spin) continue;
                one.x += one.vx * dt; one.y += one.vy * dt; const c = one.c - one.s * one.w * dt, s = one.s + one.c * one.w * dt, long = Math.sqrt(c * c + s * s); one.c = c / long; one.s = s / long;
                if (one.fixed) continue; if (one.held) { one.vx = one.vy = one.w = 0; } if (one.drag) { const keep = 1 - one.drag * dt; one.vx *= keep; one.vy *= keep; one.w *= keep; }
                one.slow = one.vx * one.vx + one.vy * one.vy < LINEAR && one.w * one.w < SPIN ? one.slow + dt : 0;
            }
            rest(pairs, dt);
            for (let i = bodies.length - 1; i >= 0; i--) if (bodies[i].gone) bodies.splice(i, 1);
        }
        /** Bodies that touch each other fall asleep together, once all of them have been slow for a while. */
        function rest(pairs, dt) {
            const group = new Map(), find = one => { let at = one; while (group.has(at) && group.get(at) !== at) at = group.get(at); return at; };
            for (const one of bodies) if (!one.asleep) group.set(one, one);
            for (const {a, b} of pairs) { if (!group.has(a) || !group.has(b)) { for (const [one, two] of [[a, b], [b, a]]) if (one.spin && group.has(two)) two.slow = 0; continue; } const x = find(a), y = find(b); if (x !== y) group.set(x, y); }
            const least = new Map(); for (const one of group.keys()) { const head = find(one); least.set(head, Math.min(least.get(head) ?? Infinity, one.slow)); }
            for (const one of group.keys()) if (least.get(find(one)) > STILL) { one.asleep = true; one.vx = one.vy = one.w = 0; }
        }
        return {bodies, add, shove, wake, step, get quiet() { return bodies.every(one => one.asleep || one.held); }};
    }

    const PHYSICS = {makeWorld, touch}; if (typeof module === 'object') module.exports = PHYSICS; else root.PHYSICS = PHYSICS;
})(globalThis);

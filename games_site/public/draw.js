// The paper theatre: the camera that follows a hero, and the order in which the sheets lie on each other.
(root => {
    const {U, POOLS, OPEN, met} = root.RULES, calm = root.matchMedia('(prefers-reduced-motion: reduce)');

    /** covered(): how many pixels at the left and right end of the canvas lie below the buttons for the thumbs. */
    root.drawMap = (canvas, covered = () => [0, 0]) => {
        // Without see-through parts the browser need not paint again what lies behind the picture.
        const pen = canvas.getContext('2d', {alpha: false}), near = root.PAPER.shelf(), far = root.PAPER.shelf(), pieces = new Map([near, far].map(shelf => [shelf, root.makePieces(pen, shelf)]));
        let shade = null, drape = null, ends = [0, 0], map = null, signs = new Map(), camera = null, middle = null, bands = [], scenery = null, overview = null, pools = [], eased = new Map(), last = 0, sharp = 1, slow = 0, seen = 0, behind = 0;

        /** A device that cannot keep up gets fewer dots: three steps, each after a second of slow pictures. It keeps them until the page is loaded again. */
        function pace(seconds) { if (seconds > .2) return; seen += seconds; behind++; if (seen < 1) return; const rate = behind / seen; seen = behind = 0; slow = rate < 45 ? slow + 1 : 0; if (slow >= 2 && sharp > .5) { sharp = {1: .75, 0.75: .6, 0.6: .5}[sharp]; slow = 0; } }

        function learn(now) {
            map = now; signs = new Map(); camera = middle = overview = null; eased = new Map(); scenery = root.makeScenery(map);
            // The whole map is shown stage below stage, because in one piece it is far too long for a screen.
            const cuts = map.gates.filter(gate => gate.exit).map(gate => gate.x + 1).slice(0, -1); bands = [0, ...cuts].map((from, i) => [from, cuts[i] ?? map.rows[0].length]);
            // Neighbours get different signs: they are handed out from left to right.
            const used = new Set([...map.gates, ...map.lifts].flatMap(gate => gate.needs)); let next = 0;
            for (const it of [...map.sources, ...map.lamps.map(lamp => ({...lamp, x: map.sources.find(source => source.id === lamp.by[0])?.x ?? 0}))].sort((a, b) => a.x - b.x)) if (used.has(it.id) && it.kind !== 'boom') signs.set(it.id, next++);
            pools = map.rows.flatMap((row, y) => [...row.matchAll(/([LWAETB])\1*/g)].map(({0: run, 1: kind, index: x}) => ({kind, x, y, n: run.length})));
        }

        /** In a pool of its own a hero walks down into the hollow and up again. The rules know only a flat floor, so this is added to the picture; it fades within a square above the pool. */
        function sunk(name, x, y) {
            const row = Math.ceil(y - .001), pool = pools.find(one => one.y === row && x >= one.x && x <= one.x + one.n && POOLS[one.kind] === name);
            return pool ? root.PAPER.dip(pool.n, x - pool.x) * Math.max(0, 1 - (row - y)) : 0;
        }

        /** The shadow of the frame on the stage, four strips along the edges, and its round corners. Corners cut by the page's style cost Safari a fifth of its time. */
        function frame(w, h, dpr) {
            if (shade?.w !== w || shade.h !== h) {
                const wood = getComputedStyle(canvas.parentElement).backgroundColor, round = 6 * dpr;
                const strip = (x, y, wide, high, dx, dy, strength) => {
                    const sheet = document.createElement('canvas'), on = sheet.getContext('2d'); sheet.width = wide; sheet.height = high;
                    const from = on.createLinearGradient(dx < 0 ? wide : 0, dy < 0 ? high : 0, dx > 0 ? wide : 0, dy > 0 ? high : 0); for (const [at, part] of [[0, 1], [.25, .55], [.6, .16], [1, 0]]) from.addColorStop(at, `rgba(1,9,17,${strength * part})`);
                    on.fillStyle = from; on.fillRect(0, 0, wide, high); on.fillStyle = wood;
                    if (dy) for (const flip of [1, -1]) { on.setTransform(flip, 0, 0, dy, flip < 0 ? wide : 0, dy < 0 ? high : 0); on.beginPath(); on.moveTo(0, 0); on.lineTo(round, 0); on.arcTo(0, 0, 0, round, round); on.fill(); }
                    return [sheet, x, y];
                };
                const deep = Math.round(26 * dpr), side = Math.round(18 * dpr); shade = {w, h, strips: [strip(0, 0, side, h, 1, 0, .6), strip(w - side, 0, side, h, -1, 0, .6), strip(0, 0, w, deep, 0, 1, .85), strip(0, h - side, w, side, 0, -1, .45)]};
            }
            pen.setTransform(1, 0, 0, 1, 0, 0); for (const strip of shade.strips) pen.drawImage(...strip);
        }

        /** While everybody waits for the same moment: before a map the curtain opens, after a pause the picture is dim. */
        function waiting(w, h, S, seconds, opens, still) {
            pen.setTransform(1, 0, 0, 1, 0, 0);
            if (!opens || still) { pen.fillStyle = `rgba(5,13,21,${still ? .5 : Math.min(.55, seconds)})`; pen.fillRect(0, 0, w, h); return; }
            if (drape?.w !== w || drape.h !== h) {
                const wide = Math.ceil(w / 2 + S), sheet = document.createElement('canvas'), on = sheet.getContext('2d'), folds = Math.max(4, Math.round(wide / S / 1.3)); sheet.width = wide; sheet.height = h; drape = {w, h, sheet, wide};
                on.setTransform(S, 0, 0, S, 0, 0); const cut = root.PAPER.knife(on, S).cut, step = wide / S / folds, tall = h / S;
                for (let i = 0; i < folds; i++) cut(root.PAPER.poly([[(i - .5) * step, -1], [(i + .92) * step, -1], [(i + .98) * step, tall + 1], [(i - .5) * step, tall + 1]], .1), i % 2 ? '#7f2630' : '#8f303a', {lift: 1.6, rim: .03, fade: [0, tall]});
                root.PAPER.grain(on, S);
            }
            const gone = 1 - Math.min(1, seconds / 1.3), x = Math.round(-drape.wide * gone * gone * (3 - 2 * gone)); pen.drawImage(drape.sheet, x, 0); pen.setTransform(-1, 0, 0, 1, w, 0); pen.drawImage(drape.sheet, x, 0);
        }

        /**
         * Draws the picture between two steps of the rules. part: how far it is from the one before to this one. drift: teammates and things that are shown beside their place for a moment.
         * chosen: your hero, or nobody. follow: the hero the camera goes with. names: who plays the others. waits: seconds until everybody may move. whole: the map in one view. rest: nothing moves.
         */
        function draw({state, before, part, drift = {}, chosen, follow = chosen, names = {}, booms = [], waits = 0, clock, whole = false, rest = false}) {
            // Twice as many dots as the page counts are sharp enough; three times as many cost a phone twice the work.
            const rim = canvas.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio) * sharp, w = Math.round(rim.width * dpr), h = Math.round(rim.height * dpr); if (!w || !h) return;
            if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; ends = covered().map(size => Math.max(0, size * dpr)); }
            const wide = map.rows[0].length, high = map.rows.length, still = calm.matches || rest, mix = (now, old) => old === undefined || Math.abs(now - old) > U ? now : old + (now - old) * part;
            const place = (kind, id) => { const one = state[kind][id], old = before?.[kind][id], by = drift[kind]?.[id]; return {x: mix(one.x, old?.x) + (by?.x ?? 0), y: mix(one.y, old?.y) + (by?.y ?? 0)}; };
            const heroes = Object.fromEntries(map.heroes.map(name => [name, {...state.heroes[name], ...place('heroes', name)}]));
            const passed = Math.min(.1, Math.max(0, clock - last)), glide = speed => 1 - Math.exp(-passed * speed); if (!rest && last) pace(clock - last); last = clock;
            // Levers, plates and scales move to their new place instead of jumping there.
            const soft = (id, goal) => { const now = eased.get(id), to = still || now === undefined ? goal : now + (goal - now) * glide(16); eased.set(id, to); return to; };
            pen.setTransform(1, 0, 0, 1, 0, 0);

            if (whole) {
                const across = Math.max(...bands.map(([from, to]) => to - from)), tall = bands.length * (high + 1) - 1, S = Math.min((w - 28 * dpr) / across, (h - 20 * dpr) / tall); camera = null; far.fit(S);
                if (overview?.S !== S) overview = {S, sheets: bands.map(([from, to]) => scenery.whole(S, from, to))};
                pen.fillStyle = '#0b1b28'; pen.fillRect(0, 0, w, h);
                bands.forEach(([from, to], i) => { const x = (w / S - across) / 2, y = (h / S - tall) / 2 + i * (high + 1); pen.save(); pen.beginPath(); pen.rect(x * S, y * S, (to - from) * S, high * S); pen.clip(); pen.translate((x - from) * S, y * S); pen.drawImage(overview.sheets[i], from * S, 0); scene(far, S, from, 0, to - from, high); pen.restore(); });
                // The heroes are heads of a size that can be found at a glance, yours on top and with a white rim.
                for (const name of order()) { const one = heroes[name], x = one.x / U, i = bands.findIndex(([from, to]) => x >= from && x < to); if (one.back || i < 0) continue; pen.setTransform(1, 0, 0, 1, ((w / S - across) / 2 - bands[i][0]) * S, ((h / S - tall) / 2 + i * (high + 1)) * S); pieces.get(far).head(name, x, one.y / U - .5, Math.max(.5, 9 * dpr / S), name === chosen ? 2.5 * dpr / S : 0); }
                pen.setTransform(1, 0, 0, 1, 0, 0);
                if (waits) waiting(w, h, S, waits, !state.time, still); frame(w, h, dpr); return;
            }
            // Whole pixels for a square, so the painted blocks meet without a seam. On an upright phone at least thirteen squares lie side by side, so there is time to see what comes.
            // A map made for one screen is shown as a whole, and the picture stands still.
            const close = Math.ceil(Math.min(w / 13, Math.max(w / wide, h / high, w / 30, h / 17))), fits = Math.floor(Math.min(w / wide, h / high)), one = map.one && fits >= 15 * dpr, S = one ? fits : close; near.fit(S); if (overview) overview = null;
            const you = heroes[follow], want = {x: (you.back ? you.safe[0] : you.x) / U, y: (you.back ? you.safe[1] : you.y) / U - 1.2};
            // Small steps and jumps leave the camera where it is: it moves only when the hero leaves the middle of the picture.
            const within = (at, now, room) => at === undefined ? now : Math.max(now - room, Math.min(now + room, at)); middle = {x: within(middle?.x, want.x, 2), y: within(middle?.y, want.y, 1.6)}; want.x = middle.x; want.y = middle.y;
            // The camera follows smoothly and stops at the ends of the map, so that these stand beside the buttons for the thumbs.
            const hold = (at, size, all, a = 0, b = 0) => size - a - b >= all ? (all + b - a) / 2 : Math.max(size / 2 - a, Math.min(all - size / 2 + b, at)), goal = {x: hold(want.x, w / S, wide, ends[0] / S, ends[1] / S), y: hold(want.y, h / S, high)};
            if (!camera || still) camera = goal; else { camera.x += (goal.x - camera.x) * glide(6.3); camera.y += (goal.y - camera.y) * glide(9); }
            const left = Math.round((camera.x - w / S / 2) * S) / S, top = Math.round((camera.y - h / S / 2) * S) / S;
            pen.translate(-left * S, -top * S); scenery.draw(pen, S, left, top, w / S, h / S, still, {left: goal.x - w / S / 2, top: goal.y - h / S / 2}); scene(near, S, left, top, w / S, h / S); if (waits) waiting(w, h, S, waits, !state.time, still); frame(w, h, dpr);

            function order() { return [...map.heroes].sort((a, b) => (a === chosen) - (b === chosen)); }
            function scene(shelf, S, left, top, across, tall) {
                const cut = pieces.get(shelf), seen = (x, more = 3) => x > left - more && x < left + across + more, waves = {clock, still}, more = {...waves, state, map, signs, soft};
                const shown = pools.filter(pool => pool.x < left + across && pool.x + pool.n > left && pool.y < top + tall + 1 && pool.y > top - 2);
                for (const {kind, x, y, n} of shown) cut.pool(kind, x, y, n, false, waves);
                for (const it of map.sources) if (seen(it.x, 4)) cut.source(it, more);
                map.lifts.forEach((it, at) => { if (!seen(it.x)) return; const y = mix(state.lifts[at].y, before?.lifts[at].y) / U; cut.lift(it, y, met(it, state.on)); it.needs.forEach((id, i) => cut.sign(signs.get(id) ?? 0, it.x + it.w / 2 + (i - (it.needs.length - 1) / 2) * .66, y + .8, !!state.on[id], .15)); });
                map.gates.forEach((it, at) => {
                    if (!seen(it.x)) return; cut.gate(it, state.gates[at] / OPEN); if (it.crack) return;
                    it.needs.forEach((id, i) => { const row = Math.floor(i / 3), inRow = Math.min(3, it.needs.length - row * 3); cut.sign(signs.get(id) ?? 0, it.x + .5 + (i % 3 - (inRow - 1) / 2) * .66, it.top - .45 - row * .66, !!state.on[id]); });
                });
                map.gems.forEach((gem, at) => { if (!state.gems[at] && seen(gem.x)) cut.gem(gem.who, gem.x + .5, gem.y + .5 + (still ? 0 : Math.sin(clock * 2.4 + at) * .07)); });
                state.crates.forEach((_, at) => { const {x, y} = place('crates', at); if (seen(x / U)) cut.crate(map.crates[at].kind, x / U, y / U); });
                state.balls.forEach((one, at) => { const {x, y} = place('balls', at); if (seen(x / U)) cut.ball(one, x / U, y / U, waves); });
                for (const name of order()) { const one = heroes[name], x = one.x / U, y = one.y / U; if (seen(x)) cut.hero(name, one, {x, y: y + sunk(name, x, y), chosen: name === chosen, clock, still, glad: root.RULES.home(state, map, name)}); }
                for (const {kind, x, y, n} of shown) cut.pool(kind, x, y, n, true, waves);
                booms.forEach(({x, y, at}, i) => { if (seen(x)) cut.boom(x, y, clock - at, still, i * 2.3); });
                // Teammates carry the name of whoever plays them, one above the other where they stand together. Outside the picture they show at its edge and point to where they are.
                if (!whole) {
                    const size = Math.max(.34, 11 * dpr / S), tags = chosen ? [{x: heroes[chosen].x / U, y: heroes[chosen].y / U - 1.44, half: .2}] : []; // Your own arrow stays free.
                    for (const name of map.heroes) {
                        const one = heroes[name], x = one.x / U; let y = one.y / U - 1.52; if (!names[name] || one.back || !seen(x, .4)) continue; const half = cut.wide(names[name], size);
                        while (tags.some(tag => Math.abs(tag.x - x) < tag.half + half && Math.abs(tag.y - y) < size * 1.7)) y -= size * 1.75; tags.push({x, y, half}); cut.tag(names[name], size, half, x, y);
                    }
                    const a = left + 1.05, b = left + across - 1.05, c = top + 1.05, d = top + tall - 1.05, step = 1.2, away = [];
                    for (const name of map.heroes) {
                        const x = heroes[name].x / U, y = heroes[name].y / U - .5; if (name === chosen || x > a - .7 && x < b + .7 && y > c - .7 && y < d + .7) continue;
                        const one = {name, x, y, px: Math.max(a, Math.min(b, x)), py: Math.max(c, Math.min(d, y))}, side = one.px === a || one.px === b;
                        for (const other of away) if (Math.hypot(one.px - other.px, one.py - other.py) < step) { if (side) one.py = other.py + (other.py > (c + d) / 2 ? -step : step); else one.px = other.px + (other.px > (a + b) / 2 ? -step : step); }
                        away.push(one);
                    }
                    for (const {name, x, y, px, py} of away) { cut.head(name, px, py, .5, undefined, Math.atan2(x - px, py - y)); cut.eyes(px, py, Math.sign(Math.round(x - px)), .16); }
                }
            }
        }
        return {learn, draw, get sharp() { return sharp; }};
    };
})(globalThis);

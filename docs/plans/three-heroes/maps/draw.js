// Draws the part of the map around a hero with plain shapes. The look comes later; this one has to be easy to read.
(root => {
    const {U, HEROES, POOLS, OPEN} = root.RULES;
    const COLOUR = {ember: '#ff8a3c', tide: '#4aa8ff', quartz: '#b48cff', volt: '#ff7ab8', gale: '#8fe8d0'}, SPIKY = {red: ['#ff5a52', '#a3241f'], yellow: ['#ffd23f', '#b58a10'], green: ['#64d17a', '#2f8a45']};
    const POOL = {L: ['#d2481c', '#ffb37a'], W: ['#1f6fd0', '#8ccaff'], A: ['#6f43c9', '#c9adff'], E: ['#a83270', '#ffb3d6'], T: ['#2c7d6a', '#b8f5e4'], B: ['#07080a', '#565d6b']};
    const SIGN = ['#ffe98a', '#ff9f7a', '#8fd0ff', '#c6a8ff', '#9be38f', '#ffb0d2', '#f3f5f8'], calm = root.matchMedia('(prefers-reduced-motion: reduce)');
    root.COLOUR = COLOUR;

    root.drawMap = canvas => {
        const pen = canvas.getContext('2d'); let S = 40, map = null, signs = new Map(), camera = null, bands = [];
        const X = x => x * S, disc = (x, y, r, fill) => { pen.fillStyle = fill; pen.beginPath(); pen.arc(X(x), X(y), X(r), 0, 7); pen.fill(); };
        const box = (x, y, w, h, fill, r = 0) => { pen.fillStyle = fill; if (!r) { pen.fillRect(X(x), X(y), X(w), X(h)); return; } pen.beginPath(); pen.roundRect(X(x), X(y), X(w), X(h), X(r)); pen.fill(); };
        const line = (dots, width, stroke) => { pen.strokeStyle = stroke; pen.lineWidth = X(width); pen.lineCap = pen.lineJoin = 'round'; pen.beginPath(); dots.forEach(([x, y], i) => pen[i ? 'lineTo' : 'moveTo'](X(x), X(y))); pen.stroke(); };
        const shape = (dots, fill) => { pen.fillStyle = fill; pen.beginPath(); dots.forEach(([x, y], i) => pen[i ? 'lineTo' : 'moveTo'](X(x), X(y))); pen.fill(); };

        // What belongs together carries the same sign: a shape and a colour, so it can also be told apart without seeing the colour.
        const SHAPES = [[[0, -1], [1, .8], [-1, .8]], [[-.85, -.85], [.85, -.85], [.85, .85], [-.85, .85]], 'round', [[0, -1.1], [1.1, 0], [0, 1.1], [-1.1, 0]], [[-.4, -1], [.4, -1], [.4, -.4], [1, -.4], [1, .4], [.4, .4], [.4, 1], [-.4, 1], [-.4, .4], [-1, .4], [-1, -.4], [-.4, -.4]], Array.from({length: 10}, (_, i) => { const r = i % 2 ? .5 : 1.15, a = i * Math.PI / 5 - Math.PI / 2; return [Math.cos(a) * r, Math.sin(a) * r]; }), [[-1, -.9], [1, -.9], [0, 1]]];
        const sign = (id, x, y, lit, size = .17) => {
            const at = signs.get(id) ?? 0, form = SHAPES[at % SHAPES.length], colour = SIGN[at % SIGN.length];
            disc(x, y, size * 1.75, lit ? colour : '#0c0e12');
            const fill = lit ? '#15171c' : colour;
            if (form === 'round') disc(x, y, size, fill); else shape(form.map(([a, b]) => [x + a * size, y + b * size]), fill);
        };

        function learn(now) {
            map = now; signs = new Map(); camera = null;
            // The whole map is shown stage below stage, because in one piece it is far too long for a screen.
            const cuts = map.gates.filter(gate => gate.exit).map(gate => gate.x + 1).slice(0, -1); bands = [0, ...cuts].map((from, i) => [from, cuts[i] ?? map.rows[0].length]);
            // Neighbours get different signs: they are handed out from left to right.
            const used = new Set([...map.gates, ...map.lifts].flatMap(gate => gate.needs)); let next = 0;
            for (const it of [...map.sources, ...map.lamps.map(lamp => ({...lamp, x: map.sources.find(source => source.id === lamp.by[0])?.x ?? 0}))].sort((a, b) => a.x - b.x)) if (used.has(it.id) && it.kind !== 'boom') signs.set(it.id, next++);
        }

        const eyes = (x, y, look, gap, blink) => { for (const side of [-1, 1]) { if (blink) { line([[x + side * gap - .07 + look * .05, y], [x + side * gap + .07 + look * .05, y]], .05, '#15171c'); continue; } disc(x + side * gap + look * .05, y, .115, '#fff'); disc(x + side * gap + look * .1, y, .058, '#15171c'); } };
        const BODY = {
            quartz: [[-.27, 0], [-.4, -.42], [-.25, -.92], [.25, -.92], [.4, -.42], [.27, 0]],
            volt: [[-.2, 0], [-.42, -.3], [-.3, -.5], [-.42, -.72], [-.1, -.8], [.02, -1.08], [.18, -.82], [.42, -.76], [.32, -.5], [.42, -.28], [.2, 0]],
        };
        function hero(name, one, chosen, clock) {
            const gone = one.back ? Math.max(0, one.back - 45) / 30 : 1; if (!gone) return;
            const wading = one.ground && POOLS[map.rows[Math.floor(one.y / U)]?.[Math.floor(one.x / U)]] === name, x = one.x / U, y = one.y / U + (wading ? .2 : 0), rise = one.ground ? 0 : Math.max(-1, Math.min(1, one.vy / 1000));
            const run = one.ground && Math.abs(one.vx) > 60 && !calm.matches ? Math.sin(clock * 22) * .04 : 0, tall = 1 + (rise < 0 ? .12 : rise * .1) + run, wide = 2 - tall;
            pen.save(); pen.translate(X(x), X(y)); pen.scale(wide * gone, tall * gone); pen.globalAlpha = one.shield && !calm.matches ? .55 + .45 * Math.sin(clock * 18) ** 2 : gone; pen.fillStyle = COLOUR[name]; pen.beginPath();
            const at = (a, b) => [a * S, b * S];
            if (BODY[name]) { BODY[name].forEach((dot, i) => pen[i ? 'lineTo' : 'moveTo'](...at(...dot))); pen.fill(); if (name === 'quartz') { pen.fillStyle = '#d9c6ff'; pen.beginPath(); [[-.25, -.92], [-.05, -.62], [.25, -.92]].forEach((dot, i) => pen[i ? 'lineTo' : 'moveTo'](...at(...dot))); pen.fill(); } }
            else if (name === 'gale') { for (const [a, b, r] of [[-.2, -.24, .24], [.2, -.24, .24], [0, -.34, .32], [-.16, -.58, .22], [.15, -.64, .26]]) { pen.beginPath(); pen.arc(...at(a, b), r * S, 0, 7); pen.fill(); } }
            else { const tip = name === 'ember' ? one.face * -.1 : 0, side = name === 'ember' ? .16 : .3; pen.moveTo(...at(tip, -1.08)); pen.bezierCurveTo(...at(side, -.78), ...at(.42, -.62), ...at(.38, -.3)); pen.quadraticCurveTo(...at(.36, 0), ...at(0, 0)); pen.quadraticCurveTo(...at(-.36, 0), ...at(-.38, -.3)); pen.bezierCurveTo(...at(-.42, -.62), ...at(-side, -.78), ...at(tip, -1.08)); pen.fill(); }
            pen.restore(); if (gone < 1) return;
            eyes(x, y - .4 * tall, one.face, .16, !chosen && Math.floor(clock * 2 + x) % 9 === 0);
            if (chosen) disc(x, y - 1.42 + (calm.matches ? 0 : Math.sin(clock * 4) * .05), .11, '#fff');
        }
        function ball(one, clock) {
            if (one.mood === 'gone') return;
            const shake = one.mood === 'wind' && !calm.matches ? Math.sin(clock * 70) * .05 : 0, low = one.mood === 'crouch' ? .72 : 1, x = one.x / U + shake, y = one.y / U - .42 * low;
            pen.save(); pen.translate(X(x), X(y)); pen.scale(2 - low, low); pen.rotate(one.kind === 'yellow' ? 0 : x / .42); pen.fillStyle = SPIKY[one.kind][1]; pen.beginPath();
            for (let i = 0; i < 22; i++) { const r = (i % 2 ? .58 : .4) * S, a = i * Math.PI / 11; pen[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); } pen.fill(); pen.restore();
            disc(x, y, .41 * (2 - low), SPIKY[one.kind][0]);
            if (one.mood === 'dazed') for (const side of [-1, 1]) { line([[x + side * .15 - .07, y - .12], [x + side * .15 + .07, y + .02]], .05, '#15171c'); line([[x + side * .15 + .07, y - .12], [x + side * .15 - .07, y + .02]], .05, '#15171c'); } else eyes(x, y - .05, one.face, .15);
            line([[x - .13, y + .22], [x, y + .17], [x + .13, y + .22]], .06, '#15171c');
        }

        function source(it, state, clock) {
            const x = it.x + .5, y = it.y + 1, on = !!state.on[it.id], move = calm.matches ? 0 : clock;
            if (it.kind === 'boom') return;
            if (it.kind === 'lever') { const lean = on ? .4 : -.4; line([[x, y - .12], [x + lean, y - .75]], .13, '#c4cbd8'); box(x - .36, y - .2, .72, .2, '#8b94a6', .06); disc(x + lean, y - .78, .15, '#f3f5f8'); }
            else if (it.kind === 'key') { if (!on) { const up = Math.sin(move * 3) * .06; disc(x, y - .95 + up, .2, '#ffd23f'); disc(x, y - .95 + up, .08, '#1b1e25'); line([[x, y - .75 + up], [x, y - .3 + up]], .1, '#ffd23f'); line([[x, y - .33 + up], [x + .17, y - .33 + up]], .1, '#ffd23f'); line([[x, y - .5 + up], [x + .14, y - .5 + up]], .1, '#ffd23f'); } }
            else if (it.kind === 'plate') box(x - .42, y - (on ? .07 : .16), .84, on ? .07 : .16, on ? '#9be38f' : it.heavy ? '#c9a06a' : '#8b94a6', .04);
            else if (it.kind === 'switch') { const flipped = !!state.flips[it.id]; box(x - .42, y - (state.pressed[it.id] ? .07 : .16), .84, state.pressed[it.id] ? .07 : .16, flipped ? '#ffe98a' : '#6d7588', .04); map.lamps.filter(lamp => lamp.by.includes(it.id)).forEach((lamp, i, all) => sign(lamp.id, x + (i - (all.length - 1) / 2) * .66, y - 2.1, !!state.on[lamp.id])); }
            else if (it.kind === 'scale') {
                const {sum = 0} = state.weigh[it.id] ?? {}, tip = on ? 0 : Math.max(-1, Math.min(1, (it.target - sum) / 2)) * .12;
                box(x - it.w / 2, y - .12 - tip * .5, it.w, .12, on ? '#9be38f' : '#c9a06a', .04);
                const top = y - 2.9; line([[x, y - 2], [x, top]], .09, '#8b94a6'); line([[x - 1, top + tip * 2], [x + 1, top - tip * 2]], .1, '#c4cbd8');
                for (let i = 0; i < it.target; i++) box(x - 1.45 + i % 3 * .32, top + tip * 2 + .62 - Math.floor(i / 3) * .3, .28, .26, '#8b94a6', .05);
                for (let i = 0; i < Math.min(sum, 9); i++) box(x + .55 + i % 3 * .32, top - tip * 2 + .62 - Math.floor(i / 3) * .3, .28, .26, on ? '#9be38f' : '#ffe98a', .05);
                for (const [side, lift] of [[-1, tip], [1, -tip]]) { line([[x + side, top + lift * 2], [x + side - .5, top + lift * 2 + .9]], .04, '#8b94a6'); line([[x + side, top + lift * 2], [x + side + .5, top + lift * 2 + .9]], .04, '#8b94a6'); line([[x + side - .5, top + lift * 2 + .9], [x + side + .5, top + lift * 2 + .9]], .08, '#c4cbd8'); }
            } else if (it.kind === 'light') { const beam = on ? '#fff3bf' : 'rgba(255,233,138,.35)'; box(x + 1.05, y - .75, .4, .5, '#ffe98a', .1); line(on ? [[x + 1.05, y - .5], [x, y - .5], [x, y - 3.4]] : [[x + 1.05, y - .5], [x - 1, y - .5]], .1, beam); disc(x, y - 3.6, .26, on ? '#ffe98a' : '#6d7588'); disc(x, y - 3.6, .11, '#2a2f3a'); }
            else if (it.kind === 'gap') { box(x - .75, y - .1, .45, .1, '#ff7ab8', .04); box(x + .3, y - .1, .45, .1, '#ff7ab8', .04); for (const side of [-1, 1]) line([[x + side * .55, y - .1], [x + side * .55, y - .75]], .1, '#c4cbd8'); disc(x - .55, y - .8, .13, on ? '#ffe98a' : '#6d7588'); disc(x + .55, y - .8, .13, on ? '#ffe98a' : '#6d7588'); if (on) line([[x - .5, y - .8], [x - .2, y - 1.15], [x + .12, y - .95], [x + .5, y - .8]], .06, '#ffe98a'); }
            else if (it.kind === 'torch') { box(x - .1, y - .75, .2, .75, '#7b6a58', .05); if (on) { const f = Math.sin(move * 11 + x) * .05; pen.fillStyle = '#ffb347'; pen.beginPath(); pen.moveTo(X(x), X(y - 1.42 - f)); pen.quadraticCurveTo(X(x + .33), X(y - .95), X(x), X(y - .72)); pen.quadraticCurveTo(X(x - .33), X(y - .95), X(x), X(y - 1.42 - f)); pen.fill(); } }
            else if (it.kind === 'bowl') { box(x - .08, y - .5, .16, .5, '#7b8494'); pen.fillStyle = '#8b94a6'; pen.beginPath(); pen.arc(X(x), X(y - .8), X(.4), 0, Math.PI); pen.fill(); if (on) box(x - .36, y - .9, .72, .14, '#4aa8ff', .06); }
            else if (it.kind === 'wheel') { line([[x, y], [x, y - 1]], .1, '#7b8494'); for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + (on ? move * 5 : .5); line([[x, y - 1], [x + Math.cos(a) * .42, y - 1 + Math.sin(a) * .42]], .14, on ? '#8fe8d0' : '#8b94a6'); } disc(x, y - 1, .1, '#f3f5f8'); }
            if (signs.has(it.id)) sign(it.id, x, y - (it.kind === 'light' ? 2.6 : it.kind === 'scale' ? 1.55 : it.heavy ? 2.9 : 1.9), on);
        }

        /** look: {x, y} to centre on, or null for the whole map. part: how far this picture is between two steps. */
        return {learn, draw(state, before, part, chosen, clock, whole) {
            const rim = canvas.getBoundingClientRect(), dpr = devicePixelRatio, w = Math.round(rim.width * dpr), h = Math.round(rim.height * dpr); if (!w || !h) return;
            if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
            const wide = map.rows[0].length, high = map.rows.length, mix = (now, old) => old === undefined || Math.abs(now - old) > U ? now : old + (now - old) * part;
            const heroes = Object.fromEntries(map.heroes.map(name => { const one = state.heroes[name], old = before?.heroes[name]; return [name, {...one, x: mix(one.x, old?.x), y: mix(one.y, old?.y)}]; }));
            pen.setTransform(1, 0, 0, 1, 0, 0); pen.fillStyle = '#2d333e';
            if (whole) {
                const across = Math.max(...bands.map(([from, to]) => to - from)), tall = bands.length * (high + 1) - 1; S = Math.min(w / across, h / tall); pen.fillStyle = '#101216'; pen.fillRect(0, 0, w, h); camera = null;
                bands.forEach(([from, to], i) => { const x = (w / S - across) / 2, y = (h / S - tall) / 2 + i * (high + 1); pen.save(); pen.beginPath(); pen.rect(X(x), X(y), X(to - from), X(high)); pen.clip(); pen.fillStyle = '#2d333e'; pen.fillRect(0, 0, w, h); pen.translate(X(x - from), X(y)); scene(from, 0, to - from, high); pen.restore(); });
                return;
            }
            S = Math.max(w / wide, h / high, w / 30, h / 17);
            const you = heroes[chosen], want = {x: (you.back ? you.safe[0] : you.x) / U + you.face * 2, y: you.y / U - 1.2};
            // The camera follows smoothly and never shows what lies outside the map.
            const hold = (at, size, all) => size >= all ? all / 2 : Math.max(size / 2, Math.min(all - size / 2, at));
            const goal = {x: hold(want.x, w / S, wide), y: hold(want.y, h / S, high)}; if (!camera || calm.matches) camera = goal; else { camera.x += (goal.x - camera.x) * .1; camera.y += (goal.y - camera.y) * .14; }
            const left = camera.x - w / S / 2, top = camera.y - h / S / 2; pen.fillRect(0, 0, w, h); pen.translate(-X(left), -X(top)); scene(left, top, w / S, h / S);
            function scene(left, top, across, tall) {
            const x0 = Math.max(0, Math.floor(left) - 2), x1 = Math.min(wide - 1, Math.ceil(left + across) + 2), y0 = Math.max(0, Math.floor(top) - 1), y1 = Math.min(high - 1, Math.ceil(top + tall) + 1), seen = x => x > x0 - 4 && x < x1 + 4;
            for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (map.rows[y][x] !== '#') { box(x - .01, y - .01, 1.02, 1.02, x >> 2 & 1 ? '#1e222a' : '#1b1e25'); }
            for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
                const tile = map.rows[y][x];
                if (tile === '#') { if (y > 0 && map.rows[y - 1][x] !== '#') box(x - .01, y, 1.02, .14, '#596274'); }
                else if (tile === '=') box(x - .01, y, 1.02, .2, '#7b8494', .05);
                else if (tile === '^') for (const i of [0, 1, 2]) shape([[x + i / 3, y + 1], [x + (i + .5) / 3, y + .42], [x + (i + 1) / 3, y + 1]], '#c4cbd8');
            }
            for (const name of map.heroes) { const [x, y] = map.doors[name]; if (!seen(x)) continue; pen.fillStyle = COLOUR[name]; pen.globalAlpha = .4; pen.beginPath(); pen.moveTo(X(x), X(y + 1)); pen.lineTo(X(x), X(y - .1)); pen.arc(X(x + .5), X(y - .1), X(.5), Math.PI, 0); pen.lineTo(X(x + 1), X(y + 1)); pen.fill(); pen.globalAlpha = 1; pen.strokeStyle = COLOUR[name]; pen.lineWidth = X(.09); pen.stroke(); }
            for (const it of map.sources) if (seen(it.x)) source(it, state, clock);
            map.lifts.forEach((lift, at) => { if (!seen(lift.x)) return; for (const x of [lift.x + .08, lift.x + lift.w - .08]) { pen.setLineDash([X(.25), X(.2)]); line([[x, lift.top + 1], [x, lift.bottom + 1]], .07, '#4b5364'); pen.setLineDash([]); } const y = mix(state.lifts[at].y, before?.lifts[at].y) / U, power = root.RULES.met(lift, state.on); box(lift.x, y, lift.w, .3, power ? '#4aa8ff' : '#8b94a6', .08); lift.needs.forEach((id, i) => sign(id, lift.x + lift.w / 2 + i * .6, y + .75, !!state.on[id], .15)); });
            map.gates.forEach((gate, at) => {
                if (!seen(gate.x)) return; const tall = gate.bottom + 1 - gate.top, open = state.gates[at] / OPEN, show = Math.max(gate.crack ? 0 : .3, tall * (1 - open));
                if (gate.crack) { if (open < 1) { box(gate.x, gate.top, 1, show, '#4a5262'); line([[gate.x + .5, gate.top + .2], [gate.x + .3, gate.top + 1.2], [gate.x + .7, gate.top + 1.9], [gate.x + .35, gate.top + 2.8], [gate.x + .6, gate.top + 3.8]], .07, '#15171c'); line([[gate.x + .7, gate.top + 1.9], [gate.x + .95, gate.top + 2.3]], .06, '#15171c'); line([[gate.x + .3, gate.top + 1.2], [gate.x + .05, gate.top + 1.5]], .06, '#15171c'); } return; }
                if (gate.door) { box(gate.x + .1, gate.top, .8, show, '#a8763c', .06); if (open < .9) { disc(gate.x + .5, gate.top + show - 1.3, .15, '#1b1e25'); box(gate.x + .44, gate.top + show - 1.3, .12, .35, '#1b1e25'); } }
                else { box(gate.x, gate.top, 1, tall, 'rgba(196,203,216,.06)'); for (const i of [.14, .42, .7]) box(gate.x + i, gate.top, .16, show, gate.exit ? '#f3f5f8' : '#aeb7c6', .05); }
                gate.needs.forEach((id, i) => { const row = Math.floor(i / 3), inRow = Math.min(3, gate.needs.length - row * 3); sign(id, gate.x + .5 + (i % 3 - (inRow - 1) / 2) * .64, gate.top - .45 - row * .64, !!state.on[id]); });
            });
            map.gems.forEach((gem, at) => { if (state.gems[at] || !seen(gem.x)) return; const x = gem.x + .5, y = gem.y + .5 + (calm.matches ? 0 : Math.sin(clock * 2.4 + at) * .07); shape([[x, y - .3], [x + .25, y], [x, y + .3], [x - .25, y]], COLOUR[gem.who]); shape([[x, y - .3], [x + .25, y], [x, y]], 'rgba(255,255,255,.55)'); });
            state.crates.forEach((one, at) => { const x = mix(one.x, before?.crates[at].x) / U, y = mix(one.y, before?.crates[at].y) / U, {kind} = map.crates[at]; if (!seen(x)) return;
                if (kind === 'round') { disc(x, y - .5, .49, '#8b94a6'); pen.save(); pen.translate(X(x), X(y - .5)); pen.rotate(x / .49); for (const [a, b, r] of [[-.18, -.15, .1], [.2, .05, .13], [-.08, .24, .08]]) { pen.fillStyle = '#6d7588'; pen.beginPath(); pen.arc(a * S, b * S, r * S, 0, 7); pen.fill(); } pen.restore(); }
                else { const stone = kind === 'stone'; box(x - .48, y - .99, .96, .98, stone ? '#6f6488' : '#a8763c', .07); if (stone) { box(x - .32, y - .82, .64, .64, '#b48cff', .1); box(x - .22, y - .72, .44, .44, '#6f6488', .06); } else { line([[x - .36, y - .87], [x + .36, y - .13]], .08, '#7d5528'); line([[x + .36, y - .87], [x - .36, y - .13]], .08, '#7d5528'); } } });
            state.balls.forEach((one, at) => { if (seen(one.x / U)) ball({...one, x: mix(one.x, before?.balls[at].x), y: mix(one.y, before?.balls[at].y)}, clock); });
            for (const name of [...map.heroes].sort((a, b) => (a === chosen) - (b === chosen))) hero(name, heroes[name], name === chosen, clock);
            // Pools go over whoever wades in them.
            for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
                const tile = map.rows[y][x], look = POOL[tile]; if (!look || map.rows[y][x - 1] === tile && x > x0) continue;
                let end = x; while (map.rows[y][end] === tile) end++; const wave = calm.matches ? 0 : clock * 2.6, dots = []; for (let i = 0; i <= (end - x) * 5; i++) dots.push([x + i / 5, y + .17 + (tile === 'T' || tile === 'B' ? 0 : Math.sin(i * .9 + wave) * .06)]);
                pen.globalAlpha = .92; shape([...dots, [end, y + 1], [x, y + 1]], look[0]); pen.globalAlpha = 1; line(dots, .09, look[1]);
                if (tile === 'T') for (let i = x; i < end; i += .5) shape([[i + .1, y + .2], [i + .25, y - .12], [i + .4, y + .2]], look[1]);
                if (tile === 'E') for (let i = x + .5; i < end; i += 2) line([[i, y + .75], [i + .25, y + .45], [i + .45, y + .7], [i + .75, y + .4]], .07, look[1]);
            }
            state.booms?.forEach(({x, y, at}) => { const age = clock - at; if (age < .5) { pen.globalAlpha = 1 - age * 2; disc(x, y, .5 + (calm.matches ? 0 : age * 3), '#ffd98a'); pen.globalAlpha = 1; } });
            // On the whole map the heroes are heads of a size that can be found at a glance, yours with a white rim.
            if (whole) for (const name of [...map.heroes].sort((a, b) => (a === chosen) - (b === chosen))) { const one = heroes[name], x = one.x / U, y = one.y / U - .5, r = Math.max(.5, 9 * dpr / S); if (one.back || x < left || x >= left + across) continue; disc(x, y, r + 2.5 * dpr / S, name === chosen ? '#fff' : '#0c0e12'); disc(x, y, r, COLOUR[name]); }
            // Teammates outside the picture show at its edge, in the direction where they are.
            if (!whole) for (const name of map.heroes) { const one = heroes[name], x = one.x / U, y = one.y / U - .5, r = .55, a = left + r + .3, b = left + w / S - r - .3, c = top + r + .3, d = top + h / S - r - .3; if (name === chosen || x > a - r && x < b + r && y > c - r && y < d + r) continue; const px = Math.max(a, Math.min(b, x)), py = Math.max(c, Math.min(d, y)); disc(px, py, r, '#0c0e12'); disc(px, py, r * .8, COLOUR[name]); eyes(px, py, Math.sign(x - px), .16, false); }
            }
        }};
    };
})(globalThis);

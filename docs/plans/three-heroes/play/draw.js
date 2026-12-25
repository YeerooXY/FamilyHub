// Draws the room with plain shapes. The look comes later; this one only has to be easy to read.
(root => {
    const {U, NAMES} = root.RULES, COLOUR = {ember: '#ff8a3c', tide: '#4aa8ff', quartz: '#b48cff', red: '#ff5a52', yellow: '#ffd23f', green: '#64d17a'};
    const DARK = {red: '#a3241f', yellow: '#b58a10', green: '#2f8a45'}, POOL = {lava: ['#d2481c', '#ffb37a'], water: ['#1f6fd0', '#8ccaff'], acid: ['#6f43c9', '#c9adff'], black: ['#07080a', '#565d6b']};
    const calm = root.matchMedia('(prefers-reduced-motion: reduce)');

    root.drawRoom = (canvas, room) => {
        const pen = canvas.getContext('2d'), still = document.createElement('canvas');
        let S = 0; // pixels a square
        const rect = (p, x, y, w, h, fill) => { p.fillStyle = fill; p.fillRect(x * S, y * S, w * S, h * S); };
        const round = (p, x, y, w, h, r, fill) => { p.fillStyle = fill; p.beginPath(); p.roundRect(x * S, y * S, w * S, h * S, r * S); p.fill(); };
        const line = (p, points, width, stroke) => { p.strokeStyle = stroke; p.lineWidth = width * S; p.lineCap = p.lineJoin = 'round'; p.beginPath(); points.forEach(([x, y], at) => p[at ? 'lineTo' : 'moveTo'](x * S, y * S)); p.stroke(); };
        const disc = (p, x, y, r, fill) => { p.fillStyle = fill; p.beginPath(); p.arc(x * S, y * S, r * S, 0, 7); p.fill(); };

        // Walls and floors never change, so they are drawn once for a window size.
        function background() {
            still.width = canvas.width; still.height = canvas.height;
            const p = still.getContext('2d');
            rect(p, 0, 0, 32, 18, '#1b1e25');
            for (let x = 0; x < 32; x += 4) rect(p, x, 0, 2, 18, '#1e222a');
            for (const [x, y, w, h] of room.solids) rect(p, x, y, w, h, '#39404d');
            for (const [x, y, w, h] of room.solids) if (y > 0 && h < 18 && !room.solids.some(([a, b, c, d]) => a <= x && a + c >= x + w && b < y && b + d >= y)) rect(p, x, y, w, .14, '#596274');
            for (const [x, y, w, h] of room.glass) rect(p, x, y, w, h, 'rgba(143,211,232,.35)');
            for (const lift of room.lifts) for (const x of [lift.x + .12, lift.x + lift.w - .12]) { p.setLineDash([.25 * S, .2 * S]); line(p, [[x, Math.min(...lift.stops)], [x, Math.max(...lift.stops)]], .08, '#4b5364'); p.setLineDash([]); }
        }

        function fit() {
            const box = canvas.getBoundingClientRect(), wide = Math.round(box.width * devicePixelRatio);
            if (!wide || wide === canvas.width) return;
            canvas.width = wide; canvas.height = Math.round(wide * 18 / 32); S = wide / 32;
            background();
        }

        const eyes = (x, y, look, gap = .2, blink = false) => { for (const side of [-1, 1]) { if (blink) { line(pen, [[x + side * gap - .07 + look * .05, y], [x + side * gap + .07 + look * .05, y]], .05, '#15171c'); continue; } disc(pen, x + side * gap + look * .05, y, .115, '#fff'); disc(pen, x + side * gap + look * .1, y, .058, '#15171c'); } };

        function hero(name, one, chosen, clock) {
            const gone = one.back ? Math.max(0, (one.back - 24) / 24) : 1;
            if (!gone) return;
            const x = one.x / U, y = one.y / U + (one.wading ? .2 : 0), air = one.ground ? 0 : Math.max(-1, Math.min(1, one.vy / 1000));
            const run = one.ground && Math.abs(one.vx) > 60 && !calm.matches ? Math.sin(clock * 22) * .04 : 0, tall = 1 + (air < 0 ? .12 : air * .1) + run, wide = 2 - tall;
            pen.save(); pen.translate(x * S, y * S); pen.scale(wide * gone, tall * gone); pen.globalAlpha = gone;
            pen.fillStyle = COLOUR[name]; pen.beginPath();
            const at = (a, b) => [a * S, b * S];
            if (name === 'quartz') { [[-.27, 0], [-.4, -.42], [-.25, -.92], [.25, -.92], [.4, -.42], [.27, 0]].forEach((dot, i) => pen[i ? 'lineTo' : 'moveTo'](...at(...dot))); pen.fill(); pen.fillStyle = '#d9c6ff'; pen.beginPath(); [[-.25, -.92], [-.05, -.62], [.25, -.92]].forEach((dot, i) => pen[i ? 'lineTo' : 'moveTo'](...at(...dot))); pen.fill(); }
            else {
                const tip = name === 'ember' ? one.face * -.1 : 0, side = name === 'ember' ? .16 : .3;
                pen.moveTo(...at(tip, -1.08)); pen.bezierCurveTo(...at(side, -.78), ...at(.42, -.62), ...at(.38, -.3)); pen.quadraticCurveTo(...at(.36, 0), ...at(0, 0));
                pen.quadraticCurveTo(...at(-.36, 0), ...at(-.38, -.3)); pen.bezierCurveTo(...at(-.42, -.62), ...at(-side, -.78), ...at(tip, -1.08)); pen.fill();
            }
            pen.restore();
            if (gone < 1) return;
            eyes(x, y - .4 * tall, one.face, .16, chosen === false && Math.floor(clock * 2 + x) % 9 === 0);
            if (chosen) { const bob = calm.matches ? 0 : Math.sin(clock * 4) * .05; disc(pen, x, y - 1.42 + bob, .11, '#fff'); }
        }

        function ball(one, clock) {
            if (one.mood === 'gone') return;
            const shake = one.mood === 'wind' && !calm.matches ? Math.sin(clock * 70) * .05 : 0, low = one.mood === 'crouch' ? .72 : 1;
            const x = one.x / U + shake, y = one.y / U - .42 * low, turn = one.kind === 'red' ? x / .42 : one.kind === 'green' ? x / .42 : 0;
            pen.save(); pen.translate(x * S, y * S); pen.scale(2 - low, low); pen.rotate(turn);
            pen.fillStyle = DARK[one.kind]; pen.beginPath();
            for (let i = 0; i < 22; i++) { const r = (i % 2 ? .58 : .4) * S, way = i * Math.PI / 11; pen[i ? 'lineTo' : 'moveTo'](Math.cos(way) * r, Math.sin(way) * r); }
            pen.fill(); pen.restore();
            disc(pen, x, y, .41 * (2 - low), COLOUR[one.kind]);
            if (one.mood === 'dazed') { for (const side of [-1, 1]) { line(pen, [[x + side * .15 - .07, y - .12], [x + side * .15 + .07, y + .02]], .05, '#15171c'); line(pen, [[x + side * .15 + .07, y - .12], [x + side * .15 - .07, y + .02]], .05, '#15171c'); } }
            else eyes(x, y - .05, one.face, .15);
            line(pen, [[x - .13, y + .22], [x, y + .17], [x + .13, y + .22]], .06, '#15171c');
        }

        return (state, before, part, chosen, clock) => {
            fit();
            const mix = (now, old) => old === undefined || Math.abs(now - old) > U ? now : old + (now - old) * part;
            pen.drawImage(still, 0, 0);
            // Doors, lamp, eye, lever, torches.
            for (const name of NAMES) { const [x, y] = room.doors[name], open = state.held; pen.fillStyle = open ? COLOUR[name] : '#0f1116'; pen.globalAlpha = open ? .45 : 1; pen.beginPath(); pen.moveTo((x - .52) * S, y * S); pen.lineTo((x - .52) * S, (y - 1.05) * S); pen.arc(x * S, (y - 1.05) * S, .52 * S, Math.PI, 0); pen.lineTo((x + .52) * S, y * S); pen.fill(); pen.globalAlpha = 1; pen.strokeStyle = COLOUR[name]; pen.lineWidth = .1 * S; pen.stroke(); }
            const beam = state.beam.map(([x, y]) => [x / U, y / U]);
            if (beam.length) { line(pen, beam, .42, 'rgba(255,233,138,.22)'); line(pen, beam, .12, '#fff3bf'); }
            round(pen, room.lamp[0], room.lamp[1] - .35, .55, .7, .12, '#ffe98a');
            disc(pen, room.eye[0], room.eye[1] - .12, .34, state.lit ? '#ffe98a' : '#6d7588'); disc(pen, room.eye[0], room.eye[1] - .12, .15, state.lit ? '#6b5a1c' : '#2a2f3a');
            const [lx, ly] = room.lever, lean = state.lever ? .42 : -.42;
            line(pen, [[lx, ly - .15], [lx + lean, ly - .85]], .14, '#c4cbd8'); round(pen, lx - .4, ly - .24, .8, .24, .07, '#8b94a6'); disc(pen, lx + lean, ly - .88, .18, COLOUR.tide);
            room.torches.forEach(([x, y], at) => {
                round(pen, x - .1, y - .75, .2, .75, .05, '#7b6a58');
                if (!state.torches[at]) return;
                const flick = calm.matches ? 0 : Math.sin(clock * 11 + at * 2) * .05;
                pen.fillStyle = '#ffb347'; pen.beginPath(); pen.moveTo(x * S, (y - 1.42 - flick) * S); pen.quadraticCurveTo((x + .33) * S, (y - .95) * S, x * S, (y - .72) * S); pen.quadraticCurveTo((x - .33) * S, (y - .95) * S, x * S, (y - 1.42 - flick) * S); pen.fill();
            });
            const [gx, gy, gw, gh] = room.gate;
            rect(pen, gx, gy, gw, gh, 'rgba(255,233,138,.1)'); rect(pen, gx, gy, gw, Math.max(.35, gh * (1 - state.gate / 30)), '#ffe98a');
            room.gems.forEach(([x, y], at) => { if (state.gems[at]) return; const up = calm.matches ? 0 : Math.sin(clock * 2.4 + at) * .07; pen.fillStyle = '#7ff0d0'; pen.beginPath(); [[0, -.3], [.25, 0], [0, .3], [-.25, 0]].forEach(([a, b], i) => pen[i ? 'lineTo' : 'moveTo']((x + a) * S, (y + b + up) * S)); pen.fill(); pen.fillStyle = '#c9fff0'; pen.beginPath(); [[0, -.3], [.25, 0], [0, 0]].forEach(([a, b], i) => pen[i ? 'lineTo' : 'moveTo']((x + a) * S, (y + b + up) * S)); pen.fill(); });
            round(pen, room.button[0] + .15, room.button[1] - (state.held ? .1 : .22), room.button[2] - .3, state.held ? .1 : .22, .06, state.held ? COLOUR.green : '#8b94a6');
            state.lifts.forEach((lift, at) => { const {x, w} = room.lifts[at]; round(pen, x, mix(lift.y, before?.lifts[at].y) / U, w, .34, .1, state.lever ? COLOUR.tide : '#6d7588'); });
            state.balls.forEach((one, at) => ball({...one, x: mix(one.x, before?.balls[at].x), y: mix(one.y, before?.balls[at].y)}, clock));
            for (const name of [...NAMES].sort((a, b) => (a === chosen) - (b === chosen))) { const one = state.heroes[name], old = before?.heroes[name]; hero(name, {...one, x: mix(one.x, old?.x), y: mix(one.y, old?.y)}, name === chosen, clock); }
            // Pools go over whoever wades in them.
            for (const {kind, at: [x, y, w]} of room.pools) {
                const [deep, light] = POOL[kind], wave = calm.matches ? 0 : clock * (kind === 'lava' ? .7 : 1.4), top = [];
                for (let i = 0; i <= w * 6; i++) top.push([x + i / 6, y + .17 + Math.sin(i * .9 + wave * 2) * .06]);
                pen.globalAlpha = kind === 'black' ? 1 : .9; pen.fillStyle = deep; pen.beginPath(); top.forEach(([a, b], i) => pen[i ? 'lineTo' : 'moveTo'](a * S, b * S)); pen.lineTo((x + w) * S, (y + (y === 16 ? 1 : .75)) * S); pen.lineTo(x * S, (y + (y === 16 ? 1 : .75)) * S); pen.fill(); pen.globalAlpha = 1;
                line(pen, top, .09, light);
            }
            if (state.bridge) { const [x, y, w] = room.bridge; round(pen, x, y, w * state.bridge / 40, .3, .1, '#ffb347'); }
        };
    };
})(globalThis);

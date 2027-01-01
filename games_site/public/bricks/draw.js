// The picture of the block game: paper cut-outs under a blue sky. It only shows what the game holds and what the players pull.
(root => {
    const {WIDE, HIGH, BALLS, SPEED, GRAVITY, PULL, SWIRL, aim} = root.BRICKS, {mix, light, dark, dice, poly, box, disc, grain, knife, shelf} = root.PAPER, FULL = Math.PI * 2, calm = root.matchMedia('(prefers-reduced-motion: reduce)');
    const BLOCK = {green: '#3fa653', red: '#d24b3e', steel: '#8a97a8', wood: '#cf9a5b', bomb: '#333d4d', stone: '#566880', spring: '#e9a13b', glass: '#bfe9f5', balloon: '#e2679f'}, PLAYER = ['#ff9a3d', '#3d8bff'];
    const MARK = {small: '#39434f', medium: '#39434f', large: '#39434f', blast: '#e2542f', remote: '#c23a8c', frost: '#45b5e6', eraser: '#8b5be0', vortex: '#1fa08a'};
    root.PLAYER = PLAYER; root.BLOCK_COLOURS = BLOCK;

    /** A ball as it lies in the hand: a dark disc with a coloured ring for the special ones and a sign that tells them apart without colour. */
    function ballPiece(table, kind, r) {
        const {cut, pen} = table, colour = MARK[kind], line = (dots, wide) => { pen.strokeStyle = '#fff'; pen.lineWidth = wide * r; pen.lineCap = pen.lineJoin = 'round'; pen.beginPath(); dots.forEach(([x, y], i) => pen[i ? 'lineTo' : 'moveTo'](x * r, y * r)); pen.stroke(); };
        cut(disc(0, 0, r), colour, {lift: .5, rim: .05, fade: [-r, r]}); pen.fillStyle = 'rgba(255,255,255,.5)'; if (BALLS[kind].stars === 0) { pen.beginPath(); pen.ellipse(-r * .34, -r * .4, r * .26, r * .16, -.7, 0, FULL); pen.fill(); return; }
        if (kind === 'blast') { const dots = Array.from({length: 16}, (_, i) => [Math.cos(i * FULL / 16) * r * (i % 2 ? .3 : .62), Math.sin(i * FULL / 16) * r * (i % 2 ? .3 : .62)]); cut(poly(dots, .01), '#ffd257', {lift: 0, rim: 0}); }
        else if (kind === 'remote') { cut(disc(0, 0, r * .4), '#fff', {lift: 0, rim: 0}); cut(disc(0, 0, r * .22), colour, {lift: 0, rim: 0}); }
        else if (kind === 'frost') for (let i = 0; i < 3; i++) { const a = i * FULL / 6 + .26; line([[Math.cos(a) * .6, Math.sin(a) * .6], [-Math.cos(a) * .6, -Math.sin(a) * .6]], .17); }
        else if (kind === 'eraser') { line([[-.36, -.36], [.36, .36]], .2); line([[.36, -.36], [-.36, .36]], .2); }
        else line(Array.from({length: 22}, (_, i) => [Math.cos(i * .5) * i * .029, Math.sin(i * .5) * i * .029]), .17);
    }
    /** A picture of a ball for a button. */
    root.ballPicture = kind => { const size = 44, sheet = document.createElement('canvas'), sharp = 2; sheet.width = sheet.height = size * sharp; const pen = sheet.getContext('2d'), S = 40 * sharp; pen.setTransform(S, 0, 0, S, size, size); ballPiece(knife(pen, S), kind, kind === 'small' ? .2 : kind === 'medium' ? .31 : .44); return sheet; };

    root.drawBricks = canvas => {
        const pen = canvas.getContext('2d', {alpha: false}), cutter = shelf(); let sky = null, clouds = [], S = 0, left = 0, top = 0, scraps = [], words = [], rings = [], last = 0, shake = 0;
        const put = (...what) => cutter.put(pen, ...what);

        function fit() {
            const rim = canvas.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio), w = Math.round(rim.width * dpr), h = Math.round(rim.height * dpr); if (!w || !h) return false;
            if (canvas.width === w && canvas.height === h) return true; canvas.width = w; canvas.height = h; S = Math.min(w / WIDE, h / HIGH); left = Math.round((w - WIDE * S) / 2); top = Math.round((h - HIGH * S) / 2); cutter.fit(S);
            sky = document.createElement('canvas'); sky.width = w; sky.height = h; const on = sky.getContext('2d'), from = on.createLinearGradient(0, 0, 0, h); from.addColorStop(0, '#6cb6ea'); from.addColorStop(1, '#cbe8fa'); on.fillStyle = from; on.fillRect(0, 0, w, h); grain(on, S);
            const roll = dice(8); clouds = Array.from({length: 9}, (_, i) => ({x: roll() * (WIDE + 8), y: .6 + i * 1.95 + roll(), big: .6 + roll() * .9, fast: .05 + roll() * .13, kind: i % 3})); return true;
        }
        const cloud = kind => ({cut}) => { const roll = dice(kind + 3), path = new Path2D(); for (let i = 0; i < 5; i++) { const r = .42 + roll() * .4; path.moveTo(i * .75 - 1.5 + r, -r * .55); path.arc(i * .75 - 1.5, -r * .55, r, 0, FULL); } path.roundRect(-2, -.5, 4.1, .62, .3); cut(path, '#d9edfb', {lift: 0, rim: 0}); };

        function block(one, x, y, turn, extra) {
            const {kind, w0: w, h0: h} = one, key = `${kind}${w}/${h}`, area = [-w / 2 - .3, -h / 2 - .3, w / 2 + .35, h / 2 + .45], colour = BLOCK[kind];
            if (kind === 'balloon') return put('balloon', [-.7, -.7, .7, .9], ({cut, pen: on}) => { cut(disc(0, 0, w / 2 + .02), colour, {lift: .6, fade: [-.5, .5]}); cut(poly([[-.1, .55], [0, .4], [.1, .55]], .02), dark(colour, .2), {lift: 0, rim: 0}); on.fillStyle = 'rgba(255,255,255,.55)'; on.beginPath(); on.ellipse(-.15, -.18, .12, .07, -.7, 0, FULL); on.fill(); }, x, y, turn);
            put(key, area, ({cut, pen: on}) => {
                const shape = box(-w / 2, -h / 2, w, h, kind === 'stone' ? .06 : .05); if (kind === 'glass') { on.globalAlpha = .72; cut(shape, colour, {lift: .4, rim: .05}); on.globalAlpha = 1; cut(poly([[-w * .3, h * .3], [-w * .1, -h * .3], [-w * .05, -h * .3], [-w * .25, h * .3]], .01), '#fff', {lift: 0, rim: 0}); return; }
                cut(shape, colour, {lift: kind === 'stone' ? 1.1 : .55, rim: .045});
                if (kind === 'green' || kind === 'red') { // A light upper half as on polished toys. Red ones also carry a line, for people who cannot tell the colours apart.
                    const long = w >= h; on.fillStyle = 'rgba(255,255,255,.2)'; on.fill(long ? box(-w / 2 + .06, -h / 2 + .05, w - .12, h * .36, .04) : box(-w / 2 + .05, -h / 2 + .06, w * .36, h - .12, .04)); if (kind === 'red') { on.fillStyle = 'rgba(70,8,8,.55)'; on.fill(box(-Math.min(w, .62) / 2 + .1, -.045, Math.min(w, .62) - .2, .09, .03)); }
                } else if (kind === 'steel') for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { if (w < .6 && a > 0) continue; cut(disc(w < .6 ? 0 : a * (w / 2 - .15), b * (h / 2 - .15), .055), '#5b6777', {lift: 0, rim: .015}); }
                else if (kind === 'wood') { on.fillStyle = 'rgba(90,50,10,.28)'; for (let i = 0; i < 2; i++) on.fill(box(-w / 2 + .15 + i * .3, -h / 2 + h * (.32 + i * .3), w - .5, .035, .02)); }
                else if (kind === 'bomb') cut(poly(Array.from({length: 18}, (_, i) => [Math.cos(i * FULL / 18) * (i % 2 ? .19 : .36) * h, Math.sin(i * FULL / 18) * (i % 2 ? .19 : .36) * h]), .01), '#ff8a2f', {lift: .2, rim: .02});
                else if (kind === 'spring') { on.save(); on.clip(shape); on.fillStyle = 'rgba(255,255,255,.45)'; const long = Math.max(w, h); for (let a = -2 * long; a < long; a += .7) { on.beginPath(); on.moveTo(a, -long); on.lineTo(a + .3, -long); on.lineTo(a + .3 + 2 * long, long); on.lineTo(a + 2 * long, long); on.fill(); } on.restore(); }
            }, x, y, turn);
            if (one.held && one.iced) { pen.save(); pen.translate(x * S, y * S); pen.rotate(turn); pen.fillStyle = 'rgba(170,235,255,.6)'; pen.fillRect(-w / 2 * S, -h / 2 * S, w * S, h * S); pen.restore(); }
            if (extra) { pen.save(); pen.translate(x * S, y * S); pen.fillStyle = `rgba(255,140,40,${extra})`; pen.beginPath(); pen.arc(0, 0, .8 * S, 0, FULL); pen.fill(); pen.restore(); }
        }
        /** The circle of a player: balls start inside it. */
        function circle([x, y, r], who, mine, now, still) {
            const beat = still || !mine ? 0 : Math.sin(now * 2.2) * .04; pen.beginPath(); pen.arc(x * S, y * S, (r + beat) * S, 0, FULL); pen.fillStyle = PLAYER[who] + (mine ? '55' : '2b'); pen.fill();
            for (const [more, wide, part] of [[0, .13, 'e6'], [-.2, .05, '99']]) { pen.lineWidth = wide * S; pen.strokeStyle = PLAYER[who] + (mine ? part : '77'); pen.beginPath(); pen.arc(x * S, y * S, (r + beat + more) * S, 0, FULL); pen.stroke(); }
        }
        /** What somebody pulls: the ball, the band behind it, and dots where it begins to fly. */
        function pull([x, y, px, py, kind], who, mine) {
            const [vx, vy, power] = aim(x, y, px, py), {r} = BALLS[kind];
            if (power) {
                const bx = x - vx / SPEED * PULL, by = y - vy / SPEED * PULL; pen.lineCap = 'round'; pen.lineWidth = r * 1.1 * S; const from = pen.createLinearGradient(x * S, y * S, bx * S, by * S); from.addColorStop(0, PLAYER[who]); from.addColorStop(1, PLAYER[who] + '00'); pen.strokeStyle = from; pen.beginPath(); pen.moveTo(x * S, y * S); pen.lineTo(bx * S, by * S); pen.stroke();
                if (mine) for (let i = 1; i <= 9; i++) { const t = i * 1.65 / SPEED, a = x + vx * t, b = y + vy * t + GRAVITY / 2 * t * t; pen.fillStyle = `rgba(20,50,80,${.75 - i * .07})`; pen.beginPath(); pen.arc(a * S, b * S, (.13 - i * .008) * S, 0, FULL); pen.fill(); }
            }
            put('ball' + kind, [-1, -1, 1, 1.1], table => ballPiece(table, kind, r), x, y);
        }
        const text = (words, x, y, size, colour, part = 1) => { pen.globalAlpha = Math.max(0, part); pen.font = `800 ${size * S}px "Segoe UI", system-ui, sans-serif`; pen.textAlign = 'center'; pen.textBaseline = 'middle'; pen.lineJoin = 'round'; pen.lineWidth = size * .24 * S; pen.strokeStyle = 'rgba(12,30,48,.85)'; pen.strokeText(words, x * S, y * S); pen.fillStyle = colour; pen.fillText(words, x * S, y * S); pen.globalAlpha = 1; };

        /** Something happened: scraps of paper, rings and numbers that fade. */
        function tell(what, {x, y, kind, worth, w = 1, h = .5}, now) {
            const still = calm.matches, burst = (many, colours, speed, big = .22) => { if (!still) for (let i = 0; i < many && scraps.length < 160; i++) { const a = Math.random() * FULL, v = speed * (.3 + Math.random() * .8); scraps.push({x: x + (Math.random() - .5) * w * .7, y: y + (Math.random() - .5) * h * .7, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 2, a, w: Math.random() * 14 - 7, big: big * (.5 + Math.random()), colour: colours[i % colours.length], at: now, long: .6 + Math.random() * .5}); } };
            if (what === 'points') words.push({text: worth > 0 ? '+' + worth : '\u2212' + -worth, x, y: Math.min(y, HIGH - .9), at: now, colour: worth > 0 ? '#b9ff8a' : '#ff9d8c'});
            else if (what === 'boom') { rings.push({x, y, at: now, r: 3.3, colour: '255,190,80'}); burst(26, ['#ffcf4f', '#ff8a3c', '#ee4b41', '#fff3d6'], 12, .3); shake = still ? 0 : .22; }
            else if (what === 'frost') { rings.push({x, y, at: now, r: 2.6, colour: '190,240,255'}); burst(14, ['#e6fbff', '#9fdcf5'], 5, .16); }
            else if (what === 'shatter') burst(kind === 'glass' ? 18 : 9, kind === 'glass' ? ['#e6fbff', '#bfe9f5'] : ['#e2679f', '#f3a3c6'], 6, .2);
            else if (what === 'erase') burst(12, ['#c9a8ff', '#8b5be0', '#fff'], 5, .16);
        }

        /** bodies carry ox, oy, oc, os: where they were a tick ago. aims: what each player pulls. */
        function draw({game, part, circles, mine, aims, names, now, wipe = 1}) {
            if (!fit()) return; const still = calm.matches, passed = Math.min(.05, Math.max(0, now - last)); last = now; pen.setTransform(1, 0, 0, 1, 0, 0); pen.drawImage(sky, 0, 0); shake = Math.max(0, shake - passed);
            const jolt = shake ? shake * .5 * S : 0; pen.setTransform(1, 0, 0, 1, left + Math.sin(now * 90) * jolt, top + Math.cos(now * 77) * jolt);
            const room = left / S; for (const one of clouds) { const span = WIDE + 2 * room + 8, x = ((one.x + (still ? 0 : now * one.fast)) % span) - 4 - room; put('cloud' + one.kind, [-2.6, -1.6, 2.7, .8], cloud(one.kind), x, one.y, 0, one.big); }
            circles.forEach((place, who) => { if (who !== mine) circle(place, who, false, now, still); }); if (circles[mine]) circle(circles[mine], mine, true, now, still);
            if (names) circles.forEach(([x, y, r], who) => { if (names[who]) text(names[who], x, y - r - .55 < .5 ? y + r + .6 : y - r - .55, .6, '#fff'); });
            for (const one of game.world.bodies) {
                if (one.gone) continue; const moving = one.ox !== undefined && !one.asleep, x = moving ? one.ox + (one.x - one.ox) * part : one.x, y = moving ? one.oy + (one.y - one.oy) * part : one.y, turn = Math.atan2(moving || one.spin ? one.os + (one.s - one.os) * part || one.s : one.s, moving || one.spin ? one.oc + (one.c - one.oc) * part || one.c : one.c);
                if (!one.ball) { block(one, x, y, turn, one.fuse ? .5 : 0); continue; }
                if (one.swirl) for (let i = 0; i < 3; i++) { pen.strokeStyle = `rgba(31,160,138,${.5 - i * .13})`; pen.lineWidth = .14 * S; pen.beginPath(); const a = now * (still ? 0 : 7) + i * 2.1; pen.arc(x * S, y * S, SWIRL * (.28 + i * .28) * S, a, a + 4.2); pen.stroke(); }
                if (y < -1) { const px = Math.max(.8, Math.min(WIDE - .8, x)); pen.fillStyle = PLAYER[one.by]; pen.beginPath(); pen.moveTo(px * S, .2 * S); pen.lineTo((px + .35) * S, .75 * S); pen.lineTo((px - .35) * S, .75 * S); pen.fill(); continue; } // Above the picture an arrow shows where it is.
                if (circles.length > 1) { pen.fillStyle = PLAYER[one.by]; pen.beginPath(); pen.arc(x * S, y * S, (one.r + .11) * S, 0, FULL); pen.fill(); }
                put('ball' + one.ball, [-1, -1, 1, 1.1], table => ballPiece(table, one.ball, one.r), x, y, turn);
            }
            aims.forEach((one, who) => { if (one) pull(one, who, who === mine); });
            rings = rings.filter(one => { const t = (now - one.at) / .45; if (t >= 1) return false; pen.strokeStyle = `rgba(${one.colour},${(1 - t) * .9})`; pen.lineWidth = (1 - t) * .7 * S; pen.beginPath(); pen.arc(one.x * S, one.y * S, one.r * (still ? 1 : .25 + .75 * Math.sqrt(t)) * S, 0, FULL); pen.stroke(); return true; });
            scraps = scraps.filter(one => { const t = now - one.at; if (t > one.long) return false; one.vy += 14 * passed; one.x += one.vx * passed; one.y += one.vy * passed; one.a += one.w * passed; pen.save(); pen.translate(one.x * S, one.y * S); pen.rotate(one.a); pen.globalAlpha = 1 - t / one.long; pen.fillStyle = one.colour; pen.fillRect(-one.big / 2 * S, -one.big * .35 * S, one.big * S, one.big * .7 * S); pen.restore(); return true; });
            words = words.slice(-40).filter(one => { const t = (now - one.at) / 1.1; if (t >= 1) return false; text(one.text, one.x, one.y - (still ? 0 : t * 1.6), .72, one.colour, t < .6 ? 1 : (1 - t) / .4); return true; });
            if (game.count !== null && !game.done) text(String(Math.max(1, game.count)), WIDE / 2, 2.6, 2.4, '#fff');
            if (wipe < 1 && !still) { // A dark sheet is pulled away to the right when a level begins.
                pen.setTransform(1, 0, 0, 1, 0, 0); const w = canvas.width, edge = w * (wipe * 1.3 - .3), from = pen.createLinearGradient(edge, 0, edge + w * .3, 0); from.addColorStop(0, 'rgba(9,22,35,0)'); from.addColorStop(1, 'rgb(9,22,35)'); pen.fillStyle = from; pen.fillRect(Math.max(0, edge), 0, w, canvas.height);
            }
        }
        /** Draws on top, in the places of the stage. */
        const over = work => { pen.setTransform(1, 0, 0, 1, left, top); work(pen, S); };
        return {draw, over, tell, /** Where a point of the page lies on the stage. */ place(clientX, clientY) { const rim = canvas.getBoundingClientRect(), sharp = canvas.width / rim.width || 1; return [((clientX - rim.left) * sharp - left) / S, ((clientY - rim.top) * sharp - top) / S]; }, clear() { scraps = []; words = []; rings = []; }};
    };
    /** A small picture of a level for its button. */
    root.levelPicture = (level, w = 128) => {
        const sheet = document.createElement('canvas'), k = w * 2 / WIDE; sheet.width = w * 2; sheet.height = Math.round(HIGH * k); const pen = sheet.getContext('2d'); pen.fillStyle = '#8dc8ef'; pen.fillRect(0, 0, sheet.width, sheet.height); pen.scale(k, k);
        const [x, y, r] = level.at; pen.fillStyle = PLAYER[0] + 'aa'; pen.beginPath(); pen.arc(x, y, r, 0, FULL); pen.fill();
        for (const {kind, x: a, y: b, w: wide, h, c = 1, s = 0} of root.BRICKS.build(level)) { pen.save(); pen.translate(a, b); pen.transform(c, s, -s, c, 0, 0); pen.fillStyle = BLOCK[kind]; pen.fillRect(-wide / 2, -h / 2, wide - .04, h - .04); pen.restore(); } return sheet;
    };
})(globalThis);

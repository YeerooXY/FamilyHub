// Everything on the stage that moves or changes, cut from paper: heroes, spiky balls, signs, levers, gates and the rest.
(root => {
    const {mix, light, dark, dice, poly, box, disc} = root.PAPER, FULL = Math.PI * 2, INK = '#141b26';
    const COLOUR = {ember: '#ff8a3c', tide: '#4aa8ff', quartz: '#b48cff', volt: '#ff7ab8', gale: '#8fe8d0'}, SPIKY = {red: ['#ee4b41', '#ad2a22'], yellow: ['#ffc93a', '#cf8f12'], green: ['#57c06b', '#28803e']};
    const SIGN = ['#ffe07a', '#ff9f7a', '#8fd0ff', '#c6a8ff', '#9be38f', '#ffb0d2', '#f3f5f8'], METAL = '#c3cddc', STONE = '#8593aa', WOOD = '#a06f3a', GOLD = '#ffcb45', GREEN = '#7fdc88';
    root.COLOUR = COLOUR;

    // The heroes, standing on (0, 0) and looking right.
    const curve = (from, ...parts) => { const path = new Path2D(); path.moveTo(...from); for (const part of parts) path.bezierCurveTo(...part); path.closePath(); return path; };
    const moved = (path, x, y, size) => { const copy = new Path2D(); copy.addPath(path, new DOMMatrix([size, 0, 0, size, x, y])); return copy; };
    const SHAPE = {
        ember: () => curve([-.12, -1.14], [.1, -.98, .05, -.86, .19, -.74], [.35, -.6, .42, -.47, .41, -.32], [.4, -.1, .22, 0, 0, 0], [-.22, 0, -.4, -.1, -.41, -.32], [-.42, -.5, -.31, -.58, -.26, -.72], [-.21, -.86, -.24, -1, -.12, -1.14]),
        tide: () => curve([0, -1.13], [.08, -.9, .41, -.66, .41, -.35], [.41, -.1, .22, 0, 0, 0], [-.22, 0, -.41, -.1, -.41, -.35], [-.41, -.66, -.08, -.9, 0, -1.13]),
        quartz: () => poly([[-.25, 0], [-.43, -.46], [-.23, -.94], [.23, -.94], [.43, -.46], [.25, 0]], .03),
        volt: () => poly([[-.22, 0], [-.44, -.28], [-.31, -.5], [-.46, -.74], [-.13, -.8], [.04, -1.12], [.18, -.82], [.46, -.8], [.33, -.5], [.44, -.26], [.22, 0]], .06),
        gale: () => curve([0, 0], [-.27, 0, -.43, -.13, -.43, -.35], [-.43, -.72, -.2, -1.1, .17, -1.13], [.41, -1.15, .53, -.98, .47, -.83], [.42, -.71, .29, -.71, .25, -.79], [.35, -.83, .33, -.95, .2, -.94], [.09, -.93, .06, -.82, .16, -.72], [.31, -.6, .43, -.52, .43, -.34], [.43, -.12, .26, 0, 0, 0]),
    };
    root.heroShape = name => SHAPE[name]();
    const HERO = {
        ember({cut}, shape) { cut(moved(shape, .01, -.05, .6), '#ffc163', {lift: .4, rim: .035}); },
        tide({cut}) { cut(curve([-.27, -.5], [-.34, -.26, -.2, -.1, -.02, -.09], [-.16, -.18, -.2, -.32, -.14, -.52], [-.12, -.66, -.22, -.68, -.27, -.5]), '#a9d8ff', {lift: 0, rim: 0}); },
        quartz({cut}) { cut(poly([[-.41, -.46], [-.22, -.92], [0, -.64]], .01), '#d3b9ff', {lift: 0, rim: 0}); cut(poly([[-.22, -.92], [.22, -.92], [0, -.64]], .01), '#efe3ff', {lift: 0, rim: 0}); cut(poly([[.22, -.92], [.41, -.46], [.24, -.02], [.17, -.36], [0, -.64]], .01), '#9c78e2', {lift: 0, rim: 0}); },
        volt({cut}, shape) { cut(moved(shape, .01, -.13, .66), '#ffb3d6', {lift: .4, rim: .03}); },
        gale({cut}) { const flat = {lift: 0, rim: 0}; cut(curve([-.34, -.3], [-.36, -.62, -.18, -.92, .08, -1.03], [-.1, -.86, -.22, -.6, -.22, -.36], [-.23, -.22, -.33, -.2, -.34, -.3]), '#d3fff3', flat); cut(curve([-.2, -.09], [.02, -.03, .24, -.07, .35, -.22], [.3, -.04, .02, .03, -.2, -.09]), '#5fc4a9', flat); },
    };
    const paintHero = name => table => { const shape = SHAPE[name](); table.cut(shape, COLOUR[name], {lift: 1, rim: .05, fade: [-1.05, .1]}); HERO[name](table, shape); };

    /** A small picture of a hero, for a button. It keeps the hero's own shape, so nobody has to tell them apart by colour. */
    root.heroPicture = (name, size = 26) => {
        const sheet = document.createElement('canvas'), S = size * 2 / 1.3, pen = sheet.getContext('2d'); sheet.width = sheet.height = size * 2; sheet.className = 'face'; sheet.setAttribute('aria-hidden', 'true');
        pen.setTransform(S, 0, 0, S, .65 * S, 1.2 * S); paintHero(name)(root.PAPER.knife(pen, S));
        for (const side of [-1, 1]) { pen.fillStyle = '#fff'; pen.fill(disc(side * .16, -.4, .125)); pen.fillStyle = INK; pen.fill(disc(side * .16 + .03, -.4, .065)); }
        return sheet;
    };

    root.makePieces = (pen, shelf) => {
        const S = () => shelf.S, dot = (x, y, r, fill) => { pen.fillStyle = fill; pen.beginPath(); pen.arc(x * S(), y * S(), r * S(), 0, FULL); pen.fill(); };
        const line = (dots, width, stroke) => { pen.strokeStyle = stroke; pen.lineWidth = width * S(); pen.lineCap = pen.lineJoin = 'round'; pen.beginPath(); dots.forEach(([x, y], i) => pen[i ? 'lineTo' : 'moveTo'](x * S(), y * S())); pen.stroke(); };
        const put = (...what) => shelf.put(pen, ...what);
        // Turning pieces are cut without a shadow, or it would turn with them. This one lies below them.
        const shadow = (x, y, r) => put('shadow' + r, [-r - .2, -r - .2, r + .3, r + .4], ({glow}) => { glow(.05, .1, r + .16, '#010911', .85); }, x, y);

        function eyes(x, y, look, gap, mood) {
            for (const side of [-1, 1]) {
                const at = x + side * gap + look * .04;
                if (mood === 'glad') { pen.strokeStyle = INK; pen.lineWidth = .06 * S(); pen.lineCap = 'round'; pen.beginPath(); pen.arc(at * S(), (y + .05) * S(), .085 * S(), Math.PI * 1.08, Math.PI * 1.92); pen.stroke(); }
                else if (mood === 'blink') line([[at - .07, y], [at + .07, y]], .05, INK);
                else if (mood === 'dazed') { line([[at - .07, y - .07], [at + .07, y + .07]], .05, INK); line([[at + .07, y - .07], [at - .07, y + .07]], .05, INK); }
                else { dot(at, y + .012, .128, 'rgba(4,16,28,.28)'); dot(at, y, .12, '#fff'); dot(at + look * .05, y + .005, .064, INK); }
            }
        }

        // What belongs together carries the same sign: a shape and a colour, so it can also be told apart without seeing the colour.
        const FORMS = [poly([[0, -1], [1, .8], [-1, .8]], .1), poly([[-.85, -.85], [.85, -.85], [.85, .85], [-.85, .85]], .12), disc(0, 0, 1), poly([[0, -1.1], [1.1, 0], [0, 1.1], [-1.1, 0]], .1),
            poly([[-.4, -1], [.4, -1], [.4, -.4], [1, -.4], [1, .4], [.4, .4], [.4, 1], [-.4, 1], [-.4, .4], [-1, .4], [-1, -.4], [-.4, -.4]], .08), poly(Array.from({length: 10}, (_, i) => { const r = i % 2 ? .55 : 1.15, a = i * Math.PI / 5 - Math.PI / 2; return [Math.cos(a) * r, Math.sin(a) * r]; }), .06), poly([[-1, -.9], [1, -.9], [0, 1]], .1)];
        const signColour = at => SIGN[at % SIGN.length];
        function sign(at, x, y, lit, size = .17) {
            const r = size * 1.8, colour = signColour(at);
            put(`sign${at % SIGN.length}${lit}${size}`, [-r - .4, -r - .4, r + .4, r + .4], ({cut, glow}) => {
                if (lit) glow(0, 0, r + .38, colour, .6);
                cut(disc(0, 0, r), lit ? colour : '#13283a', {lift: .8, rim: .03}); cut(moved(FORMS[at % FORMS.length], 0, 0, size), lit ? '#1a2331' : colour, {lift: 0, rim: 0});
            }, x, y);
        }

        function hero(name, one, {x, y, chosen, clock, still, glad}) {
            const gone = one.back ? Math.max(0, one.back - 45) / 30 : 1; if (!gone) return;
            // Paper has no legs: it tips to and fro while it runs, and stretches in a jump.
            const rise = one.ground ? 0 : Math.max(-1, Math.min(1, one.vy / 1000)), runs = one.ground && Math.abs(one.vx) > 60 && !still, sway = Math.sin(clock * 19), tall = 1 + (rise < 0 ? .12 : rise * .1) + (runs ? Math.abs(sway) * .05 : 0), wide = 2 - tall;
            pen.globalAlpha = one.shield && !still ? .55 + .45 * Math.sin(clock * 18) ** 2 : gone;
            put('hero' + name, [-.85, -1.4, .9, .45], paintHero(name), x, y, runs ? sway * .09 : one.ground ? 0 : one.vx / 9000, wide * gone * (one.face < 0 ? -1 : 1), tall * gone);
            pen.globalAlpha = 1; if (gone < 1) return;
            eyes(x + (runs ? sway * -.035 : 0), y - .4 * tall, one.face, .16, glad ? 'glad' : !chosen && Math.floor(clock * 2 + x) % 9 === 0 ? 'blink' : '');
            if (chosen) put('mine', [-.4, -.35, .4, .45], ({cut}) => cut(poly([[-.17, -.14], [.17, -.14], [0, .15]], .05), '#ffffff', {lift: .9, rim: .02}), x, y - 1.44 + (still ? 0 : Math.sin(clock * 4) * .05));
        }
        // Names are measured and written in pixels, because letters smaller than a pixel would lose their shape.
        const FONT = size => `650 ${size}px "Segoe UI", system-ui, sans-serif`, widths = new Map();
        /** Half the width of a name on its strip, in squares. */
        function wide(words, size) { const key = `${words}|${size * S()}`; if (!widths.has(key)) { pen.font = FONT(size * S()); widths.set(key, pen.measureText(words).width / S() / 2 + size * .5); } return widths.get(key); }
        /** A name on a strip of paper. The letters are not part of the paper: its grain would make them hard to read. */
        function tag(words, size, half, x, y) {
            x = Math.round(x * S()); y = Math.round(y * S());
            put(`tag${half}`, [-half - .15, -size - .1, half + .2, size + .25], ({cut}) => cut(box(-half, -size * .78, half * 2, size * 1.56, size * .3), '#1d3a55', {lift: .5, rim: .025}), x / S(), y / S());
            pen.fillStyle = '#f3f6fa'; pen.font = FONT(size * S()); pen.textAlign = 'center'; pen.textBaseline = 'middle'; pen.fillText(words, x, y + size * S() * .04);
        }
        /** A hero as a round head: on the whole map, and at the edge of the picture for somebody outside it. */
        function head(name, x, y, r, mine, towards) {
            if (towards !== undefined) put('towards' + name, [-.5, -1, .5, 0], ({cut}) => cut(poly([[-.26, -.5], [.26, -.5], [0, -.86]], .05), COLOUR[name], {lift: 0, rim: .03}), x, y, towards, r / .55);
            dot(x, y, r + (mine === undefined ? .06 : mine), mine ? '#fff' : '#0b1b28'); dot(x, y, r, COLOUR[name]);
        }

        function ball(one, x, y, {clock, still}) {
            if (one.mood === 'gone') return;
            const low = one.mood === 'crouch' ? .72 : 1; x += one.mood === 'wind' && !still ? Math.sin(clock * 70) * .05 : 0; y -= .42 * low;
            shadow(x, y, .5);
            put('ball' + one.kind, [-.6, -.6, .6, .7], ({cut}) => cut(disc(0, 0, .44), SPIKY[one.kind][0], {lift: .4, rim: .045, fade: [-.4, .5]}), x, y, 0, 2 - low, low);
            // Only a ball, without a face or spikes (owner, 31 Dec 2026). Its band shows that it rolls; a dazed ball rocks to and fro.
            put('band' + one.kind, [-.5, -.5, .5, .5], ({cut}) => cut(box(-.41, -.075, .82, .15, .07), SPIKY[one.kind][1], {lift: 0, rim: .02}), x, y, one.mood === 'dazed' && !still ? Math.sin(clock * 9) * .35 : one.kind === 'yellow' ? 0 : x / .44, 2 - low, low);
        }

        const flame = ({cut}) => { const shape = curve([.03, -.74], [.08, -.56, .27, -.44, .25, -.21], [.23, -.06, .1, 0, 0, 0], [-.1, 0, -.23, -.06, -.25, -.21], [-.26, -.4, -.03, -.5, .03, -.74]); cut(shape, '#ff9226', {lift: .5, rim: .04}); cut(moved(shape, 0, -.03, .58), '#ffe37d', {lift: 0, rim: 0}); };
        const plank = (colour, high) => ({cut}) => cut(box(-.43, -high, .86, high + .06, .05), colour, {lift: .8});
        const weight = colour => ({cut}) => cut(box(-.14, -.13, .28, .26, .05), colour, {lift: .5, rim: .03});
        const warm = (r, x, y, size) => { pen.globalCompositeOperation = 'lighter'; put('warm', [-r, -r, r, r], ({glow}) => glow(0, 0, r, '#ff9d3a', .42), x, y, 0, size); pen.globalCompositeOperation = 'source-over'; };
        const SOURCE = {
            lever(it, x, y, on, {soft, at}) {
                put('lever' + at, [-.45, -1.15, .5, .35], ({cut}) => { cut(box(-.055, -.74, .11, .8, .04), METAL, {lift: .8, rim: .03}); cut(disc(0, -.78, .16), signColour(at), {lift: .7}); }, x, y - .1, soft(it.id, on ? .62 : -.62));
                put('leverfoot', [-.6, -.5, .7, .4], ({cut}) => cut(poly([[-.42, .04], [-.3, -.25], [.3, -.25], [.42, .04]], .05), STONE, {lift: .9}), x, y);
            },
            key(it, x, y, on, {clock, still}) {
                if (!on) put('key', [-.5, -.5, .6, .9], ({cut}) => { const ring = disc(0, 0, .23); ring.arc(0, 0, .1, 0, FULL); const bit = new Path2D(); bit.rect(-.055, .2, .11, .5); bit.rect(0, .57, .2, .1); bit.rect(0, .4, .16, .1); cut(bit, GOLD, {rim: .03}); cut(ring, GOLD, {rim: .035, rule: 'evenodd'}); }, x, y - .95 + (still ? 0 : Math.sin(clock * 3) * .06));
            },
            plate(it, x, y, on, {soft}) { const high = it.heavy ? .22 : .16, colour = on ? GREEN : it.heavy ? '#dba853' : '#dfe6ef'; put('plate' + colour + high, [-.6, -.4, .7, .3], plank(colour, high), x, y, 0, 1, soft(it.id, on ? .45 : 1)); },
            switch(it, x, y, on, {state, map, signs, soft}) {
                const flipped = !!state.flips[it.id]; put('switch' + flipped, [-.6, -.4, .7, .3], ({cut}) => { cut(box(-.27, -.21, .54, .2, .05), flipped ? '#ffe07a' : '#dfe6ef', {lift: .8, rim: .03}); cut(box(-.43, -.09, .86, .15, .04), '#51617a', {lift: .8}); }, x, y, 0, 1, soft(it.id, state.pressed[it.id] ? .5 : 1));
                map.lamps.filter(lamp => lamp.by.includes(it.id)).forEach((lamp, i, all) => sign(signs.get(lamp.id) ?? 0, x + (i - (all.length - 1) / 2) * .72, y - 2.1, !!state.on[lamp.id]));
            },
            scale(it, x, y, on, {state, soft}) {
                const {sum = 0} = state.weigh[it.id] ?? {}, tip = soft(it.id, on ? 0 : Math.max(-1, Math.min(1, (it.target - sum) / 2)) * .12), top = y - 2.9;
                put(`scale${it.w}${on}`, [-it.w / 2 - .2, -.4, it.w / 2 + .3, .3], ({cut}) => cut(box(-it.w / 2, -.14, it.w, .2, .05), on ? GREEN : '#d0a25f', {lift: .8}), x, y - tip * .5);
                put('scalepost', [-.4, -.3, .5, 1.3], ({cut}) => cut(poly([[-.05, 0], [.05, 0], [.12, .95], [-.12, .95]], .03), STONE, {lift: .8}), x, top);
                for (const [side, lift] of [[-1, tip], [1, -tip]]) {
                    put('pan', [-.8, -.2, .9, 1.3], ({cut, strip}) => { strip([[0, 0], [-.5, .9]], .035, STONE, {lift: .5, rim: 0}); strip([[0, 0], [.5, .9]], .035, STONE, {lift: .5, rim: 0}); cut(poly([[-.6, .88], [.6, .88], [.42, 1.05], [-.42, 1.05]], .04), METAL, {lift: .8}); }, x + side, top + lift * 2);
                    const many = side < 0 ? it.target : Math.min(sum, 9), colour = side < 0 ? '#9fb0c8' : on ? GREEN : '#ffd86b';
                    for (let i = 0; i < many; i++) put('weight' + colour, [-.3, -.3, .35, .4], weight(colour), x + side + (i % 3 - 1) * .3, top + lift * 2 + .74 - Math.floor(i / 3) * .27);
                }
                put('beam', [-1.3, -.4, 1.4, .5], ({cut}) => { cut(box(-1.08, -.06, 2.16, .12, .05), METAL, {lift: .8, rim: .03}); cut(disc(0, 0, .13), GOLD, {lift: .5, rim: .03}); }, x, top, Math.atan2(-tip * 2, 1));
            },
            light(it, x, y, on) {
                const way = on ? [[x + 1.05, y - .5], [x, y - .5], [x, y - 3.4]] : [[x + 1.05, y - .5], [x - 1, y - .5]];
                pen.globalCompositeOperation = 'lighter';
                for (const [width, colour] of on ? [[.95, 'rgba(255,190,70,.1)'], [.6, 'rgba(255,205,90,.16)'], [.34, 'rgba(255,222,120,.4)'], [.16, '#fff6c9']] : [[.4, 'rgba(255,200,90,.1)'], [.12, 'rgba(255,222,130,.42)']]) line(way, width, colour);
                pen.globalCompositeOperation = 'source-over';
                put('lamp', [-.3, -.3, .8, .9], ({cut}) => { cut(box(0, 0, .46, .52, .06), GOLD); cut(box(-.05, .1, .12, .32, .03), '#fff6cf', {lift: 0, rim: 0}); }, x + 1.02, y - .76);
                put('eye' + on, [-.9, -.9, .9, .9], ({cut, glow}) => { if (on) glow(0, 0, .88, '#ffe07a', .6); const ring = disc(0, 0, .3); ring.arc(0, 0, .13, 0, FULL); cut(ring, on ? '#ffe07a' : '#6f7f98', {rule: 'evenodd'}); }, x, y - 3.6);
            },
            gap(it, x, y, on, {clock, still}) {
                for (const side of [-1, 1]) put('post' + on, [-.6, -1.4, .6, .4], ({cut, glow}) => { cut(box(-.055, -.8, .11, .8, .03), METAL, {lift: .8, rim: .03}); cut(box(-.24, -.14, .48, .2, .05), '#e0559c', {lift: .8}); if (on) glow(0, -.84, .5, '#ffe07a', .6); cut(disc(0, -.84, .15), on ? '#ffe98a' : '#6f7f98', {lift: .6}); }, x + side * .55, y);
                if (on) put('bolt', [-.6, -.5, .6, .4], ({cut}) => cut(poly([[-.45, .05], [-.13, -.34], [-.04, -.08], [.2, -.24], [.45, .03], [.17, -.06], [.02, .13], [-.12, -.1]], .02), '#ffe98a', {lift: .5, rim: 0}), x, y - .84, still ? 0 : Math.sin(clock * 31) * .07);
            },
            torch(it, x, y, on, {clock, still}) {
                const flicker = still ? 0 : Math.sin(clock * 11 + x) * .05 + Math.sin(clock * 23 + x * 3) * .03;
                if (on) warm(3.2, x, y - 1, 1 + flicker * .5);
                put('stick', [-.4, -1, .5, .3], ({cut}) => { cut(poly([[-.07, .05], [-.11, -.74], [.11, -.74], [.07, .05]], .02), '#8a6238', {lift: .8}); cut(box(-.15, -.82, .3, .16, .04), '#5c4327', {lift: .4, rim: .03}); }, x, y);
                if (on) put('flame', [-.5, -1, .5, .4], flame, x, y - .74, flicker * .8, 1, 1 + flicker);
            },
            bowl(it, x, y, on) {
                put('bowl' + on, [-.6, -1.2, .7, .4], ({cut}) => { cut(poly([[-.22, .05], [-.06, -.14], [-.06, -.5], [.06, -.5], [.06, -.14], [.22, .05]], .03), STONE, {lift: .8}); if (on) cut(box(-.36, -.98, .72, .3, .1), '#4aa8ff', {lift: .4}); const cup = new Path2D(); cup.moveTo(-.46, -.84); cup.lineTo(.46, -.84); cup.bezierCurveTo(.42, -.5, .2, -.4, 0, -.4); cup.bezierCurveTo(-.2, -.4, -.42, -.5, -.46, -.84); cup.closePath(); cut(cup, METAL, {lift: .8}); }, x, y);
            },
            wheel(it, x, y, on, {clock, still}) {
                put('pole', [-.3, -1.2, .4, .3], ({cut}) => cut(box(-.05, -1, .1, 1.06, .03), '#8a6238', {lift: .8, rim: .03}), x, y); shadow(x, y - 1, .4);
                put('sails' + on, [-.6, -.6, .6, .6], ({cut}) => { for (let i = 0; i < 4; i++) { const turn = dots => poly(dots.map(([a, b]) => { const w = i * Math.PI / 2; return [a * Math.cos(w) - b * Math.sin(w), a * Math.sin(w) + b * Math.cos(w)]; }), .02), colour = on ? '#7be3c6' : '#8093a8'; cut(turn([[0, 0], [0, -.5], [.34, -.34]]), light(colour, .25), {lift: 0, rim: .02}); cut(turn([[0, 0], [.34, -.34], [.22, -.03]]), dark(colour, .22), {lift: 0, rim: 0}); } }, x, y - 1, on && !still ? clock * 5 : .4);
                dot(x, y - 1, .07, '#f3f5f8');
            },
        };
        function source(it, more) {
            if (it.kind === 'boom') return;
            const x = it.x + .5, y = it.y + 1, on = !!more.state.on[it.id], at = more.signs.get(it.id);
            SOURCE[it.kind](it, x, y, on, {...more, at: at ?? 0});
            if (at !== undefined) sign(at, x, y - (it.kind === 'light' ? 2.6 : it.kind === 'scale' ? 1.55 : it.heavy ? 2.9 : 1.9), on);
        }

        function gate(it, open) {
            const tall = it.bottom + 1 - it.top, show = Math.max(it.crack ? 0 : .3, tall * (1 - open)); if (it.crack && open >= 1) return;
            pen.save(); pen.beginPath(); pen.rect((it.x - .3) * S(), it.top * S(), 1.7 * S(), (tall + .4) * S()); pen.clip();
            const kind = it.crack ? 'crack' : it.door ? 'door' : it.exit ? 'exit' : 'bars', colour = it.exit ? '#f0dfae' : '#a5b4c9';
            put(kind + tall, [-.3, -.1, 1.4, tall + .4], ({cut}) => {
                if (it.crack) { cut(box(0, -.1, 1, tall + .1, .04), '#566c8b', {lift: 1.4}); for (const dots of [[[.5, .1], [.3, 1.2], [.7, 1.9], [.35, 2.8], [.6, tall - .1]], [[.7, 1.9], [.97, 2.4]], [[.3, 1.2], [.03, 1.55]], [[.35, 2.8], [.08, 3.1]]]) for (let i = 1; i < dots.length; i++) { const [[ax, ay], [bx, by]] = [dots[i - 1], dots[i]]; cut(poly([[ax - .05, ay], [ax + .05, ay], [bx + .035, by], [bx - .035, by]], .01), '#152435', {lift: 0, rim: 0}); } }
                else if (it.door) { cut(box(.06, -.1, .88, tall + .1, .05), WOOD, {lift: 1.4}); for (const a of [.35, .64]) cut(box(a, 0, .035, tall - .06, .01), '#6d4820', {lift: 0, rim: 0}); for (const b of [.5, tall - .55]) cut(box(.06, b, .88, .16, .03), '#6d4820', {lift: .4, rim: .03}); cut(disc(.5, tall - 1.32, .2), GOLD, {lift: .5, rim: .03}); cut(disc(.5, tall - 1.36, .07), INK, {lift: 0, rim: 0}); cut(box(.465, tall - 1.36, .07, .17, .02), INK, {lift: 0, rim: 0}); }
                else { for (const b of [.35, tall - .75]) cut(box(.04, b, .92, .16, .03), dark(colour, .25), {lift: 1, rim: .03}); for (const a of [.1, .41, .72]) cut(poly([[a, -.1], [a + .18, -.1], [a + .18, tall - .16], [a + .09, tall], [a, tall - .16]], .02), colour, {lift: 1.1, rim: .03}); }
            }, it.x, it.top + show - tall);
            pen.restore();
        }

        const lift = (it, y, power) => put(`lift${it.w}${power}`, [-.3, -.3, it.w + .4, .8], ({cut}) => { cut(box(.12, .2, it.w - .24, .2, .04), power ? '#1c5cb0' : '#566479', {lift: 1}); cut(box(-.08, 0, it.w + .16, .28, .05), power ? '#3a93f5' : '#8a99b0', {lift: 1.2}); }, it.x, y);
        const gem = (who, x, y) => put('gem' + who, [-.45, -.5, .55, .6], ({cut}) => { const c = COLOUR[who], flat = {lift: 0, rim: 0}; cut(poly([[0, -.34], [.28, 0], [0, .34], [-.28, 0]], .02), c, {lift: 1, rim: 0}); cut(poly([[0, -.34], [-.28, 0], [0, 0]], 0), light(c, .42), flat); cut(poly([[0, -.34], [.28, 0], [0, 0]], 0), light(c, .12), flat); cut(poly([[.28, 0], [0, .34], [0, 0]], 0), dark(c, .24), flat); }, x, y);
        function crate(kind, x, y) {
            if (kind === 'round') { shadow(x, y - .5, .44); put('round', [-.52, -.52, .52, .52], ({cut}) => { cut(poly(Array.from({length: 11}, (_, i) => { const a = i * FULL / 11; return [Math.cos(a) * .5, Math.sin(a) * .5]; }), .08), STONE, {lift: 0, rim: 0}); for (const [a, b, r] of [[-.18, -.16, .13], [.2, .04, .16], [-.1, .25, .1]]) cut(poly(Array.from({length: 7}, (_, i) => { const w = i * FULL / 7 + a; return [a + Math.cos(w) * r, b + Math.sin(w) * r]; }), .03), '#6a7890', {lift: 0, rim: .02}); }, x, y - .5, x / .49); return; }
            put('crate' + kind, [-.7, -1.2, .8, .3], ({cut, strip}) => {
                const stone = kind === 'stone', colour = stone ? '#6d6488' : WOOD, frame = stone ? '#8a80a8' : '#b98448'; cut(box(-.48, -.99, .96, .98, .05), colour, {lift: 1.1});
                if (stone) { cut(poly([[-.17, -.14], [-.33, -.5], [-.17, -.86], [.17, -.86], [.33, -.5], [.17, -.14]], .02), '#b48cff', {lift: .5}); cut(poly([[-.17, -.86], [.17, -.86], [0, -.62]], .01), '#e6d6ff', {lift: 0, rim: 0}); return; }
                strip([[-.36, -.87], [.36, -.13]], .15, '#8a5c2c', {lift: .4, rim: .02}); strip([[.36, -.87], [-.36, -.13]], .15, '#8a5c2c', {lift: .4, rim: .02});
                const edge = box(-.48, -.99, .96, .98, .05); edge.addPath(box(-.34, -.85, .68, .7, .02)); cut(edge, frame, {lift: .5, rim: .03, rule: 'evenodd'});
            }, x, y);
        }

        // Pools: waves cut from paper that slide to and fro in front of each other, as on a stage. front goes over whoever wades in them.
        const crest = kind => kind === 'B' ? [.24, .03, 1.7] : [.19, .06, 1.25];
        function pool(kind, x, y, n, front, {clock, still}) {
            const slide = still ? 0 : Math.sin(clock * (front ? 1.15 : .8) + x) * (kind === 'T' ? .06 : .3) * (front ? 1 : -1), colour = root.FLUID[kind], [level, high, long] = crest(kind);
            pen.save(); pen.save(); pen.scale(S(), S()); const place = root.PAPER.hollow(x, y, n, .5); pen.clip(place); pen.scale(1 / S(), 1 / S()); if (front && kind !== 'T' && kind !== 'B') pen.globalAlpha = .72;
            put(`pool${kind}${n}${front}`, [-1, -.5, n + 1, 1.05], ({cut}) => {
                const roll = dice(n * 7 + 3), top = a => kind === 'T' ? 0 : Math.sin((a + (front ? 0 : .6)) * FULL / long) * high, dots = [];
                if (kind === 'T') for (let a = -1; a <= n + 1; a += .24) dots.push([a, (front ? .22 : .1) + roll() * .06], [a + .12, (front ? -.12 : -.3) + roll() * .14]);
                else for (let a = -1; a <= n + 1; a += .1) dots.push([a, level - (front ? 0 : .13) + top(a)]);
                cut(poly([...dots, [n + 1, 1.4], [-1, 1.4]], .02), front ? colour : kind === 'B' ? '#2b3643' : dark(colour, .3), {lift: front ? 1 : .4, rim: kind === 'B' ? .05 : .075, fade: front ? [0, 1.1] : null});
                if (!front) return;
                if (kind === 'E') for (let a = -.6; a < n + 1; a += 1.7) cut(poly([[a, .74], [a + .3, .4], [a + .4, .6], [a + .72, .42], [a + .42, .82], [a + .32, .6]], .01), '#ffc4de', {lift: .3, rim: 0});
                else if (kind !== 'T' && kind !== 'B') for (let a = -.8; a < n + 1; a += .55 + roll() * .7) cut(box(a, .5 + roll() * .36, .1 + roll() * .12, .045, .02), light(colour, .45), {lift: 0, rim: 0});
            }, x + slide, y);
            pen.restore(); pen.restore();
        }

        // Scraps of paper fly from an explosion.
        const SCRAPS = (roll => Array.from({length: 22}, (_, i) => ({way: roll() * FULL, far: 2 + roll() * 4.5, spin: roll() * 16 - 8, big: .5 + roll() * .8, tint: ['#ffcb45', '#ff8a3c', '#ee4b41', '#dfe6ef'][i % 4]})))(dice(5));
        function boom(x, y, age, still, turn) {
            const left = 1 - age / .9; if (left <= 0) return;
            pen.globalAlpha = Math.min(1, left * 1.6);
            put('flash', [-1.8, -1.8, 1.8, 1.8], ({glow}) => glow(0, 0, 1.8, '#ffd98a', .95), x, y, 0, still ? 1 : .6 + age);
            if (!still) for (const {way, far, spin, big, tint} of SCRAPS) put('scrap' + tint, [-.2, -.2, .25, .25], ({cut}) => cut(poly([[-.12, -.07], [.1, -.12], [.13, .06], [-.07, .11]], .01), tint, {lift: .4, rim: .02}), x + Math.cos(way + turn) * far * age, y + Math.sin(way + turn) * far * age + 3.4 * age * age, spin * age + turn, big);
            pen.globalAlpha = 1;
        }

        return {sign, hero, wide, tag, head, eyes, ball, source, gate, lift, gem, crate, pool, boom};
    };
})(globalThis);

// The level editor: put, move, size and turn blocks, set the goal and the challenge, try the level, share it. Every change is kept at once.
(root => {
    const C = root.CUSTOM, {WIDE, HIGH} = root.BRICKS, {text, keep} = root.TEXTS, find = id => document.getElementById(id), COLOUR = root.BLOCK_COLOURS;
    const SIZE = {green: [1, .5], red: [1, .5], steel: [1, 1], wood: [3, .5], bomb: [1, 1], balloon: [1, 1], glass: [4, .25], stone: [6, .5], spring: [3, .5]}, LIMIT = 40;

    /** The levels of this device: [{id, code}]. */
    root.ownLevels = () => {
        let list; try { list = JSON.parse(keep('bricks.mine') ?? '[]').filter(one => typeof one?.id === 'string' && C.read(one.code)); } catch { list = []; } const store = () => keep('bricks.mine', JSON.stringify(list));
        return {get list() { return list; }, full: () => list.length >= LIMIT, find: code => list.find(one => one.code === code), get: id => list.find(one => one.id === id), add(code) { const one = {id: Date.now().toString(36) + list.length, code}; list.push(one); store(); return one; }, set(id, code) { const one = list.find(other => other.id === id); if (one) { one.code = code; store(); } }, drop(id) { list = list.filter(one => one.id !== id); store(); }};
    };
    /** A picture of a block for its button. */
    function blockPicture(kind) {
        const sheet = document.createElement('canvas'); sheet.width = 88; sheet.height = 64; const pen = sheet.getContext('2d'), square = C.SQUARE.has(kind) || kind === 'steel', w = square ? 40 : 72, h = square ? 40 : kind === 'glass' ? 16 : 28; pen.translate(44, 32); pen.fillStyle = COLOUR[kind]; pen.beginPath(); if (kind === 'balloon') pen.arc(0, 0, 21, 0, 7); else pen.roundRect(-w / 2, -h / 2, w, h, 5); pen.fill(); pen.clip();
        pen.fillStyle = 'rgba(255,255,255,.22)'; pen.fillRect(-w / 2, -h / 2, w, h * .4); if (kind === 'red') { pen.fillStyle = 'rgba(70,8,8,.6)'; pen.fillRect(-13, -3, 26, 6); } if (kind === 'bomb') { pen.fillStyle = '#ff8a2f'; pen.beginPath(); for (let i = 0; i < 16; i++) pen.lineTo(Math.cos(i * Math.PI / 8) * (i % 2 ? 7 : 14), Math.sin(i * Math.PI / 8) * (i % 2 ? 7 : 14)); pen.fill(); }
        if (kind === 'spring') { pen.fillStyle = 'rgba(255,255,255,.5)'; for (let x = -70; x < 50; x += 20) { pen.beginPath(); pen.moveTo(x, -20); pen.lineTo(x + 9, -20); pen.lineTo(x + 49, 20); pen.lineTo(x + 40, 20); pen.fill(); } } return sheet;
    }
    const example = () => ({name: '', at: [6, 9], two: [26, 6], goal: 50, star: null, blocks: [{kind: 'stone', x: 20, y: 13.25, w: 6, h: .5}, ...Array.from({length: 12}, (_, i) => ({kind: 'green', x: 19 + i % 3, y: 12.75 - Math.floor(i / 3) * .5, w: 1, h: .5}))].map(one => ({turn: 0, held: false, spin: false, ...one}))});

    /** play(code): try it. leave(): back to the start. note, say: short messages. link(code): the address of a level. */
    root.makeEditor = ({own, play, leave, note, say, link, copy}) => {
        const place = find('editor'), canvas = find('edit-stage'), pane = canvas.parentElement, view = root.drawBricks(canvas), QUIET = matchMedia('(hover:hover)');
        let id = null, model = null, past = [], at = 0, chosen = 'green', picked = null, hold = null, second = null, zoom = 1, shift = [0, 0], fresh = true, marked = new Set(), game = null, sure = 0;

        // ---- The state: every finished change is one step of Undo, and is stored
        const block = () => typeof picked === 'number' ? model.blocks[picked] : null, circle = () => picked === 'at' || picked === 'two' ? model[picked] : null;
        function changed() { const state = JSON.stringify(model); if (state === past[at]) return paint(); past = past.slice(Math.max(0, at - 149), at + 1); past.push(state); at = past.length - 1; own.set(id, C.write(model)); paint(); }
        function step(by) { if (!(at + by in past)) return note(text(by < 0 ? 'edit.noUndo' : 'edit.noRedo')); at += by; hold = null; model = JSON.parse(past[at]); if (typeof picked === 'number' && !model.blocks[picked]) picked = null; own.set(id, C.write(model)); paint(); say(text(by < 0 ? 'edit.undone' : 'edit.redone')); }
        function paint() { fresh = true; }

        function open(one) { id = one.id; model = C.read(one.code); past = [JSON.stringify(model)]; at = 0; picked = null; hold = null; zoom = 1; shift = [0, 0]; place.hidden = false; paint(); canvas.focus({preventScroll: true}); }
        const shut = () => { place.hidden = true; hold = null; model = null; };

        // ---- Places: edges lie on quarters of a square, and everything stays on the stage
        const quarter = value => Math.round(value * 4) / 4, limit = (value, from, to) => Math.max(from, Math.min(to, value));
        function settle(one, x, y) { const flat = one.turn === 0, up = one.turn === 4, w = flat ? one.w / 2 : up ? one.h / 2 : 0, h = flat ? one.h / 2 : up ? one.w / 2 : 0; one.x = limit(quarter(x - w) + w, w, Math.min(WIDE - w, 31.875)); one.y = limit(quarter(y - h) + h, h, HIGH - h); }
        const steer = (one, x, y) => { one[0] = limit(quarter(x), 2.5, WIDE - 2.5); one[1] = limit(quarter(y), 2.5, HIGH - 2.5); };
        function create(x, y) { if (model.blocks.length >= C.MOST) { note(text('edit.most', C.MOST)); return false; } const [w, h] = SIZE[chosen], one = {kind: chosen, x, y, w, h, turn: 0, held: false, spin: false}; settle(one, x, y); model.blocks.push(one); picked = model.blocks.length - 1; return true; }
        /** What lies under a finger: a block, or a circle. Small ones are easier to hit than they look. */
        function under(x, y) { const near = 11 / scale(); let best = null, least = near; for (let i = model.blocks.length - 1; i >= 0; i--) { const far = C.away(model.blocks[i], x, y); if (far < least || best === null && far <= least) { least = far; best = i; if (!far) break; } } if (best !== null) return best; return ['at', 'two'].find(which => Math.hypot(model[which][0] - x, model[which][1] - y) <= C.RADIUS) ?? null; }
        const scale = () => { const rim = canvas.getBoundingClientRect(); return Math.min(rim.width / WIDE, rim.height / HIGH) || 1; };

        // ---- Zoom: the picture is larger than its frame. Two fingers or the wheel move it.
        function frame() { const {clientWidth: w, clientHeight: h} = pane; shift = [limit(shift[0], w - w * zoom, 0), limit(shift[1], h - h * zoom, 0)]; Object.assign(canvas.style, {width: `${w * zoom}px`, height: `${h * zoom}px`, left: `${shift[0]}px`, top: `${shift[1]}px`}); }
        function look(x, y) { const S = Math.min(pane.clientWidth / WIDE, pane.clientHeight / HIGH) * zoom, left = (pane.clientWidth * zoom - WIDE * S) / 2, top = (pane.clientHeight * zoom - HIGH * S) / 2; shift = [pane.clientWidth / 2 - left - x * S, pane.clientHeight / 2 - top - y * S]; paint(); }
        function follow() { const one = block(), [x, y] = one ? [one.x, one.y] : circle() ?? []; if (zoom === 1 || x === undefined) return paint(); const rim = canvas.getBoundingClientRect(), out = pane.getBoundingClientRect(), S = scale(), px = rim.left + (rim.width - WIDE * S) / 2 + x * S, py = rim.top + (rim.height - HIGH * S) / 2 + y * S; if (px < out.left + 30 || px > out.right - 30 || py < out.top + 30 || py > out.bottom - 30) look(x, y); else paint(); }

        // ---- Fingers and mouse
        canvas.addEventListener('pointerdown', event => {
            if (!model || event.button) return; event.preventDefault(); canvas.focus({preventScroll: true}); if (hold && event.pointerId !== hold.id) { // A second finger takes the change back and moves the picture.
                if (!second) { model = JSON.parse(past[at]); picked = hold.was; second = {id: event.pointerId, x: event.clientX, y: event.clientY}; hold.pan = true; paint(); } return; }
            const [x, y] = view.place(event.clientX, event.clientY), was = picked, found = under(x, y); if (found === null) { if (x < 0 || x > WIDE || y < 0 || y > HIGH || !create(x, y)) return; } else picked = found;
            canvas.setPointerCapture(event.pointerId); const one = block(), [cx, cy] = one ? [one.x, one.y] : circle(); hold = {id: event.pointerId, dx: cx - x, dy: cy - y, sx: event.clientX, sy: event.clientY, far: found === null, was, px: event.clientX, py: event.clientY}; paint();
        });
        canvas.addEventListener('pointermove', event => {
            if (second?.id === event.pointerId) { shift = [shift[0] + event.clientX - second.x, shift[1] + event.clientY - second.y]; second.x = event.clientX; second.y = event.clientY; return paint(); } if (hold?.id !== event.pointerId || hold.pan) return;
            if (!hold.far && Math.hypot(event.clientX - hold.sx, event.clientY - hold.sy) < 5) return; hold.far = true; const [x, y] = view.place(event.clientX, event.clientY); if (block()) settle(block(), x + hold.dx, y + hold.dy); else if (circle()) steer(circle(), x + hold.dx, y + hold.dy); paint();
        });
        const release = event => { if (second?.id === event.pointerId) second = null; if (hold?.id !== event.pointerId) return; const {pan} = hold; hold = null; if (!model) return; if (event.type === 'pointercancel' && !pan) { model = JSON.parse(past[at]); picked = null; paint(); } else if (!pan) changed(); };
        for (const kind of ['pointerup', 'pointercancel']) canvas.addEventListener(kind, release); canvas.addEventListener('contextmenu', event => event.preventDefault());
        pane.addEventListener('wheel', event => { if (zoom === 1) return; event.preventDefault(); shift = [shift[0] - event.deltaX, shift[1] - event.deltaY]; paint(); }, {passive: false});

        // ---- What can be done with the picked block
        const spoken = () => { const one = block(); return one ? text('edit.at', text('block.' + one.kind), one.x, one.y) : picked ? text(picked === 'at' ? 'edit.one' : 'edit.two') : ''; };
        const need = work => () => { const one = block(); if (!one) return note(text('edit.pick')); work(one); };
        const size = (side, by) => need(one => { const other = side === 'w' ? 'h' : 'w', least = .25, most = C.biggest(one.kind), now = one[side], next = limit(now + by * (now + by * .25 > 2 ? .5 : .25), least, most); if (next === now) return note(text(by > 0 ? 'edit.biggest' : 'edit.smallest')); const lower = one.y + one.h / 2; one[side] = next; if (C.SQUARE.has(one.kind)) one[other] = next; settle(one, one.x, one.turn ? one.y : lower - one.h / 2); changed(); });
        const DO = {
            wider: size('w', 1), narrower: size('w', -1), taller: size('h', 1), lower: size('h', -1),
            rotate: need(one => { one.turn = (one.turn + 1) % 8; settle(one, one.x, one.y); changed(); say(text('edit.turned', one.turn * 22.5)); }),
            copy: need(one => { if (model.blocks.length >= C.MOST) return note(text('edit.most', C.MOST)); const next = {...one}, tall = Math.max(...C.corners(one).map(([, y]) => y)) - Math.min(...C.corners(one).map(([, y]) => y)); // On top of the pile, or beside it when the stage ends.
                do settle(next, next.x, next.y - Math.ceil(tall * 4) / 4); while (next.y - tall / 2 > 0 && model.blocks.some(other => C.overlap(other, next))); if (model.blocks.some(other => C.overlap(other, next))) { Object.assign(next, {y: one.y}); do { const before = next.x; settle(next, next.x + 1, next.y); if (next.x === before) return note(text('edit.noRoom')); } while (model.blocks.some(other => C.overlap(other, next))); }
                model.blocks.push(next); picked = model.blocks.length - 1; changed(); follow(); say(spoken()); }),
            special: need(one => { const what = C.FIXED.has(one.kind) ? 'spin' : 'held'; one[what] = !one[what]; changed(); }),
            remove: need(() => { model.blocks.splice(picked, 1); picked = null; changed(); say(text('edit.removed')); }),
            undo: () => step(-1), redo: () => step(1), zoom() { zoom = zoom === 1 ? 2.5 : 1; frame(); const one = block(), [x, y] = one ? [one.x, one.y] : circle() ?? [WIDE / 2, HIGH / 2]; if (zoom > 1) look(x, y); paint(); },
            goal() { fields(); show('settings'); }, try: () => { if (sound()) play(C.write(model)); }, share() { if (!sound()) return; find('level-link').value = link(C.write(model)); show('share'); }, back() { shut(); leave(); },
        };
        /** Whether the level can be played. Otherwise it says why and marks the place. */
        function sound() { const [first] = C.faults(model); if (!first) return true; note(text('edit.fault.' + first[0])); if (first[1].length) { picked = first[1][0]; follow(); } return false; }
        for (const button of place.querySelectorAll('[data-do]')) button.addEventListener('click', () => { DO[button.dataset.do](); if (!model) return; if (QUIET.matches && button.matches(':not(:focus-visible)') && !document.querySelector('dialog[open]')) canvas.focus({preventScroll: true}); });

        const palette = C.KINDS.map(kind => { const one = document.createElement('button'), name = document.createElement('span'); one.type = 'button'; one.className = 'shot piece'; one.setAttribute('role', 'radio'); name.dataset.t = 'block.' + kind; one.append(blockPicture(kind), name); one.addEventListener('click', () => choose(kind)); find('palette').append(one); return one; });
        function choose(kind) { chosen = kind; if (!find('palette').contains(document.activeElement) && QUIET.matches) canvas.focus({preventScroll: true}); say(text('edit.kind.' + kind)); paint(); }
        find('palette').addEventListener('keydown', event => { const by = {ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1}[event.key], from = palette.indexOf(document.activeElement); if (!by || from < 0) return; event.preventDefault(); event.stopPropagation(); const next = (from + by + palette.length) % palette.length; choose(C.KINDS[next]); palette[next].focus(); });

        document.addEventListener('keydown', event => {
            if (!model || document.querySelector('dialog[open]')) return; const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
            if (event.ctrlKey || event.metaKey) { if (key === 'z') { event.preventDefault(); step(event.shiftKey ? 1 : -1); } else if (key === 'y') { event.preventDefault(); step(1); } return; } if (event.altKey) return;
            if (key === 'Escape') { event.preventDefault(); if (hold) { model = JSON.parse(past[at]); picked = hold.was; hold = null; paint(); } else if (picked !== null) { picked = null; paint(); } else DO.back(); return; }
            if (key >= '1' && key <= '9') return choose(C.KINDS[key - 1]); if (document.activeElement !== canvas) return; const move = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]}[key], most = model.blocks.length + 2;
            if (move) { event.preventDefault(); if (picked === null) return note(text('edit.pick')); const by = event.shiftKey ? 1 : .25, one = block(); if (one) settle(one, one.x + move[0] * by, one.y + move[1] * by); else steer(circle(), circle()[0] + move[0] * by, circle()[1] + move[1] * by); changed(); follow(); say(spoken()); }
            else if (key === ',' || key === '.') { const all = [...model.blocks.keys(), 'at', 'two'], from = all.indexOf(picked); picked = all[from < 0 ? key === '.' ? 0 : most - 1 : (from + (key === '.' ? 1 : -1) + most) % most]; follow(); say(spoken()); }
            else if (key === 'Enter') { event.preventDefault(); const from = block(); if (create(from ? from.x : WIDE / 2, from ? from.y - from.h / 2 - SIZE[chosen][1] / 2 : HIGH / 2)) { changed(); follow(); say(spoken()); } }
            else if (key === 'Delete' || key === 'Backspace') { event.preventDefault(); DO.remove(); } else if (key === 't') DO.rotate(); else if (key === 'c') DO.copy();
        });

        // ---- The windows: name, goal and challenge; the link
        function show(which) { find(which).append(find('says')); find(which).showModal(); (which === 'share' ? find('copy-level') : find('level-name')).focus(); if (which === 'settings' && !QUIET.matches) find('settings-title').focus(); }
        for (const which of ['settings', 'share']) find(which).addEventListener('close', () => { sure = 0; if (!model) return; place.append(find('says')); canvas.focus({preventScroll: true}); paint(); });
        const NUMBER = {shots: [1, 20, 1, 3], points: [10, 1200, 10, 100], seconds: [5, 300, 5, 30]};
        function fields() {
            const what = model.star?.[0] ?? '', number = NUMBER[what]; if (document.activeElement !== find('level-name')) find('level-name').value = model.name; find('level-goal').textContent = String(model.goal); find('level-possible').textContent = text('edit.possible', C.possible(model)); find('level-star').value = what; find('star-number').hidden = !number; find('star-ball-field').hidden = what !== 'only'; if (number) find('star-value').textContent = String(model.star[1]); if (what === 'only') find('star-ball').value = model.star[1]; find('delete-level').textContent = text(sure ? 'edit.sure' : 'edit.delete');
        }
        const press = (name, work) => find(name).addEventListener('click', () => { work(); if (model) { changed(); fields(); } }), reach = by => { const next = limit(model.goal + by, 10, C.GOAL); if (next === model.goal) note(text(by > 0 ? 'edit.biggest' : 'edit.smallest')); model.goal = next; };
        press('goal-less', () => reach(-10)); press('goal-more', () => reach(10)); const star = by => { const [from, to, one] = NUMBER[model.star[0]], next = limit(model.star[1] + by * one, from, to); if (next === model.star[1]) note(text(by > 0 ? 'edit.biggest' : 'edit.smallest')); model.star[1] = next; }; press('star-less', () => star(-1)); press('star-more', () => star(1));
        find('level-name').addEventListener('input', () => { model.name = C.clean(find('level-name').value); own.set(id, C.write(model)); }); find('level-name').addEventListener('change', () => changed());
        find('level-star').addEventListener('change', event => { const what = event.target.value; model.star = !what ? null : [what, NUMBER[what]?.[3] ?? (what === 'only' ? 'small' : true)]; changed(); fields(); }); find('star-ball').addEventListener('change', event => { model.star = ['only', event.target.value]; changed(); });
        find('delete-level').addEventListener('click', () => { if (!sure) { sure = 1; fields(); say(text('edit.sure')); return; } own.drop(id); model = null; find('settings').close(); shut(); leave(); note(text('edit.deleted')); }); find('settings-form').addEventListener('submit', event => { event.preventDefault(); find('settings').close(); }); find('share-close').addEventListener('click', () => find('share').close());
        find('copy-level').addEventListener('click', () => copy(find('level-link'), model.name || text('edit.unnamed')));

        // ---- The picture, only when something changed
        function draw() {
            if (!model || place.hidden || !fresh && canvas.clientWidth === Math.round(pane.clientWidth * zoom) && canvas.clientHeight === Math.round(pane.clientHeight * zoom)) return; fresh = false; frame();
            const level = C.level(model); game = root.BRICKS.makeGame(level); marked = new Set(C.faults(model).flatMap(([, which]) => which)); view.draw({game, part: 1, circles: [level.at, level.two], mine: -1, aims: [], names: [text('player', 1), text('player', 2)], now: 0});
            view.over((pen, S) => {
                pen.lineJoin = 'round'; const line = (one, colour, wide) => { pen.beginPath(); for (const [x, y] of C.corners(one)) pen.lineTo(x * S, y * S); pen.closePath(); pen.lineWidth = wide * S; pen.strokeStyle = colour; pen.stroke(); }; pen.strokeStyle = 'rgba(20,60,95,.13)'; pen.lineWidth = 1; pen.beginPath(); for (let x = 0; x <= WIDE; x++) { pen.moveTo(x * S, 0); pen.lineTo(x * S, HIGH * S); } for (let y = 0; y <= HIGH; y++) { pen.moveTo(0, y * S); pen.lineTo(WIDE * S, y * S); } pen.stroke();
                model.blocks.forEach(one => { if (one.held || one.spin) { pen.fillStyle = '#fff'; pen.beginPath(); pen.arc(one.x * S, one.y * S, .11 * S, 0, 7); pen.fill(); } }); for (const i of marked) line(model.blocks[i], '#ff2d1c', .14); const one = block(); if (one) { line(one, '#0c1824', .2); line(one, '#ffcf5c', .11); } const round = circle(); if (round) { pen.beginPath(); pen.arc(round[0] * S, round[1] * S, C.RADIUS * S, 0, 7); pen.lineWidth = .2 * S; pen.strokeStyle = '#ffcf5c'; pen.stroke(); }
            });
            const show = (name, words) => { if (find(name).textContent !== words) find(name).textContent = words; }; show('edit-name', model.name || text('edit.unnamed')); show('edit-goal', `${text('edit.goalShort')} ${model.goal}`); show('edit-w', one2(one => one.w)); show('edit-h', one2(one => one.h)); const now = block(), fixed = now && C.FIXED.has(now.kind); show('edit-special', text(fixed ? 'edit.spin' : 'edit.held')); find('edit-special').setAttribute('aria-pressed', !!(now && (fixed ? now.spin : now.held)));
            for (const button of find('edit-panel').querySelectorAll('button')) if (now) button.removeAttribute('aria-disabled'); else button.setAttribute('aria-disabled', 'true'); for (const [name, by] of [['undo', -1], ['redo', 1]]) { const button = place.querySelector(`[data-do=${name}]`); if (at + by in past) button.removeAttribute('aria-disabled'); else button.setAttribute('aria-disabled', 'true'); } place.querySelector('[data-do=zoom]').setAttribute('aria-pressed', zoom > 1);
            palette.forEach((button, i) => { const on = C.KINDS[i] === chosen; button.setAttribute('aria-checked', on); button.tabIndex = on ? 0 : -1; });
        }
        const one2 = value => { const one = block(); return one ? String(value(one)) : '\u2013'; };
        new ResizeObserver(paint).observe(pane);
        return {open, shut, draw, paint, example, get on() { return !!model; }, get id() { return id; }, get model() { return model; }, get picked() { return picked; }, view, canvas};
    };
})(globalThis);

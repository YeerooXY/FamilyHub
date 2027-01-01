// The page of the block game: the line to the room, the game in step with everybody, pulling and shooting, and the two windows.
(root => {
    const CUSTOM = root.CUSTOM, {makeGame, circles, reachFor, aim, BALLS, PULL} = root.BRICKS, LEVELS = root.LEVELS, {PACE} = root.ROOM, {text, keep, challenge} = root.TEXTS, find = id => document.getElementById(id), KINDS = Object.keys(BALLS), CODE = /([A-HJ-NP-Z2-9]{6})$/i;
    const canvas = find('stage'), view = root.drawBricks(canvas), sounds = root.makeSounds(keep), show = (id, words) => { const one = find(id); if (one.textContent !== words) one.textContent = words; }, say = words => { find('status').textContent = ''; find('status').textContent = words; };
    let line = null, solo = true, code = '', busy = false, room = null, me = 0, run = null, game = null, tickAt = 0, known = 0, offset = 0, trips = [], pinged = 0, chosen = 'medium', pulling = null, aims = [null, null], shownAim = 0, wipe = 1, noted = 0, silent = 0, part = 0, unlockedBefore = 0;

    // ---- Stars are kept on this device.
    let kept; try { kept = JSON.parse(keep('bricks') ?? '{}'); } catch { kept = {}; } const progress = {open: Array.isArray(kept.open) ? kept.open : [], star: Array.isArray(kept.star) ? kept.star : []}, stars = () => progress.star.filter(Boolean).length, built = () => (run ?? room)?.level === -1, free = kind => built() || stars() >= BALLS[kind].stars; // In built levels every ball is open.
    const own = root.ownLevels(), read = {}; let editor = null, shared = null;
    const levelOf = one => one?.level === -1 ? read.of === one.custom ? read.level : (read.of = one.custom, read.level = CUSTOM.level(CUSTOM.read(one.custom))) : LEVELS[one?.level ?? 0];
    const seat = () => solo ? 0 : room?.seats.indexOf(me) ?? -1, person = n => room?.people.find(one => one.n === n), nameOf = who => person(room?.seats[who])?.name || text('player', who + 1), code2 = () => location.hash.startsWith('#level=') ? '' : CODE.exec(location.hash)?.[1].toUpperCase() ?? '', level = () => levelOf(run ?? room), busyElsewhere = () => !!editor?.on || !!document.querySelector('dialog[open]');
    const send = (t, more) => line?.send({t, ...more});

    // ---- The line
    const key = keep('key') || (() => { const one = [...crypto.getRandomValues(new Uint8Array(18))].map(value => value.toString(36)).join(''); keep('key', one); return one; })();
    function connect(to, make) {
        line?.close(); room = run = game = null; solo = !to; code = to; busy = !!to; trips = []; known = 0; aims = [null, null];
        const tell = {open: () => send('hi', {v: root.ROOM.VERSION, key: solo ? 'solo-player' : key, name: solo ? '' : find('name').value, make: solo || make, level: 0}), hear, broken: () => { if (room) find('trouble').hidden = false; }};
        line = solo ? root.pageLine(tell) : root.webLine(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${location.pathname.replace(/[^/]*$/, '')}room/${to}`, tell); refresh();
    }
    const HEAR = {
        you({n, ms}) { me = n; offset = ms - performance.now(); trips = []; busy = false; find('trouble').hidden = true; if (!solo) history.replaceState(null, '', '#' + code); else if (shared) { startOwn(shared); shared = null; } },
        room(message) {
            const old = room; room = message; if (old) { for (const one of room.people) if (one.n !== me && one.on && !old.people.find(other => other.n === one.n)?.on) { note(text('with', one.name)); sounds.play('star'); } for (const one of old.people) if (one.n !== me && one.on && !room.people.find(other => other.n === one.n)?.on) note(text('went', one.name)); }
            if (room.phase === 'lobby') { run = game = null; if (!find('home').open) open('home'); } if (room.phase === 'done' && old?.phase !== 'done') setTimeout(finished, 500); if (room.phase === 'play' && seat() < 0 && old?.phase !== 'play') note(text('watching')); refresh();
        },
        run(message) {
            run = message; known = message.ahead + Math.floor((message.ms - message.base) * PACE); tickAt = 0; pulling = null; aims = [null, null]; view.clear(); wipe = 0; unlockedBefore = stars();
            game = makeGame(levelOf(run), {players: run.players, mode: run.mode, tell: (what, more) => { if (editor.on && what !== 'done') return; if (message.log.length && tickAt < due() - 90) return; more ??= {}; view.tell(what, more, performance.now() / 1000); sounds.heard(what, more); if (what === 'done') { send('won', {run: run.run, result: more}); } }});
            if (!free(chosen)) chosen = 'medium'; if (room?.phase !== 'done' && !(message.quiet && find('home').open)) close(); refresh(); // A changed mode leaves the window open.
        },
        e({run: which, e}) { if (run?.run === which) run.log.push(e); }, t({ms}) { heard(ms); },
        q({c, ms}) { silent = 0; const trip = performance.now() - c; trips.push({trip, offset: ms + trip / 2 - performance.now()}); if (trips.length > 10) trips.shift(); const best = trips.reduce((a, b) => b.trip < a.trip ? b : a).offset; offset += Math.abs(best - offset) > 200 ? best - offset : (best - offset) * .3; },
        aim({seat, at}) { if (seat >= 0) aims[seat] = at; },
        off({why}) { line?.close(); line = null; busy = false; history.replaceState(null, '', location.pathname); connect('', true); find('wrong').textContent = text('off.' + (why in {none: 1, full: 1, twice: 1, old: 1} ? why : 'wrong')); find('wrong').hidden = false; open('home'); },
    };
    function hear(message) { if (Object.hasOwn(HEAR, message.t)) HEAR[message.t](message); }
    const heard = ms => { if (run) known = Math.max(known, Math.floor((ms - run.base) * PACE) + run.ahead); }, due = () => run ? Math.floor((performance.now() + offset - run.base) * PACE) : 0;

    // ---- The game in step with everybody: only ticks that no new shot can belong to are played.
    function play() {
        if (!run || !game) return; if (solo) line.room?.pulse(); const wanted = (performance.now() + offset - run.base) * PACE, to = Math.min(Math.floor(wanted), known), began = performance.now(); let next = play.of === run ? play.next : 0; play.of = run;
        while (tickAt < to && !game.done) { for (const one of game.world.bodies) { one.ox = one.x; one.oy = one.y; one.oc = one.c; one.os = one.s; } const now = []; while (next < run.log.length && run.log[next][0] <= tickAt) now.push(run.log[next++].slice(1)); game.tick(now); tickAt++; if (performance.now() - began > 11) break; }
        play.next = next; part = game.done || known < wanted ? 1 : Math.max(0, Math.min(1, wanted - tickAt));
    }

    // ---- Pulling: press in your circle, pull back, let go
    const inside = (x, y) => { const at = game && circles(level(), run.players)[seat()]; return at && (x - at[0]) ** 2 + (y - at[1]) ** 2 <= (at[2] + .35) ** 2 ? at : null; }, ready = () => game && !game.done && room?.phase === 'play' && !busyElsewhere();
    const mine = () => game?.world.bodies.findLast(one => one.ball === 'remote' && one.by === seat() && !one.gone), burst = () => { if (mine()) send('burst', {run: run.run}); };
    canvas.addEventListener('pointerdown', event => {
        if (!ready() || event.button) { pulling = null; return; } if (pulling && !pulling.keys) { pulling = null; return; } // A second finger takes the shot back.
        const [x, y] = view.place(event.clientX, event.clientY); canvas.focus({preventScroll: true}); if (!inside(x, y)) { burst(); return; } event.preventDefault(); canvas.setPointerCapture(event.pointerId); pulling = {x, y, px: x, py: y, id: event.pointerId};
    });
    canvas.addEventListener('pointermove', event => { if (pulling?.id !== event.pointerId) return; [pulling.px, pulling.py] = view.place(event.clientX, event.clientY); });
    canvas.addEventListener('pointerup', event => { if (pulling?.id === event.pointerId) { [pulling.px, pulling.py] = view.place(event.clientX, event.clientY); shoot(); } }); for (const kind of ['pointercancel', 'contextmenu']) canvas.addEventListener(kind, event => { pulling = null; if (kind === 'contextmenu') event.preventDefault(); });
    const round = value => Math.round(value * 1000) / 1000;
    function shoot() { const one = pulling; pulling = null; if (!one || !ready() || !free(chosen)) return; const [vx, vy, power] = aim(one.x, one.y, one.px, one.py); if (power < .06) return; send('shot', {run: run.run, k: chosen, x: round(one.x), y: round(one.y), vx, vy}); if (one.keys) memory = {angle: one.angle, power: one.power}; }
    let memory = null;
    function choose(kind) { if (!free(kind)) { note(text('needs', BALLS[kind].stars)); return; } chosen = kind; refresh(); say(text('cost', text('ball.' + kind), BALLS[kind].cost)); }
    document.addEventListener('keydown', event => {
        if (event.ctrlKey || event.metaKey || event.altKey || busyElsewhere()) return; const {key: pressed} = event, number = +pressed;
        if (number >= 1 && number <= 8) return choose(KINDS[number - 1]); if (pressed === 'r' || pressed === 'R') return restart(); if (pressed === 'e' || pressed === 'E') return burst(); if (pressed === 'Escape') { if (pulling) pulling = null; else toLevels(); event.preventDefault(); return; }
        if (document.activeElement !== canvas || !ready() || seat() < 0) return; const at = circles(level(), run.players)[seat()];
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(pressed)) {
            event.preventDefault(); if (!pulling) { const right = at[0] < 16; pulling = {keys: true, x: at[0], y: at[1], angle: memory?.angle ?? (right ? -.2 : Math.PI + .2), power: memory?.power ?? .9}; if (pressed === ' ') { set(); if (event.repeat) return; } }
            const left = Math.cos(pulling.angle) < 0; if (pressed === 'ArrowUp') pulling.angle += left ? .03 : -.03; if (pressed === 'ArrowDown') pulling.angle += left ? -.03 : .03; if (pressed === 'ArrowRight') pulling.power = Math.min(1, pulling.power + .04); if (pressed === 'ArrowLeft') pulling.power = Math.max(.1, pulling.power - .04); set(); if (pressed === ' ' && !event.repeat) shoot();
        }
        function set() { pulling.px = pulling.x - Math.cos(pulling.angle) * pulling.power * PULL; pulling.py = pulling.y - Math.sin(pulling.angle) * pulling.power * PULL; }
    });

    // ---- The windows
    function open(id) { if (editor?.on) { editor.shut(); find('play').hidden = false; } for (const one of document.querySelectorAll('dialog[open]')) if (one.id !== id) one.close(); if (!find(id).open) { find(id).append(find('says')); find(id).showModal(); find(id).querySelector('.sheet').scrollTop = 0; } pulling = null; refresh(); const first = id === 'done' ? find('next').hidden ? find('again') : find('next') : find('levels').querySelector('[aria-current=true]') ?? find('levels').firstChild; (first ?? find('home-title')).focus({preventScroll: true}); }
    function close() { if (editor.on) return; for (const one of document.querySelectorAll('dialog[open]')) one.close(); find('play').append(find('says')); canvas.focus({preventScroll: true}); }
    const start = at => { send('go', {level: at}); }, startOwn = custom => send('go', {level: -1, custom}), restart = () => { if (seat() >= 0 && run) send('go'); }, toLevels = () => open('home');
    for (const id of ['home', 'done']) find(id).addEventListener('cancel', event => { event.preventDefault(); if (id === 'home' && game && !game.done) close(); });
    function note(words) { const one = find('note'); one.textContent = words; one.classList.add('on'); clearTimeout(noted); noted = setTimeout(() => one.classList.remove('on'), 3200); }

    function finished() {
        if (room?.phase !== 'done' || !run || editor.on) return; const {result} = room, {points, winner} = result, star = result.star && winner === null, first = stars(), custom = built(), aimed = !!level().star; if (!custom) { progress.open[run.level] = 1; if (star) progress.star[run.level] = 1; keep('bricks', JSON.stringify(progress)); }
        const duel = winner !== null, end = run.level === LEVELS.length - 1, last = end || custom, prize = custom ? null : KINDS.find(kind => BALLS[kind].stars > Math.min(first, unlockedBefore) && BALLS[kind].stars <= stars());
        show('done-title', duel ? winner < 0 ? text('draw') : winner === seat() ? text('youWin') : text('wins', nameOf(winner)) : end ? text('total') : text('done')); const big = find('done-star'); big.classList.remove('on'); void big.offsetWidth; big.classList.toggle('on', star || duel && winner === seat()); if (star) setTimeout(() => sounds.play('star'), 900);
        big.hidden = !duel && !aimed; show('done-challenge', duel || !aimed ? '' : `${text(star ? 'starDone' : 'starOpen')}: ${challenge(level().star)}`); find('done-challenge').hidden = duel || !aimed; show('done-shots', String(result.shots)); show('done-time', text('seconds', result.seconds));
        find('prize').hidden = !prize; if (prize) { find('prize-ball').replaceChildren(root.ballPicture(prize)); show('prize-text', text('ball.' + prize)); } find('next').hidden = last; for (const id of ['next', 'again', 'to-levels']) find(id).toggleAttribute('hidden', id === 'next' && last || seat() < 0);
        const place = find('done-points'); place.replaceChildren(); const from = performance.now(), rows = (duel ? points : [result.total]).map((value, i) => { const row = document.createElement('div'); if (duel) { row.className = i ? 'two' : 'one'; const name = document.createElement('span'), sum = document.createElement('b'); name.textContent = nameOf(i); row.append(name, sum); place.append(row); return [sum, value]; } const sum = document.createElement('span'); place.append(sum); return [sum, value]; });
        const count = () => { const part = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : Math.min(1, (performance.now() - from) / 900); for (const [one, value] of rows) one.textContent = String(Math.round(value * part * (2 - part))); if (part < 1) requestAnimationFrame(count); }; count(); open('done');
    }

    // ---- Everything that shows words or numbers
    const rack = KINDS.map((kind, i) => { const one = document.createElement('button'); one.type = 'button'; one.className = 'shot'; one.setAttribute('role', 'radio'); one.setAttribute('aria-keyshortcuts', i + 1); one.append(root.ballPicture(kind), document.createElement('span')); one.addEventListener('click', () => { choose(kind); if (free(kind) && matchMedia('(hover:hover)').matches) canvas.focus({preventScroll: true}); }); find('rack').append(one); return one; });
    find('rack').addEventListener('keydown', event => { const step = {ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1}[event.key], at = rack.indexOf(document.activeElement); if (!step || at < 0) return; event.preventDefault(); let next = at; do next = (next + step + rack.length) % rack.length; while (!free(KINDS[next])); choose(KINDS[next]); rack[next].focus(); });
    const tiles = LEVELS.map((one, i) => { const tile = document.createElement('button'), row = document.createElement('span'), star = document.createElement('i'); tile.type = 'button'; tile.className = 'tile'; star.className = 'star'; row.append(String(i + 1), star); tile.append(root.levelPicture(one), row); tile.addEventListener('click', () => { if (seat() >= 0) start(i); else note(text('watching')); }); find('levels').append(tile); return tile; });
    const meters = [0, 1].map(() => { const row = document.createElement('div'); row.append(document.createElement('span'), document.createElement('b'), document.createElement('i')); find('meter').append(row); return row; });
    function refresh() {
        const at = run?.level ?? room?.level ?? 0, duel = !!game?.duel; const {star, name} = level(), mineNow = built() && own.find((run ?? room).custom); show('level', built() ? name || text('edit.unnamed') : text('level', at + 1)); show('challenge-text', duel ? text('duel') : star ? challenge(star) : ''); find('star').hidden = duel || !star; find('star').classList.toggle('on', !!progress.star[at]);
        for (const id of ['own', 'own-done']) { find(id).hidden = !built() || seat() < 0; show(id, text(mineNow ? 'edit.edit' : 'edit.keep')); } mineTiles();
        rack.forEach((one, i) => { const kind = KINDS[i], open = free(kind), {cost, stars: needs} = BALLS[kind]; one.setAttribute('aria-checked', kind === chosen); one.tabIndex = kind === chosen ? 0 : -1; if (open) one.removeAttribute('aria-disabled'); else one.setAttribute('aria-disabled', 'true'); one.setAttribute('aria-label', open ? text('cost', text('ball.' + kind), cost) : text('locked', text('ball.' + kind), needs)); one.title = open ? text('ball.' + kind) : text('needs', needs); const words = one.lastChild; words.replaceChildren(); if (!open) { const star = document.createElement('i'); star.className = 'star'; words.append(star); } words.append(String(open ? cost : needs)); });
        tiles.forEach((one, i) => { one.classList.toggle('open', !!progress.open[i]); one.querySelector('.star').classList.toggle('on', !!progress.star[i]); one.setAttribute('aria-label', text('levelLong', i + 1, progress.star[i], progress.open[i])); if (i === at && run) one.setAttribute('aria-current', 'true'); else one.removeAttribute('aria-current'); });
        const inRoom = !solo && !!room, link = code2(); find('friend').hidden = inRoom; find('room').hidden = !inRoom; find('leave').hidden = !inRoom; find('other').hidden = inRoom; find('back').hidden = !game || game.done; find('about').hidden = inRoom; show('together', text(busy ? 'connecting' : link && !inRoom ? 'join' : 'together')); find('together').setAttribute('aria-disabled', busy);
        if (inRoom) { const others = room.people.filter(one => one.n !== me && one.on); show('who', others.length ? others.map(one => text('with', one.name)).join(' ') : text('waiting')); find('link').value = `${location.origin}${location.pathname}#${code}`; for (const one of document.querySelectorAll('input[name=mode]')) one.checked = one.value === room.mode; show('mode-says', text(room.mode === 'duel' ? 'duelSays' : 'teamSays')); }
        show('sound', text('sound', sounds.on.sound)); show('music', text('music', sounds.on.music)); numbers();
    }
    function numbers() {
        const duel = !!game?.duel, goal = game?.goal ?? reachFor(level(), 'team'), rows = duel ? game.points : [game?.total ?? 0]; meters.forEach((row, i) => { row.hidden = i >= rows.length; if (row.hidden) return; const words = duel ? nameOf(i) : text('points'), value = text('of', rows[i], goal), fill = Math.max(0, Math.min(1, rows[i] / goal)); if (row.children[0].textContent !== words) row.children[0].textContent = words; if (row.children[1].textContent !== value) row.children[1].textContent = value; row.children[2].style.setProperty('--part', fill); row.children[2].style.setProperty('--who', duel ? root.PLAYER[i] : 'var(--green)'); });
        const button = find('burst'), on = !!mine() && seat() >= 0; if (button.hidden === on) { if (!on && document.activeElement === button) canvas.focus({preventScroll: true}); button.hidden = !on; }
    }

    // ---- Buttons
    const press = (id, work) => find(id).addEventListener('click', work); press('restart', () => { restart(); canvas.focus({preventScroll: true}); }); press('menu', toLevels); press('burst', burst); press('back', close); press('next', () => start(run.level + 1)); press('again', restart); press('to-levels', toLevels);
    press('sound', () => { sounds.change('sound'); refresh(); }); press('music', () => { sounds.change('music'); refresh(); }); press('language', () => { root.TEXTS.change(); refresh(); });
    async function copy(from, title) { try { if (matchMedia('(pointer:coarse)').matches && navigator.share) return await navigator.share({title, url: from.value}); await navigator.clipboard.writeText(from.value); note(text('copied')); } catch (error) { if (error?.name === 'AbortError') return; from.focus(); from.select(); if (document.execCommand('copy')) note(text('copied')); } }
    press('copy', () => copy(find('link'), text('title')));
    press('leave', () => { send('bye'); history.replaceState(null, '', location.pathname); connect('', true); find('home-title').focus(); }); find('link').addEventListener('focus', () => find('link').select());
    for (const one of document.querySelectorAll('input[name=mode]')) one.addEventListener('change', () => send('mode', {mode: one.value}));
    find('friend').addEventListener('submit', event => { event.preventDefault(); if (busy) return; const name = root.ROOM.clean(find('name').value); if (!name) return find('name').focus(); keep('name', name); find('wrong').hidden = true; const link = code2(), letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', made = [...crypto.getRandomValues(new Uint8Array(6))].map(value => letters[value % letters.length]).join(''); connect(link || made, !link); }); find('name').value = keep('name') ?? '';
    root.addEventListener('hashchange', () => { if (location.hash.startsWith('#level=')) { if (!takeLevel()) return open('home'); if (!solo) send('bye'); find('wrong').hidden = true; return connect('', true); } if (code2() && code2() !== code) { if (!solo) { send('bye'); connect('', true); } open('home'); } });

    // ---- The picture
    let before = performance.now();
    function frame(now) {
        requestAnimationFrame(frame); editor.draw(); const seconds = Math.min(.1, (now - before) / 1000); before = now; play(); wipe = Math.min(1, wipe + seconds / .55);
        if (!solo && line && now - pinged > (trips.length < 5 ? 150 : 2000)) { pinged = now; send('p', {c: performance.now()}); if (++silent > 3) { silent = 0; line.again(); } }
        if (game) { const who = seat(), own = pulling && [pulling.x, pulling.y, pulling.px, pulling.py, chosen]; if (!solo && who >= 0 && now - shownAim > 70 && (own || shownAim.had)) { send('aim', {at: own ? [...own.slice(0, 4).map(round), chosen] : null}); shownAim = Object.assign(new Number(now), {had: !!own}); } const all = aims.map((one, i) => i === who ? own : one); view.draw({game, part, circles: circles(level(), run.players), mine: who, aims: all, names: run.players > 1 ? [nameOf(0), nameOf(1)] : null, now: now / 1000, wipe}); numbers(); }
        else { frame.empty ??= {}; const at = Math.max(0, room?.level ?? 0); const still = frame.empty[at] ??= makeGame(LEVELS[at]); view.draw({game: still, part: 1, circles: circles(LEVELS[at], 1), mine: 0, aims: [], now: now / 1000}); }
    }
    root.GAME = {get game() { return game; }, get run() { return run; }, get room() { return room; }, get tick() { return tickAt; }, get seat() { return seat(); }, get trip() { return trips.length ? Math.min(...trips.map(one => one.trip)) : 0; }, sounds, view, progress, send, own, get editor() { return editor; }, get code() { return code; }};
    // ---- Built levels: the own ones, and those from a link or from somebody in the room
    editor = root.makeEditor({own, note, say, copy, play: custom => { editor.shut(); find('play').hidden = false; close(); if (seat() < 0) return note(text('watching')); startOwn(custom); }, leave() { find('play').hidden = false; open('home'); }, link: custom => `${location.origin}${location.pathname}#level=${custom}`});
    function edit(one) { for (const other of document.querySelectorAll('dialog[open]')) other.close(); pulling = null; find('play').hidden = true; find('editor').append(find('says')); editor.open(one); }
    const room4 = () => { if (own.full()) note(text('edit.full')); return !own.full(); }, ownNow = () => { const {custom} = run ?? room, one = own.find(custom); if (one) return edit(one); if (!room4()) return; own.add(custom); note(text('edit.kept')); refresh(); }; press('own', ownNow); press('own-done', ownNow); press('new-level', () => { if (room4()) edit(own.add(CUSTOM.write(editor.example()))); });
    function mineTiles() {
        const key = own.list.map(one => one.code).join() + text('edit.edit'); if (mineTiles.key !== key) { mineTiles.key = key; find('mine').replaceChildren(...own.list.map(one => {
            const model = CUSTOM.read(one.code), name = model.name || text('edit.unnamed'), box = document.createElement('div'), tile = document.createElement('button'), row = document.createElement('span'), change = document.createElement('button'); box.className = 'own'; tile.type = change.type = 'button'; tile.className = 'tile'; row.textContent = name; tile.append(root.levelPicture(CUSTOM.level(model)), row); tile.setAttribute('aria-label', text('edit.play', name)); change.className = 'tool'; change.textContent = text('edit.edit'); change.setAttribute('aria-label', text('edit.editLong', name));
            tile.addEventListener('click', () => { if (seat() < 0) return note(text('watching')); const [fault] = CUSTOM.faults(model); if (fault) { edit(one); note(text('edit.fault.' + fault[0])); } else startOwn(one.code); }); change.addEventListener('click', () => edit(one)); box.append(tile, change); return box; })); }
    }
    /** A link to a level: #level=... */
    function takeLevel() { const {hash} = location; if (!hash.startsWith('#level=')) return false; const text2 = hash.slice(7), model = CUSTOM.read(text2); history.replaceState(null, '', location.pathname); if (model && !CUSTOM.faults(model).length) { shared = text2; return true; } find('wrong').textContent = text('edit.broken'); find('wrong').hidden = false; return false; }
    root.TEXTS.fill(); takeLevel(); connect('', true); open('home'); requestAnimationFrame(frame); if (!('ontouchstart' in root)) document.documentElement.classList.add('mouse');
})(globalThis);

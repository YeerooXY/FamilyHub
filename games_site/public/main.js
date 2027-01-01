// The page: which window is open, what is pressed, and the picture. The game itself is in device.js, the room in room.js.
(() => {
    const {text, fill, keep} = TEXTS, {U, NAMES, start} = RULES, find = id => document.getElementById(id), canvas = find('room'), draw = drawMap(canvas, covered), online = !globalThis.INSIDE && location.protocol.startsWith('http');
    const WINDOWS = ['welcome', 'lobby', 'menu', 'done'], EMPTY = {size: 3, heroes: [1], people: [{n: 1, name: ''}], host: 1}; // What the bar shows before there is a room.
    let line = null, device = null, solo = false, code = '', busy = false, broken = false, patience = 0; // The room and the way to it
    let shown = null, opened = false, finished = 0, noted = 0; // shown: the open window. opened: the menu, while the game goes on for the others. finished: the game whose result may be shown
    let view = null, whole = false, watched = 0, learnt = null, preview = null, still = 0, last = 0, booms = [], moods = []; // The picture
    const windows = makeWindows(act), {show, LABEL, called, person} = windows, room = () => device?.room, host = () => !!device?.host, hero = () => device?.hero ?? -1, touch = () => document.documentElement.classList.contains('touch');
    const sounds = makeSounds(value => keep('sound', value)), seenBy = () => NAMES[hero() < 0 ? watched % (room()?.size ?? 1) : hero()]; // Whoever only watches hears what the hero on the screen hears.

    const say = words => { find('status').textContent = words; }, note = words => { find('note').textContent = words; find('note').classList.add('on'); clearTimeout(noted); noted = setTimeout(() => find('note').classList.remove('on'), 4000); };
    const session = (key, value) => { try { if (value === undefined) return sessionStorage.getItem(key); sessionStorage.setItem(key, value); } catch { } return value ?? null; };
    const letters = (n, from) => [...crypto.getRandomValues(new Uint8Array(n))].map(one => from[one % from.length]).join('');
    const secret = () => session('person') || session('person', letters(24, 'abcdefghijklmnopqrstuvwxyz012345')); // Of this tab: whoever comes back after a break is the same person.
    const newCode = () => letters(6, 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'), codeIn = words => /([A-HJ-NP-Z2-9]{6})\s*$/i.exec(words)?.[1].toUpperCase() ?? '', plain = () => location.pathname + location.search;

    // ---- Into a room and out of it
    /** which: the code of a room, or nothing to play alone in this page. make: open it. */
    function enter(which, make = false) {
        quit(); solo = !which; code = which; busy = true; find('wrong').hidden = true; let tries = 0;
        const first = solo ? {make: true, size: +(keep('size') ?? 2), day: 0} : make ? {make: true, day: 0} : {};
        device = makeDevice({send: message => line?.send(message), now: () => performance.now(), maps: MAPS, alone: solo, tell: {
            room: changed, let_go: () => controls.release(), sure: spoken, heard: (...all) => sounds.heard(...all, seenBy()), ask: name => note(text('asks', name)), off(why) { quit(); if (['none', 'out'].includes(why)) history.replaceState(null, '', plain()); wrong(text('off.' + why)); },
            game() { booms = []; moods = []; opened = false; sounds.fresh(); }, turned: kind => { sounds.play('reset'); note(kind === ROOM.BACK ? text('wasUndone') : text('wasReset') + (host() ? ' ' + text('canUndo') : '')); },
        }});
        const tell = {
            open: () => device?.hello(keep('name') ?? '', secret(), first), hear(message) { tries = 0; if (broken) { broken = false; find('trouble').hidden = true; } device?.hear(message); },
            broken() { broken = true; find('trouble').hidden = !room(); if (busy && ++tries > 3) { quit(); wrong(text('off.wrong')); } },
        };
        line = solo ? pageLine(tell) : webLine(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/room/${which}`, tell); patience = setTimeout(() => { quit(); wrong(text('off.wrong')); }, 8000); update();
    }
    function quit() { clearTimeout(patience); line?.close(); line = device = view = null; sounds.fresh(); busy = broken = opened = false; session('inside', ''); controls.release(); find('trouble').hidden = true; }
    function leave() { line?.send({t: 'bye'}); quit(); history.replaceState(null, '', plain()); update(); }
    function wrong(words) { update(); find('wrong').textContent = words; find('wrong').hidden = false; }

    /** The room says how things are now. Tells in words what somebody would otherwise miss. */
    function changed(now, old) {
        if (busy) { busy = false; clearTimeout(patience); session('inside', code); history[history.state?.inside || globalThis.INSIDE ? 'replaceState' : 'pushState']({inside: true}, '', code ? '#' + code : plain()); }
        if (old && !solo) {
            const news = ['lobby', 'menu'].includes(shown) ? say : note; // These windows show who is here, so it is only read out.
            for (const one of now.people) if (one.n !== device.me && one.on && !person(old, one.n)?.on) sounds.play('join'), news(text('came', called(one)));
            for (const one of old.people) if (one.n !== device.me && one.on && !person(now, one.n)?.on) sounds.play('leave'), news(text('went', called(one)));
            if (now.host === device.me && old.host !== device.me) note(text('nowHost'));
        }
        if (now.phase === 'lobby') sounds.fresh(); else if (now.phase === 'play' && old && old.phase !== 'play') sounds.play('start');
        if (now.phase === 'play' && hero() < 0 && (old?.phase !== 'play' || old.heroes.includes(device.me))) note(text('watch'));
        if (now.phase === 'play' && hero() >= 0 && old?.heroes[hero()] !== device.me) say(LABEL[NAMES[hero()]]);
        if (now.phase === 'done' && finished !== now.run) setTimeout(() => { finished = now.run; update(); }, old?.phase === 'play' ? 900 : 0);
        update();
    }
    function spoken(events) { const {told, fell} = TEXTS.ALL[TEXTS.language]; for (const {what, who} of events) if (fell[what]) say(fell[what](LABEL[who])); else if (what === 'lost') note(text(host() ? 'gone' : 'goneAsk')); else if (told[what]) say(told[what]); }

    // ---- What was pressed, in a window, on the bar or with a key
    function act(what, value) {
        const now = room(), send = (t, more) => line?.send({t, ...more}); if (!now) return;
        if (what === 'set') { if (solo && value.size) keep('size', value.size); send('set', value); }
        else if (what === 'hero') {
            const who = person(now, now.heroes[value]); toMap(); if (value >= now.size || value === hero()) return;
            if (hero() < 0) { watched = value; update(); } else if (who) note(text('taken', called(who), LABEL[NAMES[value]])); else send('take', {h: value});
        } else if (what === 'next' || what === 'before') {
            const by = what === 'next' ? 1 : now.size - 1; if (hero() < 0) { watched = (watched + by) % now.size; return update(); }
            for (let i = 1, h = hero(); i < now.size; i++) { h = (h + by) % now.size; if (now.heroes[h] === null) return send('take', {h}); }
        } else if (what === 'take') send('take', {h: value});
        else if (what === 'lead' || what === 'out') send(what, {n: value});
        else if (what === 'map') { opened = false; send('map', {day: value}); }
        else if (what === 'whole') { whole = !whole; find('whole').setAttribute('aria-pressed', whole); }
        else if (what === 'reset') { if (shown === 'menu') act('on'); if (host()) send('reset'); else { send('ask'); note(text('asked', called(person(now, now.host)))); } toMap(); }
        else if (what === 'menu') { if (shown === 'menu') act('on'); else if (now.phase !== 'play') return; else if (host()) send('hold'); else { opened = true; update(); } }
        else if (what === 'on') { if (now.stop !== null && host()) send('on'); opened = false; update(); }
        else if (what === 'press') document.activeElement?.closest('dialog button')?.click();
    }
    const toMap = () => { if (!shown) canvas.focus({preventScroll: true}); }, playing = () => room()?.phase === 'play' && room().stop === null && !broken && !shown;
    const controls = makeControls({pads: find('pads'), active: playing, change: bits => { if (playing() || !bits) device?.press(bits); }, command: (...all) => { sounds.button(); act(...all); }});

    // ---- The one window that belongs to this moment
    function update() {
        const now = room(), wanted = !now ? 'welcome' : now.phase === 'lobby' ? 'lobby' : now.phase === 'done' ? finished === now.run ? 'done' : '' : now.stop !== null || opened ? 'menu' : '', me = device?.me;
        windows.bar(now ?? EMPTY, now ? me : 1, solo || !now, hero() < 0 && now ? watched % now.size : -1);
        if (!now) windows.welcome(codeIn(location.hash), busy, online);
        else if (wanted === 'lobby') { windows.lobby(now, me, solo, online); find('link').value = address(); }
        else if (wanted === 'menu') windows.menu(now, me, solo, online); else if (wanted === 'done') windows.done(now, me, MAPS[now.size][now.day].gems.length);
        const map = MAPS[now?.size ?? 3][now?.day ?? 0]; if (preview !== map) { preview = map; still = 0; }
        if (wanted === shown && (!wanted || find(wanted).open)) return;
        for (const id of WINDOWS) if (id !== wanted && find(id).open) find(id).close();
        shown = wanted; (wanted ? find(wanted) : document.querySelector('.game')).append(find('says')); // Below an open window nothing is seen or read out.
        if (!wanted) return canvas.focus({preventScroll: true});
        controls.release(); device?.press(0); find(wanted).showModal(); find(wanted).querySelector('.sheet').scrollTop = 0;
        const first = find({welcome: !online ? 'alone' : keep('name') ? 'together' : touch() ? 'welcome-title' : 'name', lobby: 'go', menu: 'go-on', done: 'next'}[wanted]); // On a phone no keyboard jumps up by itself.
        (first.closest('[hidden]') ? find(wanted + '-title') : first).focus();
    }

    // ---- The picture
    /** On a phone on its side the buttons for the thumbs lie over the picture. */
    function covered() { const [a, b] = [...find('pads').children].map(one => one.getBoundingClientRect()), all = canvas.getBoundingClientRect(); return a.width && a.top < all.bottom ? [a.right - all.left + 8, all.right - b.left + 8] : [0, 0]; }
    function frame(at) {
        requestAnimationFrame(frame); const seconds = Math.min(.1, (at - last) / 1000), clock = at / 1000; last = at; controls.poll();
        if (device && !broken) { view = device.frame(seconds); if (!solo && device?.silent > 4000) line.again(); }
        if (view && room().phase !== 'lobby') {
            const {map, state} = view, team = map.heroes, now = room(), mine = team[view.hero] ?? null, undo = find('undo'), back = host() && now.phase === 'play' && now.stop === null && !!device.match.undo, names = {}; if (learnt !== map) { learnt = map; draw.learn(map); }
            state.balls.forEach((ball, i) => { if (ball.mood === 'gone' && moods[i] && moods[i] !== 'gone') booms.push({x: ball.x / U, y: ball.y / U - .4, at: clock}); moods[i] = ball.mood; }); booms = booms.filter(boom => clock - boom.at < .9);
            if (!solo) now.heroes.forEach((n, h) => { if (n !== null && n !== device.me) names[team[h]] = called(person(now, n)); });
            show('time', windows.clock(state.time)); show('gems', text('of', state.gems.filter(Boolean).length, map.gems.length)); show('falls', String(state.falls));
            if (undo.hidden === back) { if (!back && document.activeElement === undo) canvas.focus({preventScroll: true}); undo.hidden = !back; }
            sounds.watch(view, seenBy()); draw.draw({...view, booms, names, chosen: mine, follow: mine ?? team[watched % team.length], clock, whole});
        } else if (!still || at < still) { // Behind the first windows the map stands still, and after a moment nothing is drawn any more.
            if (!still) { still = at + 2500; preview.scene = start(preview); } if (learnt !== preview) { learnt = preview; draw.learn(preview); }
            draw.draw({state: preview.scene, before: null, part: 1, chosen: null, follow: preview.heroes[0], clock, rest: true});
        }
    }

    // ---- Buttons and fields
    const press = (id, work) => find(id).addEventListener('click', work), send = (t, more) => () => line?.send({t, ...more}), address = () => `${location.origin}${location.pathname}#${code}`;
    const named = () => { const name = ROOM.clean(find('name').value); if (name) keep('name', name); else find('name').focus(); return !!name && !busy; };
    find('name').value = keep('name') ?? '';
    find('enter').addEventListener('submit', event => { event.preventDefault(); if (named()) { const link = codeIn(location.hash); enter(link || newCode(), !link); } });
    find('by-code').addEventListener('submit', event => { event.preventDefault(); if (!named()) return; const which = codeIn(find('code').value); if (which) enter(which); else { wrong(text('noCode')); find('code').focus(); } });
    for (const one of document.querySelectorAll('[data-leave]')) one.addEventListener('click', leave);
    for (const one of document.querySelectorAll('[data-language]')) one.addEventListener('click', () => { TEXTS.change(); windows.keys(); sounding(); find('wrong').hidden = true; update(); });
    const sounding = () => { for (const one of document.querySelectorAll('[data-sound]')) one.textContent = text('sound', sounds.on); };
    for (const one of document.querySelectorAll('[data-sound]')) one.addEventListener('click', () => { sounds.set(!sounds.on); sounding(); });
    for (const one of document.querySelectorAll('[data-invite]')) one.addEventListener('click', () => invite(one));
    async function invite(button) {
        try { if (touch() && navigator.share) return await navigator.share({title: text('title'), url: address()}); await navigator.clipboard.writeText(address()); }
        catch (error) { // Without a secure address the browser offers neither, so the text is marked and copied in the old way.
            if (error?.name === 'AbortError') return;
            const field = Object.assign(document.createElement('textarea'), {className: 'unseen', value: address(), readOnly: true}); button.after(field); field.select(); const done = document.execCommand('copy'); field.remove(); button.focus(); if (!done) return note(address());
        }
        button.textContent = text('copied'); say(text('copied')); setTimeout(() => { button.textContent = text('invite'); }, 2000);
    }
    find('link').addEventListener('focus', () => find('link').select());
    press('alone', () => enter('')); press('go', send('go')); press('go-on', () => act('on')); press('menu-reset', () => act('reset')); press('end', send('end')); press('next', send('go', {next: true})); press('again', send('go')); press('change', send('end'));
    press('whole', () => { act('whole'); toMap(); }); press('reset', () => act('reset')); press('pause', () => act('menu')); press('undo', () => { line?.send({t: 'undo'}); toMap(); });

    // Safari gives a pressed button no focus and takes it from where it was. In a window the button gets it; over the stage it stays on the map.
    document.addEventListener('click', event => { const one = event.target.closest?.('dialog button'); if (one && document.activeElement !== one) one.focus({preventScroll: true}); }, true);
    document.addEventListener('click', event => { if (event.target.closest?.('button')) sounds.button(); }, true); document.addEventListener('change', event => { if (event.target.type === 'radio') sounds.button(); });
    document.querySelector('.bar').addEventListener('mousedown', event => event.preventDefault());

    // Escape, and Back on a phone, go one step up: from the menu to the game, from the result to the lobby, from the lobby to the start.
    const up = {welcome() { }, lobby: () => { if (online) leave(); }, menu: () => act('on'), done: () => { if (host()) line.send({t: 'end'}); }};
    for (const id of WINDOWS) { find(id).addEventListener('cancel', event => { event.preventDefault(); up[id](); }); find(id).addEventListener('close', () => queueMicrotask(update)); }
    addEventListener('popstate', () => { if (!device) return update(); if (room() && room().phase !== 'lobby') { history.pushState({inside: true}, '', code ? '#' + code : plain()); if (!shown) act('menu'); else up[shown](); } else { line?.send({t: 'bye'}); quit(); update(); } });
    addEventListener('hashchange', () => { if (codeIn(location.hash) && codeIn(location.hash) !== code) location.reload(); });

    // Alone, the game waits while you look away. With others it goes on, and your hero stands still.
    const away = () => { if (host() && room().phase === 'play' && room().stop === null && room().people.filter(one => one.on).length === 1) line.send({t: 'hold'}); };
    addEventListener('blur', away); document.addEventListener('visibilitychange', () => { if (document.hidden) away(); }); addEventListener('resize', () => { still = 0; });

    globalThis.GAME = {get device() { return device; }, get line() { return line; }, get code() { return code; }, get shown() { return shown; }, get whole() { return whole; }, get running() { return playing(); }, sounds, act}; // For the tests in the browser.
    fill(); windows.keys(); sounding(); const inside = codeIn(location.hash); if (!online) enter(''); else if (inside && session('inside') === inside && keep('name')) enter(inside); update();
    requestAnimationFrame(at => { last = at; frame(at); });
})();

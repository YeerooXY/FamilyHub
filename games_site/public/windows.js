// What the windows and the bar show. Everything is changed in place, so a button that stays keeps the focus, and one that goes hands it on.
(root => {
    const {text} = root.TEXTS, {SIZES, MANY} = root.ROOM, find = id => document.getElementById(id), LABEL = {ember: 'Ember', tide: 'Tide', quartz: 'Quartz', volt: 'Volt', gale: 'Gale'}, NAMES = root.RULES.NAMES;
    const show = (id, words) => { const place = find(id); if (place.textContent !== words) place.textContent = words; };
    const clock = steps => { const seconds = Math.floor(steps / root.ROOM.PACE / 1000); return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`; };
    const make = (tag, look, more = {}) => Object.assign(document.createElement(tag), {className: look, ...more}), button = (look, more) => make('button', look, {type: 'button', ...more});

    /** Makes the children of a place match a list. next: what gets the focus when the child that has it goes. */
    function keep(place, list, id, create, change, next) {
        const old = new Map([...place.children].map(one => [one.dataset.id, one]));
        list.forEach((item, i) => { const key = String(id(item, i)); let one = old.get(key); if (!one) { one = create(item, i); one.dataset.id = key; } old.delete(key); if (place.children[i] !== one) place.insertBefore(one, place.children[i] ?? null); change(one, item, i); });
        for (const one of old.values()) { if (one.contains(document.activeElement)) next.focus(); one.remove(); }
    }
    /** Hides or shows a part of a window. If the focus was in it, next gets it. */
    function put(id, on, next) { const one = find(id); if (!on && one.contains(document.activeElement)) find(next).focus(); one.hidden = !on; }

    /** act(name, value): what somebody pressed. */
    root.makeWindows = act => {
        const person = (room, n) => room.people.find(one => one.n === n), called = one => one?.name || '?';
        const options = (place, name, list, change) => { for (const [value, words] of list) { const label = make('label', 'choice'), input = Object.assign(document.createElement('input'), {type: 'radio', name, value}), span = document.createElement('span'); label.append(input, span); if (typeof words === 'string') span.dataset.t = words; else span.textContent = words; input.addEventListener('change', () => change(value)); find(place).append(label); } };
        options('sizes', 'size', [['auto', 'auto'], ...Array.from({length: SIZES}, (_, i) => [i + 1, i + 1])], value => act('set', value === 'auto' ? {auto: true} : {size: value}));
        // Every size has its own number of maps, so buttons beyond it are hidden.
        const most = Math.max(...MANY), limit = (place, size, next) => [...find(place).querySelectorAll('.choice, .tool')].forEach((one, i) => { const gone = i >= MANY[size]; if (gone && one.contains(document.activeElement)) next.focus(); one.hidden = gone; });
        options('days', 'day', Array.from({length: most}, (_, day) => [day, day + 1]), value => act('set', {day: value}));
        for (let day = 0; day < most; day++) { const one = button('tool', {textContent: day + 1}); one.dataset.day = day; one.addEventListener('click', () => act('map', day)); find('maps').append(one); }
        const check = (name, value) => { const one = document.querySelector(`input[name=${name}][value="${value}"]`); if (one) one.checked = true; };
        const team = (id, size) => { const place = find(id).querySelector('.team'); if (place.children.length !== size) place.replaceChildren(...NAMES.slice(0, size).map(name => root.heroPicture(name, 64))); }; team('welcome', SIZES);
        const keys = [['move', [['←', '→'], ['A', 'D']]], ['jump', [['space'], ['↑'], ['W']]], ['drop', [['↓'], ['S']]], ['choose', [['1', '…', '5'], ['Q']]]];

        return {
            clock, show, LABEL, called,
            /** The first window. link: the code of the room the address leads to. */
            welcome(link, busy, online) {
                show('welcome-title', link ? text('room', link) : text('title')); show('together', text(busy ? 'connecting' : link ? 'join' : 'together')); find('together').setAttribute('aria-disabled', busy); find('enter').hidden = !online; find('by-code').hidden = !!link || !online;
            },
            /** The room before a game. solo: nobody else can join. */
            lobby(room, me, solo, online) {
                const host = room.host === me, title = find('lobby-title'); find('lobby').querySelector('[data-leave]').hidden = !online; show('lobby-title', solo ? text('alone') : text('room', room.code));
                find('link-line').hidden = solo; find('lobby').querySelector('[data-invite]').hidden = solo; document.querySelector('input[name=size][value=auto]').parentNode.hidden = solo;
                find('cards').style.setProperty('--n', room.size); keep(find('cards'), NAMES.slice(0, room.size), name => name, name => {
                    const one = button('card'); one.dataset.hero = name; one.append(root.heroPicture(name, 58), make('b', '', {textContent: LABEL[name]}), make('i', ''), make('em', '')); one.addEventListener('click', () => act('take', NAMES.indexOf(name))); return one;
                }, (one, name, hero) => {
                    const n = room.heroes[hero], who = person(room, n), [, , can, by] = one.children; one.setAttribute('aria-pressed', n === me); one.classList.toggle('free', !who);
                    if (can.textContent !== text(name)) can.textContent = text(name); const player = who ? called(who) : text('free'), rest = n === me ? text('you', '') : ''; if (by.textContent !== player + rest) by.replaceChildren(player, make('span', '', {textContent: rest})); by.hidden = solo;
                }, title);
                const rest = room.people.filter(one => one.on && !room.heroes.includes(one.n)); find('watching').hidden = !rest.length; show('watching', text('watching', rest.map(called).join(', ')));
                put('options', host, 'lobby-title'); check('size', room.auto ? 'auto' : room.size); limit('days', room.size, title); check('day', room.day); put('go', host, 'lobby-title');
                find('chosen').hidden = host; if (!host) show('chosen', text('chooses', room.size, room.day + 1, called(person(room, room.host))));
            },
            /** During a game. stopped: for everybody, by the host. */
            menu(room, me, solo, online) {
                const host = room.host === me; show('menu-reset', text(host ? 'reset' : 'ask')); find('menu').querySelector('[data-leave]').hidden = !online;
                const stopped = room.stop !== null, title = find('menu-title'); show('menu-title', text(stopped ? 'paused' : 'menu')); show('go-on', text(stopped ? 'goOn' : 'back')); put('go-on', host || !stopped, 'menu-title');
                find('waits').hidden = host || !stopped; if (!host) show('waits', text('waits', called(person(room, room.host)))); put('end', host, 'menu-title'); put('map-line', host, 'menu-title'); limit('maps', room.size, title); for (const one of find('maps').children) { one.setAttribute('aria-label', `${text('map')} ${one.textContent}`); one.setAttribute('aria-pressed', +one.dataset.day === room.day); } find('people').hidden = solo; find('menu').querySelector('[data-invite]').hidden = solo;
                keep(find('people'), solo ? [] : room.people, one => one.n, one => {
                    const row = make('li', ''), lead = button('tool', {textContent: ''}), out = button('tool', {textContent: ''}); row.append(make('span', 'blank'), make('b', ''), make('i', ''), lead, out);
                    lead.addEventListener('click', () => { title.focus(); act('lead', one.n); }); out.addEventListener('click', () => { title.focus(); act('out', one.n); }); return row;
                }, (row, one) => {
                    const [picture, name, state, lead, out] = row.children, hero = NAMES[room.heroes.indexOf(one.n)] ?? '', mine = one.n === me; if (picture.dataset.of !== hero) { picture.dataset.of = hero; picture.replaceChildren(...hero ? [root.heroPicture(hero)] : []); }
                    const words = mine ? text('you', called(one)) : called(one); if (name.textContent !== words) name.textContent = words; const more = !one.on ? text('away') : one.n === room.host ? text('hostMark') : ''; if (state.textContent !== more) state.textContent = more;
                    for (const [of, short, long, on] of [[lead, 'lead', 'leadLong', one.on], [out, 'out', 'outLong', true]]) { of.hidden = !host || mine || !on; of.textContent = text(short); of.setAttribute('aria-label', text(long, called(one))); }
                }, title);
            },
            done(room, me, gems) {
                const host = room.host === me, {time, gems: some, falls, resets} = room.result ?? {time: 0, gems: 0, falls: 0, resets: 0}; team('done', room.size); show('done-text', text('result', clock(time), some, gems, falls, resets));
                put('after', host, 'done-title'); put('after-guest', !host, 'done-title'); find('next-by').hidden = host; if (!host) show('next-by', text('nextBy', called(person(room, room.host))));
            },
            /** The buttons over the stage. With other people in the room a button carries the name of whoever plays that hero. watched: the hero that somebody without one looks at, or -1. */
            bar(room, me, solo, watched) {
                const host = room.host === me;
                keep(find('heroes'), NAMES.slice(0, room.size), name => name, (name, hero) => {
                    const one = button('tool'); one.dataset.hero = name; one.append(root.heroPicture(name), document.createElement('span'), make('kbd', '', {textContent: hero + 1})); one.lastChild.setAttribute('aria-hidden', 'true'); one.addEventListener('click', () => act('hero', hero)); return one;
                }, (one, name, hero) => {
                    const n = room.heroes[hero], who = person(room, n), other = who && n !== me, words = other ? called(who) : LABEL[name]; one.setAttribute('aria-pressed', n === me || hero === watched); if (other && watched < 0) one.setAttribute('aria-disabled', 'true'); else one.removeAttribute('aria-disabled');
                    if (one.children[1].textContent !== words) one.children[1].textContent = words; one.setAttribute('aria-label', other ? text('plays', LABEL[name], called(who)) : LABEL[name]);
                }, find('room'));
                show('reset', text(host ? 'reset' : 'ask')); show('pause-text', text(host ? 'pause' : 'menu')); find('pause').setAttribute('aria-label', text(host ? 'pause' : 'menu'));
            },
            keys() { find('keys').replaceChildren(...keys.map(([what, ways]) => { const row = document.createElement('div'), says = make('dd', ''); ways.forEach((list, i) => { if (i) says.append(` ${text('or')} `); list.forEach((key, k) => says.append(...(k ? [' '] : []), key === '…' ? text('to') : make('kbd', '', {textContent: key === 'space' ? text('space') : key}))); }); row.append(make('dt', '', {textContent: text(what)}), says); return row; })); },
            person,
        };
    };
})(globalThis);

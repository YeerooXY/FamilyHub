// What is heard. The recordings are in sound-data.js, which arrives after the page, so nothing waits for them.
(root => {
    const {U, HALF, cell} = root.RULES, KEEP = 'sound';
    // How loud each one plays. The recordings are all equally loud, so this list is the whole mix.
    const LOUD = {
        'jump-ember': .34, 'jump-tide': .34, 'jump-quartz': .4, 'jump-volt': .34, 'jump-gale': .34, land: .16, back: .3,
        'fall-lava': .5, 'fall-water': .5, 'fall-acid': .5, 'fall-current': .42, 'fall-thorns': .45, 'fall-ball': .5,
        gem: .42, key: .45, lever: .5, switch: .42, plate: .36, torch: .5, bowl: .45, circuit: .42, wheel: .42, light: .42, balance: .5, gate: .42,
        thud: .55, boom: .6, squash: .55, angry: .26, leap: .22, bump: .34, push: .22, start: .45, home: .62, reset: .4, button: .22, join: .4, leave: .35, lost: .45,
    };
    const TOLD = {gem: 'gem', key: 'key', lever: 'lever', flip: 'switch', on: 'plate', torch: 'torch', bowl: 'bowl', gap: 'circuit', wheel: 'wheel', light: 'light', balance: 'balance', open: 'gate', thud: 'thud', boom: 'boom', squash: 'squash', lost: 'lost', angry: 'angry', leap: 'leap', bump: 'bump', done: 'home', spikes: 'fall-thorns', ball: 'fall-ball'};
    const POOL = {L: 'fall-lava', W: 'fall-water', A: 'fall-acid', E: 'fall-current', T: 'fall-thorns', B: 'fall-acid'}, FAR = {angry: 1, leap: 1, bump: 1};
    const LATEST = 45, SAME = 14, GAP = 55; // Steps after which something is too old to be heard, steps within which it is still the same event, and milliseconds between two of a kind.

    /** kept(value): reads or keeps the choice on this device. */
    root.makeSounds = kept => {
        const Context = root.AudioContext ?? root.webkitAudioContext, buffers = new Map(), last = new Map(), log = [];
        let on = root.INSIDE ? root.INSIDE.volume > 0 : kept() !== 'off', context = null, output = null, loop = null, known = new Map(), bodies = null, waiting = 0;

        /** Browsers allow sound only after a press, and Safari only inside of it. */
        function wake() {
            if (!on || !Context) return;
            try {
                if (!context) { context = new Context(); const limit = context.createDynamicsCompressor(); limit.threshold.value = -8; limit.ratio.value = 8; output = context.createGain(); output.gain.value = (root.INSIDE?.volume ?? 1) ** 1.5; output.connect(limit).connect(context.destination); }
                if (context.state !== 'running' && !document.hidden) context.resume().catch(() => {}); decode();
            } catch { context = null; }
        }
        function decode() {
            if (!context || !root.SOUNDS || buffers.size) return;
            for (const [name, data] of Object.entries(root.SOUNDS)) {
                buffers.set(name, null); const bytes = Uint8Array.from(atob(data), one => one.charCodeAt(0));
                context.decodeAudioData(bytes.buffer, buffer => { // An MP3 begins with a moment of silence, which some browsers leave in.
                    const wave = buffer.getChannelData(0); let first = 0; while (first < wave.length && Math.abs(wave[first]) < .01) first++;
                    buffers.set(name, {buffer, from: Math.max(0, first / buffer.sampleRate - .002)});
                }, () => {});
            }
        }
        const script = Object.assign(document.createElement('script'), {src: 'sound-data.js', async: true}); script.addEventListener('load', decode); document.head.append(script);

        function voice(name, {gain = 1, pitch = 1, looped = false} = {}) {
            const one = buffers.get(name); if (!one || context?.state !== 'running') return null;
            const source = context.createBufferSource(), level = context.createGain(); source.buffer = one.buffer; source.playbackRate.value = pitch; level.gain.value = LOUD[name] * gain; source.connect(level).connect(output);
            if (looped) { source.loop = true; source.loopStart = one.from + .1; source.loopEnd = one.buffer.duration - .1; } source.start(0, one.from + (looped ? .1 : 0)); return {source, level};
        }
        /** Plays one sound now. Two of the same kind at the same moment are one. */
        function play(name, more) {
            const now = performance.now(); if (!on || now - (last.get(name) ?? -1e9) < GAP) return; last.set(name, now); if (name !== 'land') clearTimeout(waiting);
            log.push(name); if (log.length > 200) log.shift(); voice(name, more);
        }
        /** A press on a button. It stays silent when what it does is heard. */
        function button() { clearTimeout(waiting); waiting = setTimeout(() => play('button'), 90); }
        function push(moving) {
            if (moving && on) { if (loop) { clearTimeout(loop.end); loop.end = 0; } else { const one = voice('push', {gain: 0, looped: true}); if (one) { loop = {...one, end: 0}; log.push('push'); } } if (loop) loop.level.gain.setTargetAtTime(LOUD.push, context.currentTime, .03); return; }
            if (!loop || loop.end) return; const one = loop; one.level.gain.setTargetAtTime(0, context.currentTime, .05); one.end = setTimeout(() => { one.source.stop(); if (loop === one) loop = null; }, 300);
        }

        const pool = (map, {x, y}) => { for (const side of [0, -HALF, HALF - 1]) { const tile = cell(map, Math.floor((x + side) / U), Math.floor((y - 1) / U)); if (POOL[tile]) return POOL[tile]; } return 'fall-acid'; };
        /** How much is left of a sound from far away: all within 6 squares, a fifth from 16 on. */
        const near = (state, mine) => { const me = state.heroes[mine]; if (!me) return .6; const far = Math.min(...state.balls.filter(one => one.mood !== 'gone').map(one => Math.hypot(one.x - me.x, one.y - me.y) / U)); return Math.max(.2, Math.min(1, 1 - (far - 6) / 12.5)); };

        /**
         * Something happened at a step. The moments after a teammate's press are played again when it arrives, so the same event may come twice
         * or a little later. late: how many steps ago it was. mine: the hero of this device.
         */
        function heard(events, at, late, map, state, mine) {
            if (late > LATEST) return; const all = new Set(events.map(({what}) => what)), more = [...all].some(what => what !== 'on' && TOLD[what] && !['open', 'gem', 'thud', 'angry', 'leap', 'bump'].includes(what));
            for (const {what, who} of events) {
                if (what === 'on' && more) continue; // The lever itself is heard.
                const id = what + (who ?? ''), before = known.get(id); if (before !== undefined && Math.abs(at - before) <= SAME) continue; known.set(id, at);
                const name = what === 'jump' ? 'jump-' + who : what === 'pool' ? pool(map, state.heroes[who]) : TOLD[what]; if (!name) continue;
                const other = who && who !== mine ? .5 : 1, wobble = what === 'jump' ? .97 + Math.random() * .06 : 1; play(name, {gain: other * (FAR[what] ? near(state, mine) : 1), pitch: wobble}); if (what === 'boom') play('squash'); // Both balls are gone, and that is heard as well.
            }
        }
        /** Once for each picture: what no event tells. */
        function watch({state, map}, mine) {
            const now = {of: map, resets: state.resets, heroes: Object.fromEntries(Object.entries(state.heroes).map(([name, {ground, back, y}]) => [name, {ground, back, y}])), crates: state.crates.map(({x, y}) => [x, y])}, old = bodies; bodies = now;
            if (!old || old.of !== map || old.resets !== now.resets) return push(false);
            for (const [name, one] of Object.entries(now.heroes)) {
                const was = old.heroes[name], other = name === mine ? 1 : .4; one.top = one.ground ? one.y : Math.min(was.top ?? was.y, one.y);
                if (was.back && !one.back) play('back', {gain: other}); else if (!was.ground && one.ground && !one.back && !was.back && one.y - was.top > U * .7) play('land', {gain: other * Math.min(1.6, .7 + (one.y - was.top) / U * .15), pitch: name === 'quartz' ? .8 : 1});
            }
            push(now.crates.some(([x, y], i) => x !== old.crates[i]?.[0] && y === old.crates[i]?.[1]));
        }

        for (const kind of ['pointerup', 'touchend', 'click', 'keydown']) root.addEventListener(kind, wake, {capture: true, passive: true});
        document.addEventListener('visibilitychange', () => { if (document.hidden) context?.suspend().catch(() => {}); else wake(); });
        return {
            play, button, heard, watch, log,
            /** Another game, or none. */
            fresh() { known = new Map(); bodies = null; push(false); },
            get on() { return on; },
            set(value) { on = value; kept(on ? 'on' : 'off'); if (on) wake(); else { push(false); clearTimeout(waiting); } if (output) output.gain.value = on ? 1 : 0; },
            /** For the tests: the recordings that could be read. */
            get ready() { return [...buffers].filter(([, one]) => one).map(([name]) => name); }, names: Object.keys(LOUD),
        };
    };
})(globalThis);

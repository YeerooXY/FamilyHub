// What is heard in the block game. The recordings come from sound-data.js after the page; the music has a switch of its own.
(root => {
    const LOUD = {fling: .5, knock: .42, clack: .3, steel: .4, pop: .4, minus: .4, blast: .7, balloon: .5, glass: .45, frost: .5, erase: .4, vortex: .45, spring: .4, tick: .4, won: .6, star: .55, music: .2};
    // The loop is 28 seconds long, with a little of it before and after (maker/brick_sounds.py).
    root.makeSounds = keep => {
        const Context = root.AudioContext ?? root.webkitAudioContext, buffers = new Map(), last = new Map(), log = []; let context = null, output = null, tune = null; const on = {sound: root.INSIDE ? root.INSIDE.volume > 0 : keep('bricks.sound') !== 'off', music: root.INSIDE ? root.INSIDE.volume > 0 && keep('bricks.music') === 'on' : keep('bricks.music') !== 'off'};
        function wake() { // Browsers allow sound only after a press.
            if (!Context || !on.sound && !on.music) return; try { if (!context) { context = new Context(); output = context.createDynamicsCompressor(); output.threshold.value = -10; const loud = context.createGain(); loud.gain.value = (root.INSIDE?.volume ?? 1) ** 1.5; output.connect(loud).connect(context.destination); } if (context.state !== 'running' && !document.hidden) context.resume().catch(() => {}); decode(); } catch { context = null; }
        }
        function decode() { if (!context || !root.SOUNDS || buffers.size) return; for (const [name, data] of Object.entries(root.SOUNDS)) { buffers.set(name, null); context.decodeAudioData(Uint8Array.from(atob(data), one => one.charCodeAt(0)).buffer, buffer => { const wave = buffer.getChannelData(0); let first = 0; while (first < wave.length && Math.abs(wave[first]) < .01) first++; buffers.set(name, {buffer, from: first / buffer.sampleRate}); if (name === 'music') song(); }, () => {}); } }
        const script = Object.assign(document.createElement('script'), {src: 'sound-data.js', async: true}); script.addEventListener('load', decode); document.head.append(script);
        function voice(name, gain, pitch, looped) { const one = buffers.get(name); if (!one || context?.state !== 'running') return null; const source = context.createBufferSource(), level = context.createGain(); source.buffer = one.buffer; source.playbackRate.value = pitch; level.gain.value = Math.min(1, LOUD[name] * gain); source.connect(level).connect(output); if (looped) { source.loop = true; source.loopStart = .12; source.loopEnd = 28.12; } source.start(0, one.from); return {source, level}; }
        /** Many blocks hit at once are one sound. */
        function play(name, {gain = 1, pitch = 1, gap = 45} = {}) { const now = performance.now(); if (!on.sound || now - (last.get(name) ?? -1e9) < gap) return; last.set(name, now); log.push(name); if (log.length > 200) log.shift(); voice(name, gain, pitch); }
        function song() { if (on.music && !document.hidden) tune ??= voice('music', 1, 1, true); else if (tune) { tune.source.stop(); tune = null; } }
        for (const kind of ['pointerup', 'touchend', 'click', 'keydown']) root.addEventListener(kind, () => { wake(); setTimeout(song, 60); }, {capture: true, passive: true});
        document.addEventListener('visibilitychange', () => { if (document.hidden) context?.suspend().catch(() => {}); else wake(); });
        return {
            play, log, on, names: Object.keys(LOUD), get ready() { return [...buffers].filter(([, one]) => one).map(([name]) => name); }, change(what) { on[what] = !on[what]; keep('bricks.' + what, on[what] ? 'on' : 'off'); wake(); song(); },
            /** From the rules. */
            heard(what, {hard = 1, kind, worth, chain = 0}) {
                if (what === 'hit') { const name = kind === 'steel' || kind === 'stone' ? 'steel' : kind === 'spring' ? 'spring' : hard > 2.5 ? 'knock' : 'clack'; play(name, {gain: Math.min(1.3, .25 + hard / 7), pitch: .92 + Math.random() * .16, gap: 60}); }
                else if (what === 'points') play(worth > 0 ? 'pop' : 'minus', {pitch: worth > 0 ? Math.min(2, 1 + chain * .06) : 1}); // Each one of a row sounds a little higher.
                else if (what === 'shot') play('fling'); else if (what === 'boom') play('blast'); else if (what === 'shatter') play(kind); else if (what === 'count') play('tick'); else if (what === 'done') play('won'); else if (['frost', 'erase', 'vortex'].includes(what)) play(what);
            },
        };
    };
})(globalThis);

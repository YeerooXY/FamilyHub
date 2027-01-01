// One device in a room: it turns messages into a game on the screen and presses into messages. It needs no page, so it can be tested alone.
(root => {
    const {PACE, LATE, VERSION, KEYS} = root.ROOM ?? require('./room.js'), {makeMatch} = root.MATCH ?? require('./match.js');

    /**
     * send(message): to the room. now(): this device's clock. maps[size][day]. alone: the room is in this page, so nobody can join later.
     * tell.room(new, old), tell.game(map), tell.let_go(), tell.fresh(events), tell.heard(events, at, late, map, state), tell.sure(events), tell.turned(RESET or BACK), tell.ask(name), tell.off(why): what the page has to show.
     */
    function makeDevice({send, now, maps, alone = false, tell = {}}) {
        let room = null, me = 0, match = null, map = null, run = 0, bits = 0, number = 0, offset = null, wanted = 0, samples = [], pinged = -1e9, pings = 0, unanswered = null, horizon = 0;

        const steps = () => room.stop ?? (now() + offset - room.base) * PACE, hero = () => room?.heroes.indexOf(me) ?? -1, first = () => room.people.find(one => one.on)?.n === me;
        const letGo = () => { bits = 0; tell.let_go?.(); };
        // What the room can no longer change: everything LATE steps before the time in its last message.
        const known = ms => { if (match && room.phase === 'play' && room.stop === null) horizon = Math.max(horizon, Math.floor((ms - room.base) * PACE) - LATE); };

        const HEAR = {
            you({n, ms}) { me = n; offset ??= wanted = ms - now(); samples = []; pings = 0; pinged = -1e9; unanswered = null; },
            room(message) {
                const old = room, was = hero(); room = message;
                if (match && run === room.run) { if (room.phase === 'done') { match.halt(room.stop); horizon = room.stop; } else if (room.stop !== null && old?.stop === null) match.halt(room.stop); }
                if (room.phase === 'lobby') { match = null; run = 0; } if (hero() !== was || room.stop !== null || room.phase !== 'play') letGo();
                tell.room?.(room, old);
            },
            run(message) {
                run = message.run; map = maps[message.size][message.day]; horizon = 0; letGo();
                match = makeMatch(map, {from: message.from?.game, log: message.log}, {
                    fresh: tell.fresh, sure: tell.sure, heard: (events, at, late, state) => tell.heard?.(events, at, late, map, state),
                    mark: ({at, game, sum}) => { if (!alone) send(first() ? {t: 'mark', run, at, sum, game} : {t: 'mark', run, at, sum}); },
                    done: (state, at) => send({t: 'won', run, at, time: state.time, gems: state.gems.filter(Boolean).length, falls: state.falls, resets: state.resets}),
                });
                tell.game?.(map);
            },
            e({run: which, e, n, i}) { if (!match || which !== run) return; match.add(e, n === me ? i : undefined); if (e[1] !== KEYS) tell.turned?.(e[1]); },
            no({i}) { match?.refuse(i); },
            t({ms}) { known(ms); },
            q({c, ms}) {
                unanswered = null; // Only this shows that messages still go both ways.
                const trip = now() - c; samples.push({trip, offset: ms + trip / 2 - now()}); if (samples.length > 12) samples.shift();
                wanted = samples.reduce((a, b) => b.trip < a.trip ? b : a).offset; if (pings <= 4 || Math.abs(wanted - offset) > 250) offset = wanted; known(ms);
            },
            ask({n}) { tell.ask?.(room.people.find(one => one.n === n)?.name ?? ''); },
            off({why}) { tell.off?.(why); },
        };

        return {
            hello(name, key, more) { send({t: 'hi', v: VERSION, name, key, ...more}); },
            hear(message) { if (Object.hasOwn(HEAR, message.t)) HEAR[message.t](message); },
            /** What is pressed now, as bits. It counts at once on this screen. */
            press(next) {
                if (next === bits) return; if (!match || room.phase !== 'play' || room.stop !== null || hero() < 0) return; // Kept keys count from the moment the game goes on.
                bits = next; const i = ++number, h = hero(), at = match.press(i, h, bits); send({t: 'k', run, i, at, h, m: bits});
            },
            /** Moves the game to this moment. Returns what there is to draw, or null without a game. */
            frame(seconds = 1 / 60) {
                if (offset === null || !room) return null;
                // The clocks of two devices never agree. Small differences are made up slowly, so nothing jumps.
                const gap = wanted - offset; offset += Math.max(-1, Math.min(1, gap)); const time = now();
                if (time - pinged > (pings < 5 ? 120 : 2000)) { pinged = time; pings++; unanswered ??= time; send({t: 'p', c: time}); }
                if (!match) return null;
                const at = Math.max(0, steps()), whole = Math.floor(at); match.run(whole); match.settle(Math.min(horizon, whole));
                const part = room.stop !== null || match.at !== whole ? 1 : at - whole; // Before the clock goes on again, nothing moves.
                return {map, state: match.state, before: match.before, part, hero: hero(), drift: match.drift(seconds, map.heroes[hero()]), waits: room.phase === 'play' && room.stop === null ? Math.max(0, match.at - steps()) / PACE / 1000 : 0};
            },
            get room() { return room; }, get me() { return me; }, get match() { return match; }, get map() { return map; }, get hero() { return hero(); }, get host() { return !!room && room.host === me; }, /** How long the room has not answered. */ get silent() { return unanswered === null ? 0 : now() - unanswered; }, get trip() { return samples.length ? Math.min(...samples.map(one => one.trip)) : 0; },
        };
    }

    if (typeof module === 'object') module.exports = {makeDevice}; else root.makeDevice = makeDevice;
})(globalThis);

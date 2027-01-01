// Watching together (30 Dec 2026). Everyone plays the film on their own device. The room on the server keeps where the film is,
// whether it runs and who watches (music_web/listening/watch_together.py). This module tells the room what the person here does
// with the film, and makes the film here follow what the others do. movie-watch-ui.js draws all of it.
import { serverError, text as t } from "./strings.js";
import { createHearts } from "./movie-hearts.js";
import { createChoosingBar } from "./movie-watch-choose.js";
import { createFaces, holds, loaded, sameTitle, titleOf } from "./movie-watch-parts.js";
import { createWatchUi } from "./movie-watch-ui.js";

const close = .4;   // seconds: nearer than this counts as the same moment
const far = 2;      // seconds: further than this the film jumps, nearer it runs a little faster or slower for a while
const seconds = () => performance.now() / 1000;
const phone = matchMedia("(hover: none)");

export function createMovieWatch(ctx) {
    const {app, life} = ctx, me = ctx.viewer?.profile;
    // What outlives one player: every new stream and every next title builds the controls again.
    const memory = {family: [], pictures: new Map(), invited: new Map(), chat: [], draft: "", writing: false, seen: null};
    // choosing is the room's title at the moment when the person here went to the library to pick the next one for everybody.
    let room = null, film = null, following = false, choosing = null, silent = 0, pollTimer, startTimer, follower;
    const away = () => phone.matches && document.hidden;
    const face = createFaces({app, memory}), bar = createChoosingBar(ctx, me, face, () => void open(ctx.browse));

    async function call(method, path, body) {
        try { return JSON.parse(await app.invokeMethodAsync("MovieWatch", method, path, body ?? null)) ?? {status: 0}; }
        catch { return {status: 0}; }
    }
    /** A call of this room. Most answers carry the room as it is afterwards. */
    async function callRoom(method, action, body) {
        const {id} = room, sent = seconds();
        const reply = await call(method, `${id}/${action}`, body);
        if (room?.id !== id) return {};
        if (!reply.room) return reply;
        const back = silent < 0;
        silent = 0;
        take(reply.room, (sent + seconds()) / 2);
        if (back && room) film?.ui.hint(t("The connection is back."));
        return reply;
    }
    const problem = reply => serverError(reply, t("The server did not respond. Try again."));

    const others = () => room ? room.members.filter(member => member.profile_id !== me && member.status !== "lost") : [];
    const together = () => others().length > 0;
    const statusOf = id => room.members.find(member => member.profile_id === id)?.status;
    const here = () => !!room && !!film && sameTitle(film.item.Id, room.item_id);
    /** Where the film should be now. */
    const goal = () => room.position + (room.playing ? Math.max(0, seconds() - room.starts) : 0);

    // The room.
    function take(next, at) {
        if (next.state === "ended") return over();
        const fresh = (next.messages ?? []).filter(message => message.id > (memory.chat.at(-1)?.id ?? 0));
        if (fresh.length) {
            memory.chat = [...memory.chat, ...fresh].slice(-50);
            film?.view.messages(fresh);
            if (choosing) bar.messages(fresh);
        }
        if (next.item_id === undefined || next.revision < room.revision) return;
        room = {...next, starts: at + next.starts_in, heard: seconds()};
        film?.view.update(room);
        if (here()) keepUp();
        else if (choosing) choose();
        // Somebody else went on to another title. A title that the person here has just chosen goes the other way (goOn).
        else if (film?.shared) void open(film.opener);
    }
    function enter(next) {
        room = {id: next.id, revision: 0, members: []};
        memory.chat = [];
        clearInterval(follower);
        follower = setInterval(keepUp, 500);
        take(next, seconds());
        clearTimeout(pollTimer);
        pollTimer = setTimeout(ask, 1000);
    }
    async function ask() {
        clearTimeout(pollTimer);
        if (!room) return;
        const {id} = room;
        if (!away()) {
            // Once a minute the whole state, so two clocks that run a little differently never drift apart during a long film.
            const since = silent < 0 || seconds() - room.heard > 60 ? 0 : room.revision;
            let reply = await callRoom("GET", `state?since=${since}&after=${memory.chat.at(-1)?.id ?? 0}`);
            // The room forgot this person, for example after a long time without a connection.
            if (room?.id === id && reply.status === 404) {
                reply = await callRoom("POST", "join");
                if (room?.id === id && !reply.room && reply.status) return over();
            }
            if (room?.id !== id) return;
            if (!reply.room) missing();
        }
        clearTimeout(pollTimer);
        pollTimer = setTimeout(ask, room?.reason ? 500 : together() ? 1000 : 2000);
    }
    /** No answer: after a while the film here goes on by itself. It joins the others again once the server answers. */
    function missing() {
        if (!silent) silent = seconds();
        if (silent < 0 || seconds() - silent < 8) return;
        silent = -1;
        const {reason} = room;
        // The state of the others is unknown now. Nobody waits for them, and nothing pressed here is told to them.
        const members = room.members.map(member => ({...member, status: member.profile_id === me ? "watching" : "lost"}));
        room = {...room, reason: null, playing: !reason && room.playing, members};
        if (choosing) bar.update(room);
        if (!film) return;
        film.wish = null;
        pace(1);
        film.view.update(room);
        // Somebody on a break may be out of the room, so the film does not start by itself then.
        if (film.halted && reason !== "break") run();
        film.ui.hint(film.media.paused ? t("No connection to the others. Press play to go on without them.") : t("No connection to the others. You are watching on your own for now."));
    }
    function forget() {
        clearTimeout(pollTimer);
        clearTimeout(startTimer);
        clearInterval(follower);
        const waiting = room.playing || room.reason === "loading";
        room = null;
        silent = 0;
        choosing = null;
        bar.hide();
        memory.invited.clear();
        Object.assign(memory, {chat: [], draft: "", writing: false, seen: null});
        if (!film) return;
        clearTimeout(film.timer);
        film.wish = null;
        pace(1);
        film.view.update(null);
        // The film stood still only until the others were ready: nobody is waited for any more.
        if (film.halted && waiting) run();
    }
    function over() {
        const picked = choosing;
        forget();
        film?.ui.hint(t("Watching together has ended. You are watching on your own now."));
        if (picked && !film) ctx.showPlaybackNotice(t("Watching together has ended."), ctx.browse);
    }
    async function leave() {
        if (!room) return;
        const {id} = room;
        forget();
        await call("POST", id + "/leave");
    }
    /** Nobody can be in two rooms: one that is still open, for example from before the app was closed, is left first. */
    async function alone(begin) {
        const reply = await begin();
        if (reply.status !== 409) return reply;
        const {room: old} = await call("GET", "rooms");
        return !old || (await call("POST", old.id + "/leave")).left ? begin() : reply;
    }

    async function join(id) {
        if (room?.id === id && film) return;
        await leave();
        const opener = document.activeElement !== document.body && document.activeElement || ctx.browse;
        const reply = await alone(() => call("POST", id + "/join"));
        if (!ctx.active) return;
        if (!reply.room) {
            const text = reply.status === 404 ? t("This invitation has ended. Ask for a new one.") : problem(reply);
            if (film) film.ui.hint(text);
            else ctx.showPlaybackNotice(text, opener);
            return;
        }
        enter(reply.room);
        await open(opener);
    }
    /** Opens the title of the room at the moment where the others are. */
    async function open(opener) {
        if (following) return;
        following = true;
        while (ctx.active && room && !here()) {
            const id = room.item_id, chosen = !sameTitle(id, choosing) && (film || choosing) && others().find(member => member.profile_id === room.changed_by)?.name;
            const item = await ctx.searchLibrary("Items/" + id, {userId: ctx.session.user}, undefined, life.signal).catch(() => null);
            if (!ctx.active || !room) break;
            // They may have gone on again in the meantime.
            if (!sameTitle(room.item_id, id)) continue;
            // Opening takes a moment, so a running film opens a little ahead of the others and waits there for them. The room does not
            // know how long a film is, so it may be past the end.
            const end = item?.RunTimeTicks > 1e8 ? item.RunTimeTicks / 1e7 - 2 : Infinity;
            if (item?.Id) await ctx.play(item, opener, {position: Math.min(goal() + (room.playing ? 2 : 0), end), paused: true});
            if (!room || !sameTitle(room.item_id, id)) continue;
            if (here()) {
                if (chosen) film.ui.hint(t("{0} chose {1}.", chosen, room.title));
                break;
            }
            const {title} = room;
            void leave();
            if (film) film.ui.hint(t("{0} could not be opened here. You are watching on your own now.", title));
            else ctx.showPlaybackNotice(t("{0} could not be opened here.", title), opener);
        }
        following = false;
    }
    /** The person here chose another title: everyone goes on to it. */
    async function goOn() {
        const mine = film;
        if (mine.going || following || seconds() < mine.again) return;
        mine.going = true;
        const reply = await callRoom("PUT", "media", {revision: room.revision, ...titleOf(mine.item), position: mine.start});
        if (reply.status === 409) await ask();
        mine.going = false;
        mine.again = reply.status === 409 ? 0 : seconds() + 3;
        keepUp();
    }

    /** The person here picks the next title for everybody: the player closes, the room stays, and the library opens. */
    async function pick() {
        if (!room || !film || choosing) return;
        if (!others().length) return ctx.playback.closePlayback();
        choosing = room.item_id;
        film.left = true;
        const told = callRoom("POST", "choose", {choosing: true});
        await ctx.playback.closePlayback();
        while (ctx.active && ctx.seriesView) await ctx.closeSeries();
        await told;
        if (ctx.active && room && choosing) choose();
    }
    function choose() {
        // A trailer or the next film is open here; its own answer comes when the others have it too.
        if (!sameTitle(room.item_id, choosing)) return void open(ctx.browse);
        if (room.members.length < 2) {
            void leave();
            return ctx.showPlaybackNotice(t("The others have left."), ctx.browse);
        }
        bar.update(room);
        // Somebody without a connection for a while counts as watching when it comes back.
        if (statusOf(me) === "watching" && silent >= 0 && !film) void callRoom("POST", "choose", {choosing: true});
    }
    function chosen() {
        choosing = null;
        bar.hide();
        film?.view.look();
        if (statusOf(me) === "choosing") void callRoom("POST", "choose", {choosing: false});
    }
    /** The player closed. Whoever is picking the next title keeps the room, unless that title is on its way to the others already. */
    function closed() {
        if (!choosing || film?.going) void leave();
    }

    async function invite(id) {
        if (!room) {
            const {media, item} = film;
            const reply = await alone(() => call("POST", "rooms", {...titleOf(item), position: media.currentTime, playing: !media.paused && !media.ended}));
            if (!reply.room) return problem(reply);
            if (!film) {
                // The player closed while the room was made.
                void call("POST", reply.room.id + "/leave");
                return "";
            }
            enter(reply.room);
        }
        const reply = await callRoom("POST", "invite", {target: id});
        return reply.id ? "" : problem(reply);
    }
    async function takeBreak() {
        const reply = await callRoom("POST", "break");
        return reply.room ? "" : problem(reply);
    }
    async function say(text) {
        const reply = await callRoom("POST", "chat", {text});
        if (!reply.message) return problem(reply);
        void ask();
        return "";
    }

    // The film here. "own" marks what this module did itself, so that it is not taken for a wish of the person.
    function pace(rate) {
        if (film.media.playbackRate !== rate && film.media.playbackRate < 1.5) film.media.playbackRate = rate;
    }
    function halt() {
        if (film.media.paused) return;
        film.own.pause = film.halted = true;
        film.media.pause();
    }
    function run() {
        const mine = film, {media, ui} = mine;
        mine.halted = false;
        if (!media.paused || mine.blocked) return;
        mine.own.play = true;
        media.play().catch(error => {
            if (error?.name !== "NotAllowedError") return;
            mine.own.play = false;
            mine.blocked = true;
            ui.say(t("Press play to start."));
        });
    }
    function jump(to) {
        film.own.jump = to;
        film.last = to;
        film.media.currentTime = to;
    }

    /** Brings the film here to where the others are. Runs twice a second and after every change of the room. */
    function keepUp() {
        clearTimeout(startTimer);
        if (room) film?.view.look();
        // A locked phone plays nothing by itself; it catches up once it is open again.
        if (!room || !film || film.wish || film.telling || away() || silent < 0) return;
        if (!here()) return void goOn();
        film.shared = true;
        // The player of the last film may still be closing.
        if (choosing && !film.left) chosen();
        tellCredits();
        const {media} = film;
        if (media.readyState < 1 || media.error || film.blocked) return;
        if (!together() && !room.reason) return lead();
        const end = Number.isFinite(media.duration) ? media.duration : Infinity;
        const wait = room.playing ? room.starts - seconds() : Infinity;
        if (wait > .02) {
            // Paused, on a break, or everyone is about to start at the same moment.
            halt();
            pace(1);
            film.landing = film.early = 0;
            const at = Math.min(room.position, end), off = Math.abs(media.currentTime - at);
            // A stream may only have a moment close by, so the same jump is never tried twice.
            if (off > .1 && !(film.aimed === at && off < 1)) {
                film.aimed = at;
                jump(at);
            } else if (room.reason === "loading") tellLoaded();
            if (room.playing) startTimer = setTimeout(keepUp, wait * 1000);
            return;
        }
        film.aimed = null;
        film.view.running();
        const at = goal();
        if (at >= end - .5) return;
        if (media.playbackRate >= 1.5) { film.fast = true; return; }
        if (film.fast) {
            // The person here held the picture for double speed: the others jump along.
            film.fast = false;
            return wish({position: media.currentTime});
        }
        const off = media.currentTime - at;
        if (film.landing) {
            // The film opened or jumped a little ahead of the others. It stands still until it is loaded and they are there too.
            const waited = seconds() - film.landing;
            if (!loaded(film) && waited < 6) return halt();
            if (film.jumped) film.slow = Math.min(8, Math.max(.3, waited));
            film.landing = 0;
            film.early = off < 12;
        }
        if (film.early && off > .05) {
            halt();
            startTimer = setTimeout(keepUp, off * 1000);
            return;
        }
        film.early = false;
        if (film.stalled) return holdOthers();
        const begins = media.paused || film.starting;
        film.starting = false;
        if (begins && off < -.15 && !media.seeking && holds(media, at)) {
            // The film starts again here. It goes straight to the others instead of running after them.
            jump(at + .1);
            return run();
        }
        if (Math.abs(off) > far) {
            if (media.seeking || film.jumped && seconds() - film.jumped < 8) return run();
            film.jumped = film.landing = seconds();
            pace(1);
            return jump(Math.min(at + film.slow + .3, end));
        }
        if (begins && off > .15) {
            film.early = true;
            halt();
            startTimer = setTimeout(keepUp, off * 1000);
            return;
        }
        run();
        if (Math.abs(off) > close) film.mending = true;
        if (Math.abs(off) < .08) film.mending = false;
        pace(film.mending ? 1 - Math.sign(off) * (Math.abs(off) > 1.5 ? .1 : .05) : 1);
    }
    /** Nobody else is here: the room keeps up with this film. */
    function lead() {
        const {media} = film;
        film.view.running();
        pace(1);
        film.landing = film.early = 0;
        if (media.paused && room.playing && (film.halted || !film.begun)) return run();
        if (!film.begun || media.seeking || media.ended || film.stalled) return;
        if (media.paused === room.playing || Math.abs(media.currentTime - goal()) > 1)
            wish({playing: !media.paused, position: media.currentTime});
    }
    /** The credits roll: the screen with what comes next opens for everybody at once. */
    function tellCredits() {
        const {media} = film, off = Math.min(goal(), media.duration || 0) - media.currentTime;
        // While somebody goes back, the film here may still stand in the credits.
        if (room.credits || !together() || seconds() < film.rolled || Math.abs(off) > far || film.ui.together.credits() !== "rolling") return;
        film.rolled = seconds() + 3;
        void callRoom("PUT", "state", {revision: room.revision, credits: true});
    }
    function tellLoaded() {
        const mine = film, {wait} = room;
        if (mine.told === wait || !loaded(mine) || statusOf(me) !== "loading") return;
        mine.told = wait;
        void callRoom("POST", "loaded", {wait}).then(reply => { if (!reply.room) mine.told = null; });
    }
    function holdOthers() {
        if (film.held || seconds() - film.stalled < 1.5) return;
        film.held = true;
        void callRoom("POST", "loading", {position: film.media.currentTime});
    }

    /** What the person here wants. It goes to the room a moment later, with everything else pressed until then. */
    function wish(change) {
        if (silent < 0) return;
        film.wish = {...film.wish, ...change};
        film.due = seconds() + .25;
        clearTimeout(film.timer);
        film.timer = setTimeout(tell, 250);
    }
    async function tell() {
        const mine = film, asked = mine?.wish;
        if (!asked || !room || mine.telling) return;
        mine.wish = null;
        // A locked phone pauses the film and sleeps before this runs. Nobody asked for that pause, so the others go on.
        if (away() || seconds() - mine.due > 1.5) return;
        const {tries = 0, ...changes} = asked;
        if (room.reason ? changes.playing || room.reason === "break" : changes.playing === room.playing) delete changes.playing;
        // The film started here at once; the others join it where it is by now.
        if (changes.playing) changes.position = mine.media.currentTime;
        else if (changes.playing === undefined && Math.abs((changes.position ?? goal()) - goal()) < close) delete changes.position;
        if (changes.playing === undefined && changes.position === undefined) return keepUp();
        mine.telling = true;
        const reply = await callRoom("PUT", "state", {revision: room.revision, ...changes});
        if (reply.status === 409) await ask();
        mine.telling = false;
        if (film !== mine || !room) return;
        // The room had changed: what the person wants still goes for the new state.
        if (reply.status === 409 && tries < 3) mine.wish = {...changes, ...mine.wish, tries: tries + 1};
        else if (!reply.room && reply.status !== 404) mine.ui.hint(problem(reply));
        if (mine.wish) {
            mine.due = seconds();
            void tell();
        } else keepUp();
    }

    /** A film opened in the player. Every new stream of the same film comes through here too. */
    function attach({media, ui, item, signal, opener, start, hls}) {
        if (!me) return;
        const mine = film = {media, ui, item, opener, start: Math.max(0, start || 0), hls, own: {}, last: media.currentTime, wish: null, due: 0, again: 0,
            slow: 1, jumped: 0, landing: room ? seconds() : 0, early: false, starting: false, stalled: 0, ready: false, begun: false, halted: false, shared: false, rolled: 0};
        const on = (type, act) => media.addEventListener(type, () => { if (film === mine) act(); }, {signal});
        mine.view = createWatchUi({ui, signal, me, app, memory, face, invite, leave, takeBreak, say,
            end: {item, media, hearts: createHearts(ctx, item, signal), pick, close: () => ctx.playback.closePlayback()}});
        signal.addEventListener("abort", () => {
            clearTimeout(mine.timer);
            if (film === mine) film = null;
        }, {once: true});
        on("play", () => {
            mine.blocked = false;
            if (mine.own.play) { mine.own.play = false; return; }
            mine.halted = false;
            mine.starting = true;
            if (!here()) return;
            // During a wait or a break the film starts by itself, once everybody is ready.
            if (room.reason) {
                ui.hint(t("It goes on when everyone is ready."));
                return halt();
            }
            if (room.playing && !mine.wish && !mine.telling) return keepUp();
            wish({playing: true});
        });
        on("pause", () => {
            mine.stalled = 0;
            if (mine.own.pause) { mine.own.pause = false; return; }
            if (here() && !media.ended && !media.error) wish({playing: false, position: media.currentTime});
        });
        on("seeking", () => {
            const to = media.currentTime, own = mine.own.jump != null && Math.abs(to - mine.own.jump) < .5, moved = Math.abs(to - mine.last) > 1.5;
            mine.own.jump = null;
            mine.last = to;
            mine.stalled = 0;
            if (own || !moved || !mine.ready || !here()) return;
            // The others load this moment too, so the film here waits for the common start.
            if (together() && room.playing) halt();
            wish({position: to});
        });
        on("timeupdate", () => { if (!media.seeking) mine.last = media.currentTime; });
        on("waiting", () => { if (!media.paused && !media.seeking) mine.stalled ||= seconds(); });
        on("playing", () => {
            mine.ready = mine.begun = true;
            mine.held = false;
            mine.stalled = 0;
        });
        // The stream's own jump to the first moment comes before this; later ones are the person's.
        on("loadeddata", () => { mine.ready = true; });
        for (const type of ["loadedmetadata", "seeked", "canplay", "canplaythrough"]) on(type, () => queueMicrotask(() => { if (film === mine) keepUp(); }));
        if (!room) return;
        mine.view.update(room);
        keepUp();
    }

    document.addEventListener("visibilitychange", () => { if (!document.hidden) void ask(); }, {signal: life.signal});
    life.signal.addEventListener("abort", () => {
        clearTimeout(pollTimer);
        clearTimeout(startTimer);
        clearInterval(follower);
    }, {once: true});
    // In a room this module starts the film, not the player. A trailer that somebody opens while choosing starts by itself.
    ctx.watch = {attach, join, leave, closed, together, starts: () => !!room && !!film};
}

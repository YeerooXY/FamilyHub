// The games site on this PC: the pages, and one room program for each code. It needs Node and nothing else.
//   node local.mjs            only this PC can open it
//   node local.mjs --home     other devices in the same network can open it too
//   --open                    opens the browser as well
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {createSocket} from 'node:dgram';
import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import {createRequire} from 'node:module';
import {networkInterfaces} from 'node:os';
import {extname, join, normalize, sep} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const get = createRequire(import.meta.url), ROOM = get('./public/room.js'), BRICKS = get('./public/bricks/room.js'), HERE = fileURLToPath(new URL('./public/', import.meta.url));
const KINDS = {'.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png'};
const CODE = /^\/((?:bricks\/)?room\/[A-HJ-NP-Z2-9]{6})$/, MOST = 64 * 1024, ROOMS = 200, LINES = 400, RATE = 90, PING = 5e3, MISSED = 3, EMPTY = 10 * 60e3, JOINING = 15e3; // A new room waits this long for its first person, whose line may be slow.

/** One WebSocket line, as RFC 6455 describes it: text messages, split or whole, ping and close. */
function makeLine(socket, {hear, over}) {
    let rest = Buffer.alloc(0), parts = [], size = 0, shut = false, silent = 0;
    const frame = (kind, body) => { const head = body.length < 126 ? [body.length] : body.length < 65536 ? [126, body.length >> 8, body.length & 255] : [127, 0, 0, 0, 0, ...[24, 16, 8, 0].map(by => body.length >>> by & 255)]; return Buffer.concat([Buffer.from([0x80 | kind, ...head]), body]); };
    const write = (kind, body) => { if (!socket.destroyed && socket.writable) socket.write(frame(kind, body)); };
    const close = (code = 1000) => { if (shut) return; shut = true; write(8, Buffer.from([code >> 8, code & 255])); socket.end(); setTimeout(() => socket.destroy(), 2000).unref(); };
    socket.setNoDelay(true);
    socket.on('data', data => {
        silent = 0; rest = rest.length ? Buffer.concat([rest, data]) : data;
        while (!shut && rest.length >= 2) {
            const last = rest[0] & 128, kind = rest[0] & 15, short = rest[1] & 127; let at = 2, length = short;
            if (rest[0] & 112 || !(rest[1] & 128)) return close(1002);
            if (short === 126) { if (rest.length < 4) return; length = rest.readUInt16BE(2); at = 4; } else if (short === 127) return close(1009);
            if (size + length > MOST) return close(1009); if (rest.length < at + 4 + length) return;
            const mask = rest.subarray(at, at + 4), body = Buffer.from(rest.subarray(at + 4, at + 4 + length)); for (let i = 0; i < length; i++) body[i] ^= mask[i & 3]; rest = rest.subarray(at + 4 + length);
            if (kind === 8) return close(); if (kind === 9) { write(10, body); continue; } if (kind === 10) continue;
            if (kind === 1 ? parts.length : kind !== 0 || !parts.length) return close(1003);
            parts.push(body); size += length; if (last) { const text = Buffer.concat(parts).toString('utf8'); parts = []; size = 0; hear(text); }
        }
    });
    socket.on('error', () => socket.destroy()); socket.on('close', () => { shut = true; over(); });
    /** Asks whether the other side is still there. A browser answers by itself, also for a page in the background; a phone without a network does not. */
    const check = () => { if (++silent > MISSED) socket.destroy(); else write(9, Buffer.alloc(0)); };
    return {send: text => write(1, Buffer.from(text)), close, check};
}

/** rooms: what is going on, for the tests. */
export function makeSite({now = () => performance.now(), headers = {}} = {}) {
    const rooms = new Map(), lines = new Set();
    function roomFor(path) { // room/ABCDEF for the heroes, bricks/room/ABCDEF for the block game.
        const code = path.slice(-6), game = path.startsWith('bricks/') ? BRICKS : ROOM; if (game === ROOM) path = code;
        let one = rooms.get(path); if (one) return one; if (rooms.size >= ROOMS) return null;
        one = {since: now(), room: game.makeRoom({code, now, send: (line, message) => line.send(JSON.stringify(message)), drop: line => line.close()})}; rooms.set(path, one); return one;
    }
    const timer = setInterval(() => { for (const [code, one] of rooms) { one.room.beat(); if (!one.room.empty) one.since = now(); else if (now() - one.since > (one.room.pack().people.length ? EMPTY : JOINING)) rooms.delete(code); } }, 500), pulse = setInterval(() => { for (const {room} of rooms.values()) room.pulse?.(); }, 50), pings = setInterval(() => { for (const line of lines) line.check(); }, PING);

    const server = createServer(async (request, answer) => {
        const say = (status, body, more = {}) => { answer.writeHead(status, {'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-cache', ...more}); answer.end(request.method === 'HEAD' ? undefined : body); };
        if (!['GET', 'HEAD'].includes(request.method)) return say(405, 'Only reading is possible here.', {Allow: 'GET, HEAD'});
        let path; try { path = decodeURIComponent(new URL(request.url, 'http://here').pathname); } catch { return say(400, 'This address is not valid.'); }
        const file = normalize(join(HERE, path.endsWith('/') ? path + 'index.html' : path)), kind = KINDS[extname(file)];
        if (!file.startsWith(HERE.endsWith(sep) ? HERE : HERE + sep) || !kind || path.includes('\0')) return say(404, 'There is no such page.');
        const host = /^[\w.:[\]-]+$/.test(request.headers.host ?? '') ? request.headers.host : 'localhost';
        const small = /\bgzip\b/.test(request.headers['accept-encoding'] ?? ''); // The maps shrink to a tenth, which a slow line notices.
        try { const body = await readFile(file); say(200, small ? gzipSync(body) : body, {'Content-Type': kind, Vary: 'Accept-Encoding', ...small && {'Content-Encoding': 'gzip'}, 'Content-Security-Policy': `default-src 'self'; connect-src 'self' ws://${host}; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'`, 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()', ...headers}); } catch { say(404, 'There is no such page.'); }
    });
    server.on('upgrade', (request, socket) => {
        const refuse = status => { socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); }, key = request.headers['sec-websocket-key'], code = CODE.exec(request.url)?.[1], {origin, host} = request.headers;
        socket.on('error', () => socket.destroy());
        if (!code || !/^[+/0-9A-Za-z]{22}==$/.test(key ?? '') || request.headers['sec-websocket-version'] !== '13') return refuse('400 Bad Request');
        let from = host; try { if (origin) from = new URL(origin).host; } catch { from = ''; } if (from !== host) return refuse('403 Forbidden'); // Another website cannot use the rooms through somebody's browser.
        const one = lines.size < LINES ? roomFor(code) : null; if (!one) return refuse('503 Service Unavailable');
        socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')}\r\n\r\n`);
        let allowed = RATE * 2, last = now();
        const line = makeLine(socket, {
            hear(text) {
                const ms = now(); allowed = Math.min(RATE * 2, allowed + (ms - last) / 1000 * RATE) - 1; last = ms; if (allowed < 0) return line.close(1008); // Far more than fingers can do.
                let message; try { message = JSON.parse(text); } catch { return line.close(1007); } one.room.hear(line, message);
            },
            over() { lines.delete(line); one.room.leave(line); },
        });
        lines.add(line);
    });
    return {server, rooms, lines, stop() { clearInterval(timer); clearInterval(pulse); clearInterval(pings); for (const line of lines) line.close(1001); server.close(); server.closeAllConnections(); }};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const home = process.argv.includes('--home'), port = +(process.env.PORT ?? 8787), site = makeSite(), here = `http://localhost:${port}/`;
    const inside = address => /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(address), all = Object.values(networkInterfaces()).flat().filter(one => one.family === 'IPv4' && !one.internal && inside(one.address)).map(one => one.address);
    // The address the router knows. This only looks up the way out, nothing is sent. The others belong to virtual machines, as a rule.
    const first = await new Promise(done => { const one = createSocket('udp4'), end = address => { one.close(); done(address); }; one.on('error', () => end('')); one.connect(9, '192.0.2.1', () => end(one.address().address)); });
    const network = home ? (all.includes(first) ? [first] : all).map(address => `http://${address}:${port}/`) : [];
    const show = () => { if (process.argv.includes('--open') && process.platform === 'win32') spawn('cmd', ['/c', 'start', '', network[0] ?? here], {detached: true, stdio: 'ignore', windowsHide: true}).unref(); };
    site.server.on('error', async error => {
        site.stop(); if (error.code !== 'EADDRINUSE') { console.error(error.message); process.exitCode = 1; return; }
        const ours = await fetch(here + 'room.js', {signal: AbortSignal.timeout(2000)}).then(async answer => await answer.text() === await readFile(join(HERE, 'room.js'), 'utf8')).catch(() => false);
        if (ours) { console.log(`The games site is already running: ${network[0] ?? here}`); show(); } else { console.error(`Another program uses port ${port}. Close it, or choose another port with PORT.`); process.exitCode = 1; }
    });
    site.server.listen(port, home ? '0.0.0.0' : '127.0.0.1', () => {
        console.log(`The games site is running. Close this window to stop it.\n\n  On this PC:   ${here}`);
        if (home) console.log(network.length ? network.map(one => `  At home:      ${one}`).join('\n') + '\n\nPhones in the same Wi-Fi can open it. If Windows asks, allow access.' : '  This PC is in no network.'); show();
    });
}

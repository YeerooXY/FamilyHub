// The line between the page and its room: a WebSocket that comes back by itself, or a room inside the page for one player alone.
(root => {
    const WAITS = [300, 800, 1500, 3000, 5000];

    /** tell.open(): say hello now. tell.hear(message). tell.broken(): the line is down and comes back by itself. */
    root.webLine = (address, tell) => {
        let socket = null, tries = 0, timer = 0, closed = false;
        function open() {
            clearTimeout(timer); if (closed) return;
            const mine = socket = new WebSocket(address);
            mine.onopen = () => { if (mine === socket) tell.open(); };
            mine.onmessage = event => { if (mine === socket) { tries = 0; tell.hear(JSON.parse(event.data)); } };
            mine.onclose = () => { if (mine !== socket) return; socket = null; if (!closed) { tell.broken(); timer = setTimeout(open, WAITS[Math.min(tries++, WAITS.length - 1)]); } };
        }
        open();
        return {
            send(message) { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); },
            /** The line looks dead, or the page was asleep: a new one at once. */
            again() { const old = socket; socket = null; old?.close(); tell.broken(); open(); },
            close() { closed = true; clearTimeout(timer); socket?.close(); },
        };
    };

    root.pageLine = tell => {
        const copy = message => JSON.parse(JSON.stringify(message)); let closed = false; // Both sides keep their own data, as over a real line.
        const room = root.ROOM.makeRoom({code: '', now: () => performance.now(), send: (_, message) => { const one = copy(message); queueMicrotask(() => { if (!closed) tell.hear(one); }); }, drop() { }});
        const timer = setInterval(() => room.beat(), 100); queueMicrotask(tell.open);
        return {room, send: message => room.hear('me', copy(message)), again() { }, close() { closed = true; clearInterval(timer); }};
    };
})(globalThis);

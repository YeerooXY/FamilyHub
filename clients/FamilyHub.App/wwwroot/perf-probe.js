const inputEvents = ['pointerdown', 'click', 'keydown'];
const inputWindow = 1500;
const paintWindow = 600;
const screens = new Map();
const transitions = [];
let lastView, input, startMetrics, observer, longTasks, abort, frameId = 0;
let watchStartup = false;

const rounded = value => Math.round(value * 10) / 10;
// The app imports this module after its first screen has rendered, so this is the time to the first screen.
const firstScreenMs = rounded(performance.now());

function captureStartup() {
    watchStartup = false;
    startMetrics = {to_home_ms: rounded(performance.now()), js_kb: 0, css_kb: 0, js_files: 0, css_files: 0,
        first_screen_ms: firstScreenMs, origin_ms: Math.round(performance.timeOrigin)};
    const page = performance.getEntriesByType('navigation')[0]?.domContentLoadedEventEnd;
    if (Number.isFinite(page) && page > 0) startMetrics.page_ms = rounded(page);
    for (const entry of performance.getEntriesByType('resource')) {
        const type = /^[^?#]*\.(m?js|css)(?:[?#]|$)/i.exec(entry.name)?.[1].toLowerCase();
        if (!type) continue;
        const kind = type === 'css' ? 'css' : 'js';
        startMetrics[`${kind}_kb`] += entry.transferSize || 0;
        startMetrics[`${kind}_files`]++;
    }
    startMetrics.js_kb = rounded(startMetrics.js_kb / 1024);
    startMetrics.css_kb = rounded(startMetrics.css_kb / 1024);
}

function countLongTasks(entries) {
    if (!input && !transitions.length) return;
    for (const entry of entries) {
        if (input) count(input, entry);
        for (const transition of transitions) count(transition, entry);
    }
}

function count(window, entry) {
    const end = entry.startTime + entry.duration;
    if (end <= window.started || entry.startTime > window.until) return;
    window.long_tasks++;
    const overlap = Math.min(end, window.until) - Math.max(entry.startTime, window.started);
    window.blocking_ms += Math.max(0, overlap - 50);
}

function record(transition) {
    let screen = screens.get(transition.name);
    if (!screen) {
        if (screens.size === 64) {
            let leastUsed;
            for (const [name, candidate] of screens) {
                if (!leastUsed || candidate.n < screens.get(leastUsed).n) leastUsed = name;
            }
            screens.delete(leastUsed);
        }
        screen = {n: 0, times: [], long_tasks: 0, blocking_ms: 0, slow_frames: 0};
        screens.set(transition.name, screen);
    }
    screen.n++;
    if (screen.times.length === 200) screen.times.shift();
    screen.times.push(transition.elapsed);
    screen.long_tasks += transition.long_tasks;
    screen.blocking_ms += transition.blocking_ms;
    screen.slow_frames += transition.slow_frames;
}

function finishWindows(now) {
    if (input && now >= input.until) input = undefined;
    for (let index = transitions.length - 1; index >= 0; index--) {
        const sample = transitions[index];
        if (now < sample.until) continue;
        if (sample.elapsed !== undefined) record(sample);
        transitions.splice(index, 1);
    }
}

function countFrame(window, now) {
    if (now <= window.until && now - window.frame > 33) window.slow_frames++;
    window.frame = now;
}

function watchFrame() {
    if (!frameId && (input || transitions.length)) frameId = requestAnimationFrame(onFrame);
}

function onFrame() {
    frameId = 0;
    const now = performance.now();
    countLongTasks(longTasks?.takeRecords() ?? []);
    if (input) countFrame(input, now);
    for (const sample of transitions) {
        countFrame(sample, now);
        if (sample.framesRemaining > 0 && --sample.framesRemaining === 0) {
            sample.elapsed = now - sample.started;
            sample.until = now + paintWindow;
        }
    }
    finishWindows(now);
    watchFrame();
}

function onInput(event) {
    const now = performance.now();
    const started = event.timeStamp > 0 && event.timeStamp <= now ? event.timeStamp : now;
    input = {started, frame: started, until: started + inputWindow, long_tasks: 0, blocking_ms: 0, slow_frames: 0};
    watchFrame();
}

function onView() {
    const name = document.body.dataset.view;
    if (name === lastView) return;
    lastView = name;
    if (watchStartup && name === 'home') captureStartup();
    if (!input || performance.now() > input.until || !/^[A-Za-z0-9 /{}<>._:-]{1,80}$/.test(name ?? '')) return;
    countLongTasks(longTasks?.takeRecords() ?? []);
    if (transitions.length === 64) transitions.shift();
    transitions.push({...input, name, framesRemaining: 2, until: Infinity});
    watchFrame();
}

export function start(dotnetReference, captureLaunch = true) {
    if (abort) return;
    abort = new AbortController();
    watchStartup = captureLaunch;
    const {signal} = abort;
    for (const event of inputEvents) document.addEventListener(event, onInput, {capture: true, passive: true, signal});
    document.addEventListener('visibilitychange', () => {
        if (document.hidden && dotnetReference) dotnetReference.invokeMethodAsync('FlushPerformance').catch(() => {});
    }, {signal});
    if (globalThis.PerformanceObserver?.supportedEntryTypes?.includes('longtask')) {
        longTasks = new PerformanceObserver(list => countLongTasks(list.getEntries()));
        longTasks.observe({type: 'longtask'});
    }
    observer = new MutationObserver(onView);
    observer.observe(document.body, {attributes: true, attributeFilter: ['data-view']});
    onView();
}

export function flush() {
    countLongTasks(longTasks?.takeRecords() ?? []);
    finishWindows(performance.now());
    const result = {screens: Object.create(null), start: startMetrics ?? {}, memory: {dom_nodes: document.getElementsByTagName('*').length}};
    const heap = performance.memory?.usedJSHeapSize;
    if (Number.isFinite(heap)) result.memory.heap_mb = rounded(heap / 1048576);
    for (const [name, {times, n, long_tasks, blocking_ms, slow_frames}] of screens) {
        times.sort((a, b) => a - b);
        const percentile = rank => rounded(times[Math.ceil(times.length * rank) - 1]);
        result.screens[name] = {n, p50: percentile(.5), p90: percentile(.9), max: percentile(1),
            long_tasks, blocking_ms: rounded(blocking_ms), slow_frames};
    }
    screens.clear();
    startMetrics = undefined;
    return result;
}

export function stop() {
    abort?.abort();
    observer?.disconnect();
    longTasks?.disconnect();
    cancelAnimationFrame(frameId);
    frameId = 0;
    abort = observer = longTasks = lastView = input = startMetrics = undefined;
    transitions.length = 0;
    screens.clear();
}

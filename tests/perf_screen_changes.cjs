// How long a screen change takes, and how much work the page does while it happens.
// Run it before and after a change and compare with tests/perf_compare.cjs.
//
//   node tests/perf_screen_changes.cjs --label before --out docs/verification/perf/screens-before.json
//   (emulated phone: Pixel 7 profile, CPU slowed 4 times; host from tests/fixtures/music-popup-host on port 38869)
//
// A real Android phone: enable WebView debugging, plug it in, forward the WebView's DevTools socket and pass --cdp:
//   adb shell cat /proc/net/unix | grep webview_devtools_remote     (note the process id)
//   adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>
//   node tests/perf_screen_changes.cjs --label phone-before --cdp http://127.0.0.1:9222 --cpu 1 --out ...
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock'), process.cwd()]}));

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) =>
    value.startsWith('--') ? [...pairs, [value.slice(2), all[index + 1] && !all[index + 1].startsWith('--') ? all[index + 1] : 'true']] : pairs, []));
const origin = args.url || process.env.POPUP_URL || 'http://127.0.0.1:38869';
const rounds = Number(args.rounds || 12), skip = 2;
const cpu = Number(args.cpu || 4);
const label = args.label || 'run';

const steps = [
    {name: 'Home to Search', from: 'home', to: 'search', click: '#music-navigation button[aria-label="Search"]'},
    {name: 'Search to Playlists', from: 'search', to: 'playlists', click: '#music-navigation button[aria-label="Playlists"]'},
    {name: 'Playlists to Home', from: 'playlists', to: 'home', click: '#open-home'},
    {name: 'Home to Album', from: 'home', to: 'album', click: '.home-card[aria-label^="Open "]'},
    {name: 'Album to Home', from: 'album', to: 'home', click: '#open-home'}
];

// Runs in the page: click, then wait until data-view changes and two frames have been drawn.
const timedClick = async ({selector, from, to}) => {
    const body = document.body;
    const visible = [...document.querySelectorAll(selector)].find(node => node.offsetParent !== null || node.getClientRects().length);
    if (!visible) return {error: 'missing ' + selector};
    if (from && body.dataset.view !== from) return {error: `expected ${from}, on ${body.dataset.view}`};
    const longTasks = window.__longTasks;
    const before = longTasks.length;
    const frames = [];
    let last = performance.now();
    let watching = true;
    const watch = now => { frames.push(now - last); last = now; if (watching) requestAnimationFrame(watch); };
    requestAnimationFrame(watch);
    let mutations = 0, nodesAdded = 0;
    const counter = new MutationObserver(list => { for (const record of list) { mutations++; nodesAdded += record.addedNodes.length; } });
    counter.observe(body, {subtree: true, childList: true, attributes: true, characterData: true});
    const start = performance.now();
    const changed = new Promise(resolve => {
        const observer = new MutationObserver(() => { if (body.dataset.view === to) { observer.disconnect(); resolve(); } });
        observer.observe(body, {attributes: true, attributeFilter: ['data-view']});
        setTimeout(() => { observer.disconnect(); resolve(); }, 8000);
    });
    visible.click();
    await changed;
    const viewAt = performance.now();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const settled = performance.now();
    watching = false;
    for (const record of counter.takeRecords()) { mutations++; nodesAdded += record.addedNodes.length; }
    counter.disconnect();
    const slow = longTasks.slice(before).filter(task => task.start >= start - 5);
    return {
        ok: body.dataset.view === to, toView: viewAt - start, toPainted: settled - start,
        longTasks: slow.length, blocking: slow.reduce((total, task) => total + Math.max(0, task.duration - 50), 0),
        slowFrames: frames.filter(gap => gap > 33).length, worstFrame: Math.max(0, ...frames), mutations, nodesAdded
    };
};

const median = values => { const sorted = [...values].sort((a, b) => a - b); return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null; };
const percentile = (values, share) => { const sorted = [...values].sort((a, b) => a - b); return sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * share) - 1)] : null; };
const round = value => value === null ? null : Math.round(value * 10) / 10;

(async () => {
    let browser, page;
    if (args.cdp) {
        browser = await chromium.connectOverCDP(args.cdp);
        page = browser.contexts().flatMap(context => context.pages())[0];
        if (!page) throw new Error('No page found in the WebView.');
    } else {
        browser = await chromium.launch();
        page = await browser.newPage({...devices['Pixel 7'], reducedMotion: 'no-preference'});
        await page.route('**/*', route => new URL(route.request().url()).origin === new URL(origin).origin ? route.continue() : route.abort());
    }
    page.setDefaultTimeout(20000);
    const session = await page.context().newCDPSession(page);
    if (cpu > 1) await session.send('Emulation.setCPUThrottlingRate', {rate: cpu});
    await page.addInitScript(() => {
        window.__longTasks = [];
        try { new PerformanceObserver(list => { for (const entry of list.getEntries()) window.__longTasks.push({start: entry.startTime, duration: entry.duration}); }).observe({type: 'longtask', buffered: true}); } catch {}
    });
    const loadStart = Date.now();
    if (!args.cdp) {
        await page.goto(origin);
        await page.getByRole('button', {name: /^Music/}).click();
    }
    await page.waitForFunction(() => document.body.dataset.view === 'home', null, {timeout: 30000});
    await page.waitForSelector('#discovery-shelf .home-card');
    const toHome = Date.now() - loadStart;
    await page.waitForTimeout(1500);

    // A fixed piece of work, timed under the same CPU slowdown: when it changes between two runs, the machine changed, not the app.
    const calibration = [];
    for (let run = 0; run < 7; run++)
        calibration.push(await page.evaluate(() => { const t = performance.now(); let h = 0; for (let i = 0; i < 3e6; i++) h = (h * 31 + i) | 0; const n = []; for (let i = 0; i < 400; i++) { const d = document.createElement('div'); d.textContent = h + i; n.push(d); } return performance.now() - t; }));
    const calibrationMs = round(median(calibration));
    const results = Object.fromEntries(steps.map(step => [step.name, []]));
    for (let round_ = 0; round_ < rounds; round_++) {
        for (const step of steps) {
            const outcome = await page.evaluate(timedClick, {selector: step.click, from: step.from, to: step.to});
            if (outcome.error) throw new Error(step.name + ': ' + outcome.error);
            if (!outcome.ok) throw new Error(step.name + ': the screen did not change to ' + step.to);
            if (round_ >= skip) results[step.name].push(outcome);
            await page.waitForTimeout(250);
        }
    }
    const summary = {};
    for (const [name, list] of Object.entries(results)) {
        summary[name] = {
            runs: list.length,
            painted_ms_median: round(median(list.map(r => r.toPainted))), painted_ms_p90: round(percentile(list.map(r => r.toPainted), .9)),
            view_ms_median: round(median(list.map(r => r.toView))),
            long_tasks_median: median(list.map(r => r.longTasks)), blocking_ms_median: round(median(list.map(r => r.blocking))),
            slow_frames_median: median(list.map(r => r.slowFrames)), mutations_median: median(list.map(r => r.mutations)), nodes_added_median: median(list.map(r => r.nodesAdded)), worst_frame_ms_p90: round(percentile(list.map(r => r.worstFrame), .9))
        };
    }
    const page_ = await page.evaluate(() => ({
        domNodes: document.getElementsByTagName('*').length,
        heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576 * 10) / 10 : null,
        resources: performance.getEntriesByType('resource').reduce((sum, entry) => {
            const kind = /\.css(\?|$)/.test(entry.name) ? 'css' : /\.js(\?|$)/.test(entry.name) ? 'js' : 'other';
            sum[kind] = (sum[kind] || 0) + (entry.transferSize || entry.encodedBodySize || 0);
            sum[kind + 'Files'] = (sum[kind + 'Files'] || 0) + 1;
            return sum;
        }, {})
    }));
    const record = {label, when: new Date().toISOString(), cpuThrottle: cpu, device: args.cdp ? 'real WebView via CDP' : 'Pixel 7 profile in desktop Chromium',
        rounds: rounds - skip, calibrationMs, startToHomeMs: toHome, steps: summary, page: page_};
    const out = args.out ? path.resolve(root, args.out) : null;
    if (out) { fs.mkdirSync(path.dirname(out), {recursive: true}); fs.writeFileSync(out, JSON.stringify(record, null, 2)); }
    console.log(`${label}: ${record.device}, CPU x${cpu}, ${rounds - skip} runs per step, start to Home ${toHome} ms, machine calibration ${calibrationMs} ms`);
    for (const [name, row] of Object.entries(summary))
        console.log(`  ${name.padEnd(22)} painted ${String(row.painted_ms_median).padStart(7)} ms (p90 ${String(row.painted_ms_p90).padStart(7)}), long tasks ${row.long_tasks_median}, blocking ${row.blocking_ms_median} ms, slow frames ${row.slow_frames_median}, DOM changes ${row.mutations_median} (${row.nodes_added_median} nodes added)`);
    console.log(`  page: ${page_.domNodes} nodes, heap ${page_.heapMB} MB, JS ${Math.round((page_.resources.js || 0) / 1024)} KB in ${page_.resources.jsFiles || 0} files, CSS ${Math.round((page_.resources.css || 0) / 1024)} KB in ${page_.resources.cssFiles || 0} files`);
    await browser.close();
})().catch(error => { console.error(error); process.exit(1); });

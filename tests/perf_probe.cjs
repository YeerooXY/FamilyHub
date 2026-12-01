const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock'), process.cwd()]}));
const origin = 'https://perf.test';
const moduleSource = fs.readFileSync(path.join(root, 'clients/FamilyHub.App/wwwroot/perf-probe.js'), 'utf8');

const fields = (object, expected) => assert.deepEqual(Object.keys(object).sort(), expected.sort());
const nonNegative = object => {
    for (const [field, value] of Object.entries(object)) assert.ok(Number.isFinite(value) && value >= 0, `${field}: ${value}`);
};

(async () => {
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({...devices['Pixel 7']});
        await page.route(`${origin}/**`, async route => {
            const name = new URL(route.request().url()).pathname;
            const resources = {
                '/': ['text/html', '<!doctype html><link rel="stylesheet" href="/base.css"><script src="/boot.js"></script><body></body>'],
                '/perf-probe.js': ['text/javascript', moduleSource],
                '/boot.js': ['text/javascript', 'void 0;'],
                '/base.css': ['text/css', 'body { margin: 0; }']
            };
            const resource = resources[name];
            if (resource) await route.fulfill({contentType: resource[0], body: resource[1]});
            else await route.fulfill({status: 404});
        });
        await page.goto(origin);
        await page.evaluate(async () => {
            window.probe = await import('/perf-probe.js');
            window.probe.start();
            document.body.dataset.view = 'home';
            const button = document.createElement('button');
            button.textContent = 'Search';
            button.addEventListener('click', () => {
                document.body.dataset.view = 'search';
                const end = performance.now() + 90;
                while (performance.now() < end) { /* create a long task during the change */ }
            });
            document.body.append(button);
        });
        await page.getByRole('button', {name: 'Search'}).click();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await page.waitForTimeout(700);

        const result = await page.evaluate(() => window.probe.flush());
        fields(result, ['screens', 'start', 'memory']);
        fields(result.screens, ['search']);
        const search = result.screens.search;
        fields(search, ['n', 'p50', 'p90', 'max', 'long_tasks', 'blocking_ms', 'slow_frames']);
        nonNegative(search);
        assert.equal(search.n, 1);
        assert.ok(search.p50 >= 75 && search.p50 === search.p90 && search.p90 === search.max);
        assert.ok(search.long_tasks >= 1 && search.blocking_ms > 0 && search.slow_frames >= 1);
        fields(result.start, ['to_home_ms', 'js_kb', 'css_kb', 'js_files', 'css_files']);
        nonNegative(result.start);
        assert.ok(result.start.to_home_ms > 0 && result.start.js_files >= 1 && result.start.css_files === 1);
        const hasHeap = await page.evaluate(() => Number.isFinite(performance.memory?.usedJSHeapSize));
        fields(result.memory, hasHeap ? ['dom_nodes', 'heap_mb'] : ['dom_nodes']);
        nonNegative(result.memory);
        assert.ok(result.memory.dom_nodes >= 4);
        const next = await page.evaluate(() => window.probe.flush());
        assert.deepEqual(next.screens, {});
        assert.deepEqual(next.start, {});
    } finally {
        await browser.close();
    }
    console.log('Performance probe passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

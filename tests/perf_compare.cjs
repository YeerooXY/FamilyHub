// node tests/perf_compare.cjs docs/verification/perf/screens-before.json docs/verification/perf/screens-after.json
// Prints each screen change before and after, with the difference. Differences under 10 percent are noise.
const fs = require('node:fs');
const [beforePath, afterPath] = process.argv.slice(2);
const before = JSON.parse(fs.readFileSync(beforePath, 'utf8')), after = JSON.parse(fs.readFileSync(afterPath, 'utf8'));
const change = (a, b) => a ? `${b > a ? '+' : ''}${Math.round((b - a) / a * 100)}%` : 'n/a';
console.log(`${before.label} (${before.device}, CPU x${before.cpuThrottle})  against  ${after.label} (${after.device}, CPU x${after.cpuThrottle})`);
console.log('screen change'.padEnd(24) + 'painted ms (median)'.padEnd(26) + 'p90'.padEnd(20) + 'long tasks'.padEnd(14) + 'slow frames');
for (const name of Object.keys(before.steps)) {
    const a = before.steps[name], b = after.steps[name];
    if (!b) continue;
    console.log(name.padEnd(24)
        + `${a.painted_ms_median} -> ${b.painted_ms_median} (${change(a.painted_ms_median, b.painted_ms_median)})`.padEnd(26)
        + `${a.painted_ms_p90} -> ${b.painted_ms_p90}`.padEnd(20)
        + `${a.long_tasks_median} -> ${b.long_tasks_median}`.padEnd(14) + `${a.slow_frames_median} -> ${b.slow_frames_median}`);
}
if (before.calibrationMs && after.calibrationMs) console.log(`machine calibration: ${before.calibrationMs} -> ${after.calibrationMs} ms (${change(before.calibrationMs, after.calibrationMs)}); a change here moves every number below the same way`);
console.log(`start to Home: ${before.startToHomeMs} -> ${after.startToHomeMs} ms (${change(before.startToHomeMs, after.startToHomeMs)})`);
console.log(`DOM nodes ${before.page.domNodes} -> ${after.page.domNodes}, heap ${before.page.heapMB} -> ${after.page.heapMB} MB`);
console.log(`JS ${Math.round((before.page.resources.js || 0) / 1024)} -> ${Math.round((after.page.resources.js || 0) / 1024)} KB, CSS ${Math.round((before.page.resources.css || 0) / 1024)} -> ${Math.round((after.page.resources.css || 0) / 1024)} KB`);

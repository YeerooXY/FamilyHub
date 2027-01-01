// Makes the maps: node build.cjs [maps per team size] [programs at once]. Writes maps.js for the page and proofs.json with the key presses
// that finish each map. Every map is made in a program of its own at low priority. A seed that gives no good map is replaced by the next.
const {execFile} = require('node:child_process'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const TEAM = ['ember', 'tide', 'quartz', 'volt', 'gale'], KEYS = ['left', 'right', 'jump', 'down'], [first, second, third] = process.argv.slice(2);

// The presses as text: for each run of equal steps the hero's number, a letter for the keys and the length.
const shorten = (team, log) => {
    let text = '', last = '', count = 0;
    for (const [hero, keys] of log) { const now = team.indexOf(hero) + String.fromCharCode(97 + KEYS.reduce((sum, key, i) => sum + (keys[key] ? 1 << i : 0), 0)); if (now === last) { count++; continue; } if (count) text += last + count; last = now; count = 1; }
    return text + last + count;
};
const lengthen = (team, text) => [...text.matchAll(/(\d)([a-p])(\d+?)(?=\d[a-p]|$)/g)].flatMap(([, hero, keys, count]) => Array(+count).fill([team[hero], Object.fromEntries(KEYS.filter((_, i) => keys.charCodeAt(0) - 97 >> i & 1).map(key => [key, true]))]));

if (first === 'one') {
    os.setPriority(10);
    const solver = require('./solve.js'), play = solver.play; solver.play = (map, nets, steps, jobs, options) => play(map, nets, steps, jobs, {...options, keep: true});
    const team = TEAM.slice(0, +second), got = require('./make.js').create(team, +third, {tries: 5});
    process.stdout.write(JSON.stringify(got.failed ? {failed: got.failed, why: got.why} : {map: got.map, proof: shorten(team, got.run.log), seconds: got.seconds, steps: got.steps, falls: got.falls, work: got.notes.map(note => note.work)}));
} else if (require.main === module) {
    const each = +(first ?? 7), most = +(second ?? 18), began = Date.now(), made = [], waiting = [];
    for (let size = 5; size >= 1; size--) for (let i = 0; i < each; i++) waiting.push({size, i, seed: size * 1000 + i});
    const next = () => {
        const job = waiting.shift(); if (!job) return Promise.resolve();
        return new Promise(done => execFile(process.execPath, [__filename, 'one', job.size, job.seed], {maxBuffer: 1 << 26}, (error, text) => {
            const got = error ? {failed: String(error).slice(0, 200)} : JSON.parse(text), stamp = `${Math.round((Date.now() - began) / 1000)} s, ${job.size} heroes, seed ${job.seed}`;
            if (got.failed) { console.log(`${stamp}: ${got.failed} ${JSON.stringify(got.why ?? '')}`); if (job.seed < job.size * 1000 + 500) waiting.unshift({...job, seed: job.seed + 100}); }
            else { console.log(`${stamp}: ${got.map.rows[0].length}x${got.map.rows.length}, ${got.steps} steps, falls ${got.falls}, work ${JSON.stringify(got.work)}`); made.push({...job, ...got}); }
            done();
        })).then(next);
    };
    Promise.all(Array.from({length: most}, next)).then(() => {
        made.sort((a, b) => a.size - b.size || a.i - b.i); const by = pick => Object.fromEntries([1, 2, 3, 4, 5].map(size => [size, made.filter(one => one.size === size).map(pick)]));
        fs.writeFileSync(path.join(__dirname, '../public/maps.js'), `// Made by build.cjs. Every map has been solved and played to the end by the program in solve.js.\nconst MAPS = ${JSON.stringify(by(one => one.map)).replaceAll('},{"rows"', '},\n{"rows"')};\nif (typeof module === 'object') module.exports = MAPS;\n`);
        fs.writeFileSync(path.join(__dirname, 'proofs.json'), JSON.stringify(by(one => one.proof), null, 1) + '\n');
        console.log(`${made.length} of ${each * 5} maps in ${Math.round((Date.now() - began) / 1000)} s`); execFile(process.execPath, [path.join(__dirname, 'screens.js'), 'write'], (error, text) => console.log(error ? String(error) : text)); // The ones drawn by hand.
    });
}
module.exports = {lengthen, shorten};

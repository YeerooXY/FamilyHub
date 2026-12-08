// Reads music_web static files for browser tests. The server builds static/app.js from the ordered
// parts in static/app/ (music_web/wiring/script_bundle.py), so tests rebuild it the same way.
const fs = require('fs');
const path = require('path');

const staticDir = path.join(__dirname, '..', 'music_web', 'static');
const types = { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.html': 'text/html' };

function readStatic(file) {
  if (path.resolve(file) !== path.join(staticDir, 'app.js')) return fs.readFileSync(file);
  const parts = path.join(staticDir, 'app');
  return Buffer.concat(fs.readdirSync(parts).filter((name) => name.endsWith('.js')).sort()
    .map((name) => fs.readFileSync(path.join(parts, name))));
}

function staticFulfill(file) {
  return { contentType: types[path.extname(file)] || 'application/octet-stream', body: readStatic(file) };
}

module.exports = { readStatic, staticFulfill };

// Reads a stylesheet as text with its @import lines replaced by the files they name, in order.
// Tests that put a stylesheet inside a <style> tag need this when the stylesheet is split into parts.
const fs = require('node:fs');
const path = require('node:path');

function readCss(file) {
    const folder = path.dirname(file);
    return fs.readFileSync(file, 'utf8').replace(/@import\s+url\(["']?([^"')]+)["']?\)\s*;?/g, (_, name) => readCss(path.join(folder, name)));
}

module.exports = {readCss, readText: (root, file) => file.endsWith('.css') ? readCss(path.join(root, file)) : fs.readFileSync(path.join(root, file), 'utf8')};

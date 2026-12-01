const assert = require('node:assert/strict');
const { runNativeAppScripts } = require('./native_app_fixture.cjs');
const handlers = {}, elements = {};
const document = {
    body: { dataset: { view: 'playlists' } },
    addEventListener: (type, handler) => { (handlers[type] ??= []).push(handler); },
    getElementById: id => elements[id],
    querySelector: () => null
};
elements.app = document.body;
let mutated;
const familyhub = runNativeAppScripts({ document, MutationObserver: class {
    constructor(callback) { mutated = callback; }
    observe() {}
} });
const control = () => ({
    isConnected: true,
    closest: selector => selector === '.song-row:not(.catalogue-row)' ? {} : null,
    getClientRects: () => [{}],
    focus() { document.activeElement = this; handlers.focusin.forEach(handler => handler({ target: this })); }
});
const song = control();
const search = elements['playlist-song-search-toggle'] = control();

song.focus();
document.activeElement = document.body;
mutated();
assert.equal(document.activeElement, song, 'Moving a row must retain its focused control');
song.isConnected = false;
document.activeElement = document.body;
mutated();
assert.equal(document.activeElement, search, 'Removing a row must focus the playlist search control');
const other = control();
other.closest = () => null;
other.focus();
mutated();
assert.equal(document.activeElement, other, 'List updates must preserve focus outside the rows');

const review = elements['quality-original'] = control();
review.id = 'quality-original';
review.closest = selector => selector === '.song-row' ? {} : null;
const next = elements['quality-next'] = control();
next.id = 'quality-next';
review.focus();
review.isConnected = false;
document.activeElement = document.body;
mutated();
familyhub.restoreFocus(review.id, next.id);
assert.equal(document.activeElement, next, 'Review row removal must reach the next action without the playlist observer taking focus');
other.focus();
familyhub.restoreFocus(review.id, next.id);
assert.equal(document.activeElement, other, 'Completed review actions must preserve focus moved by the user');

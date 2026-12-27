// Groceries (17 Dec 2026): a ticked item moves to the basket, so focus goes to the row that takes its place and the
// page stays still (lesson, 16 Dec 2026). Only when focus was on the moved control or fell to the page.
export function focusSuccessor(movedId, successorId) {
    const active = document.activeElement;
    if (active && active !== document.body && active.id !== movedId) return;
    document.getElementById(successorId)?.focus({preventScroll: true});
}

// Enter hands the item over and frees the field for the next one. On window, so Blazor (on document) has read it first.
window.addEventListener('submit', event => {
    const field = event.target.querySelector?.('#gro-add-field');
    if (!field) return;
    field.value = '';
    field.dispatchEvent(new Event('input', {bubbles: true}));
});

export function focus(id) {
    document.getElementById(id)?.focus({preventScroll: false});
}

// Pages inside Groceries (a recipe, its editor, Where to shop). Each keeps where it was scrolled: leaving one notes it, and
// Back returns to it with the focus on what was opened there. A new page starts at its top, at its heading.
const places = new Map();
const scroller = () => document.getElementById('content');

export function leave(place) {
    places.set(place, scroller()?.scrollTop ?? 0);
}

export function arrive(focusId, place, back) {
    // Someone who is already typing on the new page keeps the field: taking the focus away loses the letters.
    if (document.activeElement?.matches('.gro-part :is(input, textarea)')) return;
    const main = scroller(), target = document.getElementById(focusId);
    if (main) main.scrollTop = back ? places.get(place) ?? 0 : 0;
    target?.focus({preventScroll: true});
    if (!back || !main || !target?.closest('.gro-page')) return;
    // What was opened may have moved meanwhile (a recipe got another name), so bring it into view.
    const box = target.getBoundingClientRect(), frame = main.getBoundingClientRect();
    if (box.top < frame.top || box.bottom > frame.bottom) target.scrollIntoView({block: 'center'});
}

// The phone's Back and the header's arrow step up inside Groceries first. Returns true when there was a page to leave.
window.groceriesBack = () => {
    const control = [...document.querySelectorAll('.gro-page [data-gro-back]')].find(button => !button.closest('[inert]') && button.offsetParent !== null);
    control?.click();
    return Boolean(control);
};

const saved = (key, fallback) => {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const keep = (key, value) => {
    try { localStorage.setItem(key, value); } catch {}
};

// The shops the list is sorted for, kept on this device: a phone may close the app between two shops.
const SORTED = 'familyhub:groceries-sorted-shops';
export function sortedShops() {
    const shops = saved(SORTED, []);
    return Array.isArray(shops) ? shops.filter(id => typeof id === 'string') : [];
}
export function keepSortedShops(shops) {
    keep(SORTED, JSON.stringify(shops));
}

// Recipes that are not saved yet stay on this device, for each profile on its own.
const DRAFTS = profile => `familyhub:recipe-drafts:${profile}`;
export function drafts(profile) {
    const recipes = saved(DRAFTS(profile), []);
    return Array.isArray(recipes) ? JSON.stringify(recipes) : '[]';
}
export function keepDrafts(profile, recipes) {
    if (recipes === '[]') try { localStorage.removeItem(DRAFTS(profile)); } catch {}
    else keep(DRAFTS(profile), recipes);
}

// The list and the ticks that are still on their way, for a shop without signal, for each profile on its own.
const LIST = profile => `familyhub:groceries-list:${profile}`;
export function keptList(profile) {
    return JSON.stringify(saved(LIST(profile), null) ?? '') === '""' ? '' : localStorage.getItem(LIST(profile));
}
export function keepList(profile, list) {
    keep(LIST(profile), list);
}

// Where this device shops (its nearest branches and the one that is open), for each profile on its own. Never a position.
const PLACE = profile => `familyhub:groceries-place:${profile}`;
export function keptPlace(profile) {
    return saved(PLACE(profile), null) ? localStorage.getItem(PLACE(profile)) : '';
}
export function keepPlace(profile, place) {
    keep(PLACE(profile), place);
}

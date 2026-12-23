// Groceries (17 Dec 2026): a ticked item moves to the basket, so focus goes to the row that takes its place and the
// page stays still (lesson, 16 Dec 2026). Only when focus was on the moved control or fell to the page.
export function focusSuccessor(movedId, successorId) {
    const active = document.activeElement;
    if (active && active !== document.body && active.id !== movedId) return;
    document.getElementById(successorId)?.focus({preventScroll: true});
}

// A page change inside Groceries (opening a recipe, going back) moves focus to its heading or the row it came from.
export function focus(id) {
    document.getElementById(id)?.focus({preventScroll: false});
}

// The shops the list is sorted for, kept on this device: a phone may close the app between two shops.
const SORTED = 'familyhub:groceries-sorted-shops';
export function sortedShops() {
    try {
        const saved = JSON.parse(localStorage.getItem(SORTED));
        return Array.isArray(saved) ? saved.filter(id => typeof id === 'string') : [];
    } catch { return []; }
}
export function keepSortedShops(shops) {
    try { localStorage.setItem(SORTED, JSON.stringify(shops)); } catch {}
}

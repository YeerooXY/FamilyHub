// Special days: the letters that fit the word, and the arrow keys in the month.
export function bind(page) {
    // Only letters reach the word, without their accents, so the tiles show what will be saved.
    page.addEventListener('input', event => {
        const field = event.target;
        if (!field.matches('[data-dw-word]')) return;
        const word = field.value.normalize('NFD').replace(/[^a-z]/gi, '').slice(0, 5);
        if (word === field.value) return;
        const caret = Math.max(0, field.selectionStart - (field.value.length - word.length));
        field.value = word;
        field.setSelectionRange(caret, caret);
    }, {capture: true});

    // One day of the month takes part in Tab: the one that had the focus last.
    const days = () => [...page.querySelectorAll('.dw-plan-month button')];
    page.addEventListener('focusin', event => {
        if (event.target.matches('.dw-plan-month button')) for (const day of days()) day.tabIndex = day === event.target ? 0 : -1;
    });
    const steps = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7};
    page.addEventListener('keydown', event => {
        const step = steps[event.key];
        if (!step || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !event.target.matches('.dw-plan-month button')) return;
        event.preventDefault();
        const all = days();
        all[all.indexOf(event.target) + step]?.focus();
    });
}

const bindings = new WeakMap();
const visible = node => node.getClientRects().length > 0;
const selected = group => group?.querySelector('[aria-pressed=true]') ?? group?.querySelector('button');

const centre = (button, behavior = 'instant') => {
    const rail = button?.closest('.lb-rail');
    if (rail) rail.scrollTo({left: button.offsetLeft - (rail.clientWidth - button.offsetWidth) / 2, behavior: familyhub.motionOff() ? 'instant' : behavior});
};

export async function bindLeaderboard(screen, receiver) {
    if (!screen) return;
    const phone = matchMedia('(max-width: 720px)');
    const television = matchMedia('(min-width: 1920px)');
    const abort = new AbortController();
    bindings.set(screen, abort);
    const options = {signal: abort.signal};
    bindCrossfade(screen, abort.signal);
    const resize = async () => {
        const restore = screen.contains(document.activeElement);
        await receiver.invokeMethodAsync('ResizeLeaderboard', phone.matches);
        if (restore && document.activeElement === document.body)
            selected(screen.querySelector('[data-lb-group=categories]'))?.focus({preventScroll: true});
    };
    phone.addEventListener('change', resize, options);
    screen.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
        const current = event.target;
        if (current.closest('[role=menu],dialog')) return;
        const group = current.closest('[data-lb-group]');
        const type = group?.dataset.lbGroup;
        const horizontal = ['ArrowLeft', 'ArrowRight'].includes(event.key);
        const backward = ['ArrowLeft', 'ArrowUp'].includes(event.key);
        const step = backward ? -1 : 1;
        let next;
        if (group && horizontal) {
            const buttons = [...group.querySelectorAll('button:not(dialog *)')].filter(visible);
            const index = buttons.indexOf(current);
            if (index >= 0) next = buttons[(index + step + buttons.length) % buttons.length];
        } else if (television.matches) {
            const categories = screen.querySelector('[data-lb-group=categories]');
            const controls = screen.querySelector('[data-lb-group=controls] button:not(dialog *)');
            const rows = [...screen.querySelectorAll('[data-lb-row]')].filter(node => visible(node) && !node.closest('[inert]'));
            if (type === 'categories' && event.key === 'ArrowDown') next = controls ?? rows[0];
            else if (type === 'controls' && event.key === 'ArrowDown') next = rows[0];
            else if (type === 'controls' && event.key === 'ArrowUp') next = selected(categories);
            else if (current.matches('[data-lb-row]')) {
                if (event.key === 'ArrowLeft') next = selected(categories);
                else if (!horizontal) next = rows[rows.indexOf(current) + step] ?? (backward ? controls ?? selected(categories) : null);
            }
        }
        if (next) {
            event.preventDefault();
            next.focus();
        }
    }, options);
    screen.querySelector('.lb-rail').addEventListener('click', event => centre(event.target.closest('button'), 'smooth'), options);
    await resize();
}

function bindCrossfade(screen, signal) {
    const stage = screen.querySelector('#lb-results');
    const layer = stage.querySelector('.lb-transition-layer');
    const observer = new MutationObserver(mutations => {
        layer.replaceChildren();
        const previous = mutations.flatMap(mutation => [...mutation.removedNodes])
            .find(node => node.classList?.contains('lb-results-content'));
        const current = stage.querySelector(':scope > .lb-results-content');
        if (!previous || !current || familyhub.motionOff() ||
            previous.dataset.accountVersion !== current.dataset.accountVersion ||
            previous.dataset.private === 'true' || current.dataset.private === 'true') return;

        const outgoing = previous.cloneNode(true);
        outgoing.classList.add('lb-outgoing');
        for (const node of outgoing.querySelectorAll('[id]')) node.removeAttribute('id');
        const finish = event => { if (event.target === outgoing) outgoing.remove(); };
        outgoing.addEventListener('animationend', finish);
        outgoing.addEventListener('animationcancel', finish);
        layer.append(outgoing);
    });
    observer.observe(stage, {childList: true});
    signal.addEventListener('abort', () => observer.disconnect(), {once: true});
}

export function unbindLeaderboard(screen) {
    bindings.get(screen)?.abort();
    bindings.delete(screen);
}

// The pressed row on the first page is gone once its board opens. The board's button in the row of boards takes the focus.
export function focusBoard(board) {
    const button = document.getElementById('lb-board-' + board);
    button?.focus({preventScroll: true});
    centre(button, 'smooth');
}

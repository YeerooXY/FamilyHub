function reveal(element) {
    const row = element.closest('[data-qp-shelf]');
    if (!row) return;
    const scroller = element.closest('.qp-shelf-items, .qp-ghosts');
    if (!scroller) return;
    const rowBox = scroller.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    const right = rowBox.right - 7;
    const left = rowBox.left + 7;
    const delta = box.left < left ? box.left - left : box.right > right ? box.right - right : 0;
    if (delta) scroller.scrollLeft += delta;
}

export function focusItem(id) {
    const item = document.getElementById(id);
    if (!item) return;
    reveal(item);
    item.focus({preventScroll:true});
    if (item.closest('.qp-stage')) item.scrollIntoView({block:'nearest', inline:'nearest', behavior:'instant'});
}

function visibleItems(row) {
    return [...row.querySelectorAll('[data-qp-item]')].filter(item => !item.closest('[hidden]'));
}

function handleKey(event, screen) {
    const {target, key} = event;
    const radio = target.closest('[role=radio]');
    if (radio && ['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'].includes(key)) {
        const group = [...radio.parentElement.querySelectorAll('[role=radio]')];
        const step = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;
        const next = group[(group.indexOf(radio) + group.length + step) % group.length];
        event.preventDefault();
        next.click();
        next.focus();
        return;
    }
    const row = target.closest('[data-qp-shelf], [data-qp-tray]');
    if (!row) return;
    if (key === 'Escape') {
        const close = document.getElementById('qp-cancel-artist-search');
        if (close) { event.preventDefault(); close.click(); }
        return;
    }
    const items = visibleItems(row);
    const item = target.closest('[data-qp-item]');
    const index = items.indexOf(item);
    if (index < 0) return;
    const inTray = row.matches('[data-qp-tray]');
    const next = key === 'ArrowRight' ? items[index + 1] : key === 'ArrowLeft' ? items[index - 1] :
        key === 'ArrowDown' ? (inTray ? screen.querySelector('.qp-shelf [data-qp-item]') :
            screen.querySelector('.qp-options:not([inert]) input:not(:disabled)') || screen.querySelector('#qp-play')) :
        key === 'ArrowUp' ? (inTray ? screen.querySelector('.qp-mode [aria-checked=true]') :
            screen.querySelector('.qp-tray [data-qp-item]') || screen.querySelector('.qp-mode [aria-checked=true]')) : null;
    if (!next) return;
    event.preventDefault();
    reveal(next);
    next.focus({preventScroll:true});
}

function animateRows(screen) {
    const positions = new Map(), animations = new WeakMap();
    const artists = screen.querySelector('.qp-shelf-items');
    const update = () => {
        familyhub.updateShelf(artists.id);
        const css = getComputedStyle(screen);
        const duration = parseFloat(css.getPropertyValue('--qp-motion'));
        const easing = css.getPropertyValue('--qp-ease').trim();
        const kept = new Set();
        for (const list of screen.querySelectorAll('[data-qp-tracks],[data-qp-shelf],[data-qp-batch]')) {
            if (!list.getClientRects().length) continue;
            const children = list.matches('[data-qp-tracks]')
                ? [...list.children].filter(row => row.getClientRects().length) : visibleItems(list);
            const previous = positions.get(list);
            const next = new Map();
            for (const row of children) {
                const id = row.dataset.songId || row.id;
                if (!id) continue;
                const point = [row.offsetLeft, row.offsetTop];
                next.set(id, point);
                const from = previous?.get(id);
                if (!duration || !from || from[0] === point[0] && from[1] === point[1]) continue;
                const current = animations.get(row);
                const matrix = new DOMMatrixReadOnly(getComputedStyle(row).transform);
                current?.cancel();
                animations.set(row, row.animate([
                    {transform:`translate(${from[0] - point[0] + (current ? matrix.m41 : 0)}px,${from[1] - point[1] + (current ? matrix.m42 : 0)}px)`},
                    {transform:'translate(0,0)'}
                ], {duration, easing}));
            }
            positions.set(list, next);
            kept.add(list);
        }
        for (const list of positions.keys()) if (!kept.has(list)) positions.delete(list);
    };
    update();
    new MutationObserver(update).observe(screen, {
        subtree:true, childList:true, attributes:true, attributeFilter:['open', 'class']
    });
}

let unbindHeader, boundInstance;

export function bind(id, instance) {
    unbindHeader?.();
    boundInstance = instance;
    const screen = document.getElementById(id);
    if (!screen) return;
    const artists = screen.querySelector('.qp-shelf-items');
    familyhub.watchShelf(artists.id);
    screen.addEventListener('keydown', event => handleKey(event, screen));
    screen.addEventListener('focusin', event => reveal(event.target));
    const header = document.getElementById('search-form');
    const headerKeys = event => {
        if (!header.hasAttribute('data-qp-artist-mode')) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            const cancel = document.getElementById('qp-cancel-artist-search');
            if (cancel) cancel.click();
            else if (event.target.value) {
                event.target.value = '';
                event.target.dispatchEvent(new Event('input', {bubbles:true}));
            }
        }
        if (event.key === 'ArrowDown' && event.target.id === 'q') {
            const first = screen.querySelector('.qp-ghosts [data-qp-item]');
            if (!first) return;
            event.preventDefault();
            first.focus();
        }
    };
    header?.addEventListener('keydown', headerKeys);
    unbindHeader = () => header?.removeEventListener('keydown', headerKeys);
    screen.addEventListener('click', event => {
        const arrow = event.target.closest('.shelf-arrow');
        if (arrow) familyhub.scrollShelf(artists.id, Number(arrow.dataset.dir));
        if (event.target.closest('.qp-add:not([aria-disabled=true])')) focusItem('q');
        if (event.target.closest('[data-qp-retry]')) screen.querySelector('#qp-play').focus({preventScroll:true});
    });
    animateRows(screen);
}

export function unbind(instance) {
    if (instance !== boundInstance) return;
    unbindHeader?.();
    unbindHeader = undefined;
}

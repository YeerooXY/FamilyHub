function reveal(element) {
    const row = element.closest('[data-qp-shelf]');
    if (!row) return;
    const opening = row.querySelector('[data-qp-pill]');
    const scroller = opening ? row : element.closest('.qp-shelf-items');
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
    const row = item.closest('[data-qp-shelf]');
    if (row && row.dataset.scrollBeforeSearch !== undefined) {
        row.querySelector('.qp-shelf-items').scrollLeft = Number(row.dataset.scrollBeforeSearch);
        delete row.dataset.scrollBeforeSearch;
    }
    reveal(item);
    item.focus({preventScroll:true});
}

export function openSearch(id) {
    const input = document.getElementById(id);
    if (!input) return;
    reveal(input.closest('[data-qp-pill]'));
    const touch = matchMedia('(pointer:coarse)').matches || matchMedia('(any-hover:none)').matches;
    (touch ? input.parentElement.querySelector('[data-qp-close-add]') : input).focus({preventScroll:true});
}

function visibleItems(row) {
    return [...row.querySelectorAll('[data-qp-item]')].filter(item => !item.closest('[inert]'));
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
    const row = target.closest('[data-qp-shelf]');
    if (!row && key === 'ArrowUp' && target.matches('.qp-switches input:first-child')) {
        event.preventDefault();
        screen.querySelector('#qp-artists-add, [data-qp-close-add]')?.focus();
        return;
    }
    if (!row) return;
    if (key === 'Escape') {
        const close = row.querySelector('[data-qp-close-add]');
        if (close) { event.preventDefault(); close.click(); }
        return;
    }
    const items = visibleItems(row);
    const item = target.closest('[data-qp-item]');
    const index = items.indexOf(item);
    const pill = row.querySelector('[data-qp-pill]');
    let next;
    if (pill?.contains(target) && key === 'ArrowDown') next = row.querySelector('.qp-ghosts:not([inert]) [data-qp-item]');
    if (index >= 0 && key === 'ArrowRight') {
        next = items[index + 1];
        if (pill && (!next || next.closest('.qp-ghosts')) && !item.closest('.qp-ghosts')) next = pill.querySelector('input');
    }
    if (index >= 0 && key === 'ArrowLeft') {
        next = items[index - 1];
        if (pill && item.closest('.qp-ghosts') && !next?.closest('.qp-ghosts')) next = pill.querySelector('input');
    }
    if (index >= 0 && key === 'ArrowDown') {
        event.preventDefault();
        screen.querySelector('.qp-switches input')?.focus();
        return;
    }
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
        for (const list of screen.querySelectorAll('[data-qp-tracks],[data-qp-shelf]')) {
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

export function bind(id) {
    const screen = document.getElementById(id);
    if (!screen) return;
    const artists = screen.querySelector('.qp-shelf-items');
    familyhub.watchShelf(artists.id);
    screen.addEventListener('keydown', event => handleKey(event, screen));
    screen.addEventListener('focusin', event => reveal(event.target));
    screen.addEventListener('click', event => {
        const arrow = event.target.closest('.shelf-arrow');
        if (arrow) familyhub.scrollShelf(artists.id, Number(arrow.dataset.dir));
        const row = event.target.closest('.qp-add')?.closest('[data-qp-shelf]');
        if (row) row.dataset.scrollBeforeSearch = row.querySelector('.qp-shelf-items').scrollLeft;
        if (event.target.closest('[data-qp-retry]')) screen.querySelector('#qp-play').focus({preventScroll:true});
    });
    const filters = screen.querySelector('#qp-filters');
    filters.addEventListener('click', () => familyhub.showDialog('qp-filter-sheet', 'qp-filter-close', filters.id));
    const opener = screen.querySelector('#qp-queue-open');
    const open = () => familyhub.showDialog('qp-queue', 'qp-queue-close', opener.id);
    opener.addEventListener('click', open);
    let start;
    opener.addEventListener('pointerdown', event => {
        start = event.clientY;
        opener.setPointerCapture(event.pointerId);
    });
    opener.addEventListener('pointerup', event => {
        if (start - event.clientY > 24) open();
        start = undefined;
    });
    opener.addEventListener('pointercancel', () => { start = undefined; });
    animateRows(screen);
}

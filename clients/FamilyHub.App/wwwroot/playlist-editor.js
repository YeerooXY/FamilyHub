// Playlist editor: dragging songs into order, and text that offers More only when it is cut off.
(() => {
    customElements.define('clamped-text', class extends HTMLElement {
        // The app fills the element in after placing it on the page.
        connectedCallback() { queueMicrotask(() => this.watch()); }
        watch() {
            const text = this.querySelector('p');
            if (!text || !this.isConnected) return;
            const measure = () => { if (!this.hasAttribute('data-open')) this.toggleAttribute('data-overflows', text.scrollHeight > text.clientHeight + 1); };
            this.resize = new ResizeObserver(measure);
            this.resize.observe(text);
            this.changes = new MutationObserver(measure);
            this.changes.observe(text, {characterData:true, childList:true, subtree:true});
        }
        disconnectedCallback() { this.resize?.disconnect(); this.changes?.disconnect(); }
    });

    const ROW = 60, EDGE = 48;
    window.familyhub.bindSongOrder = (id, reference) => {
        const list = document.getElementById(id);
        if (!list) return;
        const move = (row, to) => reference.invokeMethodAsync('MoveSong', row.dataset.key, to).catch(() => {});

        list.addEventListener('keydown', event => {
            const step = {ArrowUp:-1, ArrowDown:1}[event.key];
            const row = step && event.target.closest('.pe-grip')?.closest('.pe-row');
            if (!row) return;
            event.preventDefault();
            event.stopPropagation();
            move(row, +row.dataset.position + step);
        });

        list.addEventListener('pointerdown', event => {
            const grip = event.target.closest('.pe-grip'), row = grip?.closest('.pe-row');
            if (!row || event.button) return;
            event.preventDefault();
            grip.focus({preventScroll:true});
            grip.setPointerCapture(event.pointerId);
            const from = +row.dataset.position, startY = event.clientY, startScroll = list.scrollTop;
            let to = from, y = startY, frame;
            list.classList.add('is-sorting');
            row.classList.add('is-moving');
            // Rows are drawn only while on screen, so their places are worked out from the position each one carries.
            const draw = () => {
                const box = list.getBoundingClientRect();
                if (y < box.top + EDGE) list.scrollTop -= 8;
                else if (y > box.bottom - EDGE) list.scrollTop += 8;
                const offset = y - startY + list.scrollTop - startScroll;
                to = Math.max(0, from + Math.round(offset / ROW));
                row.style.translate = `0 ${offset}px`;
                for (const other of list.querySelectorAll('.pe-row')) {
                    if (other === row) continue;
                    const place = +other.dataset.position;
                    const shift = place > from && place <= to ? -ROW : place < from && place >= to ? ROW : 0;
                    other.style.translate = shift ? `0 ${shift}px` : '';
                }
                frame = requestAnimationFrame(draw);
            };
            const follow = moved => { y = moved.clientY; };
            const finish = drop => {
                cancelAnimationFrame(frame);
                grip.removeEventListener('pointermove', follow);
                grip.removeEventListener('pointerup', finish);
                grip.removeEventListener('pointercancel', finish);
                list.classList.remove('is-sorting');
                row.classList.remove('is-moving');
                for (const other of list.querySelectorAll('.pe-row')) other.style.translate = '';
                if (drop.type === 'pointerup' && to !== from) move(row, to);
            };
            grip.addEventListener('pointermove', follow);
            grip.addEventListener('pointerup', finish);
            grip.addEventListener('pointercancel', finish);
            frame = requestAnimationFrame(draw);
        });
    };
})();

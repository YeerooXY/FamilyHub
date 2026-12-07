// Lift header: marks when the page has scrolled (data-scrolled) and which way it last moved (data-dir), so CSS can compact
// the sticky header on the way down and bring the panel handle back on the way up. One passive listener, one frame per change.
window.fitLift = (() => {
    const watched = new Map();
    function scroller(element) {
        for (let node = element.parentElement; node; node = node.parentElement) {
            const style = getComputedStyle(node);
            if (/(auto|scroll)/.test(style.overflowY)) return node;
        }
        return window;
    }
    const position = target => target === window ? window.scrollY : target.scrollTop;
    return {
        watch(id) {
            const header = document.getElementById(id);
            if (!header || watched.has(id)) return;
            const target = scroller(header);
            let last = position(target), queued = false;
            const update = () => {
                queued = false;
                const now = position(target);
                header.dataset.scrolled = now > 24 ? "true" : "false";
                if (Math.abs(now - last) > 6) { header.dataset.dir = now < last ? "up" : "down"; last = now; }
            };
            const onScroll = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
            target.addEventListener("scroll", onScroll, { passive: true });
            // Pulling the handle down opens the panel, like a tap.
            let pull = null;
            const down = event => { const handle = event.target.closest?.(".fit-handle"); if (handle) pull = { y: event.clientY, handle }; };
            const move = event => {
                if (!pull || event.clientY - pull.y < 18) return;
                if (pull.handle.getAttribute("aria-expanded") !== "true") pull.handle.click();
                pull = null;
            };
            const up = () => { pull = null; };
            header.addEventListener("pointerdown", down);
            window.addEventListener("pointermove", move, { passive: true });
            window.addEventListener("pointerup", up);
            watched.set(id, () => {
                target.removeEventListener("scroll", onScroll);
                header.removeEventListener("pointerdown", down);
                window.removeEventListener("pointermove", move);
                window.removeEventListener("pointerup", up);
            });
            update();
        },
        unwatch(id) { watched.get(id)?.(); watched.delete(id); }
    };
})();

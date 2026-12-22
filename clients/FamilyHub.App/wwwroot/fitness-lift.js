// Records headers: marks when the page has scrolled (data-scrolled) and which way it last moved (data-dir). One passive listener, one frame per change.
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
            watched.set(id, () => {
                target.removeEventListener("scroll", onScroll);
            });
            update();
        },
        unwatch(id) { watched.get(id)?.(); watched.delete(id); }
    };
})();

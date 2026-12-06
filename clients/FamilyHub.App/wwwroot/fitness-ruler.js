// A ruler scroller: drag or swipe a scale under a fixed marker. The value is read from the scroll position.
window.familyhub = window.familyhub || {};
window.familyhub.ruler = {
    init(element, ref, min, max, step, value, unit) {
        const px = Number(element.dataset.px) || 12;
        const toValue = left => Math.min(max, Math.max(min, min + Math.round(left / px) * step));
        const toLeft = v => ((v - min) / step) * px;
        let timer = 0, silent = false, last = value, current = value;
        const decimals = String(step).includes(".") ? String(step).split(".")[1].length : 0;
        const show = v => { element.setAttribute("aria-valuenow", v.toFixed(decimals)); element.setAttribute("aria-valuetext", v.toFixed(decimals) + " " + unit);
            element.closest(".fit-ruler").querySelector("[data-ruler-value]").textContent = v.toFixed(decimals); };
        const place = v => { current = v; silent = true; element.scrollLeft = toLeft(v); show(v); setTimeout(() => { silent = false; }, 200); };
        element.addEventListener("scroll", () => {
            if (silent) return;
            const v = toValue(element.scrollLeft); current = v; show(v);
            clearTimeout(timer);
            timer = setTimeout(() => { if (v !== last) { last = v; ref.invokeMethodAsync("RulerChanged", v); } }, 140);
        }, { passive: true });
        element.addEventListener("keydown", event => {
            const big = event.shiftKey || event.key === "PageUp" || event.key === "PageDown";
            const sign = ["ArrowRight", "ArrowUp", "PageUp"].includes(event.key) ? 1 : ["ArrowLeft", "ArrowDown", "PageDown"].includes(event.key) ? -1 : 0;
            if (!sign) return;
            event.preventDefault();
            const v = Math.min(max, Math.max(min, Math.round((current + sign * (big ? 10 : 1) * step) / step) * step)); place(v); last = v; ref.invokeMethodAsync("RulerChanged", v);
        });
        element._place = place;
        place(value);
        element.dataset.ready = "true";
    },
    set(element, value) { element?._place?.(value); }
};

// Focuses the element again only when focus is still on the page body or on something that is no longer visible.
window.familyhub.focusUnlessMoved = id => {
    const active = document.activeElement;
    const target = document.getElementById(id);
    if (!target || active === target) return;
    if (active === document.body || !active || !active.getClientRects().length) target.focus({preventScroll: true});
};

// A ruler scroller: drag or swipe a scale under a fixed marker. The value is read from the scroll position.
window.familyhub = window.familyhub || {};
window.familyhub.ruler = {
    init(element, ref, min, max, step, value, unit, vertical) {
        const px = Number(element.dataset.px) || 12;
        // Horizontal: the value grows to the right. Vertical: it grows upwards, so the top of the scale is the maximum.
        const toValue = vertical ? top => Math.min(max, Math.max(min, max - Math.round(top / px) * step)) : left => Math.min(max, Math.max(min, min + Math.round(left / px) * step));
        const toLeft = vertical ? v => ((max - v) / step) * px : v => ((v - min) / step) * px;
        const offset = () => vertical ? element.scrollTop : element.scrollLeft;
        let timer = 0, frame = 0, silent = false, last = value, current = value;
        const decimals = String(step).includes(".") ? String(step).split(".")[1].length : 0;
        const show = v => { element.setAttribute("aria-valuenow", v.toFixed(decimals)); element.setAttribute("aria-valuetext", v.toFixed(decimals) + " " + unit);
            element.closest(".fit-ruler").querySelector("[data-ruler-value]").textContent = v.toFixed(decimals); };
        const place = v => { current = v; silent = true; if (vertical) element.scrollTop = toLeft(v); else element.scrollLeft = toLeft(v); show(v); setTimeout(() => { silent = false; }, 200); };
        element.addEventListener("scroll", () => {
            if (silent) return;
            const v = toValue(offset()); current = v; show(v);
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

// A wheel picker: a column of rows that snap under a fixed band. The chosen row is read from the scroll position.
window.familyhub.wheel = {
    init(element, ref, index) {
        const row = () => element.querySelector("li")?.offsetHeight || 48;
        const count = () => Number(element.dataset.count) || 1;
        let timer = 0, frame = 0, silent = false, last = index, current = index;
        const mark = i => { element.querySelectorAll("li").forEach((item, at) => { if (at === i) item.dataset.now = "true"; else delete item.dataset.now; });
            element.setAttribute("aria-valuenow", i); element.setAttribute("aria-valuetext", element.querySelectorAll("li")[i]?.textContent || ""); };
        // The rows sit on a drum: the further a row is from the centre, the more it tilts, shrinks and fades.
        const curve = () => {
            const r = row(), c = element.scrollTop / r, items = element.children, k = parseFloat(element.closest("[data-curve]")?.dataset.curve) || 0.42, radius = r / k;
            for (let i = Math.max(0, Math.floor(c) - 6); i <= Math.min(items.length - 1, Math.ceil(c) + 6); i++) {
                const d = i - c, angle = Math.max(-1.35, Math.min(1.35, d * k)), item = items[i];
                item.style.transform = `translateY(${(radius * Math.sin(angle) - d * r).toFixed(1)}px) perspective(500px) rotateX(${(-angle * 57.3).toFixed(1)}deg) scale(${(1 - Math.min(0.3, Math.abs(angle) * 0.2) * (k > 0.5 ? 1 : 0)).toFixed(2)})`;
                item.style.opacity = Math.max(0, 1 - Math.pow(Math.abs(d) / 3.4, 1.6)).toFixed(2);
            }
        };
        const place = i => { current = Math.max(0, Math.min(count() - 1, i)); silent = true; element.scrollTop = current * row(); mark(current); curve(); setTimeout(() => { silent = false; }, 200); };
        element.addEventListener("scroll", () => {
            if (silent) return;
            if (!frame) frame = requestAnimationFrame(() => { frame = 0; curve(); });
            const i = Math.max(0, Math.min(count() - 1, Math.round(element.scrollTop / row())));
            if (i !== current) { current = i; mark(i); }
            clearTimeout(timer);
            timer = setTimeout(() => { if (i !== last) { last = i; ref.invokeMethodAsync("WheelChanged", i); } }, 140);
        }, { passive: true });
        element.addEventListener("keydown", event => {
            const jump = { ArrowUp: -1, ArrowDown: 1, PageUp: -5, PageDown: 5, Home: -1e6, End: 1e6 }[event.key];
            if (!jump) return;
            event.preventDefault();
            const i = Math.max(0, Math.min(count() - 1, current + jump)); place(i); last = i; ref.invokeMethodAsync("WheelChanged", i);
        });
        element._place = place;
        place(index);
        element.dataset.ready = "true";
    },
    set(element, index) { element?._place?.(index); }
};

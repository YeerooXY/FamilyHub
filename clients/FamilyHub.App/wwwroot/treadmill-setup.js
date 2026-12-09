window.treadmillSetup = (() => {
    const bindings = new WeakMap();
    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    const tv = matchMedia("(min-width: 1920px)");

    function moveFocus(root, current, key) {
        const axis = key === "ArrowLeft" || key === "ArrowRight" ? "x" : "y";
        const direction = key === "ArrowRight" || key === "ArrowDown" ? 1 : -1;
        const center = node => {
            const box = node.getBoundingClientRect();
            return {x: box.left + box.width / 2, y: box.top + box.height / 2};
        };
        const here = center(current);
        const across = axis === "x" ? "y" : "x";
        const scope = current.closest(".tm-dropdown") || root;
        let next = null, best = Infinity;
        for (const candidate of scope.querySelectorAll("button:not([aria-disabled=true]), input, .tm-plot")) {
            if (candidate === current || !candidate.getClientRects().length || candidate.closest(".tm-section-strip")) continue;
            const there = center(candidate);
            const forward = direction * (there[axis] - here[axis]);
            if (forward < 1) continue;
            const score = forward + 3 * Math.abs(there[across] - here[across]);
            if (score < best) { next = candidate; best = score; }
        }
        next?.focus({preventScroll: true});
        return Boolean(next);
    }

    return {
        bind(plot, dotnet) {
            if (!plot || bindings.has(plot)) return;
            const controller = new AbortController();
            const listen = (element, type, callback, options) =>
                element.addEventListener(type, callback, {...options, signal: controller.signal});
            const root = plot.closest(".tm-setup");
            const pointers = new Map();
            let cursor = 0, offset = 0, span = 1, inFlight = false, pending = null;
            const sync = () => {
                if (inFlight) return;
                cursor = Number(plot.dataset.time);
                offset = Number(plot.dataset.offset);
                span = Number(plot.dataset.span);
            };
            const send = async () => {
                if (inFlight || !pending || controller.signal.aborted) return;
                inFlight = true;
                const values = pending;
                pending = null;
                try { await dotnet.invokeMethodAsync("Inspect", ...values); } catch { }
                inFlight = false;
                send();
            };
            const publish = () => { pending = [cursor, offset, span]; send(); };
            const ratio = clientX => {
                const rect = plot.getBoundingClientRect();
                return clamp((clientX - rect.left) / rect.width, 0, 1);
            };
            const zoom = (factor, from, to = from) => {
                const anchor = offset + span * from;
                span = clamp(span * factor, 1 / 16, 1);
                offset = clamp(anchor - span * to, 0, 1 - span);
                cursor = clamp(cursor, offset, offset + span);
                publish();
            };

            listen(plot, "pointerdown", event => {
                if (event.button !== 0 || plot.hasAttribute("data-empty") || pointers.size >= 2) return;
                if (pointers.size === 0) sync();
                plot.focus({preventScroll: true});
                plot.setPointerCapture(event.pointerId);
                const x = ratio(event.clientX);
                pointers.set(event.pointerId, {x, y: event.clientY, clientX: event.clientX});
                if (pointers.size === 1) { cursor = offset + x * span; publish(); }
            });
            listen(plot, "pointermove", event => {
                const old = pointers.get(event.pointerId);
                if (!old) return;
                const x = ratio(event.clientX);
                const next = {x, y: event.clientY, clientX: event.clientX};
                pointers.set(event.pointerId, next);
                if (pointers.size === 2) {
                    const other = [...pointers.entries()].find(([id]) => id !== event.pointerId)[1];
                    const distance = point => Math.hypot(point.clientX - other.clientX, point.y - other.y);
                    if (distance(next) > 4 && distance(old) > 4) {
                        zoom(distance(old) / distance(next), (old.x + other.x) / 2, (next.x + other.x) / 2);
                    }
                } else {
                    if (span < 1) offset = clamp(offset + (old.x - x) * span, 0, 1 - span);
                    cursor = offset + x * span;
                    publish();
                }
            });
            for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
                listen(plot, type, event => pointers.delete(event.pointerId));
            }
            listen(plot, "wheel", event => {
                if (!event.ctrlKey || plot.hasAttribute("data-empty")) return;
                event.preventDefault();
                sync();
                zoom(Math.exp(clamp(event.deltaY, -500, 500) * .003), ratio(event.clientX));
            }, {passive: false});

            listen(root, "keydown", event => {
                const key = event.key;
                if (event.target === plot && !plot.hasAttribute("data-empty")) {
                    sync();
                    if (key === "+" || key === "=" || key === "-") {
                        event.preventDefault();
                        zoom(key === "-" ? 1.5 : 1 / 1.5, (cursor - offset) / span);
                        return;
                    }
                    const move = key === "ArrowLeft" || (!tv.matches && key === "ArrowDown") ? -1
                        : key === "ArrowRight" || (!tv.matches && key === "ArrowUp") ? 1 : 0;
                    if (move && !(tv.matches && move > 0 && cursor >= 1)) {
                        event.preventDefault();
                        cursor = clamp(cursor + move * .025 * span, 0, 1);
                        if (cursor < offset) offset = cursor;
                        if (cursor > offset + span) offset = cursor - span;
                        publish();
                        return;
                    }
                    if (tv.matches && key === "ArrowDown") {
                        root.querySelector(".tm-section-row button")?.focus({preventScroll: true});
                        event.preventDefault();
                        return;
                    }
                }
                if (tv.matches && key === "ArrowLeft" && event.target.id === "tm-section-select") {
                    plot.focus({preventScroll: true});
                    event.preventDefault();
                    return;
                }
                if (tv.matches && key.startsWith("Arrow") && event.target.tagName !== "INPUT" && moveFocus(root, event.target, key)) {
                    event.preventDefault();
                }
            });
            bindings.set(plot, controller);
        },
        unbind(plot) {
            bindings.get(plot)?.abort();
            bindings.delete(plot);
        }
    };
})();

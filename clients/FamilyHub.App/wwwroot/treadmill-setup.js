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

    function samples(curve) {
        const points = curve.match(/-?[\d.]+/g).map(Number);
        let x0 = points[0], y0 = points[1], end = 7;
        return Array.from({length: 129}, (_, index) => {
            const x = index * 100 / 128;
            while (x > points[end - 1] && end + 6 < points.length) {
                x0 = points[end - 1];
                y0 = points[end];
                end += 6;
            }
            const t = clamp((x - x0) / (points[end - 1] - x0), 0, 1);
            return y0 + (points[end] - y0) * t * t * (3 - 2 * t);
        });
    }

    function sectionBoundary(id, order, surviving) {
        const ids = [...order.keys()];
        const index = ids.indexOf(id);
        const before = ids.slice(0, index).reverse().find(key => surviving.has(key));
        if (before !== undefined) {
            const {left, width} = surviving.get(before);
            return `calc(${left} + ${width})`;
        }
        const after = ids.slice(index + 1).find(key => surviving.has(key));
        return surviving.get(after)?.left ?? "0%";
    }

    function animateChart(preview, signal) {
        const motion = matchMedia("(prefers-reduced-motion: reduce)");
        const strip = preview.querySelector(".tm-strip-ghosts");
        const plot = preview.querySelector(".tm-plot");
        const axis = preview.querySelector(".tm-x-axis");
        const axisGhosts = axis.querySelector(".tm-axis-ghosts");
        const paths = [...preview.querySelectorAll("path[data-curve]")];
        const animationOptions = {duration: 380, easing: "cubic-bezier(.25,.75,.3,1)"};
        const read = () => ({
            total: Number(preview.dataset.duration),
            view: plot.dataset.offset + "/" + plot.dataset.span,
            blocks: new Map([...preview.querySelectorAll("[data-section]")].map(node => [node.dataset.section, {
                node, copy: node.cloneNode(true), left: node.style.getPropertyValue("--tm-left"), width: node.style.getPropertyValue("--tm-width")
            }])),
            ticks: [...axis.querySelectorAll(":scope > span .roll-sr")].map(node => node.textContent),
            curves: paths.map(path => path.dataset.curve)
        });
        let previous = read(), frame = 0, drawn = previous.curves.map(samples);
        const running = new Set();
        const play = (node, frames, after) => {
            const animation = node.animate(frames, animationOptions);
            running.add(animation);
            animation.onfinish = () => { running.delete(animation); after?.(); };
        };
        function cancel() {
            cancelAnimationFrame(frame);
            running.forEach(animation => animation.cancel());
            running.clear();
            strip.replaceChildren();
            axisGhosts.replaceChildren();
        }
        function snap(curves) {
            paths.forEach((path, i) => path.setAttribute("d", curves[i]));
            drawn = curves.map(samples);
        }
        motion.addEventListener("change", () => {
            if (!motion.matches) return;
            cancel();
            snap(previous.curves);
        }, {signal});

        const observer = new MutationObserver(records => {
            if (!records.some(({target}) => target === preview || target === plot ||
                target.parentElement?.closest(".tm-strip-block[data-section], .tm-x-axis > span") ||
                target.matches?.(".tm-section-strip, .tm-strip-block[data-section], path[data-curve]"))) return;
            const next = read();
            const panning = next.view !== previous.view;
            const geometry = state => [...state.blocks].map(([key, {left, width}]) => [key, left, width]);
            const changed = JSON.stringify(geometry(previous)) !== JSON.stringify(geometry(next));
            const curvesChanged = next.curves.some((curve, i) => curve !== previous.curves[i]);
            if (panning || changed || curvesChanged) {
                const starts = new Map([...previous.blocks].map(([id, box]) => {
                    const active = box.node.isConnected && box.node.getAnimations().some(a => running.has(a));
                    const style = active ? getComputedStyle(box.node) : null;
                    return [id, style ? {left: style.left, width: style.width} : box];
                }));
                cancel();
                if (panning || motion.matches) {
                    snap(next.curves);
                } else {
                    if (changed) {
                        for (const [id, box] of next.blocks) {
                            const from = starts.get(id) ?? {left: sectionBoundary(id, next.blocks, starts), width: "0%"};
                            play(box.node, [{left: from.left, width: from.width}, {left: box.left, width: box.width}]);
                        }
                        for (const [id, box] of previous.blocks) {
                            if (next.blocks.has(id)) continue;
                            const ghost = box.copy;
                            ghost.removeAttribute("data-section");
                            ghost.tabIndex = -1;
                            ghost.inert = true;
                            strip.append(ghost);
                            const from = starts.get(id);
                            play(ghost, [{left: from.left, width: from.width}, {left: sectionBoundary(id, previous.blocks, next.blocks), width: "0%"}], () => ghost.remove());
                        }
                    }
                    if (next.total !== previous.total) {
                        previous.ticks.forEach((label, index) => {
                            const tick = document.createElement("span");
                            tick.textContent = label;
                            const fraction = index / (previous.ticks.length - 1);
                            const left = fraction * 100;
                            axisGhosts.append(tick);
                            play(tick, [
                                {left: left + "%", translate: -left + "%", opacity: 1},
                                {left: clamp(left * previous.total / Math.max(1, next.total), 0, 100) + "%", translate: -left + "%", opacity: 0}
                            ], () => tick.remove());
                        });
                        axis.querySelectorAll(":scope > span").forEach(tick => play(tick, [{opacity: 0}, {opacity: 1}]));
                    }
                    const target = next.curves.map(samples);
                    const from = drawn;
                    const started = performance.now();
                    const render = timestamp => {
                        const t = clamp((timestamp - started) / animationOptions.duration, 0, 1);
                        const mix = 1 - (1 - t) ** 3;
                        drawn = target.map((ys, i) => ys.map((y, j) => from[i][j] + (y - from[i][j]) * mix));
                        paths.forEach((path, i) => {
                            const curve = drawn[i].map((y, j) => `${j * 100 / 128},${y.toFixed(3)}`).join(" ");
                            path.setAttribute("d", t === 1 ? next.curves[i] : "M " + curve);
                        });
                        if (t < 1) frame = requestAnimationFrame(render);
                    };
                    render(started);
                }
            }
            previous = next;
        });
        observer.observe(preview, {subtree: true, childList: true, characterData: true,
            attributes: true, attributeFilter: ["style", "data-curve", "data-duration", "data-offset", "data-span"]});
        signal.addEventListener("abort", () => { observer.disconnect(); cancel(); }, {once: true});
    }

    return {
        bind(plot, dotnet) {
            if (!plot || bindings.has(plot)) return;
            const controller = new AbortController();
            const listen = (element, type, callback, options) =>
                element.addEventListener(type, callback, {...options, signal: controller.signal});
            const root = plot.closest(".tm-setup, .tm-stage");
            animateChart(plot.closest(".tm-preview"), controller.signal);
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
                    const sectionControl = root.querySelector(".tm-section-row button");
                    if (tv.matches && key === "ArrowDown" && sectionControl) {
                        sectionControl.focus({preventScroll: true});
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

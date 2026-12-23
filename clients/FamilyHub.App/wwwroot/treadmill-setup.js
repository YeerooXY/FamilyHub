window.treadmillSetup = (() => {
    const bindings = new WeakMap();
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
        const scope = current.closest(".tm-section-sheet") || root;
        let next = null, best = Infinity;
        for (const candidate of scope.querySelectorAll("button:not([aria-disabled=true]), input")) {
            if (candidate === current || !candidate.getClientRects().length) continue;
            const there = center(candidate);
            const forward = direction * (there[axis] - here[axis]);
            if (forward < 1) continue;
            const score = forward + 3 * Math.abs(there[across] - here[across]);
            if (score < best) { next = candidate; best = score; }
        }
        next?.focus({preventScroll: true});
        return Boolean(next);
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

    // A new section grows from the boundary it was added at, and a removed one closes toward the sections that stay.
    function animateSections(bars, signal) {
        const motion = matchMedia("(prefers-reduced-motion: reduce)");
        const ghosts = bars.querySelector(".tm-strip-ghosts");
        const read = () => new Map([...bars.querySelectorAll("[data-section]")].map(node => [node.dataset.section, {
            node, copy: node.cloneNode(true), left: node.style.getPropertyValue("--tm-left"), width: node.style.getPropertyValue("--tm-width")
        }]));
        let previous = read();
        const running = new Set();
        const play = (node, frames, after) => {
            const animation = node.animate(frames, {duration: 380, easing: "cubic-bezier(.25,.75,.3,1)"});
            running.add(animation);
            animation.onfinish = () => { running.delete(animation); after?.(); };
        };
        function cancel() {
            running.forEach(animation => animation.cancel());
            running.clear();
            ghosts.replaceChildren();
        }
        motion.addEventListener("change", () => { if (motion.matches) cancel(); }, {signal});
        const geometry = blocks => JSON.stringify([...blocks].map(([key, {left, width}]) => [key, left, width]));
        const observer = new MutationObserver(() => {
            const next = read();
            if (geometry(previous) !== geometry(next)) {
                const starts = new Map([...previous].map(([id, box]) => {
                    const active = box.node.isConnected && box.node.getAnimations().some(a => running.has(a));
                    const style = active ? getComputedStyle(box.node) : null;
                    return [id, style ? {left: style.left, width: style.width} : box];
                }));
                cancel();
                if (!motion.matches) {
                    for (const [id, box] of next) {
                        const from = starts.get(id) ?? {left: sectionBoundary(id, next, starts), width: "0%"};
                        play(box.node, [{left: from.left, width: from.width}, {left: box.left, width: box.width}]);
                    }
                    for (const [id, box] of previous) {
                        if (next.has(id)) continue;
                        const ghost = box.copy;
                        ghost.removeAttribute("data-section");
                        ghost.tabIndex = -1;
                        ghost.inert = true;
                        ghosts.append(ghost);
                        const from = starts.get(id);
                        play(ghost, [{left: from.left, width: from.width}, {left: sectionBoundary(id, previous, next), width: "0%"}], () => ghost.remove());
                    }
                }
            }
            previous = next;
        });
        observer.observe(bars, {subtree: true, childList: true, attributes: true, attributeFilter: ["style"]});
        signal.addEventListener("abort", () => { observer.disconnect(); cancel(); }, {once: true});
    }

    return {
        // The section bars of the setup screen, or the running screen itself; on a television both move focus with the arrows.
        bind(element) {
            if (!element || bindings.has(element)) return;
            const controller = new AbortController();
            const root = element.closest(".tm-setup, .tm-stage");
            if (element.querySelector(".tm-strip-ghosts")) animateSections(element, controller.signal);
            root.addEventListener("keydown", event => {
                if (tv.matches && event.key.startsWith("Arrow") && event.target.tagName !== "INPUT" && moveFocus(root, event.target, event.key)) event.preventDefault();
            }, {signal: controller.signal});
            bindings.set(element, controller);
        },
        unbind(element) {
            if (!element) return;
            bindings.get(element)?.abort();
            bindings.delete(element);
        }
    };
})();

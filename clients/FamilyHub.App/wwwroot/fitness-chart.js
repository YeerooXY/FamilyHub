// Cardio chart: drag a handle up or down to change that stretch's speed or incline. The pointer is captured on the chart, so
// the drag survives the re-render that moves the handle, and only one update is in flight at a time (the latest position wins).
window.fitChart = (() => {
    const bound = new Map();
    return {
        bind(id, dotnet) {
            const root = document.getElementById(id);
            const svg = root?.querySelector("svg");
            if (!svg || bound.has(id)) return;
            let drag = null, busy = false, pending = null;
            const chartY = event => {
                const point = svg.createSVGPoint();
                point.x = event.clientX; point.y = event.clientY;
                return point.matrixTransform(svg.getScreenCTM().inverse()).y;
            };
            const send = async () => {
                if (busy || pending === null || !drag) return;
                busy = true;
                const y = pending; pending = null;
                try { await dotnet.invokeMethodAsync("Drag", drag.index, drag.kind, y); } catch { }
                busy = false;
                send();
            };
            const down = event => {
                const hit = event.target.closest?.(".fit-chart-hit");
                if (!hit) return;
                event.preventDefault();
                drag = { index: Number(hit.dataset.i), kind: hit.dataset.kind, pointer: event.pointerId };
                svg.setPointerCapture(event.pointerId);
                pending = chartY(event);
                send();
            };
            const move = event => {
                if (!drag || event.pointerId !== drag.pointer) return;
                pending = chartY(event);
                send();
            };
            const up = event => {
                if (!drag || event.pointerId !== drag.pointer) return;
                drag = null; pending = null;
                dotnet.invokeMethodAsync("DragEnd").catch(() => { });
            };
            svg.addEventListener("pointerdown", down);
            svg.addEventListener("pointermove", move);
            svg.addEventListener("pointerup", up);
            svg.addEventListener("pointercancel", up);
            bound.set(id, () => {
                svg.removeEventListener("pointerdown", down);
                svg.removeEventListener("pointermove", move);
                svg.removeEventListener("pointerup", up);
                svg.removeEventListener("pointercancel", up);
            });
        },
        unbind(id) { bound.get(id)?.(); bound.delete(id); }
    };
})();

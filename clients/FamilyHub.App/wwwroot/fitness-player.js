// The music sheet floats over the screen (FitnessPlayerHandle). Its grab line sets the sheet's height: the player bar follows
// the finger, the queue rows fill the space below it, and it stays where it is let go, up to about half the screen. Pulling it 36 px past the bottom edge hides it
// and leaves the line; pulling the line up again brings it back. Arrow Up and Down move it from the keyboard. The height is
// kept between workouts. The click the browser sends after a drag is swallowed, so a drag never toggles twice.
window.fitPlayer = (() => {
    const root = document.documentElement, KEY = "fitness-player-lift", STEP = 32;
    let stop = null;
    const saved = () => { const value = Number(localStorage.getItem(KEY)); return Number.isFinite(value) && value > 0 ? value : 0; };
    return {
        attach(handle) {
            stop?.();
            const player = () => document.querySelector(".player-bar");
            const height = () => player()?.getBoundingClientRect().height ?? 0;
            const top = () => Math.max(0, Math.round(innerHeight * .5 - height()));
            // The sheet's rows fill the space between the player bar and the bottom edge; data-fit-rows marks that there is any.
            const place = lift => {
                root.style.setProperty("--fit-player-lift", `${Math.max(0, lift)}px`);
                root.style.setProperty("--fit-player-drop", `${Math.min(0, lift)}px`);
                if (lift > 4) root.dataset.fitRows = "true"; else delete root.dataset.fitRows;
            };
            const open = () => handle.getAttribute("aria-expanded") === "true";
            let lift = Math.min(saved(), top()), drag = null, quietUntil = 0;
            place(lift);
            const sized = new ResizeObserver(() => { root.style.setProperty("--fit-player-h", `${Math.round(height())}px`); });
            if (player()) sized.observe(player());
            root.style.setProperty("--fit-player-h", `${Math.round(height())}px`);
            const keep = value => { lift = Math.min(Math.max(0, value), top()); place(lift); try { localStorage.setItem(KEY, String(lift)); } catch { } };

            const down = event => { drag = { y: event.clientY, from: open() ? lift : -(height() + 16), moved: false }; handle.setPointerCapture?.(event.pointerId); };
            const move = event => {
                if (!drag) return;
                const pull = drag.y - event.clientY;
                if (!drag.moved && Math.abs(pull) < 6) return;
                drag.moved = true;
                root.dataset.fitPull = "true";
                place(Math.min(drag.from + pull, top()));
            };
            const up = event => {
                if (!drag) return;
                const { from, moved } = drag, now = Math.min(from + drag.y - event.clientY, top());
                drag = null;
                delete root.dataset.fitPull;
                if (!moved) return;
                quietUntil = performance.now() + 400;
                if (open() && now <= -36) { place(lift); quietUntil = 0; handle.click(); }
                else if (!open() && now > -(height() + 16) + 36) { keep(now); quietUntil = 0; handle.click(); }
                else if (open()) keep(now);
                else place(lift);
                quietUntil = performance.now() + 400;
            };
            const key = event => {
                if (!open() || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
                event.preventDefault();
                keep(lift + (event.key === "ArrowUp" ? STEP : -STEP));
            };
            const swallow = event => {
                if ((event.target === handle || handle.contains(event.target)) && performance.now() < quietUntil) {
                    event.preventDefault(); event.stopImmediatePropagation(); quietUntil = 0;
                }
            };
            const resized = () => place(lift = Math.min(lift, top()));
            handle.addEventListener("pointerdown", down);
            handle.addEventListener("pointermove", move);
            handle.addEventListener("pointerup", up);
            handle.addEventListener("pointercancel", up);
            handle.addEventListener("keydown", key);
            window.addEventListener("click", swallow, true);
            window.addEventListener("resize", resized);
            stop = () => {
                sized.disconnect();
                handle.removeEventListener("pointerdown", down);
                handle.removeEventListener("pointermove", move);
                handle.removeEventListener("pointerup", up);
                handle.removeEventListener("pointercancel", up);
                handle.removeEventListener("keydown", key);
                window.removeEventListener("click", swallow, true);
                window.removeEventListener("resize", resized);
                for (const name of ["--fit-player-lift", "--fit-player-drop", "--fit-player-h"]) root.style.removeProperty(name);
                delete root.dataset.fitRows;
                delete root.dataset.fitPull;
                stop = null;
            };
        },
        detach() { stop?.(); }
    };
})();

// Android Back inside Fitness presses the open screen's own back control (a setup step, End stretching, the workout's pause),
// so Back steps one screen at a time. A running treadmill program ignores Back; the Fitness home has no back control, so
// Back there leaves Fitness as before. Returns true when Fitness handled Back.
window.fitnessBack = () => {
    const page = [...document.querySelectorAll('.fit-page')].find(el => !el.closest('[inert]'));
    if (!page) return false;
    if (page.querySelector('.tm-stage[data-phase="run"]')) return true;
    const control = ['#fit-setup-back', '#wk-back', '#st-back', '#tm-section-close', '#tm-ask-cancel', '#tm-more[aria-expanded="true"]', '#tm-close-tools', '#tm-beep-back', '#fit-back'].map(id => page.querySelector(id))
        .find(el => el && el.offsetParent !== null && el.getAttribute('aria-disabled') !== 'true');
    if (!control) return false;
    control.click();
    return true;
};

// Holding a + or - button ([data-hold]) repeats it: the first repeat after 400 ms, then faster down to every 60 ms.
// The click the browser sends when the finger lifts is dropped if the hold already repeated, so the count stays exact.
(function () {
    let timer = 0, held = null, repeated = false;
    const stop = () => { clearTimeout(timer); timer = 0; if (held) held.removeAttribute('data-holding'); held = null; };
    const tick = delay => {
        if (!held || !held.isConnected || held.getAttribute('aria-disabled') === 'true') { stop(); return; }
        repeated = true;
        held.click();
        timer = setTimeout(() => tick(Math.max(60, delay * 0.82)), delay);
    };
    document.addEventListener('pointerdown', event => {
        const button = event.button === 0 && event.target.closest && event.target.closest('button[data-hold]');
        if (!button || button.getAttribute('aria-disabled') === 'true') return;
        stop();
        held = button; repeated = false;
        button.setAttribute('data-holding', '');
        timer = setTimeout(() => tick(180), 400);
    }, true);
    for (const name of ['pointerup', 'pointercancel']) window.addEventListener(name, stop, true);
    window.addEventListener('blur', event => { if (event.target === window) stop(); });
    document.addEventListener('pointerleave', event => { if (event.target === held) stop(); }, true);
    document.addEventListener('contextmenu', event => { if (event.target.closest && event.target.closest('button[data-hold]')) event.preventDefault(); }, true);
    document.addEventListener('click', event => {
        if (!repeated || !event.isTrusted || !(event.target.closest && event.target.closest('button[data-hold]'))) return;
        repeated = false;
        event.stopImmediatePropagation(); event.preventDefault();
    }, true);
})();

// Treadmill sections scroll sideways: after a change moves focus, bring the whole card into view, not just the focused button.
window.fitnessShowSection = function (id) {
    const card = document.getElementById(id)?.closest('.tm-section, .tm-add-card, .tm-repeat');
    const list = card?.parentElement;
    if (!card || !list) return;
    const left = card.offsetLeft, right = left + card.offsetWidth;
    if (left < list.scrollLeft || right > list.scrollLeft + list.clientWidth)
        list.scrollTo({ left: Math.max(0, Math.min(left, right - list.clientWidth)), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
};

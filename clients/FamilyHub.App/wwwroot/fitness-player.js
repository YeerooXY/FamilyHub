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
    const control = ['#fit-setup-back', '#wk-back', '#st-back', '#fit-back'].map(id => page.querySelector(id))
        .find(el => el && el.offsetParent !== null && el.getAttribute('aria-disabled') !== 'true');
    if (!control) return false;
    control.click();
    return true;
};

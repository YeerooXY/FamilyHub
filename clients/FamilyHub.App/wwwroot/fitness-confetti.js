// Confetti for celebrations, drawn on a canvas: paper pieces launched in bursts that slow down, fall, wobble and turn
// as they flutter, and fade out. The same physics most large apps use (velocity decay, gravity, wobble and tilt).
(() => {
    const colors = ['#ffffff', '#fff6c8', '#ffd83d', '#f2b705', '#c98a00'];

    function piece(x, y, angle, spread, speed) {
        const direction = (angle + (Math.random() - .5) * spread) * Math.PI / 180;
        return {
            x, y, wobble: Math.random() * 10, wobbleSpeed: .05 + Math.random() * .06,
            velocity: speed * (.5 + Math.random() * .6), direction, tilt: Math.random() * Math.PI,
            color: colors[Math.floor(Math.random() * colors.length)], round: Math.random() < .25,
            size: 7 + Math.random() * 5, tick: 0, life: 170 + Math.random() * 90, drift: (Math.random() - .5) * .6
        };
    }

    window.familyhub = window.familyhub || {};
    familyhub.confetti = id => {
        const canvas = document.getElementById(id);
        if (!canvas || matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.dataset.effects === 'off') return;
        const ratio = Math.min(window.devicePixelRatio || 1, 2), width = canvas.clientWidth, height = canvas.clientHeight;
        canvas.width = width * ratio; canvas.height = height * ratio;
        const context = canvas.getContext('2d');
        context.scale(ratio, ratio);
        const pieces = [];
        const burst = (x, y, angle, spread, speed, count) => { for (let n = 0; n < count; n++) pieces.push(piece(x, y, angle, spread, speed)); };
        // One burst from behind the title, then two side cannons a moment later.
        burst(width / 2, height * .2, -90, 110, 15, 150);
        setTimeout(() => { burst(0, height * .62, -60, 50, 17, 60); burst(width, height * .62, -120, 50, 17, 60); }, 260);

        const frame = () => {
            if (!canvas.isConnected) return;
            context.clearRect(0, 0, width, height);
            for (let n = pieces.length - 1; n >= 0; n--) {
                const p = pieces[n];
                p.x += Math.cos(p.direction) * p.velocity + p.drift;
                p.y += Math.sin(p.direction) * p.velocity + 3;
                p.velocity *= .92;
                p.wobble += p.wobbleSpeed;
                p.tilt += .1;
                if (++p.tick > p.life || p.y > height + 20) { pieces.splice(n, 1); continue; }
                const wobbleX = p.x + p.size * Math.cos(p.wobble), wobbleY = p.y + p.size * Math.sin(p.wobble);
                const spin = Math.random() + 2, sin = Math.sin(p.tilt), cos = Math.cos(p.tilt);
                context.globalAlpha = 1 - Math.max(0, p.tick / p.life - .6) / .4;
                context.fillStyle = p.color;
                context.beginPath();
                if (p.round) context.ellipse(p.x, p.y, Math.abs(wobbleX - p.x) * .6 + 1, Math.abs(wobbleY - p.y) * .6 + 1, Math.PI / 10 * p.wobble, 0, 2 * Math.PI);
                else {
                    context.moveTo(Math.floor(p.x), Math.floor(p.y));
                    context.lineTo(Math.floor(wobbleX + spin * cos), Math.floor(p.y + spin * sin));
                    context.lineTo(Math.floor(wobbleX), Math.floor(wobbleY));
                    context.lineTo(Math.floor(p.x + spin * cos), Math.floor(wobbleY + spin * sin));
                }
                context.closePath();
                context.fill();
            }
            if (pieces.length || performance.now() - started < 400) requestAnimationFrame(frame);
            else context.clearRect(0, 0, width, height);
        };
        const started = performance.now();
        requestAnimationFrame(frame);
    };
})();

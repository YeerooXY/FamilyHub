// Paper thrown from the hole when a Topple board is solved in the fewest moves. It lies over the whole screen, takes no presses,
// and empties itself; time drives it, so it looks the same on every display.
import {shade} from './topple-draw.js';

const PULL = 620, DRAG = 1.5;

/** Throws paper from a point of the canvas; returns a function that adds another throw and one that clears it all. */
export function confetti(canvas) {
    const dense = Math.min(devicePixelRatio || 1, 2), width = canvas.clientWidth, height = canvas.clientHeight, pen = canvas.getContext('2d');
    canvas.width = Math.round(width * dense);
    canvas.height = Math.round(height * dense);
    const pieces = [];
    let last = 0, frame = 0;
    const clear = () => { cancelAnimationFrame(frame); frame = 0; pieces.length = 0; canvas.width = canvas.height = 0; };
    const draw = now => {
        const dt = Math.min(.04, (now - (last || now)) / 1000);
        last = now;
        pen.setTransform(1, 0, 0, 1, 0, 0);
        pen.clearRect(0, 0, canvas.width, canvas.height);
        for (let at = pieces.length - 1; at >= 0; at--) {
            const piece = pieces[at];
            piece.age += dt;
            if (piece.age > piece.life || piece.y > height + 20) { pieces.splice(at, 1); continue; }
            const slow = Math.exp(-DRAG * dt);
            piece.vx *= slow;
            // Paper soon falls at an even pace and sways on its way down.
            piece.vy = Math.min(piece.vy * slow + PULL * dt, piece.fall);
            piece.x += (piece.vx + Math.sin(piece.age * piece.sway + piece.turn) * 26) * dt;
            piece.y += piece.vy * dt;
            const tumble = Math.cos(piece.age * piece.spin + piece.turn), angle = piece.turn + piece.age * piece.roll;
            pen.setTransform(dense * Math.cos(angle), dense * Math.sin(angle), -dense * Math.sin(angle), dense * Math.cos(angle), dense * piece.x, dense * piece.y);
            pen.scale(1, tumble);
            pen.globalAlpha = Math.min(1, (piece.life - piece.age) * 2);
            // The side turned to the light shines.
            pen.fillStyle = piece.shades[tumble > .75 ? 2 : tumble > 0 ? 1 : 0];
            pen.fillRect(-piece.wide / 2, -piece.tall / 2, piece.wide, piece.tall);
        }
        frame = pieces.length ? requestAnimationFrame(draw) : 0;
        if (!frame) clear();
    };
    const toss = ({x, y, count, power, spread, colours}) => {
        if (!canvas.width) { canvas.width = Math.round(width * dense); canvas.height = Math.round(height * dense); }
        for (let made = 0; made < count; made++) {
            const angle = -Math.PI / 2 + (Math.random() - .5) * spread, speed = power * (.45 + Math.random() * .65), rgb = colours[Math.floor(Math.random() * colours.length)], size = (width > 700 ? 8 : 6) + Math.random() * 5;
            pieces.push({
                x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, fall: 90 + Math.random() * 90, age: 0, life: 2.6 + Math.random() * 1.6,
                turn: Math.random() * Math.PI * 2, spin: 5 + Math.random() * 6, roll: (Math.random() - .5) * 3, sway: 1.5 + Math.random() * 2,
                wide: size, tall: size * (.5 + Math.random() * .5), shades: [shade(rgb, .72), shade(rgb, 1), shade(rgb, 1.45)]
            });
        }
        if (!frame) { last = 0; frame = requestAnimationFrame(draw); }
    };
    return {toss, clear};
}

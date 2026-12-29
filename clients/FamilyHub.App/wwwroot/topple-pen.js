// What the Topple drawing is made of: outlines, filled shapes with round corners, and shades from one point to another.
export function trace(pen, points) {
    pen.beginPath();
    points.forEach(([x, y], at) => at ? pen.lineTo(x, y) : pen.moveTo(x, y));
}

export function shape(pen, points, fill, stroke, line = 1) {
    trace(pen, points);
    pen.closePath();
    if (fill) { pen.fillStyle = fill; pen.fill(); }
    if (stroke) { pen.strokeStyle = stroke; pen.lineWidth = line; pen.stroke(); }
}

// The same with its corners rounded.
export function soft(pen, points, radius, fill) {
    const middle = ([ax, ay], [bx, by]) => [(ax + bx) / 2, (ay + by) / 2];
    pen.beginPath();
    pen.moveTo(...middle(points.at(-1), points[0]));
    points.forEach((point, at) => pen.arcTo(...point, ...middle(point, points[(at + 1) % points.length]), radius));
    pen.closePath();
    pen.fillStyle = fill;
    pen.fill();
}

export function fade(pen, [x0, y0], [x1, y1], ...stops) {
    const paint = pen.createLinearGradient(x0, y0, x1, y1);
    stops.forEach((stop, at) => paint.addColorStop(at / (stops.length - 1), stop));
    return paint;
}

export function area(points) {
    return points.reduce((sum, [x, y], at) => { const [nx, ny] = points[(at + 1) % points.length]; return sum + x * ny - nx * y; }, 0);
}

// The outline around a set of points.
export function hull(points) {
    const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const half = list => {
        const line = [];
        for (const point of list) {
            while (line.length > 1 && (line.at(-1)[0] - line.at(-2)[0]) * (point[1] - line.at(-2)[1]) <= (line.at(-1)[1] - line.at(-2)[1]) * (point[0] - line.at(-2)[0])) line.pop();
            line.push(point);
        }
        return line.slice(0, -1);
    };
    return [...half(sorted), ...half(sorted.reverse())];
}

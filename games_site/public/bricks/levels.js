// The levels. at and two: the circles of the players, [x, y, radius]. star: the challenge. make draws the level with the helpers of rules.js.
(root => {
    const HALF = .7071067811865476, G = 'green', R = 'red', S = 'steel', TILT = {c: HALF, s: HALF};
    const LEVELS = [
        {at: [6, 9, 2.7], two: [28, 9, 2.3], goal: 100, star: {shots: 1}, make: b => { b.floor(20.4, 24.6, 14); b.wall(G, 21, 14, 3, 12); }},
        {at: [5.5, 6, 2.6], goal: 100, star: {shots: 2}, make: b => { b.floor(13, 27, 13); b.wall(G, 14, 13, 12, 4, {bond: true}); }},
        {at: [26, 11, 2.8], two: [5.3, 8, 2.5], goal: 150, star: {shots: 2}, make: b => { b.floor(4, 19, 15); b.cards(G, 11, 15, 5); }},
        {at: [26, 11, 2.6], two: [6, 6, 2.5], goal: 150, star: {clean: true}, make: b => { b.floor(5, 17, 15); b.wall((at, row) => row > 7 - at || row < 3 ? row < 3 + at / 2 ? R : G : G, 8, 15, 8, 8); }},
        {at: [16, 8, 2.4], two: [16, 14, 2.4], goal: 160, star: {shots: 3}, make: b => { b.floor(3, 8, 9); b.floor(24, 29, 9); b.wall(G, 4, 9, 3, 6); b.wall(G, 25, 9, 3, 6); b.put(S, 9.3, 8, .5, 2); b.floor(8.6, 10, 9); b.put(S, 22.7, 8, .5, 2); b.floor(22, 23.4, 9); }},
        {at: [6, 7, 2.6], goal: 120, star: {quiet: true}, make: b => { b.floor(17, 28, 14); b.wall(G, 20.5, 14, 6, 4, {bond: true}); b.floor(18.4, 20, 7.5); b.put('bomb', 19.2, 6.95, 1, 1); }},
        {at: [5, 9, 2.6], two: [28.7, 9, 2.6], goal: 80, star: {clean: true}, make: b => { for (let row = 0; row < 7; row++) { b.put(row % 2 ? R : G, 17, 3 + row * 1.9, .9, .9, {held: true}); b.put(row % 2 ? G : R, 21, 3 + row * 1.9, .9, .9, {held: true}); b.put(G, 25, 3 + row * 1.9, .9, .9, {held: true}); } }},
        {at: [5, 12, 2.6], goal: 140, star: {all: true}, make: b => { b.floor(14, 27, 4); for (let i = 0; i < 6; i++) { const x = 15.5 + i * 2; b.put(G, x, 4.75, 1.7, .5); b.put(G, x, 5.25, 1.7, .5); b.put(G, x, 5.75, 1.7, .5); b.put('balloon', x - .45, 6.45, .85, .85); b.put('balloon', x + .45, 6.45, .85, .85); } }},
        {at: [27.5, 3.2, 2.2], two: [4.5, 3.2, 2.2], goal: 100, star: {points: 140}, make: b => { b.floor(13, 19, 4); b.wall(G, 13.5, 4, 5, 4, {w: .9, h: .7}); for (let row = 0; row < 4; row++) for (let i = 0; i < 8 - row % 2; i++) b.put('stone', 7 + row % 2 * 1.25 + i * 2.5, 7.2 + row * 2.1, .75, .75, TILT); for (const x of [7, 25]) b.put('stone', x, 16.8, .3, 1.6); b.floor(7, 11, 17.4); b.floor(21, 25, 17.4); }},
        {at: [5, 12, 2.6], two: [24, 8, 2.4], goal: 80, star: {shots: 4}, make: b => { b.put('stone', 16.4, 12.6, .6, 4.8); b.floor(18, 25, 14.5); b.wall(G, 19, 14.5, 5, 5); b.put('spring', 29, 8, .5, 13); }},
        {at: [5, 9, 2.6], two: [28.8, 6, 2.4], goal: 150, star: {seconds: 25}, make: b => { b.put('stone', 13.5, 9, 6.4, .45, {spin: 1.5}); b.floor(20, 27, 14); b.wall(G, 21, 14, 5, 8, {bond: true}); }},
        {at: [27, 10, 2.6], two: [6, 7, 2.6], goal: 100, star: {only: 'large'}, make: b => { b.floor(4, 19, 14); b.wall(S, 15.5, 14, 2, 4, {w: 1.2, h: 1}); b.wall(G, 6, 14, 6, 6); b.wall(S, 4.4, 14, 1, 3, {w: 1, h: 1}); }},
        {at: [5, 9, 2.6], two: [29, 9, 2.4], goal: 80, star: {clean: true}, make: b => { for (let row = 0; row < 4; row++) { const y = 5 + row * 3.4, left = row % 2 ? 0 : 1; b.floor(16, 19.4, y); b.floor(22.6, 26, y); b.wall(left ? G : R, 16.2, y, 3, 3); b.wall(left ? R : G, 22.8, y, 3, 3); } }},
        {at: [6, 4, 2.4], two: [29.3, 3.4, 2.2], goal: 180, star: {shots: 3}, make: b => { for (const x of [13, 18, 23, 28]) { b.put('stone', x, 13, .6, 9); } for (const x of [15.5, 20.5, 25.5]) { b.put('glass', x, 8.35, 5.4, .3); b.wall(G, x - 1.55, 8.2, 3, 3); b.put(R, x, 6.2, 1, 1); } }},
        {at: [4.5, 6, 2.4], goal: 100, star: {shots: 1}, make: b => { b.floor(9, 28, 13); for (let i = 0; i < 9; i++) b.put(S, 10.5 + i * 1.35, 11.6, .35, 2.8); b.wall(G, 23, 13, 5, 6); }},
        {at: [5, 10, 2.6], two: [28, 13, 2.6], goal: 200, star: {shots: 2}, make: b => { for (let i = 0; i < 4; i++) { const x = 13 + i * 4.6, y = 13 - i * 2; b.floor(x - 1.9, x + 1.9, y); b.put('bomb', x, y - .5, 1, 1); b.wall(G, x - 1.75, y, 1, 4); b.wall(G, x + .75, y, 1, 4); b.put('wood', x, y - 2.15, 3.2, .3); b.wall(G, x - 1, y - 2.3, 2, 1); } }},
        {at: [5.5, 5, 2.6], goal: 50, star: {points: 60}, make: b => { b.floor(17, 27, 14.5); b.put('stone', 17.2, 13.9, .5, 1.2); b.put('stone', 26.8, 13.9, .5, 1.2); b.wall(G, 18.6, 14.5, 7, 4); }},
        {at: [4.5, 9, 2.6], two: [20.5, 5, 2.5], goal: 250, star: {clean: true, points: 300}, make: b => {
            b.floor(12, 29, 15.5); b.wall(G, 13, 15.5, 2, 12, {h: .6}); b.wall(G, 26, 15.5, 2, 12, {h: .6}); b.put('wood', 14.02, 8.1, 2.6, .4); b.put('wood', 27.02, 8.1, 2.6, .4); b.wall(G, 13.5, 7.9, 1, 2); b.wall(G, 26.5, 7.9, 1, 2);
            b.wall(R, 17, 15.5, 7, 3); b.put('wood', 20.5, 13.8, 7.6, .4); b.wall(G, 17.6, 13.6, 6, 3, {bond: true}); b.put('bomb', 20.5, 11.6, 1, 1); }},
    ];
    if (typeof module === 'object') module.exports = LEVELS; else root.LEVELS = LEVELS;
})(globalThis);

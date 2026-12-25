// The first room, in squares: x, y, width, height. Solids stop everyone; pools are cut into the floors and carry only their own hero.
(root => {
    const lava = [13, 11, 8], water = [[11, 16, 8], [22.5, 16, 8.5]], acid = [8.5, 6, 4], black = [15, 6, 4];
    const basin = ([x, y, w]) => [x, y + .75, w, .25];
    const ROOM = {
        columns: 32, rows: 18,
        solids: [
            [0, 0, 32, 1], [0, 0, 1, 18], [31, 0, 1, 18],
            [0, 16, 11, 2], [19, 16, 3.5, 2], [0, 17, 32, 1],
            [8, 11, 5, 1], [21, 11, 6, 1], basin(lava), [5.8, 13.4, 2.2, .5],
            [3.6, 6, .4, 1], [5, 6, 3.5, 1], basin(acid), [12.5, 6, 2.5, 1], basin(black), [19, 6, 1, 1], [19, 7, 4, 1], [22, 6, 5, 1],
        ],
        glass: [[4, 6, 1, 1]],
        pools: [{kind: 'lava', at: lava}, {kind: 'water', at: water[0]}, {kind: 'water', at: water[1]}, {kind: 'acid', at: acid}, {kind: 'black', at: black}],
        start: {ember: [3.4, 16], tide: [2.5, 16], quartz: [1.6, 16]},
        lamp: [7.3, 15.45], eye: [4.5, 1.5],
        gate: [8.6, 12, .4, 4],
        lever: [20.7, 16],
        lifts: [{x: 1.2, w: 2.2, stops: [16, 6]}, {x: 27.2, w: 3.6, stops: [6, 11, 16]}],
        torches: [[11.9, 11], [22.1, 11]],
        bridge: [15, 6, 4],
        button: [20, 7, 2],
        doors: {ember: [23.3, 6], tide: [24.7, 6], quartz: [26.1, 6]},
        balls: [{kind: 'red', at: [25.4, 11]}, {kind: 'yellow', at: [13.7, 6]}, {kind: 'green', at: [24.6, 6]}],
        gems: [[6.9, 12.7], [15, 15.2], [17, 9.4], [25.9, 14.9], [10.5, 4.6], [2.3, 3.2]],
    };
    if (typeof module === 'object') module.exports = ROOM; else root.ROOM = ROOM;
})(globalThis);

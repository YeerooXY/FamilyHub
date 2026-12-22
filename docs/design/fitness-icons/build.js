// Builds icons.json and contact-sheet.html. Run: node build.js
// 24x24 grid, stroke 2, round caps/joins, no fill except head dots. Elements are strings in MusicIcon.razor's shape.
const fs = require('fs');
const P = d => `<path d='${d}'/>`;
const H = (x, y) => `<circle cx='${x}' cy='${y}' r='2' fill='currentColor' stroke='none'/>`;   // stick-figure head (4 px dot)
const C = (x, y, r) => `<circle cx='${x}' cy='${y}' r='${r}'/>`;
const R = (x, y, w, h, rx = 0) => `<rect x='${x}' y='${y}' width='${w}' height='${h}'${rx ? ` rx='${rx}'` : ''}/>`;
const L = {};
const lift = (n, ...e) => { L['lift-' + n] = e; };
const equip = (n, ...e) => { L['equip-' + n] = e; };

// ---------- lifts (stick figures: head r1.6, line body) ----------
lift('ab-wheel', H(17, 8.5), P('M16 10.5 8 15l-2 5M16 10.5l3.5 5.5'), C(19.5, 18.5, 2.3));
lift('air-squat', H(11, 4.5), P('M11 7.5 10 12.5l5 1.5-1 6M11 8l7 0'));
lift('back-extension', H(18, 17.5), P('M3 11.5h7l6 4.5M9 14v7M6 21h6'));
lift('barbell-row', H(17.5, 7.5), P('M15.5 9.5 8 13l2 4-1 4M15.5 9.5V15M11 15h9'));
lift('bench-dip', H(14, 6), P('M2.5 12h6M5.5 12v9M8.5 12l3-2.5 2.5 6H21'));
lift('bench-press', H(6, 13.5), P('M4 17.5h13M7 17.5V21M14 17.5V21M9 14h7l3 2.5V21M11 14V8M5 8h12M7 5.5v5M15 5.5v5'));
lift('bicep-curl', H(11, 4.5), P('M11 7.5V14M11 14l-2 7M11 14l2 7M11 8.5l1 5 4.5-4.5M15 7.5l3 3'));
lift('bicycle', H(6, 17.5), P('M9 17.5h12M15 17.5l3.5-5.5M9.5 17.5 12.5 13'));
lift('box-jump', H(8, 4.5), P('M8 7.5V13M8 8 5 6M8 8l3-2M8 13l-3 4M8 13l3 4'), R(14, 14.5, 7, 6.5, 1));
lift('burpee', H(15, 9), P('M13.5 11 9 14.5M13.5 11V20M9 14.5l3 3-4 3M3 21h18'));
lift('cable-curl', H(14, 4.5), P('M14 7.5V14M14 14l-2 7M14 14l2 7M14 8.5V12.5l4-3.5M3.5 19 12.5 13'));
lift('cable-fly', H(12, 5), P('M12 8V14M12 14l-2.5 7M12 14l2.5 7M12 9 8 12.5M12 9l4 3.5M3 3l5 9.5M21 3l-5 9.5'));
lift('cable-kickback', H(8, 6), P('M9 8l2 6V21M11 14l7 2M18 16l1 5M9.5 9.5 5 12V21M4 4v17'));
lift('calf-raise', H(12, 4.5), P('M12 7.5V13.5M12 13.5 10.5 19.5M12 13.5l1.5 6M12 8l-3 4.5M12 8l3 4.5M7 21h10'));
lift('carry', H(12, 4.5), P('M12 7.5V14M12 14l-2 7M12 14l2 7M12 8.5 8.5 13.5M12 8.5l3.5 5M6.5 14.5h4M13.5 14.5h4'));
lift('chest-fly', H(6, 13.5), P('M4 17.5h13M7 17.5V21M14 17.5V21M9 14h7l3 2.5V21M11 14 7 8M11 14l4-6M5.5 8h3M13.5 8h3'));
lift('chest-press', H(8, 6.5), P('M8 9.5V15H14V21M8 10.5 16 11M16 7.5v7M4 5v11'));
lift('crunch', H(8, 10.5), P('M14 19 9.5 13M14 19l4-5 3 5M9.5 14.5 14 12.5'));
lift('dead-bug', H(5, 19), P('M8 19h6M9 19V12M14 19V13h5M14 19h7'));
lift('deadlift', H(16.5, 6.5), P('M14 8.5 7 12l4 4.5-1 4.5M13.5 8.5V17.5M4 17.5h17M6 15v5M19 15v5'));
lift('decline-press', H(6, 16.5), P('M5 20.5 16 16.5M8.5 16.5l8-3 3 2.5V20M11.5 15.5V8M6 8h11'));
lift('dip', H(12, 4.5), P('M12 7.5V14M12 14l-2 6M12 14l2 6M12 8.5 8 13.5M12 8.5l4 5M3 13.5h6M15 13.5h6'));
lift('face-pull', H(14, 5), P('M14 8V14M14 14l-2 7M14 14l2 7M14 8.5 10 8.5M3 5.5 10 8.5M10 8.5 8.5 11'));
lift('front-raise', H(10, 4.5), P('M10 7.5V14M10 14l-2 7M10 14l2 7M10 8h8M18 6v4'));
lift('glute-bridge', H(3.5, 17.5), P('M6.5 18.5 13 12.5l5 1V19.5M2.5 21h8'));
lift('goblet-squat', H(11, 4.5), P('M11 7.5 10 12.5l5 1.5-1 6M11 8l4 1.5'), C(16.5, 10, 2));
lift('good-morning', H(17.5, 9.5), P('M14 9.5 7 12.5l2 4V21M11 6.5h7M11 4.5v4M18 4.5v4'));
lift('hammer-curl', H(11, 4.5), P('M11 7.5V14M11 14l-2 7M11 14l2 7M11 8.5l1 5 1.5-6M12.5 4.5h3'));
lift('hip-abduction', H(9, 4.5), P('M9 7.5V14M9 14V21M9 14l8 4M9 8.5 6 12.5M9 8.5l3 4'));
lift('hip-thrust', H(3.2, 9), P('M2.5 14h6.5M5.5 14v7M6 11.5h7l4 .5.5 9'), C(13.5, 8, 1.8));
lift('incline-press', H(9.5, 8.5), P('M10 11.5 14.5 17 18 17l1 4M8 13.2l4.5 5.5M11.5 13.5V6M7 6h9'));
lift('doorway-row', H(17, 5), P('M5 3v18M5 9.5l10-.5M15.5 8.5 12 14.5 7.5 20.5'));
lift('inverted-row', H(5, 13.5), P('M4 8.5h9M8 12.5 20 19M8 12.5V8.5'));
lift('jump-rope', H(12, 4.5), P('M12 7.5V13M12 13l-2 4M12 13l2 4M12 9 8 11.5M12 9l4 2.5M8 11.5C3 23 21 23 16 11.5'));
lift('kettlebell-swing', H(10, 4.5), P('M10 7.5 9 13l3 3.5-1 4.5M9 13 7 17M10 8.5l7.5 .5'), C(19.5, 10.5, 2.1));
lift('kickback', H(16.5, 8), P('M14 9.5 7 12.5l2 4V21M14 9.5 5 9.5M5 7.5v4'));
lift('lat-pulldown', H(12, 6), P('M4 3.5h16M12 9V16M12 9 6.5 3.5M12 9l5.5-5.5M12 16H8v5M12 16h4v5'));
lift('lateral-raise', H(12, 4.5), P('M12 7.5V14M12 14l-2.5 7M12 14l2.5 7M4.5 8.5h15M4.5 6.5v4M19.5 6.5v4'));
lift('leg-curl', H(5, 12), P('M4 16h16M7.5 12.5H19l-3-6.5'));
lift('leg-extension', H(7, 4.5), P('M7 7V14H14l7-3M7 8.5 10 12.5M4 5v10M7 14v7'));
lift('leg-press', H(5, 9), P('M6.5 11 9.5 17l4.5-4 4-6M16.5 4.5l5 4'));
lift('leg-raise', H(12, 7), P('M5 3.5h14M9 3.5 12 10M15 3.5 12 10M12 10V15H20'));
lift('lunge', H(11, 4.5), P('M11 7.5V13l5 1.5V21M11 13 7.5 19 3.5 19.5'));
lift('mountain-climber', H(19, 8), P('M17.5 10.5 6.5 15.5M17.5 10.5V20.5M6.5 15.5 3.5 20.5M6.5 15.5l5.5 2-3 3'));
lift('overhead-press', H(12, 8), P('M12 11V16M12 16l-2.5 5M12 16l2.5 5M12 11.5 7 9.5V4M12 11.5l5-2V4M5 4h14M5.5 2.5v3M18.5 2.5v3'));
lift('pallof-press', H(9, 4.5), P('M9 7.5V14M9 14l-2.5 7M9 14l2.5 7M9 8.5h8M21 3v18M17 8.5h4'));
lift('pec-deck', H(12, 5), P('M12 8V15M12 9H7M7 5.5v7M12 9h5M17 5.5v7M12 15H8v6M12 15h4v6'));
lift('pike-push-up', H(17.5, 13), P('M16.5 20.5 10 8l-6 12.5'));
lift('plank', H(19, 11.5), P('M16 14.5 4 19M16 14.5V20h4.5'));
lift('preacher-curl', H(7, 5.5), P('M7.5 8.5V15H12v6M8 10l5.5 3.5 3.5-5.5M10 17l9 3'));
lift('pull-up', H(12, 6.5), P('M4 3.5h16M7 3.5 10 10M17 3.5 14 10M10 10h4M12 10V15M12 15l-2 5M12 15l2 5'));
lift('pullover', H(5.5, 13.5), P('M3 17.5h14M8.5 14h7l3 2.5V21M10.5 14C9 10 8 8 3.5 8'), C(3.8, 6.5, 1.6));
lift('push-up', H(19, 9), P('M17 11.5 4.5 18.5M17 11.5V19.5'));
lift('push-up-incline', H(17, 7), P('M4 20 15.5 11.5 19 14.5M17 14.5h5M19.5 14.5V21'));
lift('pushdown', H(10, 5), P('M10 8V14M10 14l-2 7M10 14l2 7M10 9l1.5 3.5H15M15 3.5V12.5'));
lift('rear-fly', H(12, 6.5), P('M12 9.5V15M12 15l-3 3 1 3M12 15l3 3-1 3M12 9.5 5 12.5M12 9.5l7 3M5 10.5v4M19 10.5v4'));
lift('romanian-deadlift', H(16.5, 7), P('M14 9 7 12.5 9 21M13.5 9V15.5M8 15.5h10M9 13.5v4M17 13.5v4'));
lift('russian-twist', H(6.5, 7), P('M10 17 7.5 10M10 17l6-3M8 11l5 1.5'), C(15.5, 12.5, 2));
lift('seated-row', H(8, 6), P('M8 9V15H14l-1 6M8 10l2.5 2.5H15M15 12.5h6'));
lift('shrug', H(12, 6.5), P('M12 9.5V15M12 15l-2 6M12 15l2 6M7.5 10h9M7.5 10v6M16.5 10v6M5.5 16.5h4M14.5 16.5h4'));
lift('side-plank', H(5.5, 8.5), P('M7.5 12 20 19M7.5 12V20.5'));
lift('single-arm-row', H(7, 8), P('M3 14.5h8M5.5 14.5V21M10 11v3.5M10 10.5 18 14l1.5 7M13 12v6M11.5 18h3'));
lift('sit-up', H(9, 8.5), P('M13 19 10 11M13 19l5-5 3 5M10.5 12.5 14 11'));
lift('skull-crusher', H(6, 13.5), P('M4 17.5h13M7 17.5V21M14 17.5V21M9 14h7l3 2.5V21M11 14V8.5L7.5 9M7.5 7v4'));
lift('slam', H(9, 6.5), P('M9.5 9 11 15l-2 6M11 15l3 6M9.5 9.5 15 14'), C(17, 17, 2.5));
lift('split-squat', H(13, 4.5), P('M13 7.5V13l5 1.5V21M13 13 9 18l-2.5-3M3 15.5h5M5.5 15.5v5.5'));
lift('squat', H(12, 4.5), P('M4 8.5h16M5.5 6.5v4M18.5 6.5v4M12 7.5V12.5M12 12.5 7.5 15l1 6M12 12.5 16.5 15l-1 6'));
lift('step-up', H(10, 4.5), P('M10 7.5V14L14.5 12.5l1 1.5M10 14 9 21'), R(14, 15, 7, 6, 1));
lift('straight-arm-pulldown', H(15, 5.5), P('M15 8.5V14M15 14l-2 7M15 14l2 7M15 9l-4.5 5M10.5 14 7 3.5'));
lift('superman', H(6.5, 12.5), P('M8 15.5h7M8 15.5 3 14M15 15.5l5.5-2.5'));
lift('tricep-extension', H(10, 6), P('M10 9V15M10 15l-2 6M10 15l2 6M10.5 9.5l2-6-5 3.5'), C(7.2, 7.5, 1.4));
lift('upright-row', H(12, 4.5), P('M12 7.5V14M12 14l-2 7M12 14l2 7M9 8l-4-1 4 4M15 8l4-1-4 4M9 11h6'));
lift('wall-sit', H(7.5, 5), P('M3.5 3v18M7 8V14H14V21'));
lift('wood-chop', H(11, 5), P('M11 8V14M11 14l-4 7M11 14l4 7M11 9 7.5 14M19 3 7.5 14'));
lift('wrist-curl', H(6, 5.5), P('M6 8.5V15H14V21M6.5 11.5 14 13.5M16 11v5'));


// ---------- revisions after first contact sheet ----------
lift('bench-press', H(5, 12.5), P('M8 13h7l3 3v5M3.5 17h12M10.5 13V7M6.5 7h8M6.5 5v4M14.5 5v4'));
lift('chest-fly', H(5, 12.5), P('M8 13h7l3 3v5M3.5 17h12M10.5 13 6.5 7M10.5 13l4-6'));
lift('incline-press', H(8.5, 9), P('M10 12l5 6h4l1 3M6.5 14l5 6M11.5 13.5V6.5M7.5 6.5h8'));
lift('decline-press', H(5.5, 16), P('M8.5 15.5 17 12.5l3 3V20M4 21 14.5 17M11.5 14.5V8M7.5 8h8'));
lift('skull-crusher', H(5, 12.5), P('M8 13h7l3 3v5M3.5 17h12M10.5 13V8.5L7 10M7 7.5v5'));
lift('pullover', H(5, 12.5), P('M8 13h7l3 3v5M3.5 17h12M10.5 13C9 9 7 6.5 3.5 6M3.5 3.5v5'));
lift('hip-thrust', H(3.5, 9.5), P('M2.5 15h6M6 12.5h7l4 0V21'), C(13, 8.5, 1.8));
lift('glute-bridge', H(3.5, 17), P('M6.5 18.5 13 12.5l5 1V19.5'));
lift('bicycle', H(4, 17.5), P('M7 17.5h7l3-5.5 3 2M14 17.5l7 1.5M7.5 17.5 10 13'));
lift('dead-bug', H(4.5, 18.5), P('M7.5 19H14M8.5 19V12M14 19V13h5M14 19h7'));
lift('burpee', H(12, 4.5), P('M12 7.5V13M12 13l-3 5M12 13l3 5M12 8.5 8 4.5M12 8.5l4-4M4 21h16'));
lift('cable-curl', H(14, 4.5), P('M14 7.5V14M14 14l-2 7M14 14l2 7M14 8.5l.5 4.5L19 9M19 9V21'));
lift('cable-kickback', H(8, 5.5), P('M8.5 8l2 6V21M10.5 14l6.5 3.5V21M9 9.5 5 12'));
lift('leg-press', H(5, 9), P('M6.5 11 9 16.5l5-4 4-6M15.5 4.5l6 5.5'));
lift('preacher-curl', H(6.5, 6), P('M7 9V15H11V21M8 10.5l5 2.5 3-5M10 15l8 3'));
lift('romanian-deadlift', H(16.5, 7), P('M14 9 7 12.5 9 21M13.5 9V15.5M9 15.5h9'));
lift('russian-twist', H(7, 6.5), P('M10.5 17.5 8 9.5M10.5 17.5 16 14l3.5 3M8.5 10.5H14'), C(16.5, 10.5, 2));
lift('single-arm-row', H(7, 9.5), P('M3 15h8M5.5 15v6M9.5 11.5V15M9.5 11 18 13.5 20 21M13 12.5V18M11.5 18.5h3'));
lift('superman', H(7, 11.5), P('M8 15.5h7M8 15.5 3 14M15 15.5l5.5-2.5'));
lift('tricep-extension', H(10, 6.5), P('M10 9.5V16M10 16l-2 5M10 16l2 5M10.5 10 13 3.5M10 3.5h6'));

// ---------- equipment ----------
equip('barbell', P('M2.5 12h19M6.5 6.5v11M17.5 6.5v11M9.5 9.5v5M14.5 9.5v5'));
equip('rack', P('M5 3v18M19 3v18M5 3h14M5 10h4M15 10h4M3 21h4M17 21h4'));
equip('bench', R(3, 9, 18, 4, 2), P('M6 13v8M18 13v8'));
equip('dumbbell', P('M7 12h10M7 7v10M17 7v10M3.5 9.5v5M20.5 9.5v5'));
equip('kettlebell', P('M8.5 10V7a3.5 3 0 0 1 7 0v3'), C(12, 15.5, 5.5));
equip('ez-bar', P('M4 12h4l2-4 4 8 2-4h4M3.5 8v8M20.5 8v8'));
equip('trap-bar', P('M8 4h8l5 8-5 8H8l-5-8Z'), P('M9 12h6'));
equip('plates', C(12, 12, 9), C(12, 12, 2.5));
equip('smith', P('M4.5 3v18M19.5 3v18M2.5 12h19M8.5 9v6M15.5 9v6M3 21h3M18 21h3'));
equip('cable', R(4, 3, 6, 18, 1), P('M10 6h6v8M13.5 16h5'));
equip('machine', P('M4 3h6v18H4ZM4 8h6M10 6h8M10 14h10M20 14v7'));
equip('legpress', P('M3 20 16 7M13 4l8 8M3 20h6'));
equip('pullup-bar', P('M3 3v18M3 7h18M3 12l5-5'));
equip('dip-bars', P('M2.5 9h8M13.5 9h8M6.5 9v12M17.5 9v12'));
equip('rings', C(7, 15, 3.5), C(17, 15, 3.5), P('M7 11.5V3M17 11.5V3M5 3h14'));
equip('bands', P('M12 12c-3-4-9-5-9 0s6 4 9 0c3-4 9-4 9 0s-6 4-9 0Z'));
equip('box', P('M12 3 20 7.5v9L12 21l-8-4.5v-9ZM4 7.5 12 12l8-4.5M12 12v9'));
equip('ab-wheel', C(12, 12, 5.5), P('M3 12h3.5M17.5 12H21'), C(12, 12, 1));
equip('medball', C(12, 12, 9), P('M3 12h18M12 3c-3 5-3 13 0 18'));
equip('rope', P('M6 3v6M18 3v6M6 9C5 22 19 22 18 9'));
equip('mat', C(16, 10, 6), C(16, 10, 1.2), P('M3 16h13'));

// ---------- tiles, devices, goals, people ----------
const T = (n, ...e) => { L[n] = e; };
T('fit-lift', P('M6.5 6.5v11M17.5 6.5v11M3.5 9.5v5M20.5 9.5v5M6.5 12h11'));
T('fit-treadmill', H(15, 4.5), P('M14 7.5 12 13M13.5 8.5 10 10.5 8 9M12 13l4 2.5-1 3.5M12 13l-3.5 3-3-1M3 21h18'));
T('fit-history', P('M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2'));
T('fit-records', P('M7 4h10v5a5 5 0 0 1-10 0V4ZM7 6H3.5v1A3.5 3.5 0 0 0 7 10.5M17 6h3.5v1a3.5 3.5 0 0 1-3.5 3.5M12 14v4M8 20h8'));
T('fit-results', P('M5 20v-7M12 20V4M19 20V9'));
T('fit-settings', P('M4 7h9M17 7h3M4 17h3M11 17h9'), C(15, 7, 2), C(9, 17, 2));
T('fit-calendar', R(3, 5, 18, 16, 2), P('M3 10h18M8 3v4M16 3v4'));
T('device-phone', R(7, 2.5, 10, 19, 2.5), P('M10.5 18.5h3'));
T('device-watch', R(7, 7, 10, 10, 3), P('M9 7l1-4h4l1 4M9 17l1 4h4l1-4M12 10v2l1.5 1'));
T('device-strap', P('M2.5 11h5.5M16 11h5.5'), R(8, 7.5, 8, 7, 2), P('M10.5 11h3'));
T('device-treadmill', R(3, 16, 15, 4, 2), P('M17 17 15 6M12.5 6h5'));
T('goal-lose-weight', R(4, 4, 16, 16, 3.5), P('M8.5 10a5 5 0 0 1 7 0M12 10l1.5-2'));
T('goal-build-strength', P('M2.5 12h19M5.5 5v14M18.5 5v14M9 8v8M15 8v8'));
T('goal-bulk', C(12, 6, 3), P('M3.5 21v-1.5a6 6 0 0 1 6-6h5a6 6 0 0 1 6 6V21'));
T('goal-cut', C(12, 5.5, 2.5), P('M5 10.5h14L14.5 20.5h-5Z'));
T('sex-female', C(12, 5.5, 2.5), P('M12 10 7.5 20.5h9Z'));
T('sex-male', C(12, 5.5, 2.5), P('M8 10.5h8v5.5h-2V21h-4v-5H8Z'));
T('sex-other', C(12, 7, 3.5), P('M5 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2'));

// ---------- activities done outside the plan ----------
T('activity-cycling', C(5.5, 16, 3.5), C(18.5, 16, 3.5), P('M5.5 16 9 9.5h6.5l3 6.5M9 9.5l3 6.5 3.5-6.5M7.5 9.5h3M15.5 9.5 14.5 6H17'));
T('activity-walking', H(12.5, 4), P('M12 8.5 11 14l3.5 2.5V21M11 14l-2.5 7M12 8.5 8.5 11v3M12 8.5l2.5 3H17'));
T('activity-running', H(15.5, 4), P('M13.5 8 10.5 13l4 2.5L13 21M10.5 13 9 16.5H4.5M13.5 8 9 8l-2 3M13.5 8l2.5 3.5h3.5'));
T('activity-swimming', H(18, 9.5), P('M4 14.5 10 10 7.5 6.5H12l4 7.5M3 19c1.5-1.5 3-1.5 4.5 0s3 1.5 4.5 0 3-1.5 4.5 0 3 1.5 4.5 0'));
T('activity-hiking', P('M2.5 19.5 9.5 6l4.5 8.5 2.5-4 5 9ZM7 11l2.5 2L12 11'));
T('activity-ball', C(12, 12, 9), P('M12 8.5 15.5 11l-1.3 4H9.8L8.5 11ZM12 3v5.5M3.5 9.5l5 1.5M20.5 9.5l-5 1.5M9.8 15 7 19M14.2 15l2.8 4'));
T('activity-yoga', H(12, 4.5), P('M12 8v6.5M12 9.5 5 14M12 9.5l7 4.5M4 19.5c2-3.5 5.5-4.5 8-3 2.5-1.5 6-.5 8 3Z'));
T('activity-other', P('M3 12h4l2.5-7 5 14L17 12h4'));

// ---------- verify required names ----------
const gym = fs.readFileSync(__dirname + '/../../../clients/FamilyHub.Client.Core/ExerciseData.cs', 'utf8');
const names = new Set();
for (const line of gym.split('\n')) { const f = line.split('|'); if (f.length >= 8) names.add(f[7].trim() || f[2].trim()); }
const missing = [...names].filter(n => !L['lift-' + n]);
const extra = Object.keys(L).filter(k => k.startsWith('lift-') && !names.has(k.slice(5)));
console.log('needed', names.size, 'missing', missing, 'extra', extra);

fs.writeFileSync(__dirname + '/icons.json', JSON.stringify(L, null, 1));
const svg = (e, s) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${e.join('')}</svg>`;
const cells = Object.entries(L).map(([n, e]) => `<div class="c"><div class="big">${svg(e, 72)}</div><div class="row">${[16, 20, 24].map(s => svg(e, s)).join('')}</div><div class="n">${n}</div></div>`).join('');
fs.writeFileSync(__dirname + '/contact-sheet.html', `<!doctype html><meta charset="utf-8"><title>Fitness icons</title><style>
body{margin:0;background:#0a0d12;color:#fff;font:11px system-ui;padding:12px}
.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:8px}
.c{border:1px solid #1d2430;border-radius:8px;padding:8px;text-align:center}
.big{height:76px;display:flex;justify-content:center;align-items:center;color:#fff}
.row{display:flex;gap:10px;justify-content:center;align-items:center;margin:6px 0;color:#fff}
.n{color:#8b95a5;font-size:10px;word-break:break-all}</style><div class="g">${cells}</div>`);
console.log('icons', Object.keys(L).length);
const bigCells = Object.entries(L).filter(([n]) => n.startsWith('lift-')).map(([n, e]) => `<div class="c"><div class="big">${svg(e, 110)}</div><div class="n">${n.slice(5)}</div></div>`).join('');
fs.writeFileSync(__dirname + '/big-sheet.html', `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#0a0d12;color:#fff;font:11px system-ui;padding:8px}.g{display:grid;grid-template-columns:repeat(10,1fr);gap:4px}.c{text-align:center}.big{height:116px;display:flex;justify-content:center;align-items:center}.n{color:#8b95a5}</style><div class="g">${bigCells}</div>`);

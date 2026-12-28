// The reel of the last guess (owner, 18 and 29 Dec 2026): the words that still fitted stand on the screen, drop into the roller one after
// another, and the roller spins and stops on the answer. The stage on .dw-roulette-dialog says what shows: words, gather, spin, done.
import {play} from './game-sounds.js';
import {motionAllowed} from './shapes.js';

const LARGEST = 30, SMALLEST = 11;

/** `ending` is the sound of a game whose result only the reel tells; empty when the board showed it before. */
export async function wheel(dialog, ending) {
    const cloud = dialog?.querySelector('.dw-cloud'), reel = dialog?.querySelector('.dw-reel');
    if (!cloud || !reel) return;
    const open = () => dialog.open && cloud.isConnected;
    const land = () => { dialog.dataset.stage = 'done'; play('land'); if (ending) play(ending, 260); };
    if (cloud.children.length < 2 || !motionAllowed() || document.hidden) return land();
    dialog.dataset.stage = 'words';
    fit(cloud);
    const words = [...cloud.children].filter(word => !word.hidden);
    words.forEach((word, at) => word.animate([{opacity: 0, scale: .5}, {opacity: 1, scale: 1}], {duration: 260, delay: at * Math.min(70, 900 / words.length), easing: 'cubic-bezier(.2,1.4,.4,1)', fill: 'backwards'}));
    // Long enough to read a few words, and to look a long list over.
    await wait(1300 + Math.min(words.length, 24) * 70);
    if (!open()) return;
    dialog.dataset.stage = 'gather';
    await drop(words, reel);
    if (!open()) return;
    dialog.dataset.stage = 'spin';
    if (await spin(reel, open)) land();
}

const wait = ms => new Promise(done => setTimeout(done, ms));

// The largest letters at which every word fits the screen. A list too long even for the smallest ends with the number of words left out.
function fit(cloud) {
    let low = SMALLEST, high = LARGEST;
    while (high - low > .5) {
        const size = (low + high) / 2;
        cloud.style.fontSize = size + 'px';
        if (cloud.scrollHeight > cloud.clientHeight) high = size; else low = size;
    }
    cloud.style.fontSize = low + 'px';
    const more = cloud.querySelector('.dw-more'), words = [...cloud.children].filter(word => word !== more), all = Number(cloud.dataset.count);
    const show = count => {
        words.forEach((word, at) => { word.hidden = at >= count && !word.matches('.dw-mine'); });
        const left = all - words.filter(word => !word.hidden).length;
        more.hidden = left === 0;
        more.textContent = '+' + left.toLocaleString(document.documentElement.lang || undefined);
    };
    show(words.length);
    if (cloud.scrollHeight <= cloud.clientHeight) return;
    let fits = 1, over = words.length;
    while (over - fits > 1) {
        const count = fits + over >> 1;
        show(count);
        if (cloud.scrollHeight > cloud.clientHeight) over = count; else fits = count;
    }
    show(fits);
}

// The words fall into the roller, the nearest first, and it takes a small knock from each.
async function drop(words, reel) {
    const target = reel.getBoundingClientRect(), x = target.left + target.width / 2, y = target.top + target.height / 2;
    const way = words.map(word => { const box = word.getBoundingClientRect(); return {word, dx: x - box.left - box.width / 2, dy: y - box.top - box.height / 2}; })
        .sort((one, other) => Math.hypot(one.dx, one.dy) - Math.hypot(other.dx, other.dy));
    const apart = Math.min(130, 1100 / way.length);
    let ticked = -100;
    way.forEach(({word, dx, dy}, at) => {
        word.animate([{translate: '0 0', scale: 1, opacity: 1}, {translate: `${dx * -.08}px ${dy * -.08}px`, scale: 1.08, opacity: 1, offset: .25}, {opacity: 1, offset: .8}, {translate: `${dx}px ${dy}px`, scale: .35, opacity: 0}],
            {duration: 560, delay: at * apart, easing: 'cubic-bezier(.5,0,.75,.5)', fill: 'both'});
        if (at * apart - ticked >= 70) { ticked = at * apart; play('wheel', at * apart + 520); reel.animate([{scale: 1}, {scale: 1.035}, {scale: 1}], {duration: 130, delay: at * apart + 520}); }
    });
    await wait(way.length * apart + 700);
}

// A tick for every word that passes; true once the roller stands still.
function spin(reel, open) {
    const strip = reel.querySelector('.dw-reel-strip'), turning = strip.getAnimations().find(item => item.animationName === 'dw-reel-spin'), height = strip.firstElementChild.offsetHeight;
    if (!turning) return open();
    return new Promise(done => {
        let word = null, ticked = 0;
        const watch = () => {
            if (!open()) return done(false);
            if (turning.playState === 'finished') return done(true);
            const now = performance.now(), at = Math.round(parseFloat(getComputedStyle(strip).translate.split(' ')[1] ?? 0) / height);
            if (at !== word && now - ticked > 60) { if (word !== null) play('wheel'); word = at; ticked = now; }
            requestAnimationFrame(watch);
        };
        requestAnimationFrame(watch);
    });
}

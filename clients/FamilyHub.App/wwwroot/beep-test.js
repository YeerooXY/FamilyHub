// Beep test sounds, scheduled on the audio clock so they stay on time even when the page is busy.
(() => {
    let context = null, nodes = [], wake = null;
    const tone = (at, seconds, hertz) => {
        const oscillator = context.createOscillator(), gain = context.createGain();
        oscillator.frequency.value = hertz; oscillator.type = "sine";
        gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(0.5, at + 0.01);
        gain.gain.setValueAtTime(0.5, at + seconds - 0.03); gain.gain.linearRampToValueAtTime(0, at + seconds);
        oscillator.connect(gain).connect(context.destination);
        oscillator.start(at); oscillator.stop(at + seconds + 0.02);
        nodes.push(oscillator);
    };
    const cancel = () => { nodes.forEach(node => { try { node.stop(); } catch { } }); nodes = []; };
    window.familyhub = window.familyhub || {};
    window.familyhub.beep = {
        // delay: seconds until level 1 starts. beeps: [secondsAfterStart, 1 when a level begins].
        // Three short ticks count down to the start, a long tone starts level 1, a triple beep marks each new level, a single beep each shuttle.
        schedule(delay, beeps) {
            cancel();
            context ??= new (window.AudioContext || window.webkitAudioContext)();
            context.resume();
            const origin = context.currentTime + 0.15;
            for (const second of [3, 2, 1]) if (delay - second > 0) tone(origin + delay - second, 0.08, 660);
            beeps.forEach(([at, level], index) => {
                if (index === 0) return tone(origin + delay, 0.5, 1000);
                if (level) [0, 0.22, 0.44].forEach(offset => tone(origin + delay + at + offset, 0.14, 1200));
                else tone(origin + delay + at, 0.2, 1000);
            });
        },
        cancel,
        async keepAwake(on) {
            try {
                if (on && navigator.wakeLock) wake = await navigator.wakeLock.request("screen");
                else if (!on && wake) { await wake.release(); wake = null; }
            } catch { }
        }
    };
})();

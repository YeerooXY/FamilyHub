// Player sound controls, subtitle appearance and subtitle timing adjustments.
import { fixed, text as t } from "./strings.js";
import { SOUND_MODES, MAX_VOLUME } from "./movie-sound.js";
import { AUDIO_DELAY_LIMIT, AUDIO_DELAY_STEP } from "./movie-audio-sync.js";
import { icon, make, paths, placeRangeTip } from "./movie-player-ui-dom.js";

const subtitleSizeKey = "familyhub.movie.subtitle-size";
const subtitleSizes = [["small", "Small"], ["medium", "Medium"], ["large", "Large"]];
const subtitleBackgrounds = [["none", "None"], ["shadow", "Shadow"], ["box", "Box"]];

export function createPlayerSoundSettings({sound, mid, button, signal, soundSection, styleBody}) {
    let loadOutputs = async () => {};
    if (sound) {
        const volumeRow = make("div", "movie-volume");
        const mute = button("movie-ui-action", t("Mute"), paths.sound, {}, () => sound.toggleMute());
        const volumeWrap = make("div", "movie-volume-track");
        const volume = make("input", "movie-sound-slider");
        Object.assign(volume, { type: "range", min: 0, max: MAX_VOLUME * 100, step: 1 });
        volume.setAttribute("aria-label", t("Volume"));
        const readout = make("span", "movie-volume-tip");
        readout.setAttribute("aria-hidden", "true");
        const hint = make("p", "movie-sound-hint", t("Volume above 100% can distort."));
        hint.id = "movie-volume-boost-hint";
        volumeWrap.append(volume, readout, hint);
        volumeRow.append(mute, volumeWrap);
        mid.append(volumeRow);
        const options = (heading, label) => {
            const column = make("div", "movie-track-col");
            const list = make("div", "movie-track-list");
            list.setAttribute("role", "radiogroup");
            list.setAttribute("aria-label", label);
            column.append(make("h4", "", heading), list);
            return { column, list };
        };
        const modes = options(t("Sound mode"), t("Sound mode")), outputs = options(t("Output"), t("Sound output"));
        const modeRows = SOUND_MODES.map(([id, name]) => {
            const row = make("button", "movie-track-option", t(name));
            row.type = "button";
            row.setAttribute("role", "radio");
            row.dataset.value = id;
            row.addEventListener("click", () => { sound.set({ mode: id }); modes.list.querySelector("[aria-checked='true']")?.focus(); }, { signal });
            modes.list.append(row);
            return row;
        });
        function placeVolumeTip() {
            placeRangeTip(volume, readout, Number(volume.value) / Number(volume.max), 12);
        }
        const paint = state => {
            volume.value = state.muted ? 0 : Math.round(state.volume * 100);
            readout.textContent = (state.muted ? 0 : Math.round(state.volume * 100)) + "%";
            volume.setAttribute("aria-valuetext", readout.textContent);
            volume.style.setProperty("--pct", Number(volume.value) / Number(volume.max) * 100 + "%");
            placeVolumeTip();
            mute.setAttribute("aria-label", state.muted ? t("Unmute") : t("Mute"));
            mute.setAttribute("aria-pressed", String(state.muted));
            mute.replaceChildren(icon(state.muted || state.volume === 0 ? paths.soundOff : paths.sound));
            hint.hidden = state.muted || state.volume <= 1;
            if (hint.hidden) volume.removeAttribute("aria-describedby");
            else volume.setAttribute("aria-describedby", hint.id);
            for (const row of modeRows) row.setAttribute("aria-checked", String(row.dataset.value === state.mode));
            for (const row of outputs.list.children) row.setAttribute("aria-checked", String(row.dataset.value === state.device));
        };
        volume.addEventListener("input", () => sound.set({ volume: Number(volume.value) / 100 }), { signal });
        for (const type of ["pointerenter", "focusin"])
            volumeRow.addEventListener(type, () => requestAnimationFrame(placeVolumeTip), { signal });
        window.addEventListener("resize", placeVolumeTip, { signal });
        sound.onChange(paint);
        soundSection.append(modes.column, outputs.column);
        outputs.column.hidden = true;
        // Output devices are listed the first time the style sheet opens.
        loadOutputs = async () => {
            if (outputs.list.childElementCount) return;
            const found = sound.canPickOutput ? await sound.outputs() : [];
            if (signal.aborted) return;
            outputs.column.hidden = found.length < 2;
            outputs.list.replaceChildren(...found.map(({ id, label }) => {
                const row = make("button", "movie-track-option", label);
                row.type = "button";
                row.setAttribute("role", "radio");
                row.dataset.value = id === "default" ? "" : id;
                row.addEventListener("click", () => sound.set({ device: row.dataset.value }), { signal });
                return row;
            }));
            paint(sound.state);
        };
        styleBody.prepend(soundSection);
        paint(sound.state);
    }
    return loadOutputs;
}

export function createPlayerTrackSettings({ctx, root, sound, button, subtitles, styleSheet, refreshCueTiming, redrawCues}) {
    const {media, signal} = ctx;
    // Subtitle style is saved per profile and per device class (TV and phone sizes differ).
    // shortcut: the class is read once when the player opens, not on resize.
    const styleStorageKey = `${ctx.styleKey ?? "familyhub.movie.subtitle-style"}:${innerWidth >= 1600 && !sound ? "tv" : "phone"}`;
    const subtitleStyle = (() => {
        let saved, legacy;
        try { saved = JSON.parse(localStorage.getItem(styleStorageKey)); } catch {}
        try { legacy = localStorage.getItem(subtitleSizeKey); } catch {}
        const pick = (value, choices, fallback) => choices.some(([id]) => id === value) ? value : fallback;
        return {
            size: pick(saved?.size ?? (legacy === "extra-large" ? "large" : legacy), subtitleSizes, "medium"),
            background: pick(saved?.background, subtitleBackgrounds, "shadow"),
            hideSdh: saved?.hideSdh === true
        };
    })();
    const look = make("section", "movie-track-col movie-subtitle-style");
    const preview = make("div", "movie-style-preview");
    preview.setAttribute("role", "img");
    preview.setAttribute("aria-label", t("Subtitle preview"));
    const previewStill = make("canvas", "movie-style-still");
    const previewLine = make("span", "movie-ui-sub", t("This is how subtitles look."));
    preview.append(previewStill, previewLine);
    const hideSdhSwitch = make("button", "movie-switch");
    hideSdhSwitch.type = "button";
    hideSdhSwitch.setAttribute("role", "switch");
    hideSdhSwitch.append(make("span", "", t("Hide sound descriptions")), make("span", "movie-switch-track"));
    const segmented = (label, choices, field) => {
        const group = make("div", "movie-segmented");
        group.setAttribute("role", "radiogroup");
        group.setAttribute("aria-label", label);
        for (const [value, text] of choices) {
            const row = make("button", "movie-track-option", t(text));
            row.type = "button";
            row.dataset.value = value;
            row.setAttribute("role", "radio");
            row.addEventListener("click", () => {
                setSubtitleStyle({ [field]: value });
                row.focus({ preventScroll: true });
            }, { signal });
            group.append(row);
        }
        group.dataset.field = field;
        return group;
    };
    const size = segmented(t("Subtitle size"), subtitleSizes, "size");
    const background = segmented(t("Subtitle background"), subtitleBackgrounds, "background");
    function paintSubtitleStyle() {
        root.dataset.subtitleSize = subtitleStyle.size;
        root.dataset.subtitleBackground = subtitleStyle.background;
        for (const group of [size, background])
            for (const row of group.children) {
                const selected = row.dataset.value === subtitleStyle[group.dataset.field];
                row.setAttribute("aria-checked", String(selected));
                row.tabIndex = selected ? 0 : -1;
            }
        hideSdhSwitch.setAttribute("aria-checked", String(subtitleStyle.hideSdh));
    }
    function setSubtitleStyle(change) {
        Object.assign(subtitleStyle, change);
        try { localStorage.setItem(styleStorageKey, JSON.stringify(subtitleStyle)); } catch {}
        paintSubtitleStyle();
        redrawCues();
    }
    hideSdhSwitch.addEventListener("click", () => setSubtitleStyle({ hideSdh: !subtitleStyle.hideSdh }), { signal });
    // A frame of the current video behind the sample line; drawn once per opening, not continuously.
    function paintPreviewStill() {
        const width = media.videoWidth, height = media.videoHeight;
        if (!width || !height) return;
        previewStill.width = 320;
        previewStill.height = Math.round(320 * height / width);
        try { previewStill.getContext("2d").drawImage(media, 0, 0, previewStill.width, previewStill.height); } catch {}
    }
    look.append(make("h4", "", t("Subtitle style")), size, background, preview, hideSdhSwitch);
    paintSubtitleStyle();

    // Audio delay: the existing audio pipeline only exists for an added audio track, so otherwise the controls stay off.
    const delay = make("section", "movie-track-col movie-audio-delay");
    const delayHead = make("div", "movie-timing-label");
    const delayOutput = make("output");
    delayOutput.setAttribute("aria-label", t("Audio delay value"));
    delayHead.append(make("h4", "", t("Audio delay")), delayOutput);
    const delaySlider = make("input", "movie-delay-slider");
    Object.assign(delaySlider, { type: "range", min: -AUDIO_DELAY_LIMIT, max: AUDIO_DELAY_LIMIT, step: AUDIO_DELAY_STEP, value: 0 });
    delaySlider.setAttribute("aria-label", t("Audio delay"));
    const setDelay = ms => {
        if (!ctx.audioSync) return;
        ctx.audioSync.step(ms - ctx.audioSync.value);
        paintDelay();
    };
    function paintDelay() {
        const ms = ctx.audioSync?.value ?? 0;
        delayOutput.textContent = ms === 0 ? "0 ms" : `${ms < 0 ? "\u2212" : "+"}${Math.abs(ms)} ms`;
        delaySlider.value = String(ms);
        delaySlider.setAttribute("aria-valuetext", ms === 0 ? t("No delay") : t(ms < 0 ? "{0} ms earlier" : "{0} ms later", Math.abs(ms)));
        delaySlider.style.setProperty("--pct", (ms + AUDIO_DELAY_LIMIT) / (2 * AUDIO_DELAY_LIMIT) * 100 + "%");
    }
    const delayLess = button("movie-track-icon", t("Decrease audio delay"), paths.minus, {}, () => setDelay((ctx.audioSync?.value ?? 0) - AUDIO_DELAY_STEP));
    const delayMore = button("movie-track-icon", t("Increase audio delay"), paths.plus, {}, () => setDelay((ctx.audioSync?.value ?? 0) + AUDIO_DELAY_STEP));
    delaySlider.addEventListener("input", () => setDelay(Number(delaySlider.value)), { signal });
    const delayRow = make("div", "movie-delay-row");
    delayRow.append(delayLess, delaySlider, delayMore);
    delay.append(delayHead, delayRow);
    if (!ctx.audioSync) {
        for (const control of [delayLess, delayMore, delaySlider]) control.disabled = true;
        delay.append(make("p", "", t("Audio delay is available for audio tracks you add. Use Find audio in Audio & Subtitles.")));
    }
    paintDelay();
    const subtitleAnnouncement = make("span", "movie-player-sr");
    subtitleAnnouncement.setAttribute("role", "status");
    subtitles.append(subtitleAnnouncement);

    const timing = make("section", "movie-track-col movie-subtitle-timing");
    const timingControls = make("fieldset", "movie-timing-settings");
    const timingFields = make("div", "movie-timing-fields");
    const timingNote = make("p");
    timingNote.id = "movie-subtitle-timing-note";
    timingControls.setAttribute("aria-label", t("Subtitle timing"));
    timingControls.append(timingFields);
    timing.append(make("h4", "", t("Timing")), timingNote, timingControls);
    styleSheet.body.append(timing, look, delay);
    let timingKey, shift = 0, speed = 0;
    let stopHold = () => {};
    let shiftControl, speedControl;
    function addTimingControls() {
        shiftControl = stepper(t("Shift"), 600, 1, "s", () => shift, value => { shift = value; });
        speedControl = stepper(t("Speed"), 500, 2, "%", () => speed, value => { speed = value; });
        signal.addEventListener("abort", () => stopHold(), { once: true });
    }
    function stepper(label, limit, places, unit, read, write) {
        const group = make("div", "movie-timing-stepper");
        group.setAttribute("role", "group");
        group.setAttribute("aria-label", label);
        const heading = make("div", "movie-timing-label");
        const controls = make("div", "movie-timing-controls");
        const output = make("output");
        output.setAttribute("aria-label", t("{0} value", label));
        const reset = button("movie-track-icon", t("Reset subtitle {0}", label.toLowerCase()), paths.reset, {}, () => set(0));
        function set(value) {
            if (timingControls.disabled) return;
            write(Math.min(limit, Math.max(-limit, value)));
            if (timingKey) {
                try {
                    if (shift || speed) localStorage.setItem(timingKey, JSON.stringify({ shift, speed }));
                    else localStorage.removeItem(timingKey);
                } catch {}
            }
            paint();
            refreshCueTiming();
        }
        function paint() {
            const value = read();
            output.textContent = (value > 0 ? "+" : "") + fixed(value / 10 ** places, places) + " " + unit;
            if (value === 0 && reset === document.activeElement) increase.focus({ preventScroll: true });
            reset.hidden = value === 0;
        }
        function adjust(direction, shape, verb) {
            let repeated = false;
            const control = button("movie-track-icon", t(verb, label.toLowerCase()), shape, {}, event => {
                if (!repeated || event.detail === 0) set(read() + direction * (event.shiftKey ? 10 : 1));
                repeated = false;
            });
            control.addEventListener("pointerdown", event => {
                if (event.button !== 0 || !event.isPrimary) return;
                control.focus({ preventScroll: true });
                stopHold();
                repeated = false;
                control.setPointerCapture(event.pointerId);
                const step = event.shiftKey ? 10 : 1;
                let delay = 260;
                function repeat() {
                    repeated = true;
                    set(read() + direction * step);
                    delay = Math.max(45, delay * .78);
                    timer = setTimeout(repeat, delay);
                }
                let timer = setTimeout(repeat, 350);
                stopHold = () => clearTimeout(timer);
            }, { signal });
            for (const type of ["pointerup", "pointercancel", "lostpointercapture", "blur"])
                control.addEventListener(type, () => stopHold(), { signal });
            return control;
        }
        const decrease = adjust(-1, paths.minus, "Decrease subtitle {0}"), increase = adjust(1, paths.plus, "Increase subtitle {0}");
        heading.append(make("span", "", label), reset);
        controls.append(decrease, output, increase);
        group.append(heading, controls);
        group.addEventListener("keydown", event => {
            if (event.key !== "PageUp" && event.key !== "PageDown") return;
            event.preventDefault();
            set(read() + (event.key === "PageUp" ? 10 : -10));
        }, { signal });
        timingFields.append(group);
        return paint;
    }
    function syncTiming() {
        const selected = ctx.subtitlePick?.selectedOptions[0];
        const language = selected?.dataset.language;
        const bitmap = !!language && ctx.burnedSubtitle === Number(selected.value);
        const disabled = !language || bitmap;
        if (disabled && timingControls.contains(document.activeElement))
            styleSheet.close.focus({ preventScroll: true });
        if (disabled) stopHold();
        timingControls.disabled = disabled;
        if (disabled) timingControls.setAttribute("aria-describedby", timingNote.id);
        else timingControls.removeAttribute("aria-describedby");
        timingNote.hidden = !disabled;
        timingNote.textContent = bitmap ? t("Timing is unavailable for image subtitles.") : t("Select a text subtitle to adjust timing.");
        const key = language && !bitmap && ctx.itemId != null
            ? "familyhub.movie.subtitle-timing.v1:" + JSON.stringify([ctx.itemId, language]) : undefined;
        if (key !== timingKey) {
            timingKey = key;
            let saved;
            try { if (key) saved = JSON.parse(localStorage.getItem(key)); } catch {}
            shift = Number.isInteger(saved?.shift) && Math.abs(saved.shift) <= 600 ? saved.shift : 0;
            speed = Number.isInteger(saved?.speed) && Math.abs(saved.speed) <= 500 ? saved.speed : 0;
        }
        shiftControl();
        speedControl();
        refreshCueTiming();
    }
    return {subtitleAnnouncement, subtitleStyle, addTimingControls, syncTiming, paintDelay, paintPreviewStill, stopHold: () => stopHold(),
        get shift() { return shift; }, get speed() { return speed; }};
}

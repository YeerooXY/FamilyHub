// The first request for a film's own subtitles makes the server read the whole file, which can take minutes, and that
// request ends before the subtitles are ready. Ask again until they arrive, and say so beside the choice.
import { text as t } from "./strings.js";

const pause = 5000, longest = 20 * 60 * 1000;

export function subtitleRetries({signal, selected, status, reload}) {
    let failed, timer, started, waiting = false;
    function stop() {
        clearTimeout(timer);
        timer = undefined;
    }
    function settle(text = "") {
        if (waiting || text) status(text);
        waiting = false;
        started = failed = undefined;
    }
    function wait(stream) {
        started ??= Date.now();
        if (Date.now() - started > longest) {
            settle(t("Could not load the subtitles. Close the film and try again."));
            return;
        }
        if (!waiting) status(t("Getting the subtitles ready. The first time can take a few minutes."));
        waiting = true;
        stop();
        timer = setTimeout(() => {
            timer = undefined;
            if (!signal.aborted && selected() === stream.Index) reload(stream);
        }, pause);
    }
    signal.addEventListener("abort", stop, {once: true});
    return {
        watch(track, stream) {
            track.addEventListener("error", () => {
                if (signal.aborted || selected() !== stream.Index) return;
                failed = stream;
                wait(stream);
            });
            track.addEventListener("load", () => { if (failed?.Index === stream.Index) settle(); });
        },
        // Another choice ends the wait.
        changed() {
            if (!failed || selected() === failed.Index) return;
            stop();
            settle();
        }
    };
}

// Reads barcodes with the camera (28 Dec 2026). The phone's own reader is used where the web view has one, and ZXing 0.23.0
// (Apache 2.0, lib/zxing) everywhere. The camera runs only while the scan window is open and looking: it stops with a found
// code, a hidden app and a closed window.
let library, stream, turn = 0;

const load = () => library ??= new Promise((done, failed) => {
    const script = document.createElement('script');
    script.src = 'lib/zxing/zxing.min.js';
    script.onload = done;
    script.onerror = () => { library = undefined; script.remove(); failed(new Error('scanner')); };
    document.head.append(script);
});

export function stop() {
    turn++;
    stream?.getTracks().forEach(track => track.stop());
    stream = undefined;
}

// The part of the camera's picture inside the frame, in the camera's own pixels: the screen shows it smaller, too coarse for thin
// bars. The picture fills its box, so its edges are cut.
function cut(video, frame, canvas) {
    const box = video.getBoundingClientRect(), hole = frame.getBoundingClientRect();
    const scale = Math.max(box.width / video.videoWidth, box.height / video.videoHeight);
    const width = Math.min(video.videoWidth, hole.width / scale), height = Math.min(video.videoHeight, hole.height / scale), size = Math.min(1, 1200 / width);
    canvas.width = Math.round(width * size);
    canvas.height = Math.round(height * size);
    canvas.getContext('2d', {willReadFrequently: true}).drawImage(video, (video.videoWidth - width) / 2, (video.videoHeight - height) / 2, width, height, 0, 0, canvas.width, canvas.height);
}

function decoder() {
    const zxing = window.ZXing, reader = new zxing.MultiFormatOneDReader(new Map([
        [zxing.DecodeHintType.POSSIBLE_FORMATS, [zxing.BarcodeFormat.EAN_13, zxing.BarcodeFormat.EAN_8, zxing.BarcodeFormat.UPC_A]], [zxing.DecodeHintType.TRY_HARDER, true]]));
    const hints = new Map([[zxing.DecodeHintType.TRY_HARDER, true]]);
    return (canvas, even) => {
        const light = new zxing.HTMLCanvasElementLuminanceSource(canvas);
        try { return reader.decode(new zxing.BinaryBitmap(even ? new zxing.HybridBinarizer(light) : new zxing.GlobalHistogramBinarizer(light)), hints).getText(); }
        catch { return ''; } // no code in this picture
    };
}

async function own() {
    try {
        const kinds = await window.BarcodeDetector.getSupportedFormats();
        return kinds.includes('ean_13') ? new window.BarcodeDetector({formats: ['ean_13', 'ean_8', 'upc_a'].filter(kind => kinds.includes(kind))}) : null;
    } catch { return null; }
}

// Tells the app how the camera is: "" once it shows, else "denied", "none" or "failed".
async function look(video, frame, app) {
    stop();
    const mine = turn, say = state => { if (mine === turn) app.invokeMethodAsync('Camera', state).catch(() => {}); };
    if (!navigator.mediaDevices?.getUserMedia) return say('none');
    try {
        const picture = await navigator.mediaDevices.getUserMedia({audio: false, video: {facingMode: 'environment', width: {ideal: 1920}, height: {ideal: 1080}}});
        if (mine !== turn) return picture.getTracks().forEach(track => track.stop()); // closed while the camera was starting
        stream = picture;
        picture.getVideoTracks()[0].applyConstraints({advanced: [{focusMode: 'continuous'}]}).catch(() => {});
        video.srcObject = picture;
        await Promise.all([load(), video.play()]);
        if (mine !== turn) return;
        say('');
        const canvas = document.createElement('canvas'), read = decoder(), phone = await own();
        let last = '';
        for (let round = 0; mine === turn; round++) {
            if (video.videoWidth && video.offsetParent) {
                cut(video, frame, canvas);
                const code = (await phone?.detect(canvas).catch(() => []))?.[0]?.rawValue || read(canvas, round % 2 === 0);
                if (mine !== turn) return;
                // Two pictures have to agree: one alone is misread now and then.
                if (code && code === last) {
                    stop();
                    app.invokeMethodAsync('Scanned', code).catch(() => {});
                    return;
                }
                if (code) last = code;
            }
            await new Promise(done => setTimeout(done, 90));
        }
    } catch (problem) {
        if (mine !== turn) return;
        say(problem?.name === 'NotAllowedError' ? 'denied' : problem?.name === 'NotFoundError' || problem?.name === 'OverconstrainedError' ? 'none' : 'failed');
        stop();
    }
}

export async function start(sheet, app) {
    const dialog = document.getElementById(sheet), video = dialog?.querySelector('video'), frame = dialog?.querySelector('.gro-camera-frame');
    if (!dialog?.open || !video) return;
    if (!dialog._scanBound) {
        dialog._scanBound = true;
        const seen = () => {
            if (document.hidden) stop();
            else if (dialog.open && !stream && video.isConnected && video.offsetParent) look(video, frame, app);
        };
        document.addEventListener('visibilitychange', seen);
        dialog.addEventListener('close', () => {
            document.removeEventListener('visibilitychange', seen);
            dialog._scanBound = false;
            stop();
            app.invokeMethodAsync('Closed').catch(() => {});
        }, {once: true});
    }
    look(video, frame, app);
}

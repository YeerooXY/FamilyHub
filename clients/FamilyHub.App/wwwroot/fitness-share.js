// The image shared for a personal record: the gold record page at phone-screen proportions (1080 x 1920) with the
// lifter's photo, the title, exercise, lift and the date and time. Returns a PNG data URL.
(() => {
    const W = 1080, H = 1920;

    function rounded(context, x, y, w, h, r) {
        context.beginPath();
        context.moveTo(x + r, y); context.arcTo(x + w, y, x + w, y + h, r); context.arcTo(x + w, y + h, x, y + h, r);
        context.arcTo(x, y + h, x, y, r); context.arcTo(x, y, x + w, y, r); context.closePath();
    }

    function sparkle(context, x, y, size) {
        context.beginPath();
        context.moveTo(x, y - size); context.lineTo(x + size * .24, y - size * .24); context.lineTo(x + size, y);
        context.lineTo(x + size * .24, y + size * .24); context.lineTo(x, y + size); context.lineTo(x - size * .24, y + size * .24);
        context.lineTo(x - size, y); context.lineTo(x - size * .24, y - size * .24); context.closePath(); context.fill();
    }

    const load = source => new Promise(resolve => {
        if (!source) return resolve(null);
        const image = new Image();
        image.onload = () => resolve(image); image.onerror = () => resolve(null); image.src = source;
    });

    // Writes centred text at the largest size up to `size` that fits within `width`.
    function fitted(context, text, weight, size, font, y, width) {
        context.font = `${weight} ${size}px ${font}`;
        const shrink = Math.min(1, width / context.measureText(text).width);
        context.font = `${weight} ${Math.floor(size * shrink)}px ${font}`;
        context.fillText(text, W / 2, y);
    }

    // The page's gold text: pale at the top of a line, deep gold at its foot.
    function gold(context, top, bottom) {
        const fill = context.createLinearGradient(0, top, 0, bottom);
        fill.addColorStop(0, '#fff6cf'); fill.addColorStop(.5, '#ffd24a'); fill.addColorStop(1, '#e09400');
        return fill;
    }

    window.familyhub = window.familyhub || {};
    familyhub.recordCard = async card => {
        const canvas = document.createElement('canvas');
        canvas.width = W; canvas.height = H;
        const context = canvas.getContext('2d');
        const font = getComputedStyle(document.body).fontFamily || 'sans-serif';

        context.fillStyle = '#000'; context.fillRect(0, 0, W, H);
        const backdrop = await load('fitness-icons/pr-bg.webp');
        if (backdrop) {
            const scale = Math.max(W / backdrop.width, H / backdrop.height);
            context.drawImage(backdrop, (W - backdrop.width * scale) / 2, (H - backdrop.height * scale) / 2, backdrop.width * scale, backdrop.height * scale);
        }
        const shade = context.createLinearGradient(0, H * .4, 0, H);
        shade.addColorStop(0, '#0000'); shade.addColorStop(1, '#000000b3');
        context.fillStyle = shade; context.fillRect(0, 0, W, H);

        context.fillStyle = '#ffffff';
        [[90, 160, 26], [960, 230, 20], [180, 620, 16], [930, 760, 24], [120, 1180, 20], [980, 1320, 16], [520, 120, 14], [860, 1560, 22], [220, 1640, 14]]
            .forEach(([x, y, size]) => sparkle(context, x, y, size));

        context.textAlign = 'center'; context.shadowColor = '#000'; context.shadowBlur = 36;
        context.fillStyle = gold(context, 180, 280);
        fitted(context, card.title.toUpperCase(), 900, 76, font, 250, 860);

        const photo = await load(card.photo);
        const box = { x: 120, y: 340, w: 840, h: 840 };
        context.save();
        rounded(context, box.x, box.y, box.w, box.h, 56);
        if (photo) {
            context.clip();
            const scale = Math.max(box.w / photo.width, box.h / photo.height);
            context.drawImage(photo, box.x + (box.w - photo.width * scale) / 2, box.y + (box.h - photo.height * scale) / 2, photo.width * scale, photo.height * scale);
            context.restore();
            rounded(context, box.x, box.y, box.w, box.h, 56);
            context.lineWidth = 10; context.strokeStyle = '#ffd24a'; context.stroke();
        } else {
            context.fillStyle = '#0000008c'; context.fill(); context.restore();
        }

        context.fillStyle = '#d9c68f';
        fitted(context, card.when, 700, 44, font, 1260, 860);
        context.fillStyle = '#ffffff';
        fitted(context, card.exercise, 800, 76, font, 1420, 860);
        context.fillStyle = gold(context, 1440, 1600);
        fitted(context, card.lift, 900, 160, font, 1600, 860);
        return canvas.toDataURL('image/png');
    };
})();

// A camera photo as a JPEG for a record: at most `size` px on its long side and `maxBytes`, turned the way the camera held it.
// Returns base64 without the data URL prefix.
(() => {
    window.familyhub = window.familyhub || {};
    const encode = (image, size, quality) => {
        const scale = Math.min(1, size / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(image.naturalWidth * scale); canvas.height = Math.round(image.naturalHeight * scale);
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/jpeg', quality);
    };
    familyhub.shrinkPhoto = async (streamRef, size, maxBytes) => {
        const url = URL.createObjectURL(new Blob([await streamRef.arrayBuffer()]));
        try {
            const image = new Image();
            await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = url; });
            for (const [edge, quality] of [[size, .86], [Math.round(size * .7), .8], [Math.round(size * .5), .72]]) {
                const data = encode(image, edge, quality).split(',')[1];
                if (data.length * 3 / 4 <= maxBytes) return data;
            }
            throw new Error('The photo stays too large.');
        } finally { URL.revokeObjectURL(url); }
    };
})();

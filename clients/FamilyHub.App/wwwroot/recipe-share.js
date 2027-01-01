// A recipe as a file for someone else (1 Jan 2027): A4 pages in a PDF, or one tall picture for a chat. Both are drawn on a
// canvas from what the recipe page shows; a PDF page holds its drawing as a JPEG at 300 dots an inch, so every phone, printer
// and language gets the same page without fonts inside the file.
(() => {
    const INK = '#17171a', MUTED = '#5b5b63', LINE = '#dcdce0';
    const PAGE = {width: 877, height: 1240, side: 54, top: 50, scale: 2480 / 877};
    const TALL = {width: 540, side: 28, top: 28, scale: 2};
    const MOST_PIXELS = 16e6; // iPhones refuse a larger canvas

    const load = source => new Promise(resolve => {
        if (!source) return resolve(null);
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => resolve(null);
        image.src = source;
    });

    // Draws into `pen` at once, or with `pen` null only measures. Every method returns where the next thing may start.
    function painter(pen, ruler, family) {
        const use = (size, weight) => { ruler.font = `${weight} ${size}px ${family}`; if (pen) pen.font = ruler.font; };
        const fits = (words, width) => ruler.measureText(words).width <= width;
        function lines(text, width) {
            const out = [];
            let line = '';
            for (let word of text.split(/[ \n\t]+/)) {
                if (line && !fits(line + ' ' + word, width)) { out.push(line); line = ''; }
                // A word wider than its column goes on in the next line.
                while (!fits(word, width) && word.length > 1) {
                    let cut = word.length - 1;
                    while (cut > 1 && !fits(word.slice(0, cut), width)) cut--;
                    if (line) { out.push(line); line = ''; }
                    out.push(word.slice(0, cut));
                    word = word.slice(cut);
                }
                line = line ? line + ' ' + word : word;
            }
            if (line) out.push(line);
            return out;
        }
        return {
            text(text, x, y, {size = 16, weight = 400, colour = INK, width = 1e5, height = 1.3, right = false} = {}) {
                if (!text) return y;
                use(size, weight);
                const all = lines(text, width);
                if (pen) {
                    pen.fillStyle = colour;
                    pen.textAlign = right ? 'right' : 'left';
                    pen.textBaseline = 'alphabetic';
                    all.forEach((line, index) => pen.fillText(line, x, y + size * (.98 + index * height)));
                }
                return y + all.length * size * height;
            },
            measure(text, size, weight) { use(size, weight); return ruler.measureText(text).width; },
            rule(x, y, width) { if (pen) { pen.fillStyle = LINE; pen.fillRect(x, y, width, 1); } },
            // Fills the box and cuts what is left over; round for a plate.
            photo(image, x, y, width, height, round) {
                if (!pen) return;
                pen.save();
                pen.beginPath();
                if (round) pen.arc(x + width / 2, y + height / 2, width / 2, 0, 7); else pen.rect(x, y, width, height);
                pen.clip();
                const zoom = Math.max(width / image.naturalWidth, height / image.naturalHeight), w = image.naturalWidth * zoom, h = image.naturalHeight * zoom;
                pen.drawImage(image, x + (width - w) / 2, y + (height - h) / 2, w, h);
                pen.restore();
                if (round) { pen.strokeStyle = LINE; pen.lineWidth = 6; pen.beginPath(); pen.arc(x + width / 2, y + height / 2, width / 2 - 3, 0, 7); pen.stroke(); }
            },
            image(image, x, y, width, height) { if (pen && image) pen.drawImage(image, x, y, width, height); },
            rating(x, y, width, value) {
                if (!pen) return;
                const bar = pen.createLinearGradient(x, 0, x + width, 0);
                bar.addColorStop(0, '#d8473d'); bar.addColorStop(.5, '#e8a92c'); bar.addColorStop(1, '#4fae5c');
                pen.fillStyle = bar; pen.fillRect(x, y, width, 6);
                pen.beginPath(); pen.arc(x + 7 + (width - 14) * value / 10, y + 3, 6, 0, 7); pen.fillStyle = '#fff'; pen.fill(); pen.strokeStyle = INK; pen.lineWidth = 3; pen.stroke();
            },
        };
    }

    // A heading, then names on the left and values on the right, with a line between two.
    function table(paint, heading, rows, x, y, width, {size, gap, muted = false}) {
        y = paint.text(heading, x, y, {size: size + 1, weight: 600}) + gap;
        for (const [name, value] of rows) {
            paint.rule(x, y, width);
            y += gap;
            const room = value ? Math.min(paint.measure(value, size, 600), width * .55) : 0;
            const left = paint.text(name, x, y, {size, width: width - room - 10, colour: muted ? MUTED : INK});
            const right = paint.text(value, x + width, y, {size, weight: 600, width: width * .55, right: true});
            y = Math.max(left, right) + gap;
        }
        return y;
    }

    function values(paint, recipe, x, y, width, look) {
        if (recipe.facts.length) y = table(paint, recipe.serving, recipe.facts, x, y, width, {...look, muted: true});
        if (recipe.rating === null || recipe.rating === undefined) return y;
        y += 8;
        const written = recipe.rating.toLocaleString(document.documentElement.lang || undefined, {maximumFractionDigits: 1});
        paint.text(recipe.ratingName, x, y + 5, {size: look.size, colour: MUTED});
        y = paint.text(written, x + width, y, {size: look.size + 7, weight: 700, right: true}) + 6;
        paint.rating(x, y, width, recipe.rating);
        return paint.text(recipe.ratingNote, x, y + 16, {size: 12.5, colour: MUTED, width}) + 4;
    }

    // One row of the method; `beside` puts the words next to the picture, otherwise they stand under it.
    // `size` is how wide its pictures are beside their words.
    function row(paint, recipe, entry, x, y, width, beside, size = 148) {
        const edge = beside ? 64 : 52, gap = beside ? 20 : 14, column = (width - edge - gap) / 2, top = y;
        paint.text(entry.at, x, y, {size: beside ? 38 : 32, weight: 700, height: 1});
        if (entry.timed) paint.text(recipe.minute, x, y + (beside ? 42 : 36), {size: 14, colour: MUTED});
        let end = y + (beside ? 62 : 54);
        entry.steps.forEach((step, index) => {
            const left = x + edge + index * (column + gap), alone = entry.steps.length === 1, drawn = step.picture || step.served;
            const wide = beside || alone, art = !drawn ? 0 : beside ? size : alone ? column : Math.min(column, 200), height = art * 200 / 266;
            if (step.served) paint.photo(recipe.image, left + (art - height) / 2, y, height, height, true);
            else paint.image(step.picture, left + (wide ? 0 : (column - art) / 2), y, art, height);
            const words = wide && art ? left + art + 14 : left, room = (alone ? width - edge : column) - (wide && art ? art + 14 : 0);
            const start = wide ? y : y + height + 8;
            const under = paint.text(step.text, words, start, {size: 15.5, weight: 600, width: room});
            end = Math.max(end, y + height, paint.text(step.uses, words, under + 3, {size: 14, colour: MUTED, width: room}));
        });
        return Math.max(end, top);
    }

    // The first A4 page opens with three columns; those that have nothing to show leave their room to the others.
    function pageHead(paint, recipe, shape) {
        const width = shape.width - 2 * shape.side, x = shape.side;
        let y = paint.text(recipe.title, x, shape.top, {size: recipe.title.length > 40 ? 34 : 48, weight: 700, width, height: 1.1});
        y = paint.text(recipe.about, x, y + 8, {size: 18, colour: MUTED}) + 18;
        const facts = recipe.facts.length > 0, look = {size: 15, gap: recipe.ingredients.length > 14 ? 3 : 5}, gap = 28;
        const first = facts ? 210 : 0, photo = recipe.image ? 250 : 0;
        const middle = width - (first ? first + gap : 0) - (photo ? photo + gap : 0);
        const a = first ? values(paint, recipe, x, y, first, look) : y;
        const b = table(paint, recipe.needed, recipe.ingredients, x + (first ? first + gap : 0), y, middle, look);
        const end = Math.max(a, b, photo ? y + 300 : 0);
        if (photo) paint.photo(recipe.image, x + width - photo, y, photo, Math.min(end - y, 480));
        return end;
    }

    function tallHead(paint, recipe, shape) {
        const width = shape.width - 2 * shape.side, x = shape.side;
        let y = shape.top;
        if (recipe.image) { paint.photo(recipe.image, 0, 0, shape.width, 330); y = 352; }
        y = paint.text(recipe.title, x, y, {size: 38, weight: 700, width, height: 1.1});
        y = paint.text(recipe.about, x, y + 6, {size: 18, colour: MUTED}) + 20;
        if (recipe.facts.length) y = values(paint, recipe, x, y, width, {size: 17, gap: 6}) + 20;
        return table(paint, recipe.needed, recipe.ingredients, x, y, width, {size: 17, gap: 6});
    }

    function canvasOf(width, height, scale) {
        const canvas = document.createElement('canvas'), pen = canvas.getContext('2d');
        const fitting = Math.min(scale, Math.sqrt(MOST_PIXELS / (width * height)));
        canvas.width = Math.round(width * fitting);
        canvas.height = Math.round(height * fitting);
        pen.scale(fitting, fitting);
        pen.fillStyle = '#fff';
        pen.fillRect(0, 0, width, height);
        return [canvas, pen];
    }

    const jpeg = canvas => {
        const data = canvas.toDataURL('image/jpeg', .9);
        const result = {data: data.slice(data.indexOf(',') + 1), width: canvas.width, height: canvas.height};
        canvas.width = canvas.height = 0; // Safari keeps the memory of a canvas that is only let go
        if (!result.data) throw new Error('The picture came out empty.');
        return result;
    };

    function drawPages(recipe, ruler, family) {
        const shape = PAGE, width = shape.width - 2 * shape.side, bottom = shape.height - shape.top, pages = [];
        let canvas, pen, paint, y;
        const turn = () => { if (canvas) pages.push(jpeg(canvas)); [canvas, pen] = canvasOf(shape.width, shape.height, shape.scale); paint = painter(pen, ruler, family); y = shape.top; };
        const measure = painter(null, ruler, family);
        turn();
        y = pageHead(paint, recipe, shape) + 14;
        // Slightly smaller pictures when that saves a second page.
        const size = [148, 130, 112].find(size => recipe.rows.reduce((end, entry) => end + row(measure, recipe, entry, shape.side, 0, width, true, size) + 26, y) <= bottom) ?? 148;
        for (const entry of recipe.rows) {
            const tall = row(measure, recipe, entry, shape.side, 0, width, true, size) + 26;
            if (y + tall > bottom && y > shape.top) turn(); else paint.rule(shape.side, y, width);
            y = row(paint, recipe, entry, shape.side, y + 13, width, true, size) + 13;
        }
        pages.push(jpeg(canvas));
        return pages;
    }

    function drawTall(recipe, ruler, family) {
        const shape = TALL, width = shape.width - 2 * shape.side;
        const all = paint => {
            let y = tallHead(paint, recipe, shape) + 16;
            for (const entry of recipe.rows) { paint.rule(shape.side, y, width); y = row(paint, recipe, entry, shape.side, y + 18, width, false) + 18; }
            return y + 10;
        };
        const [canvas, pen] = canvasOf(shape.width, Math.ceil(all(painter(null, ruler, family))), shape.scale);
        all(painter(pen, ruler, family));
        return jpeg(canvas);
    }

    // The smallest PDF that holds one picture on each A4 page.
    function pdf(pages, title) {
        const parts = [], places = [];
        let length = 0;
        const add = text => { parts.push(text); length += text.length; };
        const object = (number, text) => { places[number] = length; add(`${number} 0 obj\n${text}\nendobj\n`); };
        const named = '<FEFF' + [...Array(title.length).keys()].map(at => title.charCodeAt(at).toString(16).padStart(4, '0')).join('') + '>';
        add('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
        object(1, '<</Type/Catalog/Pages 2 0 R/ViewerPreferences<</DisplayDocTitle true>>>>');
        object(2, `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, at) => `${4 + at * 3} 0 R`).join(' ')}]>>`);
        object(3, `<</Title${named}/Producer(FamilyHub)>>`);
        pages.forEach((page, at) => {
            const number = 4 + at * 3, draw = 'q 595.28 0 0 841.89 0 0 cm /P Do Q', data = atob(page.data);
            object(number, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595.28 841.89]/Resources<</XObject<</P ${number + 2} 0 R>>>>/Contents ${number + 1} 0 R>>`);
            object(number + 1, `<</Length ${draw.length}>>stream\n${draw}\nendstream`);
            object(number + 2, `<</Type/XObject/Subtype/Image/Width ${page.width}/Height ${page.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${data.length}>>stream\n${data}\nendstream`);
        });
        const start = length, count = places.length;
        add(`xref\n0 ${count}\n0000000000 65535 f \n` + places.slice(1).map(place => `${String(place).padStart(10, '0')} 00000 n \n`).join(''));
        add(`trailer<</Size ${count}/Root 1 0 R/Info 3 0 R>>\nstartxref\n${start}\n%%EOF\n`);
        return btoa(parts.join(''));
    }

    window.familyhub = window.familyhub || {};
    // Returns the finished file in base64. `kind` is "pdf" or "picture".
    window.familyhub.recipeShare = async (kind, recipe) => {
        const family = getComputedStyle(document.body).fontFamily, ruler = document.createElement('canvas').getContext('2d');
        recipe.image = await load(recipe.photo);
        for (const step of recipe.rows.flatMap(entry => entry.steps)) {
            step.served = Boolean(step.served && recipe.image);
            step.picture = step.art && !step.served ? await load('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(step.art)) : null;
        }
        return kind === 'pdf' ? pdf(drawPages(recipe, ruler, family), recipe.title) : drawTall(recipe, ruler, family).data;
    };
})();

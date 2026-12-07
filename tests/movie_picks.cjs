// The three recommended releases: best quality (well shared, fast), a 1080p middle ground, budget.
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

(async () => {
    const {pickReleases, eligible} = await import(pathToFileURL(path.resolve(__dirname, '../clients/FamilyHub.App/wwwroot/movie-picks.js')).href);
    const make = (title, height, gb, seeders, extra = {}) => ({
        title, height, size: gb * 1e9, seeders, minutes: 120, audio: [], quality: {tier: 'web'},
        seconds: gb * 1e9 * 8 / (Math.min(80, Math.max(1, seeders * 2)) * 1e6), ...extra
    });
    const rows = [
        make('Film 2024 2160p UHD BluRay REMUX DV HDR HEVC TrueHD Atmos 7.1', 2160, 60, 40),
        make('Film 2024 2160p BluRay x265 HDR10 DDP 5.1', 2160, 22, 25),
        make('Film 2024 2160p WEB-DL DDP5.1 HDR H265', 2160, 14, 12),
        make('Film 2024 1080p BluRay x264 DTS', 1080, 9, 30),
        make('Film 2024 1080p WEB-DL x264', 1080, 4, 50),
        make('Film 2024 1080p WEBRip x264', 1080, 1.8, 80),
        make('Film 2024 2160p BluRay Ai Upscaled x265 60fps', 2160, 30, 99, {upscaled: true}),
        make('Film 2024 4320p 8K REMUX', 4320, 120, 99),
        make('Film 2024 1080p HDCAM', 1080, 2, 99, {quality: {tier: 'poor'}}),
        make('Film 2024 2160p REMUX HDR', 2160, 70, 4),
        make('Film 2024 1080p BluRay', 1080, 12, 0, {unavailable: true}),
        make('Film 2024 2160p WEB-DL', 2160, 15, 9, {site: 'Videa'})
    ];
    const picks = pickReleases(rows);
    assert.deepEqual(picks.map(pick => pick.slot), ['best', 'middle', 'budget']);
    assert.equal(picks[0].row, rows[0], 'best: highest score with at least 10 seeders');
    assert.equal(picks[1].row, rows[3], 'middle: the best 1080p release (no 1080p file is in the 12 to 40 GB range here)');
    assert.equal(picks[2].row, rows[4], 'budget: the smallest release above the quality floor (1.8 GB for two hours is too crushed)');
    assert.equal(new Set(picks.map(pick => pick.row)).size, 3, 'a release is never picked twice');
    for (const hidden of [rows[6], rows[7], rows[8], rows[10], rows[11]])
        assert.equal(eligible(hidden), false, hidden.title + ' is never recommended');

    // Too slow for "best": a 60 GB remux with 10 seeders needs more than two days, so a quicker release wins.
    const slow = [make('Film 2024 2160p REMUX HDR TrueHD Atmos', 2160, 600, 10), make('Film 2024 2160p BluRay x265 HDR', 2160, 20, 12)];
    assert.equal(pickReleases(slow)[0].row, slow[1], 'best must finish within two days');

    // A 1080p file in the usual size range wins the middle over a 4K file of the same size.
    const sized = [make('Film 2024 2160p REMUX DV TrueHD Atmos', 2160, 50, 40), make('Film 2024 2160p BluRay x265 HDR', 2160, 20, 30),
        make('Film 2024 1080p BluRay REMUX DTS-HD MA', 1080, 25, 30), make('Film 2024 720p WEB-DL', 720, 2, 60)];
    assert.equal(pickReleases(sized)[1].row, sized[2], 'middle: 1080p in range');

    // The middle ground is never bigger than the best pick (Scary Movie 2: 9.7 GB middle under a 6.7 GB best).
    const scary = [make('Scary Movie 2 2001 1080p BluRay DDP5.1', 1080, 6.7, 19, {minutes: 83}),
        make('Scary Movie 2 2001 1080p BluRay', 1080, 9.7, 60, {minutes: 83}), make('Scary Movie 2 2001 1080p BluRay H265 AC3', 1080, 2, 17, {minutes: 83})];
    const scaryPicks = pickReleases(scary);
    assert.equal(scaryPicks[0].row, scary[0]);
    assert.ok(scaryPicks.every(pick => pick.slot !== 'middle' || pick.row.size < scary[0].size), 'middle is smaller than best');
    assert.ok(!scaryPicks.some(pick => pick.row === scary[1]), 'the bigger 1080p copy is not recommended');

    // Hungarian audio raises a release.
    const dubbed = [make('Film 2024 1080p BluRay x264', 1080, 10, 20, {audio: ['hu']}), make('Film 2024 1080p BluRay x265', 1080, 10, 20)];
    assert.equal(pickReleases(dubbed)[0].row, dubbed[0]);

    assert.deepEqual(pickReleases([make('Film 1080p CAM', 1080, 2, 40, {quality: {tier: 'poor'}})]), []);
    console.log('movie picks passed');
})().catch(error => { console.error(error); process.exit(1); });

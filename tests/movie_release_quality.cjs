// Release names that are stretched up from a lower resolution are labelled and never ranked as premium 4K.
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

(async () => {
    const {releaseQuality} = await import(pathToFileURL(path.resolve(__dirname, '../clients/FamilyHub.App/wwwroot/movie-releases.js')).href);
    const upscaled = [
        'The Terminator 1984 2160p BluRay REMUX HEVC AI RIFE DV HDR10 DTS HD MA',
        'The Terminator 1984 2160p Ai Upscaled 10Bit H265 DTS HD MA 5 1 MULTI DirtyHippie RIFE 4 14v2 60fps',
        'The Terminator.1984 2160p AI Upscaled Remastered.Open Matte WBDL 60FPS sdr H265 DTS7.1 Marjenbo',
        'The Terminator 1984 The Enhanced Extended Cut 2160P Open Matte Fan Edit V4 1 JAY 2160P Ai Upscale 48FPS H265',
        'The Terminator (1984) + Featurettes (2160p Bluray AI x265 HEVC 10bit AAC 5.1 Joy) [UTR]',
        'The Terminator 1984 UHD BluRay Upscaled 2160p HDR10 DV HEVC DTS'];
    const genuine = [
        'The Terminator 1984 2160p UHD Blu ray REMUX DV HDR HEVC TrueHD 7 1 Atmos W32',
        'The Terminator 1984 UHD BluRay 2160p HDR10 DV HEVC TrueHD Atmos 7.1 x265-E',
        'Terminator 2 Judgment Day 1991 2160p Bluray x265 DDP+DTS-KiNGDOM',
        'A.I. Artificial Intelligence 2001 2160p UHD BluRay REMUX HDR10 HEVC TrueHD 7.1',
        'Saving Private Ryan 1998 1080p BluRay x264',
        'Fail 2160p WEB-DL DDP5.1 H.265'];
    for (const title of upscaled) {
        const quality = releaseQuality(title, 2160, 20e9, 107);
        assert.equal(quality.upscaled, true, title);
        assert.equal(quality.tier, '4k-web', title + ' is not ranked as HDR or remux');
        assert.equal(/Dolby Vision|HDR|Remux/.test(quality.picture), false, title + ' does not claim HDR or remux');
    }
    for (const title of genuine) assert.equal(releaseQuality(title, title.includes('1080p') ? 1080 : 2160, 20e9, 107).upscaled, false, title);
    assert.equal(releaseQuality('The Terminator 1984 2160p UHD Blu ray REMUX DV HDR HEVC', 2160, 60e9, 107).tier, '4k-remux');
    assert.equal(releaseQuality('Old Film 720p AI Upscaled', 720, 2e9, 100).upscaled, false, 'only 1080p and larger can be flagged');
    console.log('release quality: upscales are flagged and demoted');
})().catch(error => { console.error(error); process.exitCode = 1; });

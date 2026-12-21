// The workout stage's main button in browser tests. A timed set gives five seconds to get ready and then counts, so the button is
// left alone until the set has run a second; pressing it earlier would call the start off.
const waiting = page => page.evaluate(() => {
    const hold = document.querySelector('.wk-hold');
    return !!hold && (hold.hasAttribute('data-lead') || document.getElementById('wk-hold-time').textContent.trim() === '0:00');
});
async function pressMain(page) {
    if (!await waiting(page)) await page.locator('#wk-set-done').dispatchEvent('click').catch(() => {});
}
module.exports = {pressMain, waiting};

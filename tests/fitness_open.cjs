// Opens today's workout from the Fitness home: Start workout asks which workout to do, unless one is under way or was chosen today.
module.exports = async function openLift(page) {
    await page.locator('#fit-tile-lift').click();
    const recommended = page.locator('#fit-start-recommended');
    await page.locator('#fit-start-recommended, .fit-lift').first().waitFor();
    if (await recommended.count()) await recommended.click();
    await page.locator('.fit-lift').waitFor();
};

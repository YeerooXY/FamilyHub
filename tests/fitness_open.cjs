// Opens today's workout from the Fitness home: Start workout asks which workout to do; one already chosen for today comes first.
module.exports = async function openLift(page) {
    await page.locator('#fit-tile-lift').click();
    await page.locator('#fit-start-recommended').waitFor();
    await page.locator('#fit-start-continue, #fit-start-recommended').first().click();
    await page.locator('.fit-lift').waitFor();
};

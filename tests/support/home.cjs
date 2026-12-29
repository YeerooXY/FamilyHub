// The way home as a person takes it: the home button in Music and Groceries, elsewhere the back arrow (a film page has its own), one step at a time.
async function goHome(page) {
    const home = page.locator('.workspace[data-app-view="Hub"]');
    const ways = [page.locator('#open-hub'), page.locator('#header-back'), page.locator('.movie-title-back'), page.locator('#fit-back')];
    await page.locator('.workspace[data-app-view]').first().waitFor();
    for (let step = 0; step < 8 && !await home.count(); step++) {
        for (const way of ways) if (await way.first().isVisible()) { await way.first().click(); break; }
        await home.waitFor({timeout: 700}).catch(() => {});
    }
    await page.locator('.hub-card.hub-music').waitFor();
}

// The profile picture, with Settings, Switch profile and Feedback behind it, is on the home screen only.
async function openProfile(page) {
    await goHome(page);
    await page.locator('#profile-toggle').click();
}

module.exports = {goHome, openProfile};

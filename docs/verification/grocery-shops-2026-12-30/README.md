# Groceries: empty shops, doubles and litres (30 Dec 2026)

Reported: some products show twice, and Spar shows none.

- Two of the three Spar branches in use listed nothing in the official price list. The nearest branch of the chain with prices, within 30 km, now takes their place.
- Many products share one name and price under several barcodes. A copy of the live prices went from 669 to 464 rows at Aldi, 863 to 802 at Penny and 9,740 to 9,705 at Auchan. The same name at another price or size stays.
- Auchan's pages spell the unit "liter", which was read as a piece. 1,597 drinks and oils are corrected when the server starts, and new pages are read correctly.
- An offer is left out when another chosen shop asks less for the same product.

Checked: `test_grocery_*.py`, `tests/grocery_shop.cjs` on the profiles windows-chromium-1280, mac-webkit-1280, android-chrome-360 and iphone-safari-13 (emulated). Open: a look on a real phone.

// node render.js  (needs playwright from agent-dock)
const { chromium } = require('C:/Users/7yeer/Projects/agent-dock/node_modules/playwright');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1400, height: 1700 }, deviceScaleFactor: 1 });
  await p.goto('file:///' + __dirname.replace(/\\/g, '/') + '/contact-sheet.html');
  await p.screenshot({ path: __dirname + '/contact-sheet.png', fullPage: false });
  await b.close();
})();

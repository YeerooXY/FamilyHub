const { chromium } = require('C:/Users/7yeer/Projects/agent-dock/node_modules/playwright');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1400, height: 1050 } });
  await p.goto('file:///' + process.cwd().split(String.fromCharCode(92)).join('/') + '/big-sheet.html');
  await p.screenshot({ path: 'big-1.png', clip: { x: 0, y: 0, width: 1400, height: 500 } });
  await p.screenshot({ path: 'big-2.png', clip: { x: 0, y: 500, width: 1400, height: 550 } });
  await b.close();
})();

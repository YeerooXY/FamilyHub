# FamilyHub admin transfer queue

2 December 2026. Tested the `/admin` page with the project’s Playwright fixture, including long titles and missing artwork.

- Finished and no-demand transfers move to collapsed Seeding history. Stopped transfers below their goal and transfers with errors remain in the queue. A torrent present in both the current snapshot and stored history appears once. The public upload cap applies per transfer.
- Checked opening and closing history, Tab and Shift+Tab order, Enter, Space, touch, tracker filters, visible focus, and focus retention during refresh. Also checked empty queues, stale speeds, retry, and pause feedback. The disclosure changes immediately in both motion settings. The existing progress meter suppresses its transition with reduced motion.
- Chromium on Windows at 1280 and 2000 CSS pixels, Chromium tablet at 768, Android Chrome emulation at 360, desktop WebKit at 1280 for Mac Safari, and iPhone 13 WebKit emulation with reduced motion. Inspected queue and history captures for wrapping, alignment and page overflow. Physical devices, native Apple font rendering and screen-reader speech remain open.
- Published the three static assets without restarting the web service. Compared the live HTTPS responses byte for byte with the tested files and confirmed the transfer API requires sign-in. Signed-in browser checks used fixture data.

## Catalogue references

- app: Apple Music
  file: media/apps/01M89QW3CV6G8M57T79ZGC88QR/ppdtcrq1t2qkr0c9cw-sm-1254fa61.webp
  took: Keep artwork beside current items and place the title first in a compact list.
- app: Monzo
  file: media/apps/01M4Y9XFGY3M4AY6M7B8ZPKWDA/ppqa8aanhrsnvpb39g-sm-b2f2c176.webp
  took: Place filters above history and keep dates beside the corresponding entry.
- app: AllTrails
  file: media/apps/01M4ZYDG1R7T1PTTNJ8BA1EDBV/ppfw6qb8bbxhbbfk1g-sm-cfb73349.webp
  took: Use a short completion badge alongside the title for fast scanning.

The catalogue’s Sales CRM pipeline table also informed the thin row dividers and distinct status chips.

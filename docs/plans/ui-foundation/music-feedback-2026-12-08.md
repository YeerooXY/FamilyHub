# Music feedback from the owner, 8 Dec 2026

The Songs page is the model for every area.

1. One way to show tracks. Home, Quick play, Radio and search use the same song row and the same song card. Playing any of them always queues more songs after it.
2. One set of icons. The radio icon, the Quick play star and the mix tiles use one outlined 24 px family. Mix tiles get generated cover art instead of a plain letter "W".
3. Remove "New from artists you play". It repeats the same songs and often lists incomplete releases.
4. Quick play adds other artists. Cause: with "New artists" off (the default), From my taste only plays artists already in your history, so the queue never leaves the artists it shows first. Plan: mix in similar artists you have not played (a share set by the odds slider), and turn "New artists" on by default.
5. Customize screen: one artist row, not the "From your listening" bubbles plus a second "Artists" shelf with the same artists. The add button matches the artist circles in size.
6. The blurred band above the Play button is a fade over the scrolling shelf. It reads as a broken control. Replace it with an opaque bar and a plain top edge.
7. Animations, sheets, popups and error messages are built once in components.css and reused.

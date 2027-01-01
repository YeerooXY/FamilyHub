// Every text of the page in English and Hungarian. The page starts in the language of the browser and keeps a choice on the device.
(root => {
    const EN = {
        title: 'Three heroes', about: 'Everybody plays one hero. Each of them crosses something the others cannot, so you need the whole team.',
        name: 'Your name', together: 'Play together', alone: 'Play alone', bricks: 'Bricks Away', code: 'Room code', join: 'Join', room: code => `Room ${code}`, invite: 'Invite', copied: 'Link copied', link: 'Link to this room', language: 'Magyar', sound: on => `Sound: ${on ? 'on' : 'off'}`,
        heroes: 'Heroes', map: 'Map', auto: 'One for each player', start: 'Start', leave: 'Leave', free: 'Free', you: name => `${name} (you)`, away: 'away', hostMark: 'host',
        watching: names => `Watching: ${names}`, starts: name => `${name} starts the game.`, chooses: (size, map, name) => `${size === 1 ? '1 hero' : `${size} heroes`}, map: ${map}. ${name} chooses and starts.`,
        gates: 'A gate opens when everything with its sign is on. Whoever falls comes back at once, and the others keep playing.',
        ember: 'crosses lava, runs fastest', tide: 'crosses water, jumps highest', quartz: 'crosses acid, moves stone', volt: 'crosses current, closes circuits', gale: 'crosses thorns, glides while Jump is held',
        move: 'Move', jump: 'Jump', drop: 'Drop down', choose: 'Choose a hero', or: 'or', to: 'to', space: 'Space',
        time: 'Time', gems: 'Gems', falls: 'Falls', of: (some, all) => `${some} of ${all}`, whole: 'Whole map', reset: 'Reset', ask: 'Ask for a reset', undo: 'Undo reset', pause: 'Pause', menu: 'Menu',
        paused: 'Paused', goOn: 'Go on', back: 'Back to the game', end: 'End the game', waits: name => `${name} goes on when everybody is ready.`, players: 'Players', lead: 'Make host', out: 'Remove', leadLong: name => `Make ${name} the host`, outLong: name => `Remove ${name} from the room`,
        home: 'Everybody is home', next: 'Next map', again: 'Play again', change: 'Change the team', nextBy: name => `${name} starts the next map.`,
        result: (time, some, all, falls, resets) => `${time}, ${some} of ${all} gems, ${falls} ${falls === 1 ? 'fall' : 'falls'}, ${resets} ${resets === 1 ? 'reset' : 'resets'}.`,
        lost: 'Connection lost. Trying again.', connecting: 'Connecting',
        came: name => `${name} is here.`, went: name => `${name} left.`, nowHost: 'You are the host now.', asks: name => `${name} asks for a reset.`, asked: name => `${name} was asked for a reset.`, taken: (name, hero) => `${name} plays ${hero}.`, watch: 'All heroes are taken. You watch until one is free.', gone: 'The stone is lost. Press Reset to try again.', goneAsk: 'The stone is lost. Ask for a reset to try again.', wasReset: 'The map is reset.', canUndo: 'Undo reset takes it back.', noCode: 'A room code has six letters or digits. The link to the room works here too.', wasUndone: 'The reset is taken back.',
        off: {none: 'There is no room with this code. Ask for a new link, or open a room yourself.', full: 'This room is full.', twice: 'This room is open in another window of yours.', out: 'The host removed you from the room.', old: 'The game was updated. Load the page again.', wrong: 'The room did not answer. Try again.', gone: 'The room was closed because nobody was in it.'}, reload: 'Load again',
        picture: 'The map. Arrow keys move, Space jumps, Down drops through a ledge, the number keys choose a hero, M shows the whole map, P opens the menu.', left: 'Left', right: 'Right', plays: (hero, name) => `${hero}, played by ${name}`,
        told: {lever: 'A lever is pulled.', key: 'A key is taken.', torch: 'A torch burns.', bowl: 'A bowl is full.', gap: 'A circuit is closed.', wheel: 'A wheel turns.', light: 'The light reaches the eye.', flip: 'A switch is flipped.', open: 'A gate opens.', balance: 'The scale is level.', boom: 'Two balls blew up.', squash: 'A ball is crushed.', gem: 'A gem.'},
        fell: {pool: hero => `${hero} fell into a pool.`, spikes: hero => `${hero} touched spikes.`, ball: hero => `${hero} touched a ball.`},
    };
    const HU = {
        title: 'Három hős', about: 'Mindenki egy hőst irányít. Mindegyik hős át tud kelni valamin, amin a többiek nem, ezért az egész csapat kell.',
        name: 'A neved', together: 'Játék együtt', alone: 'Játék egyedül', bricks: 'Le a kockákkal', code: 'Szobakód', join: 'Belépés', room: code => `Szoba: ${code}`, invite: 'Meghívás', copied: 'Link másolva', link: 'A szoba linkje', language: 'English', sound: on => `Hang: ${on ? 'be' : 'ki'}`,
        heroes: 'Hősök', map: 'Pálya', auto: 'Játékosonként egy', start: 'Indítás', leave: 'Kilépés', free: 'Szabad', you: name => `${name} (te)`, away: 'nincs itt', hostMark: 'házigazda',
        watching: names => `Néző: ${names}`, starts: name => `${name} indítja a játékot.`, chooses: (size, map, name) => `${size} hős, pálya: ${map}. ${name} választ és indít.`,
        gates: 'Egy kapu akkor nyílik ki, ha minden a jelével működik. Aki elesik, rögtön visszatér, a többiek közben játszanak tovább.',
        ember: 'átkel a láván, a leggyorsabb', tide: 'átkel a vízen, a legmagasabbra ugrik', quartz: 'átkel a savon, követ tol', volt: 'átkel az áramon, áramkört zár', gale: 'átkel a tüskéken, siklik, amíg az ugrást nyomod',
        move: 'Mozgás', jump: 'Ugrás', drop: 'Le a párkányról', choose: 'Hősváltás', or: 'vagy', to: '–', space: 'Szóköz',
        time: 'Idő', gems: 'Kövek', falls: 'Esések', of: (some, all) => `${some} / ${all}`, whole: 'Teljes pálya', reset: 'Újrakezdés', ask: 'Újrakezdést kérek', undo: 'Visszavonás', pause: 'Szünet', menu: 'Menü',
        paused: 'Szünet', goOn: 'Folytatás', back: 'Vissza a játékhoz', end: 'Játék vége', waits: name => `${name} folytatja, ha mindenki készen áll.`, players: 'Játékosok', lead: 'Legyen házigazda', out: 'Eltávolítás', leadLong: name => `${name} legyen a házigazda`, outLong: name => `${name} eltávolítása a szobából`,
        home: 'Mindenki hazaért', next: 'Következő pálya', again: 'Még egyszer', change: 'Csapat módosítása', nextBy: name => `${name} indítja a következő pályát.`,
        result: (time, some, all, falls, resets) => `${time}, ${some} / ${all} kő, ${falls} esés, ${resets} újrakezdés.`,
        lost: 'Megszakadt a kapcsolat. Újra próbálom.', connecting: 'Kapcsolódás',
        came: name => `${name} megérkezett.`, went: name => `${name} kilépett.`, nowHost: 'Most te vagy a házigazda.', asks: name => `${name} újrakezdést kér.`, asked: name => `A kérés eljutott hozzá: ${name}.`, taken: (name, hero) => `${hero} foglalt, ${name} játszik vele.`, watch: 'Minden hős foglalt. Nézőként várhatsz, amíg egy felszabadul.', gone: 'A kő elveszett. Az Újrakezdés gombbal újra próbálhatjátok.', goneAsk: 'A kő elveszett. Kérj újrakezdést, hogy újra próbálhassátok.', wasReset: 'A pálya elölről indul.', canUndo: 'A Visszavonás visszahozza.', noCode: 'A szobakód hat betű vagy szám. Ide a szoba linkjét is beírhatod.', wasUndone: 'Az újrakezdés visszavonva.',
        off: {none: 'Nincs szoba ezzel a kóddal. Kérj új linket, vagy nyiss te egy szobát.', full: 'Ez a szoba megtelt.', twice: 'Ez a szoba egy másik ablakodban is nyitva van.', out: 'A házigazda eltávolított a szobából.', old: 'A játék frissült. Töltsd be újra az oldalt.', wrong: 'A szoba nem válaszolt. Próbáld újra.', gone: 'A szoba bezárult, mert senki sem volt benne.'}, reload: 'Újratöltés',
        picture: 'A pálya. A nyilak mozgatnak, a szóköz ugrik, a lefelé nyíl leugrik a párkányról, a számok hőst választanak, az M a teljes pályát mutatja, a P a menüt nyitja meg.', left: 'Balra', right: 'Jobbra', plays: (hero, name) => `${hero}, játékos: ${name}`,
        told: {lever: 'Egy kar átbillent.', key: 'Megvan egy kulcs.', torch: 'Ég egy fáklya.', bowl: 'Megtelt egy tál.', gap: 'Záródott egy áramkör.', wheel: 'Forog egy kerék.', light: 'A fény eléri a szemet.', flip: 'Egy kapcsoló átváltott.', open: 'Kinyílt egy kapu.', balance: 'A mérleg egyensúlyban van.', boom: 'Felrobbantak a golyók.', squash: 'Egy golyó összenyomódott.', gem: 'Megvan egy kő.'},
        fell: {pool: hero => `${hero} medencébe esett.`, spikes: hero => `${hero} tüskékhez ért.`, ball: hero => `${hero} golyóhoz ért.`},
    };
    const ALL = {en: EN, hu: HU}, mark = root.INSIDE ? 'games.' : '',  keep = (key, value) => { try { if (value === undefined) return localStorage.getItem(mark + key); localStorage.setItem(mark + key, value); } catch { } return null; };
    let language = root.INSIDE ? ALL[root.INSIDE.language] ? root.INSIDE.language : 'en' : ALL[keep('language')] ? keep('language') : navigator.language?.toLowerCase().startsWith('hu') ? 'hu' : 'en';

    /** The text for a key; texts with something to fill in take it as further values. */
    const text = (key, ...more) => { const one = key.split('.').reduce((part, name) => part[name], ALL[language]); return typeof one === 'function' ? one(...more) : one; };
    /** Fills in everything on the page that carries data-t, data-label or data-hint. */
    function fill(place = document) { document.documentElement.lang = language; document.title = text('title'); for (const one of place.querySelectorAll('[data-t]')) one.textContent = text(one.dataset.t); for (const one of place.querySelectorAll('[data-label]')) one.setAttribute('aria-label', text(one.dataset.label)); }
    root.TEXTS = {ALL, text, fill, keep, get language() { return language; }, change() { language = language === 'hu' ? 'en' : 'hu'; keep('language', language); fill(); }};
})(globalThis);

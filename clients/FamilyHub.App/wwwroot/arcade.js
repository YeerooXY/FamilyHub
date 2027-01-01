import {volume} from './game-sounds.js';

/** Opens one of the action games in its frame. The page reads these values in inside.js. */
export function open(frame, page, language) {
    // Phones and the Mac have the Back arrow over the top left corner; the Windows title bar has its own.
    const arrow = document.body.classList.contains('native-titlebar') ? '' : '&arrow=1';
    frame.addEventListener('load', () => {
        frame.parentElement.dataset.ready = '';
        // The keys go to the game, unless the person has already moved on to something else.
        if (!document.activeElement || document.activeElement === document.body || document.activeElement === frame) frame.contentWindow.focus();
    }, {once: true});
    frame.src = `arcade/${page}?inside=${language}&volume=${volume()}${arrow}`;
}

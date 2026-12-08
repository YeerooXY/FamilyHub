// Password dots (owner, 8 Dec 2026): each typed character appears as a dot that pops in, and a deleted one shrinks away.
// The real password input stays underneath with transparent text, so keyboards, password managers and screen readers
// use it as normal; the dots and the caret drawn here are decoration only (aria-hidden).
const input = document.getElementById('password');
const dots = input?.parentElement.querySelector('.pw-dots');
const caret = document.createElement('i');
caret.className = 'pw-caret';

function render() {
  const live = [...dots.querySelectorAll('b:not(.out)')];
  const length = input.value.length;
  for (let i = live.length; i < length; i++) dots.append(Object.assign(document.createElement('b'), {className: 'in'}));
  for (const dot of live.slice(length).reverse()) {
    dot.className = 'out';
    dot.addEventListener('animationend', () => dot.remove(), {once: true});
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) dot.remove();
  }
  placeCaret();
}

function placeCaret() {
  const live = [...dots.querySelectorAll('b:not(.out)')];
  const at = Math.min(input.selectionStart ?? live.length, live.length);
  if (at >= live.length) dots.append(caret); else live[at].before(caret);
  // Long passwords keep the newest dots in view.
  dots.classList.toggle('overflow', dots.scrollWidth > dots.clientWidth + 1);
}

if (input && dots) {
  input.addEventListener('input', render);
  for (const name of ['keyup', 'click', 'select', 'focus']) input.addEventListener(name, placeCaret);
  document.addEventListener('selectionchange', () => { if (document.activeElement === input) placeCaret(); });
  render();
}

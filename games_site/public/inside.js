// Inside the FamilyHub app the page is opened with ?inside=en&volume=70: the app says the language and how loud the games are, so the
// page leaves out its own switches for them, and everything that needs a room or a link. On the games site nothing of this applies.
(root => {
    const asked = new URLSearchParams(location.search), language = asked.get('inside'); root.INSIDE = null; if (language === null) return;
    const volume = Number(asked.get('volume') ?? 70) || 0; // 70 is how loud the sounds were made.
    root.INSIDE = {language, volume: Math.max(0, Math.min(100, volume)) / 70}; document.documentElement.classList.add('inside'); document.documentElement.classList.toggle('arrow', asked.has('arrow'));
})(globalThis);

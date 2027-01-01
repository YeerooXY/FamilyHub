// Loads an area's stylesheets and scripts the first time the area opens (8 Dec 2026, docs/plans/ui-foundation).
// Startup then reads only the shell, Home and music styles. AreaStyles.razor waits for this before it creates the area.
(() => {
  const fitness = {
    css: ['workout.css', 'cardio.css', 'fitness.css', 'fitness-home.css', 'fitness-lift.css', 'fitness-records.css',
      'fitness-music.css', 'fitness-cardio.css', 'fitness-setup.css', 'fitness-mesh.css', 'fitness-weigh.css',
      'fitness-devices.css', 'fitness-workout.css', 'fitness-activity.css', 'fitness-days.css', 'fitness-start.css', 'treadmill.css', 'treadmill-run.css', 'heart-chart.css', 'fitness-stretch.css'],
    js: ['fitness-confetti.js', 'fitness-cheer.js', 'fitness-share.js', 'beep-test.js', 'fitness-ruler.js', 'fitness-lift.js',
      'fitness-player.js', 'fitness-chart.js', 'treadmill-setup.js', 'heart-chart.js'],
  };
  const areas = {
    fitness,
    movies: { css: ['movies.css'], js: [] },
    files: { css: ['files.css'], js: [] },
    groceries: { css: ['groceries.css', 'groceries-shopping.css', 'groceries-shop.css', 'groceries-prices.css', 'recipe.css'], js: ['recipe-share.js'] },
    food: { css: ['groceries.css', 'groceries-prices.css', 'food.css', 'food-week.css'], js: [] },
    wordle: { css: ['daily-wordle.css'], js: [] },
  };
  const pending = new Map();
  // A file that fails or stalls must not keep the area closed; the area then opens with whatever loaded.
  const settle = (element, parent) => new Promise(resolve => {
    const done = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(done, 8000);
    element.addEventListener('load', done, { once: true });
    element.addEventListener('error', done, { once: true });
    parent.appendChild(element);
  });
  function file(url) {
    if (pending.has(url)) return pending.get(url);
    const present = url.endsWith('.css')
      ? document.querySelector(`link[rel="stylesheet"][href="${url}"]`)
      : document.querySelector(`script[src="${url}"]`);
    let promise;
    if (present) promise = Promise.resolve();
    else if (url.endsWith('.css')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = url;
      promise = settle(link, document.head);
    } else {
      const script = document.createElement('script');
      script.src = url;
      script.async = false; // keep the listed order
      promise = settle(script, document.body);
    }
    pending.set(url, promise);
    return promise;
  }
  window.FamilyHubAreas = {
    files: area => [...(areas[area]?.css ?? []), ...(areas[area]?.js ?? [])],
    load: area => Promise.all(window.FamilyHubAreas.files(area).map(file)).then(() => true),
  };
})();

// The one-screen torrent board: stat tiles, lists that show only the rows that fit, and the dialogs behind them.
import { part, trackerKind, gb, fixed, rate, ratioText } from './admin-format.js';

const OUTCOMES = {goal: 'Goal reached', no_demand: 'Stopped, no demand', manual: 'Stopped by hand'};
const longDate = date => date.toLocaleDateString(undefined, {day: 'numeric', month: 'short', year: 'numeric'});

export function createBoard({$}) {
  const lists = new Map();
  let pastItems = [], pastFilter = 'all', pastGoal = 2, openList = null;

  function pastRow(item, goal) {
    const node = document.createElement('li'), title = document.createElement('h3'), tag = document.createElement('span');
    const header = document.createElement('div'), detail = document.createElement('p');
    header.className = 'torrent-header';
    title.textContent = item.subtitle ? `${item.title}, ${item.subtitle}` : item.title || item.name;
    title.title = item.name;
    tag.className = 'tag ' + (item.outcome === 'goal' ? 'done' : '');
    tag.textContent = OUTCOMES[item.outcome] || 'Finished';
    header.append(title, tag);
    const kind = trackerKind(item);
    if (kind) header.append(kind);
    detail.className = 'row';
    detail.append(part('Ratio', ratioText(item, goal)), part('Uploaded', gb(item.uploaded)));
    if (item.size) detail.append(part('Size', gb(item.size)));
    if (item.tracker) detail.append(part('Tracker', item.tracker));
    const date = new Date(item.finished_at || item.added_on || '');
    if (!Number.isNaN(+date)) detail.append(part(item.finished_at ? 'Finished' : 'Added', longDate(date)));
    node.append(header, detail);
    return node;
  }

  function renderPast() {
    const shown = pastItems.filter(item => pastFilter === 'all' || item.private === (pastFilter === 'private'));
    $('past-items').replaceChildren(...shown.map(item => pastRow(item, pastGoal)));
    for (const button of document.querySelectorAll('.filter button')) {
      button.setAttribute('aria-pressed', String(button.dataset.filter === pastFilter));
    }
    const scope = pastFilter === 'all' ? '' : ` from ${pastFilter} trackers`;
    const text = shown.length ? `${shown.length} finished${scope}` : `No finished transfers${scope}.`;
    $('past-summary').classList.toggle('count-only', pastFilter === 'all' && shown.length > 0);
    if ($('past-summary').textContent !== text) $('past-summary').textContent = text;
  }

  function setPast(items, goal) {
    pastItems = items;
    pastGoal = goal;
    const count = String(items.length);
    if ($('past-count').textContent !== count) $('past-count').textContent = count;
    if ($('past-dialog').open) renderPast();
  }

  // Draws as many rows as the list's box holds; the rest are one "View all" button away.
  function fit(list) {
    const {items, build, more} = lists.get(list);
    list.replaceChildren(...items.map(build));
    let hidden = 0;
    while (list.children.length > 1 && list.scrollHeight > list.clientHeight + 1) { list.lastElementChild.remove(); hidden++; }
    more.hidden = !hidden;
    more.textContent = `View all ${items.length}`;
    more.setAttribute('aria-label', `View all ${items.length} in ${more.dataset.name}`);
  }

  function draw(id, items, build) {
    const list = $(id);
    lists.set(list, {items, build, more: $(id === 'download-items' ? 'downloads-more' : 'seeds-more')});
    fit(list);
    if (openList === list) fillAll();
  }

  function fillAll() {
    const {items, build} = lists.get(openList);
    $('all-items').replaceChildren(...items.map(build));
  }

  function openAll(list, name, opener) {
    openList = list;
    $('all-title').textContent = name;
    fillAll();
    open($('all-dialog'), opener);
  }

  const speed = items => items.reduce((sum, item) => sum + (Number(item.speed) || 0), 0);

  function tiles({downloads, seeds, snapshot, left, detail}) {
    const live = downloads.filter(item => item.state === 'Downloading');
    const seeding = seeds.filter(item => item.state === 'Seeding');
    const down = snapshot.stale ? 0 : speed(live.map(item => ({speed: item.paused ? 0 : item.dl_speed})));
    const up = snapshot.stale ? 0 : speed(seeds.map(item => ({speed: item.up_speed})));
    $('tile-down-count').textContent = String(downloads.length);
    $('tile-down-detail').textContent = down > 0 ? rate(down) : `${live.length} active`;
    $('tile-up-count').textContent = String(seeding.length);
    $('tile-up-detail').textContent = up > 0 ? rate(up) : 'Not uploading';
    $('global-left').textContent = gb(left);
    $('global-detail').textContent = detail;
    $('tile-ratio').textContent = fixed(snapshot.global_ratio) + '×';
    $('tile-ratio-detail').textContent = `${gb(snapshot.total_uploaded)} up, ${gb(snapshot.total_downloaded)} down`;
  }

  // A closed dialog hands focus back to what opened it, also where the browser does not.
  const openers = new Map();
  function open(dialog, opener = document.activeElement) {
    openers.set(dialog, opener);
    dialog.showModal();
  }
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
    dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      const opener = openers.get(dialog);
      if (opener?.isConnected && (document.activeElement === document.body || dialog.contains(document.activeElement))) opener.focus();
    });
  }
  $('all-dialog').addEventListener('close', () => { openList = null; $('all-items').replaceChildren(); });
  $('past-dialog').addEventListener('close', () => $('past-items').replaceChildren());
  $('open-past').addEventListener('click', event => { renderPast(); open($('past-dialog'), event.currentTarget); });
  $('open-upgrades').addEventListener('click', event => open($('upgrades-dialog'), event.currentTarget));
  $('downloads-more').addEventListener('click', event => openAll($('download-items'), 'Downloads', event.currentTarget));
  $('seeds-more').addEventListener('click', event => openAll($('seed-items'), 'Seeding', event.currentTarget));
  document.querySelector('.filter').addEventListener('click', event => {
    const button = event.target.closest('button[data-filter]');
    if (!button) return;
    pastFilter = button.dataset.filter;
    renderPast();
  });
  for (const button of document.querySelectorAll('.seg button')) {
    button.addEventListener('click', () => {
      $('boards').dataset.view = button.dataset.view;
      for (const other of document.querySelectorAll('.seg button')) other.setAttribute('aria-pressed', String(other === button));
      for (const list of lists.keys()) fit(list);
    });
  }
  let width = 0, height = 0;
  new ResizeObserver(() => {
    if (width === innerWidth && height === innerHeight) return;
    width = innerWidth; height = innerHeight;
    for (const list of lists.keys()) fit(list);
  }).observe(document.body);

  return {draw, tiles, setPast, open};
}

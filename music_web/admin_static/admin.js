import { createServiceStatus } from './service-status.js';
import { createPerformance } from './admin-performance.js';
import { createBoard } from './admin-board.js';
import { part, eta, trackerKind, gb, fixed, rate, ratioText } from './admin-format.js';

const $ = id => document.getElementById(id);
const REFRESH_MS = 30000;
let csrf = '', timer = 0, refreshing = false;
const posters = new Map();
let posterRequest = Promise.resolve();
const outage = createServiceStatus({
  detail: 'Reconnect to load torrent activity.', label: 'Retry torrent activity', retry: refresh,
  focus: () => $('boards').hidden ? $('page-title') : $('downloads-title').offsetParent ? $('downloads-title') : $('global-title'), automatic: true, fullSection: true
});
$('seeding-outage').append(outage.card);
const signInOutage = createServiceStatus({
  detail: 'Reload profiles, then enter your password again.', label: 'Retry profile lookup',
  retry: () => showSignIn(), focus: () => $('password')
});
$('signin-outage').append(signInOutage.card);

async function api(path, options = {}) {
  const headers = {Accept: 'application/json'};
  if (options.body) { headers['Content-Type'] = 'application/json'; headers['X-CSRFToken'] = csrf; }
  const response = await fetch(path, {credentials: 'same-origin', signal: AbortSignal.timeout(10000), ...options, headers});
  let data = null;
  try { data = await response.json(); } catch { /* the reply has no body */ }
  return {status: response.status, data};
}

const performance_ = createPerformance({$, api, fixed});
const board = createBoard({$});
$('open-performance').addEventListener('click', event => { performance_.load(true); board.open($('performance-dialog'), event.currentTarget); });

function meter(node, fraction) {
  const percent = Math.floor(Math.max(0, Math.min(1, fraction)) * 100);
  node.setAttribute('aria-valuenow', percent);
  node.firstElementChild.style.width = percent + '%';
}

function show(which) {
  $('signin').hidden = which !== 'signin';
  $('seeding').hidden = which !== 'seeding';
}

async function showSignIn(message) {
  clearTimeout(timer);
  const select = $('profile');
  const prior = select.value;
  const {data} = await api('/api/connect').catch(() => ({data: null}));
  if (!Array.isArray(data?.profiles) || !data.profiles.length) {
    showUnavailable();
    return;
  }
  csrf = data.csrf_token;
  select.replaceChildren(...data.profiles.map(profile => new Option(profile.name, profile.id)));
  if (data.profiles.some(profile => profile.id === prior)) select.value = prior;
  $('signin-error').textContent = message || '';
  const shouldFocus = $('seeding').contains(document.activeElement) ||
    $('signin').contains(document.activeElement) || document.activeElement === document.body;
  show('signin');
  if (shouldFocus) select.focus();
  outage.clear();
  signInOutage.clear();
}

function artwork(item, enabled) {
  const tile = document.createElement('div');
  tile.className = 'poster';
  tile.setAttribute('aria-hidden', 'true');
  tile.textContent = (item.title || item.name).trim().charAt(0).toUpperCase();
  const color = Number.parseInt(item.hash?.slice(0, 6), 16) % 360 || 0;
  tile.style.setProperty('--poster-hue', color);
  if (enabled && item.hash) {
    if (!posters.has(item.hash)) {
      const lookup = posterRequest.then(async () => {
        const {data} = await api('/api/server/seeding?poster=' + encodeURIComponent(item.hash)).catch(() => ({}));
        return data?.poster;
      });
      posters.set(item.hash, lookup);
      posterRequest = lookup;
    }
    posters.get(item.hash).then(url => {
      if (!url || !tile.isConnected) return;
      const img = new Image();
      img.alt = '';
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => img.remove(), {once: true});
      img.src = url;
      tile.append(img);
    });
  }
  return tile;
}

function torrentRow(item, download, goal, snapshot) {
  const node = document.createElement('li'), content = document.createElement('div');
  const title = document.createElement('h3'), tag = document.createElement('span');
  const header = document.createElement('div'), detail = document.createElement('p');
  header.className = 'torrent-header';
  title.textContent = item.subtitle ? `${item.title}, ${item.subtitle}` : item.title || item.name;
  title.title = item.name;
  // A paused download's last sampled speed is out of date, so it is not shown.
  const speed = snapshot.stale || (download && item.paused) ? 0 : download ? item.dl_speed : item.up_speed;
  tag.className = ['Problem', 'Missing files'].includes(item.state) ? 'tag issue' : 'tag';
  tag.textContent = download || item.complete ? item.state : speed > 0 ? 'Uploading' : 'Waiting to seed';
  header.append(title, tag);
  const kind = trackerKind(item);
  if (kind) header.append(kind);
  content.append(header);
  node.append(artwork(item, snapshot.posters_enabled), content);
  if (download && item.progress === 0 && !item.size && !item.downloaded) return node;
  const itemGoal = Number(item.goal) || goal;
  const fraction = download ? item.progress : item.ratio / itemGoal;
  const value = download ? `${Math.min(99.9, Math.floor(item.progress * 1000) / 10)}%`
    : ratioText(item, goal);
  detail.className = 'row';
  detail.append(download ? part('Downloaded', item.size ? `${gb(item.progress * item.size)} of ${gb(item.size)}`
    : gb(item.downloaded)) : part('Uploaded', gb(item.uploaded)));
  let speedMetric;
  if (speed > 0) {
    speedMetric = part(download ? 'Down' : 'Up', rate(speed));
    detail.append(speedMetric);
  }
  if (fraction != null) {
    const bar = document.createElement('div'), fill = document.createElement('i');
    bar.className = 'meter';
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-label', `${title.textContent} ${download ? 'download' : 'share ratio'}`);
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '100');
    bar.setAttribute('aria-valuetext', value);
    bar.append(fill);
    meter(bar, fraction);
    detail.prepend(part(download ? 'Progress' : 'Ratio', value));
    content.append(bar);
  } else {
    detail.prepend('Progress unavailable');
  }
  if (!download) {
    if (item.remaining_upload > 0) {
      detail.append(part('Left to upload', gb(item.remaining_upload)));
      if (speed > 0) detail.append(part('About', eta(item.remaining_upload / speed)));
    }
    if (item.size) detail.append(part('Size', gb(item.size)));
    if (item.tracker) detail.append(part('Tracker', item.tracker));
  }
  // When qBittorrent first got the torrent, so a seed can be matched to its original download.
  const added = item.added_on ? new Date(item.added_on) : null;
  if (added && !Number.isNaN(+added)) {
    detail.append(part('Added', added.toLocaleDateString(undefined, {day: 'numeric', month: 'short', year: 'numeric'})));
  }
  content.append(detail);
  if (download && typeof item.paused === 'boolean') content.append(pauseButton(item, title.textContent, tag, speedMetric));
  return node;
}

function pauseButton(item, name, tag, speedMetric) {
  const action = document.createElement('button'), message = document.createElement('span');
  const paused = item.paused;
  action.type = 'button';
  action.className = 'torrent-action';
  action.dataset.hash = item.hash;
  action.textContent = paused ? 'Resume' : 'Pause';
  action.setAttribute('aria-label', `${paused ? 'Resume' : 'Pause'} ${name}`);
  message.className = 'torrent-action-message';
  message.setAttribute('role', 'status');
  action.addEventListener('click', async () => {
    if (action.getAttribute('aria-disabled') === 'true') return;
    action.setAttribute('aria-disabled', 'true');
    message.textContent = paused ? 'Resuming…' : 'Pausing…';
    const {status, data} = await api(`/api/server/seeding/${item.hash}/${paused ? 'resume' : 'pause'}`,
      {method: 'POST', body: '{}'}).catch(() => ({status: 0, data: null}));
    action.removeAttribute('aria-disabled');
    if (status !== 200) {
      message.textContent = data?.error || 'Could not reach the server. Try again.';
      return;
    }
    // Show the new state at once; the next reading confirms it.
    item.paused = data.paused;
    action.textContent = data.paused ? 'Resume' : 'Pause';
    action.setAttribute('aria-label', `${data.paused ? 'Resume' : 'Pause'} ${name}`);
    tag.textContent = data.paused ? 'Paused' : 'Downloading';
    if (data.paused) speedMetric?.remove();
    message.textContent = data.paused ? 'Paused.' : 'Resumed.';
    setTimeout(refresh, 4000);
  });
  const row = document.createElement('div');
  row.className = 'torrent-actions';
  row.append(action, message);
  return row;
}

function render(snapshot) {
  const goal = Number(snapshot.goal) || 2;
  const publicExtra = Number(snapshot.public_extra_bytes) || 10 * 1024 ** 3;
  // The bar follows what the seeding titles still owe: each stops at its own goal (public titles at 2× or 1× + 10 GB).
  const owing = snapshot.items.filter(item => item.complete && item.size > 0 && ['Seeding', 'Waiting', 'Stalled seeding', 'Queued to seed'].includes(item.state));
  const target = owing.reduce((sum, item) => sum + Math.floor(item.goal * item.size), 0);
  const given = owing.reduce((sum, item) => sum + Math.min(item.uploaded, Math.floor(item.goal * item.size)), 0);
  const left = Number(snapshot.remaining_upload) || Math.max(0, target - given);
  meter($('global-meter'), target ? given / target : 1);
  $('global-meter').setAttribute('aria-valuetext', `${gb(left)} still to upload`);
  const downloads = snapshot.items.filter(item => !item.complete);
  const seeds = [], finished = [];
  for (const item of snapshot.items) {
    if (!item.complete) continue;
    const stopped = item.state === 'Stopped' || item.state === 'Stopped, no demand';
    const targetMet = item.ratio >= (Number(item.goal) || goal) ||
      (item.remaining_upload === 0 && (item.size > 0 || item.downloaded > 0));
    if (stopped && targetMet) finished.push({...item, outcome: 'goal'});
    else if (item.state === 'Stopped, no demand') finished.push({...item, outcome: 'no_demand'});
    else seeds.push(item);
  }
  const seedOrder = {Problem: 0, 'Missing files': 0, Seeding: 1, Waiting: 2};
  seeds.sort((left, right) => (seedOrder[left.state] ?? 3) - (seedOrder[right.state] ?? 3));
  const seedingCount = seeds.filter(item => item.state === 'Seeding').length;
  $('seeding-count').textContent = `${seedingCount} ${seedingCount === 1 ? 'title' : 'titles'} seeding.`;
  $('seeding-rule').textContent = `Public titles stop at ${goal.toFixed(1)}× or one copy plus ${gb(publicExtra)}, whichever comes first.`;
  const detail = left ? `Across ${owing.length} ${owing.length === 1 ? 'title' : 'titles'}`
    : owing.length ? 'Every title reached its goal' : 'Nothing waits to seed';
  $('boards').hidden = false;
  board.tiles({downloads, seeds, snapshot, left, detail});
  // The list redraws on every reading; a focused Pause or Resume button keeps focus.
  const focusedHash = document.activeElement?.closest?.('.torrent-action')?.dataset.hash;
  board.draw('download-items', downloads, item => torrentRow(item, true, goal, snapshot));
  if (focusedHash) {
    const again = $('download-items').querySelector(`.torrent-action[data-hash="${focusedHash}"]`);
    // A finished download leaves the list: focus goes to the Downloads heading instead of the page.
    const heading = $('downloads-title');
    if (!again && !heading.hasAttribute('tabindex')) heading.tabIndex = -1;
    (again ?? heading).focus();
  }
  board.draw('seed-items', seeds, item => torrentRow(item, false, goal, snapshot));
  const recorded = Array.isArray(snapshot.past) ? snapshot.past : [];
  const recordedHashes = new Set(recorded.map(item => item.hash));
  board.setPast([...finished.filter(item => !recordedHashes.has(item.hash)), ...recorded], goal);
  $('downloads-empty').hidden = downloads.length > 0;
  $('seeds-empty').hidden = seeds.length > 0;
  const sampleTime = new Date(snapshot.last_sample_at);
  $('sample-time').textContent = Number.isNaN(+sampleTime) ? '' : `Last sampled ${sampleTime.toLocaleTimeString()}`;
  const activeDownloads = downloads.filter(item => item.state === 'Downloading').length;
  const activeSeeds = seeds.filter(item => item.up_speed > 0).length;
  const status = snapshot.stale ? 'Showing a reading from more than two minutes ago.'
    : `${downloads.length} unfinished, ${activeDownloads} downloading, ${activeSeeds} uploading`;
  if ($('status').textContent !== status) $('status').textContent = status;
}

function showUnavailable() {
  const wasSigningIn = $('signin').contains(document.activeElement);
  show('seeding');
  $('status').textContent = '';
  if (outage.card.hidden) outage.card.querySelector('.service-status-announcement p').textContent =
    $('boards').hidden ? 'Reconnect to load torrent activity.' : 'Showing the last reading.';
  outage.show();
  if (wasSigningIn || document.activeElement === document.body) outage.card.querySelector('button').focus();
}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  clearTimeout(timer);
  const {status, data} = await api('/api/server/seeding').catch(() => ({status: 0, data: null}));
  if (status === 401 || status === 403) {
    $('boards').hidden = true;
    performance_.hide();
    $('sample-time').textContent = '';
    await showSignIn(status === 403 ? 'Choose an administrator profile.' : '');
    refreshing = false;
    return;
  }
  if (status === 200 && data?.available) {
    const moveFocus = $('signin').contains(document.activeElement);
    render(data);
    loadUpgrades();
    show('seeding');
    if (moveFocus) $('downloads-title').focus();
    outage.clear();
  } else {
    showUnavailable();
  }
  performance_.load(status === 200);
  refreshing = false;
  if (!document.hidden && outage.card.hidden) timer = setTimeout(refresh, REFRESH_MS);
}

const UPGRADE_STATUS = {proposed: 'Ready', queued: 'Queued', working: 'Upgrading', done: 'Upgraded', failed: 'Failed'};
const ALBUM_STATUS = {downloading: 'downloading', swapping: 'swapping in', no_release: 'no public release found', failed: 'failed'};
let upgradeTimer = 0, upgradeRows = [];

async function loadUpgrades() {
  clearTimeout(upgradeTimer);
  const {status, data} = await api('/api/server/upgrades').catch(() => ({status: 0, data: null}));
  if (status !== 200 || !Array.isArray(data?.proposals)) return;
  upgradeRows = data.proposals;
  renderUpgrades(data);
  if (data.working) upgradeTimer = setTimeout(loadUpgrades, 4000);
}

async function upgradeAction(row, action) {
  const {status, data} = await api(`/api/server/upgrades/${row.id}/${action}`, {method: 'POST', body: '{}'})
    .catch(() => ({status: 0, data: null}));
  return status === 200 || status === 202 ? '' : data?.error || 'Could not reach the server. Try again.';
}

function upgradeRow(row) {
  const node = document.createElement('li'), content = document.createElement('div');
  const header = document.createElement('div'), title = document.createElement('h3'), tag = document.createElement('span');
  const detail = document.createElement('p'), message = document.createElement('span');
  node.dataset.id = row.id;
  header.className = 'torrent-header';
  title.tabIndex = -1;
  title.textContent = `${row.artist}, ${row.title}`;
  tag.className = 'tag' + (row.status === 'done' ? ' done' : '');
  tag.textContent = UPGRADE_STATUS[row.status] || row.status;
  header.append(title, tag);
  detail.className = 'row';
  detail.append(part('Now', row.old), part('Lossless', row.new), part('Album', row.same_album ? 'matches' : 'differs'),
    part('Length', `${row.duration_gap > 0 ? '+' : ''}${row.duration_gap} s`));
  if (row.rip_verified) detail.append(part('Rip', 'verified'));
  content.append(header, detail);
  message.setAttribute('role', 'status');
  if (row.status === 'failed' && row.error) { message.textContent = row.error; message.className = 'torrent-action-message'; }
  if (row.status === 'proposed' || row.status === 'failed') {
    const actions = document.createElement('div');
    actions.className = 'torrent-actions';
    if (row.eligible) {
      const approve = document.createElement('button');
      approve.type = 'button'; approve.className = 'torrent-action'; approve.textContent = row.status === 'failed' ? 'Try again' : 'Upgrade';
      approve.setAttribute('aria-label', `Upgrade ${row.title} by ${row.artist}`);
      approve.addEventListener('click', async () => {
        if (approve.getAttribute('aria-disabled') === 'true') return;
        approve.setAttribute('aria-disabled', 'true');
        const problem = await upgradeAction(row, 'approve');
        approve.removeAttribute('aria-disabled');
        if (problem) { message.textContent = problem; return; }
        await loadUpgrades();
        document.querySelector(`#upgrade-items li[data-id="${row.id}"] h3`)?.focus();
      });
      actions.append(approve);
    } else {
      message.textContent = row.same_album ? 'A different edition. Check it by hand.' : 'Another album. Check it by hand.';
      message.className = 'torrent-action-message';
    }
    const skip = document.createElement('button');
    skip.type = 'button'; skip.className = 'torrent-action'; skip.textContent = 'Skip';
    skip.setAttribute('aria-label', `Skip ${row.title} by ${row.artist}`);
    skip.addEventListener('click', async () => {
      const problem = await upgradeAction(row, 'skip');
      if (problem) { message.textContent = problem; return; }
      await loadUpgrades();
      $('upgrades-title').focus();
    });
    actions.append(skip, message);
    content.append(actions);
  } else if (message.textContent) {
    content.append(message);
  }
  node.append(artwork(row, false), content);
  return node;
}

function renderUpgrades(data) {
  const rows = data.proposals.filter(row => row.status !== 'skipped');
  const ready = rows.filter(row => row.status === 'proposed' && row.eligible);
  const hold = rows.filter(row => row.status === 'proposed' && !row.eligible).length;
  const focusedId = document.activeElement?.closest?.('#upgrade-items li')?.dataset.id;
  const focusedLabel = document.activeElement?.getAttribute?.('aria-label');
  $('upgrade-items').replaceChildren(...rows.map(upgradeRow));
  if (focusedId && focusedLabel) {
    const again = [...document.querySelectorAll('#upgrade-items button')].find(button => button.getAttribute('aria-label') === focusedLabel);
    (again ?? document.querySelector(`#upgrade-items li[data-id="${focusedId}"] h3`) ?? $('upgrades-title')).focus();
  }
  $('upgrades-empty').hidden = rows.length > 0;
  const done = rows.filter(row => row.status === 'done').length;
  const working = rows.filter(row => ['queued', 'working'].includes(row.status)).length;
  const parts = [];
  if (ready.length) parts.push(`${ready.length} ready to upgrade`);
  if (hold) parts.push(`${hold} to check by hand`);
  if (working) parts.push(`${working} in progress`);
  if (done) parts.push(`${done} upgraded`);
  const text = parts.join(', ');
  if ($('upgrades-summary').textContent !== text) $('upgrades-summary').textContent = text;
  const albums = Array.isArray(data.albums) ? data.albums : [];
  const lines = albums.map(album => `${album.name} (${ALBUM_STATUS[album.status] || album.status}${album.error ? ', ' + album.error : ''})`);
  const albumText = data.automatic ? (lines.length ? 'Automatic search is on. Albums: ' + lines.join('; ') : 'Automatic search is on. Nothing is downloading.') : 'Automatic search is off.';
  if ($('upgrades-albums').textContent !== albumText) $('upgrades-albums').textContent = albumText;
  $('upgrades-count').textContent = String(ready.length + hold);
  $('upgrades-all').hidden = ready.length < 2;
  $('upgrades-all').textContent = `Upgrade all ${ready.length} clean matches`;
}

$('upgrades-all').addEventListener('click', async () => {
  const button = $('upgrades-all');
  if (button.getAttribute('aria-disabled') === 'true') return;
  button.setAttribute('aria-disabled', 'true');
  for (const row of upgradeRows.filter(row => row.status === 'proposed' && row.eligible)) {
    const problem = await upgradeAction(row, 'approve');
    if (problem) { $('upgrades-summary').textContent = problem; break; }
  }
  button.removeAttribute('aria-disabled');
  await loadUpgrades();
  $('upgrades-title').focus();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(timer);
  else if (!$('seeding').hidden) refresh();
});
$('signin-form').addEventListener('submit', async event => {
  event.preventDefault();
  const submit = $('signin-submit');
  if (submit.getAttribute('aria-disabled') === 'true') return;
  submit.setAttribute('aria-disabled', 'true');
  $('signin-error').textContent = '';
  const {status, data} = await api('/api/profile/select', {method: 'POST',
    body: JSON.stringify({profile_id: $('profile').value, password: $('password').value})}).catch(() => ({status: 0, data: null}));
  $('password').value = '';
  $('password').dispatchEvent(new Event('input'));
  submit.removeAttribute('aria-disabled');
  if (status === 200) {
    csrf = data?.csrf_token || csrf;
    await refresh();
    return;
  }
  if (status === 0 || status >= 500) signInOutage.show();
  else {
    signInOutage.clear();
    $('signin-error').textContent = status === 403 || status === 401 ? (data?.error || 'Incorrect password. Try again.')
      : status === 429 ? 'Too many attempts. Wait a few minutes.' : 'Sign-in could not finish. Try again.';
  }
  $('password').focus();
});
refresh();

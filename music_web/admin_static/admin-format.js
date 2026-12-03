// Small pure helpers for the torrent rows of the admin page.
export function part(label, value) {
  const span = document.createElement('span'), strong = document.createElement('b');
  strong.textContent = value;
  span.append(label + ' ', strong);
  return span;
}

export function eta(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return 'now';
  if (seconds < 3600) return `${Math.ceil(seconds / 60)} min`;
  if (seconds < 172800) return `${Math.round(seconds / 3600)} h`;
  return `${Math.round(seconds / 86400)} days`;
}

export function trackerKind(item) {
  if (typeof item.private !== 'boolean') return null;
  const badge = document.createElement('span');
  badge.className = 'kind ' + (item.private ? 'private' : 'public');
  badge.textContent = item.private ? 'Private tracker' : 'Public tracker';
  if (item.tracker) badge.title = item.tracker;
  return badge;
}

export const gb = bytes => ((Number(bytes) || 0) / 1073741824).toFixed(bytes >= 107374182400 ? 0 : 1) + ' GB';
export const fixed = value => (Number(value) || 0).toFixed(2);

export function rate(bytesPerSecond) {
  const mb = (Number(bytesPerSecond) || 0) / 1048576;
  return mb >= 1 ? `${mb.toFixed(1)} MB/s` : `${Math.ceil((Number(bytesPerSecond) || 0) / 1024)} KB/s`;
}

export function ratioText(item, fallback) {
  const goal = Number(item.goal) || fallback;
  return `${fixed(item.ratio)}× of ${goal.toFixed(goal < fallback ? 2 : 1)}×`;
}

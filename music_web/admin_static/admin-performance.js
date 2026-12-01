// The Performance section of the admin page: the heaviest server routes and what the apps report.
export function createPerformance({$, api, fixed}) {
  let request = 0, routes_ = [];
  function renderMetrics(table, rows) {
    const body = table.tBodies[0];
    body.replaceChildren();
    for (const [name, ...values] of rows) {
      const row = body.insertRow(), label = document.createElement('th');
      label.scope = 'row';
      label.textContent = name;
      row.append(label);
      for (const value of values) row.insertCell().textContent = value;
    }
    table.hidden = !rows.length;
  }
  function renderPerfRoutes() {
    const table = $('perf-routes');
    const byBytes = $('perf-rank').value === 'bytes';
    const routes = byBytes ? [...routes_].sort((a, b) => b.bytes_out - a.bytes_out) : routes_;
    table.caption.textContent = byBytes ? 'Server routes by MB sent' : 'Server routes by total time';
    renderMetrics(table, routes.slice(0, 15).map(row =>
      [row.route, row.n, fixed(row.p50_ms), fixed(row.p95_ms), fixed(row.bytes_out / 1000000)]));
  }
  $('perf-rank').addEventListener('change', renderPerfRoutes);
  async function load(adminConfirmed) {
    const id = ++request, board = $('performance'), notice = $('perf-status'), content = $('perf-data');
    if (adminConfirmed && board.hidden) {
      content.hidden = true;
      notice.textContent = 'Loading performance metrics.';
      board.hidden = false;
    }
    const {status, data} = await api('/api/server/perf').catch(() => ({}));
    if (id !== request) return;
    if (status === 401 || status === 403) {
      if (board.contains(document.activeElement)) $('page-title').focus();
      board.hidden = true;
      return;
    }
    const routes = data?.server?.routes, clients = data?.clients;
    const failed = status !== 200 || !Array.isArray(routes) || !Array.isArray(clients);
    if (failed && board.hidden) return;
    if ((failed || !routes.length) && document.activeElement === $('perf-rank')) $('perf-title').focus({preventScroll: true});
    board.hidden = false;
    content.hidden = failed;
    if (failed) {
      const message = 'Could not load performance metrics. Refresh the page to retry.';
      if (notice.textContent !== message) notice.textContent = message;
      return;
    }
    routes_ = routes;
    $('perf-rank-label').hidden = !routes.length;
    renderPerfRoutes();
    const groups = [...clients].sort((a, b) => a.platform.localeCompare(b.platform)
      || b.version.localeCompare(a.version, undefined, {numeric: true}));
    $('perf-clients').replaceChildren(...groups.map(client => {
      const group = $('perf-client-template').content.cloneNode(true);
      group.querySelector('h3').textContent = `${client.platform} ${client.version}`;
      const [screens, requests] = group.querySelectorAll('table');
      renderMetrics(screens, Object.entries(client.screens).sort((a, b) => b[1].p90 - a[1].p90)
        .map(([name, row]) => [name, row.n, fixed(row.p50), fixed(row.p90), row.long_tasks, row.slow_frames]));
      renderMetrics(requests, Object.entries(client.requests).map(([name, row]) =>
        [name, row.n, fixed(row.p50), fixed(row.bytes_in / 1000000)]));
      for (const table of [screens, requests]) table.nextElementSibling.hidden = !table.hidden;
      return group;
    }));
    const message = [routes.length ? '' : 'No server requests recorded.', clients.length ? '' : 'No client metrics received.'].filter(Boolean).join(' ');
    if (notice.textContent !== message) notice.textContent = message;
  }
  function hide() {
    request++;
    $('performance').hidden = true;
  }
  return {load, hide};
}

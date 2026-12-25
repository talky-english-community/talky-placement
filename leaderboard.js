(function () {
  'use strict';

  // Staging gateway URL (Apps Script web app, ends with /exec). Same URL as app.js.
  var GATEWAY_URL = 'https://script.google.com/macros/s/AKfycbynxpfJNasx-CUr8Ty71KUG8oOIj5jMXd6R48DqE1uvAc5HvI7lZk6PlktMhdcgrHGV9w/exec';

  function $(id) { return document.getElementById(id); }

  function normalizeError(err) {
    if (err && err.status && err.message) return err;
    return { status: 'NETWORK', message: 'Connection failed. Check your internet and try again.' };
  }

  function api(action, payload) {
    if (GATEWAY_URL.indexOf('REPLACE_WITH') !== -1) {
      return Promise.reject({ status: 'NOT_CONFIGURED', message: 'Leaderboard server is not configured yet.' });
    }
    var body = Object.assign({ action: action }, payload || {});
    // text/plain keeps this a simple request, so the browser sends no CORS preflight.
    return fetch(GATEWAY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      redirect: 'follow'
    }).then(function (response) {
      if (!response.ok) {
        return Promise.reject({ status: 'HTTP_' + response.status, message: 'Server error (' + response.status + '). Try again.' });
      }
      return response.text();
    }).then(function (text) {
      var data;
      try { data = JSON.parse(text); } catch (e) {
        return Promise.reject({ status: 'BAD_RESPONSE', message: 'Unexpected server response. Try again.' });
      }
      if (!data || data.ok !== true) {
        return Promise.reject(data || { status: 'FAILED', message: 'The request failed. Try again.' });
      }
      return data;
    }).catch(function (err) {
      return Promise.reject(normalizeError(err));
    });
  }

  function formatXp(value) {
    return Number(value || 0).toLocaleString('en-US');
  }

  function renderRows(top) {
    var body = $('board-rows');
    body.innerHTML = '';
    top.forEach(function (row) {
      var tr = document.createElement('tr');
      if (row.rank === 1) tr.className = 'top-one';
      if (row.rank === 2) tr.className = 'top-two';
      if (row.rank === 3) tr.className = 'top-three';

      var rank = document.createElement('td');
      rank.className = 'rank-cell';
      rank.textContent = String(row.rank);

      var name = document.createElement('td');
      name.className = 'name-cell';
      name.textContent = row.nickname || 'Member';

      var xp = document.createElement('td');
      xp.className = 'xp-cell';
      xp.textContent = formatXp(row.totalXp);

      var level = document.createElement('td');
      level.textContent = row.level || '-';

      var badge = document.createElement('td');
      badge.textContent = row.badge || '-';

      tr.appendChild(rank);
      tr.appendChild(name);
      tr.appendChild(xp);
      tr.appendChild(level);
      tr.appendChild(badge);
      body.appendChild(tr);
    });
  }

  function load() {
    $('board-loading').classList.remove('hidden');
    $('board-error').textContent = '';
    $('board-table-wrap').classList.add('hidden');

    api('leaderboard.top', {}).then(function (data) {
      $('board-loading').classList.add('hidden');
      var top = Array.isArray(data.top) ? data.top : [];
      if (data.semesterStart) {
        $('board-sub').textContent = 'Top 20 members by total XP. Semester start: ' + data.semesterStart + '.';
      }
      $('board-table-wrap').classList.remove('hidden');
      if (!top.length) {
        $('board-empty').classList.remove('hidden');
        return;
      }
      $('board-empty').classList.add('hidden');
      renderRows(top);
    }).catch(function (err) {
      $('board-loading').classList.add('hidden');
      $('board-error').textContent = (err && err.message) || 'Could not load the leaderboard. Try again.';
    });
  }

  load();
})();

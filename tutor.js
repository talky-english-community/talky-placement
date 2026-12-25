(function () {
  'use strict';

  // Staging gateway URL (Apps Script web app, ends with /exec). Same URL as app.js.
  var GATEWAY_URL = 'https://script.google.com/macros/s/AKfycbynxpfJNasx-CUr8Ty71KUG8oOIj5jMXd6R48DqE1uvAc5HvI7lZk6PlktMhdcgrHGV9w/exec';
  // Same value as the Script property TALKY_GATEWAY_WEB_CLIENT_ID in the STAGING project.
  // In Google Cloud, add this web page origin to the OAuth client (Authorized JavaScript origins).
  var GOOGLE_CLIENT_ID = '712704553121-sbl8mafkpvo6qpf0qdqo7mlktlckhm2i.apps.googleusercontent.com';

  var idToken = null;
  var signedInEmail = '';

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
    if (idToken) body.idToken = idToken;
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

  /** Reads the email claim from the Google ID token only to show who is signed in. */
  function emailFromToken(token) {
    try {
      var part = String(token).split('.')[1];
      var base64 = part.replace(/-/g, '+').replace(/_/g, '/');
      var padded = base64 + '==='.slice((base64.length + 3) % 4);
      var payload = JSON.parse(decodeURIComponent(escape(window.atob(padded))));
      return payload && payload.email ? String(payload.email) : '';
    } catch (e) { return ''; }
  }

  function showError(message) {
    $('board-error').textContent = message || '';
  }

  function setSigninMessage(text) {
    $('signin-status').textContent = text;
  }

  function fillClassFilter(classes) {
    var select = $('class-filter');
    var current = select.value;
    select.innerHTML = '';
    var all = document.createElement('option');
    all.value = '';
    all.textContent = 'All classes';
    select.appendChild(all);
    (classes || []).forEach(function (klass) {
      var option = document.createElement('option');
      option.value = klass.Class_ID;
      option.textContent = klass.Class_Name + ' (' + klass.Class_ID + ')';
      select.appendChild(option);
    });
    select.value = current;
    if (select.value !== current) select.value = '';
  }

  function renderMember(member) {
    var card = document.createElement('article');
    card.className = 'member-card';

    var head = document.createElement('div');
    head.className = 'member-head';

    var rank = document.createElement('span');
    rank.className = 'rank-pill';
    rank.textContent = '#' + member.rank;

    var name = document.createElement('h2');
    name.className = 'member-nick';
    name.textContent = member.nickname || 'Member';

    head.appendChild(rank);
    head.appendChild(name);
    card.appendChild(head);

    var who = document.createElement('p');
    who.className = 'member-who';
    who.textContent = (member.fullName || '-') + ' \u00b7 ' + (member.memberId || '-') +
      (member.className ? ' \u00b7 ' + member.className : (member.classId ? ' \u00b7 ' + member.classId : ''));
    card.appendChild(who);

    var stats = document.createElement('dl');
    stats.className = 'member-stats';
    [
      ['Total XP', formatXp(member.totalXp)],
      ['Level', member.level || '-'],
      ['Badge', member.badge || '-']
    ].forEach(function (pair) {
      var wrap = document.createElement('div');
      var dt = document.createElement('dt');
      dt.textContent = pair[0];
      var dd = document.createElement('dd');
      dd.textContent = pair[1];
      wrap.appendChild(dt);
      wrap.appendChild(dd);
      stats.appendChild(wrap);
    });
    card.appendChild(stats);

    var ach = document.createElement('p');
    ach.className = 'member-achievements';
    var labels = (member.achievements || []).map(function (a) { return a.label || a.code; });
    ach.textContent = 'Achievements: ' + (labels.length ? labels.join(', ') : 'None yet');
    card.appendChild(ach);
    return card;
  }

  function renderMembers(members) {
    var list = $('member-list');
    list.innerHTML = '';
    if (!members.length) {
      $('board-empty').classList.remove('hidden');
      return;
    }
    $('board-empty').classList.add('hidden');
    members.forEach(function (member) { list.appendChild(renderMember(member)); });
  }

  function loadLeaderboard() {
    var classId = $('class-filter').value;
    $('board-loading').classList.remove('hidden');
    showError('');
    api('leaderboard.admin', classId ? { classId: classId } : {}).then(function (data) {
      $('board-loading').classList.add('hidden');
      if (data.semesterStart) {
        $('tutor-sub').textContent = 'All members sorted by total XP. Semester start: ' + data.semesterStart + '.';
      }
      renderMembers(Array.isArray(data.members) ? data.members : []);
    }).catch(function (err) {
      $('board-loading').classList.add('hidden');
      showError((err && err.message) || 'Could not load the leaderboard. Try again.');
    });
  }

  function startSession(token) {
    idToken = token;
    signedInEmail = emailFromToken(token);
    $('signin-box').classList.add('hidden');
    $('board-panel').classList.remove('hidden');
    $('signed-in').textContent = signedInEmail ? 'Signed in as ' + signedInEmail : 'Signed in.';

    api('class.list', {}).then(function (data) {
      fillClassFilter(data.classes || []);
      loadLeaderboard();
    }).catch(function (err) {
      showError((err && err.message) || 'Could not load your classes.');
      if (err && err.status && (err.status === 'UNAUTHENTICATED' || err.status === 'TUTOR_INACTIVE' || err.status === 'ROLE_NOT_ALLOWED')) {
        signOut('Sign-in failed. Sign in again.');
      }
    });
  }

  function signOut(message) {
    idToken = null;
    signedInEmail = '';
    if (window.google && google.accounts && google.accounts.id && google.accounts.id.disableAutoSelect) {
      google.accounts.id.disableAutoSelect();
    }
    $('board-panel').classList.add('hidden');
    $('signin-box').classList.remove('hidden');
    $('member-list').innerHTML = '';
    setSigninMessage(message || 'Sign in with your Talky tutor Google account.');
  }

  function loadGis(callback) {
    if (window.google && window.google.accounts && window.google.accounts.id) { callback(); return; }
    var script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = callback;
    script.onerror = function () { setSigninMessage('Could not load Google sign-in. Check your internet and try again.'); };
    document.head.appendChild(script);
  }

  function initSignIn() {
    if (!GOOGLE_CLIENT_ID || GOOGLE_CLIENT_ID.indexOf('REPLACE_WITH') === 0) {
      setSigninMessage('Tutor sign-in is not set up yet. Put the Google web client ID in tutor.js (see the setup notes).');
      return;
    }
    loadGis(function () {
      google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: function (response) {
          if (response && response.credential) startSession(response.credential);
        }
      });
      google.accounts.id.renderButton($('google-button'), {
        theme: 'filled_blue',
        size: 'large',
        shape: 'pill',
        text: 'signin_with'
      });
    });
  }

  $('class-filter').addEventListener('change', function () {
    if (!idToken) return;
    loadLeaderboard();
  });

  $('signout-button').addEventListener('click', function () { signOut(); });

  initSignIn();
})();

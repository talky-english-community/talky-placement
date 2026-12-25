(function () {
  'use strict';

  // Staging gateway URL (Apps Script web app, ends with /exec).
  // The placement questions and the answer keys live on the server only.
  var GATEWAY_URL = 'https://script.google.com/macros/s/AKfycbynxpfJNasx-CUr8Ty71KUG8oOIj5jMXd6R48DqE1uvAc5HvI7lZk6PlktMhdcgrHGV9w/exec';

  // English version of placement/question-bank.json meta.intro.
  var INTRO_TEXT = 'Talky English Community placement test. 40 multiple-choice questions. ' +
    'Work on your own without a dictionary or searching for answers. ' +
    'Use the SAME email you used when you registered.';
  var MEMBER_ID_RE = /^(TEC|TECH)-[0-9]{4}$/;
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;
  var STORE_KEY = 'talky_placement_test_v1';
  var LETTERS = ['A', 'B', 'C', 'D'];

  var state = null;
  var submitting = false;
  var timerHandle = null;

  function $(id) { return document.getElementById(id); }

  var screens = {
    splash: $('screen-splash'),
    start: $('screen-start'),
    test: $('screen-test'),
    result: $('screen-result')
  };

  function showScreen(name) {
    Object.keys(screens).forEach(function (key) {
      screens[key].classList.toggle('hidden', key !== name);
    });
    window.scrollTo(0, 0);
  }

  function saveState() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* storage full or blocked */ }
  }

  function loadState() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.memberId || !parsed.email) return null;
      return parsed;
    } catch (e) { return null; }
  }

  function makeRequestId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return 'WEB-' + window.crypto.randomUUID();
    return 'WEB-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function normalizeError(err) {
    if (err && err.status && err.message) return err;
    return { status: 'NETWORK', message: 'Connection failed. Check your internet and try again.' };
  }

  function api(action, payload) {
    if (GATEWAY_URL.indexOf('REPLACE_WITH') !== -1) {
      return Promise.reject({ status: 'NOT_CONFIGURED', message: 'Placement server is not configured yet.' });
    }
    var body = Object.assign({ action: action }, payload);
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

  /* ------------------------------ SCREEN 1: START ------------------------- */

  $('intro-text').textContent = INTRO_TEXT;

  $('member-id').addEventListener('input', function () {
    var pos = this.selectionStart;
    this.value = this.value.toUpperCase();
    this.setSelectionRange(pos, pos);
  });

  $('start-form').addEventListener('submit', function (event) {
    event.preventDefault();
    var name = $('full-name').value.trim();
    var memberId = $('member-id').value.trim().toUpperCase();
    var email = $('email').value.trim().toLowerCase();
    var errorEl = $('start-error');
    errorEl.textContent = '';

    if (name.length < 2) { errorEl.textContent = 'Enter your full name.'; $('full-name').focus(); return; }
    if (!MEMBER_ID_RE.test(memberId)) {
      errorEl.textContent = 'Member ID must look like TEC-0000 or TECH-0000.';
      $('member-id').focus();
      return;
    }
    if (!EMAIL_RE.test(email)) { errorEl.textContent = 'Enter a valid email address.'; $('email').focus(); return; }

    var button = $('start-button');
    button.disabled = true;
    button.textContent = 'Loading questions...';

    api('placement.paper', { memberId: memberId, email: email }).then(function (paper) {
      var offset = Date.parse(paper.serverTime) - Date.now();
      var startedMs = Date.parse(paper.startedAt);
      state = {
        memberId: memberId,
        email: email,
        name: name,
        questions: paper.questions,
        passages: paper.passages || {},
        timerMinutes: paper.timerMinutes,
        totalWeight: paper.totalWeight,
        startedAt: paper.startedAt,
        clockOffset: offset,
        deadlineServer: startedMs + paper.timerMinutes * 60 * 1000,
        answers: {},
        index: 0,
        requestId: makeRequestId(),
        screen: 'test',
        result: null
      };
      saveState();
      button.disabled = false;
      button.textContent = 'Start';
      enterTest();
    }).catch(function (err) {
      button.disabled = false;
      button.textContent = 'Start';
      if (err && err.status === 'PLACEMENT_ALREADY_TAKEN') {
        errorEl.textContent = 'This member ID already has a recorded placement test. Contact Talky if you need help.';
      } else {
        errorEl.textContent = (err && err.message) || 'Could not start the test. Try again.';
      }
    });
  });

  /* ------------------------------ SCREEN 2: TEST -------------------------- */

  function remainingMs() {
    if (!state) return 0;
    return state.deadlineServer - (Date.now() + state.clockOffset);
  }

  function stopTimer() {
    if (timerHandle) { clearInterval(timerHandle); timerHandle = null; }
  }

  function updateTimer() {
    var remaining = Math.max(0, remainingMs());
    var totalSeconds = Math.ceil(remaining / 1000);
    var minutes = Math.floor(totalSeconds / 60);
    var seconds = totalSeconds % 60;
    var el = $('timer');
    el.textContent = String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0');
    el.classList.toggle('low', remaining <= 5 * 60 * 1000);
  }

  function startTimer() {
    stopTimer();
    updateTimer();
    timerHandle = setInterval(function () {
      updateTimer();
      if (remainingMs() <= 0) {
        stopTimer();
        submitTest(true);
      }
    }, 250);
  }

  function enterTest() {
    if (!state.questions || !state.questions.length) return;
    if (typeof state.index !== 'number' || state.index < 0 || state.index >= state.questions.length) state.index = 0;
    if (!state.answers || typeof state.answers !== 'object') state.answers = {};
    showScreen('test');
    renderQuestion();
    if (remainingMs() <= 0) {
      updateTimer();
      submitTest(true);
    } else {
      startTimer();
    }
  }

  function renderQuestion() {
    var questions = state.questions;
    var total = questions.length;
    var index = state.index;
    var q = questions[index];

    $('progress-text').textContent = 'Question ' + (index + 1) + ' of ' + total;
    $('progress-fill').style.width = (((index + 1) / total) * 100) + '%';

    var passage = q.passageId && state.passages ? state.passages[q.passageId] : null;
    var box = $('passage-box');
    if (passage) {
      $('passage-title').textContent = passage.title || 'Reading Passage';
      $('passage-text').textContent = passage.text || '';
      box.classList.remove('hidden');
    } else {
      box.classList.add('hidden');
    }

    $('question-text').textContent = q.question;
    $('test-status').textContent = '';

    var optionsEl = $('options');
    optionsEl.innerHTML = '';
    q.options.forEach(function (option, optionIndex) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'option' + (state.answers[q.id] === optionIndex ? ' selected' : '');
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-checked', state.answers[q.id] === optionIndex ? 'true' : 'false');

      var letter = document.createElement('span');
      letter.className = 'letter';
      letter.textContent = LETTERS[optionIndex] || String(optionIndex + 1);
      var text = document.createElement('span');
      text.textContent = option;

      button.appendChild(letter);
      button.appendChild(text);
      button.addEventListener('click', function () {
        state.answers[q.id] = optionIndex;
        saveState();
        var all = optionsEl.querySelectorAll('.option');
        for (var i = 0; i < all.length; i++) {
          var selected = i === optionIndex;
          all[i].classList.toggle('selected', selected);
          all[i].setAttribute('aria-checked', selected ? 'true' : 'false');
        }
      });
      optionsEl.appendChild(button);
    });

    $('back-button').disabled = index === 0;
    $('next-button').disabled = index === total - 1;
  }

  $('back-button').addEventListener('click', function () {
    if (!state || state.index <= 0) return;
    state.index -= 1;
    saveState();
    renderQuestion();
  });

  $('next-button').addEventListener('click', function () {
    if (!state || state.index >= state.questions.length - 1) return;
    state.index += 1;
    saveState();
    renderQuestion();
  });

  function unansweredCount() {
    var count = 0;
    state.questions.forEach(function (q) {
      if (state.answers[q.id] === undefined) count += 1;
    });
    return count;
  }

  $('submit-button').addEventListener('click', function () {
    if (!state || submitting) return;
    var total = state.questions.length;
    var missing = unansweredCount();
    var message;
    if (missing > 0) {
      message = 'You have ' + missing + ' unanswered question' + (missing === 1 ? '' : 's') + ' out of ' + total +
        '. Unanswered questions score 0. You cannot change your answers after you submit.';
    } else {
      message = 'All ' + total + ' questions are answered. You cannot change your answers after you submit.';
    }
    $('confirm-message').textContent = message;
    $('confirm-modal').classList.remove('hidden');
  });

  $('confirm-cancel').addEventListener('click', function () {
    $('confirm-modal').classList.add('hidden');
  });

  $('confirm-ok').addEventListener('click', function () {
    $('confirm-modal').classList.add('hidden');
    submitTest(false);
  });

  function submitTest(auto) {
    if (!state || submitting) return;
    submitting = true;
    $('submit-button').disabled = true;
    $('test-status').textContent = auto ? 'Time is up. Submitting your answers...' : '';

    api('placement.submit', {
      memberId: state.memberId,
      email: state.email,
      answers: state.answers,
      requestId: state.requestId,
      startedAt: state.startedAt
    }).then(function (res) {
      submitting = false;
      stopTimer();
      state.result = {
        scorePercent: res.scorePercent,
        band: res.band,
        xpAwarded: res.xpAwarded,
        level: res.level,
        badge: res.badge,
        submittedAt: res.submittedAt || ''
      };
      state.screen = 'result';
      saveState();
      renderResult();
      showScreen('result');
    }).catch(function (err) {
      submitting = false;
      $('submit-button').disabled = false;
      var message = (err && err.message) || 'Could not submit your answers. Try again.';
      if (auto) {
        message = 'Time is up. Your answers were not sent yet (' + message + '). Tap "Submit test" to try again.';
      }
      $('test-status').textContent = message;
    });
  }

  /* ------------------------------ SCREEN 3: RESULT ------------------------ */

  function bandLabel(band) {
    if (band === 'Start') return 'Talky Start';
    if (band === 'Speak') return 'Talky Speak';
    if (band === 'Boost') return 'Talky Boost';
    return band || '-';
  }

  function renderResult() {
    var result = state.result;
    if (!result) return;
    $('result-score').textContent = String(result.scorePercent);
    $('result-band').textContent = bandLabel(result.band);
    $('result-xp').textContent = Number(result.xpAwarded).toLocaleString('en-US') + ' XP';
    $('result-level').textContent = result.level || '-';
    $('result-badge').textContent = result.badge || '-';
  }

  /* --------------------------------- BOOT --------------------------------- */

  function boot() {
    $('intro-text').textContent = INTRO_TEXT;
    state = loadState();

    if (state && state.screen === 'result' && state.result) {
      renderResult();
      showScreen('result');
      return;
    }
    if (state && state.screen === 'test' && state.questions && state.questions.length) {
      // Resume after reload: answers, position and deadline come from local storage.
      enterTest();
      return;
    }
    state = null;
    showScreen('start');
  }

  // Short launch screen using the official splash image.
  window.setTimeout(boot, 900);
})();

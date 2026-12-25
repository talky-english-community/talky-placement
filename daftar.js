(function () {
  'use strict';

  // Staging gateway URL (Apps Script web app, ends with /exec). Same URL as app.js.
  var GATEWAY_URL = 'https://script.google.com/macros/s/AKfycbynxpfJNasx-CUr8Ty71KUG8oOIj5jMXd6R48DqE1uvAc5HvI7lZk6PlktMhdcgrHGV9w/exec';
  var EMAIL_RE = /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/;

  var state = {
    form: null,
    programId: '',
    relationship: 'Ibu',
    receiptLink: '',
    receiptName: '',
    uploading: false,
    submitting: false,
    requestKey: makeRequestKey()
  };

  function $(id) { return document.getElementById(id); }

  function makeRequestKey() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return 'WEB-' + window.crypto.randomUUID();
    return 'WEB-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function normalizeError(err) {
    if (err && err.status && err.message) return err;
    return { status: 'NETWORK', message: 'Connection failed. Check your internet and try again.' };
  }

  function api(action, payload) {
    if (GATEWAY_URL.indexOf('REPLACE_WITH') !== -1) {
      return Promise.reject({ status: 'NOT_CONFIGURED', message: 'Registration server is not configured yet.' });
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

  function escapeHtml(text) {
    return String(text === undefined || text === null ? '' : text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function showScreen(name) {
    $('screen-splash').classList.toggle('hidden', name !== 'splash');
    $('screen-form').classList.toggle('hidden', name !== 'form');
    $('screen-done').classList.toggle('hidden', name !== 'done');
    window.scrollTo(0, 0);
  }

  function showError(message) {
    $('form-error').textContent = message || '';
  }

  function findProgram(programId) {
    var list = (state.form && state.form.programs) || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].programId === programId) return list[i];
    }
    return null;
  }

  function makeChoiceCard(name, value, checked, html) {
    var label = document.createElement('label');
    label.className = 'choice-card' + (checked ? ' selected' : '');
    var input = document.createElement('input');
    input.type = 'radio';
    input.name = name;
    input.value = value;
    input.className = 'choice-input';
    input.checked = checked;
    label.appendChild(input);
    var box = document.createElement('span');
    box.className = 'choice-body';
    box.innerHTML = html;
    label.appendChild(box);
    return label;
  }

  function markSelected(wrap, input) {
    Array.prototype.forEach.call(wrap.querySelectorAll('.choice-card'), function (card) {
      card.classList.toggle('selected', card.querySelector('input') === input);
    });
  }

  function renderPrograms() {
    var wrap = $('program-list');
    wrap.innerHTML = '';
    var programs = (state.form && state.form.programs) || [];
    if (!programs.length) {
      wrap.innerHTML = '<p class="board-note">No program is open right now. Contact us on WhatsApp.</p>';
      return;
    }
    programs.forEach(function (program) {
      var html = '<strong class="choice-title">' + escapeHtml(program.name) + '</strong>';
      if (program.holiday) {
        html += '<span class="choice-summary">' + escapeHtml(program.feeNote) + '</span>' +
          '<span class="choice-dp">' + escapeHtml(program.dpNote || '') + '</span>';
      } else {
        html += '<span class="choice-price">' + escapeHtml(program.priceLabel) + '</span>' +
          '<span class="choice-dp">DP ' + escapeHtml(program.dpLabel) + ' (' + state.form.dpPercent + '%)</span>';
      }
      var card = makeChoiceCard('program', program.programId, false, html);
      card.querySelector('input').addEventListener('change', function (event) {
        selectProgram(program.programId);
        markSelected(wrap, event.target);
      });
      wrap.appendChild(card);
    });
  }

  function selectProgram(programId) {
    var program = findProgram(programId);
    if (!program) return;
    state.programId = programId;
    if (program.holiday) {
      $('dp-summary').innerHTML = '<strong>' + escapeHtml(program.name) + '</strong> &middot; ' +
        escapeHtml(program.feeNote) + '. ' + escapeHtml(program.dpNote || '');
    } else {
      $('dp-summary').innerHTML = '<strong>' + escapeHtml(program.name) + '</strong> &middot; ' +
        escapeHtml(program.priceLabel) + ' &middot; DP ' + state.form.dpPercent + '% = <strong>' + escapeHtml(program.dpLabel) + '</strong>';
    }
  }

  function updateAgeHint() {
    var value = $('child-dob').value;
    var hint = $('age-hint');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      hint.textContent = 'Age is calculated automatically.';
      return;
    }
    var parts = value.split('-').map(Number);
    var dob = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    var now = new Date();
    var age = now.getUTCFullYear() - dob.getUTCFullYear();
    if (now.getUTCMonth() < dob.getUTCMonth() || (now.getUTCMonth() === dob.getUTCMonth() && now.getUTCDate() < dob.getUTCDate())) age -= 1;
    hint.textContent = age >= 0 ? ('Age: ' + age + ' years') : 'Check the date of birth.';
  }

  function setUploadStatus(text, isError) {
    var el = $('upload-status');
    el.textContent = text || '';
    el.classList.toggle('upload-error', !!isError);
    el.classList.toggle('upload-ok', !isError && !!text);
  }

  function uploadReceipt(file) {
    var form = state.form || {};
    if (!file) return;
    setUploadStatus('');
    showError('');
    if (form.receiptMimeTypes && form.receiptMimeTypes.indexOf(String(file.type).toLowerCase()) === -1) {
      state.receiptLink = '';
      setUploadStatus('File type is not supported. Use JPG, PNG, WEBP or PDF.', true);
      $('receipt-file').value = '';
      return;
    }
    if (form.maxReceiptBytes && file.size > form.maxReceiptBytes) {
      state.receiptLink = '';
      setUploadStatus('File is too large. Maximum 3 MB.', true);
      $('receipt-file').value = '';
      return;
    }
    state.uploading = true;
    $('submit-button').disabled = true;
    setUploadStatus('Uploading...', false);
    var reader = new FileReader();
    reader.onerror = function () {
      state.uploading = false;
      $('submit-button').disabled = false;
      setUploadStatus('Could not read the file. Try again.', true);
    };
    reader.onload = function () {
      var dataUrl = String(reader.result || '');
      var base64 = dataUrl.indexOf(',') !== -1 ? dataUrl.slice(dataUrl.indexOf(',') + 1) : dataUrl;
      api('enrollment.upload', {
        fileName: file.name,
        mimeType: file.type,
        fileBase64: base64
      }).then(function (data) {
        state.uploading = false;
        state.receiptLink = data.link;
        state.receiptName = data.fileName || file.name;
        $('submit-button').disabled = state.submitting;
        setUploadStatus('Uploaded: ' + (file.name || 'payment proof'), false);
      }).catch(function (err) {
        state.uploading = false;
        state.receiptLink = '';
        $('submit-button').disabled = state.submitting;
        setUploadStatus((err && err.message) || 'Upload failed. Try again.', true);
        $('receipt-file').value = '';
      });
    };
    reader.readAsDataURL(file);
  }

  function validateClient() {
    var childName = $('child-name').value.trim();
    var childDob = $('child-dob').value;
    var parentName = $('parent-name').value.trim();
    var whatsapp = $('parent-whatsapp').value.trim();
    var email = $('email').value.trim().toLowerCase();
    if (childName.length < 2) return 'Enter the student full name.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(childDob)) return 'Enter the date of birth.';
    if (parentName.length < 2) return 'Enter the parent or guardian full name.';
    if (whatsapp.replace(/[^0-9]/g, '').length < 9) return 'Enter a valid WhatsApp number.';
    if (!EMAIL_RE.test(email)) return 'Enter a valid email address.';
    if (!state.programId) return 'Choose a program.';
    if (state.uploading) return 'Wait until the upload finishes.';
    if (!state.receiptLink) return 'Upload the DP payment proof.';
    if (!$('agreement').checked) return 'Please confirm the statement before you send the form.';
    return '';
  }

  function submitForm() {
    showError('');
    var problem = validateClient();
    if (problem) { showError(problem); return; }
    var program = findProgram(state.programId);
    if (!program) { showError('Choose a program.'); return; }
    state.submitting = true;
    var button = $('submit-button');
    button.disabled = true;
    button.textContent = 'Sending...';

    api('enrollment.submit', {
      requestKey: state.requestKey,
      childName: $('child-name').value.trim(),
      childDob: $('child-dob').value,
      parentName: $('parent-name').value.trim(),
      relationship: state.relationship,
      parentWhatsapp: $('parent-whatsapp').value.trim(),
      email: $('email').value.trim().toLowerCase(),
      programId: program.programId,
      receiptLink: state.receiptLink,
      agreement: true
    }).then(function (data) {
      state.submitting = false;
      button.disabled = false;
      button.textContent = 'Send registration';
      showDone(data, program);
    }).catch(function (err) {
      state.submitting = false;
      button.disabled = false;
      button.textContent = 'Send registration';
      showError((err && err.message) || 'Could not send the form. Try again.');
    });
  }

  function showDone(data, program) {
    $('done-name').textContent = (data.member && data.member.fullName) || $('child-name').value.trim();
    $('done-member').textContent = (data.member && data.member.memberId) || '-';
    $('done-enrollment').textContent = (data.enrollment && data.enrollment.enrollmentId) || '-';
    $('done-program').textContent = (data.enrollment && data.enrollment.program) || program.name;
    var amount = (data.payment && data.payment.amountLabel) || (data.payment && data.payment.amount) || '-';
    $('done-dp').textContent = amount;
    $('done-payment').textContent = (data.payment && data.payment.verificationStatus) || 'PENDING_VERIFICATION';
    $('done-message').textContent = data.next || 'Our team will check your DP payment proof and contact you on WhatsApp.';
    showScreen('done');
  }

  function init() {
    $('child-dob').addEventListener('input', updateAgeHint);
    $('receipt-file').addEventListener('change', function () {
      var file = this.files && this.files[0];
      if (file) uploadReceipt(file);
    });
    Array.prototype.forEach.call(document.querySelectorAll('#relationship-list input'), function (input) {
      input.addEventListener('change', function (event) {
        state.relationship = event.target.value;
        markSelected($('relationship-list'), event.target);
      });
    });
    $('enroll-form').addEventListener('submit', function (event) {
      event.preventDefault();
      submitForm();
    });
    $('register-another').addEventListener('click', function (event) {
      event.preventDefault();
      window.location.reload();
    });

    showScreen('splash');
    api('enrollment.form', {}).then(function (form) {
      state.form = form;
      if (form.contact) {
        $('contact-address').textContent = form.contact.address;
        $('contact-wa').textContent = 'WhatsApp ' + form.contact.whatsapp;
        $('contact-wa').href = form.contact.whatsappLink;
        $('contact-ig').textContent = form.contact.instagram;
        $('contact-ig').href = form.contact.instagramLink;
      }
      if (form.bank && form.bank.label) {
        $('bank-label').textContent = form.bank.label;
      } else {
        $('bank-label').textContent = 'Ask our team on WhatsApp.';
      }
      renderPrograms();
      showScreen('form');
    }).catch(function (err) {
      showScreen('form');
      $('program-list').innerHTML = '<p class="board-note">Could not load the programs.</p>';
      showError((err && err.message) || 'Could not load the registration form. Reload the page.');
    });
  }

  init();
})();

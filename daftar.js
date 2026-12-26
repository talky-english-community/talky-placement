(function () {
  'use strict';

  // Staging gateway URL (Apps Script web app, ends with /exec). Same URL as app.js.
  var GATEWAY_URL = 'https://script.google.com/macros/s/AKfycbynxpfJNasx-CUr8Ty71KUG8oOIj5jMXd6R48DqE1uvAc5HvI7lZk6PlktMhdcgrHGV9w/exec';
  var EMAIL_RE = /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/;

  var PLAN_FULL = 'FULL';
  var PLAN_DP = 'DP';
  var METHOD_CASH = 'CASH';
  var METHOD_INSTALLMENT = 'INSTALLMENT';
  var METHOD_TRANSFER = 'TRANSFER';

  var state = {
    form: null,
    programId: '',
    holidayPeriod: '',
    under18: '',
    relationship: 'Ibu',
    plan: PLAN_FULL,
    method: METHOD_INSTALLMENT,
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

  // 1500000 -> "Rp 1.500.000" (Indonesian style, same as the gateway labels).
  function formatIdr(n) {
    return 'Rp ' + String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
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

  function syncSelected(wrap, value) {
    Array.prototype.forEach.call(wrap.querySelectorAll('.choice-card'), function (card) {
      card.classList.toggle('selected', card.querySelector('input').value === value);
    });
  }

  function planLabel(plan) {
    return plan === PLAN_DP ? 'DP (2 payments)' : 'Full Payment';
  }

  function methodLabel(method) {
    if (method === METHOD_CASH) return 'Cash';
    if (method === METHOD_TRANSFER) return 'Transfer';
    return 'Installment';
  }

  /* ------------------------------ Program list ------------------------------ */

  function programCardHtml(program) {
    var html = '<strong class="choice-title">' + escapeHtml(program.name) + '</strong>';
    if (program.description) {
      html += '<span class="choice-summary">' + escapeHtml(program.description) + '</span>';
    }
    if (program.durationLabel) {
      html += '<span class="choice-meta">' + escapeHtml(program.durationLabel) + '</span>';
    }
    html += '<span class="choice-price">' + escapeHtml(program.priceLabel) + (program.holiday ? '' : ' / semester') + '</span>';
    if (program.holiday) {
      html += '<span class="choice-note">Full payment only. Installment is not available.</span>';
    } else if (program.guarantee && state.form.guaranteeText) {
      html += '<span class="choice-guarantee">' + escapeHtml(state.form.guaranteeText) + '</span>';
    }
    return html;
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
      var card = makeChoiceCard('program', program.programId, false, programCardHtml(program));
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
    if (state.programId !== programId) {
      state.holidayPeriod = '';
      if (program.holiday) {
        state.plan = PLAN_FULL;
        state.method = METHOD_TRANSFER;
      } else if (state.method === METHOD_TRANSFER) {
        state.method = METHOD_INSTALLMENT;
      }
    }
    state.programId = programId;
    renderPayment();
  }

  /* ------------------------- Holiday period / guardian --------------------- */

  function renderHolidayPeriod() {
    var field = $('holiday-period-field');
    var program = findProgram(state.programId);
    if (!program || !program.holiday) {
      state.holidayPeriod = '';
      field.classList.add('hidden');
      return;
    }
    field.classList.remove('hidden');
    var wrap = $('holiday-period-list');
    wrap.innerHTML = '';
    var periods = program.holidayPeriods || [];
    if (!periods.length) {
      wrap.innerHTML = '<p class="board-note">No Talky Holiday period is open. Contact us on WhatsApp.</p>';
      return;
    }
    periods.forEach(function (period) {
      var card = makeChoiceCard('holidayPeriod', period, state.holidayPeriod === period,
        '<strong class="choice-title">' + escapeHtml(period) + '</strong>');
      card.querySelector('input').addEventListener('change', function (event) {
        state.holidayPeriod = event.target.value;
        markSelected(wrap, event.target);
        showError('');
      });
      wrap.appendChild(card);
    });
  }

  function updateGuardianSection() {
    $('guardian-section').classList.toggle('hidden', state.under18 !== 'Ya');
  }

  /* -------------------------------- Payment -------------------------------- */

  function renderPayment() {
    var section = $('payment-section');
    var program = findProgram(state.programId);
    if (!program) {
      section.classList.add('hidden');
      return;
    }
    section.classList.remove('hidden');
    renderHolidayPeriod();
    $('payment-program').innerHTML = '<strong>' + escapeHtml(program.name) + '</strong> &middot; ' +
      escapeHtml(program.priceLabel) + (program.holiday ? '' : ' / semester');

    var plans = [{
      value: PLAN_FULL,
      title: 'Full Payment',
      note: program.holiday ? 'Pay ' + program.priceLabel + ' in one payment.' : 'Pay the full program fee once.'
    }];
    if (!program.holiday) {
      plans.push({
        value: PLAN_DP,
        title: 'DP (2 payments)',
        note: 'Pay ' + program.dpLabel + ' (' + state.form.dpPercent + '%) now by bank transfer, and the remaining ' +
          formatIdr(program.price - program.dp) + ' in the second payment.'
      });
    }
    var planWrap = $('plan-list');
    planWrap.innerHTML = '';
    plans.forEach(function (item) {
      var html = '<strong class="choice-title">' + escapeHtml(item.title) + '</strong>' +
        '<span class="choice-summary">' + escapeHtml(item.note) + '</span>';
      var card = makeChoiceCard('plan', item.value, state.plan === item.value, html);
      card.querySelector('input').addEventListener('change', function (event) {
        state.plan = event.target.value;
        updatePayment();
      });
      planWrap.appendChild(card);
    });

    var methods;
    if (program.holiday) {
      methods = [
        { value: METHOD_CASH, title: 'Cash', note: 'Pay ' + program.priceLabel + ' in cash at the Talky office. No payment proof needed.' },
        { value: METHOD_TRANSFER, title: 'Transfer', note: 'Bank transfer to BSI. Upload the transfer proof.' }
      ];
    } else {
      methods = [
        { value: METHOD_CASH, title: 'Cash', note: 'Pay in cash at the Talky office. No payment proof needed.' },
        { value: METHOD_INSTALLMENT, title: 'Installment', note: 'Bank transfer to BSI. Required for DP.' }
      ];
    }
    var methodWrap = $('method-list');
    methodWrap.innerHTML = '';
    methods.forEach(function (item) {
      var html = '<strong class="choice-title">' + escapeHtml(item.title) + '</strong>' +
        '<span class="choice-summary">' + escapeHtml(item.note) + '</span>';
      var card = makeChoiceCard('method', item.value, state.method === item.value, html);
      card.querySelector('input').addEventListener('change', function (event) {
        state.method = event.target.value;
        updatePayment();
      });
      methodWrap.appendChild(card);
    });

    updatePayment();
  }

  function updatePayment() {
    var program = findProgram(state.programId);
    if (!program) return;
    syncSelected($('plan-list'), state.plan);
    syncSelected($('method-list'), state.method);

    var isCash = state.method === METHOD_CASH;
    var blocked = !program.holiday && state.plan === PLAN_DP && isCash;
    var payNow = program.holiday ? program.price : (state.plan === PLAN_DP ? program.dp : program.price);
    var remaining = program.price - payNow;
    var summaryLabel = state.plan === PLAN_DP ? 'DP ' + state.form.dpPercent + '%' : 'Full Payment';
    $('pay-summary').innerHTML = 'Pay now: <strong>' + escapeHtml(formatIdr(payNow)) + '</strong> (' +
      escapeHtml(summaryLabel) + '), remaining ' + escapeHtml(formatIdr(remaining));

    var message = '';
    if (blocked) {
      message = 'DP is only available by bank transfer (Installment). Choose Installment, or change the payment option to Full Payment to pay in cash.';
    } else if (program.holiday) {
      message = 'Holiday Day Camp: full payment ' + program.priceLabel + ' only. DP and Installment are not available.';
    }
    var messageBox = $('payment-message');
    messageBox.textContent = message;
    messageBox.classList.toggle('hidden', !message);
    messageBox.classList.toggle('warn-box', blocked);

    var needsTransfer = !blocked && !isCash;
    $('bank-box').classList.toggle('hidden', !needsTransfer);
    $('receipt-field').classList.toggle('hidden', !needsTransfer);
    $('bank-title').textContent = state.plan === PLAN_DP ? 'Transfer DP to' : 'Transfer to';
  }

  /* -------------------------------- Upload --------------------------------- */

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

  /* ------------------------------- Validation ------------------------------ */

  function computePayNow(program) {
    if (program.holiday) return program.price;
    return state.plan === PLAN_DP ? program.dp : program.price;
  }

  function validateClient() {
    var childName = $('child-name').value.trim();
    var childDob = $('child-dob').value;
    var parentName = $('parent-name').value.trim();
    var whatsapp = $('parent-whatsapp').value.trim();
    var email = $('email').value.trim().toLowerCase();
    if (childName.length < 2) return 'Enter the student full name.';
    if (!EMAIL_RE.test(email)) return 'Enter a valid email address.';
    if ($('place-of-birth').value.trim().length < 2) return 'Enter the place of birth.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(childDob)) return 'Enter the date of birth.';
    if ($('child-whatsapp').value.replace(/[^0-9]/g, '').length < 9) return 'Enter a valid student WhatsApp number.';
    if ($('child-address').value.trim().length < 5) return 'Enter the full address.';
    if ($('institution').value.trim().length < 2) return 'Enter the school or institution.';
    if ($('class-profession').value.trim().length < 2) return 'Enter the class, major or profession.';
    if (!state.programId) return 'Choose a program.';
    var program = findProgram(state.programId);
    if (!program) return 'Choose a program.';
    if (program.holiday && !state.holidayPeriod) return 'Choose the Talky Holiday period.';
    if (!state.under18) return 'Answer whether the participant is under 18.';
    if (state.under18 === 'Ya') {
      if (parentName.length < 2) return 'Enter the parent or guardian full name.';
      if ($('guardian-address').value.trim().length < 5) return 'Enter the parent or guardian full address.';
      if (whatsapp.replace(/[^0-9]/g, '').length < 9) return 'Enter a valid parent or guardian WhatsApp number.';
    }
    if (!program.holiday && state.plan === PLAN_DP && state.method === METHOD_CASH) {
      return 'DP is only available by bank transfer (Installment).';
    }
    if (program.holiday && (state.plan !== PLAN_FULL || state.method === METHOD_INSTALLMENT)) {
      return 'Holiday Day Camp is full payment only (Cash or Transfer).';
    }
    if (state.uploading) return 'Wait until the upload finishes.';
    if (state.method !== METHOD_CASH && !state.receiptLink) return 'Upload the payment proof.';
    if ($('referral-source').value.trim().length < 2) return 'Tell us how you heard about Talky.';
    if (!$('agreement').checked) return 'Please read and agree to the Terms and Conditions.';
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

    var under18Guardian = state.under18 === 'Ya';
    api('enrollment.submit', {
      requestKey: state.requestKey,
      childName: $('child-name').value.trim(),
      childDob: $('child-dob').value,
      placeOfBirth: $('place-of-birth').value.trim(),
      childWhatsapp: $('child-whatsapp').value.trim(),
      address: $('child-address').value.trim(),
      institution: $('institution').value.trim(),
      classProfession: $('class-profession').value.trim(),
      email: $('email').value.trim().toLowerCase(),
      under18: state.under18,
      parentName: under18Guardian ? $('parent-name').value.trim() : '',
      relationship: under18Guardian ? state.relationship : '',
      guardianAddress: under18Guardian ? $('guardian-address').value.trim() : '',
      parentWhatsapp: under18Guardian ? $('parent-whatsapp').value.trim() : '',
      referralSource: $('referral-source').value.trim(),
      referrerName: $('referrer-name').value.trim(),
      holidayPeriod: program.holiday ? state.holidayPeriod : '',
      programId: program.programId,
      plan: state.plan,
      method: state.method,
      paymentAmount: computePayNow(program),
      receiptLink: state.method === METHOD_CASH ? '' : state.receiptLink,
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
    $('done-method').textContent = planLabel(state.plan) + ' · ' + methodLabel(state.method);
    $('done-paynow').textContent = (data.payment && data.payment.amountLabel) || data.payNow || '-';
    $('done-remaining').textContent = data.remaining || '-';
    $('done-payment').textContent = (data.payment && data.payment.verificationStatus) || 'PENDING_VERIFICATION';
    $('done-message').textContent = data.next || 'Our team will check your payment and contact you on WhatsApp.';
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
    Array.prototype.forEach.call(document.querySelectorAll('#under18-list input'), function (input) {
      input.addEventListener('change', function (event) {
        state.under18 = event.target.value;
        markSelected($('under18-list'), event.target);
        updateGuardianSection();
        showError('');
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

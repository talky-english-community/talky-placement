/**
 * TALKY TUTOR ADMIN GATEWAY — STAGING ONLY
 * Version: 0.1.0
 *
 * Add this file to the STAGING Apps Script project as a separate file.
 * Do NOT add it to the production project.
 *
 * WHAT IT DOES
 *   - Gives the Android admin app a JSON API on the existing staging web app.
 *   - Verifies a Google ID token on the server and allows only Active ADMIN/OWNER.
 *   - Reads Tutor_Profiles, Classes, Class_Enrollments, Sessions for the admin screens.
 *   - Creates and updates Tutor_Profiles rows with a lock and a server-generated Tutor_ID.
 *   - Start/end class writes a Tutor_Action_Requests row, then calls the existing
 *     talkyTutorBackendProcessRequest_() so all business rules stay in one place.
 *   - Member QR attendance (attendance.scan, attendance.excused) and rewards
 *     (reward.award) use the same queue and the same backend processor with
 *     Action_Type ATTENDANCE_SCAN, ATTENDANCE_EXCUSED and AWARD_REWARD.
 *   - attendance.list, class.members and reward.rules are read-only.
 *
 * WHAT IT DOES NOT DO
 *   - It does not replace or change the AppSheet webhook path.
 *   - It never stores the webhook secret. The app never sends that secret.
 *   - It is not deployed by this repository. Follow gateway/GATEWAY_SETUP.md.
 *
 * REQUIRED ROUTING PATCH IN staging Core (staging_v11_core_raw.gs), inside doPost(e),
 * right after the JSON parse try/catch and BEFORE the secret check:
 *
 *     if (payload && String(payload.action || '').trim()) {
 *       return talkyGatewayHandle_(e, payload);
 *     }
 *
 * Requests without an "action" field continue to use the original {secret, requestId} path.
 *
 * REQUIRED SCRIPT PROPERTY (Project Settings > Script properties)
 *   TALKY_GATEWAY_WEB_CLIENT_ID = Google OAuth Web Client ID (same value the app uses)
 *
 * It reuses these functions from the staging core file (same Apps Script project):
 *   talkyTutorBackendGetMain_, talkyTutorBackendReadTable_, talkyTutorBackendIsTrue_,
 *   talkyTutorBackendProcessRequest_, talkyTutorBackendGetPoints_
 */

var TALKY_GATEWAY = {
  VERSION: '0.1.0',
  TIMEZONE: 'Asia/Jakarta',
  WEB_CLIENT_ID_PROPERTY: 'TALKY_GATEWAY_WEB_CLIENT_ID',
  ALLOWED_ROLES: ['ADMIN', 'OWNER'],
  VALID_ROLES: ['ADMIN', 'OWNER', 'TUTOR'],
  ACTIONS: [
    'auth.session',
    'admin.dashboard',
    'tutor.list',
    'tutor.create',
    'tutor.update',
    'tutor.delete',
    'class.list',
    'class.members',
    'members.available',
    'class.enrollmembers',
    'session.list',
    'session.start',
    'session.end',
    'session.status',
    'session.heartbeat',
    'session.recap',
    'attendance.list',
    'attendance.log',
    'attendance.scan',
    'attendance.excused',
    'reward.rules',
    'reward.award',
    'placement.list',
    'placement.save',
    'placement.paper',
    'placement.submit',
    'leaderboard.top',
    'leaderboard.admin',
    'class.assigntutor',
    'class.create',
    'tutor.attendance.scan',
    'tutor.attendance.list',
    'tutor.enroll',
    'tutor.resendenrollmentemail',
    'cards.list',
    'program.list',
    'member.nextid',
    'wallet.passlink',
    'app.bootstrap',
    'app.latest',
    'class.update',
    'class.delete',
    'class.transfer',
    'class.unarchive',
    'member.list',
    'member.history',
    'member.stats'
  ]
};

/* ================================ ENTRY =================================== */

function talkyGatewayHandle_(e, payload) {
  var action = String((payload && payload.action) || '').trim().toLowerCase();
  if (typeof talkyEnrollmentOwnsAction_ === 'function' && talkyEnrollmentOwnsAction_(action)) {
    return talkyEnrollmentHandle_(e, payload);
  }
  try {
    if (TALKY_GATEWAY.ACTIONS.indexOf(action) === -1) {
      throw talkyGatewayError_('UNSUPPORTED_ACTION', 'Aksi tidak dikenal: ' + action);
    }
    var main = talkyTutorBackendGetMain_();
    var p2Public = talkyGatewayP2PublicDispatch_(main, action, payload);
    if (p2Public) return talkyGatewayJson_(p2Public);
    var actor = talkyGatewayRequireUser_(main, payload.idToken);
    // Server rule: close ACTIVE sessions that passed Started_At + 120 minutes before any session action.
    if (TALKY_GATEWAY_SESSION_AUTO_CLOSE_ACTIONS.indexOf(action) !== -1) {
      talkyGatewayAutoCloseExpiredSessionsForMain_(main);
    }
    var phase2 = talkyGatewayP2Dispatch_(main, actor, action, payload);
    if (phase2) return talkyGatewayJson_(phase2);

    if (action === 'auth.session') return talkyGatewayJson_({ ok: true, status: 'OK', profile: talkyGatewayTutorOut_(actor) });
    if (action === 'admin.dashboard') return talkyGatewayJson_(talkyGatewayDashboard_(main));
    if (action === 'tutor.list') return talkyGatewayJson_({ ok: true, status: 'OK', tutors: talkyGatewayListTutors_(main) });
    if (action === 'tutor.create') return talkyGatewayJson_(talkyGatewayCreateTutor_(main, actor, payload));
    if (action === 'tutor.update') return talkyGatewayJson_(talkyGatewayUpdateTutor_(main, actor, payload));
    if (action === 'class.list') return talkyGatewayJson_({ ok: true, status: 'OK', classes: talkyGatewayListClasses_(main) });
    if (action === 'session.list') return talkyGatewayJson_({ ok: true, status: 'OK', sessions: talkyGatewayListSessions_(main) });
    if (action === 'session.start') return talkyGatewayJson_(talkyGatewayStartClass_(main, actor, payload));
    if (action === 'session.end') return talkyGatewayJson_(talkyGatewayEndClass_(main, actor, payload));
    if (action === 'session.status' || action === 'session.heartbeat') return talkyGatewayJson_(talkyGatewaySessionStatus_(main, payload));
    if (action === 'class.members') return talkyGatewayJson_({ ok: true, status: 'OK', members: talkyGatewayListMembers_(main, payload) });
    if (action === 'members.available') return talkyGatewayJson_(talkyGatewayListAvailableMembers_(main, payload));
    if (action === 'class.enrollmembers') return talkyGatewayJson_(talkyGatewayEnrollMembers_(main, actor, payload));
    if (action === 'attendance.list') return talkyGatewayJson_(talkyGatewayAttendanceList_(main, payload));
    if (action === 'attendance.scan') return talkyGatewayJson_(talkyGatewayAttendanceScan_(main, actor, payload));
    if (action === 'attendance.excused') return talkyGatewayJson_(talkyGatewayAttendanceExcused_(main, actor, payload));
    if (action === 'reward.rules') return talkyGatewayJson_({ ok: true, status: 'OK', rules: talkyGatewayRewardRules_(main, payload) });
    if (action === 'reward.award') return talkyGatewayJson_(talkyGatewayRewardAward_(main, actor, payload));
    throw talkyGatewayError_('UNSUPPORTED_ACTION', 'Aksi tidak dikenal.');
  } catch (err) {
    if (err && err.talkyGatewayCode) {
      var errorOut = { ok: false, status: err.talkyGatewayCode, message: err.talkyGatewayEnglish ? err.message : talkyGatewayP2Message_(err.talkyGatewayCode, err.message) };
      if (err.talkyGatewayExtra && typeof err.talkyGatewayExtra === 'object') {
        Object.keys(err.talkyGatewayExtra).forEach(function (key) {
          if (!(key in errorOut)) errorOut[key] = err.talkyGatewayExtra[key];
        });
      }
      return talkyGatewayJson_(errorOut);
    }
    Logger.log('TALKY_GATEWAY_ERROR action=' + action + ' error=' + String(err && err.message ? err.message : err));
    return talkyGatewayJson_({
      ok: false,
      status: 'PROCESSING_ERROR',
      message: 'A server error occurred. Try again or contact the technical admin.'
    });
  }
}

/**
 * Read-only deployment check. Run manually from the editor after configuration.
 * It does not write to any sheet.
 */
function previewTalkyGatewayReadiness_v0_1_0() {
  var props = PropertiesService.getScriptProperties();
  var report = {
    version: TALKY_GATEWAY.VERSION,
    mode: 'READ_ONLY',
    routingFunctionPresent: typeof talkyGatewayHandle_ === 'function',
    coreHandlePresent: typeof talkyGatewayHandle_ === 'function' && typeof talkyTutorBackendGetMain_ === 'function',
    webClientIdConfigured: !!props.getProperty(TALKY_GATEWAY.WEB_CLIENT_ID_PROPERTY),
    webhookSecretUntouched: !!props.getProperty('TALKY_TUTOR_BACKEND_WEBHOOK_SECRET')
  };
  Logger.log(JSON.stringify(report, null, 2));
  return report;
}

/* ================================ AUTH ==================================== */

function talkyGatewayRequireAdmin_(main, idToken) {
  var email = talkyGatewayVerifyToken_(idToken);
  var profiles = talkyTutorBackendReadTable_(main.getSheetByName('Tutor_Profiles'), 1);
  var matches = profiles.rows.filter(function (p) {
    return String(p.Login_Email || '').trim().toLowerCase() === email;
  });
  if (matches.length !== 1) {
    throw talkyGatewayError_('TUTOR_PROFILE_NOT_UNIQUE', 'Profil tidak ditemukan atau tidak unik untuk akun Google ini.');
  }
  var profile = matches[0];
  if (!talkyTutorBackendIsTrue_(profile.Active)) {
    throw talkyGatewayError_('TUTOR_INACTIVE', 'Profil tidak aktif. Hubungi Admin.');
  }
  var role = String(profile.Access_Role || '').trim().toUpperCase();
  if (TALKY_GATEWAY.ALLOWED_ROLES.indexOf(role) === -1) {
    throw talkyGatewayError_('ADMIN_REQUIRED', 'Aplikasi admin hanya untuk Admin atau Owner yang aktif.');
  }
  return profile;
}

/** Verifies the Google ID token with Google tokeninfo and checks audience and email. */
function talkyGatewayVerifyToken_(idToken) {
  var token = String(idToken || '').trim();
  if (!token) throw talkyGatewayError_('UNAUTHENTICATED', 'Token login wajib dikirim.');
  var clientId = PropertiesService.getScriptProperties().getProperty(TALKY_GATEWAY.WEB_CLIENT_ID_PROPERTY) || '';
  if (!clientId) throw talkyGatewayError_('GATEWAY_NOT_CONFIGURED', 'TALKY_GATEWAY_WEB_CLIENT_ID belum diatur di Script properties.');

  var response = UrlFetchApp.fetch(
    'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token),
    { muteHttpExceptions: true }
  );
  if (response.getResponseCode() !== 200) {
    throw talkyGatewayError_('UNAUTHENTICATED', 'Token login tidak valid atau sudah kedaluwarsa. Silakan masuk lagi.');
  }
  var info = {};
  try {
    info = JSON.parse(response.getContentText() || '{}');
  } catch (parseErr) {
    throw talkyGatewayError_('UNAUTHENTICATED', 'Respons verifikasi token tidak valid.');
  }
  if (String(info.aud || '') !== clientId) {
    throw talkyGatewayError_('TOKEN_AUDIENCE_MISMATCH', 'Token login bukan untuk aplikasi ini.');
  }
  var verified = info.email_verified === true || String(info.email_verified) === 'true';
  if (!verified) throw talkyGatewayError_('EMAIL_NOT_VERIFIED', 'Email Google belum terverifikasi.');
  if (info.exp && Number(info.exp) * 1000 < Date.now()) {
    throw talkyGatewayError_('TOKEN_EXPIRED', 'Token login sudah kedaluwarsa. Silakan masuk lagi.');
  }
  var email = String(info.email || '').trim().toLowerCase();
  if (!email) throw talkyGatewayError_('EMAIL_MISSING', 'Email tidak tersedia di token.');
  return email;
}

/* ================================ READS =================================== */

function talkyGatewayListTutors_(main) {
  var table = talkyTutorBackendReadTable_(main.getSheetByName('Tutor_Profiles'), 1);
  return table.rows
    .filter(function (row) { return String(row.Tutor_ID || '').trim() !== ''; })
    .map(talkyGatewayTutorOut_)
    .sort(function (a, b) { return a.Tutor_ID < b.Tutor_ID ? -1 : a.Tutor_ID > b.Tutor_ID ? 1 : 0; });
}

function talkyGatewayListClasses_(main) {
  var classes = talkyTutorBackendReadTable_(main.getSheetByName('Classes'), 1).rows;
  var enrollments = talkyTutorBackendReadTable_(main.getSheetByName('Class_Enrollments'), 1).rows;
  var counts = {};
  enrollments.forEach(function (en) {
    var status = String(en.Enrollment_Status || '').trim().toUpperCase();
    if (['ACTIVE', 'ENROLLED', 'CURRENT', 'IN_PROGRESS'].indexOf(status) === -1) return;
    var classId = String(en.Class_ID || '').trim();
    if (!classId) return;
    counts[classId] = (counts[classId] || 0) + 1;
  });
  return classes
    .filter(function (row) { return String(row.Class_ID || '').trim() !== ''; })
    .map(function (row) {
      var classId = String(row.Class_ID || '').trim();
      return {
        Class_ID: classId,
        Class_Name: String(row.Class_Name || ''),
        Level: String(row.Level || ''),
        Program: String(row.Program || ''),
        Program_ID: String(row.Program_ID || ''),
        Tutor_Track_ID: String(row.Tutor_Track_ID || ''),
        Class_Status: String(row.Class_Status || '').trim().toUpperCase(),
        Enrollment_Count: counts[classId] || 0
      };
    });
}

function talkyGatewayListSessions_(main) {
  var sessions = talkyTutorBackendReadTable_(main.getSheetByName('Sessions'), 1).rows;
  var classNames = {};
  talkyTutorBackendReadTable_(main.getSheetByName('Classes'), 1).rows.forEach(function (c) {
    classNames[String(c.Class_ID || '').trim()] = String(c.Class_Name || '');
  });
  var tutorNames = {};
  talkyTutorBackendReadTable_(main.getSheetByName('Tutor_Profiles'), 1).rows.forEach(function (p) {
    tutorNames[String(p.Tutor_ID || '').trim()] = String(p.Tutor_Name || '');
  });
  return sessions
    .filter(function (row) { return String(row.Session_ID || '').trim() !== ''; })
    .map(function (row) {
      var classId = String(row.Class_ID || '').trim();
      var tutorId = String(row.Tutor_ID || '').trim();
      return talkyGatewaySessionOut_(row, classNames[classId] || '', tutorNames[tutorId] || '');
    })
    .sort(function (a, b) { return talkyGatewayTimeValue_(b) - talkyGatewayTimeValue_(a); });
}

function talkyGatewayDashboard_(main) {
  var tutors = talkyGatewayListTutors_(main);
  var classes = talkyGatewayListClasses_(main);
  var sessions = talkyGatewayListSessions_(main);
  var today = Utilities.formatDate(new Date(), TALKY_GATEWAY.TIMEZONE, 'yyyy-MM-dd');
  var todaySessions = sessions.filter(function (s) { return String(s.Session_Date || '').indexOf(today) === 0; });
  var activeSessions = sessions.filter(function (s) { return s.Session_Status === 'ACTIVE'; });
  return {
    ok: true,
    status: 'OK',
    tutorsTotal: tutors.length,
    tutorsActive: tutors.filter(function (t) { return t.Active; }).length,
    classesTotal: classes.length,
    classesActive: classes.filter(function (c) { return c.Class_Status === 'ACTIVE'; }).length,
    sessionsToday: todaySessions.length,
    activeSessions: activeSessions,
    todaySessions: todaySessions
  };
}

/* ============================ TUTOR WRITES ================================ */

function talkyGatewayCreateTutor_(main, actor, payload) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw talkyGatewayError_('PROCESSING_BUSY', 'Server sedang sibuk. Coba lagi.');
  try {
    var sheet = main.getSheetByName('Tutor_Profiles');
    var table = talkyTutorBackendReadTable_(sheet, 1);
    var tutors = table.rows.filter(function (row) { return String(row.Tutor_ID || '').trim() !== ''; });
    var input = talkyGatewayValidateTutorInput_(payload, tutors, null);
    var now = new Date();
    var record = {
      Tutor_ID: talkyGatewayNextTutorId_(tutors),
      Login_Email: input.email,
      Tutor_Name: input.name,
      Access_Role: input.role,
      Active: input.active ? 'TRUE' : 'FALSE',
      Created_At: now,
      Updated_At: now,
      Notes: ''
    };
    talkyGatewayAppendByHeader_(sheet, table.headers, record);
    talkyGatewayAudit_(main, actor, 'ADMIN_TUTOR_CREATE', record.Tutor_ID, 'COMPLETED', { email: input.email, role: input.role, active: input.active });
    return { ok: true, status: 'OK', tutor: talkyGatewayTutorOut_(record) };
  } finally {
    lock.releaseLock();
  }
}

function talkyGatewayUpdateTutor_(main, actor, payload) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw talkyGatewayError_('PROCESSING_BUSY', 'Server sedang sibuk. Coba lagi.');
  try {
    var tutorId = String(payload.tutorId || '').trim();
    if (!tutorId) throw talkyGatewayError_('TUTOR_ID_REQUIRED', 'Tutor_ID wajib dikirim.');
    var sheet = main.getSheetByName('Tutor_Profiles');
    var table = talkyTutorBackendReadTable_(sheet, 1);
    var tutors = table.rows.filter(function (row) { return String(row.Tutor_ID || '').trim() !== ''; });
    var existing = null;
    tutors.forEach(function (row) { if (String(row.Tutor_ID || '').trim() === tutorId) existing = row; });
    if (!existing) throw talkyGatewayError_('TUTOR_NOT_FOUND', 'Tutor tidak ditemukan.');

    var input = talkyGatewayValidateTutorInput_(payload, tutors, tutorId);
    var now = new Date();
    var updated = {
      Tutor_ID: tutorId,
      Login_Email: input.email,
      Tutor_Name: input.name,
      Access_Role: input.role,
      Active: input.active ? 'TRUE' : 'FALSE',
      Notes: String(existing.Notes || ''),
      Created_At: existing.Created_At || '',
      Updated_At: now
    };
    talkyGatewayUpdateByHeader_(sheet, table.headers, existing.__rowNumber, updated);
    talkyGatewayAudit_(main, actor, 'ADMIN_TUTOR_UPDATE', tutorId, 'COMPLETED', {
      before: { email: String(existing.Login_Email || ''), name: String(existing.Tutor_Name || ''), role: String(existing.Access_Role || ''), active: talkyTutorBackendIsTrue_(existing.Active) },
      after: { email: input.email, name: input.name, role: input.role, active: input.active }
    });
    return { ok: true, status: 'OK', tutor: talkyGatewayTutorOut_(updated) };
  } finally {
    lock.releaseLock();
  }
}

function talkyGatewayValidateTutorInput_(payload, tutors, editingTutorId) {
  var name = String(payload.name || '').trim().replace(/\s+/g, ' ');
  var email = String(payload.email || '').trim().toLowerCase();
  var role = String(payload.role || '').trim().toUpperCase();
  var active = payload.active === true || String(payload.active) === 'true';

  if (name.length < 2) throw talkyGatewayError_('NAME_INVALID', 'Nama tutor minimal 2 karakter.');
  if (name.length > 80) throw talkyGatewayError_('NAME_INVALID', 'Nama tutor maksimal 80 karakter.');
  if (!/^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/.test(email)) {
    throw talkyGatewayError_('EMAIL_INVALID', 'Format email tidak valid.');
  }
  if (TALKY_GATEWAY.VALID_ROLES.indexOf(role) === -1) {
    throw talkyGatewayError_('ROLE_INVALID', 'Peran harus ADMIN, OWNER, atau TUTOR.');
  }
  var duplicate = tutors.some(function (row) {
    return String(row.Login_Email || '').trim().toLowerCase() === email && String(row.Tutor_ID || '').trim() !== String(editingTutorId || '');
  });
  if (duplicate) throw talkyGatewayError_('EMAIL_DUPLICATE', 'Email sudah dipakai tutor lain.');
  return { name: name, email: email, role: role, active: active };
}

function talkyGatewayNextTutorId_(tutors) {
  var highest = 0;
  tutors.forEach(function (row) {
    var match = /^TUT-(\d+)$/.exec(String(row.Tutor_ID || '').trim().toUpperCase());
    if (match) {
      var n = parseInt(match[1], 10);
      if (n > highest) highest = n;
    }
  });
  var next = String(highest + 1);
  while (next.length < 4) next = '0' + next;
  return 'TUT-' + next;
}

/* =========================== START / END CLASS ============================ */

/**
 * requestKey comes from the app (one UUID per tap). The same key sent twice
 * (double tap, retry after timeout) never writes a second request row.
 * Key format: 8-64 letters, digits or hyphens.
 */
function talkyGatewayRequestKey_(payload, prefix) {
  var key = String(payload.requestKey || '').trim();
  if (!key) return talkyGatewayNewRequestId_(prefix);
  if (!/^[A-Za-z0-9-]{8,64}$/.test(key)) {
    throw talkyGatewayError_('REQUEST_KEY_INVALID', 'requestKey tidak valid.');
  }
  return prefix + '-' + key.toUpperCase();
}

function talkyGatewayRequestExists_(main, requestId) {
  var sheet = main.getSheetByName('Tutor_Action_Requests');
  if (!sheet) return false;
  var found = false;
  talkyTutorBackendReadTable_(sheet, 1).rows.forEach(function (r) {
    if (String(r.Request_ID || '').trim() === requestId) found = true;
  });
  return found;
}

function talkyGatewayStartClass_(main, actor, payload) {
  var classId = String(payload.classId || '').trim();
  if (!classId) throw talkyGatewayError_('CLASS_REQUIRED', 'Class_ID wajib dikirim.');
  var requestId = talkyGatewayRequestKey_(payload, 'START');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw talkyGatewayError_('PROCESSING_BUSY', 'Server sedang sibuk. Coba lagi.');
  try {
    if (talkyGatewayRequestExists_(main, requestId)) {
      // Repeated key: return the active session for this class instead of a new row.
      var active = talkyGatewayFindActiveSessionForClass_(main, classId);
      if (active) return { ok: true, status: 'OK', session: active };
      throw talkyGatewayError_('DUPLICATE_REQUEST', 'Permintaan ini sudah pernah diproses.');
    }
    talkyGatewayEnqueueRequest_(main, actor, {
      Request_ID: requestId,
      Action_Type: 'START_CLASS',
      Class_ID: classId
    });
  } finally {
    lock.releaseLock();
  }
  var result = talkyTutorBackendProcessRequest_(requestId);
  if (!result || !result.ok) {
    throw talkyGatewayError_(
      String((result && (result.resultCode || result.status)) || 'START_FAILED'),
      String((result && result.message) || 'Kelas gagal dimulai.')
    );
  }
  var session = talkyGatewayFindSession_(main, String(result.resultRecordId || result.sessionId || ''));
  if (!session) throw talkyGatewayError_('SESSION_NOT_FOUND', 'Sesi dibuat tetapi tidak dapat dibaca ulang.');
  return { ok: true, status: 'OK', session: session };
}

function talkyGatewayEndClass_(main, actor, payload) {
  var sessionId = String(payload.sessionId || '').trim();
  if (!sessionId) throw talkyGatewayError_('SESSION_REQUIRED', 'Session_ID wajib dikirim.');
  var requestId = talkyGatewayRequestKey_(payload, 'END');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw talkyGatewayError_('PROCESSING_BUSY', 'Server sedang sibuk. Coba lagi.');
  try {
    if (talkyGatewayRequestExists_(main, requestId)) {
      var closed = talkyGatewayFindSession_(main, sessionId);
      if (closed && closed.Session_Status === 'CLOSED') return { ok: true, status: 'OK', session: closed };
      throw talkyGatewayError_('DUPLICATE_REQUEST', 'Permintaan ini sudah pernah diproses.');
    }
    talkyGatewayEnqueueRequest_(main, actor, {
      Request_ID: requestId,
      Action_Type: 'END_CLASS',
      Session_ID: sessionId
    });
  } finally {
    lock.releaseLock();
  }
  var result = talkyTutorBackendProcessRequest_(requestId);
  if (!result || !result.ok) {
    throw talkyGatewayError_(
      String((result && (result.resultCode || result.status)) || 'END_FAILED'),
      String((result && result.message) || 'Kelas gagal diakhiri.')
    );
  }
  var session = talkyGatewayFindSession_(main, sessionId);
  if (!session) throw talkyGatewayError_('SESSION_NOT_FOUND', 'Sesi tidak dapat dibaca ulang.');
  return { ok: true, status: 'OK', session: session };
}

/* ===================== SESSION TIMER (90/120 MINUTES) ==================== */

var TALKY_GATEWAY_SESSION_WARN_SECONDS = 90 * 60;
var TALKY_GATEWAY_SESSION_AUTO_CLOSE_SECONDS = 120 * 60;
var TALKY_GATEWAY_SESSION_AUTO_CLOSE_ACTIONS = [
  'session.list', 'session.status', 'session.heartbeat', 'session.start', 'session.end',
  'attendance.list', 'attendance.scan', 'attendance.excused', 'reward.award'
];

/** Server clock for session timers. Tests may replace this function to set the time. */
function talkyGatewayNow_() {
  return new Date();
}

function talkyGatewayNowMs_() {
  var now = talkyGatewayNow_();
  return now instanceof Date ? now.getTime() : new Date(now).getTime();
}

/** ISO 8601 time in Asia/Jakarta (+07:00) from milliseconds. */
function talkyGatewayIsoFromMs_(ms) {
  return new Date(ms + 7 * 60 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, '') + '+07:00';
}

function talkyGatewayStartedAtMs_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) return value.getTime();
  var text = talkyGatewayText_(value);
  if (!text) return null;
  var ms = new Date(text).getTime();
  return isNaN(ms) ? null : ms;
}

/**
 * Closes every ACTIVE session where now >= Started_At + 120 minutes.
 * Sets Session_Status = CLOSED, Ended_At = Started_At + 120 minutes and Closed_By = SYSTEM_AUTO.
 */
function talkyGatewayAutoCloseExpiredSessionsForMain_(main) {
  var sheet = main.getSheetByName('Sessions');
  if (!sheet) return { ok: true, status: 'OK', closed: [] };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: true, status: 'OK', closed: [], skipped: 'PROCESSING_BUSY' };
  try {
    var table = talkyTutorBackendReadTable_(sheet, 1);
    var nowMs = talkyGatewayNowMs_();
    var expired = [];
    table.rows.forEach(function (row) {
      if (talkyGatewayText_(row.Session_Status).toUpperCase() !== 'ACTIVE') return;
      var startMs = talkyGatewayStartedAtMs_(row.Started_At);
      if (startMs === null) return;
      if (nowMs >= startMs + TALKY_GATEWAY_SESSION_AUTO_CLOSE_SECONDS * 1000) {
        expired.push({ row: row, startMs: startMs });
      }
    });
    if (!expired.length) return { ok: true, status: 'OK', closed: [] };

    // Add Ended_At / Closed_By headers once if the staging Sessions sheet lacks them.
    var headers = table.headers.slice();
    var missing = ['Ended_At', 'Closed_By'].filter(function (h) { return headers.indexOf(h) === -1; });
    if (missing.length) {
      headers = headers.concat(missing);
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    }
    var closed = [];
    expired.forEach(function (item) {
      var endedAt = talkyGatewayIsoFromMs_(item.startMs + TALKY_GATEWAY_SESSION_AUTO_CLOSE_SECONDS * 1000);
      talkyGatewayUpdateByHeader_(sheet, headers, item.row.__rowNumber, {
        Session_Status: 'CLOSED',
        Ended_At: endedAt,
        Closed_By: 'SYSTEM_AUTO'
      });
      closed.push({ sessionId: talkyGatewayText_(item.row.Session_ID), endedAt: endedAt });
    });
    return { ok: true, status: 'OK', closed: closed };
  } finally {
    lock.releaseLock();
  }
}

/** Global maintenance function: closes all expired ACTIVE sessions. Safe to run from a trigger. */
function talkyGatewayAutoCloseExpiredSessions_() {
  return talkyGatewayAutoCloseExpiredSessionsForMain_(talkyTutorBackendGetMain_());
}

/** Installs a time-based trigger every 5 minutes for talkyGatewayAutoCloseExpiredSessions_(). */
function talkyInstallSessionAutoCloseTrigger() {
  var handler = 'talkyGatewayAutoCloseExpiredSessions_';
  try {
    ScriptApp.getProjectTriggers().forEach(function (trigger) {
      try {
        if (trigger.getHandlerFunction() === handler) ScriptApp.deleteTrigger(trigger);
      } catch (ignored) {}
    });
  } catch (listErr) {}
  ScriptApp.newTrigger(handler).timeBased().everyMinutes(5).create();
  return { ok: true, status: 'OK', handler: handler, everyMinutes: 5 };
}

/** session.status / session.heartbeat: elapsed and remaining seconds from Started_At and server time. */
function talkyGatewaySessionStatus_(main, payload) {
  var sessionId = talkyGatewayText_(payload && payload.sessionId);
  if (!sessionId) throw talkyGatewayError_('SESSION_REQUIRED', 'Session_ID wajib dikirim.');
  var row = talkyGatewayFindSessionRow_(main, sessionId);
  if (!row) throw talkyGatewayError_('SESSION_NOT_FOUND', 'Sesi tidak ditemukan.');
  var session = talkyGatewayFindSession_(main, sessionId);
  if (!session) throw talkyGatewayError_('SESSION_NOT_FOUND', 'Sesi tidak ditemukan.');
  var nowMs = talkyGatewayNowMs_();
  var startMs = talkyGatewayStartedAtMs_(row.Started_At);
  var elapsed = startMs === null ? 0 : Math.max(0, Math.floor((nowMs - startMs) / 1000));
  var active = talkyGatewayText_(session.Session_Status).toUpperCase() === 'ACTIVE';
  var warnAt = TALKY_GATEWAY_SESSION_WARN_SECONDS;
  var autoCloseAt = TALKY_GATEWAY_SESSION_AUTO_CLOSE_SECONDS;
  return {
    ok: true,
    status: 'OK',
    session: session,
    elapsedSeconds: elapsed,
    remainingSeconds: active ? Math.max(0, warnAt - elapsed) : 0,
    autoCloseRemainingSeconds: active ? Math.max(0, autoCloseAt - elapsed) : 0,
    warnAt: warnAt,
    autoCloseAt: autoCloseAt,
    warned: elapsed >= warnAt,
    serverTime: talkyGatewayIsoFromMs_(nowMs)
  };
}

function talkyGatewayFindActiveSessionForClass_(main, classId) {
  var found = null;
  talkyTutorBackendReadTable_(main.getSheetByName('Sessions'), 1).rows.forEach(function (s) {
    if (String(s.Class_ID || '').trim() === classId && String(s.Session_Status || '').trim().toUpperCase() === 'ACTIVE') {
      found = talkyGatewayFindSession_(main, String(s.Session_ID || '').trim());
    }
  });
  return found;
}

/** Inserts a PENDING request row exactly like the AppSheet flow does. */
function talkyGatewayEnqueueRequest_(main, actor, fields) {
  var sheet = main.getSheetByName('Tutor_Action_Requests');
  if (!sheet) throw talkyGatewayError_('REQUEST_QUEUE_MISSING', 'Sheet Tutor_Action_Requests tidak ditemukan.');
  var table = talkyTutorBackendReadTable_(sheet, 1);
  var now = new Date();
  var record = {
    Request_ID: fields.Request_ID,
    Action_Type: fields.Action_Type,
    Actor_Email: String(actor.Login_Email || '').trim().toLowerCase(),
    Class_ID: fields.Class_ID || '',
    Session_ID: fields.Session_ID || '',
    Request_Status: 'PENDING',
    Client_Created_At: now,
    Created_At: now,
    Updated_At: now,
    // Extra payload for attendance and reward actions. Columns that do not exist
    // in Tutor_Action_Requests are ignored by talkyGatewayAppendByHeader_.
    Member_ID: fields.Member_ID || '',
    QR_Token: fields.QR_Token || '',
    Activity_Code: fields.Activity_Code || '',
    Custom_XP: fields.Custom_XP === undefined || fields.Custom_XP === null ? '' : fields.Custom_XP,
    Custom_Points: fields.Custom_Points === undefined || fields.Custom_Points === null ? '' : fields.Custom_Points,
    Reason: fields.Reason || ''
  };
  talkyGatewayAppendByHeader_(sheet, table.headers, record);
}

function talkyGatewayFindSession_(main, sessionId) {
  if (!sessionId) return null;
  var sessions = talkyTutorBackendReadTable_(main.getSheetByName('Sessions'), 1).rows;
  var row = null;
  sessions.forEach(function (s) { if (String(s.Session_ID || '').trim() === sessionId) row = s; });
  if (!row) return null;
  var classRow = null;
  talkyTutorBackendReadTable_(main.getSheetByName('Classes'), 1).rows.forEach(function (c) {
    if (String(c.Class_ID || '').trim() === String(row.Class_ID || '').trim()) classRow = c;
  });
  var tutorRow = null;
  talkyTutorBackendReadTable_(main.getSheetByName('Tutor_Profiles'), 1).rows.forEach(function (p) {
    if (String(p.Tutor_ID || '').trim() === String(row.Tutor_ID || '').trim()) tutorRow = p;
  });
  return talkyGatewaySessionOut_(row, classRow ? String(classRow.Class_Name || '') : '', tutorRow ? String(tutorRow.Tutor_Name || '') : '');
}

/* ====================== MEMBERS / ATTENDANCE / REWARDS ==================== */

/**
 * Column names follow the real staging headers. Tutor_Reward_Rules is keyed by
 * Activity_Code + Track_ID (blank Track_ID = global). Members is keyed by QR_Token.
 */
var TALKY_GATEWAY_COLS = {
  MEMBER_TOKEN: ['QR_Token'],
  MEMBER_ID: ['Member_ID'],
  MEMBER_NAME: ['Member_Name', 'Full_Name'],
  MEMBER_CLASS: ['Class_ID'],
  ATT_STATUS: ['Attendance_Status'],
  ATT_XP: ['XP_Awarded'],
  ATT_POINTS: ['Points_Awarded'],
  ATT_TIME: ['Checkin_Timestamp'],
  ATT_REASON: ['Reason'],
  ATT_ACTOR: ['Recorded_By'],
  TX_XP: ['XP_Delta'],
  TX_POINTS: ['Points_Delta'],
  RULE_ID: ['Rule_ID'],
  RULE_CODE: ['Activity_Code'],
  RULE_NAME: ['Activity_Label'],
  RULE_TYPE: ['Value_Mode'],
  RULE_TRACK: ['Track_ID'],
  RULE_XP: ['XP_Value'],
  RULE_POINTS: ['Points_Value']
};

/** First non-empty value among the given column names. */
function talkyGatewayPick_(row, keys) {
  if (!row) return '';
  for (var i = 0; i < keys.length; i++) {
    var value = row[keys[i]];
    if (value !== undefined && value !== null && String(value).trim() !== '') return value;
  }
  return '';
}

function talkyGatewayText_(value) {
  return String(value === undefined || value === null ? '' : value).trim();
}

function talkyGatewayInt_(value) {
  var n = Number(value);
  return isNaN(n) ? 0 : Math.round(n);
}

/** Reads all rows of a sheet or fails with a clear setup error. */
function talkyGatewayRequireRows_(main, sheetName) {
  var sheet = main.getSheetByName(sheetName);
  if (!sheet) {
    throw talkyGatewayError_('SHEET_MISSING', "Sheet '" + sheetName + "' belum tersedia di staging. Periksa GATEWAY_SETUP.md.");
  }
  return talkyTutorBackendReadTable_(sheet, 1).rows;
}

function talkyGatewayFindRow_(rows, keys, wanted) {
  var target = talkyGatewayText_(wanted).toUpperCase();
  if (!target) return null;
  var found = null;
  rows.forEach(function (row) {
    if (talkyGatewayText_(talkyGatewayPick_(row, keys)).toUpperCase() === target) found = row;
  });
  return found;
}

function talkyGatewayFindSessionRow_(main, sessionId) {
  return talkyGatewayFindRow_(talkyGatewayRequireRows_(main, 'Sessions'), ['Session_ID'], sessionId);
}

function talkyGatewayFindMemberRow_(main, memberId) {
  return talkyGatewayFindRow_(talkyGatewayRequireRows_(main, 'Members'), TALKY_GATEWAY_COLS.MEMBER_ID, memberId);
}

function talkyGatewayMemberName_(main, memberId) {
  var row = talkyGatewayFindMemberRow_(main, memberId);
  return row ? talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.MEMBER_NAME)) : '';
}

function talkyGatewayMemberOut_(row) {
  var activeRaw = row.Active;
  return {
    Member_ID: talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.MEMBER_ID)),
    Member_Name: talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.MEMBER_NAME)),
    Class_ID: talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.MEMBER_CLASS)),
    Active: activeRaw === undefined || activeRaw === null || String(activeRaw).trim() === '' ? true : talkyTutorBackendIsTrue_(activeRaw)
  };
}

function talkyGatewayAttendanceOut_(row, memberName) {
  return {
    Attendance_ID: talkyGatewayText_(talkyGatewayPick_(row, ['Attendance_ID', 'ID'])),
    Session_ID: talkyGatewayText_(row.Session_ID),
    Class_ID: talkyGatewayText_(row.Class_ID),
    Member_ID: talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.MEMBER_ID)),
    Member_Name: talkyGatewayText_(row.Member_Name) || memberName || '',
    Attendance_Status: talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.ATT_STATUS)).toUpperCase(),
    XP_Awarded: talkyGatewayInt_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.ATT_XP)),
    Points_Awarded: talkyGatewayInt_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.ATT_POINTS)),
    Scanned_At: talkyGatewayIso_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.ATT_TIME)),
    Reason: talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.ATT_REASON)),
    Recorded_By: talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.ATT_ACTOR)).toLowerCase()
  };
}

// Test fixtures never reach the app or the sheet. A code that starts with TST- or contains TEST is dropped.
// Keep this rule the same as Validators.isTestCode in the app.
function talkyGatewayIsTestCode_(code) {
  var c = talkyGatewayText_(code).toUpperCase();
  return c.indexOf('TST-') === 0 || c.indexOf('TEST') !== -1;
}

function talkyGatewayRequireNotTest_(memberId) {
  if (talkyGatewayIsTestCode_(memberId)) {
    throw talkyGatewayError_('TEST_MEMBER_BLOCKED', 'Data uji (TST- atau TEST) tidak boleh dipakai.');
  }
}

/* ============================ TAMBAH MURID ================================ */

/**
 * Members who can join this class now. Eligibility uses the backend core rules:
 * talkyTutorBackendAssertMemberProgramEligible_ and talkyTutorBackendGetActiveEnrollmentsForProgram_.
 * Members in another class of the same program are counted as a hint (use Transfer).
 */
function talkyGatewayListAvailableMembers_(main, payload) {
  var classId = talkyGatewayText_(payload.classId);
  if (!classId) throw talkyGatewayError_('CLASS_REQUIRED', 'Class_ID wajib dikirim.');
  var klass = talkyTutorBackendGetActiveClass_(main, classId);
  var context = talkyTutorBackendResolveClassContext_(main, klass);
  var placements = talkyGatewayLatestPlacements_(main);
  var transferHintCount = 0;
  var members = [];
  talkyGatewayRequireRows_(main, 'Members').forEach(function (row) {
    var memberId = talkyGatewayText_(row.Member_ID);
    if (!memberId || talkyGatewayIsTestCode_(memberId)) return;
    if (talkyGatewayText_(row.Member_Status).toUpperCase() !== 'ACTIVE') return;
    var active;
    try {
      talkyTutorBackendAssertMemberProgramEligible_(main, row, context.program);
      active = talkyTutorBackendGetActiveEnrollmentsForProgram_(main, memberId, context.program.Program_ID);
    } catch (eligibilityErr) {
      return; // Not eligible under the backend rules.
    }
    var inOtherClass = active.some(function (e) { return talkyGatewayText_(e.Class_ID) !== classId; });
    if (inOtherClass) {
      transferHintCount++;
      return;
    }
    if (active.length > 0) return; // Already in this class.
    var placement = placements[memberId];
    members.push({
      Member_ID: memberId,
      Full_Name: talkyGatewayText_(row.Full_Name),
      Member_Status: 'ACTIVE',
      Current_Level: talkyGatewayText_(talkyGatewayPick_(row, ['Current_Level'])) || '-',
      Placement_Score: placement ? placement.score : '-',
      Placement_Level: placement ? placement.level : '-'
    });
  });
  members.sort(function (a, b) { return a.Member_ID < b.Member_ID ? -1 : a.Member_ID > b.Member_ID ? 1 : 0; });
  return { ok: true, status: 'OK', classId: classId, members: members, transferHintCount: transferHintCount };
}

/** Latest Placement_Results row per Member_ID. Missing sheet or row means no placement. */
function talkyGatewayLatestPlacements_(main) {
  var sheet = main.getSheetByName('Placement_Results');
  var latest = {};
  if (!sheet) return latest;
  talkyTutorBackendReadTable_(sheet, 1).rows.forEach(function (row) {
    var memberId = talkyGatewayText_(row.Member_ID);
    if (!memberId) return;
    var time = new Date(row.Test_Date).getTime();
    time = isNaN(time) ? 0 : time;
    if (latest[memberId] && latest[memberId].time > time) return;
    var raw = talkyGatewayText_(row.Raw_Score);
    var max = talkyGatewayText_(row.Score_Max);
    latest[memberId] = {
      time: time,
      score: raw && max ? raw + '/' + max : '-',
      level: talkyGatewayText_(row.Assigned_Level) || talkyGatewayText_(row.Recommended_Level) || '-'
    };
  });
  return latest;
}

/**
 * Enrolls each member one by one. One failure does not stop the others and does not undo successes.
 */
function talkyGatewayEnrollMembers_(main, actor, payload) {
  var classId = talkyGatewayText_(payload.classId);
  if (!classId) throw talkyGatewayError_('CLASS_REQUIRED', 'Class_ID wajib dikirim.');
  var ids = [];
  (Array.isArray(payload.memberIds) ? payload.memberIds : []).forEach(function (value) {
    var id = talkyGatewayText_(value);
    if (id && ids.indexOf(id) === -1) ids.push(id);
  });
  if (!ids.length) throw talkyGatewayError_('MEMBER_IDS_REQUIRED', 'Pilih minimal satu anggota.');
  if (ids.length > 50) throw talkyGatewayError_('MEMBER_LIMIT_EXCEEDED', 'Maksimal 50 anggota per permintaan.');
  talkyTutorBackendGetActiveClass_(main, classId); // Fails early when the class is missing or not active.
  var results = ids.map(function (memberId) {
    return talkyGatewayEnrollOne_(main, actor, classId, memberId);
  });
  var enrolled = results.filter(function (r) { return r.ok; }).length;
  return { ok: true, status: 'OK', classId: classId, enrolled: enrolled, failed: results.length - enrolled, results: results };
}

function talkyGatewayEnrollOne_(main, actor, classId, memberId) {
  try {
    talkyGatewayRequireNotTest_(memberId);
    var requestId = talkyGatewayNewRequestId_('ENR');
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(20000)) throw talkyGatewayError_('PROCESSING_BUSY', 'Server sedang sibuk. Coba lagi.');
    try {
      talkyGatewayEnqueueRequest_(main, actor, {
        Request_ID: requestId,
        Action_Type: 'ENROLL_MEMBER',
        Class_ID: classId,
        Member_ID: memberId
      });
    } finally {
      lock.releaseLock();
    }
    var result = talkyTutorBackendProcessRequest_(requestId) || {};
    var ok = result.ok === true;
    return {
      memberId: memberId,
      ok: ok,
      code: String(result.resultCode || result.status || (ok ? 'MEMBER_ENROLLED' : 'ENROLL_FAILED')),
      message: String(result.message || (ok ? 'Anggota berhasil didaftarkan.' : 'Pendaftaran gagal.'))
    };
  } catch (err) {
    return {
      memberId: memberId,
      ok: false,
      code: String(err.talkyGatewayCode || err.code || 'ENROLL_FAILED'),
      message: String(err.message || 'Pendaftaran gagal.')
    };
  }
}

function talkyGatewayAttendanceList_(main, payload) {
  var sessionId = talkyGatewayText_(payload.sessionId);
  if (!sessionId) throw talkyGatewayError_('SESSION_REQUIRED', 'Session_ID wajib dikirim.');
  var members = {};
  talkyGatewayRequireRows_(main, 'Members').forEach(function (m) {
    var id = talkyGatewayText_(talkyGatewayPick_(m, TALKY_GATEWAY_COLS.MEMBER_ID));
    if (id) members[id] = talkyGatewayText_(talkyGatewayPick_(m, TALKY_GATEWAY_COLS.MEMBER_NAME));
  });
  var rows = talkyGatewayRequireRows_(main, 'Attendance')
    .filter(function (row) { return talkyGatewayText_(row.Session_ID) === sessionId; })
    .filter(function (row) { return !talkyGatewayIsTestCode_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.MEMBER_ID)); })
    .map(function (row) {
      var out = talkyGatewayAttendanceOut_(row, members[talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.MEMBER_ID))] || '');
      out.__time = talkyGatewayTimeValue_({ Started_At: out.Scanned_At });
      return out;
    })
    .sort(function (a, b) { return a.__time - b.__time; });
  var onTime = 0, late = 0, excused = 0, xpTotal = 0, pointsTotal = 0;
  rows.forEach(function (r) {
    if (r.Attendance_Status === 'ON_TIME') onTime++;
    else if (r.Attendance_Status === 'LATE') late++;
    else if (r.Attendance_Status === 'EXCUSED') excused++;
    xpTotal += r.XP_Awarded;
    pointsTotal += r.Points_Awarded;
    delete r.__time;
  });
  return { ok: true, status: 'OK', records: rows, onTime: onTime, late: late, excused: excused, xpTotal: xpTotal, pointsTotal: pointsTotal };
}

function talkyGatewayFindAttendanceRow_(main, sessionId, memberId, requestId) {
  var rows = talkyGatewayRequireRows_(main, 'Attendance');
  if (requestId) {
    var byRequest = talkyGatewayFindRow_(rows, ['Request_ID'], requestId);
    if (byRequest) return byRequest;
  }
  var sid = talkyGatewayText_(sessionId).toUpperCase();
  var mid = talkyGatewayText_(memberId).toUpperCase();
  var found = null;
  rows.forEach(function (row) {
    if (talkyGatewayText_(row.Session_ID).toUpperCase() === sid &&
        talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.MEMBER_ID)).toUpperCase() === mid) {
      found = row;
    }
  });
  return found;
}

function talkyGatewayFindRequestRow_(main, requestId) {
  var sheet = main.getSheetByName('Tutor_Action_Requests');
  if (!sheet) return null;
  return talkyGatewayFindRow_(talkyTutorBackendReadTable_(sheet, 1).rows, ['Request_ID'], requestId);
}

function talkyGatewayRequireActiveSession_(main, sessionId) {
  var row = talkyGatewayFindSessionRow_(main, sessionId);
  if (!row) throw talkyGatewayError_('SESSION_NOT_FOUND', 'Sesi tidak ditemukan.');
  var status = talkyGatewayText_(row.Session_Status).toUpperCase();
  if (status !== 'ACTIVE') throw talkyGatewayError_('SESSION_NOT_ACTIVE', 'Hanya sesi aktif yang dapat mencatat kehadiran atau reward.');
  return row;
}

function talkyGatewayClassTrackId_(main, classId) {
  var row = talkyGatewayFindRow_(talkyGatewayRequireRows_(main, 'Classes'), ['Class_ID'], classId);
  return row ? talkyGatewayText_(talkyGatewayPick_(row, ['Tutor_Track_ID', 'Track_ID'])) : '';
}

function talkyGatewayRequireMemberInClass_(main, memberId, classId) {
  talkyGatewayRequireNotTest_(memberId);
  var member = talkyGatewayFindMemberRow_(main, memberId);
  if (!member) throw talkyGatewayError_('MEMBER_NOT_FOUND', 'Anggota tidak ditemukan.');
  var out = talkyGatewayMemberOut_(member);
  if (out.Class_ID && out.Class_ID !== classId) {
    throw talkyGatewayError_('MEMBER_NOT_IN_CLASS', 'Anggota tidak terdaftar di kelas ini.');
  }
  return out;
}

function talkyGatewayDuplicateMessage_(statusRaw) {
  var status = talkyGatewayText_(statusRaw).toUpperCase();
  if (status === 'ON_TIME' || status === 'LATE') return 'Anggota ini sudah tercatat hadir (' + status + ') di sesi ini.';
  if (status === 'EXCUSED') return 'Anggota ini sudah tercatat izin di sesi ini.';
  return 'Anggota ini sudah tercatat hadir di sesi ini.';
}

function talkyGatewayAttendanceScan_(main, actor, payload) {
  var sessionId = talkyGatewayText_(payload.sessionId);
  if (!sessionId) throw talkyGatewayError_('SESSION_REQUIRED', 'Session_ID wajib dikirim.');
  var token = talkyGatewayText_(payload.memberToken);
  if (!token) throw talkyGatewayError_('MEMBER_TOKEN_REQUIRED', 'Token QR anggota wajib diisi.');
  var requestId = talkyGatewayRequestKey_(payload, 'SCAN');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw talkyGatewayError_('PROCESSING_BUSY', 'Server sedang sibuk. Coba lagi.');
  try {
    var existingRequest = talkyGatewayFindRequestRow_(main, requestId);
    if (existingRequest) {
      var replay = talkyGatewayAttendanceReplay_(main, existingRequest);
      if (replay) return { ok: true, status: 'OK', attendance: replay, replayed: true };
      throw talkyGatewayError_('DUPLICATE_REQUEST', 'Permintaan ini sudah pernah diproses.');
    }
    var sessionRow = talkyGatewayRequireActiveSession_(main, sessionId);
    var classId = talkyGatewayText_(sessionRow.Class_ID);
    var tokenCols = TALKY_GATEWAY_COLS.MEMBER_TOKEN;
    var memberRow = talkyGatewayFindRow_(talkyGatewayRequireRows_(main, 'Members'), tokenCols, token);
    if (!memberRow) throw talkyGatewayError_('MEMBER_TOKEN_NOT_FOUND', 'Token QR tidak dikenal sebagai anggota Talky.');
    var member = talkyGatewayMemberOut_(memberRow);
    talkyGatewayRequireNotTest_(member.Member_ID);
    if (!member.Active) throw talkyGatewayError_('MEMBER_TOKEN_NOT_FOUND', 'Token QR tidak dikenal sebagai anggota Talky.');
    if (member.Class_ID && member.Class_ID !== classId) {
      throw talkyGatewayError_('MEMBER_NOT_IN_CLASS', 'Anggota tidak terdaftar di kelas ini.');
    }
    var duplicate = talkyGatewayFindAttendanceRow_(main, sessionId, member.Member_ID, '');
    if (duplicate) {
      throw talkyGatewayError_('ATTENDANCE_DUPLICATE', talkyGatewayDuplicateMessage_(talkyGatewayPick_(duplicate, TALKY_GATEWAY_COLS.ATT_STATUS)));
    }
    talkyGatewayEnqueueRequest_(main, actor, {
      Request_ID: requestId,
      Action_Type: 'ATTENDANCE_SCAN',
      Class_ID: classId,
      Session_ID: sessionId,
      Member_ID: member.Member_ID,
      QR_Token: token
    });
  } finally {
    lock.releaseLock();
  }
  var result = talkyTutorBackendProcessRequest_(requestId);
  if (!result || !result.ok) {
    throw talkyGatewayError_(
      String((result && (result.resultCode || result.status)) || 'ATTENDANCE_FAILED'),
      String((result && result.message) || 'Kehadiran gagal dicatat.')
    );
  }
  var record = talkyGatewayReadAttendanceAfterProcess_(main, sessionId, talkyGatewayMemberIdFromRequest_(main, requestId), requestId, result);
  if (!record) throw talkyGatewayError_('ATTENDANCE_NOT_FOUND', 'Kehadiran diproses tetapi tidak dapat dibaca ulang dari sheet Attendance.');
  talkyGatewayAudit_(main, actor, 'ATTENDANCE_SCAN', '', 'COMPLETED', { sessionId: sessionId, attendanceId: record.Attendance_ID, status: record.Attendance_Status, xp: record.XP_Awarded, points: record.Points_Awarded, requestId: requestId });
  return { ok: true, status: 'OK', attendance: record };
}

function talkyGatewayAttendanceExcused_(main, actor, payload) {
  var sessionId = talkyGatewayText_(payload.sessionId);
  if (!sessionId) throw talkyGatewayError_('SESSION_REQUIRED', 'Session_ID wajib dikirim.');
  var memberId = talkyGatewayText_(payload.memberId);
  if (!memberId) throw talkyGatewayError_('MEMBER_REQUIRED', 'Member_ID wajib dikirim.');
  talkyGatewayRequireNotTest_(memberId);
  var reason = talkyGatewayText_(payload.reason);
  if (reason.length < 3) throw talkyGatewayError_('REASON_REQUIRED', 'Alasan izin wajib diisi (minimal 3 karakter).');
  var requestId = talkyGatewayRequestKey_(payload, 'EXC');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw talkyGatewayError_('PROCESSING_BUSY', 'Server sedang sibuk. Coba lagi.');
  try {
    var existingRequest = talkyGatewayFindRequestRow_(main, requestId);
    if (existingRequest) {
      var replay = talkyGatewayAttendanceReplay_(main, existingRequest);
      if (replay) return { ok: true, status: 'OK', attendance: replay, replayed: true };
      throw talkyGatewayError_('DUPLICATE_REQUEST', 'Permintaan ini sudah pernah diproses.');
    }
    var sessionRow = talkyGatewayRequireActiveSession_(main, sessionId);
    var classId = talkyGatewayText_(sessionRow.Class_ID);
    var member = talkyGatewayRequireMemberInClass_(main, memberId, classId);
    var duplicate = talkyGatewayFindAttendanceRow_(main, sessionId, member.Member_ID, '');
    if (duplicate) {
      throw talkyGatewayError_('ATTENDANCE_DUPLICATE', talkyGatewayDuplicateMessage_(talkyGatewayPick_(duplicate, TALKY_GATEWAY_COLS.ATT_STATUS)));
    }
    talkyGatewayEnqueueRequest_(main, actor, {
      Request_ID: requestId,
      Action_Type: 'ATTENDANCE_EXCUSED',
      Class_ID: classId,
      Session_ID: sessionId,
      Member_ID: member.Member_ID,
      Reason: reason
    });
  } finally {
    lock.releaseLock();
  }
  var result = talkyTutorBackendProcessRequest_(requestId);
  if (!result || !result.ok) {
    throw talkyGatewayError_(
      String((result && (result.resultCode || result.status)) || 'ATTENDANCE_FAILED'),
      String((result && result.message) || 'Kehadiran izin gagal dicatat.')
    );
  }
  var record = talkyGatewayReadAttendanceAfterProcess_(main, sessionId, memberId, requestId, result);
  if (!record) throw talkyGatewayError_('ATTENDANCE_NOT_FOUND', 'Kehadiran diproses tetapi tidak dapat dibaca ulang dari sheet Attendance.');
  talkyGatewayAudit_(main, actor, 'ATTENDANCE_EXCUSED', '', 'COMPLETED', { sessionId: sessionId, memberId: memberId, attendanceId: record.Attendance_ID, reason: reason, requestId: requestId });
  return { ok: true, status: 'OK', attendance: record };
}

function talkyGatewayMemberIdFromRequest_(main, requestId) {
  var row = talkyGatewayFindRequestRow_(main, requestId);
  return row ? talkyGatewayText_(row.Member_ID) : '';
}

function talkyGatewayAttendanceReplay_(main, requestRow) {
  var requestId = talkyGatewayText_(requestRow.Request_ID);
  var sessionId = talkyGatewayText_(requestRow.Session_ID);
  var memberId = talkyGatewayText_(requestRow.Member_ID);
  var row = talkyGatewayFindAttendanceRow_(main, sessionId, memberId, requestId);
  if (!row) return null;
  return talkyGatewayAttendanceOut_(row, talkyGatewayMemberName_(main, memberId));
}

function talkyGatewayReadAttendanceAfterProcess_(main, sessionId, memberId, requestId, result) {
  var recordId = talkyGatewayText_(result && (result.resultRecordId || result.attendanceId || result.recordId));
  if (recordId) {
    var byId = talkyGatewayFindRow_(talkyGatewayRequireRows_(main, 'Attendance'), ['Attendance_ID', 'ID'], recordId);
    if (byId) return talkyGatewayAttendanceOut_(byId, talkyGatewayMemberName_(main, talkyGatewayPick_(byId, TALKY_GATEWAY_COLS.MEMBER_ID)));
  }
  var row = talkyGatewayFindAttendanceRow_(main, sessionId, memberId, requestId);
  if (!row) return null;
  return talkyGatewayAttendanceOut_(row, talkyGatewayMemberName_(main, memberId));
}

/* ----------------------------- REWARD RULES ------------------------------ */

/**
 * The sheet has no group column. The group is derived from Activity_Code:
 * ATTENDANCE_* = ATTENDANCE, any code with DEMERIT = DEMERIT, otherwise MERIT.
 */
function talkyGatewayRuleGroupFromCode_(code) {
  var c = talkyGatewayText_(code).toUpperCase();
  if (c.indexOf('ATTENDANCE') === 0) return 'ATTENDANCE';
  if (c.indexOf('DEMERIT') !== -1) return 'DEMERIT';
  return 'MERIT';
}

/** Maps one Tutor_Reward_Rules row to the response shape the app parses. */
function talkyGatewayRewardRuleOut_(row) {
  var code = talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.RULE_CODE)).toUpperCase();
  var mode = talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.RULE_TYPE)).toUpperCase();
  var isFixed = mode === 'FIXED';
  return {
    Rule_ID: talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.RULE_ID)),
    Rule_Code: code,
    Rule_Name: talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.RULE_NAME)) || code,
    Rule_Group: talkyGatewayRuleGroupFromCode_(code),
    Rule_Type: isFixed ? 'FIXED' : 'CUSTOM',
    Value_Mode: mode,
    Track_ID: talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.RULE_TRACK)).toUpperCase(),
    XP_Delta: isFixed ? talkyGatewayInt_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.RULE_XP)) : 0,
    Points_Delta: isFixed ? talkyGatewayInt_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.RULE_POINTS)) : 0,
    Tutor_Editable: talkyTutorBackendIsTrue_(row.Tutor_Editable),
    Requires_Reason: talkyTutorBackendIsTrue_(row.Requires_Reason),
    Active: talkyTutorBackendIsTrue_(row.Active),
    Sort_Order: talkyGatewayInt_(row.Sort_Order)
  };
}

function talkyGatewayRuleGroupOrder_(group) {
  var g = talkyGatewayText_(group).toUpperCase();
  if (g === 'ATTENDANCE') return 1;
  if (g === 'MERIT') return 2;
  if (g === 'DEMERIT') return 3;
  return 4;
}

/** Active rules that apply to one track. Blank Track_ID is global. */
function talkyGatewayActiveRulesForTrack_(main, trackId) {
  var track = talkyGatewayText_(trackId).toUpperCase();
  return talkyGatewayRequireRows_(main, 'Tutor_Reward_Rules')
    .map(talkyGatewayRewardRuleOut_)
    .filter(function (rule) {
      if (!rule.Active || !rule.Rule_Code) return false;
      return rule.Track_ID === '' || (track !== '' && rule.Track_ID === track);
    })
    .sort(function (a, b) {
      var ga = talkyGatewayRuleGroupOrder_(a.Rule_Group);
      var gb = talkyGatewayRuleGroupOrder_(b.Rule_Group);
      if (ga !== gb) return ga - gb;
      if (a.Sort_Order !== b.Sort_Order) return a.Sort_Order - b.Sort_Order;
      return a.Rule_Code < b.Rule_Code ? -1 : a.Rule_Code > b.Rule_Code ? 1 : 0;
    });
}

/**
 * Backend rule lookup for one activity on one track. Track-specific row wins over the global row.
 * Two or more matches at the same level return REWARD_RULE_NOT_UNIQUE (no guessing).
 */
function talkyGatewayFindRewardRule_(main, trackId, activityCode) {
  var code = talkyGatewayText_(activityCode).toUpperCase();
  var matches = talkyGatewayActiveRulesForTrack_(main, trackId).filter(function (r) {
    return r.Rule_Code === code;
  });
  var trackRows = matches.filter(function (r) { return r.Track_ID !== ''; });
  var pool = trackRows.length ? trackRows : matches;
  if (pool.length > 1) {
    throw talkyGatewayError_('REWARD_RULE_NOT_UNIQUE', 'Aturan reward untuk ' + code + ' lebih dari satu. Periksa Tutor_Reward_Rules.');
  }
  return pool.length ? pool[0] : null;
}

function talkyGatewayRewardRules_(main, payload) {
  var trackId = talkyGatewayText_(payload.trackId);
  if (!trackId) throw talkyGatewayError_('TRACK_REQUIRED', 'Track_ID wajib dikirim.');
  return talkyGatewayActiveRulesForTrack_(main, trackId);
}

function talkyGatewayRuleIsDemerit_(rule) {
  return talkyGatewayText_(rule.Rule_Group).toUpperCase() === 'DEMERIT' || talkyGatewayText_(rule.Rule_Code).toUpperCase().indexOf('DEMERIT') !== -1;
}

/** Whole number from an optional JSON value. Returns null for blank or non-whole input. */
function talkyGatewayWholeOrNull_(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number') return isFinite(value) && Math.floor(value) === value ? value : null;
  var text = String(value).trim();
  if (!/^-?\d+$/.test(text)) return null;
  return parseInt(text, 10);
}

/** Mirrors RewardValidators.validateAward in the app. The gateway is the final check. */
function talkyGatewayValidateAward_(rule, customXp, customPoints, reason) {
  var text = talkyGatewayText_(reason);
  if (rule.Rule_Type === 'FIXED') {
    if (customXp !== null || customPoints !== null) {
      throw talkyGatewayError_('RULE_FIXED_NO_CUSTOM', 'Aturan tetap tidak menerima XP atau poin kustom.');
    }
  } else {
    if (customXp === null || customPoints === null) {
      throw talkyGatewayError_('CUSTOM_VALUE_REQUIRED', 'XP dan poin kustom wajib diisi.');
    }
    if (talkyGatewayRuleIsDemerit_(rule)) {
      if (customXp >= 0 || customPoints >= 0) throw talkyGatewayError_('CUSTOM_VALUE_SIGN', 'Nilai demerit harus bilangan bulat negatif.');
    } else if (customXp <= 0 || customPoints <= 0) {
      throw talkyGatewayError_('CUSTOM_VALUE_SIGN', 'Nilai merit harus bilangan bulat positif.');
    }
  }
  if (rule.Requires_Reason && text.length < 3) {
    throw talkyGatewayError_('REASON_REQUIRED', 'Alasan wajib diisi (minimal 3 karakter).');
  }
}

function talkyGatewayRewardAward_(main, actor, payload) {
  var sessionId = talkyGatewayText_(payload.sessionId);
  if (!sessionId) throw talkyGatewayError_('SESSION_REQUIRED', 'Session_ID wajib dikirim.');
  var memberId = talkyGatewayText_(payload.memberId);
  if (!memberId) throw talkyGatewayError_('MEMBER_REQUIRED', 'Member_ID wajib dikirim.');
  talkyGatewayRequireNotTest_(memberId);
  var ruleCode = talkyGatewayText_(payload.ruleCode).toUpperCase();
  if (!ruleCode) throw talkyGatewayError_('RULE_REQUIRED', 'Rule_Code wajib dikirim.');
  // Absensi rules are awarded automatically by attendance.scan/attendance.excused (bug AWD-9FB4).
  if (ruleCode.indexOf('ATTENDANCE_') === 0) {
    throw talkyGatewayError_('ATTENDANCE_RULE_AUTOMATIC', 'Aturan absensi diberikan otomatis saat scan kehadiran.');
  }
  var customXp = talkyGatewayWholeOrNull_(payload.customXp);
  var customPoints = talkyGatewayWholeOrNull_(payload.customPoints);
  if ((payload.customXp !== undefined && payload.customXp !== null && String(payload.customXp).trim() !== '' && customXp === null) ||
      (payload.customPoints !== undefined && payload.customPoints !== null && String(payload.customPoints).trim() !== '' && customPoints === null)) {
    throw talkyGatewayError_('CUSTOM_VALUE_NOT_WHOLE', 'XP dan poin harus bilangan bulat.');
  }
  var reason = talkyGatewayText_(payload.reason);
  var requestId = talkyGatewayRequestKey_(payload, 'AWD');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw talkyGatewayError_('PROCESSING_BUSY', 'Server sedang sibuk. Coba lagi.');
  try {
    var existingRequest = talkyGatewayFindRequestRow_(main, requestId);
    if (existingRequest) {
      var replay = talkyGatewayRewardReplay_(main, existingRequest);
      if (replay) return { ok: true, status: 'OK', award: replay, replayed: true };
      throw talkyGatewayError_('DUPLICATE_REQUEST', 'Permintaan ini sudah pernah diproses.');
    }
    var sessionRow = talkyGatewayRequireActiveSession_(main, sessionId);
    if (talkyGatewayText_(sessionRow.Session_Status).toUpperCase() !== 'ACTIVE') {
      throw talkyGatewayError_('SESSION_NOT_ACTIVE', 'Reward hanya dapat diberikan pada sesi aktif.');
    }
    var classId = talkyGatewayText_(sessionRow.Class_ID);
    var member = talkyGatewayRequireMemberInClass_(main, memberId, classId);
    var attendanceRow = talkyGatewayFindAttendanceRow_(main, sessionId, member.Member_ID, '');
    if (!attendanceRow) throw talkyGatewayError_('MEMBER_NOT_ATTENDED', 'Anggota belum tercatat hadir di sesi ini.');
    var attStatus = talkyGatewayText_(talkyGatewayPick_(attendanceRow, TALKY_GATEWAY_COLS.ATT_STATUS)).toUpperCase();
    if (attStatus === 'EXCUSED') throw talkyGatewayError_('MEMBER_NOT_ATTENDED', 'Anggota berstatus izin. Reward hanya untuk anggota yang hadir.');
    if (attStatus !== 'ON_TIME' && attStatus !== 'LATE') throw talkyGatewayError_('MEMBER_NOT_ATTENDED', 'Anggota belum tercatat hadir di sesi ini.');

    var trackId = talkyGatewayClassTrackId_(main, classId);
    var rule = talkyGatewayFindRewardRule_(main, trackId, ruleCode);
    if (!rule) throw talkyGatewayError_('RULE_NOT_FOUND', 'Aturan reward tidak ditemukan atau tidak aktif untuk track kelas ini.');
    talkyGatewayValidateAward_(rule, customXp, customPoints, reason);

    talkyGatewayEnqueueRequest_(main, actor, {
      Request_ID: requestId,
      Action_Type: 'AWARD_REWARD',
      Class_ID: classId,
      Session_ID: sessionId,
      Member_ID: member.Member_ID,
      Activity_Code: rule.Rule_Code,
      Custom_XP: rule.Rule_Type === 'FIXED' ? '' : customXp,
      Custom_Points: rule.Rule_Type === 'FIXED' ? '' : customPoints,
      Reason: reason
    });
  } finally {
    lock.releaseLock();
  }
  var result = talkyTutorBackendProcessRequest_(requestId);
  if (!result || !result.ok) {
    throw talkyGatewayError_(
      String((result && (result.resultCode || result.status)) || 'REWARD_FAILED'),
      String((result && result.message) || 'Reward gagal diberikan.')
    );
  }
  var award = talkyGatewayRewardResultFromRequest_(main, requestId, result);
  if (!award) throw talkyGatewayError_('REWARD_NOT_FOUND', 'Reward diproses tetapi hasilnya tidak dapat dibaca ulang.');
  talkyGatewayAudit_(main, actor, 'AWARD_REWARD', '', 'COMPLETED', { sessionId: sessionId, memberId: memberId, ruleCode: award.Rule_Code, xpDelta: award.XP_Delta, pointsDelta: award.Points_Delta, requestId: requestId });
  return { ok: true, status: 'OK', award: award };
}

function talkyGatewayRewardReplay_(main, requestRow) {
  return talkyGatewayRewardResultFromRequest_(main, talkyGatewayText_(requestRow.Request_ID), null);
}

/**
 * Builds the award result. Values from an XP_Transactions row for this Request_ID win when present,
 * because the backend is the source of truth. Otherwise the stored request payload is used.
 */
function talkyGatewayRewardResultFromRequest_(main, requestId, result) {
  var requestRow = talkyGatewayFindRequestRow_(main, requestId);
  if (!requestRow && !result) return null;
  var memberId = talkyGatewayText_(requestRow && requestRow.Member_ID);
  var ruleCode = talkyGatewayText_(requestRow && requestRow.Activity_Code);
  var txRows = [];
  var txSheet = main.getSheetByName('XP_Transactions');
  if (txSheet) txRows = talkyTutorBackendReadTable_(txSheet, 1).rows;
  var txRow = talkyGatewayFindRow_(txRows, ['Request_ID'], requestId);
  if (!txRow) return null;
  var sessionId = talkyGatewayText_(requestRow && requestRow.Session_ID);
  var sessionRow = talkyGatewayFindRow_(talkyGatewayRequireRows_(main, 'Sessions'), ['Session_ID'], sessionId);
  var classTrack = sessionRow ? talkyGatewayClassTrackId_(main, talkyGatewayText_(sessionRow.Class_ID)) : '';
  var rule = talkyGatewayFindRewardRule_(main, classTrack, ruleCode);
  var memberRow = talkyGatewayFindMemberRow_(main, memberId);
  return {
    Rule_Code: ruleCode,
    Rule_Name: rule ? rule.Rule_Name : ruleCode,
    Member_ID: memberId,
    Member_Name: memberRow ? talkyGatewayText_(talkyGatewayPick_(memberRow, TALKY_GATEWAY_COLS.MEMBER_NAME)) : '',
    XP_Delta: talkyGatewayInt_(talkyGatewayPick_(txRow, TALKY_GATEWAY_COLS.TX_XP)),
    Points_Delta: talkyGatewayInt_(talkyGatewayPick_(txRow, TALKY_GATEWAY_COLS.TX_POINTS))
  };
}

/* ============================== OUTPUT ==================================== */

function talkyGatewayTutorOut_(row) {
  return {
    Tutor_ID: String(row.Tutor_ID || ''),
    Login_Email: String(row.Login_Email || '').trim().toLowerCase(),
    Tutor_Name: String(row.Tutor_Name || ''),
    Access_Role: String(row.Access_Role || '').trim().toUpperCase(),
    Active: talkyTutorBackendIsTrue_(row.Active),
    Notes: String(row.Notes || '')
  };
}

function talkyGatewaySessionOut_(row, className, tutorName) {
  return {
    Session_ID: String(row.Session_ID || ''),
    Class_ID: String(row.Class_ID || ''),
    Class_Name: className || '',
    Session_Date: talkyGatewayDateOnly_(row.Session_Date),
    Session_Status: String(row.Session_Status || '').trim().toUpperCase(),
    Tutor_ID: String(row.Tutor_ID || ''),
    Tutor_Name: tutorName || '',
    Tutor_Email: String(row.Tutor_Email || '').trim().toLowerCase(),
    Program_Snapshot: String(row.Program_Snapshot || ''),
    Level_Snapshot: String(row.Level_Snapshot || ''),
    Started_At: talkyGatewayIso_(row.Started_At),
    Ended_At: talkyGatewayIso_(row.Ended_At),
    Closed_By: talkyGatewayText_(row.Closed_By),
    Attendance_Count: Number(row.Attendance_Count) || 0,
    On_Time_Count: Number(row.On_Time_Count) || 0,
    Late_Count: Number(row.Late_Count) || 0,
    Merit_XP_Total: Number(row.Merit_XP_Total) || 0,
    Demerit_XP_Total: Number(row.Demerit_XP_Total) || 0,
    Points_Net_Total: Number(row.Points_Net_Total) || 0,
    Session_Notes: String(row.Session_Notes || '')
  };
}

/* ============================== SHEET HELPERS ============================= */

/** Appends one row using the sheet header order. Unknown columns are left blank. */
function talkyGatewayAppendByHeader_(sheet, headers, record) {
  if (!headers || !headers.length) throw talkyGatewayError_('HEADER_MISSING', 'Header sheet tidak ditemukan: ' + sheet.getName());
  var values = headers.map(function (header) { return header && record[header] !== undefined ? record[header] : ''; });
  var targetRow = Math.max(sheet.getLastRow(), 1) + 1;
  sheet.getRange(targetRow, 1, 1, headers.length).setValues([values]);
}

/** Updates only the given fields on one row, keeping other columns as they are. */
function talkyGatewayUpdateByHeader_(sheet, headers, rowNumber, updates) {
  if (!headers || !headers.length) throw talkyGatewayError_('HEADER_MISSING', 'Header sheet tidak ditemukan: ' + sheet.getName());
  var range = sheet.getRange(rowNumber, 1, 1, headers.length);
  var values = range.getValues()[0];
  headers.forEach(function (header, index) {
    if (header && updates[header] !== undefined) values[index] = updates[header];
  });
  range.setValues([values]);
}

/** Best-effort audit row in Tutor_Action_Log. Never hides the business result. */
function talkyGatewayAudit_(main, actor, eventType, tutorId, result, details) {
  try {
    var sheet = main.getSheetByName('Tutor_Action_Log');
    if (!sheet) return;
    var table = talkyTutorBackendReadTable_(sheet, 1);
    talkyGatewayAppendByHeader_(sheet, table.headers, {
      Audit_ID: 'AUD-' + Utilities.getUuid().replace(/-/g, '').toUpperCase(),
      Event_Type: eventType,
      Event_At: new Date(),
      Actor_Email: String(actor.Login_Email || '').trim().toLowerCase(),
      Tutor_ID: tutorId || '',
      Session_ID: '',
      Member_ID: '',
      Transaction_ID: '',
      Request_ID: '',
      Result: result,
      Details_JSON: JSON.stringify(details || {})
    });
  } catch (logErr) {
    Logger.log('TALKY_GATEWAY_AUDIT_FAILED ' + eventType + ': ' + String(logErr && logErr.message ? logErr.message : logErr));
  }
}

/* =============================== UTILITIES ================================ */

function talkyGatewayError_(code, message) {
  var err = new Error(message);
  err.talkyGatewayCode = code;
  return err;
}

function talkyGatewayJson_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

function talkyGatewayNewRequestId_(prefix) {
  return prefix + '-' + Utilities.getUuid().replace(/-/g, '').toUpperCase();
}

function talkyGatewayDateOnly_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, TALKY_GATEWAY.TIMEZONE, 'yyyy-MM-dd');
  }
  return String(value === null || value === undefined ? '' : value).trim();
}

function talkyGatewayIso_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, TALKY_GATEWAY.TIMEZONE, "yyyy-MM-dd'T'HH:mm:ss") + '+07:00';
  }
  return String(value === null || value === undefined ? '' : value).trim();
}

function talkyGatewayTimeValue_(session) {
  var raw = session.Started_At || session.Session_Date || '';
  var parsed = new Date(raw);
  return isNaN(parsed.getTime()) ? 0 : parsed.getTime();
}

function gatewayAuthorizeScopeCheck_v1() {
  Logger.log('AUTHURL ' + ScriptApp.getAuthorizationInfo(ScriptApp.AuthMode.FULL).getAuthorizationUrl());
  var r = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=x', { muteHttpExceptions: true });
  Logger.log('SCOPE_CHECK ' + r.getResponseCode());
}


function gatewayAuthUrlDump() {
  Logger.log('AUTHURL ' + ScriptApp.getAuthorizationInfo(ScriptApp.AuthMode.FULL).getAuthorizationUrl());
}


/** BUFFY FIX: class roster is stored in Class_Enrollments. Members has no Class_ID column. */
function talkyGatewayListMembers_(main, payload) {
  var classId = talkyGatewayText_(payload.classId);
    if (!classId) throw talkyGatewayError_('CLASS_REQUIRED', 'Class_ID wajib dikirim.');
      var members = talkyGatewayRequireRows_(main, 'Members');
        var byId = {};
          members.forEach(function (row) {
              var id = talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.MEMBER_ID)).toUpperCase();
                  if (id) byId[id] = row;
                    });
                      var seen = {};
                        var out = [];
                          var ceSheet = main.getSheetByName('Class_Enrollments');
                            var enrollments = ceSheet ? talkyTutorBackendReadTable_(ceSheet, 1).rows : [];
                              enrollments.forEach(function (en) {
                                  if (String(en.Class_ID || '').trim() !== classId) return;
                                      var status = String(en.Enrollment_Status || '').trim().toUpperCase();
                                          if (['ACTIVE', 'ENROLLED', 'CURRENT', 'IN_PROGRESS'].indexOf(status) === -1) return;
                                              var id = talkyGatewayText_(en.Member_ID);
                                                  var key = id.toUpperCase();
                                                      if (!id || seen[key]) return;
                                                          var row = byId[key];
                                                              if (!row) return;
                                                                  var member = talkyGatewayMemberOut_(row);
                                                                      if (!member.Member_ID || talkyGatewayIsTestCode_(member.Member_ID)) return;
                                                                          member.Class_ID = classId;
                                                                              member.Active = true;
                                                                                  seen[key] = true;
                                                                                      out.push(member);
                                                                                        });
                                                                                          members.forEach(function (row) {
                                                                                              var member = talkyGatewayMemberOut_(row);
                                                                                                  if (!member.Active || member.Class_ID !== classId || !member.Member_ID) return;
                                                                                                      var key = member.Member_ID.toUpperCase();
                                                                                                          if (talkyGatewayIsTestCode_(member.Member_ID) || seen[key]) return;
                                                                                                              seen[key] = true;
                                                                                                                  out.push(member);
                                                                                                                    });
                                                                                                                      return out.sort(function (a, b) { return a.Member_ID < b.Member_ID ? -1 : a.Member_ID > b.Member_ID ? 1 : 0; });
                                                                                                                      }

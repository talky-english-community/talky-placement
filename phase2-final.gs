/* ================= TALKY CLASS MANAGER - PHASE 2 ADDITIONS ================= */
/* STAGING ONLY. Paste this whole file as a NEW script file in the staging
 * Apps Script project. Then apply the hook lines in gateway/phase2/PHASE2_MERGE.md.
 * Owner roles: ADMIN and OWNER keep full access. TUTOR can sign in and works
 * only on the classes assigned to them.
 *
 * Sheet names and headers match the real staging Main spreadsheet:
 *   Tutor_Profiles: Tutor_ID, Login_Email, Tutor_Name, Access_Role, Active, Created_At,
 *     Updated_At, Notes + Phone, Tutor_Track_ID, QR_Token, Enrollment_Status, Enrolled_At
 *     (the 5 new columns are appended once, at the end, by tutor.enroll when missing).
 *   Classes: Class_ID, Class_Name, Level, Program, Tutor_ID, Capacity, Class_Status,
 *     Created_At, Tutor_Track_ID, Program_ID, ... (class.assignTutor writes Tutor_ID only).
 *   Tutor_Class_Assignments: Assignment_ID, Tutor_ID, Class_ID, Assignment_Status,
 *     Assigned_By, Assigned_At, Ended_At, Notes.
 *   Tutor_Attendance_Log: Attendance_ID, Tutor_ID, Class_ID, Date, Check_In_At,
 *     Check_Out_At, Status, Method, Recorded_By, Notes (created by the gateway if missing).
 *     The old sheet "Tutor_Attendance" (recruitment form) is never read or written.
 *   Placement_Results: Placement_Result_ID, Member_ID, Form_Response_ID, Test_Date,
 *     Raw_Score, Score_Max, Recommended_Level, Assigned_Level, Review_Status,
 *     Reviewed_By, Reviewed_At, Notes.
 *   Programs: Program_ID, Program_Name, Member_Prefix (read only).
 *
 * Authority (enforced here on the server, actor role read from Tutor_Profiles by ID token):
 *   OWNER: full access. Only OWNER may create, edit, deactivate or delete an ADMIN or OWNER
 *     account, and only OWNER may set Access_Role to ADMIN or OWNER. OWNER cannot delete,
 *     deactivate or change the role of their own account. No row with role OWNER can be deleted.
 *   ADMIN: all operational features, but may only create, edit, deactivate or delete TUTOR
 *     accounts. ADMIN cannot touch ADMIN or OWNER rows and cannot assign ADMIN or OWNER.
 *   TUTOR: unchanged. Actor role always comes from the Tutor_Profiles row, never the payload.
 *
 * Delete (tutor.delete): soft delete only. Active=FALSE, Enrollment_Status=DELETED,
 *   Updated_At=now. Open Tutor_Class_Assignments rows become ENDED with Ended_At, and
 *   Classes.Tutor_ID is cleared on classes of that tutor. Audit event ADMIN_TUTOR_DELETE.
 *
 * Google Wallet tutor pass (wallet.passlink): generic pass under the same issuer as member
 *   passes, in a NEW class <issuerId>.talky_tutor_card. Public callers send the QR_Token;
 *   signed-in callers send tutorId. ADMIN/OWNER may request any active tutor; TUTOR only their
 *   own row. The save link is signed locally (RS256) with the service account key from the
 *   Script Property TALKY_WALLET_COURSE_SERVICE_ACCOUNT_JSON (never logged, never returned).
 *   tutor.delete tries to expire the pass (best effort) and never fails because of Wallet.
 */

var TALKY_GATEWAY_P2 = {
  ALLOWED_ROLES: ['ADMIN', 'OWNER', 'TUTOR'],
  // Actions that only ADMIN/OWNER may call. Lowercase: the gateway lowercases the action.
  ADMIN_ONLY_ACTIONS: [
    'tutor.list', 'tutor.create', 'tutor.update', 'tutor.delete', 'tutor.enroll', 'tutor.resendenrollmentemail',
    'members.available', 'class.enrollmembers', 'class.assigntutor',
    'placement.list', 'placement.save', 'cards.list', 'program.list', 'member.nextid',
    'class.create', 'class.update', 'class.delete', 'class.transfer', 'class.unarchive',
    'member.list', 'member.history'
  ],
  // Existing actions a TUTOR may call. Some also need an assignment check (see dispatch).
  TUTOR_ACTIONS: [
    'auth.session', 'admin.dashboard', 'class.list', 'class.members', 'session.list',
    'session.start', 'session.status', 'session.heartbeat', 'session.recap', 'attendance.list', 'attendance.log', 'attendance.scan', 'attendance.excused',
    'reward.rules', 'reward.award', 'member.stats', 'tutor.attendance.scan', 'tutor.attendance.list', 'app.bootstrap',
    'leaderboard.admin'
  ]
};

var TALKY_GATEWAY_P2_ROLE_FORBIDDEN = 'Only an Owner can manage Admin or Owner accounts.';
var TALKY_GATEWAY_P2_TUTOR_COLUMNS = ['Phone', 'Tutor_Track_ID', 'QR_Token', 'Enrollment_Status', 'Enrolled_At'];
var TALKY_GATEWAY_P2_ATTENDANCE_SHEET = 'Tutor_Attendance_Log';
var TALKY_GATEWAY_P2_ATTENDANCE_COLUMNS = [
  'Attendance_ID', 'Tutor_ID', 'Class_ID', 'Date', 'Check_In_At', 'Check_Out_At',
  'Status', 'Method', 'Recorded_By', 'Notes'
];

/* ------------------------------ AUTH (ADMIN + TUTOR) ---------------------- */

/** Same as talkyGatewayRequireAdmin_, but Active TUTOR profiles pass too. */
function talkyGatewayRequireUser_(main, idToken) {
  var email = talkyGatewayVerifyToken_(idToken);
  var profiles = talkyTutorBackendReadTable_(main.getSheetByName('Tutor_Profiles'), 1);
  // One request = one profile read. app.bootstrap reuses these rows from the cache.
  TALKY_GATEWAY_P2_PROFILE_CACHE = { main: main, rows: profiles.rows };
  var matches = profiles.rows.filter(function (p) {
    return String(p.Login_Email || '').trim().toLowerCase() === email;
  });
  if (matches.length !== 1) {
    throw talkyGatewayP2Error_('TUTOR_PROFILE_NOT_UNIQUE', 'Profile not found or not unique for this Google account.');
  }
  var profile = matches[0];
  if (!talkyTutorBackendIsTrue_(profile.Active) || talkyGatewayIsTestCode_(profile.Tutor_ID)) {
    throw talkyGatewayP2Error_('TUTOR_INACTIVE', 'Profile is inactive. Contact an Admin.');
  }
  var role = String(profile.Access_Role || '').trim().toUpperCase();
  if (TALKY_GATEWAY_P2.ALLOWED_ROLES.indexOf(role) === -1) {
    throw talkyGatewayP2Error_('ROLE_NOT_ALLOWED', 'This account role cannot open the app.');
  }
  return profile;
}

function talkyGatewayP2IsAdmin_(actor) {
  var role = String((actor && actor.Access_Role) || '').trim().toUpperCase();
  return role === 'ADMIN' || role === 'OWNER';
}

/** Actor role is read from the Tutor_Profiles row found by the verified ID token. */
function talkyGatewayP2IsOwner_(actor) {
  return String((actor && actor.Access_Role) || '').trim().toUpperCase() === 'OWNER';
}

function talkyGatewayP2RoleOfRow_(row) {
  return talkyGatewayText_(row && row.Access_Role).toUpperCase();
}

/** True when the actor may assign the given Access_Role. ADMIN may assign TUTOR only. */
function talkyGatewayP2CanAssignRole_(actor, role) {
  var wanted = talkyGatewayText_(role).toUpperCase();
  if (talkyGatewayP2IsOwner_(actor)) return true;
  return talkyGatewayP2IsAdmin_(actor) && wanted === 'TUTOR';
}

/**
 * Hook target that runs BEFORE the ID token check. Only public actions are handled here.
 * Returns null for everything else, so the normal auth flow runs as before.
 */
function talkyGatewayP2PublicDispatch_(main, action, payload) {
  // One execution = one request. Start with an empty profile cache.
  TALKY_GATEWAY_P2_PROFILE_CACHE = { main: null, rows: null };
  // Public: the app checks for updates before login. No token and no sheet read.
  if (action === 'app.latest') {
    var latestStarted = Date.now();
    try {
      return talkyGatewayP2AppLatest_();
    } finally {
      console.log('action=' + action + ', ms=' + (Date.now() - latestStarted));
    }
  }
  // Web placement test: public, no ID token. Member values are validated inside each action.
  if (action === 'placement.paper' || action === 'placement.submit') {
    var placementStarted = Date.now();
    try {
      if (action === 'placement.paper') return talkyGatewayP2PlacementPaper_(main, payload);
      return talkyGatewayP2PlacementSubmit_(main, payload);
    } finally {
      console.log('action=' + action + ', ms=' + (Date.now() - placementStarted));
    }
  }
  // Public leaderboard: top 20 only (nickname, total XP, level, badge). No ID token.
  if (action === 'leaderboard.top') {
    var leaderboardStarted = Date.now();
    try {
      return talkyGatewayP2LeaderboardTop_(main);
    } finally {
      console.log('action=' + action + ', ms=' + (Date.now() - leaderboardStarted));
    }
  }
  if (action === 'wallet.passlink' && !talkyGatewayText_(payload && payload.idToken)) {
    var started = Date.now();
    try {
      return talkyGatewayP2WalletPassLinkCore_(main, null, payload);
    } finally {
      console.log('action=' + action + ', ms=' + (Date.now() - started));
    }
  }
  return null;
}

/**
 * Hook target. Runs after the ACTIONS check and actor lookup, before the old routing lines.
 * Returns a response object for the new actions (and for role-limited class/session lists).
 * Returns null to continue with the old routing lines.
 * Every role check for old actions sits here, so old admin actions stay admin-only.
 */
function talkyGatewayP2Dispatch_(main, actor, action, payload) {
  var started = Date.now();
  try {
    return talkyGatewayP2DispatchCore_(main, actor, action, payload);
  } finally {
    // Lightweight timing only. Nothing is added to the response payload.
    console.log('action=' + action + ', ms=' + (Date.now() - started));
  }
}

function talkyGatewayP2DispatchCore_(main, actor, action, payload) {
  var admin = talkyGatewayP2IsAdmin_(actor);

  // Wallet pass link: ADMIN/OWNER (any active tutor) and TUTOR (own row only).
  if (action === 'wallet.passlink') return talkyGatewayP2WalletPassLinkCore_(main, actor, payload);
  // One call for the first paint after login. Every role may call it.
  if (action === 'app.bootstrap') return talkyGatewayP2Bootstrap_(main, actor);

  if (!admin) {
    if (TALKY_GATEWAY_P2.TUTOR_ACTIONS.indexOf(action) === -1) {
      throw talkyGatewayP2Error_('ADMIN_REQUIRED', 'This action is for an active Admin or Owner only.');
    }
    if (action === 'admin.dashboard') return talkyGatewayP2TutorDashboard_(main, actor);
    if (action === 'class.list') return { ok: true, status: 'OK', classes: talkyGatewayP2ListClasses_(main, actor) };
    if (action === 'session.list') return { ok: true, status: 'OK', sessions: talkyGatewayP2ListSessions_(main, actor) };
    if (action === 'session.start') {
      talkyGatewayP2RequireClassAccess_(main, actor, talkyGatewayText_(payload && payload.classId));
      return null;
    }
    if (action === 'class.members') {
      talkyGatewayP2RequireClassAccess_(main, actor, talkyGatewayText_(payload && payload.classId));
      return talkyGatewayP2ClassMembers_(main, payload);
    }
    if (action === 'attendance.scan') {
      talkyGatewayP2RequireSessionAccess_(main, actor, talkyGatewayText_(payload && payload.sessionId));
      return talkyGatewayP2AttendanceScanOrNull_(main, actor, payload);
    }
    if (action === 'session.status' || action === 'session.heartbeat' ||
        action === 'attendance.list' ||
        action === 'attendance.excused' || action === 'reward.award') {
      talkyGatewayP2RequireSessionAccess_(main, actor, talkyGatewayText_(payload && payload.sessionId));
      return null;
    }
    if (action === 'attendance.log') return talkyGatewayP2AttendanceLog_(main, actor, payload);
    if (action === 'member.stats') return talkyGatewayP2MemberStats_(main, actor, payload);
    if (action === 'session.recap') {
      talkyGatewayP2RequireSessionAccess_(main, actor, talkyGatewayText_(payload && payload.sessionId));
      return talkyGatewayP2SessionRecap_(main, actor, payload);
    }
    if (action === 'tutor.attendance.scan') return talkyGatewayP2TutorAttendanceScan_(main, actor, payload);
    if (action === 'tutor.attendance.list') return talkyGatewayP2TutorAttendanceList_(main, actor, payload);
    if (action === 'leaderboard.admin') return talkyGatewayP2LeaderboardAdmin_(main, actor, payload);
    return null;
  }

  if (action === 'class.members') return talkyGatewayP2ClassMembers_(main, payload);
  if (action === 'attendance.scan') {
    var adminScan = talkyGatewayP2AttendanceScanOrNull_(main, actor, payload);
    if (adminScan) return adminScan;
  }
  if (action === 'class.list') return { ok: true, status: 'OK', classes: talkyGatewayP2ListClasses_(main, null) };
  if (action === 'class.create') return talkyGatewayP2ClassCreate_(main, actor, payload);
  if (action === 'class.update') return talkyGatewayP2ClassUpdate_(main, actor, payload);
  if (action === 'class.delete') return talkyGatewayP2ClassDelete_(main, actor, payload);
  if (action === 'class.transfer') return talkyGatewayP2ClassTransfer_(main, actor, payload);
  if (action === 'class.unarchive') return talkyGatewayP2ClassUnarchive_(main, actor, payload);
  if (action === 'member.list') return talkyGatewayP2MemberList_(main);
  if (action === 'member.history') return talkyGatewayP2MemberHistory_(main, payload);
  if (action === 'member.stats') return talkyGatewayP2MemberStats_(main, actor, payload);
  if (action === 'session.recap') return talkyGatewayP2SessionRecap_(main, actor, payload);
  if (action === 'attendance.log') return talkyGatewayP2AttendanceLog_(main, actor, payload);
  if (action === 'leaderboard.admin') return talkyGatewayP2LeaderboardAdmin_(main, actor, payload);
  if (action === 'members.available') return talkyGatewayP2ListAvailableMembers_(main, payload);
  if (action === 'class.enrollmembers') return talkyGatewayP2EnrollMembersEn_(main, actor, payload);
  if (action === 'tutor.list') return { ok: true, status: 'OK', tutors: talkyGatewayP2ListTutors_(main) };
  if (action === 'tutor.create') return talkyGatewayP2CreateTutor_(main, actor, payload);
  if (action === 'tutor.update') return talkyGatewayP2UpdateTutor_(main, actor, payload);
  if (action === 'tutor.delete') return talkyGatewayP2DeleteTutor_(main, actor, payload);
  if (action === 'placement.list') return talkyGatewayP2PlacementList_(main, payload);
  if (action === 'placement.save') return talkyGatewayP2PlacementSave_(main, actor, payload);
  if (action === 'class.assigntutor') return talkyGatewayP2AssignTutor_(main, actor, payload);
  if (action === 'tutor.attendance.scan') return talkyGatewayP2TutorAttendanceScan_(main, actor, payload);
  if (action === 'tutor.attendance.list') return talkyGatewayP2TutorAttendanceList_(main, actor, payload);
  if (action === 'tutor.enroll') return talkyGatewayP2EnrollTutor_(main, actor, payload);
  if (action === 'tutor.resendenrollmentemail') return talkyGatewayP2ResendTutorEmail_(main, actor, payload);
  if (action === 'cards.list') return talkyGatewayP2CardsList_(main);
  if (action === 'program.list') return talkyGatewayP2ProgramList_(main);
  if (action === 'member.nextid') return talkyGatewayP2NextMemberId_(main, payload);
  return null;
}

/* -------------------------- ASSIGNMENT HELPERS ---------------------------- */

/** Rows from Tutor_Class_Assignments. Missing sheet means no assignments yet. */
function talkyGatewayP2Assignments_(main) {
  var sheet = main.getSheetByName('Tutor_Class_Assignments');
  if (!sheet) return [];
  return talkyTutorBackendReadTable_(sheet, 1).rows;
}

/** Real column is Assignment_Status. Old name "Status" is accepted as a fallback. */
function talkyGatewayP2AssignmentStatus_(row) {
  return talkyGatewayText_(row.Assignment_Status || row.Status || 'ACTIVE').toUpperCase();
}

/** Class_ID -> Tutor_ID. Classes.Tutor_ID is the base; active assignment rows win. */
function talkyGatewayP2ClassTutorMap_(main) {
  var map = {};
  talkyGatewayRequireRows_(main, 'Classes').forEach(function (row) {
    var cid = talkyGatewayText_(row.Class_ID);
    if (cid && talkyGatewayText_(row.Tutor_ID)) map[cid] = talkyGatewayText_(row.Tutor_ID);
  });
  talkyGatewayP2Assignments_(main).forEach(function (row) {
    var cid = talkyGatewayText_(row.Class_ID);
    if (talkyGatewayP2AssignmentStatus_(row) === 'ACTIVE' && cid && talkyGatewayText_(row.Tutor_ID)) {
      map[cid] = talkyGatewayText_(row.Tutor_ID);
    }
  });
  return map;
}

function talkyGatewayP2ClassTutorId_(main, classId) {
  var map = talkyGatewayP2ClassTutorMap_(main);
  return map[talkyGatewayText_(classId)] || '';
}

function talkyGatewayP2AssignedClassIds_(main, tutorId) {
  var id = talkyGatewayText_(tutorId);
  var ids = [];
  if (!id) return ids;
  var map = talkyGatewayP2ClassTutorMap_(main);
  Object.keys(map).forEach(function (cid) {
    if (map[cid] === id && ids.indexOf(cid) === -1) ids.push(cid);
  });
  return ids;
}

function talkyGatewayP2RequireClassAccess_(main, actor, classId) {
  if (!classId) throw talkyGatewayP2Error_('CLASS_REQUIRED', 'Class_ID is required.');
  var ids = talkyGatewayP2AssignedClassIds_(main, actor && actor.Tutor_ID);
  if (ids.indexOf(classId) === -1) {
    throw talkyGatewayP2Error_('CLASS_NOT_ASSIGNED', 'This class is not assigned to this tutor.');
  }
}

function talkyGatewayP2RequireSessionAccess_(main, actor, sessionId) {
  if (!sessionId) throw talkyGatewayP2Error_('SESSION_REQUIRED', 'Session_ID is required.');
  var row = talkyGatewayFindRow_(talkyGatewayRequireRows_(main, 'Sessions'), ['Session_ID'], sessionId);
  if (!row) throw talkyGatewayP2Error_('SESSION_NOT_FOUND', 'Session not found.');
  talkyGatewayP2RequireClassAccess_(main, actor, talkyGatewayText_(row.Class_ID));
}

function talkyGatewayP2TutorNameMap_(main) {
  var names = {};
  var emails = {};
  talkyTutorBackendReadTable_(main.getSheetByName('Tutor_Profiles'), 1).rows.forEach(function (p) {
    var id = talkyGatewayText_(p.Tutor_ID);
    if (!id) return;
    names[id] = talkyGatewayText_(p.Tutor_Name);
    emails[id] = talkyGatewayText_(p.Login_Email).toLowerCase();
  });
  return { names: names, emails: emails };
}

/* ------------------------ ROLE-LIMITED LISTS ------------------------------ */

/** Classes with the assigned tutor. actor = null means all classes; a tutor gets only assigned classes. */
function talkyGatewayP2ListClasses_(main, actor) {
  var classes = talkyGatewayListClasses_(main);
  var tutorMap = talkyGatewayP2ClassTutorMap_(main);
  var names = talkyGatewayP2TutorNameMap_(main);
  var allowed = actor ? talkyGatewayP2AssignedClassIds_(main, actor.Tutor_ID) : null;
  return classes
    // Archived / deleted classes are hidden from the list and from every picker.
    .filter(function (c) { return String(c.Class_Status || '').toUpperCase() === 'ACTIVE'; })
    .filter(function (c) { return !allowed || allowed.indexOf(c.Class_ID) !== -1; })
    .map(function (c) {
      var tutorId = tutorMap[c.Class_ID] || '';
      c.Tutor_ID = tutorId;
      c.Tutor_Name = tutorId ? (names.names[tutorId] || '') : '';
      c.Tutor_Email = tutorId ? (names.emails[tutorId] || '') : '';
      return c;
    });
}

function talkyGatewayP2ListSessions_(main, actor) {
  var sessions = talkyGatewayListSessions_(main);
  if (!actor) return sessions;
  var allowed = talkyGatewayP2AssignedClassIds_(main, actor.Tutor_ID);
  return sessions.filter(function (s) { return allowed.indexOf(s.Class_ID) !== -1; });
}

function talkyGatewayP2TutorDashboard_(main, actor) {
  var classes = talkyGatewayP2ListClasses_(main, actor);
  var sessions = talkyGatewayP2ListSessions_(main, actor);
  var today = Utilities.formatDate(new Date(), TALKY_GATEWAY.TIMEZONE, 'yyyy-MM-dd');
  var todaySessions = sessions.filter(function (s) { return String(s.Session_Date || '').indexOf(today) === 0; });
  var activeSessions = sessions.filter(function (s) { return s.Session_Status === 'ACTIVE'; });
  return {
    ok: true,
    status: 'OK',
    tutorsTotal: 0,
    tutorsActive: 0,
    classesTotal: classes.length,
    classesActive: classes.filter(function (c) { return c.Class_Status === 'ACTIVE'; }).length,
    sessionsToday: todaySessions.length,
    activeSessions: activeSessions,
    todaySessions: todaySessions
  };
}

/* -------------------- ACCOUNT AUTHORITY (ADMIN vs OWNER) ------------------ */

/** Reads Tutor_Profiles fresh and returns the row with this Tutor_ID, or null. */
function talkyGatewayP2FindTutorRow_(main, tutorId) {
  var id = talkyGatewayText_(tutorId);
  if (!id) return null;
  var sheet = main.getSheetByName('Tutor_Profiles');
  if (!sheet) return null;
  return talkyGatewayFindRow_(talkyTutorBackendReadTable_(sheet, 1).rows, ['Tutor_ID'], id);
}

/** Base tutor.create, with authority checks. ADMIN may create TUTOR accounts only. */
function talkyGatewayP2CreateTutor_(main, actor, payload) {
  var wanted = talkyGatewayText_(payload && payload.role).toUpperCase();
  if (!talkyGatewayP2IsOwner_(actor)) {
    if (wanted === '') throw talkyGatewayP2Error_('ROLE_INVALID', 'Role must be ADMIN, OWNER or TUTOR.');
    if (wanted !== 'TUTOR') throw talkyGatewayP2Error_('ROLE_FORBIDDEN', TALKY_GATEWAY_P2_ROLE_FORBIDDEN);
  }
  var result = talkyGatewayCreateTutor_(main, actor, payload);
  if (result && result.ok && result.tutor) {
    var row = talkyGatewayP2FindTutorRow_(main, result.tutor.Tutor_ID);
    if (row) result.tutor = talkyGatewayP2TutorOut_(row);
  }
  return result;
}

/** Base tutor.update, with authority checks. ADMIN may touch TUTOR rows only. */
function talkyGatewayP2UpdateTutor_(main, actor, payload) {
  var tutorId = talkyGatewayText_(payload && payload.tutorId);
  if (!tutorId) throw talkyGatewayP2Error_('TUTOR_ID_REQUIRED', 'Tutor_ID is required.');
  var target = talkyGatewayP2FindTutorRow_(main, tutorId);
  if (!target) throw talkyGatewayP2Error_('TUTOR_NOT_FOUND', 'Tutor not found.');
  var targetRole = talkyGatewayP2RoleOfRow_(target);
  var owner = talkyGatewayP2IsOwner_(actor);
  if ((targetRole === 'ADMIN' || targetRole === 'OWNER') && !owner) {
    throw talkyGatewayP2Error_('ROLE_FORBIDDEN', TALKY_GATEWAY_P2_ROLE_FORBIDDEN);
  }
  if (targetRole !== 'ADMIN' && targetRole !== 'OWNER' && targetRole !== 'TUTOR' && !owner) {
    throw talkyGatewayP2Error_('ROLE_FORBIDDEN', TALKY_GATEWAY_P2_ROLE_FORBIDDEN);
  }
  var wanted = talkyGatewayText_(payload.role).toUpperCase();
  if (!talkyGatewayP2CanAssignRole_(actor, wanted)) {
    throw talkyGatewayP2Error_('ROLE_FORBIDDEN', TALKY_GATEWAY_P2_ROLE_FORBIDDEN);
  }
  var isSelf = talkyGatewayText_(target.Tutor_ID) === talkyGatewayText_(actor.Tutor_ID);
  if (isSelf) {
    var active = payload.active === true || String(payload.active) === 'true';
    if (!active) {
      throw talkyGatewayP2Error_('SELF_DEACTIVATE_FORBIDDEN', 'You cannot deactivate your own account.');
    }
    if (wanted !== '' && wanted !== targetRole) {
      throw talkyGatewayP2Error_('SELF_ROLE_FORBIDDEN', 'You cannot change your own account role.');
    }
  }
  var result = talkyGatewayUpdateTutor_(main, actor, payload);
  if (result && result.ok && result.tutor) {
    var row = talkyGatewayP2FindTutorRow_(main, result.tutor.Tutor_ID);
    if (row) result.tutor = talkyGatewayP2TutorOut_(row);
  }
  return result;
}

/**
 * Soft delete. Never removes the row.
 * OWNER may delete TUTOR or ADMIN rows. ADMIN may delete TUTOR rows only.
 * No actor may delete an OWNER row or their own row.
 */
function talkyGatewayP2DeleteTutor_(main, actor, payload) {
  var tutorId = talkyGatewayText_(payload && payload.tutorId);
  if (!tutorId) throw talkyGatewayP2Error_('TUTOR_ID_REQUIRED', 'Tutor_ID is required.');
  talkyGatewayRequireNotTest_(tutorId);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw talkyGatewayP2Error_('PROCESSING_BUSY', 'The server is busy. Try again.');
  try {
    var tutorSheet = main.getSheetByName('Tutor_Profiles');
    if (!tutorSheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Tutor_Profiles' is not available in staging.");
    var tutorTable = talkyTutorBackendReadTable_(tutorSheet, 1);
    var target = talkyGatewayFindRow_(tutorTable.rows, ['Tutor_ID'], tutorId);
    if (!target) throw talkyGatewayP2Error_('TUTOR_NOT_FOUND', 'Tutor not found.');
    var targetRole = talkyGatewayP2RoleOfRow_(target);
    if (talkyGatewayText_(target.Tutor_ID) === talkyGatewayText_(actor.Tutor_ID)) {
      throw talkyGatewayP2Error_('SELF_DELETE_FORBIDDEN', 'You cannot delete your own account.');
    }
    if (targetRole === 'OWNER') {
      throw talkyGatewayP2Error_('OWNER_PROTECTED', 'An Owner account cannot be deleted.');
    }
    var owner = talkyGatewayP2IsOwner_(actor);
    if (!owner && targetRole !== 'TUTOR') {
      throw talkyGatewayP2Error_('ROLE_FORBIDDEN', TALKY_GATEWAY_P2_ROLE_FORBIDDEN);
    }
    if (targetRole !== 'ADMIN' && targetRole !== 'TUTOR') {
      throw talkyGatewayP2Error_('ROLE_FORBIDDEN', TALKY_GATEWAY_P2_ROLE_FORBIDDEN);
    }

    // Make sure Enrollment_Status exists before it is written.
    talkyGatewayP2EnsureTutorColumns_(tutorSheet, tutorTable);
    tutorTable = talkyTutorBackendReadTable_(tutorSheet, 1);
    target = talkyGatewayFindRow_(tutorTable.rows, ['Tutor_ID'], tutorId);
    var now = new Date();

    // Soft delete: keep Tutor_Name and every other field.
    talkyGatewayUpdateByHeader_(tutorSheet, tutorTable.headers, target.__rowNumber, {
      Active: 'FALSE',
      Enrollment_Status: 'DELETED',
      Updated_At: now
    });

    // End every open assignment row for this tutor.
    var assignmentsEnded = 0;
    var assignmentsSheet = main.getSheetByName('Tutor_Class_Assignments');
    if (assignmentsSheet) {
      var assignmentTable = talkyTutorBackendReadTable_(assignmentsSheet, 1);
      assignmentTable.rows.forEach(function (row) {
        if (talkyGatewayText_(row.Tutor_ID) === tutorId && talkyGatewayP2AssignmentStatus_(row) === 'ACTIVE') {
          talkyGatewayUpdateByHeader_(assignmentsSheet, assignmentTable.headers, row.__rowNumber, {
            Assignment_Status: 'ENDED',
            Ended_At: now
          });
          assignmentsEnded++;
        }
      });
    }

    // Clear Classes.Tutor_ID on classes that point to this tutor. Only that column is written.
    var classesCleared = 0;
    var classesSheet = main.getSheetByName('Classes');
    if (classesSheet) {
      var classesTable = talkyTutorBackendReadTable_(classesSheet, 1);
      classesTable.rows.forEach(function (row) {
        if (talkyGatewayText_(row.Tutor_ID) === tutorId) {
          talkyGatewayUpdateByHeader_(classesSheet, classesTable.headers, row.__rowNumber, { Tutor_ID: '' });
          classesCleared++;
        }
      });
    }

    // Best effort: expire the Google Wallet pass. A Wallet error never blocks the delete.
    var walletExpired = false;
    try { walletExpired = talkyGatewayP2WalletExpirePass_(tutorId).expired; } catch (walletErr) { walletExpired = false; }

    talkyGatewayAudit_(main, actor, 'ADMIN_TUTOR_DELETE', tutorId, 'COMPLETED', {
      role: targetRole,
      assignmentsEnded: assignmentsEnded,
      classesCleared: classesCleared,
      walletPassExpired: walletExpired
    });
    var updatedRow = talkyGatewayP2FindTutorRow_(main, tutorId);
    return {
      ok: true,
      status: 'OK',
      tutorId: tutorId,
      deleted: true,
      assignmentsEnded: assignmentsEnded,
      classesCleared: classesCleared,
      walletPassExpired: walletExpired,
      tutor: updatedRow ? talkyGatewayP2TutorOut_(updatedRow) : null
    };
  } finally {
    lock.releaseLock();
  }
}

/* ---------------------------- TUTOR LIST ---------------------------------- */

function talkyGatewayP2TutorOut_(row) {
  var out = talkyGatewayTutorOut_(row);
  out.Phone = talkyGatewayText_(row.Phone);
  out.Track_ID = talkyGatewayText_(row.Tutor_Track_ID);
  out.QR_Token = talkyGatewayText_(row.QR_Token);
  out.Enrollment_Status = talkyGatewayText_(row.Enrollment_Status).toUpperCase();
  out.Enrolled_At = talkyGatewayIso_(row.Enrolled_At);
  return out;
}

/** Same as tutor.list, but new columns are included and test Tutor_IDs are dropped. */
function talkyGatewayP2ListTutors_(main) {
  var table = talkyTutorBackendReadTable_(main.getSheetByName('Tutor_Profiles'), 1);
  return table.rows
    .filter(function (row) {
      var id = talkyGatewayText_(row.Tutor_ID);
      if (id === '' || talkyGatewayIsTestCode_(id)) return false;
      // Deleted tutors are inactive and Enrollment_Status = DELETED. Keep them out of the list.
      return talkyGatewayText_(row.Enrollment_Status).toUpperCase() !== 'DELETED';
    })
    .map(talkyGatewayP2TutorOut_)
    .sort(function (a, b) { return a.Tutor_ID < b.Tutor_ID ? -1 : a.Tutor_ID > b.Tutor_ID ? 1 : 0; });
}

/* ------------------------------ PLACEMENT --------------------------------- */

function talkyGatewayP2MemberNames_(main) {
  var names = {};
  talkyGatewayRequireRows_(main, 'Members').forEach(function (row) {
    var id = talkyGatewayText_(row.Member_ID);
    if (id) names[id] = talkyGatewayText_(talkyGatewayPick_(row, ['Full_Name', 'Member_Name']));
  });
  return names;
}

function talkyGatewayP2PlacementOut_(row, memberName) {
  return {
    Placement_Result_ID: talkyGatewayText_(row.Placement_Result_ID),
    Member_ID: talkyGatewayText_(row.Member_ID),
    Member_Name: memberName || '',
    Form_Response_ID: talkyGatewayText_(row.Form_Response_ID),
    Test_Date: talkyGatewayDateOnly_(row.Test_Date),
    Raw_Score: talkyGatewayText_(row.Raw_Score),
    Score_Max: talkyGatewayText_(row.Score_Max),
    Recommended_Level: talkyGatewayText_(row.Recommended_Level),
    Assigned_Level: talkyGatewayText_(row.Assigned_Level),
    Review_Status: talkyGatewayText_(row.Review_Status).toUpperCase(),
    Reviewed_By: talkyGatewayText_(row.Reviewed_By).toLowerCase(),
    Reviewed_At: talkyGatewayIso_(row.Reviewed_At),
    Notes: talkyGatewayText_(row.Notes)
  };
}

function talkyGatewayP2PlacementList_(main, payload) {
  var memberFilter = talkyGatewayText_(payload && payload.memberId);
  var names = talkyGatewayP2MemberNames_(main);
  var rows = talkyGatewayRequireRows_(main, 'Placement_Results')
    .filter(function (row) {
      var memberId = talkyGatewayText_(row.Member_ID);
      return memberId !== '' && !talkyGatewayIsTestCode_(memberId);
    })
    .filter(function (row) { return !memberFilter || talkyGatewayText_(row.Member_ID) === memberFilter; })
    .map(function (row) {
      var out = talkyGatewayP2PlacementOut_(row, names[talkyGatewayText_(row.Member_ID)] || '');
      out.__time = talkyGatewayP2TimeValue_(out.Test_Date);
      return out;
    })
    .sort(function (a, b) {
      if (b.__time !== a.__time) return b.__time - a.__time;
      return a.Placement_Result_ID < b.Placement_Result_ID ? -1 : a.Placement_Result_ID > b.Placement_Result_ID ? 1 : 0;
    });
  rows.forEach(function (r) { delete r.__time; });
  return { ok: true, status: 'OK', placements: rows };
}

function talkyGatewayP2TimeValue_(rawDate) {
  var parsed = new Date(rawDate);
  return isNaN(parsed.getTime()) ? 0 : parsed.getTime();
}

/** Number or null. Accepts "7" and "7,5" style from a form. */
function talkyGatewayP2NumberOrNull_(value) {
  if (value === undefined || value === null) return null;
  var text = String(value).trim().replace(',', '.');
  if (text === '') return null;
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
  return Number(text);
}

function talkyGatewayP2PlacementSave_(main, actor, payload) {
  var memberId = talkyGatewayText_(payload.memberId);
  if (!memberId) throw talkyGatewayP2Error_('MEMBER_REQUIRED', 'Member_ID is required.');
  talkyGatewayRequireNotTest_(memberId);
  var memberRow = talkyGatewayFindMemberRow_(main, memberId);
  if (!memberRow) throw talkyGatewayP2Error_('MEMBER_NOT_FOUND', 'Member not found.');

  var raw = talkyGatewayP2NumberOrNull_(payload.rawScore);
  var max = talkyGatewayP2NumberOrNull_(payload.scoreMax);
  if (raw === null || raw < 0) throw talkyGatewayP2Error_('SCORE_INVALID', 'Raw_Score must be a number of 0 or more.');
  if (max === null || max <= 0) throw talkyGatewayP2Error_('SCORE_MAX_INVALID', 'Score_Max must be a number greater than 0.');
  if (raw > max) throw talkyGatewayP2Error_('SCORE_ABOVE_MAX', 'Raw_Score cannot be greater than Score_Max.');

  var testDateRaw = talkyGatewayDateOnly_(payload.testDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(testDateRaw)) {
    throw talkyGatewayP2Error_('TEST_DATE_INVALID', 'Test_Date must use the yyyy-MM-dd format.');
  }
  var recommended = talkyGatewayText_(payload.recommendedLevel);
  var assigned = talkyGatewayText_(payload.assignedLevel);
  if (recommended.length > 40 || assigned.length > 40) {
    throw talkyGatewayP2Error_('LEVEL_INVALID', 'Level must be at most 40 characters.');
  }
  var notes = talkyGatewayText_(payload.notes);
  if (notes.length > 500) throw talkyGatewayP2Error_('NOTES_TOO_LONG', 'Notes must be at most 500 characters.');
  var reviewStatus = talkyGatewayText_(payload.reviewStatus).toUpperCase() || (assigned ? 'REVIEWED' : 'PENDING');
  if (['PENDING', 'REVIEWED', 'NEEDS_REVIEW'].indexOf(reviewStatus) === -1) {
    throw talkyGatewayP2Error_('REVIEW_STATUS_INVALID', 'Review_Status must be PENDING, REVIEWED or NEEDS_REVIEW.');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw talkyGatewayP2Error_('PROCESSING_BUSY', 'The server is busy. Try again.');
  try {
    var sheet = main.getSheetByName('Placement_Results');
    if (!sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Placement_Results' is not available in staging.");
    var table = talkyTutorBackendReadTable_(sheet, 1);
    var now = new Date();
    var actorEmail = String(actor.Login_Email || '').trim().toLowerCase();
    var placementId = talkyGatewayText_(payload.placementResultId);
    var record = {
      Member_ID: memberId,
      Form_Response_ID: talkyGatewayText_(payload.formResponseId),
      Test_Date: testDateRaw,
      Raw_Score: raw,
      Score_Max: max,
      Recommended_Level: recommended,
      Assigned_Level: assigned,
      Review_Status: reviewStatus,
      Reviewed_By: actorEmail,
      Reviewed_At: now,
      Notes: notes
    };
    if (placementId) {
      var existing = talkyGatewayFindRow_(table.rows, ['Placement_Result_ID'], placementId);
      if (!existing) throw talkyGatewayP2Error_('PLACEMENT_NOT_FOUND', 'Placement data not found.');
      if (!talkyGatewayText_(payload.formResponseId)) record.Form_Response_ID = talkyGatewayText_(existing.Form_Response_ID);
      talkyGatewayUpdateByHeader_(sheet, table.headers, existing.__rowNumber, record);
      record.Placement_Result_ID = placementId;
    } else {
      record.Placement_Result_ID = talkyGatewayP2NextNumericId_(table.rows, 'Placement_Result_ID', 'PLR-');
      talkyGatewayAppendByHeader_(sheet, table.headers, record);
    }
    var out = talkyGatewayP2PlacementOut_(record, talkyGatewayText_(talkyGatewayPick_(memberRow, ['Full_Name', 'Member_Name'])));
    talkyGatewayAudit_(main, actor, placementId ? 'ADMIN_PLACEMENT_UPDATE' : 'ADMIN_PLACEMENT_CREATE', '', 'COMPLETED', {
      placementResultId: out.Placement_Result_ID, memberId: memberId, rawScore: raw, scoreMax: max, reviewStatus: reviewStatus
    });
    return { ok: true, status: 'OK', placement: out };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Next ID for a column, taken from the existing values of that column.
 * Example: prefix "PLR-" with PLR-0007 in the sheet returns "PLR-0008".
 * Width is at least 'pad' digits, or the width of the highest existing value when that is longer.
 */
function talkyGatewayP2NextNumericId_(rows, column, prefix, pad) {
  var highest = 0;
  var width = 0;
  var escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  var re = new RegExp('^' + escaped + '(\\d+)$', 'i');
  (rows || []).forEach(function (row) {
    var match = re.exec(talkyGatewayText_(row[column]));
    if (match) {
      var n = parseInt(match[1], 10);
      if (n > highest) highest = n;
      if (match[1].length > width) width = match[1].length;
    }
  });
  var minWidth = pad || 4;
  if (width > minWidth) minWidth = width;
  var next = String(highest + 1);
  while (next.length < minWidth) next = '0' + next;
  return prefix + next;
}

/* -------------------------- TUTOR ASSIGNMENT ------------------------------ */

function talkyGatewayP2AssignTutor_(main, actor, payload) {
  var classId = talkyGatewayText_(payload.classId);
  var tutorId = talkyGatewayText_(payload.tutorId);
  if (!classId) throw talkyGatewayP2Error_('CLASS_REQUIRED', 'Class_ID is required.');
  if (!tutorId) throw talkyGatewayP2Error_('TUTOR_REQUIRED', 'Tutor_ID is required.');
  talkyGatewayRequireNotTest_(tutorId);

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw talkyGatewayP2Error_('PROCESSING_BUSY', 'The server is busy. Try again.');
  try {
    var classesSheet = main.getSheetByName('Classes');
    var classesTable = talkyTutorBackendReadTable_(classesSheet, 1);
    var classRow = talkyGatewayFindRow_(classesTable.rows, ['Class_ID'], classId);
    if (!classRow) throw talkyGatewayP2Error_('CLASS_NOT_FOUND', 'Class not found.');
    var tutorRow = talkyGatewayFindRow_(
      talkyTutorBackendReadTable_(main.getSheetByName('Tutor_Profiles'), 1).rows, ['Tutor_ID'], tutorId);
    if (!tutorRow) throw talkyGatewayP2Error_('TUTOR_NOT_FOUND', 'Tutor not found.');
    if (!talkyTutorBackendIsTrue_(tutorRow.Active)) throw talkyGatewayP2Error_('TUTOR_INACTIVE', 'Tutor is inactive.');

    var sheet = main.getSheetByName('Tutor_Class_Assignments');
    if (!sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Tutor_Class_Assignments' is not available in staging.");
    var table = talkyTutorBackendReadTable_(sheet, 1);
    var now = new Date();
    var actorEmail = String(actor.Login_Email || '').trim().toLowerCase();

    // Close the old ACTIVE assignment for this class (real columns: Assignment_Status, Ended_At).
    table.rows.forEach(function (row) {
      if (talkyGatewayText_(row.Class_ID) === classId && talkyGatewayP2AssignmentStatus_(row) === 'ACTIVE') {
        talkyGatewayUpdateByHeader_(sheet, table.headers, row.__rowNumber, {
          Assignment_Status: 'INACTIVE',
          Ended_At: now
        });
      }
    });
    var assignmentId = talkyGatewayP2NextNumericId_(table.rows, 'Assignment_ID', 'TCA-', 4);
    talkyGatewayAppendByHeader_(sheet, table.headers, {
      Assignment_ID: assignmentId,
      Tutor_ID: tutorId,
      Class_ID: classId,
      Assignment_Status: 'ACTIVE',
      Assigned_By: actorEmail,
      Assigned_At: now,
      Ended_At: '',
      Notes: ''
    });

    // Classes has only Tutor_ID. Do NOT write Tutor_Name, Tutor_Email or Tutor_Track_ID.
    talkyGatewayUpdateByHeader_(classesSheet, classesTable.headers, classRow.__rowNumber, { Tutor_ID: tutorId });

    talkyGatewayAudit_(main, actor, 'ADMIN_CLASS_ASSIGN_TUTOR', tutorId, 'COMPLETED', {
      classId: classId, tutorId: tutorId, assignmentId: assignmentId
    });
    return {
      ok: true,
      status: 'OK',
      classId: classId,
      tutorId: tutorId,
      tutorName: talkyGatewayText_(tutorRow.Tutor_Name),
      assignmentId: assignmentId
    };
  } finally {
    lock.releaseLock();
  }
}

/* --------------------------- TUTOR ATTENDANCE ----------------------------- */

/**
 * Returns the Tutor_Attendance_Log sheet. Creates the sheet and its header row when missing.
 * The old "Tutor_Attendance" recruitment sheet is never used.
 */
function talkyGatewayP2TutorAttendanceSheet_(main) {
  var sheet = main.getSheetByName(TALKY_GATEWAY_P2_ATTENDANCE_SHEET);
  if (!sheet) {
    sheet = main.insertSheet(TALKY_GATEWAY_P2_ATTENDANCE_SHEET);
  }
  if (!sheet) {
    throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet '" + TALKY_GATEWAY_P2_ATTENDANCE_SHEET + "' could not be created.");
  }
  if (sheet.getLastRow() < 1) {
    sheet.getRange(1, 1, 1, TALKY_GATEWAY_P2_ATTENDANCE_COLUMNS.length)
      .setValues([TALKY_GATEWAY_P2_ATTENDANCE_COLUMNS]);
  }
  return sheet;
}

function talkyGatewayP2TutorAttendanceOut_(row, tutorName) {
  return {
    Attendance_ID: talkyGatewayText_(row.Attendance_ID),
    Tutor_ID: talkyGatewayText_(row.Tutor_ID),
    Tutor_Name: tutorName || '',
    Class_ID: talkyGatewayText_(row.Class_ID),
    Date: talkyGatewayDateOnly_(row.Date),
    Check_In_At: talkyGatewayIso_(row.Check_In_At),
    Check_Out_At: talkyGatewayIso_(row.Check_Out_At),
    Status: talkyGatewayText_(row.Status).toUpperCase(),
    Method: talkyGatewayText_(row.Method).toUpperCase(),
    Recorded_By: talkyGatewayText_(row.Recorded_By).toLowerCase(),
    Notes: talkyGatewayText_(row.Notes)
  };
}

function talkyGatewayP2TutorToday_() {
  return Utilities.formatDate(new Date(), TALKY_GATEWAY.TIMEZONE, 'yyyy-MM-dd');
}

function talkyGatewayP2TutorAttendanceScan_(main, actor, payload) {
  var classId = talkyGatewayText_(payload.classId);
  if (!classId) throw talkyGatewayP2Error_('CLASS_REQUIRED', 'Class_ID is required.');
  var token = talkyGatewayText_(payload.tutorToken);
  var idQuery = talkyGatewayText_(payload.tutorId);
  var nameQuery = talkyGatewayText_(payload.tutorName);
  if (!token && !idQuery && !nameQuery) throw talkyGatewayP2Error_('TUTOR_TOKEN_REQUIRED', 'Enter a tutor name or ID.');
  if (token && talkyGatewayIsTestCode_(token)) throw talkyGatewayP2Error_('TEST_TUTOR_BLOCKED', 'Test data (TST- or TEST) cannot be used.');

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw talkyGatewayP2Error_('PROCESSING_BUSY', 'The server is busy. Try again.');
  try {
    var profileRows = talkyTutorBackendReadTable_(main.getSheetByName('Tutor_Profiles'), 1).rows;
    var tutorRow = null;
    var viaQr = false;
    if (token) {
      profileRows.forEach(function (row) {
        var rowToken = talkyGatewayText_(row.QR_Token);
        if (rowToken && rowToken.toUpperCase() === token.toUpperCase()) tutorRow = row;
      });
      if (tutorRow) viaQr = true;
    }
    // Older app builds send manual text only in tutorToken. Treat it as a name/ID query
    // when tutorId and tutorName are empty and the text is not a known QR token.
    var tokenOnlyQuery = !tutorRow && !idQuery && !nameQuery && !!token;
    if (tokenOnlyQuery) {
      idQuery = token;
      nameQuery = token;
    }
    if (!tutorRow && (idQuery || nameQuery)) {
      var activeRows = profileRows.filter(function (row) {
        var id = talkyGatewayText_(row.Tutor_ID);
        return !!id && !talkyGatewayIsTestCode_(id) && talkyTutorBackendIsTrue_(row.Active);
      });
      var idText = idQuery.toUpperCase();
      var matches = idText ? activeRows.filter(function (row) {
        return talkyGatewayText_(row.Tutor_ID).toUpperCase() === idText;
      }) : [];
      if (!matches.length) {
        var q = talkyGatewayP2NormQuery_(nameQuery || idQuery);
        if (q) matches = activeRows.filter(function (row) {
          return talkyGatewayP2NormQuery_(row.Tutor_Name).indexOf(q) !== -1;
        });
      }
      if (!matches.length) {
        if (tokenOnlyQuery) throw talkyGatewayP2Error_('TUTOR_TOKEN_NOT_FOUND', 'QR token is not a known Talky tutor.');
        throw talkyGatewayP2Error_('TUTOR_NOT_FOUND', 'No tutor found with that ID or name.');
      }
      if (matches.length > 1) {
        var tutorCandidates = matches.map(function (row) {
          return { tutorId: talkyGatewayText_(row.Tutor_ID), tutorName: talkyGatewayText_(row.Tutor_Name) };
        }).sort(function (a, b) {
          var an = a.tutorName.toLowerCase();
          var bn = b.tutorName.toLowerCase();
          return an < bn ? -1 : an > bn ? 1 : a.tutorId < b.tutorId ? -1 : a.tutorId > b.tutorId ? 1 : 0;
        });
        var ambiguous = talkyGatewayP2Error_('TUTOR_AMBIGUOUS', 'More than one tutor matches. Pick one.');
        ambiguous.talkyGatewayExtra = { candidates: tutorCandidates };
        throw ambiguous;
      }
      tutorRow = matches[0];
    }
    if (!tutorRow) throw talkyGatewayP2Error_('TUTOR_TOKEN_NOT_FOUND', 'QR token is not a known Talky tutor.');
    var tutorId = talkyGatewayText_(tutorRow.Tutor_ID);
    if (talkyGatewayIsTestCode_(tutorId) || !talkyTutorBackendIsTrue_(tutorRow.Active)) {
      if (viaQr) throw talkyGatewayP2Error_('TUTOR_TOKEN_NOT_FOUND', 'QR token is not a known Talky tutor.');
      throw talkyGatewayP2Error_('TUTOR_NOT_FOUND', 'No tutor found with that ID or name.');
    }
    var method = viaQr ? 'QR' : 'MANUAL';
    var classTutorId = talkyGatewayP2ClassTutorId_(main, classId);
    if (!classTutorId) throw talkyGatewayP2Error_('CLASS_TUTOR_REQUIRED', 'This class has no tutor yet. Assign a tutor first.');
    if (classTutorId !== tutorId) {
      throw talkyGatewayP2Error_('TUTOR_NOT_ASSIGNED', 'This tutor is not assigned to this class.');
    }
    var sheet = talkyGatewayP2TutorAttendanceSheet_(main);
    var table = talkyTutorBackendReadTable_(sheet, 1);
    var now = new Date();
    var today = talkyGatewayP2TutorToday_();
    var openRow = null;
    var closedToday = false;
    table.rows.forEach(function (row) {
      if (talkyGatewayText_(row.Tutor_ID) !== tutorId || talkyGatewayText_(row.Class_ID) !== classId) return;
      if (talkyGatewayDateOnly_(row.Date) !== today) return;
      var checkIn = talkyGatewayText_(row.Check_In_At);
      var checkOut = talkyGatewayText_(row.Check_Out_At);
      if (checkIn && !checkOut) openRow = row;
      if (checkOut) closedToday = true;
    });
    var action;
    var saved;
    var actorEmail = String(actor.Login_Email || '').trim().toLowerCase();
    if (openRow) {
      talkyGatewayUpdateByHeader_(sheet, table.headers, openRow.__rowNumber, {
        Check_Out_At: now,
        Status: 'CHECKED_OUT',
        Recorded_By: talkyGatewayText_(openRow.Recorded_By) || actorEmail
      });
      saved = {
        Attendance_ID: talkyGatewayText_(openRow.Attendance_ID),
        Tutor_ID: tutorId, Class_ID: classId, Date: today,
        Check_In_At: talkyGatewayIso_(openRow.Check_In_At), Check_Out_At: talkyGatewayIso_(now),
        Status: 'CHECKED_OUT', Method: talkyGatewayText_(openRow.Method) || 'QR',
        Recorded_By: talkyGatewayText_(openRow.Recorded_By) || actorEmail, Notes: talkyGatewayText_(openRow.Notes)
      };
      action = 'CHECKED_OUT';
    } else if (closedToday) {
      throw talkyGatewayP2Error_('TUTOR_ATTENDANCE_CLOSED', 'This tutor already finished attendance in this class today.');
    } else {
      var attendanceId = talkyGatewayP2NextNumericId_(table.rows, 'Attendance_ID', 'TAT-', 4);
      var record = {
        Attendance_ID: attendanceId,
        Tutor_ID: tutorId,
        Class_ID: classId,
        Date: today,
        Check_In_At: now,
        Check_Out_At: '',
        Status: 'CHECKED_IN',
        Method: method,
        Recorded_By: actorEmail,
        Notes: ''
      };
      talkyGatewayAppendByHeader_(sheet, table.headers, record);
      saved = talkyGatewayP2TutorAttendanceOut_(record, talkyGatewayText_(tutorRow.Tutor_Name));
      action = 'CHECKED_IN';
    }
    if (!saved.Tutor_Name) saved.Tutor_Name = talkyGatewayText_(tutorRow.Tutor_Name);
    talkyGatewayAudit_(main, actor, 'TUTOR_ATTENDANCE_' + action, tutorId, 'COMPLETED', {
      classId: classId, attendanceId: saved.Attendance_ID
    });
    return { ok: true, status: 'OK', action: action, record: saved };
  } finally {
    lock.releaseLock();
  }
}

function talkyGatewayP2TutorAttendanceList_(main, actor, payload) {
  var classId = talkyGatewayText_(payload && payload.classId);
  var date = talkyGatewayText_(payload && payload.date);
  if (date.toUpperCase() === 'ALL') date = '';
  else if (!date) date = talkyGatewayP2TutorToday_();
  var actorIsAdmin = talkyGatewayP2IsAdmin_(actor);
  var ownTutorId = talkyGatewayText_(actor && actor.Tutor_ID);
  var allowedClasses = actorIsAdmin ? null : talkyGatewayP2AssignedClassIds_(main, ownTutorId);
  var names = talkyGatewayP2TutorNameMap_(main).names;
  var sheet = main.getSheetByName(TALKY_GATEWAY_P2_ATTENDANCE_SHEET);
  var rows = sheet ? talkyTutorBackendReadTable_(sheet, 1).rows : [];
  var records = rows
    .filter(function (row) {
      var tutorId = talkyGatewayText_(row.Tutor_ID);
      if (!tutorId || talkyGatewayIsTestCode_(tutorId)) return false;
      if (!actorIsAdmin && tutorId !== ownTutorId) return false;
      if (classId && talkyGatewayText_(row.Class_ID) !== classId) return false;
      if (allowedClasses && allowedClasses.indexOf(talkyGatewayText_(row.Class_ID)) === -1) return false;
      if (date && talkyGatewayDateOnly_(row.Date) !== date) return false;
      return true;
    })
    .map(function (row) {
      return talkyGatewayP2TutorAttendanceOut_(row, names[talkyGatewayText_(row.Tutor_ID)] || '');
    })
    .sort(function (a, b) {
      return talkyGatewayP2TimeValue_(b.Check_In_At) - talkyGatewayP2TimeValue_(a.Check_In_At);
    });
  return { ok: true, status: 'OK', date: date || 'ALL', records: records };
}

/* --------------------------- TUTOR ENROLLMENT ----------------------------- */

/**
 * Appends Phone, Tutor_Track_ID, QR_Token, Enrollment_Status, Enrolled_At once at the end
 * of the Tutor_Profiles header row when they are missing. Existing columns are not changed.
 */
function talkyGatewayP2EnsureTutorColumns_(sheet, table) {
  var headers = (table.headers || []).slice();
  var lastUsed = 0;
  var present = {};
  headers.forEach(function (header, index) {
    if (talkyGatewayText_(header) !== '') {
      lastUsed = index + 1;
      present[talkyGatewayText_(header)] = true;
    }
  });
  var missing = TALKY_GATEWAY_P2_TUTOR_COLUMNS.filter(function (col) { return !present[col]; });
  if (!missing.length) return;
  sheet.getRange(1, lastUsed + 1, 1, missing.length).setValues([missing]);
}

function talkyGatewayP2EnrollTutor_(main, actor, payload) {
  var name = String(payload.name || '').trim().replace(/\s+/g, ' ');
  var email = String(payload.email || '').trim().toLowerCase();
  var phone = talkyGatewayText_(payload.phone);
  var role = talkyGatewayText_(payload.role).toUpperCase() || 'TUTOR';
  var track = talkyGatewayText_(payload.track || payload.trackId);
  if (name.length < 2 || name.length > 80) throw talkyGatewayP2Error_('NAME_INVALID', 'Tutor name must be 2 to 80 characters.');
  if (!/^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/.test(email)) {
    throw talkyGatewayP2Error_('EMAIL_INVALID', 'Email format is not valid.');
  }
  if (phone && !/^[+0-9 ()\-]{6,20}$/.test(phone)) throw talkyGatewayP2Error_('PHONE_INVALID', 'Phone number is not valid.');
  if (TALKY_GATEWAY.VALID_ROLES.indexOf(role) === -1) {
    throw talkyGatewayP2Error_('ROLE_INVALID', 'Role must be ADMIN, OWNER or TUTOR.');
  }
  if (track.length > 40) throw talkyGatewayP2Error_('TRACK_INVALID', 'Track must be at most 40 characters.');
  if (!talkyGatewayP2CanAssignRole_(actor, role)) {
    throw talkyGatewayP2Error_('ROLE_FORBIDDEN', TALKY_GATEWAY_P2_ROLE_FORBIDDEN);
  }
  if (talkyGatewayIsTestCode_(name) || talkyGatewayIsTestCode_(email)) {
    throw talkyGatewayP2Error_('TEST_TUTOR_BLOCKED', 'Test data (TST- or TEST) cannot be used.');
  }

  var created;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw talkyGatewayP2Error_('PROCESSING_BUSY', 'The server is busy. Try again.');
  try {
    var sheet = main.getSheetByName('Tutor_Profiles');
    if (!sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Tutor_Profiles' is not available in staging.");
    var table = talkyTutorBackendReadTable_(sheet, 1);
    // Append the 5 new columns ONCE at the end, in this exact order, when missing.
    talkyGatewayP2EnsureTutorColumns_(sheet, table);
    table = talkyTutorBackendReadTable_(sheet, 1);
    var tutors = table.rows.filter(function (row) { return talkyGatewayText_(row.Tutor_ID) !== ''; });
    var duplicate = tutors.some(function (row) {
      return String(row.Login_Email || '').trim().toLowerCase() === email;
    });
    if (duplicate) throw talkyGatewayP2Error_('EMAIL_DUPLICATE', 'Email is already used by another tutor.');
    var now = new Date();
    created = {
      Tutor_ID: talkyGatewayNextTutorId_(tutors),
      Login_Email: email,
      Tutor_Name: name,
      Access_Role: role,
      Active: 'TRUE',
      Created_At: now,
      Updated_At: now,
      Notes: '',
      Phone: phone,
      Tutor_Track_ID: track,
      QR_Token: 'TUTQ-' + Utilities.getUuid().replace(/-/g, '').toUpperCase(),
      Enrollment_Status: 'ENROLLED',
      Enrolled_At: now
    };
    talkyGatewayAppendByHeader_(sheet, table.headers, created);
    talkyGatewayAudit_(main, actor, 'ADMIN_TUTOR_ENROLL', created.Tutor_ID, 'COMPLETED', {
      email: email, role: role, track: track, emailQueued: true
    });
  } finally {
    lock.releaseLock();
  }

  var walletUrl = talkyGatewayP2WalletUrl_(created.QR_Token);
  var mail = talkyGatewayP2SendEnrollmentEmail_(created);
  return {
    ok: true,
    status: 'OK',
    tutor: talkyGatewayP2TutorOut_(created),
    walletUrl: walletUrl,
    emailSent: mail.sent,
    emailError: mail.error
  };
}

function talkyGatewayP2ResendTutorEmail_(main, actor, payload) {
  var tutorId = talkyGatewayText_(payload.tutorId);
  if (!tutorId) throw talkyGatewayP2Error_('TUTOR_ID_REQUIRED', 'Tutor_ID is required.');
  talkyGatewayRequireNotTest_(tutorId);
  var row = talkyGatewayFindRow_(
    talkyTutorBackendReadTable_(main.getSheetByName('Tutor_Profiles'), 1).rows, ['Tutor_ID'], tutorId);
  if (!row) throw talkyGatewayP2Error_('TUTOR_NOT_FOUND', 'Tutor not found.');
  var token = talkyGatewayText_(row.QR_Token);
  if (!token) throw talkyGatewayP2Error_('QR_TOKEN_MISSING', 'This tutor has no QR_Token yet. Add the token to the Tutor_Profiles row first.');
  if (!talkyTutorBackendIsTrue_(row.Active)) throw talkyGatewayP2Error_('TUTOR_INACTIVE', 'Tutor is inactive.');
  var mail = talkyGatewayP2SendEnrollmentEmail_(row);
  talkyGatewayAudit_(main, actor, 'ADMIN_TUTOR_RESEND_EMAIL', tutorId, mail.sent ? 'COMPLETED' : 'FAILED', {
    email: talkyGatewayText_(row.Login_Email).toLowerCase()
  });
  return {
    ok: true,
    status: 'OK',
    tutorId: tutorId,
    walletUrl: talkyGatewayP2WalletUrl_(token),
    emailSent: mail.sent,
    emailError: mail.error
  };
}

function talkyGatewayP2WalletUrl_(token) {
  var base = '';
  try { base = ScriptApp.getService().getUrl() || ''; } catch (urlErr) { base = ''; }
  if (!base) return '';
  return base + '?wallet=' + encodeURIComponent(talkyGatewayText_(token));
}

/** Sends exactly one enrollment email. A mail error never hides the saved tutor row. */
function talkyGatewayP2SendEnrollmentEmail_(row) {
  var name = talkyGatewayText_(row.Tutor_Name);
  var email = talkyGatewayText_(row.Login_Email).toLowerCase();
  var token = talkyGatewayText_(row.QR_Token);
  var walletUrl = talkyGatewayP2WalletUrl_(token);
  var lines = [
    'Hello ' + name + ',',
    '',
    'Your Talky tutor account is active.',
    '',
    'ID Tutor: ' + talkyGatewayText_(row.Tutor_ID),
    'Name: ' + name,
    'Login email: ' + email,
    'Role: ' + talkyGatewayText_(row.Access_Role).toUpperCase(),
    'Track: ' + (talkyGatewayText_(row.Tutor_Track_ID) || '-'),
    'Phone: ' + (talkyGatewayText_(row.Phone) || '-'),
    '',
    'Your tutor QR card. Open this link without Google sign-in:',
    walletUrl || '(Card link is not available yet. Contact an Admin.)',
    '',
    'Show this QR card to an Admin for class check-in and check-out.',
    '',
    'Regards,',
    'Talky Class Manager'
  ];
  var body = lines.join('\n');
  var html = '<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6">' +
    lines.map(function (line) {
      return '<p style="margin:0 0 6px">' + (line ? talkyGatewayP2EscapeHtml_(line) : '&nbsp;') + '</p>';
    }).join('') + '</div>';
  try {
    MailApp.sendEmail({
      to: email,
      subject: 'Talky Digital Tutor Card - ' + name,
      body: body,
      htmlBody: html,
      name: 'Talky Class Manager'
    });
    return { sent: true, error: '' };
  } catch (mailErr) {
    Logger.log('TALKY_GATEWAY_MAIL_FAILED ' + String(mailErr && mailErr.message ? mailErr.message : mailErr));
    return { sent: false, error: String(mailErr && mailErr.message ? mailErr.message : mailErr) };
  }
}

/* ------------------------- DIGITAL CARDS (QR) ----------------------------- */

/** Admin only. Member and tutor QR cards. Rows without a QR_Token are left out. */
function talkyGatewayP2CardsList_(main) {
  var members = talkyGatewayRequireRows_(main, 'Members')
    .filter(function (row) {
      var id = talkyGatewayText_(row.Member_ID);
      return id !== '' && !talkyGatewayIsTestCode_(id) && talkyGatewayText_(row.QR_Token) !== '';
    })
    .map(function (row) {
      return {
        Member_ID: talkyGatewayText_(row.Member_ID),
        Full_Name: talkyGatewayText_(talkyGatewayPick_(row, ['Full_Name', 'Member_Name'])),
        Member_Status: talkyGatewayText_(row.Member_Status).toUpperCase(),
        QR_Token: talkyGatewayText_(row.QR_Token)
      };
    })
    .sort(function (a, b) { return a.Member_ID < b.Member_ID ? -1 : a.Member_ID > b.Member_ID ? 1 : 0; });

  var tutors = talkyTutorBackendReadTable_(main.getSheetByName('Tutor_Profiles'), 1).rows
    .filter(function (row) {
      var id = talkyGatewayText_(row.Tutor_ID);
      return id !== '' && !talkyGatewayIsTestCode_(id) && talkyGatewayText_(row.QR_Token) !== '' &&
        talkyTutorBackendIsTrue_(row.Active);
    })
    .map(function (row) {
      return {
        Tutor_ID: talkyGatewayText_(row.Tutor_ID),
        Tutor_Name: talkyGatewayText_(row.Tutor_Name),
        Access_Role: talkyGatewayText_(row.Access_Role).toUpperCase(),
        QR_Token: talkyGatewayText_(row.QR_Token)
      };
    })
    .sort(function (a, b) { return a.Tutor_ID < b.Tutor_ID ? -1 : a.Tutor_ID > b.Tutor_ID ? 1 : 0; });

  return { ok: true, status: 'OK', members: members, tutors: tutors };
}

/* ---------------------------- PROGRAMS / IDS ------------------------------ */

/** Reads Programs.Member_Prefix. Member ID generation must use this, never a hard-coded prefix. */
function talkyGatewayP2ProgramList_(main) {
  // Active track per program, from Tutor_Track_Program_Map. Blank when unmapped or ambiguous,
  // so the app can leave such programs out of the New class picker.
  var tracksByProgram = {};
  talkyGatewayP2ReadTable_(main, 'Tutor_Track_Program_Map').rows.forEach(function (row) {
    if (!talkyGatewayP2RowActive_(row)) return;
    var pid = talkyGatewayP2Norm_(talkyGatewayPick_(row, ['Program_ID', 'Program']));
    var trackId = talkyGatewayText_(talkyGatewayPick_(row, ['Track_ID', 'Tutor_Track_ID']));
    if (!pid || !trackId) return;
    if (!tracksByProgram[pid]) tracksByProgram[pid] = [];
    if (tracksByProgram[pid].map(talkyGatewayP2Norm_).indexOf(talkyGatewayP2Norm_(trackId)) === -1) {
      tracksByProgram[pid].push(trackId);
    }
  });
  var programs = talkyGatewayRequireRows_(main, 'Programs')
    .filter(function (row) { return talkyGatewayText_(row.Program_ID) !== ''; })
    .map(function (row) {
      var mapped = tracksByProgram[talkyGatewayP2Norm_(row.Program_ID)] || [];
      return {
        Program_ID: talkyGatewayText_(row.Program_ID),
        Program_Name: talkyGatewayText_(talkyGatewayPick_(row, ['Program_Name', 'Program'])),
        Member_Prefix: talkyGatewayText_(row.Member_Prefix).toUpperCase(),
        Program_Type: talkyGatewayText_(row.Program_Type),
        Track_ID: mapped.length === 1 ? mapped[0] : ''
      };
    })
    .sort(function (a, b) { return a.Program_ID < b.Program_ID ? -1 : a.Program_ID > b.Program_ID ? 1 : 0; });
  return { ok: true, status: 'OK', programs: programs };
}

function talkyGatewayP2NextMemberId_(main, payload) {
  var programId = talkyGatewayText_(payload && payload.programId);
  if (!programId) throw talkyGatewayP2Error_('PROGRAM_REQUIRED', 'Program_ID is required.');
  var program = talkyGatewayFindRow_(talkyGatewayRequireRows_(main, 'Programs'), ['Program_ID'], programId);
  if (!program) throw talkyGatewayP2Error_('PROGRAM_NOT_FOUND', 'Program not found.');
  var prefix = talkyGatewayText_(program.Member_Prefix).toUpperCase();
  if (!prefix) throw talkyGatewayP2Error_('MEMBER_PREFIX_MISSING', 'This program has no Member_Prefix yet.');
  var escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  var re = new RegExp('^' + escaped + '-(\\d+)$');
  var highest = 0;
  talkyGatewayRequireRows_(main, 'Members').forEach(function (row) {
    var match = re.exec(talkyGatewayText_(row.Member_ID).toUpperCase());
    if (match) {
      var n = parseInt(match[1], 10);
      if (n > highest) highest = n;
    }
  });
  var next = String(highest + 1);
  while (next.length < 4) next = '0' + next;
  return {
    ok: true,
    status: 'OK',
    programId: programId,
    programName: talkyGatewayText_(talkyGatewayPick_(program, ['Program_Name', 'Program'])),
    memberPrefix: prefix,
    nextMemberId: prefix + '-' + next
  };
}

/* ----------------------- SELF-CONTAINED QR ENCODER ------------------------ */
/*
 * Written for this gateway. Byte mode, error correction level M, versions 1 to 10,
 * mask 0. No external library, no network call. A token never leaves the server.
 */

var TALKY_QR = {
  // version: ec = EC codewords per block, g1/g2 = [block count, data codewords per block]
  VERSIONS: {
    1: { ec: 10, g1: [1, 16], g2: [0, 0] },
    2: { ec: 16, g1: [1, 28], g2: [0, 0] },
    3: { ec: 26, g1: [1, 44], g2: [0, 0] },
    4: { ec: 18, g1: [2, 32], g2: [0, 0] },
    5: { ec: 24, g1: [2, 43], g2: [0, 0] },
    6: { ec: 16, g1: [4, 27], g2: [0, 0] },
    7: { ec: 18, g1: [4, 31], g2: [0, 0] },
    8: { ec: 22, g1: [2, 38], g2: [2, 39] },
    9: { ec: 22, g1: [3, 36], g2: [2, 37] },
    10: { ec: 26, g1: [4, 43], g2: [1, 44] }
  },
  ALIGN: {
    1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30],
    6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50]
  }
};

function talkyGatewayQrUtf8_(text) {
  var bytes = [];
  var s = String(text);
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c < 0x80) {
      bytes.push(c);
    } else if (c < 0x800) {
      bytes.push(0xC0 | (c >> 6));
      bytes.push(0x80 | (c & 0x3F));
    } else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) {
      var cp = 0x10000 + ((c - 0xD800) << 10) + (s.charCodeAt(i + 1) - 0xDC00);
      bytes.push(0xF0 | (cp >> 18));
      bytes.push(0x80 | ((cp >> 12) & 0x3F));
      bytes.push(0x80 | ((cp >> 6) & 0x3F));
      bytes.push(0x80 | (cp & 0x3F));
      i++;
    } else {
      bytes.push(0xE0 | (c >> 12));
      bytes.push(0x80 | ((c >> 6) & 0x3F));
      bytes.push(0x80 | (c & 0x3F));
    }
  }
  return bytes;
}

/** GF(256) multiply, polynomial 0x11D. */
function talkyGatewayQrMultiply_(x, y) {
  var z = 0;
  for (var i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11D);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xFF;
}

/** Reed-Solomon generator polynomial coefficients (without the leading 1). */
function talkyGatewayQrDivisor_(degree) {
  var result = [];
  for (var i = 0; i < degree; i++) result.push(0);
  result[degree - 1] = 1;
  var root = 1;
  for (var r = 0; r < degree; r++) {
    for (var j = 0; j < degree; j++) {
      result[j] = talkyGatewayQrMultiply_(result[j], root);
      if (j + 1 < degree) result[j] ^= result[j + 1];
    }
    root = talkyGatewayQrMultiply_(root, 0x02);
  }
  return result;
}

function talkyGatewayQrRemainder_(data, degree) {
  var divisor = talkyGatewayQrDivisor_(degree);
  var result = [];
  for (var i = 0; i < degree; i++) result.push(0);
  data.forEach(function (byte) {
    var factor = (byte ^ result[0]) & 0xFF;
    result.shift();
    result.push(0);
    for (var j = 0; j < degree; j++) result[j] ^= talkyGatewayQrMultiply_(divisor[j], factor);
  });
  return result;
}

/** Returns a boolean matrix [row][col] for the given text. */
function talkyGatewayQrMatrix_(text) {
  var bytes = talkyGatewayQrUtf8_(text);
  var version = 0;
  for (var v = 1; v <= 10; v++) {
    var spec = TALKY_QR.VERSIONS[v];
    var dataWords = spec.g1[0] * spec.g1[1] + spec.g2[0] * spec.g2[1];
    var countBits = v <= 9 ? 8 : 16;
    if (bytes.length < (1 << countBits) && 4 + countBits + 8 * bytes.length <= dataWords * 8) {
      version = v;
      break;
    }
  }
  if (!version) throw talkyGatewayP2Error_('QR_TOO_LONG', 'Data is too long for a QR code.');
  var conf = TALKY_QR.VERSIONS[version];
  var totalDataWords = conf.g1[0] * conf.g1[1] + conf.g2[0] * conf.g2[1];

  var bits = [];
  function appendBits(value, len) {
    for (var i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  }
  appendBits(4, 4);
  appendBits(bytes.length, version <= 9 ? 8 : 16);
  bytes.forEach(function (byte) { appendBits(byte, 8); });
  var capacityBits = totalDataWords * 8;
  for (var t = 0; t < 4 && bits.length < capacityBits; t++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  var dataBytes = [];
  for (var i = 0; i < bits.length; i += 8) {
    var value = 0;
    for (var j = 0; j < 8; j++) value = (value << 1) | bits[i + j];
    dataBytes.push(value);
  }
  var padToggle = 0;
  while (dataBytes.length < totalDataWords) {
    dataBytes.push(padToggle === 0 ? 0xEC : 0x11);
    padToggle ^= 1;
  }

  // Split data into blocks, add Reed-Solomon codewords, then interleave.
  var blocks = [];
  var offset = 0;
  [conf.g1, conf.g2].forEach(function (group) {
    for (var c = 0; c < group[0]; c++) {
      var dat = dataBytes.slice(offset, offset + group[1]);
      offset += group[1];
      blocks.push({ data: dat, ecc: talkyGatewayQrRemainder_(dat, conf.ec) });
    }
  });
  var allCodewords = [];
  var maxData = Math.max(conf.g1[1], conf.g2[1]);
  for (var d = 0; d < maxData; d++) {
    blocks.forEach(function (blk) { if (d < blk.data.length) allCodewords.push(blk.data[d]); });
  }
  for (var e = 0; e < conf.ec; e++) {
    blocks.forEach(function (blk) { allCodewords.push(blk.ecc[e]); });
  }
  var dataBits = [];
  allCodewords.forEach(function (byte) {
    for (var k = 7; k >= 0; k--) dataBits.push((byte >>> k) & 1);
  });

  var size = 17 + 4 * version;
  var modules = [];
  var func = [];
  for (var r = 0; r < size; r++) {
    modules.push(new Array(size).fill(false));
    func.push(new Array(size).fill(false));
  }
  function setFunc(x, y, dark) {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y][x] = !!dark;
    func[y][x] = true;
  }

  // Timing patterns.
  for (var ti = 0; ti < size; ti++) {
    setFunc(6, ti, ti % 2 === 0);
    setFunc(ti, 6, ti % 2 === 0);
  }
  // Finder patterns and separators.
  var corners = [[0, 0], [size - 7, 0], [0, size - 7]];
  corners.forEach(function (corner) {
    for (var dy = -1; dy <= 7; dy++) {
      for (var dx = -1; dx <= 7; dx++) {
        var x = corner[0] + dx;
        var y = corner[1] + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        var dark = (dx >= 0 && dx <= 6 && (dy === 0 || dy === 6)) ||
          (dy >= 0 && dy <= 6 && (dx === 0 || dx === 6)) ||
          (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4);
        setFunc(x, y, dark);
      }
    }
  });
  // Alignment patterns.
  var align = TALKY_QR.ALIGN[version] || [];
  align.forEach(function (cx) {
    align.forEach(function (cy) {
      if ((cx === 6 && cy === 6) || (cx === 6 && cy === size - 7) || (cx === size - 7 && cy === 6)) return;
      for (var ay = -2; ay <= 2; ay++) {
        for (var ax = -2; ax <= 2; ax++) {
          setFunc(cx + ax, cy + ay, Math.max(Math.abs(ax), Math.abs(ay)) !== 1);
        }
      }
    });
  });

  // Format bits: EC level M = 00, mask 0.
  function drawFormatBits(mask) {
    var data = mask;
    var rem = data;
    for (var fi = 0; fi < 10; fi++) rem = ((rem << 1) ^ ((rem >>> 9) * 0x537)) & 0x3FF;
    var fbits = ((data << 10) | rem) ^ 0x5412;
    for (var a = 0; a <= 5; a++) setFunc(8, a, ((fbits >>> a) & 1) !== 0);
    setFunc(8, 7, ((fbits >>> 6) & 1) !== 0);
    setFunc(8, 8, ((fbits >>> 7) & 1) !== 0);
    setFunc(7, 8, ((fbits >>> 8) & 1) !== 0);
    for (var b = 9; b < 15; b++) setFunc(14 - b, 8, ((fbits >>> b) & 1) !== 0);
    for (var c = 0; c < 8; c++) setFunc(size - 1 - c, 8, ((fbits >>> c) & 1) !== 0);
    for (var d = 8; d < 15; d++) setFunc(8, size - 15 + d, ((fbits >>> d) & 1) !== 0);
    setFunc(8, size - 8, true);
  }
  drawFormatBits(0);

  // Version information (version 7 and up).
  if (version >= 7) {
    var vrem = version;
    for (var vi = 0; vi < 12; vi++) vrem = ((vrem << 1) ^ ((vrem >>> 11) * 0x1F25)) & 0xFFF;
    var vbits = (version << 12) | vrem;
    for (var vb = 0; vb < 18; vb++) {
      var bit = ((vbits >>> vb) & 1) !== 0;
      var va = size - 11 + (vb % 3);
      var vrow = Math.floor(vb / 3);
      setFunc(va, vrow, bit);
      setFunc(vrow, va, bit);
    }
  }

  // Data modules, zigzag from the bottom-right corner.
  var bitIndex = 0;
  for (var right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    var upward = (((right + 1) & 2) === 0);
    for (var vert = 0; vert < size; vert++) {
      for (var pair = 0; pair < 2; pair++) {
        var px = right - pair;
        var py = upward ? size - 1 - vert : vert;
        if (func[py][px]) continue;
        var valueBit = bitIndex < dataBits.length ? dataBits[bitIndex] : 0;
        bitIndex++;
        var invert = ((px + py) % 2 === 0); // mask 0
        modules[py][px] = (valueBit === 1) !== invert;
      }
    }
  }
  drawFormatBits(0);
  return modules;
}

/** Inline SVG QR code. No image URL, no external request. */
function talkyGatewayQrSvg_(text, pixelSize) {
  var matrix = talkyGatewayQrMatrix_(text);
  var size = matrix.length;
  var quiet = 4;
  var full = size + quiet * 2;
  var path = [];
  for (var y = 0; y < size; y++) {
    for (var x = 0; x < size; x++) {
      if (matrix[y][x]) path.push('M' + (x + quiet) + ',' + (y + quiet) + 'h1v1h-1z');
    }
  }
  var px = pixelSize || 280;
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + px + '" height="' + px +
    '" viewBox="0 0 ' + full + ' ' + full + '" shape-rendering="crispEdges" role="img" aria-label="QR tutor">' +
    '<rect width="' + full + '" height="' + full + '" fill="#FFFFFF"/>' +
    '<path d="' + path.join('') + '" fill="#000000"/></svg>';
}

/* -------------------- GOOGLE WALLET TUTOR PASS ---------------------------- */
/*
 * The tutor pass uses a NEW generic class under the same issuer as member passes:
 *   <issuerId>.talky_tutor_card
 * The member class in TALKY_WALLET_COURSE_CLASS_ID is never read, changed or reused.
 * Script properties used here (never logged, never returned, never put in HTML):
 *   TALKY_WALLET_ISSUER_ID
 *   TALKY_WALLET_COURSE_SERVICE_ACCOUNT_JSON
 * The save link is signed locally with RS256. No OAuth token is needed to save a pass.
 * OAuth is used only by the best-effort expire call in tutor.delete.
 */

var TALKY_WALLET_P2 = {
  CLASS_SUFFIX: '.talky_tutor_card',
  ISSUER_PROPERTY: 'TALKY_WALLET_ISSUER_ID',
  SERVICE_ACCOUNT_PROPERTY: 'TALKY_WALLET_COURSE_SERVICE_ACCOUNT_JSON',
  SCOPE: 'https://www.googleapis.com/auth/wallet_object.issuer',
  TOKEN_URL: 'https://oauth2.googleapis.com/token',
  API_BASE: 'https://walletobjects.googleapis.com/walletobjects/v1',
  SAVE_URL_PREFIX: 'https://pay.google.com/gp/v/save/',
  SQUARE_LOGO_URL: 'https://raw.githubusercontent.com/talky-english-community/talky-wallet-assets/main/assets/Talky_Wallet_Square_Logo_660x660.png',
  WIDE_LOGO_URL: 'https://raw.githubusercontent.com/talky-english-community/talky-wallet-assets/main/assets/Talky_Wallet_Wide_Logo_1280x400.png',
  INSTRUCTIONS: 'Show this card to an Admin for class check-in and check-out.'
};

/** Returns wallet config or null. The key stays inside this object and is never logged. */
function talkyGatewayP2WalletConfig_() {
  var props;
  try { props = PropertiesService.getScriptProperties(); } catch (propsErr) { return null; }
  var issuerId = talkyGatewayText_(props.getProperty(TALKY_WALLET_P2.ISSUER_PROPERTY));
  var raw = props.getProperty(TALKY_WALLET_P2.SERVICE_ACCOUNT_PROPERTY) || '';
  if (!/^\d{6,}$/.test(issuerId) || !raw) return null;
  var sa = null;
  try { sa = JSON.parse(raw); } catch (parseErr) { sa = null; }
  if (!sa || !sa.client_email || !sa.private_key) return null;
  return {
    issuerId: issuerId,
    classId: issuerId + TALKY_WALLET_P2.CLASS_SUFFIX,
    clientEmail: String(sa.client_email),
    privateKey: String(sa.private_key),
    privateKeyId: String(sa.private_key_id || '')
  };
}

/** Stable object id per tutor, for example 3388000000023210350.tutor_TUT_0002. */
function talkyGatewayP2WalletObjectId_(cfg, tutorId) {
  var safe = String(tutorId || '').toUpperCase().replace(/[^A-Z0-9]/g, '_');
  return cfg.issuerId + '.tutor_' + safe;
}

function talkyGatewayP2Base64Url_(value) {
  return Utilities.base64EncodeWebSafe(value).replace(/=+$/, '');
}

function talkyGatewayP2WalletHeader_(cfg) {
  var header = { alg: 'RS256', typ: 'JWT' };
  if (cfg.privateKeyId) header.kid = cfg.privateKeyId;
  return header;
}

/** Signs {header}.{claims} with RS256 and returns the compact JWT. */
function talkyGatewayP2WalletSign_(header, claims, privateKey) {
  var input = talkyGatewayP2Base64Url_(JSON.stringify(header)) + '.' + talkyGatewayP2Base64Url_(JSON.stringify(claims));
  var signature = Utilities.computeRsaSha256Signature(input, privateKey);
  return input + '.' + talkyGatewayP2Base64Url_(signature);
}

function talkyGatewayP2ServiceUrl_() {
  try { return ScriptApp.getService().getUrl() || ''; } catch (urlErr) { return ''; }
}

function talkyGatewayP2WalletOrigin_() {
  var match = /^(https?:\/\/[^\/]+)/i.exec(talkyGatewayP2ServiceUrl_());
  return match ? match[1] : 'https://script.google.com';
}

function talkyGatewayP2WalletImage_(uri, label) {
  return {
    sourceUri: { uri: uri },
    contentDescription: { defaultValue: { language: 'id', value: label } }
  };
}

/** JWT claims for one tutor generic pass. Class + object are inline; Wallet creates them on save. */
function talkyGatewayP2WalletClaims_(cfg, row, qrToken, nowSeconds) {
  var tutorId = talkyGatewayText_(row.Tutor_ID);
  var name = talkyGatewayText_(row.Tutor_Name) || tutorId;
  var role = talkyGatewayText_(row.Access_Role).toUpperCase() || 'TUTOR';
  var objectId = talkyGatewayP2WalletObjectId_(cfg, tutorId);
  var classDef = {
    id: cfg.classId,
    reviewStatus: 'UNDER_REVIEW',
    hexBackgroundColor: '#FFFFFF',
    logo: talkyGatewayP2WalletImage_(TALKY_WALLET_P2.SQUARE_LOGO_URL, 'Talky')
  };
  var objectDef = {
    id: objectId,
    classId: cfg.classId,
    state: 'ACTIVE',
    hexBackgroundColor: '#FFFFFF',
    logo: talkyGatewayP2WalletImage_(TALKY_WALLET_P2.SQUARE_LOGO_URL, 'Talky'),
    heroImage: talkyGatewayP2WalletImage_(TALKY_WALLET_P2.WIDE_LOGO_URL, 'Talky English Course'),
    cardTitle: { defaultValue: { language: 'id', value: 'Talky Tutor Card' } },
    header: { defaultValue: { language: 'id', value: name } },
    subheader: { defaultValue: { language: 'id', value: tutorId + ' • ' + role } },
    barcode: { type: 'QR_CODE', value: qrToken, alternateText: qrToken },
    textModulesData: [
      { id: 'instructions', header: 'Instructions', body: TALKY_WALLET_P2.INSTRUCTIONS },
      { id: 'tutor_id', header: 'Tutor ID', body: tutorId },
      { id: 'role', header: 'Role', body: role }
    ]
  };
  return {
    iss: cfg.clientEmail,
    aud: 'google',
    typ: 'savetowallet',
    iat: nowSeconds,
    origins: [talkyGatewayP2WalletOrigin_()],
    payload: { genericClasses: [classDef], genericObjects: [objectDef] }
  };
}

/**
 * Builds the Google Wallet save link. Read only: no sheet writes.
 * Public caller: payload.token (QR_Token). Signed-in caller: payload.tutorId.
 */
function talkyGatewayP2WalletPassLinkCore_(main, actor, payload) {
  var token = talkyGatewayText_(payload && payload.token);
  var tutorId = talkyGatewayText_(payload && payload.tutorId);
  var row = null;
  if (token) {
    if (talkyGatewayIsTestCode_(token)) {
      throw talkyGatewayP2Error_('TUTOR_TOKEN_NOT_FOUND', 'This card token is not known or the tutor is no longer active.');
    }
    talkyTutorBackendReadTable_(main.getSheetByName('Tutor_Profiles'), 1).rows.forEach(function (r) {
      var rowToken = talkyGatewayText_(r.QR_Token);
      if (rowToken && rowToken.toUpperCase() === token.toUpperCase()) row = r;
    });
    if (!row || !talkyTutorBackendIsTrue_(row.Active) || talkyGatewayIsTestCode_(row.Tutor_ID) ||
        talkyGatewayText_(row.Enrollment_Status).toUpperCase() === 'DELETED') {
      throw talkyGatewayP2Error_('TUTOR_TOKEN_NOT_FOUND', 'This card token is not known or the tutor is no longer active.');
    }
  } else if (tutorId) {
    if (!actor) throw talkyGatewayP2Error_('AUTH_REQUIRED', 'Card token is required.');
    if (talkyGatewayIsTestCode_(tutorId)) throw talkyGatewayP2Error_('TUTOR_NOT_FOUND', 'Tutor not found.');
    row = talkyGatewayP2FindTutorRow_(main, tutorId);
    if (!row) throw talkyGatewayP2Error_('TUTOR_NOT_FOUND', 'Tutor not found.');
    if (!talkyGatewayP2IsAdmin_(actor) && talkyGatewayText_(actor.Tutor_ID) !== talkyGatewayText_(row.Tutor_ID)) {
      throw talkyGatewayP2Error_('ROLE_FORBIDDEN', 'You can only open your own card.');
    }
    if (!talkyTutorBackendIsTrue_(row.Active) || talkyGatewayText_(row.Enrollment_Status).toUpperCase() === 'DELETED') {
      throw talkyGatewayP2Error_('TUTOR_INACTIVE', 'Tutor is inactive.');
    }
  } else {
    throw talkyGatewayP2Error_('TUTOR_TOKEN_REQUIRED', 'Card token or Tutor_ID is required.');
  }

  var cfg = talkyGatewayP2WalletConfig_();
  if (!cfg) throw talkyGatewayP2Error_('WALLET_NOT_CONFIGURED', 'Google Wallet is not configured on the server.');
  var qrToken = talkyGatewayText_(row.QR_Token);
  if (!qrToken) throw talkyGatewayP2Error_('QR_TOKEN_MISSING', 'This tutor has no QR_Token yet.');
  var claims = talkyGatewayP2WalletClaims_(cfg, row, qrToken, Math.floor(Date.now() / 1000));
  var jwt = talkyGatewayP2WalletSign_(talkyGatewayP2WalletHeader_(cfg), claims, cfg.privateKey);
  var objectId = talkyGatewayP2WalletObjectId_(cfg, talkyGatewayText_(row.Tutor_ID));
  return {
    ok: true,
    status: 'OK',
    tutorId: talkyGatewayText_(row.Tutor_ID),
    objectId: objectId,
    classId: cfg.classId,
    saveUrl: TALKY_WALLET_P2.SAVE_URL_PREFIX + jwt
  };
}

/**
 * Public top-level function for google.script.run from the wallet page.
 * No trailing underscore: google.script.run cannot call private (_) functions.
 * Returns { ok, saveUrl } or { ok:false, status, message }. Never returns secrets.
 */
function talkyGatewayWalletPassLink(token) {
  var started = Date.now();
  try {
    return talkyGatewayP2WalletPassLinkCore_(talkyTutorBackendGetMain_(), null, { token: talkyGatewayText_(token) });
  } catch (err) {
    if (err && err.talkyGatewayCode) {
      return { ok: false, status: err.talkyGatewayCode, message: err.message };
    }
    return { ok: false, status: 'WALLET_FAILED', message: 'Could not create the Google Wallet link. Try again or use Save card.' };
  } finally {
    console.log('action=wallet.passlink, ms=' + (Date.now() - started));
  }
}

/** OAuth access token for the service account. Used only by the expire call. */
function talkyGatewayP2WalletAccessToken_(cfg) {
  var now = Math.floor(Date.now() / 1000);
  var claims = {
    iss: cfg.clientEmail,
    scope: TALKY_WALLET_P2.SCOPE,
    aud: TALKY_WALLET_P2.TOKEN_URL,
    iat: now,
    exp: now + 3600
  };
  var assertion = talkyGatewayP2WalletSign_(talkyGatewayP2WalletHeader_(cfg), claims, cfg.privateKey);
  var response = UrlFetchApp.fetch(TALKY_WALLET_P2.TOKEN_URL, {
    method: 'post',
    payload: {
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: assertion
    },
    muteHttpExceptions: true
  });
  if (!response || response.getResponseCode() !== 200) return '';
  var body = {};
  try { body = JSON.parse(response.getContentText() || '{}'); } catch (parseErr) { body = {}; }
  return talkyGatewayText_(body.access_token);
}

/**
 * Best effort: set the tutor pass state to EXPIRED by REST.
 * Returns { attempted, expired }. Never throws. Missing object (404) is not an error.
 */
function talkyGatewayP2WalletExpirePass_(tutorId) {
  var cfg = talkyGatewayP2WalletConfig_();
  if (!cfg) return { attempted: false, expired: false };
  try {
    var objectId = talkyGatewayP2WalletObjectId_(cfg, tutorId);
    var accessToken = talkyGatewayP2WalletAccessToken_(cfg);
    if (!accessToken) return { attempted: true, expired: false };
    var url = TALKY_WALLET_P2.API_BASE + '/genericObject/' + encodeURIComponent(objectId);
    var headers = { Authorization: 'Bearer ' + accessToken };
    var getResponse = UrlFetchApp.fetch(url, { method: 'get', headers: headers, muteHttpExceptions: true });
    var getCode = getResponse ? getResponse.getResponseCode() : 0;
    if (getCode === 404) return { attempted: true, expired: false, missing: true };
    if (getCode < 200 || getCode >= 300) return { attempted: true, expired: false };
    var objectDef;
    try { objectDef = JSON.parse(getResponse.getContentText() || '{}'); } catch (parseErr) { return { attempted: true, expired: false }; }
    objectDef.state = 'EXPIRED';
    var putResponse = UrlFetchApp.fetch(url, {
      method: 'put',
      contentType: 'application/json',
      headers: headers,
      payload: JSON.stringify(objectDef),
      muteHttpExceptions: true
    });
    var putCode = putResponse ? putResponse.getResponseCode() : 0;
    return { attempted: true, expired: putCode >= 200 && putCode < 300 };
  } catch (walletErr) {
    Logger.log('TALKY_GATEWAY_WALLET_EXPIRE_FAILED');
    return { attempted: true, expired: false };
  }
}

/* ----------------------- WALLET CARD PAGE (GET) --------------------------- */

function talkyGatewayP2EscapeHtml_(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * GET hook. Returns null when the GET request is not a wallet card request,
 * so the existing doGet code can run as before.
 */
function talkyGatewayDoGet_(e) {
  var params = (e && e.parameter) || {};
  var token = talkyGatewayText_(params.wallet);
  if (!token) return null;
  return talkyGatewayP2WalletPage_(token);
}

/** Public QR card page for one tutor token. No Google login, no external request. */
function talkyGatewayP2WalletPage_(token) {
  var title = 'Talky Tutor Card';
  var style = 'font-family:Arial,Helvetica,sans-serif;background:#F6F7F4;color:#10231D;margin:0;padding:24px;text-align:center';
  var row = null;
  if (!talkyGatewayIsTestCode_(token)) {
    var main = talkyTutorBackendGetMain_();
    talkyTutorBackendReadTable_(main.getSheetByName('Tutor_Profiles'), 1).rows.forEach(function (r) {
      var rowToken = talkyGatewayText_(r.QR_Token);
      if (rowToken && rowToken.toUpperCase() === talkyGatewayText_(token).toUpperCase()) row = r;
    });
  }
  var html;
  if (!row || !talkyTutorBackendIsTrue_(row.Active) || talkyGatewayIsTestCode_(row.Tutor_ID)) {
    html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>' + title + '</title></head>' +
      '<body style="' + style + '"><h2>Card not found</h2>' +
      '<p>This card token is not known or the tutor is no longer active.</p></body></html>';
    return HtmlService.createHtmlOutput(html).setTitle(title);
  }
  var name = talkyGatewayText_(row.Tutor_Name);
  var tutorId = talkyGatewayText_(row.Tutor_ID);
  var role = talkyGatewayText_(row.Access_Role).toUpperCase();
  var tokenText = talkyGatewayText_(row.QR_Token);
  var qrSvg;
  try {
    qrSvg = talkyGatewayQrSvg_(tokenText, 280);
  } catch (qrErr) {
    Logger.log('TALKY_GATEWAY_QR_FAILED ' + String(qrErr && qrErr.message ? qrErr.message : qrErr));
    qrSvg = '<div style="padding:40px 0;color:#B00020">The QR code could not be created. Contact an Admin.</div>';
  }
  // The Google Wallet button and script show only when issuer + service account are set.
  var walletReady = !!talkyGatewayP2WalletConfig_();
  var walletPassScript = walletReady ? talkyGatewayP2WalletPassScript_(
    talkyGatewayP2JsString_(tokenText),
    talkyGatewayP2JsString_(talkyGatewayP2ServiceUrl_())
  ) : '';
  // The save-card script draws a PNG on a canvas. QR modules are read from the inline SVG path.
  var walletScript = talkyGatewayP2WalletScript_(
    talkyGatewayP2JsString_(name),
    talkyGatewayP2JsString_(tutorId),
    talkyGatewayP2JsString_(role),
    talkyGatewayP2JsString_(tokenText)
  );
  html = '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="referrer" content="no-referrer">' +
    '<title>' + title + ' - ' + talkyGatewayP2EscapeHtml_(name) + '</title></head>' +
    '<body style="' + style + '">' +
    '<div style="max-width:360px;margin:0 auto;background:#FFFFFF;border-radius:20px;padding:24px;box-shadow:0 2px 10px rgba(0,0,0,0.08)">' +
    '<div style="font-size:13px;letter-spacing:1px;color:#0F5C4B;font-weight:bold">TALKY CLASS MANAGER</div>' +
    '<h1 style="font-size:22px;margin:12px 0 4px">' + talkyGatewayP2EscapeHtml_(name) + '</h1>' +
    '<div style="font-size:14px;color:#5A6B64;margin-bottom:16px">' + talkyGatewayP2EscapeHtml_(tutorId) + ' &bull; ' + talkyGatewayP2EscapeHtml_(role) + '</div>' +
    '<div id="qrHost" style="display:inline-block;border:1px solid #E3E8E5;border-radius:12px;padding:8px;background:#FFFFFF;line-height:0">' + qrSvg + '</div>' +
    '<div style="font-size:14px;margin-top:14px;color:#10231D">Show this card to an Admin for class check-in and check-out.</div>' +
    '<div style="font-size:11px;margin-top:10px;color:#8A9A94;word-break:break-all">' + talkyGatewayP2EscapeHtml_(tokenText) + '</div>' +
    (walletReady ?
      '<button id="walletPass" type="button" style="margin-top:18px;width:100%;padding:14px 16px;border:2px solid #0F5C4B;border-radius:14px;background:#FFFFFF;color:#0F5C4B;font-size:16px;font-weight:bold;cursor:pointer">Add to Google Wallet</button>' +
      '<div id="walletMsg" style="font-size:12px;margin-top:8px;color:#5A6B64;min-height:16px"></div>' +
      '<div style="height:4px"></div>' : '') +
    '<button id="saveCard" type="button" style="margin-top:14px;width:100%;padding:14px 16px;border:0;border-radius:14px;background:#0F5C4B;color:#FFFFFF;font-size:16px;font-weight:bold;cursor:pointer">Save card</button>' +
    '<div style="font-size:12px;margin-top:8px;color:#5A6B64;line-height:1.5">The card image is saved as PNG. Save it to your gallery or wallet app on your phone.</div>' +
    '<div id="saveMsg" style="font-size:12px;margin-top:8px;color:#0F5C4B;min-height:16px"></div>' +
    '</div>' +
    '<script>' + walletScript + '</script>' +
    (walletReady ? '<script>' + walletPassScript + '</script>' : '') +
    '</body></html>';
  return HtmlService.createHtmlOutput(html).setTitle(title + ' - ' + name);
}

/** Safe JS string literal for the inline wallet script. */
function talkyGatewayP2JsString_(value) {
  return JSON.stringify(String(value === undefined || value === null ? '' : value)).replace(/</g, '\\u003c');
}

/**
 * Inline script for the wallet page. No network: the PNG is drawn on a canvas from the
 * inline QR SVG already in the page, then offered as a download.
 */
function talkyGatewayP2WalletScript_(jsName, jsTutorId, jsRole, jsToken) {
  return '(function(){' +
    'var NAME=' + jsName + ';var TUTOR_ID=' + jsTutorId + ';var ROLE=' + jsRole + ';var TOKEN=' + jsToken + ';' +
    'var btn=document.getElementById("saveCard");var msg=document.getElementById("saveMsg");' +
    'if(!btn){return;}' +
    'function draw(){' +
      'var svg=document.querySelector("#qrHost svg");' +
      'if(!svg){throw new Error("QR not found");}' +
      'var vb=(svg.getAttribute("viewBox")||"0 0 29 29").split(" ");' +
      'var fullW=parseFloat(vb[2]);var fullH=parseFloat(vb[3]);' +
      'var path=svg.querySelector("path");' +
      'var d=path?path.getAttribute("d"):"";' +
      'var canvas=document.createElement("canvas");canvas.width=1080;canvas.height=1350;' +
      'var ctx=canvas.getContext("2d");' +
      'ctx.fillStyle="#FFFFFF";ctx.fillRect(0,0,canvas.width,canvas.height);' +
      'ctx.fillStyle="#0F5C4B";ctx.font="bold 34px Arial,Helvetica,sans-serif";ctx.textAlign="center";' +
      'ctx.fillText("TALKY CLASS MANAGER",540,110);' +
      'ctx.fillStyle="#10231D";ctx.font="bold 64px Arial,Helvetica,sans-serif";' +
      'ctx.fillText(NAME,540,210);' +
      'ctx.fillStyle="#5A6B64";ctx.font="36px Arial,Helvetica,sans-serif";' +
      'ctx.fillText(TUTOR_ID+" \\u2022 "+ROLE,540,275);' +
      'var qrSize=760;var qrX=(canvas.width-qrSize)/2;var qrY=330;' +
      'ctx.fillStyle="#FFFFFF";ctx.fillRect(qrX-20,qrY-20,qrSize+40,qrSize+40);' +
      'ctx.strokeStyle="#E3E8E5";ctx.lineWidth=4;ctx.strokeRect(qrX-20,qrY-20,qrSize+40,qrSize+40);' +
      'var cell=qrSize/fullW;var cellH=qrSize/fullH;' +
      'var re=/M(\\d+),(\\d+)h1v1h-1z/g;var m;' +
      'ctx.fillStyle="#000000";' +
      'while((m=re.exec(d))!==null){ctx.fillRect(qrX+parseInt(m[1],10)*cell,qrY+parseInt(m[2],10)*cell,Math.ceil(cell),Math.ceil(cellH));}' +
      'ctx.fillStyle="#10231D";ctx.font="30px Arial,Helvetica,sans-serif";' +
      'ctx.fillText("Show this card to an Admin for class check-in and check-out.",540,1180);' +
      'ctx.fillStyle="#8A9A94";ctx.font="24px Arial,Helvetica,sans-serif";' +
      'ctx.fillText(TOKEN,540,1235);' +
      'return canvas;' +
    '}' +
    'btn.addEventListener("click",function(){' +
      'msg.textContent="";' +
      'try{' +
        'var canvas=draw();' +
        'var filename="Tutor-Card-"+String(TUTOR_ID).replace(/[^A-Za-z0-9-]/g,"")+".png";' +
        'if(canvas.toBlob){canvas.toBlob(function(blob){' +
          'if(!blob){msg.textContent="Could not create the card image.";return;}' +
          'var url=URL.createObjectURL(blob);var a=document.createElement("a");a.href=url;a.download=filename;' +
          'document.body.appendChild(a);a.click();document.body.removeChild(a);' +
          'setTimeout(function(){URL.revokeObjectURL(url);},5000);' +
          'msg.textContent="Card downloaded. If it does not show in your gallery, check the Download folder.";' +
        '},"image/png");}else{' +
          'var url2=canvas.toDataURL("image/png");var a2=document.createElement("a");a2.href=url2;a2.download=filename;' +
          'document.body.appendChild(a2);a2.click();document.body.removeChild(a2);' +
          'msg.textContent="Card downloaded. If it does not show in your gallery, check the Download folder.";' +
        '}' +
      '}catch(err){msg.textContent="Could not save the card: "+String(err&&err.message?err.message:err);}' +
    '});' +
  '})();';
}

/**
 * Inline script for the "Add to Google Wallet" button. It asks the gateway for the save
 * link (google.script.run first, same-origin fetch fallback), then opens pay.google.com.
 * A failure shows a short English error line and never touches the PNG save button.
 */
function talkyGatewayP2WalletPassScript_(jsToken, jsServiceUrl) {
  var failText = 'Could not open Google Wallet. Try again or use Save card.';
  return '(function(){' +
    'var TOKEN=' + jsToken + ';var API_URL=' + jsServiceUrl + ';' +
    'var btn=document.getElementById("walletPass");var msg=document.getElementById("walletMsg");' +
    'if(!btn){return;}' +
    'var busy=false;' +
    'function fail(text){busy=false;btn.disabled=false;msg.style.color="#B00020";msg.textContent=text||' + talkyGatewayP2JsString_(failText) + ';}' +
    'function open(url){' +
      'if(!url||!/^https:\\/\\/pay\\.google\\.com\\/gp\\/v\\/save\\//.test(url)){fail("Google Wallet link is not valid. Try again or use Save card.");return;}' +
      'msg.style.color="#0F5C4B";msg.textContent="Opening Google Wallet...";' +
      'try{window.location.href=url;}catch(err){fail(' + talkyGatewayP2JsString_(failText) + ');return;}' +
      'setTimeout(function(){if(busy){busy=false;btn.disabled=false;msg.style.color="#5A6B64";msg.textContent="If Google Wallet does not open, tap this button again or use Save card.";}},3000);' +
    '}' +
    'function done(res){' +
      'if(res&&res.ok&&res.saveUrl){open(res.saveUrl);return;}' +
      'fail(res&&res.message?res.message:' + talkyGatewayP2JsString_(failText) + ');' +
    '}' +
    'function start(){' +
      'if(busy){return;}busy=true;btn.disabled=true;msg.style.color="#5A6B64";msg.textContent="Preparing Google Wallet card...";' +
      'try{' +
        'if(window.google&&google.script&&google.script.run){' +
          'google.script.run.withSuccessHandler(done).withFailureHandler(function(){fail(' + talkyGatewayP2JsString_(failText) + ');}).talkyGatewayWalletPassLink(TOKEN);' +
        '}else if(typeof fetch==="function"&&API_URL){' +
          'fetch(API_URL,{method:"POST",headers:{"Content-Type":"text/plain;charset=utf-8"},body:JSON.stringify({action:"wallet.passlink",token:TOKEN})})' +
            '.then(function(r){return r.json();}).then(done).catch(function(){fail(' + talkyGatewayP2JsString_(failText) + ');});' +
        '}else{fail(' + talkyGatewayP2JsString_(failText) + ');}' +
      '}catch(err){fail(' + talkyGatewayP2JsString_(failText) + ');}' +
    '}' +
    'btn.addEventListener("click",start);' +
  '})();';
}

/* ====================== CLASS MANAGEMENT + BOOTSTRAP (v5) ================= */

var TALKY_GATEWAY_P2_CLASS_LEVELS = ['Talky Start', 'Talky Speak', 'Talky Boost'];
var TALKY_GATEWAY_P2_ACTIVE_ENROLL = ['ACTIVE', 'ENROLLED', 'CURRENT', 'IN_PROGRESS'];
var TALKY_GATEWAY_P2_TRANSFER_SHEET = 'Class_Transfers';
var TALKY_GATEWAY_P2_TRANSFER_COLUMNS = [
  'Transfer_ID', 'Member_ID', 'From_Class_ID', 'To_Class_ID', 'From_Level', 'To_Level',
  'Transfer_Type', 'Reason', 'Effective_Date', 'Moved_By', 'Moved_At'
];
// Per-request cache. Fill in talkyGatewayRequireUser_; reset in talkyGatewayP2PublicDispatch_.
var TALKY_GATEWAY_P2_PROFILE_CACHE = { main: null, rows: null };

/** English text for every error code the app may show. Keyed by status code. */
var TALKY_GATEWAY_P2_ERRORS = {
  ADMIN_REQUIRED: 'This action is for an active Admin or Owner only.',
  ALREADY_ENROLLED: 'Member is already enrolled in this class.',
  ATTENDANCE_RULE_AUTOMATIC: 'Aturan absensi diberikan otomatis saat scan kehadiran.',
  ATTENDANCE_NOT_FOUND: 'Attendance was processed but could not be read back from the Attendance sheet.',
  AUTH_REQUIRED: 'Card token is required.',
  CLASS_ACTIVE_STATUS_UNRESOLVED: 'Could not find the active Class_Status word in Classes. Nothing was changed.',
  CLASS_ALREADY_ACTIVE: 'This class is already active.',
  CLASS_ARCHIVE_STATUS_AMBIGUOUS: 'Classes uses more than one non-ACTIVE Class_Status word, so the archive word is unclear. Fix the Class_Status values in the sheet first. Nothing was changed.',
  CLASS_FULL: 'The target class capacity would be exceeded. Move fewer members or raise the capacity first.',
  CLASS_HAS_ACTIVE_SESSION: 'This class has a running session. End the session first, then delete the class.',
  CLASS_PROGRAM_LOCKED: 'Program cannot be changed while the class still has active members. Transfer the members to another class first.',
  CLASS_NOT_ACTIVE: 'The class is not ACTIVE.',
  CLASS_NOT_ASSIGNED: 'This class is not assigned to this tutor.',
  CLASS_NOT_FOUND: 'Class not found.',
  CLASS_REQUIRED: 'Class_ID is required.',
  CLASS_LEVEL_TRACK_MISMATCH: 'This level is not allowed for the program track in Tutor_Program_Levels.',
  CLASS_LEVEL_TRACK_MISSING: 'This track has no active levels in Tutor_Program_Levels.',
  CLASS_SESSION_ALREADY_ACTIVE: 'This class already has an active session. End the previous session first.',
  CLASS_TRACK_PROGRAM_AMBIGUOUS: 'This program is mapped to more than one active track in Tutor_Track_Program_Map.',
  CLASS_TRACK_PROGRAM_MISSING: 'This program is not mapped to an active track in Tutor_Track_Program_Map.',
  CLASS_TRACK_REQUIRED: 'This class has no Tutor_Track_ID or Program_ID. Edit the class and pick its program again.',
  CLASS_TUTOR_REQUIRED: 'This class has no tutor yet. Assign a tutor first.',
  CUSTOM_VALUE_NOT_WHOLE: 'XP and points must be whole numbers.',
  CUSTOM_VALUE_REQUIRED: 'Custom XP and points are required.',
  CUSTOM_VALUE_SIGN: 'The value does not match the rule sign (merit positive, demerit negative).',
  DUPLICATE_REQUEST: 'This request was already processed.',
  EMAIL_DUPLICATE: 'Email is already used by another tutor.',
  EMAIL_INVALID: 'Email format is not valid.',
  EMAIL_MISSING: 'Email is not available in the token.',
  EMAIL_NOT_VERIFIED: 'Google email is not verified.',
  ENROLL_FAILED: 'Enrollment failed.',
  GATEWAY_NOT_CONFIGURED: 'TALKY_GATEWAY_WEB_CLIENT_ID is not set in Script properties.',
  HEADER_MISSING: 'Sheet header not found: ',
  LEVEL_INVALID: 'Level must be at most 40 characters.',
  LIMIT_INVALID: 'limit must be a whole number of 1 or more.',
  MEMBER_ENROLLED: 'Member enrolled.',
  MEMBER_IDS_REQUIRED: 'Select at least one member.',
  MEMBER_LIMIT_EXCEEDED: 'At most 50 members per request.',
  MEMBER_NOT_ATTENDED: 'Member has not attended this session.',
  MEMBER_NOT_ELIGIBLE: 'Member is not eligible for this program.',
  MEMBER_NOT_FOUND: 'Member not found.',
  MEMBER_NOT_IN_CLASS: 'Member is not enrolled in this class.',
  MEMBER_PREFIX_MISSING: 'This program has no Member_Prefix yet.',
  MEMBER_REQUIRED: 'Member_ID is required.',
  MEMBER_TOKEN_NOT_FOUND: 'QR token is not a known Talky member.',
  MEMBER_TOKEN_REQUIRED: 'Member QR token is required.',
  NAME_INVALID: 'Tutor name must be 2 to 80 characters.',
  NOTES_TOO_LONG: 'Notes must be at most 500 characters.',
  OFFSET_INVALID: 'offset must be a whole number of 0 or more.',
  OWNER_PROTECTED: 'An Owner account cannot be deleted.',
  PHONE_INVALID: 'Phone number is not valid.',
  PLACEMENT_NOT_FOUND: 'Placement data not found.',
  PROCESSING_BUSY: 'The server is busy. Try again.',
  PROGRAM_NOT_FOUND: 'Program not found.',
  PROGRAM_REQUIRED: 'Program_ID is required.',
  QR_TOKEN_MISSING: 'This tutor has no QR_Token yet.',
  QR_TOO_LONG: 'Data is too long for a QR code.',
  REASON_REQUIRED: 'A reason is required (at least 3 characters).',
  REQUEST_KEY_INVALID: 'requestKey is not valid.',
  REQUEST_QUEUE_MISSING: 'Sheet Tutor_Action_Requests not found.',
  REVIEW_STATUS_INVALID: 'Review_Status must be PENDING, REVIEWED or NEEDS_REVIEW.',
  REWARD_NOT_FOUND: 'The reward was processed but could not be read back.',
  REWARD_RULE_NOT_UNIQUE: 'More than one reward rule matches this rule code.',
  ROLE_FORBIDDEN: 'You are not allowed to do this.',
  ROLE_INVALID: 'Role must be ADMIN, OWNER or TUTOR.',
  ROLE_NOT_ALLOWED: 'This account role cannot open the app.',
  RULE_FIXED_NO_CUSTOM: 'A fixed rule does not take custom XP or points.',
  RULE_NOT_FOUND: 'Reward rule not found or not active for this class track.',
  RULE_REQUIRED: 'Rule_Code is required.',
  SCORE_ABOVE_MAX: 'Raw_Score cannot be greater than Score_Max.',
  SCORE_INVALID: 'Raw_Score must be a number of 0 or more.',
  SCORE_MAX_INVALID: 'Score_Max must be a number greater than 0.',
  SELF_DEACTIVATE_FORBIDDEN: 'You cannot deactivate your own account.',
  SELF_DELETE_FORBIDDEN: 'You cannot delete your own account.',
  SELF_ROLE_FORBIDDEN: 'You cannot change your own account role.',
  SESSION_NOT_ACTIVE: 'Only an active session can record attendance or rewards.',
  SESSION_NOT_FOUND: 'Session not found.',
  SESSION_REQUIRED: 'Session_ID is required.',
  SHEET_MISSING: 'A required sheet is not available in staging. Check GATEWAY_SETUP.md.',
  TEST_DATE_INVALID: 'Test_Date must use the yyyy-MM-dd format.',
  TEST_MEMBER_BLOCKED: 'Test data (TST- or TEST) cannot be used.',
  TEST_TUTOR_BLOCKED: 'Test data (TST- or TEST) cannot be used.',
  TOKEN_AUDIENCE_MISMATCH: 'This login token is not for this app.',
  TOKEN_EXPIRED: 'The login token expired. Sign in again.',
  TRACK_INVALID: 'Track must be at most 40 characters.',
  TRACK_REQUIRED: 'Track_ID is required.',
  TUTOR_ATTENDANCE_CLOSED: 'This tutor already finished attendance in this class today.',
  TUTOR_ID_REQUIRED: 'Tutor_ID is required.',
  TUTOR_INACTIVE: 'Profile is inactive. Contact an Admin.',
  TUTOR_NOT_ASSIGNED: 'This tutor is not assigned to this class.',
  TUTOR_NOT_FOUND: 'Tutor not found.',
  TUTOR_PROFILE_NOT_UNIQUE: 'Profile not found or not unique for this Google account.',
  TUTOR_REQUIRED: 'Tutor_ID is required.',
  TUTOR_TOKEN_NOT_FOUND: 'This card token is not known or the tutor is no longer active.',
  TUTOR_TOKEN_REQUIRED: 'Tutor QR token is required.',
  UNAUTHENTICATED: 'Sign-in failed or expired. Sign in again.',
  UNSUPPORTED_ACTION: 'Unknown action.',
  WALLET_NOT_CONFIGURED: 'Google Wallet is not configured on the server.'
};

/** Hook target for the base gateway catch line: never return a Bahasa message to the app. */
/** Phase 2 errors are already English. The flag keeps their exact message at the catch hook. */
function talkyGatewayP2Error_(code, message) {
  var err = talkyGatewayError_(code, message);
  err.talkyGatewayEnglish = true;
  return err;
}

function talkyGatewayP2Message_(code, fallback) {
  var key = talkyGatewayText_(code).toUpperCase();
  if (TALKY_GATEWAY_P2_ERRORS[key]) return TALKY_GATEWAY_P2_ERRORS[key];
  return talkyGatewayText_(fallback) || 'The request failed. Try again.';
}

/* --------------------------- SHARED HELPERS ------------------------------- */

function talkyGatewayP2ReadTable_(main, sheetName) {
  var sheet = main.getSheetByName(sheetName);
  if (!sheet) return { sheet: null, headers: [], rows: [] };
  var table = talkyTutorBackendReadTable_(sheet, 1) || {};
  return { sheet: sheet, headers: table.headers || [], rows: table.rows || [] };
}

/** Tutor_Profiles rows. Reuses the rows read by talkyGatewayRequireUser_ in this request. */
function talkyGatewayP2ProfilesRows_(main) {
  var cache = TALKY_GATEWAY_P2_PROFILE_CACHE;
  if (cache && cache.main === main && cache.rows) return cache.rows;
  return talkyGatewayP2ReadTable_(main, 'Tutor_Profiles').rows;
}

function talkyGatewayP2ActiveEnrollCounts_(enrollRows) {
  var counts = {};
  (enrollRows || []).forEach(function (row) {
    var status = talkyGatewayText_(row.Enrollment_Status).toUpperCase();
    if (TALKY_GATEWAY_P2_ACTIVE_ENROLL.indexOf(status) === -1) return;
    var classId = talkyGatewayText_(row.Class_ID);
    var memberId = talkyGatewayText_(row.Member_ID || row.ID);
    if (!classId || !memberId || talkyGatewayIsTestCode_(memberId)) return;
    counts[classId] = (counts[classId] || 0) + 1;
  });
  return counts;
}

/**
 * Real members of a class: active Class_Enrollments rows UNION Members.Class_ID rows.
 * Reuses both existing membership sources; no parallel table is created.
 */
function talkyGatewayP2ClassMemberIds_(classId, enrollRows, memberRows) {
  var seen = {};
  var ids = [];
  (enrollRows || []).forEach(function (row) {
    if (talkyGatewayText_(row.Class_ID) !== classId) return;
    var status = talkyGatewayText_(row.Enrollment_Status).toUpperCase();
    if (TALKY_GATEWAY_P2_ACTIVE_ENROLL.indexOf(status) === -1) return;
    var memberId = talkyGatewayText_(row.Member_ID || row.ID);
    if (!memberId || talkyGatewayIsTestCode_(memberId) || seen[memberId]) return;
    seen[memberId] = true;
    ids.push(memberId);
  });
  (memberRows || []).forEach(function (row) {
    var member = talkyGatewayMemberOut_(row);
    if (member.Class_ID !== classId || !member.Active) return;
    if (!member.Member_ID || talkyGatewayIsTestCode_(member.Member_ID) || seen[member.Member_ID]) return;
    seen[member.Member_ID] = true;
    ids.push(member.Member_ID);
  });
  return ids;
}

function talkyGatewayP2NameMapFrom_(profileRows) {
  var names = {};
  var emails = {};
  (profileRows || []).forEach(function (p) {
    var id = talkyGatewayText_(p.Tutor_ID);
    if (!id) return;
    names[id] = talkyGatewayText_(p.Tutor_Name);
    emails[id] = talkyGatewayText_(p.Login_Email).toLowerCase();
  });
  return { names: names, emails: emails };
}

/** Class_ID -> Tutor_ID from the given rows. Active assignment rows win over Classes.Tutor_ID. */
function talkyGatewayP2ClassTutorMapFrom_(classRows, assignmentRows) {
  var map = {};
  (classRows || []).forEach(function (row) {
    var cid = talkyGatewayText_(row.Class_ID);
    if (cid && talkyGatewayText_(row.Tutor_ID)) map[cid] = talkyGatewayText_(row.Tutor_ID);
  });
  (assignmentRows || []).forEach(function (row) {
    var cid = talkyGatewayText_(row.Class_ID);
    if (talkyGatewayP2AssignmentStatus_(row) === 'ACTIVE' && cid && talkyGatewayText_(row.Tutor_ID)) map[cid] = talkyGatewayText_(row.Tutor_ID);
  });
  return map;
}

function talkyGatewayP2AssignedFrom_(classRows, assignmentRows, tutorId) {
  var id = talkyGatewayText_(tutorId);
  var ids = [];
  if (!id) return ids;
  var map = talkyGatewayP2ClassTutorMapFrom_(classRows, assignmentRows);
  Object.keys(map).forEach(function (cid) {
    if (map[cid] === id && ids.indexOf(cid) === -1) ids.push(cid);
  });
  return ids;
}

function talkyGatewayP2ClassOutFromRow_(row, counts, tutorMap, names) {
  var classId = talkyGatewayText_(row.Class_ID);
  var tutorId = tutorMap[classId] || '';
  return {
    Class_ID: classId,
    Class_Name: talkyGatewayText_(row.Class_Name),
    Level: talkyGatewayText_(row.Level),
    Program: talkyGatewayText_(row.Program),
    Program_ID: talkyGatewayText_(row.Program_ID),
    Tutor_Track_ID: talkyGatewayText_(row.Tutor_Track_ID),
    Class_Status: talkyGatewayText_(row.Class_Status).toUpperCase(),
    Enrollment_Count: counts[classId] || 0,
    Tutor_ID: tutorId,
    Tutor_Name: tutorId ? (names.names[tutorId] || '') : '',
    Tutor_Email: tutorId ? (names.emails[tutorId] || '') : ''
  };
}

/** Known levels = the three Talky levels + every Level value that already exists in Classes. */
function talkyGatewayP2KnownLevels_(classRows) {
  var out = TALKY_GATEWAY_P2_CLASS_LEVELS.slice();
  (classRows || []).forEach(function (row) {
    var level = talkyGatewayText_(row.Level);
    if (level && out.indexOf(level) === -1) out.push(level);
  });
  return out;
}

function talkyGatewayP2MatchLevel_(known, raw) {
  var wanted = talkyGatewayText_(raw).toLowerCase();
  if (!wanted) return '';
  for (var i = 0; i < known.length; i++) {
    if (String(known[i]).toLowerCase() === wanted) return known[i];
  }
  return '';
}

/** 0 = Talky Start, 1 = Talky Speak, 2 = Talky Boost, -1 = other level. */
function talkyGatewayP2LevelRank_(level) {
  var wanted = talkyGatewayText_(level).toLowerCase();
  for (var i = 0; i < TALKY_GATEWAY_P2_CLASS_LEVELS.length; i++) {
    if (TALKY_GATEWAY_P2_CLASS_LEVELS[i].toLowerCase() === wanted) return i;
  }
  return -1;
}

/** Inactive status word already used in Classes. Falls back to INACTIVE when none exists. */
function talkyGatewayP2ArchiveStatus_(classRows) {
  var counts = {};
  (classRows || []).forEach(function (row) {
    var status = talkyGatewayText_(row.Class_Status).toUpperCase();
    if (!status || status === 'ACTIVE') return;
    counts[status] = (counts[status] || 0) + 1;
  });
  var preferred = ['ARCHIVED', 'DELETED', 'INACTIVE', 'CLOSED', 'CANCELLED', 'CANCELED'];
  for (var i = 0; i < preferred.length; i++) {
    if (counts[preferred[i]]) return preferred[i];
  }
  var best = '';
  var bestCount = 0;
  Object.keys(counts).forEach(function (key) {
    if (counts[key] > bestCount) { best = key; bestCount = counts[key]; }
  });
  return best || 'INACTIVE';
}

/* -------------------- TRACK / PROGRAM / LEVEL RULES ----------------------- */

/** True when a config row is active. A missing or blank Active column counts as active. */
function talkyGatewayP2RowActive_(row) {
  if (!row) return false;
  var keys = Object.keys(row);
  for (var i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() !== 'active') continue;
    var raw = row[keys[i]];
    if (raw === undefined || raw === null || String(raw).trim() === '') return true;
    return talkyTutorBackendIsTrue_(raw);
  }
  return true;
}

/** Upper-case text with single spaces, for case-insensitive comparisons. */
function talkyGatewayP2Norm_(value) {
  return talkyGatewayText_(value).replace(/\s+/g, ' ').toUpperCase();
}

/** Active tracks mapped to one Program_ID in Tutor_Track_Program_Map. */
function talkyGatewayP2TracksForProgram_(main, programId) {
  var wanted = talkyGatewayP2Norm_(programId);
  var tracks = [];
  talkyGatewayP2ReadTable_(main, 'Tutor_Track_Program_Map').rows.forEach(function (row) {
    if (!talkyGatewayP2RowActive_(row)) return;
    var pid = talkyGatewayP2Norm_(talkyGatewayPick_(row, ['Program_ID', 'Program']));
    if (!pid || pid !== wanted) return;
    var trackId = talkyGatewayText_(talkyGatewayPick_(row, ['Track_ID', 'Tutor_Track_ID']));
    if (!trackId) return;
    if (tracks.map(talkyGatewayP2Norm_).indexOf(talkyGatewayP2Norm_(trackId)) === -1) tracks.push(trackId);
  });
  return tracks;
}

/** One active track for a program. Refuses a missing or ambiguous mapping. */
function talkyGatewayP2TrackForProgram_(main, programId) {
  var tracks = talkyGatewayP2TracksForProgram_(main, programId);
  if (tracks.length === 0) {
    throw talkyGatewayP2Error_('CLASS_TRACK_PROGRAM_MISSING',
      'Program ' + talkyGatewayText_(programId) + ' is not mapped to an active track in Tutor_Track_Program_Map. Add the program to a track first.');
  }
  if (tracks.length > 1) {
    throw talkyGatewayP2Error_('CLASS_TRACK_PROGRAM_AMBIGUOUS',
      'Program ' + talkyGatewayText_(programId) + ' is mapped to more than one active track in Tutor_Track_Program_Map. Keep one active row per program.');
  }
  return tracks[0];
}

/** Active level names for one track from Tutor_Program_Levels. */
function talkyGatewayP2LevelsForTrack_(main, trackId) {
  var wanted = talkyGatewayP2Norm_(trackId);
  var table = talkyGatewayP2ReadTable_(main, 'Tutor_Program_Levels');
  if (!table.sheet) {
    throw talkyGatewayP2Error_('CLASS_LEVEL_TRACK_MISSING',
      "Sheet 'Tutor_Program_Levels' is not available in staging. Add it with columns Track_ID, Level and Active first.");
  }
  var levels = [];
  table.rows.forEach(function (row) {
    if (!talkyGatewayP2RowActive_(row)) return;
    if (talkyGatewayP2Norm_(talkyGatewayPick_(row, ['Track_ID', 'Tutor_Track_ID'])) !== wanted) return;
    var level = talkyGatewayText_(talkyGatewayPick_(row, ['Level', 'Level_Name']));
    if (!level) return;
    if (levels.map(talkyGatewayP2Norm_).indexOf(talkyGatewayP2Norm_(level)) === -1) levels.push(level);
  });
  if (levels.length === 0) {
    throw talkyGatewayP2Error_('CLASS_LEVEL_TRACK_MISSING',
      'Track ' + talkyGatewayText_(trackId) + ' has no active levels in Tutor_Program_Levels. Add the levels for this track first.');
  }
  return levels;
}

/**
 * Track + level check shared by class.create and class.update.
 * The program must have one active track in Tutor_Track_Program_Map, and the level
 * must be an active level of that track in Tutor_Program_Levels. The track comes from
 * the program map, never from Tutor_Profiles, and is never empty.
 */
function talkyGatewayP2ClassTrackAndLevel_(main, programId, level) {
  var trackId = talkyGatewayP2TrackForProgram_(main, programId);
  var levels = talkyGatewayP2LevelsForTrack_(main, trackId);
  var wanted = talkyGatewayP2Norm_(level);
  var found = false;
  levels.forEach(function (item) { if (talkyGatewayP2Norm_(item) === wanted) found = true; });
  if (!found) {
    throw talkyGatewayP2Error_('CLASS_LEVEL_TRACK_MISMATCH',
      'Level "' + talkyGatewayText_(level) + '" is not allowed for track ' + trackId + ' in Tutor_Program_Levels. Allowed: ' + levels.join(', ') + '.');
  }
  return { trackId: trackId, level: level };
}

/* -------------------- CLASS CONTEXT / MEMBER ELIGIBILITY ------------------ */

/**
 * Class context for Tambah Murid. Requires Tutor_Track_ID and Program_ID on the class row.
 * Returns { classId, klass, trackId, program }. Used by members.available and by the
 * Code.gs hook (talkyTutorBackendResolveClassContext_ can delegate here).
 */
function talkyGatewayP2ResolveClassContext_(main, klass) {
  var classId = talkyGatewayText_(klass && klass.Class_ID);
  var trackId = talkyGatewayText_(klass && klass.Tutor_Track_ID);
  var programId = talkyGatewayText_(klass && klass.Program_ID);
  if (!trackId || !programId) {
    throw talkyGatewayP2Error_('CLASS_TRACK_REQUIRED',
      'Class ' + (classId || '(unknown)') + ' has no Tutor_Track_ID or Program_ID. Edit the class and pick its program again.');
  }
  var program = talkyGatewayFindRow_(talkyGatewayRequireRows_(main, 'Programs'), ['Program_ID'], programId);
  if (!program) throw talkyGatewayP2Error_('PROGRAM_NOT_FOUND', 'Program not found.');
  return { classId: classId, klass: klass, trackId: trackId, program: program };
}

/** Accepts a Programs row or a plain program name. */
function talkyGatewayP2ProgramInfo_(program) {
  if (typeof program === 'string') return { Program_ID: '', Program_Name: program, Program_Type: '' };
  return program || {};
}

/** Holiday programs may use a period in the enrollment program name. */
function talkyGatewayP2IsHolidayProgram_(program) {
  var info = talkyGatewayP2ProgramInfo_(program);
  var type = talkyGatewayP2Norm_(info.Program_Type);
  var name = talkyGatewayP2Norm_(talkyGatewayPick_(info, ['Program_Name', 'Program']));
  return type.indexOf('HOLIDAY') !== -1 || name.indexOf('HOLIDAY') !== -1;
}

/**
 * True when an Enrollments row belongs to this program.
 * Regular programs need the exact program name or the Program_ID.
 * Holiday programs (Program_Type or name contains HOLIDAY) also accept the period name,
 * for example "TALKY HOLIDAY DAY CAMP — Periode 2 — 28–30 Desember 2026".
 */
function talkyGatewayP2EnrollmentMatchesProgram_(row, program) {
  var info = talkyGatewayP2ProgramInfo_(program);
  var programId = talkyGatewayP2Norm_(info.Program_ID);
  var programName = talkyGatewayP2Norm_(talkyGatewayPick_(info, ['Program_Name', 'Program']));
  var rowProgramId = talkyGatewayP2Norm_(row && row.Program_ID);
  if (programId && rowProgramId && rowProgramId === programId) return true;
  var raw = talkyGatewayP2Norm_(talkyGatewayPick_(row || {}, ['Program', 'Program_Name', 'Program_Snapshot']));
  if (!raw) return false;
  if (programName && raw === programName) return true;
  if (programId && raw === programId) return true;
  if (!programName || !talkyGatewayP2IsHolidayProgram_(info)) return false;
  if (raw.indexOf(programName) !== 0) return false;
  var rest = raw.slice(programName.length).replace(/^\s+/, '');
  if (!rest) return true;
  return /^[—–\-|:(\/,]/.test(rest) || rest.indexOf('PERIODE') === 0;
}

var TALKY_GATEWAY_P2_CLOSED_ENROLL = ['DELETED', 'CANCELLED', 'CANCELED', 'REJECTED', 'REFUNDED', 'EXPIRED', 'FAILED', 'REMOVED'];

/**
 * Payment rule, the same for members.available and ENROLL_MEMBER:
 *  - PAID_IN_FULL is eligible unless the enrollment status is closed/deleted. This
 *    includes PENDING_PAYMENT_VERIFICATION: the payment is complete, only the old
 *    workflow status is still pending.
 *  - DP_VERIFIED is eligible only with an active enrollment status (existing rule).
 *  - Every other payment status is not eligible.
 */
function talkyGatewayP2EnrollmentPaid_(row) {
  var enrollment = talkyGatewayP2Norm_(row && row.Enrollment_Status);
  var payment = talkyGatewayP2Norm_(row && row.Payment_Status);
  if (TALKY_GATEWAY_P2_CLOSED_ENROLL.indexOf(enrollment) !== -1) return false;
  if (payment === 'PAID_IN_FULL') return true;
  if (payment === 'DP_VERIFIED') return TALKY_GATEWAY_P2_ACTIVE_ENROLL.indexOf(enrollment) !== -1;
  return false;
}

/** True when the member is ACTIVE and has a paid Enrollments row for this program. */
function talkyGatewayP2MemberEligibleInProgram_(enrollmentRows, memberRow, program) {
  var memberId = talkyGatewayText_(talkyGatewayPick_(memberRow || {}, ['Member_ID']));
  if (!memberId || talkyGatewayIsTestCode_(memberId)) return false;
  if (talkyGatewayText_(memberRow && memberRow.Member_Status).toUpperCase() !== 'ACTIVE') return false;
  var wanted = talkyGatewayP2Norm_(memberId);
  return (enrollmentRows || []).some(function (row) {
    var rowMember = talkyGatewayP2Norm_(talkyGatewayPick_(row || {}, ['Member_ID', 'ID']));
    if (rowMember !== wanted) return false;
    return talkyGatewayP2EnrollmentMatchesProgram_(row, program) && talkyGatewayP2EnrollmentPaid_(row);
  });
}

/**
 * Eligibility check with the same contract as the Code.gs function:
 * (main, memberRow, program) and throws when the member is not eligible.
 * The Code.gs function can delegate to this one so ENROLL_MEMBER uses the same rules.
 */
function talkyGatewayP2AssertMemberProgramEligible_(main, memberRow, program) {
  var table = talkyGatewayP2ReadTable_(main, 'Enrollments');
  if (!table.sheet) {
    throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Enrollments' is not available in staging.");
  }
  if (!talkyGatewayP2MemberEligibleInProgram_(table.rows, memberRow, program)) {
    throw talkyGatewayP2Error_('MEMBER_NOT_ELIGIBLE', 'Member is not eligible for this program.');
  }
  return true;
}

/** ACTIVE Class_Enrollments rows of one member whose class belongs to this program. */
function talkyGatewayP2ActiveClassEnrollments_(classRows, enrollRows, memberId, programId) {
  var classProgram = {};
  (classRows || []).forEach(function (row) {
    var cid = talkyGatewayText_(row && row.Class_ID);
    if (cid) classProgram[cid] = talkyGatewayText_(row.Program_ID);
  });
  var wantedMember = talkyGatewayP2Norm_(memberId);
  var wantedProgram = talkyGatewayP2Norm_(programId);
  var out = [];
  (enrollRows || []).forEach(function (row) {
    if (talkyGatewayP2Norm_(talkyGatewayPick_(row || {}, ['Member_ID', 'ID'])) !== wantedMember) return;
    var status = talkyGatewayText_(row.Enrollment_Status).toUpperCase();
    if (TALKY_GATEWAY_P2_ACTIVE_ENROLL.indexOf(status) === -1) return;
    var cid = talkyGatewayText_(row.Class_ID);
    if (!cid) return;
    var pid = classProgram[cid] || talkyGatewayText_(row.Program_ID);
    if (talkyGatewayP2Norm_(pid) !== wantedProgram) return;
    out.push(row);
  });
  return out;
}

/** Same as above, reading the sheets. Kept as a separate function for the Code.gs hook. */
function talkyGatewayP2ActiveClassEnrollmentsForProgram_(main, memberId, programId) {
  return talkyGatewayP2ActiveClassEnrollments_(
    talkyGatewayP2ReadTable_(main, 'Classes').rows,
    talkyGatewayP2ReadTable_(main, 'Class_Enrollments').rows,
    memberId,
    programId
  );
}

/**
 * members.available with the phase-2 rules. Does not call the Code.gs context or
 * eligibility functions: class track/program come from Classes, eligibility and the
 * holiday period rule come from this file. Same output shape as the base gateway.
 */
function talkyGatewayP2ListAvailableMembers_(main, payload) {
  var classId = talkyGatewayText_(payload && payload.classId);
  if (!classId) throw talkyGatewayP2Error_('CLASS_REQUIRED', 'Class_ID is required.');
  var classesTable = talkyGatewayP2ReadTable_(main, 'Classes');
  if (!classesTable.sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Classes' is not available in staging.");
  var klass = talkyGatewayFindRow_(classesTable.rows, ['Class_ID'], classId);
  if (!klass) throw talkyGatewayP2Error_('CLASS_NOT_FOUND', 'Class not found.');
  if (talkyGatewayText_(klass.Class_Status).toUpperCase() !== 'ACTIVE') {
    throw talkyGatewayP2Error_('CLASS_NOT_ACTIVE', 'The class is not ACTIVE.');
  }
  var context = talkyGatewayP2ResolveClassContext_(main, klass);
  var enrollmentTable = talkyGatewayP2ReadTable_(main, 'Enrollments');
  if (!enrollmentTable.sheet) {
    throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Enrollments' is not available in staging.");
  }
  var classEnrollTable = talkyGatewayP2ReadTable_(main, 'Class_Enrollments');
  var placements = talkyGatewayLatestPlacements_(main);
  var transferHintCount = 0;
  var members = [];
  talkyGatewayRequireRows_(main, 'Members').forEach(function (row) {
    if (!talkyGatewayP2MemberEligibleInProgram_(enrollmentTable.rows, row, context.program)) return;
    var memberId = talkyGatewayText_(talkyGatewayPick_(row, ['Member_ID']));
    var active = talkyGatewayP2ActiveClassEnrollments_(classesTable.rows, classEnrollTable.rows, memberId, context.program.Program_ID);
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

/* ------------------------------ BOOTSTRAP --------------------------------- */

/**
 * ONE call for the first paint after login: profile, role-scoped classes, dashboard
 * numbers, sessions and (admin only) tutors. Each sheet is read once; Tutor_Profiles
 * rows come from the cache filled by talkyGatewayRequireUser_.
 */
function talkyGatewayP2Bootstrap_(main, actor) {
  var profilesRows = talkyGatewayP2ProfilesRows_(main);
  var classesTable = talkyGatewayP2ReadTable_(main, 'Classes');
  if (!classesTable.sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Classes' is not available in staging.");
  var sessionsTable = talkyGatewayP2ReadTable_(main, 'Sessions');
  if (!sessionsTable.sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Sessions' is not available in staging.");
  var enrollTable = talkyGatewayP2ReadTable_(main, 'Class_Enrollments');
  var assignmentTable = talkyGatewayP2ReadTable_(main, 'Tutor_Class_Assignments');
  var admin = talkyGatewayP2IsAdmin_(actor);
  var counts = talkyGatewayP2ActiveEnrollCounts_(enrollTable.rows);
  var tutorMap = talkyGatewayP2ClassTutorMapFrom_(classesTable.rows, assignmentTable.rows);
  var names = talkyGatewayP2NameMapFrom_(profilesRows);

  var classRows = classesTable.rows.filter(function (row) {
    var id = talkyGatewayText_(row.Class_ID);
    return id !== '' && !talkyGatewayIsTestCode_(id);
  });
  var allowed = admin ? null : talkyGatewayP2AssignedFrom_(classRows, assignmentTable.rows, actor && actor.Tutor_ID);
  var classNames = {};
  classRows.forEach(function (row) {
    classNames[talkyGatewayText_(row.Class_ID)] = talkyGatewayText_(row.Class_Name);
  });
  var classesOut = classRows
    .filter(function (row) { return talkyGatewayText_(row.Class_Status).toUpperCase() === 'ACTIVE'; })
    .filter(function (row) { return !allowed || allowed.indexOf(talkyGatewayText_(row.Class_ID)) !== -1; })
    .map(function (row) { return talkyGatewayP2ClassOutFromRow_(row, counts, tutorMap, names); });
  // Archived (non-ACTIVE) classes: ADMIN/OWNER only, for the Archived list and Unarchive button.
  // Active pickers never read this list.
  var archivedOut = admin ? classRows
    .filter(function (row) {
      var status = talkyGatewayText_(row.Class_Status).toUpperCase();
      return status !== '' && status !== 'ACTIVE';
    })
    .map(function (row) { return talkyGatewayP2ClassOutFromRow_(row, counts, tutorMap, names); })
    .sort(function (a, b) { return a.Class_Name < b.Class_Name ? -1 : a.Class_Name > b.Class_Name ? 1 : 0; }) : [];

  var sessionsOut = sessionsTable.rows
    .filter(function (row) { return talkyGatewayText_(row.Session_ID) !== ''; })
    .map(function (row) {
      var classId = talkyGatewayText_(row.Class_ID);
      var tutorId = talkyGatewayText_(row.Tutor_ID);
      return talkyGatewaySessionOut_(row, classNames[classId] || '', names.names[tutorId] || '');
    })
    .filter(function (s) { return !allowed || allowed.indexOf(s.Class_ID) !== -1; })
    .sort(function (a, b) { return talkyGatewayTimeValue_(b) - talkyGatewayTimeValue_(a); });

  var tutorsOut = [];
  if (admin) {
    tutorsOut = profilesRows
      .filter(function (row) {
        var id = talkyGatewayText_(row.Tutor_ID);
        if (id === '' || talkyGatewayIsTestCode_(id)) return false;
        return talkyGatewayText_(row.Enrollment_Status).toUpperCase() !== 'DELETED';
      })
      .map(talkyGatewayP2TutorOut_)
      .sort(function (a, b) { return a.Tutor_ID < b.Tutor_ID ? -1 : a.Tutor_ID > b.Tutor_ID ? 1 : 0; });
  }

  var today = Utilities.formatDate(new Date(), TALKY_GATEWAY.TIMEZONE, 'yyyy-MM-dd');
  var todaySessions = sessionsOut.filter(function (s) { return String(s.Session_Date || '').indexOf(today) === 0; });
  var activeSessions = sessionsOut.filter(function (s) { return s.Session_Status === 'ACTIVE'; });
  return {
    ok: true,
    status: 'OK',
    profile: talkyGatewayP2TutorOut_(actor),
    dashboard: {
      tutorsTotal: tutorsOut.length,
      tutorsActive: tutorsOut.filter(function (t) { return t.Active; }).length,
      classesTotal: classesOut.length,
      classesActive: classesOut.filter(function (c) { return c.Class_Status === 'ACTIVE'; }).length,
      sessionsToday: todaySessions.length,
      activeSessions: activeSessions,
      todaySessions: todaySessions
    },
    classes: classesOut,
    archivedClasses: archivedOut,
    sessions: sessionsOut,
    tutors: tutorsOut
  };
}

/* ---------------------------- CLASS CREATE -------------------------------- */

/**
 * class.create: adds one new ACTIVE class row to Classes. ADMIN/OWNER only (dispatch check).
 * Same validation as class.update:
 *  - Class_Name required and unique among ACTIVE classes (case-insensitive),
 *  - Level must match the known levels (Talky Start/Speak/Boost + values already in Classes),
 *  - Program_ID must exist in Programs and be mapped to one active track in
 *    Tutor_Track_Program_Map; Level must be an active level of that track in
 *    Tutor_Program_Levels (so Tutor_Track_ID is never empty),
 *  - Capacity must be a whole number of 0 or more,
 *  - Tutor_ID optional; when filled it must be an active non-test tutor.
 * Class_ID follows the existing Class_ID form in the sheet (CLS-#### by default, at least 4 digits).
 * When a tutor is given, adds one ACTIVE Tutor_Class_Assignments row (note "Created by class.create").
 * Refuses test ids. Audit event ADMIN_CLASS_CREATE. Returns classId and klass.
 */
function talkyGatewayP2ClassCreate_(main, actor, payload) {
  // Tutor_Track_ID comes from Tutor_Track_Program_Map (by Program_ID), never from Tutor_Profiles.
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw talkyGatewayP2Error_('PROCESSING_BUSY', 'The server is busy. Try again.');
  try {
    var classesTable = talkyGatewayP2ReadTable_(main, 'Classes');
    if (!classesTable.sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Classes' is not available in staging.");
    var classesSheet = classesTable.sheet;

    // Class_Name: required, unique among ACTIVE classes (case-insensitive).
    var name = talkyGatewayText_(payload && (payload.name !== undefined ? payload.name : payload.className));
    if (!name) throw talkyGatewayP2Error_('CLASS_NAME_REQUIRED', 'Class name is required.');
    var duplicate = classesTable.rows.some(function (row) {
      var id = talkyGatewayText_(row.Class_ID);
      if (!id || talkyGatewayIsTestCode_(id)) return false;
      if (talkyGatewayText_(row.Class_Status).toUpperCase() !== 'ACTIVE') return false;
      return talkyGatewayText_(row.Class_Name).toLowerCase() === name.toLowerCase();
    });
    if (duplicate) throw talkyGatewayP2Error_('CLASS_NAME_DUPLICATE', 'Another active class already uses this name.');

    // Level: must match the known levels (Talky Start/Speak/Boost + values already in Classes).
    var knownLevels = talkyGatewayP2KnownLevels_(classesTable.rows);
    var level = talkyGatewayP2MatchLevel_(knownLevels, payload && payload.level);
    if (!level) {
      throw talkyGatewayP2Error_('LEVEL_INVALID', 'Level must be one of: ' + knownLevels.join(', ') + '.');
    }

    // Program: must exist in Programs.
    var programId = talkyGatewayText_(payload && (payload.programId !== undefined ? payload.programId : payload.program_id));
    if (!programId) throw talkyGatewayP2Error_('PROGRAM_REQUIRED', 'Program_ID is required.');
    var programsTable = talkyGatewayP2ReadTable_(main, 'Programs');
    var programRow = talkyGatewayFindRow_(programsTable.rows, ['Program_ID'], programId);
    if (!programRow) throw talkyGatewayP2Error_('PROGRAM_NOT_FOUND', 'Program not found.');
    var programName = talkyGatewayText_(programRow.Program_Name || programRow.Program);

    // Track + level: the program must be mapped to one active track in Tutor_Track_Program_Map,
    // and the level must be in Tutor_Program_Levels for that track. The track is never empty.
    var trackLevel = talkyGatewayP2ClassTrackAndLevel_(main, programId, level);
    var trackId = trackLevel.trackId;

    // Capacity: whole number of 0 or more.
    var capacityText = talkyGatewayText_(payload && payload.capacity);
    if (!/^\d+$/.test(capacityText)) throw talkyGatewayP2Error_('CAPACITY_INVALID', 'Capacity must be a whole number of 0 or more.');
    var capacity = Number(capacityText);

    // Tutor_ID: optional, must be an active, non-test tutor when filled.
    var tutorId = talkyGatewayText_(payload && payload.tutorId);
    var tutorRow = null;
    if (tutorId) {
      if (talkyGatewayIsTestCode_(tutorId)) throw talkyGatewayP2Error_('TUTOR_NOT_FOUND', 'Tutor not found.');
      tutorRow = talkyGatewayFindRow_(talkyGatewayP2ProfilesRows_(main), ['Tutor_ID'], tutorId);
      if (!tutorRow) throw talkyGatewayP2Error_('TUTOR_NOT_FOUND', 'Tutor not found.');
      if (!talkyTutorBackendIsTrue_(tutorRow.Active)) throw talkyGatewayP2Error_('TUTOR_INACTIVE', 'Tutor is inactive.');
    }

    var assignmentTable = talkyGatewayP2ReadTable_(main, 'Tutor_Class_Assignments');
    if (tutorId && !assignmentTable.sheet) {
      throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Tutor_Class_Assignments' is not available in staging.");
    }

    // Class_Status: the ACTIVE word the sheet already uses, else ACTIVE.
    var activeWord = 'ACTIVE';
    classesTable.rows.forEach(function (row) {
      var id = talkyGatewayText_(row.Class_ID);
      if (!id || talkyGatewayIsTestCode_(id)) return;
      if (talkyGatewayText_(row.Class_Status).toUpperCase() === 'ACTIVE') activeWord = 'ACTIVE';
    });

    // Class_ID: next number in the existing Class_ID form. Default CLS-0001 (at least 4 digits).
    var classId = talkyGatewayP2NextClassId_(classesTable.rows);
    if (talkyGatewayIsTestCode_(classId)) {
      throw talkyGatewayP2Error_('TEST_MEMBER_BLOCKED', 'Test data (TST- or TEST) cannot be used.');
    }

    var now = new Date();
    var headers = classesTable.headers.slice();
    if (headers.indexOf('Updated_At') === -1) {
      classesSheet.getRange(1, headers.length + 1, 1, 1).setValues([['Updated_At']]);
      headers.push('Updated_At');
    }
    var record = {
      Class_ID: classId,
      Class_Name: name,
      Level: level,
      Program: programName,
      Program_ID: programId,
      Capacity: capacity,
      Tutor_ID: tutorId,
      Class_Status: activeWord,
      Created_At: now,
      Tutor_Track_ID: trackId,
      Updated_At: now
    };
    talkyGatewayAppendByHeader_(classesSheet, headers, record);

    // One ACTIVE assignment row, only when a tutor is given.
    var assignmentId = '';
    if (tutorId) {
      assignmentId = talkyGatewayP2NextNumericId_(assignmentTable.rows, 'Assignment_ID', 'TCA-', 4);
      talkyGatewayAppendByHeader_(assignmentTable.sheet, assignmentTable.headers, {
        Assignment_ID: assignmentId,
        Tutor_ID: tutorId,
        Class_ID: classId,
        Assignment_Status: 'ACTIVE',
        Assigned_By: String(actor.Login_Email || '').trim().toLowerCase(),
        Assigned_At: now,
        Ended_At: '',
        Notes: 'Created by class.create'
      });
      assignmentTable.rows.push({
        Assignment_ID: assignmentId, Tutor_ID: tutorId, Class_ID: classId, Assignment_Status: 'ACTIVE', Ended_At: ''
      });
    }

    talkyGatewayAudit_(main, actor, 'ADMIN_CLASS_CREATE', tutorId || '', 'COMPLETED', {
      classId: classId,
      name: name,
      level: level,
      programId: programId,
      trackId: trackId,
      capacity: capacity,
      tutorId: tutorId,
      assignmentId: assignmentId
    });

    var counts = {};
    var tutorMap = {};
    if (tutorId) tutorMap[classId] = tutorId;
    var names = talkyGatewayP2NameMapFrom_(talkyGatewayP2ProfilesRows_(main));
    return {
      ok: true,
      status: 'OK',
      classId: classId,
      klass: talkyGatewayP2ClassOutFromRow_(record, counts, tutorMap, names)
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Next Class_ID in the form already used in Classes. Takes the most common
 * prefix before a numeric suffix (for example CLS- or CLS_) and returns the next
 * number with at least 4 digits. Falls back to CLS- when no numeric id exists.
 */
function talkyGatewayP2NextClassId_(rows) {
  var counts = {};
  var prefix = '';
  (rows || []).forEach(function (row) {
    var id = talkyGatewayText_(row.Class_ID);
    if (!id || talkyGatewayIsTestCode_(id)) return;
    var match = /^([A-Za-z][A-Za-z0-9]*[-_])(\d+)$/.exec(id);
    if (!match) return;
    var key = match[1].toUpperCase();
    counts[key] = (counts[key] || 0) + 1;
    if (!prefix || counts[key] > counts[prefix]) prefix = key;
  });
  if (!prefix) prefix = 'CLS-';
  return talkyGatewayP2NextNumericId_(rows, 'Class_ID', prefix, 4);
}

/* ---------------------------- CLASS UPDATE -------------------------------- */

function talkyGatewayP2ClassUpdate_(main, actor, payload) {
  var classId = talkyGatewayText_(payload && payload.classId);
  if (!classId) throw talkyGatewayP2Error_('CLASS_REQUIRED', 'Class_ID is required.');
  talkyGatewayRequireNotTest_(classId);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw talkyGatewayP2Error_('PROCESSING_BUSY', 'The server is busy. Try again.');
  try {
    var classesTable = talkyGatewayP2ReadTable_(main, 'Classes');
    if (!classesTable.sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Classes' is not available in staging.");
    var classesSheet = classesTable.sheet;
    var target = talkyGatewayFindRow_(classesTable.rows, ['Class_ID'], classId);
    if (!target) throw talkyGatewayP2Error_('CLASS_NOT_FOUND', 'Class not found.');
    // Same rule as every class picker: only an ACTIVE class can be edited.
    if (talkyGatewayText_(target.Class_Status).toUpperCase() !== 'ACTIVE') {
      throw talkyGatewayP2Error_('CLASS_NOT_ACTIVE', 'Only an ACTIVE class can be edited. Unarchive it first.');
    }

    var enrollTable = talkyGatewayP2ReadTable_(main, 'Class_Enrollments');
    var memberTable = talkyGatewayP2ReadTable_(main, 'Members');
    var counts = talkyGatewayP2ActiveEnrollCounts_(enrollTable.rows);
    var memberIds = talkyGatewayP2ClassMemberIds_(classId, enrollTable.rows, memberTable.rows);
    var currentCount = Math.max(counts[classId] || 0, memberIds.length);

    // Class_Name: required, unique among ACTIVE classes (case-insensitive).
    var name = talkyGatewayText_(payload.name !== undefined ? payload.name : payload.className);
    if (!name) throw talkyGatewayP2Error_('CLASS_NAME_REQUIRED', 'Class name is required.');
    var duplicate = classesTable.rows.some(function (row) {
      var id = talkyGatewayText_(row.Class_ID);
      if (!id || id === classId || talkyGatewayIsTestCode_(id)) return false;
      if (talkyGatewayText_(row.Class_Status).toUpperCase() !== 'ACTIVE') return false;
      return talkyGatewayText_(row.Class_Name).toLowerCase() === name.toLowerCase();
    });
    if (duplicate) throw talkyGatewayP2Error_('CLASS_NAME_DUPLICATE', 'Another active class already uses this name.');

    // Level: must match the known levels (Talky Start/Speak/Boost + values already in Classes).
    var knownLevels = talkyGatewayP2KnownLevels_(classesTable.rows);
    var level = talkyGatewayP2MatchLevel_(knownLevels, payload.level);
    if (!level) {
      throw talkyGatewayP2Error_('LEVEL_INVALID', 'Level must be one of: ' + knownLevels.join(', ') + '.');
    }

    // Program: must exist in Programs.
    var programId = talkyGatewayText_(payload.programId !== undefined ? payload.programId : payload.program_id);
    if (!programId) throw talkyGatewayP2Error_('PROGRAM_REQUIRED', 'Program_ID is required.');
    var programsTable = talkyGatewayP2ReadTable_(main, 'Programs');
    var programRow = talkyGatewayFindRow_(programsTable.rows, ['Program_ID'], programId);
    if (!programRow) throw talkyGatewayP2Error_('PROGRAM_NOT_FOUND', 'Program not found.');
    var programName = talkyGatewayText_(programRow.Program_Name || programRow.Program);

    // Track + level: same rule as class.create. Track comes from Tutor_Track_Program_Map.
    var trackLevel = talkyGatewayP2ClassTrackAndLevel_(main, programId, level);
    var trackId = trackLevel.trackId;

    // Program change is blocked while the class still has active members, so class
    // membership and program eligibility never disagree.
    var oldProgramId = talkyGatewayText_(target.Program_ID);
    if (programId !== oldProgramId && memberIds.length > 0) {
      throw talkyGatewayP2Error_('CLASS_PROGRAM_LOCKED',
        'Program cannot be changed while the class still has ' + memberIds.length + ' active member(s). Transfer the members to another class first, then change the program.');
    }

    // Capacity: whole number, never below the current member count.
    var capacityText = talkyGatewayText_(payload.capacity);
    if (!/^\d+$/.test(capacityText)) throw talkyGatewayP2Error_('CAPACITY_INVALID', 'Capacity must be a whole number of 0 or more.');
    var capacity = Number(capacityText);
    if (capacity < currentCount) {
      throw talkyGatewayP2Error_('CAPACITY_BELOW_MEMBERS', 'Capacity (' + capacity + ') is lower than the current member count (' + currentCount + ').');
    }

    // Tutor_ID: optional, must be an active, non-test tutor when filled.
    var tutorId = talkyGatewayText_(payload.tutorId);
    var tutorRow = null;
    if (tutorId) {
      if (talkyGatewayIsTestCode_(tutorId)) throw talkyGatewayP2Error_('TUTOR_NOT_FOUND', 'Tutor not found.');
      tutorRow = talkyGatewayFindRow_(talkyGatewayP2ProfilesRows_(main), ['Tutor_ID'], tutorId);
      if (!tutorRow) throw talkyGatewayP2Error_('TUTOR_NOT_FOUND', 'Tutor not found.');
      if (!talkyTutorBackendIsTrue_(tutorRow.Active)) throw talkyGatewayP2Error_('TUTOR_INACTIVE', 'Tutor is inactive.');
    }

    // Class_Status: ACTIVE, the archive word the sheet already uses, or an existing status value.
    var archiveStatus = talkyGatewayP2ArchiveStatus_(classesTable.rows);
    var allowedStatuses = ['ACTIVE', 'INACTIVE', archiveStatus];
    classesTable.rows.forEach(function (row) {
      var status = talkyGatewayText_(row.Class_Status).toUpperCase();
      if (status && allowedStatuses.indexOf(status) === -1) allowedStatuses.push(status);
    });
    var statusRaw = talkyGatewayText_(payload.status !== undefined ? payload.status : payload.classStatus).toUpperCase();
    if (!statusRaw) statusRaw = talkyGatewayText_(target.Class_Status).toUpperCase() || 'ACTIVE';
    if (allowedStatuses.indexOf(statusRaw) === -1) {
      throw talkyGatewayP2Error_('CLASS_STATUS_INVALID', 'Class_Status must be one of: ' + allowedStatuses.join(', ') + '.');
    }

    var now = new Date();
    var headers = classesTable.headers.slice();
    if (headers.indexOf('Updated_At') === -1) {
      classesSheet.getRange(1, headers.length + 1, 1, 1).setValues([['Updated_At']]);
      headers.push('Updated_At');
    }
    var updates = {
      Class_Name: name,
      Level: level,
      Program: programName,
      Program_ID: programId,
      Tutor_Track_ID: trackId,
      Capacity: capacity,
      Tutor_ID: tutorId,
      Class_Status: statusRaw,
      Updated_At: now
    };
    var before = {
      name: talkyGatewayText_(target.Class_Name),
      level: talkyGatewayText_(target.Level),
      programId: talkyGatewayText_(target.Program_ID),
      trackId: talkyGatewayText_(target.Tutor_Track_ID),
      capacity: talkyGatewayText_(target.Capacity),
      tutorId: talkyGatewayText_(target.Tutor_ID),
      status: talkyGatewayText_(target.Class_Status).toUpperCase()
    };
    talkyGatewayUpdateByHeader_(classesSheet, headers, target.__rowNumber, updates);

    // Keep Tutor_Class_Assignments in sync when the tutor changes.
    var assignmentTable = talkyGatewayP2ReadTable_(main, 'Tutor_Class_Assignments');
    var tutorMapBefore = talkyGatewayP2ClassTutorMapFrom_(classesTable.rows, assignmentTable.rows);
    var oldTutor = tutorMapBefore[classId] || talkyGatewayText_(target.Tutor_ID);
    var assignmentId = '';
    if (oldTutor !== tutorId && assignmentTable.sheet) {
      assignmentTable.rows.forEach(function (row) {
        if (talkyGatewayText_(row.Class_ID) === classId && talkyGatewayP2AssignmentStatus_(row) === 'ACTIVE') {
          talkyGatewayUpdateByHeader_(assignmentTable.sheet, assignmentTable.headers, row.__rowNumber, {
            Assignment_Status: 'INACTIVE',
            Ended_At: now
          });
        }
      });
      if (tutorId) {
        assignmentId = talkyGatewayP2NextNumericId_(assignmentTable.rows, 'Assignment_ID', 'TCA-', 4);
        talkyGatewayAppendByHeader_(assignmentTable.sheet, assignmentTable.headers, {
          Assignment_ID: assignmentId,
          Tutor_ID: tutorId,
          Class_ID: classId,
          Assignment_Status: 'ACTIVE',
          Assigned_By: String(actor.Login_Email || '').trim().toLowerCase(),
          Assigned_At: now,
          Ended_At: '',
          Notes: ''
        });
      }
    }

    talkyGatewayAudit_(main, actor, 'ADMIN_CLASS_UPDATE', tutorId || '', 'COMPLETED', {
      classId: classId,
      before: before,
      after: { name: name, level: level, programId: programId, trackId: trackId, capacity: capacity, tutorId: tutorId, status: statusRaw },
      assignmentId: assignmentId
    });

    var tutorMapAfter = {};
    Object.keys(tutorMapBefore).forEach(function (key) { tutorMapAfter[key] = tutorMapBefore[key]; });
    if (tutorId) tutorMapAfter[classId] = tutorId; else delete tutorMapAfter[classId];
    var outRow = {
      Class_ID: classId,
      Class_Name: name,
      Level: level,
      Program: programName,
      Program_ID: programId,
      Tutor_Track_ID: trackId,
      Class_Status: statusRaw
    };
    var names = talkyGatewayP2NameMapFrom_(talkyGatewayP2ProfilesRows_(main));
    return {
      ok: true,
      status: 'OK',
      classId: classId,
      klass: talkyGatewayP2ClassOutFromRow_(outRow, counts, tutorMapAfter, names)
    };
  } finally {
    lock.releaseLock();
  }
}

/* ---------------------------- CLASS DELETE -------------------------------- */

function talkyGatewayP2ClassDelete_(main, actor, payload) {
  var classId = talkyGatewayText_(payload && payload.classId);
  if (!classId) throw talkyGatewayP2Error_('CLASS_REQUIRED', 'Class_ID is required.');
  talkyGatewayRequireNotTest_(classId);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw talkyGatewayP2Error_('PROCESSING_BUSY', 'The server is busy. Try again.');
  try {
    var classesTable = talkyGatewayP2ReadTable_(main, 'Classes');
    if (!classesTable.sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Classes' is not available in staging.");
    var target = talkyGatewayFindRow_(classesTable.rows, ['Class_ID'], classId);
    if (!target) throw talkyGatewayP2Error_('CLASS_NOT_FOUND', 'Class not found.');

    var enrollTable = talkyGatewayP2ReadTable_(main, 'Class_Enrollments');
    var memberTable = talkyGatewayP2ReadTable_(main, 'Members');
    var memberIds = talkyGatewayP2ClassMemberIds_(classId, enrollTable.rows, memberTable.rows);
    if (memberIds.length > 0) {
      throw talkyGatewayP2Error_('CLASS_HAS_MEMBERS',
        'This class still has ' + memberIds.length + ' active member(s). Transfer them to another class first, then delete the class.');
    }

    // A class with a running (ACTIVE) session cannot be deleted.
    var runningSessions = talkyGatewayP2ReadTable_(main, 'Sessions').rows.filter(function (s) {
      return talkyGatewayText_(s.Class_ID) === classId && talkyGatewayText_(s.Session_Status).toUpperCase() === 'ACTIVE';
    });
    if (runningSessions.length > 0) {
      throw talkyGatewayP2Error_('CLASS_HAS_ACTIVE_SESSION',
        'This class has a running session. End the session first, then delete the class.');
    }

    var archiveStatus = talkyGatewayP2ArchiveStatus_(classesTable.rows);
    var now = new Date();
    var updates = { Class_Status: archiveStatus };
    if (classesTable.headers.indexOf('Updated_At') !== -1) updates.Updated_At = now;
    talkyGatewayUpdateByHeader_(classesTable.sheet, classesTable.headers, target.__rowNumber, updates);

    var assignmentsEnded = 0;
    var assignmentTable = talkyGatewayP2ReadTable_(main, 'Tutor_Class_Assignments');
    if (assignmentTable.sheet) {
      assignmentTable.rows.forEach(function (row) {
        if (talkyGatewayText_(row.Class_ID) === classId && talkyGatewayP2AssignmentStatus_(row) === 'ACTIVE') {
          talkyGatewayUpdateByHeader_(assignmentTable.sheet, assignmentTable.headers, row.__rowNumber, {
            Assignment_Status: 'ENDED',
            Ended_At: now
          });
          assignmentsEnded++;
        }
      });
    }

    talkyGatewayAudit_(main, actor, 'ADMIN_CLASS_DELETE', '', 'COMPLETED', {
      classId: classId,
      classStatus: archiveStatus,
      assignmentsEnded: assignmentsEnded
    });
    return {
      ok: true,
      status: 'OK',
      classId: classId,
      deleted: true,
      classStatus: archiveStatus,
      assignmentsEnded: assignmentsEnded
    };
  } finally {
    lock.releaseLock();
  }
}

/* --------------------------- CLASS TRANSFER ------------------------------- */

function talkyGatewayP2TransferSheet_(main) {
  var sheet = main.getSheetByName(TALKY_GATEWAY_P2_TRANSFER_SHEET);
  if (!sheet) {
    sheet = main.insertSheet(TALKY_GATEWAY_P2_TRANSFER_SHEET);
    if (!sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Class_Transfers' could not be created.");
  }
  var table = talkyTutorBackendReadTable_(sheet, 1) || {};
  var headers = table.headers || [];
  var rows = table.rows || [];
  if (!headers.length || !talkyGatewayText_(headers[0])) {
    sheet.getRange(1, 1, 1, TALKY_GATEWAY_P2_TRANSFER_COLUMNS.length).setValues([TALKY_GATEWAY_P2_TRANSFER_COLUMNS]);
    headers = TALKY_GATEWAY_P2_TRANSFER_COLUMNS.slice();
    rows = [];
  }
  return { sheet: sheet, headers: headers, rows: rows };
}

function talkyGatewayP2ClassTransfer_(main, actor, payload) {
  var fromClassId = talkyGatewayText_(payload && payload.fromClassId);
  var toClassId = talkyGatewayText_(payload && payload.toClassId);
  if (!fromClassId) throw talkyGatewayP2Error_('CLASS_REQUIRED', 'fromClassId is required.');
  if (!toClassId) throw talkyGatewayP2Error_('CLASS_REQUIRED', 'toClassId is required.');
  if (fromClassId === toClassId) throw talkyGatewayP2Error_('CLASS_SAME', 'Source and target class must be different.');
  talkyGatewayRequireNotTest_(fromClassId);
  talkyGatewayRequireNotTest_(toClassId);

  var ids = [];
  var rawIds = Array.isArray(payload.memberIds) ? payload.memberIds.slice() : [];
  if (payload.memberId !== undefined && payload.memberId !== null && payload.memberId !== '') rawIds.push(payload.memberId);
  rawIds.forEach(function (value) {
    var id = talkyGatewayText_(value);
    if (id && ids.indexOf(id) === -1) ids.push(id);
  });
  if (!ids.length) throw talkyGatewayP2Error_('MEMBER_IDS_REQUIRED', 'Select at least one member.');
  if (ids.length > 50) throw talkyGatewayP2Error_('MEMBER_LIMIT_EXCEEDED', 'At most 50 members per request.');
  ids.forEach(function (id) { talkyGatewayRequireNotTest_(id); });

  var effectiveDate = talkyGatewayText_(payload.effectiveDate);
  if (!effectiveDate) effectiveDate = Utilities.formatDate(new Date(), TALKY_GATEWAY.TIMEZONE, 'yyyy-MM-dd');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) {
    throw talkyGatewayP2Error_('EFFECTIVE_DATE_INVALID', 'effectiveDate must use the yyyy-MM-dd format.');
  }
  var reason = talkyGatewayText_(payload.reason);

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw talkyGatewayP2Error_('PROCESSING_BUSY', 'The server is busy. Try again.');
  try {
    var classesTable = talkyGatewayP2ReadTable_(main, 'Classes');
    if (!classesTable.sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Classes' is not available in staging.");
    var fromRow = talkyGatewayFindRow_(classesTable.rows, ['Class_ID'], fromClassId);
    if (!fromRow) throw talkyGatewayP2Error_('CLASS_NOT_FOUND', 'Source class not found.');
    var toRow = talkyGatewayFindRow_(classesTable.rows, ['Class_ID'], toClassId);
    if (!toRow) throw talkyGatewayP2Error_('CLASS_NOT_FOUND', 'Target class not found.');
    if (talkyGatewayText_(fromRow.Class_Status).toUpperCase() !== 'ACTIVE') throw talkyGatewayP2Error_('CLASS_NOT_ACTIVE', 'The source class is not ACTIVE.');
    if (talkyGatewayText_(toRow.Class_Status).toUpperCase() !== 'ACTIVE') throw talkyGatewayP2Error_('CLASS_NOT_ACTIVE', 'The target class is not ACTIVE.');

    var memberTable = talkyGatewayP2ReadTable_(main, 'Members');
    if (!memberTable.sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Members' is not available in staging.");
    var enrollTable = talkyGatewayP2ReadTable_(main, 'Class_Enrollments');

    // Capacity check on the target class before any write.
    var counts = talkyGatewayP2ActiveEnrollCounts_(enrollTable.rows);
    var targetMembers = talkyGatewayP2ClassMemberIds_(toClassId, enrollTable.rows, memberTable.rows);
    var targetCount = Math.max(counts[toClassId] || 0, targetMembers.length);
    var capacityText = talkyGatewayText_(toRow.Capacity);
    var capacity = /^\d+$/.test(capacityText) ? Number(capacityText) : 0;
    if (capacity > 0 && targetCount + ids.length > capacity) {
      throw talkyGatewayP2Error_('CLASS_FULL',
        'Target class capacity (' + capacity + ') would be exceeded: ' + targetCount + ' member(s) now, ' + ids.length + ' to move. Move fewer members or raise the capacity first.');
    }

    // Resolve every member before any write so a bad ID does not leave a partial move.
    var members = [];
    ids.forEach(function (memberId) {
      var row = talkyGatewayFindRow_(memberTable.rows, TALKY_GATEWAY_COLS.MEMBER_ID, memberId);
      if (!row) throw talkyGatewayP2Error_('MEMBER_NOT_FOUND', 'Member not found: ' + memberId + '.');
      var member = talkyGatewayMemberOut_(row);
      if (!member.Active) throw talkyGatewayP2Error_('MEMBER_NOT_ACTIVE', 'Member is not active: ' + memberId + '.');
      var inFromClass = member.Class_ID === fromClassId;
      if (!inFromClass && enrollTable.rows.some(function (en) {
        var status = talkyGatewayText_(en.Enrollment_Status).toUpperCase();
        return TALKY_GATEWAY_P2_ACTIVE_ENROLL.indexOf(status) !== -1 &&
          talkyGatewayText_(en.Class_ID) === fromClassId &&
          talkyGatewayText_(en.Member_ID || en.ID) === member.Member_ID;
      })) inFromClass = true;
      if (!inFromClass) throw talkyGatewayP2Error_('MEMBER_NOT_IN_CLASS', 'Member ' + memberId + ' is not enrolled in the source class.');
      members.push({ row: row, memberId: member.Member_ID });
    });

    var fromLevel = talkyGatewayText_(fromRow.Level);
    var toLevel = talkyGatewayText_(toRow.Level);
    var fromRank = talkyGatewayP2LevelRank_(fromLevel);
    var toRank = talkyGatewayP2LevelRank_(toLevel);
    var levelUp = fromRank >= 0 && toRank >= 0 && toRank > fromRank;
    var transferType = levelUp ? 'LEVEL_UP' : 'TRANSFER';

    var transferTable = talkyGatewayP2TransferSheet_(main);
    var now = new Date();
    var actorEmail = String(actor.Login_Email || '').trim().toLowerCase();
    var memberHasLevel = memberTable.headers.indexOf('Current_Level') !== -1;
    var memberClassCols = TALKY_GATEWAY_COLS.MEMBER_CLASS;
    var transferred = [];

    members.forEach(function (item) {
      var updates = {};
      memberClassCols.forEach(function (col) { updates[col] = toClassId; });
      if (levelUp && memberHasLevel) updates.Current_Level = toLevel;
      talkyGatewayUpdateByHeader_(memberTable.sheet, memberTable.headers, item.row.__rowNumber, updates);

      // Move the existing Class_Enrollments row; add one only when the sheet has headers and no row exists.
      if (enrollTable.sheet && enrollTable.headers.length) {
        var movedRow = false;
        enrollTable.rows.forEach(function (en) {
          var status = talkyGatewayText_(en.Enrollment_Status).toUpperCase();
          if (TALKY_GATEWAY_P2_ACTIVE_ENROLL.indexOf(status) === -1) return;
          if (talkyGatewayText_(en.Class_ID) !== fromClassId) return;
          if (talkyGatewayText_(en.Member_ID || en.ID) !== item.memberId) return;
          talkyGatewayUpdateByHeader_(enrollTable.sheet, enrollTable.headers, en.__rowNumber, { Class_ID: toClassId });
          movedRow = true;
        });
        if (!movedRow) {
          talkyGatewayAppendByHeader_(enrollTable.sheet, enrollTable.headers, {
            Class_ID: toClassId,
            Member_ID: item.memberId,
            Enrollment_Status: 'ACTIVE'
          });
        }
      }

      var transferId = talkyGatewayP2NextNumericId_(transferTable.rows, 'Transfer_ID', 'TRF-', 4);
      var record = {
        Transfer_ID: transferId,
        Member_ID: item.memberId,
        From_Class_ID: fromClassId,
        To_Class_ID: toClassId,
        From_Level: fromLevel,
        To_Level: toLevel,
        Transfer_Type: transferType,
        Reason: reason,
        Effective_Date: effectiveDate,
        Moved_By: actorEmail,
        Moved_At: now
      };
      talkyGatewayAppendByHeader_(transferTable.sheet, transferTable.headers, record);
      transferTable.rows.push(record);
      transferred.push(record);
    });

    talkyGatewayAudit_(main, actor, 'ADMIN_CLASS_TRANSFER', '', 'COMPLETED', {
      fromClassId: fromClassId,
      toClassId: toClassId,
      fromLevel: fromLevel,
      toLevel: toLevel,
      transferType: transferType,
      memberIds: members.map(function (m) { return m.memberId; }),
      effectiveDate: effectiveDate,
      reason: reason
    });
    return {
      ok: true,
      status: 'OK',
      fromClassId: fromClassId,
      toClassId: toClassId,
      fromLevel: fromLevel,
      toLevel: toLevel,
      transferType: transferType,
      effectiveDate: effectiveDate,
      moved: transferred.length,
      levelUps: levelUp ? transferred.length : 0,
      transfers: transferred
    };
  } finally {
    lock.releaseLock();
  }
}


/* ------------------------- MEMBER LIST + HISTORY -------------------------- */

/** Date-only text for history rows: Date -> yyyy-MM-dd, ISO text -> first 10 chars, else trimmed text. */
function talkyGatewayP2HistoryDate_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, TALKY_GATEWAY.TIMEZONE, 'yyyy-MM-dd');
  }
  var text = talkyGatewayText_(value);
  var match = /^(\d{4}-\d{2}-\d{2})/.exec(text);
  return match ? match[1] : text;
}

/** First non-empty cell among several possible column names (real sheet headers may vary). */
function talkyGatewayP2FirstCell_(row, keys) {
  for (var i = 0; i < keys.length; i++) {
    var raw = row ? row[keys[i]] : '';
    if (raw instanceof Date && !isNaN(raw.getTime())) return raw;
    if (talkyGatewayText_(raw)) return raw;
  }
  return '';
}

function talkyGatewayP2IsGraduatedStatus_(status) {
  return /GRADUAT|COMPLET|LULUS|ALUMN|PASSED/.test(status);
}

/**
 * member.list: ADMIN/OWNER only. Minimal member roster for pickers.
 * Excludes test IDs. Class_Name is resolved from Classes.
 */
function talkyGatewayP2MemberList_(main) {
  var memberTable = talkyGatewayP2ReadTable_(main, 'Members');
  if (!memberTable.sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Members' is not available in staging.");
  var classNames = {};
  talkyGatewayP2ReadTable_(main, 'Classes').rows.forEach(function (row) {
    var cid = talkyGatewayText_(row.Class_ID);
    if (cid) classNames[cid] = talkyGatewayText_(row.Class_Name);
  });
  var out = [];
  memberTable.rows.forEach(function (row) {
    var id = talkyGatewayText_(row.Member_ID || row.ID);
    if (!id || talkyGatewayIsTestCode_(id)) return;
    var classId = talkyGatewayText_(row.Class_ID);
    out.push({
      Member_ID: id,
      Full_Name: talkyGatewayText_(row.Full_Name || row.Member_Name || row.Name),
      Class_ID: classId,
      Class_Name: classId ? (classNames[classId] || '') : '',
      Current_Level: talkyGatewayText_(row.Current_Level),
      Member_Status: talkyGatewayText_(row.Member_Status).toUpperCase()
    });
  });
  out.sort(function (a, b) {
    var an = (a.Full_Name || a.Member_ID).toLowerCase();
    var bn = (b.Full_Name || b.Member_ID).toLowerCase();
    return an < bn ? -1 : an > bn ? 1 : 0;
  });
  return { ok: true, status: 'OK', members: out };
}

/**
 * member.history: ADMIN/OWNER only. Reads history from existing backend data only:
 *   Class_Enrollments (Class_ID, Enrollment_Status + optional start/end date columns),
 *   Class_Transfers (TRANSFER / LEVEL_UP rows written by class.transfer),
 *   Request_Logs rows with Action_Type ENROLL_MEMBER / TRANSFER_MEMBER (when the sheet exists),
 *   Members.Member_Status for graduation.
 * No new sheet is created. Events are newest first.
 */
function talkyGatewayP2MemberHistory_(main, payload) {
  var memberId = talkyGatewayText_(payload && payload.memberId);
  if (!memberId) throw talkyGatewayP2Error_('MEMBER_REQUIRED', 'Member_ID is required.');
  talkyGatewayRequireNotTest_(memberId);
  var memberTable = talkyGatewayP2ReadTable_(main, 'Members');
  if (!memberTable.sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Members' is not available in staging.");
  var memberRow = talkyGatewayFindRow_(memberTable.rows, ['Member_ID'], memberId) ||
    talkyGatewayFindRow_(memberTable.rows, ['ID'], memberId);
  if (!memberRow) throw talkyGatewayP2Error_('MEMBER_NOT_FOUND', 'Member not found.');

  var classNames = {};
  var classLevels = {};
  talkyGatewayP2ReadTable_(main, 'Classes').rows.forEach(function (row) {
    var cid = talkyGatewayText_(row.Class_ID);
    if (!cid) return;
    classNames[cid] = talkyGatewayText_(row.Class_Name);
    classLevels[cid] = talkyGatewayText_(row.Level);
  });
  function classNameOf(classId) {
    if (!classId) return '';
    return classNames[classId] || classId;
  }

  var events = [];
  function addEvent(event) {
    var classId = talkyGatewayText_(event.Class_ID);
    var fromClassId = talkyGatewayText_(event.From_Class_ID);
    var toClassId = talkyGatewayText_(event.To_Class_ID);
    events.push({
      Event_Type: talkyGatewayText_(event.Event_Type).toUpperCase(),
      Date: talkyGatewayP2HistoryDate_(event.Date),
      Class_ID: classId,
      Class_Name: classNameOf(classId),
      From_Class_ID: fromClassId,
      From_Class_Name: classNameOf(fromClassId),
      To_Class_ID: toClassId,
      To_Class_Name: classNameOf(toClassId),
      From_Level: talkyGatewayText_(event.From_Level),
      To_Level: talkyGatewayText_(event.To_Level),
      Status: talkyGatewayText_(event.Status).toUpperCase(),
      Reason: talkyGatewayText_(event.Reason),
      Source: talkyGatewayText_(event.Source)
    });
  }

  // 1. Class_Enrollments: class placement, leaving and graduation rows.
  var startKeys = ['Start_Date', 'Start_At', 'Joined_At', 'Join_Date', 'Enrolled_At', 'Enrollment_Date', 'Created_At'];
  var endKeys = ['End_Date', 'End_At', 'Left_At', 'Completed_At', 'Graduated_At', 'Finished_At', 'Updated_At'];
  talkyGatewayP2ReadTable_(main, 'Class_Enrollments').rows.forEach(function (row) {
    var id = talkyGatewayText_(row.Member_ID || row.ID);
    if (id !== memberId) return;
    var classId = talkyGatewayText_(row.Class_ID);
    var status = talkyGatewayText_(row.Enrollment_Status).toUpperCase();
    var start = talkyGatewayP2FirstCell_(row, startKeys);
    var end = talkyGatewayP2FirstCell_(row, endKeys);
    var type = 'ENROLLED';
    if (talkyGatewayP2IsGraduatedStatus_(status)) type = 'GRADUATED';
    else if (status && TALKY_GATEWAY_P2_ACTIVE_ENROLL.indexOf(status) === -1) type = 'LEFT';
    addEvent({
      Event_Type: type,
      Date: type === 'ENROLLED' ? start : (end || start),
      Class_ID: classId,
      To_Level: classLevels[classId] || '',
      Status: status,
      Reason: '',
      Source: 'Class_Enrollments'
    });
  });

  // 2. Class_Transfers: moves and level ups written by class.transfer.
  if (main.getSheetByName(TALKY_GATEWAY_P2_TRANSFER_SHEET)) {
    talkyGatewayP2ReadTable_(main, TALKY_GATEWAY_P2_TRANSFER_SHEET).rows.forEach(function (row) {
      if (talkyGatewayText_(row.Member_ID) !== memberId) return;
      addEvent({
        Event_Type: talkyGatewayText_(row.Transfer_Type).toUpperCase() || 'TRANSFER',
        Date: row.Effective_Date || row.Moved_At,
        From_Class_ID: talkyGatewayText_(row.From_Class_ID),
        To_Class_ID: talkyGatewayText_(row.To_Class_ID),
        From_Level: talkyGatewayText_(row.From_Level),
        To_Level: talkyGatewayText_(row.To_Level),
        Reason: talkyGatewayText_(row.Reason),
        Source: 'Class_Transfers'
      });
    });
  }

  // 3. Request_Logs: enrollment / transfer requests (read only when the sheet exists).
  if (main.getSheetByName('Request_Logs')) {
    talkyGatewayP2ReadTable_(main, 'Request_Logs').rows.forEach(function (row) {
      if (talkyGatewayText_(row.Member_ID || row.MemberId || row.ID) !== memberId) return;
      var actionType = talkyGatewayText_(row.Action_Type || row.Action || row.Request_Type).toUpperCase();
      if (actionType !== 'ENROLL_MEMBER' && actionType !== 'TRANSFER_MEMBER') return;
      var fromClassId = talkyGatewayText_(row.From_Class_ID || row.From_Class || '');
      var toClassId = talkyGatewayText_(row.To_Class_ID || row.To_Class || '');
      var classId = talkyGatewayText_(row.Class_ID || '');
      if (actionType === 'ENROLL_MEMBER') toClassId = toClassId || classId;
      else if (!toClassId) toClassId = classId;
      addEvent({
        Event_Type: actionType === 'TRANSFER_MEMBER' ? 'TRANSFER' : 'ENROLLED',
        Date: talkyGatewayP2FirstCell_(row, ['Created_At', 'Timestamp', 'Requested_At', 'Updated_At']),
        Class_ID: classId,
        From_Class_ID: fromClassId,
        To_Class_ID: toClassId,
        Status: talkyGatewayText_(row.Request_Status || row.Status).toUpperCase(),
        Reason: talkyGatewayText_(row.Reason || row.Notes),
        Source: 'Request_Logs'
      });
    });
  }

  // 4. Graduation from Members.Member_Status when the roster marks the member as graduated.
  var memberStatus = talkyGatewayText_(memberRow.Member_Status || memberRow.Status).toUpperCase();
  if (talkyGatewayP2IsGraduatedStatus_(memberStatus)) {
    addEvent({
      Event_Type: 'GRADUATED',
      Date: talkyGatewayP2FirstCell_(memberRow, ['Graduated_At', 'End_Date', 'Updated_At']),
      Class_ID: talkyGatewayText_(memberRow.Class_ID),
      To_Level: talkyGatewayText_(memberRow.Current_Level),
      Status: memberStatus,
      Source: 'Members'
    });
  }

  // Deduplicate identical events, then sort newest first (blank dates last).
  var seen = {};
  var unique = [];
  events.forEach(function (event) {
    var key = [event.Event_Type, event.Date, event.Class_ID, event.From_Class_ID, event.To_Class_ID, event.Status, event.Reason].join('|');
    if (seen[key]) return;
    seen[key] = true;
    unique.push(event);
  });
  unique.sort(function (a, b) {
    var ad = a.Date || '';
    var bd = b.Date || '';
    if (ad === bd) return 0;
    if (!ad) return 1;
    if (!bd) return -1;
    return ad < bd ? 1 : -1;
  });

  return {
    ok: true,
    status: 'OK',
    memberId: memberId,
    memberName: talkyGatewayText_(memberRow.Full_Name || memberRow.Member_Name || memberRow.Name),
    currentLevel: talkyGatewayText_(memberRow.Current_Level),
    memberStatus: memberStatus,
    events: unique
  };
}

/* -------------------- ATTENDANCE LOG + MEMBER STATS ----------------------- */

/** Name lookups for attendance.log and member.stats. All IDs are upper-case keys. */
function talkyGatewayP2AttendanceLookups_(main) {
  var lookups = { memberNames: {}, classNames: {}, sessionDates: {}, sessionClasses: {}, tutorNames: {} };
  talkyGatewayP2ReadTable_(main, 'Members').rows.forEach(function (row) {
    var id = talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.MEMBER_ID));
    if (id) lookups.memberNames[id.toUpperCase()] = talkyGatewayText_(row.Full_Name || row.Member_Name || row.Name);
  });
  talkyGatewayP2ReadTable_(main, 'Classes').rows.forEach(function (row) {
    var id = talkyGatewayText_(row.Class_ID);
    if (id) lookups.classNames[id.toUpperCase()] = talkyGatewayText_(row.Class_Name);
  });
  talkyGatewayP2ReadTable_(main, 'Sessions').rows.forEach(function (row) {
    var id = talkyGatewayText_(row.Session_ID);
    if (!id) return;
    lookups.sessionDates[id.toUpperCase()] = talkyGatewayP2HistoryDate_(row.Session_Date);
    lookups.sessionClasses[id.toUpperCase()] = talkyGatewayText_(row.Class_ID).toUpperCase();
  });
  talkyGatewayP2ProfilesRows_(main).forEach(function (p) {
    var name = talkyGatewayText_(p.Tutor_Name);
    if (!name) return;
    var email = talkyGatewayText_(p.Login_Email).toLowerCase();
    var tutorId = talkyGatewayText_(p.Tutor_ID).toUpperCase();
    if (email) lookups.tutorNames[email] = name;
    if (tutorId) lookups.tutorNames[tutorId] = name;
    lookups.tutorNames[name.toLowerCase()] = name;
  });
  return lookups;
}

/** One scan row joined with member, class and recorder names. */
function talkyGatewayP2AttendanceLogItem_(row, lookups) {
  var memberId = talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.MEMBER_ID));
  var classId = talkyGatewayText_(row.Class_ID);
  var sessionId = talkyGatewayText_(row.Session_ID);
  var recordedBy = talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.ATT_ACTOR));
  var rawTime = talkyGatewayPick_(row, ['Checkin_Timestamp', 'Scanned_At', 'Recorded_At', 'Created_At']);
  var recorderKey = recordedBy.toLowerCase();
  return {
    Attendance_ID: talkyGatewayText_(talkyGatewayPick_(row, ['Attendance_ID', 'ID'])),
    Session_ID: sessionId,
    Class_ID: classId,
    Class_Name: lookups.classNames[classId.toUpperCase()] || '',
    Session_Date: lookups.sessionDates[sessionId.toUpperCase()] || '',
    Member_ID: memberId,
    Member_Name: lookups.memberNames[memberId.toUpperCase()] || talkyGatewayText_(row.Member_Name),
    Attendance_Status: talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.ATT_STATUS)).toUpperCase(),
    XP_Awarded: talkyGatewayInt_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.ATT_XP)),
    Points_Awarded: talkyGatewayInt_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.ATT_POINTS)),
    Scanned_At: talkyGatewayIso_(rawTime),
    Reason: talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.ATT_REASON)),
    Recorded_By: recordedBy.toLowerCase(),
    Recorded_By_Name: lookups.tutorNames[recorderKey] || lookups.tutorNames[recordedBy] || '',
    __timeMs: talkyGatewayTimeValue_({ Started_At: rawTime }),
    __rowIndex: Number(row.__rowNumber) || 0
  };
}

function talkyGatewayP2LogLimit_(value) {
  if (value === undefined || value === null || talkyGatewayText_(value) === '') return 50;
  var n = Number(value);
  if (!isFinite(n) || Math.floor(n) !== n || n < 1) {
    throw talkyGatewayP2Error_('LIMIT_INVALID', 'limit must be a whole number of 1 or more.');
  }
  return Math.min(n, 200);
}

function talkyGatewayP2LogOffset_(value) {
  if (value === undefined || value === null || talkyGatewayText_(value) === '') return 0;
  var n = Number(value);
  if (!isFinite(n) || Math.floor(n) !== n || n < 0) {
    throw talkyGatewayP2Error_('OFFSET_INVALID', 'offset must be a whole number of 0 or more.');
  }
  return n;
}

/** True when an XP_Transactions status counts toward the member total. */
function talkyGatewayP2XpTransactionCounts_(statusRaw) {
  var status = talkyGatewayText_(statusRaw).toUpperCase();
  if (!status) return true;
  return !/CANCEL|VOID|REVERS|REJECT|FAIL|DELET|PENDING|EXPIRED/.test(status);
}

/**
 * attendance.log: newest scan first. Filters: classId, sessionId and (optional extra) memberId.
 * Pagination: limit (default 50, max 200) and offset. Returns records, hasMore and total.
 * ADMIN/OWNER see all classes. TUTOR sees only scans of assigned classes.
 * Test members (TST- or TEST) are always dropped.
 */
function talkyGatewayP2AttendanceLog_(main, actor, payload) {
  var admin = talkyGatewayP2IsAdmin_(actor);
  var classId = talkyGatewayText_(payload && payload.classId).toUpperCase();
  var sessionId = talkyGatewayText_(payload && payload.sessionId).toUpperCase();
  var memberId = talkyGatewayText_(payload && payload.memberId).toUpperCase();
  var limit = talkyGatewayP2LogLimit_(payload && payload.limit);
  var offset = talkyGatewayP2LogOffset_(payload && payload.offset);
  if (memberId && talkyGatewayIsTestCode_(memberId)) {
    throw talkyGatewayP2Error_('TEST_MEMBER_BLOCKED', 'Test data (TST- or TEST) cannot be used.');
  }
  var attendanceTable = talkyGatewayP2ReadTable_(main, 'Attendance');
  if (!attendanceTable.sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Attendance' is not available in staging.");
  var lookups = talkyGatewayP2AttendanceLookups_(main);
  if (sessionId) {
    var sessionClass = lookups.sessionClasses[sessionId];
    if (!sessionClass) throw talkyGatewayP2Error_('SESSION_NOT_FOUND', 'Session not found.');
    if (classId && classId !== sessionClass) {
      return { ok: true, status: 'OK', records: [], hasMore: false, total: 0, limit: limit, offset: offset };
    }
    classId = sessionClass;
  }
  var assigned = [];
  if (!admin) {
    assigned = talkyGatewayP2AssignedClassIds_(main, actor && actor.Tutor_ID);
    if (classId && assigned.indexOf(classId) === -1) {
      throw talkyGatewayP2Error_('CLASS_NOT_ASSIGNED', 'This class is not assigned to this tutor.');
    }
  }
  var all = attendanceTable.rows
    .filter(function (row) {
      var rowMember = talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.MEMBER_ID));
      if (!rowMember || talkyGatewayIsTestCode_(rowMember)) return false;
      if (memberId && rowMember.toUpperCase() !== memberId) return false;
      var rowClass = talkyGatewayText_(row.Class_ID).toUpperCase();
      if (classId && rowClass !== classId) return false;
      if (sessionId && talkyGatewayText_(row.Session_ID).toUpperCase() !== sessionId) return false;
      if (!admin && assigned.indexOf(rowClass) === -1) return false;
      return true;
    })
    .map(function (row) { return talkyGatewayP2AttendanceLogItem_(row, lookups); })
    .sort(function (a, b) {
      if (b.__timeMs !== a.__timeMs) return b.__timeMs - a.__timeMs;
      return b.__rowIndex - a.__rowIndex;
    });
  var total = all.length;
  var records = all.slice(offset, offset + limit).map(function (item) {
    delete item.__timeMs;
    delete item.__rowIndex;
    return item;
  });
  return {
    ok: true,
    status: 'OK',
    records: records,
    hasMore: offset + records.length < total,
    total: total,
    limit: limit,
    offset: offset
  };
}

/**
 * member.stats: one member. Counts and lastScanAt come from Attendance (assigned classes only
 * for TUTOR). totalXp and pointsBalance come from XP_Transactions ONLY (XP, Points, Member_ID,
 * Status), because Attendance.XP_Awarded/Points_Awarded mirror the attendance row and summing
 * both sources would count attendance XP and points twice. Cancelled/void/pending rows are skipped.
 */
function talkyGatewayP2MemberStats_(main, actor, payload) {
  var admin = talkyGatewayP2IsAdmin_(actor);
  var memberId = talkyGatewayText_(payload && payload.memberId);
  if (!memberId) throw talkyGatewayP2Error_('MEMBER_REQUIRED', 'Member_ID is required.');
  talkyGatewayRequireNotTest_(memberId);
  var memberTable = talkyGatewayP2ReadTable_(main, 'Members');
  if (!memberTable.sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Members' is not available in staging.");
  var memberRow = talkyGatewayFindRow_(memberTable.rows, ['Member_ID'], memberId) ||
    talkyGatewayFindRow_(memberTable.rows, ['ID'], memberId);
  if (!memberRow) throw talkyGatewayP2Error_('MEMBER_NOT_FOUND', 'Member not found.');
  var attendanceTable = talkyGatewayP2ReadTable_(main, 'Attendance');
  if (!attendanceTable.sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Attendance' is not available in staging.");
  var txTable = talkyGatewayP2ReadTable_(main, 'XP_Transactions');
  if (!txTable.sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'XP_Transactions' is not available in staging.");

  var wantedId = memberId.toUpperCase();
  var classId = talkyGatewayText_(memberRow.Class_ID);
  var lookups = talkyGatewayP2AttendanceLookups_(main);
  var memberAttendance = attendanceTable.rows.filter(function (row) {
    return talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.MEMBER_ID)).toUpperCase() === wantedId;
  });
  var assigned = [];
  if (!admin) {
    assigned = talkyGatewayP2AssignedClassIds_(main, actor && actor.Tutor_ID);
    if (classId) {
      if (assigned.indexOf(classId.toUpperCase()) === -1) {
        throw talkyGatewayP2Error_('CLASS_NOT_ASSIGNED', 'This class is not assigned to this tutor.');
      }
    } else if (!memberAttendance.some(function (row) {
      return assigned.indexOf(talkyGatewayText_(row.Class_ID).toUpperCase()) !== -1;
    })) {
      throw talkyGatewayP2Error_('CLASS_NOT_ASSIGNED', 'This class is not assigned to this tutor.');
    }
  }

  var onTime = 0, late = 0, excused = 0, scanCount = 0;
  var lastScanAt = '', lastMs = -1;
  memberAttendance.forEach(function (row) {
    var rowClass = talkyGatewayText_(row.Class_ID).toUpperCase();
    if (!admin && assigned.indexOf(rowClass) === -1) return;
    var status = talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.ATT_STATUS)).toUpperCase();
    if (status === 'ON_TIME') onTime++;
    else if (status === 'LATE') late++;
    else if (status === 'EXCUSED') excused++;
    else return;
    scanCount++;
    var rawTime = talkyGatewayPick_(row, ['Checkin_Timestamp', 'Scanned_At', 'Recorded_At', 'Created_At']);
    var ms = talkyGatewayTimeValue_({ Started_At: rawTime });
    if (ms > lastMs) {
      lastMs = ms;
      lastScanAt = talkyGatewayIso_(rawTime);
    }
  });

  var totalXp = 0, pointsBalance = 0;
  txTable.rows.forEach(function (row) {
    var id = talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.MEMBER_ID));
    if (id.toUpperCase() !== wantedId) return;
    if (!talkyGatewayP2XpTransactionCounts_(row.Status)) return;
    totalXp += talkyGatewayInt_(talkyGatewayPick_(row, ['XP', 'XP_Delta']));
    pointsBalance += talkyGatewayInt_(talkyGatewayPick_(row, ['Points', 'Points_Delta']));
  });

  return {
    ok: true,
    status: 'OK',
    memberId: talkyGatewayText_(talkyGatewayPick_(memberRow, TALKY_GATEWAY_COLS.MEMBER_ID)) || memberId,
    memberName: talkyGatewayText_(memberRow.Full_Name || memberRow.Member_Name || memberRow.Name),
    classId: classId,
    className: lookups.classNames[classId.toUpperCase()] || '',
    totalXp: totalXp,
    pointsBalance: pointsBalance,
    scanCount: scanCount,
    onTimeCount: onTime,
    lateCount: late,
    excusedCount: excused,
    lastScanAt: lastScanAt
  };
}

/* -------------------- SESSION RECAP (details + history) ------------------- */

/**
 * session.recap: one call for Session Detail. Returns the session info, every relevant
 * member of the session with server stats, the entries recorded in this session
 * (attendance rows plus AWARD_REWARD transactions linked by Request_ID) and totals.
 * ADMIN/OWNER see all classes. TUTOR sees only sessions of assigned classes.
 * No sheet column is changed and no new sheet is created.
 */
function talkyGatewayP2SessionRecap_(main, actor, payload) {
  var admin = talkyGatewayP2IsAdmin_(actor);
  var sessionId = talkyGatewayText_(payload && payload.sessionId);
  if (!sessionId) throw talkyGatewayP2Error_('SESSION_REQUIRED', 'Session_ID is required.');
  var sessionTable = talkyGatewayP2ReadTable_(main, 'Sessions');
  if (!sessionTable.sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Sessions' is not available in staging.");
  var sessionRow = talkyGatewayFindRow_(sessionTable.rows, ['Session_ID'], sessionId);
  if (!sessionRow) throw talkyGatewayP2Error_('SESSION_NOT_FOUND', 'Session not found.');
  var classId = talkyGatewayText_(sessionRow.Class_ID);
  var assigned = [];
  if (!admin) {
    assigned = talkyGatewayP2AssignedClassIds_(main, actor && actor.Tutor_ID);
    if (assigned.indexOf(classId.toUpperCase()) === -1) {
      throw talkyGatewayP2Error_('CLASS_NOT_ASSIGNED', 'This class is not assigned to this tutor.');
    }
  }
  var membersTable = talkyGatewayP2ReadTable_(main, 'Members');
  if (!membersTable.sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Members' is not available in staging.");
  var attendanceTable = talkyGatewayP2ReadTable_(main, 'Attendance');
  if (!attendanceTable.sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Attendance' is not available in staging.");
  var txTable = talkyGatewayP2ReadTable_(main, 'XP_Transactions');
  if (!txTable.sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'XP_Transactions' is not available in staging.");

  var lookups = talkyGatewayP2AttendanceLookups_(main);
  var memberRows = {};
  membersTable.rows.forEach(function (row) {
    var id = talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.MEMBER_ID));
    if (!id || talkyGatewayIsTestCode_(id)) return;
    memberRows[id.toUpperCase()] = row;
  });
  var ruleNames = {};
  talkyGatewayP2ReadTable_(main, 'Tutor_Reward_Rules').rows.forEach(function (row) {
    var code = talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.RULE_CODE)).toUpperCase();
    var name = talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.RULE_NAME));
    if (code && name && !ruleNames[code]) ruleNames[code] = name;
  });

  var wantedSession = sessionId.toUpperCase();
  var sessionAttendance = attendanceTable.rows.filter(function (row) {
    if (talkyGatewayText_(row.Session_ID).toUpperCase() !== wantedSession) return false;
    var mid = talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.MEMBER_ID));
    return !!mid && !talkyGatewayIsTestCode_(mid);
  });
  var memberIds = [];
  var seen = {};
  function addMember(id) {
    var key = talkyGatewayText_(id).toUpperCase();
    if (!key || seen[key]) return;
    seen[key] = true;
    memberIds.push(key);
  }
  // Roster = active Class_Enrollments rows UNION Members.Class_ID rows (same rule as class.members).
  var enrollTable = talkyGatewayP2ReadTable_(main, 'Class_Enrollments');
  var rosterIds = talkyGatewayP2ClassMemberIds_(classId, enrollTable.rows, membersTable.rows);
  var rosterSet = {};
  rosterIds.forEach(function (id) {
    addMember(id);
    rosterSet[talkyGatewayText_(id).toUpperCase()] = true;
  });
  sessionAttendance.forEach(function (row) {
    addMember(talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.MEMBER_ID)));
  });

  // Reward rows for this session: Tutor_Action_Requests AWARD_REWARD + XP_Transactions.
  var rewardEntries = [];
  var requestsSheet = main.getSheetByName('Tutor_Action_Requests');
  var requestRows = requestsSheet ? talkyGatewayP2ReadTable_(main, 'Tutor_Action_Requests').rows : [];
  requestRows.forEach(function (req) {
    if (talkyGatewayText_(req.Session_ID).toUpperCase() !== wantedSession) return;
    if (talkyGatewayText_(req.Action_Type).toUpperCase() !== 'AWARD_REWARD') return;
    var reqStatus = talkyGatewayText_(req.Request_Status).toUpperCase();
    if (/FAIL|CANCEL|VOID|REJECT|EXPIRED/.test(reqStatus)) return;
    var requestId = talkyGatewayText_(req.Request_ID);
    if (!requestId) return;
    var txRow = talkyGatewayFindRow_(txTable.rows, ['Request_ID'], requestId);
    if (!txRow) return;
    if (!talkyGatewayP2XpTransactionCounts_(txRow.Status)) return;
    var memberId = talkyGatewayText_(req.Member_ID) || talkyGatewayText_(talkyGatewayPick_(txRow, TALKY_GATEWAY_COLS.MEMBER_ID));
    if (!memberId || talkyGatewayIsTestCode_(memberId)) return;
    var code = talkyGatewayText_(req.Activity_Code) || talkyGatewayText_(talkyGatewayPick_(txRow, ['Activity_Code', 'Rule_Code']));
    var ruleName = ruleNames[code.toUpperCase()] || code;
    var reason = talkyGatewayText_(req.Reason) || talkyGatewayText_(talkyGatewayPick_(txRow, ['Reason', 'Description', 'Notes']));
    var timeRaw = txRow.Created_At || txRow.Timestamp || req.Updated_At || req.Created_At;
    var isDemerit = code.toUpperCase().indexOf('DEMERIT') !== -1;
    addMember(memberId);
    rewardEntries.push({
      Type: isDemerit ? 'DEMERIT' : 'MERIT',
      Source: 'REWARD',
      Member_ID: memberId,
      Member_Name: lookups.memberNames[memberId.toUpperCase()] || '',
      XP: talkyGatewayInt_(talkyGatewayPick_(txRow, ['XP', 'XP_Delta'])),
      Points: talkyGatewayInt_(talkyGatewayPick_(txRow, ['Points', 'Points_Delta'])),
      Reason: reason,
      Rule_Code: code.toUpperCase(),
      Rule_Name: ruleName,
      At: talkyGatewayIso_(timeRaw),
      __timeMs: talkyGatewayTimeValue_({ Started_At: timeRaw }),
      __order: 1,
      __index: 0
    });
  });

  // Attendance entries for this session.
  var attendanceEntries = sessionAttendance.map(function (row, index) {
    var memberId = talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.MEMBER_ID));
    var rawTime = talkyGatewayPick_(row, ['Checkin_Timestamp', 'Scanned_At', 'Recorded_At', 'Created_At']);
    var status = talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.ATT_STATUS)).toUpperCase();
    return {
      Type: status,
      Source: 'ATTENDANCE',
      Member_ID: memberId,
      Member_Name: lookups.memberNames[memberId.toUpperCase()] || talkyGatewayText_(row.Member_Name),
      XP: talkyGatewayInt_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.ATT_XP)),
      Points: talkyGatewayInt_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.ATT_POINTS)),
      Reason: talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.ATT_REASON)),
      Rule_Code: 'ATTENDANCE_' + status,
      Rule_Name: '',
      At: talkyGatewayIso_(rawTime),
      __timeMs: talkyGatewayTimeValue_({ Started_At: rawTime }),
      __order: 0,
      __index: index
    };
  });
  var entries = attendanceEntries.concat(rewardEntries).sort(function (a, b) {
    if (a.__timeMs !== b.__timeMs) return a.__timeMs - b.__timeMs;
    if (a.__order !== b.__order) return a.__order - b.__order;
    return (a.__index || 0) - (b.__index || 0);
  });

  // Per-member stats: counts from Attendance, XP and balance from XP_Transactions.
  var members = memberIds.map(function (key) {
    var row = memberRows[key];
    var memberId = row ? talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.MEMBER_ID)) : key;
    var attendanceRows = attendanceTable.rows.filter(function (r) {
      if (talkyGatewayText_(talkyGatewayPick_(r, TALKY_GATEWAY_COLS.MEMBER_ID)).toUpperCase() !== key) return false;
      var rowClass = talkyGatewayText_(r.Class_ID).toUpperCase();
      if (!admin && assigned.indexOf(rowClass) === -1) return false;
      return true;
    });
    var onTime = 0, late = 0, excused = 0, scanCount = 0, lastScanAt = '', lastMs = -1;
    attendanceRows.forEach(function (r) {
      var status = talkyGatewayText_(talkyGatewayPick_(r, TALKY_GATEWAY_COLS.ATT_STATUS)).toUpperCase();
      if (status === 'ON_TIME') onTime++;
      else if (status === 'LATE') late++;
      else if (status === 'EXCUSED') excused++;
      else return;
      scanCount++;
      var rawTime = talkyGatewayPick_(r, ['Checkin_Timestamp', 'Scanned_At', 'Recorded_At', 'Created_At']);
      var ms = talkyGatewayTimeValue_({ Started_At: rawTime });
      if (ms > lastMs) { lastMs = ms; lastScanAt = talkyGatewayIso_(rawTime); }
    });
    var totalXp = 0, pointsBalance = 0;
    txTable.rows.forEach(function (tx) {
      if (talkyGatewayText_(talkyGatewayPick_(tx, TALKY_GATEWAY_COLS.MEMBER_ID)).toUpperCase() !== key) return;
      if (!talkyGatewayP2XpTransactionCounts_(tx.Status)) return;
      totalXp += talkyGatewayInt_(talkyGatewayPick_(tx, ['XP', 'XP_Delta']));
      pointsBalance += talkyGatewayInt_(talkyGatewayPick_(tx, ['Points', 'Points_Delta']));
    });
    var sessionRowForMember = sessionAttendance.filter(function (r) {
      return talkyGatewayText_(talkyGatewayPick_(r, TALKY_GATEWAY_COLS.MEMBER_ID)).toUpperCase() === key;
    })[0];
    var attStatus = sessionRowForMember ? talkyGatewayText_(talkyGatewayPick_(sessionRowForMember, TALKY_GATEWAY_COLS.ATT_STATUS)).toUpperCase() : '';
    return {
      memberId: memberId,
      memberName: lookups.memberNames[key] || (row ? talkyGatewayText_(talkyGatewayPick_(row, TALKY_GATEWAY_COLS.MEMBER_NAME)) : ''),
      attendanceStatus: attStatus,
      attendanceXp: sessionRowForMember ? talkyGatewayInt_(talkyGatewayPick_(sessionRowForMember, TALKY_GATEWAY_COLS.ATT_XP)) : 0,
      attendancePoints: sessionRowForMember ? talkyGatewayInt_(talkyGatewayPick_(sessionRowForMember, TALKY_GATEWAY_COLS.ATT_POINTS)) : 0,
      totalXp: totalXp,
      pointsBalance: pointsBalance,
      scanCount: scanCount,
      onTimeCount: onTime,
      lateCount: late,
      excusedCount: excused,
      lastScanAt: lastScanAt,
      inClass: !!rosterSet[key]
    };
  }).sort(function (a, b) {
    var an = (a.memberName || a.memberId).toLowerCase();
    var bn = (b.memberName || b.memberId).toLowerCase();
    return an < bn ? -1 : an > bn ? 1 : 0;
  });

  var onTimeCount = 0, lateCount = 0, excusedCount = 0, totalXp = 0, totalPoints = 0;
  entries.forEach(function (e) {
    if (e.Type === 'ON_TIME') onTimeCount++;
    else if (e.Type === 'LATE') lateCount++;
    else if (e.Type === 'EXCUSED') excusedCount++;
    totalXp += e.XP;
    totalPoints += e.Points;
  });

  return {
    ok: true,
    status: 'OK',
    sessionId: talkyGatewayText_(sessionRow.Session_ID),
    classId: classId,
    className: lookups.classNames[classId.toUpperCase()] || '',
    sessionDate: talkyGatewayP2HistoryDate_(sessionRow.Session_Date),
    sessionStatus: talkyGatewayText_(sessionRow.Session_Status).toUpperCase(),
    startedAt: talkyGatewayIso_(sessionRow.Started_At),
    endedAt: talkyGatewayIso_(sessionRow.Ended_At),
    closedBy: talkyGatewayText_(sessionRow.Closed_By).toUpperCase(),
    totals: {
      totalXp: totalXp,
      totalPoints: totalPoints,
      onTime: onTimeCount,
      late: lateCount,
      excused: excusedCount,
      present: onTimeCount + lateCount,
      rewards: rewardEntries.length,
      entries: entries.length
    },
    members: members,
    entries: entries.map(function (e) {
      return {
        type: e.Type,
        source: e.Source,
        memberId: e.Member_ID,
        memberName: e.Member_Name,
        xp: e.XP,
        points: e.Points,
        reason: e.Reason,
        ruleCode: e.Rule_Code,
        ruleName: e.Rule_Name,
        at: e.At
      };
    })
  };
}

/* -------------------- MANUAL ATTENDANCE + CLASS ROSTER -------------------- */

/**
 * class.members for the app: real class roster = active Class_Enrollments rows UNION
 * Members.Class_ID rows. Test members (TST- / TEST) are always hidden.
 */
function talkyGatewayP2ClassMembers_(main, payload) {
  var classId = talkyGatewayText_(payload && payload.classId);
  if (!classId) throw talkyGatewayP2Error_('CLASS_REQUIRED', 'Class_ID is required.');
  var memberRows = talkyGatewayRequireRows_(main, 'Members');
  var enrollRows = talkyGatewayP2ReadTable_(main, 'Class_Enrollments').rows;
  var ids = talkyGatewayP2ClassMemberIds_(classId, enrollRows, memberRows);
  var byId = {};
  memberRows.forEach(function (row) {
    var m = talkyGatewayMemberOut_(row);
    if (m.Member_ID) byId[m.Member_ID.toUpperCase()] = m;
  });
  var members = ids.map(function (id) {
    var m = byId[talkyGatewayText_(id).toUpperCase()];
    if (!m) return null;
    return { Member_ID: m.Member_ID, Member_Name: m.Member_Name, Class_ID: m.Class_ID || classId, Active: m.Active };
  }).filter(function (m) { return !!m; }).sort(function (a, b) {
    return a.Member_ID < b.Member_ID ? -1 : a.Member_ID > b.Member_ID ? 1 : 0;
  });
  return { ok: true, status: 'OK', members: members };
}

/** Lowercase, trim and collapse repeated spaces for name matching. */
function talkyGatewayP2NormQuery_(value) {
  return talkyGatewayText_(value).toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Finds active, non-test members that match an ID (exact, case-insensitive) or part of a name
 * (case-insensitive, extra spaces ignored). Returns { ok, member } or { ok: false, code, candidates }.
 * Roster members are searched first. When nobody in the roster matches, a match in Members
 * outside the roster gives MEMBER_NOT_IN_CLASS.
 */
function talkyGatewayP2ResolveMemberForClass_(classId, memberRows, enrollRows, idQuery, nameQuery) {
  var rosterIds = talkyGatewayP2ClassMemberIds_(classId, enrollRows, memberRows);
  var roster = {};
  rosterIds.forEach(function (id) { roster[talkyGatewayText_(id).toUpperCase()] = true; });
  var all = [];
  memberRows.forEach(function (row) {
    var m = talkyGatewayMemberOut_(row);
    if (!m.Member_ID || !m.Active || talkyGatewayIsTestCode_(m.Member_ID)) return;
    all.push({ id: m.Member_ID, name: m.Member_Name || m.Member_ID });
  });
  function match(list, idQ, nameQ) {
    var idText = talkyGatewayText_(idQ).toUpperCase();
    if (idText) {
      var exact = list.filter(function (m) { return m.id.toUpperCase() === idText; });
      if (exact.length) return exact;
    }
    var q = talkyGatewayP2NormQuery_(nameQ || idQ);
    if (!q) return [];
    return list.filter(function (m) { return talkyGatewayP2NormQuery_(m.name).indexOf(q) !== -1; });
  }
  function sorted(list) {
    return list.slice().sort(function (a, b) {
      var an = a.name.toLowerCase();
      var bn = b.name.toLowerCase();
      return an < bn ? -1 : an > bn ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  }
  var rosterList = all.filter(function (m) { return !!roster[m.id.toUpperCase()]; });
  var found = match(rosterList, idQuery, nameQuery);
  if (found.length === 1) return { ok: true, member: found[0] };
  if (found.length > 1) {
    return {
      ok: false,
      code: 'MEMBER_AMBIGUOUS',
      candidates: sorted(found).map(function (m) { return { memberId: m.id, memberName: m.name }; })
    };
  }
  var outside = match(all, idQuery, nameQuery);
  if (outside.length) return { ok: false, code: 'MEMBER_NOT_IN_CLASS' };
  return { ok: false, code: 'MEMBER_NOT_FOUND' };
}

/**
 * attendance.scan manual path. Returns null when the old QR token flow must run.
 * A real QR token (Members.QR_Token) keeps the old flow. Otherwise memberId or memberName
 * is resolved on the server against the class roster.
 */
function talkyGatewayP2AttendanceScanOrNull_(main, actor, payload) {
  var token = talkyGatewayText_(payload && payload.memberToken);
  var idQuery = talkyGatewayText_(payload && payload.memberId);
  var nameQuery = talkyGatewayText_(payload && payload.memberName);
  var hasManual = !!(idQuery || nameQuery);
  if (!token && !hasManual) return null;
  if (token) {
    var members = talkyGatewayRequireRows_(main, 'Members');
    var byToken = talkyGatewayFindRow_(members, TALKY_GATEWAY_COLS.MEMBER_TOKEN, token);
    if (byToken) return null;
  }
  if (hasManual) return talkyGatewayP2AttendanceScanManual_(main, actor, payload);
  // Older app builds send manual text only in memberToken. Treat it as a name/ID query
  // when the text is not a known QR token. Unknown text still falls back to the QR error.
  var fallbackPayload = {};
  Object.keys(payload || {}).forEach(function (key) { fallbackPayload[key] = payload[key]; });
  fallbackPayload.memberId = token;
  fallbackPayload.memberName = token;
  try {
    return talkyGatewayP2AttendanceScanManual_(main, actor, fallbackPayload);
  } catch (err) {
    if (err && err.talkyGatewayCode === 'MEMBER_NOT_FOUND') return null;
    throw err;
  }
}

function talkyGatewayP2AttendanceScanManual_(main, actor, payload) {
  var sessionId = talkyGatewayText_(payload && payload.sessionId);
  if (!sessionId) throw talkyGatewayP2Error_('SESSION_REQUIRED', 'Session_ID is required.');
  var idQuery = talkyGatewayText_(payload && payload.memberId);
  var nameQuery = talkyGatewayText_(payload && payload.memberName);
  if (!idQuery && !nameQuery) throw talkyGatewayP2Error_('MEMBER_REQUIRED', 'Enter a member name or ID.');
  var requestId = talkyGatewayRequestKey_(payload, 'SCAN');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw talkyGatewayP2Error_('PROCESSING_BUSY', 'The server is busy. Try again.');
  var member = null;
  var classId = '';
  try {
    var existingRequest = talkyGatewayFindRequestRow_(main, requestId);
    if (existingRequest) {
      var replay = talkyGatewayAttendanceReplay_(main, existingRequest);
      if (replay) return { ok: true, status: 'OK', attendance: replay, replayed: true };
      throw talkyGatewayP2Error_('DUPLICATE_REQUEST', 'This request was already processed.');
    }
    var sessionRow = talkyGatewayFindRow_(talkyGatewayRequireRows_(main, 'Sessions'), ['Session_ID'], sessionId);
    if (!sessionRow) throw talkyGatewayP2Error_('SESSION_NOT_FOUND', 'Session not found.');
    if (talkyGatewayText_(sessionRow.Session_Status).toUpperCase() !== 'ACTIVE') {
      throw talkyGatewayP2Error_('SESSION_NOT_ACTIVE', 'This session is not active.');
    }
    classId = talkyGatewayText_(sessionRow.Class_ID);
    var memberRows = talkyGatewayRequireRows_(main, 'Members');
    var enrollRows = talkyGatewayP2ReadTable_(main, 'Class_Enrollments').rows;
    var resolved = talkyGatewayP2ResolveMemberForClass_(classId, memberRows, enrollRows, idQuery, nameQuery);
    if (!resolved.ok) {
      if (resolved.code === 'MEMBER_AMBIGUOUS') {
        var ambiguous = talkyGatewayP2Error_('MEMBER_AMBIGUOUS', 'More than one member matches. Pick one.');
        ambiguous.talkyGatewayExtra = { candidates: resolved.candidates };
        throw ambiguous;
      }
      if (resolved.code === 'MEMBER_NOT_IN_CLASS') throw talkyGatewayP2Error_('MEMBER_NOT_IN_CLASS', 'This member is not enrolled in this class.');
      throw talkyGatewayP2Error_('MEMBER_NOT_FOUND', 'No member found with that ID or name.');
    }
    member = resolved.member;
    var duplicate = talkyGatewayFindAttendanceRow_(main, sessionId, member.id, '');
    if (duplicate) throw talkyGatewayP2Error_('ATTENDANCE_DUPLICATE', 'This member is already recorded in this session.');
    var memberRow = talkyGatewayFindRow_(memberRows, TALKY_GATEWAY_COLS.MEMBER_ID, member.id);
    var qrToken = memberRow ? talkyGatewayText_(talkyGatewayPick_(memberRow, TALKY_GATEWAY_COLS.MEMBER_TOKEN)) : '';
    talkyGatewayEnqueueRequest_(main, actor, {
      Request_ID: requestId,
      Action_Type: 'ATTENDANCE_SCAN',
      Class_ID: classId,
      Session_ID: sessionId,
      Member_ID: member.id,
      QR_Token: qrToken
    });
  } finally {
    lock.releaseLock();
  }
  var result = talkyTutorBackendProcessRequest_(requestId);
  if (!result || !result.ok) {
    throw talkyGatewayP2Error_(
      String((result && (result.resultCode || result.status)) || 'ATTENDANCE_FAILED'),
      String((result && result.message) || 'Attendance could not be recorded.')
    );
  }
  var record = talkyGatewayReadAttendanceAfterProcess_(main, sessionId, member.id, requestId, result);
  if (!record) throw talkyGatewayP2Error_('ATTENDANCE_NOT_FOUND', 'Attendance was processed but the Attendance row could not be read back.');
  talkyGatewayAudit_(main, actor, 'ATTENDANCE_SCAN', '', 'COMPLETED', {
    sessionId: sessionId, memberId: member.id, attendanceId: record.Attendance_ID,
    status: record.Attendance_Status, xp: record.XP_Awarded, points: record.Points_Awarded,
    requestId: requestId, method: 'MANUAL'
  });
  return { ok: true, status: 'OK', attendance: record };
}

/* -------------------- APP UPDATE (app.latest) -------------------- */

/**
 * Release settings for app.latest. Change ONLY these lines when a new APK is released:
 * - VERSION_CODE: new versionCode (must be higher than the installed app).
 * - VERSION_NAME: shown as "Update available: vX.Y.Z".
 * - DOWNLOAD_URL: full APK asset in talky-class-manager-releases (exact name talky-class-manager.apk).
 * - SHA256: lowercase hex SHA-256 of that APK. The app refuses to install when it does not match.
 * - NOTES: short English release note (optional).
 */
var TALKY_APP_LATEST = {
  VERSION_CODE: 14,
  VERSION_NAME: '0.9.1-demo',
  DOWNLOAD_URL: 'https://github.com/talky-english-community/talky-class-manager-releases/releases/download/v0.9.1-demo/talky-class-manager.apk',
  SHA256: 'b85acb514e31b6bfbff60a5e0a4ddcae20c15fb2e18ae7c5d3e59f8fef143dc6',
  NOTES: 'Instant session detail after scan, excused and reward, tutor attendance row update, no full reload after actions.'
};

/**
 * app.latest: public action (no ID token). Returns the latest app version, APK URL,
 * SHA-256 and notes from TALKY_APP_LATEST. No sheet read, no file download.
 */
function talkyGatewayP2AppLatest_() {
  var cfg = TALKY_APP_LATEST || {};
  var versionCode = Number(cfg.VERSION_CODE);
  var versionName = talkyGatewayText_(cfg.VERSION_NAME);
  var downloadUrl = talkyGatewayText_(cfg.DOWNLOAD_URL);
  var sha256 = talkyGatewayText_(cfg.SHA256).toLowerCase();
  var notes = talkyGatewayText_(cfg.NOTES);
  var codeOk = Math.floor(versionCode) === versionCode && versionCode >= 1;
  var urlOk = /^https:\/\//.test(downloadUrl);
  var shaOk = /^[0-9a-f]{64}$/.test(sha256);
  if (!codeOk || !versionName || !urlOk || !shaOk) {
    throw talkyGatewayP2Error_('APP_LATEST_CONFIG_INVALID', 'App update settings are not valid.');
  }
  return {
    ok: true,
    status: 'OK',
    versionCode: versionCode,
    versionName: versionName,
    downloadUrl: downloadUrl,
    sha256: sha256,
    notes: notes
  };
}

/* --------------------------- CLASS UNARCHIVE ------------------------------ */

/**
 * class.unarchive: brings a soft-deleted (non-ACTIVE) class back to the active status.
 * ADMIN/OWNER only (dispatch check). Refuses when:
 *  - the class is already ACTIVE (CLASS_ALREADY_ACTIVE),
 *  - Classes has no ACTIVE row, so the active word cannot be resolved (CLASS_ACTIVE_STATUS_UNRESOLVED),
 *  - Classes uses more than one non-ACTIVE status word, so the archive word is unclear
 *    (CLASS_ARCHIVE_STATUS_AMBIGUOUS),
 *  - another ACTIVE class already uses the same name (CLASS_NAME_DUPLICATE),
 *  - the class has more members than its Capacity (CAPACITY_BELOW_MEMBERS).
 * Writes Class_Status = ACTIVE (and Updated_At when that column exists), reopens a
 * Tutor_Class_Assignments row when the class tutor is active and has no ACTIVE row,
 * audits ADMIN_CLASS_UNARCHIVE, and returns the restored class as `klass`.
 */
function talkyGatewayP2ClassUnarchive_(main, actor, payload) {
  var classId = talkyGatewayText_(payload && payload.classId);
  if (!classId) throw talkyGatewayP2Error_('CLASS_REQUIRED', 'Class_ID is required.');
  talkyGatewayRequireNotTest_(classId);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw talkyGatewayP2Error_('PROCESSING_BUSY', 'The server is busy. Try again.');
  try {
    var classesTable = talkyGatewayP2ReadTable_(main, 'Classes');
    if (!classesTable.sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Classes' is not available in staging.");
    var target = talkyGatewayFindRow_(classesTable.rows, ['Class_ID'], classId);
    if (!target) throw talkyGatewayP2Error_('CLASS_NOT_FOUND', 'Class not found.');

    var currentStatus = talkyGatewayText_(target.Class_Status).toUpperCase();
    if (currentStatus === 'ACTIVE') throw talkyGatewayP2Error_('CLASS_ALREADY_ACTIVE', 'This class is already active.');

    // Resolve the active word and the archive word from the real Classes rows. Never guess.
    var activeWord = '';
    var inactiveWords = [];
    classesTable.rows.forEach(function (row) {
      var id = talkyGatewayText_(row.Class_ID);
      if (!id || talkyGatewayIsTestCode_(id)) return;
      var status = talkyGatewayText_(row.Class_Status).toUpperCase();
      if (!status) return;
      if (status === 'ACTIVE') activeWord = status;
      else if (inactiveWords.indexOf(status) === -1) inactiveWords.push(status);
    });
    if (!activeWord) {
      throw talkyGatewayP2Error_('CLASS_ACTIVE_STATUS_UNRESOLVED',
        'Could not find the active Class_Status word in Classes. Nothing was changed.');
    }
    if (inactiveWords.length !== 1 || inactiveWords[0] !== currentStatus) {
      throw talkyGatewayP2Error_('CLASS_ARCHIVE_STATUS_AMBIGUOUS',
        'Classes uses more than one non-ACTIVE Class_Status word, so the archive word is unclear. Fix the Class_Status values in the sheet first. Nothing was changed.');
    }
    var archiveWord = inactiveWords[0];

    var targetName = talkyGatewayText_(target.Class_Name);
    var duplicate = targetName !== '' && classesTable.rows.some(function (row) {
      var id = talkyGatewayText_(row.Class_ID);
      if (!id || id === classId || talkyGatewayIsTestCode_(id)) return false;
      if (talkyGatewayText_(row.Class_Status).toUpperCase() !== activeWord) return false;
      return talkyGatewayText_(row.Class_Name).toLowerCase() === targetName.toLowerCase();
    });
    if (duplicate) {
      throw talkyGatewayP2Error_('CLASS_NAME_DUPLICATE',
        'Another active class already uses this name. Rename one of them before unarchiving.');
    }

    var enrollTable = talkyGatewayP2ReadTable_(main, 'Class_Enrollments');
    var memberTable = talkyGatewayP2ReadTable_(main, 'Members');
    var counts = talkyGatewayP2ActiveEnrollCounts_(enrollTable.rows);
    var memberIds = talkyGatewayP2ClassMemberIds_(classId, enrollTable.rows, memberTable.rows);
    var currentCount = Math.max(counts[classId] || 0, memberIds.length);
    var capacity = Number(talkyGatewayText_(target.Capacity));
    if (isFinite(capacity) && capacity > 0 && currentCount > capacity) {
      throw talkyGatewayP2Error_('CAPACITY_BELOW_MEMBERS',
        'Capacity (' + capacity + ') is lower than the current member count (' + currentCount + ').');
    }

    var now = new Date();
    var updates = { Class_Status: activeWord };
    if (classesTable.headers.indexOf('Updated_At') !== -1) updates.Updated_At = now;
    talkyGatewayUpdateByHeader_(classesTable.sheet, classesTable.headers, target.__rowNumber, updates);

    // class.delete ended the assignment rows. Reopen one when the tutor is still active.
    var assignmentTable = talkyGatewayP2ReadTable_(main, 'Tutor_Class_Assignments');
    var assignmentId = '';
    var tutorId = talkyGatewayText_(target.Tutor_ID);
    if (assignmentTable.sheet && tutorId) {
      var hasActive = assignmentTable.rows.some(function (row) {
        return talkyGatewayText_(row.Class_ID) === classId && talkyGatewayP2AssignmentStatus_(row) === 'ACTIVE';
      });
      var tutorRow = talkyGatewayP2ProfilesRows_(main).filter(function (p) {
        return talkyGatewayText_(p.Tutor_ID) === tutorId;
      })[0];
      var tutorOk = tutorRow && talkyTutorBackendIsTrue_(tutorRow.Active) && !talkyGatewayIsTestCode_(tutorId);
      if (!hasActive && tutorOk) {
        assignmentId = talkyGatewayP2NextNumericId_(assignmentTable.rows, 'Assignment_ID', 'TCA-', 4);
        var assignmentRow = {
          Assignment_ID: assignmentId,
          Tutor_ID: tutorId,
          Class_ID: classId,
          Assignment_Status: 'ACTIVE',
          Assigned_By: String(actor.Login_Email || '').trim().toLowerCase(),
          Assigned_At: now,
          Ended_At: '',
          Notes: 'Reopened by class.unarchive'
        };
        talkyGatewayAppendByHeader_(assignmentTable.sheet, assignmentTable.headers, assignmentRow);
        assignmentTable.rows.push({
          Assignment_ID: assignmentId, Tutor_ID: tutorId, Class_ID: classId, Assignment_Status: 'ACTIVE', Ended_At: ''
        });
      }
    }

    talkyGatewayAudit_(main, actor, 'ADMIN_CLASS_UNARCHIVE', tutorId || '', 'COMPLETED', {
      classId: classId,
      previousStatus: archiveWord,
      classStatus: activeWord,
      assignmentId: assignmentId
    });

    target.Class_Status = activeWord;
    var tutorMapAfter = talkyGatewayP2ClassTutorMapFrom_(classesTable.rows, assignmentTable.rows);
    var names = talkyGatewayP2NameMapFrom_(talkyGatewayP2ProfilesRows_(main));
    return {
      ok: true,
      status: 'OK',
      classId: classId,
      restored: true,
      previousStatus: archiveWord,
      classStatus: activeWord,
      assignmentId: assignmentId,
      klass: talkyGatewayP2ClassOutFromRow_(target, counts, tutorMapAfter, names)
    };
  } finally {
    lock.releaseLock();
  }
}

/** Wraps base class.enrollMembers so every per-member result message is English. */
function talkyGatewayP2EnrollMembersEn_(main, actor, payload) {
  var out = talkyGatewayEnrollMembers_(main, actor, payload);
  if (out && Array.isArray(out.results)) {
    out.results = out.results.map(function (r) {
      var code = String((r && r.code) || '').toUpperCase();
      var message = TALKY_GATEWAY_P2_ERRORS[code];
      if (!message) message = r && r.ok ? 'Member enrolled.' : 'Enrollment failed.';
      return { memberId: r.memberId, ok: r.ok === true, code: r.code, message: message };
    });
  }
  return out;
}

/* ====================== END TALKY CLASS MANAGER PHASE 2 ==================== */

/* ========================= LEADERBOARD + XP (PUBLIC + ADMIN) ================ */

var TALKY_GATEWAY_P2_LEADERBOARD = {
  // First day of the current semester (Asia/Jakarta). XP and placement rows dated before this
  // day are not counted. Change this date for the next semester. Old rows stay in the sheets.
  SEMESTER_START: '2026-12-01',
  TOP_LIMIT: 20,
  NICKNAME_HEADER: 'Nickname',
  XP_SHEET: 'XP_Transactions',
  XP_COLUMNS: ['XP', 'XP_Delta', 'XP_Awarded'],
  XP_DATE_COLUMNS: ['Transaction_Date', 'Created_At', 'Date', 'Timestamp', 'Awarded_At', 'Updated_At'],
  ATTENDANCE_SHEET: 'Attendance',
  ATT_DATE_COLUMNS: ['Checkin_Timestamp', 'Created_At', 'Recorded_At', 'Timestamp', 'Date'],
  GAME_CODE_PART: 'GAME',
  COMPLETED_REQUEST_STATUS: ['COMPLETED', 'DONE', 'PROCESSED', 'SUCCESS', 'APPROVED', 'APPLIED']
};

var TALKY_GATEWAY_P2_ACHIEVEMENTS = [
  { code: 'ON_TIME_5', label: 'On Time 5x' },
  { code: 'NO_ALPHA_4', label: '4 Sessions No Alpha' },
  { code: 'GAME_WINNER_3', label: 'Game Winner 3x' },
  { code: 'PLACEMENT_DONE', label: 'Placement Complete' }
];

/** Start of the semester as epoch ms (Asia/Jakarta is UTC+7 all year). */
function talkyGatewayP2LeaderboardSemesterStartMs_() {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(talkyGatewayText_(TALKY_GATEWAY_P2_LEADERBOARD.SEMESTER_START));
  if (!m) return 0;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - 7 * 60 * 60 * 1000;
}

/**
 * Epoch ms for one sheet date value. Date values keep their time. A date-only value
 * (yyyy-mm-dd or dd/mm/yyyy) is midnight Asia/Jakarta. Returns null when blank or unreadable.
 */
function talkyGatewayP2LeaderboardDateMs_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]') {
    var t = value.getTime();
    return isNaN(t) ? null : t;
  }
  if (typeof value === 'number') {
    return isFinite(value) && value > 100000000000 ? value : null;
  }
  var text = talkyGatewayText_(value);
  if (!text) return null;
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (m) return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - 7 * 60 * 60 * 1000;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (m) return Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1])) - 7 * 60 * 60 * 1000;
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(text) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(text)) {
    text = text.replace(' ', 'T') + '+07:00';
  }
  var parsed = Date.parse(text);
  return isNaN(parsed) ? null : parsed;
}

/** True when the date is inside the current semester. A blank or unreadable date is counted. */
function talkyGatewayP2LeaderboardInSemester_(value) {
  var ms = talkyGatewayP2LeaderboardDateMs_(value);
  if (ms === null) return true;
  return ms >= talkyGatewayP2LeaderboardSemesterStartMs_();
}

/** First non-empty date column of a row. */
function talkyGatewayP2LeaderboardPickDate_(row, keys) {
  for (var i = 0; i < keys.length; i++) {
    var value = row && row[keys[i]];
    if (value !== undefined && value !== null && String(value).trim() !== '') return value;
  }
  return '';
}

/**
 * THE total-XP function for the leaderboard. Change only this function when the daily XP
 * source moves. Total = sum of XP_Transactions.XP_Delta in this semester + the single
 * Placement_Attempts.XP_Awarded row per member in this semester. Test IDs are left out.
 * Nothing is written here and placement.submit writes no XP_Transactions row.
 */
function talkyGatewayP2LeaderboardTotalXpByMember_(main) {
  var totals = {};
  var lb = TALKY_GATEWAY_P2_LEADERBOARD;
  function add(memberId, xp) {
    var id = talkyGatewayText_(memberId).toUpperCase();
    var delta = talkyGatewayInt_(xp);
    if (!id || talkyGatewayIsTestCode_(id) || !delta) return;
    totals[id] = (totals[id] || 0) + delta;
  }
  talkyGatewayP2ReadTable_(main, lb.XP_SHEET).rows.forEach(function (row) {
    if (!talkyGatewayP2XpTransactionCounts_(row.Status)) return;
    if (!talkyGatewayP2LeaderboardInSemester_(talkyGatewayP2LeaderboardPickDate_(row, lb.XP_DATE_COLUMNS))) return;
    add(talkyGatewayText_(row.Member_ID), talkyGatewayPick_(row, lb.XP_COLUMNS));
  });
  talkyGatewayP2ReadTable_(main, 'Placement_Attempts').rows.forEach(function (row) {
    if (!talkyGatewayP2LeaderboardInSemester_(talkyGatewayP2LeaderboardPickDate_(row, ['Submitted_At', 'Created_At', 'Started_At']))) return;
    add(talkyGatewayText_(row.Member_ID), row.XP_Awarded);
  });
  return totals;
}

/** Adds the "Nickname" header to Members once when missing. Full_Name is never changed. */
function talkyGatewayP2LeaderboardMembersTable_(main) {
  var table = talkyGatewayP2ReadTable_(main, 'Members');
  if (!table.sheet || !table.headers.length) return table;
  var header = TALKY_GATEWAY_P2_LEADERBOARD.NICKNAME_HEADER;
  var exists = table.headers.some(function (h) { return talkyGatewayText_(h).toLowerCase() === 'nickname'; });
  if (exists) return table;
  try {
    table.sheet.getRange(1, table.headers.length + 1, 1, 1).setValues([[header]]);
    table.headers = table.headers.concat([header]);
  } catch (e) { /* Header could not be added. Nickname falls back to the first word of Full_Name. */ }
  return table;
}

/** Nickname column when filled; else the first word of Full_Name. Real names are never changed. */
function talkyGatewayP2LeaderboardNickname_(row) {
  var custom = talkyGatewayText_(row && row.Nickname);
  if (custom) return custom;
  var fullName = talkyGatewayText_(row && (row.Full_Name || row.Member_Name || row.Name));
  var first = fullName ? fullName.split(/\s+/)[0] : '';
  return first || 'Member';
}

/**
 * Automatic achievements (no XP), per member, for the current semester only:
 *   ON_TIME_5     5 Attendance rows with Attendance_Status ON_TIME.
 *   NO_ALPHA_4    the member's last 4 CLOSED/ENDED/COMPLETED sessions in their class(es) each
 *                 have an Attendance row (ON_TIME, LATE or EXCUSED). A missing row is alpha.
 *   GAME_WINNER_3 3 processed reward requests (Action_Type AWARD_REWARD) with a GAME* Activity_Code.
 *                 Empty when Tutor_Action_Requests has no Activity_Code column.
 *   PLACEMENT_DONE one Placement_Attempts row in this semester.
 */
function talkyGatewayP2LeaderboardAchievementsByMember_(main) {
  var lb = TALKY_GATEWAY_P2_LEADERBOARD;
  var flags = {};
  function flag(memberId, code) {
    var id = talkyGatewayText_(memberId).toUpperCase();
    if (!id || talkyGatewayIsTestCode_(id)) return;
    if (!flags[id]) flags[id] = {};
    flags[id][code] = true;
  }

  // Attendance rows in this semester: on-time count and recorded sessions (not alpha).
  var onTime = {};
  var recorded = {};
  talkyGatewayP2ReadTable_(main, lb.ATTENDANCE_SHEET).rows.forEach(function (row) {
    if (!talkyGatewayP2LeaderboardInSemester_(talkyGatewayP2LeaderboardPickDate_(row, lb.ATT_DATE_COLUMNS))) return;
    var id = talkyGatewayText_(row.Member_ID).toUpperCase();
    if (!id || talkyGatewayIsTestCode_(id)) return;
    var sid = talkyGatewayText_(row.Session_ID).toUpperCase();
    var status = talkyGatewayText_(row.Attendance_Status || row.Status).toUpperCase();
    if (status === 'ON_TIME') onTime[id] = (onTime[id] || 0) + 1;
    if (sid && (status === 'ON_TIME' || status === 'LATE' || status === 'EXCUSED')) recorded[id + '|' + sid] = true;
  });
  Object.keys(onTime).forEach(function (id) { if (onTime[id] >= 5) flag(id, 'ON_TIME_5'); });

  // Member -> classes from active Class_Enrollments rows and Members.Class_ID.
  var memberClasses = {};
  function addClass(memberId, classId) {
    var id = talkyGatewayText_(memberId).toUpperCase();
    var cid = talkyGatewayText_(classId);
    if (!id || !cid || talkyGatewayIsTestCode_(id)) return;
    if (!memberClasses[id]) memberClasses[id] = {};
    memberClasses[id][cid] = true;
  }
  talkyGatewayP2ReadTable_(main, 'Class_Enrollments').rows.forEach(function (row) {
    var status = talkyGatewayText_(row.Enrollment_Status).toUpperCase();
    if (TALKY_GATEWAY_P2_ACTIVE_ENROLL.indexOf(status) === -1) return;
    addClass(row.Member_ID, row.Class_ID);
  });
  talkyGatewayP2ReadTable_(main, 'Members').rows.forEach(function (row) { addClass(row.Member_ID, row.Class_ID); });

  var closedSessions = talkyGatewayP2ReadTable_(main, 'Sessions').rows.filter(function (row) {
    var status = talkyGatewayText_(row.Session_Status).toUpperCase();
    if (status !== 'CLOSED' && status !== 'ENDED' && status !== 'COMPLETED') return false;
    return talkyGatewayP2LeaderboardInSemester_(talkyGatewayP2LeaderboardPickDate_(row, ['Session_Date', 'Started_At', 'Ended_At', 'Created_At']));
  }).map(function (row) {
    return {
      classId: talkyGatewayText_(row.Class_ID),
      sessionId: talkyGatewayText_(row.Session_ID).toUpperCase(),
      when: talkyGatewayP2LeaderboardDateMs_(talkyGatewayP2LeaderboardPickDate_(row, ['Session_Date', 'Started_At', 'Ended_At', 'Created_At'])) || 0
    };
  }).filter(function (s) { return s.classId && s.sessionId; })
    .sort(function (a, b) { return a.when - b.when; });
  Object.keys(memberClasses).forEach(function (id) {
    var mine = closedSessions.filter(function (s) { return memberClasses[id][s.classId]; });
    if (mine.length < 4) return;
    var clean = mine.slice(-4).every(function (s) { return !!recorded[id + '|' + s.sessionId]; });
    if (clean) flag(id, 'NO_ALPHA_4');
  });

  // Game winner 3x from processed reward requests with a GAME* Activity_Code.
  var requestTable = talkyGatewayP2ReadTable_(main, 'Tutor_Action_Requests');
  var hasActivityCode = requestTable.headers.some(function (h) { return talkyGatewayText_(h).toLowerCase() === 'activity_code'; });
  if (requestTable.sheet && hasActivityCode) {
    var gameWins = {};
    requestTable.rows.forEach(function (row) {
      if (talkyGatewayText_(row.Action_Type).toUpperCase() !== 'AWARD_REWARD') return;
      if (talkyGatewayText_(row.Activity_Code).toUpperCase().indexOf(lb.GAME_CODE_PART) === -1) return;
      var status = talkyGatewayText_(row.Request_Status || row.Status).toUpperCase();
      if (status && lb.COMPLETED_REQUEST_STATUS.indexOf(status) === -1) return;
      if (!talkyGatewayP2LeaderboardInSemester_(talkyGatewayP2LeaderboardPickDate_(row, ['Created_At', 'Updated_At', 'Client_Created_At']))) return;
      var id = talkyGatewayText_(row.Member_ID).toUpperCase();
      if (!id || talkyGatewayIsTestCode_(id)) return;
      gameWins[id] = (gameWins[id] || 0) + 1;
    });
    Object.keys(gameWins).forEach(function (id) { if (gameWins[id] >= 3) flag(id, 'GAME_WINNER_3'); });
  }

  // Placement selesai: a Placement_Attempts row in this semester.
  talkyGatewayP2ReadTable_(main, 'Placement_Attempts').rows.forEach(function (row) {
    if (!talkyGatewayP2LeaderboardInSemester_(talkyGatewayP2LeaderboardPickDate_(row, ['Submitted_At', 'Created_At', 'Started_At']))) return;
    flag(row.Member_ID, 'PLACEMENT_DONE');
  });

  var out = {};
  Object.keys(flags).forEach(function (id) {
    out[id] = TALKY_GATEWAY_P2_ACHIEVEMENTS.filter(function (a) { return flags[id][a.code]; })
      .map(function (a) { return { code: a.code, label: a.label }; });
  });
  return out;
}

/** All real members (TST- left out) with XP, level, badge and achievements. Sorted by total XP. */
function talkyGatewayP2LeaderboardMembers_(main) {
  var totals = talkyGatewayP2LeaderboardTotalXpByMember_(main);
  var achievements = talkyGatewayP2LeaderboardAchievementsByMember_(main);
  var table = talkyGatewayP2LeaderboardMembersTable_(main);
  var classNames = {};
  talkyGatewayP2ReadTable_(main, 'Classes').rows.forEach(function (row) {
    var cid = talkyGatewayText_(row.Class_ID);
    if (cid) classNames[cid] = talkyGatewayText_(row.Class_Name);
  });
  // Members has no Class_ID column: the class comes from the active Class_Enrollments row.
  var enrollClass = {};
  talkyGatewayP2ReadTable_(main, 'Class_Enrollments').rows.forEach(function (row) {
    var status = talkyGatewayText_(row.Enrollment_Status).toUpperCase();
    if (TALKY_GATEWAY_P2_ACTIVE_ENROLL.indexOf(status) === -1) return;
    var mid = talkyGatewayText_(row.Member_ID).toUpperCase();
    var cid = talkyGatewayText_(row.Class_ID);
    if (mid && cid && !enrollClass[mid]) enrollClass[mid] = cid;
  });
  var entries = [];
  table.rows.forEach(function (row) {
    var id = talkyGatewayText_(row.Member_ID || row.ID);
    if (!id || talkyGatewayIsTestCode_(id)) return;
    var totalXp = totals[id.toUpperCase()] || 0;
    var lvl = talkyGatewayP2PlacementLevel_(totalXp);
    var classId = talkyGatewayText_(row.Class_ID) || enrollClass[id.toUpperCase()] || '';
    entries.push({
      memberId: id,
      nickname: talkyGatewayP2LeaderboardNickname_(row),
      fullName: talkyGatewayText_(row.Full_Name || row.Member_Name || row.Name),
      classId: classId,
      className: classId ? (classNames[classId] || '') : '',
      totalXp: totalXp,
      level: lvl.level,
      badge: lvl.badge,
      achievements: achievements[id.toUpperCase()] || []
    });
  });
  entries.sort(function (a, b) {
    if (b.totalXp !== a.totalXp) return b.totalXp - a.totalXp;
    var an = a.nickname.toLowerCase();
    var bn = b.nickname.toLowerCase();
    if (an !== bn) return an < bn ? -1 : 1;
    return a.memberId < b.memberId ? -1 : a.memberId > b.memberId ? 1 : 0;
  });
  entries.forEach(function (entry, index) { entry.rank = index + 1; });
  return entries;
}

/** leaderboard.top: public, no ID token. Top 20 by total XP. Only nickname + XP + level + badge. */
function talkyGatewayP2LeaderboardTop_(main) {
  var all = talkyGatewayP2LeaderboardMembers_(main).filter(function (e) { return e.totalXp > 0; });
  var top = all.slice(0, TALKY_GATEWAY_P2_LEADERBOARD.TOP_LIMIT).map(function (e) {
    return { rank: e.rank, nickname: e.nickname, totalXp: e.totalXp, level: e.level, badge: e.badge };
  });
  return {
    ok: true,
    status: 'OK',
    semesterStart: TALKY_GATEWAY_P2_LEADERBOARD.SEMESTER_START,
    totalMembers: all.length,
    top: top
  };
}

/** leaderboard.admin: active ADMIN/OWNER/TUTOR. All real members, optional classId filter via Class_Enrollments. */
function talkyGatewayP2LeaderboardAdmin_(main, actor, payload) {
  var classId = talkyGatewayText_(payload && payload.classId).toUpperCase();
  var entries = talkyGatewayP2LeaderboardMembers_(main);
  if (classId) {
    var roster = {};
    talkyGatewayP2ReadTable_(main, 'Class_Enrollments').rows.forEach(function (row) {
      if (talkyGatewayText_(row.Class_ID).toUpperCase() !== classId) return;
      var status = talkyGatewayText_(row.Enrollment_Status).toUpperCase();
      if (TALKY_GATEWAY_P2_ACTIVE_ENROLL.indexOf(status) === -1) return;
      var id = talkyGatewayText_(row.Member_ID).toUpperCase();
      if (id) roster[id] = true;
    });
    entries = entries.filter(function (e) { return !!roster[e.memberId.toUpperCase()]; });
  }
  var members = entries.map(function (e) {
    return {
      rank: e.rank,
      memberId: e.memberId,
      nickname: e.nickname,
      fullName: e.fullName,
      classId: e.classId,
      className: e.className,
      totalXp: e.totalXp,
      level: e.level,
      badge: e.badge,
      achievements: e.achievements
    };
  });
  return {
    ok: true,
    status: 'OK',
    semesterStart: TALKY_GATEWAY_P2_LEADERBOARD.SEMESTER_START,
    classId: classId,
    total: members.length,
    members: members
  };
}


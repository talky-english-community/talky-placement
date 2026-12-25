/* ======================= WEB PLACEMENT TEST (PUBLIC) ====================== */
/* Source of truth: placement/question-bank.json. The answer keys stay in this server-side
 * file only; placement.paper never returns them.
 * placement.paper and placement.submit are public: talkyGatewayP2PublicDispatch_ handles
 * them BEFORE the ID token check, exactly like the wallet card link.
 * Attempts are stored once per member in the new sheet Placement_Attempts; one summary
 * row is appended to the existing Placement_Results sheet. XP is stored once in
 * Placement_Attempts.XP_Awarded only (no XP_Transactions row). The leaderboard total
 * reads that column plus XP_Transactions, so XP is never counted twice.
 */

var TALKY_GATEWAY_P2_PLACEMENT_BANK = {
 "meta": {
  "title": "Talky Placement Test",
  "source": "Google Form 1dNpfgWPR-5JGebhRaMpSoD7KnphMyN7HGUAInGipajY",
  "totalQuestions": 40,
  "timerMinutes": 45,
  "weights": {
   "part1": 1,
   "part2": 2,
   "part3": 3
  },
  "totalWeight": 82,
  "bands": {
   "start": "under 50",
   "speak": "50 to 75",
   "boost": "over 75"
  },
  "intro": "Placement test Talky English Community. Total 40 soal pilihan ganda. Kerjakan sendiri tanpa membuka kamus atau mencari jawaban. Gunakan email yang SAMA dengan email saat pendaftaran."
 },
 "passages": {
  "P1": {
   "title": "Reading Passage 1",
   "for": [
    25,
    26
   ],
   "text": "Rina wakes up at five every morning. First, she helps her mother prepare breakfast. Then she rides her bicycle to school because the bus is often late. After school, she joins the English club on Mondays and Wednesdays. In the evening, she does her homework and reads a book before going to sleep."
  },
  "P2": {
   "title": "Reading Passage 2",
   "for": [
    39,
    40
   ],
   "text": "Many students believe that studying late at night helps them remember more. However, researchers have found that sleep plays a crucial role in storing new information in the brain. Students who sleep well after studying usually perform better on tests than those who stay up all night. Therefore, experts recommend reviewing the material earlier in the day and getting at least eight hours of sleep."
  }
 },
 "questions": [
  {
   "id": "Q01",
   "number": 1,
   "part": 1,
   "weight": 1,
   "skill": "grammar",
   "question": "1. She ___ a student.",
   "options": [
    "am",
    "are",
    "be",
    "is"
   ],
   "answer": 3
  },
  {
   "id": "Q02",
   "number": 2,
   "part": 1,
   "weight": 1,
   "skill": "grammar",
   "question": "2. They ___ football every Sunday.",
   "options": [
    "play",
    "plays",
    "playing",
    "is play"
   ],
   "answer": 0
  },
  {
   "id": "Q03",
   "number": 3,
   "part": 1,
   "weight": 1,
   "skill": "grammar",
   "question": "3. My brother ___ a new bike.",
   "options": [
    "have",
    "has",
    "is",
    "do"
   ],
   "answer": 1
  },
  {
   "id": "Q04",
   "number": 4,
   "part": 1,
   "weight": 1,
   "skill": "grammar",
   "question": "4. There ___ two books on the table.",
   "options": [
    "is",
    "am",
    "are",
    "be"
   ],
   "answer": 2
  },
  {
   "id": "Q05",
   "number": 5,
   "part": 1,
   "weight": 1,
   "skill": "grammar",
   "question": "5. ___ you like pizza?",
   "options": [
    "Do",
    "Does",
    "Are",
    "Is"
   ],
   "answer": 0
  },
  {
   "id": "Q06",
   "number": 6,
   "part": 1,
   "weight": 1,
   "skill": "grammar",
   "question": "6. Yesterday, we ___ to the beach.",
   "options": [
    "go",
    "goes",
    "went",
    "going"
   ],
   "answer": 2
  },
  {
   "id": "Q07",
   "number": 7,
   "part": 1,
   "weight": 1,
   "skill": "grammar",
   "question": "7. This is ___ umbrella.",
   "options": [
    "a",
    "the",
    "many",
    "an"
   ],
   "answer": 3
  },
  {
   "id": "Q08",
   "number": 8,
   "part": 1,
   "weight": 1,
   "skill": "grammar",
   "question": "8. Look! The children ___ in the park.",
   "options": [
    "are playing",
    "play",
    "plays",
    "played"
   ],
   "answer": 0
  },
  {
   "id": "Q09",
   "number": 9,
   "part": 1,
   "weight": 1,
   "skill": "vocabulary",
   "question": "9. A person who teaches students at school is a ___.",
   "options": [
    "doctor",
    "driver",
    "farmer",
    "teacher"
   ],
   "answer": 3
  },
  {
   "id": "Q10",
   "number": 10,
   "part": 1,
   "weight": 1,
   "skill": "vocabulary",
   "question": "10. The opposite of \"hot\" is ___.",
   "options": [
    "warm",
    "big",
    "cold",
    "small"
   ],
   "answer": 2
  },
  {
   "id": "Q11",
   "number": 11,
   "part": 1,
   "weight": 1,
   "skill": "vocabulary",
   "question": "11. We use ___ to cut paper.",
   "options": [
    "a spoon",
    "scissors",
    "a pillow",
    "a pencil"
   ],
   "answer": 1
  },
  {
   "id": "Q12",
   "number": 12,
   "part": 1,
   "weight": 1,
   "skill": "vocabulary",
   "question": "12. Tuesday, Wednesday, ___, Friday.",
   "options": [
    "Thursday",
    "Sunday",
    "Monday",
    "Saturday"
   ],
   "answer": 0
  },
  {
   "id": "Q13",
   "number": 13,
   "part": 2,
   "weight": 2,
   "skill": "grammar",
   "question": "13. If it rains tomorrow, we ___ at home.",
   "options": [
    "stay",
    "stayed",
    "would stay",
    "will stay"
   ],
   "answer": 3
  },
  {
   "id": "Q14",
   "number": 14,
   "part": 2,
   "weight": 2,
   "skill": "grammar",
   "question": "14. She has lived in Bandung ___ 2018.",
   "options": [
    "for",
    "since",
    "during",
    "ago"
   ],
   "answer": 1
  },
  {
   "id": "Q15",
   "number": 15,
   "part": 2,
   "weight": 2,
   "skill": "grammar",
   "question": "15. My sister is ___ than me.",
   "options": [
    "tall",
    "the tallest",
    "taller",
    "more taller"
   ],
   "answer": 2
  },
  {
   "id": "Q16",
   "number": 16,
   "part": 2,
   "weight": 2,
   "skill": "grammar",
   "question": "16. I was watching TV when the phone ___.",
   "options": [
    "rang",
    "ring",
    "rings",
    "was ring"
   ],
   "answer": 0
  },
  {
   "id": "Q17",
   "number": 17,
   "part": 2,
   "weight": 2,
   "skill": "grammar",
   "question": "17. You ___ wear a helmet when you ride a motorcycle. It is the rule.",
   "options": [
    "can",
    "might",
    "would",
    "must"
   ],
   "answer": 3
  },
  {
   "id": "Q18",
   "number": 18,
   "part": 2,
   "weight": 2,
   "skill": "grammar",
   "question": "18. This is the ___ movie I have ever seen.",
   "options": [
    "good",
    "best",
    "better",
    "most good"
   ],
   "answer": 1
  },
  {
   "id": "Q19",
   "number": 19,
   "part": 2,
   "weight": 2,
   "skill": "grammar",
   "question": "19. The cake ___ by my mother yesterday.",
   "options": [
    "made",
    "is made",
    "was made",
    "making"
   ],
   "answer": 2
  },
  {
   "id": "Q20",
   "number": 20,
   "part": 2,
   "weight": 2,
   "skill": "grammar",
   "question": "20. He asked me ___ I wanted some water.",
   "options": [
    "if",
    "that",
    "what",
    "which"
   ],
   "answer": 0
  },
  {
   "id": "Q21",
   "number": 21,
   "part": 2,
   "weight": 2,
   "skill": "vocabulary",
   "question": "21. I was so ___ after running for an hour that I needed to rest.",
   "options": [
    "delicious",
    "exhausted",
    "dangerous",
    "polite"
   ],
   "answer": 1
  },
  {
   "id": "Q22",
   "number": 22,
   "part": 2,
   "weight": 2,
   "skill": "vocabulary",
   "question": "22. \"Borrow\" means to ___.",
   "options": [
    "give something to someone",
    "buy something",
    "throw something away",
    "take something and return it later"
   ],
   "answer": 3
  },
  {
   "id": "Q23",
   "number": 23,
   "part": 2,
   "weight": 2,
   "skill": "vocabulary",
   "question": "23. I forgot my homework, so I have to ___ to my teacher.",
   "options": [
    "celebrate",
    "recycle",
    "apologize",
    "decorate"
   ],
   "answer": 2
  },
  {
   "id": "Q24",
   "number": 24,
   "part": 2,
   "weight": 2,
   "skill": "vocabulary",
   "question": "24. A \"habit\" is something you do ___.",
   "options": [
    "regularly, often without thinking",
    "rarely and by accident",
    "only on holidays",
    "for the first time"
   ],
   "answer": 0
  },
  {
   "id": "Q25",
   "number": 25,
   "part": 2,
   "weight": 2,
   "skill": "reading",
   "question": "25. Why does Rina ride a bicycle to school?",
   "options": [
    "She likes exercising",
    "The bus is often late",
    "Her school is very close",
    "Her mother asks her to"
   ],
   "answer": 1,
   "passageId": "P1"
  },
  {
   "id": "Q26",
   "number": 26,
   "part": 2,
   "weight": 2,
   "skill": "reading",
   "question": "26. When does Rina join the English club?",
   "options": [
    "Every morning",
    "Every evening",
    "On weekends",
    "On Mondays and Wednesdays"
   ],
   "answer": 3,
   "passageId": "P1"
  },
  {
   "id": "Q27",
   "number": 27,
   "part": 3,
   "weight": 3,
   "skill": "grammar",
   "question": "27. If I ___ more time, I would learn another language.",
   "options": [
    "have",
    "will have",
    "had",
    "would have"
   ],
   "answer": 2
  },
  {
   "id": "Q28",
   "number": 28,
   "part": 3,
   "weight": 3,
   "skill": "grammar",
   "question": "28. By the time we arrived, the movie ___.",
   "options": [
    "had already started",
    "already started",
    "has already started",
    "was already start"
   ],
   "answer": 0
  },
  {
   "id": "Q29",
   "number": 29,
   "part": 3,
   "weight": 3,
   "skill": "grammar",
   "question": "29. The girl ___ won the contest is my cousin.",
   "options": [
    "whom",
    "whose",
    "which",
    "who"
   ],
   "answer": 3
  },
  {
   "id": "Q30",
   "number": 30,
   "part": 3,
   "weight": 3,
   "skill": "grammar",
   "question": "30. She suggested ___ the museum on Saturday.",
   "options": [
    "to visit",
    "visiting",
    "visit",
    "to visiting"
   ],
   "answer": 1
  },
  {
   "id": "Q31",
   "number": 31,
   "part": 3,
   "weight": 3,
   "skill": "grammar",
   "question": "31. I wish I ___ speak French fluently.",
   "options": [
    "can",
    "will",
    "could",
    "would"
   ],
   "answer": 2
  },
  {
   "id": "Q32",
   "number": 32,
   "part": 3,
   "weight": 3,
   "skill": "grammar",
   "question": "32. Not only ___ the exam, but she also got the highest score.",
   "options": [
    "did she pass",
    "she passed",
    "she did pass",
    "passed she"
   ],
   "answer": 0
  },
  {
   "id": "Q33",
   "number": 33,
   "part": 3,
   "weight": 3,
   "skill": "grammar",
   "question": "33. Despite ___ hard, he failed the test.",
   "options": [
    "study",
    "studied",
    "he studied",
    "studying"
   ],
   "answer": 3
  },
  {
   "id": "Q34",
   "number": 34,
   "part": 3,
   "weight": 3,
   "skill": "grammar",
   "question": "34. She ___ for two hours when her friend finally arrived.",
   "options": [
    "waited",
    "had been waiting",
    "has waited",
    "was wait"
   ],
   "answer": 1
  },
  {
   "id": "Q35",
   "number": 35,
   "part": 3,
   "weight": 3,
   "skill": "vocabulary",
   "question": "35. The government plans to ___ new rules to reduce plastic waste.",
   "options": [
    "imitate",
    "inhabit",
    "implement",
    "inherit"
   ],
   "answer": 2
  },
  {
   "id": "Q36",
   "number": 36,
   "part": 3,
   "weight": 3,
   "skill": "vocabulary",
   "question": "36. Her speech was very ___. It made everyone want to join the volunteer program.",
   "options": [
    "persuasive",
    "hesitant",
    "temporary",
    "ancient"
   ],
   "answer": 0
  },
  {
   "id": "Q37",
   "number": 37,
   "part": 3,
   "weight": 3,
   "skill": "vocabulary",
   "question": "37. \"Reliable\" most nearly means ___.",
   "options": [
    "easy to break",
    "able to be trusted",
    "very expensive",
    "hard to find"
   ],
   "answer": 1
  },
  {
   "id": "Q38",
   "number": 38,
   "part": 3,
   "weight": 3,
   "skill": "vocabulary",
   "question": "38. Many animal species are in danger of ___ because they are losing their habitat.",
   "options": [
    "expression",
    "extension",
    "exhibition",
    "extinction"
   ],
   "answer": 3
  },
  {
   "id": "Q39",
   "number": 39,
   "part": 3,
   "weight": 3,
   "skill": "reading",
   "question": "39. What is the main idea of the passage?",
   "options": [
    "Studying at night is always best",
    "Students should never review material",
    "Good sleep helps students remember what they learn",
    "Researchers dislike tests"
   ],
   "answer": 2,
   "passageId": "P2"
  },
  {
   "id": "Q40",
   "number": 40,
   "part": 3,
   "weight": 3,
   "skill": "reading",
   "question": "40. What do experts recommend?",
   "options": [
    "Reviewing earlier in the day and getting enough sleep",
    "Studying only at night",
    "Sleeping less than eight hours",
    "Skipping review"
   ],
   "answer": 0,
   "passageId": "P2"
  }
 ]
};

var TALKY_GATEWAY_P2_PLACEMENT = {
  ATTEMPTS_SHEET: 'Placement_Attempts',
  ATTEMPTS_COLUMNS: [
    'Attempt_ID', 'Member_ID', 'Started_At', 'Submitted_At', 'Raw_Weighted', 'Total_Weight',
    'Score_Percent', 'Band', 'XP_Awarded', 'Level_Reached', 'Badge', 'Answers_JSON', 'Request_ID', 'Created_At'
  ],
  RESULTS_SHEET: 'Placement_Results',
  TOTAL_WEIGHT: 82,
  TIMER_MINUTES: 45,
  EMAIL_RE: /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/,
  LEVELS: [
    { min: 0, level: 'L1', badge: 'Spark' },
    { min: 500, level: 'L2', badge: 'Starter' },
    { min: 1200, level: 'L3', badge: 'Chatter' },
    { min: 2100, level: 'L4', badge: 'Speaker' },
    { min: 3300, level: 'L5', badge: 'Debater' },
    { min: 5000, level: 'L6', badge: 'Storyteller' },
    { min: 7200, level: 'L7', badge: 'Leader' },
    { min: 10200, level: 'L8', badge: 'Champion' },
    { min: 14300, level: 'L9', badge: 'Talky Legend' }
  ]
};

/** English version of placement/question-bank.json meta.intro (the whole web UI is English). */
function talkyGatewayP2PlacementIntro_() {
  return 'Talky English Community placement test. 40 multiple-choice questions. ' +
    'Work on your own without a dictionary or searching for answers. ' +
    'Use the SAME email you used when you registered.';
}

function talkyGatewayP2PlacementTotalWeight_() {
  var total = 0;
  TALKY_GATEWAY_P2_PLACEMENT_BANK.questions.forEach(function (q) { total += Number(q.weight) || 0; });
  return total;
}

function talkyGatewayP2PlacementRows_(main, sheetName) {
  var sheet = main.getSheetByName(sheetName);
  if (!sheet) return [];
  var table = talkyTutorBackendReadTable_(sheet, 1) || {};
  return table.rows || [];
}

function talkyGatewayP2PlacementMemberRows_(main, sheetName, memberId) {
  var wanted = talkyGatewayText_(memberId).toUpperCase();
  if (!wanted) return [];
  return talkyGatewayP2PlacementRows_(main, sheetName).filter(function (row) {
    return talkyGatewayText_(row.Member_ID).toUpperCase() === wanted;
  });
}

/** Validates memberId + email for both public placement actions. */
function talkyGatewayP2PlacementValidateMember_(main, payload) {
  var memberId = talkyGatewayText_(payload && payload.memberId);
  if (!memberId) throw talkyGatewayP2Error_('MEMBER_REQUIRED', 'Member ID is required.');
  if (talkyGatewayIsTestCode_(memberId)) {
    throw talkyGatewayP2Error_('TEST_MEMBER_BLOCKED', 'Test member IDs cannot be used.');
  }
  var row = talkyGatewayFindMemberRow_(main, memberId);
  if (!row) throw talkyGatewayP2Error_('MEMBER_NOT_FOUND', 'Member not found.');
  var email = talkyGatewayText_(payload && payload.email).toLowerCase();
  if (!email || email.length > 254 || !TALKY_GATEWAY_P2_PLACEMENT.EMAIL_RE.test(email)) {
    throw talkyGatewayP2Error_('EMAIL_INVALID', 'Enter a valid email address.');
  }
  var memberEmail = talkyGatewayText_(row.Email).toLowerCase();
  if (memberEmail && memberEmail !== email) {
    throw talkyGatewayP2Error_('EMAIL_MISMATCH', 'The email does not match the email on this member ID.');
  }
  return { memberId: talkyGatewayText_(row.Member_ID), row: row, email: email };
}

/** Placement_Attempts sheet with its header row. Creates the sheet when missing. */
function talkyGatewayP2PlacementAttemptsSheet_(main) {
  var cfg = TALKY_GATEWAY_P2_PLACEMENT;
  var sheet = main.getSheetByName(cfg.ATTEMPTS_SHEET);
  if (!sheet) {
    sheet = main.insertSheet(cfg.ATTEMPTS_SHEET);
    if (!sheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Placement_Attempts' could not be created.");
  }
  var table = talkyTutorBackendReadTable_(sheet, 1) || {};
  var headers = table.headers || [];
  var rows = table.rows || [];
  if (!headers.length || !talkyGatewayText_(headers[0])) {
    sheet.getRange(1, 1, 1, cfg.ATTEMPTS_COLUMNS.length).setValues([cfg.ATTEMPTS_COLUMNS]);
    headers = cfg.ATTEMPTS_COLUMNS.slice();
    rows = [];
  }
  // Show date + time in the timestamp columns. Display only; stored Date values are unchanged.
  talkyGatewayP2PlacementTimeFormat_(sheet, headers);
  return { sheet: sheet, headers: headers, rows: rows };
}

/** Number format yyyy-mm-dd hh:mm:ss for Started_At, Submitted_At and Created_At (best effort). */
function talkyGatewayP2PlacementTimeFormat_(sheet, headers) {
  if (!sheet || !headers || !headers.length) return;
  var wanted = { Started_At: true, Submitted_At: true, Created_At: true };
  for (var i = 0; i < headers.length; i++) {
    if (!wanted[talkyGatewayText_(headers[i])]) continue;
    try {
      var lastRow = sheet.getLastRow();
      if (lastRow < 2) continue;
      var range = sheet.getRange(2, i + 1, lastRow - 1, 1);
      if (range && typeof range.setNumberFormat === 'function') range.setNumberFormat('yyyy-mm-dd hh:mm:ss');
    } catch (e) { /* Display format only. Stored Date values stay valid. */ }
  }
}

/** placement.paper: public, no ID token. Returns the 40 questions WITHOUT answer keys. */
function talkyGatewayP2PlacementPaper_(main, payload) {
  var member = talkyGatewayP2PlacementValidateMember_(main, payload);
  var cfg = TALKY_GATEWAY_P2_PLACEMENT;
  if (talkyGatewayP2PlacementMemberRows_(main, cfg.ATTEMPTS_SHEET, member.memberId).length > 0 ||
      talkyGatewayP2PlacementMemberRows_(main, cfg.RESULTS_SHEET, member.memberId).length > 0) {
    throw talkyGatewayP2Error_('PLACEMENT_ALREADY_TAKEN', 'This member already has a recorded placement test.');
  }
  var bank = TALKY_GATEWAY_P2_PLACEMENT_BANK;
  var questions = bank.questions.map(function (q) {
    var out = {
      id: q.id, number: q.number, part: q.part, weight: q.weight, skill: q.skill,
      question: q.question, options: q.options.slice()
    };
    if (q.passageId) out.passageId = q.passageId;
    return out;
  });
  var now = new Date();
  return {
    ok: true,
    status: 'OK',
    title: bank.meta.title,
    intro: talkyGatewayP2PlacementIntro_(),
    timerMinutes: cfg.TIMER_MINUTES,
    totalQuestions: questions.length,
    totalWeight: talkyGatewayP2PlacementTotalWeight_(),
    startedAt: talkyGatewayIso_(now),
    serverTime: talkyGatewayIso_(now),
    passages: bank.passages,
    questions: questions
  };
}

/** Validates the answers map. Missing questions are allowed (counted as wrong); bad keys or values are rejected. */
function talkyGatewayP2PlacementNormalizeAnswers_(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw talkyGatewayP2Error_('ANSWERS_INVALID', 'Answers are invalid. Send a map of Q01 to Q40 with values 0 to 3.');
  }
  var bank = TALKY_GATEWAY_P2_PLACEMENT_BANK;
  var byId = {};
  bank.questions.forEach(function (q) { byId[q.id] = q; });
  var picked = {};
  Object.keys(raw).forEach(function (key) {
    var q = byId[key];
    var value = raw[key];
    var valid = q && typeof value === 'number' && isFinite(value) && Math.floor(value) === value &&
      value >= 0 && value < q.options.length && value <= 3;
    if (!valid) {
      throw talkyGatewayP2Error_('ANSWERS_INVALID', 'Answers are invalid. Send a map of Q01 to Q40 with values 0 to 3.');
    }
    picked[key] = value;
  });
  var ordered = {};
  bank.questions.forEach(function (q) {
    if (picked[q.id] !== undefined) ordered[q.id] = picked[q.id];
  });
  return ordered;
}

function talkyGatewayP2PlacementBand_(scorePercent) {
  if (scorePercent < 50) return 'Start';
  if (scorePercent <= 75) return 'Speak';
  return 'Boost';
}

function talkyGatewayP2PlacementXp_(scorePercent) {
  if (scorePercent < 50) return scorePercent * 42;
  if (scorePercent <= 75) return 2100 + (scorePercent - 50) * 204;
  return 7200 + (scorePercent - 75) * 120;
}

/** Server-side scoring: weighted correct answers / 82 x 100, rounded to a whole number. */
function talkyGatewayP2PlacementScore_(answers) {
  var bank = TALKY_GATEWAY_P2_PLACEMENT_BANK;
  var raw = 0;
  var total = 0;
  bank.questions.forEach(function (q) {
    var weight = Number(q.weight) || 0;
    total += weight;
    if (answers[q.id] !== undefined && Number(answers[q.id]) === Number(q.answer)) raw += weight;
  });
  var scorePercent = Math.round((raw / total) * 100);
  return {
    rawWeighted: raw,
    totalWeight: total,
    scorePercent: scorePercent,
    band: talkyGatewayP2PlacementBand_(scorePercent),
    xpAwarded: talkyGatewayP2PlacementXp_(scorePercent)
  };
}

function talkyGatewayP2PlacementLevel_(totalXp) {
  var xp = Number(totalXp) || 0;
  var levels = TALKY_GATEWAY_P2_PLACEMENT.LEVELS;
  var chosen = levels[0];
  levels.forEach(function (l) { if (xp >= l.min) chosen = l; });
  return { level: chosen.level, badge: chosen.badge };
}

/** XP before this placement: sum of XP_Transactions.XP_Delta for the member. Missing sheet = 0. */
function talkyGatewayP2PlacementExistingXp_(main, memberId) {
  var wanted = talkyGatewayText_(memberId).toUpperCase();
  var total = 0;
  talkyGatewayP2PlacementRows_(main, 'XP_Transactions').forEach(function (row) {
    if (talkyGatewayText_(row.Member_ID).toUpperCase() !== wanted) return;
    total += talkyGatewayInt_(talkyGatewayPick_(row, ['XP_Delta', 'XP_Awarded']));
  });
  return total;
}

/** Optional startedAt from the client, accepted only when it is within the last 24 hours and not in the future. */
function talkyGatewayP2PlacementStartedAt_(value, now) {
  var parsed = new Date(talkyGatewayText_(value));
  if (isNaN(parsed.getTime())) return now;
  var t = parsed.getTime();
  if (t > now.getTime() + 5 * 60 * 1000) return now;
  if (t < now.getTime() - 24 * 60 * 60 * 1000) return now;
  return parsed;
}

/**
 * Server-side 45-minute check on real Date values (never on the sheet display text).
 * The start time is kept inside the 45-minute window before the submit time.
 */
function talkyGatewayP2PlacementClampStartedAt_(startedAt, now) {
  var windowMs = TALKY_GATEWAY_P2_PLACEMENT.TIMER_MINUTES * 60 * 1000;
  if (now.getTime() - startedAt.getTime() > windowMs + 60 * 1000) {
    return new Date(now.getTime() - windowMs);
  }
  return startedAt;
}

function talkyGatewayP2PlacementOutFromRow_(main, row, replay) {
  var memberId = talkyGatewayText_(row.Member_ID);
  var xpAwarded = talkyGatewayInt_(row.XP_Awarded);
  var totalXp = talkyGatewayP2PlacementExistingXp_(main, memberId) + xpAwarded;
  var lvl = talkyGatewayP2PlacementLevel_(totalXp);
  return {
    ok: true,
    status: 'OK',
    replay: !!replay,
    attemptId: talkyGatewayText_(row.Attempt_ID),
    memberId: memberId,
    scorePercent: talkyGatewayInt_(row.Score_Percent),
    band: talkyGatewayText_(row.Band),
    rawWeighted: talkyGatewayInt_(row.Raw_Weighted),
    totalWeight: talkyGatewayInt_(row.Total_Weight) || TALKY_GATEWAY_P2_PLACEMENT.TOTAL_WEIGHT,
    xpAwarded: xpAwarded,
    totalXp: totalXp,
    level: talkyGatewayText_(row.Level_Reached) || lvl.level,
    badge: talkyGatewayText_(row.Badge) || lvl.badge,
    submittedAt: talkyGatewayIso_(row.Submitted_At)
  };
}

/** placement.submit: public, no ID token. Scores, writes once, idempotent by requestId. */
function talkyGatewayP2PlacementSubmit_(main, payload) {
  var member = talkyGatewayP2PlacementValidateMember_(main, payload);
  var requestId = talkyGatewayText_(payload && payload.requestId);
  if (!requestId) throw talkyGatewayP2Error_('REQUEST_ID_REQUIRED', 'requestId is required.');
  if (requestId.length > 128) throw talkyGatewayP2Error_('REQUEST_ID_INVALID', 'requestId is invalid.');
  var answers = talkyGatewayP2PlacementNormalizeAnswers_(payload && payload.answers);
  var cfg = TALKY_GATEWAY_P2_PLACEMENT;

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw talkyGatewayP2Error_('PROCESSING_BUSY', 'The server is busy. Try again.');
  try {
    var attempts = talkyGatewayP2PlacementAttemptsSheet_(main);

    // Same requestId: replay the stored result (no second row). Same requestId for another member is refused.
    var byRequest = talkyGatewayFindRow_(attempts.rows, ['Request_ID'], requestId);
    if (byRequest) {
      if (talkyGatewayText_(byRequest.Member_ID).toUpperCase() !== member.memberId.toUpperCase()) {
        throw talkyGatewayP2Error_('REQUEST_ID_CONFLICT', 'requestId was already used for another member.');
      }
      return talkyGatewayP2PlacementOutFromRow_(main, byRequest, true);
    }

    // Once only per member: an attempt or an existing placement row blocks a new submit.
    if (talkyGatewayP2PlacementMemberRows_(main, cfg.ATTEMPTS_SHEET, member.memberId).length > 0) {
      throw talkyGatewayP2Error_('PLACEMENT_ALREADY_TAKEN', 'This member already has a recorded placement test.');
    }
    var resultsSheet = main.getSheetByName(cfg.RESULTS_SHEET);
    if (!resultsSheet) throw talkyGatewayP2Error_('SHEET_MISSING', "Sheet 'Placement_Results' is not available in staging.");
    var resultsTable = talkyTutorBackendReadTable_(resultsSheet, 1) || { headers: [], rows: [] };
    var resultRows = resultsTable.rows || [];
    if (talkyGatewayFindRow_(resultRows, ['Member_ID'], member.memberId)) {
      throw talkyGatewayP2Error_('PLACEMENT_ALREADY_TAKEN', 'This member already has a recorded placement test.');
    }

    var calc = talkyGatewayP2PlacementScore_(answers);
    var now = new Date();
    var startedAt = talkyGatewayP2PlacementClampStartedAt_(talkyGatewayP2PlacementStartedAt_(payload && payload.startedAt, now), now);
    var totalXp = talkyGatewayP2PlacementExistingXp_(main, member.memberId) + calc.xpAwarded;
    var lvl = talkyGatewayP2PlacementLevel_(totalXp);
    var attemptId = talkyGatewayP2NextNumericId_(attempts.rows, 'Attempt_ID', 'PLA-');
    var placementId = talkyGatewayP2NextNumericId_(resultRows, 'Placement_Result_ID', 'PLR-');

    talkyGatewayAppendByHeader_(attempts.sheet, attempts.headers, {
      Attempt_ID: attemptId,
      Member_ID: member.memberId,
      Started_At: startedAt,
      Submitted_At: now,
      Raw_Weighted: calc.rawWeighted,
      Total_Weight: calc.totalWeight,
      Score_Percent: calc.scorePercent,
      Band: calc.band,
      XP_Awarded: calc.xpAwarded,
      Level_Reached: lvl.level,
      Badge: lvl.badge,
      Answers_JSON: JSON.stringify(answers),
      Request_ID: requestId,
      Created_At: now
    });
    // Show the time in Started_At / Submitted_At / Created_At on the new row too.
    talkyGatewayP2PlacementTimeFormat_(attempts.sheet, attempts.headers);
    talkyGatewayAppendByHeader_(resultsSheet, resultsTable.headers, {
      Placement_Result_ID: placementId,
      Member_ID: member.memberId,
      Form_Response_ID: '',
      Test_Date: talkyGatewayDateOnly_(now),
      Raw_Score: calc.rawWeighted,
      Score_Max: calc.totalWeight,
      Recommended_Level: calc.band,
      Assigned_Level: calc.band,
      Review_Status: 'PENDING',
      Reviewed_By: '',
      Reviewed_At: '',
      Notes: 'Web placement test'
    });

    return {
      ok: true,
      status: 'OK',
      replay: false,
      attemptId: attemptId,
      placementResultId: placementId,
      memberId: member.memberId,
      scorePercent: calc.scorePercent,
      band: calc.band,
      rawWeighted: calc.rawWeighted,
      totalWeight: calc.totalWeight,
      xpAwarded: calc.xpAwarded,
      totalXp: totalXp,
      level: lvl.level,
      badge: lvl.badge,
      submittedAt: talkyGatewayIso_(now)
    };
  } finally {
    lock.releaseLock();
  }
}


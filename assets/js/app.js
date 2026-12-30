// Shared app state, permissions, navigation and reusable UI.
// Feature implementations are in features/. Event handlers are in events.js.

'use strict';

const $ = s => document.querySelector(s),
  esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

const names = [
  'Atlas',
  'Echo',
  'Vex',
  'Cipher',
  'Warden',
  'Rook',
  'Nova',
  'Flint',
  'Sable',
  'Bolt',
  'Ghost',
  'Havoc',
  'Ash',
  'Vector',
  'Talon',
  'Cinder',
  'Dax',
  'Spectre',
  'Kite',
  'Ranger',
  'Sparks',
  'Drift',
  'Frost',
  'Relay'
];

const catalog = window.SOB_DEMO;

const companies = catalog.companies.map(c => c.name);

const units = [
  'Brigade HQ',
  ...catalog.companies.flatMap(c => c.platoons.map(p => c.name + ' / ' + p + ' Platoon')),
  ...companies.map(c => c + ' / Warden'),
  'Unassigned',
  ...companies.map(c => c + ' / Company HQ'),
  'Warden HQ'
];

const squadNames = ['Platoon HQ', 'Squad 1', 'Squad 2', 'Squad 3', 'Squad 4'];

const companyDays = Object.fromEntries(catalog.companies.map(c => [c.name, c.operationDay]));

const legacyUnits = {
  'Alpha Company / 1st Platoon': units[1],
  'Alpha Company / 2nd Platoon': units[2],
  'Bravo Company / 1st Platoon': units[3],
  'Bravo Company / 2nd Platoon': units[4]
};

const normalizedUnit = u => legacyUnits[u] || u;

const elementLabel = (unit, squad) => unit + (squad ? ' / ' + squad : '');

const ranks = catalog.catalogs.ranks;

const trainings = catalog.catalogs.training;

const awardGroups = catalog.awardGroups, awardNames = catalog.catalogs.awards, tracks = catalog.specializationTracks;

const shops = catalog.shops.map(([code, name]) => code + ' · ' + name);

const perms = [
  'Manage personnel & billets',
  'Record attendance',
  'Log training',
  'Manage examinations',
  'Issue awards',
  'Manage S-Shop staffing',
  'Manage roles',
  'Manage operation scores',
  'Review applications'
];

const roles = ['Member', 'Leadership', 'Trainer', 'Recruiter', 'Administrator'];

const communityPages = ['home', 'organization', 'personnel', 'leaderboard', 'shops', 'profile'];

const roleList = () => role.split(' + ');

const hasRole = r => roleList().includes(r) || roleList().includes('Administrator');

const defaultPermissions = {
  Member: [],
  Leadership: [perms[0], perms[1], perms[3], perms[4], perms[5], perms[7]],
  Trainer: [perms[2]],
  Recruiter: ['Review applications'],
  Administrator: [...perms, 'Review applications']
};

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const weekday = date => weekdays[new Date(date + 'T12:00:00Z').getUTCDay()];

const presentStates = ['Present', 'Late', 'Partial'];

const attendanceStates = ['Pending', 'Present', 'Late', 'Partial', 'Absent', 'Excused', 'LOA'];

const initial = () => ({
  people: catalog.members.map((m, i) => {
    let parts = m.unit.split(' / '), unit = parts.slice(0, 2).join(' / '), squad = parts[2] || (unit.includes('Platoon') ? 'Platoon HQ' : '');
    return {
      ...m,
      unit,
      squad,
      shops: [...m.shops],
      shopAssignments: {},
      quals: [...m.training],
      awards: [...m.awards],
      ftx: [...m.ftx],
      exams: [...m.exams],
      status: m.status === 'Leave' ? 'LOA' : m.status,
      role: i === 0 ? 'Administrator' : i === 3 ? 'Trainer' : i < 7 ? 'Leadership' : 'Member'
    }
  }),
  events: catalog.operations.map(e => ({name: e.name, date: e.date, attendance: {}})),
  roles: structuredClone(defaultPermissions),
  applications: [],
  log: [],
  trainingLog: [],
  examLog: [],
  awardLog: []
});

// ---- Demo data and local storage ----

function seed() {
  let d = initial();
  d.events.forEach((e, j) => d.people.forEach((p, i) => {
    if (!requiredForDay(p, weekday(e.date))) return;
    e.attendance[p.id] = p.status === 'LOA' ? 'LOA' : p.status === 'Reserve' ? 'Not required' : (i + j) % 7 === 0 ? 'Excused' : (i + j) % 9 === 0 ? 'Absent' : 'Present'
  }));
  return d
}

let db;

try {
  db = JSON.parse(localStorage.getItem('sob-demo-v1')) || seed()
} catch {
  db = seed()
}

function upgrade() {
  if (!db.accessV2) {
    db.roles = structuredClone(defaultPermissions);
    db.accessV2 = true
  }
  if (!db.applications) db.applications = [];
  if (!db.shopTeams) db.shopTeams = {};
  for (let shop of shops) db.shopTeams[shop] ??= [];
  for (let [i, p] of db.people.entries()) {
    p.unit = normalizedUnit(p.unit);
    if (p.squad === undefined) p.squad = p.unit.includes(' / ') ? (p.billet.includes('Platoon') ? 'Platoon HQ' : squadNames[1 + i % 4]) : '';
    if (!p.shopAssignments) {
      let oldShop = p.shop;
      p.shops = [
        ...new Set(oldShop !== undefined ? (oldShop && oldShop !== 'None' ? [oldShop] : []) : Array.isArray(p.shops) ? p.shops : [])
      ].filter(x => shops.includes(x));
      p.shopAssignments = {};
      if (oldShop && p.shops.includes(oldShop) && p.shopTeam) p.shopAssignments[oldShop] = p.shopTeam
    }
    p.shops = memberships(p).filter(x => shops.includes(x));
    delete p.shop;
    delete p.shopTeam;
    if (p.billet === 'Platoon Leader') p.billet = 'Platoon CO';
    if (p.billet === 'Platoon Sergeant') p.billet = 'Platoon XO';
    if (p.billet === 'Company Staff') {
      p.legacyUnit = p.unit;
      p.legacyBillet = p.billet;
      p.unit = 'Unassigned';
      p.squad = '';
      p.billet = 'Unbilleted'
    }
    if (!p.unit.includes('Platoon')) p.squad = '';
    delete p.operationDays;
    p.ftx ??= [];
    p.quals ??= [];
    p.exams ??= [];
    p.awards ??= [];
    if (!ranks.includes(p.rank)) {
      p.legacyRank = p.rank;
      p.rank = p.rank === 'Lieutenant' ? 'First Lieutenant' : 'Trooper'
    }
    if (p.unit === 'ARC Detachment' || p.unit === 'Support Detachment') {
      p.legacyUnit = p.unit;
      p.unit = 'Unassigned';
      p.squad = '';
      p.billet = 'Unbilleted'
    }
    if (p.discordId === undefined) p.discordId = String(100000000000000000n + BigInt(i + 1));
    if (p.role === 'Examiner') p.role = 'Leadership'
  }
  // Convert the old generic Warden billet without inventing leadership appointments.
  // If the seven trooper seats are already occupied, keep the member in their
  // company Warden section for manual billet review.
  for (const p of db.people) {
    if (!p.unit.endsWith(' / Warden') || p.billet !== 'Warden Member') continue;
    p.legacyUnit = p.unit;
    p.legacyBillet = p.billet;
    p.billet = availableBillets(p.unit, '', p).includes('Trooper') ? 'Trooper' : 'Unbilleted';
  }
  for (let e of db.events) {
    if (!e.rosterV2) {
      const old = e.attendance || {}, oldSignups = e.signups || {}, oldUnits = e.units || {};
      e.attendance = {};
      e.signups = {};
      e.scheduled = {};
      e.dayBillets = {};
      e.units = {};
      e.sources = {};
      e.importedAt = null;
      e.state = 'Submitted';
      e.operationDay = weekday(e.date);
      for (let p of db.people) {
        let scheduled = requiredForDay(p, e.operationDay),
          actual = old[p.id],
          signup = oldSignups[p.id] || (scheduled ?
          (Number(String(p.id).split('-').at(-1)) % 7 === 0 ? 'No response' : 'Signed up') :
          (presentStates.includes(actual) ? 'Signed up' : 'No response'));
        if (scheduled || ['Signed up', 'Tentative'].includes(signup) || presentStates.includes(actual)) {
          addRosterRow(e, p, scheduled, signup, scheduled ? 'Scheduled' : 'Demo sign-up');
          e.attendance[p.id] = attendanceStates.includes(actual) ? actual : 'Pending';
          e.units[p.id] = oldUnits[p.id] || p.unit
        }
      }
      e.rosterV2 = true;
      if (Object.values(e.attendance).includes('Pending')) e.state = 'Draft'
    }
    if (!e.companyScheduleV8) {
      e.operationDay = weekday(e.date);
      for (let id of Object.keys(e.attendance)) {
        let p = db.people.find(x => x.id === id);
        if (!p) continue;
        let original = e.originalUnits?.[id] || p.unit;
        let billet = e.dayBillets?.[id] || p.billet;
        let matched = requiredForDay(p, e.operationDay, original, billet);
        e.scheduled[id] = matched;
        if (!matched && !presentStates.includes(e.attendance[id]) && !['Signed up', 'Tentative'].includes(e.signups[id]) && e.sources[id] !== 'Manual walk-in') {
          for (let key of [
            'attendance',
            'signups',
            'scheduled',
            'dayBillets',
            'units',
            'sources',
            'originalUnits',
            'originalSquads',
            'actualSquads',
            'submitted'
          ]) if (e[key]) delete e[key][id]
        }
      }
      e.companyScheduleV8 = true
    }
    if (!e.brigadeScheduleV081) {
      let pendingAdded = false;
      for (let p of db.people) {
        let id = p.id, exists = Object.hasOwn(e.attendance, id), original = exists ? (e.originalUnits?.[id] || p.unit) : p.unit;
        let billet = exists ? (e.dayBillets[id] || p.billet) : p.billet;
        if (original !== 'Brigade HQ' || !requiredForDay(p, e.operationDay, original, billet) || (!exists && p.joined && p.joined > e.date)) continue;
        if (exists) {
          e.scheduled[id] = true;
          e.dayBillets[id] = billet
        }
        else {
          addRosterRow(e, p, true, 'No response', 'Scheduled billet');
          pendingAdded = true
        }
      }
      if (pendingAdded) e.state = 'Draft';
      e.brigadeScheduleV081 = true;
    }
  }

}

function initializeRecordMetadata() {
  for (let e of db.events) {
    e.originalSquads ??= {};
    e.actualSquads ??= {};
    e.submitted ??= Object.fromEntries(e.state === 'Submitted' ?
      Object.keys(e.attendance).filter(id => e.attendance[id] !== 'Pending').map(id => [id, {by: 'Previous demo submission', date: e.date}]) :
      []);
    for (let id of Object.keys(e.attendance)) {
      let p = db.people.find(x => x.id === id);
      e.units[id] = normalizedUnit(e.units[id]);
      e.originalUnits ??= {};
      e.originalUnits[id] = normalizedUnit(e.originalUnits[id] || p?.unit || '');
      e.originalSquads[id] ??= p?.squad || '';
      e.actualSquads[id] ??= e.units[id] === p?.unit ? p.squad : ''
    }
  }
  for (let r of db.operationScores || []) r.unit = normalizedUnit(r.unit);
}

upgrade();

initializeRecordMetadata();
initializeCalendar();
// Persist generated calendar links immediately so reloading keeps stable IDs.
try { localStorage.setItem('sob-demo-v1', JSON.stringify(db)); } catch { /* Local preview may disable storage. */ }

let role = sessionStorage.getItem('sob-demo-role') || 'Member',
  logged = sessionStorage.getItem('sob-demo-login') !== 'out',
  page = 'home',
  selected = db.people[0]?.id,
  profileTab = 'Overview',
  filter = '',
  unitFilter = 'All units',
  eventIndex = 0,
  adminRole = 'Trainer',
  scoreMode = 'Individual',
  scoreEvent = 'all';

let demoViewerId = sessionStorage.getItem('sob-demo-person-id') || db.people[0]?.id;

// ---- Session identity and role preview ----

function viewerId() {
  return db.people.find(p => p.id === demoViewerId)?.id || db.people[0]?.id
}

function viewer() {
  return db.people.find(p => p.id === viewerId())
}

function setDemoViewer(id) {
  if (db.people.some(p => p.id === id)) {
    demoViewerId = id;
    sessionStorage.setItem('sob-demo-person-id', id)
  }
}

selected = viewerId();

if (role === 'Examiner') role = 'Leadership';

let attendanceFilter = 'all', scopeUnit = normalizedUnit(sessionStorage.getItem('sob-scope') || units[0]), attendanceScope = 'mine';

const scopes = [
  units[0],
  ...new Set(units.filter(u => u.includes(' / ')).map(u => u.split(' / ')[0])),
  ...units.slice(1),
  ...units.filter(u => u.includes(' Platoon')).flatMap(u => squadNames.slice(1).map(s => elementLabel(u, s)))
];

if (!scopes.includes(scopeUnit)) scopeUnit = units[0];

const nav = [
  [
    'COMMUNITY',
    [
      ['home', '⌂', 'Home'],
      ['organization', '▦', 'ORBAT'],
      ['personnel', '◎', 'Personnel'],
      ['leaderboard', '▥', 'Leaderboard'],
      ['shops', '▥', 'S-Shops']
    ]
  ],
  [
    'LEADERSHIP',
    [
      ['dashboard', '▥', 'Dashboard'],
      ['attendance', '◷', 'Attendance'],
      ['exams', '▣', 'FTX / Exams'],
      ['awards', '✦', 'Awards']
    ]
  ],
  ['DEPARTMENTS', [['training', '◇', 'Training'], ['recruitment', '⊕', 'Recruitment']]],
  ['SYSTEM', [['admin', '⚙', 'Administration'], ['calendar-admin', '◷', 'Calendar management']]]
];

// ---- Navigation and permissions ----

function access(p) {
  return communityPages.includes(p) || (p === 'apply' && role === 'Applicant') || (['dashboard', 'attendance', 'exams', 'awards', 'billets'].includes(p) && hasRole('Leadership')) || (p === 'training' && hasRole('Trainer')) || (p === 'recruitment' && hasRole('Recruiter')) || (['admin', 'calendar-admin'].includes(p) && hasRole('Administrator'))
}

function elementWithin(unit, squad, scope = scopeUnit) {
  let full = elementLabel(unit, squad);
  return scope === units[0] || unit === scope || full === scope || full.startsWith(scope + ' / ')
}

function within(p) {
  return hasRole('Administrator') || elementWithin(p.unit, p.squad)
}

function teamAllowed() {
  return hasRole('Administrator') || can(perms[5])
}

function personCan(p, permission) {
  return can(permission) && (permission === perms[2] || within(p))
}

const labels = {
  ...Object.fromEntries(nav.flatMap(g => g[1].map(([id,, n]) => [id, n]))),
  profile: 'My dossier',
  billets: 'Billeting',
  apply: 'Application'
};

function can(p) {
  return hasRole('Administrator') || roleList().some(r => db.roles[r]?.includes(p))
}

// ---- Persistence and navigation ----

function save(message) {
  if (message) db.log.unshift({text: message + ' · ' + role, date: new Date().toLocaleString()});
  localStorage.setItem('sob-demo-v1', JSON.stringify(db));
  render();
  if (message) toast(message)
}

function toast(t) {
  $('#toast').textContent = t;
  $('#toast').style.display = 'block';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $('#toast').style.display = 'none', 3500)
}

function go(p) {
  if (role === 'Applicant') p = 'apply';
  else if (!access(p) || !views[p]) p = 'home';
  page = p;
  filter = '';
  unitFilter = 'All units';
  if (p === 'profile') {
    selected = viewerId();
    profileTab = 'Overview'
  }
  location.hash = p;
  render();
  window.scrollTo(0, 0)
}

function route() {
  let h = location.hash.slice(1);
  if (role === 'Applicant') h = 'apply';
  else if (!views[h] || !access(h)) h = 'home';
  if (page !== h) {
    page = h;
    render()
  }
  if (location.hash.slice(1) !== h) location.hash = h
}

window.addEventListener('hashchange', route);

// ---- Reusable UI helpers ----

function status(t) {
  let c = [
    'Active',
    'Present',
    'Passed',
    'Qualified',
    'Eligible',
    'Filled',
    'Signed up',
    'Matched',
    'Walk-in',
    'Submitted',
    'Accepted'
  ].includes(t) ?
    'good' :
    [
    'LOA',
    'Excused',
    'Pending',
    'Partial',
    'Reserve',
    'Late',
    'Vacant',
    'Tentative',
    'Needs review',
    'No billet',
    'Draft',
    'Review'
  ].includes(t) ?
    'warn' :
    ['Absent', 'Failed', 'Ineligible', 'Declined', 'Denied'].includes(t) ? 'bad' : '';
  return '<span class="status ' + c + '">' + esc(t) + '</span>'
}

const btn = (label, act, cls = '', enabled = true) => '<button type="button" class="btn ' + cls + '" data-act="' + esc(act) + '" ' + (enabled ? '' : 'disabled') + '>' + esc(label) +
'</button>';

const option = (items, v) => items.map(x => '<option ' + (x === v ? 'selected' : '') + '>' + esc(x) + '</option>').join('');

const panel = (title, body, extra = '') => '<section class="panel"><div class="panelheader"><h2>' + esc(title) + '</h2>' + extra + '</div>' + body + '</section>';

const head = (title, desc, action = '') => '<div class="pagehead"><div><div class="eyebrow">Special Operations Brigade</div><h1>' + esc(title) + '</h1><p>' + esc(desc) +
'</p></div><div class="row">' + action +
'</div></div>';

const table = (heads, rows) => '<div class="tablewrap"><table><thead><tr>' + heads.map(h => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + rows.map(r => '<tr>' + r.map(c => '<td>' + c + '</td>').join('') + '</tr>').join('') +
'</tbody></table>' + (!rows.length ? '<div class="empty">No matching records.</div>' : '') +
'</div>';

const link = p => '<button class="linkbtn" data-act="dossier:' + p.id + '">' + esc(p.name) + ' <span class="muted small">' + esc(p.id) +
'</span></button>';

const kpi = (l, v, f) => '<div class="kpi"><div class="label">' + esc(l) + '</div><div class="value">' + esc(v) + '</div><div class="foot">' + esc(f) +
'</div></div>';

function stats(e) {
  let a = attendanceCounts([e]);
  return {present: a.attended, required: a.scheduled, rate: a.rate ?? 0}
}

function eligible(p) {
  return p.status === 'Active' && tracks.some(t => p.ftx.includes(t.ftx) && !p.exams.includes(t.exam))
}

// ---- Home and dashboard ----

function home() {
  let ev = latestCalendarOperation();
  return '<section class="homehero"><div class="hero-copy"><div class="eyebrow">Special Operations Brigade</div><h1>Republic Command</h1><p>Your service record, unit resources, and operational information in one place.</p><div class="row">' +
  btn('Open my dossier', 'go:profile', 'primary') + (access('dashboard') ? btn('Command dashboard', 'go:dashboard') : '') +
  '</div></div></section><div class="home-section"><h2>Personnel resources</h2><div class="grid homecards">' + [
    ['organization', 'ORBAT', 'Explore the brigade, companies and detachments.', 'command'],
    ['personnel', 'Personnel', 'Browse member records and qualifications.', 'person'],
    ['leaderboard', 'Operation leaderboard', 'Review individual and unit operation scores.', 'command'],
    ['shops', 'S-Shop directory', 'Find staff and administrative responsibilities.', 'training'],
    ['attendance', 'Operations & attendance', 'Verify operation rosters and attendance.', 'command'],
    ['training', 'Training records', 'Manage qualifications and completions.', 'training'],
    ['exams', 'FTX / Exams', 'Manage field training and exam results.', 'training'],
    ['awards', 'Awards & decorations', 'Manage individual service awards.', 'person'],
    ['recruitment', 'Recruitment', 'Review applications and onboarding.', 'person']
  ].filter(([id]) => access(id)).map(([id, title, desc, theme]) => '<button class="homecard" data-act="go:' + id + '"><div class="homeart ' + theme + ' art-' + id +
  '" aria-hidden="true"></div><div class="homecardcopy"><h3>' + esc(title) +
  '</h3><p>' + esc(desc) +
  '</p><span class="card-action">Open ' + esc(title.toLowerCase()) +
  '</span></div></button>').join('') +
  '</div></div>' + calendarHome() + '<section class="panel home-event"><div class="panelheader"><h2>Latest operation</h2>' + status(ev.state) +
  '</div><div class="row between"><div><h3>' + esc(ev.name) +
  '</h3><p class="muted">' + esc(ev.date) +
  '</p></div>' + (access('attendance') ? btn('View operation roster', 'go:attendance') : '') +
  '</div></section>'
}

function dashboard() {
  let active = db.people.filter(p => p.status === 'Active').length, rate = stats(latestCalendarOperation()).rate, elig = db.people.filter(eligible).length;
  let chart = [72, 81, 76, 86, 80, ...db.events.filter(e => e.date <= calendarToday() && !calendarOperationCancelled(e)).slice(0, 3).reverse().map(e => stats(e).rate)];
  return head('Command overview', 'Brigade personnel readiness and operational activity.', btn('View roster', 'go:personnel', 'primary')) +
  '<div class="grid kpis">' + kpi('Total personnel', db.people.length, 'All rostered personnel') + kpi('Active duty', active, (db.people.length - active) + ' non-active') + kpi('Latest attendance', rate + '%', latestCalendarOperation().name) + kpi('Exam eligible', elig, 'Specialization exams') +
  '</div><div class="grid dashgrid">' + panel('Operation attendance', '<div class="chart"><div class="axis"><span>100%</span><span>75%</span><span>50%</span><span>25%</span><span>0%</span></div><div class="plot">' +
  chart.map((v, i) => '<div class="chartcol"><b>' + v + '%</b><span style="height:' + v * .79 + '%"></span><small>W' + (i + 1) + '</small></div>').join('') +
  '</div></div><p class="small muted">Five illustrative weeks and three recorded demo events.</p>', '<small>8 weeks</small>') + panel('Unit headcount', units.map(u => {
    let n = db.people.filter(p => p.unit === u).length;
    return '<div class="barline"><div class="row between"><span>' + esc(u.replace(' / ', ' · ')) + '</span><strong>' + n +
    '</strong></div><div class="track"><div class="fill" style="width:' + Math.min(n / Math.max(db.people.length, 1) * 100 * 2, 100) +
    '%"></div></div></div>'
  }).join(''), '<small>Assigned strength</small>') +
  '</div><div class="grid dashgrid2">' + panel('Recent activity', db.log.slice(0, 5).map(l => '<div class="logrow">' + esc(l.text) + '<small>' + esc(l.date) + '</small></div>').join('')) + panel('Readiness queue', '<div class="logrow">' + elig +
  ' personnel eligible for exams <small>Examination management</small></div><div class="logrow">' + db.people.filter(p => p.status === 'LOA').length +
  ' personnel on leave <small>Personnel roster</small></div><div class="logrow">' + db.people.filter(p => p.billet === 'Unassigned').length +
  ' unassigned personnel <small>Billeting</small></div><div class="actions">' + btn('Review exams', 'go:exams') +
  '</div>') +
  '</div>'
}

let historySearch = '';

let selectedExamPeople = new Set();
let selectedTrainingPeople = new Set();

const scoreKeys = ['kills', 'vehicleKills', 'revives'];

const scoreWeights = {kills: 1, vehicleKills: 10, revives: 5};

const views = {
  leaderboard,
  home,
  dashboard,
  personnel: roster,
  profile: dossier,
  organization: org,
  billets,
  attendance,
  training,
  exams,
  awards,
  shops: shopPage,
  admin,
  'calendar-admin': calendarAdmin,
  recruitment,
  apply
};

// ---- Page shell and modal helpers ----

function render() {
  if (role === 'Applicant') page = 'apply';
  else if (!access(page) || !views[page]) page = 'home';
  if (!logged) {
    $('#app').innerHTML = '<main class="login"><div class="panel"><div class="mark">SOB</div><div class="eyebrow" style="margin-top:20px">Republic Command</div><h1>Personnel access</h1><p class="muted">Special Operations Brigade personnel management system.</p><label class="field">Demo role<select id="login-role">' +
    option([...roles, 'Applicant'], role) +
    '</select></label>' + btn('Continue with Discord (demo)', 'login', 'primary') +
    '<p class="small muted" style="margin-top:14px">No account authentication. Choose Applicant to test the one-time application workflow. Fictional data only.</p></div></main>';
    return
  }
  $('#app').innerHTML = '<div class="shell"><div class="mobile-overlay" data-act="menu"></div><aside class="sidebar"><div class="brand"><div class="mark">SOB</div><div><strong>REPUBLIC</strong><small>COMMAND PORTAL</small></div></div>' +
  nav.filter(([title, items]) => role !== 'Applicant' && items.some(([id]) => access(id))).map(([title, items]) => '<nav class="navgroup" aria-label="' + title + '"><h4>' + title + '</h4>' + items.filter(([id]) => access(id)).map(([id, icon, label]) => '<button class="navitem ' + (page === id ? 'active' : '') + '" data-act="go:' + id + '"><span class="icon" aria-hidden="true">' + icon +
  '</span>' + label +
  '</button>').join('') +
  '</nav>').join('') +
  '<div class="sidebottom"><b>● Demo environment</b><br>Local fictional records · v1.0</div></aside><main><header class="topbar"><div class="row"><button class="btn menu" data-act="menu" aria-label="Open navigation">☰</button><span class="crumb">COMMAND / <b>' + esc(labels[page]) +
  '</b></span></div><div class="account"><div class="avatar">CT</div><div class="identity"><strong>' + esc(viewer()?.name || 'Demo operator') +
  ' (demo)</strong><small>' + esc(role) +
  ' access</small></div>' + (role === 'Applicant' ?
    '' :
    '<details class="account-menu"><summary>My account</summary><div class="account-dropdown">' +
  btn('My dossier', 'go:profile') + btn('Preview roles', 'preview-roles') +
  '</div></details>') + btn('Sign out', 'logout') +
  '</div></header><div class="content">' + views[page]() +
  '<footer class="footer">SOB PERSONNEL MANAGEMENT · FRONTEND PROTOTYPE · NO LIVE CONNECTION</footer></div></main></div>'
}

function modal(title, fields, onSubmit, submit = 'Save') {
  let d = $('#dialog');
  d.innerHTML = '<form id="modal-form"><div class="row between"><h2>' + esc(title) +
  '</h2><button class="btn" type="button" data-act="close-modal">Close</button></div>' + fields +
  '<div class="actions"><button class="btn primary" type="submit">' + esc(submit) +
  '</button></div></form>';
  d.showModal();
  $('#modal-form').onsubmit = e => {
    e.preventDefault();
    let f = Object.fromEntries(new FormData(e.target));
    if (onSubmit(f) !== false) d.close()
  }
}

const fld = (label, name, val = '', type = 'text') => '<label class="field">' + esc(label) + '<input required name="' + name + '" value="' + esc(val) + '" type="' + type + '"></label>';

const sel = (label, name, items, v) => '<label class="field">' + esc(label) + '<select name="' + name + '">' + option(items, v) + '</select></label>';

const personSel = (id) => {
  let p = db.people.find(p => p.id === id) || db.people[0];
  return sel('Personnel', 'person', db.people.map(p => p.id + ' · ' + p.name), p.id + ' · ' + p.name)
};

const personFrom = f => db.people.find(p => p.id === f.person.split(' · ')[0]);

let editingPerson = null;


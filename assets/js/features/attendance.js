'use strict';

// Operation scheduling, roster merging and attendance.
// Shared state and helpers are declared in app.js.

function dayCompany(day) {
  return companies.find(c => companyDays[c] === day) || ''
}

function scheduledDay(unit) {
  return unit === 'Brigade HQ' ? 'Every operation' : companyDays[companyOf(unit)] || ''
}

function requiredForDay(p, day, unit = p.unit, billet = p.billet) {
  return !isArchived(p) && !isReservist(p) && (unit === 'Brigade HQ' || (!!dayCompany(day) && scheduledDay(unit) === day)) && billet !== 'Unbilleted' && !['Inactive', 'Discharged'].includes(p.status)
}

function eventLabel(e) {
  return weekday(e.date) + ' · ' + e.date
}

function eventUnits(e) {
  const c = e.scheduledCompany ?? dayCompany(weekday(e.date));
  return c ? units.filter(u => u === 'Brigade HQ' || u.startsWith(c + ' / ')) : units.filter(u => u !== 'Unassigned')
}

function actualDefault(e, p) {
  return eventUnits(e).includes(p.unit) ? p.unit : (eventUnits(e).find(u => u.endsWith('Company HQ')) || eventUnits(e)[0] || p.unit)
}

function attendanceWithin(e, id) {
  return hasRole('Administrator') || elementWithin(e.originalUnits[id], e.originalSquads[id]) || elementWithin(e.units[id], e.actualSquads[id])
}

function addRosterRow(e, p, scheduled = false, signup = 'No response', source = 'Manual') {
  let id = p.id;
  e.originalUnits ??= {};
  e.originalUnits[id] ??= p.unit;
  e.originalSquads ??= {};
  e.actualSquads ??= {};
  e.originalSquads[id] ??= p.squad || '';
  e.actualSquads[id] ??= p.squad || '';
  e.attendance[id] ??= 'Pending';
  e.signups[id] = signup;
  e.scheduled[id] ??= scheduled;
  e.dayBillets[id] ??= scheduled ? p.billet : '';
  e.units[id] ??= p.unit;
  e.sources[id] = e.scheduled[id] && source === 'Raid-Helper import' ? 'Scheduled + imported RSVP' : source
}

function eventDetails(e) {
  return e
}

function makeEvent(f) {
  let e = {
    name: eventLabel(f),
    date: f.date,
    scoreId: 'op-' + crypto.randomUUID(),
    operationDay: weekday(f.date),
    scheduledCompany: dayCompany(weekday(f.date)) || '',
    attendance: {},
    signups: {},
    scheduled: {},
    dayBillets: {},
    units: {},
    sources: {},
    state: 'Draft',
    rosterV2: true,
    companyScheduleV8: true,
    brigadeScheduleV081: true
  };
  for (let p of db.people) if (requiredForDay(p, e.operationDay)) addRosterRow(e, p, true, 'No response', 'Scheduled billet');
  return e
}

function attendanceCounts(events, personId) {
  let scheduled = 0, attended = 0, extra = 0, pending = 0, excused = 0;
  for (let e of events) {
    if (personId && !Object.hasOwn(e.attendance, personId)) continue;
    for (let id of personId ? [personId] : Object.keys(e.attendance)) {
      let st = e.attendance[id];
      if (e.scheduled[id]) {
        if (st === 'Pending') {
          pending++;
          continue
        }
        if (['Excused', 'LOA'].includes(st)) {
          excused++;
          continue
        }
        scheduled++;
        if (presentStates.includes(st)) attended++
      } else if (presentStates.includes(st)) extra++
    }
  }
  return {scheduled, attended, extra, pending, excused, rate: scheduled ? Math.round(attended / scheduled * 100) : null}
}

function syncRoster(e, rows, completeSnapshot = false) {
  let seen = new Set();
  for (let row of rows) {
    let p = db.people.find(p => p.discordId === String(row.discordId));
    if (!p) throw Error('Unmatched Discord ID: ' + row.discordId);
    if (seen.has(p.id)) throw Error('Repeated Discord ID: ' + row.discordId);
    seen.add(p.id);
    if (!['Signed up', 'Tentative', 'Declined', 'No response'].includes(row.signup)) throw Error('Invalid RSVP for ' + p.name)
  }
  e.importedResponses = completeSnapshot ? {} : (e.importedResponses || {});
  if (completeSnapshot) e.rsvpSnapshotComplete = true;
  for (let row of rows) {
    let p = db.people.find(p => p.discordId === String(row.discordId));
    e.importedResponses[p.id] = row.signup;
    if (isArchived(p) && !Object.hasOwn(e.attendance, p.id) && (!p.archive?.date || e.date >= p.archive.date)) continue;
    if (e.scheduled[p.id] || ['Signed up', 'Tentative'].includes(row.signup) || Object.hasOwn(e.attendance, p.id)) {
      let wasPresent = Object.hasOwn(e.attendance, p.id);
      addRosterRow(e, p, false, row.signup, 'Raid-Helper import');
      if (!wasPresent && !e.scheduled[p.id]) {
        e.units[p.id] = actualDefault(e, p);
        e.actualSquads[p.id] = e.units[p.id] === p.unit ? p.squad : ''
      }
    }
  }
  e.importedAt = new Date().toLocaleString();
  e.state = Object.keys(e.attendance).every(id => e.submitted?.[id]) ? 'Submitted' : 'Draft'
}

function matchState(signup, billet) {
  if (billet.trim()) return signup === 'Signed up' ? 'Matched' : 'Walk-in';
  if (signup === 'Signed up') return 'No billet';
  return 'Needs review'
}

function attendance() {
  let e = db.events[eventIndex] || db.events[0],
    ids = Object.keys(e.attendance),
    allowed = can(perms[1]),
    global = attendanceScope === 'all' || hasRole('Administrator') || scopeUnit === units[0],
    visible = ids.filter(id => global || attendanceWithin(e, id)),
    list = visible.filter(id => attendanceFilter === 'all' || (attendanceFilter === 'scheduled' && e.scheduled[id]) || (attendanceFilter === 'additional' && !e.scheduled[id]) || (attendanceFilter === 'pending' && e.attendance[id] === 'Pending')),
    subset = {...e, attendance: Object.fromEntries(visible.map(id => [id, e.attendance[id]]))},
    a = attendanceCounts([subset]),
    rowCount = visible.filter(id => e.scheduled[id]).length;
  return head('Operation attendance', 'Select a date to review its scheduled company and additional participants.', btn('Create operation', 'new-event', 'primary', allowed)) +
  (calendarOperationCancelled(e) ? '<div class="notice">Calendar event cancelled. Attendance record retained for reference.</div>' : '') + '<div class="notice"><strong>Raid-Helper · Not connected</strong> &nbsp; Automatic sign-up synchronization requires the backend integration. Demo refresh uses fictional responses; presence is never inferred from an RSVP.</div><div class="toolbar attendance-scope"><label>View <select id="attendance-scope"><option value="mine" ' + (attendanceScope === 'mine' ? 'selected' : '') +
  '>My element · ' + esc(hasRole('Administrator') ? 'Brigade HQ' : displayElementPath(scopeUnit)) +
  '</option><option value="all" ' + (attendanceScope === 'all' ? 'selected' : '') +
  '>Entire operation</option></select></label><span class="muted">Showing ' + visible.length +
  ' of ' + ids.length +
  ' personnel · ' + visible.filter(id => e.submitted?.[id]).length +
  ' submitted. Leadership may verify anyone in the operation.</span></div><div class="grid kpis">' + kpi('Scheduled personnel', rowCount, ((e.scheduledCompany ?? dayCompany(e.operationDay)) ? (e.scheduledCompany ?? dayCompany(e.operationDay)) + ' + Brigade HQ' : 'Brigade HQ') + ' · ' + e.operationDay) + kpi('Additional participants', visible.length - rowCount, 'Imported sign-ups and walk-ins') + kpi('Confirmed present', visible.filter(id => presentStates.includes(e.attendance[id])).length, 'Selected element') + kpi('Awaiting verification', visible.filter(id => e.attendance[id] === 'Pending').length, 'Selected element') +
  '</div>' + panel('Operation roster', '<div class="toolbar"><select id="event-select" aria-label="Select operation">' +
  db.events.map((x, i) => '<option value="' + i + '" ' + (i === eventIndex ? 'selected' : '') + '>' + esc(eventLabel(x) + (calendarOperationCancelled(x) ? ' (cancelled)' : '')) + '</option>').join('') +
  '</select>' + status(e.state) + btn('Simulate sync', 'demo-sync', '', allowed) + (hasRole('Administrator') ? btn('Manual JSON import', 'import-signups') : '') + btn('Add personnel', 'add-attendance', '', allowed) + btn('Save draft', 'save-draft', '', allowed) + btn('Submit ' + (global ? 'operation' : 'element'), 'submit-attendance', 'primary', allowed) +
  '</div><div class="toolbar"><select id="attendance-filter" aria-label="Roster filter">' + [
    ['all', 'All personnel'],
    ['scheduled', 'Scheduled billets'],
    ['additional', 'Additional personnel'],
    ['pending', 'Awaiting verification']
  ].map(([k, v]) => '<option value="' + k + '" ' + (attendanceFilter === k ? 'selected' : '') + '>' + v + '</option>').join('') +
  '</select><span class="muted">Scheduled attendance: ' + (a.rate === null ? '—' : a.rate + '%') +
  ' · ' + a.attended +
  ' / ' + a.scheduled +
  ' verified required · ' + a.excused +
  ' excused/LOA</span><span class="muted small">' + esc(e.importedAt ? 'Last demo sync ' + e.importedAt : 'No live sync') +
  '</span></div>' + table([
    'Personnel',
    'Permanent element at operation',
    'Scheduled billet',
    'Discord RSVP',
    'Actual platoon / squad',
    'Attendance'
  ], list.map(id => {
    let p = db.people.find(x => x.id === id);
    if (!p) return [esc(id), '—', '—', '—', '—', '—'];
    return [
      link(p) + (isArchived(p) ? '<br><small class="muted">Archived member</small>' : ''),
      esc(displayElementLabel(e.originalUnits[id] || p.unit, e.originalSquads[id])),
      e.scheduled[id] ? esc(e.dayBillets[id] || 'Assigned') + '<br>' + status('Scheduled') : status('Additional'),
      status(e.signups[id]) + '<br><span class="small muted">' + esc(e.sources[id]) + '</span>',
      '<div class="att-element">' + elementPicker('attendance-element-' + id,
        attendanceAssignmentPaths(e, id), elementLabel(e.units[id], e.actualSquads[id] || ''), 'actual', '',
        {group:'Actual company / HQ', detail:'Actual element'}) + '</div>',
      '<div class="attendance-state ' + (e.attendance[id] === 'Pending' ? 'needs-verification' : '') + '">' + (e.attendance[id] === 'Pending' ? '<span class="pending-icon" title="Attendance pending" aria-label="Needs verification">!</span>' : '') +
      '<select aria-label="Attendance for ' + esc(p.name) +
      '" data-att="' + id +
      '">' + option(attendanceStates, e.attendance[id]) +
      '</select></div><small class="muted">' + (e.submitted?.[id] ? 'Submitted' : 'Not submitted') +
      '</small>'
    ]
  })))
}

function demoSync() {
  if (!can(perms[1])) return;
  let e = currentEvent(),
    rows = activePeople().filter(p => p.discordId && (e.scheduled[p.id] || db.people.indexOf(p) % 5 === 0)).map((p, i) => ({discordId: p.discordId, signup: ['Signed up', 'Signed up', 'Tentative', 'Declined', 'No response'][i % 5]}));
  syncRoster(e, rows, true);
  save('Simulated Raid-Helper refresh for ' + eventLabel(e))
}

function currentEvent() {
  return db.events[eventIndex] || db.events[0]
}

function attendanceReport(p) {
  let a = attendanceCounts(db.events.filter(e => e.state === 'Submitted'), p.id);
  return '<div class="grid kpis">' + kpi('Scheduled operations', a.scheduled, 'Excludes pending, excused & LOA') + kpi('Scheduled attended', a.attended, a.rate === null ? 'No required records' : a.rate + '% attendance') + kpi('Additional attended', a.extra, 'Voluntary operations') + kpi('Total attended', a.attended + a.extra, 'Submitted records only') +
  '</div>' + table(['Operation', 'Date', 'Roster type', 'RSVP', 'Attendance'], db.events.filter(e => Object.hasOwn(e.attendance, p.id)).map(e => [
    esc(weekday(e.date)),
    esc(e.date),
    e.scheduled[p.id] ? 'Scheduled' : 'Additional',
    status(e.signups[p.id]),
    status(e.attendance[p.id]) + (e.state === 'Draft' ? ' <small>(Draft)</small>' : '')
  ]))
}

function importModal() {
  let e = currentEvent();
  let example = activePeople().filter(p => !e.scheduled[p.id]).slice(0, 3).map(p => ({discordId: p.discordId, signup: 'Signed up'}));
  modal('Import Raid-Helper sign-ups', '<p class="muted">Paste a normalized JSON array of Discord IDs as strings and RSVP values. This does not connect to Discord. Demo examples use fictional IDs.</p><label class="field">Sign-ups JSON<textarea name="json" rows="9" required>' +
  esc(JSON.stringify(example, null, 2)) +
  '</textarea></label><label class="checkrow"><input type="checkbox" name="complete">Replace the compliance RSVP snapshot (complete operation export)</label><p class="small muted">Allowed values: Signed up, Tentative, Declined, No response. Unknown IDs are rejected for review.</p>', f => {
    try {
      let rows = JSON.parse(f.json);
      if (!Array.isArray(rows) || rows.some(r => typeof r.discordId !== 'string')) throw Error('Use an array with string discordId values.');
      syncRoster(e, rows, !!f.complete);
      save('Imported ' + rows.length + ' sign-ups for ' + eventLabel(e))
    } catch (err) {
      toast(err.message);
      return false
    }
  }, 'Import roster')
}

function addAttendanceModal() {
  let e = currentEvent(), people = db.people.filter(p => (!isArchived(p) || (p.archive?.date && e.date < p.archive.date)) && !Object.hasOwn(e.attendance, p.id));
  if (!people.length) {
    toast('All personnel are already on the roster.');
    return
  }
  const paths = attendanceAssignmentPaths(e);
  const preferred = paths.includes(scopeUnit) ? scopeUnit :
    paths.find(path => path === (dayCompany(e.operationDay) + ' / Company HQ')) || paths[0];
  modal('Add walk-in personnel', sel('Personnel', 'person', people.map(p => p.id + ' · ' + p.name)) +
    elementPicker('walk-in-element', paths, preferred, 'actual', 'elementPath', {group:'Actual company / HQ', detail:'Actual element'}), f => {
    const p = personFrom(f);
    if (!p || (isArchived(p) && (!p.archive?.date || e.date >= p.archive.date)) || !attendanceAssignmentPaths(e).includes(f.elementPath)) {
      toast('Select a valid operating element.');
      return false;
    }
    const {unit, squad} = assignmentParts(f.elementPath);
    addRosterRow(e, p, false, 'No response', 'Manual walk-in');
    e.units[p.id] = unit;
    e.actualSquads[p.id] = squad;
    e.state = 'Draft';
    save('Added ' + p.id + ' to ' + e.name)
  }, 'Add to roster')
}

function updateMatch(id) {
  let sign = document.querySelector('[data-signup="' + id + '"]'),
    billet = document.querySelector('[data-day="' + id + '"]'),
    out = document.querySelector('[data-match="' + id + '"]');
  if (sign && billet && out) out.innerHTML = status(matchState(sign.value, billet.value))
}

// Changing the actual element never rewrites the original billet or RSVP.
function updateActualAssignment(event, id, path) {
  if (!can(perms[1]) || !Object.hasOwn(event.attendance, id)) return;
  const previous = elementLabel(event.units[id], event.actualSquads[id] || '');
  if (path === previous) return;
  if (!attendanceAssignmentPaths(event).includes(path)) {
    toast('Select an element operating on this date.');
    return;
  }
  const {unit, squad} = assignmentParts(path);
  event.units[id] = unit;
  event.actualSquads[id] = squad;
  if (event.submitted) delete event.submitted[id];
  event.state = 'Draft';
  render();
}

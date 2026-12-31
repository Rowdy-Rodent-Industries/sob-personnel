'use strict';

// Reserve approval is brigade command only. Reserve periods are retained for
// compliance evaluation; leaving reserve always returns the member unbilleted.
function brigadeCommand() {
  return hasRole('Administrator') || (hasRole('Leadership') && scopeUnit === 'Brigade HQ');
}

function isReservist(p) { return p?.status === 'Reserve'; }
function isUnbilleted(p) { return !isReservist(p) && (p.unit === 'Unassigned' || p.billet === 'Unbilleted'); }
function rosterUnitMatches(path, p) {
  if (path === 'Reserves') return isReservist(p);
  if (path === 'Unassigned') return isUnbilleted(p);
  return unitMatchesFilter(path, p.unit, p.squad);
}

function initializeReserves() {
  for (const p of db.people) {
    p.reservePeriods ??= [];
    if (isReservist(p) && !isArchived(p)) {
      if (!p.reservePeriods.some(r => !r.end)) {
        p.reservePeriods.push({start: '', previous: serviceSnapshot(p), legacy: true});
      }
      p.unit = 'Unassigned'; p.squad = ''; p.billet = 'Unbilleted';
    }
  }
}

function reserveChange(p, entering, reason = '') {
  if (!brigadeCommand() || !p || isArchived(p) || isReservist(p) === entering) return false;
  const before = serviceSnapshot(p), date = calendarToday();
  p.reservePeriods ??= [];
  if (entering) p.reservePeriods.push({start: date, previous: before, reason: String(reason).trim()});
  else {
    const period = p.reservePeriods.find(r => !r.end);
    if (period) period.end = date;
  }
  p.status = entering ? 'Reserve' : 'Active';
  p.unit = 'Unassigned'; p.squad = ''; p.billet = 'Unbilleted';
  appendServiceEvent(p, entering ? 'Reserve approved' : 'Returned from reserves', before.status, p.status, date);
  if (before.unit !== p.unit || before.billet !== p.billet) {
    appendServiceEvent(p, 'Billet released', before.assignment + ' · ' + before.billet, 'Unbilleted', date);
  }
  save((entering ? 'Approved reserve status for ' : 'Returned to active service: ') + p.name);
  return true;
}

function reserveModal(id, entering) {
  const p = db.people.find(x => x.id === id);
  if (!p || !brigadeCommand() || isArchived(p) || isReservist(p) === entering) return;
  modal((entering ? 'Approve reserve status · ' : 'Return from reserves · ') + p.name,
    '<p>' + (entering ? 'Release their billet and pause sign-up compliance. Existing strikes are retained.' :
      'Return the member to the unbilleted category. Monthly sign-up compliance resumes.') + '</p>' +
    '<label class="field">Command notes (optional)<textarea name="reason" rows="3"></textarea></label>',
    f => reserveChange(p, entering, f.reason), entering ? 'Approve reserves' : 'Return to active service');
}

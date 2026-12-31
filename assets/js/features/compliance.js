'use strict';

// Compliance uses imported RSVP responses, NOT attendance or the scheduled
// roster. A month must have confirmed complete input before a deficit counts.
const validRSVPs = ['Signed up', 'Tentative', 'Declined'];
function monthKey(date = calendarToday()) { return date.slice(0, 7); }
function nextMonth(month) {
  const d = new Date(month + '-01T12:00:00Z');
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 7);
}
function validMonth(month) { return /^\d{4}-(0[1-9]|1[0-2])$/.test(month); }

function initializeCompliance() {
  db.complianceCoverage ??= {};
}

function signupResponses(p, month) {
  // Date is unique for the scheduled operation; duplicate imports do not add
  // responses. Store explicit imported RSVP even when a declined guest never
  // entered the attendance roster.
  return new Set(db.events.filter(e => monthKey(e.date) === month && !calendarOperationCancelled(e) &&
    validRSVPs.includes(e.importedResponses?.[p.id])).map(e => e.date)).size;
}

function periodsOverlapMonth(period, month) {
  const start = month + '-01', end = nextMonth(month) + '-01';
  return (!period.start || period.start < end) && (!period.end || period.end >= start);
}

function complianceExempt(p, month) {
  if (!p.joined || p.joined > month + '-01') return 'Partial/non-member month';
  if ((p.reservePeriods || []).some(r => periodsOverlapMonth(r, month))) return 'Reserve period';
  // Archived or reinstated during the month: do not penalize a partial term.
  const events = [...(p.serviceHistory || [])].filter(r => ['Archived','Restored to service'].includes(r.kind))
    .sort((a,b) => (a.date || '').localeCompare(b.date || ''));
  let start = null;
  for (const r of events) {
    if (r.kind === 'Archived') start = r.date || '';
    else if (start !== null) {
      if (periodsOverlapMonth({start, end:r.date}, month)) return 'Archived period';
      start = null;
    }
  }
  if (start !== null && periodsOverlapMonth({start}, month)) return 'Archived period';
  return '';
}

// A full snapshot for every expected company operation (or a cancelled
// operation) is enough to close a past month automatically. Extra posted
// operations must also have snapshots. Command may certify exceptional months.
function autoCompleteMonth(month) {
  if (!validMonth(month) || month >= monthKey()) return false;
  const events=db.events.filter(e=>monthKey(e.date)===month);
  if (!events.length || events.some(e=>!calendarOperationCancelled(e)&&!e.rsvpSnapshotComplete)) return false;
  const expected=new Set(Object.values(companyDays));
  for (let d=new Date(month+'-01T12:00:00Z');d.toISOString().slice(0,7)===month;d.setUTCDate(d.getUTCDate()+1)) {
    const date=d.toISOString().slice(0,10);
    if (expected.has(weekday(date))&&!events.some(e=>e.date===date)) return false;
  }
  return true;
}
function confirmedComplianceMonths(now=calendarToday()) {
  const current=monthKey(now);
  return [...new Set([...Object.keys(db.complianceCoverage || {}), ...db.events.map(e=>monthKey(e.date))])]
    .filter(m=>validMonth(m)&&m<current&&(db.complianceCoverage[m]?.complete||autoCompleteMonth(m))).sort();
}
function complianceRecord(p, now = calendarToday()) {
  const current = monthKey(now), confirmed = confirmedComplianceMonths(now);
  let strikes = 0, history = [], unresolved = '';
  if (confirmed.length) {
    // Do not extrapolate over missing months or treat absent source data as
    // noncompliance. If the gap is resolved, replay the ledger automatically.
    for (let m = confirmed[0]; m < current; m = nextMonth(m)) {
      const exempt = complianceExempt(p, m), responses = signupResponses(p, m);
      if (exempt) { history.push({month:m, responses, result:exempt, strikes}); continue; }
      if (!confirmed.includes(m)) {
        unresolved ||= m;
        history.push({month:m, responses, result:'Data incomplete', strikes});
        continue;
      }
      if (responses >= 3) {strikes=0;unresolved='';}
      else if (unresolved) { history.push({month:m,responses,result:'Awaiting earlier data',strikes}); continue; }
      else strikes++;
      history.push({month:m,responses,result:responses >= 3 ? 'Compliant' : 'Noncompliant',strikes});
    }
  }
  return {person:p, strikes, history, unresolved, responses:signupResponses(p,current), current,
    latest:history.filter(r => ['Compliant','Noncompliant'].includes(r.result)).at(-1)};
}

function complianceAction(n) {
  return n >= 3 ? 'Removal review' : n === 2 ? 'Formal warning' : n === 1 ? 'Check-in' : 'Compliant';
}

function confirmComplianceMonth(month, verified) {
  if (!brigadeCommand() || !validMonth(month) || month >= monthKey() || !verified) return false;
  const operations=db.events.filter(e=>monthKey(e.date)===month&&!calendarOperationCancelled(e));
  if (!operations.length || operations.some(e=>!e.importedResponses)) {toast('Import RSVP data for every recorded operation before confirming.');return false;}
  db.complianceCoverage[month] = {complete:true, verifiedBy:viewer()?.name || role, date:calendarToday()};
  save('Confirmed complete RSVP data for ' + month);
  return true;
}

function complianceMonthModal() {
  if (!brigadeCommand()) return;
  const prev = new Date(monthKey() + '-01T12:00:00Z'); prev.setUTCMonth(prev.getUTCMonth()-1);
  modal('Confirm monthly RSVP coverage', '<p>Confirm only after all eligible operation sign-ups for the completed month are imported. Strike totals are computed automatically, and corrected imports recalculate the history.</p>' +
    '<label class="field">Completed month<input required type="month" name="month" value="' + prev.toISOString().slice(0,7) + '"></label>' +
    '<label class="checkrow"><input required type="checkbox" name="verified">All operation RSVP data for this month is complete (including absences).</label>',
    f => { if (!validMonth(f.month) || f.month>=monthKey() || !f.verified) {toast('Select a completed month and confirm coverage.');return false;} return confirmComplianceMonth(f.month, f.verified); }, 'Confirm data');
}

let complianceFilter = 'Strikes only';

function compliancePanel(scope) {
  const list = activePeople().filter(p => dashboardScopeMatches(scope,p.unit,p.squad)).map(p => complianceRecord(p))
    .sort((a,b) => b.strikes-a.strikes || a.person.name.localeCompare(b.person.name));
  const strikes = list.filter(r => r.strikes > 0);
  const rows = complianceFilter === 'All personnel' ? list : strikes;
  return panel('Monthly sign-up compliance & strikes',
    '<p class="small muted">Scope: '+esc(scope==='Brigade HQ'?'Entire brigade':displayElementPath(scope))+'</p>' +
    '<div class="grid kpis">' + kpi('Strike 1',strikes.filter(r=>r.strikes===1).length,'Check-in') +
    kpi('Strike 2',strikes.filter(r=>r.strikes===2).length,'Formal warning') +
    kpi('Strike 3+',strikes.filter(r=>r.strikes>=3).length,'Command removal review') +
    '</div><p class="muted small">Three RSVP responses per month, including Declined or Tentative. Reservists are exempt. A compliant month clears strikes. Complete past months are scored automatically (full snapshots for all operation dates, or command-confirmed coverage); current month is informational.</p>' +
    '<div class="toolbar"><label>Show <select id="compliance-filter">' + option(['Strikes only','All personnel'],complianceFilter) + '</select></label>' +
    (brigadeCommand() ? btn('Confirm monthly data', 'compliance-confirm') : '') +
    '<span class="muted small">Confirmed months: ' + esc(confirmedComplianceMonths().join(', ') || 'None') + '</span></div>' +
    table(['Personnel','Assignment','This month','Last scored month','Strikes','Action','Data status'], rows.map(r => [
      link(r.person), esc(isReservist(r.person)?'Reserves':isUnbilleted(r.person)?'Unbilleted':displayElementLabel(r.person.unit,r.person.squad)),
      isReservist(r.person)?'Exempt':r.responses+' / 3', esc(r.latest?.month || '—'),
      r.strikes ? '<span class="strike-count strike-'+Math.min(3,r.strikes)+'">'+r.strikes+'</span>' : '0',
      esc(isReservist(r.person)?'Reserve · paused':r.strikes?complianceAction(r.strikes):r.latest?'Compliant':'Not assessed'),
      esc(r.unresolved ? 'Missing '+r.unresolved : r.latest ? 'Confirmed' : 'Awaiting data')
    ])));
}

function dossierCompliance(p) {
  if (!canReadServiceHistory(p)) return '';
  const r = complianceRecord(p);
  return panel('Sign-up compliance', '<p>' + (isReservist(p)?'Reserve exemption':r.responses + ' / 3 responses this month') +
    ' · ' + esc(r.strikes ? 'Strike '+r.strikes+' · '+complianceAction(r.strikes) : 'No confirmed strikes') + '</p>' +
    table(['Month','Responses','Result','Strikes'], [...r.history].reverse().map(m=>[esc(m.month),String(m.responses),esc(m.result),String(m.strikes)])));
}

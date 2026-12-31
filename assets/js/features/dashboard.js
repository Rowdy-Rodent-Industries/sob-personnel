'use strict';

// Command dashboard uses the existing demo jurisdiction, not a new permission.
let dashboardScope = '';

function dashboardScopes() {
  if (!hasRole('Leadership')) return [];
  if (hasRole('Administrator') || scopeUnit === 'Brigade HQ') return scopes;
  return scopes.filter(s => s === scopeUnit || s.startsWith(scopeUnit + ' / '));
}

function selectedDashboardScope() {
  const allowed = dashboardScopes();
  if (!allowed.includes(dashboardScope)) dashboardScope = allowed.includes(scopeUnit) ? scopeUnit : allowed[0] || 'Brigade HQ';
  return dashboardScope;
}

function dashboardScopeMatches(scope, unit, squad = '') {
  return !!unit && elementWithin(unit, squad, scope);
}

function dashboardElementMatches(scope, name) {
  if (scope === 'Brigade HQ') return true;
  if (scope.endsWith(' / Platoon HQ')) return name === scope.slice(0, -' / Platoon HQ'.length);
  return name === scope || name.startsWith(scope + ' / ');
}

function dashboardMetrics(scope) {
  // Only authorized scopes are derived, even if an invalid selector is supplied.
  if (!dashboardScopes().includes(scope)) throw Error('Dashboard jurisdiction required.');
  const people = activePeople().filter(p => dashboardScopeMatches(scope, p.unit, p.squad));
  const roster = people.filter(p => !isReservist(p) && !['Inactive', 'Discharged'].includes(p.status));
  const elements = catalog.elements.filter(e => dashboardElementMatches(scope, e.name));
  const capacity = elements.reduce((n, e) => n + e.capacity, 0);
  const occupied = elements.reduce((n, e) => n + e.slots.reduce((count, slot) => count +
    Math.min(slot.count, roster.filter(p => slotElement(p.unit, p.squad) === e.name && slot.billets.includes(p.billet)).length), 0), 0);
  const basic = catalog.trainingGroups.find(g => g.name === 'Basic Training')?.values || [];
  const basicComplete = roster.filter(p => basic.length && basic.every(t => p.quals.includes(t))).length;
  const recent = db.events.filter(e => e.date <= calendarToday() && !calendarOperationCancelled(e))
    .sort((a, b) => b.date.localeCompare(a.date)).map(e => {
      const ids = Object.keys(e.attendance).filter(id => {
        const p = db.people.find(p => p.id === id);
        return dashboardScopeMatches(scope, e.originalUnits?.[id] || p?.unit, e.originalSquads?.[id] ?? p?.squad);
      });
      const matching = {...e, attendance: Object.fromEntries(ids.map(id => [id, e.attendance[id]]))};
      const submitted = ids.filter(id => e.submitted?.[id] && e.attendance[id] !== 'Pending');
      const verified = {...e, attendance: Object.fromEntries(submitted.map(id => [id, e.attendance[id]]))};
      return {event: e, ids, stats: attendanceCounts([verified]),
        pending: ids.filter(id => !e.submitted?.[id] || e.attendance[id] === 'Pending').length,
        recorded: attendanceCounts([matching])};
    }).filter(r => r.ids.length);
  const pending = recent.filter(r => r.pending > 0);
  return {scope, roster, elements, capacity, occupied, basicComplete, basic,
    active: roster.filter(p => p.status === 'Active').length,
    loa: roster.filter(p => p.status === 'LOA').length,
    eligible: roster.filter(eligible), recent, pending};
}

function dashboardChildren(scope) {
  if (scope === 'Brigade HQ') return [
    {name: 'Brigade headquarters', scope: 'Brigade HQ', exact: true},
    ...companies.map(name => ({name, scope: name})),
    {name: 'Warden HQ', scope: 'Warden HQ'},
    {name: 'Unbilleted', scope: 'Unassigned'}
  ];
  if (companies.includes(scope)) return units.filter(u => u.startsWith(scope + ' / ')).map(u => ({
    name: platoonOf(u), scope: u
  }));
  if (scope.endsWith(' Platoon')) return squadNames.map(s => ({name: s, scope: scope + ' / ' + s}));
  return [];
}

function dashboardBreakdown(m) {
  const children = dashboardChildren(m.scope);
  if (!children.length) return '<p class="muted">This element has no subordinate elements.</p>';
  return children.map(child => {
    const list = m.roster.filter(p => child.scope === 'Unassigned' ? isUnbilleted(p) : child.exact ? p.unit === child.scope : dashboardScopeMatches(child.scope, p.unit, p.squad));
    const count = child.exact ? catalog.elements.find(e => e.name === child.scope)?.capacity || 0 :
      catalog.elements.filter(e => dashboardElementMatches(child.scope, e.name)).reduce((n, e) => n + e.capacity, 0);
    return '<div class="barline"><div class="row between"><span>' + esc(elementCallsign(child.scope) ? displayElementLeaf(child.scope) : child.name) + '</span><strong>' +
      list.length + (count ? ' / ' + count : '') + '</strong></div><div class="track"><div class="fill" style="width:' +
      Math.min(100, count ? list.length / count * 100 : 0) + '%"></div></div></div>';
  }).join('');
}

function dashboard() {
  const m = dashboardMetrics(selectedDashboardScope());
  const recent = m.recent.slice(0, 6);
  const totals = recent.reduce((a, r) => ({attended: a.attended + r.stats.attended, scheduled: a.scheduled + r.stats.scheduled}), {attended: 0, scheduled: 0});
  const rate = totals.scheduled ? Math.round(totals.attended / totals.scheduled * 100) + '%' : '—';
  const basicRate = m.roster.length && m.basic.length ? Math.round(m.basicComplete / m.roster.length * 100) + '%' : '—';
  return head('Command overview', 'Readiness for your selected leadership jurisdiction.') +
    '<div class="toolbar dashboard-scope">' + elementPicker('dashboard-scope', dashboardScopes(), m.scope, 'scope', '', {group:'Company / headquarters', detail:'Command element'}) + '<span class="muted small">Scope: ' + esc(displayElementPath(m.scope)) + '</span></div>' +
    '<div class="grid kpis">' +
    kpi('Personnel strength', m.occupied + ' / ' + m.capacity, m.roster.length + ' rostered · ' + m.active + ' active') +
    kpi('Attendance', rate, 'Verified scheduled attendance · last 6 operations') +
    kpi('Basic training', basicRate, m.basicComplete + ' / ' + m.roster.length + ' complete') +
    kpi('Vacant billets', Math.max(0, m.capacity - m.occupied), 'Authorized seats unfilled') +
    kpi('On leave', m.loa, 'LOA personnel') +
    kpi('Reserves', activePeople().filter(p=>isReservist(p)&&dashboardScopeMatches(m.scope,p.unit,p.squad)).length,'Approved reserve personnel') +
    kpi('Pending submissions', m.pending.length, 'Past or current operations') +
    '</div><div class="grid dashgrid">' +
    panel('Recent operation attendance', recent.length ?
      wideRecordTable(['Date','Required verified','Present','Rate','Awaiting submission',''], recent.map(r => [
        esc(r.event.date), String(r.stats.scheduled), String(r.stats.attended),
        r.stats.rate === null ? '—' : r.stats.rate + '%', String(r.pending),
        r.event.calendarId ? btn('Open roster', 'dashboard-attendance:' + r.event.calendarId) : '—'
      ])) : '<p class="muted">No operations recorded for this element.</p>') +
    panel('Subordinate strength', dashboardBreakdown(m)) +
    '</div><div class="grid dashgrid2">' +
    panel('Readiness queue', '<div class="logrow">' + m.eligible.length + ' exam-eligible personnel</div>' +
      (m.eligible.length ? m.eligible.map(p => '<div class="logrow">' + link(p) + '</div>').join('') : '<p class="muted small">No eligible personnel awaiting exams.</p>') +
      '<div class="actions">' + btn('Review FTX / Exams', 'go:exams') + '</div>') +
    panel('Attendance awaiting submission', m.pending.length ?
      m.pending.map(r => '<div class="integration-row"><div><strong>' + esc(r.event.date) + '</strong><p class="small muted">' +
        r.pending + ' records awaiting submission</p></div>' +
        (r.event.calendarId ? btn('Open roster', 'dashboard-attendance:' + r.event.calendarId) : '') + '</div>').join('') :
      '<p class="muted">No pending submissions in this jurisdiction.</p>') + '</div><div style="margin-top:18px">' + compliancePanel(brigadeCommand() ? 'Brigade HQ' : m.scope) + '</div>';
}

function dashboardOpenAttendance(id) {
  if (!hasRole('Leadership')) return;
  const m = dashboardMetrics(selectedDashboardScope());
  if (!m.recent.some(r => r.event.calendarId === id)) return;
  const index = db.events.findIndex(e => e.calendarId === id);
  if (index < 0) return;
  eventIndex = index;
  attendanceFilter = 'all';
  attendanceScope = 'mine';
  go('attendance');
}

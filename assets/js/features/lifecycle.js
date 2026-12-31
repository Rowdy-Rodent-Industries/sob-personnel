'use strict';

// Personnel lifecycle. Archived members remain in db.people so historical
// references and Discord identity mappings continue to resolve.
function isArchived(p) {
  return !!p && (!!p.archive || ['Discharged', 'Retired'].includes(p.status));
}

function activePeople() {
  return db.people.filter(p => !isArchived(p));
}

function canManageArchive(p) {
  return hasRole('Leadership') && can(perms[0]) && (!p || within(p));
}

function canRestoreArchive(p) { return canManageArchive(p) && brigadeCommand(); }

function canReadServiceHistory(p) {
  return p.id === viewerId() || (hasRole('Leadership') && within(p));
}

function canReadDossier(p) {
  return !isArchived(p) || canReadServiceHistory(p);
}

// Seed only facts we already know. Unknown past assignments, promotions and
// discharge dates are not invented during the upgrade.
function initializeLifecycle() {
  for (const p of db.people) {
    p.serviceHistory ??= [];
    if (!p.serviceHistory.some(r => r.kind === 'Enlistment') && p.joined) {
      p.serviceHistory.push({kind: 'Enlistment', date: p.joined, to: 'Joined the brigade'});
    }
    if (isArchived(p) && !p.archive) {
      p.archive = {status: p.status, date: '', reason: '', legacy: true, serviceStars: serviceStars(p)};
    }
  }
}

function serviceSnapshot(p) {
  return {rank: p.rank, unit: p.unit, squad: p.squad, billet: p.billet,
    assignment: displayElementLabel(p.unit, p.squad), status: p.status};
}

function appendServiceEvent(p, kind, from, to, date = calendarToday()) {
  p.serviceHistory ??= [];
  p.serviceHistory.push({kind, from, to, date, recordedAt: new Date().toISOString(),
    actor: viewer()?.name || role});
}

function rankChangeKind(from, to) {
  // Only classify changes when the catalog provides a clear same-track order.
  const group = catalog.rankGroups.find(g => g.values.includes(from) && g.values.includes(to));
  if (!group || group.name === 'Leadership') return 'Rank change';
  return group.values.indexOf(to) > group.values.indexOf(from) ? 'Promotion' : 'Demotion';
}

function recordPersonnelChanges(p, before, rankKind = 'Automatic') {
  if (!before) {
    if (p.unit !== 'Unassigned') appendServiceEvent(p, 'Initial assignment', '', serviceSnapshot(p).assignment + ' · ' + p.billet);
    return;
  }
  const after = serviceSnapshot(p);
  if (before.rank !== after.rank) appendServiceEvent(p, ['Promotion', 'Demotion', 'Rank change'].includes(rankKind) ? rankKind : rankChangeKind(before.rank, after.rank), before.rank, after.rank);
  if (before.unit !== after.unit || before.squad !== after.squad) appendServiceEvent(p, 'Transfer', before.assignment, after.assignment);
  if (before.billet !== after.billet) appendServiceEvent(p, 'Billet change', before.billet, after.billet);
  if (before.status !== after.status) appendServiceEvent(p, 'Status change', before.status, after.status);
}

function serviceHistoryView(p) {
  if (!canReadServiceHistory(p)) return '<p class="muted">Service history is restricted.</p>';
  const rows = [...(p.serviceHistory || [])].reverse().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return '<p class="muted small">Recorded personnel changes from this version onward, plus known enlistment dates. Historical attendance, training, exams and awards remain in their existing tabs.</p>' +
    table(['Date', 'Service event', 'Previous', 'New', 'Recorded by'], rows.map(r => [
      esc(r.date || 'Unknown'), esc(r.kind), esc(r.from || '—'), esc(r.to || '—') + (r.privateNote && canManageArchive(p) ? '<details><summary>Archive notes</summary><p>' + esc(r.privateNote) + '</p></details>' : ''), esc(r.actor || 'Existing record')
    ]));
}

function archiveDirectory() {
  if (!canManageArchive()) return head('Archived personnel', 'Access restricted.');
  const query = filter.trim().toLowerCase();
  const list = db.people.filter(p => isArchived(p) && canManageArchive(p) &&
    unitMatchesFilter(unitFilter, p.unit, p.squad) &&
    [p.name, p.id, p.rank, displayElementLabel(p.unit, p.squad), p.billet, p.status].join(' ').toLowerCase().includes(query));
  return head('Archived personnel', 'Former members retain their complete historical dossiers.', btn('Active personnel', 'go:personnel')) +
    panel('Archive', '<div class="toolbar"><input class="search" id="search" placeholder="Search archived personnel" value="' + esc(filter) + '">' +
      elementPicker('unit-filter', elementFilterPaths(), unitFilter) + '<span class="small muted">' + list.length + ' archived</span></div>' +
      table(['Personnel', 'Last rank', 'Last assignment', 'Last billet', 'Status', 'Archived date', ''], list.map(p => [
        link(p), esc(p.rank), esc(displayElementLabel(p.unit, p.squad)), esc(p.billet), status(p.status),
        esc(p.archive?.date || 'Unknown'), canRestoreArchive(p) ? btn('Restore', 'restore-person:' + p.id) : '—'
      ])));
}

function archivePerson(p, disposition, reason = '') {
  if (!p || !canManageArchive(p) || isArchived(p) || !['Discharged', 'Retired'].includes(disposition)) return false;
  const date = calendarToday();
  p.archive = {status: disposition, date, reason: String(reason).trim(), priorStatus: p.status, serviceStars: serviceStars(p)};
  appendServiceEvent(p, 'Archived', p.status, disposition, date);
  p.serviceHistory.at(-1).privateNote = p.archive.reason;
  const reserve = p.reservePeriods?.find(r=>!r.end);
  if (reserve) reserve.end = date;
  p.status = disposition;
  save('Archived ' + p.id + ' · ' + p.name);
  return true;
}

function archivePersonModal(id) {
  const p = db.people.find(x => x.id === id);
  if (!p || !canManageArchive(p) || isArchived(p)) return;
  modal('Archive personnel · ' + p.name,
    '<p>This removes the member from active rosters and releases their billet. Their dossier, awards, qualifications, scores and past attendance are retained.</p>' +
    sel('Disposition', 'disposition', ['Discharged', 'Retired']) +
    '<label class="field">Archive reason / notes (optional, leadership only)<textarea name="reason" rows="4"></textarea></label>',
    f => archivePerson(p, f.disposition, f.reason), 'Archive member');
}

function restorePerson(p) {
  if (!p || !canRestoreArchive(p) || !isArchived(p)) return false;
  const before = serviceSnapshot(p);
  const oldBillet = p.billet;
  const available = availableBillets(p.unit, p.squad, p);
  if (!available.includes(oldBillet)) p.billet = 'Unbilleted';
  delete p.archive;
  p.status = 'Active';
  appendServiceEvent(p, 'Restored to service', before.status, 'Active');
  if (p.billet !== oldBillet) appendServiceEvent(p, 'Billet change', oldBillet, p.billet);
  save('Restored ' + p.id + ' · ' + p.name + (p.billet === 'Unbilleted' ? ' (unbilleted)' : ''));
  return true;
}

function restorePersonModal(id) {
  const p = db.people.find(x => x.id === id);
  if (!p || !canRestoreArchive(p) || !isArchived(p)) return;
  const open = availableBillets(p.unit, p.squad, p).includes(p.billet);
  modal('Restore personnel · ' + p.name, '<p>' + esc(open ?
    'Return this member to active service in their previous billet.' :
    'Their previous billet is no longer available. They will return to their previous element as unbilleted until reassigned.') +
    ' All historical records will remain attached to their dossier.</p>', () => restorePerson(p), 'Restore member');
}

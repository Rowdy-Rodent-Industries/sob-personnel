'use strict';

// Personnel, dossiers, ORBAT and billet assignment.
// Shared state and helpers are declared in app.js.

function memberships(p) {
  return p.shops || []
}

function shopTeamOf(p, shop) {
  return p.shopAssignments?.[shop] || ''
}

function roster() {
  let list = db.people.filter(p => (unitFilter === 'All units' || p.unit === unitFilter) && [p.name, p.id, p.rank, p.billet].join(' ').toLowerCase().includes(filter.toLowerCase()));
  return head('Personnel directory', 'Search and manage service records.', btn('Add personnel', 'add-person', 'primary', can(perms[0]))) + panel('Personnel records', '<div class="toolbar"><input class="search" id="search" placeholder="Search name, ID, rank or billet" value="' +
  esc(filter) +
  '"><select id="unit-filter">' + option(['All units', ...units], unitFilter) +
  '</select><span class="small muted">' + list.length +
  ' personnel</span></div>' + table(['Personnel', 'Rank', 'Assignment', 'Billet', 'Operation day', 'Status', ''], list.map(p => [
    link(p),
    esc(p.rank),
    esc(elementLabel(p.unit, p.squad)),
    esc(p.billet),
    esc(scheduledDay(p.unit) || 'Not scheduled'),
    status(p.status),
    btn('Edit', 'edit:' + p.id, '', personCan(p, perms[0]))
  ])))
}

function dossier() {
  let p = db.people.find(x => x.id === selected) || db.people[0];
  let at = db.events.map(e => [esc(e.name), esc(e.date), status(e.attendance[p.id] || 'Not recorded')]);
  let data = profileTab === 'Overview' ?
    table(['Field', 'Record'], [
    ['Personnel ID', esc(p.id)],
    ['Date joined', esc(p.joined)],
    ['Primary unit', esc(elementLabel(p.unit, p.squad))],
    ['Billet', esc(p.billet)],
    ...(p.legacyBillet ? [['Previous billet', esc(p.legacyUnit + ' · ' + p.legacyBillet)]] : []),
    ['S-Shops', esc(memberships(p).join(', ') || 'None')],
    ['Demo access role', esc(p.role)]
  ]) :
    profileTab === 'Training' ?
    table(['Qualification', 'Status'], trainings.map(t => [esc(t), status(p.quals.includes(t) ? 'Qualified' : 'Not qualified')])) :
    profileTab === 'FTX / Exams' ?
    dossierExamView(p) :
    profileTab === 'Awards' ?
    dossierAwardRows(p) :
    profileTab === 'Operations' ?
    (ensureScoreData(), table(['Operation', 'Enemy eliminations', 'Vehicle kills', 'Medical revives', 'Points'], db.operationScores.filter(r => r.personId === p.id).map(r => [
    esc(db.events.find(e => e.scoreId === r.eventId)?.name || 'Archived operation'),
    String(r.kills || 0),
    String(r.vehicleKills || 0),
    String(r.revives || 0),
    String(scoreValue(r))
  ]))) :
    attendanceReport(p);
  return head('Personnel dossier', 'Individual service record.', btn('Back to directory', 'go:personnel') + btn('Edit record', 'edit:' + p.id, 'primary', personCan(p, perms[0]))) + panel('Service record', '<div class="profilehead"><div class="avatar">' + esc(p.name.slice(0, 2).toUpperCase()) + '</div><div><h1>' + esc(p.name) +
  '</h1><p class="muted">' + esc(p.id) +
  ' · ' + esc(p.rank) +
  ' · ' + esc(p.unit) +
  '</p></div>' + status(p.status) +
  '</div><div class="grid kpis">' + kpi('Qualifications', p.quals.length, 'Training records') + kpi('Awards', p.awards.filter(a => awardNames.includes(a)).length + serviceStars(p).length, 'Including Service Stars') + kpi('Exams passed', p.exams.length, 'Completed examinations') + kpi('Events present', db.events.filter(e => ['Present', 'Late', 'Partial'].includes(e.attendance[p.id])).length, 'Recorded demo events') +
  '</div><div class="tabstrip">' + ['Overview', 'Attendance', 'Training', 'FTX / Exams', 'Awards', 'Operations'].map(t => btn(t, 'tab:' + t, profileTab === t ? 'active' : '')).join('') +
  '</div>' + data)
}

// Show each authorized Warden seat, including vacancies. A section has ten
// positions; overall Warden HQ has two. Both use the same catalog as Edit Personnel.
function wardenSlotRows(element, people) {
  const remaining = [...people];
  const rows = element.slots.flatMap(slot => Array.from({length: slot.count}, (_, index) => {
    const label = slot.billets[0] + (slot.count > 1 ? ' ' + (index + 1) : '');
    const match = remaining.findIndex(p => slot.billets.includes(p.billet));
    const person = match === -1 ? null : remaining.splice(match, 1)[0];
    return '<div class="orgperson"><div><strong>' + esc(label) + '</strong><small>' +
      (person ? link(person) + ' · ' + esc(person.rank) : 'Unassigned position') +
      '</small></div>' + status(person ? person.status : 'Vacant') + '</div>';
  })).join('');
  return {
    filled: people.length - remaining.length,
    html: rows + remaining.map(p =>
      '<div class="orgperson"><div><strong>' + link(p) + '</strong><small>Awaiting billet assignment</small></div>' +
      status('Needs review') + '</div>'
    ).join('')
  };
}

function org() {
  const group = (unit, squad, title) => {
    let list = db.people.filter(p => p.unit === unit && (squad === null || p.squad === squad)),
      element = catalog.elements.find(e => e.name === slotElement(unit, squad || '')),
      capacity = element?.capacity;
    const isWarden = unit === 'Warden HQ' || unit.endsWith(' / Warden');
    const slots = isWarden ? wardenSlotRows(element, list) : null;
    return '<details class="org-unit" ' + (squad === null ? 'open' : '') + '><summary><span><strong>' + esc(title) + '</strong><small>' + esc(squad ? 'Element' : 'Headquarters / detachment') +
    '</small></span><span class="orgcount">' + (slots ? slots.filled : list.length) + (capacity ? ' / ' + capacity : '') +
    ' assigned</span></summary><div class="orgpeople">' + (slots ? slots.html : list.map(p => '<div class="orgperson"><div><strong>' + link(p) + '</strong><small>' + esc(p.rank) + ' · ' + esc(p.billet) + '</small></div>' + status(p.status) +
    '</div>').join('') + (!list.length ? '<p class="muted small">No assigned personnel</p>' : '')) +
    '</div></details>'
  };
  const company = c => {
    let children = units.filter(u => u.startsWith(c + ' / ') && u.includes('Platoon')), count = db.people.filter(p => p.unit.startsWith(c + ' / ')).length;
    return '<section class="org-company"><div class="org-companyhead"><div><h2>' + esc(c) +
    '</h2><span class="muted small">Company HQ · ' + children.length + ' platoons · Warden</span></div><strong class="orgcount">' + count +
    ' personnel</strong></div>' + group(c + ' / Company HQ', null, 'Company headquarters') + children.map(u => '<div class="org-platoon"><h3>' + esc(platoonOf(u)) + '</h3>' + squadNames.map(s => group(u, s, s)).join('') + '</div>').join('') +
    '<div class="org-platoon">' + group(c + ' / Warden', null, 'Warden') +
    '</div></section>'
  };
  return head('ORBAT', 'Brigade structure, organized by company, platoon and squad.') +
  '<div class="org-root"><div class="mark">SOB</div><div><h2>Special Operations Brigade</h2><p class="muted">Brigade command</p></div><div class="org-rootcount"><strong>' + db.people.filter(p => p.unit !== 'Unassigned').length +
  '</strong><small>Assigned personnel</small></div></div><div class="org-connector"></div><div class="org-hq">' + group('Brigade HQ', null, 'Brigade headquarters') + group('Warden HQ', null, 'Warden headquarters') +
  '</div><div class="org-connector"></div><div class="org-label">Line companies</div><div class="grid org-grid">' + companies.map(company).join('') +
  '</div><div class="org-label" style="margin-top:24px">Unassigned</div>' + group('Unassigned', null, 'Unassigned personnel')
}

function billets() {
  return head('Billeting', 'Manage primary appointments and unassigned personnel.', btn('Personnel directory', 'go:personnel')) + panel('Current assignments', table(['Billet', 'Unit', 'Personnel', 'Status', ''], db.people.map(p => [
    esc(p.billet),
    esc(p.unit),
    link(p),
    status(p.billet === 'Unassigned' ? 'Vacant' : 'Filled'),
    btn('Reassign', 'edit:' + p.id, '', can(perms[0]))
  ])))
}

function companyOf(unit) {
  return companies.find(c => unit.startsWith(c + ' / ')) || unit
}

function platoonOf(unit) {
  return unit.includes(' / ') ? unit.split(' / ')[1] : ''
}

function platoonsFor(company) {
  return companies.includes(company) ? catalog.companies.find(c => c.name === company).platoons.map(p => p + ' Platoon').concat('Company HQ', 'Warden') : ['']
}

function unitFrom(company, platoon) {
  return companies.includes(company) ? company + ' / ' + platoon : company
}

function validSquads(platoon) {
  return platoon.includes('Platoon') ? squadNames : ['']
}

function slotElement(unit, squad) {
  return unit + (squad && squad !== 'Platoon HQ' ? ' / ' + squad : '')
}

function availableBillets(unit, squad, original) {
  if (unit === 'Unassigned') return ['Unbilleted'];
  let el = catalog.elements.find(e => e.name === slotElement(unit, squad));
  if (!el) return ['Unbilleted'];
  return el.slots.flatMap(slot => {
    let filled = db.people.filter(p => p !== original && slotElement(p.unit, p.squad) === el.name && slot.billets.includes(p.billet)).length;
    return filled < slot.count ? slot.billets : []
  })
}

function configuredBillets(unit, squad) {
  if (unit === 'Unassigned') return ['Unbilleted'];
  let el = catalog.elements.find(e => e.name === slotElement(unit, squad));
  return el ? el.slots.flatMap(slot => slot.billets) : ['Unbilleted']
}

function billetPickerOptions(unit, squad, original, preferred) {
  let all = configuredBillets(unit, squad), open = availableBillets(unit, squad, original), chosen = open.includes(preferred) ? preferred : open[0];
  return (open.length ? '' : '<option value="" disabled selected>No open billets</option>') + all.map(b => '<option value="' + esc(b) + '" ' + (b === chosen ? 'selected ' : '') + (!open.includes(b) ? 'disabled' : '') + '>' + esc(b + (open.includes(b) ? '' : ' (filled)')) +
  '</option>').join('')
}

function billetHint(open) {
  return open.length ?
    'Available billets are selectable. Filled positions are shown for reference.' :
    'All positions are filled; select another element.'
}

function updateAssignment(changed) {
  let c = $('#person-company'), p = $('#person-platoon'), q = $('#person-squad'), b = $('#person-billet');
  if (!c || !p || !q || !b) return;
  let ps = platoonsFor(c.value), currentP = ps.includes(p.value) ? p.value : ps[0];
  if (changed === 'person-company') currentP = ps[0];
  p.innerHTML = option(ps, currentP);
  p.disabled = !companies.includes(c.value);
  let qs = validSquads(currentP), currentQ = qs.includes(q.value) ? q.value : qs[0];
  if (changed !== 'person-squad') currentQ = qs[0];
  q.innerHTML = option(qs, currentQ);
  q.disabled = qs.length === 1;
  let bs = availableBillets(unitFrom(c.value, currentP), currentQ, editingPerson);
  b.innerHTML = billetPickerOptions(unitFrom(c.value, currentP), currentQ, editingPerson, b.value);
  b.disabled = !bs.length;
  $('#billet-hint').textContent = billetHint(bs)
}

function editPerson(id) {
  if (!can(perms[0])) return;
  let p = db.people.find(x => x.id === id);
  if (p && !personCan(p, perms[0])) return;
  editingPerson = p;
  let n = p || {
    id: String(Math.max(1000, ...db.people.map(x => Number(String(x.id).split('-').at(-1)) || 0)) + 1),
    name: '',
    rank: 'Recruit',
    unit: 'Unassigned',
    squad: '',
    billet: 'Unbilleted',
    status: 'Active',
    joined: new Date().toISOString().slice(0, 10),
    shops: [],
    shopAssignments: {},
    role: 'Member',
    quals: [],
    awards: [],
    ftx: [],
    exams: [],
    specialization: 'Trooper'
  };
  let company = companyOf(n.unit), platoon = platoonOf(n.unit), squad = n.squad || validSquads(platoon)[0], billets = availableBillets(n.unit, squad, p);
  const selectId = (label, id, items, val, disabled = false) => '<label class="field">' + label + '<select id="' + id + '" ' + (disabled ? 'disabled' : '') + '>' + option(items, val) +
  '</select></label>';
  modal(p ? 'Edit personnel · ' + p.name : 'Add personnel', fld('Callsign', 'name', n.name) + sel('Rank', 'rank', ranks, n.rank) + '<div class="assignment-grid">' + selectId('Company / brigade', 'person-company', [...companies, 'Brigade HQ', 'Warden HQ', 'Unassigned'], company) + selectId('Platoon / company staff / detachment', 'person-platoon', platoonsFor(company), platoon, !companies.includes(company)) + selectId('Squad', 'person-squad', validSquads(platoon), squad, validSquads(platoon).length === 1) +
  '<label class="field">Billet<select id="person-billet" ' + (!billets.length ? 'disabled' : '') +
  '>' + billetPickerOptions(n.unit, squad, p, n.billet) +
  '</select></label>' +
  '</div><p class="muted small" id="billet-hint">' + esc(billetHint(billets)) +
  '</p>' + sel('Specialization', 'specialization', catalog.catalogs.specializations, n.specialization || 'Trooper') + sel('Status', 'status', ['Active', 'LOA', 'Reserve', 'Inactive', 'Discharged'], n.status) + fld('Date joined', 'joined', n.joined, 'date') +
  '<fieldset class="shop-checkboxes"><legend>S-Shops</legend><p class="muted small">Select all departments this member belongs to.</p><div class="shop-options">' + shops.map((shop, i) => '<label class="checkrow"><input type="checkbox" name="shop' + i + '" ' + (memberships(n).includes(shop) ? 'checked' : '') + '>' + esc(shop) +
  '</label>').join('') +
  '</div></fieldset>' + (hasRole('Administrator') ?
    sel('Demo role', 'role', roles, n.role) + '<label class="field">Discord user ID<input name="discordId" value="' + esc(n.discordId || '') +
  '"></label>' :
    ''), f => {
    let company = $('#person-company').value,
      platoon = $('#person-platoon').value,
      squad = $('#person-squad').value,
      unit = unitFrom(company, platoon),
      billet = $('#person-billet').value;
    if (!within({unit, squad})) {
      toast('Assignment is outside your jurisdiction.');
      return false
    }
    if (!availableBillets(unit, squad, p).includes(billet)) {
      toast('Select an available billet.');
      return false
    }
    if (f.discordId && db.people.some(x => x !== n && x.discordId === f.discordId)) {
      toast('Discord ID already assigned.');
      return false
    }
    n.shops = shops.filter((shop, i) => f['shop' + i]);
    n.shopAssignments ??= {};
    for (let shop of Object.keys(n.shopAssignments)) if (!n.shops.includes(shop)) delete n.shopAssignments[shop];
    for (let i = 0; i < shops.length; i++) delete f['shop' + i];
    if (!hasRole('Administrator')) {
      delete f.discordId;
      delete f.role;
      if (!p) n.discordId = ''
    }
    const oldRank = n.rank;
    Object.assign(n, f, {unit, squad, billet});
    if (p && oldRank !== n.rank) notifyMember(n, 'Rank updated', oldRank + ' → ' + n.rank, 'Overview');
    if (!p) db.people.push(n);
    save((p ? 'Updated ' : 'Added ') + n.id + ' · ' + n.name)
  })
}

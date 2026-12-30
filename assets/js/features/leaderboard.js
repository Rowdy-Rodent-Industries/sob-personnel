'use strict';

// Operation scores and leaderboard.
// Shared state and helpers are declared in app.js.

function ensureScoreData() {
  let existingIds = new Set(db.events.map(e => e.scoreId).filter(Boolean));
  for (let e of db.events) {
    if (!e.scoreId) {
      let base = 'op-' + e.date + '-' + e.name, n = 1, id = base;
      while (existingIds.has(id)) id = base + '-' + (++n);
      e.scoreId = id;
      existingIds.add(id)
    }
  }
  if (!Array.isArray(db.operationScores)) {
    db.operationScores = [];
    for (const [j, e] of db.events.slice(0, 3).entries()) {
      eventDetails(e);
      for (const [i, p] of db.people.entries()) {
        if (!['Present', 'Late', 'Partial'].includes(e.attendance[p.id])) continue;
        db.operationScores.push({
          eventId: e.scoreId,
          personId: p.id,
          unit: e.units[p.id] || p.unit,
          kills: (i * 7 + j * 11) % 28,
          vehicleKills: (i + j * 2) % 4,
          revives: p.billet === 'Medic' ? 6 + (i + j) % 5 : (i + j) % 3,
          notes: 'Illustrative operation result',
          source: 'Demo',
          date: e.date
        })
      }
    }
    db.roles.Administrator = [...new Set([...db.roles.Administrator, perms[7]])];
    db.roles.Leadership = [...new Set([...db.roles.Leadership, perms[7]])]
  }
}

function scoreValue(r) {
  return scoreKeys.reduce((sum, key) => sum + (Number(r[key]) || 0) * scoreWeights[key], 0)
}

function scoreRows() {
  ensureScoreData();
  return db.operationScores.filter(r => (scoreEvent === 'all' || r.eventId === scoreEvent) && db.people.some(p => p.id === r.personId) &&
    unitMatchesFilter(unitFilter, r.unit, db.events.find(e => e.scoreId === r.eventId && e.units?.[r.personId] === r.unit)?.actualSquads?.[r.personId] || ''))
}

function aggregateScores(rows, mode) {
  let map = new Map();
  for (let r of rows) {
    let p = db.people.find(p => p.id === r.personId);
    if (!p) continue;
    let key = mode === 'Unit' ? r.unit : r.personId;
    let a = map.get(key) || {key, person: p, unit: r.unit, count: 0, points: 0, kills: 0, vehicleKills: 0, revives: 0, members: new Set()};
    a.count++;
    a.points += scoreValue(r);
    a.members.add(r.personId);
    for (let k of scoreKeys) a[k] += Number(r[k]) || 0;
    map.set(key, a)
  }
  return [...map.values()].sort((a, b) => mode === 'Unit' ? b.points / b.count - a.points / a.count || b.points - a.points || a.key.localeCompare(b.key) : b.points - a.points || a.key.localeCompare(b.key))
}

function leaderboard() {
  let rows = scoreRows(), mode = scoreMode, ranked = aggregateScores(rows, mode), canScore = can(perms[7]);
  let display = ranked.filter(a => mode === 'Unit' ?
    displayElementPath(a.key).toLowerCase().includes(filter.toLowerCase()) :
    [a.person.name, a.person.id, a.person.rank, displayElementLabel(a.person.unit,a.person.squad)].join(' ').toLowerCase().includes(filter.toLowerCase()));
  let podium = ranked.slice(0, 3).map((a, i) => '<div class="score-podium"><span class="rank-medal rank-' + (i + 1) + '">' + (i + 1) + '</span><div><h3>' + esc(mode === 'Unit' ? displayElementPath(a.key) : a.person.name) +
  '</h3><p class="muted small">' + esc(mode === 'Unit' ? a.members.size + ' scored members' : a.person.rank + ' · ' + a.person.id) +
  '</p></div><div class="score-num"><strong>' + esc(mode === 'Unit' ? (a.points / a.count).toFixed(1) : a.points) +
  '</strong><small>' + (mode === 'Unit' ? 'Avg pts' : 'Total pts') +
  '</small></div></div>').join('');
  let rankRows = display.map(a => {
    let idx = ranked.indexOf(a) + 1;
    return mode === 'Unit' ?
      [
      String(idx),
      esc(displayElementPath(a.key)),
      String(a.members.size),
      String(a.count),
      String(a.kills),
      String(a.vehicleKills),
      String(a.revives),
      String(a.points),
      (a.points / a.count).toFixed(1)
    ] :
      [
      String(idx),
      link(a.person),
      esc(displayElementLabel(a.person.unit,a.person.squad)),
      String(a.count),
      String(a.kills),
      String(a.vehicleKills),
      String(a.revives),
      '<strong class="score-accent">' + a.points + '</strong>'
    ]
  });
  let history = rows.slice().sort((a, b) => b.date.localeCompare(a.date) || scoreValue(b) - scoreValue(a)).map(r => {
    let p = db.people.find(p => p.id === r.personId), e = db.events.find(e => e.scoreId === r.eventId);
    return [
      esc(e?.name || 'Archived operation'),
      link(p),
      esc(displayElementLabel(r.unit, e?.units?.[r.personId] === r.unit ? e.actualSquads?.[r.personId] || '' : '')),
      String(r.kills || 0),
      String(r.vehicleKills || 0),
      String(r.revives || 0),
      String(scoreValue(r)),
      esc(r.source),
      canScore ? btn('Edit', 'edit-score:' + db.operationScores.indexOf(r)) : '—'
    ]
  });
  return head('Operation leaderboard', 'Compare in-game operation contributions by personnel and unit.', btn('Record score', 'new-score', 'primary', canScore)) +
  '<div class="notice">Fictional operation statistics. Proposed scoring uses only enemy eliminations, vehicle kills and medical revives. Unit standings use average points per scored member-operation.</div><div class="grid kpis">' + kpi('Enemy eliminations', rows.reduce((n, r) => n + (Number(r.kills) || 0), 0), 'Selected operations') + kpi('Vehicle kills', rows.reduce((n, r) => n + (Number(r.vehicleKills) || 0), 0), 'Selected operations') + kpi('Medical revives', rows.reduce((n, r) => n + (Number(r.revives) || 0), 0), 'Selected operations') + kpi('Points awarded', rows.reduce((n, r) => n + scoreValue(r), 0), 'Selected operations') +
  '</div>' + panel('Standings', '<div class="toolbar"><div class="row">' + btn('Individual', 'score-mode:Individual', mode === 'Individual' ? 'primary' : '') + btn('Units', 'score-mode:Unit', mode === 'Unit' ? 'primary' : '') +
  '</div><select id="score-event" aria-label="Filter operations"><option value="all" ' + (scoreEvent === 'all' ? 'selected' : '') +
  '>All operations</option>' + db.events.map(e => '<option value="' + esc(e.scoreId) + '" ' + (scoreEvent === e.scoreId ? 'selected' : '') + '>' + esc(e.date + ' · ' + e.name) +
  '</option>').join('') +
  '</select><input class="search" id="search" placeholder="Search ' + (mode === 'Unit' ? 'units' : 'personnel') +
  '" value="' + esc(filter) +
  '" aria-label="Search rankings">' + elementPicker('unit-filter', elementFilterPaths(), unitFilter) + '</div>' + (podium ? '<div class="grid score-top">' + podium + '</div>' : '') + table(mode === 'Unit' ?
    [
    'Rank',
    'Unit at operation',
    'Members',
    'Scored entries',
    'Enemy eliminations',
    'Vehicle kills',
    'Medical revives',
    'Total points',
    'Avg points'
  ] :
    [
    'Rank',
    'Personnel',
    'Current unit',
    'Operations',
    'Enemy eliminations',
    'Vehicle kills',
    'Medical revives',
    'Total points'
  ], rankRows)) +
  '<div style="margin-top:18px">' + panel('Scoring rules', '<div class="grid scoring-rules">' +
  [['Enemy elimination', '1 pt'], ['Vehicle kill', '10 pts'], ['Medical revive', '5 pts']].map(r => '<div class="score-rule"><span>' + r[0] + '</span><strong>' + r[1] + '</strong></div>').join('') +
  '</div><p class="muted small" style="margin-top:12px">One result per member and operation. Imported or manually scored records will replace the demo data; rules are provisional.</p>') +
  '</div><div style="margin-top:18px">' + panel('Operation score records', table([
    'Operation',
    'Personnel',
    'Unit at operation',
    'Enemy eliminations',
    'Vehicle kills',
    'Medical revives',
    'Points',
    'Source',
    ''
  ], history)) +
  '</div>'
}

function scoreField(label, key, val = 0) {
  return '<label class="field">' + esc(label) + '<input required type="number" name="' + key +
  '" min="0" max="10000" step="1" value="' + esc(val) +
  '"></label>'
}

function scoreModal(idx) {
  if (!can(perms[7])) return;
  ensureScoreData();
  let r = Number.isInteger(idx) ? db.operationScores[idx] : null,
    ev = db.events.find(e => e.scoreId === (r?.eventId || scoreEvent)) || db.events[0],
    p = db.people.find(x => x.id === r?.personId) || db.people[0];
  let evSelect = '<label class="field">Operation<select name="eventId">' +
  db.events.map(e => '<option value="' + esc(e.scoreId) + '" ' + (ev.scoreId === e.scoreId ? 'selected' : '') + '>' + esc(e.date + ' · ' + e.name) +
  '</option>').join('') +
  '</select></label>',
    pSelect = '<label class="field">Personnel<select name="personId">' +
  db.people.map(x => '<option value="' + esc(x.id) + '" ' + (p.id === x.id ? 'selected' : '') + '>' + esc(x.id + ' · ' + x.name) + '</option>').join('') +
  '</select></label>';
  modal(r ? 'Edit operation result' : 'Record operation result', evSelect + pSelect + '<div class="grid score-form">' + scoreField('Enemy eliminations', 'kills', r?.kills) + scoreField('Vehicle kills', 'vehicleKills', r?.vehicleKills) + scoreField('Medical revives', 'revives', r?.revives) +
  '</div><label class="field">Notes (optional)<textarea name="notes" rows="2">' + esc(r?.notes || '') +
  '</textarea></label><p class="small muted">Record only verified operation participants. The same member and operation may have one score record.</p>', f => {
    let event = db.events.find(e => e.scoreId === f.eventId), person = db.people.find(x => x.id === f.personId);
    if (!event || !person) return false;
    eventDetails(event);
    if (!['Present', 'Late', 'Partial'].includes(event.attendance[person.id])) {
      toast('Confirm attendance for this member before recording a score.');
      return false
    }
    let duplicate = db.operationScores.findIndex(x => x.eventId === f.eventId && x.personId === f.personId);
    if (duplicate >= 0 && duplicate !== idx) {
      toast('Score already recorded for this member. Edit the existing record.');
      return false
    }
    let record = {
      eventId: f.eventId,
      personId: f.personId,
      unit: event.units[person.id] || person.unit,
      notes: f.notes,
      source: 'Manual demo',
      date: event.date
    };
    for (let key of scoreKeys) {
      let n = Number(f[key]);
      if (!Number.isInteger(n) || n < 0 || n > 10000) {
        toast('Enter valid whole-number statistics.');
        return false
      }
      record[key] = n
    }
    if (r) db.operationScores[idx] = record;
    else db.operationScores.push(record);
    save('Operation score recorded for ' + person.id + ' · ' + event.name)
  })
}

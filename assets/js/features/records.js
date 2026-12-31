'use strict';

// Qualifications, exams, awards and private dossier records.
// Shared state and helpers are declared in app.js.

function canReadExamResults(p) {
  return !!p && (p.id === viewerId() || (hasRole('Leadership') && within(p)))
}

function examOwner(record) {
  return db.people.find(p => record.personId === p.id || (!record.personId && record.person?.startsWith(p.id + ' · ')))
}

function dossierExamRecords(p) {
  return db.examLog.filter(l => examOwner(l)?.id === p.id)
}

function dossierExamView(p) {
  if (canReadExamResults(p)) return ftxExamRows(p) + '<h3>Recorded results</h3>' + examHistory(dossierExamRecords(p));
  const passed = [
    ...p.ftx.map(t => [esc(t), 'FTX', status('Passed')]),
    ...p.exams.map(t => [esc(t), 'Exam', status('Passed')])
  ];
  return passed.length ? table(['Qualification', 'Type', 'Status'], passed) : '<p class="muted">No passed FTXs or examinations recorded.</p>'
}

function peopleFilter() {
  return activePeople().filter(p => rosterUnitMatches(unitFilter, p) && [p.name, p.id, p.rank, displayElementLabel(p.unit,p.squad)].join(' ').toLowerCase().includes(filter.toLowerCase()))
}

function recordToolbar(list) {
  return '<div class="toolbar"><input class="search" id="search" placeholder="Search personnel" aria-label="Search personnel" value="' +
  esc(filter) +
  '">' + elementPicker('unit-filter', elementFilterPaths(), unitFilter) +
  '<span class="small muted">' + list.length +
  ' personnel</span></div>'
}

function wideRecordTable(headers, rows) {
  return '<div class="wide-records"><table class="record-table"><thead><tr>' + headers.map(h => '<th>' + esc(h) + '</th>').join('') +
  '</tr></thead><tbody>' + rows.map(row => '<tr>' + row.map((cell, i) => '<td data-label="' + esc(headers[i] || 'Actions') + '">' + cell + '</td>').join('') + '</tr>').join('') +
  '</tbody></table>' + (!rows.length ? '<div class="empty">No matching records.</div>' : '') +
  '</div>'
}

function training() {
  let list = peopleFilter();
  return head('Training records', 'Personnel-first qualification roster.', btn('Log completion', 'log-training', 'primary', can(perms[2]))) + panel('Personnel qualifications', recordToolbar(list) + wideRecordTable(['Personnel', 'Rank', ...catalog.trainingGroups.map(g => g.name), ''], list.map(p => [
    link(p),
    esc(p.rank),
    ...catalog.trainingGroups.map(g => tagList(g.values.filter(t => p.quals.includes(t)))),
    btn('Edit training', 'edit-training:' + p.id, '', can(perms[2]))
  ]))) +
  '<div style="margin-top:18px">' + panel('Training submission history', wideRecordTable(['Personnel', 'Training', 'Result', 'Date', 'Notes'], db.trainingLog.map(l => [esc(l.person), esc(l.type), status(l.result), esc(l.date), recordNotes(l.notes)]))) +
  '</div>'
}

function ftxExamRows(p) {
  return table(['Specialization', 'FTX', 'Exam'], tracks.map(t => [
    esc(t.name),
    status(p.ftx.includes(t.ftx) ? 'Passed' : 'Not recorded'),
    status(p.exams.includes(t.exam) ? 'Passed' : 'Not recorded')
  ]))
}

function examHistory(list, showNotes = true) {
  return table(['Personnel', 'Category', 'Event / Exam', 'Result', 'Date', 'Notes'], list.map(l => [
    esc(l.person),
    esc(l.category || 'Exam'),
    esc(l.type),
    status(l.result),
    esc(l.date),
    showNotes ? recordNotes(l.notes) : '—'
  ]))
}

function exams() {
  let list = peopleFilter();
  return head('FTX / Exams', 'Review passed qualifications and detailed results within your leadership jurisdiction.', btn('Record result', 'log-exam', 'primary', can(perms[3]))) + panel('Personnel records', recordToolbar(list) + table(['Personnel', 'Rank', 'Element', 'Passed FTXs', 'Passed Exams'], list.map(p => [link(p), esc(p.rank), esc(displayElementLabel(p.unit, p.squad)), tagList(p.ftx), tagList(p.exams)]))) +
  '<div style="margin-top:18px">' + panel('FTX / Exam history', '<div class="toolbar"><input type="search" id="exam-history-search" class="search" placeholder="Search names, IDs, results, or notes" aria-label="Search FTX and exam history" value="' +
  esc(historySearch) +
  '"></div><div id="exam-history-results">' + filteredExamHistory() +
  '</div>') +
  '</div>'
}

function filteredExamHistory() {
  if (!hasRole('Leadership')) return '<p class="muted">Exam history is restricted to leadership.</p>';
  let q = historySearch.trim().toLowerCase();
  return examHistory(db.examLog.filter(l => canReadExamResults(examOwner(l)) && (!q || [l.person, l.type, l.result, l.date, l.notes].join(' ').toLowerCase().includes(q))))
}

// Reusable searchable checklist for batch training and FTX/exam records.
// The allowed-person predicate keeps the existing permissions for each feature.
function renderRecordPeople(kind, selection, allowed) {
  const el = $('#' + kind + '-person-list');
  if (!el) return;
  const query = ($('#' + kind + '-person-search')?.value || '').toLowerCase().trim();
  const people = activePeople().filter(p => allowed(p) && rosterUnitMatches(recordElementFilters[kind], p) &&
    [p.name, p.id, p.rank, displayElementLabel(p.unit, p.squad)].join(' ').toLowerCase().includes(query));
  el.innerHTML = people.map(p =>
    '<label class="checkrow person-choice"><input type="checkbox" data-' + kind + '-person="' +
    esc(p.id) + '" ' + (selection.has(p.id) ? 'checked' : '') +
    '><span><strong>' + esc(p.name) + ' · ' + esc(p.id) + '</strong><small>' +
    esc(p.rank + ' · ' + displayElementLabel(p.unit, p.squad)) + '</small></span></label>'
  ).join('') || '<p class="muted">No matching personnel.</p>';
  $('#' + kind + '-selection-count').textContent = selection.size + ' selected';
}

function recordPersonPicker(kind) {
  return '<label class="field">Personnel<input id="' + kind +
    '-person-search" placeholder="Search names, IDs, ranks or elements" autocomplete="off"></label>' +
    elementPicker(kind + '-filter', recordElementPaths(kind), recordElementFilters[kind]) +
    '<div class="row between"><strong id="' + kind + '-selection-count">0 selected</strong><div class="row">' +
    btn('Select visible', kind + '-select-visible') + btn('Clear', kind + '-clear') +
    '</div></div><div class="person-picker" id="' + kind + '-person-list"></div>';
}

function recordNotes(notes) {
  return notes ? '<details class="exam-notes"><summary>View notes</summary><p>' + esc(notes) + '</p></details>' : '—';
}

function renderTrainingPeople() {
  renderRecordPeople('training', selectedTrainingPeople, () => true);
}

function trainingModal() {
  if (!can(perms[2])) return;
  selectedTrainingPeople = new Set();
  recordElementFilters.training = 'All units';
  modal('Log training completion', recordPersonPicker('training') +
    sel('Training', 'type', trainings) + sel('Result', 'result', ['Passed', 'Failed', 'Incomplete']) +
    fld('Date', 'date', new Date().toISOString().slice(0, 10), 'date') +
    '<label class="field">Notes<textarea name="notes" rows="4" placeholder="Optional feedback or observations…"></textarea></label>', f => {
      if (!can(perms[2])) return false;
      const people = activePeople().filter(p => selectedTrainingPeople.has(p.id));
      if (!people.length) {
        toast('Select at least one member.');
        return false;
      }
      if (!trainings.includes(f.type) || !['Passed', 'Failed', 'Incomplete'].includes(f.result)) return false;
      for (const p of people) {
        if (f.result === 'Passed' && !p.quals.includes(f.type)) p.quals.push(f.type);
        db.trainingLog.unshift({...f, personId: p.id, person: p.id + ' · ' + p.name, recordedBy: role});
        notifyMember(p, 'Training result recorded', f.type + ' · ' + f.result, 'Training');
      }
      save(f.type + ' ' + f.result + ' recorded for ' + people.length + ' personnel');
    }, 'Record completions');
  renderTrainingPeople();
}

function renderExamPeople() {
  renderRecordPeople('exam', selectedExamPeople, within);
}

function examModal() {
  if (!can(perms[3])) return;
  selectedExamPeople = new Set();
  recordElementFilters.exam = 'All units';
  modal('Record FTX / exam result', recordPersonPicker('exam') + sel('Event / exam', 'type', tracks.flatMap(t => [t.ftx, t.exam])) + sel('Result', 'result', ['Passed', 'Failed', 'Incomplete']) + fld('Date', 'date', new Date().toISOString().slice(0, 10), 'date') +
  '<label class="field">Notes<textarea name="notes" rows="4" placeholder="Performance, feedback, retest requirements…"></textarea></label>', f => {
    let people = activePeople().filter(p => selectedExamPeople.has(p.id) && within(p));
    if (!people.length) {
      toast('Select at least one member.');
      return false
    }
    let track = tracks.find(t => t.ftx === f.type || t.exam === f.type);
    if (!track) return false;
    let category = f.type === track.ftx ? 'FTX' : 'Exam';
    let ineligible = category === 'Exam' && f.result === 'Passed' ? people.filter(p => !p.ftx.includes(track.ftx) && !p.exams.includes(track.exam)) : [];
    if (ineligible.length) {
      toast('Matching FTX required for: ' + ineligible.map(p => p.name).join(', '));
      return false
    }
    for (let p of people) {
      let values = category === 'FTX' ? p.ftx : p.exams;
      if (f.result === 'Passed' && !values.includes(f.type)) values.push(f.type);
      db.examLog.unshift({...f, category, unit:p.unit, squad:p.squad, assignmentAtRecord:displayElementLabel(p.unit,p.squad), personId: p.id, person: p.id + ' · ' + p.name, recordedBy: role, date: f.date});
      notifyMember(p, 'FTX / Exam result recorded', f.type + ' · ' + f.result, 'FTX / Exams');
    }
    save(f.type + ' ' + f.result + ' recorded for ' + people.length + ' personnel')
  }, 'Record results');
  renderExamPeople()
}

function tagList(values) {
  return values.length ?
    '<div class="recordchips">' + values.map(a => '<span class="qualchip earned">' + esc(a) + '</span>').join('') + '</div>' :
    '<span class="muted">—</span>'
}

function serviceStars(p, now = new Date()) {
  if (p.archive?.serviceStars) return [...p.archive.serviceStars];
  if (p.archive?.date) now = new Date(p.archive.date + 'T23:59:59');
  if (!p.joined) return [];
  const start = new Date(p.joined + 'T00:00:00');
  if (Number.isNaN(+start)) return [];
  return catalog.serviceStarLevels.filter(level => {
    let month = start.getMonth() + level.months;
    let due = new Date(start.getFullYear(), month, 1);
    due.setDate(Math.min(start.getDate(), new Date(due.getFullYear(), due.getMonth() + 1, 0).getDate()));
    return now >= due
  }).map(x => x.name)
}

function awardEditor(p) {
  if (isArchived(p) || !personCan(p, perms[4])) return;
  modal('Edit awards · ' + p.name, '<p class="muted">Tick all awards earned by this member. Service Stars are computed from the date joined.</p><div class="award-check-grid">' +
  awardGroups.map(g => '<fieldset><legend>' + esc(g.name) + '</legend>' + g.values.map(a => '<label class="checkrow award-choice"><input type="checkbox" name="award' + awardNames.indexOf(a) + '" ' + (p.awards.includes(a) ? 'checked' : '') +
  '>' + esc(a) +
  '</label>').join('') +
  '</fieldset>').join('') +
  '</div><label class="field">Citation / notes (optional)<textarea name="citation" rows="3"></textarea></label>' + fld('Date', 'date', new Date().toISOString().slice(0, 10), 'date'), f => {
    let chosen = awardNames.filter((a, i) => f['award' + i]), legacy = p.awards.filter(a => !awardNames.includes(a));
    for (let a of awardNames) {
      if (chosen.includes(a) !== p.awards.includes(a)) db.awardLog.unshift({
        person: p.id + ' · ' + p.name,
        type: a,
        action: chosen.includes(a) ? 'Issued' : 'Removed',
        citation: f.citation,
        date: f.date
      })
    }
    const issued = chosen.filter(a => !p.awards.includes(a));
    for (const a of issued) notifyMember(p, 'Award issued', a, 'Awards');
    p.awards = [...chosen, ...legacy];
    save('Updated awards for ' + p.id)
  })
}

function awards() {
  let list = peopleFilter();
  return head('Awards & decorations', 'Personnel awards, organized by category.') + panel('Personnel awards', recordToolbar(list) + '<p class="muted small">Service Stars are automatic and cannot be manually issued.</p>' + wideRecordTable(['Personnel', 'Rank', 'Element', ...awardGroups.map(g => g.name), 'Service Stars', ''], list.map(p => [
    link(p),
    esc(p.rank),
    esc(displayElementLabel(p.unit, p.squad)),
    ...awardGroups.map(g => tagList(g.values.filter(a => p.awards.includes(a)))),
    tagList(serviceStars(p)),
    personCan(p, perms[4]) ? btn('Edit awards', 'edit-awards:' + p.id) : '—'
  ]))) +
  '<div style="margin-top:18px">' + panel('Award activity', wideRecordTable(['Recipient', 'Award', 'Action', 'Citation', 'Date'], db.awardLog.map(l => [esc(l.person), esc(l.type), esc(l.action || 'Issued'), esc(l.citation), esc(l.date)]))) +
  '</div>'
}

function dossierAwardRows(p) {
  let official = awardGroups.flatMap(g => g.values.filter(a => p.awards.includes(a)).map(a => [esc(a), esc(g.name), status('Recorded')]));
  let automatic = serviceStars(p).map(a => [esc(a), 'Service Stars', status('Automatic')]);
  let legacy = p.awards.filter(a => !awardNames.includes(a));
  return table(['Award', 'Category', 'Status'], [...official, ...automatic]) + (legacy.length ? '<details><summary>Previous demo awards</summary>' + tagList(legacy) + '</details>' : '')
}

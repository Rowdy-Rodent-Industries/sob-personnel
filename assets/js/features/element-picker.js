'use strict';

// Reusable two-stage organization picker. Full path values stay stable;
// short labels are displayed only after choosing the parent organization.
function elementGroup(path) {
  return String(path || '').split(' / ')[0];
}

function elementGroups(paths) {
  const available = new Set(paths.map(elementGroup));
  return [...new Set(['All units', 'Brigade HQ', ...companies, 'Warden HQ', 'Unassigned', 'Reserves', ...available])]
    .filter(group => available.has(group));
}

function elementOptions(paths, group) {
  return paths.filter(path => elementGroup(path) === group);
}

function elementOption(value, label, selected) {
  return '<option value="' + esc(value) + '"' + (value === selected ? ' selected' : '') + '>' + esc(label) + '</option>';
}

function elementChoiceLabel(path, mode) {
  const group = elementGroup(path);
  if (path === group) {
    if (group === 'All units') return 'All elements';
    if (group === 'Unassigned') return 'Unbilleted';
    if (group === 'Brigade HQ') return mode === 'scope' ? 'Entire brigade' : 'Brigade headquarters';
    if (group === 'Warden HQ') return 'Warden headquarters';
    if (companies.includes(group)) return 'Entire company';
    return group;
  }
  const rawParts = path.split(' / ');
  const parts = rawParts.slice(1).map((_, i) => displayElementLeaf(rawParts.slice(0, i + 2).join(' / ')));
  if (parts.length === 1 && path.endsWith(' Platoon')) {
    return parts[0] + (mode === 'actual' ? ' · Unspecified squad' : mode === 'callsign' ? '' : ' · Entire platoon');
  }
  return parts.join(' · ');
}

function elementPickerChoices(paths, group, value, mode) {
  return elementOptions(paths, group).map(path =>
    elementOption(path, elementChoiceLabel(path, mode), value)).join('');
}

function elementPicker(prefix, paths, selection, mode = 'filter', detailName = '', labels = {}) {
  const value = paths.includes(selection) ? selection : paths[0] || '';
  const group = elementGroup(value);
  const groups = elementGroups(paths);
  const groupLabel = labels.group || 'Company / HQ';
  const detailLabel = labels.detail || 'Element';
  const attr = ' data-element-picker="' + esc(prefix) + '"';
  return '<div class="element-picker">' +
    '<label><span class="small muted">' + esc(groupLabel) + '</span><select id="' + esc(prefix) + '-group"' +
    attr + ' data-picker-part="group" aria-label="' + esc(groupLabel) + '">' +
    groups.map(g => elementOption(g, g === 'Brigade HQ' && mode === 'scope' ? 'Brigade' : g === 'Unassigned' ? 'Unbilleted' : g, group)).join('') +
    '</select></label><label><span class="small muted">' + esc(detailLabel) + '</span><select id="' +
    esc(prefix) + '-element"' + attr + ' data-picker-part="detail"' +
    (detailName ? ' name="' + esc(detailName) + '"' : '') + ' aria-label="' + esc(detailLabel) + '">' +
    elementPickerChoices(paths, group, value, mode) + '</select></label></div>';
}

function elementFilterPaths() {
  return ['All units', 'Brigade HQ', ...catalog.companies.flatMap(c => [
    c.name, ...c.platoons.flatMap(p => {
      const unit = c.name + ' / ' + p + ' Platoon';
      return [unit, ...squadNames.map(s => elementLabel(unit, s))];
    }), c.name + ' / Company HQ', c.name + ' / Warden'
  ]), 'Warden HQ', 'Unassigned', 'Reserves'];
}

// Actual assignment paths represent a seat-holding element rather than a
// broad scope. Attendance additionally allows a platoon with no squad picked.
function assignmentPaths(allowedUnits = units, includeUnspecified = false) {
  return [...new Set(allowedUnits.flatMap(unit =>
    platoonOf(unit).endsWith(' Platoon') ?
      [...(includeUnspecified ? [unit] : []), ...squadNames.map(s => elementLabel(unit, s))] : [unit]))];
}

function assignmentParts(path) {
  const parts = String(path || '').split(' / ');
  return {unit: parts.slice(0, 2).join(' / '), squad: parts[2] || ''};
}

function unitMatchesFilter(path, unit, squad = '') {
  if (path === 'All units' || !path) return true;
  const full = elementLabel(unit, squad);
  return path === unit || path === full || full.startsWith(path + ' / ');
}

function personAssignmentPaths() {
  return assignmentPaths().filter(path => within(assignmentParts(path)));
}

function attendanceAssignmentPaths(event, id) {
  const paths = assignmentPaths(eventUnits(event), true);
  const oldPath = id && event.units[id] ? elementLabel(event.units[id], event.actualSquads[id] || '') : '';
  return oldPath && !paths.includes(oldPath) ? [...paths, oldPath] : paths;
}

const recordElementFilters = {training: 'All units', exam: 'All units'};

function recordElementPaths(kind) {
  if (kind === 'training') return elementFilterPaths();
  return elementFilterPaths().filter(path => path === 'All units' ||
    db.people.some(p => within(p) && rosterUnitMatches(path,p)));
}

// Centralized change routing: group changes replace the second list, and
// detail changes use the same validation as an initial selection.
function handleElementPickerChange(el) {
  const prefix = el.dataset.elementPicker;
  if (!prefix) return false;
  let paths, mode = 'filter', onPick;
  if (prefix === 'dashboard-scope') {
    paths = dashboardScopes(); mode = 'scope';
    onPick = value => { dashboardScope = value; render(); };
  } else if (prefix === 'unit-filter') {
    paths = elementFilterPaths();
    onPick = value => { unitFilter = value; render(); };
  } else if (prefix === 'role-scope') {
    paths = scopes; mode = 'scope';
    onPick = () => {}; // Form submission applies the selected jurisdiction.
  } else if (prefix === 'person-assignment') {
    paths = personAssignmentPaths(); mode = 'assignment';
    onPick = updateAssignment;
  } else if (prefix === 'callsign-editor' && hasRole('Administrator')) {
    paths = callsignPaths(); mode = 'callsign';
    onPick = updateCallsignInput;
  } else if (prefix === 'walk-in-element') {
    paths = attendanceAssignmentPaths(currentEvent()); mode = 'actual';
    onPick = () => {};
  } else if (prefix.startsWith('attendance-element-')) {
    if (!can(perms[1])) return true;
    const id = prefix.slice('attendance-element-'.length);
    const event = currentEvent();
    paths = attendanceAssignmentPaths(event, id); mode = 'actual';
    onPick = value => updateActualAssignment(event, id, value);
  } else if (prefix === 'training-filter' || prefix === 'exam-filter') {
    const kind = prefix.split('-')[0];
    paths = recordElementPaths(kind);
    onPick = value => {
      recordElementFilters[kind] = value;
      if (kind === 'training') renderTrainingPeople(); else renderExamPeople();
    };
  } else return false;

  const group = $('#' + prefix + '-group');
  const detail = $('#' + prefix + '-element');
  if (!group || !detail) return true;
  if (el.dataset.pickerPart === 'group') {
    const choices = elementOptions(paths, el.value);
    if (!choices.length) return true;
    const next = choices.includes(detail.value) ? detail.value : choices[0];
    detail.innerHTML = elementPickerChoices(paths, el.value, next, mode);
    detail.value = next;
    onPick(next);
  } else if (paths.includes(el.value) && elementGroup(el.value) === group.value) {
    onPick(el.value);
  }
  return true;
}

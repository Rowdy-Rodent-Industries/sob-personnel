'use strict';

// Callsigns are display aliases, not assignment identifiers. Raw element paths
// continue to drive permissions, billet capacity, attendance and score joins.
function elementCallsign(path) {
  return db.elementCallsigns?.[path] || '';
}

function displayElementLeaf(path) {
  const leaf = String(path || '').split(' / ').at(-1);
  const alias = elementCallsign(path);
  return alias && alias !== leaf ? alias + ' (' + leaf + ')' : leaf;
}

function displayElementPath(path) {
  const parts = String(path || '').split(' / ');
  return parts.map((part, i) => displayElementLeaf(parts.slice(0, i + 1).join(' / '))).join(' / ');
}

function displayElementLabel(unit, squad = '') {
  return displayElementPath(elementLabel(unit, squad));
}

function callsignPaths() {
  return catalog.companies.flatMap(c => c.platoons.flatMap(p => {
    const unit = c.name + ' / ' + p + ' Platoon';
    return [unit, ...squadNames.slice(1).map(s => elementLabel(unit, s))];
  }));
}

function setElementCallsign(path, input) {
  if (!hasRole('Administrator')) throw Error('Administrator access required.');
  if (!callsignPaths().includes(path)) throw Error('Choose a platoon or squad.');
  const name = String(input || '').trim();
  if (name.length > 50 || /[\r\n\t]/.test(name)) throw Error('Use a callsign of at most 50 characters.');
  // Prevent ambiguous aliases within the same platoon or company. Distinct
  // companies or platoons may reuse a callsign.
  const parent = path.split(' / ').slice(0, -1).join(' / ');
  const siblings = callsignPaths().filter(other => other !== path &&
    other.split(' / ').slice(0, -1).join(' / ') === parent);
  if (name && siblings.some(other => elementCallsign(other).toLowerCase() === name.toLowerCase() ||
    other.split(' / ').at(-1).toLowerCase() === name.toLowerCase())) throw Error('That name is already used in this element.');
  db.elementCallsigns ??= {};
  if (name) db.elementCallsigns[path] = name;
  else delete db.elementCallsigns[path];
}

function updateCallsignInput(path) {
  const input = $('#element-callsign');
  if (input) input.value = elementCallsign(path);
}

function callsignEditor(path = '') {
  if (!hasRole('Administrator')) return;
  const paths = callsignPaths();
  if (!paths.length) { toast('No platoons or squads configured.'); return; }
  const selectedPath = paths.includes(path) ? path : paths[0];
  modal('Edit platoon / squad callsigns',
    '<p class="muted small">Callsigns are displayed alongside the official element names. Clearing the field restores the official name. Billets, permissions and operation history do not change.</p>' +
    elementPicker('callsign-editor', paths, selectedPath, 'callsign', 'elementPath', {group:'Company', detail:'Platoon / squad'}) +
    '<label class="field">Callsign<input id="element-callsign" name="callsign" maxlength="50" value="' + esc(elementCallsign(selectedPath)) + '" placeholder="e.g. Corsair"></label>',
    f => {
      try {
        const previous = elementCallsign(f.elementPath);
        setElementCallsign(f.elementPath, f.callsign);
        save('Callsign · ' + f.elementPath + ' · ' + (previous || '(official name)') + ' → ' +
          (elementCallsign(f.elementPath) || '(official name)'));
      } catch (error) { toast(error.message); return false; }
    });
}

function renameCallsignPaths(rename) {
  db.elementCallsigns = Object.fromEntries(Object.entries(db.elementCallsigns || {}).map(([path, name]) => [rename(path), name]));
}

function pruneCallsignPaths() {
  const valid = new Set(callsignPaths());
  for (const path of Object.keys(db.elementCallsigns || {})) if (!valid.has(path)) delete db.elementCallsigns[path];
}

'use strict';

// Editable demo catalogs and organization. The file-backed defaults are kept
// separately so Reset demo can restore the supplied SOB structure.
function captureAdminCatalog() {
  return structuredClone({
    rankGroups: catalog.rankGroups, awardGroups: catalog.awardGroups,
    trainingGroups: catalog.trainingGroups, companies: catalog.companies
  });
}

function replaceItems(target, values) {
  target.splice(0, target.length, ...values);
}

function applyAdminCatalog(config) {
  for (const key of ['rankGroups', 'awardGroups', 'trainingGroups', 'companies']) {
    replaceItems(catalog[key], structuredClone(config[key]));
  }
  replaceItems(ranks, catalog.rankGroups.flatMap(g => g.values));
  replaceItems(awardNames, awardGroups.flatMap(g => g.values));
  replaceItems(trainings, catalog.trainingGroups.flatMap(g => g.values));
  replaceItems(companies, catalog.companies.map(c => c.name));
  for (const key of Object.keys(companyDays)) delete companyDays[key];
  for (const c of catalog.companies) companyDays[c.name] = c.operationDay;
  replaceItems(units, [
    'Brigade HQ',
    ...catalog.companies.flatMap(c => c.platoons.map(p => c.name + ' / ' + p + ' Platoon')),
    ...companies.map(c => c + ' / Warden'), 'Unassigned',
    ...companies.map(c => c + ' / Company HQ'), 'Warden HQ'
  ]);
  const slot = (count, billet) => ({count, billets: [billet]});
  const element = (name, slots) => ({name, slots, capacity: slots.reduce((n, s) => n + s.count, 0)});
  replaceItems(catalog.elements, [
    ...structuredClone(defaultHQElements),
    ...catalog.companies.flatMap(c => [
      element(c.name + ' / Company HQ', [slot(1, 'Company CO'), slot(1, 'Company XO')]),
      ...c.platoons.flatMap(p => {
        const path = c.name + ' / ' + p + ' Platoon';
        return [
          element(path, [slot(1, 'Platoon CO'), slot(1, 'Platoon XO')]),
          ...squadNames.slice(1).map(s => element(path + ' / ' + s, [
            slot(1, 'Squad Lead'), slot(1, '2IC'), slot(2, 'Trooper')
          ]))
        ];
      }),
      element(c.name + ' / Warden', [slot(1, 'Section Lead'), slot(1, '2IC'), slot(1, '3IC'), slot(7, 'Trooper')])
    ])
  ]);
  replaceItems(catalog.catalogs.billets, ['Unbilleted', ...new Set(catalog.elements.flatMap(e => e.slots.flatMap(s => s.billets)))]);
}

function adminScopeList() {
  return [units[0], ...companies, ...units.slice(1),
    ...units.filter(u => u.includes(' Platoon')).flatMap(u => squadNames.slice(1).map(s => elementLabel(u, s)))];
}

function refreshAdminScopes() {
  replaceItems(scopes, adminScopeList());
  if (!scopes.includes(scopeUnit)) scopeUnit = units[0];
  if (!elementFilterPaths().includes(unitFilter)) unitFilter = 'All units';
  sessionStorage.setItem('sob-scope', scopeUnit);
}

function adminOnly() {
  if (!hasRole('Administrator')) throw Error('Administrator access required.');
}

function persistAdminCatalog() {
  db.adminCatalog = captureAdminCatalog();
  applyAdminCatalog(db.adminCatalog);
  refreshAdminScopes();
  pruneCallsignPaths();
}

const adminCatalogKinds = {
  ranks: {key: 'rankGroups', label: 'Ranks', field: 'rank'},
  awards: {key: 'awardGroups', label: 'Awards', field: 'awards'},
  training: {key: 'trainingGroups', label: 'Training qualifications', field: 'quals'}
};

function adminCatalogChange(kind, groupName, oldName, newName, remove = false) {
  adminOnly();
  const spec = adminCatalogKinds[kind];
  if (!spec) throw Error('Unknown catalog.');
  const groups = catalog[spec.key], group = groups.find(g => g.name === groupName);
  if (!group) throw Error('Choose a valid category.');
  const name = String(newName || '').trim();
  const all = groups.flatMap(g => g.values);
  if (oldName && !group.values.includes(oldName)) throw Error('Catalog item not found.');
  const protectedNames = kind === 'ranks' ? ['Recruit', 'Trooper'] :
    kind === 'training' ? [...Object.values(wardenRequirements()).flat(),'VCT',...tracks.map(t=>t.name)] : [];
  if (oldName && protectedNames.includes(oldName) && (remove || oldName !== name)) throw Error('This core item is required by the demo workflow.');
  const inUse = oldName && db.people.some(p => Array.isArray(p[spec.field]) ? p[spec.field].includes(oldName) : p[spec.field] === oldName);
  const history = kind === 'awards' ? db.awardLog : kind === 'training' ? db.trainingLog : [];
  if (remove) {
    if (!oldName || inUse || history.some(l => l.type === oldName)) throw Error('This item is in use or has history. Rename it instead of deleting it.');
    group.values.splice(group.values.indexOf(oldName), 1);
  } else {
    if (kind === 'awards' && catalog.serviceStarLevels.some(level => level.name.toLowerCase() === name.toLowerCase())) throw Error('Service Stars are automatic and cannot be added as manual awards.');
    if (!name || name.length > 80 || all.some(v => v.toLowerCase() === name.toLowerCase() && v !== oldName)) throw Error('Use a unique, nonempty name (80 characters maximum).');
    if (!oldName) group.values.push(name);
    else {
      group.values[group.values.indexOf(oldName)] = name;
      if (kind==='training' && db.recruitmentContent?.requirements) {
        for (const spec of Object.keys(db.recruitmentContent.requirements)) {
          db.recruitmentContent.requirements[spec]=db.recruitmentContent.requirements[spec].map(t=>t===oldName?name:t);
        }
      }
      // Update current records, preserving the original label in historical logs.
      for (const p of db.people) {
        if (Array.isArray(p[spec.field])) p[spec.field] = p[spec.field].map(v => v === oldName ? name : v);
        else if (p[spec.field] === oldName) p[spec.field] = name;
      }
    }
  }
  persistAdminCatalog();
}

let activeAdminCatalog = '';

function adminCatalogItemOptions(kind, category) {
  const groups = catalog[adminCatalogKinds[kind]?.key] || [];
  const group = groups.find(g => g.name === category);
  return '<option value="">Add new item</option>' + option(group?.values || [], '');
}

function updateAdminCatalogGroup() {
  const group = $('#admin-catalog-group'), item = $('#admin-catalog-item');
  if (group && item) item.innerHTML = adminCatalogItemOptions(activeAdminCatalog, group.value);
}

function adminCatalogModal(kind) {
  adminOnly();
  const spec = adminCatalogKinds[kind];
  if (!spec) return;
  activeAdminCatalog = kind;
  const categories = catalog[spec.key];
  modal('Manage ' + spec.label.toLowerCase(),
    '<p class="muted small">Add, rename or remove an unused item. Current personnel records follow renames; history keeps the original label.</p>' +
    '<label class="field">Category<select name="category" id="admin-catalog-group">' +
    option(categories.map(g => g.name), categories[0]?.name) + '</select></label>' +
    '<label class="field">Catalog item<select name="oldName" id="admin-catalog-item">' +
    adminCatalogItemOptions(kind, categories[0]?.name) + '</select></label>' +
    '<label class="field">New name<input name="newName" maxlength="80"></label>' +
    '<label class="checkrow"><input type="checkbox" name="remove">Remove selected unused item instead</label>',
    f => {
      try {
        adminCatalogChange(kind, f.category, String(f.oldName || '').trim(), f.newName, !!f.remove);
        save(spec.label + ' catalog · ' + (f.remove ? 'Removed ' + f.oldName :
          f.oldName ? 'Renamed ' + f.oldName + ' to ' + f.newName : 'Added ' + f.newName));
      } catch (error) { toast(error.message); return false; }
    });
}

function adminOrganizationName(raw, suffix) {
  const base = String(raw || '').trim().replace(new RegExp(' ' + suffix + '$', 'i'), '');
  if (!/^[\p{L}\p{N}][\p{L}\p{N} '-]{0,39}$/u.test(base) ||
      /^(Brigade HQ|Warden|Warden HQ|Unassigned|Company HQ|Platoon HQ)$/i.test(base)) {
    throw Error('Enter a distinct company or platoon name (letters, numbers, spaces or hyphens).');
  }
  return suffix === 'Company' ? base + ' Company' : base;
}

// Renaming a unit changes its label, not its membership. The original
// attendance values, roster IDs and scores remain unchanged.
function renameOrganizationPath(oldPath, newPath) {
  const rename = v => typeof v === 'string' && (v === oldPath || v.startsWith(oldPath + ' / ')) ?
    newPath + v.slice(oldPath.length) : v;
  renameCallsignPaths(rename);
  for (const p of db.people) p.unit = rename(p.unit);
  for (const e of db.events) {
    if (e.scheduledCompany) e.scheduledCompany = rename(e.scheduledCompany);
    for (const key of ['originalUnits', 'units']) {
      for (const id of Object.keys(e[key] || {})) e[key][id] = rename(e[key][id]);
    }
  }
  for (const score of db.operationScores || []) score.unit = rename(score.unit);
  for (const event of db.calendar || []) {
    if (event.company === oldPath) {
      event.company = newPath;
      if (event.title === oldPath + ' Operation') event.title = newPath + ' Operation';
    }
  }
  scopeUnit = rename(scopeUnit);
  unitFilter = rename(unitFilter);
}

function organizationPathInUse(path) {
  const matches = value => typeof value === 'string' && (value === path || value.startsWith(path + ' / '));
  return db.people.some(p => matches(p.unit)) ||
    db.events.some(e => matches(e.scheduledCompany) || ['originalUnits', 'units'].some(k => Object.values(e[k] || {}).some(matches))) ||
    (db.operationScores || []).some(r => matches(r.unit)) ||
    (db.calendar || []).some(e => matches(e.company));
}

function adminOrganizationChange(action, company, platoon, name, day) {
  adminOnly();
  if (action === 'Add company') {
    const next = adminOrganizationName(name, 'Company');
    if (companies.some(c => c.toLowerCase() === next.toLowerCase()) || !weekdays.includes(day) || Object.values(companyDays).includes(day)) throw Error('Use a unique company name and an unused operation day.');
    catalog.companies.push({name: next, operationDay: day, platoons: ['1st']});
  } else {
    const c = catalog.companies.find(c => c.name === company);
    if (!c) throw Error('Choose a company.');
    if (action === 'Remove empty company') {
      if (catalog.companies.length <= 1 || organizationPathInUse(company)) throw Error('Company has personnel or historical records, or is the last company.');
      catalog.companies.splice(catalog.companies.indexOf(c), 1);
    } else if (action === 'Remove empty platoon') {
      if (!c.platoons.includes(platoon) || c.platoons.length <= 1 ||
          organizationPathInUse(company + ' / ' + platoon + ' Platoon')) throw Error('Platoon has personnel or historical records, or is the last platoon in the company.');
      c.platoons.splice(c.platoons.indexOf(platoon), 1);
    } else if (action === 'Rename company') {
      const next = adminOrganizationName(name, 'Company');
      if (companies.some(v => v !== company && v.toLowerCase() === next.toLowerCase())) throw Error('Company name already exists.');
      renameOrganizationPath(company, next);
      c.name = next;
    } else if (action === 'Add platoon' || action === 'Rename platoon') {
      const next = adminOrganizationName(name, 'Platoon');
      const old = action === 'Rename platoon' ? platoon : '';
      if (old && !c.platoons.includes(old)) throw Error('Choose an existing platoon from this company.');
      if (c.platoons.some(p => p !== old && p.toLowerCase() === next.toLowerCase())) throw Error('Platoon name already exists in this company.');
      if (old) {
        renameOrganizationPath(company + ' / ' + old + ' Platoon', company + ' / ' + next + ' Platoon');
        c.platoons[c.platoons.indexOf(old)] = next;
      } else c.platoons.push(next);
    } else throw Error('Choose a valid organization action.');
  }
  persistAdminCatalog();
}

function updateAdminOrganizationCompany() {
  const company = $('#admin-org-company'), platoon = $('#admin-org-platoon');
  if (company && platoon) platoon.innerHTML = (catalog.companies.find(c => c.name === company.value)?.platoons || [])
    .map(p => elementOption(p, displayElementLeaf(company.value + ' / ' + p + ' Platoon'), '')).join('');
}

function adminOrganizationModal() {
  adminOnly();
  modal('Manage organization',
    sel('Action', 'action', ['Add platoon', 'Rename platoon', 'Remove empty platoon', 'Add company', 'Rename company', 'Remove empty company']) +
    '<label class="field">Existing company (for platoon changes or rename)<select name="company" id="admin-org-company">' +
    option(companies, companies[0]) + '</select></label>' +
    '<label class="field">Existing platoon (rename or remove)<select name="platoon" id="admin-org-platoon">' +
    (catalog.companies[0]?.platoons || []).map(p => elementOption(p, displayElementLeaf(companies[0] + ' / ' + p + ' Platoon'), '')).join('') + '</select></label>' + '<label class="field">New name (add or rename)<input name="name"></label>' +
    sel('Operation day (new company only)', 'day', weekdays.filter(d => !Object.values(companyDays).includes(d))) +
    '<p class="muted small">Existing company operation days and billet templates are retained. Only empty elements with no historical records can be removed. A new company starts with a single platoon, company HQ and Warden section.</p>',
    f => {
      try {
        adminOrganizationChange(f.action, f.company, String(f.platoon || '').trim(), f.name, f.day);
        save('Organization · ' + f.action + ' · ' + [f.company, f.platoon, f.name].filter(Boolean).join(' / '));
      } catch (error) { toast(error.message); return false; }
    });
}

function adminRoleMappingsModal() {
  adminOnly();
  const mappings = db.discordRoleMappings || {};
  modal('Discord role mappings',
    '<p class="muted small">Enter Discord role IDs for future role synchronization. No bot token or credential is requested. These mappings are saved locally and do not grant access.</p>' +
    roles.map((r, i) => '<label class="field">' + esc(r) + ' Discord role ID<input name="map' + i +
      '" inputmode="numeric" pattern="[0-9]{17,20}" value="' + esc(mappings[r] || '') + '"></label>').join(''),
    f => {
      adminOnly();
      const result = {}, seen = new Set();
      for (let i = 0; i < roles.length; i++) {
        const id = String(f['map' + i] || '').trim();
        if (!id) continue;
        if (!/^\d{17,20}$/.test(id) || seen.has(id)) { toast('Enter unique valid Discord role IDs.'); return false; }
        seen.add(id);
        result[roles[i]] = id;
      }
      db.discordRoleMappings = result;
      save('Updated Discord role mappings (local only)');
    });
}

function adminIntegrationPanel() {
  const configured = Object.keys(db.discordRoleMappings || {}).length;
  return panel('Integration status', [
    ['Central database', 'Local demo storage only'],
    ['Discord authentication', configured + ' role mappings configured locally'],
    ['Raid-Helper', 'Manual/demo imports only'],
    ['Knowledgebase calendar', 'Public JSON export only'],
    ['Arma statistics', 'Demo scoring only']
  ].map(([title, description]) => '<div class="integration-row"><div><strong>' + esc(title) +
    '</strong><p class="muted small">' + esc(description) + '</p></div>' + status('Not connected') + '</div>').join('') +
    '<div class="actions">' + btn('Configure Discord roles', 'admin-role-mappings') +
    btn('Manage calendar', 'go:calendar-admin') + '</div>');
}

function adminCatalogPanel() {
  return panel('Catalogs and organization',
    '<div class="admin-catalog-list">' + Object.entries(adminCatalogKinds).map(([kind, spec]) =>
      '<div class="integration-row"><div><strong>' + esc(spec.label) + '</strong><p class="muted small">' +
      catalog[spec.key].flatMap(g => g.values).length + ' items</p></div>' + btn('Manage', 'admin-catalog:' + kind) + '</div>'
    ).join('') + '<div class="integration-row"><div><strong>Organization</strong><p class="muted small">' +
    companies.length + ' companies · ' + catalog.companies.reduce((n, c) => n + c.platoons.length, 0) +
    ' platoons</p></div>' + btn('Manage', 'admin-organization') + btn('Edit callsigns', 'edit-callsigns') + '</div></div>' +
    '<details><summary>View current organization</summary>' +
    catalog.companies.map(c => '<p class="small">' + esc(c.name + ' · ' + c.operationDay + ' · ' + c.platoons.map(p => displayElementLeaf(c.name + ' / ' + p + ' Platoon')).join(', ')) + '</p>').join('') +
    '</details><details><summary>View catalog items</summary>' + Object.values(adminCatalogKinds).map(spec =>
      '<h3>' + esc(spec.label) + '</h3>' + catalog[spec.key].map(g =>
        '<p class="small"><strong>' + esc(g.name) + ':</strong> ' + esc(g.values.join(', ')) + '</p>'
      ).join('')).join('') + '</details>');
}

let adminAuditSearch = '';

function adminAuditRows() {
  const q = adminAuditSearch.trim().toLowerCase();
  const rows = db.log.filter(l => !q || [l.text, l.date, l.actor].join(' ').toLowerCase().includes(q));
  return wideRecordTable(['Action', 'Actor', 'Date'], rows.map(l => [esc(l.text), esc(l.actor || 'Previous demo'), esc(l.date)]));
}

function adminAuditPanel() {
  return panel('Audit history', '<div class="toolbar"><input type="search" class="search" id="admin-audit-search" placeholder="Search actions, actor or date" value="' +
    esc(adminAuditSearch) + '" aria-label="Search audit history"></div><div id="admin-audit-results">' +
    adminAuditRows() + '</div>');
}

function adminCsvCell(value) {
  let text = String(value ?? '');
  // Prevent spreadsheet formula interpretation when exporting user-entered data.
  if (/^[\s]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

function personnelCsv() {
  adminOnly();
  const rows = [['Personnel ID','Callsign','Rank','Unit','Squad','Assignment display','Billet','Status','Joined','S-Shops','Qualifications','Awards','Passed FTXs','Passed exams'],
    ...db.people.map(p => [p.id, p.name, p.rank, p.unit, p.squad, displayElementLabel(p.unit,p.squad), p.billet, p.status, p.joined,
      memberships(p).join('; '), p.quals.join('; '), p.awards.join('; '), p.ftx.join('; '), p.exams.join('; ')])];
  return rows.map(row => row.map(adminCsvCell).join(',')).join('\r\n');
}

function adminExportPersonnel() {
  adminOnly();
  const url = URL.createObjectURL(new Blob([personnelCsv()], {type: 'text/csv;charset=utf-8'}));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'sob-personnel.csv';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

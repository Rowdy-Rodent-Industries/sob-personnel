'use strict';

// Role previews and administrator tools.
// Shared state and helpers are declared in app.js.

function changeRoles(r) {
  role = r;
  sessionStorage.setItem('sob-demo-role', role);
  go(role === 'Applicant' ? 'apply' : 'home')
}

function admin() {
  return head('Administration', 'Manage catalogs, organization, integrations and access.', btn('Recruitment settings','recruit-config') + btn('Export personnel CSV', 'admin-export') + btn('Reset demo data', 'reset', 'danger', can(perms[6]))) +
  '<div class="notice">Prototype permissions are interface demonstrations only. Real access control must be enforced by the future backend.</div><div class="grid dashgrid">' + adminCatalogPanel() + adminIntegrationPanel() + '</div><div class="grid dashgrid">' + panel('Role permission editor', '<label class="field">Access role<select id="admin-role">' + option(roles, adminRole) + '</select></label>' + perms.map(p => '<label class="checkrow"><input type="checkbox" data-perm="' + esc(p) + '" ' + (db.roles[adminRole]?.includes(p) ? 'checked' : '') +
  ' ' + (!can(perms[6]) || adminRole === 'Administrator' ? 'disabled' : '') +
  '>' + esc(p) +
  '</label>').join('') +
  '<div class="actions">' + btn('Save permissions', 'save-perms', 'primary', can(perms[6]) && adminRole !== 'Administrator') +
  '</div>') + panel('Access preview', '<label class="field">Simulate role<select id="role-sim">' + option(roles, role) +
  '</select></label><p class="muted small">Change roles to test which editing actions are available. No Discord account is accessed.</p><div class="actions">' + btn('Login mockup', 'logout') +
  '</div>') +
  '</div>' + panel('Discord identity mapping', '<p class="muted">Administrator-only interface. Fictional Discord IDs match sign-ups to personnel.</p>' +
  table(['Personnel', 'Discord user ID', ''], db.people.map(p => [link(p), esc(p.discordId || 'Not linked'), (isArchived(p) ? btn('Restore', 'restore-person:' + p.id) : btn('Edit', 'edit:' + p.id))]))) +
  '<div style="margin-top:18px">' + adminAuditPanel() +
  '</div>'
}

function rolePreview() {
  modal('Preview role permissions', '<p class="muted">Select one or more management roles. Community access is always included for members. These roles are simulated.</p>' +
  roles.slice(1).map(r => '<label class="checkrow"><input type="checkbox" name="' + r + '" ' + (roleList().includes(r) ? 'checked' : '') + '>' + r +
  '</label>').join('') + sel('Demo account', 'viewAs', db.people.map(p => p.id + ' · ' + p.name), viewerId() + ' · ' + (viewer()?.name || '')) +
  elementPicker('role-scope', scopes, scopeUnit, 'scope', 'scope', {group:'Leadership company / HQ', detail:'Leadership jurisdiction'}), f => {
    if (f.viewAs) setDemoViewer(f.viewAs.split(' · ')[0]);
    if (scopes.includes(f.scope)) scopeUnit = f.scope;
    attendanceScope = 'mine';
    sessionStorage.setItem('sob-scope', scopeUnit);
    changeRoles(roles.slice(1).filter(r => f[r]).join(' + ') || 'Member')
  }, 'Apply preview')
}

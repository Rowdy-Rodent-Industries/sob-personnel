'use strict';

// S-Shop memberships and team management.
// Shared state and helpers are declared in app.js.

function shopPage() {
  return head('S-Shops', 'Department directory and team assignments.') + '<div class="grid cards shop-grid">' + shops.map((shop, i) => {
    let teams = db.shopTeams[shop] || [], staff = activePeople().filter(p => memberships(p).includes(shop));
    let teamBlock = (t, label) => '<section class="shop-team"><div class="row between"><h3>' + esc(label) + '</h3>' + (t && teamAllowed() ? btn('Edit team', 'rename-team:' + shop + '|' + t) : '') +
    '</div>' + staff.filter(p => (teams.includes(shopTeamOf(p, shop)) ? shopTeamOf(p, shop) : '') === t).map(p => '<div class="logrow">' + link(p) + '<small>' + esc(p.rank) + '</small></div>').join('') + (!staff.some(p => (teams.includes(shopTeamOf(p, shop)) ? shopTeamOf(p, shop) : '') === t) ? '<p class="muted small">No assigned staff.</p>' : '') +
    '</section>';
    return panel(shop, '<p>' + catalog.shops[i][2] + '</p>' + teams.map(t => teamBlock(t, t)).join('') + teamBlock('', 'Department staff / unassigned team') + (teamAllowed() ? '<div class="actions">' + btn('Add team', 'new-team:' + shop) + btn('Assign staff', 'shop:' + shop) + '</div>' : ''))
  }).join('') +
  '</div>'
}

function teamModal(shop, old = '') {
  if (!teamAllowed() || !shops.includes(shop)) return;
  let teams = db.shopTeams[shop];
  modal(old ? 'Edit team' : 'Create team', fld('Team name', 'name', old), f => {
    let name = f.name.trim();
    if (!name || name.includes('|') || teams.some(t => t !== old && t.toLowerCase() === name.toLowerCase())) {
      toast('Choose a unique team name.');
      return false
    }
    if (old) {
      teams[teams.indexOf(old)] = name;
      db.people.filter(p => memberships(p).includes(shop) && shopTeamOf(p, shop) === old).forEach(p => p.shopAssignments[shop] = name)
    } else teams.push(name);
    save((old ? 'Renamed' : 'Created') + ' ' + shop + ' team ' + name)
  })
}

function shopAssign(shop) {
  if (!teamAllowed() || !shops.includes(shop)) return;
  modal('Assign staff · ' + shop, personSel() + sel('Team', 'team', ['Department staff / unassigned team', ...db.shopTeams[shop]]), f => {
    let p = personFrom(f);
    if (!p || isArchived(p)) return false;
    p.shops = [...new Set([...memberships(p), shop])];
    p.shopAssignments ??= {};
    p.shopAssignments[shop] = f.team === 'Department staff / unassigned team' ? '' : f.team;
    save(p.id + ' assigned to ' + shop + (f.team ? ' / ' + f.team : ''))
  })
}

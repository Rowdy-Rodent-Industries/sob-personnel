'use strict';

// Applications and recruitment review.
// Shared state and helpers are declared in app.js.

function recruitment() {
  return head('Recruitment', 'Review and manage applicant onboarding.') + '<div class="grid kpis">' + kpi('Pending review', db.applications.filter(a => a.state === 'Pending').length, 'Applications') + kpi('Under review', db.applications.filter(a => a.state === 'Review').length, 'Applications') + kpi('Accepted', db.applications.filter(a => a.state === 'Accepted').length, 'Archived applications') + kpi('Denied', db.applications.filter(a => a.state === 'Denied').length, 'Archived applications') +
  '</div>' + panel('Applications', table(['Applicant', ...(hasRole('Administrator') ? ['Discord ID'] : []), 'Submitted', 'Status', ''], db.applications.map((a, i) => [
    esc(a.name),
    ...(hasRole('Administrator') ? [esc(a.discordId)] : []),
    esc(a.date),
    status(a.state),
    btn('Review', 'review-application:' + i)
  ])))
}

function apply() {
  let a = db.applications.find(a => a.discordId === '100000000000099999');
  return head('Apply to SOB', 'Demo applicant onboarding. A real Discord account is not accessed.') + (a ?
    panel('Application status', '<h3>' + esc(a.name) + '</h3><p>' + status(a.state) + '</p><p class="muted">' + esc(a.state === 'Accepted' ? 'Accepted. Member access is now available in the demo.' : 'Your application is on file. You do not need to resubmit.') +
  '</p>' + (a.state === 'Accepted' ? btn('Enter member portal', 'enter-member', 'primary') : '')) :
    panel('Membership application', '<form id="application-form"><label class="field">Callsign<input required name="name" maxlength="40"></label><label class="field">Why do you want to join?<textarea required name="reason" rows="5"></textarea></label><button class="btn primary" type="submit">Submit application</button></form>'))
}

function reviewApplication(i) {
  let a = db.applications[i];
  if (!a || !hasRole('Recruiter')) return;
  modal('Review ' + a.name, '<p>' + esc(a.reason) + '</p>' + sel('Status', 'state', ['Pending', 'Review', 'Accepted', 'Denied'], a.state) +
  '<label class="field">Internal notes<textarea name="notes" rows="4">' + esc(a.notes || '') +
  '</textarea></label>', f => {
    Object.assign(a, f);
    if (a.state === 'Accepted' && !db.people.some(p => p.discordId === a.discordId)) {
      let p = {
        id: String(Math.max(1000, ...db.people.map(x => Number(String(x.id).split('-').at(-1)) || 0)) + 1),
        name: a.name,
        discordId: a.discordId,
        rank: 'Recruit',
        unit: 'Unassigned',
        squad: '',
        billet: 'Unbilleted',
        ftx: [],
        specialization: 'Trooper',
        status: 'Active',
        joined: new Date().toISOString().slice(0, 10),
        shops: [],
        shopAssignments: {},
        role: 'Member',
        quals: [],
        awards: [],
        exams: []
      };
      db.people.push(p)
    }
    save('Application ' + a.name + ' · ' + a.state)
  })
}

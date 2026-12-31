'use strict';

// Local notification inbox. Personal messages have an explicit recipient;
// reminders are derived from currently visible events and role jurisdiction.
function notifyMember(person, title, message, tab = 'Overview') {
  if (!person?.id) return;
  db.notifications ??= [];
  db.notifications.unshift({
    id: 'notification-' + crypto.randomUUID(), recipient: person.id,
    title, message, tab, createdAt: new Date().toISOString(), kind: 'personal'
  });
}

function notificationItems() {
  if (!logged || role === 'Applicant') return [];
  const id = viewerId(), today = calendarToday();
  const read = new Set(db.notificationReads?.[id] || []);
  const personal = (db.notifications || []).filter(n => n.recipient === id);
  const upcoming = calendarVisibleEvents().filter(e => e.status === 'Scheduled' &&
    e.endDate >= today && e.startDate <= calendarAddDays(today, 7)).map(e => ({
    id: 'calendar-' + e.id + '-' + e.startDate, kind: 'calendar', target: e.id,
    title: 'Upcoming: ' + e.title, message: calendarTimeLabel(e), createdAt: e.startDate
  }));
  const pending = hasRole('Leadership') ? db.events.filter(e => e.date <= today && !calendarOperationCancelled(e)).flatMap(e => {
    const ids = Object.keys(e.attendance).filter(pid => attendanceWithin(e, pid) &&
      (!e.submitted?.[pid] || e.attendance[pid] === 'Pending'));
    return ids.length ? [{
      id: 'attendance-' + e.scoreId + '-' + scopeUnit, kind: 'attendance', target: e.calendarId,
      title: 'Attendance awaiting submission', message: e.date + ' · ' + ids.length + ' records in your jurisdiction',
      createdAt: e.date
    }] : [];
  }) : [];
  const applications = recruitmentAccess() ? db.applications.flatMap((a, i) => manageApplication(a) && a.state === 'Pending' && (a.submitted || !a.step) ? [{
    id: a.notificationId || 'application-index-' + i, kind: 'application',
    title: 'Application awaiting review', message: (a.name || 'Applicant') + ' · ' + a.state, createdAt: a.date
  }] : []) : [];
  return [...personal, ...upcoming, ...pending, ...applications]
    .map(n => ({...n, read: read.has(n.id)}))
    .sort((a,b) => Number(a.read) - Number(b.read) || b.createdAt.localeCompare(a.createdAt));
}

function notificationBell() {
  if (!logged || role === 'Applicant') return '';
  const count = notificationItems().filter(n => !n.read).length;
  return '<button type="button" class="btn notification-bell" aria-label="Notifications, ' + count +
    ' unread" data-act="notifications-open"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">' +
    '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
    (count ? '<span class="notification-badge">' + (count > 99 ? '99+' : count) + '</span>' : '') + '</button>';
}

function notificationsOpen() {
  if (!logged || role === 'Applicant') return;
  const items = notificationItems();
  const d = $('#dialog');
  d.innerHTML = '<div class="row between"><h2>Notifications</h2>' + btn('Close', 'close-modal') +
    '</div><div class="toolbar"><span class="small muted">' + items.filter(n => !n.read).length + ' unread</span>' +
    btn('Mark all read', 'notifications-read-all', '', items.some(n => !n.read)) + '</div>' +
    '<div class="notification-list">' + (items.length ? items.map(n =>
      '<button class="notification-item ' + (n.read ? 'is-read' : '') + '" type="button" data-act="notification-open:' +
      esc(n.id) + '"><span class="notification-dot" aria-hidden="true"></span><span><strong>' +
      esc(n.title) + '</strong><small>' + esc(n.message) + '</small></span></button>'
    ).join('') : '<p class="muted">No notifications yet.</p>') + '</div>';
  if (!d.open) d.showModal();
}

function notificationsMark(ids) {
  if (!logged || role === 'Applicant') return;
  const readable = new Set(notificationItems().map(n => n.id));
  db.notificationReads ??= {};
  const id = viewerId();
  db.notificationReads[id] = [...new Set([...(db.notificationReads[id] || []), ...ids.filter(n => readable.has(n))])];
  save(); // Read receipts are local preferences, not administrative audit events.
}

function notificationsReadAll() {
  notificationsMark(notificationItems().map(n => n.id));
  notificationsOpen();
}

function notificationOpen(id) {
  const n = notificationItems().find(n => n.id === id);
  if (!n) return;
  notificationsMark([id]);
  $('#dialog').close();
  if (n.kind === 'personal') {
    go('profile');
    profileTab = n.tab || 'Overview';
    render();
  } else if (n.kind === 'calendar') calendarDetail(n.target);
  else if (n.kind === 'attendance' && access('attendance')) calendarAttendance(n.target);
  else if (n.kind === 'application' && access('recruitment')) go('recruitment');
}

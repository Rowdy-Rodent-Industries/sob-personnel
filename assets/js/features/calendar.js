'use strict';

// Shared calendar adapter (local prototype). Calendar entries and attendance
// records are linked by stable IDs; the backend will replace this storage layer.
const calendarTypes = ['Operation', 'Training', 'FTX', 'Exam', 'Meeting', 'Community event', 'Stand-down'];
const calendarVisibility = ['Community', 'Leadership', 'S-Shop', 'Administrators'];
const calendarZone = 'America/New_York';

function calendarToday() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: calendarZone, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const value = type => parts.find(p => p.type === type).value;
  return value('year') + '-' + value('month') + '-' + value('day');
}

function calendarAddDays(date, days) {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function calendarDateValid(date) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date || '') &&
    Number.isFinite(Date.parse(date + 'T12:00:00Z')) &&
    calendarAddDays(date, 0) === date;
}

function calendarOperationTitle(date) {
  return (dayCompany(weekday(date)) || 'Brigade') + ' Operation';
}

function calendarNewId() {
  return 'cal-' + crypto.randomUUID();
}

// Migrate the existing operation records without changing saved attendance.
function initializeCalendar() {
  const first = !Array.isArray(db.calendar);
  if (first) db.calendar = [];
  for (const operation of db.events) linkOperationCalendar(operation);
  if (first) {
    const today = calendarToday();
    db.calendar.push({
      id: calendarNewId(), title: 'Training session (demo)', type: 'Training',
      startDate: calendarAddDays(today, 2), endDate: calendarAddDays(today, 2),
      allDay: true, startTime: '', endTime: '', visibility: 'Community',
      company: '', shop: '', description: 'Illustrative calendar entry.',
      source: 'Demo', status: 'Scheduled'
    }, {
      id: calendarNewId(), title: 'Leadership meeting (demo)', type: 'Meeting',
      startDate: calendarAddDays(today, 3), endDate: calendarAddDays(today, 3),
      allDay: true, startTime: '', endTime: '', visibility: 'Leadership',
      company: '', shop: '', description: 'Illustrative restricted event.',
      source: 'Demo', status: 'Scheduled'
    });
  }
}

function linkOperationCalendar(operation) {
  operation.scoreId ??= 'op-' + crypto.randomUUID();
  let event = db.calendar.find(e => e.id === operation.calendarId ||
    (e.type === 'Operation' && e.startDate === operation.date));
  if (!event) {
    event = {
      id: calendarNewId(), title: (operation.scheduledCompany || 'Brigade') + ' Operation', type: 'Operation',
      startDate: operation.date, endDate: operation.date, allDay: true,
      startTime: '', endTime: '', visibility: 'Community', company: operation.scheduledCompany ?? dayCompany(weekday(operation.date)) ?? '',
      shop: '', description: '', source: 'Attendance', status: 'Scheduled'
    };
    db.calendar.push(event);
  }
  operation.calendarId = event.id;
  event.operationId = operation.scoreId;
  return event;
}

function calendarOperationCancelled(operation) {
  return db.calendar.find(e => e.id === operation.calendarId)?.status === 'Cancelled';
}

function latestCalendarOperation() {
  return db.events.filter(e => e.date <= calendarToday() && !calendarOperationCancelled(e))
    .sort((a, b) => b.date.localeCompare(a.date))[0] || db.events[0];
}

function calendarReadable(event) {
  if (!logged || role === 'Applicant') return false;
  if (hasRole('Administrator')) return true;
  if (event.visibility === 'Community') return true;
  if (event.visibility === 'Leadership') return hasRole('Leadership');
  if (event.visibility === 'S-Shop') return !!event.shop && memberships(viewer() || {}).includes(event.shop);
  return false;
}

function calendarVisibleEvents() {
  return db.calendar.filter(calendarReadable).sort((a, b) =>
    (a.startDate + a.startTime).localeCompare(b.startDate + b.startTime) || a.title.localeCompare(b.title));
}

function calendarDateLabel(date) {
  return new Intl.DateTimeFormat('en-US', {month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC'})
    .format(new Date(date + 'T12:00:00Z'));
}

function calendarTimeLabel(event) {
  const date = calendarDateLabel(event.startDate) +
    (event.endDate !== event.startDate ? ' – ' + calendarDateLabel(event.endDate) : '');
  return date + (event.allDay ? ' · All day' : ' · ' + event.startTime + '–' + event.endTime + ' ET');
}

function calendarEventCard(event) {
  return '<button type="button" class="calendar-event-card" data-act="calendar-detail:' + esc(event.id) + '">' +
    '<span class="calendar-type">' + esc(event.type) + '</span><strong>' + esc(event.title) + '</strong>' +
    '<small>' + esc(calendarTimeLabel(event)) + '</small>' +
    (event.company ? '<small>' + esc(event.company) + '</small>' : '') +
    (event.status === 'Cancelled' ? status('Cancelled') : '') + '</button>';
}

// Persistent, permission-filtered rail rendered by the shared page shell.
function calendarSidebar() {
  const upcoming = calendarVisibleEvents().filter(e => e.endDate >= calendarToday() && e.status === 'Scheduled').slice(0, 4);
  return '<aside class="panel calendar-sidebar" aria-labelledby="upcoming-events-heading">' +
    '<div class="panelheader"><h2 id="upcoming-events-heading">Upcoming events</h2></div>' +
    '<div class="calendar-sidebar-events">' +
    (upcoming.length ? upcoming.map(calendarEventCard).join('') : '<p class="muted small">No upcoming events.</p>') +
    '</div><div class="calendar-sidebar-actions">' + btn('View calendar', 'calendar-open') +
    (hasRole('Administrator') ? btn('Manage events', 'go:calendar-admin', 'primary') : '') +
    '</div></aside>';
}

function calendarMonth() {
  return calendarToday().slice(0, 7);
}

let calendarViewMonth = '';

function calendarMonthBody(month) {
  const start = month + '-01';
  const firstDay = new Date(start + 'T12:00:00Z').getUTCDay();
  const gridStart = calendarAddDays(start, -firstDay);
  const events = calendarVisibleEvents().filter(e => e.status === 'Scheduled');
  const monthLabel = new Intl.DateTimeFormat('en-US', {month: 'long', year: 'numeric', timeZone: 'UTC'})
    .format(new Date(start + 'T12:00:00Z'));
  const end = calendarAddDays(gridStart, 41);
  const monthEvents = events.filter(e => e.startDate <= end && e.endDate >= gridStart && (e.startDate.slice(0, 7) <= month && e.endDate.slice(0, 7) >= month));
  return '<div class="row between calendar-month-toolbar">' + btn('‹ Previous', 'calendar-prev') +
    '<h3>' + esc(monthLabel) + '</h3>' + btn('Next ›', 'calendar-next') +
    '</div><div class="calendar-week">' + weekdays.map(day => '<span>' + day.slice(0, 3) + '</span>').join('') +
    '</div><div class="calendar-grid">' + Array.from({length: 42}, (_, i) => {
      const date = calendarAddDays(gridStart, i);
      const days = events.filter(e => e.startDate <= date && e.endDate >= date);
      return '<button type="button" class="calendar-day ' + (date.slice(0, 7) !== month ? 'outside ' : '') +
        (date === calendarToday() ? 'today' : '') + '" data-act="calendar-day:' + date +
        '" aria-label="' + esc(date + ', ' + days.length + ' events') + '"><b>' + Number(date.slice(-2)) + '</b>' +
        (days.length ? '<span class="calendar-day-count">' + days.length + '</span>' : '') + '</button>';
    }).join('') + '</div><h3>Events this month</h3><div class="calendar-upcoming">' +
    (monthEvents.length ? monthEvents.map(calendarEventCard).join('') : '<p class="muted">No events this month.</p>') + '</div>';
}

function calendarOpen(month = calendarMonth()) {
  if (role === 'Applicant' || !logged) return;
  calendarViewMonth = month;
  const d = $('#dialog');
  d.innerHTML = '<div class="row between"><h2>Calendar</h2>' + btn('Close', 'close-modal') +
    '</div><p class="muted small">All times Eastern · local demo calendar</p><div id="calendar-month-body">' +
    calendarMonthBody(month) + '</div>';
  if (!d.open) d.showModal();
}

function calendarMoveMonth(delta) {
  const date = new Date((calendarViewMonth || calendarMonth()) + '-01T12:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + delta);
  calendarViewMonth = date.toISOString().slice(0, 7);
  $('#calendar-month-body').innerHTML = calendarMonthBody(calendarViewMonth);
}

function calendarDay(date) {
  if (!calendarDateValid(date)) return;
  const events = calendarVisibleEvents().filter(e => e.status === 'Scheduled' && e.startDate <= date && e.endDate >= date);
  const d = $('#dialog');
  d.innerHTML = '<div class="row between"><h2>' + esc(calendarDateLabel(date)) + '</h2>' +
    btn('Back to calendar', 'calendar-open-current') + btn('Close', 'close-modal') + '</div><div class="calendar-upcoming">' +
    (events.length ? events.map(calendarEventCard).join('') : '<p class="muted">No scheduled events.</p>') + '</div>';
  if (!d.open) d.showModal();
}

function calendarDetail(id) {
  const event = db.calendar.find(e => e.id === id);
  if (!event || !calendarReadable(event)) return;
  const d = $('#dialog');
  d.innerHTML = '<div class="row between"><h2>' + esc(event.title) + '</h2>' + btn('Close', 'close-modal') +
    '</div><p class="muted">' + esc(event.type + ' · ' + calendarTimeLabel(event)) + '</p>' +
    (event.company ? '<p>' + esc(event.company) + '</p>' : '') +
    (event.shop ? '<p>' + esc(event.shop) + '</p>' : '') +
    '<p class="calendar-description">' + esc(event.description || 'No description.') + '</p>' + status(event.status) +
    '<div class="actions">' + btn('Back to calendar', 'calendar-open-current') +
    (event.operationId && access('attendance') ? btn('View attendance', 'calendar-attendance:' + event.id) : '') +
    (hasRole('Administrator') ? btn('Edit event', 'calendar-edit:' + event.id) : '') + '</div>';
  if (!d.open) d.showModal();
}

function calendarAttendance(id) {
  const event = db.calendar.find(e => e.id === id);
  if (!event || !calendarReadable(event) || !access('attendance')) return;
  const index = db.events.findIndex(e => e.calendarId === id);
  if (index < 0) return;
  $('#dialog').close();
  eventIndex = index;
  attendanceFilter = 'all';
  go('attendance');
}

function calendarAdmin() {
  const events = [...db.calendar].sort((a, b) => b.startDate.localeCompare(a.startDate));
  return head('Calendar management', 'Create and manage shared calendar entries.', btn('Create event', 'calendar-edit', 'primary')) +
    '<div class="notice">Local prototype only. Discord and Raid-Helper are not connected. Export the public feed to preview the Knowledgebase integration.</div>' +
    panel('Calendar events', '<div class="toolbar">' + btn('View calendar', 'calendar-open') +
      btn('Import normalized events', 'calendar-import') + btn('Export public JSON', 'calendar-export') + '</div>' +
      wideRecordTable(['Event', 'Type', 'Date', 'Visibility', 'Source', 'Status', ''], events.map(e => [
        esc(e.title), esc(e.type), esc(calendarTimeLabel(e)), esc(e.visibility + (e.shop ? ' · ' + e.shop : '')),
        esc(e.source), status(e.status), '<div class="row">' + btn('Edit', 'calendar-edit:' + e.id) +
          btn(e.status === 'Cancelled' ? 'Restore' : 'Cancel', 'calendar-toggle:' + e.id) + '</div>'
      ])));
}

function calendarEdit(id) {
  if (!hasRole('Administrator')) return;
  const current = id ? db.calendar.find(e => e.id === id) : null;
  if (id && !current) return;
  const event = current || {
    title: '', type: 'Operation', startDate: calendarToday(), endDate: calendarToday(),
    allDay: true, startTime: '', endTime: '', company: '', visibility: 'Community', shop: '', description: ''
  };
  // Close a detail dialog before opening the editing form.
  if ($('#dialog').open) $('#dialog').close();
  modal(current ? 'Edit calendar event' : 'Create calendar event',
    fld('Event name', 'title', event.title) + sel('Event type', 'type', calendarTypes, event.type) +
    '<div class="assignment-grid">' + fld('Start date', 'startDate', event.startDate, 'date') +
    fld('End date', 'endDate', event.endDate, 'date') + '</div>' +
    '<label class="checkrow"><input type="checkbox" name="allDay" ' + (event.allDay ? 'checked' : '') + '>All day</label>' +
    '<div class="assignment-grid"><label class="field">Start time (ET)<input type="time" name="startTime" value="' + esc(event.startTime) + '"></label>' +
    '<label class="field">End time (ET)<input type="time" name="endTime" value="' + esc(event.endTime) + '"></label></div>' +
    sel('Company', 'company', ['All / none', ...companies], event.company || 'All / none') +
    sel('Visibility', 'visibility', calendarVisibility, event.visibility) +
    sel('S-Shop (if restricted to S-Shop)', 'shop', ['None', ...shops], event.shop || 'None') +
    '<label class="field">Description<textarea name="description" rows="3">' + esc(event.description) + '</textarea></label>' +
    (!current ? '<label class="field">Repeat<select name="repeat"><option>Never</option><option>Weekly</option></select></label>' +
      '<label class="field">Repeat through (weekly only)<input type="date" name="repeatThrough"></label>' : '') +
    '<p class="small muted">Operations use the company assigned to the start day and prepare one attendance roster per date. Linked operation dates cannot be changed.</p>',
    form => {
      try {
        saveCalendarForm(form, current);
        save(current ? 'Updated calendar event' : 'Created calendar event');
      } catch (error) {
        toast(error.message);
        return false;
      }
    });
}

// Validation is shared by the UI and tests. Build the entire series before
// writing anything so a conflicting operation date cannot create partial data.
function saveCalendarForm(form, current = null) {
  if (!hasRole('Administrator')) throw Error('Administrator access required.');
  const title = String(form.title || '').trim();
  if (!title || !calendarTypes.includes(form.type) || !calendarVisibility.includes(form.visibility)) throw Error('Enter a valid event name, type and visibility.');
  if (!calendarDateValid(form.startDate) || !calendarDateValid(form.endDate) || form.endDate < form.startDate) throw Error('Choose a valid date range.');
  const allDay = !!form.allDay;
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!allDay && (!time.test(form.startTime) || !time.test(form.endTime) ||
    (form.startDate === form.endDate && form.endTime <= form.startTime))) throw Error('Choose valid start and end times.');
  if (form.visibility === 'S-Shop' && !shops.includes(form.shop)) throw Error('Choose an S-Shop.');
  if (form.type === 'Operation' && (form.startDate !== form.endDate || form.visibility !== 'Community')) throw Error('Operations must be single-day community events.');
  if (current?.operationId && (form.type !== 'Operation' || form.startDate !== current.startDate)) throw Error('A linked attendance roster must keep its operation date and type.');
  const dates = [form.startDate];
  if (!current && form.repeat === 'Weekly') {
    if (!calendarDateValid(form.repeatThrough) || form.repeatThrough < form.startDate) throw Error('Choose a valid repeat end date.');
    for (let date = calendarAddDays(form.startDate, 7); date <= form.repeatThrough; date = calendarAddDays(date, 7)) {
      if (dates.length >= 52) throw Error('Create at most 52 weekly occurrences at once.');
      dates.push(date);
    }
  }
  const duration = Math.round((Date.parse(form.endDate) - Date.parse(form.startDate)) / 86400000);
  if (form.type === 'Operation' && dates.some(date => db.calendar.some(e => e !== current && e.type === 'Operation' && e.startDate === date))) throw Error('An operation calendar entry already exists on one of those dates.');
  if (!allDay) for (const date of dates) {
    calendarIso(date, form.startTime);
    calendarIso(calendarAddDays(date, duration), form.endTime);
  }
  const seriesId = dates.length > 1 ? 'series-' + crypto.randomUUID() : current?.seriesId;
  const created = dates.map(date => ({
    id: current?.id || calendarNewId(), title, type: form.type, startDate: date,
    endDate: calendarAddDays(date, duration), allDay, startTime: allDay ? '' : form.startTime,
    endTime: allDay ? '' : form.endTime, visibility: form.visibility,
    company: form.type === 'Operation' ? (current?.operationId ? current.company : dayCompany(weekday(date)) || '') : companies.includes(form.company) ? form.company : '',
    shop: form.visibility === 'S-Shop' ? form.shop : '', description: String(form.description || '').trim(),
    source: current?.source || 'Manual', status: current?.status || 'Scheduled',
    ...(seriesId ? {seriesId} : {}), ...(current?.operationId ? {operationId: current.operationId} : {})
  }));
  const selectedOperation = db.events[eventIndex]?.scoreId;
  if (current) Object.assign(current, created[0]);
  else db.calendar.push(...created);
  for (const event of current ? [current] : created) {
    if (event.type !== 'Operation') continue;
    let operation = db.events.find(e => e.date === event.startDate);
    if (!operation) {
      operation = makeEvent({date: event.startDate});
      db.events.unshift(operation);
    }
    event.company = operation.scheduledCompany ?? event.company;
    operation.calendarId = event.id;
    event.operationId = operation.scoreId;
  }
  const index = db.events.findIndex(e => e.scoreId === selectedOperation);
  if (index >= 0) eventIndex = index;
  return created;
}

function calendarToggle(id) {
  if (!hasRole('Administrator')) return;
  const event = db.calendar.find(e => e.id === id);
  if (!event) return;
  const next = event.status === 'Cancelled' ? 'Scheduled' : 'Cancelled';
  modal(next === 'Cancelled' ? 'Cancel event' : 'Restore event',
    '<p>' + esc(event.title) + '</p><p class="muted">The linked attendance record, if any, will be retained. Cancelled entries are removed from the upcoming calendar and public feed.</p>',
    () => {
      if (!hasRole('Administrator')) return false;
      event.status = next;
      save(next + ' calendar event');
    });
}

// Only public event fields leave the calendar. IDs are internal calendar IDs,
// never Discord user IDs, RSVP lists, personnel records or access-role data.
// Resolve the Eastern local clock to an ISO string with the correct UTC offset.
function calendarIso(date, time) {
  const local = date + 'T' + time + ':00';
  const wall = Date.parse(local + 'Z');
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: calendarZone, timeZoneName: 'longOffset'
  });
  const offsetAt = epoch => formatter.formatToParts(new Date(epoch))
    .find(part => part.type === 'timeZoneName').value.replace('GMT', '') || '+00:00';
  // Check both sides of a DST transition. Ambiguous fall-back times choose
  // the earlier occurrence; a nonexistent spring-forward time is rejected.
  const offsets = new Set([offsetAt(wall - 86400000), offsetAt(wall), offsetAt(wall + 86400000)]);
  const matches = [...offsets].filter(offset => offsetAt(Date.parse(local + offset)) === offset)
    .sort((a, b) => Date.parse(local + a) - Date.parse(local + b));
  if (!matches.length) throw Error('Choose a valid Eastern time (daylight-saving transition).');
  return local + matches[0];
}

function publicCalendarFeed() {
  return db.calendar.filter(e => e.visibility === 'Community' && e.status === 'Scheduled')
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .map(e => ({
      id: e.id, title: e.title, type: e.type, company: e.company, enabled: true,
      all_day: e.allDay, timezone: calendarZone,
      starts_at: calendarIso(e.startDate, e.allDay ? '00:00' : e.startTime),
      ends_at: calendarIso(e.endDate, e.allDay ? '23:59' : e.endTime),
      description: e.description
    }));
}

function calendarExport() {
  if (!hasRole('Administrator')) return;
  const d = $('#dialog');
  d.innerHTML = '<div class="row between"><h2>Public calendar JSON</h2>' + btn('Close', 'close-modal') +
    '</div><p class="muted">Public scheduled events only. This is a local export, not a live sync. Times include explicit Eastern UTC offsets.</p>' +
    '<label class="field">JSON<textarea rows="12" readonly id="public-calendar-json">' +
    esc(JSON.stringify(publicCalendarFeed(), null, 2)) + '</textarea></label>' +
    '<div class="actions">' + btn('Download JSON', 'calendar-download', 'primary') + '</div>';
  if (!d.open) d.showModal();
}

function calendarDownload() {
  if (!hasRole('Administrator')) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(publicCalendarFeed(), null, 2)], {type: 'application/json'}));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'sob-public-calendar.json';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Integration rehearsal: accept normalized event payloads, not raw provider
// responses. Reimporting the same provider + event ID updates the same event.
// Use a transaction-like copy so a bad row cannot partially change the demo.
function importCalendarEvents(rows) {
  if (!hasRole('Administrator')) throw Error('Administrator access required.');
  if (!Array.isArray(rows) || !rows.length || rows.length > 200) throw Error('Provide 1–200 normalized events.');
  const originalDb = db;
  const originalIndex = eventIndex;
  db = structuredClone(db);
  try {
    const keys = new Set();
    for (const row of rows) {
      if (!row || !['Discord', 'Raid-Helper'].includes(row.source) ||
        typeof row.externalId !== 'string' || !row.externalId.trim() ||
        !['Scheduled', 'Cancelled'].includes(row.status)) throw Error('Each row needs source, externalId and status.');
      const key = row.source + ':' + row.externalId;
      if (keys.has(key)) throw Error('Duplicate external event ID in import.');
      keys.add(key);
      let current = db.calendar.find(e => (e.externalLinks || []).some(link =>
        link.source === row.source && link.externalId === row.externalId));
      if (!current && row.type === 'Operation') {
        current = db.calendar.find(e => e.type === 'Operation' && e.startDate === row.startDate);
        if (current && (current.externalLinks || []).some(link => link.source === row.source)) {
          throw Error('Operation date already linked to a different ' + row.source + ' event.');
        }
      }
      if (!current && row.status === 'Cancelled') continue;
      const visibility = current?.visibility || row.visibility;
      if (typeof row.allDay !== 'boolean') throw Error('Imported allDay must be true or false.');
      const form = {...row, visibility, repeat: 'Never', shop: current?.shop || row.shop};
      const result = saveCalendarForm(form, current);
      const event = current || db.calendar.find(e => e.id === result[0].id);
      event.externalLinks ??= [];
      if (!event.externalLinks.some(link => link.source === row.source && link.externalId === row.externalId)) {
        event.externalLinks.push({source: row.source, externalId: row.externalId});
      }
      event.source = row.source;
      event.status = row.status;
    }
  } catch (error) {
    db = originalDb;
    eventIndex = originalIndex;
    throw error;
  }
}

function calendarImport() {
  if (!hasRole('Administrator')) return;
  const example = [{
    source: 'Raid-Helper', externalId: 'demo-event-001', status: 'Scheduled',
    title: 'Community training (example)', type: 'Training',
    startDate: calendarToday(), endDate: calendarToday(),
    allDay: true, startTime: '', endTime: '', company: '', visibility: 'Community',
    shop: '', description: 'Normalized event example'
  }];
  modal('Import normalized calendar events',
    '<p class="muted">Paste normalized Discord or Raid-Helper events. This is a manual integration test, not a connection to either service. Existing event IDs are updated rather than duplicated.</p>' +
    '<label class="field">Event JSON<textarea name="json" rows="12">' +
    esc(JSON.stringify(example, null, 2)) + '</textarea></label>', form => {
      try {
        importCalendarEvents(JSON.parse(form.json));
        save('Imported normalized calendar events');
      } catch (error) {
        toast(error.message);
        return false;
      }
    }, 'Import events');
}

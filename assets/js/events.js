'use strict';

// Event handlers and startup. Loaded after app.js.

document.addEventListener('click', e => {
  let b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  let [a, ...rest] = b.dataset.act.split(':'), v = rest.join(':');
  if (a === 'go') go(v);
  else if (a === 'edit-callsigns' && hasRole('Administrator')) callsignEditor(v);
  else if (a === 'admin-catalog' && hasRole('Administrator')) adminCatalogModal(v);
  else if (a === 'admin-organization' && hasRole('Administrator')) adminOrganizationModal();
  else if (a === 'admin-role-mappings' && hasRole('Administrator')) adminRoleMappingsModal();
  else if (a === 'admin-export' && hasRole('Administrator')) adminExportPersonnel();
  else if (a === 'dashboard-attendance') dashboardOpenAttendance(v);
  else if (a === 'notifications-open') notificationsOpen();
  else if (a === 'notifications-read-all') notificationsReadAll();
  else if (a === 'notification-open') notificationOpen(v);
  else if (a === 'calendar-open') calendarOpen();
  else if (a === 'calendar-open-current') calendarOpen(calendarViewMonth || calendarMonth());
  else if (a === 'calendar-prev') calendarMoveMonth(-1);
  else if (a === 'calendar-next') calendarMoveMonth(1);
  else if (a === 'calendar-day') calendarDay(v);
  else if (a === 'calendar-detail') calendarDetail(v);
  else if (a === 'calendar-attendance') calendarAttendance(v);
  else if (a === 'calendar-edit') calendarEdit(v);
  else if (a === 'calendar-toggle') calendarToggle(v);
  else if (a === 'calendar-import') calendarImport();
  else if (a === 'calendar-export') calendarExport();
  else if (a === 'calendar-download') calendarDownload();
  else if (a === 'menu') {
    $('.sidebar')?.classList.toggle('open');
    $('.mobile-overlay')?.classList.toggle('open')
  } else if (a === 'logout') {
    logged = false;
    sessionStorage.setItem('sob-demo-login', 'out');
    render()
  } else if (a === 'login') {
    role = $('#login-role').value;
    sessionStorage.setItem('sob-demo-role', role);
    sessionStorage.setItem('sob-demo-login', 'in');
    logged = true;
    go(role === 'Applicant' ? 'apply' : 'home')
  } else if (a === 'dossier') {
    selected = v;
    profileTab = 'Overview';
    page = 'profile';
    location.hash = 'profile';
    render()
  } else if (a === 'tab') {
    profileTab = v;
    render()
  } else if (a === 'edit' || a === 'add-person') editPerson(v);
  else if (a === 'archive-person') archivePersonModal(v);
  else if (a === 'restore-person') restorePersonModal(v);
  else if (a === 'score-mode') {
    scoreMode = v;
    filter = '';
    render()
  } else if (a === 'new-score') scoreModal();
  else if (a === 'edit-score') scoreModal(Number(v));
  else if (a === 'close-modal') $('#dialog').close();
  else if (a === 'preview-roles') rolePreview();
  else if (a === 'review-application') reviewApplication(Number(v));
  else if (a === 'recruit-start') recruitmentStart(v);
  else if (a === 'recruit-back') { const app = applicantApplication(); if (role === 'Applicant' && app && !app.submitted && app.step>1) {app.step--;save();} }
  else if (a === 'recruit-config') recruitmentConfig();
  else if (a === 'applicant-switch') applicantSwitch();
  else if (a === 'reserve-enter') reserveModal(v,true);
  else if (a === 'reserve-exit') reserveModal(v,false);
  else if (a === 'compliance-confirm') complianceMonthModal();
  else if (a === 'enter-member') {
    let member = db.people.find(p => p.discordId === applicantIdentity && !isArchived(p));
    if (role !== 'Applicant' || applicantApplication()?.state !== 'Accepted' || !member) return;
    setDemoViewer(member.id);
    changeRoles('Member')
  } else if (a === 'new-event' && can(perms[1])) modal('Create operation', fld('Date', 'date', new Date().toISOString().slice(0, 10), 'date') +
  '<p class="muted">' + catalog.companies.map(c => esc(c.operationDay + ' · ' + c.name + ' + Brigade HQ')).join('<br>') + '<br>Brigade HQ appears on every operation date.</p>', f => {
    if (db.events.some(e => e.date === f.date)) {
      toast('An operation already exists for this date.');
      return false
    }
    const operation = makeEvent(f);
    db.events.unshift(operation);
    linkOperationCalendar(operation);
    eventIndex = 0;
    attendanceFilter = 'all';
    save('Created ' + eventLabel(f))
  });
  else if (a === 'demo-sync' && can(perms[1])) demoSync();
  else if (a === 'import-signups' && hasRole('Administrator')) importModal();
  else if (a === 'new-team') teamModal(v);
  else if (a === 'rename-team') {
    let [shop, t] = v.split('|');
    teamModal(shop, t)
  } else if (a === 'add-attendance' && can(perms[1])) addAttendanceModal();
  else if ((a === 'save-draft' || a === 'submit-attendance') && can(perms[1])) {
    let ev = currentEvent();
    let ids = Object.keys(ev.attendance),
      global = attendanceScope === 'all' || hasRole('Administrator') || scopeUnit === units[0],
      target = ids.filter(id => global || attendanceWithin(ev, id));
    if (a === 'submit-attendance' && !target.length) {
      toast('No personnel in the selected view.');
      return
    }
    if (a === 'submit-attendance' && target.some(id => ev.attendance[id] === 'Pending')) {
      toast('Verify all pending entries in your selected element before submitting.');
      return
    }
    ev.submitted ??= {};
    if (a === 'submit-attendance') for (let id of target) ev.submitted[id] = {by: role + ' · ' + scopeUnit, date: new Date().toISOString()};
    ev.state = a === 'save-draft' ? 'Draft' : ids.every(id => ev.submitted[id]) ? 'Submitted' : 'Draft';
    ev.lastEditor = role;
    ev.updatedAt = new Date().toISOString();
    save((a === 'submit-attendance' ? 'Submitted ' + (global ? 'operation' : 'element') + ' attendance for' : 'Saved draft for') + ' ' + eventLabel(ev))
  } else if (a === 'edit-training' && can(perms[2])) {
    let p = db.people.find(x => x.id === v);
    if (!p || isArchived(p)) return;
    modal('Edit qualifications · ' + p.name, trainings.map((t, i) => '<label class="checkrow"><input type="checkbox" name="q' + i + '" ' + (p.quals.includes(t) ? 'checked' : '') + '>' + esc(t) +
    '</label>').join(''), f => {
      const previous = [...p.quals];
      p.quals = [...trainings.filter((t, i) => f['q' + i]), ...p.quals.filter(t => !trainings.includes(t))];
      const added = p.quals.filter(t => !previous.includes(t));
      if (added.length) notifyMember(p, 'Qualifications updated', added.join(', '), 'Training');
      save('Updated qualifications for ' + p.id)
    })
  } else if (a === 'log-training' && can(perms[2])) trainingModal();
  else if (a === 'training-select-visible') {
    document.querySelectorAll('[data-training-person]').forEach(el => selectedTrainingPeople.add(el.dataset.trainingPerson));
    renderTrainingPeople();
  } else if (a === 'training-clear') {
    selectedTrainingPeople.clear();
    renderTrainingPeople();
  }
  else if (a === 'log-exam' && can(perms[3])) examModal();
  else if (a === 'exam-select-visible') {
    document.querySelectorAll('[data-exam-person]').forEach(el => selectedExamPeople.add(el.dataset.examPerson));
    renderExamPeople()
  } else if (a === 'exam-clear') {
    selectedExamPeople.clear();
    renderExamPeople()
  } else if (a === 'edit-awards' && can(perms[4])) {
    let p = db.people.find(x => x.id === v);
    if (p) awardEditor(p)
  } else if (a === 'qualified' || a === 'recipients') {
    let list = activePeople().filter(p => (a === 'qualified' ? p.quals : p.awards).includes(v));
    let d = $('#dialog');
    d.innerHTML = '<div class="row between"><h2>' + esc(v) + '</h2>' + btn('Close', 'close-modal') + '</div>' + table(['Personnel', 'Rank'], list.map(p => [esc(p.id + ' · ' + p.name), esc(p.rank)]));
    d.showModal()
  } else if (a === 'shop' && teamAllowed()) shopAssign(v);
  else if (a === 'save-perms' && can(perms[6]) && adminRole !== 'Administrator') {
    db.roles[adminRole] = [...document.querySelectorAll('[data-perm]:checked')].map(el => el.dataset.perm);
    save('Updated permissions for ' + adminRole)
  } else if (a === 'reset' && can(perms[6])) {
    modal('Reset fictional records', '<p>All local demo changes will be removed. This does not affect any real records.</p>', () => {
      applyAdminCatalog(defaultAdminCatalog);
      db = seed();
      refreshAdminScopes();
      upgrade();
      db.notifications = [];
      db.notificationReads = {};
      initializeRecordMetadata();
      initializeCalendar();
      eventIndex = 0;
      save('Demo records reset')
    }, 'Reset demo')
  }
});

document.addEventListener('change', e => {
  let el = e.target;
  if (handleElementPickerChange(el)) return;
  if (el.id === 'applicant-identity' && role === 'Applicant') {applicantIdentity=el.value;sessionStorage.setItem('sob-applicant-identity',applicantIdentity);render();return;}
  if (role === 'Applicant' && el.name === 'source' && $('#referral-detail')) { $('#referral-detail').hidden=!['Friends','Other'].includes(el.value);return; }
  if (el.id === 'compliance-filter' && hasRole('Leadership')) {complianceFilter=el.value;render();return;}
  if (el.id === 'admin-catalog-group' && hasRole('Administrator')) {
    updateAdminCatalogGroup();
    return;
  }
  if (el.id === 'admin-org-company' && hasRole('Administrator')) {
    updateAdminOrganizationCompany();
    return;
  }
  if (el.dataset.trainingPerson) {
    if (el.checked) selectedTrainingPeople.add(el.dataset.trainingPerson);
    else selectedTrainingPeople.delete(el.dataset.trainingPerson);
    $('#training-selection-count').textContent = selectedTrainingPeople.size + ' selected';
    return;
  }
  if (el.dataset.examPerson) {
    if (el.checked) selectedExamPeople.add(el.dataset.examPerson);
    else selectedExamPeople.delete(el.dataset.examPerson);
    $('#exam-selection-count').textContent = selectedExamPeople.size + ' selected';
    return
  }
  if (el.id === 'score-event') {
    scoreEvent = el.value;
    render()
  }
  if (el.id === 'event-select') {
    eventIndex = Number(el.value);
    attendanceFilter = 'all';
    render()
  }
  if (el.id === 'attendance-scope') {
    attendanceScope = el.value;
    render()
  }
  if (el.id === 'attendance-filter') {
    attendanceFilter = el.value;
    render()
  }
  if (el.dataset.att && can(perms[1])) {
    let ev = currentEvent();
    ev.attendance[el.dataset.att] = el.value;
    if (ev.submitted) delete ev.submitted[el.dataset.att];
    ev.state = 'Draft';
    render()
  }
  if (el.id === 'admin-role') {
    adminRole = el.value;
    render()
  }
  if (el.id === 'role-sim' || el.id === 'quick-role') {
    role = el.value;
    sessionStorage.setItem('sob-demo-role', role);
    if (el.id === 'quick-role') go(role === 'Applicant' ? 'apply' : 'home');
    else render();
    toast('Previewing ' + role + ' permissions')
  }
  if (el.dataset.signup) updateMatch(el.dataset.signup)
});

document.addEventListener('input', e => {
  if (role === 'Applicant' && e.target.closest?.('#application-form') && ['name','number'].includes(e.target.name)) {
    const form=e.target.closest('#application-form'), warning=$('#recruit-identity-warning');
    if (warning) {
      const name=form.elements.name?.value || '', number=form.elements.number?.value || '';
      const errors=checkRecruitIdentity(name,number,applicantIdentity);
      warning.textContent=errors.join(' ') || 'Name and number available.';
    }
    return;
  }
  if (e.target.id === 'admin-audit-search' && hasRole('Administrator')) {
    adminAuditSearch = e.target.value;
    $('#admin-audit-results').innerHTML = adminAuditRows();
    return;
  }
  if (e.target.id === 'exam-history-search') {
    historySearch = e.target.value;
    $('#exam-history-results').innerHTML = filteredExamHistory();
    return
  }
  if (e.target.id === 'training-person-search') {
    renderTrainingPeople();
    return;
  }
  if (e.target.id === 'exam-person-search') {
    renderExamPeople();
    return
  }
  if (e.target.dataset.day) updateMatch(e.target.dataset.day);
  if (e.target.id === 'search') {
    filter = e.target.value;
    let pos = e.target.selectionStart;
    render();
    $('#search').focus();
    $('#search').setSelectionRange(pos, pos)
  }
});

document.addEventListener('submit', e => {
  if (e.target.id !== 'application-form') return;
  e.preventDefault();
  submitRecruitmentStep(Object.fromEntries(new FormData(e.target)))
});

if (labels[location.hash.slice(1)]) page = location.hash.slice(1);

route();

render();

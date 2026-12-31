// Smoke test: run with node tests/smoke.cjs.
// Uses a fake browser and fictional local storage; no live data or network.

// Node built-in tools.
const vm = require('node:vm'), fs = require('node:fs'), assert = require('node:assert/strict'), path = require('node:path');

// Minimal simulated browser state.
const root = path.resolve(__dirname, '..'),
  app = {innerHTML: ''},
  dialog = {innerHTML: '', showModal() {}, close() {}},
  form = {},
  storage = new Map(),
  session = new Map(),
  els = new Map(),
  handlers = {};
const node = s => {
  if (!els.has(s)) els.set(s, {style: {}, innerHTML: '', value: '', textContent: '', focus() {}});
  return els.get(s)
};
const ctx = {
  console,
  structuredClone,
  crypto: require('node:crypto').webcrypto,
  localStorage: {getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v)},
  sessionStorage: {getItem: k => session.get(k), setItem: (k, v) => session.set(k, v)},
  document: {
    querySelector: s => s === '#app' ? app : s === '#dialog' ? dialog : s === '#modal-form' ? form : node(s),
    querySelectorAll: () => [],
    addEventListener: (n, f) => handlers[n] = f
  },
  window: {addEventListener() {}, scrollTo() {}},
  location: {hash: ''},
  setTimeout() {},
  clearTimeout() {},
  FormData: class {
    constructor(target) {
      this.values = target.values
    }
    *[Symbol.iterator]() {
      yield* Object.entries(this.values || {})
    }
  }
};
vm.createContext(ctx);
// Load the same scripts in the same order as the actual website.
const html = fs.readFileSync(path.join(root, 'demo.html'), 'utf8');
function loadDemoScripts(context) {
  for (const [, src] of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/g)) {
    // The browser ignores URL query strings/fragments when resolving static files.
    const filename = src.split(/[?#]/, 1)[0];
    vm.runInContext(fs.readFileSync(path.join(root, filename), 'utf8'), context, {filename});
  }
}
loadDemoScripts(ctx);
const run = s => vm.runInContext(s, ctx);
const submit = values => form.onsubmit({preventDefault() {}, target: {values}});

// Community navigation and award editing.
assert.equal(run("nav.flatMap(x=>x[1]).filter(x=>access(x[0])).length"), 5);
run("role='Administrator';page='awards';render()");
assert.match(app.innerHTML, /Support awards/);
assert.match(app.innerHTML, /wide-records/);
assert.match(app.innerHTML, /Performance awards/);
assert.match(app.innerHTML, /Operational awards/);
assert.match(app.innerHTML, /Service Stars/);
assert.equal(run('awardNames.length'), 45);
run("awardEditor(db.people[0])");
assert.match(dialog.innerHTML, /type="checkbox"/);
assert.match(dialog.innerHTML, /Support awards/);
assert.match(dialog.innerHTML, /Republic Cross/);
const award = run('awardNames[1]');
submit({award1: 'on', citation: 'test citation', date: '2026-12-30'});
assert.equal(run('db.people[0].awards.includes(awardNames[1])'), true);
assert.ok(run("db.awardLog.some(x=>x.citation==='test citation')"));

// Exam batch selection, notes, history search and prerequisites.
run("page='exams';render()");
assert.match(app.innerHTML, /Passed FTXs/);
assert.match(app.innerHTML, /Passed Exams/);
run('examModal()');
assert.match(dialog.innerHTML, /exam-person-search/);
assert.match(dialog.innerHTML, /Notes/);
const ids = run('db.people.slice(1,3).map(p=>p.id)');
run("selectedExamPeople.add(db.people[1].id);selectedExamPeople.add(db.people[2].id)");
node('#exam-person-search').value = 'No match';
run('renderExamPeople()');
assert.equal(run('selectedExamPeople.size'), 2);
submit({type: 'ARC FTX', result: 'Passed', date: '2026-12-30', notes: 'Batch test note'});
assert.equal(run("db.people.slice(1,3).every(p=>p.ftx.includes('ARC FTX'))"), true);
assert.equal(run("db.examLog.filter(l=>l.notes==='Batch test note').length"), 2);
assert.match(app.innerHTML, /View notes/);
assert.match(app.innerHTML, /Batch test note/);
assert.match(app.innerHTML, /exam-history-search/);
run("historySearch='Batch test note'");
assert.match(run('filteredExamHistory()'), /Batch test note/);
run("historySearch='does not exist'");
assert.doesNotMatch(run('filteredExamHistory()'), /Batch test note/);
run("historySearch=''");
run("examModal();selectedExamPeople.add(db.people[3].id)");
submit({type: 'ARC Exam', result: 'Passed', date: '2026-12-30', notes: 'blocked'});
assert.equal(run("db.examLog.some(l=>l.notes==='blocked')"), false);
run("examModal();selectedExamPeople.add(db.people[1].id)");
submit({type: 'ARC Exam', result: 'Passed', date: '2026-12-30', notes: 'passed exam'});
assert.equal(run("db.people[1].exams.includes('ARC Exam')"), true);

// Personnel assignment, occupied billets and S-Shop memberships.
run("editPerson(db.people[1].id)");
assert.match(dialog.innerHTML, /person-assignment-group/);
assert.match(dialog.innerHTML, /person-assignment-element/);
assert.match(dialog.innerHTML, /person-billet/);
assert.doesNotMatch(dialog.innerHTML, /Scheduled operation days/);
assert.match(dialog.innerHTML, /Company HQ/);
assert.match(dialog.innerHTML, /name="shop0"/);
assert.match(dialog.innerHTML, /Platoon CO/);
assert.match(dialog.innerHTML, /Platoon XO/);
// A filled CO remains visible, but cannot be selected or overbooked.
assert.match(run("billetPickerOptions(units[1],'Platoon HQ',null,'Platoon CO')"), /<option value="Platoon CO" disabled>Platoon CO \(filled\)<\/option>/);
assert.match(run("billetPickerOptions(units[1],'Platoon HQ',null,'Platoon CO')"), /value="Platoon XO" selected/);
// The current holder can keep their billet.
assert.match(run("billetPickerOptions(units[1],'Platoon HQ',db.people[1],'Platoon CO')"), /value="Platoon CO" selected/);
assert.deepEqual(Array.from(run("availableBillets(units[1],'Platoon HQ',null)")), ['Platoon XO']);
assert.ok(run("availableBillets(units[1],'Platoon HQ',db.people[1]).includes('Platoon CO')"));
assert.deepEqual(Array.from(run("availableBillets('Arca Company / Company HQ','',null)")), ['Company CO', 'Company XO']);
node('#person-assignment-group').value = 'Arca Company';
node('#person-assignment-element').value = 'Arca Company / Alpha Platoon / Squad 4';
node('#person-billet').value = 'Trooper';
submit({
  name: 'Edited Echo',
  rank: 'Trooper',
  specialization: 'Trooper',
  status: 'Active',
  joined: '2026-01-01',
  shop0: 'on',
  shop3: 'on'
});
assert.equal(run("db.people[1].squad"), 'Squad 4');
assert.equal(run("db.people[1].billet"), 'Trooper');
assert.equal(run("scheduledDay(db.people[1].unit)"), 'Saturday');
assert.deepEqual(Array.from(run("db.people[1].shops")), ['S-1 · Admin', 'S-4 · Development']);

// Attendance jurisdiction, company schedules, brigade HQ and guests.
run("role='Leadership';scopeUnit=units[1]+' / Squad 4';page='attendance';render()");
assert.match(app.innerHTML, /Submit element/);
assert.doesNotMatch(app.innerHTML, /Manual JSON import/);
run("let eTest=makeEvent({name:'Test',date:'2027-01-02',operationDay:'Saturday'});");
assert.equal(run("eTest.scheduled[db.people[1].id]"), true);
run("let friday=makeEvent({date:'2027-01-01'}), sunday=makeEvent({date:'2027-01-03'});");
assert.equal(run("Object.keys(friday.attendance).every(id=>['Friday','Every operation'].includes(scheduledDay(db.people.find(p=>p.id===id).unit)))"), true);
assert.equal(run("Object.keys(sunday.attendance).every(id=>['Sunday','Every operation'].includes(scheduledDay(db.people.find(p=>p.id===id).unit)))"), true);
assert.equal(run("Object.keys(friday.attendance).length>0"), true);
assert.equal(run("Object.keys(sunday.attendance).length>0"), true);
run("let weekdayOp=makeEvent({date:'2027-01-04'})");
assert.equal(run("[friday,eTest,sunday,weekdayOp].every(e=>e.scheduled[db.people[0].id]&&e.attendance[db.people[0].id]==='Pending')"), true);
assert.equal(run("Object.keys(weekdayOp.attendance).every(id=>db.people.find(p=>p.id===id).unit==='Brigade HQ')"), true);
assert.equal(run("eventUnits(friday).every(u=>u==='Brigade HQ'||u.startsWith('Kilo Company /'))"), true);
run("syncRoster(friday,[{discordId:db.people[1].discordId,signup:'Signed up'}])");
assert.equal(run("friday.scheduled[db.people[1].id]"), false);
assert.equal(run("friday.attendance[db.people[1].id]"), 'Pending');
assert.equal(run("friday.units[db.people[1].id]"), 'Kilo Company / Company HQ');
run("role='Administrator';db.events.unshift(friday);eventIndex=0;page='attendance';render()");
assert.match(app.innerHTML, /Friday · 2027-01-01/);
assert.match(app.innerHTML, /Kilo Company \+ Brigade HQ/);
assert.match(app.innerHTML, /pending-icon/);
assert.doesNotMatch(app.innerHTML, /value="Grey Company \/ Sierra Platoon/);


// Training, shops, organization and role visibility.
run("role='Trainer';page='training';render()");
assert.match(app.innerHTML, /Basic Training/);
assert.match(app.innerHTML, /wide-records/);
assert.doesNotMatch(app.innerHTML, /Discord user ID/);
run("role='Administrator';page='shops';render()");
assert.match(app.innerHTML, /S-4 · Development/);
assert.match(app.innerHTML, /Add team/);
assert.equal(run("memberships(db.people[1]).length"), 2);
run("db.shopTeams[shops[0]].push('Admin A');db.shopTeams[shops[3]].push('Dev A');db.people[1].shopAssignments={[shops[0]]:'Admin A',[shops[3]]:'Dev A'};render()");
assert.match(app.innerHTML, /Admin A/);
assert.match(app.innerHTML, /Dev A/);
run("page='organization';render()");
assert.match(app.innerHTML, /Kilo Company/);
assert.match(app.innerHTML, /Squad 4/);
assert.match(app.innerHTML, /Company headquarters/);
run("page='leaderboard';render()");
assert.match(app.innerHTML, /Operation leaderboard/);
assert.match(app.innerHTML, /10 pts/);
run("role='Member';page='exams';render()");
assert.equal(run('page'), 'home');
run("let legacyOp=makeEvent({date:'2027-01-08'});let bid=db.people[0].id;for(let k of ['attendance','signups','scheduled','dayBillets','units','sources','originalUnits','originalSquads','actualSquads'])if(legacyOp[k])delete legacyOp[k][bid];delete legacyOp.brigadeScheduleV081;legacyOp.state='Submitted';db.events.push(legacyOp);upgrade();");
assert.equal(run("legacyOp.scheduled[bid]&&legacyOp.attendance[bid]==='Pending'&&legacyOp.state==='Draft'"), true);
// A member viewing another dossier sees passes, never failed/incomplete attempts or private notes.
run("let privatePerson=db.people[1];db.examLog.push({personId:privatePerson.id,person:privatePerson.id+' · '+privatePerson.name,category:'Exam',type:'ARC Exam',result:'Failed',date:'2026-12-29',notes:'Private retest feedback'});role='Member';setDemoViewer(db.people[0].id);selected=privatePerson.id;page='profile';profileTab='FTX / Exams';render()");
assert.match(app.innerHTML, /ARC FTX/);
assert.match(app.innerHTML, /Passed/);
assert.doesNotMatch(app.innerHTML, /Private retest feedback|Failed|Recorded results|2026-12-29|Not recorded/);
run("setDemoViewer(privatePerson.id);render()");
assert.match(app.innerHTML, /Private retest feedback/);
assert.match(app.innerHTML, /Failed/);
assert.match(app.innerHTML, /Recorded results/);
run("go('profile')");
assert.equal(run('selected===viewerId()'), true);
run("setDemoViewer(db.people[0].id);role='Leadership';scopeUnit=units[1];selected=privatePerson.id;page='profile';profileTab='FTX / Exams';render()");
assert.match(app.innerHTML, /Private retest feedback/);
run("scopeUnit=units[3];render()");
assert.doesNotMatch(app.innerHTML, /Private retest feedback|Failed|Recorded results/);
run("historySearch='Private retest feedback'");
assert.doesNotMatch(run('filteredExamHistory()'), /Private retest feedback/);
run("scopeUnit=units[0]");
assert.match(run('filteredExamHistory()'), /Private retest feedback/);
run("role='Trainer';render()");
assert.doesNotMatch(app.innerHTML, /Private retest feedback|Failed|Recorded results/);
run("role='Administrator';render()");
assert.match(app.innerHTML, /Private retest feedback/);

// Warden command and company sections use the same catalog and occupancy rules.
assert.deepEqual(Array.from(run("configuredBillets('Warden HQ','')")), ['Warden CO', 'Warden XO']);
assert.equal(run("catalog.elements.find(e=>e.name==='Warden HQ').capacity"), 2);
assert.ok(run("companies.every(c=>{const e=catalog.elements.find(e=>e.name===c+' / Warden');return e.capacity===10&&e.slots.map(s=>s.billets[0]+':'+s.count).join(',')==='Section Lead:1,2IC:1,3IC:1,Trooper:7'})"));
run("page='organization';render()");
assert.match(app.innerHTML, /Warden headquarters/);
assert.match(app.innerHTML, /Warden CO/);
assert.match(app.innerHTML, /Warden XO/);
assert.equal((app.innerHTML.match(/<strong>Section Lead<\/strong>/g)||[]).length, 3);
assert.equal((app.innerHTML.match(/<strong>3IC<\/strong>/g)||[]).length, 3);
assert.equal((app.innerHTML.match(/<strong>Trooper [1-7]<\/strong>/g)||[]).length, 21);
assert.doesNotMatch(app.innerHTML, /Order of battle/i);
run("page='home';render()");
assert.match(app.innerHTML, /ORBAT/);
assert.doesNotMatch(app.innerHTML, /Order of battle/i);
run("editPerson(db.people[0].id)");
assert.match(dialog.innerHTML, /Warden HQ/);
node('#person-assignment-group').value = 'Warden HQ';
handlers.change({target: {id: 'person-assignment-group', value:'Warden HQ', dataset: {elementPicker:'person-assignment', pickerPart:'group'}}});
assert.match(node('#person-billet').innerHTML, /Warden CO/);
assert.match(node('#person-billet').innerHTML, /Warden XO/);
run("let wardenTestPeople=structuredClone(db.people);db.people.push({id:'warden-co-test',unit:'Warden HQ',squad:'',billet:'Warden CO'});");
assert.deepEqual(Array.from(run("availableBillets('Warden HQ','',null)")), ['Warden XO']);
assert.match(run("billetPickerOptions('Warden HQ','',null,'Warden CO')"), /value="Warden CO" disabled/);
run("db.people=wardenTestPeople;let wardenLegacy=Array.from({length:10},(_,i)=>({...structuredClone(db.people[0]),id:'warden-old-'+i,unit:'Arca Company / Warden',squad:'',billet:'Warden Member'}));db.people.push(...wardenLegacy);upgrade()");
assert.equal(run("wardenLegacy.filter(p=>p.billet==='Trooper').length"), 7);
assert.equal(run("wardenLegacy.filter(p=>p.billet==='Unbilleted').length"), 3);
assert.equal(run("wardenLegacy.every(p=>p.legacyBillet==='Warden Member')"), true);
assert.deepEqual(Array.from(run("availableBillets('Arca Company / Warden','',null)")), ['Section Lead','2IC','3IC']);
run("db.people=db.people.filter(p=>!p.id.startsWith('warden-old-'));");

// Training: trainers can select across unit boundaries; batch notes are saved per member.
run("role='Trainer';scopeUnit=units[1];page='training';render();trainingModal()");
assert.match(dialog.innerHTML, /training-person-search/);
assert.match(dialog.innerHTML, /name="notes"/);
assert.match(node('#training-person-list').innerHTML, /data-training-person="1001"/);
submit({type:'Zeus',result:'Passed',date:'2026-12-30',notes:'No selection'});
assert.equal(run("db.trainingLog.some(l=>l.notes==='No selection')"),false);
handlers.change({target:{dataset:{trainingPerson:'1001'},checked:true}});
node('#training-person-search').value='Kilo Company';
handlers.input({target:{id:'training-person-search',dataset:{}}});
assert.doesNotMatch(node('#training-person-list').innerHTML,/data-training-person="1001"/);
handlers.change({target:{dataset:{trainingPerson:'1006'},checked:true}});
assert.equal(run('selectedTrainingPeople.size'),2);
node('#training-person-search').value='';
run('renderTrainingPeople()');
assert.match(node('#training-person-list').innerHTML, /data-training-person="1001" checked/);
assert.match(node('#training-person-list').innerHTML, /data-training-person="1006" checked/);
submit({type:'Zeus',result:'Passed',date:'2026-12-30',notes:'Training batch feedback'});
assert.equal(run("db.trainingLog.filter(l=>l.notes==='Training batch feedback').length"),2);
assert.ok(run("['1001','1006'].every(id=>db.people.find(p=>p.id===id).quals.includes('Zeus'))"));
assert.match(app.innerHTML,/Training batch feedback/);
assert.match(app.innerHTML,/View notes/);
run("trainingModal();selectedTrainingPeople.add('1002')");
submit({type:'Mission Maker',result:'Failed',date:'2026-12-30',notes:'Retest advised'});
assert.equal(run("db.people.find(p=>p.id==='1002').quals.includes('Mission Maker')"),false);
assert.match(app.innerHTML,/Retest advised/);


// Calendar: no new community tab, restricted visibility, linked attendance,
// weekly recurrence, public-only export and idempotent normalized imports.
run("role='Administrator';page='calendar-admin';render()");
assert.match(app.innerHTML, /Calendar management/);
assert.match(app.innerHTML, /Export public JSON/);
assert.match(app.innerHTML, /Import normalized events/);
run("let calForm={title:'Calendar operation test',type:'Operation',startDate:'2027-02-05',endDate:'2027-02-05',allDay:'on',visibility:'Community',company:'All / none',shop:'None',description:'Public operation',repeat:'Never'};let [calOp]=saveCalendarForm(calForm)");
assert.ok(run("db.events.some(e=>e.calendarId===calOp.id&&e.scoreId===calOp.operationId&&e.scheduled[db.people[0].id])"));
assert.equal(run("db.events.filter(e=>e.date==='2027-02-05').length"),1);
assert.equal(run("calOp.company"),'Kilo Company');
assert.throws(()=>run('saveCalendarForm(calForm)'),/operation calendar entry already exists/i);
assert.throws(()=>run("saveCalendarForm({...calForm,startDate:'2027-02-06',endDate:'2027-02-06'},calOp)"),/linked attendance roster/i);
run("calendarToggle(calOp.id)");
submit({});
assert.equal(run('calOp.status'),'Cancelled');
assert.equal(run("db.events.filter(e=>e.date==='2027-02-05').length"),1);
assert.ok(run("!publicCalendarFeed().some(e=>e.id===calOp.id)"));
run("calendarToggle(calOp.id)");
submit({});
assert.equal(run('calOp.status'),'Scheduled');
run("let [secretEvent]=saveCalendarForm({...calForm,title:'Restricted officer meeting',type:'Meeting',visibility:'Leadership'});let [shopEvent]=saveCalendarForm({...calForm,title:'Restricted shop meeting',type:'Meeting',visibility:'S-Shop',shop:shops[3]});let [adminEvent]=saveCalendarForm({...calForm,title:'Restricted administrator meeting',type:'Meeting',visibility:'Administrators'})");
assert.ok(run("publicCalendarFeed().every(e=>!e.title.startsWith('Restricted'))"));
run("role='Member';setDemoViewer(db.people[0].id);page='home';render()");
assert.match(app.innerHTML,/Upcoming events/);
assert.match(app.innerHTML,/View calendar/);
assert.doesNotMatch(app.innerHTML,/Manage events|Restricted officer meeting|Restricted administrator meeting/);
assert.equal(run("access('calendar-admin')"),false);
assert.equal(run("nav.flatMap(x=>x[1]).filter(x=>access(x[0])).length"),5);
assert.equal(run('calendarReadable(secretEvent)'),false);
assert.equal(run('calendarReadable(shopEvent)'),false);
assert.throws(()=>run('saveCalendarForm(calForm)'),/Administrator access/);
run("calendarOpen('2027-02')");
assert.match(dialog.innerHTML,/February 2027/);
assert.match(dialog.innerHTML,/Calendar operation test/);
assert.doesNotMatch(dialog.innerHTML,/Restricted officer meeting/);
run("setDemoViewer(db.people[1].id)");
assert.equal(run('calendarReadable(shopEvent)'),true);
run("role='Leadership'");
assert.equal(run('calendarReadable(secretEvent)'),true);
assert.equal(run('calendarReadable(adminEvent)'),false);
run("role='Administrator';let weekly=saveCalendarForm({...calForm,title:'Weekly training',type:'Training',startDate:'2027-03-01',endDate:'2027-03-01',repeat:'Weekly',repeatThrough:'2027-03-15'})");
assert.equal(run('weekly.length'),3);
assert.ok(run('weekly.every(e=>e.seriesId===weekly[0].seriesId)'));
assert.equal(run("calendarIso('2027-01-01','19:00')"),'2027-01-01T19:00:00-05:00');
assert.equal(run("calendarIso('2027-07-01','19:00')"),'2027-07-01T19:00:00-04:00');
assert.throws(()=>run("calendarIso('2027-03-14','02:30')"),/daylight-saving transition/);
run("let imported={...calForm,type:'Operation',startDate:'2027-02-12',endDate:'2027-02-12',source:'Raid-Helper',externalId:'raid-1',allDay:true,status:'Scheduled'};importCalendarEvents([imported]);importCalendarEvents([{...imported,title:'Updated external operation'}])");
assert.equal(run("db.calendar.filter(e=>e.externalLinks?.some(l=>l.externalId==='raid-1')).length"),1);
assert.equal(run("db.events.filter(e=>e.date==='2027-02-12').length"),1);
assert.ok(run("publicCalendarFeed().some(e=>e.title==='Updated external operation'&&!('externalLinks' in e))"));
const beforeFailedImport = run('db.calendar.length');
assert.throws(()=>run("importCalendarEvents([{...imported,type:'Training',externalId:'raid-new'},{...imported,externalId:'raid-bad',startDate:'bad-date'}])"),/valid date range/);
assert.equal(run('db.calendar.length'),beforeFailedImport);
// Creating an operation from attendance also creates a linked calendar entry.
run("page='attendance';render()");
handlers.click({target:{closest:()=>({dataset:{act:'new-event'},disabled:false})}});
submit({date:'2027-02-19'});
assert.ok(run("db.events.some(e=>e.date==='2027-02-19'&&db.calendar.some(c=>c.id===e.calendarId))"));
assert.ok(run("publicCalendarFeed().every(e=>Object.keys(e).every(k=>['id','title','type','company','enabled','all_day','timezone','starts_at','ends_at','description'].includes(k)))"));

// The same calendar rail is rendered once on every authorized member page.
run("role='Administrator';logged=true");
for (const pageName of ['home','organization','personnel','leaderboard','shops','profile','dashboard','attendance','exams','awards','training','recruitment','admin','calendar-admin']) {
  run("go(" + JSON.stringify(pageName) + ")");
  assert.equal((app.innerHTML.match(/class="panel calendar-sidebar"/g) || []).length, 1, pageName);
  assert.match(app.innerHTML, /View calendar/);
}
run("role='Member';go('personnel')");
assert.match(app.innerHTML, /Upcoming events/);
assert.doesNotMatch(app.innerHTML, /Manage events|Restricted officer meeting|Restricted administrator meeting/);
run("role='Applicant';go('apply')");
assert.doesNotMatch(app.innerHTML, /calendar-sidebar|Upcoming events/);
run("role='Member';logged=false;render()");
assert.doesNotMatch(app.innerHTML, /calendar-sidebar|Upcoming events/);
run("logged=true;go('home')");


// Administration: editable catalog entries, safe deletion, unit rename/add,
// role mappings, audit search, CSV and persistence across a reload.
run("role='Administrator';scopeUnit='Brigade HQ';go('admin')");
assert.match(app.innerHTML,/Catalogs and organization/);
assert.match(app.innerHTML,/Integration status/);
assert.match(app.innerHTML,/Not connected/);
assert.match(app.innerHTML,/Export personnel CSV/);
run("adminCatalogChange('ranks','Standard','','Demo Specialist')");
assert.ok(run("ranks.includes('Demo Specialist')"));
run("db.people[1].rank='Demo Specialist';adminCatalogChange('ranks','Standard','Demo Specialist','Demo Senior Specialist')");
assert.equal(run('db.people[1].rank'),'Demo Senior Specialist');
assert.throws(()=>run("adminCatalogChange('ranks','Standard','Demo Senior Specialist','',true)"),/in use/);
run("adminCatalogChange('training','Core','','Demo Qualification');adminCatalogChange('awards','Support awards','','Demo Citation')");
assert.ok(run("trainings.includes('Demo Qualification')&&awardNames.includes('Demo Citation')"));
run("adminCatalogChange('awards','Support awards','Demo Citation','',true)");
assert.ok(run("!awardNames.includes('Demo Citation')"));
assert.throws(()=>run("adminCatalogChange('ranks','Standard','Recruit','Removed Recruit')"),/core item/);
run("adminOrganizationChange('Add platoon','Arca Company','','Demo')");
assert.ok(run("units.includes('Arca Company / Demo Platoon')"));
assert.deepEqual(Array.from(run("configuredBillets('Arca Company / Demo Platoon','Platoon HQ')")),['Platoon CO','Platoon XO']);

// Callsigns are aliases: set through the admin modal without changing data.
run("let originalAssignments=JSON.stringify(db.people.map(p=>[p.unit,p.squad,p.billet]));let originalAttendance=JSON.stringify(db.events);callsignEditor('Arca Company / Alpha Platoon')");
assert.match(dialog.innerHTML,/callsign-editor-group/);
assert.match(dialog.innerHTML,/name="callsign"/);
submit({elementPath:'Arca Company / Alpha Platoon',callsign:'Alor'});
run("callsignEditor('Arca Company / Alpha Platoon / Squad 4')");
submit({elementPath:'Arca Company / Alpha Platoon / Squad 4',callsign:'Corsair'});
assert.equal(run('JSON.stringify(db.people.map(p=>[p.unit,p.squad,p.billet]))===originalAssignments'),true);
assert.equal(run('JSON.stringify(db.events)===originalAttendance'),true);
assert.equal(run("displayElementLabel('Arca Company / Alpha Platoon','Squad 4')"),'Arca Company / Alor (Alpha Platoon) / Corsair (Squad 4)');
run("go('organization')");
assert.match(app.innerHTML,/Alor \(Alpha Platoon\)/);
assert.match(app.innerHTML,/Corsair \(Squad 4\)/);
assert.match(app.innerHTML,/Edit callsigns/);
run("go('personnel');filter='Corsair';render()");
assert.match(app.innerHTML,/Edited Echo/);
assert.match(app.innerHTML,/Corsair/);
run("go('personnel');filter=''");
const arcaChoices=run("elementPickerChoices(elementFilterPaths(),'Arca Company','Arca Company','filter')");
assert.match(arcaChoices,/Entire company/);
assert.match(arcaChoices,/Alor \(Alpha Platoon\) · Corsair \(Squad 4\)/);
assert.doesNotMatch(arcaChoices,/Grey Company|Kilo Company/);
// A company choice updates the secondary list and filters the directory.
node('#unit-filter-group').value='Arca Company';
handlers.change({target:{value:'Arca Company',dataset:{elementPicker:'unit-filter',pickerPart:'group'}}});
assert.equal(run('unitFilter'),'Arca Company');
assert.doesNotMatch(node('#unit-filter-element').innerHTML,/Grey Company|Kilo Company/);
handlers.change({target:{value:'Arca Company / Alpha Platoon / Squad 4',dataset:{elementPicker:'unit-filter',pickerPart:'detail'}}});
assert.equal(run('unitFilter'),'Arca Company / Alpha Platoon / Squad 4');
assert.equal(run("peopleFilter().every(p=>p.unit==='Arca Company / Alpha Platoon'&&p.squad==='Squad 4')"),true);
run("go('dashboard')");
assert.match(app.innerHTML,/dashboard-scope-group/);
assert.match(app.innerHTML,/dashboard-scope-element/);
node('#dashboard-scope-group').value='Arca Company';
handlers.change({target:{value:'Arca Company',dataset:{elementPicker:'dashboard-scope',pickerPart:'group'}}});
assert.equal(run('dashboardScope'),'Arca Company');
handlers.change({target:{value:'Arca Company / Alpha Platoon / Squad 4',dataset:{elementPicker:'dashboard-scope',pickerPart:'detail'}}});
assert.equal(run('dashboardScope'),'Arca Company / Alpha Platoon / Squad 4');
assert.match(app.innerHTML,/Alor \(Alpha Platoon\) \/ Corsair \(Squad 4\)/);
run("rolePreview()");
assert.match(dialog.innerHTML,/role-scope-group/);
assert.match(dialog.innerHTML,/name="scope"/);
run("role='Trainer';trainingModal()");
assert.match(dialog.innerHTML,/training-filter-group/);
node('#training-filter-group').value='Arca Company';
node('#training-person-search').value='';
handlers.change({target:{value:'Arca Company',dataset:{elementPicker:'training-filter',pickerPart:'group'}}});
assert.equal(run('recordElementFilters.training'),'Arca Company');
assert.doesNotMatch(node('#training-person-list').innerHTML,/Grey Company|Kilo Company/);
run("role='Administrator';go('attendance');eventIndex=db.events.findIndex(e=>e.date==='2027-01-01');render()");
assert.match(app.innerHTML,/attendance-element-/);
assert.ok(run("elementGroups(attendanceAssignmentPaths(currentEvent())).every(g=>['Kilo Company','Brigade HQ'].includes(g))"));
run("let oldOriginal=currentEvent().originalUnits[db.people[1].id];let oldRSVP=currentEvent().signups[db.people[1].id];updateActualAssignment(currentEvent(),db.people[1].id,'Kilo Company / Echo Platoon / Squad 1')");
assert.equal(run("currentEvent().actualSquads[db.people[1].id]"),'Squad 1');
assert.equal(run("currentEvent().originalUnits[db.people[1].id]===oldOriginal&&currentEvent().signups[db.people[1].id]===oldRSVP"),true);
run("let guest=db.people.find(p=>!Object.hasOwn(currentEvent().attendance,p.id));addAttendanceModal()");
assert.match(dialog.innerHTML,/walk-in-element-group/);
const guestId=run('guest.id'), guestName=run('guest.name');
submit({person:guestId+' · '+guestName,elementPath:'Kilo Company / Echo Platoon / Squad 2'});
assert.equal(run('currentEvent().actualSquads[guest.id]'),'Squad 2');
assert.equal(run('currentEvent().scheduled[guest.id]'),false);
run("role='Member';go('organization')");
assert.doesNotMatch(app.innerHTML,/Edit callsigns/);
assert.throws(()=>run("setElementCallsign('Arca Company / Alpha Platoon','Unauthorized')"),/Administrator access/);
run("role='Administrator'");

run("adminOrganizationChange('Rename platoon','Arca Company','Alpha','Alpha Test')");
assert.ok(run("units.includes('Arca Company / Alpha Test Platoon')"));
assert.equal(run("elementCallsign('Arca Company / Alpha Test Platoon')"),'Alor');
assert.equal(run("elementCallsign('Arca Company / Alpha Test Platoon / Squad 4')"),'Corsair');
assert.equal(run("elementCallsign('Arca Company / Alpha Platoon')"),'');

assert.equal(run("db.people[1].unit"),'Arca Company / Alpha Test Platoon');
assert.ok(run("db.events.some(e=>Object.values(e.originalUnits||{}).includes('Arca Company / Alpha Test Platoon'))"));
run("adminOrganizationChange('Add company','','','Demo','Tuesday')");
assert.ok(run("companies.includes('Demo Company')&&dayCompany('Tuesday')==='Demo Company'"));
assert.ok(run("catalog.elements.some(e=>e.name==='Demo Company / Warden'&&e.capacity===10)"));
assert.throws(()=>run("adminOrganizationChange('Add company','','','Duplicate Day','Friday')"),/unused operation day/);
assert.throws(()=>run("adminOrganizationChange('Remove empty platoon','Arca Company','Alpha Test','','')"),/historical records/);
run("adminOrganizationChange('Add platoon','Demo Company','','Temporary');adminOrganizationChange('Remove empty platoon','Demo Company','Temporary','','')");
assert.ok(run("!units.includes('Demo Company / Temporary Platoon')"));
assert.throws(()=>run("adminCatalogChange('awards','Support awards','','Bronze Service Star')"),/automatic/);
run("adminRoleMappingsModal()");
submit({map0:'100000000000000001',map1:'100000000000000002'});
assert.equal(run("db.discordRoleMappings.Leadership"),'100000000000000002');
run("save('Audit search test');adminAuditSearch='Audit search test'");
assert.match(run('adminAuditRows()'),/Audit search test/);
assert.doesNotMatch(run('adminAuditRows()'),/Created calendar event/);
assert.match(run('personnelCsv()'),/Demo Senior Specialist/);
assert.doesNotMatch(run('personnelCsv()'),/Discord user ID|100000000000000001/);
assert.equal(run("adminCsvCell('=1+1')"),"\"'=1+1\"");

// Scoped dashboard calculations must use actual local records, not filler data.
run("role='Leadership';scopeUnit='Arca Company';dashboardScope='';go('dashboard')");
assert.match(app.innerHTML,/Personnel strength/);
assert.match(app.innerHTML,/Vacant billets/);
assert.match(app.innerHTML,/Pending submissions/);
assert.doesNotMatch(app.innerHTML,/Five illustrative weeks/);
assert.ok(run("dashboardScopes().every(s=>s==='Arca Company'||s.startsWith('Arca Company / '))"));
assert.equal(run("dashboardMetrics('Arca Company').capacity"),66); // 3 platoons × 18, company HQ 2, Warden 10
assert.ok(run("dashboardMetrics('Arca Company').roster.every(p=>p.unit.startsWith('Arca Company / '))"));
assert.throws(()=>run("dashboardMetrics('Kilo Company')"),/jurisdiction/);
assert.equal(run("dashboardMetrics('Arca Company / Alpha Test Platoon').capacity"),18);
assert.equal(run("dashboardMetrics('Arca Company / Alpha Test Platoon / Squad 4').capacity"),4);
run("dashboardScope='Kilo Company';render()");
assert.equal(run('selectedDashboardScope()'),'Arca Company');

// Notification previews are recipient-specific. No private results, role IDs
// or applicant Discord IDs are exposed through the inbox.
run("role='Administrator';let noticePerson=db.people[1];notifyMember(noticePerson,'Private notification test','Own-only result','FTX / Exams');save()");
run("role='Member';setDemoViewer(db.people[0].id);go('home')");
assert.match(app.innerHTML,/notification-bell/);
assert.ok(run("!notificationItems().some(n=>n.title==='Private notification test')"));
assert.throws(()=>run("adminCatalogChange('ranks','Standard','','Unauthorized')"),/Administrator access/);
assert.throws(()=>run("personnelCsv()"),/Administrator access/);
run("notificationsOpen()");
assert.doesNotMatch(dialog.innerHTML,/Own-only result/);
run("setDemoViewer(noticePerson.id);render();notificationsOpen()");
assert.match(dialog.innerHTML,/Own-only result/);
assert.ok(run("notificationItems().some(n=>n.title==='Training result recorded')"));
run("let privateNoticeId=notificationItems().find(n=>n.title==='Private notification test').id;notificationOpen(privateNoticeId)");
assert.equal(run('page'),'profile');
assert.equal(run('profileTab'),'FTX / Exams');
assert.ok(run("notificationItems().find(n=>n.id===privateNoticeId).read"));
run("notificationsReadAll()");
assert.equal(run('notificationItems().filter(n=>!n.read).length'),0);
run("role='Leadership';scopeUnit='Arca Company';setDemoViewer(db.people[0].id)");
assert.ok(run("notificationItems().filter(n=>n.kind==='attendance').every(n=>{let e=db.events.find(e=>e.calendarId===n.target);return Object.keys(e.attendance).some(id=>attendanceWithin(e,id))})"));
run("role='Member';setDemoViewer(db.people[0].id)");
assert.ok(run("notificationItems().every(n=>n.kind!=='attendance'&&n.kind!=='application')"));
run("role='Recruiter';db.applications.push({notificationId:'application-test-notice',name:'Demo applicant',state:'Pending',date:calendarToday(),discordId:'999999999999999999'});notificationsOpen()");
assert.match(dialog.innerHTML,/Demo applicant/);
assert.doesNotMatch(dialog.innerHTML,/999999999999999999/);
run("role='Member';save()");
assert.ok(run("JSON.parse(localStorage.getItem('sob-demo-v1')).adminCatalog.companies.some(c=>c.name==='Demo Company')"));
// Lifecycle: preserve history and identity, release billets, enforce scope, restore safely.
run("role='Administrator';scopeUnit='Brigade HQ';let former=activePeople().find(p=>p.unit.includes('Alpha Test Platoon')&&p.billet!=='Unbilleted');let prior=serviceSnapshot(former);let oldEvents=JSON.stringify(db.events);let oldScores=JSON.stringify(db.operationScores);let oldQualifications=JSON.stringify(former.quals);let oldAwards=JSON.stringify(former.awards);");
assert.ok(run("former.serviceHistory.some(r=>r.kind==='Enlistment')"));
run("former.rank='Trooper';recordPersonnelChanges(former, prior, 'Demotion');former.rank=prior.rank");
assert.ok(run("former.serviceHistory.some(r=>r.kind==='Demotion')"));
run("archivePersonModal(former.id)");
assert.match(dialog.innerHTML,/Archive member/);
submit({disposition:'Retired',reason:'Private lifecycle test'});
assert.ok(run("isArchived(former)&&former.status==='Retired'"));
assert.ok(run("!activePeople().includes(former)"));
assert.equal(run("JSON.stringify(db.events)"),run("oldEvents"));
assert.equal(run("JSON.stringify(db.operationScores)"),run("oldScores"));
assert.equal(run("JSON.stringify(former.quals)"),run("oldQualifications"));
assert.equal(run("JSON.stringify(former.awards)"),run("oldAwards"));
assert.ok(run("availableBillets(former.unit,former.squad).includes(former.billet)"));
assert.ok(run("!requiredForDay(former,'Saturday')"));
run("go('archive')");
assert.match(app.innerHTML,/Archived personnel/);
assert.ok(app.innerHTML.includes(run("former.name")));
run("selected=former.id;page='profile';profileTab='Service history';render()");
assert.match(app.innerHTML,/Private lifecycle test/);
run("role='Member';setDemoViewer(db.people.find(p=>p.id!==former.id).id);render()");
assert.match(app.innerHTML,/archived record is restricted/);
assert.equal(run("access('archive')"),false);
assert.equal(run("restorePerson(former)"),false);
run("role='Leadership';scopeUnit='Kilo Company'");
assert.equal(run("canManageArchive(former)"),false);
assert.equal(run("restorePerson(former)"),false);
run("role='Administrator';scopeUnit='Brigade HQ';let originalSlot=catalog.elements.find(e=>e.name===slotElement(former.unit,former.squad)).slots.find(s=>s.billets.includes(former.billet));let placeholders=[];while(availableBillets(former.unit,former.squad).includes(former.billet)){let placeholder={...structuredClone(former),id:'life-test-'+placeholders.length,name:'Replacement',status:'Active',archive:undefined};db.people.push(placeholder);placeholders.push(placeholder)}");
assert.equal(run("restorePerson(former)"),true);
assert.equal(run("former.billet"),'Unbilleted');
assert.equal(run("former.status"),'Active');
assert.ok(run("former.serviceHistory.some(r=>r.kind==='Restored to service')"));
assert.ok(run("former.serviceHistory.some(r=>r.privateNote==='Private lifecycle test')"));
run("db.people=db.people.filter(p=>!placeholders.includes(p));archivePerson(former,'Discharged','Persistence test');save()");
// Preserve in-progress data and reopen the new step; do not reopen submitted applications.
run("let oldDraft={kind:'New',state:'Pending',step:5,name:'Migration example',spec:'JT'};let oldSubmitted={kind:'New',state:'Pending',step:5,submitted:true};db.applications.push(oldDraft,oldSubmitted);initializeRecruitment()");
assert.equal(run("oldDraft.step"),3);
assert.equal(run("oldDraft.spec"),'JT');
assert.equal(run("oldSubmitted.submitted"),true);
assert.equal(run("oldSubmitted.step"),5);
run("db.applications=db.applications.filter(a=>a!==oldDraft&&a!==oldSubmitted)");
// Recruitment wizard: duplicates, all six steps, recruiter finalization, and returning account.
run("role='Applicant';applicantIdentity=newApplicantId;go('apply');recruitmentStart('New')");
assert.equal(run("submitRecruitmentStep({name:db.people[0].name,number:'9001',day:'Friday',spec:'ARC'})"),false);
assert.equal(run("submitRecruitmentStep({name:'Unique Recruit',number:db.people[0].id,day:'Friday',spec:'ARC'})"),false);
assert.equal(run("submitRecruitmentStep({name:'Unique Recruit',number:'9001',day:'Friday',spec:'ARC'})"),true);
assert.match(app.innerHTML,/6 PM ET/);
assert.equal(run("submitRecruitmentStep({age:'on',conflict:'on'})"),false);
assert.equal(run("submitRecruitmentStep({age:'on',conflict:'on',available:'on'})"),true);
assert.match(app.innerHTML,/Step 3 of 6/);
assert.match(app.innerHTML,/Basic Training 1/);
assert.match(app.innerHTML,/Basic Training 2/);
assert.match(app.innerHTML,/All core training/);
assert.match(app.innerHTML,/Medical/);
assert.match(app.innerHTML,/Demolitions/);
assert.match(app.innerHTML,/ARC specialization training/);
assert.match(app.innerHTML,/VCT/);
assert.match(app.innerHTML,/ARC FTX/);
assert.match(app.innerHTML,/ARC Exam/);
assert.doesNotMatch(app.innerHTML,/Commando Exam|Jumptrooper Exam/);
assert.equal(run("submitRecruitmentStep({})"),false);
assert.equal(run("submitRecruitmentStep({progression:'on'})"),true);
assert.match(app.innerHTML,/Step 4 of 6/);
assert.equal(run("submitRecruitmentStep({signup:'on',training:'on',knowledge:'on'})"),true);
assert.ok(run("specializationRequirements('RC').specialization.includes('Commando')"));
assert.ok(run("specializationRequirements('JT').specialization.includes('Jumptrooper')"));
assert.ok(run("['ARC','RC','JT'].every(spec=>specializationRequirements(spec).core.length===catalog.trainingGroups.find(g=>g.name==='Core').values.length)"));
assert.match(run("recruitmentProgression({spec:'RC'})"),/Commando FTX/);
assert.match(run("recruitmentProgression({spec:'JT'})"),/Jumptrooper Exam/);
assert.match(run("recruitmentProgression({spec:'Warden'})"),/Warden career path/);
const wardenMarkup=run("recruitmentProgression({spec:'Warden'})");
for (const requirement of ['Basic Training 1','Basic Training 2','Medical','Demolitions','Detachment','RTO','Pilot Training Phase 1','Pilot Training Phase 2','Billeted into Warden']) assert.ok(wardenMarkup.includes(requirement),requirement);
assert.doesNotMatch(wardenMarkup,/Field Training Exercise|ARC Exam|Commando Exam|Jumptrooper Exam|All core training|VCT/);
assert.equal(run("progressionStages('Warden').length"),4);
assert.equal(run("Object.values(wardenRequirements()).flat().length"),8);
assert.ok(run("Object.values(wardenRequirements()).flat().every(t=>trainings.includes(t))"));
run("let wardenCandidate={id:'test-warden',preferredSpec:'Warden',unit:'Unassigned',squad:'',billet:'Unbilleted',status:'Active',quals:[],ftx:[],exams:[]};");
assert.equal(run("mayEnterWarden(wardenCandidate,'Arca Company / Warden','Trooper')"),false);
run("wardenCandidate.quals=Object.values(wardenRequirements()).flat()");
assert.equal(run("mayEnterWarden(wardenCandidate,'Arca Company / Warden','Trooper')"),true);
assert.match(run("specializationProgress(wardenCandidate)"),/eligible for Warden billeting/);
run("wardenCandidate.unit='Arca Company / Warden';wardenCandidate.billet='Trooper'");
assert.match(run("specializationProgress(wardenCandidate)"),/Qualified/);
assert.doesNotMatch(run("specializationProgress(wardenCandidate)"),/Squad FTX|Passing exam/);
run("let legacyPilotGroups=[{name:'Detachment',values:['Pilot Theory','Pilot Practical','Fixed Wing']}];migrateWardenTrainingCatalog(legacyPilotGroups)");
assert.ok(run("legacyPilotGroups.some(g=>g.values.includes('Pilot Training Phase 1')&&g.values.includes('Pilot Training Phase 2'))"));
assert.ok(run("legacyPilotGroups.some(g=>g.values.includes('Fixed Wing'))"));
run("let legacyQuals=[...db.people[0].quals];db.people[0].quals.push('Pilot Theory','Pilot Practical');initializeRecruitment()");
assert.ok(run("db.people[0].quals.includes('Pilot Training Phase 1')&&db.people[0].quals.includes('Pilot Training Phase 2')&&!db.people[0].quals.includes('Pilot Theory')"));
run("db.people[0].quals=legacyQuals");

assert.equal(run("submitRecruitmentStep({discord:'on'})"),true);
assert.equal(run("submitRecruitmentStep({source:'Friends',sourceDetail:''})"),false);
assert.equal(run("submitRecruitmentStep({source:'Friends',sourceDetail:'A friend'})"),true);
assert.equal(run("db.people.some(p=>p.id==='9001')"),false);
run("let newApp=applicantApplication();role='Recruiter';go('recruitment');reviewApplication(db.applications.indexOf(newApp))");
submit({decision:'Accepted',verified:'on',notes:'Verified'});
assert.equal(run("newApp.state"),'Accepted');
assert.ok(run("newApp.progressionAcknowledged"));
assert.match(run("specializationProgress(db.people.find(p=>p.id==='9001'))"),/Core training/);
assert.match(run("specializationProgress(db.people.find(p=>p.id==='9001'))"),/ARC Exam/);
assert.ok(run("db.people.some(p=>p.id==='9001'&&p.rank==='Recruit'&&p.unit==='Unassigned'&&p.preferredSpec==='ARC'&&p.preferredDay==='Friday')"));
run("let recruitPerson=db.people.find(p=>p.id==='9001');role='Applicant';applicantIdentity=former.discordId;go('apply');recruitmentStart('Returning')");
assert.equal(run("submitRecruitmentStep({previousName:former.name,previousNumber:former.id,previousRank:former.rank,previousAssignment:'Former unit',leaving:'Break',returning:'Ready',day:'Saturday'})"),true);
run("let returnApp=applicantApplication();role='Recruiter'");
assert.equal(run("manageApplication(returnApp)"),false);
assert.equal(run("finalizeReturningRecruit(returnApp)"),false);
run("role='Leadership';scopeUnit='Brigade HQ';reviewApplication(db.applications.indexOf(returnApp))");
submit({decision:'Accepted',verified:'on',notes:'Approved'});
assert.equal(run("returnApp.state"),'Accepted');
assert.ok(run("!isArchived(former)"));
run("role='Administrator';archivePerson(former,'Discharged','Persistence test')");

// Reserve approval and separation; unbilleted recruits remain in compliance.
run("role='Leadership';scopeUnit='Kilo Company'");
assert.equal(run("reserveChange(recruitPerson,true)"),false);
run("role='Administrator';scopeUnit='Brigade HQ'");
assert.equal(run("reserveChange(recruitPerson,true)"),true);
assert.ok(run("isReservist(recruitPerson)&&!isUnbilleted(recruitPerson)"));
assert.equal(run("requiredForDay(recruitPerson,'Friday')"),false);
run("go('organization')");
assert.match(app.innerHTML,/Unbilleted personnel/);
assert.match(app.innerHTML,/>Reserves</);
assert.equal(run("reserveChange(recruitPerson,false)"),true);
assert.ok(run("isUnbilleted(recruitPerson)&&!isReservist(recruitPerson)"));

// Explicit imported absent/declined RSVP counts even if not on attendance roster.
run("let complianceOp=makeEvent({date:'2025-01-03'}); syncRoster(complianceOp,[{discordId:recruitPerson.discordId,signup:'Declined'}],true);db.events.push(complianceOp)");
assert.equal(run("signupResponses(recruitPerson,'2025-01')"),1);
assert.ok(run("!Object.hasOwn(complianceOp.attendance,recruitPerson.id)"));
run("syncRoster(complianceOp,[{discordId:recruitPerson.discordId,signup:'Declined'}],true)");
assert.equal(run("signupResponses(recruitPerson,'2025-01')"),1);
run("syncRoster(complianceOp,[{discordId:recruitPerson.discordId,signup:'No response'}],true)");
assert.equal(run("signupResponses(recruitPerson,'2025-01')"),0);

// Controlled historical ledger: two strikes, compliant month resets, 3-strike flag;
// reserve month does not add or clear strikes, missing input blocks escalation.
run("let testOldEvents=db.events;let testOldCoverage=db.complianceCoverage;db.events=[];db.complianceCoverage={};let policyPerson={...recruitPerson,joined:'2024-01-01',reservePeriods:[],serviceHistory:[]};function monthFixture(m,n){db.complianceCoverage[m]={complete:true};for(let i=1;i<=n;i++)db.events.push({date:m+'-0'+i,importedResponses:{[policyPerson.id]:'Declined'}})};monthFixture('2025-01',2);monthFixture('2025-02',1);monthFixture('2025-03',3);monthFixture('2025-04',2);monthFixture('2025-05',1);monthFixture('2025-06',0)");
assert.equal(run("complianceRecord(policyPerson,'2025-03-01').strikes"),2);
assert.equal(run("complianceRecord(policyPerson,'2025-04-01').strikes"),0);
assert.equal(run("complianceRecord(policyPerson,'2025-07-01').strikes"),3);
assert.equal(run("complianceAction(3)"),'Removal review');
run("policyPerson.reservePeriods=[{start:'2025-05-01',end:'2025-05-31'}]");
assert.equal(run("complianceRecord(policyPerson,'2025-07-01').strikes"),2);
run("policyPerson.reservePeriods=[];delete db.complianceCoverage['2025-05']");
assert.equal(run("complianceRecord(policyPerson,'2025-07-01').strikes"),1);
assert.equal(run("complianceRecord(policyPerson,'2025-07-01').unresolved"),'2025-05');
run("monthFixture('2025-07',3)");
assert.equal(run("complianceRecord(policyPerson,'2025-08-01').strikes"),0);
// Automatic closure without certification requires every expected event snapshot.
run("db.events=[];db.complianceCoverage={};for(let dt=new Date('2025-08-01T12:00:00Z');dt.toISOString().slice(0,7)==='2025-08';dt.setUTCDate(dt.getUTCDate()+1)){let d=dt.toISOString().slice(0,10);if(Object.values(companyDays).includes(weekday(d)))db.events.push({date:d,rsvpSnapshotComplete:true,importedResponses:{}})}");
assert.equal(run("autoCompleteMonth('2025-08')"),true);
run("db.events[0].rsvpSnapshotComplete=false");
assert.equal(run("autoCompleteMonth('2025-08')"),false);
run("db.events=testOldEvents;db.complianceCoverage=testOldCoverage;go('dashboard')");
assert.match(app.innerHTML,/Monthly sign-up compliance &amp; strikes/);
assert.match(app.innerHTML,/Confirm monthly data/);
run("role='Member';go('dashboard')");
assert.doesNotMatch(app.innerHTML,/Monthly sign-up compliance &amp; strikes/);
run("role='Administrator';save()");
// New script context restores the saved catalog before personnel migration.
const reload = vm.createContext({...ctx});
loadDemoScripts(reload);
assert.equal(vm.runInContext("db.people[1].rank",reload),'Demo Senior Specialist');
assert.ok(vm.runInContext("companies.includes('Demo Company') && units.includes('Arca Company / Alpha Test Platoon')",reload));
assert.equal(vm.runInContext("elementCallsign('Arca Company / Alpha Test Platoon / Squad 4')",reload),'Corsair');
assert.ok(vm.runInContext("db.people.some(p=>p.archive?.reason==='Persistence test'&&p.serviceHistory.some(r=>r.kind==='Restored to service'))",reload));

console.log('PASS: awards and training no-scroll layouts, separate FTX history search, CO/XO and company staff billets, date-based attendance, guests, warning indicator, multi-shop memberships and teams, role restriction, ORBAT, Warden HQ and section capacity, batch training notes, leaderboard, calendar visibility, recurring events, attendance links, public export, external import deduplication, persistent calendar rail, admin catalog/organization persistence, scoped dashboard, private notifications, dependent element selectors and persistent callsigns, personnel lifecycle, restricted archives, vacant billet restoration and archive persistence, recruitment wizard, returning member identity, command reserves, RSVP coverage and automatic strikes.');

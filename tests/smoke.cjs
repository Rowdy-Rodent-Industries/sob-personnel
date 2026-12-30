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
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
for (const [, src] of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/g)) {
  vm.runInContext(fs.readFileSync(path.join(root, src), 'utf8'), ctx, { filename: src });
}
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
assert.match(dialog.innerHTML, /person-company/);
assert.match(dialog.innerHTML, /person-platoon/);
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
node('#person-company').value = 'Arca Company';
node('#person-platoon').value = 'Alpha Platoon';
node('#person-squad').value = 'Squad 4';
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
assert.doesNotMatch(app.innerHTML, /Grey Company \/ Sierra Platoon<\/option>/);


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
node('#person-company').value = 'Warden HQ';
node('#person-platoon').value = '';
node('#person-squad').value = '';
handlers.change({target: {id: 'person-company', dataset: {}}});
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

console.log('PASS: awards and training no-scroll layouts, separate FTX history search, CO/XO and company staff billets, date-based attendance, guests, warning indicator, multi-shop memberships and teams, role restriction, ORBAT, Warden HQ and section capacity, batch training notes, leaderboard, calendar visibility, recurring events, attendance links, public export, external import deduplication.');

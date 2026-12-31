'use strict';

// Demo identity only; production must derive this from Discord OAuth.
const newApplicantId = '100000000000099999';
let applicantIdentity = sessionStorage.getItem('sob-applicant-identity') || newApplicantId;
const recruitmentSpecs = ['ARC','RC','JT','Warden'];
// Existing Pilot Theory/Practical records are the two pilot phases.
const pilotPhaseAliases = {'Pilot Theory':'Pilot Training Phase 1','Pilot Practical':'Pilot Training Phase 2'};

function wardenRequirements() {
  return {
    basic:['Basic Training 1','Basic Training 2'],
    support:['Medical','Demolitions','Detachment','RTO'],
    pilot:['Pilot Training Phase 1','Pilot Training Phase 2']
  };
}

function isWardenUnit(unit) { return unit==='Warden HQ' || String(unit||'').endsWith(' / Warden'); }
function wardenBilletHeld(p) { return isWardenUnit(p.unit) && !isUnbilleted(p) && !isReservist(p) && !isArchived(p); }
function missingWardenTraining(p) {
  return Object.values(wardenRequirements()).flat().filter(t=>!(p.quals||[]).includes(t));
}
function mayEnterWarden(p,unit,billet) {
  // Existing Warden personnel can retain/transfer their appointment; new
  // placements require the complete training pathway.
  return !isWardenUnit(unit) || billet==='Unbilleted' || wardenBilletHeld(p) || missingWardenTraining(p).length===0;
}

function migrateWardenTrainingCatalog(groups) {
  for (const group of groups) group.values=[...new Set(group.values.map(t=>pilotPhaseAliases[t]||t))];
  const requiredGroups=[
    ['Basic Training',wardenRequirements().basic],
    ['Core',['Medical','Demolitions','RTO']],
    ['Detachment',['Detachment',...wardenRequirements().pilot]]
  ];
  for (const [name,requirements] of requiredGroups) {
    let group=groups.find(g=>g.name===name);
    if (!group) {group={name,values:[]};groups.push(group);}
    for (const t of requirements) if (!groups.some(g=>g.values.includes(t))) group.values.push(t);
  }
}

const recruitmentSources = ['Reddit','Mod Discord','Allied Discord','Friends','Instagram','YouTube','TikTok','Steam','Other'];
const defaultRecruitmentContent = {
  progression:'You enter SOB as an unbilleted Recruit. Complete the following milestones in order to earn your specialization.',
  signup:'Respond to at least three operations every month in Raid-Helper. Absence counts. First noncompliant month: check-in; second: warning; third: command removal review. A compliant month clears strikes. Approved reserves are exempt.',
  training:'The required training for your chosen specialization is listed in the previous step. Other training is available as you progress.',
  knowledge:'Review the Constitution, Kit Guide and other unit policies in the knowledge base.',
  knowledgeUrl:'',
  discord:'Walk through the Discord server with your recruiter: announcements, operation sign-ups, relevant channels, and how to communicate with the unit.',
  requirements:{ARC:[],RC:[],JT:[]}
};

function initializeRecruitment() {
  db.recruitmentContent ??= structuredClone(defaultRecruitmentContent);
  const content=db.recruitmentContent;
  // Preserve admin customizations, but migrate the old generic defaults.
  if (content.progression==='Complete BCT 1 and 2, required specialization trainings and VCT, obtain a billet, pass your squad FTX, then pass the specialization exam.') content.progression=defaultRecruitmentContent.progression;
  if (content.training==='Complete both BCTs, the required specialization training and VCT. Other available training is listed below.') content.training=defaultRecruitmentContent.training;
  for (const p of db.people) if (p.quals?.some(t=>pilotPhaseAliases[t])) {
    p.quals=[...new Set(p.quals.map(t=>pilotPhaseAliases[t]||t))];
  }
  content.requirements ??= structuredClone(defaultRecruitmentContent.requirements);
  for (const spec of Object.keys(content.requirements)) content.requirements[spec]=[...new Set(content.requirements[spec].map(t=>pilotPhaseAliases[t]||t))];
  for (const spec of ['ARC','RC','JT']) content.requirements[spec] ??= [];
  for (const a of db.applications) {
    a.kind ??= 'New';
    if (a.state === 'Review') a.state = 'Pending';
    if (a.state === 'Pending' && !a.step) a.step = 1;
    if (a.kind==='New' && a.state==='Pending' && !a.submitted && a.wizardVersion!==2) {
      // In-progress applicants revisit the new dedicated progression page.
      a.step=Math.min(a.step,3);
      a.wizardVersion=2;
    }
    if (a.kind==='New' && a.spec==='Warden' && a.state==='Pending' && !a.submitted && !a.wardenPathV1) {
      a.step=Math.min(a.step,3);
      a.progressionAcknowledged=false;
      a.wardenPathV1=true;
    }
  }
}

function recruitmentAccess() { return hasRole('Recruiter') || brigadeCommand(); }
function manageApplication(a) { return recruitmentAccess() && (a.kind !== 'Returning' || brigadeCommand()); }
function applicantApplication() { return db.applications.find(a=>a.discordId===applicantIdentity); }
function normalizeName(s) { return String(s || '').trim().toLowerCase(); }
function checkRecruitIdentity(name, number, discordId) {
  const errors = [];
  if (!String(name || '').trim() || name.trim().length > 40) errors.push('Enter a name of 1–40 characters.');
  if (!/^\d{4}$/.test(String(number || ''))) errors.push('Personnel number must contain exactly four digits.');
  if (activePeople().some(p=>normalizeName(p.name)===normalizeName(name))) errors.push('That name is already used by an active member.');
  if (db.people.some(p=>String(p.id)===String(number))) errors.push('That personnel number is already reserved by a personnel record.');
  if (db.people.some(p=>p.discordId===discordId)) errors.push('This Discord identity already has a personnel record. Use the returning member path if archived.');
  if (db.applications.some(a=>a.discordId!==discordId && a.state==='Pending' && a.kind==='New' &&
      (normalizeName(a.name)===normalizeName(name) || String(a.number)===String(number)))) errors.push('A pending application has reserved that name or number.');
  return errors;
}

function operationTimes() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York';
  // Use the actual next local Eastern operation date; US DST is handled by
  // deriving Eastern offset for that date before formatting in browser zone.
  const today = new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const val = type=>today.find(p=>p.type===type).value;
  const base = new Date(val('year')+'-'+val('month')+'-'+val('day')+'T12:00:00Z');
  return '<p class="small muted">Your browser time zone: '+esc(zone)+'</p>'+table(['Operation (Eastern)','Your local time'], [
    ['Friday',5,18,'6 PM'],['Saturday',6,13,'1 PM'],['Sunday',0,19,'7 PM']
  ].map(([day,dow,hour,label])=>{
    const d = new Date(base); d.setUTCDate(d.getUTCDate()+((dow-d.getUTCDay()+7)%7));
    const stamp = new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate(),hour));
    const eastern = Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',hourCycle:'h23'}).format(stamp));
    stamp.setUTCHours(stamp.getUTCHours()+hour-eastern);
    return [esc(day+' · '+label+' ET'),esc(new Intl.DateTimeFormat('en-US',{timeZone:zone,weekday:'long',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(stamp))];
  }));
}

function recruitmentStart(kind) {
  if (role !== 'Applicant' || applicantApplication() || !['New','Returning'].includes(kind)) return;
  const member=db.people.find(p=>p.discordId===applicantIdentity);
  if ((kind==='New' && member) || (kind==='Returning' && !isArchived(member))) {
    toast(kind==='New'?'This identity already has a dossier. Use Returning member if archived.':'Select an archived demo identity to test a returning member.');return;
  }
  db.applications.push({kind,discordId:applicantIdentity,notificationId:'application-'+crypto.randomUUID(),state:'Pending',date:calendarToday(),step:1,wizardVersion:2});
  save();
}

function recruitmentCheck(label,name,checked=false) {
  return '<label class="checkrow"><input type="checkbox" required name="'+esc(name)+'" '+(checked?'checked':'')+'>'+esc(label)+'</label>';
}

function safeKnowledgeLink(url) {
  try { const u = new URL(url); return u.protocol==='https:' ? u.href : ''; } catch { return ''; }
}

// Single source of truth shared by recruitment and dossier progression.
// The required Core category is dynamic so newly added core training appears
// immediately. Command may add further requirements but cannot deselect these.
function specializationRequirements(spec) {
  if (spec==='Warden') {
    const r=wardenRequirements();
    return {track:null,basic:r.basic,core:r.support,specialization:r.pilot};
  }
  const track=tracks.find(t=>t.code===spec);
  const basic=['Basic Training 1','Basic Training 2'];
  const core=[...(catalog.trainingGroups.find(g=>g.name==='Core')?.values || [])];
  const mandatory=track ? [track.name,'VCT'] : [];
  const additional=track ? [...new Set(db.recruitmentContent.requirements?.[spec] || [])]
    .filter(t=>trainings.includes(t)&&![...basic,...core,...mandatory].includes(t)) : [];
  return {track,basic,core,specialization:[...mandatory,...additional]};
}

function progressionStages(spec) {
  const r=specializationRequirements(spec);
  if (spec==='Warden') return [
    {title:'Basic Combat Training',description:'Complete both BCT courses first.',items:r.basic},
    {title:'Required Warden training',description:'Complete all four required support qualifications.',items:r.core},
    {title:'Pilot training',description:'Complete both phases of pilot training.',items:r.specialization},
    {title:'Billeted into Warden',description:'Once all required training is complete, you may be billeted into Warden.',items:[]}
  ];
  if (!r.track) return [];
  return [
    {title:'Basic Combat Training',description:'Complete both BCT courses first.',items:r.basic},
    {title:'All core training',description:'Complete every core qualification listed below.',items:r.core},
    {title:spec+' specialization training',description:'Complete your chosen specialization training and VCT.',items:r.specialization},
    {title:'Billeted into a squad',description:'Until then, you remain unbilleted.',items:[]},
    {title:'Field Training Exercise (FTX)',description:'Complete and pass your specialization FTX with your assigned squad.',items:[r.track.ftx]},
    {title:'Passing exam',description:'After passing the FTX, pass the specialization exam to become fully qualified.',items:[r.track.exam]}
  ];
}

function recruitmentProgression(a) {
  const stages=progressionStages(a.spec);
  const warden=a.spec==='Warden';
  if (!stages.length) return '<p>Select a career path first.</p>';
  return '<div class="recruit-path-intro"><h3>'+esc(warden?'Warden career path':a.spec+' qualification pathway')+'</h3><p>'+esc(warden?'You enter SOB as an unbilleted Recruit. Complete these eight required trainings before joining Warden.':db.recruitmentContent.progression)+'</p><p class="small muted">These are requirements you complete after joining, not prerequisites for submitting this application.</p></div>'+
    '<ol class="recruit-progression">'+stages.map((stage,i)=>'<li><span class="recruit-stage-number">'+(i+1)+'</span><div><h3>'+esc(stage.title)+'</h3><p>'+esc(stage.description)+'</p>'+
      (stage.items.length?'<ul class="recruit-required-list">'+stage.items.map(t=>'<li>'+esc(t)+'</li>').join('')+'</ul>':'')+'</div></li>').join('')+'</ol>'+
    '<div class="recruit-finish"><strong>'+esc(warden?'Warden progression complete':'Fully specialized · '+a.spec)+'</strong><p>'+esc(warden?'All required training completed and billeted into Warden. No FTX or passing exam is required.':'All required training, billeting, FTX and passing exam milestones completed.')+'</p></div>'+
    recruitmentCheck(warden?'I understand the Warden training and billeting requirements.':'I understand the full progression required to earn my specialization.','progression',!!a.progressionAcknowledged);
}

function newApplicationFields(a) {
  const c=db.recruitmentContent;
  if (a.step===1) return fld('Desired name','name',a.name || '')+
    '<label class="field">Desired four-digit personnel number<input required name="number" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" value="'+esc(a.number||'')+'"></label>'+
    '<p id="recruit-identity-warning" class="small muted" aria-live="polite">Name and number are checked against the personnel register.</p>'+
    sel('Intended operation day','day',['Friday','Saturday','Sunday'],a.day)+sel('Intended specialization','spec',recruitmentSpecs,a.spec);
  if (a.step===2) return '<h3>Operation times</h3>'+operationTimes()+
    recruitmentCheck('I am at least 16 years old.','age')+
    recruitmentCheck('I do not share my intended billet day with another unit.','conflict')+
    recruitmentCheck('I am able to participate in operations on my chosen day.','available');
  if (a.step===3) return recruitmentProgression(a);
  if (a.step===4) return [
    ['Monthly Raid-Helper sign-ups and strikes','signup'],
    ['Training requirements','training'],['Knowledge base: Constitution, Kit Guide and policies','knowledge']
  ].map(([label,key])=>'<section class="recruit-orientation"><h3>'+esc(label)+'</h3><p>'+esc(c[key])+'</p>'+
    (key==='training'?'<p class="small muted">Other available training: '+esc(trainings.filter(t=>!Object.values(specializationRequirements(a.spec)).filter(Array.isArray).flat().includes(t)).join(', ') || 'None')+'</p>':'')+
    (key==='knowledge'?(safeKnowledgeLink(c.knowledgeUrl)?'<p><a href="'+esc(safeKnowledgeLink(c.knowledgeUrl))+'" target="_blank" rel="noopener">Open knowledge base</a></p>':'<p class="small muted">Knowledge base link awaiting administrator configuration.</p>'):'')+
    recruitmentCheck('I have reviewed and understand this section.',key)+'</section>').join('');
  if (a.step===5) return '<h3>Discord orientation</h3><p>'+esc(c.discord)+'</p>'+
    recruitmentCheck('I have completed the recruiter-led Discord walkthrough.','discord');
  return sel('Where did you hear about SOB?','source',recruitmentSources,a.source)+
    '<div id="referral-detail" '+(!['Friends','Other'].includes(a.source)?'hidden':'')+'><label class="field">Friend’s name / Other source<input name="sourceDetail" maxlength="120" value="'+esc(a.sourceDetail||'')+'"></label></div>';
}

function apply() {
  const a=applicantApplication();
  const demoIdentities = db.people.filter(p=>p.discordId && (isArchived(p) || db.applications.some(a=>a.discordId===p.discordId&&a.kind==='Returning')));
  const heading=head('Apply to SOB','Guided recruitment · Demo identity, no real Discord connection.')+
    '<div class="toolbar"><label>Demo applicant identity <select id="applicant-identity">'+elementOption(newApplicantId,'New Discord account',applicantIdentity)+
    demoIdentities.map(p=>elementOption(p.discordId,'Former member account · '+p.name,applicantIdentity)).join('')+
    '</select></label><span class="small muted">Production uses the authenticated Discord ID.</span></div>';
  if (!a) {
    return heading+panel('Membership application','<div class="actions">'+
      btn('New member','recruit-start:New','primary')+btn('Returning member','recruit-start:Returning')+'</div>');
  }
  if (a.state!=='Pending' || a.submitted) return heading+panel('Application status','<h3>'+esc(a.name || a.previousName || 'Membership request')+'</h3><p>'+status(a.state)+'</p>'+
    '<p class="muted">'+esc(a.state==='Accepted'?'Accepted. Your member portal is available.':a.state==='Denied'?'This request was closed. Contact recruitment if you need assistance.':'Your completed request is awaiting approval.')+'</p>'+
    (a.state==='Accepted'?btn('Enter member portal','enter-member','primary'):''));
  const fields=a.kind==='Returning' ? fld('Previous name','previousName',a.previousName||'')+fld('Previous personnel number','previousNumber',a.previousNumber||'')+
    fld('Previous rank','previousRank',a.previousRank||'')+fld('Previous assignment','previousAssignment',a.previousAssignment||'')+
    '<label class="field">Reason for leaving<textarea required name="leaving"></textarea></label><label class="field">Reason for returning<textarea required name="returning"></textarea></label>'+
    sel('Preferred operation day','day',['Friday','Saturday','Sunday']) :
    newApplicationFields(a);
  const step=a.kind==='Returning'?'Return request':'Step '+a.step+' of 6 · '+['Personnel information','Eligibility','Specialization progression','Unit orientation','Discord orientation','Recruitment source'][a.step-1];
  return heading+panel(step,'<p>'+status('Pending')+'</p><form id="application-form">'+fields+
    '<div class="actions">'+(a.kind==='New'&&a.step>1?btn('Previous','recruit-back'):'')+
    '<button class="btn primary" type="submit">'+(a.kind==='Returning'||a.step===6?'Submit for approval':'Continue')+'</button>'+
    '</div></form>');
}

// Switch demo accounts without deleting their pending application.
function applicantSwitch() { applicantIdentity=newApplicantId; sessionStorage.setItem('sob-applicant-identity',applicantIdentity); go('apply'); }

function submitRecruitmentStep(f) {
  const a=applicantApplication();
  if (role!=='Applicant'||!a||a.state!=='Pending'||a.submitted) return false;
  if (a.kind==='Returning') {
    const p=db.people.find(p=>p.discordId===a.discordId&&isArchived(p));
    if (!p || String(p.id)!==String(f.previousNumber) || normalizeName(p.name)!==normalizeName(f.previousName)) {
      toast('No archived dossier matches this Discord identity, name and number. Contact command.'); return false;
    }
    if (!f.previousRank?.trim()||!f.previousAssignment?.trim()||!f.leaving?.trim()||!f.returning?.trim()||!['Friday','Saturday','Sunday'].includes(f.day)) return false;
    Object.assign(a,{...f,name:p.name,personId:p.id,submitted:true});
  } else if (a.step===1) {
    const errors=checkRecruitIdentity(f.name,f.number,a.discordId);
    if (errors.length) {toast(errors.join(' '));return false;}
    if (!['Friday','Saturday','Sunday'].includes(f.day)||!recruitmentSpecs.includes(f.spec)) return false;
    if (a.spec!==f.spec) a.progressionAcknowledged=false;
    Object.assign(a,{name:f.name.trim(),number:f.number,day:f.day,spec:f.spec,step:2});
  } else if (a.step===2) {
    if (!f.age||!f.conflict||!f.available) return false;
    a.eligibility=true;a.step=3;
  } else if (a.step===3) {
    if (!f.progression) return false;
    a.progressionAcknowledged=true;a.step=4;
  } else if (a.step===4) {
    if (!['signup','training','knowledge'].every(k=>f[k])) return false;
    a.orientation=true;a.step=5;
  } else if (a.step===5) {
    if (!f.discord) return false;
    a.discordOrientation=true;a.step=6;
  } else {
    if (!recruitmentSources.includes(f.source)||(['Friends','Other'].includes(f.source)&&!f.sourceDetail?.trim())) {toast('Enter the referral details.');return false;}
    if (!a.eligibility||!a.progressionAcknowledged||!a.orientation||!a.discordOrientation) return false;
    a.source=f.source;a.sourceDetail=f.sourceDetail?.trim()||'';a.submitted=true;
  }
  save(a.submitted?'Membership request submitted':undefined);
  return true;
}

function recruitment() {
  const list=db.applications.filter(manageApplication);
  const accepted=list.filter(a=>a.kind==='New'&&a.state==='Accepted');
  return head('Recruitment','New member onboarding and command reinstatement requests.',brigadeCommand()?btn('Edit orientation content','recruit-config'): '')+
    '<div class="grid kpis">'+kpi('Pending',list.filter(a=>a.state==='Pending').length,'Including in-progress')+
    kpi('Accepted',list.filter(a=>a.state==='Accepted').length,'Completed')+kpi('Closed',list.filter(a=>a.state==='Denied').length,'Denied')+'</div>'+
    panel('Applications',table(['Applicant','Type','Preferred day','Specialization','Status','Progress',''],list.map(a=>[
      esc(a.name||'Unnamed applicant'),esc(a.kind),esc(a.day||'—'),esc(a.spec||'—'),status(a.state),
      esc(a.submitted?'Complete':a.state==='Pending'?'Step '+(a.step||1):'Closed'),btn('Review','review-application:'+db.applications.indexOf(a))
    ])))+panel('Recruitment sources',table(['Source','Accepted new members'],recruitmentSources.map(s=>[esc(s),String(accepted.filter(a=>a.source===s).length)])));
}

function finalizeNewRecruit(a) {
  if (!manageApplication(a)||a.kind!=='New'||a.state!=='Pending'||!a.submitted||!a.eligibility||(a.wizardVersion===2&&!a.progressionAcknowledged)||!a.orientation||!a.discordOrientation) return false;
  const errors=checkRecruitIdentity(a.name,a.number,a.discordId);
  if (errors.length) {toast(errors.join(' '));return false;}
  db.people.push({id:a.number,name:a.name,discordId:a.discordId,rank:'Recruit',unit:'Unassigned',squad:'',billet:'Unbilleted',
    status:'Active',joined:calendarToday(),preferredDay:a.day,preferredSpec:a.spec,specialization:'Trooper',role:'Member',
    shops:[],shopAssignments:{},quals:[],awards:[],ftx:[],exams:[]});
  a.state='Accepted';a.acceptedAt=calendarToday();
  save('Enlisted '+a.name+' · '+a.number);
  return true;
}

function finalizeReturningRecruit(a) {
  if (!brigadeCommand()||a.kind!=='Returning'||a.state!=='Pending'||!a.submitted) return false;
  const p=db.people.find(p=>p.id===a.personId&&p.discordId===a.discordId&&isArchived(p));
  if (!p || !canRestoreArchive(p)) {toast('Archived identity no longer matches or command permission is missing.');return false;}
  a.state='Accepted';a.acceptedAt=calendarToday();p.preferredDay=a.day;
  return restorePerson(p);
}

function reviewApplication(i) {
  const a=db.applications[i];
  if (!a||!manageApplication(a)) return;
  const pending=a.state==='Pending';
  const details=a.kind==='Returning' ? [
    ['Previous name',a.previousName],['Previous number',a.previousNumber],['Previous rank',a.previousRank],
    ['Previous assignment',a.previousAssignment],['Reason for leaving',a.leaving],['Reason for return',a.returning]
  ] : [['Name',a.name],['Requested number',a.number],['Intended day',a.day],['Intended specialization',a.spec],
      ['Eligibility',a.eligibility?'Confirmed':'Pending'],['Specialization progression',a.progressionAcknowledged?'Reviewed':a.submitted&&a.wizardVersion!==2?'Legacy application':'Pending'],['Orientation',a.orientation?'Complete':'Pending'],
      ['Discord walkthrough',a.discordOrientation?'Complete':'Pending'],['Source',a.source],['Source details',a.sourceDetail]];
  const archived=a.kind==='Returning'?db.people.find(p=>p.id===a.personId&&p.discordId===a.discordId):null;
  modal('Review · '+(a.name||'Applicant'),table(['Field','Value'],details.map(([k,v])=>[k,esc(v||'—')]))+
    (archived?'<h3>Previous service</h3><p>'+esc(archived.rank+' · '+displayElementLabel(archived.unit,archived.squad))+'</p>'+
       '<p>'+esc(archived.archive?.reason||'No archive notes')+'</p>'+serviceHistoryView(archived):'')+
    (pending?sel('Decision','decision',['Pending','Accepted','Denied'],'Pending')+
      (a.submitted?'<label class="checkrow"><input type="checkbox" name="verified">I have verified the completed application and onboarding.</label>':'<p class="notice">The applicant has not completed the workflow.</p>'):'<p>'+status(a.state)+'</p>')+
    '<label class="field">Internal notes<textarea name="notes" rows="3">'+esc(a.notes||'')+'</textarea></label>',f=>{
      if (!manageApplication(a)) return false;
      if (pending&&f.decision==='Accepted') {
        if (!a.submitted||!f.verified) {toast('Complete and verify the application before accepting.');return false;}
        const previous=a.notes;a.notes=f.notes;
        const ok=a.kind==='Returning'?finalizeReturningRecruit(a):finalizeNewRecruit(a);
        if (!ok) a.notes=previous;
        return ok;
      }
      if (pending&&f.decision==='Denied') a.state='Denied';
      a.notes=f.notes;save('Updated application '+(a.name||'Applicant'));
    });
}

// Admin can add optional requirements beyond the required common curriculum.
function extraSpecializationOptions(spec) {
  const r=specializationRequirements(spec);
  return trainings.filter(t=>![...r.basic,...r.core,r.track?.name,'VCT'].includes(t));
}

function recruitmentConfig() {
  if (!brigadeCommand()) return;
  const c=db.recruitmentContent;
  modal('Recruitment content and requirements', ['progression','signup','training','knowledge','discord'].map(k=>
    '<label class="field">'+esc(k[0].toUpperCase()+k.slice(1))+'<textarea name="'+k+'" rows="3" required>'+esc(c[k])+'</textarea></label>').join('')+
    fld('Knowledge base HTTPS URL','knowledgeUrl',c.knowledgeUrl||'','url').replace(' required','')+
    '<p class="muted">ARC, RC and JT require BCT 1 and 2, every Core training, VCT, and the track-specific course. Check only additional requirements below. Warden has its own fixed curriculum: BCT 1 and 2, Medical, Demolitions, Detachment, RTO and both pilot phases.</p>'+
    ['ARC','RC','JT'].map(spec=>'<fieldset><legend>'+spec+' · additional requirements</legend><p class="small muted">Mandatory: '+esc([...specializationRequirements(spec).basic,...specializationRequirements(spec).core,specializationRequirements(spec).track.name,'VCT'].join(', '))+'</p>'+
      extraSpecializationOptions(spec).map((t,i)=>'<label class="checkrow"><input type="checkbox" name="'+spec+i+'" '+(c.requirements[spec]?.includes(t)?'checked':'')+'>'+esc(t)+'</label>').join('')+'</fieldset>').join(''),
    f=>{
      if (f.knowledgeUrl&&!safeKnowledgeLink(f.knowledgeUrl)) {toast('Use an HTTPS knowledge base URL.');return false;}
      for (const k of ['progression','signup','training','knowledge','discord','knowledgeUrl']) c[k]=f[k]||'';
      for (const spec of ['ARC','RC','JT']) c.requirements[spec]=extraSpecializationOptions(spec).filter((t,i)=>f[spec+i]);
      save('Updated recruitment content');
    });
}

function specializationProgress(p) {
  const spec=isWardenUnit(p.unit) ? 'Warden' : p.preferredSpec && p.preferredSpec!=='None' ? p.preferredSpec : p.specialization;
  if (spec==='Warden') {
    const r=wardenRequirements(), missing=missingWardenTraining(p), held=wardenBilletHeld(p);
    const rows=[['Basic Combat Training',r.basic],['Required Warden training',r.support],['Pilot training',r.pilot]]
      .flatMap(([label,items])=>items.map(t=>[esc(label),esc(t),status(p.quals.includes(t)?'Passed':'Pending')]));
    rows.push(['Billeting','Billeted into Warden',status(held?'Passed':'Pending')]);
    return '<h3>Warden progression</h3><p>'+status(!missing.length&&held?'Qualified':'Pending')+'</p>'+
      '<p class="small muted">'+esc(missing.length?missing.length+' required training(s) remaining.':held?'All Warden requirements completed.':'All training completed; eligible for Warden billeting.')+'</p>'+
      table(['Stage','Requirement','Status'],rows);
  }
  const r=specializationRequirements(spec);
  if (!r.track) return '<p class="muted small">'+esc('No specialization preference recorded.')+'</p>';
  const categories=[['Basic Combat Training',r.basic],['Core training',r.core],['Specialization training and VCT',r.specialization]];
  const hasBillet=!isUnbilleted(p)&&!isReservist(p)&&!isArchived(p);
  const rows=categories.flatMap(([label,items])=>items.map(t=>[esc(label),esc(t),status(p.quals.includes(t)?'Passed':'Pending')]));
  rows.push(['Billeting','Billeted into a squad',status(hasBillet?'Passed':'Pending')],['Squad FTX',esc(r.track.ftx),status(p.ftx.includes(r.track.ftx)?'Passed':'Pending')],['Passing exam',esc(r.track.exam),status(p.exams.includes(r.track.exam)?'Passed':'Pending')]);
  const complete=[...r.basic,...r.core,...r.specialization].every(t=>p.quals.includes(t))&&hasBillet&&p.ftx.includes(r.track.ftx)&&p.exams.includes(r.track.exam);
  return '<h3>Specialization progression · '+esc(spec)+'</h3><p>'+status(complete?'Qualified':'Pending')+'</p>'+
    table(['Stage','Requirement','Status'],rows);
}

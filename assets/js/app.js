'use strict';
/* Static demo. The role selector only previews permissions; it is NOT authentication. */
const $=s=>document.querySelector(s);
const clone=x=>JSON.parse(JSON.stringify(x));
const storageKey='sob-personnel-demo-v1';
let db=clone(window.SOB_DEMO),role='member';
try { const saved=JSON.parse(localStorage.getItem(storageKey)); if(saved?.members && saved?.attendance && saved?.scores) db=saved; } catch {}
// Keep identifiers as digit-only strings, preserving leading zeros for display.
const validNumber=v=>/^\d+$/.test(String(v??''));
const numberKey=v=>String(v).replace(/^0+(?=\d)/,'');
const commandoExamName='Commando Exam';
const hasCommandoExam=m=>Array.isArray(m?.exams)&&m.exams.includes(commandoExamName);
const rankAliases={'Lieutenant':'First Lieutenant','First Segreant':'First Sergeant','Second Liuetanant':'Second Lieutenant','Staff Sergeant':'Sergeant','Sergeant First Class':'Sergeant','Lieutenant Colonel':'Major','Colonel':'Major'};
function upgradeDemo(data){
 data.elements=clone(window.SOB_DEMO.elements);
 data.companies=clone(window.SOB_DEMO.companies);
 data.trainingGroups=clone(window.SOB_DEMO.trainingGroups);
 data.specializationTracks=clone(window.SOB_DEMO.specializationTracks);
 data.recruitmentDays=clone(window.SOB_DEMO.recruitmentDays);
 data.applications=Array.isArray(data.applications)?data.applications:[];
 data.shops=clone(window.SOB_DEMO.shops);
 data.catalogs=clone(window.SOB_DEMO.catalogs);
 data.rankGroups=clone(window.SOB_DEMO.rankGroups);
 data.awardGroups=clone(window.SOB_DEMO.awardGroups);
 data.serviceStarLevels=clone(window.SOB_DEMO.serviceStarLevels);
 const used=new Set(),reserved=new Set(data.members.filter(m=>validNumber(m.id)).map(m=>numberKey(m.id)));
 const idMap=new Map();let next=1001;
 // Existing numeric IDs have priority over legacy prefixed IDs.
 for(const m of [...data.members].sort((a,b)=>Number(validNumber(b.id))-Number(validNumber(a.id)))){
  const old=String(m.id),digits=validNumber(old)?old:old.match(/(\d+)$/)?.[1];
  let id=digits;
  if(!id||used.has(numberKey(id))||(!validNumber(old)&&reserved.has(numberKey(id)))){
   while(used.has(String(next))||reserved.has(String(next)))next++;
   id=String(next++);
  }
  used.add(numberKey(id));
  if(old!==id){m.legacyId=old;m.id=id;idMap.set(old,id)}else m.id=id;
  if(!Array.isArray(m.shops))m.shops=m.shop?[m.shop]:[];
  delete m.shop;
  if(!data.catalogs.ranks.includes(m.rank)){m.legacyRank=m.rank;m.rank=rankAliases[m.rank]||data.catalogs.ranks.find(r=>r.toLowerCase()===String(m.rank).toLowerCase())||'Trooper'}
  if(!data.catalogs.specializations.includes(m.specialization)){m.legacySpecialization=m.specialization||'';m.specialization=m.unit==='ARC Detachment'?'ARC':'Trooper'}
  m.commandoNumber=validNumber(m.commandoNumber)&&hasCommandoExam(m)?String(m.commandoNumber):'';
  const oldAwards=Array.isArray(m.awards)?m.awards:[];
  const automatic=new Set(data.serviceStarLevels.map(star=>star.name));
  const retired=oldAwards.filter(a=>!data.catalogs.awards.includes(a)&&!automatic.has(a));
  if(retired.length)m.legacyAwards=[...new Set([...(m.legacyAwards||[]),...retired])];
  m.awards=oldAwards.filter(a=>data.catalogs.awards.includes(a));
  // Old provisional placements are not silently mapped into official squads.
  const element=data.elements.find(e=>e.name===m.unit);
  if(m.unit!=='Unassigned'&&(!element||!element.slots.some(slot=>slot.billets.includes(m.billet)))){
   m.legacyUnit=m.unit;m.legacyBillet=m.billet;m.unit='Unassigned';m.billet='Unbilleted';
  }
  const activeShops=new Set(data.shops.map(([id,name])=>id+' · '+name));
  const obsoleteShops=m.shops.filter(x=>!activeShops.has(x));
  if(obsoleteShops.length)m.legacyShops=[...new Set([...(m.legacyShops||[]),...obsoleteShops])];
  m.shops=m.shops.filter(x=>activeShops.has(x));
  for(const key of ['training','exams','ftx']){
   const old=Array.isArray(m[key])?m[key]:[];
   const aliases={training:{'Advanced Medical':'Medical','Radio Communications':'RTO','Reconnaissance':'Recon'},exams:{},ftx:{}};
   const allowed=data.catalogs[key];
   const archived=old.filter(x=>!allowed.includes(x)&&!aliases[key][x]);
   if(archived.length)m['legacy_'+key]=[...new Set([...(m['legacy_'+key]||[]),...archived])];
   m[key]=[...new Set(old.map(x=>aliases[key][x]||x).filter(x=>allowed.includes(x)))];
  }
 }
 for(const row of [...(data.attendance||[]),...(data.scores||[])])if(idMap.has(String(row.member)))row.member=idMap.get(String(row.member));else row.member=String(row.member);
 return data;
}
db=upgradeDemo(db);
const navGroups=[['Portal',[['home','Home','⌂'],['recruitment','Recruitment','＋']]],['Command',[['dashboard','Dashboard','▥',true],['orbat','ORBAT','▦'],['roster','Personnel','◎']]],['Records',[['attendance','Attendance','◷'],['training','Training','◇'],['exams','FTX & Exams','▣'],['awards','Awards','✦'],['leaderboard','Leaderboard','▥'],['shops','S-Shops','▥']]],['System',[['dossier','My dossier','◉'],['admin','Administration','⚙',true]]]];
const titleMap=Object.fromEntries(navGroups.flatMap(g=>g[1].map(n=>[n[0],n[1]])));
// Preview roles only. Production must enforce these permissions on the backend.
const roleActions={
 member:[],
 recruiter:['add','recruit'],
 trainer:['training','ftx'],
 proctor:['exams'],
 leadership:['edit','attendance','score','dashboard'],
 admin:['add','recruit','training','ftx','exams','edit','attendance','score','dashboard','awards','admin','reset']
};
const can=action=>(roleActions[role]||[]).includes(action);
const canEdit=()=>role!=='member';
const allowedAction=action=>{const [name,key]=action.split(':');return can(name==='records'?key:name)};
const pageAllowed=page=>page==='dashboard'?can('dashboard'):page==='admin'?can('admin'):true;
const h=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const attr=h;
const unique=xs=>[...new Set(xs)].sort();
const member=id=>id?db.members.find(m=>m.id===id)||db.members.find(m=>m.legacyId===id):undefined;
const localDate=()=>{const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')};
function serviceMilestone(joined,months){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(String(joined)))return '';
 const [year,month,day]=joined.split('-').map(Number);
 const original=new Date(Date.UTC(year,month-1,day));
 if(original.toISOString().slice(0,10)!==joined)return '';
 const target=new Date(Date.UTC(year,month-1+months,1));
 const last=new Date(Date.UTC(target.getUTCFullYear(),target.getUTCMonth()+1,0)).getUTCDate();
 target.setUTCDate(Math.min(day,last));
 return target.toISOString().slice(0,10);
}
function serviceStars(m,today=localDate()){
 return db.serviceStarLevels.map(star=>({...star,date:serviceMilestone(m.joined,star.months)})).filter(star=>star.date&&star.date<=today);
}
const starBadge=(star,earned=true)=>'<span class="service-star '+attr(star.tier)+(earned?'':' star-pending')+'" title="'+attr((earned?'Earned ':'Eligible ')+(star.date||'date not set'))+'">★ '+h(star.name)+'</span>';
const awardCount=m=>m.awards.length+serviceStars(m).length;
const awardTags=values=>values.length?'<div class="award-tags">'+values.map(x=>'<span class="pill neutral">'+h(x)+'</span>').join('')+'</div>':'<span class="muted">—</span>';
const op=id=>db.operations.find(o=>o.id===id);
const points=s=>s.enemies+5*s.vehicles+8*s.revives;
const nameLink=m=>m?'<a href="#dossier/'+attr(m.id)+'">'+h(m.name)+'</a> <span class="muted">'+h(m.id)+'</span>':'—';
const badge=s=>'<span class="pill '+(['Active','Present','Accepted','Passed','Recorded'].includes(s)?'': ['Absent','Leave','Tentative','Pending'].includes(s)?'warn':'neutral')+'">'+h(s)+'</span>';
const btn=(label,action,primary=false)=>'<button '+(primary?'class="primary" ':'')+'data-action="'+attr(action)+'">'+h(label)+'</button>';
const gated=(label,action,primary=false)=>allowedAction(action)?btn(label,action,primary):'';
const link=(label,to)=>'<a class="button" href="#'+attr(to)+'">'+h(label)+'</a>';
const heading=(title,desc,actions='')=>'<div class="page-head"><div><div class="eyebrow">Special Operations Brigade</div><h1>'+h(title)+'</h1><p class="subheading">'+h(desc)+'</p></div><div class="head-actions">'+actions+'</div></div>';
const panel=(title,body)=>'<section class="panel"><h2 class="panel-title">'+h(title)+'</h2>'+body+'</section>';
const table=(headers,rows)=>'<div class="table-wrap"><table><thead><tr>'+headers.map(x=>'<th scope="col">'+h(x)+'</th>').join('')+'</tr></thead><tbody>'+(rows.length?rows.map(r=>'<tr>'+r.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join(''):'<tr><td colspan="'+headers.length+'" class="empty">No matching records.</td></tr>')+'</tbody></table></div>';
const stat=(label,value,desc)=>'<div class="stat"><span>'+h(label)+'</span><strong>'+h(value)+'</strong><small>'+h(desc)+'</small></div>';
const stats=items=>'<div class="stats">'+items.map(a=>stat(...a)).join('')+'</div>';
const options=(values,selected)=>values.map(v=>{const [value,label]=Array.isArray(v)?v:[v,v];return '<option value="'+attr(value)+'" '+(value===selected?'selected':'')+'>'+h(label)+'</option>'}).join('');
const select=(id,values,selected,label)=>'<select id="'+id+'" aria-label="'+attr(label)+'">'+options(values,selected)+'</select>';
const search=(id,placeholder,value='')=>'<input type="search" id="'+id+'" aria-label="'+attr(placeholder)+'" placeholder="'+attr(placeholder)+'" value="'+attr(value)+'">';
const operations=()=>db.operations.map(o=>[o.id,o.name]);
const dateLabel=date=>new Intl.DateTimeFormat('en-US',{weekday:'long',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'))+' - '+date;
const attendanceDates=()=>[...db.operations].sort((a,b)=>b.date.localeCompare(a.date)).map(o=>[o.id,dateLabel(o.date)]);
const parentElement=name=>name.split(' / ')[0];
const elementGroups=()=>[...new Set(db.elements.map(e=>parentElement(e.name)))];
const isBilleted=m=>m.unit!=='Unassigned'&&m.billet!=='Unbilleted'&&!!m.billet;
function capacityFor(elements){
 const names=new Set(elements.map(e=>e.name));
 const billeted=db.members.filter(m=>names.has(m.unit)&&isBilleted(m)).length;
 const known=elements.length>0&&elements.every(e=>Number.isInteger(e.capacity)&&e.capacity>=0);
 const authorized=known?elements.reduce((sum,e)=>sum+e.capacity,0):null;
 const filled=e=>db.members.filter(m=>m.unit===e.name&&isBilleted(m)).length;
 return {billeted,authorized,open:known?elements.reduce((n,e)=>n+Math.max(0,e.capacity-filled(e)),0):null,over:known?elements.reduce((n,e)=>n+Math.max(0,filled(e)-e.capacity),0):0};
}
const openLabel=c=>c.open===null?'Not set':c.over?c.open+' (+'+c.over+' over)':String(c.open);
const groupElements=group=>db.elements.filter(e=>parentElement(e.name)===group);
const catalog=(key,current=[])=>[...new Set([...db.catalogs[key],...current.filter(Boolean)])];
const shopOptions=(current=[])=>[...new Set([...db.shops.map(([id,name])=>id+' · '+name),...current])];

let state={query:'',unit:'',operation:db.operations[0].id,leaderOp:'',leaderMode:'individual',tab:'Overview'};
let currentRoute='home',currentId='';
function save(){try {localStorage.setItem(storageKey,JSON.stringify(db));return true}catch{return false}}
function toast(msg){$('#toast').textContent=msg;$('#toast').hidden=false;clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('#toast').hidden=true,3000)}
function route(){let [page,id]=location.hash.slice(1).split('/');if(page==='billeting')page='roster';if(page==='ftx')page='exams';if(!titleMap[page])page='home';if(!pageAllowed(page))page='home';return [page,id||'']}
function renderNav(){ $('#nav').innerHTML=navGroups.map(([label,items])=>'<section class="nav-group"><h2>'+h(label)+'</h2>'+items.filter(i=>pageAllowed(i[0])).map(([id,name,icon])=>'<a class="nav-link '+(currentRoute===id?'active':'')+'" '+(currentRoute===id?'aria-current="page"':'')+' href="#'+id+'"><span class="nav-icon" aria-hidden="true">'+icon+'</span>'+h(name)+'</a>').join('')+'</section>').join('');$('#breadcrumb').textContent=titleMap[currentRoute];$('#access-label').textContent=({member:'Member',recruiter:'Recruiter',trainer:'Trainer',proctor:'Proctor',leadership:'Leadership',admin:'Administrator'}[role]||'Member')+' preview'}
function home(){
 // Each card has its own image file in assets/images/home.
 const cards=[
  ['Recruitment','Submit a recruitment application or review applications as a recruiter.','recruitment','recruitment.webp'],
  ['My dossier','Service history, billets, qualifications and awards.','dossier','dossier.webp'],
  ['Order of battle','Explore the brigade, companies and detachments.','orbat','orbat.webp'],
  ['Training records','Review personnel qualifications and completions.','training','training.webp'],
  ['Awards & decorations','Explore individual service awards and commendations.','awards','awards.webp'],
  ['Operations & attendance','Review operation rosters and event attendance.','attendance','attendance.webp'],
  ['Operation leaderboard','Review individual and unit operation scores.','leaderboard','leaderboard.webp'],
  ['S-Shop directory','Find staff and administrative responsibilities.','shops','s-shops.webp']
 ];
 return '<section class="hero"><div class="hero-content"><div class="eyebrow">Special Operations Brigade</div><h1>Republic Command</h1><p>Your service record, unit resources, and operational information in one place.</p><a class="button primary" href="#dossier">Open my dossier</a></div></section><h2 class="section-title">Personnel resources</h2><div class="resource-grid">'+cards.map(([title,desc,to,art])=>'<a href="#'+to+'" class="resource"><img class="resource-art" src="./assets/images/home/'+attr(art)+'" alt="" loading="lazy"><div class="resource-body"><h3>'+title+'</h3><p>'+desc+'</p><span>Open '+title.toLowerCase()+' →</span></div></a>').join('')+'</div>'+panel('Latest operation','<div class="flex-between"><div><h3>'+h(db.operations[0].name)+'</h3><p class="muted">'+h(db.operations[0].date)+'</p></div>'+link('View operation roster','attendance/'+db.operations[0].id)+'</div>');
}
function filtered(){const q=state.query.toLowerCase().trim();return db.members.filter(m=>(!state.unit||parentElement(m.unit)===state.unit)&&[m.name,m.id,m.commandoNumber,m.rank,m.unit,m.billet,m.specialization].join(' ').toLowerCase().includes(q))}
function peopleToolbar(){return '<div class="toolbar">'+search('query','Search name, ID, commando #, rank or billet',state.query)+select('unit',[['','All elements'],...unique([...db.elements.map(e=>parentElement(e.name)),...db.members.map(m=>parentElement(m.unit))])],state.unit,'Filter element')+'<span id="count" class="muted">'+filtered().length+' personnel</span></div>'}
function rosterRows(){return table(['Personnel','Commando #','Rank','Element','Billet','Billeted specialization','Status',...(can('edit')?['Actions']:[])],filtered().map(m=>[nameLink(m),h(m.commandoNumber||'—'),h(m.rank),h(m.unit),h(m.billet),h(m.specialization),badge(m.status),...(can('edit')?[btn('Edit','edit:'+m.id)]:[])]))}
function roster(){return heading('Personnel directory','Search and manage service records.',gated('Add personnel','add',true))+panel('Personnel records',peopleToolbar()+'<div id="results">'+rosterRows()+'</div>')}
function orbatPersonnel(ms){
 if(!ms.length)return '<p class="org-empty">No personnel assigned.</p>';
 return '<ul class="org-people">'+ms.map(m=>'<li><div><span class="org-person">'+nameLink(m)+'</span><span class="org-rank">'+h(m.rank)+'</span></div><div class="org-role">'+h(m.billet)+'<small>'+h(m.specialization)+'</small></div></li>').join('')+'</ul>';
}
function occupancy(c){
 const percent=c.authorized?Math.min(100,Math.round(100*c.billeted/c.authorized)):0;
 return '<div class="org-occupancy"><span><strong>'+c.billeted+'</strong> billeted</span><span class="'+(c.over?'org-over':'org-open')+'">'+h(c.open===null?'Capacity not set':openLabel(c)+' open')+'</span></div>'+(c.authorized===null?'':'<div class="org-meter" role="img" aria-label="'+c.billeted+' of '+c.authorized+' authorized billets filled"><span style="width:'+percent+'%"></span></div>');
}
// Render each authorized seat, showing the assigned member or an open slot.
function slotRows(element){
 const people=db.members.filter(m=>m.unit===element.name&&isBilleted(m));
 return '<div class="org-slots">'+element.slots.flatMap(slot=>{
  const filled=people.filter(m=>slot.billets.includes(m.billet));
  return Array.from({length:slot.count},(_,i)=>{
   const m=filled[i],label=slot.billets.join(' / ')+(slot.count>1?' '+(i+1):'');
   return '<div class="org-slot"><span>'+h(label)+'</span>'+(m?'<span>'+nameLink(m)+'</span>':'<span class="pill neutral">Open</span>')+'</div>';
  }).concat(filled.slice(slot.count).map(m=>'<div class="org-slot"><span class="org-over">Over capacity</span>'+nameLink(m)+'</div>'));
 }).join('')+'</div>';
}
function orgElement(e){
 return '<details class="org-element"><summary><div class="org-element-title"><strong>'+h(e.name.split(' / ').at(-1))+'</strong><span class="org-chevron" aria-hidden="true">›</span></div>'+occupancy(capacityFor([e]))+'</summary>'+slotRows(e)+'</details>';
}
function orbat(){
 const total=capacityFor(db.elements),hq=db.elements.find(e=>e.name==='Brigade HQ');
 return heading('Order of battle','Brigade, companies, platoons, squads and Warden detachments.')+
 '<section class="orbat-board"><div class="org-command"><div class="org-command-main"><div class="org-insignia" aria-hidden="true">SOB</div><div><div class="org-tier">BRIGADE COMMAND</div><h2>Special Operations Brigade</h2><p class="muted">3 companies · 6 platoons · 24 squads · 1 detachment</p></div></div><div class="org-command-counts"><div><strong>'+total.billeted+'</strong><span>Billeted</span></div><div><strong>'+h(openLabel(total))+'</strong><span>Open slots</span></div><div><strong>'+total.authorized+'</strong><span>Authorized</span></div></div></div>'+
 '<div class="org-hq"><div class="org-hq-title"><h3>Brigade HQ</h3><span class="muted">Command staff</span></div>'+occupancy(capacityFor([hq]))+slotRows(hq)+'</div>'+
 '<div class="org-trunk" aria-hidden="true"></div><div class="org-subheading"><h2>Companies</h2><div class="org-tools">'+btn('Expand all','org:expand')+btn('Collapse all','org:collapse')+'</div></div>'+
 '<div class="org-branches official-org">'+db.companies.map(company=>{
  const c=capacityFor(groupElements(company.name));
  return '<article class="org-branch"><header class="org-branch-head"><div><div class="org-tier">COMPANY</div><h3>'+h(company.name)+'</h3></div><span class="org-branch-total">'+c.billeted+' / '+c.authorized+'</span></header>'+occupancy(c)+'<div class="org-children">'+company.platoons.map(platoon=>{
   const path=company.name+' / '+platoon+' Platoon',element=db.elements.find(e=>e.name===path);
   const squads=db.elements.filter(e=>e.name.startsWith(path+' / '));
   return '<details class="org-element org-platoon"><summary><div class="org-element-title"><strong>'+h(platoon+' Platoon')+'</strong><span class="org-chevron" aria-hidden="true">›</span></div>'+occupancy(capacityFor([element,...squads]))+'</summary><div class="org-platoon-content"><h4>Platoon command</h4>'+slotRows(element)+'<h4>Squads</h4><div class="org-children">'+squads.map(orgElement).join('')+'</div></div></details>';
  }).join('')+orgElement(db.elements.find(e=>e.name===company.name+' / Warden'))+'</div></article>';
 }).join('')+'</div><p class="org-footnote">Warden is one detachment with 10 seats allocated to each company. Each platoon has one shared Leader / Sergeant seat.</p></section>';
}
function dashboard(){
 let a=db.attendance.filter(a=>a.operation===db.operations[0].id);
 return heading('Command dashboard','Personnel readiness and recent operational activity.')+
 stats([['Total personnel',db.members.length,'Service records'],['Active personnel',db.members.filter(m=>m.status==='Active').length,'Current readiness'],['Latest attendance',a.filter(x=>x.result==='Present').length+'/'+a.length,dateLabel(db.operations[0].date)],['Qualifications',db.members.reduce((v,m)=>v+m.training.length,0),'Completed training records']])+
 panel('Unit readiness',table(['Element','Billeted','Open'],elementGroups().map(g=>{let c=capacityFor(groupElements(g));return [h(g),c.billeted,h(openLabel(c))]}))+'<p class="capacity-note muted">Open = vacant authorized slots across each element. Leave and reserve personnel retain assigned billets. The 137 authorized slots include one shared command seat per platoon.</p>')+
 panel('Recent operations',table(['Operation','Date','Present','Roster'],db.operations.map(o=>[h(o.name),h(o.date),db.attendance.filter(a=>a.operation===o.id&&a.result==='Present').length,'<a href="#attendance/'+attr(o.id)+'">View roster</a>'])));
}
function attendance(){const o=op(state.operation)||db.operations[0],records=db.attendance.filter(a=>a.operation===o.id);return heading('Operations & attendance','Compare event sign-ups against assigned billets and recorded attendance.')+stats([['Assigned',records.length,'Personnel on roster'],['Accepted',records.filter(a=>a.signup==='Accepted').length,'Demo sign-ups'],['Present',records.filter(a=>a.result==='Present').length,'Recorded attendance'],['Absent',records.filter(a=>a.result==='Absent').length,'Recorded attendance']])+panel('Attendance roster','<div class="toolbar">'+select('operation',attendanceDates(),o.id,'Select date')+'</div>'+table(['Personnel','Assigned billet','Discord sign-up','Attendance',...(can('attendance')?['Actions']:[])],records.map(a=>{const m=member(a.member);return [nameLink(m),h(m?.billet),badge(a.signup),badge(a.result),...(can('attendance')?[btn('Edit','attendance:'+a.member)]:[])]})))}
const recordMeta={ftx:['Field training exercises','Recorded FTX completions by member.','Passed FTXs'],training:['Training records','Qualifications and training completions by member.','Qualifications'],awards:['Awards & decorations','Issued awards and commendations by member.','Awards'],exams:['FTX & Exams','Field training exercises and examination completions by member.','Passed examinations']};
function recordsRows(key){
 // Keep the existing FTX and exam permissions independent on the shared page.
 if(key==='exams'){
  const canEditFTX=can('ftx');
  const canEditExams=can('exams');
  const showActions=canEditFTX||canEditExams;
  return table(
   ['Personnel','Rank','Element','Passed FTXs','Passed Exams',...(showActions?['Actions']:[])],
   filtered().map(m=>[
    nameLink(m),h(m.rank),h(m.unit),awardTags(m.ftx),awardTags(m.exams),
    ...(showActions?[
     '<div class="record-actions">'+
     (canEditFTX?btn('Edit FTX','records:ftx:'+m.id):'')+
     (canEditExams?btn('Edit exams','records:exams:'+m.id):'')+
     '</div>'
    ]:[])
   ])
  );
 }

 if(key==='training')return table(['Personnel','Rank',...db.trainingGroups.map(g=>g.name),...(can('training')?['Actions']:[])],filtered().map(m=>[nameLink(m),h(m.rank),...db.trainingGroups.map(g=>awardTags(g.values.filter(x=>m.training.includes(x)))),...(can('training')?[btn('Edit training','records:training:'+m.id)]:[])]));

 if(key==='awards')return table(['Personnel','Rank','Element',...db.awardGroups.map(g=>g.name),'Service stars',...(can('awards')?['Actions']:[])],filtered().map(m=>[nameLink(m),h(m.rank),h(m.unit),...db.awardGroups.map(g=>awardTags(g.values.filter(a=>m.awards.includes(a)))),serviceStars(m).length?'<div class="award-tags">'+serviceStars(m).map(star=>starBadge(star)).join('')+'</div>':'<span class="muted">Not yet earned</span>',...(can('awards')?[btn('Edit awards','records:awards:'+m.id)]:[])]));
 return table(['Personnel','Rank','Element',recordMeta[key][2],...(can(key)?['Actions']:[])],filtered().map(m=>[nameLink(m),h(m.rank),h(m.unit),awardTags(m[key]),...(can(key)?[btn('Edit records','records:'+key+':'+m.id)]:[])]));
}
function records(key){const [title,desc]=recordMeta[key];return heading(title,desc)+panel('Personnel records',peopleToolbar()+(key==='awards'?'<p class="capacity-note muted">Service stars are earned automatically from the joined date and cannot be assigned manually.</p>':key==='ftx'?'<p class="capacity-note muted">Official FTX eligibility prerequisites have not yet been configured. Trainers record completions manually.</p>':key==='exams'?'<p class="capacity-note muted">Trainers record FTX completions; proctors record exam completions. The corresponding FTX must be passed before a new exam can be recorded. Official FTX eligibility prerequisites are not configured yet.</p>':'')+'<div id="results">'+recordsRows(key)+'</div>')}
function dossierAwards(m){
 const manual=db.awardGroups.flatMap(g=>g.values.filter(a=>m.awards.includes(a)).map(a=>[h(a),h(g.name),badge('Recorded')]));
 const automatic=serviceStars(m).map(star=>[starBadge(star),'Service stars',h('Earned '+star.date)]);
 return table(['Award','Category','Status'],[...manual,...automatic])+(m.legacyAwards?.length?'<details class="legacy-records"><summary>Previous demo awards (not in official catalog)</summary>'+awardTags(m.legacyAwards)+'</details>':'');
}
// Show both stages of each specialization in a single dossier tab.
function dossierExams(m){
 const rows=db.specializationTracks.map(t=>[
  h(t.exam.replace(/ Exam$/,'')),
  badge(m.ftx.includes(t.ftx)?'Passed':'Not recorded'),
  badge(m.exams.includes(t.exam)?'Passed':'Not recorded')
 ]);
 const legacy=[...(m.legacy_ftx||[]),...(m.legacy_exams||[])];
 return table(['Specialization','FTX','Exam'],rows)+
  (legacy.length?'<details class="legacy-records"><summary>Previous demo records (not in official catalog)</summary>'+awardTags(legacy)+'</details>':'');
}
function scoresFor(id){return db.scores.filter(s=>s.member===id)}
function dossier(){const m=member(currentId)||db.members[0];const ar=db.attendance.filter(a=>a.member===m.id);let content='';if(state.tab==='Overview')content=table(['Field','Record'],[['Personnel ID',h(m.id)],['Commando number',h(m.commandoNumber||'Not assigned')],['Date joined',h(m.joined)],['Element',h(m.unit)],['Billet',h(m.billet)],['Billeted specialization',h(m.specialization)],['Qualified specializations',h(db.specializationTracks.filter(t=>m.ftx.includes(t.ftx)&&m.exams.includes(t.exam)).map(t=>t.code).join(', ')||'None recorded')],['S-Shops',h(m.shops.join(', ')||'Unassigned')],['Status',badge(m.status)],...(m.legacyUnit?[['Previous demo assignment',h(m.legacyUnit+' · '+m.legacyBillet)]]:[]),...(m.recruitmentPreference?[['Preferred day',h(m.recruitmentPreference.day)],['Requested billet',h(m.recruitmentPreference.billet)]]:[])]);else if(state.tab==='Attendance')content=table(['Date','Sign-up','Attendance'],ar.map(a=>[h(dateLabel(op(a.operation).date)),badge(a.signup),badge(a.result)]));else if(state.tab==='Operations')content=table(['Operation','Eliminations','Vehicle kills','Medical revives','Points'],scoresFor(m.id).map(s=>[h(op(s.operation)?.name),s.enemies,s.vehicles,s.revives,points(s)]));else if(state.tab==='Awards')content=dossierAwards(m);else if(state.tab==='FTX & Exams')content=dossierExams(m);else {const key='training';content=table(['Record','Status'],m[key].map(x=>[h(x),badge('Recorded')]))+(m['legacy_'+key]?.length?'<details class="legacy-records"><summary>Previous demo records (not in official catalog)</summary>'+awardTags(m['legacy_'+key])+'</details>':'')}
 return heading('Personnel dossier','Individual service record.',link('Back to directory','roster')+gated('Edit record','edit:'+m.id,true))+panel('Service record','<div class="identity"><div class="avatar">'+h(m.name.slice(0,2).toUpperCase())+'</div><div><h2>'+h(m.name)+'</h2><p class="muted">'+h(m.id+' · '+m.rank+' · '+m.unit)+'</p></div>'+badge(m.status)+'</div>'+stats([['Qualifications',m.training.length,'Training records'],['Awards',awardCount(m),'Including service stars'],['Exams passed',m.exams.length,'Completed examinations'],['Events present',ar.filter(a=>a.result==='Present').length,'Recorded demo events']])+'<div class="tabs">'+['Overview','Attendance','Training','FTX & Exams','Awards','Operations'].map(t=>'<button class="'+(state.tab===t?'active':'')+'" data-action="tab:'+attr(t)+'">'+h(t)+'</button>').join('')+'</div>'+content)}
function aggregate(){const selected=db.scores.filter(s=>!state.leaderOp||s.operation===state.leaderOp), groups=new Map();for(const s of selected){const m=member(s.member);if(!m)continue;let id=state.leaderMode==='units'?m.unit:s.member;if(!groups.has(id))groups.set(id,{id,m,unit:m.unit,enemies:0,vehicles:0,revives:0,entries:0,ops:new Set(),total:0});const g=groups.get(id);g.enemies+=s.enemies;g.vehicles+=s.vehicles;g.revives+=s.revives;g.entries++;g.total+=points(s);g.ops.add(s.operation)}let all=[...groups.values()];for(const g of all)g.rankScore=state.leaderMode==='units'?Math.round(g.total/g.entries*10)/10:g.total;all.sort((a,b)=>b.rankScore-a.rankScore||a.id.localeCompare(b.id));all.forEach((g,i)=>g.rank=i+1);const q=state.query.toLowerCase();return {selected,all:all.filter(g=>(g.unit+' '+g.m.name+' '+g.id).toLowerCase().includes(q))}}
function leaderboardResults(){let {all}=aggregate();return '<div class="podium">'+all.slice(0,3).map((g,i)=>'<div class="podium-card"><span class="medal '+['','silver','bronze'][i]+'">'+g.rank+'</span><div><h3>'+h(state.leaderMode==='units'?g.unit:g.m.name)+'</h3><small class="muted">'+h(state.leaderMode==='units'?g.entries+' member-operations':g.m.rank+' · '+g.m.id)+'</small></div><div class="score">'+g.rankScore+'<small>'+ (state.leaderMode==='units'?'Avg pts':'Total pts')+'</small></div></div>').join('')+'</div>'+table(['Rank',state.leaderMode==='units'?'Unit':'Personnel',...(state.leaderMode==='units'?[]:['Current unit']),'Operations','Enemy eliminations','Vehicle kills','Medical revives',state.leaderMode==='units'?'Avg points':'Total'],all.map(g=>[g.rank,state.leaderMode==='units'?h(g.unit):nameLink(g.m),...(state.leaderMode==='units'?[]:[h(g.unit)]),g.ops.size,g.enemies,g.vehicles,g.revives,'<strong style="color:var(--accent)">'+g.rankScore+'</strong>']))}
function leaderboard(){let {selected}=aggregate();return heading('Operation leaderboard','Compare in-game operation contributions by personnel and unit.',gated('Record score','score',true))+'<div class="notice">Fictional Arma 3 statistics. Demo scoring: 1 point per elimination, 5 per vehicle kill and 8 per medical revive. Unit standings use average points per scored member-operation.</div>'+stats([['Enemy eliminations',selected.reduce((v,s)=>v+s.enemies,0),'Selected operations'],['Vehicle kills',selected.reduce((v,s)=>v+s.vehicles,0),'Selected operations'],['Medical revives',selected.reduce((v,s)=>v+s.revives,0),'Selected operations'],['Points awarded',selected.reduce((v,s)=>v+points(s),0),'Selected operations']])+panel('Standings','<div class="toolbar"><button class="'+(state.leaderMode==='individual'?'primary':'')+'" data-action="leader:individual">Individual</button><button class="'+(state.leaderMode==='units'?'primary':'')+'" data-action="leader:units">Units</button>'+select('leader-op',[['','All operations'],...operations()],state.leaderOp,'Filter operation')+search('query',state.leaderMode==='units'?'Search units':'Search personnel',state.query)+'</div><div id="results">'+leaderboardResults()+'</div>')}
function shops(){return heading('S-Shop directory','Find administrative and staff responsibilities.')+'<div class="orbat-grid">'+db.shops.map(([id,name,desc])=>panel(id+' · '+name,'<p class="muted">'+h(desc)+'</p><div class="unit-sub">'+(db.members.filter(m=>m.shops.some(shop=>shop.startsWith(id+' ·'))).map(m=>'<p>'+nameLink(m)+'</p>').join('')||'<p class="muted">Unassigned</p>')+'</div>')).join('')+'</div>'}
function recruitment(){
 const form='<form id="recruitment-form" class="form-grid">'+field('Desired name','name')+field('Desired numbers','numbers')+
 '<div class="full-width muted recruitment-hint">Enter one or more preferred numeric IDs, separated by commas.</div>'+
 selectField('Day interested in','day',db.recruitmentDays,db.recruitmentDays[0])+selectField('Billet interested in','billet',db.catalogs.billets.filter(b=>b!=='Unbilleted'), 'Trooper')+
 '<div class="full-width"><button class="primary" type="submit">Submit application</button><p id="recruitment-error" class="form-error" role="alert"></p></div></form>';
 const review=can('recruit')?panel('Recruitment queue',table(['Desired name','Preferred numbers','Day','Billet interest','Status','Actions'],db.applications.map(a=>[h(a.name),h(a.numbers.join(', ')),h(a.day),h(a.billet),badge(a.status),a.status==='Pending'?btn('Accept','recruit:accept:'+a.id,true)+' '+btn('Reject','recruit:reject:'+a.id):h(a.personnelId||'—')]))):'';
 return heading('Recruitment','Submit an application for Special Operations Brigade.')+'<div class="notice">Demo only: applications and decisions are stored in this browser. Discord verification and shared recruitment records are not connected.</div>'+panel('Recruitment application',form)+review;
}
function submitApplication(values){
 const name=String(values.name||'').trim(),numbers=String(values.numbers||'').split(',').map(v=>v.trim()).filter(Boolean);
 if(!name||!numbers.length||!numbers.every(validNumber))throw Error('Enter your desired name and one or more numeric IDs.');
 if(!db.recruitmentDays.includes(values.day)||!db.catalogs.billets.includes(values.billet)||values.billet==='Unbilleted')throw Error('Select a valid day and billet.');
 const id=String(Date.now())+'-'+Math.random().toString(36).slice(2,8);
 db.applications.push({id,name,numbers:[...new Set(numbers)],day:values.day,billet:values.billet,status:'Pending',submitted:localDate()});
}
function reviewApplication(action,id){
 const a=db.applications.find(x=>x.id===id);
 if(!a||a.status!=='Pending'||!can('recruit'))return;
 if(action==='reject'){
  if(confirm('Reject this application?')){a.status='Rejected';save();render();toast('Application rejected')}
  return;
 }
 const available=a.numbers.find(n=>!db.members.some(m=>numberKey(m.id)===numberKey(n)))||'';
 modal('Accept '+a.name,numericField('Assign personnel ID','id',available,true,false,'Choose an unused numeric ID. The requested billet remains a preference.'),v=>{
  const m=createRecruit(a.name,v.id.trim(),a);a.status='Accepted';a.personnelId=m.id;
 });
}
function admin(){return heading('Administration','Preview access roles and integration status.')+'<div class="notice">Demo only. Changing a role here does not grant real authorization. Production access will be enforced by Supabase policies and verified Discord membership.</div>'+panel('Access roles',table(['Role','Access'],[['Member','Read demo personnel records, own dossier and operational records'],['Recruiter','Review applications and add recruits'],['Trainer','Training and FTX records'],['Proctor','Examination records'],['Leadership','Personnel assignments, ranks, attendance and scores'],['Administrator','Full access, including awards and administrative controls']]))+panel('Integration status',table(['Service','Status'],[['Supabase database',badge('Not connected')],['Discord OAuth',badge('Not connected')],['Raid-Helper attendance',badge('Not connected')],['Arma 3 / ACE statistics',badge('Not connected')]]))+(role==='admin'?panel('Demo tools','<p class="muted">Reset all local fictional changes to the original data.</p><div class="toolbar">'+btn('Reset demo records','reset')+'</div>'):'')}
const pages={home,recruitment,dashboard,orbat,roster,attendance,training:()=>records('training'),exams:()=>records('exams'),awards:()=>records('awards'),leaderboard,shops,dossier,admin};
function render(){renderNav();$('#content').innerHTML=pages[currentRoute]();document.title='SOB | '+titleMap[currentRoute]}
function navigate(){const [page,id]=route();if(page!==currentRoute||id!==currentId){state.query='';state.unit='';state.tab='Overview';if(page==='attendance'&&op(id))state.operation=id;currentRoute=page;currentId=id}render();$('#sidebar').classList.remove('open');$('#menu-toggle').setAttribute('aria-expanded','false');window.scrollTo(0,0)}
function updateResults(){const result=$('#results');if(!result)return;if(currentRoute==='roster')result.innerHTML=rosterRows();else if(currentRoute==='leaderboard')result.innerHTML=leaderboardResults();else if(recordMeta[currentRoute])result.innerHTML=recordsRows(currentRoute);if($('#count'))$('#count').textContent=filtered().length+' personnel'}
const field=(label,name,value='',type='text',required=true)=>'<label class="field">'+h(label)+'<input name="'+attr(name)+'" type="'+type+'" value="'+attr(value)+'" '+(required?'required ':'')+(type==='number'?'min="0" max="100000" step="1" ':'')+'></label>';
const numericField=(label,name,value='',required=false,disabled=false,hint='')=>'<label class="field">'+h(label)+'<input name="'+attr(name)+'" type="text" inputmode="numeric" pattern="[0-9]+" value="'+attr(value)+'" '+(required?'required ':'')+(disabled?'disabled ':'')+'>'+(hint?'<small class="field-hint">'+h(hint)+'</small>':'')+'</label>';
const rankField=value=>'<label class="field">Rank<select name="rank" required>'+db.rankGroups.map(g=>'<optgroup label="'+attr(g.name)+'">'+options(g.values,value)+'</optgroup>').join('')+'</select></label>';
const selectField=(label,name,vals,value)=>'<label class="field">'+h(label)+'<select name="'+attr(name)+'" required>'+options(vals,value)+'</select></label>';
let onSubmit;
let editingMember=null;
function modal(title,fields,callback){$('#dialog-title').textContent=title;$('#dialog-fields').innerHTML='<div class="form-grid">'+fields+'</div>';onSubmit=callback;$('#form-error').textContent='';$('#dialog').showModal()}
const checkList=(name,values,selected)=>'<div class="check-list">'+values.map(v=>'<label class="check-option"><input type="checkbox" name="'+attr(name)+'" value="'+attr(v)+'" '+(selected.includes(v)?'checked':'')+'><span>'+h(v)+'</span></label>').join('')+'</div>';
function multiSelect(label,name,values,selected){
 return '<div class="field full-width"><span>'+h(label)+'</span><details class="multi-select"><summary><span data-selection-label="'+attr(name)+'">'+h(selected.length?selected.join(', '):'Select S-Shops')+'</span><span aria-hidden="true">⌄</span></summary>'+checkList(name,values,selected)+'</details></div>';
}
function billetOptions(unit,original){
 if(unit==='Unassigned')return ['Unbilleted'];
 const e=db.elements.find(x=>x.name===unit);
 if(!e)return [];
 return e.slots.flatMap(slot=>{
  const filled=db.members.filter(m=>m!==original&&m.unit===unit&&slot.billets.includes(m.billet)).length;
  return slot.billets.map(value=>[value,value+' ('+Math.max(0,slot.count-filled)+' open)']);
 });
}
function validateAssignment(v,original){
 if(v.unit==='Unassigned'){
  if(v.billet!=='Unbilleted')throw Error('An unassigned member must be unbilleted.');
  return;
 }
 const e=db.elements.find(x=>x.name===v.unit),slot=e?.slots.find(x=>x.billets.includes(v.billet));
 if(!slot)throw Error('Choose a billet available in the selected element.');
 const filled=db.members.filter(m=>m!==original&&m.unit===v.unit&&slot.billets.includes(m.billet)).length;
 if(filled>=slot.count)throw Error('This billet is full. Choose another available position.');
}
function createRecruit(name,id,application=null){
 if(!name.trim()||!validNumber(id))throw Error('Enter a name and a numeric personnel ID.');
 if(db.members.some(m=>numberKey(m.id)===numberKey(id)))throw Error('Personnel ID already exists.');
 const m={id,name:name.trim(),rank:'Recruit',unit:'Unassigned',billet:'Unbilleted',specialization:'Trooper',commandoNumber:'',status:'Active',shops:[],joined:localDate(),training:[],ftx:[],exams:[],awards:[]};
 if(application)m.recruitmentPreference={day:application.day,billet:application.billet,numbers:application.numbers};
 db.members.push(m);
 // Historical attendance is not retroactively added for a new recruit.
 return m;
}
function addRecruit(){
 modal('Add recruit',field('Name','name')+numericField('Personnel ID','id','',true),v=>createRecruit(v.name,v.id.trim()));
}
function editMember(id){
 const original=member(id);
 editingMember=original||null;
 if(!original&&role==='recruiter'){addRecruit();return;}
 const m=original||{id:'',name:'',rank:'Recruit',unit:'Unassigned',billet:'Unbilleted',specialization:'Trooper',commandoNumber:'',status:'Active',shops:[],joined:localDate()};
 modal(original?'Edit '+m.name:'Add personnel',
 numericField('Personnel ID','id',m.id,true)+field('Name','name',m.name)+
 rankField(m.rank)+numericField('Commando number','commandoNumber',m.commandoNumber,false,!hasCommandoExam(m),hasCommandoExam(m)?'Optional; digits only.':'Pass the Commando Exam in Examinations to assign a number.')+
 selectField('Element','unit',[...new Set(['Unassigned',...db.elements.map(e=>e.name),m.unit])],m.unit)+
 selectField('Billet','billet',billetOptions(m.unit,original),m.billet)+
 selectField('Billeted specialization','specialization',db.catalogs.specializations,m.specialization)+
 selectField('Status','status',['Active','Leave','Reserve','Inactive'],m.status)+
 field('Joined','joined',m.joined,'date')+
 multiSelect('S-Shop','shops',shopOptions(m.shops),m.shops),
 (v,form)=>{
  for(const k of Object.keys(v))v[k]=v[k].trim();
  v.shops=form.getAll('shops'); // preserves all selected values, including no assignments
  v.commandoNumber=v.commandoNumber??'';
  if(!v.id||!v.name||!v.rank||!v.unit||!v.billet||!v.specialization)throw Error('Complete all required fields.');
  validateAssignment(v,original);
  if(!validNumber(v.id))throw Error('Personnel ID must contain digits only.');
  if(db.members.some(x=>numberKey(x.id)===numberKey(v.id)&&x!==original))throw Error('Personnel ID already exists.');
  if(!db.catalogs.ranks.includes(v.rank)||!db.catalogs.specializations.includes(v.specialization))throw Error('Use an approved rank and specialization.');
  if(v.commandoNumber){
   if(!hasCommandoExam(original))throw Error('Pass the Commando Exam before assigning a commando number.');
   if(!validNumber(v.commandoNumber))throw Error('Commando number must contain digits only.');
   if(db.members.some(x=>x!==original&&x.commandoNumber&&numberKey(x.commandoNumber)===numberKey(v.commandoNumber)))throw Error('Commando number already exists.');
  }
  if(original){
   if(original.id!==v.id){
    for(const x of [...db.attendance,...db.scores])if(x.member===original.id)x.member=v.id;
    for(const application of db.applications)if(application.personnelId===original.id)application.personnelId=v.id;
    if(currentId===original.id||currentId===original.legacyId){currentId=v.id;history.replaceState(null,'','#dossier/'+v.id)}
   }
   Object.assign(original,v);
  }else{
   db.members.push({...v,training:[],awards:[],exams:[],ftx:[]});
  }
 });
}
function editAttendance(id){const record=db.attendance.find(a=>a.operation===state.operation&&a.member===id);if(!record)return;modal('Attendance · '+member(id)?.name,selectField('Discord sign-up','signup',['Accepted','Tentative','Declined','Not signed up'],record.signup)+selectField('Attendance','result',['Present','Absent','Excused','Pending'],record.result),v=>Object.assign(record,v))}
function editRecords(key,id){
 const m=member(id);if(!m||!recordMeta[key])return;
 if(key==='awards'){
  const earned=serviceStars(m);
  const groups=db.awardGroups.map(g=>'<fieldset class="record-checks full-width award-category"><legend>'+h(g.name)+'</legend>'+checkList('values',g.values,m.awards)+'</fieldset>').join('');
  const automatic='<fieldset class="record-checks full-width award-category"><legend>Service stars · automatic</legend><p class="muted">Calculated from date joined. All reached milestones are retained.</p><div class="service-star-list">'+db.serviceStarLevels.map(star=>{const date=serviceMilestone(m.joined,star.months);return '<div class="service-star-row"><span>'+starBadge({...star,date},earned.some(e=>e.name===star.name))+'</span><span class="muted">'+(earned.some(e=>e.name===star.name)?'Earned '+h(date):date?'Eligible '+h(date):'Joined date required')+'</span></div>'}).join('')+'</div></fieldset>';
  modal('Edit awards · '+m.name,groups+automatic,(_v,form)=>{m.awards=[...new Set(form.getAll('values'))].filter(a=>db.catalogs.awards.includes(a))});
  return;
 }
 const choices=db.catalogs[key];
 if(key==='training'){
  const groups=db.trainingGroups.map(g=>'<fieldset class="record-checks full-width award-category"><legend>'+h(g.name)+'</legend>'+checkList('values',g.values,m.training)+'</fieldset>').join('');
  modal('Edit training · '+m.name,groups,(_v,form)=>{m.training=[...new Set(form.getAll('values'))].filter(x=>choices.includes(x))});
  return;
 }
 modal('Edit '+recordMeta[key][2]+' · '+m.name,'<fieldset class="record-checks full-width"><legend>'+h(recordMeta[key][2])+'</legend><p class="muted">Check completed records. Uncheck to remove them.</p>'+checkList('values',choices,m[key])+'</fieldset>',(_v,form)=>{
  const selected=[...new Set(form.getAll('values'))].filter(x=>choices.includes(x));
  if(key==='exams'&&selected.some(x=>!m.exams.includes(x)&&!m.ftx.includes(db.specializationTracks.find(t=>t.exam===x).ftx)))throw Error('Record the corresponding passed FTX before recording the examination.');
  if(key==='ftx'&&db.specializationTracks.some(t=>m.ftx.includes(t.ftx)&&m.exams.includes(t.exam)&&!selected.includes(t.ftx)))throw Error('Revoke the corresponding exam before removing a passed FTX.');
  if(key==='exams'&&m.commandoNumber&&!selected.includes(commandoExamName))throw Error('Clear the assigned commando number in Personnel before removing the Commando Exam.');
  m[key]=selected;
 });
}
function editScore(){modal('Record operation score',selectField('Operation','operation',operations(),state.leaderOp||db.operations[0].id)+selectField('Personnel','member',db.members.map(m=>[m.id,m.name+' · '+m.id]),db.members[0].id)+field('Enemy eliminations','enemies',0,'number')+field('Vehicle kills','vehicles',0,'number')+field('Medical revives','revives',0,'number'),v=>{for(const k of ['enemies','vehicles','revives'])v[k]=Number(v[k]);const existing=db.scores.find(s=>s.member===v.member&&s.operation===v.operation);if(existing)Object.assign(existing,v);else db.scores.push(v)})}
$('#content').addEventListener('click',e=>{const el=e.target.closest('[data-action]');if(!el)return;const [action,a,b]=el.dataset.action.split(':');if(action==='tab'){state.tab=a;render();return}if(action==='leader'){state.leaderMode=a;state.query='';render();return}if(action==='org'){document.querySelectorAll('.org-element').forEach(d=>d.open=a==='expand');return}if(!allowedAction(el.dataset.action))return;if(action==='recruit')reviewApplication(a,b);if(action==='add')editMember();if(action==='edit')editMember(a);if(action==='attendance')editAttendance(a);if(action==='records')editRecords(a,b);if(action==='score')editScore();if(action==='reset'&&role==='admin'&&confirm('Reset all demo records?')){db=upgradeDemo(clone(window.SOB_DEMO));save();render();toast('Demo records reset')}});
$('#content').addEventListener('submit',e=>{
 if(e.target.id!=='recruitment-form')return;
 e.preventDefault();
 try{submitApplication(Object.fromEntries(new FormData(e.target)));save();render();toast('Demo application submitted')}
 catch(error){$('#recruitment-error').textContent=error.message}
});
$('#content').addEventListener('input',e=>{if(e.target.id==='query'){state.query=e.target.value;updateResults()}});
$('#content').addEventListener('change',e=>{if(e.target.id==='unit'){state.unit=e.target.value;updateResults()}if(e.target.id==='operation'){state.operation=e.target.value;render()}if(e.target.id==='leader-op'){state.leaderOp=e.target.value;render()}});
$('#role').addEventListener('change',e=>{role=e.target.value;navigate()});
$('#menu-toggle').addEventListener('click',()=>{const open=$('#sidebar').classList.toggle('open');$('#menu-toggle').setAttribute('aria-expanded',String(open))});
$('#sidebar').addEventListener('click',e=>{if(e.target.closest('a')){$('#sidebar').classList.remove('open');$('#menu-toggle').setAttribute('aria-expanded','false')}});
$('#dialog').querySelectorAll('.close').forEach(b=>b.addEventListener('click',()=>$('#dialog').close()));
$('#edit-form').addEventListener('submit',e=>{e.preventDefault();if(!canEdit()){$('#dialog').close();return}try{const form=new FormData(e.target);onSubmit(Object.fromEntries(form),form);const stored=save();$('#dialog').close();render();toast(stored?'Demo record saved locally':'Demo record updated for this session only')}catch(error){$('#form-error').textContent=error.message}});
$('#dialog-fields').addEventListener('change',e=>{
 if(e.target.name==='unit'){
  const billet=$('#dialog-fields select[name="billet"]');
  if(billet){
   const choices=billetOptions(e.target.value,editingMember);
   billet.innerHTML=options(choices,Array.isArray(choices[0])?choices[0][0]:choices[0]);
  }
 }
 if(e.target.name==='shops'){
  const selected=[...$('#dialog-fields').querySelectorAll('input[name="shops"]:checked')].map(c=>c.value);
  const label=$('[data-selection-label="shops"]');if(label)label.textContent=selected.length?selected.join(', '):'Select S-Shops';
 }
});
$('#nav-close').addEventListener('click',()=>{$('#sidebar').classList.remove('open');$('#menu-toggle').setAttribute('aria-expanded','false');$('#menu-toggle').focus()});
$('.skip').addEventListener('click',e=>{e.preventDefault();$('#content').focus()});
addEventListener('hashchange',navigate);navigate();

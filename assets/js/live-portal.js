'use strict';

// First live portal slice. This file never loads the fictional database.
// Every snapshot is requested through the role-checked server RPC.
(() => {
  const $ = id => document.getElementById(id);
  const config = window.SOB_SUPABASE_CONFIG;
  const content = $('live-content');
  const navigation = $('live-navigation');
  const esc = v => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let client, editor, roleViews, records, attendance, command, calendar, memberMap, disciplinary, selectedOperation=null, snapshot = null, page = 'home', query = '', statusFilter = 'Current personnel', groupFilter='', elementFilter='', orbatGroup='', shopGroup='', generation = 0;
  const isAdmin=()=>snapshot?.access?.administrator===true;
  const isAuditor=()=>isAdmin()||snapshot?.access?.audit_admin===true;
  const selfId=()=>snapshot?.access?.self;
  const isLeader=()=>isAdmin()||snapshot?.access?.leadership===true;
  const isAttendanceLeader=()=>isLeader()||snapshot?.access?.attendance_leadership===true;
  const modules=['training','assessment','awards','recruitment'];
  const allowedModule=p=>p==='training'?isAdmin()||snapshot?.access?.trainer===true:p==='recruitment'?isAdmin()||snapshot?.access?.recruiter===true||snapshot?.access?.brigade===true:isLeader();
  const canManage=p=>isAdmin()||p?.can_manage===true;
  const archived = p => ['Discharged','Retired'].includes(p.status);
  const current = p => !archived(p);
  const btn = (text,action) => '<button type="button" class="btn" data-action="'+esc(action)+'">'+esc(text)+'</button>';
  const panel = (title,body) => '<section class="panel"><div class="panelheader"><h2>'+esc(title)+'</h2></div>'+body+'</section>';
  const kpi = (label,value) => '<div class="kpi"><div class="label">'+esc(label)+'</div><div class="value">'+esc(value)+'</div></div>';
  const personSlot = p => snapshot.billet_slots.find(s=>s.id===p.billet_slot_id);
  const element = id => snapshot.elements.find(e=>e.id===id);
  function elementName(id) {
    const chain=[], seen=new Set();
    let e=element(id);
    while (e && !seen.has(e.id)) {
      seen.add(e.id);
      if (e.kind!=='brigade') chain.unshift(e.callsign?e.callsign+' ('+e.name+')':e.name);
      e=element(e.parent_id);
    }
    return chain.join(' / ') || '—';
  }
  function assignment(p) {
    if(archived(p)) return 'Archived';
    if(p.status==='Reserve') return 'Reserves';
    const slot=personSlot(p);
    return slot ? elementName(slot.element_id) : 'Unbilleted';
  }
  // Directory labels are display-only; preserve the full ORBAT path for search and tooltips.
  function compactAssignment(p) {
    const slot=personSlot(p);
    if(archived(p)||p.status==='Reserve'||!slot) return assignment(p);
    const chain=[], seen=new Set();
    for(let e=element(slot.element_id);e&&!seen.has(e.id);e=element(e.parent_id)){
      chain.push(e);seen.add(e.id);
    }
    const platoon=chain.find(e=>e.kind==='platoon');
    const company=chain.find(e=>e.kind==='company');
    const subunit=chain.find(e=>!['brigade','company','platoon','headquarters'].includes(e.kind));
    let label, prefix;
    if(platoon){
      const name=platoon.name.replace(/\s+platoon$/i,'');
      label=subunit?name+' '+subunit.name:name+' Platoon';
      prefix=subunit?.kind==='squad'?'Squad':subunit?.kind==='warden'?'Warden':'Platoon';
    } else if(company){
      const name=company.name.replace(/\s+company$/i,'');
      label=subunit?name+' '+subunit.name:name+' Company';
      prefix=subunit?.kind==='warden'?'Warden':subunit?.kind==='squad'?'Squad':'Company';
    } else {
      const leaf=chain[0];
      label=leaf?.kind==='brigade'?'Brigade':String(leaf?.name||'').replace(/\s+(?:HQ|Headquarters)$/i,'');
      prefix=/^Warden\b/i.test(label)?'Warden':/^Brigade\b/i.test(label)?'Brigade':'';
    }
    const title=String(slot.title||'').trim();
    const role=prefix?title.replace(new RegExp('^'+prefix+'\\s+','i'),''):title;
    return [label,role].filter(Boolean).join(' ')||assignment(p);
  }
  function badge(s) { return '<span class="live-status '+(s==='Active'?'active':'')+'">'+esc(s)+'</span>'; }
  function currentPeople() { return snapshot.personnel.filter(current); }
  function occupiedSlots() {
    const slots=new Set(snapshot.billet_slots.map(s=>s.id));
    return new Set(currentPeople().filter(p=>slots.has(p.billet_slot_id)).map(p=>p.billet_slot_id));
  }
  function rosterSummary() {
    const people=currentPeople(), occupied=occupiedSlots();
    return '<div class="live-kpis">'+kpi('Current personnel',people.length)+kpi('Authorized billets',snapshot.billet_slots.length)+
      kpi('Occupied billets',occupied.size)+kpi('Vacant billets',Math.max(0,snapshot.billet_slots.length-occupied.size))+
      kpi('Unbilleted',people.filter(p=>p.status!=='Reserve'&&!personSlot(p)).length)+kpi('Reserves',people.filter(p=>p.status==='Reserve').length)+'</div>';
  }
  function pageHead(title,desc) {
    return '<div class="pagehead"><div><h1>'+esc(title)+'</h1><p class="muted">'+esc(desc)+'</p></div>'+btn('Refresh database','refresh')+'</div>';
  }
  function home() {
    const cards=[
      ['orbat','ORBAT','Explore companies, platoons and detachments.','organization'],
      ['personnel','Personnel','Browse member records and assignments.','personnel'],
      ['leaderboard','Operation leaderboard','Review operation scores.','leaderboard'],
      ['shops','S-Shop directory','Find department teams and staff.','shops'],
      ['attendance',isAttendanceLeader()?'Operations & attendance':'Submit attendance','Review operation rosters and attendance.','attendance'],
      ['training','Training records','Manage qualifications and completions.','training'],
      ['assessment','FTX / Exams','Manage field training and exam results.','exams'],
      ['awards','Awards & decorations','Review and issue service awards.','awards'],
      ['recruitment','Recruitment','Review applications and onboarding.','recruitment'],
      ['map','Member Map','Explore the community map.','map']
    ].filter(([id])=>!modules.includes(id)||allowedModule(id));
    return '<section class="homehero live-homehero"><div class="hero-copy"><div class="eyebrow">Special Operations Brigade</div><h1>Republic Command</h1><p>Your service record, unit resources and operational information in one place.</p><div class="row">'+
      '<button type="button" class="btn primary" data-go="my-dossier">My Dossier</button>'+
      (selfId()?'<button type="button" class="btn" data-action="reserve-requests">Reserve requests</button>':'')+(isLeader()?'<button type="button" class="btn" data-go="dashboard">Command dashboard</button>':'')+'</div></div></section>'+
      '<section class="home-section"><h2>Personnel resources</h2><div class="grid homecards live-homecards">'+cards.map(([id,title,desc,art])=>
        '<button type="button" class="homecard" data-go="'+esc(id)+'"><div class="homeart art-'+art+'" aria-hidden="true"></div><div class="homecardcopy"><h3>'+esc(title)+'</h3><p>'+esc(desc)+'</p></div></button>').join('')+
      '</div></section><p class="small muted live-home-connection">Supabase snapshot received successfully. Last refreshed: '+esc(new Date(snapshot.read_at).toLocaleString())+'</p>';
  }
  // Sort by canonical organization names, never by editable callsigns.
  const naturalOrder=(a,b)=>a.localeCompare(b,undefined,{numeric:true,sensitivity:'base'});
  function elementPriority(e) {
    if(e.kind==='headquarters') return 0;
    if(e.kind==='warden') return 4;
    if(e.kind==='platoon') return /^(alpha|bravo|charlie)(?:[ -]|$)/i.test(e.name)?1:2;
    return 3;
  }
  function billetPriority(s) {
    const title=s.title.toLowerCase();
    const brigadeOrder=['brigade commander','brigade xo','brigade ncoic','brigade s-shop commander','brigade advisor'];
    if(brigadeOrder.includes(title))return brigadeOrder.indexOf(title);
    if(/\bco$|^squad lead$|^section lead$/.test(title))return 0;
    if(/\bxo$|^2ic$/.test(title))return 1;
    if(title==='3ic')return 2;
    if(title==='trooper')return 3;
    return 4;
  }
  // Higher command ranks appear first, independently of billet title.
  const rankOrder=['Brigade Commander','Major','Captain','First Lieutenant','Second Lieutenant','Director','First Sergeant','Sergeant Major','Sergeant','Corporal','Lance Corporal','WOC','WO4','WO3','WO2','WO1','Specialist','Veteran Trooper','Senior Trooper','Trooper','Recruit'];
  function rankPriority(p){const i=rankOrder.findIndex(r=>r.toLowerCase()===String(p?.rank||'').toLowerCase());return i<0?999:i;}
  function rankCompare(a,b){return rankPriority(a)-rankPriority(b)||String(a.name).localeCompare(String(b.name));}
  const orgTitle=e=>e.callsign?e.callsign+' ('+e.name+')':e.name;
  const orgChildren=e=>snapshot.elements.filter(x=>x.parent_id===e.id).sort((a,b)=>elementPriority(a)-elementPriority(b)||naturalOrder(a.name,b.name));
  const orgSeats=e=>snapshot.billet_slots.filter(s=>s.element_id===e.id).sort((a,b)=>billetPriority(a)-billetPriority(b)||naturalOrder(a.title,b.title)||a.seat_number-b.seat_number);
  function orgStrength(e){
    const seats=snapshot.billet_slots.filter(s=>belongsTo(s.element_id,e.id)), occupied=occupiedSlots();
    return {filled:seats.filter(s=>occupied.has(s.id)).length,total:seats.length};
  }
  function strengthLabel(e){
    const {filled,total}=orgStrength(e);
    return '<span class="orbat-strength">'+esc(filled)+' / '+esc(total)+' filled</span>';
  }
  function orgSeatRows(e){
    const seats=orgSeats(e), people=currentPeople();
    return seats.map(s=>{
      const p=people.find(p=>p.billet_slot_id===s.id);
      const title=s.title+(seats.filter(x=>x.title===s.title).length>1?' '+s.seat_number:'');
      return '<div class="orbat-seat'+(p?'':' vacant-seat')+'"><span class="orbat-role">'+esc(title)+'</span>'+
        (p?'<button class="orbat-person" type="button" data-action="dossier" data-id="'+esc(p.id)+'" title="'+esc('Open dossier: '+p.name)+'">'+esc(p.name)+'</button>':'<small class="live-vacant">Vacant</small>')+'</div>';
    }).join('');
  }
  function orgUnit(e,seen=new Set()){
    if(seen.has(e.id))return '';
    const next=new Set(seen);next.add(e.id);
    const children=orgChildren(e),seats=orgSeatRows(e);
    return '<section class="orbat-unit unit-'+esc(e.kind)+'"><header><h3>'+esc(orgTitle(e))+'</h3>'+strengthLabel(e)+'</header>'+
      (seats?'<div class="orbat-seat-list">'+seats+'</div>':'')+
      (children.length?'<div class="orbat-subunits">'+children.map(c=>orgUnit(c,next)).join('')+'</div>':'')+'</section>';
  }
  function orgCompanyCard(e){
    const {filled,total}=orgStrength(e);
    const sub=orgChildren(e).filter(c=>c.kind!=='headquarters');
    return '<button type="button" class="orbat-company-card" data-action="orbat-switch" data-id="'+esc(e.id)+'"><div class="orbat-company-header"><h3>'+esc(orgTitle(e))+'</h3>'+strengthLabel(e)+'</div>'+
      '<progress value="'+filled+'" max="'+Math.max(total,1)+'" aria-label="'+esc(filled+' of '+total+' billets filled')+'"></progress><div class="orbat-company-units">'+sub.map(c=>'<span>'+esc(orgTitle(c))+' <small>'+esc(orgStrength(c).filled+'/'+orgStrength(c).total)+'</small></span>').join('')+'</div><span class="orbat-link">View company roster →</span></button>';
  }
  function orbatContents(){
    const root=snapshot.elements.find(e=>e.kind==='brigade'), children=root?orgChildren(root):[];
    const companies=children.filter(e=>e.kind==='company').sort((a,b)=>naturalOrder(a.name,b.name));
    const hq=children.filter(e=>e.kind!=='company');
    if(orbatGroup==='unassigned'){
      return '<div class="orbat-two-col">'+['Unbilleted','Reserves'].map(label=>{const people=currentPeople().filter(p=>assignment(p)===label).sort(rankCompare);return '<section class="orbat-unit"><header><h3>'+label+'</h3><span class="orbat-strength">'+people.length+' personnel</span></header><div class="orbat-seat-list">'+(people.map(p=>'<div class="orbat-seat"><span class="orbat-role">'+esc(p.rank)+'</span><button type="button" class="orbat-person" data-action="dossier" data-id="'+esc(p.id)+'">'+esc(p.name)+'</button></div>').join('')||'<p class="muted small">No personnel.</p>')+'</div></section>';}).join('')+'</div>';
    }
    const company=companies.find(e=>e.id===orbatGroup);
    if(company){
      const direct=orgChildren(company),staff=direct.filter(e=>e.kind==='headquarters'),platoons=direct.filter(e=>e.kind==='platoon'),other=direct.filter(e=>!['headquarters','platoon'].includes(e.kind));
      return '<div class="orbat-section-title"><h2>'+esc(orgTitle(company))+'</h2>'+strengthLabel(company)+'</div>'+
        (orgSeats(company).length?'<section class="orbat-unit"><header><h3>Company staff</h3></header><div class="orbat-seat-list">'+orgSeatRows(company)+'</div></section>':'')+
        '<div class="orbat-staff-grid">'+staff.map(e=>orgUnit(e)).join('')+'</div>'+
        '<div class="orbat-platoon-grid">'+platoons.map(e=>orgUnit(e)).join('')+'</div>'+
        (other.length?'<div class="orbat-section-title"><h2>Detachments</h2></div><div class="orbat-two-col">'+other.map(e=>orgUnit(e)).join('')+'</div>':'');
    }
    return '<div class="orbat-section-title"><h2>Brigade headquarters</h2></div><div class="orbat-staff-grid">'+(root&&orgSeats(root).length?'<section class="orbat-unit"><header><h3>'+esc(root.name)+'</h3></header><div class="orbat-seat-list">'+orgSeatRows(root)+'</div></section>':'')+hq.map(e=>orgUnit(e)).join('')+'</div>'+
      '<div class="orbat-section-title"><h2>Companies</h2></div><div class="orbat-company-grid">'+companies.map(orgCompanyCard).join('')+'</div>'+
      '<button type="button" class="orbat-unassigned-link" data-action="orbat-switch" data-id="unassigned"><span>Unbilleted &amp; reserves</span><span>'+currentPeople().filter(p=>['Unbilleted','Reserves'].includes(assignment(p))).length+' personnel →</span></button>';
  }
  function orbatTabs(){
    const companies=snapshot.elements.filter(e=>e.kind==='company').sort((a,b)=>naturalOrder(a.name,b.name));
    return [{id:'',name:'Brigade'},...companies,{id:'unassigned',name:'Unbilleted / reserves'}].map(e=>'<button type="button" class="orbat-tab'+(orbatGroup===e.id?' selected':'')+'" aria-pressed="'+(orbatGroup===e.id)+'" data-action="orbat-switch" data-id="'+esc(e.id)+'">'+esc(e.name)+'</button>').join('');
  }
  function orbat() {
    const companies=snapshot.elements.filter(e=>e.kind==='company');
    if(!['','unassigned',...companies.map(e=>e.id)].includes(orbatGroup))orbatGroup='';
    return pageHead('ORBAT','Live organization and authorized billet slots.')+rosterSummary()+
      '<div class="orbat-tabs" id="orbat-tabs" aria-label="Organization view">'+orbatTabs()+'</div><div id="orbat-tree">'+orbatContents()+'</div>';
  }
  function belongsTo(id,ancestor) {
    const seen=new Set();
    for(let e=element(id);e&&!seen.has(e.id);e=element(e.parent_id)){if(e.id===ancestor)return true;seen.add(e.id);}
    return false;
  }
  function filterOptions(items,value) {
    return items.map(i=>'<option value="'+esc(i.id)+'"'+(value===i.id?' selected':'')+'>'+esc(i.name)+'</option>').join('');
  }
  function filterGroups() {
    const root=snapshot.elements.find(e=>e.kind==='brigade');
    return [{id:'',name:'All groups'},{id:'unbilleted',name:'Unbilleted / reserves'},...snapshot.elements.filter(e=>e.parent_id===root?.id)];
  }
  function filterElements() {
    return [{id:'',name:'All elements'},...snapshot.elements.filter(e=>groupFilter&&belongsTo(e.id,groupFilter)).map(e=>({id:e.id,name:elementName(e.id)}))];
  }
  function filters() {
    return '<label>Company / HQ <select id="filter-group">'+filterOptions(filterGroups(),groupFilter)+'</select></label><label>Element <select id="filter-element">'+filterOptions(filterElements(),elementFilter)+'</select></label>';
  }
  function passesFilter(p) {
    const e=personSlot(p)?.element_id;
    return (!groupFilter||(groupFilter==='unbilleted'?!e:belongsTo(e,groupFilter)))&&(!elementFilter||belongsTo(e,elementFilter));
  }
  function personnelRows(scoped=false) {
    const term=query.toLowerCase().trim();
    const list=snapshot.personnel.filter(p=>(!scoped||canManage(p))&&passesFilter(p)&&(statusFilter==='All personnel'||(statusFilter==='Archived personnel'?archived(p):current(p))) &&
      [p.personnel_number,p.commando_number,p.name,p.rank,p.status,assignment(p),compactAssignment(p),personSlot(p)?.title,p.specialization].join(' ').toLowerCase().includes(term)).sort(rankCompare);
    return '<p class="small muted">'+list.length+' records</p><div class="live-table-wrap"><table class="live-table"><thead><tr>'+
      ['Personnel ID','Commando #','Name','Rank','Assignment','Operations','Status','Joined','Actions'].map(t=>'<th'+(t==='Assignment'?' class="directory-assignment"':'')+'>'+t+'</th>').join('')+'</tr></thead><tbody>'+
      (list.length?list.map(p=>'<tr><td>'+esc(p.personnel_number)+'</td><td>'+esc(p.commando_number||'—')+'</td><td><strong>'+esc(p.name)+'</strong></td><td>'+esc(p.rank)+'</td><td class="directory-assignment" title="'+esc([assignment(p),personSlot(p)?.title].filter(Boolean).join(' · '))+'">'+esc(compactAssignment(p))+'</td><td>'+esc(p.operation_count??0)+'</td><td>'+badge(p.status)+'</td><td>'+esc(p.joined_on||'—')+'</td><td><button type="button" class="btn" data-action="dossier" data-id="'+esc(p.id)+'">Dossier</button>'+ (canManage(p)?'<button type="button" class="btn" data-action="edit-person" data-id="'+esc(p.id)+'">Manage</button>':'')+(command?.membershipButton(p)||'')+'</td></tr>').join(''):
      '<tr><td colspan="9" class="muted">No matching personnel. No fictional records are imported into Supabase.</td></tr>')+'</tbody></table></div>';
  }
  function personnel() {
    return pageHead('Personnel','Community personnel directory.')+
      panel('Personnel directory','<div class="toolbar">'+(isAdmin()?'<button type="button" class="btn primary" data-action="add-person">Add personnel</button>':'')+'<label>Search <input class="live-search" id="live-search" type="search" placeholder="Name, number, rank…" value="'+esc(query)+'"></label>'+filters()+
      (isAdmin()?'<label>Show <select id="live-status-filter">'+['Current personnel','Archived personnel','All personnel'].map(s=>'<option'+(s===statusFilter?' selected':'')+'>'+s+'</option>').join('')+'</select></label>':'')+'</div>'+
      '<div id="live-personnel-results">'+personnelRows()+'</div>');
  }
  function leaderboard() {
    const scores=[...(snapshot.scores||[])].sort((a,b)=>b.enemy_eliminations-a.enemy_eliminations||b.vehicle_kills-a.vehicle_kills||b.medical_revives-a.medical_revives);
    return pageHead('Leaderboard','Recorded operation statistics.')+panel('Operation totals','<div class="live-table-wrap"><table class="live-table"><thead><tr><th>Name</th><th>Enemy eliminations</th><th>Vehicle kills</th><th>Medical revives</th></tr></thead><tbody>'+
      (scores.length?scores.map(s=>'<tr><td>'+esc(s.name)+'</td><td>'+esc(s.enemy_eliminations)+'</td><td>'+esc(s.vehicle_kills)+'</td><td>'+esc(s.medical_revives)+'</td></tr>').join(''):'<tr><td colspan="4">No operation statistics recorded.</td></tr>')+'</tbody></table></div>');
  }
  // Titles affect presentation only, never permissions or stored team order.
  function legacyShopTitlePriority(title) {
    if (/\bhead\b/i.test(title||'')) return 0;
    if (/\blead\b/i.test(title||'')) return 1;
    return 2;
  }
  function shopTitlePriority(title,catalog) {
    const configured=catalog.get(title);
    return configured?Number(configured.sort_order):catalog.size?Number.MAX_SAFE_INTEGER-2+legacyShopTitlePriority(title):legacyShopTitlePriority(title);
  }
  function shopTitleOnOverview(title,catalog) {
    return catalog.has(title)?catalog.get(title).show_on_overview===true:legacyShopTitlePriority(title)<2;
  }
  function shopRoster(shop,people) {
    const catalog=new Map((snapshot.shop_titles||[]).filter(t=>t.shop_id===shop.id).map(t=>[t.name,t]));
    const members=(snapshot.shop_members||[]).filter(m=>m.shop_id===shop.id&&people.has(m.personnel_id))
      .sort((a,b)=>shopTitlePriority(a.title,catalog)-shopTitlePriority(b.title,catalog)||
        people.get(a.personnel_id).name.localeCompare(people.get(b.personnel_id).name,undefined,{sensitivity:'base'})||
        String(a.title||'').localeCompare(String(b.title||''))||a.personnel_id.localeCompare(b.personnel_id));
    const teams=(snapshot.teams||[]).filter(t=>t.shop_id===shop.id);
    return {members,teams,people,catalog,staff:members.filter(m=>!m.team_id),
      memberCount:new Set(members.map(m=>m.personnel_id)).size};
  }
  function shopTitle(m,catalog) {
    if(!m.title)return '';
    const highlighted=shopTitleOnOverview(m.title,catalog);
    return highlighted?'<span class="shop-title '+(legacyShopTitlePriority(m.title)===0?'shop-title-head':'shop-title-lead')+'">'+esc(m.title)+'</span>':'<span class="muted small">· '+esc(m.title)+'</span>';
  }
  function shopMemberLabel(m,people,catalog) {
    const title=shopTitle(m,catalog);
    return '<span class="shop-member-name">'+esc(people.get(m.personnel_id).name)+(title?' '+title:'')+'</span>';
  }
  function shopOverviewCard(shop,roster) {
    const leadership=(name,rows)=>{
      const leads=rows.filter(m=>shopTitleOnOverview(m.title,roster.catalog));
      return leads.length?'<span class="shop-overview-lead-group"><strong>'+esc(name)+'</strong>'+leads.map(m=>shopMemberLabel(m,roster.people,roster.catalog)).join('')+'</span>':'';
    };
    const leads=leadership('Department leadership',roster.staff)+roster.teams.map(t=>leadership(t.name,roster.members.filter(m=>m.team_id===t.id))).join('');
    return '<button type="button" class="shop-overview-card orbat-company-card" data-action="shop-switch" data-id="'+esc(shop.id)+'">'+
      '<span class="shop-overview-heading"><strong>'+esc(shop.id+' · '+shop.name)+'</strong></span>'+
      '<span class="shop-overview-counts">'+roster.memberCount+' '+(roster.memberCount===1?'member':'members')+' · '+roster.teams.length+' '+(roster.teams.length===1?'team':'teams')+'</span>'+
      '<span class="shop-overview-leads">'+(leads||'<span class="small muted">No titles selected for the overview.</span>')+'</span>'+
      '<span class="orbat-link">View shop roster →</span></button>';
  }
  function shopDetail(shop,roster) {
    const group=(team,rows)=>'<section class="panel shop-roster-group"><div class="row between"><h3>'+esc(team?.name||'Department staff / no team')+'</h3>'+
      (team?(command?.teamControls(shop,team)||''):'')+'</div>'+
      (rows.map(m=>'<div class="live-seat">'+shopMemberLabel(m,roster.people,roster.catalog)+(command?.membershipButton(roster.people.get(m.personnel_id),'Edit membership')||'')+'</div>').join('')||'<p class="muted small">No assigned members.</p>')+'</section>';
    const staffGroup=group(null,roster.staff),teams='<div class="shop-roster-grid">'+roster.teams.map(t=>group(t,roster.members.filter(m=>m.team_id===t.id))).join('')+'</div>';
    return '<div class="orbat-section-title shop-detail-heading"><h2>'+esc(shop.id+' · '+shop.name)+'</h2><span class="orbat-strength">'+roster.memberCount+' '+(roster.memberCount===1?'member':'members')+' · '+roster.teams.length+' '+(roster.teams.length===1?'team':'teams')+'</span></div>'+
      (command?.shopControls(shop)||'')+(roster.staff.length?staffGroup+teams:teams+staffGroup);
  }
  function shopTabs() {
    return [{id:'',name:'Overview'},...(snapshot.shops||[]).map(s=>({id:s.id,name:s.id}))].map(s=>
      '<button type="button" class="orbat-tab'+(shopGroup===s.id?' selected':'')+'" aria-pressed="'+(shopGroup===s.id)+'" data-action="shop-switch" data-id="'+esc(s.id)+'">'+esc(s.name)+'</button>').join('');
  }
  function shopContents() {
    const people=new Map(snapshot.personnel.map(p=>[p.id,p])),shops=snapshot.shops||[],selected=shops.find(s=>s.id===shopGroup);
    return selected?shopDetail(selected,shopRoster(selected,people)):
      '<div class="orbat-company-grid shop-overview-grid">'+(shops.map(s=>shopOverviewCard(s,shopRoster(s,people))).join('')||'<p class="muted">No S-Shops recorded.</p>')+'</div>';
  }
  function shops() {
    if(shopGroup&&!(snapshot.shops||[]).some(s=>s.id===shopGroup))shopGroup='';
    return pageHead('S-Shops','Department overview and team rosters.')+
      '<div id="shop-tabs" class="orbat-tabs" aria-label="S-Shop view">'+shopTabs()+'</div><p id="shop-message" class="live-error" role="status"></p><div id="shop-content">'+shopContents()+'</div>';
  }
  function audit(){return pageHead('Audit dashboard','Paperwork completion and record review.')+(command?.auditDashboardShell()||'');}
  function dashboard() {
    const scope=snapshot.access.scope_roots||[];
    const count=currentPeople().filter(p=>canManage(p)).length;
    return pageHead('Leadership dashboard','Your authorized personnel scope.')+(command?.dashboardShell()||'')+
      (command?'':'<div class="live-kpis">'+kpi('Personnel in scope',count)+kpi('Assigned scopes',isAdmin()?'All':scope.length)+'</div>')+
      (isAdmin()||snapshot.access.brigade?panel('Sign-up compliance','<button class="btn primary" data-go="strikes">Open brigade strike register</button>'):'')+
      (isAdmin()?panel('Reserve requests','<button class="btn" data-action="reserve-requests">Review reserve requests'+(snapshot.reserve_pending_count?' · '+esc(snapshot.reserve_pending_count)+' pending':'')+'</button>'):'')+
      panel('Jurisdiction',isAdmin()?'<p>All brigade elements.</p>':scope.map(id=>'<p>'+esc(elementName(id)==='—'?'Brigade':elementName(id))+'</p>').join(''))+
      panel('Personnel in scope','<div class="toolbar"><label>Search <input class="live-search" id="live-search" value="'+esc(query)+'" placeholder="Name or number"></label>'+filters()+'</div><div id="live-personnel-results">'+personnelRows(true)+'</div>');
  }
  function render() {
    if(!snapshot) return;
    navigation.hidden=false;
    if((page==='disciplinary'&&!disciplinary?.hasLeadership())||(page==='strikes'&&!(isAdmin()||snapshot.access.brigade))||(page==='dashboard'&&!isLeader())||(page==='audit'&&!isAuditor())||(modules.includes(page)&&!allowedModule(page)))page='home';
    $('live-page-name').textContent=({home:'Home',orbat:'ORBAT',personnel:'Personnel',leaderboard:'Leaderboard',map:'Member Map',shops:'S-Shops',dashboard:'Leadership dashboard',audit:'Audit dashboard',training:'Training',assessment:'FTX / Exams',awards:'Awards',recruitment:'Recruitment',attendance:'Attendance',strikes:'Brigade strike register',disciplinary:'Disciplinary actions'})[page];
    for(const key of ['home','orbat','personnel','leaderboard','map','shops','dashboard','attendance',...modules])$('nav-'+key).classList.toggle('active',key===page);
    const auditNav=$('nav-audit');if(auditNav){auditNav.hidden=!isAuditor();auditNav.classList.toggle('active',page==='audit');}
    const daNav=$('nav-disciplinary');if(daNav){daNav.hidden=!disciplinary?.hasLeadership();daNav.classList.toggle('active',page==='disciplinary');}
    $('nav-dashboard').hidden=!isLeader();$('nav-roles').hidden=!isAdmin();
    for(const key of modules)$('nav-'+key).hidden=!allowedModule(key);
    $('nav-attendance').hidden=!isAttendanceLeader();
    for(const section of (navigation.querySelectorAll?.('.sidebar-section')||[]))section.hidden=!Array.from(section.querySelectorAll('.navitem')).some(item=>!item.hidden);
    if(page==='disciplinary'){records?.close();attendance?.close();memberMap?.close();disciplinary?.open();return;}
    disciplinary?.close();
    if(page==='map'){records?.close();attendance?.close();memberMap?.open();return;}
    memberMap?.close();
    if(page==='attendance'||page==='strikes'){records?.close();attendance?.open(page,selectedOperation);selectedOperation=null;return;}
    attendance?.close();
    if(modules.includes(page)){records?.open(page);return;}
    records?.close();
    content.innerHTML=({home,orbat,personnel,leaderboard,shops,dashboard,audit})[page]();
    if(page==='dashboard')command?.loadDashboard();
    if(page==='audit')command?.loadAuditDashboard();
  }
  function unavailable(msg) {
    generation++;
    disciplinary?.clear();calendar?.clear();command?.reset();editor?.close();roleViews?.close();records?.close();attendance?.close();
    snapshot=null;shopGroup='';
    $('live-identity').textContent='';
    navigation.hidden=true;
    $('live-page-name').textContent='Access';
    content.innerHTML=panel('Live portal unavailable','<p class="live-error">'+esc(msg)+'</p><div class="actions"><a href="./" class="btn">Return to sign-in</a>'+btn('Retry','refresh')+'</div>');
  }
  async function load() {
    const request=++generation;
    disciplinary?.clear();calendar?.clear();command?.reset();snapshot=null;navigation.hidden=true;
    content.innerHTML=panel('Checking access','<p class="muted">Requesting a verified database snapshot…</p>');
    if(!client){unavailable('Authentication library failed to load. Reload the page.');return;}
    try {
      const verified=await client.auth.getUser();
      if(request!==generation)return;
      if(verified.error||!verified.data?.user?.identities?.some(i=>i.provider==='discord')){
        unavailable('Sign in with Discord before opening the live portal.');return;
      }
      const result=await client.rpc('sob_role_portal',{p_action:'snapshot',p_data:{}});
      if(request!==generation)return;
      if(result.error||!result.data?.access||!Array.isArray(result.data?.elements)||!Array.isArray(result.data?.billet_slots)||!Array.isArray(result.data?.personnel)){
        unavailable('Member access or migration 005 could not be verified. No live data was loaded.');return;
      }
      snapshot=result.data;
      if(disciplinary){await disciplinary.access();if(request!==generation)return;}
      if(!isAdmin())statusFilter='Current personnel';
      $('live-identity').textContent=isAdmin()?'Administrator':isLeader()?'Leadership':'Member';
      render();command?.loadInbox();calendar?.load();
    } catch {
      if(request!==generation)return;
      unavailable('The database connection could not be verified. No live data was loaded.');
    }
  }
  document.addEventListener('click',e=>{
    const target=e.target.closest('[data-page],[data-go],[data-action]');
    if(!target)return;
    if(target.dataset.action==='refresh'){load();return;}
    if(snapshot&&target.dataset.action==='add-person'&&isAdmin()){editor?.open();return;}
    if(snapshot&&target.dataset.action==='reserve-requests'){roleViews?.reserves();return;}
    if(snapshot&&page==='orbat'&&target.dataset.action==='orbat-switch'){const id=target.dataset.id;if(['','unassigned',...snapshot.elements.filter(e=>e.kind==='company').map(e=>e.id)].includes(id)){orbatGroup=id;$('orbat-tabs').innerHTML=orbatTabs();$('orbat-tree').innerHTML=orbatContents();$('orbat-tabs').querySelector?.('.selected')?.focus();}return;}
    if(snapshot&&page==='shops'&&target.dataset.action==='shop-switch'){const id=target.dataset.id;if(id===''||(snapshot.shops||[]).some(s=>s.id===id)){shopGroup=id;$('shop-tabs').innerHTML=shopTabs();$('shop-content').innerHTML=shopContents();if($('shop-message'))$('shop-message').textContent='';$('shop-tabs').querySelector?.('.selected')?.focus();}return;}
    if(snapshot&&target.dataset.action==='roles'&&isAdmin()){roleViews?.roles();return;}
    if(snapshot&&(target.dataset.go==='my-dossier'||target.dataset.page==='my-dossier')){if(selfId())roleViews?.dossier(selfId());return;}
    if(snapshot&&target.dataset.action==='dossier'){roleViews?.dossier(target.dataset.id);return;}
    if(snapshot&&target.dataset.action==='edit-person'&&canManage(snapshot.personnel.find(p=>p.id===target.dataset.id))){if(isAdmin())editor?.open(target.dataset.id);else roleViews?.leadEdit(target.dataset.id);return;}
    const selected=target.dataset.page||target.dataset.go;
    if(snapshot&&(['home','orbat','personnel','leaderboard','map','shops','attendance'].includes(selected)||(selected==='strikes'&&(isAdmin()||snapshot.access.brigade))||(selected==='dashboard'&&isLeader())||(selected==='audit'&&isAuditor())||(selected==='disciplinary'&&disciplinary?.hasLeadership())||(modules.includes(selected)&&allowedModule(selected)))){if(selected==='map')roleViews?.close();if(selected==='shops')shopGroup='';page=selected;render();}
  });
  document.addEventListener('input',e=>{
    if(snapshot&&e.target.id==='live-search'){query=e.target.value;$('live-personnel-results').innerHTML=personnelRows(page==='dashboard');}
  });
  document.addEventListener('change',e=>{
    if(snapshot&&e.target.id==='filter-group'){groupFilter=e.target.value;elementFilter='';$('filter-element').innerHTML=filterOptions(filterElements(),'');$('live-personnel-results').innerHTML=personnelRows(page==='dashboard');}
    if(snapshot&&e.target.id==='filter-element'){elementFilter=e.target.value;$('live-personnel-results').innerHTML=personnelRows(page==='dashboard');}
    if(snapshot&&e.target.id==='live-status-filter'){statusFilter=e.target.value;$('live-personnel-results').innerHTML=personnelRows(page==='dashboard');}
  });
  $('live-sign-out').addEventListener('click',async()=>{
    if(!client){window.location.href='./';return;}
    generation++;disciplinary?.clear();calendar?.clear();command?.reset();editor?.close();roleViews?.close();records?.close();attendance?.close();snapshot=null;navigation.hidden=true;
    $('live-identity').textContent='';
    content.innerHTML=panel('Signing out','<p>Clearing the local session…</p>');
    try {const result=await client.auth.signOut({scope:'local'});if(result.error)throw result.error;window.location.href='./';}
    catch {unavailable('Sign-out could not be confirmed. Close this tab or retry sign-out.');}
  });
  try {
    if(config&&window.supabase?.createClient) {
      client=window.supabase.createClient(config.url,config.publishableKey,{auth:{flowType:'pkce',detectSessionInUrl:false,persistSession:true,autoRefreshToken:true,storage:window.sessionStorage,storageKey:'sob-personnel-auth-v1'}});
      client.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT')unavailable('Your session has ended. Sign in again.');});
    }
  } catch {client=null;}
  if(window.SOBMemberMap)memberMap=window.SOBMemberMap({client,getSnapshot:()=>snapshot,esc,content});
  if(window.SOBPersonnelEditor) editor=window.SOBPersonnelEditor({getSnapshot:()=>snapshot,esc,elementName,
    rpc:async(action,data)=>{const result=await client.rpc('sob_manage_personnel',{p_action:action,p_data:data});
      if(result.error){const code=result.error.code;throw Error(code==='42883'||code==='PGRST202'?'Personnel management migration 004 is not installed.':code==='23505'?'Name, number, account or billet is already in use.':code==='42501'?'Administrator access required.':result.error.message||'Database request failed.');}return result.data;},
    onSaved:async()=>{page='personnel';await load();}});
  if(window.SOBDisciplinary&&client)disciplinary=window.SOBDisciplinary({getSnapshot:()=>snapshot,content,esc,
    rpc:async(action,data)=>{const r=await client.rpc('sob_disciplinary_portal',{p_action:action,p_data:data});if(r.error)throw Error(r.error.message||'DA request denied');return r.data;},
    storage:{upload:async(path,file)=>{const r=await client.storage.from('sob-da-evidence').upload(path,file,{upsert:false,contentType:file.type});if(r.error)throw Error('Evidence upload failed');},download:async path=>{const r=await client.storage.from('sob-da-evidence').download(path);if(r.error)throw Error('Evidence access denied');return r.data;}}
  });
  if(window.SOBRoleViews)roleViews=window.SOBRoleViews({getSnapshot:()=>snapshot,esc,elementName,rpc:async(action,data)=>{const result=await client.rpc('sob_role_portal',{p_action:action,p_data:data});if(result.error)throw Error(result.error.message||'Request denied.');return result.data;},refresh:load,disciplinary:id=>disciplinary?.dossier(id),progress:async id=>{const res=await client.rpc('sob_records',{p_action:'progress',p_data:{id}});return res.error?null:res.data;}});
  if(window.SOBLiveRecords)records=window.SOBLiveRecords({getSnapshot:()=>snapshot,content,esc,elementName,
    call:async(module,action,data)=>{const result=await client.rpc(module==='recruitment'?'sob_recruitment':'sob_records',{p_action:action,p_data:data});
      if(result.error)throw Error(result.error.code==='23505'?'That record is already reserved or exists.':result.error.message||'Database request failed.');return result.data;},refresh:load});
  if(window.SOBAttendance)attendance=window.SOBAttendance({getSnapshot:()=>snapshot,content,esc,elementName,onChange:()=>calendar?.load(),rpc:async(action,data={})=>{
    const result=action==='bulk'?await client.rpc('sob_attendance_bulk',{p_operation_id:data.operation_id,p_rows:data.rows}):await client.rpc('sob_attendance_portal',{p_action:action,p_data:data});
    if(result.error)throw Error(result.error.message||'Attendance request failed.');return result.data;}});
  if(window.SOBLiveCommand)command=window.SOBLiveCommand({getSnapshot:()=>snapshot,esc,elementName,refresh:load,
    rpc:async(action,data)=>{const result=await client.rpc('sob_command_portal',{p_action:action,p_data:data});if(result.error)throw Error(result.error.message||'Command request denied.');return result.data;},
    openDossier:id=>{if(snapshot)roleViews?.dossier(id);},
    go:(next,operationId)=>{if(!snapshot)return;
      if(['home','shops','attendance'].includes(next)||(modules.includes(next)&&allowedModule(next))){selectedOperation=operationId||null;if(next==='shops')shopGroup='';page=next;render();}}
  });
  if(window.SOBLiveCalendar)calendar=window.SOBLiveCalendar({getSnapshot:()=>snapshot,esc,
    rpc:async()=>{const result=await client.rpc('sob_calendar_read');if(result.error)throw Error('Calendar request failed');return result.data;},
    openRoster:id=>{if(snapshot){selectedOperation=id;page='attendance';render();}}
  });
  load();
})();


'use strict';

// Live S-Shop staffing, readiness dashboard and private notification inbox.
window.SOBLiveCommand=({getSnapshot,rpc,esc,elementName,refresh,go,openDossier})=>{
  const $=id=>document.getElementById(id), snap=()=>getSnapshot(), picker=window.SOBPersonnelAutocomplete;
  const admin=()=>snap()?.access?.administrator===true;
  const auditor=()=>admin()||snap()?.access?.audit_admin===true;
  const brigade=()=>admin()||snap()?.access?.brigade===true;
  const leader=()=>brigade()||snap()?.access?.leadership===true;
  const shopLead=()=>snap()?.access?.s_shop_lead===true;
  const shopManager=()=>leader()||shopLead();
  const titleManager=()=>admin()||shopLead();
  const permitted=p=>shopManager()&&!['Discharged','Retired'].includes(p.status)&&(admin()||shopLead()||p.can_manage===true);
  const opts=(list,value='')=>list.map(x=>'<option value="'+esc(x.id)+'"'+(x.id===value?' selected':'')+'>'+esc(x.name)+'</option>').join('');
  const select=(id,list,value='')=>'<select id="'+id+'">'+opts(list,value)+'</select>';
  const label=(text,html)=>'<label>'+esc(text)+html+'</label>';
  const btn=(text,action,extra='')=>'<button type="button" class="btn" data-command-action="'+esc(action)+'" '+extra+'>'+esc(text)+'</button>';
  const panel=(title,html)=>'<section class="panel"><div class="panelheader"><h2>'+esc(title)+'</h2></div>'+html+'</section>';
  const meter=(a,b)=>b>0?'<progress class="readiness-meter" value="'+esc(Math.max(0,Math.min(a,b)))+'" max="'+esc(b)+'" aria-label="'+esc(a+' of '+b)+'"></progress>':'';
  const stat=(name,value,kind='')=>'<div class="command-stat '+kind+'"><span>'+esc(name)+'</span><strong>'+esc(value)+'</strong></div>';
  const bellIcon='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const element=id=>snap()?.elements.find(e=>e.id===id);
  const path=id=>elementName(id)==='—'?element(id)?.name||'Brigade':elementName(id);
  let epoch=0,dashEpoch=0,inboxEpoch=0,busy=false,mode='',currentPerson='',currentShop='',currentTeam='',prior=[],titleDraft=[],titlePrior=[],inbox=null,scopeGroup='',scopeId='',callsignAllowed=[],auditOffset=0,auditTerm='',paperworkEpoch=0,paperworkOffset=0;
  const dialog=()=>$('command-dialog');
  const body=()=>$('command-dialog-body');
  function close(){epoch++;busy=false;mode='';prior=[];titleDraft=[];titlePrior=[];if(dialog()?.open)dialog().close();if(body())body().innerHTML='';}
  function reset(){close();dashEpoch++;inboxEpoch++;paperworkEpoch++;paperworkOffset=0;inbox=null;scopeGroup='';scopeId='';if($('notification-bell')){$('notification-bell').hidden=true;$('notification-bell').innerHTML=bellIcon;}}
  function show(title,html){close();$('command-dialog-title').textContent=title;body().innerHTML=html;dialog().showModal();}
  const notice=t=>{if($('command-message'))$('command-message').textContent=t;};
  const message='<p id="command-message" class="live-error" role="status"></p>';
  function teamControls(shop,team){
    if(!shopManager()||!team)return '';
    const teams=(snap().teams||[]).filter(t=>t.shop_id===shop.id),index=teams.findIndex(t=>t.id===team.id);
    const attrs='data-shop="'+esc(shop.id)+'" data-team="'+esc(team.id)+'" ';
    const arrow=(direction,symbol,disabled)=>btn(symbol,'move-team',attrs+'data-direction="'+direction+'" aria-label="Move '+esc(team.name)+' '+direction+'" title="Move '+esc(team.name)+' '+direction+'"'+(disabled?' disabled':''));
    return '<div class="shop-team-actions">'+arrow('up','↑',index<=0)+arrow('down','↓',index<0||index===teams.length-1)+btn('Edit team','rename-team',attrs)+'</div>';
  }
  async function moveTeam(shopId,teamId,direction){
    if(busy||!shopManager()||!['up','down'].includes(direction))return;
    const teams=(snap().teams||[]).filter(t=>t.shop_id===shopId),index=teams.findIndex(t=>t.id===teamId);
    const neighbor=teams[index+(direction==='up'?-1:1)];
    if(index<0||!neighbor)return;
    const status=$('shop-message'),request=epoch;busy=true;
    if(status)status.textContent='Saving team order…';
    try{
      const r=await rpc('move_team',{shop_id:shopId,team_id:teamId,direction,neighbor_id:neighbor.id});
      if(request!==epoch)return;
      if(!r?.saved)throw Error('Team order not saved');
      await refresh();
      if(request===epoch&&$('shop-message'))$('shop-message').textContent='Team order saved.';
    }catch(e){if(request===epoch&&status&&status===$('shop-message'))status.textContent=e.message||'Could not move team';}
    finally{if(request===epoch)busy=false;}
  }
  function deleteTeam(){
    if(busy||!shopManager()||mode!=='rename_team')return;
    const team=(snap().teams||[]).find(t=>t.id===currentTeam&&t.shop_id===currentShop);
    if(!team||!window.confirm('Remove '+team.name+'? Its members will remain in the S-Shop as department staff, with their titles.'))return;
    save('delete_team',{shop_id:currentShop,team_id:currentTeam,confirmed:true});
  }
  function shopControls(shop){return shopManager()?'<div class="actions">'+btn('Add team','create-team','data-shop="'+esc(shop.id)+'"')+btn('Assign staff','staff','data-shop="'+esc(shop.id)+'"')+(titleManager()?btn('Manage titles','manage-titles','data-shop="'+esc(shop.id)+'"'):'')+'</div>':'';}
  function membershipButton(p,label='S-Shops'){return permitted(p)?btn(label,'staff','data-person="'+esc(p.id)+'"'):'';}
  function teamEditor(shopId,teamId=''){
    if(busy||!shopManager())return;
    const shop=snap().shops.find(x=>x.id===shopId),team=snap().teams.find(x=>x.id===teamId&&x.shop_id===shopId);
    if(!shop||(teamId&&!team))return;
    show((team?'Edit team':'Add team')+' · '+shop.name,'<form id="command-team-form">'+label('Team name','<input id="command-team-name" required maxlength="80" value="'+esc(team?.name||'')+'">')+'<button class="btn primary" type="submit">Save team</button></form>'+(team?'<div class="shop-team-removal"><p class="small muted">Removing this team keeps its members in the S-Shop as department staff, with their titles.</p><button type="button" class="btn danger" data-command-action="delete-team">Remove team</button></div>':'')+message);
    mode=team?'rename_team':'create_team';currentShop=shopId;currentTeam=teamId;
  }
  const shopTitles=shopId=>(snap()?.shop_titles||[]).filter(t=>t.shop_id===shopId).sort((a,b)=>a.sort_order-b.sort_order||a.id.localeCompare(b.id));
  function titleInUse(id){
    const original=titlePrior.find(t=>t.id===id);
    return !!original&&(snap().shop_members||[]).some(m=>m.shop_id===currentShop&&m.title===original.name);
  }
  function titleRows(){
    const target=$('command-title-rows');if(!target)return;
    target.innerHTML=titleDraft.map((t,i)=>{
      const attrs='data-index="'+i+'" ';
      const arrow=(direction,symbol,disabled)=>btn(symbol,'move-title',attrs+'data-direction="'+direction+'" aria-label="Move title '+(i+1)+' '+direction+'"'+(disabled?' disabled':''));
      return '<div class="command-title-row"><span class="command-title-position">'+(i+1)+'</span>'+
        '<label>Title name<input id="command-title-name-'+i+'" data-title-name="'+i+'" maxlength="60" required value="'+esc(t.name)+'"></label>'+
        '<label class="command-check command-title-overview"><input type="checkbox" id="command-title-overview-'+i+'" data-title-overview="'+i+'"'+(t.show_on_overview?' checked':'')+'>Show on overview</label>'+
        '<div class="shop-team-actions">'+arrow('up','↑',i===0)+arrow('down','↓',i===titleDraft.length-1)+btn('Remove','remove-title',attrs+(titleInUse(t.id)?'disabled title="Assigned to a member"':''))+'</div></div>';
    }).join('')||'<p class="muted small">No titles yet. Add the first title.</p>';
  }
  function titleEditor(shopId){
    if(busy||!titleManager())return;
    const shop=snap().shops.find(s=>s.id===shopId);if(!shop)return;
    show('Manage titles · '+shop.name,'<p class="small muted">Highest titles go first; members with the same title are sorted alphabetically. Renaming updates existing assignments. Overview visibility is display only, not a permission.</p><form id="command-title-form"><div id="command-title-rows"></div><div class="actions">'+btn('Add title','add-title')+'<button type="submit" class="btn primary">Save hierarchy</button></div></form>'+message);
    currentShop=shopId;mode='save_shop_titles';
    titlePrior=shopTitles(shopId).map(({id,name,sort_order,show_on_overview})=>({id,name,sort_order,show_on_overview}));
    titleDraft=titlePrior.map(t=>({...t,overviewEdited:true}));titleRows();
  }
  function editTitleDraft(action,b){
    if(busy||!titleManager()||mode!=='save_shop_titles'||b.disabled)return;
    if(action==='add-title'){
      titleDraft.push({id:null,name:'',show_on_overview:false,overviewEdited:false});titleRows();$('command-title-name-'+(titleDraft.length-1))?.focus?.();return;
    }
    const i=Number(b.dataset.index);if(!Number.isInteger(i)||i<0||i>=titleDraft.length)return;
    if(action==='remove-title'){
      if(titleInUse(titleDraft[i].id))return;
      titleDraft.splice(i,1);titleRows();return;
    }
    if(action==='move-title'&&['up','down'].includes(b.dataset.direction)){
      const j=i+(b.dataset.direction==='up'?-1:1);if(j<0||j>=titleDraft.length)return;
      [titleDraft[i],titleDraft[j]]=[titleDraft[j],titleDraft[i]];titleRows();
    }
  }
  function saveTitles(){
    if(!titleManager()||mode!=='save_shop_titles')return;
    const titles=titleDraft.map(({id,name,show_on_overview})=>({id,name:name.trim(),show_on_overview}));
    if(titles.some(t=>!t.name||t.name.length>60)||new Set(titles.map(t=>t.name.toLowerCase())).size!==titles.length){notice('Use distinct title names of 1–60 characters.');return;}
    save('save_shop_titles',{shop_id:currentShop,titles,previous_titles:titlePrior});
  }
  function titleSelect(shopId,id,existing,disabled){
    const titles=shopTitles(shopId).map(t=>({id:t.name,name:t.name}));
    if(existing&&!titles.some(t=>t.id===existing))titles.push({id:existing,name:existing});
    return '<select id="'+esc(id)+'"'+(disabled?' disabled':'')+'>'+opts([{id:'',name:'No title'},...titles],existing||'')+'</select>';
  }
  function staffOptions(){return snap().personnel.filter(permitted).map(picker.member);}
  function membershipFields(){
    const p=snap().personnel.find(p=>p.id===currentPerson);
    if(!p||!permitted(p)){prior=[];return '<p class="muted">Choose a member to edit assignments.</p>';}
    prior=(snap().shop_members||[]).filter(m=>m.personnel_id===currentPerson).map(m=>({shop_id:m.shop_id,team_id:m.team_id||null,title:m.title||null}));
    let index=0;
    const row=(shop,team,name,existing)=>{
      const key='command-assignment-'+(++index),titleId=key+'-title';
      return '<div class="command-assignment"><label class="command-check"><input type="checkbox" data-shop-assignment="'+esc(shop.id)+'" data-team="'+esc(team||'')+'" data-title-id="'+titleId+'"'+(existing?' checked':'')+'>'+esc(name)+'</label>'+
        '<label class="command-assignment-title"><span class="small muted">Title (optional)</span>'+titleSelect(shop.id,titleId,existing?.title,!existing)+'</label></div>';
    };
    return '<p class="small muted">Choose any number of teams within each S-Shop. Each assignment has its own optional title. Titles do not grant permissions.</p>'+
      (snap().shops||[]).map(shop=>{
        const existing=prior.filter(m=>m.shop_id===shop.id),teams=(snap().teams||[]).filter(t=>t.shop_id===shop.id);
        const staff=existing.filter(m=>!m.team_id).sort((a,b)=>(a.title||'').localeCompare(b.title||''));
        return '<details class="command-shop-assignments"'+(existing.length||currentShop===shop.id?' open':'')+'><summary>'+esc(shop.id+' · '+shop.name)+'</summary>'+
          teams.map(t=>row(shop,t.id,t.name,existing.find(m=>m.team_id===t.id))).join('')+
          staff.map(m=>row(shop,null,'Department staff / no team',m)).join('')+
          row(shop,null,staff.length?'Additional department staff title':'Department staff / no team',null)+'</details>';
      }).join('')+'<button class="btn primary" type="submit">Save assignments</button>';
  }
  function staffEditor(personId='',shopId=''){
    if(!shopManager())return;
    show('S-Shop assignments','<form id="command-staff-form">'+picker.markup('command-person')+'<div id="command-memberships"></div></form>'+message);
    mode='save_team_memberships';currentPerson=staffOptions().some(p=>p.id===personId)?personId:'';currentShop=shopId;$('command-memberships').innerHTML=membershipFields();
    picker.bind('command-person',{items:staffOptions,initial:currentPerson,canInteract:()=>!busy,onSelect:p=>{currentPerson=p.id;$('command-memberships').innerHTML=membershipFields();},onClear:()=>{currentPerson='';$('command-memberships').innerHTML=membershipFields();}});
  }
  async function save(action,data){
    if(busy)return;busy=true;const request=epoch;notice('Saving…');
    try{const r=await rpc(action,data);if(request!==epoch)return;if(!r?.saved)throw Error('Save not confirmed');close();await refresh();}
    catch(e){if(request===epoch)notice(e.message||'Save failed');}
    finally{if(request===epoch)busy=false;}
  }
  function belongs(id,ancestor){const seen=new Set();for(let e=element(id);e&&!seen.has(e.id);e=element(e.parent_id)){if(e.id===ancestor)return true;seen.add(e.id);}return false;}
  function scopeAllowed(id){return brigade()||snap()?.access?.scope_elements?.includes(id);}
  function scopeGroups(){const root=snap().elements.find(e=>e.kind==='brigade');return [{id:'',name:'All authorized elements'},...snap().elements.filter(e=>e.parent_id===root?.id&&snap().elements.some(x=>belongs(x.id,e.id)&&scopeAllowed(x.id))).map(e=>({id:e.id,name:path(e.id)}))];}
  function scopeOptions(group){return [{id:'',name:'All authorized elements'},...snap().elements.filter(e=>group&&belongs(e.id,group)&&scopeAllowed(e.id)).map(e=>({id:e.id,name:path(e.id)}))];}
  function growthCard(g){
    if(!g)return '<section><h3>Monthly personnel growth</h3><p class="muted">Growth data unavailable.</p></section>';
    const joined=Number(g.joined),returned=Number(g.returned),left=Number(g.left),net=joined+returned-left;
    const month=new Date(g.month+'T12:00:00Z').toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'});
    const trend=net>0?'Growing':net<0?'Shrinking':'No net change';
    return '<section><h3>Monthly personnel growth</h3><p class="small muted">'+esc(month)+' · '+esc(g.wide?'Brigade-wide':'Recorded billet scope')+'</p>'+
      '<div class="command-rate '+(net>0?'positive':net<0?'warning':'')+'">'+esc((net>0?'+':'')+net)+' <small>'+esc(trend)+'</small></div>'+
      '<div class="command-strength-stats">'+stat('New',joined,'positive')+stat('Returned',returned,'positive')+stat('Departed',left,left?'warning':'')+'</div>'+
      (g.wide?'':'<p class="small muted">Unbilleted membership changes appear only in brigade-wide totals.</p>')+'</section>';
  }
  function dashboardShell(){
    if(!leader())return '';
    if(!scopeGroups().some(g=>g.id===scopeGroup)){scopeGroup='';scopeId='';}
    if(!scopeOptions(scopeGroup).some(g=>g.id===scopeId))scopeId='';
    return panel('Command readiness','<div class="toolbar">'+label('Company / HQ',select('command-scope-group',scopeGroups(),scopeGroup))+label('Command element',select('command-scope-element',scopeOptions(scopeGroup),scopeId))+'</div><div id="command-dashboard-data"><p class="muted">Loading readiness metrics…</p></div>');
  }
  async function loadDashboard(){
    const dest=$('command-dashboard-data');if(!dest||!leader())return;
    const request=++dashEpoch;
    const scope=scopeId|| (scopeGroup&&scopeAllowed(scopeGroup)?scopeGroup:'');
    if(scopeGroup&&!scope&&scopeOptions(scopeGroup).length>1){scopeId=scopeOptions(scopeGroup)[1].id;$('command-scope-element').value=scopeId;}
    const effective=scopeId||scope;
    dest.innerHTML='<p class="muted">Loading readiness metrics…</p>';
    try{
      const d=await rpc('dashboard',{scope_id:effective});
      if(request!==dashEpoch||dest!==$('command-dashboard-data')||!snap())return;
      if(!d||!Array.isArray(d.recent)||!Array.isArray(d.exam_ready))throw Error('Readiness data unavailable');
      callsignAllowed=Array.isArray(d.callsign_elements)?d.callsign_elements:[];
      const n=d.recent.reduce((a,r)=>a+Number(r.required_verified),0),present=d.recent.reduce((a,r)=>a+Number(r.present),0);
      const pct=(a,b)=>b?Math.round(a/b*100)+'%':'—';
      dest.innerHTML='<p class="small muted">Scope: '+esc(effective?path(effective):'All authorized elements')+'</p>'+
        '<div class="actions">'+(callsignAllowed.length?btn('Edit company callsigns','callsign-editor'):'')+(admin()?btn('Administrator audit','admin-audit'):'')+'</div>'+
        '<div class="command-overview"><section class="command-strength"><h3>Personnel strength</h3><div class="command-large">'+esc(d.occupied)+' <small>/ '+esc(d.capacity)+' billets filled</small></div>'+
        meter(d.occupied,d.capacity)+'<div class="command-strength-stats">'+stat('Active',d.active)+stat('Vacant',Math.max(0,d.capacity-d.occupied),'positive')+stat('Unbilleted',d.unbilleted)+stat('On leave',d.loa)+stat('Reserves',d.reserves)+'</div></section>'+
        '<div class="command-readiness">'+growthCard(d.monthly_growth)+
        '<section><h3>Verified attendance</h3><div class="command-rate">'+esc(pct(present,n))+'</div>'+meter(present,n)+'<p class="small muted">'+esc(present)+' of '+esc(n)+' verified scheduled</p></section></div></div>'+
        '<div class="command-attention">'+stat('Pending attendance reports',d.pending_reports,d.pending_reports?'warning':'')+stat('Ready for exam',d.exam_ready.length)+(d.strike_count!=null?stat('Personnel with strikes',d.strike_count,d.strike_count?'warning':''):'')+'</div>'+
        '<div class="command-detail-grid">'+
        panel('Recent attendance · last six operations','<div class="live-table-wrap"><table class="live-table"><thead><tr><th>Date</th><th>Required verified</th><th>Attended</th><th>Rate</th><th>Pending</th><th></th></tr></thead><tbody>'+
        (d.recent.map(r=>'<tr><td>'+esc(r.operation_date)+'</td><td>'+esc(r.required_verified)+'</td><td>'+esc(r.present)+'</td><td>'+esc(pct(r.present,r.required_verified))+'</td><td>'+esc(r.pending)+'</td><td>'+btn('Open roster','attendance','data-target="'+esc(r.id)+'"')+'</td></tr>').join('')||'<tr><td colspan="6">No recorded attendance in this scope.</td></tr>')+'</tbody></table></div><p class="small muted">Verified scheduled attendance only; excused, LOA and pending are excluded from the rate.</p>')+
        panel('Exam readiness',d.exam_ready.length?d.exam_ready.map(p=>'<div class="live-seat"><strong>'+esc(p.number+' · '+p.name)+'</strong><span>'+esc(p.spec)+'</span>'+btn('Dossier','dossier','data-target="'+esc(p.id)+'"')+'</div>').join(''):'<p class="muted">No personnel currently meet the recorded exam prerequisites.</p>')+'</div>';
    }catch(e){if(request===dashEpoch&&dest===$('command-dashboard-data'))dest.innerHTML='<p class="live-error">'+esc(e.message||'Dashboard unavailable')+'</p>';}
  }
  function callsignEditor(){
    if(!leader()||!callsignAllowed.length)return;
    const companies=callsignCompanies();
    const selected=companies.length===1?companies[0].id:'';
    show('Edit platoon / squad callsigns','<form id="command-callsign-form">'+
      label('Company',select('command-callsign-company',[{id:'',name:'Select company'},...companies],selected))+
      label('Element',select('command-callsign-element',callsignOptions(selected)))+
      label('Callsign','<input id="command-callsign-value" maxlength="50" placeholder="Optional display callsign">')+
      '<p class="small muted">Official names, billets and permissions remain unchanged. Only authorized company elements are editable.</p>'+
      '<button class="btn primary" type="submit">Save callsign</button></form>'+message);
    mode='set_callsign';fillCallsign();
  }
  function callsignCompanies(){return snap().elements.filter(e=>e.kind==='company'&&callsignAllowed.some(id=>belongs(id,e.id))).map(e=>({id:e.id,name:e.name}));}
  function callsignOptions(company){return [{id:'',name:'Select element'},...callsignAllowed.filter(id=>company&&belongs(id,company)).map(id=>({id,name:path(id)}))];}
  function fillCallsign(){
    const id=$('command-callsign-element')?.value;
    if($('command-callsign-value'))$('command-callsign-value').value=element(id)?.callsign||'';
  }
  function auditDashboardShell(){
    if(!auditor())return '';
    paperworkOffset=0;
    return '<section class="panel"><div class="panelheader"><h2>Paperwork review</h2></div><p class="muted small">Read-only brigade-wide review. Flags indicate records to check, not automatic violations.</p><form id="paperwork-audit-form" class="toolbar">'+label('Search submissions and activity','<input type="search" id="paperwork-audit-search" maxlength="100" placeholder="Member, record, result or recorder">')+'<button type="submit" class="btn">Search</button></form></section><div id="paperwork-audit-data"><p class="muted">Loading audit dashboard…</p></div>';
  }
  function auditTable(headers,rows){
    return '<div class="live-table-wrap"><table class="live-table"><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+(rows.length?rows.map(row=>'<tr>'+row.map(value=>'<td>'+esc(value??'—')+'</td>').join('')+'</tr>').join(''):'<tr><td colspan="'+headers.length+'" class="muted">No matching records.</td></tr>')+'</tbody></table></div>';
  }
  async function loadAuditDashboard(offset=0){
    if(!auditor())return;
    const dest=$('paperwork-audit-data');if(!dest)return;
    const request=++paperworkEpoch;paperworkOffset=Math.max(0,offset);
    dest.innerHTML='<p class="muted">Loading audit dashboard…</p>';
    try{
      const d=await rpc('audit_overview',{search:$('paperwork-audit-search')?.value||'',offset:paperworkOffset});
      if(request!==paperworkEpoch||dest!==$('paperwork-audit-data')||!auditor())return;
      if(!d?.counts||!Array.isArray(d.records))throw Error('Audit data unavailable');
      const c=d.counts;
      dest.innerHTML='<div class="command-attention">'+stat('Open / incomplete rosters',c.open_rosters,c.open_rosters?'warning':'')+stat('Pending attendance entries',c.pending_attendance,c.pending_attendance?'warning':'')+stat('Pending attendance reports',c.pending_reports)+stat('Pending applications',c.applications)+stat('Reserve requests',c.reserves)+stat('Incomplete current profiles',c.incomplete_profiles)+'</div>'+'<p class="small muted">'+esc(c.historical_unverified??0)+' historical attendance entries were imported as reported but unverified. They are kept separate from actionable pending attendance.</p>'+
        panel('Attendance needing review (latest 50 rosters)',auditTable(['Date','Company','State','Roster size','Pending'],(d.rosters||[]).map(r=>[r.operation_date,r.company,r.state,r.roster_size,r.pending])))+
        panel('Unsubmitted attendance entries (latest 100)',auditTable(['Date','Company','Member','Element','Status'],(d.pending_attendance||[]).map(r=>[r.operation_date,r.company,r.name,r.element,r.attendance])))+
        panel('Pending paperwork (oldest 100)',auditTable(['Type','Name','Detail','Submitted'],(d.queues||[]).map(r=>[r.type,r.name,r.detail,new Date(r.submitted).toLocaleDateString()])))+
        panel('Incomplete current personnel profiles (up to 100)',auditTable(['Member','Clone ID','Status','Missing'],(d.incomplete||[]).map(r=>[r.name,r.number,r.status,r.missing])))+
        panel('Training, FTX / exams and award submissions', '<p class="small muted">'+esc(d.record_count)+' matching records · '+esc(d.records.length?paperworkOffset+1:0)+'–'+esc(paperworkOffset+d.records.length)+'</p>'+auditTable(['Type','Member','Record','Result','Effective date','Filed by','Filed on','Notes / citation'],d.records.map(r=>[r.type,r.member,r.name,r.result,r.date,r.recorder,new Date(r.recorded_at).toLocaleDateString(),r.notes]))+'<div class="actions">'+btn('Previous 50','paperwork-prev',paperworkOffset?'':'disabled')+btn('Next 50','paperwork-next',paperworkOffset+d.records.length<Number(d.record_count)?'':'disabled')+'</div>')+
        panel('Recent audit activity (latest 50)',auditTable(['Date','Actor','Action','Target type'],(d.audit||[]).map(r=>[new Date(r.recorded_at).toLocaleString(),r.actor,r.action,r.target_type])));
    }catch(e){if(request===paperworkEpoch&&dest===$('paperwork-audit-data'))dest.innerHTML='<p class="live-error">'+esc(e.message||'Audit dashboard unavailable')+'</p>';}
  }
  async function auditEditor(offset=0){
    if(!admin())return;
    auditOffset=offset;
    if(mode!=='admin-audit'){show('Administrator audit','<p>Loading audit records…</p>');mode='admin-audit';}
    const request=epoch;
    try{
      const d=await rpc('admin_overview',{search:auditTerm,offset:auditOffset});
      if(request!==epoch||mode!=='admin-audit')return;
      body().innerHTML='<div class="command-strength-stats">'+
        stat('Current personnel',d.personnel)+stat('Archived',d.archived)+stat('Inactive',d.inactive)+stat('Linked Discord accounts',d.linked)+
        stat('Pending applications',d.pending_applications)+'</div>'+
        label('Search audit','<input id="command-audit-search" maxlength="100" value="'+esc(auditTerm)+'" placeholder="Action, actor, target">')+
        btn('Search audit','audit-search')+'<div class="live-table-wrap"><table class="live-table"><thead><tr><th>Date</th><th>Actor</th><th>Action</th><th>Target</th></tr></thead><tbody>'+
        (d.audit||[]).map(a=>'<tr><td>'+esc(new Date(a.recorded_at).toLocaleString())+'</td><td>'+esc(a.actor)+'</td><td>'+esc(a.action)+'</td><td>'+esc(a.target_type+' · '+a.target_id)+'</td></tr>').join('')+
        '</tbody></table></div><div class="actions">'+
        btn('Previous 100','audit-prev',auditOffset?'':'disabled')+
        btn('Next 100','audit-next',(d.audit||[]).length<100?'disabled':'')+'</div>'+message;
    }catch(e){if(request===epoch)body().innerHTML='<p class="live-error">'+esc(e.message||'Audit unavailable')+'</p>';}
  }
  function paintBell(){
    const b=$('notification-bell');if(!b||!snap())return;
    const unread=Number(inbox?.unread||0);
    b.hidden=false;b.innerHTML=bellIcon+(unread>0?'<span class="live-bell-count">'+esc(unread>99?'99+':unread)+'</span>':'');
    b.setAttribute('aria-label','Notifications'+(inbox?' · '+unread+' unread':''));
    b.setAttribute('title','Notifications'+(inbox?' · '+unread+' unread':''));
  }
  async function loadInbox(){
    if(!snap())return;const request=++inboxEpoch;paintBell();
    try{const d=await rpc('inbox',{});if(request===inboxEpoch&&snap()&&Array.isArray(d?.items)){inbox=d;paintBell();}}
    catch{if(request===inboxEpoch&&snap())inbox=null;}
  }
  function renderInbox(){
    if(mode!=='inbox')return;
    if(!inbox){body().innerHTML='<p class="live-error">Notifications unavailable. Try refreshing the portal.</p>';return;}
    body().innerHTML='<div class="toolbar"><span>'+esc(inbox.unread)+' unread</span>'+btn('Mark all read','read-all')+'</div>'+message+
      '<div class="command-notifications">'+(inbox.items.map(n=>'<button type="button" class="btn command-notification'+(!n.read_at?' unread':'')+'" data-command-action="read-one" data-target="'+esc(n.id)+'"><strong>'+esc(n.title)+'</strong><span>'+esc(n.body)+'</span><small class="muted">'+esc(new Date(n.created_at).toLocaleString())+'</small></button>').join('')||'<p class="muted">No notifications yet.</p>')+'</div>';
  }
  async function openInbox(){if(!snap())return;show('Notifications','<p>Loading…</p>');mode='inbox';const request=epoch;await loadInbox();if(request===epoch)renderInbox();}
  async function mark(action,id){
    if(busy||mode!=='inbox')return;busy=true;const request=epoch;
    const item=inbox?.items.find(x=>x.id===id);
    try{const data=await rpc(action,id?{id}:{});if(request!==epoch||!snap())return;inbox=data;paintBell();renderInbox();
      if(item){close();if(item.target_type==='dossier')openDossier(item.target_id);else if(item.target_type==='shops')go('shops');else if(item.target_type==='attendance_reminder')go('attendance',item.target_id);else if(item.target_type==='recruitment_reminder')go('recruitment');else if(item.target_type==='calendar_reminder')go('home');}
    }catch(e){if(request===epoch)notice(e.message||'Could not mark notification');}
    finally{if(request===epoch)busy=false;}
  }
  document.addEventListener('click',e=>{
    const b=e.target.closest('[data-command-action]');if(!b)return;
    const a=b.dataset.commandAction;
    if(a==='close'&&!busy){close();return;}
    if(a==='create-team'||a==='rename-team')teamEditor(b.dataset.shop,b.dataset.team);
    if(a==='move-team'&&!b.disabled)moveTeam(b.dataset.shop,b.dataset.team,b.dataset.direction);
    if(a==='delete-team')deleteTeam();
    if(a==='manage-titles')titleEditor(b.dataset.shop);
    if(['add-title','move-title','remove-title'].includes(a))editTitleDraft(a,b);
    if(a==='staff'&&!busy)staffEditor(b.dataset.person||'',b.dataset.shop||'');
    if(a==='notifications')openInbox();
    if(a==='callsign-editor')callsignEditor();
    if(a==='admin-audit')auditEditor();
    if(a==='audit-prev')auditEditor(Math.max(0,auditOffset-100));
    if(a==='audit-next')auditEditor(auditOffset+100);
    if(a==='audit-search')auditEditor(0);
    if(a==='paperwork-prev')loadAuditDashboard(Math.max(0,paperworkOffset-50));
    if(a==='paperwork-next')loadAuditDashboard(paperworkOffset+50);
    if(a==='read-all')mark('read_all');
    if(a==='read-one')mark('read_notification',b.dataset.target);
    if(a==='attendance')go('attendance',b.dataset.target);
    if(a==='dossier')openDossier(b.dataset.target);
  });
  document.addEventListener('submit',e=>{
    if(e.target.id==='paperwork-audit-form'){e.preventDefault();loadAuditDashboard(0);}
    if(e.target.id==='command-callsign-form'){e.preventDefault();const id=$('command-callsign-element').value;if(!callsignAllowed.includes(id)||!belongs(id,$('command-callsign-company').value)){notice('Select an authorized company and element.');return;}const old=element(id)?.callsign||'';save('set_callsign',{element_id:id,callsign:$('command-callsign-value').value,previous_callsign:old});}
    if(e.target.id==='command-team-form'){e.preventDefault();save(mode,{shop_id:currentShop,team_id:currentTeam,name:$('command-team-name').value});}
    if(e.target.id==='command-title-form'){e.preventDefault();saveTitles();}
    if(e.target.id==='command-staff-form'){e.preventDefault();if(!currentPerson||!staffOptions().some(p=>p.id===currentPerson))return;
      const memberships=Array.from(body().querySelectorAll('[data-shop-assignment]:checked')).map(c=>({shop_id:c.dataset.shopAssignment,team_id:c.dataset.team||null,title:$(c.dataset.titleId).value.trim()||null}));
      save('save_team_memberships',{personnel_id:currentPerson,memberships,previous_memberships:prior});}
  });
  document.addEventListener('input',e=>{
    if(e.target.id==='command-audit-search')auditTerm=e.target.value;
    if(!busy&&mode==='save_shop_titles'&&e.target.dataset?.titleName!==undefined){
      const i=Number(e.target.dataset.titleName),t=titleDraft[i];if(!t)return;t.name=e.target.value;
      if(!t.overviewEdited){t.show_on_overview=/\b(head|lead)\b/i.test(t.name);if($('command-title-overview-'+i))$('command-title-overview-'+i).checked=t.show_on_overview;}
    }
  });
  document.addEventListener('change',e=>{
    if(!busy&&mode==='save_shop_titles'&&e.target.dataset?.titleOverview!==undefined){const t=titleDraft[Number(e.target.dataset.titleOverview)];if(t){t.show_on_overview=e.target.checked;t.overviewEdited=true;}}
    if(e.target.dataset?.shopAssignment&&$(e.target.dataset.titleId))$(e.target.dataset.titleId).disabled=!e.target.checked;
    if(e.target.id==='command-callsign-company'){$('command-callsign-element').innerHTML=opts(callsignOptions(e.target.value));$('command-callsign-element').value='';fillCallsign();}
    if(e.target.id==='command-callsign-element')fillCallsign();
    if(e.target.id==='command-audit-search')auditEditor(0);
    if(e.target.id==='command-scope-group'){scopeGroup=e.target.value;scopeId='';$('command-scope-element').innerHTML=opts(scopeOptions(scopeGroup));loadDashboard();}
    if(e.target.id==='command-scope-element'){scopeId=e.target.value;loadDashboard();}
  });
  dialog().addEventListener('cancel',e=>{e.preventDefault();if(!busy)close();});
  return {teamControls,shopControls,membershipButton,dashboardShell,loadDashboard,auditDashboardShell,loadAuditDashboard,loadInbox,reset};
};


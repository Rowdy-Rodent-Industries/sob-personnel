'use strict';

// Supplemental live views. Every privileged action is checked again by the RPC.
window.SOBRoleViews = function({rpc,getSnapshot,esc,elementName,refresh,progress,disciplinary}) {
  const $=id=>document.getElementById(id);
  const snapshot=()=>getSnapshot();
  const opts=(items,selected='')=>items.map(i=>'<option value="'+esc(i.id)+'"'+(i.id===selected?' selected':'')+'>'+esc(i.name)+'</option>').join('');
  const select=(id,items,selected='')=>'<select id="'+id+'">'+opts(items,selected)+'</select>';
  const blank=name=>({id:'',name});
  let epoch=0,busy=false,detail=null,roleData=null,personId=null,roleSelected=new Set(),roleScopes=new Set(),reserveData=null;
  const dialog=()=>$('role-dialog');
  const body=()=>$('role-dialog-body');
  const panel=(title,html)=>'<section class="panel"><div class="panelheader"><h2>'+esc(title)+'</h2></div>'+html+'</section>';
  const list=(items,fn)=>items?.length?items.map(fn).join(''):'<p class="muted small">No records.</p>';
  const awardBadge=(name,date='',star=false)=>{
    const palette=Array.from(String(name)).reduce((h,c)=>(h*31+c.charCodeAt(0))>>>0,0)%6;
    return '<span class="award-badge '+(star?'award-star':'award-ribbon-'+palette)+'"><span class="award-emblem" aria-hidden="true">'+(star?'★':'')+'</span><span class="award-badge-label">'+esc(name)+(date?'<small>'+esc(date)+'</small>':'')+'</span></span>';
  };
  // The Awards tab treats service stars as automatic, not manual decorations.
  // Historical stored awards can also contain stars, so never append both sources.
  function dossierAwardBadges(awards,serviceStars){
    const key=name=>String(name??'').trim().toLowerCase().replace(/\s+/g,' ');
    const automatic=Array.isArray(serviceStars);
    const stars=new Map();
    for(const name of automatic?serviceStars:[]){
      if(key(name)&&!stars.has(key(name)))stars.set(key(name),{name});
    }
    const medals=[];
    for(const award of awards||[]){
      const k=key(award.name);
      if(/\bservice stars?$/.test(k)||stars.has(k)){
        // Use stored stars only if the calculated progression response is unavailable.
        if(!automatic&&!stars.has(k))stars.set(k,award);
      }else medals.push(awardBadge(award.name,award.date||''));
    }
    return medals.concat([...stars.values()].map(x=>awardBadge(x.name,x.date||'',true))).join('');
  }
  function close(){epoch++;busy=false;detail=null;roleData=null;personId=null;roleSelected.clear();roleScopes.clear();reserveData=null;if(dialog().open)dialog().close();body().innerHTML='';}
  function open(title){close();$('role-dialog-title').textContent=title;body().innerHTML='<p>Loading…</p>';dialog().showModal();return ++epoch;}
  function fail(e,request){if(request===epoch)body().innerHTML='<p class="live-error">'+esc(e.message||'Unable to load.')+'</p>';}
  function message(text){if($('role-message'))$('role-message').textContent=text;}
  async function dossier(id){
    const p=snapshot().personnel.find(x=>x.id===id);if(!p)return;
    const request=open(p.name+' · Dossier');
    try{
      const d=await rpc('dossier',{id});const pathway=progress?await progress(id):null;const da=disciplinary?await disciplinary(id):null;if(request!==epoch)return;
      const rows=(arr,fn)=>list(arr,x=>'<div class="history-row">'+fn(x)+'</div>');
      const title=x=>'<strong>'+esc(x.name)+'</strong><span>'+esc(x.date||'')+'</span>';
      body().innerHTML='<p class="muted">'+esc(p.personnel_number)+(p.commando_number?' · Commando #'+esc(p.commando_number):'')+' · '+esc(p.rank)+' · '+esc(p.status)+'</p>'+
        (id===snapshot().access.self?panel('Reserve status','<button type="button" class="btn" data-role-action="reserves">Request reserves / view status</button>'):'')+
        (id===snapshot().access.self?panel('My location','<p class="small muted">Set your optional city for the community map. Your name and dossier details are never shown on map markers.</p><button type="button" class="btn" data-go="map">Edit my map location</button>'):'')+
        panel('Operations attended','<p><strong>'+esc(d.operation_count??0)+'</strong> verified operations attended (Present, Late or Partial).</p>')+
        panel('Qualifications',rows(d.training,title))+panel('Awards','<div class="award-badges dossier-awards">'+(dossierAwardBadges(d.awards,pathway?.service_stars)||'<p class="muted small">No awards recorded.</p>')+'</div>')+
        (pathway?.spec?panel('Specialization progression · '+pathway.spec,
          (pathway.requirements||[]).map(x=>'<div class="live-seat">'+esc(x.name)+'<span>'+ (x.passed?'Passed':'Pending')+'</span></div>').join('')+
          '<div class="live-seat">'+(pathway.spec==='Warden'?'Billeted into Warden':'Billeted into a squad or command staff')+'<span>'+(pathway.billeted?'Complete':'Pending')+'</span></div>'+
          (pathway.assessments||[]).map(x=>'<div class="live-seat">'+esc(x.name)+'<span>'+(x.passed?'Passed':'Pending')+'</span></div>').join('')):'')+
        panel('FTX / Exams',rows(d.assessments,x=>title(x)+'<p>'+esc(x.result)+(x.notes?' · '+esc(x.notes):'')+'</p>'))+
        (d.history?.length?panel('Service history',rows(d.history,x=>'<strong>'+esc(x.event)+'</strong><span>'+esc(x.date)+'</span>'+(x.notes?'<p>'+esc(x.notes)+'</p>':''))):'')+(da||'');
    }catch(e){fail(e,request);}
  }
  function rootFor(id){
    const seen=new Set(),s=snapshot();let element=s.elements.find(e=>e.id===id);
    while(element&&!seen.has(element.id)){seen.add(element.id);const parent=s.elements.find(e=>e.id===element.parent_id);if(!parent||parent.kind==='brigade')return element.id;element=parent;}return '';
  }
  function allowedSlots(){
    const s=snapshot(),access=s.access;
    return s.billet_slots.filter(slot=>(access.administrator||access.brigade||access.scope_elements.includes(slot.element_id))&&!s.personnel.some(p=>p.billet_slot_id===slot.id&&p.id!==personId));
  }
  function elements(group){return [blank('Select element'),...snapshot().elements.filter(e=>group&&rootFor(e.id)===group&&allowedSlots().some(s=>s.element_id===e.id)).map(e=>({id:e.id,name:elementName(e.id)}))];}
  function slots(el){return [blank('Unbilleted'),...allowedSlots().filter(s=>s.element_id===el).map(s=>({id:s.id,name:s.title+' · '+s.seat_number}))];}
  async function leadEdit(id){
    const p=snapshot().personnel.find(x=>x.id===id);if(!p?.can_manage)return;
    const request=open(p.name+' · Edit personnel');personId=id;
    try{
      detail=await rpc('lead_detail',{id});if(request!==epoch)return;
      const el=snapshot().billet_slots.find(s=>s.id===detail.billet_slot_id)?.element_id||'';
      const group=rootFor(el);
      const groups=[blank('Unbilleted'),...snapshot().elements.filter(e=>allowedSlots().some(s=>rootFor(s.element_id)===e.id)).map(e=>({id:e.id,name:e.name}))];
      const label=(name,html)=>'<label>'+name+html+'</label>';
      body().innerHTML='<form id="lead-edit-form"><div class="personnel-fields">'+label('Rank',select('lead-rank',detail.ranks,detail.rank_id))+label('Status',select('lead-status',['Active','LOA','Inactive'].map(x=>({id:x,name:x})),detail.status))+
        label('Company / HQ',select('lead-group',groups,group))+label('Element / squad',select('lead-element',elements(group),el))+label('Billet',select('lead-slot',slots(el),detail.billet_slot_id||''))+
        '</div><button class="btn primary" type="submit">Save changes</button></form><p id="role-message" role="status" class="live-error"></p>';
    }catch(e){fail(e,request);}
  }
  async function roles(){
    const request=open('Manage access');
    try{
      roleData=await rpc('roles',{});if(request!==epoch)return;
      renderRoles();
    }catch(e){fail(e,request);}
  }
  const presets=[
    {id:'leadership',name:'Element leadership (manual override)',desc:'Additional scope beyond a member’s billet; stays until revoked'},
    {id:'trainer',name:'Trainer',desc:'Training records'},
    {id:'recruiter',name:'Recruiter',desc:'Applications'},
    {id:'s_shop_lead',name:'S-Shop Lead',desc:'Manage departments, teams and members'},
    {id:'audit_admin',name:'Audit Administrator',desc:'Read-only brigade paperwork review and audit dashboard'},
    {id:'administrator',name:'Administrator',desc:'Full system access'}
  ];
  const roleName=id=>id==='leadership'?'Element leadership':(presets.find(p=>p.id===id)?.name||id);
  const scopeName=id=>elementName(id)==='—'?(snapshot().elements.find(e=>e.id===id)?.name||'Brigade'):elementName(id);
  const picker=window.SOBPersonnelAutocomplete;
  function memberChoices(){return roleData.linked.map(p=>picker.member({...snapshot().personnel.find(x=>x.id===p.personnel_id),...p,id:p.personnel_id}));}
  function scopeChoices(group,term=''){
    const q=term.trim().toLowerCase();
    return snapshot().elements.filter(x=>group&&(x.id===group||rootFor(x.id)===group)&&scopeName(x.id).toLowerCase().includes(q)).map(x=>'<label class="grant-option"><input type="checkbox" data-grant-scope="'+esc(x.id)+'"'+(roleScopes.has(x.id)?' checked':'')+'><span>'+esc(scopeName(x.id))+'</span></label>').join('')||'<p class="small muted">No matching elements.</p>';
  }
  function allGrants(){
    return [...(roleData.inherited||[]).map(g=>({...g,inherited:true})),...roleData.grants.map(g=>({...g,inherited:false}))];
  }
  function grantDescription(g){
    return esc(roleName(g.role_id))+(g.scope_element_id?' · '+esc(scopeName(g.scope_element_id)):' · Brigade-wide');
  }
  function grantSource(g){
    return g.inherited?'Inherited from billet'+(g.billet?' · '+g.billet:''):'Manually assigned';
  }
  function grantList(term=''){
    const q=term.trim().toLowerCase(), groups=new Map();
    const linked=new Map(roleData.linked.map(p=>[p.personnel_id,p]));
    const personnel=new Map(snapshot().personnel.map(p=>[p.id,p]));
    for(const g of allGrants()){
      // Use the stable personnel ID, not display names. Unlinked grants cannot safely be combined.
      const key=g.personnel_id?'member:'+g.personnel_id:'unlinked:'+g.id;
      if(!groups.has(key)){
        const member=linked.get(g.personnel_id),p=personnel.get(g.personnel_id);
        groups.set(key,{key,name:member?.name||g.name||p?.name||'Unlinked administrator',number:member?.number||p?.personnel_number||'',grants:[]});
      }
      groups.get(key).grants.push(g);
    }
    const members=[...groups.values()].filter(m=>[m.name,m.number].join(' ').toLowerCase().includes(q)||
      m.grants.some(g=>[m.name,m.number,roleName(g.role_id),g.scope_element_id?scopeName(g.scope_element_id):'Brigade-wide',grantSource(g)].join(' ').toLowerCase().includes(q)))
      .sort((a,b)=>a.name.localeCompare(b.name,undefined,{sensitivity:'base'})||a.number.localeCompare(b.number)||a.key.localeCompare(b.key));
    return list(members,m=>'<section class="grant-member-group"><div class="grant-member-heading"><strong>'+esc(m.name)+'</strong>'+
      (m.number?' <span class="small muted">· '+esc(m.number)+'</span>':'')+'</div>'+
      m.grants.slice().sort((a,b)=>roleName(a.role_id).localeCompare(roleName(b.role_id))||
        String(a.scope_element_id||'').localeCompare(String(b.scope_element_id||''))||Number(b.inherited)-Number(a.inherited)).map(g=>
        '<div class="grant-member-permission"><div><span>'+grantDescription(g)+'</span><p class="small muted">'+esc(grantSource(g))+'</p></div>'+
        (g.inherited?'':'<button type="button" class="btn" data-role-action="revoke" data-grant="'+esc(g.id)+'">Revoke</button>')+'</div>').join('')+'</section>');
  }
  function memberGrants(){
    const id=$('grant-person')?.value;
    return id?list(allGrants().filter(g=>g.personnel_id===id),g=>'<div class="small">'+grantDescription(g)+'<p class="muted small">'+esc(grantSource(g))+'</p></div>'):'<p class="small muted">Select a member to view current access.</p>';
  }
  function updateGrantSummary(){
    if($('grant-count'))$('grant-count').textContent=(roleSelected.size-(roleSelected.has('leadership')?1:0)+(roleSelected.has('leadership')?roleScopes.size:0))+' permissions selected';
    if($('grant-selected-scopes'))$('grant-selected-scopes').textContent=[...roleScopes].map(scopeName).join(' · ');
  }
  function renderRoles(){
    const s=snapshot(),roots=s.elements.filter(e=>!e.parent_id||rootFor(e.id)===e.id);
    body().innerHTML='<form id="role-grant-form"><div class="grant-layout"><section><h3>1. Select member</h3>'+picker.markup('grant-person','Member')+'<h4>Current permissions</h4><div id="grant-existing">'+memberGrants()+'</div></section><section><h3>2. Select permissions</h3><div class="grant-options">'+presets.map(p=>'<label class="grant-option"><input type="checkbox" data-grant-role="'+esc(p.id)+'"><span><strong>'+esc(p.name)+'</strong><small class="muted">'+esc(p.desc)+'</small></span></label>').join('')+'</div></section></div>'+
      '<section id="grant-scope-section" hidden><h3>Leadership scope</h3><div class="personnel-fields"><label>Organization group'+select('grant-group',[blank('Select group'),...roots.map(e=>({id:e.id,name:e.name}))])+'</label><label>Search elements<input type="search" id="grant-scope-search" placeholder="Platoon, squad or HQ"></label></div><div id="grant-scope-options" class="grant-options"><p class="muted small">Select a group.</p></div><p class="small muted" id="grant-selected-scopes"></p></section>'+
      '<p class="muted small">Leadership access is inherited automatically from active or LOA leadership billets. Use manual grants only for exceptions; they remain until revoked.</p><div class="actions"><button class="btn primary" type="submit">Grant roles</button><span id="grant-count" class="small muted">0 permissions selected</span></div></form><p id="role-message" role="status" class="live-error"></p>'+
      panel('Effective permissions','<label>Search grants<input id="grant-list-search" type="search" placeholder="Member, permission or element"></label><div id="grant-list">'+grantList()+'</div>');
    const updateMember=()=>$('grant-existing').innerHTML=memberGrants();
    picker.bind('grant-person',{items:memberChoices,canInteract:()=>!busy,onSelect:updateMember,onClear:updateMember});
  }
  async function reserves(){
    const request=open('Reserve requests');
    try{
      reserveData=await rpc('reserve_requests',{});if(request!==epoch)return;
      const own=reserveData.own||[],pending=own.some(x=>x.state==='Pending'),row=x=>'<div class="reserve-request-row"><div class="row between"><strong>'+esc(x.name||'My request')+'</strong><span class="live-status">'+esc(x.state)+'</span></div><p class="small muted">'+esc(x.requested_at?.slice(0,10)||'')+(x.number?' · '+esc(x.number):'')+'</p><p>'+esc(x.reason)+'</p>'+(x.decision_note?'<p class="small">Decision: '+esc(x.decision_note)+'</p>':'')+'</div>';
      body().innerHTML=(reserveData.eligible&&!pending?panel('Request reserve status','<p class="muted small">Your current billet and status remain unchanged until an administrator approves your request.</p><form id="reserve-request-form"><label>Reason for requesting reserves<textarea id="reserve-reason" required maxlength="2000" rows="4" placeholder="Tell command why you need to move to reserves."></textarea></label><button class="btn primary" type="submit">Submit request</button></form>'):'')+
        (snapshot().access.self?panel('My requests',pending?'<p class="muted">Submitted and waiting review.</p>'+list(own,row):list(own,row)):'')+
        (snapshot().access.administrator?panel('Pending requests',list(reserveData.pending,x=>row(x)+'<div class="reserve-decision"><label>Decision note (optional)<textarea id="reserve-note-'+esc(x.id)+'" rows="2" maxlength="2000"></textarea></label><div class="actions"><button class="btn primary" type="button" data-role-action="reserve-approve" data-id="'+esc(x.id)+'">Approve reserves</button><button class="btn" type="button" data-role-action="reserve-deny" data-id="'+esc(x.id)+'">Decline</button></div></div>')):'')+
        '<p id="role-message" role="status" class="live-error"></p>';
    }catch(e){fail(e,request);}
  }
  async function write(action,data){
    if(busy)return;busy=true;const request=epoch;message('Saving…');
    for(const b of body().querySelectorAll('button'))b.disabled=true;
    try{const result=await rpc(action,data);if(request!==epoch)return;if(!result?.saved)throw Error('Save not confirmed');close();await refresh();}
    catch(e){if(request!==epoch)return;message(e.message||'Save failed.');busy=false;for(const b of body().querySelectorAll('button'))b.disabled=false;}
  }
  document.addEventListener('submit',e=>{
    if(e.target.id==='lead-edit-form'){e.preventDefault();write('lead_edit',{id:personId,revision:detail.revision,rank_id:$('lead-rank').value,status:$('lead-status').value,billet_slot_id:$('lead-slot').value});}
    if(e.target.id==='role-grant-form'){e.preventDefault();const who=$('grant-person').value;
      if(!who||!memberChoices().some(p=>p.id===who)||!roleSelected.size||(roleSelected.has('leadership')&&!roleScopes.size)){message('Select a member, permissions and any required leadership scope.');return;}
      if(roleSelected.has('administrator')&&!window.confirm('Grant full administrator access to this member?'))return;
      const grants=[...roleSelected].flatMap(role=>role==='leadership'?[...roleScopes].map(scope=>({role_id:role,scope_element_id:scope})):[{role_id:role,scope_element_id:''}]);
      const fresh=grants.filter(x=>!roleData.grants.some(g=>g.personnel_id===who&&g.role_id===x.role_id&&(g.scope_element_id||'')===x.scope_element_id));
      if(!fresh.length){message('These permissions are already assigned.');return;}
      if(fresh.some(x=>(roleData.inherited||[]).some(g=>g.personnel_id===who&&g.role_id===x.role_id&&g.scope_element_id===x.scope_element_id))&&!window.confirm('This scope is already inherited from a billet. Grant it manually so it persists after reassignment?'))return;
      write('grant_batch',{personnel_id:who,grants:fresh});}
    if(e.target.id==='reserve-request-form'){e.preventDefault();const reason=$('reserve-reason').value.trim();if(!reason){message('Enter a reason.');return;}write('reserve_request',{reason});}
  });
  document.addEventListener('input',e=>{
    if(!roleData)return;
    if(e.target.id==='grant-list-search')$('grant-list').innerHTML=grantList(e.target.value);
    if(e.target.id==='grant-scope-search')$('grant-scope-options').innerHTML=scopeChoices($('grant-group').value,e.target.value);
  });
  document.addEventListener('change',e=>{
    if(e.target.id==='lead-group'){$('lead-element').innerHTML=opts(elements(e.target.value));$('lead-slot').innerHTML=opts(slots(''));}
    if(e.target.id==='lead-element')$('lead-slot').innerHTML=opts(slots(e.target.value));
    if(!roleData)return;
    if(e.target.dataset?.grantRole){const role=e.target.dataset.grantRole;e.target.checked?roleSelected.add(role):roleSelected.delete(role);$('grant-scope-section').hidden=!roleSelected.has('leadership');updateGrantSummary();}
    if(e.target.dataset?.grantScope){const scope=e.target.dataset.grantScope;e.target.checked?roleScopes.add(scope):roleScopes.delete(scope);updateGrantSummary();}
    if(e.target.id==='grant-group'){$('grant-scope-search').value='';$('grant-scope-options').innerHTML=scopeChoices(e.target.value);}
  });
  document.addEventListener('click',e=>{const b=e.target.closest('[data-role-action]');if(!b)return;
    if(b.dataset.roleAction==='close'&&!busy)close();
    if(b.dataset.roleAction==='reserves'&&!busy)reserves();
    if(['reserve-approve','reserve-deny'].includes(b.dataset.roleAction)&&snapshot()?.access?.administrator&&reserveData?.pending?.some(x=>x.id===b.dataset.id)){
      const approve=b.dataset.roleAction==='reserve-approve';
      if(window.confirm(approve?'Approve reserves and release this member’s billet?':'Decline this reserve request?'))write('reserve_decide',{id:b.dataset.id,approve,notes:$('reserve-note-'+b.dataset.id).value});
    }
    if(b.dataset.roleAction==='revoke'&&roleData?.grants.some(g=>g.id===b.dataset.grant)&&window.confirm('Revoke this manual role grant? Inherited billet access is unchanged.'))write('revoke',{grant_id:b.dataset.grant});
  });
  dialog().addEventListener('cancel',e=>{e.preventDefault();if(!busy)close();});
  return {dossier,leadEdit,roles,reserves,close};
};


'use strict';

// Supplemental live views. Every privileged action is checked again by the RPC.
window.SOBRoleViews = function({rpc,getSnapshot,esc,elementName,refresh,progress}) {
  const $=id=>document.getElementById(id);
  const snapshot=()=>getSnapshot();
  const opts=(items,selected='')=>items.map(i=>'<option value="'+esc(i.id)+'"'+(i.id===selected?' selected':'')+'>'+esc(i.name)+'</option>').join('');
  const select=(id,items,selected='')=>'<select id="'+id+'">'+opts(items,selected)+'</select>';
  const blank=name=>({id:'',name});
  let epoch=0,busy=false,detail=null,roleData=null,personId=null;
  const dialog=()=>$('role-dialog');
  const body=()=>$('role-dialog-body');
  const panel=(title,html)=>'<section class="panel"><div class="panelheader"><h2>'+esc(title)+'</h2></div>'+html+'</section>';
  const list=(items,fn)=>items?.length?items.map(fn).join(''):'<p class="muted small">No records.</p>';
  const awardBadge=(name,date='',star=false)=>{
    const palette=Array.from(String(name)).reduce((h,c)=>(h*31+c.charCodeAt(0))>>>0,0)%6;
    return '<span class="award-badge '+(star?'award-star':'award-ribbon-'+palette)+'"><span class="award-emblem" aria-hidden="true">'+(star?'★':'')+'</span><span class="award-badge-label">'+esc(name)+(date?'<small>'+esc(date)+'</small>':'')+'</span></span>';
  };
  function close(){epoch++;busy=false;detail=null;roleData=null;personId=null;if(dialog().open)dialog().close();body().innerHTML='';}
  function open(title){close();$('role-dialog-title').textContent=title;body().innerHTML='<p>Loading…</p>';dialog().showModal();return ++epoch;}
  function fail(e,request){if(request===epoch)body().innerHTML='<p class="live-error">'+esc(e.message||'Unable to load.')+'</p>';}
  function message(text){if($('role-message'))$('role-message').textContent=text;}
  async function dossier(id){
    const p=snapshot().personnel.find(x=>x.id===id);if(!p)return;
    const request=open(p.name+' · Dossier');
    try{
      const d=await rpc('dossier',{id});const pathway=progress?await progress(id):null;if(request!==epoch)return;
      const rows=(arr,fn)=>list(arr,x=>'<div class="history-row">'+fn(x)+'</div>');
      const title=x=>'<strong>'+esc(x.name)+'</strong><span>'+esc(x.date||'')+'</span>';
      body().innerHTML='<p class="muted">'+esc(p.personnel_number)+(p.commando_number?' · Commando #'+esc(p.commando_number):'')+' · '+esc(p.rank)+' · '+esc(p.status)+'</p>'+
        (id===snapshot().access.self?panel('My location','<p class="small muted">Set your optional city for the community map. Your name and dossier details are never shown on map markers.</p><button type="button" class="btn" data-go="map">Edit my map location</button>'):'')+
        panel('Operations attended','<p><strong>'+esc(d.operation_count??0)+'</strong> verified operations attended (Present, Late or Partial).</p>')+
        panel('Qualifications',rows(d.training,title))+panel('Awards','<div class="award-badges dossier-awards">'+((d.awards||[]).map(x=>awardBadge(x.name,x.date||'')).concat((pathway?.service_stars||[]).map(x=>awardBadge(x,'',true))).join('')||'<p class="muted small">No awards recorded.</p>')+'</div>')+
        (pathway?.spec?panel('Specialization progression · '+pathway.spec,
          (pathway.requirements||[]).map(x=>'<div class="live-seat">'+esc(x.name)+'<span>'+ (x.passed?'Passed':'Pending')+'</span></div>').join('')+
          '<div class="live-seat">'+(pathway.spec==='Warden'?'Billeted into Warden':'Billeted into a squad')+'<span>'+(pathway.billeted?'Complete':'Pending')+'</span></div>'+
          (pathway.assessments||[]).map(x=>'<div class="live-seat">'+esc(x.name)+'<span>'+(x.passed?'Passed':'Pending')+'</span></div>').join('')):'')+
        panel('FTX / Exams',rows(d.assessments,x=>title(x)+'<p>'+esc(x.result)+(x.notes?' · '+esc(x.notes):'')+'</p>'))+
        (d.history?.length?panel('Service history',rows(d.history,x=>'<strong>'+esc(x.event)+'</strong><span>'+esc(x.date)+'</span>'+(x.notes?'<p>'+esc(x.notes)+'</p>':''))):'');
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
  function renderRoles(){
    const s=snapshot(),roots=s.elements.filter(e=>!e.parent_id||rootFor(e.id)===e.id);
    body().innerHTML='<p class="muted small">Choose a member, permission preset and (for leadership) the element they manage. Active squad leads and platoon/company COs and XOs already receive attendance-only access from their billets.</p><form id="role-grant-form"><div class="personnel-fields"><label>Member'+select('grant-person',[blank('Select linked member'),...roleData.linked.map(p=>({id:p.personnel_id,name:p.name+' · '+p.number}))])+'</label>'+
      '<label>Permission preset'+select('grant-role',[{id:'leadership',name:'Element leadership — manage assigned personnel and attendance'},{id:'trainer',name:'Trainer — training records'},{id:'recruiter',name:'Recruiter — applications'},{id:'s_shop_lead',name:'S-Shop Lead — manage all departments, teams and members'},{id:'administrator',name:'Administrator — full system access'}],'leadership')+'</label>'+
      '<label id="grant-group-label">Organization group'+select('grant-group',[blank('Select group'),...roots.map(e=>({id:e.id,name:e.name}))])+'</label>'+
      '<label id="grant-scope-label">Manage this element and its sub-elements'+select('grant-scope',[blank('Select scope')])+'</label></div>'+
      '<button class="btn primary" type="submit">Grant role</button></form><p id="role-message" role="status" class="live-error"></p>'+
      panel('Active role grants',list(roleData.grants,g=>'<div class="live-seat"><div><strong>'+esc(g.name||'Unlinked administrator')+'</strong><p class="small muted">'+esc(g.role_id)+(g.scope_element_id?' · '+esc(elementName(g.scope_element_id)==='—'?'Brigade':elementName(g.scope_element_id)):' · Brigade-wide')+'</p></div><button class="btn" data-role-action="revoke" data-grant="'+esc(g.id)+'">Revoke</button></div>'));
  }
  async function write(action,data){
    if(busy)return;busy=true;const request=epoch;message('Saving…');
    for(const b of body().querySelectorAll('button'))b.disabled=true;
    try{const result=await rpc(action,data);if(request!==epoch)return;if(!result?.saved)throw Error('Save not confirmed');close();await refresh();}
    catch(e){if(request!==epoch)return;message(e.message||'Save failed.');busy=false;for(const b of body().querySelectorAll('button'))b.disabled=false;}
  }
  document.addEventListener('submit',e=>{
    if(e.target.id==='lead-edit-form'){e.preventDefault();write('lead_edit',{id:personId,revision:detail.revision,rank_id:$('lead-rank').value,status:$('lead-status').value,billet_slot_id:$('lead-slot').value});}
    if(e.target.id==='role-grant-form'){e.preventDefault();const role=$('grant-role').value;const who=$('grant-person').value;const scope=$('grant-scope').value;
      if(!who||(role==='leadership'&&!scope)){message('Select a member and required scope.');return;}
      if(role==='administrator'&&!window.confirm('Grant full administrator access to this member?'))return;
      write('grant',{personnel_id:who,role_id:role,scope_element_id:role==='leadership'?scope:''});}
  });
  document.addEventListener('change',e=>{
    if(e.target.id==='lead-group'){$('lead-element').innerHTML=opts(elements(e.target.value));$('lead-slot').innerHTML=opts(slots(''));}
    if(e.target.id==='lead-element')$('lead-slot').innerHTML=opts(slots(e.target.value));
    if(e.target.id==='grant-role'){const lead=e.target.value==='leadership';$('grant-group-label').hidden=!lead;$('grant-scope-label').hidden=!lead;}
    if(e.target.id==='grant-group'){const g=e.target.value;$('grant-scope').innerHTML=opts([blank('Select scope'),...snapshot().elements.filter(x=>g&&(x.id===g||rootFor(x.id)===g)).map(x=>({id:x.id,name:elementName(x.id)==='—'?x.name:elementName(x.id)}))]);}
  });
  document.addEventListener('click',e=>{const b=e.target.closest('[data-role-action]');if(!b)return;
    if(b.dataset.roleAction==='close'&&!busy)close();
    if(b.dataset.roleAction==='revoke'&&window.confirm('Revoke this role grant?'))write('revoke',{grant_id:b.dataset.grant});
  });
  dialog().addEventListener('cancel',e=>{e.preventDefault();if(!busy)close();});
  return {dossier,leadEdit,roles,close};
};

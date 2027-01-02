'use strict';

// Administrator editor. The server is the source of truth for every change.
// No direct table reads, localStorage persistence, or client-side role grants.
window.SOBPersonnelEditor = function ({rpc, getSnapshot, onSaved, esc, elementName}) {
  const $ = id => document.getElementById(id);
  let catalog, detail, mode, busy=false, epoch=0;
  const options = (items, selected) => items.map(i=>'<option value="'+esc(i.id)+'"'+(i.id===selected?' selected':'')+'>'+esc(i.name)+'</option>').join('');
  const blank = (name) => ({id:'',name});
  const field = (label,html) => '<label>'+esc(label)+html+'</label>';
  const select = (id,items,value) => '<select id="'+id+'">'+options(items,value)+'</select>';
  const input = (id,value,extra='') => '<input id="'+id+'" value="'+esc(value)+'" '+extra+'>';
  const localDate = () => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(p=>[p.type,p.value]));
    return parts.year+'-'+parts.month+'-'+parts.day;
  };
  const snapshot = () => getSnapshot();
  const slot = id => snapshot().billet_slots.find(s=>s.id===id);
  function groupFor(id) {
    const seen=new Set();let e=snapshot().elements.find(x=>x.id===id);
    while(e && !seen.has(e.id)){
      seen.add(e.id);
      if(e.kind==='company'||e.parent_id=== 'brigade')return e.id;
      const parent=snapshot().elements.find(x=>x.id===e.parent_id);
      if(parent?.kind==='brigade')return e.id;
      e=parent;
    }
    return '';
  }
  function groupItems() {
    const root=snapshot().elements.find(e=>e.kind==='brigade');
    return [blank('Unbilleted'),...snapshot().elements.filter(e=>e.parent_id===root?.id).map(e=>({id:e.id,name:e.name}))];
  }
  function elementItems(group) {
    return [blank('Select element'),...snapshot().elements.filter(e=>group&&groupFor(e.id)===group&&snapshot().billet_slots.some(s=>s.element_id===e.id)).map(e=>({id:e.id,name:elementName(e.id)}))];
  }
  function billetItems(el) {
    return [blank('No billet'),...snapshot().billet_slots.filter(s=>el&&s.element_id===el&&!snapshot().personnel.some(p=>p.billet_slot_id===s.id&&p.id!==detail?.person.id)).map(s=>({id:s.id,name:s.title+' · '+s.seat_number}))];
  }
  function msg(text) {if($('personnel-message'))$('personnel-message').textContent=text;}
  function close() {
    epoch++;busy=false;detail=null;
    const dialog=$('personnel-dialog');
    if(dialog?.open)dialog.close();
    if($('personnel-dialog-body'))$('personnel-dialog-body').innerHTML='';
  }
  function heading(t){$('personnel-dialog-title').textContent=t;}
  function form() {
    const p=detail?.person||{name:'',personnel_number:'',rank_id:'recruit',status:'Active',joined_on:localDate()};
    const archived=['Discharged','Retired'].includes(p.status),reserve=p.status==='Reserve';
    const selectedElement=slot(p.billet_slot_id)?.element_id||'',group=groupFor(selectedElement);
    const buttons=archived
      ? '<button type="button" class="btn primary" data-person-action="restore">Reinstate member</button>'
      : '<button type="submit" class="btn primary">Save personnel</button>';
    heading(mode==='create'?'Add personnel':p.name+' · Personnel management');
    $('personnel-dialog-body').innerHTML=
      '<form id="personnel-form"><fieldset '+(archived?'disabled':'')+' class="personnel-fields">'+
      field('Name',input('p-name',p.name,'required maxlength="40"'))+
      field('Clone ID (4 digits)',input('p-number',p.personnel_number,'required inputmode="numeric" pattern="[0-9]{4}" maxlength="4"'))+
      field('Commando number (optional, 2–3 digits)',input('p-commando',p.commando_number||'','inputmode="numeric" pattern="[0-9]{2,3}" maxlength="3" placeholder="Unassigned"'))+
      field('Rank',select('p-rank',catalog.ranks,p.rank_id))+
      field('Joined on',input('p-joined',p.joined_on,'required type="date" max="'+esc(localDate())+'"'))+
      field('Status',select('p-status',(reserve?['Reserve']:archived?[p.status]:['Active','LOA','Inactive']).map(x=>({id:x,name:x})),p.status))+
      field('Intended company',select('p-company',[blank('Not specified'),...snapshot().elements.filter(e=>e.kind==='company').map(e=>({id:e.id,name:e.name}))],p.preferred_company_id||''))+
      field('Intended specialization',select('p-spec',[blank('Not specified'),...catalog.specializations],p.preferred_specialization||''))+
      field('Assignment group',select('p-group',groupItems(),group))+
      field('Element / squad',select('p-element',elementItems(group),selectedElement))+
      field('Billet',select('p-billet',billetItems(selectedElement),p.billet_slot_id||''))+
      '</fieldset>'+(archived?'<div class="personnel-private"><p class="small muted">Discharged and retired names and Clone IDs can be reused. If either is taken, enter an available replacement to reinstate this same dossier.</p>'+field('Name on reinstatement',input('p-restore-name',p.name,'required maxlength="40"'))+field('Clone ID on reinstatement',input('p-restore-number',p.personnel_number,'required pattern="[0-9]{4}" maxlength="4" inputmode="numeric"'))+'</div>':'')+'<div class="actions">'+buttons+'</div></form>'+
      (mode==='edit'&&!archived?'<section class="personnel-private"><h3>Discord account · Administrator only</h3>'+
        (detail.discord_user_id?'<p class="small">Linked: '+esc(detail.discord_user_id)+'</p>':
          '<p class="small muted">The member must first sign in with Discord. Existing links cannot be overwritten.</p>'+field('Discord user ID',input('p-discord','','inputmode="numeric" maxlength="20"'))+'<button type="button" class="btn" data-person-action="link">Link account</button>')+
        '</section><section class="personnel-private"><h3>Service status</h3>'+field('Private notes','<textarea id="p-notes" maxlength="2000" rows="3"></textarea>')+
        '<div class="actions"><button type="button" class="btn" data-person-action="'+(reserve?'return':'reserve')+'">'+(reserve?'Return from reserves':'Approve reserves')+'</button>'+
        select('p-disposition',[{id:'Discharged',name:'Discharged'},{id:'Retired',name:'Retired'}],'Discharged')+'<button type="button" class="btn danger" data-person-action="archive">Archive</button></div></section>':'')+
      (mode==='edit'?'<section class="personnel-private"><h3>Service history</h3>'+
      (detail.history.length?detail.history.map(h=>'<div class="history-row"><strong>'+esc(h.event_type)+'</strong><span>'+esc(h.effective_on||'Date not recorded')+'</span>'+
      (h.previous_value&&h.new_value?'<p class="muted small">'+['rank_id','billet_slot_id','status','name','personnel_number','commando_number'].filter(k=>h.previous_value[k]!==h.new_value[k]).map(k=>esc(k.replaceAll('_',' '))+': '+esc(h.previous_value[k]||'—')+' → '+esc(h.new_value[k]||'—')).join(' · ')+'</p>':'')+
      (h.private_notes?'<p>'+esc(h.private_notes)+'</p>':'')+'</div>').join(''):'<p class="muted">No service history recorded.</p>')+'</section>':'')+
      '<p id="personnel-message" role="status" class="live-error"></p>';
    if(reserve){$('p-group').disabled=true;$('p-element').disabled=true;$('p-billet').disabled=true;}
  }
  async function open(id) {
    if(busy)return;
    const request=++epoch;mode=id?'edit':'create';detail=null;catalog=null;
    heading('Loading personnel editor');$('personnel-dialog-body').innerHTML='<p>Checking administrator permissions…</p>';
    $('personnel-dialog').showModal();
    try {
      const c=await rpc('catalogs',{});
      if(request!==epoch)return;
      catalog=c;
      if(id){detail=await rpc('detail',{id});if(request!==epoch)return;}
      if(!Array.isArray(catalog.ranks)||!Array.isArray(catalog.specializations)||(id&&(!detail?.person||!Array.isArray(detail.history))))throw Error('Invalid editor response');
      form();
    }catch(e){if(request===epoch)$('personnel-dialog-body').innerHTML='<p class="live-error">'+esc(e.message||'Editor unavailable. Install migration 004.')+'</p>';}
  }
  async function save(action) {
    if(busy)return;
    const request=epoch;
    const val=id=>$(id)?.value||'';
    let data=detail?{id:detail.person.id,revision:detail.person.updated_at}:{};
    if(action==='create'||action==='edit'){
      if(!$('personnel-form').reportValidity())return;
      Object.assign(data,{name:val('p-name'),personnel_number:val('p-number'),commando_number:val('p-commando'),rank_id:val('p-rank'),joined_on:val('p-joined'),status:val('p-status'),preferred_company_id:val('p-company'),preferred_specialization:val('p-spec'),billet_slot_id:val('p-billet')});
    }else{
      if(action==='archive'){
        data.status=val('p-disposition');
        if(!window.confirm('Archive this member? Their billet will be released and their history preserved.'))return;
      }
      if(action==='reserve'&&!window.confirm('Approve reserves and release this billet?'))return;
      if(action==='restore'){
        data.new_name=val('p-restore-name').trim();
        data.new_number=val('p-restore-number').trim();
        if(!/^[0-9]{4}$/.test(data.new_number)){msg('Enter an available four-digit Clone ID for reinstatement.');return;}
        if(snapshot().personnel.some(p=>p.id!==detail.person.id&&!['Discharged','Retired'].includes(p.status)&&p.personnel_number===data.new_number)){msg('That Clone ID is in use. Choose an available replacement.');return;}
        if(!data.new_name||data.new_name.length>40){msg('Enter an available name for reinstatement.');return;}
        if(snapshot().personnel.some(p=>p.id!==detail.person.id&&!['Discharged','Retired'].includes(p.status)&&String(p.name??'').trim().toLowerCase()===data.new_name.toLowerCase())){msg('That name is in use. Choose an available replacement.');return;}
        if(!window.confirm('Reinstate this member? Their previous billet will be restored only if vacant.'))return;
      }
      if(action==='return'&&!window.confirm('Return this member to active, unbilleted status?'))return;
      if(action==='link'){
        data.discord_user_id=val('p-discord').trim();
        if(!/^[0-9]{17,20}$/.test(data.discord_user_id)){msg('Enter a valid Discord user ID.');return;}
        if(!window.confirm('Link this verified Discord account to this dossier?'))return;
      }
      data.notes=val('p-notes');
    }
    busy=true;msg('Saving to database…');
    for(const b of $('personnel-dialog-body').querySelectorAll('button'))b.disabled=true;
    try {
      const result=await rpc(action,data);
      if(request!==epoch)return;
      if(!result?.saved)throw Error('Save not confirmed.');
      close();await onSaved();
    }catch(e){
      if(request!==epoch)return;
      msg(e.message||'Save failed. No successful update was confirmed.');
      for(const b of $('personnel-dialog-body').querySelectorAll('button'))b.disabled=false;
      busy=false;
    }
  }
  document.addEventListener('submit',e=>{if(e.target.id==='personnel-form'){e.preventDefault();save(mode);}});
  document.addEventListener('change',e=>{
    if(!$('personnel-dialog')?.open)return;
    if(e.target.id==='p-group'){$('p-element').innerHTML=options(elementItems(e.target.value),'');$('p-billet').innerHTML=options(billetItems(''),'');}
    if(e.target.id==='p-element')$('p-billet').innerHTML=options(billetItems(e.target.value),'');
  });
  document.addEventListener('click',e=>{
    const b=e.target.closest('[data-person-action]');
    if(!b)return;
    if(b.dataset.personAction==='close'){if(!busy)close();return;}
    save(b.dataset.personAction);
  });
  $('personnel-dialog').addEventListener('cancel',e=>{e.preventDefault();if(!busy)close();});
  return {open,close};
};



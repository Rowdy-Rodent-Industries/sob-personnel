'use strict';

// Live modules for recruitment and records; all writes are server-authorized.
window.SOBLiveRecords=({getSnapshot,content,esc,elementName,call,refresh})=>{
 const $=id=>document.getElementById(id), picker=window.SOBPersonnelAutocomplete;
 let memberPicker=null;
 let mode=null,data=null,epoch=0,busy=false,selected=new Set(),correcting=null,awardPerson='',memberTerm='',historyTerm='',group='',subgroup='';
 const label=(name,html)=>'<label>'+esc(name)+html+'</label>';
 const opts=(items,value='')=>items.map(x=>'<option value="'+esc(x.id)+'"'+(x.id===value?' selected':'')+'>'+esc(x.name)+'</option>').join('');
 const select=(id,items,value='')=>'<select id="'+id+'">'+opts(items,value)+'</select>';
 const panel=(title,body)=>'<section class="panel"><div class="panelheader"><h2>'+esc(title)+'</h2></div>'+body+'</section>';
 const date=()=>{const t=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(p=>[p.type,p.value]));return t.year+'-'+t.month+'-'+t.day;};
 const person=id=>getSnapshot()?.personnel.find(p=>p.id===id);
 const personName=id=>person(id)?.name||'Former personnel';
 const slot=p=>getSnapshot()?.billet_slots.find(s=>s.id===p.billet_slot_id);
 const element=id=>getSnapshot()?.elements.find(e=>e.id===id);
 function inElement(id,ancestor){const visited=new Set();for(let e=element(id);e&&!visited.has(e.id);e=element(e.parent_id)){if(e.id===ancestor)return true;visited.add(e.id);}return false;}
 const groupItems=()=>[{id:'',name:'All groups'},{id:'unbilleted',name:'Unbilleted / reserves'},...getSnapshot().elements.filter(e=>element(e.parent_id)?.kind==='brigade')];
 function subgroupItems(){return [{id:'',name:'All elements'},...getSnapshot().elements.filter(e=>group&&inElement(e.id,group)).map(e=>({id:e.id,name:elementName(e.id)}))];}
 function personnel(){return getSnapshot().personnel.filter(p=>data.allowed.includes(p.id));}
 function scopedPersonnel(){return personnel().filter(p=>{const el=slot(p)?.element_id;return (!group||(group==='unbilleted'?!el:inElement(el,group)))&&(!subgroup||inElement(el,subgroup));});}
 function filtered(){const term=memberTerm.trim().toLowerCase();return scopedPersonnel().filter(p=>[p.personnel_number,p.commando_number,p.name,p.rank,elementName(slot(p)?.element_id)].join(' ').toLowerCase().includes(term));}
 function personItems(){return scopedPersonnel().filter(p=>mode==='awards'||!selected.has(p.id)).map(p=>({...picker.member(p),search:[...picker.member(p).search,elementName(slot(p)?.element_id)]}));}
 function filterControls(){return '<div class="record-filters">'+label('Company / HQ',select('rec-group',groupItems(),group))+label('Element',select('rec-subgroup',subgroupItems(),subgroup))+(correcting?label('Search qualifications','<input id="rec-person-search" type="search" value="'+esc(memberTerm)+'" placeholder="Name, Clone ID or Commando #">'):picker.markup('rec-person',mode==='awards'?'Find member to issue / edit awards':'Add personnel'))+'</div>';}
 const trainingOrder=['Basic','Core','Specialization','Detachment','Leadership','Additional'];
 const trainingCatalog=()=>[...(data?.catalog||[])].filter(x=>!(/\\bVCT\\b/i.test(x.name)||/\\bVCT\\b/i.test(x.id))).sort((a,b)=>trainingOrder.indexOf(a.category==='Basic Training'?'Basic':a.category)-trainingOrder.indexOf(b.category==='Basic Training'?'Basic':b.category)||a.name.localeCompare(b.name));
 const trainingSelect=()=>'<select id="rec-catalog">'+trainingOrder.map(cat=>{
   const options=trainingCatalog().filter(x=>(x.category==='Basic Training'?'Basic':x.category)===cat);
   return options.length?'<optgroup label="'+esc(cat)+'">'+options.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.name)+'</option>').join('')+'</optgroup>':'';
 }).join('')+'</select>';
 const title=()=>({training:'Training',assessment:'FTX / Exams',awards:'Awards',recruitment:'Recruitment'})[mode];
 function close(){epoch++;mode=null;data=null;busy=false;selected.clear();correcting=null;}
 const displayError=e=>{const err=$('records-message');if(err)err.textContent=e.message||'Request failed.';};
 async function open(next){
   close();mode=next;const request=++epoch;
   awardPerson='';memberTerm='';historyTerm='';group='';subgroup='';
   content.innerHTML='<div class="pagehead"><h1>'+esc(title())+'</h1></div><div class="panel">Loading records…</div>';
   try{data=await call(mode==='recruitment'?'recruitment':'records',mode==='recruitment'?'queue':'list',{mode});if(request!==epoch)return;render();}
   catch(e){if(request===epoch)content.innerHTML=panel(title(),'<p class="live-error">'+esc(e.message||'Module unavailable.')+'</p>');}
 }
 async function reload(){const request=epoch;data=await call(mode==='recruitment'?'recruitment':'records',mode==='recruitment'?'queue':'list',{mode});if(request!==epoch)return;render();}
 function recordsPicker(){return '<div class="personnel-selection-tags"><span class="small muted">'+selected.size+' selected</span>'+[...selected].map(id=>{const p=person(id);return p?'<span class="personnel-selection-tag">'+esc(p.name)+' · '+esc(p.personnel_number)+'<button type="button" data-rec-action="remove-person" data-id="'+esc(id)+'" aria-label="Remove '+esc(p.name)+'">×</button></span>':'';}).join('')+'</div>';}
 function updateTags(){if($('rec-picker'))$('rec-picker').innerHTML=recordsPicker();}
 function updateBrowsers(){if($('rec-matrix'))$('rec-matrix').innerHTML=matrixRows(data.catalog);if($('rec-award-rows'))$('rec-award-rows').innerHTML=awardRows();}
 function bindPicker(){
   if(mode==='recruitment'||correcting)return;
   memberPicker=picker.bind('rec-person',{items:personItems,query:memberTerm,multiple:mode!=='awards',canInteract:()=>!busy,onInput:q=>{memberTerm=q;updateBrowsers();},onSelect:p=>{
     if(mode==='awards'){awardPerson=p.id;memberTerm='';render();content.scrollIntoView({block:'start'});return;}
     selected.add(p.id);updateTags();
   }});
 }
 function historyRows(){
   const t=historyTerm.toLowerCase().trim();
   const rows=data.history.filter(h=>[personName(h.personnel_id),person(h.personnel_id)?.personnel_number,h.name,h.result,h.notes].join(' ').toLowerCase().includes(t));
   return '<table class="record-table"><thead><tr><th>Personnel</th><th>'+title()+'</th><th>Result</th><th>Date</th><th>Notes</th>'+(mode==='awards'?'':'<th>Manage</th>')+'</tr></thead><tbody>'+ (rows.map(h=>'<tr><td>'+esc(personName(h.personnel_id))+'</td><td>'+esc(h.name)+'</td><td>'+esc(h.result)+'</td><td>'+esc(h.date)+'</td><td>'+esc(h.notes||'—')+'</td>'+(mode==='awards'?'':'<td><button class="btn" data-rec-action="correct" data-id="'+esc(h.id)+'">Edit</button></td>')+'</tr>').join('')||'<tr><td colspan="6">No matching records.</td></tr>')+'</tbody></table>';
 }
 function history(){return panel(title()+' history',label('Search history','<input id="rec-history-search" type="search" placeholder="Search names, results or notes" value="'+esc(historyTerm)+'">')+'<div id="rec-history">'+historyRows()+'</div>');}
 function earnedMatrix(){
   const names=data.catalog;
   // Render the shared filters only here while editing a past result; otherwise
   // they belong directly above the batch-selection checklist in recordForm.
   return panel('Personnel qualifications',(correcting?filterControls():'')+'<div id="rec-matrix">'+matrixRows(names)+'</div>');
 }
 function matrixRows(names){
   return '<div class="record-person-grid">'+(filtered().map(p=>'<article class="record-person"><strong>'+esc(p.name)+'</strong><p class="small muted">'+esc(p.personnel_number)+'</p>'+
    (names.filter(c=>data.earned.some(q=>q.personnel_id===p.id&&q.id===c.id)).map(c=>'<span class="record-chip">'+esc(c.name)+'</span>').join('')||'<p class="muted small">No recorded qualifications.</p>')+'</article>').join('')||'<p class="muted">No matching personnel.</p>')+'</div>';
 }
 function recordForm(){
   const h=correcting?data.history.find(x=>x.id===correcting):null;
   return panel(h?'Correct recorded result':mode==='training'?'Log completion':'Record result','<form id="record-form"><div class="personnel-fields">'+
     label(mode==='training'?'Training':'FTX / Exam',h?'<strong>'+esc(h.name)+'</strong>':mode==='training'?trainingSelect():select('rec-catalog',data.catalog.map(x=>({id:x.id,name:x.category+' · '+x.name})),data.catalog[0]?.id))+
     label('Result',select('rec-result',['Passed','Failed','Incomplete'].map(x=>({id:x,name:x})),h?.result||'Passed'))+
     label('Date','<input id="rec-date" required type="date" value="'+esc(h?.date||date())+'" max="'+date()+'">')+
     label('Notes','<textarea id="rec-notes" rows="3" maxlength="2000">'+esc(h?.notes||'')+'</textarea>')+'</div>'+
     (h?'<p>Correcting: '+esc(personName(h.personnel_id))+' · '+esc(h.name)+'</p>':(mode==='assessment'?'<div class="record-filters">'+label('Commando number','<input id="rec-commando" inputmode="numeric" pattern="[0-9]{2,3}" maxlength="3" placeholder="e.g. 42 or 156">')+'<button type="button" class="btn" data-rec-action="select-commando">Add by Commando #</button></div>':'')+filterControls()+'<div id="rec-picker">'+recordsPicker()+'</div>')+
     '<div class="actions"><button class="btn primary" type="submit">'+(h?'Save correction':'Save results')+'</button>'+(h?'<button class="btn" type="button" data-rec-action="cancel-correct">Cancel</button>':'')+'</div></form>');
 }
  const awardBadge=(name,date='',star=false)=>{
    const palette=Array.from(String(name)).reduce((h,c)=>(h*31+c.charCodeAt(0))>>>0,0)%6;
    return '<span class="award-badge '+(star?'award-star':'award-ribbon-'+palette)+'"><span class="award-emblem" aria-hidden="true">'+(star?'★':'')+'</span><span class="award-badge-label">'+esc(name)+(date?'<small>'+esc(date)+'</small>':'')+'</span></span>';
  };
  function awardRows(){
   const categories=[...new Set(data.catalog.filter(x=>!x.service_months).map(x=>x.category))];
   const earnedByPerson=new Map();
   for(const q of data.earned){if(!earnedByPerson.has(q.personnel_id))earnedByPerson.set(q.personnel_id,new Set());earnedByPerson.get(q.personnel_id).add(q.id);}
   return '<div class="record-award-grid">'+(filtered().map(p=>{
     const ids=earnedByPerson.get(p.id)||new Set();
     const groups=categories.map(cat=>({name:cat,awards:data.catalog.filter(x=>x.category===cat&&!x.service_months&&ids.has(x.id)).map(x=>awardBadge(x.name))})).filter(g=>g.awards.length);
     const stars=(data.service_stars||[]).filter(x=>x.personnel_id===p.id).map(x=>awardBadge(x.name,'',true));
     if(stars.length)groups.push({name:'Service Stars',awards:stars});
     const count=groups.reduce((n,g)=>n+g.awards.length,0);
     return '<article class="record-person award-person"><div class="panelheader"><div><strong>'+esc(p.name)+'</strong><p class="small muted">'+esc(p.personnel_number)+' · '+count+' award'+(count===1?'':'s')+'</p></div><button type="button" class="btn" data-rec-action="award-person" data-id="'+esc(p.id)+'">Issue / edit</button></div>'+
       (groups.length?'<div class="award-display">'+groups.map(g=>'<section class="award-group"><h4>'+esc(g.name)+'</h4><div class="award-badges">'+g.awards.join('')+'</div></section>').join('')+'</div>':'<p class="small muted">No awards recorded.</p>')+'</article>';
   }).join('')||'<p>No matching personnel.</p>')+'</div>';
 }
 function awardForm(){
   if(!awardPerson)return '';
   const categories=[...new Set(data.catalog.filter(x=>!x.service_months).map(x=>x.category))];
   return panel('Issue / edit awards · '+personName(awardPerson),'<form id="award-form"><div class="award-categories">'+categories.map(cat=>'<fieldset><legend>'+esc(cat)+'</legend>'+data.catalog.filter(x=>x.category===cat&&!x.service_months).map(x=>'<label class="record-check"><input type="checkbox" name="award" value="'+esc(x.id)+'"'+(data.earned.some(q=>q.personnel_id===awardPerson&&q.id===x.id)?' checked':'')+'>'+esc(x.name)+'</label>').join('')+'</fieldset>').join('')+'</div><p class="muted small">Service stars are calculated automatically in the dossier.</p>'+label('Citation / notes','<textarea id="rec-notes" maxlength="2000" rows="3"></textarea>')+'<div class="actions"><button class="btn primary" type="submit">Save awards</button><button class="btn" type="button" data-rec-action="cancel-award">Cancel</button></div></form>');
 }
 function returnDossierView(d){
   if(!d?.matched)return '<p class="muted">'+(d?.ambiguous?'Multiple dossiers match the historical name and Clone ID. An administrator must independently identify the correct dossier and resolve the claim through Personnel management.':'No matching dossier found for the submitted name and Clone ID. An administrator must resolve the identity before approval.')+'</p>';
   const field=(label,value)=>'<div><dt>'+esc(label)+'</dt><dd>'+esc(value??'Unknown')+'</dd></div>';
   const section=(name,items,format)=>'<section class="return-dossier-section"><h4>'+esc(name)+'</h4>'+((items||[]).length?'<ul>'+items.map(item=>'<li>'+format(item)+'</li>').join('')+'</ul>':'<p class="small muted">No records.</p>')+'</section>';
   const dated=x=>'<strong>'+esc(x.name||x.event)+'</strong>'+(x.date?' <small class="muted">'+esc(x.date)+'</small>':'')+(x.result?' <span class="record-chip">'+esc(x.result)+'</span>':'')+(x.notes?'<p class="small">'+esc(x.notes)+'</p>':'');
   return '<p class="small muted">Matched by submitted name and Clone ID. This is not identity verification.</p>'+
     (d.link_conflict?'<p class="live-error">An account-link conflict requires administrator review.</p>':'')+
     '<dl class="return-dossier-fields">'+field('Name',d.name)+field('Clone ID',d.number)+field('Commando #',d.commando_number||'—')+field('Rank',d.rank)+field('Status',d.status)+field('Joined',d.joined_on||'Unknown')+field('Specialization',d.specialization||'—')+field('Current / former billet',d.billet||'Unbilleted')+field('Operations attended',d.operation_count??0)+'</dl>'+
     '<div class="return-dossier-grid">'+section('Qualifications',d.training,dated)+section('Awards',d.awards,x=>awardBadge(x.name,x.date||''))+section('FTX / Exams',d.assessments,dated)+section('Service history',d.history,dated)+'</div>';
 }
 async function openReturnDossier(id,button){
   if(mode!=='recruitment'||!data.applications.some(a=>a.id===id&&a.kind==='Returning'))return;
   const target=$('return-dossier-'+id),request=epoch;if(!target)return;
   if(!target.hidden){target.hidden=true;button.textContent='View existing dossier';button.setAttribute?.('aria-expanded','false');return;}
   target.hidden=false;button.textContent='Hide dossier';button.setAttribute?.('aria-expanded','true');target.textContent='Loading existing dossier…';button.disabled=true;
   try{const d=await call('recruitment','return_dossier',{id});if(request===epoch&&target===$('return-dossier-'+id))target.innerHTML=returnDossierView(d);}
   catch(e){if(request===epoch&&target===$('return-dossier-'+id))target.innerHTML='<p class="live-error">'+esc(e.message||'Unable to load dossier.')+'</p>';}
   finally{if(request===epoch)button.disabled=false;}
 }
 function recruitment(){
   const admin=getSnapshot()?.access?.administrator===true;
   const link=typeof data.knowledge_base==='string'&&/^https:\/\/[^\s]+$/.test(data.knowledge_base)?'<a class="btn" href="'+esc(data.knowledge_base)+'" target="_blank" rel="noopener noreferrer">Open knowledge base</a>':'<p class="muted">Knowledge base link not configured.</p>';
   return panel('Knowledge base',link+(admin?'<details class="recruit-settings"><summary>Administrator settings</summary><form id="recruit-config"><div class="toolbar">'+label('Knowledge base URL','<input id="recruit-kb" type="url" required value="'+esc(data.knowledge_base||'')+'" placeholder="https://…">')+'<button class="btn primary" type="submit">Save link</button></div></form></details>':''))+
    panel('Applications',data.applications.map(a=>'<article class="record-person"><div class="panelheader"><strong>'+esc(a.name)+' · '+esc(a.number)+'</strong><span class="live-status">'+esc(a.state==='Denied'?'Closed':a.state)+'</span></div><p>'+esc(a.kind)+(a.company?' · '+esc(a.company):'')+(a.spec?' · '+esc(a.spec):'')+'</p>'+
      (a.source?'<p>Source: '+esc(a.source)+(a.referral?' · '+esc(a.referral):'')+'</p>':'')+(a.details&&(a.kind!=='Returning'||admin)?'<p>'+esc(a.details)+'</p>':'')+(a.kind==='Returning'&&admin&&a.reference?'<p>Request reference: <strong>'+esc(a.reference)+'</strong></p>':'')+(a.kind==='Returning'&&admin&&a.state==='Pending'?label('Replacement name (required if former name is taken)','<input id="return-name-'+esc(a.id)+'" maxlength="40" value="'+esc(a.new_name||'')+'" placeholder="Leave blank to retain the former name">')+label('Replacement Clone ID (required if former ID is taken)','<input id="return-number-'+esc(a.id)+'" maxlength="4" pattern="[0-9]{4}" inputmode="numeric" value="'+esc(a.new_number||'')+'" placeholder="Leave blank to retain the former ID">'):'')+
      (a.kind==='Returning'?'<div class="return-dossier-actions"><button type="button" class="btn" data-rec-action="return-dossier" data-id="'+esc(a.id)+'" aria-expanded="false" aria-controls="return-dossier-'+esc(a.id)+'">View existing dossier</button><div id="return-dossier-'+esc(a.id)+'" class="return-dossier-preview" hidden></div></div>':'')+
      (a.kind==='New'?'<p class="small muted">'+(a.confirmed?'All applicant acknowledgements recorded.':'Acknowledgements incomplete.')+'</p>':'')+
      (a.state==='Pending'&&a.kind==='Returning'&&(!admin||a.can_decide===false)?'<p class="small muted">Read-only review · administrator approval required.</p>':a.state==='Pending'?'<div class="actions">'+(a.kind==='New'?'<label class="record-check"><input type="checkbox" id="confirm-'+esc(a.id)+'">I confirmed eligibility and completed the Discord walkthrough.</label>':'<label class="record-check"><input type="checkbox" id="confirm-'+esc(a.id)+'">I independently verified the member and confirmed this request reference through their known Discord account.</label>')+'<button class="btn primary" data-rec-action="accept" data-id="'+esc(a.id)+'">Accept</button><button class="btn" data-rec-action="deny" data-id="'+esc(a.id)+'">Decline</button></div>':'')+'</article>').join('')||'<p class="muted">No submitted applications.</p>');
 }
 function render(){
   content.innerHTML='<div class="pagehead"><h1>'+esc(title())+'</h1><button class="btn" data-rec-action="reload">Refresh</button></div><p role="status" id="records-message" class="live-error"></p>'+
     (mode==='recruitment'?recruitment():mode==='awards'?awardForm()+panel('Personnel awards',filterControls()+'<div id="rec-award-rows">'+awardRows()+'</div>')+history():recordForm()+earnedMatrix()+history());
   memberPicker=null;bindPicker();
 }
 function updateFilter(){updateTags();updateBrowsers();memberPicker?.refresh();}
 async function write(action,payload){
   if(busy||!mode)return;busy=true;const request=epoch;const err=$('records-message');if(err)err.textContent='Saving…';
   for(const b of content.querySelectorAll('button'))b.disabled=true;
   try{const r=await call(mode==='recruitment'?'recruitment':'records',action,{mode,...payload});if(request!==epoch)return;if(!r?.saved)throw Error('Save not confirmed.');
     correcting=null;selected.clear();awardPerson='';
     if(mode==='recruitment'){await refresh();}else{await reload();if($('records-message'))$('records-message').textContent='Saved successfully.';}
   }catch(e){if(request===epoch){displayError(e);for(const b of content.querySelectorAll('button'))b.disabled=false;}}finally{if(request===epoch)busy=false;}
 }
 document.addEventListener('input',e=>{if(!mode||!data)return;if(e.target.id==='rec-person-search'&&correcting){memberTerm=e.target.value;updateFilter();}if(e.target.id==='rec-history-search'){historyTerm=e.target.value;$('rec-history').innerHTML=historyRows();}});
 document.addEventListener('change',e=>{if(!mode||!data)return;
   if(e.target.id==='rec-group'){group=e.target.value;subgroup='';$('rec-subgroup').innerHTML=opts(subgroupItems());updateFilter();}
   if(e.target.id==='rec-subgroup'){subgroup=e.target.value;updateFilter();}
 });
 document.addEventListener('click',e=>{if(!mode||!data||busy)return;const b=e.target.closest('[data-rec-action]');if(!b)return;
   const a=b.dataset.recAction,id=b.dataset.id;
   if(a==='remove-person'){selected.delete(id);updateTags();memberPicker?.refresh();return;}
   if(a==='select-commando'){const number=$('rec-commando')?.value.trim();if(!/^[0-9]{2,3}$/.test(number)){displayError(Error('Enter a 2- or 3-digit Commando number.'));return;}const matches=personnel().filter(p=>p.commando_number===number);if(matches.length!==1){displayError(Error(matches.length?'Commando number is not unique.':'No eligible personnel found with that Commando number.'));return;}selected.add(matches[0].id);updateTags();memberPicker?.refresh();if($('records-message'))$('records-message').textContent=matches[0].name+' selected.';return;}
   if(a==='return-dossier'){openReturnDossier(id,b);return;}
   if(a==='reload'){reload().catch(displayError);return;}
   if(a==='correct'){correcting=id;render();content.scrollIntoView({block:'start'});return;}
   if(a==='cancel-correct'){correcting=null;render();return;}
   if(a==='award-person'){awardPerson=id;render();content.scrollIntoView({block:'start'});return;}
   if(a==='cancel-award'){awardPerson='';render();return;}
   if(a==='accept'||a==='deny'){const app=data.applications.find(x=>x.id===id);if(!app||(app.kind==='Returning'&&(getSnapshot()?.access?.administrator!==true||app.can_decide===false))){displayError(Error('Administrator approval required.'));return;}if(a==='accept'&&!$('confirm-'+id)?.checked){displayError(Error(app?.kind==='Returning'?'Verify the member and request reference first.':'Confirm recruiter walkthrough and eligibility first.'));return;}
     if(window.confirm((a==='accept'?'Accept':'Decline')+' this application?'))write(a,{id,walkthrough:app?.kind==='New'&&!!$('confirm-'+id)?.checked,identity_verified:app?.kind==='Returning'&&!!$('confirm-'+id)?.checked,new_name:app?.kind==='Returning'?$('return-name-'+id)?.value.trim()||'':undefined,new_number:app?.kind==='Returning'?$('return-number-'+id)?.value.trim()||'':undefined});}
 });
 document.addEventListener('submit',e=>{if(!mode||!data)return;
   if(e.target.id==='record-form'){e.preventDefault();if(!correcting&&!selected.size){displayError(Error('Select at least one person.'));return;}
     const old=correcting?data.history.find(x=>x.id===correcting):null;
     write(correcting?'correct':'record',{catalog_id:old?.catalog_id||$('rec-catalog').value,result_id:correcting,personnel_ids:[...selected],result:$('rec-result').value,date:$('rec-date').value,notes:$('rec-notes').value});}
   if(e.target.id==='award-form'){e.preventDefault();write('awards_save',{id:awardPerson,awards:[...e.target.querySelectorAll('input[name="award"]:checked')].map(x=>x.value),previous_awards:data.earned.filter(q=>q.personnel_id===awardPerson&&data.catalog.some(c=>c.id===q.id&&!c.service_months)).map(q=>q.id),notes:$('rec-notes').value});}
   if(e.target.id==='recruit-config'){e.preventDefault();if(getSnapshot()?.access?.administrator!==true)return;write('config',{knowledge_base:$('recruit-kb').value});}
 });
 return {open,close};
};




'use strict';

// Attendance pages, member reports, automatic RSVP status and command register.
window.SOBAttendance=({getSnapshot,content,esc,elementName,rpc,onChange=()=>{}})=>{
 const $=id=>document.getElementById(id);
 const snap=()=>getSnapshot();
 let page=null,epoch=0,operation=null,selectedDate='',detail=null,index=null,busy=false,search='',strikeFilter='Strikes only',strikeRows=[],reportPerson='',reportGroup='',personSearch='',extraSearch='',extraPerson='';
 const opts=(a,value='')=>a.map(x=>'<option value="'+esc(x.id)+'"'+(x.id===value?' selected':'')+'>'+esc(x.name)+'</option>').join('');
 const select=(id,a,value='')=>'<select id="'+id+'">'+opts(a,value)+'</select>';
 const label=(t,h)=>'<label>'+esc(t)+h+'</label>';
 const step=(n,t,h)=>'<section class="panel attendance-step"><div class="attendance-step-header"><span class="attendance-step-number">'+n+'</span><h2>'+esc(t)+'</h2></div>'+h+'</section>';
 const panel=(t,h)=>'<section class="panel"><div class="panelheader"><h2>'+esc(t)+'</h2></div>'+h+'</section>';
 const stateOptions=['Present','Late','Partial','Absent','Excused','LOA'].map(x=>({id:x,name:x}));
 const localDate=()=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day;};
 const dateLabel=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{weekday:'long',month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
 const getElement=id=>snap()?.elements.find(e=>e.id===id);
 const groupOf=id=>{const visited=new Set();for(let e=getElement(id);e&&!visited.has(e.id);e=getElement(e.parent_id)){if(getElement(e.parent_id)?.kind==='brigade')return e.id;visited.add(e.id);}return '';};
 const attendanceScope=()=>snap()?.access?.attendance_scope_elements??snap()?.access?.scope_elements??[];
 const slot=p=>snap().billet_slots.find(s=>s.id===p.billet_slot_id);
 const labelElement=id=>id?elementName(id):'—';
 function close(){epoch++;page=null;detail=null;index=null;busy=false;}
 const message=t=>{if($('attendance-message'))$('attendance-message').textContent=t;};
 const pageHead=t=>'<div class="pagehead"><h1>'+esc(t)+'</h1><button class="btn" data-att-action="refresh">Refresh</button></div><p class="live-error" id="attendance-message" role="status"></p>';
 async function open(next,selectedOperation=null){
   if(page!==next)search='';close();page=next;const request=++epoch;content.innerHTML=panel(next==='strikes'?'Brigade strike register':'Attendance','Loading…');
   try{
     if(next==='strikes'){const data=await rpc('strikes');if(request!==epoch)return;strikeRows=data.register;renderStrikes();}
     else{
       index=await rpc('operations');if(request!==epoch)return;
       const chosen=index.operations.find(o=>o.id===selectedOperation)||index.operations.find(o=>o.date===selectedDate)||(!selectedDate&&(index.operations.find(o=>o.date<=localDate()&&!o.cancelled)||index.operations[0]));
       operation=chosen?.id||null;selectedDate=chosen?.date||selectedDate||localDate();
       if(operation){const loaded=await rpc('detail',{operation_id:operation});if(request!==epoch)return;detail=loaded;}
       if(request!==epoch)return;render();
     }
   }catch(e){if(request===epoch)content.innerHTML=panel('Attendance','<p class="live-error">'+esc(e.message||'Request failed')+'</p>');}
 }
 const companies=()=>snap().elements.filter(e=>e.kind==='company'&&e.operation_weekday!=null&&[0,5,6].includes(Number(e.operation_weekday))).sort((a,b)=>a.name.localeCompare(b.name));
 function companyForDate(date){
   const weekday=new Date(date+'T12:00:00Z').getUTCDay();
   return companies().find(e=>Number(e.operation_weekday)===weekday);
 }
 // Selecting a company switches to its day in the same Friday–Sunday weekend.
 function companyDate(date,company){
   const d=new Date((date||localDate())+'T12:00:00Z'),weekday=d.getUTCDay();
   const fridayOffset=weekday===0?-2:5-weekday;
   const companyDay=Number(company.operation_weekday);
   d.setUTCDate(d.getUTCDate()+fridayOffset+(companyDay===0?2:companyDay-5));
   return d.toISOString().slice(0,10);
 }
 function operationControls(){
   const op=index.operations.find(o=>o.id===operation),company=companyForDate(selectedDate);
   const selectedCompany=(op?.company?companies().find(c=>c.name===op.company):company)?.id||'';
   const canCreate=!!company&&(index.command||attendanceScope().includes(company.id));
   const status=op?'<span class="attendance-status ready">Roster created</span>': '<span class="attendance-status">No roster created</span>';
   return step(1,'Select date and create roster','<form id="att-create" class="attendance-date-form">'+
     label('Company',select('att-company',[...(!selectedCompany?[{id:'',name:'Select company'}]:[]),...companies()],selectedCompany))+
     label('Operation date','<input id="att-date" type="date" required value="'+esc(selectedDate)+'">')+
     (!op&&canCreate?'<button class="btn primary" type="submit">Create roster</button>':'')+'</form>'+
     '<div class="attendance-date-status">'+status+'<strong>'+esc(dateLabel(selectedDate))+'</strong><span>'+esc(op?(op.company||'Historical roster · company not recorded'):(company?.name||'No scheduled company'))+'</span></div>'+
     (!op?'<p class="small muted">'+(canCreate?'Automatically include eligible personnel billeted to this company and brigade HQ. Add walk-ins after creating the roster.':company?'Company or brigade leadership can create the roster for this day.':'Choose a scheduled operation day (Friday, Saturday or Sunday).')+'</p>':'')+
     (op&&detail?.command?(detail.can_delete?'<div class="attendance-correction"><button type="button" class="btn danger" data-att-action="delete">Delete operation</button><p class="small muted">For accidentally created rosters only. No recorded results will be removed.</p></div>':detail.delete_blocked?'<p class="small muted">Deletion unavailable: '+esc(detail.delete_blocked)+'. Cancel the operation instead.</p>':''):''));

 }
 function elementOptions(limit=false,initial=''){
   const access=snap().access;
   const list=detail.day_elements.filter(id=>!limit||detail.command||access.administrator||access.brigade||attendanceScope().includes(id));
   return [{id:'',name:'Select actual element'},...list.map(id=>({id,name:labelElement(id)}))];
 }
 function personOptions(){
   const t=personSearch.toLowerCase().trim();
   return [{id:'',name:'Select personnel'},{id:'guest',name:'Non-member guest'},...snap().personnel.filter(p=>!['Discharged','Retired'].includes(p.status)&&(!reportGroup||(reportGroup==='unbilleted'?!slot(p):groupOf(slot(p)?.element_id)===reportGroup))&&[p.name,p.personnel_number].join(' ').toLowerCase().includes(t)).map(p=>({id:p.id,name:p.personnel_number+' · '+p.name}))];
 }
 function reportForm(){
   return step(3,'Submit attendance','<p class="muted small">Any member can submit attendance for any operation element, including members visiting from another company and non-member guests. Leadership reviews the report before it changes official attendance.</p>'+
    '<form id="att-report"><div class="record-filters">'+label('Personnel company / HQ',select('att-report-group',[{id:'',name:'All groups'},{id:'unbilleted',name:'Unbilleted / reserves'},...snap().elements.filter(e=>getElement(e.parent_id)?.kind==='brigade')],reportGroup))+
    label('Search name or number','<input id="att-person-search" type="search" value="'+esc(personSearch)+'">')+
    label('Personnel',select('att-person',personOptions(),reportPerson))+
    label('Guest name (only for non-member guest)','<input id="att-guest" maxlength="80" placeholder="Guest name">')+
    label('Actual operation element',select('att-element',elementOptions()))+
    label('Attendance',select('att-status',stateOptions,'Present'))+'</div><button class="btn primary" type="submit">Submit report</button></form>');
 }
 function extraOptions(){
   const t=extraSearch.trim().toLowerCase(),existing=new Set(detail.rows.map(r=>r.personnel_id));
   return [{id:'',name:'Select extra personnel'},...snap().personnel.filter(p=>!existing.has(p.id)&&!['Discharged','Retired'].includes(p.status)&&(!p.joined_on||p.joined_on<=detail.date)&&[p.name,p.personnel_number,p.commando_number].join(' ').toLowerCase().includes(t)).sort((a,b)=>a.name.localeCompare(b.name)).map(p=>({id:p.id,name:p.personnel_number+' · '+p.name}))];
 }
 function canAddExtras(){return !!(index.leader&&detail&&index.operations.find(o=>o.id===operation)?.company&&!detail.cancelled&&detail.date<=localDate()&&elementOptions(true).length>1);}
 function hasUnsavedRosterEdits(){
   const editable=new Map(detail.rows.map(r=>[r.personnel_id,r]));
   return Array.from(content.querySelectorAll('select[id^="att-status-"],select[id^="att-element-"]')).some(node=>{
     const status=node.id.startsWith('att-status-'),id=node.id.slice(status?11:12),r=editable.get(id);
     return r&&node.value!==(status?(r.attendance==='Pending'?'':r.attendance):(r.actual_element||''));
   });
 }
 function extrasForm(){
   if(!canAddExtras())return '';
   return '<details class="attendance-correction"><summary>Add extra personnel / walk-ins</summary><form id="att-extra"><p class="small muted">Add a member who is not already on the roster, including reserves and visitors from other companies. This immediately saves the extra member’s verified attendance; save any roster edits first.</p><div class="record-filters">'+
    label('Search name or number','<input id="att-extra-search" type="search" value="'+esc(extraSearch)+'">')+
    label('Personnel',select('att-extra-person',extraOptions(),extraPerson))+
    label('Actual operation element',select('att-extra-element',elementOptions(true)))+
    label('Attendance',select('att-extra-status',stateOptions.filter(x=>['Present','Late','Partial'].includes(x.id)),'Present'))+
    '</div><button type="submit" class="btn primary">Add to roster</button></form></details>';
 }
 function rows(){
   const t=search.toLowerCase().trim(),data=detail.rows.filter(r=>[r.name,r.number,r.original_label,labelElement(r.actual_element),r.attendance,r.signup].join(' ').toLowerCase().includes(t));
   const rowGroup=r=>detail.day_elements.includes(r.actual_element)?r.actual_element:detail.day_elements.includes(r.original_element)?r.original_element:'';
   const groups=[...new Set(data.map(rowGroup))];
   return '<div class="actions"><button class="btn primary" data-att-action="bulk-save">Save all attendance changes</button><span class="muted small">Edit the roster below, then save all changes together.</span></div>'+groups.map(group=>'<section><h3>'+esc(group?labelElement(group):'Imported guests · unassigned')+'</h3><table class="record-table"><thead><tr><th>Personnel</th><th>Roster</th><th>RSVP</th><th>Attendance</th><th>Actual element</th><th></th></tr></thead><tbody>'+
     data.filter(r=>rowGroup(r)===group).map(r=>'<tr><td>'+esc(r.number+' · '+r.name)+'</td><td>'+esc(r.scheduled?'Scheduled · '+(r.billet||''):'Guest / walk-in')+'</td><td>'+esc(r.signup)+'</td><td><span class="'+(r.attendance==='Pending'?'att-pending':'')+'">'+(r.attendance==='Pending'?'⚠ ':'')+esc(r.attendance)+'</span>'+
     (r.can_edit&&!detail.cancelled&&detail.date<=localDate()?select('att-status-'+r.personnel_id,[{id:'',name:'Select result'},...stateOptions],r.attendance==='Pending'?'':r.attendance):'')+'</td>'+
     '<td>'+ (r.can_edit&&!detail.cancelled&&detail.date<=localDate()?select('att-element-'+r.personnel_id,elementOptions(true),r.actual_element||''):esc(labelElement(r.actual_element)))+'</td>'+
     '<td></td></tr>').join('')+'</tbody></table></section>').join('')||'<p class="muted">No records in your scope.</p>';
 }
 function reports(){
   return panel('Attendance reports',detail.reports.map(r=>'<div class="record-person"><strong>'+esc(r.name)+'</strong><p>'+esc(labelElement(r.actual_element))+' · '+esc(r.attendance)+' · '+esc(r.state)+'</p>'+
    (r.can_review&&r.state==='Pending'&&!detail.cancelled?'<div class="actions"><button class="btn primary" data-att-action="accept-report" data-id="'+esc(r.id)+'">Approve</button><button class="btn" data-att-action="deny-report" data-id="'+esc(r.id)+'">Decline</button></div>':'')+'</div>').join('')||'<p class="muted">No reports.</p>');
 }
 function syncControls(){
   const op=index.operations.find(o=>o.id===operation);
   const attached=!!op?.event_id, imported=op?.sync==='Imported'||op?.sync==='Finalized';
   const status=op?.sync==='Finalized'?'Finalized':imported?'RSVPs imported':attached?'Awaiting automatic import':detail.can_attach?'Awaiting event discovery':'Awaiting RSVP import';
   return step(2,'Raid-Helper sign-ups','<div class="attendance-sync-status"><span class="attendance-status '+(imported?'ready':'')+'">'+esc(status)+'</span><p class="muted">The scheduled job can discover configured operation templates and imports RSVPs from attached events automatically about every 15 minutes. Sign-ups do not count as verified attendance.</p></div>'+
     (detail.unmatched_count!=null?'<p class="small muted">Unlinked Discord responses: '+esc(detail.unmatched_count)+'. These remain in the RSVP ledger until a dossier is linked.</p>':'')+
     (detail.can_attach&&!detail.cancelled&&!imported? (attached?'<details><summary>Change attached event</summary>':'')+'<form id="att-attach" class="record-filters">'+label('Raid-Helper event ID or message link','<input id="att-event" value="'+esc(op?.event_id||'')+'" required placeholder="Event ID / link">')+'<div><button class="btn primary" type="submit">'+(attached?'Update event':'Attach event')+'</button></div></form>'+(attached?'</details>':'<p class="small muted">If automatic discovery has not found this operation, attach its event as a fallback. No manual RSVP import is necessary.</p>'):'')+
     (detail.administrator&&!detail.cancelled?'<details class="attendance-correction"><summary>Advanced: manual RSVP correction</summary><form id="att-manual"><p class="small muted">JSON array of Discord IDs and explicit sign-up responses. Only finalize a complete export after the operation date.</p><textarea id="att-json" rows="5" required placeholder="JSON array of RSVP entries"></textarea><label class="record-check"><input id="att-final" type="checkbox">Complete final snapshot</label><button class="btn primary" type="submit">Import RSVPs</button></form></details>':'')+
     (detail.command?'<div class="attendance-correction"><button class="btn" data-att-action="cancel">'+(detail.cancelled?'Reopen operation':'Mark cancelled')+'</button></div>':''));
 }
 function render(){
   content.innerHTML=pageHead(index.leader?'Attendance':'Submit attendance')+operationControls()+
     (detail?syncControls()+(detail.cancelled?step(3,'Submit attendance','<p class="att-pending">Operation cancelled.</p>'):detail.date<=localDate()?reportForm():step(3,'Submit attendance','<p class="muted">Attendance submission opens on the operation date.</p>'))+
      step(4,'Review operation roster',extrasForm()+label('Search roster','<input id="att-search" type="search" value="'+esc(search)+'" placeholder="Search name, RSVP or attendance">')+'<div id="att-rows">'+rows()+'</div>')+reports():'');
 }
 function strikeTable(){
   const q=search.toLowerCase().trim();
   return '<table class="record-table"><thead><tr><th>Personnel</th><th>Current month RSVPs</th><th>Strikes</th><th>Latest month</th><th>Action</th></tr></thead><tbody>'+
     (strikeRows.filter(p=>(strikeFilter==='All personnel'||p.strikes>0)&&[p.name,p.number].join(' ').toLowerCase().includes(q)).map(p=>'<tr><td><details><summary>'+esc(p.number+' · '+p.name)+'</summary>'+p.history.map(h=>'<p class="small">'+esc(h.month.slice(0,7)+' · '+h.responses+' responses · '+h.result+' · '+h.strikes+' strikes')+'</p>').join('')+'</details></td><td>'+esc(p.responses)+' / 3</td><td>'+esc(p.strikes)+'</td><td>'+esc(p.last_result||'No closed data')+'</td><td>'+esc(p.status==='Reserve'?'Reserve · exempt':p.strikes>=3?'Removal review':p.strikes===2?'Formal warning':p.strikes===1?'Check-in':'—')+'</td></tr>').join('')||'<tr><td colspan="5">No matching personnel.</td></tr>')+'</tbody></table>';
 }
 function renderStrikes(){
   content.innerHTML=pageHead('Brigade strike register')+panel('Monthly sign-up compliance','<p>Three responses per completed month are required. Signed up, tentative, and declined all count. Actual attendance is separate. Missing data, approved reserves and partial service months cannot create a strike; a compliant month resets strikes. Three strikes require command review, not automatic discharge.</p>'+
     '<div class="record-filters">'+label('Search personnel','<input id="att-search" type="search" value="'+esc(search)+'">')+label('View',select('att-strike-filter',['Strikes only','All personnel'].map(x=>({id:x,name:x})),strikeFilter))+'</div><div id="att-strikes">'+strikeTable()+'</div>')+
     panel('Confirm exceptional month','<form id="att-coverage"><div class="record-filters">'+label('Completed month','<input type="month" id="att-month" required>')+'<label class="record-check"><input id="att-confirm" type="checkbox" required>All actual operation dates and cancellations are recorded, with final RSVP exports.</label></div><button class="btn primary" type="submit">Confirm coverage and recalculate</button></form>');
 }
 async function write(action,payload={}){
   if(busy||!page)return;busy=true;const request=epoch;message('Saving…');
   for(const b of content.querySelectorAll('button'))b.disabled=true;
   try{const result=await rpc(action,{operation_id:operation,...payload});if(request!==epoch)return;
     if(result?.saved!==true)throw Error('Save not confirmed');
     if(action==='delete'&&result.deleted===true){
       operation=null;detail=null;selectedDate=result.date||selectedDate;
       index=await rpc('operations');if(request!==epoch)return;render();message('Operation deleted. Select the correct date to create a new roster.');onChange();return;
     }
     if(result.id)operation=result.id;
     if(page==='strikes'){strikeRows=result.register;renderStrikes();}
     else{index=await rpc('operations');if(request!==epoch)return;detail=await rpc('detail',{operation_id:operation});if(request!==epoch)return;selectedDate=detail.date;render();}
     message('Saved successfully.');onChange();
   }catch(e){if(request===epoch)message(e.message||'Request failed.');}
   finally{if(request===epoch){busy=false;for(const b of content.querySelectorAll('button'))b.disabled=false;}}
 }
 document.addEventListener('input',e=>{
   if(!page)return;
   if(e.target.id==='att-search'){search=e.target.value;if(page==='strikes')$('att-strikes').innerHTML=strikeTable();else $('att-rows').innerHTML=rows();}
   if(e.target.id==='att-person-search'){personSearch=e.target.value;$('att-person').innerHTML=opts(personOptions(),reportPerson);}
   if(e.target.id==='att-extra-search'&&detail){extraSearch=e.target.value;extraPerson='';$('att-extra-person').innerHTML=opts(extraOptions());}
 });
 document.addEventListener('change',async e=>{
   if(!page||busy)return;
   if(e.target.id==='att-strike-filter'){strikeFilter=e.target.value;$('att-strikes').innerHTML=strikeTable();}
   if(e.target.id==='att-report-group'){reportGroup=e.target.value;reportPerson='';$('att-person').innerHTML=opts(personOptions());}
   if(e.target.id==='att-person')reportPerson=e.target.value;
   if(e.target.id==='att-extra-person')extraPerson=e.target.value;
   if(e.target.id==='att-date'||e.target.id==='att-company'){
     if(!e.target.value)return;
     const chosen=e.target.id==='att-company'?companies().find(c=>c.id===e.target.value):null;
     if(e.target.id==='att-company'&&!chosen)return;
     selectedDate=chosen?companyDate(selectedDate,chosen):e.target.value;
     extraSearch='';extraPerson='';search='';
     operation=index.operations.find(o=>o.date===selectedDate)?.id||null;
     const request=++epoch;detail=null;render();
     try{if(operation){const loaded=await rpc('detail',{operation_id:operation});if(request===epoch){detail=loaded;render();}}}catch(err){if(request===epoch)message(err.message);}
   }
 });
 document.addEventListener('click',e=>{if(!page||busy)return;const b=e.target.closest('[data-att-action]');if(!b)return;const a=b.dataset.attAction;
   if(a==='refresh'){open(page);return;}
   if(a==='delete'){
     if(!detail?.command||!detail.can_delete||!operation)return;
     if(window.confirm('Permanently delete the unused operation for '+dateLabel(detail.date)+'? Its pending roster will be removed from the portal. Discord is unchanged. Automatic discovery will not recreate it.'))write('delete',{date:detail.date,confirmed:true});
     return;
   }
   if(a==='cancel'){if(window.confirm(detail.cancelled?'Reopen this operation?':'Mark this operation cancelled? RSVPs will not count for this date.'))write('cancel',{cancelled:!detail.cancelled});return;}
   if(a==='bulk-save'){const entries=detail.rows.filter(r=>r.can_edit&&!detail.cancelled&&detail.date<=localDate()).map(r=>({personnel_id:r.personnel_id,actual_element:$('att-element-'+r.personnel_id)?.value,attendance:$('att-status-'+r.personnel_id)?.value})).filter(r=>r.attendance&&r.actual_element);if(!entries.length){message('Choose an attendance status and actual element for at least one member.');return;}write('bulk',{rows:entries});}
   if(a==='accept-report'||a==='deny-report')write('review',{report_id:b.dataset.id,accept:a==='accept-report'});
 });
 document.addEventListener('submit',e=>{
   if(!page||busy)return;
   if(e.target.id==='att-create'){e.preventDefault();const date=$('att-date').value,company=companyForDate(date);if(operation||!company||!(index.command||attendanceScope().includes(company.id)))return;write('create',{date});}
   if(e.target.id==='att-attach'){e.preventDefault();const id=$('att-event').value.trim().match(/\d{17,20}$/)?.[0];if(!id){message('Enter an event ID or message link ending in the event ID.');return;}write('attach',{event_id:id});}
   if(e.target.id==='att-extra'){
     e.preventDefault();if(!canAddExtras())return;
     if(hasUnsavedRosterEdits()){message('Save your roster edits before adding a walk-in.');return;}
     const who=$('att-extra-person').value,actual=$('att-extra-element').value,att=$('att-extra-status').value;
     if(!who||!extraOptions().some(p=>p.id===who)||!actual||!elementOptions(true).some(x=>x.id===actual)||!['Present','Late','Partial'].includes(att)){message('Choose extra personnel, an actual element and an attended status.');return;}
     extraSearch='';extraPerson='';write('official',{personnel_id:who,guest_name:null,actual_element:actual,attendance:att});
   }
   if(e.target.id==='att-report'){e.preventDefault();const who=$('att-person').value;if(!who){message('Choose a member or non-member guest.');return;}write('report',{personnel_id:who==='guest'?null:who,guest_name:who==='guest'?$('att-guest').value:null,actual_element:$('att-element').value,attendance:$('att-status').value});}
   if(e.target.id==='att-manual'){e.preventDefault();try{const entries=JSON.parse($('att-json').value);if(!Array.isArray(entries))throw Error('Expected JSON array.');write('manual_import',{rows:entries,final:$('att-final').checked});}catch(err){message(err.message);}}
   if(e.target.id==='att-coverage'){e.preventDefault();write('confirm_month',{month:$('att-month').value+'-01',confirmed:$('att-confirm').checked});}
 });
 return {open,close};
};

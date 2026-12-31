'use strict';

// Attendance pages, member reports, private import setup and command register.
window.SOBAttendance=({getSnapshot,content,esc,elementName,rpc})=>{
 const $=id=>document.getElementById(id);
 const snap=()=>getSnapshot();
 let page=null,epoch=0,operation=null,detail=null,index=null,busy=false,search='',strikeFilter='Strikes only',strikeRows=[],reportPerson='',reportGroup='',personSearch='';
 const opts=(a,value='')=>a.map(x=>'<option value="'+esc(x.id)+'"'+(x.id===value?' selected':'')+'>'+esc(x.name)+'</option>').join('');
 const select=(id,a,value='')=>'<select id="'+id+'">'+opts(a,value)+'</select>';
 const label=(t,h)=>'<label>'+esc(t)+h+'</label>';
 const panel=(t,h)=>'<section class="panel"><div class="panelheader"><h2>'+esc(t)+'</h2></div>'+h+'</section>';
 const stateOptions=['Present','Late','Partial','Absent','Excused','LOA'].map(x=>({id:x,name:x}));
 const localDate=()=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day;};
 const dateLabel=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{weekday:'long',month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
 const getElement=id=>snap()?.elements.find(e=>e.id===id);
 const groupOf=id=>{const visited=new Set();for(let e=getElement(id);e&&!visited.has(e.id);e=getElement(e.parent_id)){if(getElement(e.parent_id)?.kind==='brigade')return e.id;visited.add(e.id);}return '';};
 const slot=p=>snap().billet_slots.find(s=>s.id===p.billet_slot_id);
 const labelElement=id=>id?elementName(id):'—';
 function close(){epoch++;page=null;detail=null;index=null;busy=false;}
 const message=t=>{if($('attendance-message'))$('attendance-message').textContent=t;};
 const pageHead=t=>'<div class="pagehead"><h1>'+esc(t)+'</h1><button class="btn" data-att-action="refresh">Refresh</button></div><p class="live-error" id="attendance-message" role="status"></p>';
 async function open(next,selectedOperation=null){
   if(page!==next)search='';close();page=next;const request=++epoch;content.innerHTML=panel(next==='strikes'?'Brigade strike register':'Attendance','Loading…');
   try{
     if(next==='strikes'){const data=await rpc('strikes');if(request!==epoch)return;strikeRows=data.register;renderStrikes();}
     else{index=await rpc('operations');if(request!==epoch)return;operation=index.operations.find(o=>o.id===selectedOperation)?.id||index.operations.find(o=>o.id===operation)?.id||index.operations.find(o=>o.date<=localDate()&&!o.cancelled)?.id||index.operations[0]?.id||null;if(operation)detail=await rpc('detail',{operation_id:operation});if(request!==epoch)return;render();}
   }catch(e){if(request===epoch)content.innerHTML=panel('Attendance','<p class="live-error">'+esc(e.message||'Request failed')+'</p>');}
 }
 function operationControls(){
   const ops=index.operations.map(o=>({id:o.id,name:dateLabel(o.date)+(o.cancelled?' · Cancelled':' · '+o.company)}));
   return panel('Operation',label('Day / date',select('att-operation',[{id:'',name:'Select operation'},...ops],operation||''))+
     (index.leader?'<form id="att-create" class="record-filters">'+label('Create operation by date','<input id="att-date" type="date" required value="'+localDate()+'">')+'<div><button class="btn primary" type="submit">Create roster</button></div></form><p class="small muted">Creating a roster snapshots current billets for the selected date.</p>':''));
 }
 function elementOptions(limit=false,initial=''){
   const access=snap().access;
   const list=detail.day_elements.filter(id=>!limit||access.administrator||access.brigade||access.scope_elements?.includes(id));
   return [{id:'',name:'Select actual element'},...list.map(id=>({id,name:labelElement(id)}))];
 }
 function personOptions(){
   const t=personSearch.toLowerCase().trim();
   return [{id:'',name:'Select personnel'},{id:'guest',name:'Non-member guest'},...snap().personnel.filter(p=>!['Discharged','Retired'].includes(p.status)&&(!reportGroup||(reportGroup==='unbilleted'?!slot(p):groupOf(slot(p)?.element_id)===reportGroup))&&[p.name,p.personnel_number].join(' ').toLowerCase().includes(t)).map(p=>({id:p.id,name:p.personnel_number+' · '+p.name}))];
 }
 function reportForm(){
   return panel('Submit attendance','<p class="muted small">Any member can submit attendance for any operation element, including members visiting from another company and non-member guests. Leadership reviews the report before it changes official attendance.</p>'+
    '<form id="att-report"><div class="record-filters">'+label('Personnel company / HQ',select('att-report-group',[{id:'',name:'All groups'},{id:'unbilleted',name:'Unbilleted / reserves'},...snap().elements.filter(e=>getElement(e.parent_id)?.kind==='brigade')],reportGroup))+
    label('Search name or number','<input id="att-person-search" type="search" value="'+esc(personSearch)+'">')+
    label('Personnel',select('att-person',personOptions(),reportPerson))+
    label('Guest name (only for non-member guest)','<input id="att-guest" maxlength="80" placeholder="Guest name">')+
    label('Actual operation element',select('att-element',elementOptions()))+
    label('Attendance',select('att-status',stateOptions,'Present'))+'</div><button class="btn primary" type="submit">Submit report</button></form>');
 }
 function rows(){
   const t=search.toLowerCase().trim(),data=detail.rows.filter(r=>[r.name,r.number,r.original_label,labelElement(r.actual_element),r.attendance,r.signup].join(' ').toLowerCase().includes(t));
   const rowGroup=r=>detail.day_elements.includes(r.actual_element)?r.actual_element:detail.day_elements.includes(r.original_element)?r.original_element:'';
   const groups=[...new Set(data.map(rowGroup))];
   return groups.map(group=>'<section><h3>'+esc(group?labelElement(group):'Imported guests · unassigned')+'</h3><table class="record-table"><thead><tr><th>Personnel</th><th>Roster</th><th>RSVP</th><th>Attendance</th><th>Actual element</th><th></th></tr></thead><tbody>'+
     data.filter(r=>rowGroup(r)===group).map(r=>'<tr><td>'+esc(r.number+' · '+r.name)+'</td><td>'+esc(r.scheduled?'Scheduled · '+(r.billet||''):'Guest / walk-in')+'</td><td>'+esc(r.signup)+'</td><td><span class="'+(r.attendance==='Pending'?'att-pending':'')+'">'+(r.attendance==='Pending'?'⚠ ':'')+esc(r.attendance)+'</span>'+
     (r.can_edit&&!detail.cancelled&&detail.date<=localDate()?select('att-status-'+r.personnel_id,[{id:'',name:'Select result'},...stateOptions],r.attendance==='Pending'?'':r.attendance):'')+'</td>'+
     '<td>'+ (r.can_edit&&!detail.cancelled&&detail.date<=localDate()?select('att-element-'+r.personnel_id,elementOptions(true),r.actual_element||''):esc(labelElement(r.actual_element)))+'</td>'+
     '<td>'+(r.can_edit&&!detail.cancelled&&detail.date<=localDate()?'<button class="btn" data-att-action="official" data-id="'+esc(r.personnel_id)+'">Save</button>':'')+'</td></tr>').join('')+'</tbody></table></section>').join('')||'<p class="muted">No records in your scope.</p>';
 }
 function reports(){
   return panel('Attendance reports',detail.reports.map(r=>'<div class="record-person"><strong>'+esc(r.name)+'</strong><p>'+esc(labelElement(r.actual_element))+' · '+esc(r.attendance)+' · '+esc(r.state)+'</p>'+
    (r.can_review&&r.state==='Pending'&&!detail.cancelled?'<div class="actions"><button class="btn primary" data-att-action="accept-report" data-id="'+esc(r.id)+'">Approve</button><button class="btn" data-att-action="deny-report" data-id="'+esc(r.id)+'">Decline</button></div>':'')+'</div>').join('')||'<p class="muted">No reports.</p>');
 }
 function syncControls(){
   const op=index.operations.find(o=>o.id===operation);
   return panel('Raid-Helper synchronization','<p>Import status: <strong>'+esc(op?.sync||'Not imported')+'</strong></p>'+
     (detail.unmatched_count!=null?'<p class="small muted">Unlinked Discord responses: '+esc(detail.unmatched_count)+'. These remain in the RSVP ledger until a dossier is linked.</p>':'')+
     (detail.can_attach&&!detail.cancelled?'<form id="att-attach" class="record-filters">'+label('Raid-Helper event ID or message link','<input id="att-event" value="'+esc(op?.event_id||'')+'" required placeholder="Event ID / link">')+'<div><button class="btn primary" type="submit">Attach event</button></div></form><p class="muted small">After the server-side sync job is configured, attached events are polled automatically. No attendance result is inferred from a signup.</p>':'')+
     (detail.administrator&&!detail.cancelled?'<details><summary>Manual RSVP import / correction</summary><form id="att-manual"><p class="small muted">JSON array of Discord IDs and explicit sign-up responses. Only finalize a complete export after the operation date.</p><textarea id="att-json" rows="5" required placeholder=\'[{"discord_id":"…","signup":"Signed up"}]\'></textarea><label class="record-check"><input id="att-final" type="checkbox">Complete final snapshot</label><button class="btn primary" type="submit">Import RSVPs</button></form></details>':'')+
     (detail.command?'<button class="btn" data-att-action="cancel">'+(detail.cancelled?'Reopen operation':'Mark cancelled')+'</button>':''));
 }
 function render(){
   content.innerHTML=pageHead(index.leader?'Attendance':'Submit attendance')+operationControls()+
     (detail?syncControls()+(detail.cancelled?'<p class="att-pending">Operation cancelled.</p>':detail.date<=localDate()?reportForm():'<p class="muted">Attendance submission opens on the operation date.</p>')+
      panel('Operation roster',label('Search roster','<input id="att-search" type="search" value="'+esc(search)+'" placeholder="Search name, RSVP or attendance">')+'<div id="att-rows">'+rows()+'</div>')+reports():'<p class="muted">No operation selected. Company leadership can create the roster.</p>')+
     (snap().access.administrator?panel('Sync setup','<p class="muted">Generate a revocable integration secret and store it in GitHub Actions. Never place it in the repository or frontend files.</p><button class="btn" data-att-action="rotate">Generate / rotate sync secret</button><div id="att-secret"></div>'):'');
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
     if(action==='rotate_sync'){
       $('att-secret').innerHTML='<label>Copy this secret into GitHub Actions now. It is shown once.<input readonly value="'+esc(result.secret)+'"></label>';
       message('New sync secret generated; old secret revoked.');return;
     }
     if(result?.saved!==true)throw Error('Save not confirmed');
     if(result.id)operation=result.id;
     if(page==='strikes'){strikeRows=result.register;renderStrikes();}
     else{index=await rpc('operations');if(request!==epoch)return;detail=await rpc('detail',{operation_id:operation});if(request!==epoch)return;render();}
     message('Saved successfully.');
   }catch(e){if(request===epoch)message(e.message||'Request failed.');}
   finally{if(request===epoch){busy=false;for(const b of content.querySelectorAll('button'))b.disabled=false;}}
 }
 document.addEventListener('input',e=>{
   if(!page)return;
   if(e.target.id==='att-search'){search=e.target.value;if(page==='strikes')$('att-strikes').innerHTML=strikeTable();else $('att-rows').innerHTML=rows();}
   if(e.target.id==='att-person-search'){personSearch=e.target.value;$('att-person').innerHTML=opts(personOptions(),reportPerson);}
 });
 document.addEventListener('change',async e=>{
   if(!page||busy)return;
   if(e.target.id==='att-strike-filter'){strikeFilter=e.target.value;$('att-strikes').innerHTML=strikeTable();}
   if(e.target.id==='att-report-group'){reportGroup=e.target.value;reportPerson='';$('att-person').innerHTML=opts(personOptions());}
   if(e.target.id==='att-person')reportPerson=e.target.value;
   if(e.target.id==='att-operation'){operation=e.target.value||null;const request=++epoch;detail=null;
     try{if(operation)detail=await rpc('detail',{operation_id:operation});if(request===epoch)render();}catch(err){if(request===epoch)message(err.message);}}
 });
 document.addEventListener('click',e=>{if(!page||busy)return;const b=e.target.closest('[data-att-action]');if(!b)return;const a=b.dataset.attAction;
   if(a==='refresh'){open(page);return;}
   if(a==='rotate'){if(window.confirm('Generate a new sync secret? Any previous secret stops working.'))write('rotate_sync');return;}
   if(a==='cancel'){if(window.confirm(detail.cancelled?'Reopen this operation?':'Mark this operation cancelled? RSVPs will not count for this date.'))write('cancel',{cancelled:!detail.cancelled});return;}
   if(a==='official'){const id=b.dataset.id;write('official',{personnel_id:id,actual_element:$('att-element-'+id).value,attendance:$('att-status-'+id).value});}
   if(a==='accept-report'||a==='deny-report')write('review',{report_id:b.dataset.id,accept:a==='accept-report'});
 });
 document.addEventListener('submit',e=>{
   if(!page||busy)return;
   if(e.target.id==='att-create'){e.preventDefault();write('create',{date:$('att-date').value});}
   if(e.target.id==='att-attach'){e.preventDefault();const id=$('att-event').value.trim().match(/\d{17,20}$/)?.[0];if(!id){message('Enter an event ID or message link ending in the event ID.');return;}write('attach',{event_id:id});}
   if(e.target.id==='att-report'){e.preventDefault();const who=$('att-person').value;if(!who){message('Choose a member or non-member guest.');return;}write('report',{personnel_id:who==='guest'?null:who,guest_name:who==='guest'?$('att-guest').value:null,actual_element:$('att-element').value,attendance:$('att-status').value});}
   if(e.target.id==='att-manual'){e.preventDefault();try{const entries=JSON.parse($('att-json').value);if(!Array.isArray(entries))throw Error('Expected JSON array.');write('manual_import',{rows:entries,final:$('att-final').checked});}catch(err){message(err.message);}}
   if(e.target.id==='att-coverage'){e.preventDefault();write('confirm_month',{month:$('att-month').value+'-01',confirmed:$('att-confirm').checked});}
 });
 return {open,close};
};

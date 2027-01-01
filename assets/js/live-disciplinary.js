'use strict';
window.SOBDisciplinary=({getSnapshot,content,esc,rpc,storage})=>{
 const $=id=>document.getElementById(id);
 const sections=[['general-rules','General Rules'],['gamemaster-rules','Gamemaster Rules'],['teamspeakdiscord-rules','Teamspeak / Discord Rules'],['guest-rules','Guest Rules'],['leadership-rules','Leadership Rules'],['sob-strike-system','SOB Strike System'],['reserves','Reserves'],['skirmish-rules','Skirmish Rules']];
 const constitution='https://rowdy-rodent-industries.github.io/sob-docs/community/sob-constitution/';
 const source='https://github.com/Rowdy-Rodent-Industries/sob-docs/blob/main/community/sob-constitution.md';
 const number=n=>'DA-'+String(n).padStart(6,'0');
 const panel=(t,b)=>'<section class="panel"><div class="panelheader"><h2>'+esc(t)+'</h2></div>'+b+'</section>';
 const link=(url,label)=>{try{const u=new URL(url);if(u.protocol==='https:')return '<a href="'+esc(u.href)+'" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">'+esc(label)+'</a>';}catch{}return '';};
 const sectionName=id=>sections.find(s=>s[0]===id)?.[1]||id;
 const ruleLink=id=>link(constitution+'#'+id,sectionName(id));
 let leadership=false,active=false,epoch=0,session=0,cases=[],term='',busy=false,requestId=null,selectedMemberId=null;
 const mime=new Set(['image/png','image/jpeg','image/webp','image/gif']);
 const visible=id=>leadership||getSnapshot()?.access?.self===id;
 const uuid=()=>crypto.randomUUID();
 function message(s){const m=$('da-message');if(m)m.textContent=s;}
 function clear(){session++;leadership=false;close();}
 function close(){epoch++;active=false;busy=false;cases=[];term='';requestId=null;selectedMemberId=null;}
 async function access(){
   const token=session;leadership=false;
   try{const r=await rpc('access',{});if(token===session)leadership=r.leadership===true;}catch{}
   return leadership;
 }
 const hasLeadership=()=>leadership;
 function caseMarkup(c,register=false){
   const files=(c.files||[]).map(f=>'<button type="button" class="btn" data-da-download="'+esc(f.path)+'">Download '+esc(f.name)+'</button>').join(' ');
   const links=(c.evidence_links||[]).map(u=>'<li>'+link(u,u)+'</li>').join('');
   return '<article class="da-case"><div class="row between"><strong>'+esc(number(c.da_number))+(register?' · '+esc(c.name)+' · '+esc(c.personnel_number):'')+'</strong><span class="da-level da-level-'+esc(c.level)+'">Level '+esc(c.level)+'</span></div>'+
      '<p class="small muted">'+esc(String(c.recorded_at||'').slice(0,10))+'</p>'+
      '<p><strong>Rule:</strong> '+ruleLink(c.rule_section)+' · '+esc(c.rule_reference)+'</p>'+
      '<h4>Description</h4><p class="da-text">'+esc(c.description)+'</p><h4>Result</h4><p class="da-text">'+esc(c.outcome)+'</p>'+
      '<h4>Evidence</h4>'+(links?'<ul class="da-links">'+links+'</ul>':'')+(files||(!links?'<p class="small muted">No attachments or links.</p>':''))+
      (register?'<div class="da-attach"><label>Add evidence images<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple id="da-files-'+esc(c.id)+'"></label><button type="button" class="btn" data-da-attach="'+esc(c.id)+'">Upload evidence</button></div>':'')+'</article>';
 }
 async function dossier(id){
   if(!visible(id))return '';
   const token=session;
   try{const r=await rpc('dossier',{id});if(token!==session||!getSnapshot()||!visible(id))return '';return panel('Disciplinary actions · private',(r.cases||[]).map(c=>caseMarkup(c)).join('')||'<p class="muted small">No disciplinary actions recorded.</p>');}
   catch{return '';}
 }
 // The member picker searches the already-authorized personnel snapshot.
 const memberLabel=p=>[p.name,p.personnel_number,p.commando_number?'Commando #'+p.commando_number:'', ['Discharged','Retired'].includes(p.status)?'Archived':''].filter(Boolean).join(' · ');
 function memberMatches(value){
   const q=value.trim().toLowerCase();
   if(!q)return [];
   return (getSnapshot()?.personnel||[]).filter(p=>
     [p.name,p.personnel_number,p.commando_number].some(v=>String(v??'').toLowerCase().includes(q))
   ).sort((a,b)=>String(a.name).localeCompare(String(b.name))||String(a.personnel_number).localeCompare(String(b.personnel_number)));
 }
 function memberResults(value){
   if(!value.trim())return '<p class="small muted">Start typing to find a member.</p>';
   const matches=memberMatches(value);
   if(!matches.length)return '<p class="small muted">No matching personnel.</p>';
   return '<p class="small muted">'+matches.length+' matching member'+(matches.length===1?'':'s')+(matches.length>30?' · showing first 30; refine your search':'')+'</p>'+
     '<div class="da-member-matches">'+matches.slice(0,30).map(p=>'<button type="button" class="da-member-match" data-da-member="'+esc(p.id)+'">'+esc(memberLabel(p))+'</button>').join('')+'</div>';
 }
 function selectedMember(){
   return (getSnapshot()?.personnel||[]).find(p=>p.id===selectedMemberId);
 }
 function selectMember(id){
   const p=(getSnapshot()?.personnel||[]).find(x=>x.id===id);
   if(!p)return;
   selectedMemberId=p.id;
   $('da-person-search').value=p.name;
   $('da-member-results').innerHTML='<div class="da-member-selected"><span><strong>Selected:</strong> '+esc(memberLabel(p))+'</span><button type="button" class="btn" data-da-clear-member>Change</button></div>';
   $('da-person-search').focus();
 }
 function resetMember(){
   selectedMemberId=null;
   $('da-person-search').value='';
   $('da-member-results').innerHTML=memberResults('');
 }
 function caseList(){
   const q=term.trim().toLowerCase();
   return cases.filter(c=>[number(c.da_number),c.name,c.personnel_number,c.level,c.rule_reference,sectionName(c.rule_section)].join(' ').toLowerCase().includes(q)).map(c=>caseMarkup(c,true)).join('')||'<p class="muted">No matching disciplinary actions.</p>';
 }
 function form(){return '<form id="da-form"><p class="small muted">DA number assigned automatically when saved. Only leadership and the subject can view this case.</p><div class="personnel-fields">'+
  '<div class="da-member-picker"><label for="da-person-search">Find personnel<input id="da-person-search" type="search" autocomplete="off" placeholder="Name, Clone ID or Commando #" aria-describedby="da-member-results"></label><div id="da-member-results" aria-live="polite">'+memberResults('')+'</div></div>'+
  '<label>Level<select id="da-level" required><option value="1">Level 1</option><option value="2">Level 2</option><option value="3">Level 3</option></select></label>'+
  '<label>Constitution section<select id="da-section">'+sections.map(s=>'<option value="'+s[0]+'">'+esc(s[1])+'</option>').join('')+'</select></label>'+
  '<label>Rule number / reference<input id="da-rule" required maxlength="500" placeholder="e.g. General Rules 3"></label></div>'+
  '<p id="da-constitution">'+ruleLink(sections[0][0])+' · '+link(source,'Constitution source')+'</p>'+
  '<label>Description of what happened<textarea id="da-description" rows="5" required maxlength="10000"></textarea></label>'+
  '<label>Evidence links (optional, one HTTPS link per line)<textarea id="da-links" rows="3" placeholder="https://…" maxlength="20000"></textarea></label>'+
  '<label>Evidence images (optional, PNG/JPEG/WebP/GIF, max 10 MB each)<input id="da-images" type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple></label>'+
  '<label>Result of DA<textarea id="da-outcome" required rows="4" maxlength="10000"></textarea></label>'+
  '<div class="actions"><button type="submit" class="btn primary">Log DA</button></div></form>';}
 async function reload(token){
   const r=await rpc('register',{});if(!active||token!==epoch)return;cases=r.cases||[];
   if($('da-register-list'))$('da-register-list').innerHTML=caseList();
 }
 async function open(){
   close();if(!leadership)return;active=true;const token=epoch;
   content.innerHTML='<div class="pagehead"><h1>Disciplinary actions</h1></div><p class="live-error" id="da-message" role="status"></p>'+
    panel('Log disciplinary action',form())+panel('DA register','<label>Search cases<input id="da-register-search" type="search" placeholder="DA number, name, rule or level"></label><div id="da-register-list"><p>Loading…</p></div>');
   try{await reload(token);}catch(e){if(active&&token===epoch)message(e.message||'Unable to load register.');}
 }
 function validateFiles(files){if(files.length>10)throw Error('Upload at most 10 images at a time.');for(const f of files)if(!mime.has(f.type)||f.size>10485760||!f.size)throw Error('Use PNG, JPEG, WebP or GIF images no larger than 10 MB each.');}
 async function uploadFiles(id,files,token){
   let uploaded=0,failed=0;
   for(const f of files){
     if(token!==session||!leadership||!getSnapshot())break;
     const safe=f.name.replace(/[^A-Za-z0-9_.-]/g,'_').slice(0,150)||'image';
     try{await storage.upload(id+'/'+uuid()+'_'+safe,f);uploaded++;}catch{failed++;}
   }
   return {uploaded,failed};
 }
 document.addEventListener('input',e=>{
   if(!active)return;
   if(e.target.id==='da-person-search'&&!busy){selectedMemberId=null;$('da-member-results').innerHTML=memberResults(e.target.value);}
   if(e.target.id==='da-register-search'){term=e.target.value;$('da-register-list').innerHTML=caseList();}
 });
 document.addEventListener('keydown',e=>{
   if(active&&e.target.id==='da-person-search'&&e.key==='Enter'){
     e.preventDefault();
     $('da-member-results').querySelector('[data-da-member]')?.focus();
   }
 });
 document.addEventListener('change',e=>{if(active&&e.target.id==='da-section')$('da-constitution').innerHTML=ruleLink(e.target.value)+' · '+link(source,'Constitution source');});
 document.addEventListener('submit',async e=>{
   if(e.target.id!=='da-form'||!active||!leadership)return;e.preventDefault();if(busy)return;
   const token=epoch,sessionToken=session,files=Array.from($('da-images').files||[]);
   try{validateFiles(files);}catch(err){message(err.message);return;}
   const links=$('da-links').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
   if(links.length>10||links.some(x=>!link(x,'link')||x.length>2000||/\s/.test(x))){message('Enter up to 10 valid HTTPS evidence links.');return;}
   const member=selectedMember();if(!member){message('Choose a member from the search results.');$('da-person-search').focus();return;}
   busy=true;const submit=e.target.querySelector('button[type="submit"]');if(submit)submit.disabled=true;$('da-person-search').disabled=true;
   try{
    requestId=requestId||uuid();
    const r=await rpc('create',{id:requestId,personnel_id:member.id,level:Number($('da-level').value),rule_section:$('da-section').value,rule_reference:$('da-rule').value,description:$('da-description').value,outcome:$('da-outcome').value,evidence_links:links});
    if(!r?.saved)throw Error('Save not confirmed.');
    if(token!==epoch||sessionToken!==session)return;
    requestId=null;
    const result=await uploadFiles(r.id,files,sessionToken);
    if(token!==epoch||sessionToken!==session)return;
    e.target.reset();resetMember();$('da-constitution').innerHTML=ruleLink(sections[0][0])+' · '+link(source,'Constitution source');
    message(number(r.da_number)+' saved. '+(result.failed?result.failed+' image(s) failed to upload; use the case’s Upload evidence button to retry.':''));
    try{await reload(token);}catch{message(number(r.da_number)+' saved; refresh to view the register.');}
   }catch(err){if(token===epoch)message(err.message||'Save failed. Retry without leaving this form.');}
   finally{if(token===epoch){busy=false;if(submit)submit.disabled=false;$('da-person-search').disabled=false;}}
 });
 document.addEventListener('click',async e=>{
   if(active&&leadership&&!busy){
     const pick=e.target.closest('[data-da-member]');
     if(pick){selectMember(pick.dataset.daMember);return;}
     if(e.target.closest('[data-da-clear-member]')){resetMember();$('da-person-search').focus();return;}
   }
   const download=e.target.closest('[data-da-download]');
   if(download&&getSnapshot()){
     const token=session;
     try{const blob=await storage.download(download.dataset.daDownload);if(token!==session||!getSnapshot())return;
       const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=download.dataset.daDownload.split('/').at(-1).slice(37);a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
     }catch{if(token===session)window.alert('Unable to download evidence. Access may have changed.');}
     return;
   }
   const button=e.target.closest('[data-da-attach]');
   if(!button||!active||!leadership||busy)return;
   const id=button.dataset.daAttach;if(!cases.some(c=>c.id===id))return;
   const files=Array.from($('da-files-'+id)?.files||[]);if(!files.length){message('Select one or more evidence images.');return;}
   const token=epoch,sessionToken=session;busy=true;button.disabled=true;
   try{validateFiles(files);const r=await uploadFiles(id,files,sessionToken);if(token===epoch){await reload(token);message(r.uploaded+' image(s) uploaded.'+(r.failed?' '+r.failed+' failed; retry the failed images.':''));}}
   catch(err){if(token===epoch)message(err.message||'Upload failed.');}
   finally{if(token===epoch){busy=false;button.disabled=false;}}
 });
 return {access,hasLeadership,open,close,clear,dossier};
};

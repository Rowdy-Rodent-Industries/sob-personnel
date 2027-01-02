'use strict';
(() => {
 const $=id=>document.getElementById(id),content=$('application-content');
 const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const sources=['Reddit','Mod Discord','Allied Discord','Friends','Instagram','YouTube','TikTok','Steam','Other'];
 let client,data,kind,step=1,busy=false,epoch=0;
 const values={name:'',number:'',company:'',spec:'',source:'',referral:'',details:'',new_name:'',new_number:''};
 const options=(items,value)=>'<option value="">Select…</option>'+items.map(x=>'<option value="'+esc(x.id)+'"'+(x.id===value?' selected':'')+'>'+esc(x.name)+'</option>').join('');
 const field=(name,label,html)=>'<label>'+esc(label)+html+'</label>';
 const input=(key,label,attrs='')=>field(key,label,'<input name="'+key+'" value="'+esc(values[key])+'" '+attrs+'>');
 const select=(key,label,items)=>field(key,label,'<select name="'+key+'" required>'+options(items,values[key])+'</select>');
 const check=(key,label)=>'<label class="record-check"><input type="checkbox" name="'+key+'" '+(values[key]?'checked':'')+' required>'+esc(label)+'</label>';
 const dayOrder={5:0,6:1,0:2};
 const companies=()=>[...data.companies].sort((a,b)=>(dayOrder[a.weekday]??3)-(dayOrder[b.weekday]??3));
 const dayNames=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
 const list=arr=>'<ul>'+arr.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>';
 const rpc=async(action,payload={})=>{const r=await client.rpc('sob_recruitment',{p_action:action,p_data:payload});if(r.error)throw Error(r.error.code==='23505'?'Name, number or account already reserved.':r.error.message);return r.data;};
 function localOp(c){
   // Find the next scheduled Eastern wall-clock date, then convert to browser zone.
   const wall=new Intl.DateTimeFormat('en-US',{timeZone:c.timezone||'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
   const parts=d=>Object.fromEntries(wall.formatToParts(d).map(p=>[p.type,p.value]));
   const now=parts(new Date()),base=new Date(Date.UTC(+now.year,+now.month-1,+now.day));
   const [h,m]=String(c.time||'00:00').split(':').map(Number);
   for(let i=0;i<8;i++){
     const date=new Date(+base+i*86400000);if(date.getUTCDay()!==c.weekday)continue;
     const target=Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate(),h,m);let t=target;
     for(let k=0;k<3;k++){const p=parts(new Date(t));t+=target-Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute);}
     if(t>=Date.now())return new Date(t).toLocaleString(undefined,{weekday:'long',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
   }
   return 'Check operation calendar';
 }
 function start(){
   if(data.application?.state==='Pending'){const app=data.application;content.innerHTML='<h2>Application submitted — awaiting review</h2><p>Your request has been submitted. '+(app.kind==='Returning'?'An administrator must verify your identity before linking or restoring your dossier.':'A recruiter will review it.')+' You do not need to apply again.</p>'+(app.kind==='Returning'&&app.reference?'<p>Request reference: <strong>'+esc(app.reference)+'</strong></p><p>Share this reference with command through your known Discord account when asked.</p>':'')+'<div class="application-return"><a href="./" class="btn">Return to account</a></div>';return;}
   content.innerHTML='<h2>Choose your application</h2>'+(data.application?.state==='Denied'?'<p>Your previous request was closed. Contact command if you have questions.</p>':'')+
    '<p>Already have a personnel dossier, even if you left the unit? Choose Existing / returning member.</p><div class="actions">'+(data.state==='Returning'?'':'<button class="btn primary" data-kind="New">Apply as a new member</button>')+'<button class="btn" data-kind="Returning">Existing / returning member</button></div>';
 }
 function progression(){
   const t=data.training.filter(x=>x.spec===values.spec&&String(x.name).trim().toUpperCase()!=='VCT');
   const w=values.spec==='Warden';
   const basic=t.filter(x=>x.category==='Basic Training').map(x=>x.name);
   const core=t.filter(x=>!basic.includes(x.name)&&!(w?x.name.startsWith('Pilot Training'):x.category==='Specialization')).map(x=>x.name);
   const specialty=t.filter(x=>w?x.name.startsWith('Pilot Training'):x.category==='Specialization').map(x=>x.name);
   return '<ol class="progression-list"><li><strong>Complete Basic Training 1 and 2</strong>'+list(basic)+'</li><li><strong>'+ (w?'Complete support training':'Complete all core training')+'</strong>'+list(core)+'</li><li><strong>'+(w?'Complete pilot training':'Complete specialization training')+'</strong>'+list(specialty)+'</li><li><strong>'+(w?'Billeted into Warden':'Billeted into a squad or command staff')+'</strong></li>'+(w?'':'<li><strong>Pass the required FTX</strong></li><li><strong>Pass the passing exam</strong></li>')+'</ol>'+check('progression','I understand the '+values.spec+' progression requirements.');
 }
 function render(){
   if(!kind){start();return;}
   let body='',title='',max=kind==='Returning'?1:6;
   if(kind==='Returning'){title='Existing / returning member';body='<p>Enter the original name and number from your existing dossier. An administrator will verify your identity before connecting your account. If your former name or Clone ID has been claimed since discharge, choose an available replacement.</p>'+input('name','Former / existing personnel name','required maxlength="40"')+input('number','Existing four-digit Clone ID','required pattern="[0-9]{4}" maxlength="4" inputmode="numeric"')+input('new_name','Replacement name (if your former name is taken)','maxlength="40"')+input('new_number','Replacement Clone ID (if your former ID is taken)','pattern="[0-9]{4}" maxlength="4" inputmode="numeric"')+field('details','Request details (existing member or returning to the unit)','<textarea name="details" required maxlength="2000" rows="4">'+esc(values.details)+'</textarea>');}
   else if(step===1){title='Personnel information';body=input('name','Name','required maxlength="40"')+input('number','Desired four-digit number','required pattern="[0-9]{4}" maxlength="4" inputmode="numeric"')+select('company','Intended operation day',companies().map(c=>({id:c.id,name:dayNames[c.weekday]+' · '+c.name})))+select('spec','Intended specialization',['ARC','RC','JT','Warden'].map(x=>({id:x,name:x})));}
   else if(step===2){title='Eligibility';body='<h3>Operation times in your timezone</h3>'+list(companies().map(c=>c.name+' — '+localOp(c)))+check('age','I am at least 16 years old.')+check('exclusive','I am not sharing my billeted day with another unit.')+check('available','I can attend at least one of the listed operation slots when available.');}
   else if(step===3){title=values.spec+' progression';body='<p>You enter as an unbilleted Recruit. Complete the following after enlistment.</p>'+progression();}
   else if(step===4){title='Unit orientation';const link=String(data.knowledge_base||'');body='<h3>Weekly sign-up requirement</h3><p>React to at least three operations every month through Discord Raid-Helper. Declining or marking absent counts. There is no attendance quota. Reservists are exempt; unbilleted members are not.</p><p>First missed month: check-in. Second: warning. Third: removal review. A compliant month resets strikes.</p><h3>Training available</h3>'+list(data.catalog.map(x=>x.name))+'<h3>Knowledge base</h3><p>Review the constitution, kit guide, and unit policies with your recruiter.</p>'+(/^https:\/\/[^\s]+$/.test(link)?'<a class="btn" href="'+esc(link)+'" target="_blank" rel="noopener noreferrer">Open knowledge base</a>':'<p class="muted">Ask your recruiter for the current knowledge base link.</p>')+check('orientation','I have reviewed the sign-up requirements, training and knowledge base.');}
   else if(step===5){title='Discord walkthrough';body='<p>Follow along with your recruiter through operation sign-ups, announcements, training channels, unit communication and relevant Discord roles.</p>'+check('discord','My recruiter has walked me through the Discord server.');}
   else {title='How did you hear about us?';body=select('source','Recruitment source',sources.map(x=>({id:x,name:x})))+input('referral','Friend name or other source (required for Friends / Other)','maxlength="300"');}
   content.innerHTML='<p class="muted">'+(kind==='New'?'Step '+step+' of '+max:'Existing dossier claim · administrator approval required')+'</p><h2>'+esc(title)+'</h2><form id="apply-form"><div class="application-fields">'+body+'</div><p id="application-error" role="status" class="live-error"></p><div class="actions"><button type="button" class="btn" data-back>Back</button><button type="submit" class="btn primary">'+(step===max?'Submit application':'Continue')+'</button></div></form>';
 }
 function capture(){for(const el of $('apply-form')?.elements||[])if(el.name)values[el.name]=el.type==='checkbox'?el.checked:el.value;}
 content.addEventListener('click',e=>{const b=e.target.closest('[data-kind],[data-back]');if(!b||busy)return;
   if(b.dataset.kind){if(data.state==='Returning'&&b.dataset.kind!=='Returning'){content.innerHTML='<h2>Account does not match this application type</h2><p>'+'Your verified Discord account is linked to a former dossier. Choose Returning member.'+'</p><button type="button" class="btn" data-back>Back</button>';return;}kind=b.dataset.kind;step=1;render();}
   else{capture();if(step>1)step--;else kind=null;render();}
 });
 content.addEventListener('submit',async e=>{if(e.target.id!=='apply-form')return;e.preventDefault();if(busy)return;capture();busy=true;const request=epoch;const err=$('application-error');err.textContent='Checking…';
   try{if(step===1)await rpc('check',{...values,kind});if(request!==epoch)return;
     if(kind==='Returning'||step===6){const saved=await rpc('submit',{...values,kind});if(request!==epoch)return;data.application={state:'Pending',kind,reference:saved.reference};kind=null;start();}
     else{step++;render();}
   }catch(e){if(request===epoch)err.textContent=e.message||'Unable to submit.';}finally{busy=false;}
 });
 async function init(){const request=epoch;try{const cfg=window.SOB_SUPABASE_CONFIG;client=window.supabase.createClient(cfg.url,cfg.publishableKey,{auth:{flowType:'pkce',detectSessionInUrl:false,persistSession:true,autoRefreshToken:true,storage:window.sessionStorage,storageKey:'sob-personnel-auth-v1'}});client.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT'){epoch++;data=null;content.textContent='Session ended. Return to your account to sign in.';}});
   const verified=await client.auth.getUser();if(verified.error||!verified.data?.user?.identities?.some(i=>i.provider==='discord'))throw Error('Sign in with Discord first.');
   const intake=await rpc('intake');if(request!==epoch)return;data=intake;start();
 }catch(e){if(request!==epoch)return;content.innerHTML='<p class="live-error">'+esc(e.message)+'</p><div class="application-return"><a href="./" class="btn">Return to account</a></div>';}}
 init();
})();




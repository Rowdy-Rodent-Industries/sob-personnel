'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../assets/js/live-records.js'),'utf8');
const nodes=new Map(),events={},calls=[];
const get=id=>{if(!nodes.has(id))nodes.set(id,{id,value:'',innerHTML:'',textContent:'',querySelectorAll(){return []},querySelector(){return {textContent:''}}});return nodes.get(id);};
const content={innerHTML:'',querySelectorAll(){return []},scrollIntoView(){}};
const snapshot={access:{administrator:false},personnel:[{id:'a',name:'Alice',personnel_number:'0001',rank:'Recruit',billet_slot_id:'a1'},{id:'b',name:'Bob',personnel_number:'0002',commando_number:'19',rank:'Recruit',billet_slot_id:'a1'},{id:'c',name:'Outside',personnel_number:'0003',rank:'Recruit'}],elements:[{id:'brigade',kind:'brigade',name:'SOB'},{id:'c1',parent_id:'brigade',kind:'company',name:'Arca'},{id:'sq',parent_id:'c1',kind:'squad',name:'Squad'}],billet_slots:[{id:'a1',element_id:'sq'}]};
const window={confirm:()=>true};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets/js/personnel-autocomplete.js'),'utf8')+'\n'+source,{window,document:{getElementById:get,addEventListener(e,f){events[e]=f;}},Intl,Date});
const catalogs=[{id:'basic',name:'Basic Training 1',category:'Basic'},{id:'medical',name:'Medical',category:'Core'}];
const mod=window.SOBLiveRecords({getSnapshot:()=>snapshot,content,esc:x=>String(x??'').replaceAll('<','&lt;'),elementName:x=>x||'',refresh:async()=>{},call:async(module,action,payload)=>{
 calls.push({module,action,payload});
 if(action==='queue')return {command:true,knowledge_base:'https://example.org/docs',applications:[{id:'req',name:'Alice',number:'0001',kind:'New',state:'Pending',confirmed:true},{id:'return',name:'Bob',number:'0002',kind:'Returning',state:'Pending',reference:'123abc456def'}]};
 if(action==='return_dossier')return {matched:true,name:'Bob',number:'0002',rank:'Veteran Trooper',status:'Inactive',operation_count:12,training:[{name:'<Qualification>',date:'2026-01-01'}],awards:[{name:'Republic Cross'}],assessments:[],history:[]};
 if(action==='list'&&payload.mode==='awards')return {allowed:['a','b'],catalog:[{id:'medal1',name:'Republic Cross',category:'Support awards'},{id:'medal2',name:'<Medal>',category:'Performance awards'},{id:'medal3',name:'Other medal',category:'Operational awards'}],earned:[{personnel_id:'a',id:'medal1'},{personnel_id:'a',id:'medal2'}],service_stars:[{personnel_id:'a',name:'One year service star'}],history:[]};
 if(action==='list')return {allowed:['a','b'],catalog:catalogs,earned:[],history:[{id:'h1',personnel_id:'a',catalog_id:'basic',name:'Basic Training 1',result:'Passed',date:'2026-01-01',notes:'History note'}]};
 return {saved:true};
}});
const ready=()=>new Promise(r=>setImmediate(r));

const searchPicker=(id,q)=>{const input=get(id+'-search');input.value=q;input.oninput();return get(id+'-suggestions').innerHTML;};
const choosePicker=(id,pid)=>get(id+'-suggestions').onclick({target:{closest:()=>({dataset:{personnelChoice:pid}})}});
(async()=>{
 await mod.open('training');
 assert.match(content.innerHTML,/Log completion/);assert.match(content.innerHTML,/Alice/);assert.doesNotMatch(content.innerHTML,/Outside/);
 searchPicker('rec-person','Alice');choosePicker('rec-person','a');searchPicker('rec-person','Bob');choosePicker('rec-person','b');
 get('rec-catalog').value='basic';get('rec-result').value='Passed';get('rec-date').value='2026-01-01';get('rec-notes').value='Batch note';
 events.submit({target:{id:'record-form'},preventDefault(){}});await ready();
 const record=calls.find(x=>x.action==='record');assert.equal(record.payload.personnel_ids.join(','),'a,b');assert.equal(record.payload.notes,'Batch note');
 await mod.open('assessment');assert.match(content.innerHTML,/Record result/);
 // Regression: the Commando shortcut is also a record-filters row. The old
 // cleanup removed the second row, which was the assessment selection search.
 const assessmentForm=content.innerHTML.match(/<form id="record-form">[\s\S]*?<\/form>/)[0];
 assert.match(assessmentForm,/id="rec-commando"/);
 assert.match(assessmentForm,/id="rec-group"/);assert.match(assessmentForm,/id="rec-subgroup"/);
 assert.match(assessmentForm,/id="rec-person-search"[\s\S]*?id="rec-picker"/);
 assert.equal((content.innerHTML.match(/id="rec-person-search"/g)||[]).length,1);
 assert.equal((content.innerHTML.match(/id="rec-group"/g)||[]).length,1);
 assert.match(searchPicker('rec-person','ali'),/Alice/);assert.doesNotMatch(searchPicker('rec-person','ali'),/Bob|Outside/);
 choosePicker('rec-person','a');assert.match(get('rec-picker').innerHTML,/Alice/);
 assert.match(searchPicker('rec-person','19'),/Bob/);assert.doesNotMatch(searchPicker('rec-person','19'),/Alice|Outside/);
 choosePicker('rec-person','b');assert.match(get('rec-picker').innerHTML,/2 selected/);
 assert.match(searchPicker('rec-person','Outside'),/No matching personnel/);
 assert.match(get('rec-picker').innerHTML,/Alice/);assert.match(get('rec-picker').innerHTML,/Bob/);
 events.click({target:{closest:()=>({dataset:{recAction:'remove-person',id:'a'}})}});assert.match(get('rec-picker').innerHTML,/1 selected/);
 searchPicker('rec-person','0001');choosePicker('rec-person','a');
 get('rec-catalog').value='basic';get('rec-result').value='Passed';
 events.submit({target:{id:'record-form'},preventDefault(){}});await ready();
 assert.equal(calls.filter(x=>x.action==='record').at(-1).payload.personnel_ids.join(','),'b,a');
 events.click({target:{closest:()=>({dataset:{recAction:'correct',id:'h1'}})}});
 assert.equal((content.innerHTML.match(/id="rec-person-search"/g)||[]).length,1);
 assert.doesNotMatch(content.innerHTML.match(/<form id="record-form">[\s\S]*?<\/form>/)[0],/rec-person-search/);
 events.click({target:{closest:()=>({dataset:{recAction:'cancel-correct'}})}});
 assert.match(content.innerHTML.match(/<form id="record-form">[\s\S]*?<\/form>/)[0],/rec-person-search/);

 events.input({target:{id:'rec-history-search',value:'missing'}});assert.match(get('rec-history').innerHTML,/No matching records/);
 await mod.open('awards');assert.match(content.innerHTML,/Issue \/ edit/);
 assert.match(content.innerHTML,/award-badge award-ribbon-/);assert.match(content.innerHTML,/Republic Cross/);assert.match(content.innerHTML,/&lt;Medal>/);assert.match(content.innerHTML,/award-star/);assert.match(content.innerHTML,/No awards recorded/);assert.doesNotMatch(content.innerHTML,/Operational awards/);
 searchPicker('rec-person','Alice');choosePicker('rec-person','a');
 assert.match(content.innerHTML,/name="award"/);
 await mod.open('recruitment');assert.match(content.innerHTML,/Applications/);assert.match(content.innerHTML,/confirmed eligibility/);assert.match(content.innerHTML,/Open knowledge base/);assert.doesNotMatch(content.innerHTML,/recruit-config/);
 assert.match(content.innerHTML,/View existing dossier/);assert.match(content.innerHTML,/administrator approval required/);assert.doesNotMatch(content.innerHTML,/123abc456def/);assert.doesNotMatch(content.innerHTML,/data-rec-action="accept" data-id="return"/);
 get('return-dossier-return').hidden=true;
 events.click({target:{closest:()=>({dataset:{recAction:'return-dossier',id:'return'}})}});await ready();
 assert.equal(calls.at(-1).action,'return_dossier');assert.equal(calls.at(-1).payload.id,'return');
 assert.match(get('return-dossier-return').innerHTML,/Veteran Trooper/);assert.match(get('return-dossier-return').innerHTML,/Operations attended/);assert.match(get('return-dossier-return').innerHTML,/&lt;Qualification>/);
 const before=calls.length;events.click({target:{closest:()=>({dataset:{recAction:'accept',id:'return'}})}});await ready();assert.equal(calls.length,before);
 snapshot.access.administrator=true;await mod.open('recruitment');assert.match(content.innerHTML,/recruit-config/);
 get('confirm-req').checked=true;
 events.click({target:{closest:()=>({dataset:{recAction:'accept',id:'req'}})}});await ready();
 assert.equal(calls.at(-1).action,'accept');assert.equal(calls.at(-1).payload.walkthrough,true);
 await mod.open('recruitment');assert.match(content.innerHTML,/123abc456def/);assert.match(content.innerHTML,/independently verified/);
 get('confirm-return').checked=false;events.click({target:{closest:()=>({dataset:{recAction:'accept',id:'return'}})}});await ready();assert.equal(calls.at(-1).action,'queue');
 assert.match(content.innerHTML,/Replacement name/);get('return-name-return').value='BobReturned';get('return-number-return').value='0042';get('confirm-return').checked=true;events.click({target:{closest:()=>({dataset:{recAction:'accept',id:'return'}})}});await ready();assert.equal(calls.at(-1).payload.identity_verified,true);assert.equal(calls.at(-1).payload.new_name,'BobReturned');assert.equal(calls.at(-1).payload.new_number,'0042');
 console.log('PASS: live batch record selection, notes, scoped personnel, FTX/exam search and retained batch selection, history search, award checkboxes, returning dossier preview and recruiter acceptance.');
})().catch(e=>{console.error(e);process.exitCode=1;});




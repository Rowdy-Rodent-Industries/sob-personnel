'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const nodes=new Map(),events={},calls=[];
const get=id=>{if(!nodes.has(id))nodes.set(id,{id,value:'',innerHTML:'',textContent:'',querySelectorAll(){return []}});return nodes.get(id);};
const content={innerHTML:'',querySelectorAll(){return []}};
const snapshot={access:{administrator:true,brigade:false,scope_elements:[]},elements:[{id:'brigade',kind:'brigade',name:'Brigade'},{id:'kilo',kind:'company',name:'Kilo',parent_id:'brigade',operation_weekday:5},{id:'sq',kind:'squad',name:'Squad',parent_id:'kilo'},{id:'outside',kind:'company',name:'Other',parent_id:'brigade'},{id:'arca',kind:'company',name:'Arca Company',parent_id:'brigade',operation_weekday:6},{id:'grey',kind:'company',name:'Grey Company',parent_id:'brigade',operation_weekday:0}],personnel:[{id:'a',name:'Alpha',personnel_number:'0001',status:'Active',billet_slot_id:'slot'},{id:'extra',name:'Visiting Member',personnel_number:'0003',status:'Reserve'},{id:'retired',name:'Old Member',personnel_number:'0004',status:'Retired'}],billet_slots:[{id:'slot',element_id:'sq'}]};
let draft=false,deleted=false,command=true,confirmed=true,leader=true,officialAdded=false,createdDate='';
const window={confirm:()=>confirmed};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets/js/personnel-autocomplete.js'),'utf8')+'\n'+fs.readFileSync(path.join(__dirname,'../assets/js/live-attendance.js'),'utf8'),{window,document:{getElementById:get,addEventListener(e,fn){events[e]=fn;}},Intl,Date});
const ui=window.SOBAttendance({getSnapshot:()=>snapshot,content,esc:x=>String(x??'').replaceAll('<','&lt;'),elementName:id=>id||'',rpc:async(action,data={})=>{
 calls.push({action,data});if(action==='operations')return {leader,command,operations:[...(deleted?[]:[{id:'op',date:createdDate||'2026-12-25',company:createdDate?'Arca Company':'Kilo',event_id:'123456789012345678',sync:'Imported',cancelled:false}]),{id:'hist',date:'2026-12-21',company:null,cancelled:false}]};
 if(action==='detail'&&data.operation_id==='hist')return {date:'2026-12-21',command,can_delete:false,administrator:true,can_attach:false,day_elements:['kilo','sq'],rows:[],reports:[]};
 if(action==='detail')return {date:createdDate||'2026-12-25',command,can_delete:command&&draft,delete_blocked:command&&!draft?'Raid-Helper sign-ups have been imported':null,administrator:true,can_attach:true,day_elements:['kilo','sq'],rows:[{personnel_id:'a',name:'Alpha',number:'0001',scheduled:true,original_element:'sq',actual_element:'sq',attendance:'Pending',signup:'Declined',can_edit:true},{personnel_id:'b',name:'Guest',number:'0002',scheduled:false,original_element:'outside',actual_element:null,attendance:'Pending',signup:'Signed up',can_edit:true},...(officialAdded?[{personnel_id:'extra',name:'Visiting Member',number:'0003',scheduled:false,original_element:null,actual_element:'sq',attendance:'Present',signup:'No response',can_edit:true}]:[])],reports:[]};
 if(action==='create'){createdDate=data.date;deleted=false;return {saved:true,id:'op'};}
 if(action==='official'){officialAdded=true;return {saved:true};}
 if(action==='delete'){assert.equal(data.operation_id,'op');assert.equal(data.date,'2026-12-25');assert.equal(data.confirmed,true);deleted=true;return {saved:true,deleted:true,date:data.date};}
 if(action==='strikes')return {register:[{id:'a',name:'Alpha',number:'0001',status:'Active',strikes:2,responses:1,last_result:'Noncompliant',history:[]}]};
 return {saved:true};
}});
const ready=()=>new Promise(r=>setImmediate(r));

const searchPicker=(id,q)=>{const input=get(id+'-search');input.value=q;input.oninput();return get(id+'-suggestions').innerHTML;};
const choosePicker=(id,pid)=>get(id+'-suggestions').onclick({target:{closest:()=>({dataset:{personnelChoice:pid}})}});
(async()=>{
 await ui.open('attendance');assert.match(content.innerHTML,/⚠ Pending/);assert.match(content.innerHTML,/Declined/);assert.match(content.innerHTML,/Imported guests/);assert.match(content.innerHTML,/Submit report/);assert.match(content.innerHTML,/Select date and create roster[\s\S]*Raid-Helper sign-ups[\s\S]*Submit attendance/);assert.match(content.innerHTML,/automatically about every 15 minutes/);assert.doesNotMatch(content.innerHTML,/rotate|sync secret|att-secret/i);
 assert.match(content.innerHTML,/<select id="att-company"><option value="arca">Arca Company<\/option><option value="grey">Grey Company<\/option><option value="kilo" selected>Kilo<\/option><\/select>/);
 assert.doesNotMatch(content.innerHTML,/Existing rosters|att-existing/);
 assert.match(content.innerHTML,/Add extra personnel \/ walk-ins/);
 assert.match(content.innerHTML,/role="combobox"/);assert.doesNotMatch(content.innerHTML,/<select id="att-extra-person">/);
 assert.match(searchPicker('att-extra-person','Visiting'),/Visiting Member/);
 assert.doesNotMatch(searchPicker('att-extra-person','Old Member'),/Old Member/);
 assert.doesNotMatch(searchPicker('att-extra-person','Alpha'),/Alpha/);
 searchPicker('att-extra-person','0003');choosePicker('att-extra-person','extra');get('att-extra-element').value='sq';get('att-extra-status').value='Present';
 events.submit({target:{id:'att-extra'},preventDefault(){}});await ready();
 const add=calls.find(x=>x.action==='official');assert.equal(add.data.personnel_id,'extra');assert.equal(add.data.actual_element,'sq');assert.equal(add.data.attendance,'Present');
 assert.match(content.innerHTML,/0003 · Visiting Member[\s\S]*Guest \/ walk-in/);
 assert.match(searchPicker('att-extra-person','Visiting'),/No matching personnel/);
 await events.change({target:{id:'att-company',value:'arca'}});assert.match(content.innerHTML,/value="2026-12-26"/);assert.match(content.innerHTML,/Create roster/);assert.doesNotMatch(content.innerHTML,/Submit report/);
 await events.change({target:{id:'att-company',value:'grey'}});assert.match(content.innerHTML,/value="2026-12-27"/);
 await events.change({target:{id:'att-company',value:'kilo'}});assert.match(content.innerHTML,/value="2026-12-25"/);assert.match(content.innerHTML,/Roster created/);
 await events.change({target:{id:'att-date',value:'2026-12-21'}});assert.match(content.innerHTML,/Historical roster · company not recorded/);assert.doesNotMatch(content.innerHTML,/Add extra personnel/);await events.change({target:{id:'att-date',value:'2026-12-25'}});
 searchPicker('att-person','Alpha');choosePicker('att-person','a');get('att-element').value='sq';get('att-status').value='Present';
 events.submit({target:{id:'att-report'},preventDefault(){}});await ready();
 const report=calls.find(x=>x.action==='report');assert.equal(report.data.personnel_id,'a');assert.equal(report.data.actual_element,'sq');
 await events.change({target:{id:'att-date',value:'2027-01-01'}});assert.match(content.innerHTML,/Create roster/);assert.doesNotMatch(content.innerHTML,/Submit report|Raid-Helper sign-ups/);await ui.open('strikes');assert.match(content.innerHTML,/Formal warning/);assert.match(content.innerHTML,/1 \/ 3/);
 await ui.open('attendance','op');assert.match(content.innerHTML,/Deletion unavailable/);assert.doesNotMatch(content.innerHTML,/data-att-action="delete"/);
 snapshot.access.administrator=false;snapshot.access.attendance_scope_elements=['sq'];command=false;
 await ui.open('attendance','op');assert.match(content.innerHTML,/Add extra personnel/);
 const actualOptions=content.innerHTML.match(/<select id="att-extra-element">([\s\S]*?)<\/select>/)[1];
 assert.match(actualOptions,/value="sq"/);assert.doesNotMatch(actualOptions,/value="kilo"/);
 await events.change({target:{id:'att-date',value:'2027-01-01'}});assert.doesNotMatch(content.innerHTML,/type="submit">Create roster/);
 snapshot.access.attendance_scope_elements=['kilo','sq'];await ui.open('attendance');assert.match(content.innerHTML,/type="submit">Create roster/);
 snapshot.access.administrator=true;delete snapshot.access.attendance_scope_elements;command=true;
 leader=false;await ui.open('attendance','op');assert.doesNotMatch(content.innerHTML,/Add extra personnel/);leader=true;
 command=false;draft=true;await ui.open('attendance','op');assert.doesNotMatch(content.innerHTML,/data-att-action="delete"/);
 command=true;await ui.open('attendance','op');assert.match(content.innerHTML,/data-att-action="delete"/);
 const clickDelete=()=>events.click({target:{closest:()=>({dataset:{attAction:'delete'}})}});
 confirmed=false;clickDelete();await ready();assert.equal(deleted,false);
 confirmed=true;clickDelete();await ready();assert.equal(deleted,true);assert.match(content.innerHTML,/Create roster/);assert.doesNotMatch(content.innerHTML,/data-att-action="delete"/);
 await events.change({target:{id:'att-company',value:'arca'}});get('att-date').value='2026-12-26';events.submit({target:{id:'att-create'},preventDefault(){}});await ready();assert.equal(calls.find(x=>x.action==='create').data.date,'2026-12-26');assert.match(content.innerHTML,/Roster created/);
 console.log('PASS: company/date roster selection, historical roster access, direct walk-ins, scope checks, pending warning, RSVP separation, reports and brigade strikes.');
})().catch(e=>{console.error(e);process.exitCode=1;});


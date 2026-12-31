'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const nodes=new Map(),events={},calls=[];
const get=id=>{if(!nodes.has(id))nodes.set(id,{id,value:'',innerHTML:'',textContent:'',querySelectorAll(){return []}});return nodes.get(id);};
const content={innerHTML:'',querySelectorAll(){return []}};
const snapshot={access:{administrator:true,brigade:false,scope_elements:[]},elements:[{id:'brigade',kind:'brigade',name:'Brigade'},{id:'kilo',kind:'company',name:'Kilo',parent_id:'brigade',operation_weekday:5},{id:'sq',kind:'squad',name:'Squad',parent_id:'kilo'},{id:'outside',kind:'company',name:'Other',parent_id:'brigade'}],personnel:[{id:'a',name:'Alpha',personnel_number:'0001',status:'Active',billet_slot_id:'slot'}],billet_slots:[{id:'slot',element_id:'sq'}]};
let draft=false,deleted=false,command=true,confirmed=true;
const window={confirm:()=>confirmed};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets/js/live-attendance.js'),'utf8'),{window,document:{getElementById:get,addEventListener(e,fn){events[e]=fn;}},Intl,Date});
const ui=window.SOBAttendance({getSnapshot:()=>snapshot,content,esc:x=>String(x??'').replaceAll('<','&lt;'),elementName:id=>id||'',rpc:async(action,data={})=>{
 calls.push({action,data});if(action==='operations')return {leader:true,command:true,operations:deleted?[]:[{id:'op',date:'2026-12-25',company:'Kilo',event_id:'123456789012345678',sync:'Imported',cancelled:false}]};
 if(action==='detail')return {date:'2026-12-25',command,can_delete:command&&draft,delete_blocked:command&&!draft?'Raid-Helper sign-ups have been imported':null,administrator:true,can_attach:true,day_elements:['kilo','sq'],rows:[{personnel_id:'a',name:'Alpha',number:'0001',scheduled:true,original_element:'sq',actual_element:'sq',attendance:'Pending',signup:'Declined',can_edit:true},{personnel_id:'b',name:'Guest',number:'0002',scheduled:false,original_element:'outside',actual_element:null,attendance:'Pending',signup:'Signed up',can_edit:true}],reports:[]};
 if(action==='delete'){assert.equal(data.operation_id,'op');assert.equal(data.date,'2026-12-25');assert.equal(data.confirmed,true);deleted=true;return {saved:true,deleted:true,date:data.date};}
 if(action==='strikes')return {register:[{id:'a',name:'Alpha',number:'0001',status:'Active',strikes:2,responses:1,last_result:'Noncompliant',history:[]}]};
 return {saved:true};
}});
const ready=()=>new Promise(r=>setImmediate(r));
(async()=>{
 await ui.open('attendance');assert.match(content.innerHTML,/⚠ Pending/);assert.match(content.innerHTML,/Declined/);assert.match(content.innerHTML,/Imported guests/);assert.match(content.innerHTML,/Submit report/);assert.match(content.innerHTML,/Select date and create roster[\s\S]*Raid-Helper sign-ups[\s\S]*Submit attendance/);assert.match(content.innerHTML,/automatically about every 15 minutes/);assert.doesNotMatch(content.innerHTML,/rotate|sync secret|att-secret/i);
 get('att-person').value='a';get('att-element').value='sq';get('att-status').value='Present';
 events.submit({target:{id:'att-report'},preventDefault(){}});await ready();
 const report=calls.find(x=>x.action==='report');assert.equal(report.data.personnel_id,'a');assert.equal(report.data.actual_element,'sq');
 await events.change({target:{id:'att-date',value:'2027-01-01'}});assert.match(content.innerHTML,/Create roster/);assert.doesNotMatch(content.innerHTML,/Submit report|Raid-Helper sign-ups/);await ui.open('strikes');assert.match(content.innerHTML,/Formal warning/);assert.match(content.innerHTML,/1 \/ 3/);
 await ui.open('attendance','op');assert.match(content.innerHTML,/Deletion unavailable/);assert.doesNotMatch(content.innerHTML,/data-att-action="delete"/);
 command=false;draft=true;await ui.open('attendance','op');assert.doesNotMatch(content.innerHTML,/data-att-action="delete"/);
 command=true;await ui.open('attendance','op');assert.match(content.innerHTML,/data-att-action="delete"/);
 const clickDelete=()=>events.click({target:{closest:()=>({dataset:{attAction:'delete'}})}});
 confirmed=false;clickDelete();await ready();assert.equal(deleted,false);
 confirmed=true;clickDelete();await ready();assert.equal(deleted,true);assert.match(content.innerHTML,/Create roster/);assert.doesNotMatch(content.innerHTML,/data-att-action="delete"/);
 console.log('PASS: operation roster, pending warning, RSVP distinct from attendance, guest report submission and brigade strikes.');
})().catch(e=>{console.error(e);process.exitCode=1;});

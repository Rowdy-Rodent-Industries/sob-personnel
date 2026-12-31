'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const nodes=new Map(),events={},calls=[];
const get=id=>{if(!nodes.has(id))nodes.set(id,{id,value:'',innerHTML:'',textContent:'',querySelectorAll(){return []}});return nodes.get(id);};
const content={innerHTML:'',querySelectorAll(){return []}};
const snapshot={access:{administrator:true,brigade:false,scope_elements:[]},elements:[{id:'brigade',kind:'brigade',name:'Brigade'},{id:'kilo',kind:'company',name:'Kilo',parent_id:'brigade'},{id:'sq',kind:'squad',name:'Squad',parent_id:'kilo'},{id:'outside',kind:'company',name:'Other',parent_id:'brigade'}],personnel:[{id:'a',name:'Alpha',personnel_number:'0001',status:'Active',billet_slot_id:'slot'}],billet_slots:[{id:'slot',element_id:'sq'}]};
const window={confirm:()=>true};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets/js/live-attendance.js'),'utf8'),{window,document:{getElementById:get,addEventListener(e,fn){events[e]=fn;}},Intl,Date});
const ui=window.SOBAttendance({getSnapshot:()=>snapshot,content,esc:x=>String(x??'').replaceAll('<','&lt;'),elementName:id=>id||'',rpc:async(action,data={})=>{
 calls.push({action,data});if(action==='operations')return {leader:true,command:true,operations:[{id:'op',date:'2026-12-25',company:'Kilo',sync:'Imported',cancelled:false}]};
 if(action==='detail')return {date:'2026-12-25',command:true,administrator:true,can_attach:true,day_elements:['kilo','sq'],rows:[{personnel_id:'a',name:'Alpha',number:'0001',scheduled:true,original_element:'sq',actual_element:'sq',attendance:'Pending',signup:'Declined',can_edit:true},{personnel_id:'b',name:'Guest',number:'0002',scheduled:false,original_element:'outside',actual_element:null,attendance:'Pending',signup:'Signed up',can_edit:true}],reports:[]};
 if(action==='strikes')return {register:[{id:'a',name:'Alpha',number:'0001',status:'Active',strikes:2,responses:1,last_result:'Noncompliant',history:[]}]};
 return {saved:true};
}});
const ready=()=>new Promise(r=>setImmediate(r));
(async()=>{
 await ui.open('attendance');assert.match(content.innerHTML,/⚠ Pending/);assert.match(content.innerHTML,/Declined/);assert.match(content.innerHTML,/Imported guests/);assert.match(content.innerHTML,/Submit report/);
 get('att-person').value='a';get('att-element').value='sq';get('att-status').value='Present';
 events.submit({target:{id:'att-report'},preventDefault(){}});await ready();
 const report=calls.find(x=>x.action==='report');assert.equal(report.data.personnel_id,'a');assert.equal(report.data.actual_element,'sq');
 await ui.open('strikes');assert.match(content.innerHTML,/Formal warning/);assert.match(content.innerHTML,/1 \/ 3/);
 console.log('PASS: operation roster, pending warning, RSVP distinct from attendance, guest report submission and brigade strikes.');
})().catch(e=>{console.error(e);process.exitCode=1;});

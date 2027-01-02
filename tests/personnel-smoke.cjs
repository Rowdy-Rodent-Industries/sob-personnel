'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'../assets/js/personnel-editor.js'),'utf8');
const nodes=new Map(),events={},calls=[];
const get=id=>{
 if(!nodes.has(id)) nodes.set(id,{id,value:'',innerHTML:'',textContent:'',open:false,showModal(){this.open=true;},close(){this.open=false;},addEventListener(){},querySelectorAll(){return [];},reportValidity(){return true;}});
 return nodes.get(id);
};
const window={confirm:()=>true};
vm.runInNewContext(src,{window,document:{getElementById:get,addEventListener(e,fn){events[e]=fn;}},Intl,Date});
const person={id:'p1',name:'Test',personnel_number:'0007',rank_id:'recruit',status:'Active',joined_on:'2025-01-01',updated_at:'2026-12-30T12:00:00Z'};
const snapshot={elements:[{id:'brigade',kind:'brigade'},{id:'arca',kind:'company',parent_id:'brigade',name:'Arca'},{id:'alpha',kind:'platoon',parent_id:'arca',name:'Alpha'}],billet_slots:[{id:'s1',element_id:'alpha',title:'Trooper',seat_number:1},{id:'s2',element_id:'alpha',title:'CO',seat_number:1}],personnel:[{id:'other',billet_slot_id:'s2'}]};
let saved=0;
const editor=window.SOBPersonnelEditor({getSnapshot:()=>snapshot,elementName:id=>id,esc:x=>String(x??'').replaceAll('<','&lt;'),onSaved:async()=>{saved++;},rpc:async(action,data)=>{
 calls.push({action,data});
 if(action==='catalogs')return {ranks:[{id:'recruit',name:'Recruit'}],specializations:[]};
 if(action==='detail')return {person,history:[],discord_user_id:null};
 return {saved:true,id:'p1'};
}});
const ready=()=>new Promise(r=>setImmediate(r));
(async()=>{
 await editor.open();
 assert.match(get('personnel-dialog-body').innerHTML,/Assignment group/);
 assert.match(get('personnel-dialog-body').innerHTML,/Save personnel/);
 events.change({target:{id:'p-group',value:'arca'}});
 assert.match(get('p-element').innerHTML,/alpha/);
 events.change({target:{id:'p-element',value:'alpha'}});
 assert.match(get('p-billet').innerHTML,/s1/);
 assert.doesNotMatch(get('p-billet').innerHTML,/s2/);
 Object.assign(get('p-name'),{value:'Test'});
 get('p-number').value='0007';
 get('p-rank').value='recruit';
 get('p-joined').value='2025-01-01';
 get('p-status').value='Active';
 get('p-billet').value='s1';
 events.submit({target:{id:'personnel-form'},preventDefault(){}});
 await ready();
 assert.equal(calls.at(-1).action,'create');assert.equal(calls.at(-1).data.personnel_number,'0007');assert.equal(saved,1);
 await editor.open('p1');
 assert.match(get('personnel-dialog-body').innerHTML,/Administrator only/);
 get('p-discord').value='123456789012345678';
 events.click({target:{closest:()=>({dataset:{personAction:'link'}})}});
 await ready();
 assert.equal(calls.at(-1).action,'link');assert.equal(calls.at(-1).data.revision,person.updated_at);
 assert.equal(saved,2);
 person.status='Discharged';snapshot.personnel.push({id:'new-holder',name:'Test',personnel_number:'0007',status:'Active'});
 await editor.open('p1');assert.match(get('personnel-dialog-body').innerHTML,/Name on reinstatement/);
 get('p-restore-name').value='Test';get('p-restore-number').value='0007';const prior=calls.length;
 events.click({target:{closest:()=>({dataset:{personAction:'restore'}})}});await ready();
 assert.equal(calls.length,prior);assert.match(get('personnel-message').textContent,/Clone ID is in use/i);
 get('p-restore-number').value='0008';events.click({target:{closest:()=>({dataset:{personAction:'restore'}})}});await ready();assert.equal(calls.length,prior);assert.match(get('personnel-message').textContent,/name is in use/i);
 get('p-restore-name').value='TestReturned';
 events.click({target:{closest:()=>({dataset:{personAction:'restore'}})}});await ready();
 assert.equal(calls.at(-1).action,'restore');assert.equal(calls.at(-1).data.id,'p1');assert.equal(calls.at(-1).data.new_name,'TestReturned');assert.equal(calls.at(-1).data.new_number,'0008');assert.equal(saved,3);
 console.log('PASS: editor catalogs, dependent selectors, occupied slot exclusion, create, leading zeros, admin-only account linking, revision and refresh.');
})().catch(e=>{console.error(e);process.exitCode=1;});



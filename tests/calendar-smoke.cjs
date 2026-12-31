'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const nodes=new Map(),handlers={};let snapshot={},target=null;
const node=id=>{if(!nodes.has(id))nodes.set(id,{innerHTML:'',textContent:'',hidden:true,open:false,showModal(){this.open=true;},close(){this.open=false;}});return nodes.get(id);};
const window={};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets/js/live-calendar.js'),'utf8'),{window,document:{getElementById:node,addEventListener:(k,v)=>handlers[k]=v},Date,Intl,URL});
const model=window.SOBLiveCalendar({getSnapshot:()=>snapshot,esc:x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),openRoster:id=>target=id,rpc:async()=>({events:[{id:'a',title:'Stand down <test>',event_type:'Community event',starts_at:new Date(Date.now()-86400000).toISOString(),ends_at:new Date(Date.now()+86400000*20).toISOString(),description:'Multi-day',external_url:'javascript:alert(1)'},{id:'b',title:'Kilo Operation',event_type:'Operation',source:'Attendance',starts_at:new Date(Date.now()+86400000).toISOString(),operation_id:'roster'}]})});
const click=(a,id)=>handlers.click({target:{closest:()=>({dataset:{calendarAction:a,id}})}});
(async()=>{
 await model.load();assert.equal(node('live-calendar-rail').hidden,false);assert.match(node('live-calendar-rail').innerHTML,/Stand down &lt;test&gt;/);assert.doesNotMatch(node('live-calendar-rail').innerHTML,/javascript:/);
 click('open');assert.equal(node('calendar-dialog').open,true);assert.match(node('calendar-dialog-body').innerHTML,/Events this month/);assert.match(node('calendar-dialog-body').innerHTML,/Stand down/);click('roster','roster');assert.equal(target,'roster');assert.equal(node('calendar-dialog').open,false);
 snapshot=null;model.clear();assert.equal(node('live-calendar-rail').hidden,true);assert.equal(node('live-calendar-rail').innerHTML,'');
 console.log('PASS: persistent rail, multiday event, escaped text, unsafe link excluded, calendar dialog, roster routing and logout cleanup.');
})().catch(e=>{console.error(e);process.exitCode=1;});

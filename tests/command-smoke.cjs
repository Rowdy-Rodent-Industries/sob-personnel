'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../assets/js/live-command.js'),'utf8');
const nodes=new Map(),events={},calls=[];
const get=id=>{if(!nodes.has(id))nodes.set(id,{id,innerHTML:'',textContent:'',value:'',hidden:true,open:false,addEventListener(){},setAttribute(){},showModal(){this.open=true;},close(){this.open=false;},querySelectorAll(){return [];}});return nodes.get(id);};
const data={access:{administrator:false,brigade:false,leadership:false,scope_elements:['alpha']},
 elements:[{id:'root',name:'Brigade',kind:'brigade'},{id:'arca',name:'Arca',kind:'company',parent_id:'root'},{id:'alpha',name:'Alpha',kind:'platoon',parent_id:'arca'}],
 personnel:[{id:'p1',name:'<Member>',personnel_number:'1234',status:'Active',can_manage:true},{id:'p2',name:'Other',personnel_number:'5678',status:'Active',can_manage:false}],
 shops:[{id:'S-1',name:'Admin'},{id:'S-3',name:'Training'}],teams:[{id:'t1',shop_id:'S-3',name:'Instructors',sort_order:1},{id:'t2',shop_id:'S-3',name:'Evaluators',sort_order:2}],shop_titles:[{id:'cat1',shop_id:'S-3',name:'<Lead>',sort_order:1,show_on_overview:true},{id:'cat2',shop_id:'S-3',name:'Evaluator',sort_order:2,show_on_overview:false},{id:'cat3',shop_id:'S-3',name:'Lead',sort_order:3,show_on_overview:true},{id:'other-cat',shop_id:'S-1',name:'Coder',sort_order:1,show_on_overview:false}],shop_members:[{shop_id:'S-3',personnel_id:'p1',team_id:'t1',title:'<Lead>'}]};
let confirmed=false;const window={confirm:()=>confirmed};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets/js/personnel-autocomplete.js'),'utf8')+'\n'+source,{window,Date,document:{getElementById:get,addEventListener(name,fn){events[name]=fn;}},Math});
let navigated=null,opened=null,refreshed=0;
const rpc=async(action,payload)=>{calls.push([action,payload]);if(action==='audit_overview')return {counts:{open_rosters:1,pending_attendance:2,historical_unverified:42,pending_reports:0,applications:1,reserves:0,incomplete_profiles:0},rosters:[{operation_date:'2026-12-18',company:'Arca',state:'Draft',roster_size:5,pending:2}],pending_attendance:[],queues:[],incomplete:[],records:[{type:'Training',member:'<Member>',name:'Basic',result:'Passed',date:'2026-12-18',recorder:'Trainer',recorded_at:'2026-12-18',notes:'<note>'}],record_count:51,audit:[]};if(action==='dashboard')return {occupied:2,capacity:4,active:2,loa:0,reserves:0,unbilleted:0,monthly_growth:{month:"2026-12-01",wide:false,joined:3,returned:1,left:2},callsign_elements:['alpha'],pending_reports:1,recent:[{id:'op1',operation_date:'2026-12-18',required_verified:2,present:1,pending:1}],exam_ready:[{id:'p1',number:'1234',name:'<Member>',spec:'ARC'}]};if(action==='inbox'||action==='read_notification'||action==='read_all')return {unread:action==='inbox'?1:0,items:[{id:'n1',title:'<Notice>',body:'A result was recorded',created_at:'2026-12-18',target_type:'dossier',target_id:'p1',read_at:action==='inbox'?null:'2026-12-18'}]};return {saved:true};};
const cmd=window.SOBLiveCommand({getSnapshot:()=>data,rpc,esc:v=>String(v??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x])),elementName:id=>id,refresh:async()=>refreshed++,go:(p,id)=>{navigated=[p,id];},openDossier:id=>{opened=id;}});
const ready=()=>new Promise(r=>setImmediate(r));
const click=(action,extra={})=>events.click({target:{closest:()=>({dataset:{commandAction:action,...extra}})}});

const searchPicker=(id,q)=>{const input=get(id+'-search');input.value=q;input.oninput();return get(id+'-suggestions').innerHTML;};
const choosePicker=(id,pid)=>get(id+'-suggestions').onclick({target:{closest:()=>({dataset:{personnelChoice:pid}})}});
(async()=>{
 assert.equal(cmd.shopControls(data.shops[0]),'');assert.equal(cmd.membershipButton(data.personnel[0]),'');assert.equal(cmd.dashboardShell(),'');assert.equal(cmd.auditDashboardShell(),'');
 data.access.audit_admin=true;assert.match(cmd.auditDashboardShell(),/Paperwork review/);await cmd.loadAuditDashboard();assert.match(get('paperwork-audit-data').innerHTML,/&lt;note&gt;/);assert.match(get('paperwork-audit-data').innerHTML,/Pending attendance entries/);assert.match(get('paperwork-audit-data').innerHTML,/42 historical attendance entries/);assert.equal(cmd.shopControls(data.shops[0]),'');assert.equal(cmd.dashboardShell(),'');click('paperwork-next');await ready();assert.equal(calls.at(-1)[1].offset,50);data.access.audit_admin=false;
 data.access.s_shop_lead=true;
 assert.match(cmd.shopControls(data.shops[0]),/Add team/);assert.match(cmd.shopControls(data.shops[0]),/Manage titles/);
 assert.match(cmd.teamControls(data.shops[1],data.teams[0]),/Edit team/);
 assert.match(cmd.membershipButton(data.personnel[1]),/S-Shops/);
 assert.equal(cmd.dashboardShell(),'');
 click('staff',{person:'p2'});assert.match(get('command-memberships').innerHTML,/Save assignments/);
 click('rename-team',{shop:'S-3',team:'t1'});assert.match(get('command-dialog-body').innerHTML,/Instructors/);
 data.access.s_shop_lead=false;
 data.access.leadership=true;
 assert.match(cmd.shopControls(data.shops[0]),/Add team/);assert.doesNotMatch(cmd.shopControls(data.shops[0]),/Manage titles/);assert.match(cmd.membershipButton(data.personnel[0]),/S-Shops/);assert.equal(cmd.membershipButton(data.personnel[1]),'');
 click('staff',{person:'p1'});assert.match(get('command-memberships').innerHTML,/data-shop-assignment="S-3" data-team="t1" data-title-id="command-assignment-2-title" checked/);assert.match(get('command-memberships').innerHTML,/Instructors/);assert.match(get('command-memberships').innerHTML,/&lt;Lead&gt;/);assert.match(get('command-person-search').value,/<Member>/);
 assert.match(searchPicker('command-person','Other'),/No matching personnel/);assert.equal(get('command-person').value,'');assert.match(searchPicker('command-person','1234'),/&lt;Member&gt;/);choosePicker('command-person','p1');
 assert.match(get('command-memberships').innerHTML,/Evaluators/);assert.match(get('command-memberships').innerHTML,/<select id="command-assignment-2-title">[\s\S]*<option value="&lt;Lead&gt;" selected>/);
 const teamCheck={dataset:{shopAssignment:'S-3',team:'t2',titleId:'command-assignment-3-title'},checked:true};
 events.change({target:teamCheck});assert.equal(get('command-assignment-3-title').disabled,false);
 get('command-dialog-body').querySelectorAll=()=>[{dataset:{shopAssignment:'S-1',team:'',titleId:'command-assignment-1-title'}},{dataset:{shopAssignment:'S-3',team:'t1',titleId:'command-assignment-2-title'}},teamCheck];
 get('command-assignment-1-title').value='Coder';get('command-assignment-2-title').value='Lead';get('command-assignment-3-title').value='Evaluator';
 events.submit({target:{id:'command-staff-form'},preventDefault(){}});await ready();assert.equal(calls.at(-1)[0],'save_team_memberships');assert.equal(calls.at(-1)[1].memberships.length,3);assert.equal(calls.at(-1)[1].previous_memberships.length,1);assert.equal(calls.at(-1)[1].previous_memberships[0].title,'<Lead>');assert.equal(calls.at(-1)[1].memberships[0].title,'Coder');assert.equal(calls.at(-1)[1].memberships[1].title,'Lead');assert.equal(calls.at(-1)[1].memberships[2].title,'Evaluator');assert.equal(calls.at(-1)[1].memberships[1].shop_id,calls.at(-1)[1].memberships[2].shop_id);assert.equal(calls.at(-1)[1].memberships[2].team_id,'t2');assert.equal(refreshed,1);
 assert.match(cmd.teamControls(data.shops[1],data.teams[0]),/aria-label="Move Instructors up" title="Move Instructors up" disabled/);
 assert.match(cmd.teamControls(data.shops[1],data.teams[1]),/aria-label="Move Evaluators down" title="Move Evaluators down" disabled/);
 let count=calls.length;click('move-team',{shop:'S-3',team:'t1',direction:'up'});await ready();assert.equal(calls.length,count);
 click('move-team',{shop:'S-3',team:'t1',direction:'down'});await ready();assert.equal(calls.at(-1)[0],'move_team');assert.equal(calls.at(-1)[1].neighbor_id,'t2');assert.equal(refreshed,2);
 click('rename-team',{shop:'S-3',team:'t1'});assert.match(get('command-dialog-body').innerHTML,/Remove team/);assert.match(get('command-dialog-body').innerHTML,/department staff, with their titles/);
 count=calls.length;click('delete-team');await ready();assert.equal(calls.length,count);
 confirmed=true;click('delete-team');await ready();assert.equal(calls.at(-1)[0],'delete_team');assert.equal(calls.at(-1)[1].team_id,'t1');assert.equal(calls.at(-1)[1].confirmed,true);assert.equal(refreshed,3);
 data.access.leadership=false;count=calls.length;assert.equal(cmd.teamControls(data.shops[1],data.teams[0]),'');click('move-team',{shop:'S-3',team:'t1',direction:'down'});await ready();assert.equal(calls.length,count);data.access.leadership=true;

 assert.match(cmd.dashboardShell(),/Company \/ HQ/);await cmd.loadDashboard();assert.match(get('command-dashboard-data').innerHTML,/50%/);assert.match(get('command-dashboard-data').innerHTML,/Monthly personnel growth/);assert.match(get('command-dashboard-data').innerHTML,/\+2 <small>Growing/);assert.doesNotMatch(get('command-dashboard-data').innerHTML,/Basic training/);assert.match(get('command-dashboard-data').innerHTML,/&lt;Member&gt;/);click('callsign-editor');assert.match(get('command-dialog-body').innerHTML,/command-callsign-company/);
 get('command-callsign-company').value='arca';events.change({target:{id:'command-callsign-company',value:'arca'}});assert.match(get('command-callsign-element').innerHTML,/alpha/);
 get('command-callsign-element').value='alpha';get('command-callsign-value').value='New callsign';events.submit({target:{id:'command-callsign-form'},preventDefault(){}});await ready();assert.equal(calls.at(-1)[0],'set_callsign');assert.equal(calls.at(-1)[1].element_id,'alpha');
 click('attendance',{target:'op1'});assert.deepEqual(navigated,['attendance','op1']);
 await cmd.loadInbox();assert.match(get('notification-bell').innerHTML,/<svg/);assert.match(get('notification-bell').innerHTML,/live-bell-count">1</);
 click('notifications');await ready();assert.match(get('command-dialog-body').innerHTML,/&lt;Notice&gt;/);click('read-one',{target:'n1'});await ready();assert.equal(opened,'p1');assert.match(get('notification-bell').innerHTML,/<svg/);assert.doesNotMatch(get('notification-bell').innerHTML,/live-bell-count/);
 // Catalog changes are restricted to global title managers; batch changes preserve IDs and prior revision.
 count=calls.length;click('manage-titles',{shop:'S-3'});assert.equal(calls.length,count);assert.doesNotMatch(get('command-dialog-body').innerHTML,/command-title-form/);
 data.access.s_shop_lead=true;click('manage-titles',{shop:'S-3'});assert.match(get('command-dialog-body').innerHTML,/Save hierarchy/);
 assert.match(get('command-title-rows').innerHTML,/&lt;Lead&gt;[\s\S]*Evaluator[\s\S]*Lead/);assert.doesNotMatch(get('command-title-rows').innerHTML,/Coder/);
 assert.match(get('command-title-rows').innerHTML,/data-index="0" disabled title="Assigned to a member"/);
 click('remove-title',{index:'0'});assert.match(get('command-title-rows').innerHTML,/&lt;Lead&gt;/);
 events.input({target:{dataset:{titleName:'1'},value:'Senior Evaluator'}});events.change({target:{dataset:{titleOverview:'1'},checked:true}});
 click('move-title',{index:'1',direction:'up'});assert.match(get('command-title-rows').innerHTML,/Senior Evaluator[\s\S]*&lt;Lead&gt;/);
 click('add-title');events.input({target:{dataset:{titleName:'3'},value:'Deputy Head'}});assert.equal(get('command-title-overview-3').checked,true);
 events.submit({target:{id:'command-title-form'},preventDefault(){}});await ready();assert.equal(calls.at(-1)[0],'save_shop_titles');
 assert.equal(calls.at(-1)[1].shop_id,'S-3');assert.equal(calls.at(-1)[1].previous_titles[0].id,'cat1');
 assert.equal(calls.at(-1)[1].titles[0].id,'cat2');assert.equal(calls.at(-1)[1].titles[0].name,'Senior Evaluator');assert.equal(calls.at(-1)[1].titles[0].show_on_overview,true);
 assert.equal(calls.at(-1)[1].titles[3].id,null);assert.equal(calls.at(-1)[1].titles[3].name,'Deputy Head');assert.equal(calls.at(-1)[1].titles[3].show_on_overview,true);
 cmd.reset();assert.equal(get('notification-bell').hidden,true);
 console.log('PASS: scoped S-Shop actions, team ordering and confirmed removal, multiple teams in one S-Shop and separate titles, title hierarchy editor and title dropdowns, dashboard routing, escaped data, notification reads and session cleanup.');
})().catch(e=>{console.error(e);process.exitCode=1;});


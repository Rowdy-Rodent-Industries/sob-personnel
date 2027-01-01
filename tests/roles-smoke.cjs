'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const nodes=new Map(),events={},calls=[];
const get=id=>{if(!nodes.has(id))nodes.set(id,{id,value:'',innerHTML:'',textContent:'',open:false,showModal(){this.open=true;},close(){this.open=false;},addEventListener(){},querySelectorAll(){return [];}});return nodes.get(id);};
const window={confirm:()=>true};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets/js/personnel-autocomplete.js'),'utf8')+'\n'+fs.readFileSync(path.join(__dirname,'../assets/js/role-views.js'),'utf8'),{window,document:{getElementById:get,addEventListener(e,f){events[e]=f;}}});
const snapshot={access:{scope_elements:['sq'],administrator:false,brigade:false},elements:[{id:'sob',kind:'brigade',name:'SOB'},{id:'arca',kind:'company',name:'Arca',parent_id:'sob'},{id:'sq',kind:'squad',name:'Squad',parent_id:'arca'},{id:'other',kind:'squad',name:'Other',parent_id:'arca'}],billet_slots:[{id:'one',element_id:'sq',title:'Trooper',seat_number:1},{id:'two',element_id:'other',title:'CO',seat_number:1}],personnel:[{id:'a',name:'Alice',personnel_number:'0001',rank:'Recruit',status:'Active',can_manage:true, etc:0},{id:'b',name:'Bob',personnel_number:'0002',status:'Active',can_manage:false}]};
let progression={service_stars:['Bronze Service Star','Silver Service Star','bronze service star']};
const editor=window.SOBRoleViews({getSnapshot:()=>snapshot,esc:x=>String(x??'').replaceAll('<','&lt;'),elementName:id=>id,refresh:async()=>{},progress:async()=>progression,rpc:async(action,data)=>{calls.push({action,data});if(action==='lead_detail')return {rank_id:'recruit',status:'Active',revision:'2026-01-01',ranks:[{id:'recruit',name:'Recruit'}]};if(action==='roles')return {linked:[{personnel_id:'a',name:'Alice',number:'0001'},{personnel_id:'b',name:'Bob',number:'0002'},{personnel_id:'c',name:'Bob',number:'0003'}],grants:[{id:'manual-b',personnel_id:'b',name:'Bob',role_id:'trainer',scope_element_id:null},{id:'manual-recruiter',personnel_id:'b',name:'Bob',role_id:'recruiter',scope_element_id:null},{id:'manual-scope',personnel_id:'b',name:'Bob',role_id:'leadership',scope_element_id:'other'},{id:'manual-c',personnel_id:'c',name:'Bob',role_id:'audit_admin',scope_element_id:null},{id:'unlinked-1',personnel_id:null,name:null,role_id:'administrator'},{id:'unlinked-2',personnel_id:null,name:null,role_id:'administrator'}],inherited:[{personnel_id:'a',name:'Alice',role_id:'leadership',scope_element_id:'sq',billet:'Squad Lead'}]};if(action==='reserve_requests')return {eligible:true,own:[],pending:[{id:'r1',name:'Bob',number:'0002',state:'Pending',reason:'<reason>'}]};if(action==='dossier')return {training:[],awards:[{name:'Republic Cross',date:'2026-01-01'},{name:'Bronze Service Star',date:'2025-07-01'},{name:'Silver Service Star',date:'2026-01-01'},{name:'Gold Service Star',date:'2026-07-01'}],assessments:[{name:'Passed test',result:'Passed'}],history:[]};return {saved:true};}});
const ready=()=>new Promise(r=>setImmediate(r));

const searchPicker=(id,q)=>{const input=get(id+'-search');input.value=q;input.oninput();return get(id+'-suggestions').innerHTML;};
const choosePicker=(id,pid)=>get(id+'-suggestions').onclick({target:{closest:()=>({dataset:{personnelChoice:pid}})}});
(async()=>{
 await editor.leadEdit('b');assert.equal(calls.length,0);
 await editor.leadEdit('a');assert.equal(calls.at(-1).action,'lead_detail');
 events.change({target:{id:'lead-group',value:'arca'}});
 assert.match(get('lead-element').innerHTML,/sq/);assert.doesNotMatch(get('lead-element').innerHTML,/other/);
 events.change({target:{id:'lead-element',value:'sq'}});
 assert.match(get('lead-slot').innerHTML,/one/);assert.doesNotMatch(get('lead-slot').innerHTML,/two/);
 await editor.dossier('b');assert.match(get('role-dialog-body').innerHTML,/Passed test/);assert.match(get('role-dialog-body').innerHTML,/award-badge award-ribbon-/);assert.match(get('role-dialog-body').innerHTML,/Republic Cross/);
 // Automatic stars match the Awards tab and appear once per earned tier.
 const awards=get('role-dialog-body').innerHTML;
 assert.equal((awards.match(/Bronze Service Star/gi)||[]).length,1);
 assert.equal((awards.match(/Silver Service Star/gi)||[]).length,1);
 assert.equal((awards.match(/award-badge award-star/g)||[]).length,2);
 assert.equal((awards.match(/award-badge award-ribbon-/g)||[]).length,1);
 assert.match(awards,/award-star"><span class="award-emblem" aria-hidden="true">★/);
 assert.doesNotMatch(awards,/Gold Service Star/);
 // Empty automatic list is authoritative; don't display old imported stars.
 progression={service_stars:[]};await editor.dossier('b');
 assert.doesNotMatch(get('role-dialog-body').innerHTML,/Service Star/);
 // If progression fails, preserve stored awards with correct star emblems.
 progression=null;await editor.dossier('b');
 assert.equal((get('role-dialog-body').innerHTML.match(/award-badge award-star/g)||[]).length,3);
 assert.match(get('role-dialog-body').innerHTML,/Republic Cross/);
 // A server-confirmed staff billet completes the same non-Warden step.
 progression={spec:'ARC',billeted:true,service_stars:[],requirements:[],assessments:[]};
 await editor.dossier('b');assert.match(get('role-dialog-body').innerHTML,/Billeted into a squad or command staff<span>Complete<\/span>/);
 progression.billeted=false;await editor.dossier('b');assert.match(get('role-dialog-body').innerHTML,/Billeted into a squad or command staff<span>Pending<\/span>/);
 progression={spec:'Warden',billeted:true,service_stars:[]};
 await editor.dossier('b');assert.match(get('role-dialog-body').innerHTML,/Billeted into Warden<span>Complete<\/span>/);assert.doesNotMatch(get('role-dialog-body').innerHTML,/Billeted into a squad or command staff/);
 await editor.roles();assert.match(get('role-dialog-body').innerHTML,/Grant role/);assert.match(get('role-dialog-body').innerHTML,/S-Shop Lead/);assert.match(get('role-dialog-body').innerHTML,/Audit Administrator/);
 assert.match(get('role-dialog-body').innerHTML,/Inherited from billet · Squad Lead/);assert.match(get('role-dialog-body').innerHTML,/Manually assigned/);assert.equal((get('role-dialog-body').innerHTML.match(/data-role-action="revoke"/g)||[]).length,6);
 const groupHtml=get('role-dialog-body').innerHTML;
 assert.equal((groupHtml.match(/class="grant-member-group"/g)||[]).length,5);
 assert.match(groupHtml,/grant-member-heading"><strong>Bob<\/strong> <span class="small muted">· 0002<\/span>[\s\S]*Element leadership · other[\s\S]*Recruiter · Brigade-wide[\s\S]*Trainer · Brigade-wide[\s\S]*<strong>Bob<\/strong> <span class="small muted">· 0003<\/span>/);
 events.input({target:{id:'grant-list-search',value:'Trainer'}});
 const searchResult=get('grant-list').innerHTML;
 assert.equal((searchResult.match(/class="grant-member-group"/g)||[]).length,1);
 assert.match(searchResult,/0002/);assert.match(searchResult,/Recruiter · Brigade-wide/);assert.match(searchResult,/Element leadership · other/);assert.doesNotMatch(searchResult,/0003|Alice|Unlinked administrator/);
 events.input({target:{id:'grant-list-search',value:'0003'}});assert.match(get('grant-list').innerHTML,/Audit Administrator/);assert.doesNotMatch(get('grant-list').innerHTML,/Trainer|0002/);
 events.input({target:{id:'grant-list-search',value:'Squad Lead'}});assert.match(get('grant-list').innerHTML,/Alice/);assert.doesNotMatch(get('grant-list').innerHTML,/data-role-action="revoke"/);
 events.click({target:{closest:()=>({dataset:{roleAction:'revoke',grant:'manual-recruiter'}})}});await ready();assert.equal(calls.at(-1).action,'revoke');assert.equal(calls.at(-1).data.grant_id,'manual-recruiter');
 await editor.roles();
 assert.match(searchPicker('grant-person','0001'),/Alice/);assert.doesNotMatch(searchPicker('grant-person','0001'),/Bob/);
 choosePicker('grant-person','a');assert.equal(get('grant-person').value,'a');assert.match(get('grant-existing').innerHTML,/Inherited from billet/);
 events.change({target:{dataset:{grantRole:'leadership'},checked:true}});
 events.change({target:{id:'grant-group',value:'arca'}});assert.match(get('grant-scope-options').innerHTML,/sq/);
 events.change({target:{dataset:{grantScope:'sq'},checked:true}});
 events.change({target:{dataset:{grantRole:'s_shop_lead'},checked:true}});
 events.submit({target:{id:'role-grant-form'},preventDefault(){}});await ready();
 assert.equal(calls.at(-1).action,'grant_batch');assert.equal(calls.at(-1).data.grants.length,2);assert.equal(calls.at(-1).data.grants[0].scope_element_id,'sq');assert.equal(calls.at(-1).data.grants[1].role_id,'s_shop_lead');
 snapshot.access.self='a';await editor.reserves();assert.match(get('role-dialog-body').innerHTML,/Submit request/);assert.doesNotMatch(get('role-dialog-body').innerHTML,/Approve reserves/);
 get('reserve-reason').value='Need time away';events.submit({target:{id:'reserve-request-form'},preventDefault(){}});await ready();assert.equal(calls.at(-1).action,'reserve_request');assert.equal(calls.at(-1).data.reason,'Need time away');
 snapshot.access.administrator=true;await editor.reserves();assert.match(get('role-dialog-body').innerHTML,/Approve reserves/);assert.match(get('role-dialog-body').innerHTML,/&lt;reason>/);
 get('reserve-note-r1').value='Reviewed';events.click({target:{closest:()=>({dataset:{roleAction:'reserve-approve',id:'r1'}})}});await ready();assert.equal(calls.at(-1).action,'reserve_decide');assert.equal(calls.at(-1).data.approve,true);
 console.log('PASS: scoped editor, out-of-scope UI prevention, dossier rendering, unique service stars with shared emblems, searchable batch role grants, grouped effective permissions, individual revocation and reserve requests.');
})().catch(e=>{console.error(e);process.exitCode=1;});


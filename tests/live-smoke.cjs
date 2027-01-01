'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'assets/js/live-portal.js'),'utf8');
const portal=fs.readFileSync(path.join(root,'portal.html'),'utf8');
const ready=()=>new Promise(resolve=>setImmediate(resolve));
const snapshot={access:{administrator:true,leadership:false,scope_roots:[],scope_elements:[]},elements:[{id:'sob',name:'SOB',kind:'brigade'},{id:'arca',parent_id:'sob',name:'Arca',kind:'company'},{id:'warden',parent_id:'arca',name:'Warden',kind:'warden'},{id:'zulu',parent_id:'arca',name:'Zulu',kind:'platoon'},{id:'alpha',parent_id:'arca',name:'Alpha',kind:'platoon',callsign:'Alor'},{id:'hq',parent_id:'arca',name:'Company HQ',kind:'headquarters'},{id:'sq1',parent_id:'alpha',name:'Squad 1',kind:'squad'}],billet_slots:[{id:'s1',element_id:'alpha',title:'CO',seat_number:1},{id:'s2',element_id:'alpha',title:'XO',seat_number:1},{id:'a2',element_id:'sq1',title:'2IC',seat_number:1},{id:'t2',element_id:'sq1',title:'Trooper',seat_number:2},{id:'t1',element_id:'sq1',title:'Trooper',seat_number:1},{id:'sl',element_id:'sq1',title:'Squad Lead',seat_number:1}],personnel:[{id:'p1',name:'<test>',personnel_number:'0001',rank:'Recruit',status:'Active',billet_slot_id:'s1'},{id:'p2',name:'Retired Test',personnel_number:'0002',rank:'Trooper',status:'Retired'}],read_at:'2026-12-30T12:00:00Z'};
async function boot({user={identities:[{provider:'discord'}]},data=snapshot,error=null,pending=null,commandFactory=null}={}){
 const nodes=new Map(),events={},calls=[];
 const get=id=>{if(!nodes.has(id))nodes.set(id,{hidden:true,innerHTML:'',textContent:'',classList:{toggle(){}},addEventListener(event,fn){this[event]=fn;}});return nodes.get(id);};
 let onAuth;
 const window={location:{href:'portal.html'},sessionStorage:{},SOB_SUPABASE_CONFIG:{url:'test',publishableKey:'test'},supabase:{createClient(){return {auth:{getUser:async()=>({data:{user}}),onAuthStateChange(fn){onAuth=fn;},signOut:async()=>({error:null})},rpc:async name=>{calls.push(name);return pending?await pending:{data,error};}};}}};
 if(commandFactory)window.SOBLiveCommand=commandFactory;
 vm.runInNewContext(source,{window,document:{getElementById:get,addEventListener(e,fn){events[e]=fn;}},Date});
 await ready();
 return {get,events,calls,window,signOutEvent:()=>onAuth('SIGNED_OUT'),go:page=>events.click({target:{closest:()=>({dataset:{page}})}})};
}
(async()=>{
 for(const filename of ['index.html','apply.html','portal.html','demo.html']){
  const html=fs.readFileSync(path.join(root,filename),'utf8');assert.match(html,/rel="icon" href="favicon.ico"/);
  if(filename!=='demo.html')assert.match(html,/src="assets\/images\/logo.webp"/);
 }
 assert.doesNotMatch(portal,/assets\/js\/(?:app|data|events)\.js/);
 let b=await boot();
 assert.deepEqual(b.calls,['sob_role_portal']);
 assert.equal(b.get('live-navigation').hidden,false);
 assert.match(b.get('live-content').innerHTML,/Supabase snapshot received successfully/);
 assert.match(b.get('live-content').innerHTML,/homehero/);assert.match(b.get('live-content').innerHTML,/homecard" data-go="orbat"/);assert.match(b.get('live-content').innerHTML,/homecard" data-go="awards"/);assert.match(b.get('live-content').innerHTML,/art-exams/);
 b.go('orbat');
 const overview=b.get('live-content').innerHTML;
 assert.match(overview,/Alor \(Alpha\)/);assert.match(overview,/orbat-company-card/);assert.match(overview,/View company roster/);assert.doesNotMatch(overview,/Squad Lead/);
 b.events.click({target:{closest:()=>({dataset:{action:'orbat-switch',id:'arca'}})}});
 const orbat=b.get('orbat-tree').innerHTML;
 assert.match(orbat,/orbat-platoon-grid/);assert.doesNotMatch(orbat,/<details/);assert.match(orbat,/live-vacant">Vacant/);
 assert.match(orbat,/Company HQ[\s\S]*Alor \(Alpha\)[\s\S]*Zulu[\s\S]*Warden/);assert.match(orbat,/Squad Lead[\s\S]*2IC[\s\S]*Trooper 1[\s\S]*Trooper 2/);
 assert.match(orbat,/&lt;test&gt;/);assert.match(orbat,/data-action="dossier"/);
 b.events.click({target:{closest:()=>({dataset:{action:'orbat-switch',id:'unassigned'}})}});assert.match(b.get('orbat-tree').innerHTML,/Unbilleted[\s\S]*Reserves/);
 b.events.click({target:{closest:()=>({dataset:{action:'orbat-switch',id:''}})}});assert.match(b.get('orbat-tree').innerHTML,/orbat-company-card/);
 b.go('personnel');
 assert.match(b.get('live-content').innerHTML,/0001/);
 assert.doesNotMatch(b.get('live-content').innerHTML,/0002/);
 b.events.change({target:{id:'live-status-filter',value:'Archived personnel'}});
 assert.match(b.get('live-personnel-results').innerHTML,/0002/);
 b.events.input({target:{id:'live-search',value:'missing'}});
 assert.match(b.get('live-personnel-results').innerHTML,/No matching personnel/);
 b.signOutEvent();
 assert.equal(b.get('live-navigation').hidden,true);
 assert.doesNotMatch(b.get('live-content').innerHTML,/0001|0002/);
 const member={...snapshot,access:{administrator:false,leadership:false,scope_elements:[],scope_roots:[]},personnel:snapshot.personnel.filter(p=>p.status!=='Retired')};
 b=await boot({data:member});
 assert.equal(b.get('nav-dashboard').hidden,true);
 assert.equal(b.get('nav-attendance').hidden,true);assert.match(b.get('live-content').innerHTML,/homecard" data-go="attendance"/);assert.doesNotMatch(b.get('live-content').innerHTML,/homecard" data-go="(?:awards|training|assessment|recruitment)"/);
 assert.match(b.get('live-content').innerHTML,/Submit attendance/);
 assert.equal(b.get('nav-roles').hidden,true);
 b.go('personnel');
 assert.doesNotMatch(b.get('live-content').innerHTML,/Add personnel|data-action="edit-person"|Archived personnel/);
 assert.match(b.get('live-content').innerHTML,/Dossier/);
 b.go('leaderboard');assert.match(b.get('live-content').innerHTML,/No operation statistics recorded/);
 b.go('shops');assert.match(b.get('live-content').innerHTML,/S-Shops/);
 // Sort by Head, Lead, then member name inside each group; preserve the saved team order and multi-team assignments.
 const shopData={...member,shops:[{id:'S-3',name:'Training'},{id:'S-4',name:'Development'}],
  teams:[{id:'textures',shop_id:'S-4',name:'Textures',sort_order:1},{id:'coding',shop_id:'S-4',name:'Coding',sort_order:2}],
  personnel:[...member.personnel,...[
   ['a','Aaron'],['b','Bella'],['c','Charlie'],['d','Dana'],['x','Xavier'],['y','Yvonne'],['z','Zelda'],['l','Liam'],['e','Evan'],['f','Fiona']
  ].map(([id,name])=>({id,name,rank:'Trooper',status:'Active'}))],
  shop_members:[
   {personnel_id:'b',shop_id:'S-4',team_id:'textures',title:'Texturer'},
   {personnel_id:'y',shop_id:'S-4',team_id:'textures',title:'team LEAD'},
   {personnel_id:'a',shop_id:'S-4',team_id:'textures',title:'Leadership training'},
   {personnel_id:'z',shop_id:'S-4',team_id:'textures',title:'Head Texturer'},
   {personnel_id:'x',shop_id:'S-4',team_id:'textures',title:'Lead Artist'},
   {personnel_id:'y',shop_id:'S-4',team_id:'coding',title:'Coder'},
   {personnel_id:'c',shop_id:'S-4',team_id:'coding',title:'<Lead Coder>'},
   {personnel_id:'d',shop_id:'S-4',team_id:'coding',title:null},
   {personnel_id:'e',shop_id:'S-4',team_id:null,title:'Staff'},
   {personnel_id:'l',shop_id:'S-4',team_id:null,title:'Department Head'},
   {personnel_id:'f',shop_id:'S-3',team_id:null,title:'Training Lead'}
  ]};
 b=await boot({data:shopData});b.go('shops');
 const shopOverview=b.get('live-content').innerHTML;
 assert.match(shopOverview,/Overview<\/button>[\s\S]*S-3<\/button>[\s\S]*S-4<\/button>/);
 assert.match(shopOverview,/S-4 · Development[\s\S]*9 members · 2 teams[\s\S]*Department leadership[\s\S]*Liam[\s\S]*Textures[\s\S]*Zelda[\s\S]*Xavier[\s\S]*Yvonne[\s\S]*Coding[\s\S]*Charlie/);
 assert.match(shopOverview,/S-3 · Training[\s\S]*1 member · 0 teams[\s\S]*Fiona/);
 assert.doesNotMatch(shopOverview,/Aaron|Bella|Dana|Evan|Edit membership|Add team/);
 const switchShop=id=>b.events.click({target:{closest:()=>({dataset:{action:'shop-switch',id}})}});
 switchShop('S-4');
 const shopHtml=b.get('shop-content').innerHTML;
 assert.match(b.get('shop-tabs').innerHTML,/class="orbat-tab selected" aria-pressed="true" data-action="shop-switch" data-id="S-4"/);
 assert.doesNotMatch(shopHtml,/Fiona|S-3 · Training|View shop roster/);
 assert.match(shopHtml,/Department staff \/ no team[\s\S]*Liam[\s\S]*Department Head[\s\S]*Evan[\s\S]*<h3>Textures<\/h3>[\s\S]*Zelda[\s\S]*Xavier[\s\S]*Yvonne[\s\S]*Aaron[\s\S]*Bella[\s\S]*<h3>Coding<\/h3>[\s\S]*Charlie[\s\S]*Dana[\s\S]*Yvonne/);
 assert.equal((shopHtml.match(/>Yvonne /g)||[]).length,2);
 assert.match(shopHtml,/shop-title-head">Department Head<\/span>/);
 assert.match(shopHtml,/shop-title-lead">team LEAD<\/span>/);
 assert.match(shopHtml,/shop-title-lead">&lt;Lead Coder&gt;<\/span>/);
 assert.match(shopHtml,/muted small">· Leadership training<\/span>/);
 assert.doesNotMatch(shopHtml,/<Lead Coder>/);
 assert.equal(b.get('nav-dashboard').hidden,true);
 switchShop('S-3');assert.match(b.get('shop-content').innerHTML,/Fiona/);assert.doesNotMatch(b.get('shop-content').innerHTML,/Zelda|Textures/);
 const trainingDetail=b.get('shop-content').innerHTML;
 switchShop('unknown');assert.equal(b.get('shop-content').innerHTML,trainingDetail);
 switchShop('');assert.match(b.get('shop-content').innerHTML,/shop-overview-card/);assert.doesNotMatch(b.get('shop-content').innerHTML,/Aaron|Bella|Dana|Evan/);
 // Authorized editing controls appear only within the selected detail and the detail survives a data refresh.
 let commandApi;
 b=await boot({data:{...shopData,access:{...shopData.access,s_shop_lead:true}},commandFactory:api=>{commandApi=api;return {reset(){},loadInbox(){},shopControls:s=>'<button>Add team '+s.id+'</button>',teamControls:(s,t)=>'<button>Edit team '+t.id+'</button>',membershipButton:p=>'<button>Edit membership '+p.id+'</button>'};}});
 b.go('shops');assert.doesNotMatch(b.get('live-content').innerHTML,/Add team|Edit team|Edit membership/);
 switchShop('S-4');assert.match(b.get('shop-content').innerHTML,/Add team S-4/);assert.match(b.get('shop-content').innerHTML,/Edit team textures/);assert.match(b.get('shop-content').innerHTML,/Edit membership y/);assert.doesNotMatch(b.get('shop-content').innerHTML,/Fiona|Add team S-3/);
 await commandApi.refresh();assert.match(b.get('live-content').innerHTML,/Add team S-4/);assert.doesNotMatch(b.get('live-content').innerHTML,/shop-overview-card/);
 b.go('shops');assert.match(b.get('live-content').innerHTML,/shop-overview-card/);


 // Each shop uses its configured title order and overview visibility, not inferred seniority.
 const configured={...shopData,shop_members:shopData.shop_members.map(m=>m.personnel_id==='a'?{...m,title:'Texturer'}:m),
  shop_titles:['Texturer','Lead Artist','Head Texturer','team LEAD','<Lead Coder>','Coder','Department Head','Staff'].map((name,i)=>({id:'title-'+i,shop_id:'S-4',name,sort_order:i+1,show_on_overview:['Texturer','Lead Artist','<Lead Coder>','Department Head'].includes(name)}))};
 b=await boot({data:configured});b.go('shops');
 const customOverview=b.get('live-content').innerHTML;
 assert.match(customOverview,/Aaron[\s\S]*Bella[\s\S]*Xavier/);
 assert.doesNotMatch(customOverview,/Zelda|Yvonne/);
 assert.match(customOverview,/shop-title-lead">Texturer<\/span>/);
 switchShop('S-4');
 const customDetail=b.get('shop-content').innerHTML;
 assert.match(customDetail,/<h3>Textures<\/h3>[\s\S]*Aaron[\s\S]*Bella[\s\S]*Xavier[\s\S]*Zelda[\s\S]*Yvonne/);
 assert.match(customDetail,/muted small">· Head Texturer<\/span>/);
 assert.equal(b.get('nav-dashboard').hidden,true);

 const billetLead={...member,access:{...member.access,attendance_leadership:true,attendance_scope_elements:['alpha']}};
 b=await boot({data:billetLead});assert.equal(b.get('nav-attendance').hidden,false);assert.equal(b.get('nav-dashboard').hidden,true);assert.equal(b.get('nav-roles').hidden,true);assert.equal(b.get('nav-training').hidden,true);
 b.go('personnel');assert.doesNotMatch(b.get('live-content').innerHTML,/data-action="edit-person"/);
 const lead={...member,access:{administrator:false,leadership:true,scope_elements:['alpha'],scope_roots:['alpha']},personnel:[{...member.personnel[0],can_manage:true},{id:'outside',name:'Out of scope',status:'Active',personnel_number:'4444',rank:'Trooper',can_manage:false}]};
 b=await boot({data:lead});
 assert.equal(b.get('nav-dashboard').hidden,false);
 assert.equal(b.get('nav-roles').hidden,true);
 b.go('dashboard');assert.match(b.get('live-content').innerHTML,/0001/);assert.doesNotMatch(b.get('live-content').innerHTML,/4444/);
 b.go('personnel');assert.match(b.get('live-content').innerHTML,/4444/);
 assert.equal((b.get('live-content').innerHTML.match(/data-action="edit-person"/g)||[]).length,1);
 // Directory combines assignment and billet without altering organization or rank ordering.
 const labels={...snapshot,elements:[...snapshot.elements,
  {id:'grey',parent_id:'sob',name:'Grey Company',kind:'company'},
  {id:'sierra',parent_id:'grey',name:'Sierra Platoon',kind:'platoon'},
  {id:'sierraHQ',parent_id:'sierra',name:'Platoon HQ',kind:'headquarters'},
  {id:'sierraSquad',parent_id:'sierra',name:'Squad 1',kind:'squad'},
  {id:'greyWarden',parent_id:'grey',name:'Warden',kind:'warden'},
  {id:'greyHQ',parent_id:'grey',name:'Company HQ',kind:'headquarters'},
  {id:'brigadeHQ',parent_id:'sob',name:'Brigade HQ',kind:'headquarters'},
  {id:'det',parent_id:'sierra',name:'Recon',kind:'detachment'}],
  billet_slots:[...snapshot.billet_slots,
  {id:'pc',element_id:'sierraHQ',title:'Platoon CO'},
  {id:'sq',element_id:'sierraSquad',title:'Squad Lead'},
  {id:'sq2',element_id:'sierraSquad',title:'2IC'},
  {id:'w',element_id:'greyWarden',title:'Section Lead'},
  {id:'cc',element_id:'greyHQ',title:'Company CO'},
  {id:'bc',element_id:'brigadeHQ',title:'Brigade Commander'},
  ...['Brigade Advisor','Brigade S-Shop Commander','Brigade NCOIC','Brigade XO'].map((title,i)=>({id:'brigade'+i,element_id:'brigadeHQ',title,seat_number:1})),
  {id:'detlead',element_id:'det',title:'Lead'}],
  personnel:[...snapshot.personnel,...[
  ['pc','Major'],['sq','Sergeant'],['sq2','Corporal'],['w','Sergeant'],
  ['cc','Captain'],['bc','Brigade Commander'],['detlead','Trooper']
  ].map(([id,rank],i)=>({id,name:'Test '+id,rank,status:'Active',personnel_number:'10'+i,operation_count:12,billet_slot_id:id})),
  {id:'reserve',name:'Reserve Test',rank:'Trooper',status:'Reserve'},
  {id:'unbilleted',name:'New Test',rank:'Recruit',status:'Active'}]};
 b=await boot({data:labels});b.go('orbat');assert.match(b.get('live-content').innerHTML,/Brigade Commander[\s\S]*Brigade XO[\s\S]*Brigade NCOIC[\s\S]*Brigade S-Shop Commander[\s\S]*Brigade Advisor/);b.go('personnel');
 const directory=b.get('live-content').innerHTML;
 assert.doesNotMatch(directory,/<th>Billet<\/th>/);
 for(const expected of ['Alpha Platoon CO','Sierra Platoon CO','Sierra Squad 1 Lead','Sierra Squad 1 2IC','Grey Warden Section Lead','Grey Company CO','Brigade Commander','Sierra Recon Lead','Reserves','Unbilleted']){
  assert.ok(directory.includes('>'+expected+'</td>'),expected);
 }
 assert.match(directory,/Test bc[\s\S]*Test pc[\s\S]*Test cc/);
 assert.match(directory,/>12<\/td>/);
 b.events.input({target:{id:'live-search',value:'Sierra Squad 1 Lead'}});
 assert.match(b.get('live-personnel-results').innerHTML,/Test sq<\/strong>/);
 assert.doesNotMatch(b.get('live-personnel-results').innerHTML,/Test sq2/);
 b.events.input({target:{id:'live-search',value:'Grey Company'}});
 assert.match(b.get('live-personnel-results').innerHTML,/Test pc/);
 b=await boot({error:{message:'denied'}});
 assert.equal(b.get('live-navigation').hidden,true);
 assert.match(b.get('live-content').innerHTML,/No live data was loaded/);
 b=await boot({user:null});
 assert.deepEqual(b.calls,[]);
 let resolve;
 b=await boot({pending:new Promise(r=>resolve=r)});
 b.signOutEvent();resolve({data:snapshot,error:null});await ready();
 assert.equal(b.get('live-navigation').hidden,true);
 assert.match(b.get('live-content').innerHTML,/session has ended/);
 console.log('PASS: live directory isolated from demo, RPC-only reads, tree, vacancy, escaped names, S-Shop overview, isolated detail, unique member count, configurable title priority and overview visibility, saved team order, search, archive filter, denied access and sign-out race.');
})().catch(e=>{console.error(e);process.exitCode=1;});


'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../assets/js/live-disciplinary.js'),'utf8');
const nodes=new Map(), events={}, calls=[], uploaded=[];
function node(id){if(!nodes.has(id))nodes.set(id,{id,value:'',innerHTML:'',textContent:'',files:[],options:[],focus(){},querySelector(){return null}});return nodes.get(id);}
const content={innerHTML:''};
let snap={access:{self:'a'},personnel:[{id:'a',name:'Alice',personnel_number:'0001'},{id:'b',name:'Bob',personnel_number:'0002',commando_number:'19'}]},lead=false;
const window={alert(){}};
const sample={id:'case',da_number:1,personnel_id:'a',name:'Alice',personnel_number:'0001',level:2,rule_section:'general-rules',rule_reference:'3',description:'<script>bad</script>',outcome:'Written warning',evidence_links:['https://example.com/evidence','javascript:alert(1)'],files:[{path:'case/file',name:'proof.png'}],recorded_at:'2026-12-31'};
let count=0;
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets/js/personnel-autocomplete.js'),'utf8')+'\n'+src,{window,document:{getElementById:node,addEventListener(t,f){events[t]=f;}},URL,crypto:{randomUUID:()=>String(++count).padStart(36,'0')},setTimeout});
const da=window.SOBDisciplinary({getSnapshot:()=>snap,content,esc:x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),rpc:async(action,data)=>{
 calls.push({action,data});if(action==='access')return {leadership:lead};if(action==='create')return {saved:true,id:'case',da_number:2};return {cases:[sample]};
},storage:{upload:async(p,f)=>uploaded.push({p,f}),download:async()=>{throw Error('denied');}}});

const searchPicker=(id,q)=>{const input=node(id+'-search');input.value=q;input.oninput();return node(id+'-suggestions').innerHTML;};
const choosePicker=(id,pid)=>node(id+'-suggestions').onclick({target:{closest:()=>({dataset:{personnelChoice:pid}})}});
(async()=>{
 await da.access();assert.equal(da.hasLeadership(),false);
 const before=calls.length;assert.equal(await da.dossier('b'),'');assert.equal(calls.length,before);
 const own=await da.dossier('a');assert.match(own,/DA-000001/);assert.match(own,/&lt;script>/);assert.doesNotMatch(own,/javascript:/);
 assert.match(own,/data-da-download/);assert.doesNotMatch(own,/data-da-attach/);
 await da.open();assert.equal(content.innerHTML,'');
 lead=true;await da.access();await da.open();assert.match(content.innerHTML,/Find personnel/);assert.match(content.innerHTML,/Rule number/);assert.match(content.innerHTML,/da-images/);assert.match(content.innerHTML,/sob-constitution/);
 assert.doesNotMatch(content.innerHTML,/<select id="da-person"/);assert.match(content.innerHTML,/role="combobox"/);
 const search=q=>searchPicker('da-person',q);
 const pick=id=>choosePicker('da-person',id);
 assert.match(search('BO'),/Bob/);assert.doesNotMatch(search('BO'),/Alice/);
 assert.match(search('0001'),/Alice/);
 assert.match(search('19'),/Bob/);assert.doesNotMatch(search('19'),/Alice/);
 assert.match(search('unknown'),/No matching personnel/);
 search('');assert.equal(node('da-person-suggestions').hidden,true);
 search('Bob');pick('b');assert.match(node('da-person-status').textContent,/Selected: Bob/);
node('da-level').value='3';node('da-section').value='leadership-rules';node('da-rule').value='1';node('da-description').value='Example description';node('da-outcome').value='Example result';node('da-links').value='javascript:alert(1)';
 const submit={target:{id:'da-form',querySelector:()=>({}),reset(){}},preventDefault(){}};
 await events.submit(submit);assert.equal(calls.filter(x=>x.action==='create').length,0);
 node('da-links').value='https://example.com/image';
 search('Alice');await events.submit(submit);assert.equal(calls.filter(x=>x.action==='create').length,0);assert.match(node('da-message').textContent,/Choose a member/);
 pick('a');search('');
 assert.equal(node('da-person').value,'');
 await events.submit(submit);assert.equal(calls.filter(x=>x.action==='create').length,0);
 search('19');await pick('b');
 node('da-images').files=[{name:'test image.png',type:'image/png',size:10}];
 await events.submit(submit);const write=calls.find(x=>x.action==='create');assert.equal(write.data.personnel_id,'b');assert.equal(write.data.level,3);assert.equal(write.data.rule_section,'leadership-rules');assert.equal(write.data.outcome,'Example result');assert.equal(uploaded.length,1);assert.match(uploaded[0].p,/^case\/.*_test_image.png$/);
 assert.match(node('da-message').textContent,/DA-000002 saved/);assert.equal(node('da-person-suggestions').hidden,true);assert.equal(node('da-person-search').value,'');assert.match(node('da-register-list').innerHTML,/data-da-attach/);
 assert.match(await da.dossier('b'),/Disciplinary actions/);
 da.clear();snap=null;assert.equal(await da.dossier('a'),'');
 console.log('PASS: DA leadership gate, subject-only dossier, search-first selection, explicit selection and cleared stale identity, rule links, escaped private records, evidence validation/upload, and logout cleanup.');
})().catch(e=>{console.error(e);process.exitCode=1;});

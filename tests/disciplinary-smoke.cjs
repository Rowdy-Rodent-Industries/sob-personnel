'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../assets/js/live-disciplinary.js'),'utf8');
const nodes=new Map(), events={}, calls=[], uploaded=[];
function node(id){if(!nodes.has(id))nodes.set(id,{id,value:'',innerHTML:'',textContent:'',files:[],options:[]});return nodes.get(id);}
const content={innerHTML:''};
let snap={access:{self:'a'},personnel:[{id:'a',name:'Alice',personnel_number:'0001'},{id:'b',name:'Bob',personnel_number:'0002',commando_number:'19'}]},lead=false;
const window={alert(){}};
const sample={id:'case',da_number:1,personnel_id:'a',name:'Alice',personnel_number:'0001',level:2,rule_section:'general-rules',rule_reference:'3',description:'<script>bad</script>',outcome:'Written warning',evidence_links:['https://example.com/evidence','javascript:alert(1)'],files:[{path:'case/file',name:'proof.png'}],recorded_at:'2026-12-31'};
let count=0;
vm.runInNewContext(src,{window,document:{getElementById:node,addEventListener(t,f){events[t]=f;}},URL,crypto:{randomUUID:()=>String(++count).padStart(36,'0')},setTimeout});
const da=window.SOBDisciplinary({getSnapshot:()=>snap,content,esc:x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),rpc:async(action,data)=>{
 calls.push({action,data});if(action==='access')return {leadership:lead};if(action==='create')return {saved:true,id:'case',da_number:2};return {cases:[sample]};
},storage:{upload:async(p,f)=>uploaded.push({p,f}),download:async()=>{throw Error('denied');}}});
(async()=>{
 await da.access();assert.equal(da.hasLeadership(),false);
 const before=calls.length;assert.equal(await da.dossier('b'),'');assert.equal(calls.length,before);
 const own=await da.dossier('a');assert.match(own,/DA-000001/);assert.match(own,/&lt;script>/);assert.doesNotMatch(own,/javascript:/);
 assert.match(own,/data-da-download/);assert.doesNotMatch(own,/data-da-attach/);
 await da.open();assert.equal(content.innerHTML,'');
 lead=true;await da.access();await da.open();assert.match(content.innerHTML,/Find personnel/);assert.match(content.innerHTML,/Rule number/);assert.match(content.innerHTML,/da-images/);assert.match(content.innerHTML,/sob-constitution/);
 events.input({target:{id:'da-person-search',value:'19'}});assert.match(node('da-person').innerHTML,/Bob/);assert.doesNotMatch(node('da-person').innerHTML,/Alice/);
 node('da-person').value='b';node('da-level').value='3';node('da-section').value='leadership-rules';node('da-rule').value='1';node('da-description').value='Example description';node('da-outcome').value='Example result';node('da-links').value='javascript:alert(1)';
 const submit={target:{id:'da-form',querySelector:()=>({}),reset(){}},preventDefault(){}};
 await events.submit(submit);assert.equal(calls.filter(x=>x.action==='create').length,0);
 node('da-links').value='https://example.com/image';node('da-images').files=[{name:'test image.png',type:'image/png',size:10}];
 await events.submit(submit);const write=calls.find(x=>x.action==='create');assert.equal(write.data.personnel_id,'b');assert.equal(write.data.level,3);assert.equal(write.data.rule_section,'leadership-rules');assert.equal(write.data.outcome,'Example result');assert.equal(uploaded.length,1);assert.match(uploaded[0].p,/^case\/.*_test_image.png$/);
 assert.match(node('da-message').textContent,/DA-000002 saved/);assert.match(node('da-register-list').innerHTML,/data-da-attach/);
 assert.match(await da.dossier('b'),/Disciplinary actions/);
 da.clear();snap=null;assert.equal(await da.dossier('a'),'');
 console.log('PASS: DA leadership gate, subject-only dossier, searchable selection, rule links, escaped private records, evidence validation/upload, and logout cleanup.');
})().catch(e=>{console.error(e);process.exitCode=1;});

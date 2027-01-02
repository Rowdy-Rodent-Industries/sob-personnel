'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../assets/js/applicant.js'),'utf8');
const ready=()=>new Promise(r=>setImmediate(r));
async function boot(state='Applicant',application=null){
 const calls=[],events={},nodes=new Map(),content={innerHTML:'',addEventListener(n,f){events[n]=f;}};
 const get=id=>{if(id==='application-content')return content;if(!nodes.has(id))nodes.set(id,{elements:[],textContent:''});return nodes.get(id);};
 const data={state,application,companies:[{id:'grey',name:'Grey',weekday:0,time:'19:00'},{id:'arca',name:'Arca',weekday:6,time:'13:00'},{id:'kilo',name:'Kilo',weekday:5,time:'18:00'}],training:[{spec:'ARC',name:'Basic Training 1',category:'Basic Training'},{spec:'ARC',name:'VCT',category:'Specialization'},{spec:'ARC',name:'ARC training',category:'Specialization'}],catalog:[]};
 const window={SOB_SUPABASE_CONFIG:{},sessionStorage:{},supabase:{createClient:()=>({auth:{onAuthStateChange(){},getUser:async()=>({data:{user:{identities:[{provider:'discord'}]}}})},rpc:async(name,{p_action,p_data})=>{calls.push([p_action,p_data]);return {data:p_action==='intake'?data:p_action==='submit'?{saved:true,reference:'abc123def456'}:{available:true}};}})}};
 vm.runInNewContext(source,{document:{getElementById:get},window,Date,Intl});
 await ready();
 const click=kind=>events.click({target:{closest:()=>({dataset:{kind}})}});
 const submit=async fields=>{get('apply-form').elements=Object.entries(fields).map(([name,value])=>({name,value}));events.submit({target:{id:'apply-form'},preventDefault(){}});await ready();};
 return {content,calls,click,submit};
}
(async()=>{
 let a=await boot();assert.match(a.content.innerHTML,/Apply as a new member/);assert.match(a.content.innerHTML,/Existing \/ returning member/);
 a.click('New');assert.match(a.content.innerHTML,/Friday · Kilo[\s\S]*Saturday · Arca[\s\S]*Sunday · Grey/);
 await a.submit({name:'New',number:'1234',company:'kilo',spec:'ARC'});assert.equal(a.calls.at(-1)[1].kind,'New');assert.match(a.content.innerHTML,/Kilo[\s\S]*Arca[\s\S]*Grey/);
 await a.submit({});assert.match(a.content.innerHTML,/Complete specialization training/);assert.match(a.content.innerHTML,/ARC training/);assert.doesNotMatch(a.content.innerHTML,/VCT/);
 a=await boot();a.click('Returning');assert.match(a.content.innerHTML,/Replacement name/);assert.match(a.content.innerHTML,/Replacement Clone ID/);await a.submit({name:'Existing',number:'4321',new_name:'ReturningName',new_number:'0123',details:'Link my existing dossier'});assert.equal(a.calls.at(-1)[1].kind,'Returning');assert.equal(a.calls.at(-1)[1].name,'Existing');assert.equal(a.calls.at(-1)[1].new_name,'ReturningName');assert.equal(a.calls.at(-1)[1].new_number,'0123');assert.match(a.content.innerHTML,/abc123def456/);assert.match(a.content.innerHTML,/Application submitted — awaiting review/);assert.match(a.content.innerHTML,/class="application-return"/);
 a=await boot('Returning');assert.doesNotMatch(a.content.innerHTML,/Apply as a new member/);assert.match(a.content.innerHTML,/Existing \/ returning member/);
 a=await boot('Applicant',{kind:'Returning',state:'Pending',reference:'abc123def456'});assert.match(a.content.innerHTML,/abc123def456/);assert.doesNotMatch(a.content.innerHTML,/data-kind=/);
 console.log('PASS: new and existing-member intake, Friday-Sunday order, VCT removed from progression, command verification reference and pending state.');
})().catch(e=>{console.error(e);process.exitCode=1;});



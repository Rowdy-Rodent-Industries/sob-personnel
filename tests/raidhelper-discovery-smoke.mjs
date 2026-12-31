import assert from 'node:assert/strict';
import {readTemplates,pickOperations,fetchPosted,discover} from '../integration/discover-raidhelper.mjs';
const now=new Date('2027-01-01T18:00:00Z');
const map={Friday:'Kilo-template',Saturday:'Arca-template',Sunday:'Grey-template'};
const event=(n,templateId,date)=>({id:String(222222222222222220n+BigInt(n)),templateId,startTime:Date.parse(date)/1000,title:'PRIVATE TITLE',leaderId:'123456789012345678'});
const rows=[
  event(1,map.Friday,'2027-01-01T23:00:00Z'),
  event(2,map.Saturday,'2027-01-02T18:00:00Z'),
  event(3,map.Sunday,'2027-01-04T00:00:00Z'),
  event(4,'training','2027-01-01T23:00:00Z'),
  event(5,map.Friday,'2027-01-01T22:00:00Z'),
  event(6,map.Friday,'2027-01-02T18:00:00Z'),
  event(7,map.Friday,'2026-12-25T23:00:00Z')
];
assert.deepEqual(readTemplates(JSON.stringify(map)),map);
assert.throws(()=>readTemplates('{"Friday":"only"}'),/three different/);
assert.deepEqual(pickOperations(rows,map,now).selected.map(x=>x.date),['2027-01-01','2027-01-02','2027-01-03']);
assert.equal(pickOperations(rows,null,now).selected.length,0);
assert.deepEqual(pickOperations([...rows,event(8,map.Friday,'2027-01-01T23:00:00Z')],map,now).ambiguous,['2027-01-01']);
assert.equal(pickOperations([rows[0],rows[0]],map,now).selected.length,1);
assert.equal(pickOperations([event(1,map.Friday,'2027-07-02T22:00:00Z')],map,new Date('2027-07-02T12:00:00Z')).selected.length,1);
let pages=0;
const fetcher=async(url,opts)=>{
 assert.equal(url,'https://raid-helper.xyz/api/v4/servers/123456789012345678/events');
 assert.equal(opts.headers.Authorization,'test-server-key');assert.equal(opts.headers.IncludeSignUps,'false');
 pages++;return {ok:true,json:async()=>({pages:2,currentPage:Number(opts.headers.Page),postedEvents:pages===1?[rows[0]]:rows.slice(1)})};
};
const opts={origin:'https://raid-helper.xyz',guild:'123456789012345678',key:'test-server-key',fetcher,now};
assert.equal((await fetchPosted(opts)).length,rows.length);
const calls=[],logs=[];
const single=async()=>({ok:true,json:async()=>({pages:1,currentPage:1,postedEvents:rows})});
await discover({...opts,fetcher:single,log:s=>logs.push(s),rpc:async()=>assert.fail('preview must not write'),validateDetail:async()=>assert.fail('preview must not read signups')});
assert.match(logs.join(' '),/Friday 18:00 · template Kilo-template/);
assert.match(logs.join(' '),/Posted event: 2027-01-01 Friday 17:00 ET · template Kilo-template/);
assert.doesNotMatch(logs.join(' '),/PRIVATE TITLE|123456789012345678|test-server-key/);
await discover({...opts,fetcher:single,templates:JSON.stringify(map),log:()=>{},validateDetail:async e=>calls.push(e.date),
 rpc:async(action,data)=>{if(action==='discovery_state')return {dates:['2027-01-01']};assert.equal(action,'discover');assert.equal(data.events.length,1);return {saved:true,attached:1,existing:0,deferred:0,skipped:0};}});
assert.deepEqual(calls,['2027-01-01']);
await assert.rejects(()=>fetchPosted({...opts,fetcher:async()=>({ok:true,json:async()=>({pages:2,currentPage:2,postedEvents:[]})})}),/incomplete/);
console.log('PASS: template allowlist, ET/DST schedule, duplicates, pagination, preview privacy, no preview writes, and date-state-gated attachment.');

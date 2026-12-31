const assert=require('node:assert/strict'),{webcrypto}=require('node:crypto');
(async()=>{
 const {commands,commandInput,safeChoices,notificationMessage,publicError,verifySignature,verifyWorkerSignature}=await import('../integration/discord/commands.mjs');
 const guild='100000000000000001',app='100000000000000002',actor='100000000000000003',id='100000000000000004';
 const interaction=(name,options,type=2)=>({type,id,guild_id:guild,application_id:app,member:{user:{id:actor}},data:{name,options}});
 const value=(name,value,focused=false)=>({type:3,name,value,focused});
 const sub=(name,options)=>({type:1,name,options});
 assert.deepEqual(commands.map(c=>c.name),['reserves','training','ftx','exam','promote','billet','award']);
 let r=commandInput(interaction('reserves',[sub('request',[value('reason','Private request')])]),guild,app);
 assert.equal(r.discord_id,actor);assert.equal(r.reason,'Private request');
 for(const cmd of ['training','ftx','exam']){
  r=commandInput(interaction(cmd,[sub('log',[value('member','0001'),value('catalog','test'),value('result','Passed')])]),guild,app);assert.equal(r.member,'0001');assert.equal(r.result,'Passed');
 }
 assert.equal(commandInput(interaction('exam',[sub('log',[value('member','0001'),value('catalog','commando-exam'),value('commando','19')])]),guild,app).commando,'19');
 for(const [cmd,opt] of [['promote','rank'],['billet','slot'],['award','catalog']])assert.equal(commandInput(interaction(cmd,[value('member','0001'),value(opt,'selected')]),guild,app)[opt],'selected');
 assert.throws(()=>commandInput({...interaction('award',[value('member','0001'),value('catalog','one')]),guild_id:'wrong'},guild,app),/only available/);
 assert.throws(()=>commandInput(interaction('award',[value('member','1'),value('catalog','one')]),guild,app),/search results/);
 assert.throws(()=>commandInput(interaction('award',[value('member','0001'),value('catalog','one'),value('discord_id','forged')]),guild,app),/Invalid/);
 assert.throws(()=>commandInput(interaction('exam',[sub('log',[value('member','0001'),value('catalog','commando-exam'),value('commando','0019')])]),guild,app));
 r=commandInput(interaction('training',[sub('log',[value('member','alice',true)])],4),guild,app);assert.equal(r.query,'alice');assert.equal(r.field,'member');
 assert.equal(safeChoices(Array.from({length:35},(_,i)=>({name:'Member '+i,value:String(i)}))).length,25);
 const m=notificationMessage({id:'12',title:'Training logged',body:'@everyone',created_at:'2026-12-31T00:00:00Z'});assert.deepEqual(m.allowed_mentions,{parse:[]});assert.equal(m.enforce_nonce,true);assert.equal(m.nonce,'12');assert.equal(publicError(Error('postgres internal details')).includes('postgres'),false);
 const pair=await webcrypto.subtle.generateKey('Ed25519',true,['sign','verify']);
 const key=Buffer.from(await webcrypto.subtle.exportKey('raw',pair.publicKey)).toString('hex');
 const stamp=String(Math.floor(Date.now()/1000)),raw='{"type":1}';
 const sig=Buffer.from(await webcrypto.subtle.sign('Ed25519',pair.privateKey,new TextEncoder().encode(stamp+raw))).toString('hex');
 assert.equal(await verifySignature(key,sig,stamp,raw,Date.now(),webcrypto.subtle),true);
 assert.equal(await verifySignature(key,sig,stamp,'{"type":2}',Date.now(),webcrypto.subtle),false);
 assert.equal(await verifySignature(key,sig,stamp,raw,Date.now()+600000,webcrypto.subtle),false);
 assert.equal(await verifySignature(key,'00',stamp,raw,Date.now(),webcrypto.subtle),false);
 const workerSecret='test-only-worker-key-'.repeat(3);
 const macKey=await webcrypto.subtle.importKey('raw',new TextEncoder().encode(workerSecret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const mac=Buffer.from(await webcrypto.subtle.sign('HMAC',macKey,new TextEncoder().encode('sob-discord-delivery:'+stamp))).toString('hex');
 assert.equal(await verifyWorkerSignature(workerSecret,mac,stamp,Date.now(),webcrypto.subtle),true);
 assert.equal(await verifyWorkerSignature(workerSecret,mac,stamp,Date.now()+300000,webcrypto.subtle),false);
 assert.equal(await verifyWorkerSignature('different-test-worker-key-'.repeat(3),mac,stamp,Date.now(),webcrypto.subtle),false);
 console.log('PASS: seven guild slash commands, autocomplete, original actor identity, private errors, safe notifications, signature validation and replay window.');
})().catch(e=>{console.error(e);process.exitCode=1;});

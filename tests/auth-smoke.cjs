// Test the auth shell and browser SDK contract without a live Discord account.
// Run: node tests/auth-smoke.cjs
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const root=path.resolve(__dirname,'..');
const configSource=fs.readFileSync(path.join(root,'assets/js/supabase-config.js'),'utf8');
const authSource=fs.readFileSync(path.join(root,'assets/js/supabase-auth.js'),'utf8');
const index=fs.readFileSync(path.join(root,'index.html'),'utf8');
const demo=fs.readFileSync(path.join(root,'demo.html'),'utf8');
const redirect='https://rowdy-rodent-industries.github.io/sob-personnel/';
const ready=()=>new Promise(resolve=>setImmediate(resolve));

async function boot({session=null,user=null,sessionError=null,oauthError=null,verifyError=null,sdk=true,url=redirect}={}) {
  const elements=new Map(), calls=[];
  const get=id=>{
    if (!elements.has(id)) elements.set(id,{id,textContent:'',dataset:{},hidden:false,disabled:false,handlers:{},
      addEventListener(event,fn){this.handlers[event]=fn;}});
    return elements.get(id);
  };
  let stateChange;
  const window={
    location:{href:url},sessionStorage:{},history:{replaceState(a,b,destination){calls.push(['clean',destination]);}},
    supabase:sdk?{createClient(url,key,options){calls.push(['createClient',url,key,options]);return {
      auth:{
        onAuthStateChange(fn){stateChange=fn;},
        async getSession(){calls.push(['session']);return {data:{session},error:sessionError};},
        async getUser(){calls.push(['verify']);return {data:{user},error:verifyError};},
        async signInWithOAuth(options){calls.push(['oauth',options]);return {error:oauthError};},
        async signOut(options){calls.push(['logout',options]);stateChange?.('SIGNED_OUT');return {error:null};}
      }
    };}}:null
  };
  const ctx=vm.createContext({window,document:{getElementById:get},URL,URLSearchParams});
  vm.runInContext(configSource,ctx);
  vm.runInContext(authSource,ctx);
  await ready();
  return {window,calls,get};
}

(async()=>{
  assert.match(index,/supabase-js@2\.121\.0/);
  assert.doesNotMatch(index,/assets\/js\/(?:app|data|events)\.js/);
  assert.match(demo,/assets\/js\/app\.js/);
  assert.doesNotMatch(demo,/supabase-auth\.js/);

  let b=await boot();
  assert.equal(b.get('auth-status').textContent,'Ready to sign in.');
  assert.equal(b.get('discord-sign-in').disabled,false);
  assert.equal(b.calls[0][3].auth.flowType,'pkce');
  assert.equal(b.calls[0][3].auth.detectSessionInUrl,true);
  assert.equal(b.calls[0][3].auth.storage,b.window.sessionStorage);
  assert.match(b.calls[0][2],/^sb_publishable_/);
  await b.get('discord-sign-in').handlers.click();
  const oauth=b.calls.find(x=>x[0]==='oauth')[1];
  assert.equal(oauth.provider,'discord');
  assert.equal(oauth.options.redirectTo,redirect);

  const user={id:'test-supabase-uuid',identities:[{provider:'discord'}],user_metadata:{name:'<img src=x onerror=alert(1)>'}};
  b=await boot({session:{},user,url:redirect+'?code=one-time-code'});
  assert.equal(b.get('auth-status').textContent,'Discord authentication verified.');
  assert.equal(b.get('auth-user').hidden,false);
  assert.equal(b.get('auth-name').textContent,user.user_metadata.name);
  assert.equal(b.get('auth-id').textContent,user.id);
  assert.ok(b.calls.some(x=>x[0]==='verify'));
  assert.ok(b.calls.some(x=>x[0]==='clean'&&!x[1].includes('code')));
  await b.get('discord-sign-out').handlers.click();
  assert.equal(b.calls.find(x=>x[0]==='logout')[1].scope,'local');
  assert.equal(b.get('auth-user').hidden,true);
  assert.equal(b.get('auth-id').textContent,'');

  b=await boot({session:{},user,verifyError:{message:'bad token'}});
  assert.equal(b.get('auth-user').hidden,true);
  assert.match(b.get('auth-status').textContent,/Unable to verify/);
  b=await boot({session:{},user:{...user,identities:[{provider:'email'}]}});
  assert.equal(b.get('auth-user').hidden,true);
  assert.ok(b.calls.some(x=>x[0]==='logout'));
  b=await boot({url:redirect+'?code=expired'});
  assert.equal(b.get('auth-user').hidden,true);
  assert.equal(b.get('auth-status').dataset.kind,'error');
  b=await boot({url:redirect+'?error=access_denied'});
  assert.equal(b.get('auth-status').dataset.kind,'error');
  b=await boot({sdk:false});
  assert.equal(b.get('discord-sign-in').disabled,true);
  assert.match(b.get('auth-status').textContent,/failed to load/);
  b=await boot({oauthError:{message:'provider disabled'}});
  await b.get('discord-sign-in').handlers.click();
  assert.equal(b.get('discord-sign-in').disabled,false);
  assert.equal(b.get('auth-status').dataset.kind,'error');
  console.log('PASS: isolated demo, PKCE configuration, exact redirect, verified Discord identity, escaped text rendering, callback cleanup, local sign-out, invalid session rejection and error handling.');
})().catch(e=>{console.error(e);process.exitCode=1;});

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

async function boot({session=null,user=null,sessionError=null,oauthError=null,verifyError=null,context={state:'Applicant',roles:[]},contextError=null,application=null,applicationError=null,sdk=true,url=redirect}={}) {
  const elements=new Map(), calls=[];
  const get=id=>{
    if (!elements.has(id)) elements.set(id,{id,textContent:'',dataset:{},hidden:false,disabled:false,handlers:{},
      addEventListener(event,fn){this.handlers[event]=fn;}});
    return elements.get(id);
  };
  let stateChange;
  const window={
    location:{href:url,replace(destination){calls.push(['navigate',destination]);}},sessionStorage:{},history:{replaceState(a,b,destination){calls.push(['clean',destination]);}},
    supabase:sdk?{createClient(url,key,options){calls.push(['createClient',url,key,options]);return {
      async rpc(name,args){calls.push(['rpc',name,args]);return name==='sob_recruitment'?{data:{application},error:applicationError}:{data:context,error:contextError};},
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
  assert.doesNotMatch(index,/Supabase account ID|id="auth-id"|id="auth-roles"|demo.html/);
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
  assert.equal(b.get('auth-status').textContent,'Discord authentication and portal access verified.');
  assert.equal(b.get('auth-access').textContent,'Applicant');
  assert.equal(b.get('live-portal-link').hidden,false);
  assert.equal(b.get('live-portal-link').href,'apply.html');
  assert.ok(b.calls.some(x=>x[0]==='navigate'&&x[1]==='apply.html'));
  assert.ok(b.calls.some(x=>x[0]==='rpc'&&x[1]==='sob_get_access_context'));
  assert.equal(b.get('auth-user').hidden,false);
  assert.equal(b.get('auth-name').textContent,user.user_metadata.name);
  assert.ok(b.calls.some(x=>x[0]==='verify'));
  assert.ok(b.calls.some(x=>x[0]==='clean'&&!x[1].includes('code')));
  await b.get('discord-sign-out').handlers.click();
  assert.equal(b.calls.find(x=>x[0]==='logout')[1].scope,'local');
  assert.equal(b.get('auth-user').hidden,true);

  b=await boot({session:{},user,context:{state:'Administrator',roles:[{name:'Administrator',id:'administrator',scope_element_id:null}]}});
  assert.equal(b.get('auth-access').textContent,'Administrator');
  assert.equal(b.get('live-portal-link').hidden,false);
  b=await boot({session:{},user,context:{state:'Member',roles:[{name:'Member',id:'member',scope_element_id:null}]}});
  assert.equal(b.get('live-portal-link').hidden,false);
  b=await boot({session:{},user,context:{state:'Returning',roles:[]}});
  assert.equal(b.get('live-portal-link').hidden,false);
  assert.equal(b.get('live-portal-link').href,'apply.html');
  for(const state of ['Applicant','Returning']){
    b=await boot({session:{},user,context:{state,roles:[]},application:{state:'Pending'}});
    assert.match(b.get('auth-access').textContent,/Application submitted — awaiting review/);
    assert.equal(b.get('live-portal-link').textContent,'View application status');
    assert.equal(b.get('live-portal-link').href,'apply.html');
    assert.match(b.get('auth-access-detail').textContent,/do not need to apply again/);
    assert.equal(b.calls.find(x=>x[1]==='sob_recruitment')[2].p_action,'intake');
  }
  b=await boot({session:{},user,application:{state:'Denied'}});
  assert.equal(b.get('auth-access').textContent,'Applicant');
  b=await boot({session:{},user,applicationError:{message:'unavailable'}});
  assert.equal(b.get('auth-access').textContent,'Applicant');
  b=await boot({session:{},user,contextError:{message:'missing migration'}});
  assert.equal(b.get('auth-access').textContent,'Access not verified');
  assert.equal(b.get('auth-status').dataset.kind,'');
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

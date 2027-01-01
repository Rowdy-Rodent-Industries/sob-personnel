// Supabase Edge Function. Discord sends signed interactions; no bot token or
// database service key is ever delivered to a browser or slash-command caller.
import {commandInput,safeChoices,notificationMessage,publicError,verifySignature,verifyWorkerSignature,verifyGatewaySignature} from './commands.mjs';

const env=(name:string)=>Deno.env.get(name)||'';
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
const snowflake=(s:string)=>/^\d{17,20}$/.test(s);
async function signed(req:Request,raw:string){
 return await verifySignature(env('DISCORD_PUBLIC_KEY'),req.headers.get('x-signature-ed25519')||'',req.headers.get('x-signature-timestamp')||'',raw);
}
async function workerAuthorized(req:Request){
 return await verifyWorkerSignature(env('SOB_DISCORD_WORKER_SECRET'),req.headers.get('x-sob-worker-signature')||'',req.headers.get('x-sob-worker-timestamp')||'');
}
async function rpc(action:string,data:Record<string,unknown>={},gateway=false){
 const key=env('SUPABASE_SERVICE_ROLE_KEY'),url=env('SUPABASE_URL');if(!key||!url)throw Error('Database unavailable');
 const r=await fetch(url+'/rest/v1/rpc/'+(gateway?'sob_discord_gateway':'sob_discord_bot'),{method:'POST',headers:{apikey:key,authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify({p_action:action,p_data:data}),signal:AbortSignal.timeout(10000)});
 const out=await r.json();if(!r.ok)throw Error(typeof out.message==='string'?out.message:'Database request failed');return out;
}
async function patchInteraction(interaction:any,content:string){
 const r=await fetch('https://discord.com/api/v10/webhooks/'+interaction.application_id+'/'+interaction.token+'/messages/@original',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({content,allowed_mentions:{parse:[]}}),signal:AbortSignal.timeout(10000)});
 if(!r.ok)console.error('Discord interaction response failed',r.status);
}
async function execute(interaction:any,input:Record<string,unknown>){
 let message:string;
 try{const r=await rpc('execute',input);if(!r?.saved)throw Error('Save not confirmed');message=r.duplicate?'This interaction was already saved.':input.command==='reserves'?'Reserve request submitted and waiting review.':'Saved successfully in SOB Personnel.';}
 catch(e){message=publicError(e);}
 try{await patchInteraction(interaction,message);}catch{console.error('Discord interaction response unavailable');}
}
async function deliver(){
 const guild=env('DISCORD_GUILD_ID'),channel=env('DISCORD_ACTIVITY_CHANNEL_ID'),token=env('DISCORD_BOT_TOKEN');
 if(!snowflake(guild)||!snowflake(channel)||!token)return json({error:'Notification configuration incomplete'},503);
 const headers={authorization:'Bot '+token,'content-type':'application/json'};
 const channelCheck=await fetch('https://discord.com/api/v10/channels/'+channel,{headers,signal:AbortSignal.timeout(10000)});
 if(!channelCheck.ok||(await channelCheck.json()).guild_id!==guild)return json({error:'Configured channel is not accessible in the SOB guild'},503);
 const batch=await rpc('claim');let sent=0,retried=0;
 for(const item of batch.items||[]){
  let posted=false;
  try{
    const r=await fetch('https://discord.com/api/v10/channels/'+channel+'/messages',{method:'POST',headers,body:JSON.stringify(notificationMessage(item)),signal:AbortSignal.timeout(8000)});posted=r.ok;
  }catch{}
  try{await rpc(posted?'ack':'retry',{id:item.id,lease:batch.lease});posted?sent++:retried++;}catch{console.error('Outbox acknowledgment unavailable');}
 }
 return json({sent,retried});
}
Deno.serve(async (req:Request)=>{
 if(req.method!=='POST')return json({error:'Method not allowed'},405);
 if(await workerAuthorized(req)){try{return await deliver();}catch{return json({error:'Notification delivery unavailable'},503);}}
 const raw=await req.text();if(raw.length>65536)return json({error:'Request too large'},413);
 const gateway=req.headers.has('x-sob-gateway-signature')||req.headers.has('x-sob-gateway-timestamp');
 if(gateway){
  if(!await verifyGatewaySignature(env('SOB_DISCORD_GATEWAY_SECRET'),req.headers.get('x-sob-gateway-signature')||'',req.headers.get('x-sob-gateway-timestamp')||'',raw))return json({error:'Invalid signature'},401);
 }else if(!await signed(req,raw))return json({error:'Invalid signature'},401);
 let interaction;try{interaction=JSON.parse(raw);}catch{return json({error:'Invalid JSON'},400);}
 const app=env('DISCORD_APPLICATION_ID'),guild=env('DISCORD_GUILD_ID');
 if(!snowflake(app)||interaction.application_id!==app)return json({error:'Application mismatch'},401);
 if(interaction.type===1&&!gateway)return json({type:1});
 if(![2,4].includes(interaction.type))return json({error:'Unknown interaction'},400);
 try{
  const input=commandInput(interaction,guild,app);
  if(gateway){
   if(interaction.type===4){let choices=[];try{choices=safeChoices(await rpc('choices',input,true));}catch{}return json({choices});}
   try{const result=await rpc('execute',input,true);if(!result?.saved)throw Error('Save not confirmed');return json(result);}
   catch(e){return json({saved:false,message:publicError(e)},400);}
  }
  if(interaction.type===4){let choices=[];try{choices=safeChoices(await rpc('choices',input));}catch{}return json({type:8,data:{choices}});}
  // Defer before database work; the original ephemeral response is edited on completion.
  EdgeRuntime.waitUntil(execute(interaction,input));
  return json({type:5,data:{flags:64}});
 }catch(e){if(gateway)return interaction.type===4?json({choices:[]}):json({saved:false,message:publicError(e)},400);return interaction.type===4?json({type:8,data:{choices:[]}}):json({type:4,data:{content:publicError(e),flags:64,allowed_mentions:{parse:[]}}});}
});

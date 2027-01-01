// Guild-scoped application commands; Discord authenticates each interaction.
const STRING=3, SUBCOMMAND=1;
const text=(name,description,required=false,autocomplete=false,max_length=100)=>({type:STRING,name,description,required,...(autocomplete?{autocomplete:true}:{}),max_length});
const member=()=>text('member','Search by member name or Clone ID',true,true);
const catalog=kind=>text('catalog','Choose '+kind,true,true);
const result={type:STRING,name:'result',description:'Outcome (defaults to Passed)',required:false,choices:['Passed','Failed','Incomplete'].map(x=>({name:x,value:x}))};
const date=text('date','Completion date YYYY-MM-DD (defaults to today, Eastern time)',false,false,10);
const notes=text('notes','Private record notes (not shown in Discord notifications)',false,false,2000);
const log=(name,kind,extra=[])=>({name,description:'SOB '+kind,options:[{type:SUBCOMMAND,name:'log',description:'Record '+kind,options:[member(),catalog(kind),result,date,notes,...extra]}]});
export const commands=[
 {name:'reserves',description:'Reserve status requests',options:[{type:SUBCOMMAND,name:'request',description:'Request reserve status (requires administrator approval)',options:[text('reason','Private reason for command review',true,false,2000)]}]},
 log('training','training'),
 log('ftx','FTX'),
 log('exam','exam',[text('commando','Optional Commando number for a passed Commando Exam',false,false,3)]),
 {name:'promote',description:'Update a member’s rank',options:[member(),text('rank','Select new rank',true,true)]},
 {name:'billet',description:'Assign a member to an available billet or Unbilleted',options:[member(),text('slot','Search available billet by company, element or role',true,true)]},
 {name:'award',description:'Grant one award to a member',options:[member(),catalog('award'),notes]}
];
const snowflake=x=>typeof x==='string'&&/^[0-9]{17,20}$/.test(x);
export function commandInput(interaction,guild,application){
 if(interaction.guild_id!==guild||interaction.application_id!==application||!snowflake(interaction.member?.user?.id)||!snowflake(interaction.id))throw Error('This command is only available in the SOB server.');
 const cmd=commands.find(c=>c.name===interaction.data?.name);
 if(!cmd)throw Error('Unsupported command.');
 let opts=interaction.data.options||[], schema=cmd.options;
 if(schema[0]?.type===SUBCOMMAND){
  if(opts.length!==1||opts[0].type!==SUBCOMMAND||opts[0].name!==schema[0].name)throw Error('Unsupported subcommand.');
  schema=schema[0].options;opts=opts[0].options||[];
 }
 if(!Array.isArray(opts)||new Set(opts.map(o=>o.name)).size!==opts.length)throw Error('Invalid command options.');
 const input={command:cmd.name,interaction_id:interaction.id,discord_id:interaction.member.user.id};let focused=null;
 for(const opt of opts){
   const def=schema.find(s=>s.name===opt.name);
   if(!def||opt.type!==STRING||typeof opt.value!=='string'||opt.value.length>(def.max_length||100))throw Error('Invalid command option.');
   if(def.choices&&!def.choices.some(x=>x.value===opt.value))throw Error('Invalid result.');
   if(opt.focused){if(interaction.type!==4||!def.autocomplete||focused)throw Error('Invalid search.');focused=opt;}
   input[opt.name]=opt.value;
 }
 if(interaction.type===4){if(!focused)throw Error('No search field.');return {...input,field:focused.name,query:focused.value};}
 if(schema.some(s=>s.required&&!input[s.name]?.trim()))throw Error('Complete all required options.');
 if(input.member&&!/^\d{4}$/.test(input.member))throw Error('Choose a member from the search results.');
 if(input.date&&!/^\d{4}-\d{2}-\d{2}$/.test(input.date))throw Error('Use YYYY-MM-DD for dates.');
 if(input.commando&&!/^\d{2,3}$/.test(input.commando))throw Error('Commando numbers must have two or three digits.');
 return input;
}
export function safeChoices(rows){
 if(!Array.isArray(rows))return [];
 return rows.filter(x=>typeof x?.name==='string'&&typeof x?.value==='string'&&x.value.length>0&&x.value.length<=100).slice(0,25).map(x=>({name:Array.from(x.name).join('').slice(0,100)||x.value,value:x.value}));
}
export function notificationMessage(item){
 return {embeds:[{title:String(item.title).slice(0,256),description:String(item.body).slice(0,4000),timestamp:item.created_at,color:0x4ad6f0}],allowed_mentions:{parse:[]},nonce:String(item.id),enforce_nonce:true};
}
export function publicError(err){
 const message=String(err?.message||'');
 const known=/^(Sign in and link|Current member access|Trainer access|Leadership access|Personnel outside|Billet outside|Billet occupied|Member already|This award is already|Select |Enter |Only current non-reservists|A reserve request is already pending|Record changed|Matching FTX|Warden requires|Commando numbers|Commando number|Complete all required|Use YYYY-MM-DD|Notes limited|Invalid rank|Missing required|Required training|Choose a member|Invalid result|This command is only available|Unsupported command)/i;
 return known.test(message)&&message.length<=250?message:'Unable to save this command. Check your permissions and selections, then try again in the portal.';
}

// Verify the original timestamp plus raw request bytes, before JSON parsing.
export async function verifySignature(key,sig,stamp,raw,now=Date.now(),subtle=crypto.subtle){
 const hex=s=>Uint8Array.from(s.match(/../g)||[],x=>parseInt(x,16));
 if(!/^[0-9a-f]{64}$/i.test(key)||! /^[0-9a-f]{128}$/i.test(sig)||!/^\d{10}$/.test(stamp)||Math.abs(now/1000-Number(stamp))>300)return false;
 try{const publicKey=await subtle.importKey('raw',hex(key),{name:'Ed25519'},false,['verify']);return await subtle.verify('Ed25519',publicKey,hex(sig),new TextEncoder().encode(stamp+raw));}catch{return false;}
}

export async function verifyWorkerSignature(secret,sig,stamp,now=Date.now(),subtle=crypto.subtle){
 if(secret.length<32||! /^[0-9a-f]{64}$/i.test(sig)||!/^\d{10}$/.test(stamp)||Math.abs(now/1000-Number(stamp))>120)return false;
 try{
   const encoder=new TextEncoder(),key=await subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
   const bytes=Uint8Array.from(sig.match(/../g),x=>parseInt(x,16));
   return await subtle.verify('HMAC',key,bytes,encoder.encode('sob-discord-delivery:'+stamp));
 }catch{return false;}
}

// Only the existing gateway bot and Edge runtime share this independent secret.
export async function verifyGatewaySignature(secret,sig,stamp,raw,now=Date.now(),subtle=crypto.subtle){
 if(secret.length<32||!/^[0-9a-f]{64}$/i.test(sig)||!/^\d{10}$/.test(stamp)||Math.abs(now/1000-Number(stamp))>120)return false;
 try{
   const encoder=new TextEncoder(),key=await subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
   return await subtle.verify('HMAC',key,Uint8Array.from(sig.match(/../g),x=>parseInt(x,16)),encoder.encode('sob-discord-gateway:'+stamp+':'+raw));
 }catch{return false;}
}

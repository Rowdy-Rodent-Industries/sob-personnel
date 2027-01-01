// Run once from a trusted machine with Node 22+ and an uncommitted .env file.
import {commands} from './commands.mjs';
if(process.env.SOB_ALLOW_STANDALONE_BULK_REGISTRATION!=='YES')throw Error('Standalone only: this replaces every guild command. Never run against the existing SOB Assistant.');
const {DISCORD_BOT_TOKEN:token,DISCORD_APPLICATION_ID:app,DISCORD_GUILD_ID:guild}=process.env;
if(!token||!/^\d{17,20}$/.test(app||'')||!/^\d{17,20}$/.test(guild||''))throw Error('Set DISCORD_BOT_TOKEN, DISCORD_APPLICATION_ID and DISCORD_GUILD_ID.');
const url='https://discord.com/api/v10/applications/'+app+'/guilds/'+guild+'/commands';
const r=await fetch(url,{method:'PUT',headers:{authorization:'Bot '+token,'content-type':'application/json'},body:JSON.stringify(commands)});
if(!r.ok){console.error('Command registration failed (HTTP '+r.status+'). Check app, guild, token and command schema.');process.exitCode=1;}
else{const result=await r.json();console.log('Registered '+result.length+' guild commands.');}

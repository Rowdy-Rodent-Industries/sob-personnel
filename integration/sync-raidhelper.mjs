// Server-only GitHub Actions / existing bot adapter. No credentials in static JS.
// Attach a Raid-Helper event ID in the portal, then poll its export.
// Reject unknown labels, mismatched dates/guild IDs and malformed snapshots.
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {discover} from './discover-raidhelper.mjs';

const snowflake = x => typeof x==='string' && /^[0-9]{17,20}$/.test(x);
const easternDate = t => {
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(t).map(x=>[x.type,x.value]));
  return p.year+'-'+p.month+'-'+p.day;
};
const valid = new Set(['Signed up','Tentative','Declined','No response']);
const defaults = {
  'signed up':'Signed up','sign up':'Signed up',signup:'Signed up',accepted:'Signed up',attending:'Signed up',present:'Signed up',late:'Signed up',yes:'Signed up',
  tentative:'Tentative',maybe:'Tentative',bench:'Tentative',
  absence:'Declined',absent:'Declined',declined:'Declined',no:'Declined','not attending':'Declined',
  'no response':'No response'
};
// Exact SOB template emoji names; all three companies share the same RSVP rules.
// A reaction never sets actual attendance or changes a member's billet.
const attendingLabels = [
  'Control', 'Alor', 'Jaro', 'Solus', 'Tome',
  'Zulu_Command', 'Zulu_1', 'Zulu_2', 'Zulu_3', 'Zulu_4',
  'Alpha_Command', 'Alpha_1', 'Alpha_2', 'Alpha_3', 'Alpha_4',
  'Sierra_Command', 'Sierra_1', 'Sierra_2', 'Sierra_3', 'Sierra_4',
  'Bravo_Command', 'Bravo_1', 'Bravo_2', 'Bravo_3', 'Bravo_4',
  'Echo_Command', 'Echo_1', 'Echo_2', 'Echo_3', 'Echo_4',
  'Charlie_Command', 'Charlie_1', 'Charlie_2', 'Charlie_3', 'Charlie_4',
  'Warden', 'Reservist', 'Reservists', 'Unbilleted', 'Late'
];
function normalizeLabel(value) {
  if (typeof value !== 'string') return '';
  let label = value.normalize('NFKC').trim().toLowerCase();
  const emoji = label.match(/^<a?:([a-z0-9_]+):[0-9]{17,20}>$/);
  if (emoji) label = emoji[1];
  else if (/^:[a-z0-9_]+:$/.test(label)) label = label.slice(1,-1);
  // Accept equivalent spelling such as Zulu_Command, Zulu Command and ZuluCommand.
  return label.replace(/[\s_-]+/g,'');
}
function buildStatusMap(custom) {
  const map = Object.create(null);
  for (const [k,v] of Object.entries(defaults)) map[normalizeLabel(k)] = v;
  for (const name of attendingLabels) map[normalizeLabel(name)] = 'Signed up';
  for (const [k,v] of Object.entries(custom)) {
    const key = normalizeLabel(k);
    if (!key || !valid.has(v)) throw Error('Invalid configured RSVP status');
    // Protect the unit's explicitly agreed classifications from stale overrides.
    if (Object.hasOwn(map,key) && map[key] !== v) throw Error('Configured RSVP status conflicts with a built-in label');
    map[key] = v;
  }
  return map;
}
function responseFor(signup,map) {
  const lookup = value => map[normalizeLabel(value)];
  // Raid-Helper v4 uses `primary` as row metadata for normal selections,
  // including Absence and Late. It is not an RSVP category.
  const primary = typeof signup.status === 'string' && signup.status.trim().toLowerCase() === 'primary';
  const status = primary ? undefined : lookup(signup.status);
  const chosen = signup.className ?? signup.class_name ?? signup.class;
  const button = lookup(chosen);
  // A supplied but unknown class cannot be treated as attending based on
  // a generic Accepted status. Numeric or primary status metadata can accompany a class.
  if (chosen != null && chosen !== '' && !button) throw Error('Unknown RSVP label; configure RAID_HELPER_STATUS_MAP');
  if (typeof signup.status === 'string' && signup.status.trim() && !primary && !status && !/^\d+$/.test(signup.status.trim())) throw Error('Unknown RSVP label; configure RAID_HELPER_STATUS_MAP');
  if (status === 'No response' || button === 'No response') {
    if ((status && status !== 'No response') || (button && button !== 'No response')) throw Error('Conflicting RSVP labels');
    return 'No response';
  }
  // Explicit absence or tentative status wins over a generic attending class.
  if (status === 'Declined' || button === 'Declined') return 'Declined';
  if (status === 'Tentative' || button === 'Tentative') return 'Tentative';
  if (status === 'Signed up' || button === 'Signed up') return 'Signed up';
  throw Error('Unknown RSVP label; configure RAID_HELPER_STATUS_MAP');
}
function time(value) {
  if(typeof value==='number'||(typeof value==='string'&&/^\d{10,13}$/.test(value))){
    const n=Number(value);return new Date(n<1e12?n*1000:n);
  }
  if(typeof value==='string'&&/(Z|[+-]\d{2}:\d{2})$/.test(value))return new Date(value);
  return new Date(NaN);
}
export function normalize(raw,attachment,guildId,custom={},now=new Date()) {
  const event=raw?.event??raw;
  const id=event?.id??event?.eventId;
  const guild=event?.serverId??event?.guildId??event?.server_id??event?.guild_id;
  if(!snowflake(id)||id!==attachment.event_id)throw Error('Export event ID missing or mismatched');
  if(!snowflake(guild)||guild!==guildId)throw Error('Export guild ID missing or mismatched');
  const start=time(event.startTime??event.start_time??event.startTimestamp??event.timestamp);
  if(!Number.isFinite(+start)||easternDate(start)!==attachment.date)throw Error('Export operation date missing or mismatched');
  const entries=event.signUps??event.signups??event.sign_ups;
  if(!Array.isArray(entries)||entries.length>1500)throw Error('Invalid or incomplete RSVP export');
  const map=buildStatusMap(custom);
  const seen=new Set();
  const rows=entries.map(s=>{
    const discord_id=s.userId??s.user_id??s.discordId??s.discord_id??s.user?.id;
    if(!snowflake(discord_id)||seen.has(discord_id))throw Error('Invalid or duplicate Discord identity');
    seen.add(discord_id);
    return {discord_id,signup:responseFor(s,map)};
  });
  return {event_id:id,date:attachment.date,rows,final:easternDate(now)>attachment.date};
}
async function main(){
  const url=process.env.SUPABASE_URL, key=process.env.SUPABASE_PUBLISHABLE_KEY, secret=process.env.SOB_RAIDHELPER_SYNC_SECRET, guild=process.env.RAID_HELPER_GUILD_ID;
  if(!url||!key||!secret||!snowflake(guild))throw Error('Configure project URL, publishable key, sync secret and Discord server ID first');
  const target=new URL(url);
  if(target.protocol!=='https:'||!target.hostname.endsWith('.supabase.co')||target.pathname!=='/')throw Error('Invalid Supabase project URL');
  if(!/^sb_publishable_/.test(key))throw Error('Use only the Supabase publishable key');
  const origin=process.env.RAID_HELPER_API_ORIGIN||'https://raid-helper.xyz';
  if(!['https://raid-helper.xyz','https://raid-helper.dev'].includes(origin))throw Error('Use an official Raid-Helper API origin');
  const mapping=JSON.parse(process.env.RAID_HELPER_STATUS_MAP||'{}');
  if(!mapping||Array.isArray(mapping)||typeof mapping!=='object')throw Error('Status map must be a JSON object');
  async function rpc(action,data={}){
    const response=await fetch(new URL('/rest/v1/rpc/sob_raidhelper_sync',target),{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify({p_secret:secret,p_action:action,p_data:data})});
    if(!response.ok)throw Error('Database sync rejected: HTTP '+response.status);
    return response.json();
  }
  const fetchDetail=async event=>{
    if(!snowflake(event.event_id))throw Error('Invalid attachment');
    const headers={Accept:'application/json'};
    if(process.env.RAID_HELPER_API_KEY)headers.Authorization=process.env.RAID_HELPER_API_KEY;
    const response=await fetch(origin+'/api/v4/events/'+event.event_id,{headers,redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw Error('Raid-Helper export HTTP '+response.status);
    return response.json();
  };
  let errors=0;
  try{
    await discover({origin,guild,key:process.env.RAID_HELPER_API_KEY,templates:process.env.RAID_HELPER_OPERATION_TEMPLATES,mode:process.env.RAID_HELPER_DISCOVERY_MODE,
      rpc,validateDetail:async attachment=>{
        const raw=await fetchDetail(attachment),event=raw?.event??raw;
        if(event.templateId!==attachment.template_id||+time(event.startTime??event.start_time)!==+new Date(attachment.starts_at))throw Error('Discovered event template or start changed');
        normalize(raw,attachment,guild,mapping);
      }});
  }catch(e){errors++;console.error('Discovery skipped: '+(e instanceof Error?e.message:'unknown error')+'. Existing attached-event import continues.');}
  const batch=await rpc('list');if(!Array.isArray(batch?.events))throw Error('Invalid attached-event list');
  for(const event of batch.events){
    try{
      const raw=await fetchDetail(event);
      const normalized=normalize(raw,event,guild,mapping);
      await rpc('ingest',normalized);
      console.log('Imported operation '+event.date+' ('+normalized.rows.length+' responses; '+(normalized.final?'final':'current')+')');
    }catch(e){errors++;console.error('Operation '+event.date+' skipped: '+(e instanceof Error?e.message:'unknown error'));}
  }
  await rpc('calculate');
  console.log('Compliance refreshed. Attached events: '+batch.events.length+'; failures: '+errors);
  if(errors)process.exitCode=1;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1;});

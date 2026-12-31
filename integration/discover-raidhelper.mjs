// Discover only explicit operation templates, at the agreed Eastern start times.
// Without an allowlist, preview logs metadata only (no title, channel or member IDs).
const schedule = {Friday:'18:00',Saturday:'13:00',Sunday:'19:00'};
const snowflake = value=>typeof value==='string'&&/^[0-9]{17,20}$/.test(value);
const templateId = value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(value);
const eastern = value=>{
  const d=new Date(value);
  if(!Number.isFinite(+d))throw Error('Invalid Raid-Helper event start');
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{
    timeZone:'America/New_York',weekday:'long',year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23'
  }).formatToParts(d).map(x=>[x.type,x.value]));
  return {date:p.year+'-'+p.month+'-'+p.day,day:p.weekday,time:p.hour+':'+p.minute};
};
export function readTemplates(raw){
  if(!raw)return null;
  const m=JSON.parse(raw);
  if(!m||Array.isArray(m)||typeof m!=='object'||Object.keys(m).length!==3||
     !Object.keys(schedule).every(d=>templateId(m[d]))||new Set(Object.values(m)).size!==3)
    throw Error('RAID_HELPER_OPERATION_TEMPLATES requires three different Friday, Saturday and Sunday template IDs');
  return m;
}
export function pickOperations(events,mapping,now=new Date()){
  if(!Array.isArray(events)||events.length>10000)throw Error('Invalid posted-event list');
  const candidates=new Map(),preview=new Map(),seen=new Set(),observed=[];
  let invalid=0;
  const today=eastern(now).date;
  for(const event of events){
    if(!event||!snowflake(event.id)||!templateId(event.templateId)||typeof event.startTime!=='number'||!Number.isSafeInteger(event.startTime)){invalid++;continue;}
    const stamp=new Date(event.startTime*1000);
    if(!Number.isFinite(+stamp)){invalid++;continue;}
    const e=eastern(stamp);
    if(Math.abs(+stamp-+now)>22*86400000)continue;
    observed.push({date:e.date,day:e.day,time:e.time,template:event.templateId,expected:schedule[e.day]===e.time});
    if(schedule[e.day]!==e.time)continue;
    const key=e.day+' '+e.time+' · template '+event.templateId;
    preview.set(key,(preview.get(key)||0)+1);
    if(!mapping||mapping[e.day]!==event.templateId||e.date<today)continue;
    // A duplicate event from overlapping pages is not a second candidate.
    if(seen.has(event.id))continue;seen.add(event.id);
    const rows=candidates.get(e.date)||[];
    rows.push({event_id:event.id,date:e.date,starts_at:stamp.toISOString(),template_id:event.templateId});candidates.set(e.date,rows);
  }
  const selected=[],ambiguous=[];
  for(const [date,rows] of candidates) {
    if(rows.length===1)selected.push(rows[0]);else ambiguous.push(date);
  }
  return {selected,ambiguous,observed:observed.sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time)),invalid,preview:[...preview].sort(([a],[b])=>a.localeCompare(b))};
}
export async function fetchPosted({origin,guild,key,fetcher=fetch,now=new Date()}){
  if(!key)throw Error('A Raid-Helper server API key is required for discovery');
  const from=Math.floor(+now/1000)-14*86400,to=Math.floor(+now/1000)+21*86400;
  const output=[];let page=1,pages;
  do{
    const response=await fetcher(origin+'/api/v4/servers/'+guild+'/events',{
      headers:{Authorization:key,Accept:'application/json',Page:String(page),IncludeSignUps:'false',StartTimeFilter:String(from),EndTimeFilter:String(to)},
      redirect:'error',signal:AbortSignal.timeout(30000)
    });
    if(!response.ok)throw Error('Raid-Helper event listing HTTP '+response.status+' (check the server API key)');
    const body=await response.json();
    if(!Array.isArray(body?.postedEvents)||body.postedEvents.length>1000||
       !Number.isInteger(body.pages)||body.pages<0||body.pages>10||
       body.currentPage!==page||(pages!==undefined&&body.pages!==pages))
      throw Error('Unexpected or incomplete Raid-Helper listing');
    pages=body.pages;output.push(...body.postedEvents);page++;
  }while(page<=pages);
  return output;
}
export async function discover({origin,guild,key,templates,mode,fetcher=fetch,now=new Date(),validateDetail,rpc,log=console.log}){
  if(mode==='off')return;
  const mapping=readTemplates(templates);
  const active=mode==='auto'||(!mode&&!!mapping);
  if(active&&!mapping)throw Error('Automatic discovery requires the three operation template IDs');
  if(mode&&!['auto','preview','off'].includes(mode))throw Error('Invalid Raid-Helper discovery mode');
  const events=await fetchPosted({origin,guild,key,fetcher,now});
  const {selected,ambiguous,preview,observed,invalid}=pickOperations(events,active?mapping:null,now);
  log('Raid-Helper discovery: '+(active?'automatic':'preview')+'; '+events.length+' posted events inspected.');
  if(!active){
    for(const entry of observed.slice(0,100))log('Posted event: '+entry.date+' '+entry.day+' '+entry.time+' ET · template '+entry.template+(entry.expected?' · operation time':''));
    if(observed.length>100)log('Preview capped at 100 event rows; matching template counts follow.');
    if(invalid)log('Preview: '+invalid+' entries have unsupported ID, template or timestamp fields; no raw values logged.');
    for(const [label,count] of preview)log(label+' ('+count+' matching event'+(count===1?'':'s')+')');
    if(!preview.length)log('No events match the configured Friday/Saturday/Sunday start times in the listing window.');
    return;
  }
  for(const date of ambiguous)log('Discovery skipped '+date+': multiple matching operation events.');
  const state=await rpc('discovery_state');
  if(!Array.isArray(state?.dates)||state.dates.some(d=>typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d)))throw Error('Invalid discovery roster state');
  const wanted=new Set(state.dates);
  const verified=[];
  for(const event of selected.filter(e=>wanted.has(e.date))){
    // Existing import's strict ID, guild, date and RSVP verification also applies
    // before a newly discovered event can be attached.
    await validateDetail(event);
    verified.push(event);
  }
  if(verified.length){
    const result=await rpc('discover',{events:verified});
    if(result?.saved!==true)throw Error('Discovery not confirmed by database');
    log('Discovery: '+result.attached+' attached; '+result.existing+' already attached; '+result.deferred+' awaiting operation day; '+result.skipped+' skipped.');
  }else log('Discovery: no unambiguous configured operation events.');
}

'use strict';

// The portal reads the same public events as the Knowledge Base through Supabase.
window.SOBLiveCalendar=({getSnapshot,rpc,esc,openRoster})=>{
  const $=id=>document.getElementById(id);
  const zone='America/New_York';
  const localDay=value=>{
    const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(value));
    const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day;
  };
  const dateLabel=value=>new Intl.DateTimeFormat('en-US',{timeZone:zone,weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(new Date(value));
  const monthLabel=value=>new Intl.DateTimeFormat('en-US',{timeZone:'UTC',year:'numeric',month:'long'}).format(new Date(value+'-01T12:00:00Z'));
  let events=[],epoch=0,month='',error='';
  const upcoming=e=>e.source==='Attendance'?localDay(e.starts_at)>=localDay(Date.now()):Date.parse(e.ends_at||e.starts_at)>=Date.now();
  const validLink=url=>{try{return new URL(url).protocol==='https:';}catch{return false;}};
  const card=e=>'<article class="live-event-card"><span class="live-event-type">'+esc(e.event_type)+'</span><strong>'+esc(e.title)+'</strong><small>'+esc(dateLabel(e.starts_at))+(e.ends_at?' – '+esc(dateLabel(e.ends_at)):'')+'</small>'+
    (e.description?'<p>'+esc(e.description)+'</p>':'')+
    '<div class="live-event-actions">'+(e.operation_id?'<button class="btn" data-calendar-action="roster" data-id="'+esc(e.operation_id)+'">Open roster</button>':'')+
    (validLink(e.external_url)?'<a class="btn" href="'+esc(e.external_url)+'" target="_blank" rel="noopener noreferrer">Event details</a>':'')+'</div></article>';
  function renderRail(){
    const rail=$('live-calendar-rail');if(!rail||!getSnapshot())return;
    rail.hidden=false;
    rail.innerHTML='<section class="panel"><div class="panelheader"><h2>Upcoming events</h2><button class="btn live-calendar-refresh" data-calendar-action="refresh" aria-label="Refresh events" title="Refresh events">↻</button></div>'+
      (error?'<p class="small live-error">'+esc(error)+'</p>':events.filter(upcoming).slice(0,5).map(card).join('')||'<p class="small muted">No upcoming events.</p>')+
      '<button class="btn live-calendar-view" data-calendar-action="open">View calendar</button></section>';
  }
  function renderMonth(){
    const dialog=$('calendar-dialog'),body=$('calendar-dialog-body');
    if(!dialog?.open||!body)return;
    const start=new Date(month+'-01T12:00:00Z'),gridStart=new Date(start);
    gridStart.setUTCDate(1-start.getUTCDay());
    const days=Array.from({length:42},(_,i)=>{const d=new Date(gridStart);d.setUTCDate(d.getUTCDate()+i);return d.toISOString().slice(0,10);});
    const matches=(event,day)=>localDay(event.starts_at)<=day&&localDay(event.ends_at||event.starts_at)>=day;
    const rows=events.filter(e=>localDay(e.starts_at).slice(0,7)<=month&&localDay(e.ends_at||e.starts_at).slice(0,7)>=month);
    body.innerHTML='<div class="live-calendar-toolbar"><button class="btn" data-calendar-action="prev" aria-label="Previous month">‹</button><h3>'+esc(monthLabel(month))+'</h3><button class="btn" data-calendar-action="next" aria-label="Next month">›</button></div>'+
      '<p class="small muted">All times Eastern</p>'+(error?'<p class="live-error">'+esc(error)+'</p>':'')+
      '<div class="live-calendar-grid">'+['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d=>'<span class="live-calendar-weekday">'+d+'</span>').join('')+
      days.map(d=>{const count=events.filter(e=>matches(e,d)).length;return '<button class="live-calendar-day'+(d.slice(0,7)!==month?' outside':'')+(d===localDay(Date.now())?' today':'')+'" data-calendar-action="day" data-id="'+d+'" aria-label="'+d+', '+count+' events"><strong>'+Number(d.slice(-2))+'</strong>'+(count?'<span>'+count+' event'+(count===1?'':'s')+'</span>':'')+'</button>';}).join('')+'</div>'+
      '<h3 id="calendar-selection-title">Events this month</h3><div id="calendar-month-events">'+(rows.map(card).join('')||'<p class="muted">No scheduled events.</p>')+'</div>';
  }
  async function load(){
    if(!getSnapshot())return;
    const request=++epoch;
    try{const r=await rpc();if(request!==epoch||!getSnapshot())return;if(!Array.isArray(r?.events))throw Error('Calendar unavailable');events=r.events.filter(e=>Number.isFinite(Date.parse(e.starts_at))&&(!e.ends_at||Number.isFinite(Date.parse(e.ends_at)))).sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at));error='';}
    catch{if(request!==epoch||!getSnapshot())return;error='Calendar could not be refreshed.';}
    renderRail();renderMonth();
  }
  function clear(){
    epoch++;events=[];month='';error='';
    const rail=$('live-calendar-rail');if(rail){rail.hidden=true;rail.innerHTML='';}
    if($('calendar-dialog')?.open)$('calendar-dialog').close();
    if($('calendar-dialog-body'))$('calendar-dialog-body').innerHTML='';
  }
  document.addEventListener('click',e=>{
    const b=e.target.closest('[data-calendar-action]');if(!b||!getSnapshot())return;
    const action=b.dataset.calendarAction,dialog=$('calendar-dialog');
    if(action==='refresh'){load();return;}
    if(action==='close'){dialog.close();return;}
    if(action==='open'){month=localDay(Date.now()).slice(0,7);if(!dialog.open)dialog.showModal();renderMonth();return;}
    if(action==='prev'||action==='next'){const d=new Date(month+'-01T12:00:00Z');d.setUTCMonth(d.getUTCMonth()+(action==='prev'?-1:1));month=d.toISOString().slice(0,7);renderMonth();return;}
    if(action==='roster'){if(dialog.open)dialog.close();openRoster(b.dataset.id);return;}
    if(action==='day'){
      const date=b.dataset.id,rows=events.filter(e=>localDay(e.starts_at)<=date&&localDay(e.ends_at||e.starts_at)>=date);
      $('calendar-selection-title').textContent=date;
      $('calendar-month-events').innerHTML=rows.map(card).join('')||'<p class="muted">No scheduled events.</p>';
    }
  });
  return {load,clear};
};

'use strict';
window.SOBMemberMap=({client,getSnapshot,esc,content})=>{
 const $=id=>document.getElementById(id);
 let epoch=0,map=null,layer=null,mine=null,busy=false;
 const safe=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 async function rpc(action,data={}){const r=await client.rpc('sob_member_map',{p_action:action,p_data:data});if(r.error)throw Error(r.error.message);return r.data;}
 function close(){epoch++;if(map){map.remove();map=null;layer=null;}}
 function notice(t){if($('map-message'))$('map-message').textContent=t;}
 function form(){
  return '<section class="panel"><div class="panelheader"><h2>My city · Dossier settings</h2></div>'+
   '<p class="small muted">Optional. No address or name is shown. Only cities with at least three opted-in members appear on the community map. Your city is hidden by default.</p>'+
   '<form id="member-map-form"><div class="personnel-fields">'+
   '<label>City<input id="member-city" maxlength="100" required value="'+safe(mine?.city||'')+'"></label>'+
   '<label>State / Province<input id="member-region" maxlength="100" value="'+safe(mine?.region||'')+'"></label>'+
   '<label>Country<input id="member-country" maxlength="100" required value="'+safe(mine?.country||'')+'"></label>'+
   '</div><label class="record-check"><input id="member-visible" type="checkbox"'+(mine?.visible?' checked':'')+'> Show my city on the community map</label>'+
   '<div class="actions"><button class="btn primary" type="submit">Save my city</button><button class="btn" type="button" data-map-action="remove">Remove my location</button></div>'+
   '<p id="map-message" role="status" class="small muted"></p></form></section>';
 }
 function draw(cities){
  const el=$('member-map-canvas');if(!el)return;
  if(typeof L==='undefined'){el.innerHTML='<p class="muted">Map tiles unavailable. Please reload the page.</p>';return;}
  map=L.map(el,{scrollWheelZoom:false}).setView([20,0],2);
  L.tileLayer('https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',{maxZoom:19,subdomains:'abcd',attribution:'&copy; OpenStreetMap contributors &copy; CARTO',errorTileUrl:''}).addTo(map);
  layer=L.layerGroup().addTo(map);
  const bounds=[];
  for(const c of cities){
   const lat=Number(c.latitude),lon=Number(c.longitude);
   if(!Number.isFinite(lat)||!Number.isFinite(lon))continue;
   L.circleMarker([lat,lon],{radius:7,color:'#6de8ff',fillColor:'#18b6dd',fillOpacity:.85,weight:2}).bindPopup('<strong>'+safe(c.city)+'</strong><div>'+safe([c.region,c.country].filter(Boolean).join(', '))+'</div><small>'+Number(c.count)+' members</small>').addTo(layer);
   bounds.push([lat,lon]);
  }
  if(bounds.length)map.fitBounds(bounds,{padding:[35,35],maxZoom:7});
  setTimeout(()=>map?.invalidateSize(),80);
 }
 async function open(){
  close();const request=++epoch;
  content.innerHTML='<div class="pagehead"><h1>Community Map</h1></div><section class="panel"><p>Loading member cities…</p></section>';
  try{
   const d=await rpc('list');if(request!==epoch)return;
   mine=d.mine||null;
   content.innerHTML='<div class="pagehead"><h1>Community Map</h1><p class="muted">Opt-in city markers · no member identities</p></div>'+
    '<section class="panel"><div id="member-map-canvas" class="member-map-canvas" aria-label="Map of opted-in member cities"></div>'+
    '<p class="small muted">'+d.cities.length+' cities displayed. Cities with fewer than three opted-in members are suppressed for privacy. Dark basemap by CARTO, with OpenStreetMap data.</p></section>'+form();
   draw(d.cities);
  }catch(e){if(request===epoch)content.innerHTML='<section class="panel"><h2>Community Map unavailable</h2><p class="live-error">'+safe(e.message)+'</p></section>';}
 }
 async function geocode(city,region,country){
  const q=[city,region,country].filter(Boolean).join(', ');
  const url='https://nominatim.openstreetmap.org/search?format=json&limit=1&addressdetails=1&q='+encodeURIComponent(q);
  const response=await fetch(url,{headers:{Accept:'application/json'}});
  if(!response.ok)throw Error('City lookup unavailable; try again shortly.');
  const matches=await response.json();
  const x=matches.find(x=>['city','town','village','municipality','administrative','place'].includes(x.type)||['place','boundary'].includes(x.class));
  if(!x)throw Error('City not found. Check the spelling and include a state or province.');
  return {latitude:Number(x.lat),longitude:Number(x.lon)};
 }
 document.addEventListener('submit',async e=>{
  if(e.target.id!=='member-map-form')return;e.preventDefault();if(busy)return;
  busy=true;notice('Verifying city…');
  const city=$('member-city').value.trim(),region=$('member-region').value.trim(),country=$('member-country').value.trim(),visible=$('member-visible').checked;
  try{const coords=await geocode(city,region,country);notice('Saving…');await rpc('save',{city,region,country,visible,...coords});await open();}
  catch(err){notice(err.message||'Unable to save city.');}
  finally{busy=false;}
 });
 document.addEventListener('click',async e=>{
  if(e.target.closest('[data-map-action="remove"]')&&!busy){
   if(!window.confirm('Remove your city from the community map and your dossier settings?'))return;
   busy=true;try{await rpc('remove');await open();}catch(err){notice(err.message||'Could not remove city.');}finally{busy=false;}
  }
 });
 return {open,close};
};
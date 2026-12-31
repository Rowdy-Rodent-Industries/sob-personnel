'use strict';

// First live portal slice. This file never loads the fictional database.
// Every snapshot is requested through the administrator-checked server RPC.
(() => {
  const $ = id => document.getElementById(id);
  const config = window.SOB_SUPABASE_CONFIG;
  const content = $('live-content');
  const navigation = $('live-navigation');
  const esc = v => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let client, editor, snapshot = null, page = 'home', query = '', statusFilter = 'Current personnel', generation = 0;
  const archived = p => ['Discharged','Retired'].includes(p.status);
  const current = p => !archived(p);
  const btn = (text,action) => '<button type="button" class="btn" data-action="'+esc(action)+'">'+esc(text)+'</button>';
  const panel = (title,body) => '<section class="panel"><div class="panelheader"><h2>'+esc(title)+'</h2></div>'+body+'</section>';
  const kpi = (label,value) => '<div class="kpi"><div class="label">'+esc(label)+'</div><div class="value">'+esc(value)+'</div></div>';
  const personSlot = p => snapshot.billet_slots.find(s=>s.id===p.billet_slot_id);
  const element = id => snapshot.elements.find(e=>e.id===id);
  function elementName(id) {
    const chain=[], seen=new Set();
    let e=element(id);
    while (e && !seen.has(e.id)) {
      seen.add(e.id);
      if (e.kind!=='brigade') chain.unshift(e.callsign?e.callsign+' ('+e.name+')':e.name);
      e=element(e.parent_id);
    }
    return chain.join(' / ') || '—';
  }
  function assignment(p) {
    if(archived(p)) return 'Archived';
    if(p.status==='Reserve') return 'Reserves';
    const slot=personSlot(p);
    return slot ? elementName(slot.element_id) : 'Unbilleted';
  }
  function badge(s) { return '<span class="live-status '+(s==='Active'?'active':'')+'">'+esc(s)+'</span>'; }
  function currentPeople() { return snapshot.personnel.filter(current); }
  function occupiedSlots() {
    const slots=new Set(snapshot.billet_slots.map(s=>s.id));
    return new Set(currentPeople().filter(p=>slots.has(p.billet_slot_id)).map(p=>p.billet_slot_id));
  }
  function rosterSummary() {
    const people=currentPeople(), occupied=occupiedSlots();
    return '<div class="live-kpis">'+kpi('Current personnel',people.length)+kpi('Authorized billets',snapshot.billet_slots.length)+
      kpi('Occupied billets',occupied.size)+kpi('Vacant billets',Math.max(0,snapshot.billet_slots.length-occupied.size))+
      kpi('Unbilleted',people.filter(p=>p.status!=='Reserve'&&!personSlot(p)).length)+kpi('Reserves',people.filter(p=>p.status==='Reserve').length)+'</div>';
  }
  function pageHead(title,desc) {
    return '<div class="pagehead"><div><h1>'+esc(title)+'</h1><p class="muted">'+esc(desc)+'</p></div>'+btn('Refresh database','refresh')+'</div>';
  }
  function home() {
    return '<section class="panel live-hero"><h1>Republic Command</h1><p>Administrator · Live Supabase directory</p></section>'+
      rosterSummary()+
      panel('Portal access','<p class="muted">ORBAT and Personnel now use the live database. Administrators can create and edit personnel records. No demo personnel were imported.</p><div class="actions">'+
      '<button type="button" class="btn primary" data-go="orbat">View ORBAT</button><button type="button" class="btn" data-go="personnel">View personnel</button></div>')+
      panel('Database connection','<p>Supabase snapshot received successfully.</p><p class="small muted">Last refreshed: '+esc(new Date(snapshot.read_at).toLocaleString())+'</p>');
  }
  function orgNode(e,seen=new Set(),open=false) {
    if(seen.has(e.id)) return '';
    const next=new Set(seen);next.add(e.id);
    const children=snapshot.elements.filter(x=>x.parent_id===e.id);
    const seats=snapshot.billet_slots.filter(s=>s.element_id===e.id);
    const occupied=seats.filter(s=>currentPeople().some(p=>p.billet_slot_id===s.id)).length;
    const title=e.callsign?e.callsign+' ('+e.name+')':e.name;
    return '<details class="live-org-node" '+(open?'open':'')+'><summary><strong>'+esc(title)+'</strong>'+
      '<small class="muted">'+(seats.length?occupied+' / '+seats.length+' filled':children.length+' elements')+'</small></summary>'+
      '<div class="live-org-children">'+seats.map(s=>{
        const p=currentPeople().find(p=>p.billet_slot_id===s.id);
        return '<div class="live-seat"><span>'+esc(s.title)+(seats.filter(x=>x.title===s.title).length>1?' '+s.seat_number:'')+'</span>'+
          (p?'<strong>'+esc(p.name)+'</strong>':'<small>Vacant</small>')+'</div>';
      }).join('')+children.map(c=>orgNode(c,next,c.kind==='headquarters')).join('')+'</div></details>';
  }
  function orbat() {
    const root=snapshot.elements.find(e=>e.kind==='brigade');
    const rootChildren=root?snapshot.elements.filter(e=>e.parent_id===root.id):[];
    const hq=rootChildren.filter(e=>e.kind!=='company'), companies=rootChildren.filter(e=>e.kind==='company');
    return pageHead('ORBAT','Live organization and authorized billet slots.')+rosterSummary()+
      panel('Brigade headquarters',hq.map(e=>orgNode(e,new Set(),true)).join(''))+
      '<div class="live-org-grid">'+companies.map(e=>panel(e.name,orgNode(e,new Set(),true))).join('')+'</div>'+
      panel('Unbilleted and reserves','<div class="live-org-grid">'+['Unbilleted','Reserves'].map(label=>'<div><h3>'+label+'</h3>'+
        (currentPeople().filter(p=>assignment(p)===label).map(p=>'<div class="live-seat">'+esc(p.name)+'<small>'+esc(p.rank)+'</small></div>').join('')||'<p class="muted small">No personnel</p>')+'</div>').join('')+'</div>');
  }
  function personnelRows() {
    const term=query.toLowerCase().trim();
    const list=snapshot.personnel.filter(p=>(statusFilter==='All personnel'||(statusFilter==='Archived personnel'?archived(p):current(p))) &&
      [p.personnel_number,p.name,p.rank,p.status,assignment(p),p.specialization].join(' ').toLowerCase().includes(term));
    return '<p class="small muted">'+list.length+' records</p><div class="live-table-wrap"><table class="live-table"><thead><tr>'+
      ['Personnel ID','Name','Rank','Assignment','Billet','Status','Joined','Manage'].map(t=>'<th>'+t+'</th>').join('')+'</tr></thead><tbody>'+
      (list.length?list.map(p=>'<tr><td>'+esc(p.personnel_number)+'</td><td><strong>'+esc(p.name)+'</strong></td><td>'+esc(p.rank)+'</td><td>'+esc(assignment(p))+'</td><td>'+
      esc(personSlot(p)?.title||'—')+'</td><td>'+badge(p.status)+'</td><td>'+esc(p.joined_on||'—')+'</td><td><button type="button" class="btn" data-action="edit-person" data-id="'+esc(p.id)+'">Manage</button></td></tr>').join(''):
      '<tr><td colspan="8" class="muted">No matching personnel. No fictional records are imported into Supabase.</td></tr>')+'</tbody></table></div>';
  }
  function personnel() {
    return pageHead('Personnel','Manage live personnel records.')+
      panel('Personnel directory','<div class="toolbar"><button type="button" class="btn primary" data-action="add-person">Add personnel</button><label>Search <input class="live-search" id="live-search" type="search" placeholder="Name, number, rank…" value="'+esc(query)+'"></label>'+
      '<label>Show <select id="live-status-filter">'+['Current personnel','Archived personnel','All personnel'].map(s=>'<option'+(s===statusFilter?' selected':'')+'>'+s+'</option>').join('')+'</select></label></div>'+
      '<div id="live-personnel-results">'+personnelRows()+'</div>');
  }
  function render() {
    if(!snapshot) return;
    navigation.hidden=false;
    $('live-page-name').textContent=page==='orbat'?'ORBAT':page==='personnel'?'Personnel':'Home';
    for (const key of ['home','orbat','personnel']) $('nav-'+key).classList.toggle('active',key===page);
    content.innerHTML=({home,orbat,personnel})[page]();
  }
  function unavailable(msg) {
    generation++;
    editor?.close();
    snapshot=null;
    $('live-identity').textContent='';
    navigation.hidden=true;
    $('live-page-name').textContent='Access';
    content.innerHTML=panel('Live portal unavailable','<p class="live-error">'+esc(msg)+'</p><div class="actions"><a href="./" class="btn">Return to sign-in</a>'+btn('Retry','refresh')+'</div>');
  }
  async function load() {
    const request=++generation;
    snapshot=null;navigation.hidden=true;
    content.innerHTML=panel('Checking access','<p class="muted">Requesting a verified database snapshot…</p>');
    if(!client){unavailable('Authentication library failed to load. Reload the page.');return;}
    try {
      const verified=await client.auth.getUser();
      if(request!==generation)return;
      if(verified.error||!verified.data?.user?.identities?.some(i=>i.provider==='discord')){
        unavailable('Sign in with Discord before opening the live portal.');return;
      }
      const result=await client.rpc('sob_get_admin_directory');
      if(request!==generation)return;
      if(result.error||!Array.isArray(result.data?.elements)||!Array.isArray(result.data?.billet_slots)||!Array.isArray(result.data?.personnel)){
        unavailable('Administrator access or migration 003 could not be verified. No live data was loaded.');return;
      }
      snapshot=result.data;
      $('live-identity').textContent='Administrator · Live';
      render();
    } catch {
      if(request!==generation)return;
      unavailable('The database connection could not be verified. No live data was loaded.');
    }
  }
  document.addEventListener('click',e=>{
    const target=e.target.closest('[data-page],[data-go],[data-action]');
    if(!target)return;
    if(target.dataset.action==='refresh'){load();return;}
    if(snapshot&&target.dataset.action==='add-person'){editor?.open();return;}
    if(snapshot&&target.dataset.action==='edit-person'){editor?.open(target.dataset.id);return;}
    const selected=target.dataset.page||target.dataset.go;
    if(snapshot&&['home','orbat','personnel'].includes(selected)){page=selected;render();}
  });
  document.addEventListener('input',e=>{
    if(snapshot&&e.target.id==='live-search'){query=e.target.value;$('live-personnel-results').innerHTML=personnelRows();}
  });
  document.addEventListener('change',e=>{
    if(snapshot&&e.target.id==='live-status-filter'){statusFilter=e.target.value;$('live-personnel-results').innerHTML=personnelRows();}
  });
  $('live-sign-out').addEventListener('click',async()=>{
    if(!client){window.location.href='./';return;}
    generation++;editor?.close();snapshot=null;navigation.hidden=true;
    $('live-identity').textContent='';
    content.innerHTML=panel('Signing out','<p>Clearing the local session…</p>');
    try {const result=await client.auth.signOut({scope:'local'});if(result.error)throw result.error;window.location.href='./';}
    catch {unavailable('Sign-out could not be confirmed. Close this tab or retry sign-out.');}
  });
  try {
    if(config&&window.supabase?.createClient) {
      client=window.supabase.createClient(config.url,config.publishableKey,{auth:{flowType:'pkce',detectSessionInUrl:false,persistSession:true,autoRefreshToken:true,storage:window.sessionStorage,storageKey:'sob-personnel-auth-v1'}});
      client.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT')unavailable('Your session has ended. Sign in again.');});
    }
  } catch {client=null;}
  if(window.SOBPersonnelEditor) editor=window.SOBPersonnelEditor({getSnapshot:()=>snapshot,esc,elementName,
    rpc:async(action,data)=>{const result=await client.rpc('sob_manage_personnel',{p_action:action,p_data:data});
      if(result.error){const code=result.error.code;throw Error(code==='42883'||code==='PGRST202'?'Personnel management migration 004 is not installed.':code==='23505'?'Name, number, account or billet is already in use.':code==='42501'?'Administrator access required.':result.error.message||'Database request failed.');}return result.data;},
    onSaved:async()=>{page='personnel';await load();}});
  load();
})();

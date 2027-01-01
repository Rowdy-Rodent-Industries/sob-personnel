'use strict';

// Shared, client-side picker. Callers supply only the personnel they may select.
// The hidden input is an ID, never arbitrary typed text.
window.SOBPersonnelAutocomplete=(()=>{
  const $=id=>document.getElementById(id);
  const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const norm=v=>String(v??'').trim().toLowerCase();
  const member=p=>({id:p.id??p.personnel_id,name:p.name,detail:[p.personnel_number??p.number,p.commando_number?'Commando #'+p.commando_number:'',p.rank,['Discharged','Retired'].includes(p.status)?'Archived':''].filter(Boolean).join(' · '),search:[p.personnel_number??p.number,p.commando_number,p.rank]});
  function markup(id,label='Personnel',placeholder='Name, Clone ID or Commando #'){
    return '<div class="personnel-autocomplete"><label for="'+escape(id)+'-search">'+escape(label)+'</label><div class="personnel-autocomplete-anchor"><input id="'+escape(id)+'-search" type="search" role="combobox" autocomplete="off" aria-autocomplete="list" aria-expanded="false" aria-controls="'+escape(id)+'-suggestions" placeholder="'+escape(placeholder)+'"><input id="'+escape(id)+'" type="hidden" value=""><div id="'+escape(id)+'-suggestions" class="personnel-suggestions" role="listbox" hidden></div></div><p id="'+escape(id)+'-status" class="small muted personnel-picker-status" role="status"></p></div>';
  }
  function bind(id,{items,initial='',query='',multiple=false,onSelect=()=>{},onClear=()=>{},onInput=()=>{},canInteract=()=>true}){
    const input=$(id+'-search'),value=$(id),list=$(id+'-suggestions'),status=$(id+'-status');
    if(!input||!value||!list||!status)return null;
    let matches=[],highlight=-1,opened=false;
    const choices=()=>items().filter(x=>x&&x.id&&x.name);
    const find=pid=>choices().find(x=>String(x.id)===String(pid));
    const setAria=(key,v)=>input.setAttribute?.(key,v);
    function close(){
      opened=false;highlight=-1;list.hidden=true;list.innerHTML='';setAria('aria-expanded','false');input.removeAttribute?.('aria-activedescendant');
    }
    function draw(){
      if(!opened)return;
      list.innerHTML=matches.length?matches.map((p,i)=>'<div role="option" id="'+escape(id)+'-option-'+i+'" aria-selected="'+(i===highlight)+'" class="personnel-suggestion'+(i===highlight?' highlighted':'')+'" data-personnel-choice="'+escape(p.id)+'"><strong>'+escape(p.name)+'</strong>'+(p.detail?'<small>'+escape(p.detail)+'</small>':'')+'</div>').join(''):'<div class="personnel-no-match">No matching personnel.</div>';
      if(highlight>=0){setAria('aria-activedescendant',id+'-option-'+highlight);$(id+'-option-'+highlight)?.scrollIntoView?.({block:'nearest'});}else input.removeAttribute?.('aria-activedescendant');
    }
    function refresh(){
      if(input.disabled||!canInteract()){close();return;}
      const q=norm(input.value);
      if(!q||(!multiple&&value.value)){close();return;}
      const all=choices().filter(p=>[p.name,p.detail,...(p.search||[])].some(v=>norm(v).includes(q))).sort((a,b)=>{const score=p=>norm(p.name)===q?0:norm(p.name).startsWith(q)?1:2;return score(a)-score(b)||a.name.localeCompare(b.name)||String(a.id).localeCompare(String(b.id));});
      matches=all.slice(0,30);highlight=-1;opened=true;list.hidden=false;setAria('aria-expanded','true');
      status.textContent=all.length>30?'Showing 30 of '+all.length+' matches. Refine your search.':all.length+' match'+(all.length===1?'':'es');
      draw();
    }
    function clear(notify=true){
      value.value='';input.value='';status.textContent='';close();if(notify){onClear();onInput('');}
    }
    function choose(pid){
      if(!opened||input.disabled||!canInteract()||!matches.some(p=>String(p.id)===String(pid)))return;
      const p=find(pid);if(!p)return;
      if(multiple){clear(false);onInput('');}
      else{value.value=String(p.id);input.value=p.name+(p.detail?' · '+p.detail:'');status.textContent='Selected: '+p.name;close();}
      onSelect(p);
    }
    clear(false);
    if(initial&&!multiple){const p=find(initial);if(p){value.value=String(p.id);input.value=p.name+(p.detail?' · '+p.detail:'');status.textContent='Selected: '+p.name;}}
    else input.value=query;
    input.oninput=()=>{
      if(!canInteract())return;
      if(!multiple){value.value='';onClear();}
      status.textContent='';onInput(input.value);refresh();
    };
    input.onfocus=()=>refresh();
    input.onblur=()=>close();
    input.onkeydown=e=>{
      if(!canInteract())return;
      if(e.key==='Escape'&&opened){e.preventDefault();close();return;}
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        e.preventDefault();if(!opened)refresh();if(!matches.length||!opened)return;
        highlight=highlight<0?(e.key==='ArrowDown'?0:matches.length-1):(highlight+(e.key==='ArrowDown'?1:-1)+matches.length)%matches.length;draw();return;
      }
      if(e.key==='Enter'){e.preventDefault();if(!opened||!matches.length)return;if(highlight>=0||matches.length===1)choose(matches[highlight<0?0:highlight].id);else{highlight=0;draw();}}
    };
    list.onpointerdown=e=>{if(e.target.closest?.('[data-personnel-choice]'))e.preventDefault();};
    list.onclick=e=>{const option=e.target.closest?.('[data-personnel-choice]');if(option)choose(option.dataset.personnelChoice);};
    return {clear,refresh,selected:()=>value.value};
  }
  return {markup,bind,member};
})();

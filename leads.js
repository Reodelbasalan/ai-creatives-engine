// Leads Sign Up: people who filled out the landing page form (supabase/leads-signup.sql).
// Qualified = one new entry in the Call Tracker. Admins and callers only; the database checks this too.
var lsRows=[], lsTab='new', lsTeam=[], lsBusy={};

function lsCanSee(){ return currentUserRole==='admin'||currentUserRole==='caller'; }
function lsMissing(e){ return !!e && /leads_signup|qualify_lead|mark_lead/.test(e.message||'') && /schema cache|does not exist|find the/i.test(e.message||''); }

async function lsBadge(){
  var b=document.getElementById('ls-badge'); if(!b||!currentUser||!lsCanSee()) return;
  var r=await sb.from('leads_signup').select('id').eq('status','new').limit(100);
  var n=r.error?0:(r.data||[]).length;
  b.textContent=n>99?'99+':n; b.style.display=n?'':'none';
}
// New sign-ups show up without a reload
setInterval(function(){
  if(document.hidden||!currentUser||!lsCanSee()) return;
  if(document.getElementById('page-leads-signup')?.classList.contains('active')) loadLeads(true); else lsBadge();
},60000);

async function loadLeads(quiet){
  var body=document.getElementById('ls-body'); if(!body) return;
  if(!lsCanSee()){ lsRows=[]; body.innerHTML=''; showNotif('Admin at caller lang ang may access dito.','error'); return; }
  giHydrate(document.getElementById('page-leads-signup'));
  if(!quiet&&!lsRows.length) body.innerHTML='<div class="table-empty">Loading...</div>';
  var r=await sb.from('leads_signup').select('*').order('created_at',{ascending:false}).limit(1000);
  if(r.error){
    if(quiet) return;
    body.innerHTML='<div class="table-empty">'+(lsMissing(r.error)?'Hindi pa naka-set up ang Leads Sign Up sa database.':'Hindi ma-load ang leads. Subukan ulit.')+'</div>';
    return;
  }
  lsRows=r.data||[];
  if(currentUserRole==='admin'&&!lsTeam.length){
    var p=await sb.from('profiles').select('id,name,email,role').order('name');
    lsTeam=(p.data||[]).filter(function(x){ return x.role==='caller'||x.role==='admin'; });
  }
  // Someone may be choosing a caller right now: do not redraw under their finger
  if(quiet&&body.contains(document.activeElement)&&document.activeElement.tagName==='SELECT') return;
  renderLeads(); lsBadge();
}

function lsSetTab(t){ lsTab=t; renderLeads(); }

function renderLeads(){
  var n={new:0,qualified:0,not_qualified:0}; lsRows.forEach(function(l){ n[l.status]++; });
  document.querySelectorAll('#ls-tabs button').forEach(function(b){
    var k=b.dataset.tab; b.classList.toggle('active',k===lsTab); b.setAttribute('aria-pressed',k===lsTab);
    b.querySelector('b').textContent=k==='all'?lsRows.length:n[k];
  });
  var q=(document.getElementById('ls-search')?.value||'').toLowerCase().trim();
  var rows=lsRows.filter(function(l){
    return (lsTab==='all'||l.status===lsTab) && (!q||(l.name+' '+l.business+' '+l.contact+' '+l.offer+' '+l.source).toLowerCase().indexOf(q)>=0);
  });
  var body=document.getElementById('ls-body');
  if(!rows.length){
    body.innerHTML='<div class="table-empty">'+(q?'Walang tumugma sa hinanap mo.':lsTab==='new'?'Walang bagong sign up ngayon.':'Wala pang laman dito.')+'</div>'; return;
  }
  var me=currentUser?.id;
  body.innerHTML=rows.map(function(l){
    var id=ctEsc(l.id), d=new Date(l.created_at), off=lsBusy[l.id]?' disabled':'';
    var when=d.toLocaleString('en-PH',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
    var act;
    if(l.status==='qualified'){
      act=l.call_log_id?'<button class="ghost-btn" onclick="showPage(\'call-tracker\')">Buksan sa Call Tracker</button>'
        :'<span class="row-sub">Nabura na ang call entry</span><button class="ghost-btn" onclick="lsQualify(\''+id+'\')"'+off+'>Ibalik sa Call Tracker</button>';
    } else {
      act=(currentUserRole==='admin'?'<select class="form-select" id="ls-agent-'+id+'" aria-label="Sino ang tatawag">'+lsTeam.map(function(p){
            return '<option value="'+ctEsc(p.id)+'"'+(p.id===me?' selected':'')+'>'+(p.id===me?'Ako ang tatawag':ctEsc(p.name||p.email))+'</option>'; }).join('')+'</select>':'')
        +'<button class="yellow-btn" onclick="lsQualify(\''+id+'\')"'+off+'>Qualified</button>'
        +(l.status==='new'?'<button class="ghost-btn" onclick="lsMark(\''+id+'\',\'not_qualified\')"'+off+'>Hindi qualified</button>'
          :'<button class="ghost-btn" onclick="lsMark(\''+id+'\',\'new\')"'+off+'>Ibalik sa Bago</button>');
    }
    if(currentUserRole==='admin') act+='<button class="ghost-btn ls-del" onclick="lsDelete(\''+id+'\')"'+off+' title="Burahin" aria-label="Burahin si '+ctEsc(l.name)+'">✕</button>';
    var tag={new:'Bago',qualified:'Qualified',not_qualified:'Hindi qualified'}[l.status];
    return '<div class="ls-row">'
      +'<div><div class="row-name">'+ctEsc(l.name)+(lsTab==='all'?' <span class="ls-tag '+l.status+'">'+tag+'</span>':'')+'</div><div class="row-sub">'+ctEsc(l.business||'—')+'</div></div>'
      +'<div><a class="ls-phone" href="tel:'+ctEsc(l.contact)+'">'+ctEsc(l.contact)+'</a><div class="row-sub">Tawagan: '+ctEsc(l.call_time||'kahit kailan')+'</div></div>'
      +'<div><div class="row-meta">'+ctEsc(l.offer||'—')+'</div><div class="row-sub">'+when+(l.source?' · '+ctEsc(l.source):'')+'</div></div>'
      +'<div class="ls-act">'+act+'</div></div>';
  }).join('');
}

async function lsRun(id,call,done){
  if(lsBusy[id]) return; lsBusy[id]=1; renderLeads();
  var r; try{ r=await call(); }catch(e){ r={error:e}; }
  delete lsBusy[id];
  if(r.error) showNotif(r.error.message||'Hindi na-save. Subukan ulit.','error'); else showNotif(done(r.data),'success');
  await loadLeads(true); renderLeads();
}
function lsQualify(id){
  var agent=document.getElementById('ls-agent-'+id)?.value||null;
  return lsRun(id,function(){ return sb.rpc('qualify_lead',{p_id:id,p_agent:agent}); },function(){ return 'Nasa Call Tracker na ✓'; });
}
function lsMark(id,status){
  return lsRun(id,function(){ return sb.rpc('mark_lead',{p_id:id,p_status:status}); },function(ok){ return ok===false?'Nasa Call Tracker na ang lead na ito.':'Na-save ✓'; });
}
async function lsDelete(id){
  if(!(await uiConfirm('Burahin ang lead na ito?','Hindi na ito maibabalik sa app. Nasa Google Sheet pa rin ang kopya.','Burahin'))) return;
  return lsRun(id,function(){ return sb.from('leads_signup').delete().eq('id',id); },function(){ return 'Nabura na ✓'; });
}

/* CLIENT TRACKING — the editor's side of the public /track/<token> page.
   Table + rules: supabase/video-tracking.sql. Client page: track.html.
   Stage keys must match in all three files. */
var VT_STAGES=[
  ['received','Order received'],['production','Creating'],['editing','Editing'],['review','Client review'],['delivered','Delivered']
];
// The one big button on each card: what the editor does next.
var VT_NEXT={received:'Start creating',production:'Start editing',editing:'Send for client review',review:'Mark as delivered'};
var VT_STALE_DAYS=2, VT_PAGE=30;
var vtRows=[], vtNames={}, vtTeam=[], vtTab='active', vtWho='', vtFocus=null, vtShown=VT_PAGE, vtBusy=false, vtLoadNo=0, vtMovedAt=0;

function vtEsc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }
function vtIndex(stage){ return VT_STAGES.findIndex(function(s){return s[0]===stage;}); }
function vtLink(t){ return location.origin+'/track/'+t.token; }
function vtMessage(t){ return 'Hi! You can check the progress of your video anytime here:\n'+vtLink(t)+'\n\nThe page updates every time we move to the next step.'; }
function vtToday(){ var d=new Date(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
function vtRow(pid){ return vtRows.find(function(r){return String(r.project.id)===String(pid);}); }

function openClientTracking(projectId){ vtFocus=String(projectId); showPage('client-tracking'); }

async function loadClientTracking(){
  var box=document.getElementById('vt-list'); if(!box||!currentUser) return;
  var mine=currentUserRole!=='admin', no=++vtLoadNo, cols='id,client_name,status,assigned_to,created_at,color_primary';
  if(!vtRows.length) box.innerHTML='<div class="table-empty">Loading...</div>';
  var pq=sb.from('projects').select(cols).neq('status','Approved / Done').order('created_at',{ascending:false}).limit(1000);
  if(mine) pq=pq.eq('assigned_to',currentUser.id);
  var res=await Promise.all([
    pq,
    sb.from('video_tracking').select('*,projects('+cols+')').order('updated_at',{ascending:false}).limit(1000),
    sb.from('profiles').select('id,name,email,role')
  ]);
  if(no!==vtLoadNo) return;
  var err=res[1].error||res[0].error;
  if(err){
    var missing=/video_tracking/.test(err.message||'')&&/(schema cache|does not exist)/.test(err.message||'');
    vtRows=[]; document.getElementById('vt-tabs').innerHTML=''; document.getElementById('vt-dash').innerHTML='';
    box.innerHTML='<div class="table-empty"><div>'+(missing?'Client Tracking is not set up yet.':'Could not load tracking.')+'</div><div style="font-size:12px;margin-top:4px;color:var(--text3)">'
      +(missing?'Admin: run supabase/video-tracking.sql once in the Supabase SQL Editor, then reload.':vtEsc(err.message))+'</div></div>';
    return;
  }
  vtNames={}; vtTeam=(res[2].data||[]).filter(function(p){return p.role!=='client';}); (res[2].data||[]).forEach(function(p){vtNames[p.id]=p.name||p.email;});
  // A tracker comes from a project, or from a sale (no project). If the same client also
  // has a project without a link, show the two as one card instead of a double.
  var seen={},free=(res[0].data||[]).slice(),tracks=res[1].data||[];
  tracks.forEach(function(t){ if(t.projects) seen[t.projects.id]=1; });
  free=free.filter(function(p){return !seen[p.id];});
  vtRows=tracks.map(function(t){
    var p=t.projects; delete t.projects;
    if(!p){
      var i=t.stage==='delivered'?-1:free.findIndex(function(x){return vtSame(x.client_name,t.client_name);});
      p=i>=0?free.splice(i,1)[0]:{id:'sale-'+t.id,client_name:t.client_name,status:''};
      p=Object.assign({},p,{assigned_to:t.assigned_to||p.assigned_to});
    }
    return {project:p,track:t};
  }).filter(function(r){return !mine||r.project.assigned_to===currentUser.id;});
  free.forEach(function(p){ vtRows.push({project:p,track:null}); });
  vtRows.sort(function(a,b){ return vtRush(b)-vtRush(a); }); // rush first, the rest stay as they were
  var inReview=vtRows.filter(function(r){return r.track&&r.track.stage==='review'&&r.track.project_id;});
  if(inReview.length){
    var outs=await sb.from('project_outputs').select('project_id').in('project_id',inReview.map(function(r){return r.track.project_id;}));
    if(no!==vtLoadNo) return;
    inReview.forEach(function(r){ r.counted=outs.error?1:(outs.data||[]).filter(function(o){return o.project_id===r.track.project_id;}).length; });
  }
  vtEditorFilter(); vtRender(); vtDash(); vtLoadDash();
}

function vtSame(a,b){ function n(s){return String(s||'').trim().replace(/\s+/g,' ').toLowerCase();} return !!n(a)&&n(a)===n(b); }
function vtRush(r){ return r.track&&r.track.rush&&r.track.stage!=='delivered'?1:0; }
// Admin only: editors already see just their own clients.
function vtByEditor(r){ return !vtWho||(r.project.assigned_to||'none')===vtWho; }
function vtEditorFilter(){
  var s=document.getElementById('vt-editor'); s.hidden=currentUserRole!=='admin'; if(s.hidden) return vtWho='';
  s.innerHTML='<option value="">All editors</option>'+vtTeam.map(function(p){return '<option value="'+vtEsc(p.id)+'">'+vtEsc(p.name||p.email)+'</option>';}).join('')+'<option value="none">Walang editor</option>';
  s.value=vtWho; if(s.selectedIndex<0) s.value=vtWho='';
}
function vtBucket(r){ return !r.track?'none':r.track.stage==='delivered'?'delivered':'active'; }

function vtRender(){
  var q=(document.getElementById('vt-search').value||'').trim().toLowerCase();
  var count={active:0,none:0,delivered:0}; vtRows.filter(vtByEditor).forEach(function(r){count[vtBucket(r)]++;});
  document.getElementById('vt-tabs').innerHTML=[['active','In progress'],['none','No link yet'],['delivered','Delivered']].map(function(t){
    var on=!vtFocus&&vtTab===t[0];
    return '<button type="button" class="proj-preset-pill'+(on?' active':'')+'" aria-pressed="'+on+'" data-vt="tab" data-v="'+t[0]+'">'+t[1]+' ('+count[t[0]]+')</button>';
  }).join('')+(vtFocus?'<button type="button" class="ghost-btn" data-vt="unfocus">Show all projects</button>':'');
  var rows=vtRows.filter(function(r){
    if(vtFocus) return String(r.project.id)===vtFocus;
    return vtBucket(r)===vtTab&&vtByEditor(r)&&(!q||(r.project.client_name||'').toLowerCase().indexOf(q)>=0);
  });
  var box=document.getElementById('vt-list');
  if(!rows.length){
    var msg=vtFocus?'This project is not in your list.':q?'No client matches your search.':vtWho?'Walang client dito ang editor na ito.':{active:'No videos being tracked yet. Save a sale in Sales & Expenses, or open "No link yet".',none:'Every active project already has a tracking link.',delivered:'Nothing delivered yet.'}[vtTab];
    box.innerHTML='<div class="table-empty">'+vtEsc(msg)+'</div>'; return;
  }
  box.innerHTML=rows.slice(0,vtShown).map(vtCard).join('')
    +(rows.length>vtShown?'<button type="button" class="ghost-btn" data-vt="more">Show more ('+(rows.length-vtShown)+' left)</button>':'');
}

/* The admin's numbers. "Tapos" counts the videos in All projects, so both pages always agree. */
var vtPeriod='month', vtOuts, vtDashNo=0;
var VT_PERIODS=[['today','Today'],['7d','7 days'],['month','This month'],['last','Last month']];
function vtRange(){
  var d=new Date(),y=d.getFullYear(),m=d.getMonth(),n=d.getDate();
  if(vtPeriod==='today') return [new Date(y,m,n),new Date(y,m,n+1)];
  if(vtPeriod==='7d') return [new Date(y,m,n-6),new Date(y,m,n+1)];
  return vtPeriod==='last'?[new Date(y,m-1,1),new Date(y,m,1)]:[new Date(y,m,1),new Date(y,m+1,1)];
}
async function vtLoadDash(){
  if(currentUserRole!=='admin') return;
  var no=++vtDashNo,g=vtRange(),out=[];
  for(var from=0;;from+=1000){ // the database gives at most 1000 rows at a time
    var res=await sb.from('project_outputs').select('id,user_id').eq('type','video').gte('created_at',g[0].toISOString()).lt('created_at',g[1].toISOString()).order('id',{ascending:true}).range(from,from+999);
    if(no!==vtDashNo) return;
    if(res.error){ out=null; break; }
    out=out.concat(res.data||[]); if((res.data||[]).length<1000) break;
  }
  vtOuts=out; vtDash();
}
function vtLate(r){ var t=r.track; return t.stage!=='delivered'&&((t.eta&&t.eta<vtToday())||(t.stage!=='review'&&Date.now()-new Date(t.updated_at)>=VT_STALE_DAYS*864e5)); }
function vtDash(){
  var box=document.getElementById('vt-dash'); if(!box) return;
  if(currentUserRole!=='admin'){ box.innerHTML=''; return; }
  var g=vtRange(),by={},sum={work:0,review:0,late:0,rev:0,done:0};
  function add(id,k,n){ id=id||''; by[id]=by[id]||{work:0,review:0,late:0,rev:0,done:0}; by[id][k]+=n; sum[k]+=n; }
  vtTeam.forEach(function(p){ if(p.role==='editor') add(p.id,'done',0); });
  vtRows.forEach(function(r){
    var t=r.track; if(!t) return; var id=r.project.assigned_to;
    if(t.stage==='review') add(id,'review',1); else if(t.stage!=='delivered') add(id,'work',1);
    if(vtLate(r)) add(id,'late',1);
    (t.history||[]).forEach(function(h,i,all){ var at=new Date(h.at); if(i&&h.revision>all[i-1].revision&&at>=g[0]&&at<g[1]) add(id,'rev',1); });
  });
  (vtOuts||[]).forEach(function(o){ add(o.user_id,'done',1); });
  function num(n){ return vtOuts?n:'–'; }
  var name=function(id){ return id?vtNames[id]||'Unknown':'Walang editor'; };
  var ids=Object.keys(by).sort(function(a,b){ return by[b].done-by[a].done||by[b].work-by[a].work||name(a).localeCompare(name(b)); });
  var old=box.querySelector('details'),open=!old||old.open;
  box.innerHTML='<div class="vt-tabs">'+VT_PERIODS.map(function(p){ var on=p[0]===vtPeriod; return '<button type="button" class="proj-preset-pill'+(on?' active':'')+'" aria-pressed="'+on+'" data-vt="period" data-v="'+p[0]+'">'+p[1]+'</button>'; }).join('')+'</div>'
    +'<div class="vt-tiles">'+[['Videos na tapos',num(sum.done)],['Orders na ginagawa',sum.work],['Hinihintay ang client',sum.review],['Late o walang update',sum.late,sum.late>0]].map(function(x){ return '<div class="vt-tile'+(x[2]?' warn':'')+'"><b>'+x[1]+'</b><span>'+x[0]+'</span></div>'; }).join('')+'</div>'
    +(vtOuts!==null?'':'<div class="vt-warn">Hindi ma-load ang bilang ng tapos na videos. Pindutin ang Refresh.</div>')
    +'<details'+(open?' open':'')+'><summary>Bilang bawat editor</summary><table class="vt-table"><thead><tr><th scope="col">Editor</th><th scope="col">Tapos</th><th scope="col">Ginagawa</th><th scope="col">Review</th><th scope="col">Late</th><th scope="col">Revision</th></tr></thead><tbody>'
    +ids.map(function(id){ var n=by[id]; return '<tr><th scope="row">'+vtEsc(name(id))+'</th><td class="main">'+num(n.done)+'</td>'+['work','review','late','rev'].map(function(k){ return '<td class="'+(!n[k]?'zero':k==='late'?'late':'')+'">'+n[k]+'</td>'; }).join('')+'</tr>'; }).join('')
    +'</tbody></table><p class="vt-meta">Videos ang bilang ng Tapos at galing sa All projects. Orders ang bilang ng Ginagawa, Review at Late ngayon.</p></details>';
}

function vtWarnings(r){
  var t=r.track,w=[]; if(t.stage==='delivered') return w;
  var days=Math.floor((Date.now()-new Date(t.updated_at))/864e5);
  if(!r.project.assigned_to) w.push('No editor yet. Pick one so it shows in their list.');
  if(r.project.status==='Approved / Done') w.push('Project is marked Done, but the client still sees "'+VT_STAGES[vtIndex(t.stage)][1]+'".');
  else if(days>=VT_STALE_DAYS&&t.stage!=='review') w.push('No update for '+days+' days.');
  if(t.eta&&t.eta<vtToday()) w.push('Target date has passed. It is hidden from the client until you set a new one.');
  return w;
}

/* The finished video, playable on the card. Drive files must be shared as "Anyone with the link".
   It sits in a closed <details>, so nothing loads until someone opens it. */
function vtVideo(url){
  var u; try{ u=new URL(url); }catch(e){ return ''; }
  if(!/^https?:$/.test(u.protocol)) return '';
  var h=u.hostname.replace(/^www\./,''),p=u.pathname,m,src='',player;
  if(h==='drive.google.com'){
    if((m=/\/folders\/([\w-]+)/.exec(p))) src='https://drive.google.com/embeddedfolderview?id='+m[1]+'#grid';
    else if((m=/\/file\/(?:u\/\d+\/)?d\/([\w-]+)/.exec(p)||/^([\w-]+)$/.exec(u.searchParams.get('id')||''))) src='https://drive.google.com/file/d/'+m[1]+'/preview';
  } else if(h==='youtu.be'||h==='youtube.com'||h==='m.youtube.com'){
    m=/^([\w-]{6,20})$/.exec(h==='youtu.be'?p.slice(1):u.searchParams.get('v')||p.replace(/^\/(shorts|embed|live)\//,''));
    if(m) src='https://www.youtube-nocookie.com/embed/'+m[1];
  }
  if(src) player='<iframe class="vt-player" src="'+vtEsc(src)+'" title="Video" loading="lazy" allow="fullscreen; encrypted-media" allowfullscreen></iframe>';
  else if(/\.(mp4|webm|mov|m4v)$/i.test(p)) player='<video class="vt-player" src="'+vtEsc(u.href)+'" controls playsinline preload="none"></video>';
  else player='<div class="vt-warn">This link cannot play here ('+vtEsc(h)+'). Check that it is the video\'s Google Drive link.</div>';
  return '<details class="vt-watch"><summary>Watch the video</summary>'+player+'<a class="ghost-btn" href="'+vtEsc(u.href)+'" target="_blank" rel="noopener">Open in a new tab</a></details>';
}

// The editor's name tag, shown on the step the video is at. The client page never gets it.
function vtTag(id){
  var n=vtNames[id]; if(!n) return '<span class="vt-tag none">No editor yet</span>';
  return '<span class="vt-tag" title="Editor: '+vtEsc(n)+'"><i aria-hidden="true">'+vtEsc(Array.from(n.trim())[0]||'?')+'</i>'+vtEsc(n)+'</span>';
}

// Rush: a row of flames on top of the card. Drawn once, moved by theme.css only.
var VT_FIRE='<div class="vt-fire" aria-hidden="true">'+Array(14).join('<svg viewBox="0 0 24 30"><path fill="#ff5a1f" d="M12 0c1 6 9 9 9 18a9 9 0 0 1-18 3C2 14 8 12 7 5c3 1 5 4 5 7 2-3 1-8 0-12z"/><path fill="#ffc527" d="M12 13c1 4 5 5 5 10a5 5 0 0 1-10 0c0-4 4-5 5-10z"/></svg>')+'</div><div class="vt-rush-tag">RUSH</div>';
function vtCard(r){
  var p=r.project,t=r.track,pid=vtEsc(p.id);
  if(!t) return '<div class="editor-card vt-card vt-flat" data-pid="'+pid+'"><div><div class="editor-card-name">'+vtEsc(p.client_name)+'</div><div class="vt-meta vt-who-line">'+vtTag(p.assigned_to)+vtEsc(p.status)+'</div></div>'
    +'<button type="button" class="yellow-btn" data-vt="create">Create tracking link</button></div>';
  var i=vtIndex(t.stage),next=VT_STAGES[i+1];
  var steps=VT_STAGES.map(function(s,n){
    return '<button type="button" class="vt-step'+(n<i?' done':n===i?' now':'')+'" data-vt="stage" data-v="'+s[0]+'"'+(n===i?' aria-current="step"':'')+' title="Set to '+s[1]+'">'+s[1]+'</button>';
  }).join('');
  function f(label,name,attrs,val){ var id='vt-'+name+'-'+pid; return '<div class="form-field"><label class="form-label" for="'+id+'">'+label+'</label><input class="form-input" id="'+id+'" data-f="'+name+'" '+attrs+' value="'+vtEsc(val)+'"/></div>'; }
  function sel(label,name,opts){ var id='vt-'+name+'-'+pid; return '<div class="form-field"><label class="form-label" for="'+id+'">'+label+'</label><select class="form-select" id="'+id+'" data-f="'+name+'">'
    +opts.map(function(o){return '<option value="'+o[0]+'"'+(t[name]===o[0]?' selected':'')+'>'+o[1]+'</option>';}).join('')+'</select></div>'; }
  var linkField=f(t.stage==='editing'?'Finished video link':'Video link','video_url','type="url" inputmode="url" placeholder="Paste the Google Drive link"',t.video_url), atEdit=t.stage==='editing';
  return '<div class="editor-card vt-card'+(vtRush(r)?' vt-rush':'')+'" data-pid="'+pid+'">'+(vtRush(r)?VT_FIRE:'')
    +'<div class="editor-card-name">'+vtEsc(p.client_name)+'</div>'
    +'<div class="vt-meta">Updated '+vtEsc(new Date(t.updated_at).toLocaleString('en-PH',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}))+(vtNames[t.updated_by]?' by '+vtEsc(vtNames[t.updated_by]):'')+(t.revision?' · Revision '+t.revision:'')+'</div>'
    +'<div class="vt-bar5" aria-hidden="true">'+VT_STAGES.map(function(s,n){return '<i class="'+(n<=i?'on':'')+'"></i>';}).join('')+'</div>'
    +'<div class="vt-now">Step '+(i+1)+' of '+VT_STAGES.length+': <b class="now">'+VT_STAGES[i][1]+'</b>'+vtTag(p.assigned_to)+'</div>'
    +(!vtSent(t.stage)?'':vtInProjects(r)?'<div class="vt-ok">✓ Nasa All projects na, '+vtCount(t.videos_total)+'</div>':'<div class="vt-warn">Wala pa sa All projects. <button type="button" class="ghost-btn" data-vt="addproject">Idagdag sa All projects</button></div>')
    +vtWarnings(r).map(function(w){return '<div class="vt-warn">'+vtEsc(w)+'</div>';}).join('')
    +(currentUserRole==='admin'&&(!t.project_id||t.client_name)?'<div class="form-field vt-who"><label class="form-label" for="vt-who-'+pid+'">Editor</label><select class="form-select" id="vt-who-'+pid+'" data-vt-who>'+vtEditorOptions(p.assigned_to)+'</select></div>':'')
    +(t.videos_total>1&&next?'<div class="vt-count"><span>'+t.videos_done+' of '+t.videos_total+' videos finished</span>'+(t.videos_done<t.videos_total?'<button type="button" class="ghost-btn" data-vt="plus">+1 finished</button>':'')+'</div>':'')
    +(t.video_url?vtVideo(t.video_url):'')
    +(atEdit?linkField:'')
    +'<div class="vt-main">'
    +(next?'<button type="button" class="yellow-btn vt-go" data-vt="stage" data-v="'+next[0]+'">'+VT_NEXT[t.stage]+'</button>':'')
    +(t.stage==='review'||t.stage==='delivered'?'<button type="button" class="ghost-btn" data-vt="revise">Client wants changes</button>':'')
    +(r.undo?'<button type="button" class="ghost-btn" data-vt="undo">Undo</button>':'')
    +'<button type="button" class="ghost-btn" data-vt="message">Copy message for client</button></div>'
    +'<details class="vt-more"'+(r.open?' open':'')+'><summary>More options</summary>'
    +'<div class="vt-links"><button type="button" class="ghost-btn" data-vt="copy">Copy link only</button><a class="ghost-btn" href="'+vtEsc(vtLink(t))+'" target="_blank" rel="noopener">View as client</a></div>'
    +'<div class="vt-sub">Go to a different step</div><div class="vt-steps" role="group" aria-label="Go to a different step">'+steps+'</div>'
    +'<div class="vt-sub">Details the client sees</div><div class="vt-fields">'
    +f('What we are making','title','maxlength="120" placeholder="e.g. 3 product ads"',t.title)
    +f('Target date','eta','type="date"',t.eta)
    +f('Videos finished','videos_done','type="number" min="0" inputmode="numeric"',t.videos_done)
    +f('Videos in total','videos_total','type="number" min="1" inputmode="numeric"',t.videos_total)
    +(atEdit?'':linkField)
    +f('Note to client','note','maxlength="500" placeholder="e.g. Finishing the captions today"',t.note)
    +'</div><div class="vt-sub">How the client page looks</div><div class="vt-fields">'
    +f('Client brand color','accent','type="color"',t.accent)
    +sel('Animation','design',[['story','Mascot story'],['map','Map ride'],['factory','Video factory']])
    +sel('Background','look',[['dark','Dark'],['light','Light']])
    +sel('Language','lang',[['en','English'],['tl','Taglish']])
    +'</div><button type="button" class="yellow-btn" data-vt="save">Save details</button></details></div>';
}

/* Reads the card's fields. Returns null (after telling the editor) if something is off. */
function vtRead(card){
  var v={}; card.querySelectorAll('[data-f]').forEach(function(i){v[i.dataset.f]=i.value.trim();});
  function bad(name,msg){ vtPoint(card,name,msg); return null; }
  var total=Number(v.videos_total),done=Number(v.videos_done||0);
  if(!Number.isInteger(total)||total<1||total>500) return bad('videos_total','Videos in total must be from 1 to 500.');
  if(!Number.isInteger(done)||done<0||done>total) return bad('videos_done','Videos finished cannot be more than the total.');
  if(v.video_url&&!/^https?:\/\//i.test(v.video_url)) return bad('video_url','The video link must start with https://');
  return {title:v.title||null,eta:v.eta||null,note:v.note||null,video_url:v.video_url||null,videos_total:total,videos_done:done,accent:v.accent.toLowerCase(),design:v.design,look:v.look,lang:v.lang};
}

function vtPoint(card,name,msg){ // show the message and take the editor to the field, even if it is folded away
  var i=card.querySelector('[data-f="'+name+'"]'),d=i.closest('details'); if(d) d.open=true;
  showNotif(msg,'error'); i.focus();
}

async function vtSave(card,stage,revise){
  var r=vtRow(card.dataset.pid),t=r.track,patch=vtRead(card); if(!patch) return;
  var moving=stage&&stage!==t.stage;
  if((stage==='review'||stage==='delivered')&&!patch.video_url){
    return vtPoint(card,'video_url','Paste the video link first, so the client can watch it.');
  }
  if(moving&&vtSent(stage)&&!r.project.assigned_to&&!t.project_id){
    var who=card.querySelector('[data-vt-who]'); showNotif('Pick the editor first, so the video is counted under their name.','error'); if(who) who.focus(); return;
  }
  if(moving){
    patch.stage=stage;
    if(patch.note===t.note) patch.note=null; // the old note was about the previous stage
    if(stage==='delivered') patch.videos_done=patch.videos_total;
    if(revise) patch.revision=t.revision+1;
  }
  var res=await sb.from('video_tracking').update(patch).eq('id',t.id).select().maybeSingle();
  if(res.error||!res.data){ showNotif('Not saved: '+(res.error?res.error.message:'you do not have access to this project.'),'error'); return; }
  r.undoOutputs=null; r.undo=moving?{stage:t.stage,revision:t.revision,note:t.note,videos_done:t.videos_done}:null;
  if(moving) vtMovedAt=Date.now();
  r.track=res.data;
  showNotif(moving?'Client now sees: '+VT_STAGES[vtIndex(stage)][1]:'Saved. The client page is updated.','success');
  if(moving) logActivity('TRACKING_UPDATE',(r.project.client_name||'')+' — '+VT_STAGES[vtIndex(stage)][1]);
  var now=r.track;
  if(vtSent(now.stage)){ if(moving||t.video_url!==now.video_url||t.videos_total!==now.videos_total) await vtToProjects(r); }
  else if(t.stage==='delivered') await vtReopenProject(r);
  vtRedraw(r);
}

/* Sent for client review = the videos go to All projects by themselves, with the editor and the link,
   so nobody types them again. That page is where the editors' work is counted, so every video in the
   order gets its own row. A revision only changes the link, it never adds to the count.
   The step is already saved when this runs: a problem here is only reported, and the card keeps an
   "Idagdag sa All projects" button to try again. */
var VT_AUTO='Video output — Client Tracking';
function vtSent(stage){ return stage==='review'||stage==='delivered'; }
function vtInProjects(r){ return !!r.track.project_id&&(r.track.stage==='delivered'?r.project.status==='Approved / Done':r.counted>0); }
function vtMust(res){ if(res.error) throw new Error(res.error.message); return res.data; }
function vtUrlKey(u){ u=String(u||''); return (/[\w-]{20,}/.exec(u.replace(/^https?:\/\/[^\/]+/,''))||[u.split('?')[0]])[0]; } // same Drive file, even with a different ending
async function vtToProjects(r){
  try{
    var t=r.track,p=r.project,editor=p.assigned_to||currentUser.id,outs=[],made=false,key=vtUrlKey(t.video_url);
    if(String(p.id).indexOf('sale-')!==0) outs=vtMust(await sb.from('project_outputs').select('id,url,label').eq('project_id',p.id))||[];
    var isAuto=function(o){return String(o.label||'').indexOf(VT_AUTO)===0;};
    var typed=outs.filter(function(o){return !isAuto(o)&&vtUrlKey(o.url)===key;}).length; // already typed by hand
    // From a sale there is no project yet. A same-name project that already holds another video is an older job, so leave it.
    if(!t.project_id&&(String(p.id).indexOf('sale-')===0||(outs.length&&!typed))){
      p=vtMust(await sb.from('projects').insert({client_name:t.client_name,status:'In Production',assigned_to:editor}).select().maybeSingle());
      if(!p) throw new Error('no access'); made=true; outs=[];
    }
    if(!t.project_id){
      var link=await sb.from('video_tracking').update({project_id:p.id}).eq('id',t.id).select().maybeSingle();
      if(link.error||!link.data){ if(made) await sb.from('projects').delete().eq('id',p.id); throw new Error(link.error?link.error.message:'no access'); } // no double on the next try
      r.track=link.data;
    }
    vtRekey(r,Object.assign({},r.project,p,{assigned_to:editor}));
    var want=Math.max(0,t.videos_total-typed), auto=outs.filter(isAuto), add=[];
    if(auto.some(function(o){return o.url!==t.video_url;})) vtMust(await sb.from('project_outputs').update({url:t.video_url}).in('id',auto.map(function(o){return o.id;})));
    for(var i=auto.length;i<want;i++) add.push({project_id:p.id,user_id:editor,url:t.video_url,type:'video',label:VT_AUTO+(t.videos_total>1?' ('+(i+1)+')':'')});
    if(add.length){
      var got=vtMust(await sb.from('project_outputs').insert(add).select())||[];
      if(r.undo) r.undoOutputs=got.map(function(o){return o.id;});
      logActivity('OUTPUT_SUBMITTED',(p.client_name||'Project')+' — '+add.length+' video (Client Tracking)');
    }
    if(auto.length>want) vtMust(await sb.from('project_outputs').delete().in('id',auto.slice(want).map(function(o){return o.id;}))); // the order's total was lowered
    // Last on purpose: Done means everything above is saved.
    var status=t.stage==='delivered'?'Approved / Done':'In Production';
    var done=vtMust(await sb.from('projects').update({status:status,assigned_to:editor,updated_at:new Date().toISOString()}).eq('id',p.id).select().maybeSingle());
    if(!done) throw new Error('no access');
    r.project.status=status; r.counted=want+typed;
    await vtFreebiesToProject(t.sale_id,p.id);
    showNotif('Nasa All projects na: '+vtCount(t.videos_total)+' para kay '+(vtNames[editor]||'editor')+'. ✓','success');
  }catch(e){ r.counted=0; if(r.project.status==='Approved / Done') r.project.status=''; showNotif('Hindi naidagdag sa All projects: '+(e&&e.message||e)+'. Pindutin ang "Idagdag sa All projects" sa card.','error'); }
}
// The order's freebies go under the same project as its videos.
async function vtFreebiesToProject(saleId,projectId){
  if(!saleId) return;
  try{
    var f=(await sb.from('creatives_upload').select('*').eq('sale_id',saleId).maybeSingle()).data; if(!f||f.project_id) return;
    f=vtMust(await sb.from('creatives_upload').update({project_id:projectId}).eq('id',f.id).select().maybeSingle());
    if(f&&(f.status==='Done'||f.status==='Published')) await fbToOutputs(f);
  }catch(e){ console.error('freebies to project',e); }
}
function vtCount(n){ return n+(n>1?' videos':' video'); }
// The client asked for changes after delivery, or it was a wrong tap: the project is open again.
async function vtReopenProject(r){
  if(!r.track.project_id) return;
  var res=await sb.from('projects').update({status:'In Production',updated_at:new Date().toISOString()}).eq('id',r.track.project_id).select().maybeSingle();
  if(res.error||!res.data) showNotif('All projects still says Done: '+(res.error?res.error.message:'no access'),'error');
  else r.project.status='In Production';
}
// A sale's card gets a real project id once it is in All projects.
function vtRekey(r,p){
  var was=String(r.project.id),id=String(p.id); r.project=p; if(was===id) return;
  if(vtFocus===was) vtFocus=id;
  document.querySelectorAll('#vt-list .vt-card').forEach(function(c){ if(c.dataset.pid===was) c.dataset.pid=id; });
}

// Wrong tap: put the client page back to how it was.
async function vtUndo(card){
  var r=vtRow(card.dataset.pid),res=await sb.from('video_tracking').update(r.undo).eq('id',r.track.id).select().maybeSingle();
  if(res.error||!res.data){ showNotif('Not undone: '+(res.error?res.error.message:'you do not have access to this project.'),'error'); return; }
  var left=r.track.stage==='delivered'&&res.data.stage!=='delivered', out=r.undoOutputs;
  r.track=res.data; r.undo=null; r.undoOutputs=null; vtMovedAt=Date.now();
  showNotif('Undone. Client now sees: '+VT_STAGES[vtIndex(r.track.stage)][1],'success');
  logActivity('TRACKING_UPDATE',(r.project.client_name||'')+' — back to '+VT_STAGES[vtIndex(r.track.stage)][1]);
  if(left) await vtReopenProject(r);
  if(out&&out.length){ await sb.from('project_outputs').delete().in('id',out); r.counted=0; } // only what this tap added
  vtRedraw(r);
}

// Redraw only this card, so text typed in other cards stays.
function vtRedraw(r){
  var id=String(r.project.id);
  var el=Array.prototype.find.call(document.querySelectorAll('#vt-list .vt-card'),function(c){return c.dataset.pid===id;});
  if(!el) return;
  var d=el.querySelector('.vt-more'); r.open=!!(d&&d.open); el.outerHTML=vtCard(r);
}

async function vtCreate(card){
  var r=vtRow(card.dataset.pid);
  var stage=r.project.status==='In Production'?'editing':'received';
  var row={project_id:r.project.id,stage:stage};
  var brand=/#[0-9a-f]{6}\b/i.exec(r.project.color_primary||''); if(brand) row.accent=brand[0].toLowerCase(); // start with the client's own color
  var res=await sb.from('video_tracking').insert(row).select().maybeSingle();
  if(res.error||!res.data){
    showNotif(res.error&&res.error.code==='23505'?'This project already has a link. Refreshing...':'Link not created: '+(res.error?res.error.message:'no access'),'error');
    if(res.error&&res.error.code==='23505') loadClientTracking();
    return;
  }
  r.track=res.data; vtFocus=String(r.project.id);
  logActivity('TRACKING_CREATED',r.project.client_name||'');
  vtRender(); vtCopy(vtMessage(r.track),'Link created. Message copied, paste it in the client chat.');
}

function vtEditorOptions(sel){
  return '<option value="">Choose an editor</option>'+vtTeam.map(function(p){return '<option value="'+vtEsc(p.id)+'"'+(p.id===sel?' selected':'')+'>'+vtEsc(p.name||p.email)+'</option>';}).join('');
}

/* Sales & Expenses: a new sale opens the client's tracker by itself. The sale is already saved
   when this runs, so a problem here is only reported and never blocks the sale. */
async function vtFillSaleEditors(){
  var s=document.getElementById('fin-sale-editor'); if(!s||s.options.length>1) return;
  var res=await sb.from('profiles').select('id,name,email,role'); if(res.error) return;
  vtTeam=(res.data||[]).filter(function(p){return p.role!=='client';}); s.innerHTML=vtEditorOptions('');
  var c=document.getElementById('fin-sale-creator'),d=fbDefaultCreator(vtTeam); c.innerHTML=vtEditorOptions(d&&d.id).replace('Choose an editor','Choose an image creator');
}
function vtSaleFields(sale){ return {client_name:sale.client_name.slice(0,200),title:(sale.video_type||'').slice(0,120)||null,videos_total:Math.min(500,Math.max(1,sale.video_count||1)),rush:!!sale.rush}; }
// What the image creator needs to know. Never the amount or the contact: only admins see those.
function vtSaleDetails(sale){ return [sale.business,sale.video_type,(sale.order_types||[]).join(' + ')].filter(Boolean).join(' · ').slice(0,500)||null; }
async function vtFromSale(saleId,sale,editorId){
  try{
    var res=await sb.from('video_tracking').insert(Object.assign(vtSaleFields(sale),{sale_id:saleId,assigned_to:editorId||null})).select().maybeSingle();
    if(res.error||!res.data) throw new Error(res.error?res.error.message:'no access');
    logActivity('TRACKING_CREATED',sale.client_name);
    vtCopy(vtMessage(res.data),'Sale saved and tracking link made. Message copied, paste it in the client chat.');
  }catch(e){
    if(/video_tracking/.test(e.message)&&/schema cache|does not exist/.test(e.message)) return showNotif('Sale saved! ✓','success'); // the SQL has not been run yet
    showNotif('Sale saved, but no tracking link: '+e.message,'error');
  }
}
async function vtSyncSale(saleId,sale){ // a corrected name or count reaches the client page too
  var f=await sb.from('creatives_upload').select('id,freebies_count').eq('sale_id',saleId).maybeSingle();
  if(f.data) await sb.from('creatives_upload').update({client_name:sale.client_name,project_name:sale.client_name+' — '+(f.data.freebies_count||0)+' freebies',details:vtSaleDetails(sale),rush:!!sale.rush}).eq('id',f.data.id);
  var res=await sb.from('video_tracking').select('id,videos_done,project_id').eq('sale_id',saleId).maybeSingle(); if(res.error||!res.data) return;
  if(sale.order_types&&sale.order_types.indexOf('Video')<0){ // not a video order after all
    if(res.data.project_id) return showNotif('Nabilang na ang video ng order na ito sa All projects. Doon ito tanggalin kung mali.','error');
    if(await uiConfirm('Tanggalin sa Client Tracking?','Hindi na Video ang order na ito. Hindi na bubukas ang tracking link ng client.','Tanggalin')) await sb.from('video_tracking').delete().eq('id',res.data.id);
    return;
  }
  var v=vtSaleFields(sale); v.videos_total=Math.max(v.videos_total,res.data.videos_done); if(!v.title) delete v.title;
  var up=await sb.from('video_tracking').update(v).eq('id',res.data.id).select('*,projects(id,client_name,status,assigned_to)').maybeSingle(), t=up.data;
  if(t&&t.projects&&vtSent(t.stage)){ var p=t.projects; delete t.projects; await vtToProjects({project:p,track:t}); } // a corrected video count is counted right too
}

function vtCopy(text,ok){
  navigator.clipboard.writeText(text).then(function(){showNotif(ok,'success');},function(){window.prompt('Copy this:',text);});
}

document.addEventListener('DOMContentLoaded',function(){
  var page=document.getElementById('page-client-tracking'); if(!page) return;
  document.getElementById('vt-search').addEventListener('input',function(){ vtFocus=null; vtShown=VT_PAGE; vtRender(); });
  document.getElementById('vt-editor').addEventListener('change',function(){ vtWho=this.value; vtFocus=null; vtShown=VT_PAGE; vtRender(); });
  page.addEventListener('change',async function(e){
    if(!e.target.matches('[data-vt-who]')) return;
    var r=vtRow(e.target.closest('.vt-card').dataset.pid),id=e.target.value||null;
    var res=await sb.from('video_tracking').update({assigned_to:id}).eq('id',r.track.id).select().maybeSingle();
    if(res.error||!res.data){ e.target.value=r.project.assigned_to||''; showNotif('Not saved: '+(res.error?res.error.message:'no access'),'error'); return; }
    if(r.track.project_id&&id){ // already in All projects: move the count to the right editor
      var mv=[await sb.from('projects').update({assigned_to:id}).eq('id',r.track.project_id), await sb.from('project_outputs').update({user_id:id}).eq('project_id',r.track.project_id).eq('user_id',r.project.assigned_to||id)];
      if(mv[0].error||mv[1].error) showNotif('All projects still has the old editor: '+(mv[0].error||mv[1].error).message,'error');
    }
    r.track=res.data; r.project.assigned_to=id; showNotif(id?'Assigned to '+vtNames[id]:'Editor removed','success'); vtRedraw(r); vtDash(); vtLoadDash();
  });
  page.addEventListener('click',async function(e){
    var b=e.target.closest('[data-vt]'); if(!b||vtBusy) return;
    var act=b.dataset.vt,card=b.closest('.vt-card');
    if(act==='tab'){ vtTab=b.dataset.v; vtFocus=null; vtShown=VT_PAGE; return vtRender(); }
    if(act==='unfocus'){ var fr=vtRow(vtFocus); if(fr) vtTab=vtBucket(fr); vtFocus=null; return vtRender(); }
    if(act==='period'){ vtPeriod=b.dataset.v; return vtLoadDash(); }
    if(act==='more'){ vtShown+=VT_PAGE; return vtRender(); }
    if(act==='refresh') return loadClientTracking();
    var r=vtRow(card.dataset.pid);
    if(act==='copy') return vtCopy(vtLink(r.track),'Link copied');
    if(act==='message') return vtCopy(vtMessage(r.track),'Message copied. Paste it in the client chat.');
    if((act==='stage'||act==='revise')&&Date.now()-vtMovedAt<1200) return; // a double tap must not skip a step
    vtBusy=true; b.disabled=true;
    try{
      if(act==='create') await vtCreate(card);
      if(act==='save') await vtSave(card);
      if(act==='undo') await vtUndo(card);
      if(act==='addproject'){ await vtToProjects(r); vtRedraw(r); }
      if(act==='plus'){ var n=card.querySelector('[data-f="videos_done"]'),was=n.value; n.value=r.track.videos_done+1; await vtSave(card); if(n.isConnected) n.value=was; }
      if(act==='stage') await vtSave(card,b.dataset.v);
      if(act==='revise') await vtSave(card,'editing',true);
    }catch(err){ showNotif('Not saved: '+(err&&err.message||err),'error'); }
    finally{ vtBusy=false; b.disabled=false; vtDash(); vtLoadDash(); }
  });
});

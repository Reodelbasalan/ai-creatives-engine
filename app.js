const SUPABASE_URL='https://csyrwvimhvhqurqlrkkw.supabase.co';
const SUPABASE_KEY='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNzeXJ3dmltaHZocXVycWxya2t3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE0MDE1ODUsImV4cCI6MjA5Njk3NzU4NX0.APMpi2u9sbzuWNJ1-y__FDMCxYb1KPoe11K_Xjnl4p0';
const{createClient}=supabase;
const sb=createClient(SUPABASE_URL,SUPABASE_KEY);

// The AI endpoints spend credits, so every call carries the user's login
async function apiFetch(url,opts){
  var{data}=await sb.auth.getSession();
  var token=data?.session?.access_token;
  var res=await fetch(url,Object.assign({},opts,{headers:Object.assign({},opts.headers,token?{Authorization:'Bearer '+token}:{})}));
  if([401,403,413,503].indexOf(res.status)>=0){
    var d=await res.json().catch(function(){return{};});
    throw new Error(d.error||'Hindi natuloy ('+res.status+'). Subukan ulit.');
  }
  return res;
}

// These tables have no foreign key to profiles or projects, so Supabase cannot join them
// (the whole list would fail). Load the rows first, then look the names up.
async function withNames(query,table='profiles',cols='name,email',key='user_id'){
  var res=await query, rows=[].concat(res.data||[]);
  var ids=[...new Set(rows.map(function(r){return r[key];}).filter(Boolean))];
  if(!ids.length) return res;
  var found=await sb.from(table).select('id,'+cols).in('id',ids), byId={};
  (found.data||[]).forEach(function(x){byId[x.id]=x;});
  rows.forEach(function(r){r[table]=byId[r[key]]||null;});
  return res;
}
let currentUser=null,currentUserRole='editor',selectedToneVal='',currentProjectId=null,allProjects=[];
let adminNotes=[],clientNotes=[],uploadedImages=[];

// AUTH
function toggleLoginPasswordVisibility(){
  var pw=document.getElementById('login-password');
  var btn=document.getElementById('login-pw-toggle');
  if(!pw||!btn) return;
  var showing=pw.type==='text';
  pw.type=showing?'password':'text';
  btn.innerHTML=showing
    ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>'
    : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.94 10.94 0 0112 20c-7 0-11-8-11-8a21.8 21.8 0 015.06-6.06M9.9 4.24A10.94 10.94 0 0112 4c7 0 11 8 11 8a21.8 21.8 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
}

// I-load ang naka-save na email. Hindi kailanman sine-save ang password;
// binubura rin dito ang password na naiwan ng lumang version.
(function(){
  try{
    localStorage.removeItem('ace_remember_pass');
    var savedEmail=localStorage.getItem('ace_remember_email');
    if(savedEmail){
      var emailEl=document.getElementById('login-email');
      var rememberEl=document.getElementById('login-remember');
      if(emailEl) emailEl.value=savedEmail;
      if(rememberEl) rememberEl.checked=true;
    }
  }catch(e){}
})();

async function doLogin(){
  const email=document.getElementById('login-email').value.trim();
  const pass=document.getElementById('login-password').value;
  const err=document.getElementById('auth-err');
  const btn=document.getElementById('login-btn');
  err.style.display='none';btn.textContent='Signing in...';btn.disabled=true;
  // I-save o i-clear ang naka-remember na email base sa checkbox
  try{
    var rememberEl=document.getElementById('login-remember');
    if(rememberEl && rememberEl.checked){
      localStorage.setItem('ace_remember_email',email);
    } else {
      localStorage.removeItem('ace_remember_email');
    }
  }catch(e){}
  
  // Step 1: Try to sign in
  let signInError=null;
  try{
    const result=await sb.auth.signInWithPassword({email,password:pass});
    if(result.data&&result.data.user){
      btn.textContent='Sign in →';btn.disabled=false;
      currentUser=result.data.user;loadUserRole(currentUser);showApp();return;
    }
    signInError=result.error;
  }catch(e){signInError=e;}
  
  // Step 2: Check if session exists anyway (schema errors)
  try{
    await new Promise(r=>setTimeout(r,500));
    const{data:sd}=await sb.auth.getSession();
    if(sd&&sd.session&&sd.session.user){
      btn.textContent='Sign in →';btn.disabled=false;
      currentUser=sd.session.user;loadUserRole(currentUser);showApp();return;
    }
  }catch(e){}
  
  // Step 3: Show error only if truly failed
  btn.textContent='Sign in →';btn.disabled=false;
  const msg=signInError?.message||'Login failed';
  if(msg.toLowerCase().includes('invalid')||msg.toLowerCase().includes('credentials')){
    err.textContent='Invalid email or password.';
  } else if(msg.toLowerCase().includes('schema')||msg.toLowerCase().includes('database')){
    err.textContent='Connection issue. Please try again.';
  } else {
    err.textContent=msg;
  }
  err.style.display='block';
}



// ═══════════════════════════════════════
// OUTPUT TRACKER
// ═══════════════════════════════════════

async function loadOutputs(projectId){
  var{data}=await sb.from('project_outputs').select('*').eq('project_id',projectId).order('created_at',{ascending:false});
  var outputs=data||[];
  var el=document.getElementById('modal-outputs');
  if(!el)return;
  if(!outputs.length){
    el.innerHTML='<div style="font-size:11px;color:var(--text3);padding:6px 0;margin-bottom:4px">No outputs yet — add a link below.</div>';
    return;
  }
  var typeIcons={video:'🎬',image:'🖼️',blueprint:'📄',other:'📎'};
  el.innerHTML=outputs.map(function(o){
    var icon=typeIcons[o.type]||'📎';
    var date=new Date(o.created_at).toLocaleDateString('en-PH',{month:'short',day:'numeric'});
    return '<div style="display:flex;align-items:center;gap:8px;padding:8px 10px;background:var(--bg3);border:0.5px solid var(--border2);border-radius:var(--radius);margin-bottom:6px">'
      +'<span style="font-size:16px">'+icon+'</span>'
      +'<div style="flex:1;min-width:0">'
      +'<a href="'+ctHref(o.url)+'" target="_blank" style="font-size:12px;color:var(--yellow);font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:block">'+ctEsc(o.label)+'</a>'
      +'<div style="font-size:10px;color:var(--text3)">'+o.type+' · '+date+'</div>'
      +'</div>'
      +'<button onclick="deleteOutput(\''+o.id+'\')" style="background:none;border:none;color:var(--text4);cursor:pointer;font-size:14px;padding:2px 6px">✕</button>'
      +'</div>';
  }).join('');
}

async function addOutput(markDone){
  if(!currentProjectId)return;
  var submitBtn=document.getElementById('modal-submit-output-btn');
  var doneBtn=document.getElementById('modal-submit-done-btn');
  if(submitBtn&&submitBtn.disabled) return; // already submitting — ignore extra clicks
  var url=document.getElementById('output-url-input')?.value?.trim();
  var sheetUrl=document.getElementById('output-sheet-input')?.value?.trim()||'';
  var type=document.getElementById('output-type-select')?.value||'video';
  var notes=document.getElementById('output-notes-input')?.value?.trim()||'';
  if(!url){showNotif('Paste a URL first','error');return;}

  var submitBtnHtml=submitBtn?submitBtn.innerHTML:'';
  var doneBtnHtml=doneBtn?doneBtn.innerHTML:'';
  if(submitBtn){submitBtn.disabled=true;submitBtn.innerHTML='<span class="spinner"></span> Submitting...';}
  if(doneBtn)doneBtn.disabled=true;

  try{
    var typeLabels={video:'Video output',image:'Image output',blueprint:'Blueprint PDF',other:'File'};
    var label=typeLabels[type]||'Output';
    if(notes)label=label+' — '+notes.substring(0,30);
    var{error}=await sb.from('project_outputs').insert({
      project_id:currentProjectId,
      user_id:currentUser.id,
      url:url,type:type,label:label
    });
    if(error){showNotif('Error: '+error.message,'error');return;}
    if(sheetUrl && sheetUrl!==url){
      try{
        await sb.from('project_outputs').insert({
          project_id:currentProjectId,
          user_id:currentUser.id,
          url:sheetUrl,type:'other',
          label:'📊 Excel / Sheet'+(notes?' — '+notes.substring(0,20):'')
        });
      }catch(e){}
    }
    logActivity('OUTPUT_ADDED',label);
    // Mark done if requested — otherwise still touch updated_at so this shows
    // up in All Projects' date-filter/list as fresh activity today
    var project=allProjects.find(function(p){return p.id===currentProjectId;});
    if(markDone){
      await sb.from('projects').update({status:'Approved / Done',updated_at:new Date().toISOString()}).eq('id',currentProjectId);
      showNotif('Output submitted + marked Done! ✅','success');
    } else {
      await sb.from('projects').update({updated_at:new Date().toISOString()}).eq('id',currentProjectId);
      showNotif('Output added! ✓','success');
    }
    document.getElementById('output-url-input').value='';
    document.getElementById('output-sheet-input').value='';
    document.getElementById('output-notes-input').value='';
    loadOutputs(currentProjectId);
    // Auto notify client if project has client_id
    if(project?.client_id){
      await sb.from('notifications').insert({
        user_id:project.client_id,
        message:'Your project "'+project.client_name+'" has a new '+type+' output ready!',
        type:'output',
        project_id:currentProjectId,
        is_read:false
      }).then(function(){},function(){});
    }
    // Refresh lists so the completed client's details show up right away
    loadAllProjects();
    if(currentUserRole==='admin')loadDashboard();
    if(markDone){
      var statusSel=document.getElementById('modal-status-select');
      if(statusSel)statusSel.value='Approved / Done';
    }
  } catch(err){
    showNotif('Error: '+(err?.message||err),'error');
  } finally {
    if(submitBtn){submitBtn.disabled=false;submitBtn.innerHTML=submitBtnHtml;}
    if(doneBtn){doneBtn.disabled=false;doneBtn.innerHTML=doneBtnHtml;}
  }
}

async function deleteOutput(id){
  if(!confirm('Delete this output?'))return;
  await sb.from('project_outputs').delete().eq('id',id);
  showNotif('Output removed','success');
  loadOutputs(currentProjectId);
}

// ═══════════════════════════════════════
// NOTIFICATION SYSTEM
// ═══════════════════════════════════════

var notifInterval=null;

async function loadNotifications(){
  var{data}=await sb.from('projects')
    .select('*')
    .eq('status','Ready for Editor')
    .order('updated_at',{ascending:false});
  var items=data||[];
  notifCount=items.length;
  var bell=document.getElementById('notif-bell-count');
  if(bell){bell.textContent=notifCount;bell.style.display=notifCount>0?'flex':'none';}
  // Load user-specific notifications
  if(currentUser){
    var{data:userNotifs}=await sb.from('notifications')
      .select('*').eq('user_id',currentUser.id)
      .eq('is_read',false).order('created_at',{ascending:false}).limit(10);
    var unread=(userNotifs||[]).length;
    if(unread>0&&bell){
      bell.textContent=unread;bell.style.display='flex';
    }
  }
  // Poll every 30 seconds
  if(!notifInterval)notifInterval=setInterval(loadNotifications,30000);
}

async function toggleNotifPanel(){
  var panel=document.getElementById('notif-panel');
  if(!panel)return;
  var isOpen=panel.style.display==='block';
  panel.style.display=isOpen?'none':'block';
  if(!isOpen)await refreshNotifPanel();
}

async function refreshNotifPanel(){
  var list=document.getElementById('notif-list');
  if(!list)return;
  list.innerHTML='<div style="padding:1rem;text-align:center;font-size:11px;color:var(--text3)">Loading...</div>';
  // Get assigned projects (for editors) or all active (for admin)
  var items=[];
  if(currentUserRole==='admin'){
    var{data}=await sb.from('projects').select('*').in('status',['Ready for Editor','In Production']).order('updated_at',{ascending:false}).limit(8);
    items=data||[];
  } else {
    var{data}=await sb.from('projects').select('*').eq('assigned_to',currentUser.id).neq('status','Approved / Done').order('updated_at',{ascending:false}).limit(8);
    items=data||[];
  }
  // Get user notifications
  var userNotifHtml='';
  if(currentUser){
    var{data:uNotifs}=await sb.from('notifications').select('*').eq('user_id',currentUser.id).order('created_at',{ascending:false}).limit(5);
    if(uNotifs?.length){
      userNotifHtml=uNotifs.map(function(n){
        var bg=n.is_read?"":"var(--yellow-dim)";
        var time=new Date(n.created_at).toLocaleString("en-PH",{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"});
        return '<div class="notif-item" data-nid="'+n.id+'" style="padding:10px 14px;border-bottom:0.5px solid var(--border);background:'+bg+';cursor:pointer">'
          +'<div style="font-size:11px;color:var(--text)">'+( n.is_read?"":"🔔 ")+ctEsc(n.message)+'</div>'
          +'<div style="font-size:9px;color:var(--text3);margin-top:2px">'+time+'</div></div>';
      }).join("");
    }
  }
  var projHtml=items.length?items.map(function(p){
    return '<div class="proj-notif-item" data-pid="'+p.id+'" style="padding:10px 14px;border-bottom:0.5px solid var(--border);cursor:pointer;display:flex;align-items:center;gap:8px">'
      +'<div style="flex:1"><div style="font-size:12px;color:var(--text);font-weight:500">'+ctEsc(p.client_name)+'</div>'
      +'<div style="font-size:10px;color:var(--text3);margin-top:1px">'+p.status+' · '+new Date(p.updated_at||p.created_at).toLocaleDateString("en-PH",{month:"short",day:"numeric"})+'</div></div>'
      +statusBadge(p.status)
      +'</div>';
  }).join(""):'<div style="padding:1.5rem;text-align:center;font-size:12px;color:var(--text3)">All clear! ✓</div>';
  list.innerHTML=(userNotifHtml||"")+projHtml;
  // Attach event listeners
  setTimeout(function(){
    list.querySelectorAll(".notif-item").forEach(function(el){el.addEventListener("click",function(){markRead(this.dataset.nid);});});
    list.querySelectorAll(".proj-notif-item").forEach(function(el){el.addEventListener("click",function(){openModal(this.dataset.pid);toggleNotifPanel();});});
  },100);
}

async function markRead(notifId){
  await sb.from('notifications').update({is_read:true}).eq('id',notifId);
  refreshNotifPanel();loadNotifications();
}

async function markAllRead(){
  if(!currentUser)return;
  await sb.from('notifications').update({is_read:true}).eq('user_id',currentUser.id);
  refreshNotifPanel();loadNotifications();
  showNotif('All marked as read ✓','success');
}

// Send notification to editor when assigned
async function notifyEditorAssigned(editorId,projectName){
  if(!editorId)return;
  await sb.from('notifications').insert({
    user_id:editorId,
    message:'New project assigned to you: "'+projectName+'"',
    type:'assignment',
    is_read:false
  }).then(function(){},function(){});
}


// ═══════════════════════════════════════
// SECURITY + AUTO-SAVE SYSTEM
// ═══════════════════════════════════════

// SESSION TIMEOUT - 30 mins inactivity
var inactivityTimer=null;
var SESSION_TIMEOUT=30*60*1000;

function resetInactivityTimer(){
  clearTimeout(inactivityTimer);
  inactivityTimer=setTimeout(function(){
    showNotif('Session expired. Please login again.','error');
    setTimeout(function(){sb.auth.signOut().then(function(){location.reload();});},2000);
  },SESSION_TIMEOUT);
}

function initSecurityListeners(){
  ['mousemove','keydown','click','scroll','touchstart'].forEach(function(evt){
    document.addEventListener(evt,resetInactivityTimer,{passive:true});
  });
  resetInactivityTimer();
}

// ROLE-BASED PAGE PROTECTION
var ADMIN_PAGES=['dashboard','new-project','all-projects','users','clients','analytics','submission','settings','chat','activity','attendance'];
var EDITOR_PAGES=['editor-portal','client-tracking','all-projects','chat','profile','worklog','clients','activity','attendance','for-upload','advertiser-tasks'];
var CLIENT_PAGES=['client-dashboard','profile','sales-tracker','client-creatives','client-materials'];

function canAccessPage(page){
  if(currentUserRole==='admin')return true;
  if(currentUserRole==='client')return CLIENT_PAGES.indexOf(page)>=0;
  return EDITOR_PAGES.indexOf(page)>=0;
}

// ACTIVITY LOG
async function logActivity(action,details){
  try{
    await sb.from('activity_logs').insert({
      user_id:currentUser?.id,
      action:action,
      details:details||null,
      created_at:new Date().toISOString()
    });
  }catch(e){}
}

// AUTO-SAVE new project form
var autoSaveTimer=null;

function initAutoSave(){
  var fields=['f-client','f-biztype','f-product','f-pain','f-usp','f-audience','f-goal','f-emphasize','f-brief','f-script'];
  fields.forEach(function(id){
    var el=document.getElementById(id);
    if(el){
      // Restore saved value
      var saved=localStorage.getItem('ace_draft_'+id);
      if(saved&&!el.value)el.value=saved;
      // Auto-save on input
      el.addEventListener('input',function(){
        clearTimeout(autoSaveTimer);
        autoSaveTimer=setTimeout(function(){
          fields.forEach(function(fid){
            var fel=document.getElementById(fid);
            if(fel&&fel.value)localStorage.setItem('ace_draft_'+fid,fel.value);
          });
          showDraftSaved();
        },1500);
      });
    }
  });
}

function showDraftSaved(){
  var el=document.getElementById('draft-saved-indicator');
  if(!el)return;
  el.style.opacity='1';
  setTimeout(function(){el.style.opacity='0';},2000);
}

function clearDraft(){
  var fields=['f-client','f-biztype','f-product','f-pain','f-usp','f-audience','f-goal','f-emphasize','f-brief','f-script'];
  fields.forEach(function(id){localStorage.removeItem('ace_draft_'+id);});
}


async function loadUserRole(user){
  var email=(user?.email||'').toLowerCase();
  var ADMIN_EMAILS=['admin@aicreatives.com','hazel@aicreatives.com','mheca@aicreatives.com'];
  // Check DB for actual role
  var{data}=await sb.from('profiles').select('role,name').eq('id',user.id).maybeSingle();
  if(data?.role==='client'){
    currentUserRole='client';
  } else if(data?.role==='brand_intern'){
    currentUserRole='brand_intern';
  } else if(data?.role==='caller'){
    currentUserRole='caller';
  } else if(data?.role==='advertiser'){
    currentUserRole='advertiser';
  } else if(data?.role==='admin'||ADMIN_EMAILS.indexOf(email)!==-1){
    currentUserRole='admin';
  } else {
    currentUserRole='editor';
  }
  // Update sidebar display name
  var nameEl=document.getElementById('user-name-display');
  var roleEl=document.getElementById('user-role-label');
  var roleLabel=currentUserRole==='admin'?'Super Admin':currentUserRole==='client'?'Client':currentUserRole==='brand_intern'?'Brand Intern':currentUserRole==='caller'?'Caller (VA)':currentUserRole==='advertiser'?'Advertiser':'Editor';
  if(nameEl)nameEl.textContent=data?.name||email;
  if(roleEl)roleEl.textContent=roleLabel;
  document.getElementById('user-email-label').textContent=email;
  document.getElementById('user-role-label').textContent=roleLabel;
  applyRoleUI();
  sb.from('profiles').select('role').eq('id',user.id).maybeSingle().then(({data})=>{
    if(data?.role&&currentUserRole!=='admin'&&ADMIN_EMAILS.indexOf(email)===-1){
      currentUserRole=data.role;
      var lbl=currentUserRole==='admin'?'Super Admin':currentUserRole==='client'?'Client':currentUserRole==='brand_intern'?'Brand Intern':currentUserRole==='caller'?'Caller (VA)':currentUserRole==='advertiser'?'Advertiser':'Editor';
      document.getElementById('user-role-label').textContent=lbl;
      applyRoleUI();
    }
  }).catch(()=>{});
}

// Non-admin accounts allowed to see Sales & Expenses (VAs who input sales).
// Edit this list (or ask Claude to) to add/remove people.
var FINANCE_ALLOWED_EMAILS=['hazel@aicreatives.com','mheca@aicreatives.com'];
function canAccessFinance(){
  return currentUserRole==='admin' || FINANCE_ALLOWED_EMAILS.indexOf((currentUser?.email||'').toLowerCase())>=0;
}

function navIdsToPages(navIds){
  return navIds.map(function(n){ return n.replace(/^nav-/,''); });
}

function goLastPageOrDefault(allowedPages,defaultPage){
  var last=null;
  try{ last=localStorage.getItem('ace_last_page'); }catch(e){}
  if(last && (allowedPages===null || allowedPages.indexOf(last)>=0) && document.getElementById('page-'+last)){
    showPage(last);
  } else {
    showPage(defaultPage);
  }
}

function applyRoleUI(){
  var isAdmin=currentUserRole==='admin';
  var isEditor=currentUserRole==='editor';
  var isClient=currentUserRole==='client';

  if(isAdmin){
    // Admin sees everything — pwedeng mag-land kahit saang page huling binisita
    document.querySelectorAll('.admin-only').forEach(function(el){el.style.display='';});
    document.querySelectorAll('.nav-item').forEach(function(el){el.style.display='flex';});
    goLastPageOrDefault(null,'dashboard');

  } else if(isEditor){
    // Editor — limited nav only
    document.querySelectorAll('.nav-item').forEach(function(el){el.style.display='none';});
    // Hide admin-only elements first
    document.querySelectorAll('.admin-only').forEach(function(el){el.style.display='none';});
    // Show editor-allowed nav items — force show even if admin-only class
    var editorNavs=['nav-editor-portal','nav-client-tracking','nav-all-projects','nav-chat','nav-profile','nav-worklog','nav-clients','nav-activity','nav-attendance','nav-for-upload','nav-extensions','nav-social','nav-brand','nav-sales-tracker','nav-advertiser-tasks'];
    if(canAccessFinance()) editorNavs.push('nav-finance','nav-yearly-data','nav-proposal-gpt');
    editorNavs.forEach(function(id){
      var el=document.getElementById(id);
      if(el){el.style.display='flex';el.style.setProperty('display','flex','important');}
    });
    goLastPageOrDefault(navIdsToPages(editorNavs),'editor-portal');

  } else if(isClient){
    // Client — most restricted
    document.querySelectorAll('.nav-item').forEach(function(el){el.style.display='none';});
    document.querySelectorAll('.admin-only').forEach(function(el){el.style.display='none';});
    var clientNavs=['nav-client-dashboard','nav-profile','nav-client-creatives','nav-client-materials','nav-sales-tracker'];
    clientNavs.forEach(function(id){
      var el=document.getElementById(id);
      if(el)el.style.display='flex';
    });
    goLastPageOrDefault(navIdsToPages(clientNavs),'client-dashboard');
    loadClientDashboard();

  } else if(currentUserRole==='brand_intern'){
    // Brand Intern — Own Brand Creatives only
    document.querySelectorAll('.nav-item').forEach(function(el){el.style.display='none';});
    document.querySelectorAll('.admin-only').forEach(function(el){el.style.display='none';});
    var internNavs=['nav-brand','nav-profile','nav-advertiser-tasks'];
    internNavs.forEach(function(id){
      var el=document.getElementById(id);
      if(el)el.style.display='flex';
    });
    goLastPageOrDefault(navIdsToPages(internNavs),'brand');

  } else if(currentUserRole==='caller'){
    // Caller (VA) — Call Tracker (own calls) + Sales & Expenses kung naka-whitelist
    document.querySelectorAll('.nav-item').forEach(function(el){el.style.display='none';});
    document.querySelectorAll('.admin-only').forEach(function(el){el.style.display='none';});
    var callerNavs=['nav-call-tracker','nav-leads-signup','nav-profile'];
    if(canAccessFinance()) callerNavs.push('nav-finance','nav-yearly-data','nav-proposal-gpt');
    callerNavs.forEach(function(id){
      var el=document.getElementById(id);
      if(el){el.style.display='flex';el.style.setProperty('display','flex','important');}
    });
    goLastPageOrDefault(navIdsToPages(callerNavs),'call-tracker');

  } else if(currentUserRole==='advertiser'){
    // Advertiser — Advertiser Tasks only (sarili + admin pwede mag-assign)
    document.querySelectorAll('.nav-item').forEach(function(el){el.style.display='none';});
    document.querySelectorAll('.admin-only').forEach(function(el){el.style.display='none';});
    var advNavs=['nav-advertiser-tasks','nav-profile'];
    advNavs.forEach(function(id){
      var el=document.getElementById(id);
      if(el)el.style.display='flex';
    });
    goLastPageOrDefault(navIdsToPages(advNavs),'advertiser-tasks');
  }
  lsBadge();
}

async function doLogout(){
  await sb.auth.signOut();
  document.getElementById('app').style.display='none';
  document.getElementById('auth-screen').style.display='flex';
  currentUser=null;currentUserRole='editor';
}

function showApp(){
  document.getElementById('auth-screen').style.display='none';
  document.getElementById('app').style.display='block';
  initSecurityListeners();
  logActivity('LOGIN','User logged in');
  initTimeInSystem();
  if(currentUserRole==='admin'){loadDashboard();loadNotifications();}
  else if(currentUserRole==='client'){showPage('client-dashboard');loadClientDashboard();}
  else{loadEditorPortal();loadNotifications();}
}

// AI tools are switched off (see api/_auth.js); their pages stay hidden
var AI_OFF_PAGES=['automation','image-creatives','settings'];
function showPage(page){
  if(AI_OFF_PAGES.indexOf(page)>=0) page=currentUserRole==='admin'?'dashboard':'profile';
  if(page!=='client-brand' && typeof cbRestoreStrategyHome==='function') cbRestoreStrategyHome();
  document.querySelectorAll('.page').forEach(p=>p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n=>n.classList.remove('active'));
  const pg=document.getElementById('page-'+page);if(pg)pg.classList.add('active');
  const nv=document.getElementById('nav-'+page);if(nv)nv.classList.add('active');
  try{ localStorage.setItem('ace_last_page',page); }catch(e){}
  const titles={'for-upload':'Client Freebies Upload',dashboard:'Dashboard','new-project':'New project','all-projects':'All projects','editor-portal':'My tasks',users:'Team members',analytics:'Analytics',finance:'Sales & Expenses','yearly-data':'Yearly Data',submission:'Client form',settings:'Settings',chat:'Team chat',profile:'My profile',clients:'Clients','client-dashboard':'My dashboard',activity:'Activity log',attendance:'Attendance',worklog:'Work log',automation:'Automation Pipeline','image-creatives':'⚡ Image Creatives',extensions:'Extensions',social:'Social Posting',brand:'Own Brand Creatives','client-brand':'Client Brand Creatives','call-tracker':'Call Tracker','leads-signup':'Leads Sign Up','advertiser-tasks':'Advertiser Tasks','sales-tracker':'Sales & Ads Tracker','creatives-tracking':'Creatives Tracking','client-onboarding':'Client Onboarding','client-creatives':'My Creatives','client-materials':'My Materials','proposal-builder':'Proposal Builder','proposal-gpt':'ChatGPT Proposal','task-scheduler':'Task Scheduler','client-tracking':'Client Tracking'};
  document.getElementById('topbar-title').textContent=titles[page]||page;
  var tbCenter=document.getElementById('topbar-center');
  if(tbCenter) tbCenter.style.display = (page==='image-creatives') ? 'flex' : 'none';
  if(page==='all-projects'){loadAllProjects();loadApSubmitProjectSelect();loadApOutputsTable();}
  if(page==='new-project'){loadAssignDropdown(); if(typeof npStartPolling==='function') npStartPolling(); if(typeof npLoadHistory==='function') npLoadHistory(); setTimeout(function(){if(typeof fbValidateSubmit==='function')fbValidateSubmit(); var atab=document.getElementById('tab-paste')?.classList.contains('active')?'paste':'manual'; if(typeof switchTab==='function') switchTab(atab);},500);}
  if(page==='editor-portal')loadEditorPortal();
  if(page==='client-tracking')loadClientTracking();
  if(page==='users')loadUsers();
  if(page==='dashboard')loadDashboard();
  if(page==='analytics')loadAnalytics();
  if(page==='finance'){if(!canAccessFinance()){showNotif('Admin only!','error');return;}loadFinancePage();}
  if(page==='yearly-data'){if(!canAccessFinance()){showNotif('Admin only!','error');return;}loadYearlyPage();}
  if(page==='outputs'){if(currentUserRole!=='admin'){showNotif('Admin only!','error');return;}loadOutputsTable();loadMonthlyOutputSummary();}
  if(page==='clients')loadClients();
  if(page==='for-upload')loadForUpload();
  if(page==='activity')loadActivityLog();
  if(page==='attendance'){var today=new Date().toISOString().slice(0,10);var df=document.getElementById('attendance-date');if(df&&!df.value)df.value=today;loadAttendance();}
  if(page==='worklog')loadWorkLog();
  if(page==='client-dashboard')loadClientDashboard();
  if(page==='settings'){ loadConnectors(); if(currentUserRole==='admin'){loadSettings();} }
  if(page==='automation'){loadAutomationProjects();}
  if(page==='social'){loadSocial();}
  if(page==='brand'){loadBrandCreatives();}
  if(page==='client-brand'){loadClientBrandCreatives();}
  if(page==='call-tracker'){loadCallTracker();}
  if(page==='leads-signup'){loadLeads();}
  if(page==='advertiser-tasks'){loadAdvertiserTasks();}
  if(page==='sales-tracker'){loadSalesTracker();}
  if(page==='creatives-tracking'){loadCreativeTrack();}
  if(page==='client-onboarding'){loadClientOnb();}
  if(page==='proposal-builder'){loadProposals();}
  if(page==='proposal-gpt'){loadProposalGpt();}
  if(page==='task-scheduler'){loadTaskScheduler();}
  if(page==='client-creatives'){loadClientCreatives();}
  if(page==='client-materials'){loadClientMaterials();}
  if(page==='chat'){loadChat();}
  if(page==='profile'){loadProfile();}
}

// NOTES
function addNote(type){
  const input=document.getElementById(type+'-note-input');
  const text=input.value.trim();
  if(!text)return;
  if(type==='admin')adminNotes.push(text);else clientNotes.push(text);
  input.value='';renderNotes(type);
}

function renderNotes(type){
  const notes=type==='admin'?adminNotes:clientNotes;
  const list=document.getElementById(type+'-notes-list');
  list.innerHTML=notes.map((n,i)=>`
    <div class="note-item">
      <div class="note-dot"></div>
      <div class="note-text">${n}</div>
      <button class="note-del" onclick="removeNote('${type}',${i})">×</button>
    </div>`).join('');
}

function removeNote(type,i){
  if(type==='admin')adminNotes.splice(i,1);else clientNotes.splice(i,1);
  renderNotes(type);
}

// IMAGE UPLOAD
function handleImageUpload(e){
  const files=Array.from(e.target.files);
  const preview=document.getElementById('uploaded-images-preview');
  files.forEach(file=>{
    const reader=new FileReader();
    reader.onload=ev=>{
      uploadedImages.push({name:file.name,data:ev.target.result});
      const img=document.createElement('img');
      img.src=ev.target.result;img.className='uploaded-img';
      img.title=file.name;preview.appendChild(img);
    };
    reader.readAsDataURL(file);
  });
}

// TONE
function selectTone(el){
  document.querySelectorAll('.tone-opt').forEach(t=>t.classList.remove('selected'));
  el.classList.add('selected');selectedToneVal=el.textContent.trim();
}

// STATUS BADGE
function statusBadge(s){
  const m={'New Input':'badge-new','Generating AI':'badge-ai','Ready for Editor':'badge-ready','In Production':'badge-prod','Approved / Done':'badge-done'};
  return`<span class="badge ${m[s]||'badge-new'}">${s}</span>`;
}
function fmtDate(d){return new Date(d).toLocaleDateString('en-PH',{month:'short',day:'numeric',year:'numeric'})}


// ═══════════════════════════════════════
// SAVE CLIENT DETAILS (no blueprint yet)
// ═══════════════════════════════════════
// ── LIVE SUBMIT VALIDATION — dim ang button habang kulang ──
function fbValidateSubmit(){
  var btn=document.getElementById('save-details-btn');
  var hint=document.getElementById('fb-submit-hint');
  if(!btn) return;
  var isPaste=document.getElementById('tab-paste')?.classList.contains('active');
  var brief=(document.getElementById('f-brief')?.value||'').trim();
  var client=(document.getElementById('f-client')?.value||'').trim();
  var freebies=parseInt(document.getElementById('f-freebies-count')?.value,10)||0;
  // Video editor pwedeng galing sa freebies dropdown (taas) o sa main assign
  var veditor=(document.getElementById('f-freebies-veditor')?.value||'')||(document.getElementById('f-assign-to')?.value||'');
  var missing=[];
  if(isPaste){ if(!brief) missing.push('Brief'); } else { if(!client) missing.push('Client name'); }
  if(freebies<1) missing.push('Freebies count');
  if(!veditor) missing.push('Video editor');
  var ok=missing.length===0;
  btn.style.opacity=ok?'1':'0.45';
  btn.style.cursor=ok?'pointer':'not-allowed';
  if(hint){
    hint.textContent=ok?'':'Kulang pa: '+missing.join(', ');
    hint.style.display=ok?'none':'';
  }
  return ok;
}

var _fbSaving=false;
async function saveClientDetails(){
  var btn=document.getElementById('save-details-btn');
  // ── DOUBLE-SUBMIT GUARD — iwas doble sa All Projects ──
  if(_fbSaving){ return; }
  // ── VALIDATION GATE — kailangan kumpleto bago mag-submit ──
  var vIsPaste=document.getElementById('tab-paste').classList.contains('active');
  var vBrief=(document.getElementById('f-brief')?.value||'').trim();
  var vClient=(document.getElementById('f-client')?.value||'').trim();
  var vFreebies=parseInt(document.getElementById('f-freebies-count')?.value,10)||0;
  var vVeditor=(document.getElementById('f-freebies-veditor')?.value||'')||(document.getElementById('f-assign-to')?.value||'');
  var missing=[];
  if(vIsPaste){ if(!vBrief) missing.push('Brief'); } else { if(!vClient) missing.push('Client name'); }
  if(vFreebies<1) missing.push('Freebies count');
  if(!vVeditor) missing.push('Video editor');
  if(missing.length){
    showNotif('Kulang pa: '+missing.join(', ')+' — kumpletuhin muna bago mag-submit','error');
    return;
  }
  _fbSaving=true;
  // Siguraduhin naka-sync ang main assign field para tama ang assigned_to
  var vSync=document.getElementById('f-assign-to');
  if(vSync && vVeditor){ vSync.value=vVeditor; }
  if(btn){btn.disabled=true;btn.innerHTML='<span class="spinner"></span> Saving...';}
  var isPaste=document.getElementById('tab-paste').classList.contains('active');
  var clientName='';
  var product='',emphasize='',script='';
  if(isPaste){
    var brief=document.getElementById('f-brief').value.trim();
    if(!brief){showNotif('Paste client brief first','error');if(btn){btn.disabled=false;btn.innerHTML=FB_SAVE_LABEL;}_fbSaving=false;return;}
    function extractField(text,keys){
      var ls=text.split('\n');
      for(var i=0;i<ls.length;i++){
        var l=ls[i];
        for(var k=0;k<keys.length;k++){
          if(l.toLowerCase().indexOf(keys[k].toLowerCase())>=0){
            var ci=l.indexOf(':');if(ci>0){var v=l.substring(ci+1).trim().replace(/[*_\[\]]/g,'').trim();if(v)return v;}
          }
        }
      }
      return '';
    }
    clientName=extractField(brief,['client name','business name','brand name','company name'])||'Client '+new Date().toLocaleDateString('en-PH',{month:'short',day:'numeric'});
    var extractedBizType=extractField(brief,['business type','type of business','industry','niche']);
    var extractedFB=extractField(brief,['fb page','facebook page','fb link','facebook link']);
    var extractedWebsite=extractField(brief,['website','web link','site url']);
    var extractedAudience=extractField(brief,['target audience','audience','target market']);
    var extractedPain=extractField(brief,['pain point','problem','challenge']);
    var extractedUSP=extractField(brief,['usp','unique selling','advantage']);
    var extractedGoal=extractField(brief,['goal','objective','purpose']);
    var extractedColor1=extractField(brief,['brand color','primary color','color']);
    var extractedModel=extractField(brief,['model','avatar','voice','character']);
    product=extractField(brief,['product','service','offering'])||brief.substring(0,300);
    emphasize=document.getElementById('f-script')?.value||extractField(brief,['emphasize','script','highlight','focus']);
  } else {
    clientName=document.getElementById('f-client')?.value?.trim();
    if(!clientName){showNotif('Client name required','error');if(btn){btn.disabled=false;btn.innerHTML=FB_SAVE_LABEL;}_fbSaving=false;return;}
    product=document.getElementById('f-product')?.value?.trim()||'';
    emphasize=document.getElementById('f-emphasize')?.value||'';
    script=document.getElementById('f-script')?.value||'';
  }
  var{data,error}=await sb.from('projects').insert({
    client_name:clientName,
    business_type:isPaste?(extractedBizType||''):document.getElementById('f-biztype')?.value||'',
    product:product||'',
    fb_page:isPaste?(extractedFB||null):document.getElementById('f-fb')?.value?.trim()||null,
    website:isPaste?(extractedWebsite||null):document.getElementById('f-website')?.value?.trim()||null,
    color_primary:isPaste?(extractedColor1||null):document.getElementById('f-color1')?.value||null,
    color_secondary:isPaste?null:document.getElementById('f-color2')?.value||null,
    audience:isPaste?(extractedAudience||''):document.getElementById('f-audience')?.value||'',
    pain_point:isPaste?(extractedPain||''):document.getElementById('f-pain')?.value?.trim()||'',
    usp:isPaste?(extractedUSP||''):document.getElementById('f-usp')?.value?.trim()||'',
    goal:isPaste?(extractedGoal||''):document.getElementById('f-goal')?.value||'',
    video_size:document.getElementById('f-size')?.value||'9:16 Vertical',
    duration:document.getElementById('f-duration')?.value||'',
    language:document.getElementById('f-lang')?.value||'Taglish',
    voice_actor:isPaste?(extractedModel||null):document.getElementById('f-voice')?.value||null,
    avatar_desc:isPaste?(extractedModel||null):document.getElementById('f-avatar')?.value||null,
    emphasize:emphasize||'',
    tone:selectedToneVal||'',
    status:'New Input',
    blueprint:null,
    assigned_to:(document.getElementById('f-freebies-veditor')?.value||document.getElementById('f-assign-to')?.value||null),
    created_by:currentUser?.id,
    gdrive_link:document.getElementById('f-gdrive')?.value?.trim()||null,
    moodboard_link:document.getElementById('f-moodboard')?.value?.trim()||null,
    sample_video_link:document.getElementById('f-sample-video')?.value?.trim()||null,
    client_extra:document.getElementById('f-client-extra')?.value?.trim()||null
  }).select();
  if(btn){btn.disabled=false;btn.innerHTML=FB_SAVE_LABEL;}
  if(error){showNotif('Error: '+error.message,'error');_fbSaving=false;return;}
  showNotif('Client saved! Nakalista na sa All Projects.','success');
  // ── HISTORY LOG — kasama ang freebies count + video editor ──
  var logFreebies=parseInt(document.getElementById('f-freebies-count')?.value,10)||0;
  var logVeditorName=(document.getElementById('fb-veditor-label')?.textContent||'').trim();
  if(logVeditorName==='Unassigned') logVeditorName='';
  var logDetails=clientName+' — '+logFreebies+' freebies'+(logVeditorName?(' | Editor: '+logVeditorName):'');
  logActivity('CLIENT_SAVED',logDetails);
  if (typeof fbCreateForUploadRow === 'function') { await fbCreateForUploadRow(data && data[0] && data[0].id, clientName); fbResetForm(); }
  var videoEditorId=(document.getElementById('f-freebies-veditor')?.value||document.getElementById('f-assign-to')?.value||'');
  if(videoEditorId){ await notifyEditorAssigned(videoEditorId, clientName); }
  // Clear form
  ['f-client','f-biztype','f-product','f-pain','f-usp','f-audience','f-goal','f-emphasize','f-brief','f-script','f-fb','f-website','f-color1','f-color2','f-gdrive','f-moodboard','f-sample-video','f-client-extra'].forEach(function(id){var el=document.getElementById(id);if(el)el.value='';});
  var fa=document.getElementById('f-assign-to'); if(fa) fa.value='';
  var fv=document.getElementById('f-freebies-veditor'); if(fv) fv.value='';
  var fvl=document.getElementById('fb-veditor-label'); if(fvl) fvl.textContent='Unassigned';
  selectedToneVal='';
  document.querySelectorAll('.tone-opt').forEach(function(t){t.classList.remove('selected');});
  if(typeof fbValidateSubmit==='function') fbValidateSubmit();
  // ── AUTO-DONE ang order na na-fill (para hindi na kailangan ng hiwalay na Submit) ──
  var _filledId = window._npFillingOrderId;
  if(typeof npLoadHistory==='function') npLoadHistory();
  _fbSaving=false;
  if(_filledId){
    var _newProjId = (data && data[0] && data[0].id) || null;
    try { await sb.from('synced_orders').update({ status:'done', project_id:_newProjId }).eq('id', _filledId); } catch(e){}
    if (typeof logActivity === 'function') logActivity('ORDER_SUBMITTED', clientName || '');
    window._npFillingOrderId = null;
    // Ipakita muna ang slide-out (done animation) bago lumipat sa All Projects
    var _card = document.getElementById('npo-card-'+_filledId);
    if(_card){
      _card.classList.remove('open');
      _card.classList.add('done');
      setTimeout(function(){
        if (typeof npOrders !== 'undefined') { npOrders = npOrders.filter(function(x){ return x.id !== _filledId; }); }
        if (typeof npRenderOrders === 'function') npRenderOrders();
        showPage('all-projects');
      }, 1200);
      return;
    } else {
      if (typeof npOrders !== 'undefined') { npOrders = npOrders.filter(function(x){ return x.id !== _filledId; }); }
      if (typeof npRenderOrders === 'function') npRenderOrders();
    }
  }
  showPage('all-projects');
}
// DASHBOARD
async function loadDashboard(){
  const{data}=await sb.from('projects').select('*').order('created_at',{ascending:false});
  allProjects=data||[];
  // Load editors for name lookup in pipeline cards
  var{data:editorsList}=await sb.from('profiles').select('id,name,email').eq('role','editor');
  var editorsMap={};
  (editorsList||[]).forEach(function(e){editorsMap[e.id]=e.name||e.email;});
  const ready=allProjects.filter(p=>p.status==='Ready for Editor').length;
  document.getElementById('stat-total').textContent=allProjects.length;
  const tb=document.getElementById('tasks-badge');
  if(tb){tb.textContent=ready;tb.style.display=ready>0?'':'none';}
  // NEW dashboard widgets (sales, proposals, winners, clients, attention)
  loadDashWidgets();
  const pipes=[['pipe-new','New Input','count-new'],['pipe-ai','Generating AI','count-ai'],['pipe-ready','Ready for Editor','count-ready'],['pipe-prod','In Production','count-prod'],['pipe-done','Approved / Done','count-done']];
  pipes.forEach(([id,status,cid])=>{
    const items=allProjects.filter(p=>p.status===status);
    document.getElementById(cid).textContent=items.length;
    document.getElementById(id).innerHTML=items.length?items.map(function(p){
      var approveBtn="";
      if(status==="In Production")approveBtn='<button onclick="quickApprove(\''+p.id+'\',event)" style="margin-top:6px;width:100%;background:var(--green-dim);color:var(--green);border:none;border-radius:4px;padding:3px 6px;font-size:9px;cursor:pointer">Approve</button>';
      if(status==="Ready for Editor")approveBtn='<button onclick="quickApprove(\''+p.id+'\',event)" style="margin-top:6px;width:100%;background:var(--amber-dim);color:var(--amber);border:none;border-radius:4px;padding:3px 6px;font-size:9px;cursor:pointer">Done</button>';
      var assignedTag=p.assigned_to&&editorsMap[p.assigned_to]?'<div style="font-size:9px;color:var(--green);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">👤 '+ctEsc(editorsMap[p.assigned_to])+'</div>':'';
      return '<div class="pipe-card" onclick="openModal(\''+p.id+'\')"><div class="pipe-card-name">'+ctEsc(p.client_name)+'</div><div class="pipe-card-type">'+ctEsc(p.business_type)+"</div>"+assignedTag+approveBtn+'<button onclick="quickAssignModal(\''+p.id+'\',event)" style="margin-top:4px;width:100%;background:var(--bg2);border:0.5px solid var(--border2);color:var(--text3);border-radius:4px;padding:3px 6px;font-size:9px;cursor:pointer">👤 '+(p.assigned_to&&editorsMap[p.assigned_to]?'Re-assign':'Assign')+'</button></div>';
    }).join(""):"<div class=\"pipe-empty\">—</div>";
  });
  var dashDf=document.getElementById('dash-date-from')?.value||'';
  var dashDt=document.getElementById('dash-date-to')?.value||'';
  var recentList=allProjects;
  if(dashDf||dashDt){
    recentList=allProjects.filter(function(p){
      var activityDate=p.updated_at||p.created_at;
      var matchDF=!dashDf||new Date(activityDate)>=new Date(dashDf+'T00:00:00');
      var matchDT=!dashDt||new Date(activityDate)<=new Date(dashDt+'T23:59:59');
      return matchDF&&matchDT;
    });
  } else {
    recentList=allProjects.slice(0,10);
  }
  document.getElementById('recent-projects-body').innerHTML=recentList.map(p=>`
    <div class="table-row projects-cols" onclick="openModal('${p.id}')">
      <div><div class="row-name">${ctEsc(p.client_name)}</div><div class="row-sub">${ctEsc(p.video_size||'')} · ${ctEsc(p.language||'')} · ${ctEsc(p.goal||'')} ${getDeadlineStatus(p.deadline)}</div></div>
      <div class="row-meta">${ctEsc(p.business_type||'—')}</div>
      <div>${statusBadge(p.status)}</div>
      <div class="row-date">${fmtDate(p.updated_at||p.created_at)}</div>
    </div>`).join('')||'<div class="table-empty"><div class="table-empty-icon">📋</div><div>No projects yet</div><div style="font-size:11px;margin-top:6px;color:var(--text3)">Click + New project to get started</div></div>';
}

// ══════════════════════════════════════════════
// DASHBOARD WIDGETS (greeting, sales, proposals, winners, attention)
// ══════════════════════════════════════════════
function dashPeso(n){ return '₱'+Number(n||0).toLocaleString('en-PH',{minimumFractionDigits:0,maximumFractionDigits:0}); }

async function loadDashWidgets(){
  // ---- Greeting ----
  var hr=new Date().getHours();
  var greet=hr<12?'Good morning':hr<18?'Good afternoon':'Good evening';
  var rawName=(document.getElementById('user-name-display')?.textContent||'').trim();
  if(!rawName || rawName==='—'){ rawName=(document.getElementById('user-email-label')?.textContent||'').split('@')[0]||'boss'; }
  var myName=rawName.split(' ')[0]||'boss';
  var gEl=document.getElementById('dash-greet-text');
  if(gEl) gEl.textContent=greet+', '+myName+' 👋';
  var todayStr=new Date().toLocaleDateString('en-PH',{weekday:'long',month:'long',day:'numeric',year:'numeric'});

  // ---- Parallel fetch all data ----
  var results=await Promise.allSettled([
    sb.from('sales_orders').select('sales_amount,order_date,paid_status').order('order_date',{ascending:false}).limit(1000),
    sb.from('proposals').select('*').order('created_at',{ascending:false}).limit(50),
    sb.from('brand_creatives').select('*').eq('winner_status','Winner').limit(50),
    sb.from('clients_onboarding').select('id,name,steps').limit(200),
    sb.from('call_logs').select('client_name:client,call_status,call_at').order('call_at',{ascending:false}).limit(200)
  ]);
  var sales=results[0].status==='fulfilled'?(results[0].value.data||[]):[];
  var proposals=results[1].status==='fulfilled'?(results[1].value.data||[]):[];
  var winners=results[2].status==='fulfilled'?(results[2].value.data||[]):[];
  var clients=results[3].status==='fulfilled'?(results[3].value.data||[]):[];
  var calls=results[4].status==='fulfilled'?(results[4].value.data||[]):[];

  // ---- Stat cards ----
  var now=new Date();
  var thisMonthSales=sales.filter(function(s){
    if(!s.order_date) return false;
    var d=new Date(s.order_date);
    return d.getMonth()===now.getMonth() && d.getFullYear()===now.getFullYear();
  }).reduce(function(sum,s){ return sum+(Number(s.sales_amount)||0); },0);
  var pendingProps=proposals.filter(function(p){ return (p.status||'Draft')==='Draft'||(p.status||'')==='Sent'; }).length;

  var setTxt=function(id,val){ var el=document.getElementById(id); if(el)el.textContent=val; };
  setTxt('stat-sales',dashPeso(thisMonthSales));
  setTxt('stat-proposals',pendingProps);
  setTxt('stat-winners',winners.length);
  setTxt('stat-clients',clients.length);

  var subEl=document.getElementById('dash-greet-sub');
  if(subEl) subEl.textContent=todayStr+'  ·  '+dashPeso(thisMonthSales)+' sales this month  ·  '+winners.length+' winning creatives';

  // ---- Needs Attention ----
  renderDashAttention(proposals, calls, clients);

  // ---- Sales chart ----
  renderDashSalesChart(sales);

  // ---- Top winners ----
  renderDashWinners(winners);

  // ---- Recent proposals ----
  renderDashProposals(proposals);
}

function renderDashAttention(proposals, calls, clients){
  var box=document.getElementById('dash-attention'); if(!box) return;
  var items=[];
  // Sent proposals waiting for response
  proposals.filter(function(p){ return (p.status||'')==='Sent'; }).slice(0,4).forEach(function(p){
    items.push({icon:'📄',color:'var(--h-e879f9)',text:ctEsc(p.client_name||'—')+' — proposal sent, awaiting reply',action:function(){return "showPage('proposal-builder')";}});
  });
  // Call follow-ups needed
  var followStatuses=['Callback','Follow up','Follow-up','For follow up','Interested'];
  calls.filter(function(c){ return c.call_status && followStatuses.some(function(s){return c.call_status.toLowerCase().indexOf(s.toLowerCase())>=0;}); }).slice(0,4).forEach(function(c){
    items.push({icon:'📞',color:'var(--h-f59e0b)',text:ctEsc(c.client_name||'—')+' — '+ctEsc(c.call_status),action:function(){return "showPage('call-tracker')";}});
  });
  // Onboarding not complete
  clients.filter(function(cl){
    var steps=Array.isArray(cl.steps)?cl.steps:[];
    if(!steps.length) return false;
    var done=steps.filter(function(s){return s&&s.done;}).length;
    return done<steps.length;
  }).slice(0,3).forEach(function(cl){
    var steps=Array.isArray(cl.steps)?cl.steps:[];
    var done=steps.filter(function(s){return s&&s.done;}).length;
    var pct=steps.length?Math.round(done/steps.length*100):0;
    items.push({icon:'👥',color:'var(--h-7f77dd)',text:ctEsc(cl.name||'—')+' — onboarding '+pct+'% complete',action:function(){return "showPage('client-onboarding')";}});
  });

  if(!items.length){
    box.innerHTML='<div style="text-align:center;padding:24px 0;color:var(--text3)"><div style="font-size:28px;margin-bottom:6px">✅</div><div style="font-size:12.5px">All clear! Walang kailangang aksyunan ngayon.</div></div>';
    return;
  }
  box.innerHTML=items.map(function(it){
    return '<div onclick="'+it.action()+'" style="display:flex;align-items:center;gap:10px;padding:9px 10px;border-radius:8px;cursor:pointer;transition:background 0.15s;margin-bottom:4px" onmouseover="this.style.background=\'var(--bg3)\'" onmouseout="this.style.background=\'transparent\'">'
      +'<div style="width:28px;height:28px;border-radius:8px;background:color-mix(in srgb,'+it.color+' 13%,transparent);display:flex;align-items:center;justify-content:center;font-size:14px;flex-shrink:0">'+it.icon+'</div>'
      +'<div style="flex:1;font-size:12.5px;color:var(--text2)">'+it.text+'</div>'
      +'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text3)" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>'
      +'</div>';
  }).join('');
}

function renderDashSalesChart(sales){
  var box=document.getElementById('dash-sales-chart'); if(!box) return;
  // Group by last 6 months
  var months=[];
  var now=new Date();
  for(var i=5;i>=0;i--){
    var d=new Date(now.getFullYear(),now.getMonth()-i,1);
    months.push({key:d.getFullYear()+'-'+d.getMonth(),label:d.toLocaleDateString('en-PH',{month:'short'}),total:0});
  }
  sales.forEach(function(s){
    if(!s.order_date) return;
    var d=new Date(s.order_date);
    var key=d.getFullYear()+'-'+d.getMonth();
    var m=months.find(function(x){return x.key===key;});
    if(m) m.total+=(Number(s.sales_amount)||0);
  });
  if(window.aceLineChart){ aceLineChart(box,months,dashPeso); return; }
  var max=Math.max.apply(null,months.map(function(m){return m.total;}).concat([1]));
  var maxMonth=months.reduce(function(a,b){return b.total>a.total?b:a;},months[0]);
  box.innerHTML='<div style="display:flex;align-items:flex-end;gap:8px;height:120px;padding:0 2px">'
    +months.map(function(m){
      var h=max>0?Math.round(m.total/max*100):0;
      var isMax=m.total===maxMonth.total&&m.total>0;
      return '<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:6px;height:100%;justify-content:flex-end">'
        +'<div style="font-size:9px;color:var(--text3);white-space:nowrap">'+(m.total>0?dashPeso(m.total):'')+'</div>'
        +'<div style="width:100%;height:'+Math.max(h,2)+'%;background:'+(isMax?'linear-gradient(180deg,var(--yellow2),var(--yellow))':'var(--bg4)')+';border-radius:6px 6px 0 0;transition:height 0.4s;min-height:3px'+(isMax?';box-shadow:0 0 12px rgba(var(--r-facc15),0.3)':'')+'"></div>'
        +'<div style="font-size:10px;color:var(--text3);font-weight:600">'+m.label+'</div>'
        +'</div>';
    }).join('')
    +'</div>';
}

function renderDashWinners(winners){
  var box=document.getElementById('dash-winners'); if(!box) return;
  if(!winners.length){
    box.innerHTML='<div style="text-align:center;padding:20px 0;color:var(--text3);font-size:12px">Wala pang winner. Mark creatives as 🏆 Winner sa Own Brand Creatives.</div>';
    return;
  }
  box.innerHTML=winners.slice(0,4).map(function(c){
    var meta=[c.format,c.angle_hook].filter(Boolean).join(' · ');
    return '<div onclick="showPage(\'brand\')" style="display:flex;align-items:center;gap:10px;padding:9px 10px;border-radius:8px;cursor:pointer;margin-bottom:4px" onmouseover="this.style.background=\'var(--bg3)\'" onmouseout="this.style.background=\'transparent\'">'
      +'<div style="font-size:16px">🏆</div>'
      +'<div style="flex:1;min-width:0"><div style="font-size:13px;font-weight:600;color:var(--text)">'+ctEsc(c.page_name||'—')+'</div>'+(meta?'<div style="font-size:10.5px;color:var(--h-22c55e);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+ctEsc(meta)+'</div>':'')+'</div>'
      +'</div>';
  }).join('');
}

function renderDashProposals(proposals){
  var box=document.getElementById('dash-proposals'); if(!box) return;
  if(!proposals.length){
    box.innerHTML='<div style="text-align:center;padding:20px 0;color:var(--text3);font-size:12px">Wala pang proposal. Gumawa sa Proposal Builder.</div>';
    return;
  }
  var statusMeta={'Draft':{c:'var(--text3)'},'Sent':{c:'var(--h-60a5fa)'},'Accepted':{c:'var(--h-22c55e)'},'Rejected':{c:'var(--h-ef4444)'}};
  box.innerHTML=proposals.slice(0,4).map(function(p){
    var total=(p.pricing_items||[]).reduce(function(s,it){return s+(Number(it.amount)||0);},0);
    var st=p.status||'Draft';
    var sm=statusMeta[st]||statusMeta['Draft'];
    return '<div onclick="showPage(\'proposal-builder\')" style="display:flex;align-items:center;gap:10px;padding:9px 10px;border-radius:8px;cursor:pointer;margin-bottom:4px" onmouseover="this.style.background=\'var(--bg3)\'" onmouseout="this.style.background=\'transparent\'">'
      +'<div style="flex:1;min-width:0"><div style="font-size:13px;font-weight:600;color:var(--text)">'+ctEsc(p.client_name||'—')+'</div><div style="font-size:10.5px;color:var(--text3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+ctEsc(p.proposal_title||'Untitled')+'</div></div>'
      +'<div style="font-size:12.5px;font-weight:700;color:var(--yellow)">'+dashPeso(total)+'</div>'
      +'<div style="font-size:10px;font-weight:650;color:'+sm.c+';padding:2px 8px;border-radius:20px;background:color-mix(in srgb,'+sm.c+' 9%,transparent)">'+st+'</div>'
      +'</div>';
  }).join('');
}

// ══════════════════════════════════════════════
// SKELETON LOADERS + EMPTY STATE ILLUSTRATIONS
// ══════════════════════════════════════════════
function skelRows(containerId, count){
  var box=document.getElementById(containerId);
  if(!box) return;
  var widths=['18%','30%','14%','12%','10%','16%'];
  var row='<div class="skel-row">'+widths.map(function(w){return '<div class="skel-bar" style="width:'+w+'"></div>';}).join('')+'</div>';
  box.innerHTML=row.repeat(count||4);
}
function skelCards(containerId, count){
  var box=document.getElementById(containerId);
  if(!box) return;
  var card='<div class="skel-card"><div class="skel-bar" style="width:55%;height:12px"></div><div class="skel-bar" style="width:35%;height:9px"></div></div>';
  box.innerHTML=card.repeat(count||3);
}
function emptyState(iconSvg, title, sub){
  return '<div class="empty-state"><div class="empty-state-icon">'+iconSvg+'</div>'
    + '<div class="empty-state-title">'+escapeHtml(title)+'</div>'
    + (sub?'<div class="empty-state-sub">'+escapeHtml(sub)+'</div>':'')
    + '</div>';
}
var ICO_INBOX='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11L2 12v6a2 2 0 002 2h16a2 2 0 002-2v-6l-3.45-6.89A2 2 0 0016.76 4H7.24a2 2 0 00-1.79 1.11z"/></svg>';
var ICO_MEGAPHONE='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l18-5v12L3 13v-2z"/><path d="M11.6 16.8a3 3 0 11-5.8-1.6"/></svg>';
var ICO_SEND='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>';

// ══════════════════════════════════════════════
// FREEBIES ASSIGNMENT — New project → For Upload
// ══════════════════════════════════════════════
var fbEditors = [];

function fbInitials(name){
  var p = String(name||'').trim().split(/\s+/).filter(Boolean);
  if (!p.length) return '?';
  return (p.length === 1 ? p[0].slice(0,2) : p[0][0] + p[1][0]).toUpperCase();
}

function fbStep(delta){
  var el = document.getElementById('f-freebies-count');
  if (!el) return;
  var v = Math.max(0, Math.min(99, (parseInt(el.value,10) || 0) + delta));
  el.value = v;
  el.classList.remove('fb-bump'); void el.offsetWidth; el.classList.add('fb-bump');
  fbSyncSummary();
}

function fbDdToggle(id){
  var dd = document.getElementById(id);
  if (!dd) return;
  var wasOpen = dd.classList.contains('open');
  document.querySelectorAll('.fb-dd.open').forEach(function(d){ d.classList.remove('open'); });
  if (!wasOpen) dd.classList.add('open');
}

document.addEventListener('click', function(e){
  if (!e.target.closest || !e.target.closest('.fb-dd')) {
    document.querySelectorAll('.fb-dd.open').forEach(function(d){ d.classList.remove('open'); });
  }
});

function fbPickDest(dest, color, el){
  var dd = document.getElementById('fb-dd-dest');
  if (dd){
    dd.querySelectorAll('.fb-dd-item').forEach(function(x){ x.classList.remove('active'); });
    if (el) el.classList.add('active');
    dd.classList.remove('open');
  }
  var lbl = document.getElementById('fb-dest-label');
  var dot = document.getElementById('fb-dest-dot');
  var h = document.getElementById('f-freebies-dest');
  if (lbl) lbl.textContent = dest;
  if (dot) dot.style.background = color;
  if (h) h.value = dest;
  fbSyncSummary();
}

function fbPickEditor(id, name, el){
  var dd = document.getElementById('fb-dd-editor');
  if (dd){
    dd.querySelectorAll('.fb-dd-item').forEach(function(x){ x.classList.remove('active'); });
    if (el) el.classList.add('active');
    dd.classList.remove('open');
  }
  var lbl = document.getElementById('fb-editor-label');
  var av = document.getElementById('fb-editor-av');
  var h = document.getElementById('f-freebies-editor');
  if (lbl) lbl.textContent = name || 'Walang assign';
  if (h) h.value = id || '';
  if (av){
    av.innerHTML = id
      ? escapeHtml(fbInitials(name))
      : '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
  }
  // Kung may napiling editor pero 0 pa rin ang freebies count, i-set sa 1
  // para siguradong may magagawang task — hindi maiiwan na parang walang assignment.
  var countEl = document.getElementById('f-freebies-count');
  if (id && countEl && (parseInt(countEl.value,10)||0) <= 0){
    countEl.value = 1;
    countEl.classList.remove('fb-bump'); void countEl.offsetWidth; countEl.classList.add('fb-bump');
  }
  fbSyncSummary();
}

function fbDefaultCreator(list){
  return (list||[]).find(function(e){ return (e.name||e.email||'').toLowerCase().indexOf('romulo')>=0; });
}

async function fbLoadEditors(){
  var menu = document.getElementById('fb-editor-menu');
  if (!menu) return;
  var res = await sb.from('profiles').select('id,name,email').eq('role','editor').order('name');
  fbEditors = res.data || [];
  var html = '<div class="fb-dd-item active" onclick="fbPickEditor(\'\',\'\',this)">'
    + '<span class="fb-av"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></span>Walang assign</div>';
  html += fbEditors.map(function(e){
    var nm = e.name || e.email || 'Editor';
    return '<div class="fb-dd-item" onclick="fbPickEditor(\''+e.id+'\',\''+escapeHtml(nm).replace(/'/g,"\\'")+'\',this)">'
      + '<span class="fb-av">'+escapeHtml(fbInitials(nm))+'</span>'+escapeHtml(nm)+'</div>';
  }).join('');
  if (!fbEditors.length) html += '<div class="fb-dd-empty">Walang editor na naka-register</div>';
  menu.innerHTML = html;

  // DEFAULT: auto-pick Romulo bilang Image creator + set count to 30
  // (default lang — pwede pa ring palitan kada project)
  var hEd = document.getElementById('f-freebies-editor');
  var cnt = document.getElementById('f-freebies-count');
  if (hEd && !hEd.value){
    var romulo = fbDefaultCreator(fbEditors);
    if (romulo){
      var nm = romulo.name || romulo.email;
      var lbl = document.getElementById('fb-editor-label');
      var av = document.getElementById('fb-editor-av');
      if (lbl) lbl.textContent = nm;
      if (av) av.innerHTML = escapeHtml(fbInitials(nm));
      hEd.value = romulo.id;
      // i-highlight ang tamang item sa menu
      menu.querySelectorAll('.fb-dd-item').forEach(function(x){
        x.classList.toggle('active', x.textContent.trim() === nm);
      });
    }
  }
  if (cnt && (parseInt(cnt.value,10) || 0) === 0){ cnt.value = 30; }

  // Populate din ang Video editor menu (same editors list)
  var vmenu = document.getElementById('fb-veditor-menu');
  if (vmenu){
    var vhtml = '<div class="fb-dd-item active" onclick="fbPickVEditor(\'\',\'\',this)">'
      + '<span class="fb-av"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></span>Walang assign</div>';
    vhtml += fbEditors.map(function(e){
      var nm = e.name || e.email || 'Editor';
      return '<div class="fb-dd-item" onclick="fbPickVEditor(\''+e.id+'\',\''+escapeHtml(nm).replace(/'/g,"\\'")+'\',this)">'
        + '<span class="fb-av">'+escapeHtml(fbInitials(nm))+'</span>'+escapeHtml(nm)+'</div>';
    }).join('');
    if (!fbEditors.length) vhtml += '<div class="fb-dd-empty">Walang editor na naka-register</div>';
    vmenu.innerHTML = vhtml;
  }
}

function fbPickVEditor(id, name, el){
  var dd = document.getElementById('fb-dd-veditor');
  if (dd){
    dd.querySelectorAll('.fb-dd-item').forEach(function(x){ x.classList.remove('active'); });
    if (el) el.classList.add('active');
    dd.classList.remove('open');
  }
  var lbl = document.getElementById('fb-veditor-label');
  var av = document.getElementById('fb-veditor-av');
  var h = document.getElementById('f-freebies-veditor');
  if (lbl) lbl.textContent = name || 'Unassigned';
  if (h) h.value = id || '';
  if (av){
    av.innerHTML = id ? escapeHtml(fbInitials(name))
      : '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
  }
  // I-sync sa main Video editor assign dropdown para talagang ma-assign ang project
  var mainSel = document.getElementById('f-assign-to');
  if (mainSel){ mainSel.value = id || ''; }
  if(typeof fbValidateSubmit==='function') fbValidateSubmit();
}

function fbSyncSummary(){
  var n = parseInt(document.getElementById('f-freebies-count')?.value, 10) || 0;
  var dest = document.getElementById('f-freebies-dest')?.value || '';
  var editorId = document.getElementById('f-freebies-editor')?.value || '';
  var box = document.getElementById('fb-summary');
  var txt = document.getElementById('fb-summary-text');
  if (!box || !txt) return;

  if (n <= 0){
    box.classList.remove('fb-on');
    txt.textContent = 'Set ka ng bilang para makagawa ng freebies row sa Client Freebies Upload.';
    return;
  }
  var ed = fbEditors.find(function(e){ return e.id === editorId; });
  var who = ed ? (ed.name || ed.email) : null;
  box.classList.add('fb-on');
  txt.innerHTML = 'Gagawa ng <b style="color:var(--h-facc15)">1 row</b> na may <b style="color:var(--h-facc15)">'
    + n + ' freebies</b> sa <b style="color:var(--h-b9a5fc)">' + escapeHtml(dest) + '</b>'
    + (who ? ', naka-assign kay <b style="color:var(--h-f2f0ea)">' + escapeHtml(who) + '</b>' : ', walang assigned editor');
}

// Gumawa/mag-update ng freebies row sa For Upload (tinatawag ng save + generate)
async function fbCreateForUploadRow(projectId, clientName){
  var n = parseInt(document.getElementById('f-freebies-count')?.value, 10) || 0;
  var editorId = document.getElementById('f-freebies-editor')?.value || null;
  // FALLBACK: kung walang Image creator na naka-set, i-default kay Romulo
  // (para laging may makakakita ng freebies task, hindi mawawala)
  if (!editorId && Array.isArray(fbEditors) && fbEditors.length){
    var rom = fbDefaultCreator(fbEditors);
    if (rom) editorId = rom.id;
  }
  // Kung may Image creator pero walang bilang, i-default sa 30 (para may task talaga)
  if (editorId && n <= 0) n = 30;
  if (n <= 0) return;
  var dest = document.getElementById('f-freebies-dest')?.value || 'Viral clients freebies images';
  var r = await fbSaveRow({ n:n, editorId:editorId, dest:dest, clientName:clientName, projectId:projectId });
  showNotif(r.error ? 'Hindi nagawa ang freebies row: ' + r.error : n + ' freebies naipasa kay ' + r.ownerName, r.error ? 'error' : 'success');
}

/* The one place that writes a freebies row, for New project and for a new sale (o.saleId).
   When the same client is entered on both, the row that is already waiting is used, not doubled. */
async function fbSaveRow(o){
  var dest = o.dest || 'Viral clients freebies images';
  var ed = fbEditors.concat(vtTeam).find(function(e){ return e.id === o.editorId; });
  var ownerId = o.editorId || currentUser?.id || null;
  var ownerName = ed ? (ed.name || ed.email) : (currentUser?.email || 'Unknown');
  try {
    if (!ed && currentUser?.id){
      var pr = await sb.from('profiles').select('name').eq('id', currentUser.id).maybeSingle();
      if (pr?.data?.name) ownerName = pr.data.name;
    }
    var payload = {
      owner_id: ownerId, owner_name: ownerName,
      project_name: (o.clientName || 'Freebies') + ' — ' + o.n + ' freebies', client_name: o.clientName || null,
      gender: 'All', content_type: 'VIRAL UGC', category: dest,
      freebies_count: o.n, is_freebies: true, is_direct_client: false, status: 'Unpublished'
    };
    if (o.projectId) payload.project_id = o.projectId;
    if (o.saleId){ payload.sale_id = o.saleId; payload.details = o.details || null; payload.rush = !!o.rush; }
    var existing = null;
    if (o.projectId){
      var q = await sb.from('creatives_upload').select('id').eq('project_id', o.projectId).eq('is_freebies', true).limit(1);
      existing = (q.data || [])[0] || null;
    }
    if (!existing){
      var since = new Date(Date.now() - 14*864e5).toISOString();
      var w = await sb.from('creatives_upload').select('*').eq('is_freebies', true).eq('status', 'Unpublished').gte('created_at', since).order('created_at', { ascending:false }).limit(500);
      existing = (w.data || []).find(function(c){ return !c.file_link && vtSame(c.client_name, o.clientName) && (o.saleId ? !c.sale_id : c.sale_id && !c.project_id); }) || null;
    }
    var res = existing ? await sb.from('creatives_upload').update(payload).eq('id', existing.id) : await sb.from('creatives_upload').insert(payload);
    if (res.error) throw res.error;
    if (ownerId){
      await sb.from('notifications').insert({
        user_id: ownerId,
        message: 'You\'ve been assigned '+o.n+' freebies for "'+(o.clientName||'a client')+'"'+(o.rush?' (RUSH)':'')+' — check Client Freebies Upload ('+dest+')!',
        type: 'assignment',
        is_read: false
      }).then(function(){},function(){});
    }
    return { ownerName: ownerName };
  } catch(err){
    console.error('freebies row error', err);
    return { error: String(err.message || err.hint || err) };
  }
}

function fbResetForm(){
  var c = document.getElementById('f-freebies-count'); if (c) c.value = 0;
  var h = document.getElementById('f-freebies-editor'); if (h) h.value = '';
  var lbl = document.getElementById('fb-editor-label'); if (lbl) lbl.textContent = 'Walang assign';
  var av = document.getElementById('fb-editor-av');
  if (av) av.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
  var menu = document.getElementById('fb-editor-menu');
  if (menu) menu.querySelectorAll('.fb-dd-item').forEach(function(x,i){ x.classList.toggle('active', i===0); });
  fbSyncSummary();
}

// ══════════════════════════════════════════════════════════
// ORDERS INBOX — auto-synced orders galing sa VIRAL ORDER FORM
// Right panel sa New Project. Auto-refresh, expand, confirm-fill,
// In progress badge, at done animation pag na-submit.
// ══════════════════════════════════════════════════════════
var npOrders = [];
var npOpenId = null;
var npPollTimer = null;

async function npLoadOrders(){
  var list = document.getElementById('npo-list');
  if (!list) return;
  try {
    var res = await sb.from('synced_orders')
      .select('*')
      .in('status', ['new','inprogress'])
      .order('created_at', { ascending:false })
      .limit(300);
    var raw = res.data || [];
    // Itago ang mga junk/incomplete rows — dapat may client name AT
    // kahit isang tunay na detalye (goal/voice/video type)
    npOrders = raw.filter(function(o){
      var name = (o.client_name || '').trim();
      var hasName = name && name.toLowerCase() !== 'walang pangalan';
      var hasDetail = (o.goal || o.voice || o.video_type || o.language || o.video_size || '').trim();
      return hasName && hasDetail;
    });
  } catch(e){ npOrders = []; }
  npRenderOrders();
}

// ── HISTORY — lahat ng pumasok na client/project (mula sa projects table) ──
async function npLoadHistory(){
  var list = document.getElementById('np-hist-list');
  var cnt = document.getElementById('np-hist-count');
  if (!list) return;
  var rows=[];
  try {
    var res = await sb.from('projects')
      .select('*')
      .order('created_at',{ascending:false})
      .limit(200);
    rows = res.data || [];
  } catch(e){ rows=[]; }
  // Editor name lookup
  var emap={};
  try {
    var er = await sb.from('profiles').select('id,name,email');
    (er.data||[]).forEach(function(p){ emap[p.id]=p.name||p.email; });
  } catch(e){}
  // ── Stats (For Upload style: Total / Assigned / Today) ──
  var todayStr = new Date().toDateString();
  var assignedCount = rows.filter(function(p){ return !!p.assigned_to; }).length;
  var todayCount = rows.filter(function(p){ return p.created_at && new Date(p.created_at).toDateString()===todayStr; }).length;
  if (cnt) cnt.textContent = rows.length;
  var aEl=document.getElementById('np-hist-assigned'); if(aEl) aEl.textContent=assignedCount;
  var tEl=document.getElementById('np-hist-today'); if(tEl) tEl.textContent=todayCount;
  if (!rows.length){
    list.innerHTML='<div style="font-size:12px;color:var(--text3);text-align:center;padding:24px 0;line-height:1.6">Wala pang naipasok na client.<br>Lalabas dito lahat ng na-submit mo.</div>';
    return;
  }
  window._npHistRows = rows;
  window._npHistEditorMap = emap;
  var statusConf={
    'New Input':{bg:'rgba(var(--r-22c55e),0.14)',c:'var(--h-4ade80)'},
    'Generating AI':{bg:'rgba(var(--r-a78bfa),0.14)',c:'var(--h-a78bfa)'},
    'Ready for Editor':{bg:'rgba(var(--r-facc15),0.14)',c:'var(--h-facc15)'},
    'In Production':{bg:'rgba(var(--r-facc15),0.14)',c:'var(--h-facc15)'},
    'Approved / Done':{bg:'rgba(var(--r-4ade80),0.14)',c:'var(--h-4ade80)'}
  };
  list.innerHTML = rows.map(function(p){
    var cf=statusConf[p.status]||{bg:'rgba(var(--r-ffffff),0.06)',c:'var(--h-c8c8d0)'};
    var editor=p.assigned_to&&emap[p.assigned_to]?emap[p.assigned_to]:'';
    var badge='<span style="background:'+cf.bg+';color:'+cf.c+';font-size:9px;font-weight:650;padding:2px 7px;border-radius:20px;white-space:nowrap">'+(p.status||'—')+'</span>';
    return '<div style="border-bottom:0.5px solid var(--border)">'
      + '<div onclick="npToggleHist(\''+p.id+'\')" style="display:grid;grid-template-columns:14px 1.5fr 0.9fr;gap:8px;align-items:center;padding:10px 4px;cursor:pointer;transition:background .15s" onmouseover="this.style.background=\'rgba(var(--r-ffffff),0.02)\'" onmouseout="this.style.background=\'transparent\'">'
      +   '<svg id="np-hist-caret-'+p.id+'" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--text3)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="transition:transform .2s"><polyline points="9 18 15 12 9 6"/></svg>'
      +   '<div style="min-width:0">'
      +     '<div style="font-size:12px;font-weight:600;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+escapeHtml(p.client_name||'—')+'</div>'
      +     '<div style="font-size:10px;color:var(--text3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:2px">'+(editor?('👤 '+escapeHtml(editor)):escapeHtml(p.business_type||'—'))+'</div>'
      +   '</div>'
      +   '<div style="text-align:right;min-width:0">'+badge+'<div style="font-size:9px;color:var(--text3);white-space:nowrap;margin-top:3px">'+npFmtDate(p.created_at)+'</div></div>'
      + '</div>'
      + '<div id="np-hist-detail-'+p.id+'" style="display:none;padding:2px 4px 14px"></div>'
      + '</div>';
  }).join('');
}

// Toggle expand ng isang history row → ipakita lahat ng field
function npToggleHist(id){
  var box=document.getElementById('np-hist-detail-'+id);
  var caret=document.getElementById('np-hist-caret-'+id);
  if(!box) return;
  var isOpen=box.style.display!=='none';
  if(isOpen){ box.style.display='none'; if(caret) caret.style.transform='rotate(0deg)'; return; }
  var rows=window._npHistRows||[];
  var emap=window._npHistEditorMap||{};
  var p=rows.find(function(x){ return x.id===id; });
  if(!p){ return; }
  if(caret) caret.style.transform='rotate(90deg)';
  var editor=p.assigned_to&&emap[p.assigned_to]?emap[p.assigned_to]:'—';
  // Field rows — ipakita lang kung may laman
  function fld(label,val,isLink){
    if(val===null||val===undefined||String(val).trim()==='') return '';
    var v=String(val).trim();
    var disp=isLink
      ? '<a href="'+escapeHtml(v)+'" target="_blank" rel="noopener" style="color:var(--yellow);text-decoration:none;word-break:break-all">'+escapeHtml(v.length>40?v.slice(0,40)+'…':v)+'</a>'
      : escapeHtml(v);
    return '<div style="display:flex;gap:8px;padding:4px 0;border-bottom:0.5px solid rgba(var(--r-ffffff),0.04)">'
      + '<span style="flex-shrink:0;width:78px;font-size:9.5px;color:var(--text3);text-transform:uppercase;letter-spacing:0.04em;font-weight:600;padding-top:1px">'+label+'</span>'
      + '<span style="flex:1;font-size:11.5px;color:var(--text2);line-height:1.5;min-width:0">'+disp+'</span>'
      + '</div>';
  }
  var colors='';
  if(p.color_primary||p.color_secondary){
    if(p.color_primary) colors+='<span style="display:inline-flex;align-items:center;gap:4px;margin-right:8px"><span style="width:11px;height:11px;border-radius:3px;background:'+escapeHtml(p.color_primary)+';border:0.5px solid var(--border);display:inline-block"></span>'+escapeHtml(p.color_primary)+'</span>';
    if(p.color_secondary) colors+='<span style="display:inline-flex;align-items:center;gap:4px"><span style="width:11px;height:11px;border-radius:3px;background:'+escapeHtml(p.color_secondary)+';border:0.5px solid var(--border);display:inline-block"></span>'+escapeHtml(p.color_secondary)+'</span>';
  }
  var html='<div style="background:var(--bg3);border:0.5px solid var(--border);border-radius:10px;padding:11px 12px">'
    + fld('Editor',editor)
    + fld('Business',p.business_type)
    + fld('Product',p.product)
    + fld('Goal',p.goal)
    + fld('Audience',p.audience)
    + fld('Pain point',p.pain_point)
    + fld('USP',p.usp)
    + fld('Emphasize',p.emphasize)
    + fld('Tone',p.tone)
    + fld('Voice/Avatar',p.voice_actor||p.avatar_desc)
    + fld('Video size',p.video_size)
    + fld('Duration',p.duration)
    + fld('Language',p.language)
    + (colors?('<div style="display:flex;gap:8px;padding:4px 0;border-bottom:0.5px solid rgba(var(--r-ffffff),0.04)"><span style="flex-shrink:0;width:78px;font-size:9.5px;color:var(--text3);text-transform:uppercase;letter-spacing:0.04em;font-weight:600;padding-top:1px">Colors</span><span style="flex:1;font-size:11px;color:var(--text2)">'+colors+'</span></div>'):'')
    + fld('FB page',p.fb_page,true)
    + fld('Website',p.website,true)
    + fld('GDrive',p.gdrive_link,true)
    + fld('Moodboard',p.moodboard_link,true)
    + fld('Sample vid',p.sample_video_link,true)
    + fld('Extra',p.client_extra)
    + '<div style="margin-top:10px;display:flex;gap:6px">'
    +   '<button onclick="openModal(\''+p.id+'\')" style="flex:1;background:var(--bg2);border:0.5px solid var(--border2);color:var(--text2);border-radius:7px;padding:6px;font-size:10.5px;cursor:pointer;font-weight:600">📄 View full project</button>'
    + '</div>'
    + '</div>';
  box.innerHTML=html;
  box.style.display='block';
}

function npFmtDate(ts){
  if (!ts) return '';
  var d = new Date(ts);
  if (isNaN(d)) return String(ts);
  return d.toLocaleDateString('en-PH',{month:'short',day:'numeric'}) + ' · ' +
         d.toLocaleTimeString('en-PH',{hour:'numeric',minute:'2-digit'});
}

function npRenderOrders(){
  var list = document.getElementById('npo-list');
  var cnt = document.getElementById('npo-count');
  if (!list) return;
  if (cnt) cnt.textContent = npOrders.length;
  if (!npOrders.length){
    list.innerHTML = '<div class="npo-empty">'
      + '<svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" style="margin-bottom:16px"><path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.5L2 12v6a2 2 0 002 2h16a2 2 0 002-2v-6l-3.5-6.5A2 2 0 0016.76 4H7.24a2 2 0 00-1.74 1.5z"/></svg>'
      + '<div style="font-size:14px;font-weight:600;color:var(--text2)">Walang bagong order</div>'
      + '<div style="font-size:12px;margin-top:5px;max-width:230px;line-height:1.6">Auto-lalabas dito ang orders galing sa order form.</div>'
      + '</div>';
    return;
  }
  list.innerHTML = npOrders.map(function(o){
    var isOpen = o.id === npOpenId;
    var inprog = o.status === 'inprogress';
    var rows = [
      ['Goal', o.goal], ['Voice', o.voice], ['Language', o.language],
      ['Size', o.video_size], ['Type', o.video_type], ['Contact', o.contact]
    ].filter(function(r){ return r[1]; }).map(function(r){
      return '<div class="npo-row"><span class="npo-k">'+r[0]+'</span><span class="npo-v">'+escapeHtml(r[1])+'</span></div>';
    }).join('');
    return '<div class="npo-card '+(isOpen?'open':'')+' '+(inprog?'inprog':'')+'" id="npo-card-'+o.id+'" onclick="npToggle(\''+o.id+'\')">'
      + '<div class="npo-cardhead">'
        + '<div class="npo-cardtop">'
          + '<span class="npo-name"><span class="npo-dot"></span>'+escapeHtml(o.client_name||'Walang pangalan')
            + '<span class="npo-check"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--h-111111)" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span></span>'
          + '<svg class="npo-chev" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>'
        + '</div>'
        + '<div class="npo-meta"><span class="npo-date">'+npFmtDate(o.order_ts||o.created_at)+'</span>'
          + (inprog?'<span class="npo-badge"><span class="npo-spin"><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M21 12a9 9 0 11-6.2-8.5"/></svg></span>In progress</span>':'')
        + '</div>'
      + '</div>'
      + '<div class="npo-body">'
        + '<div class="npo-fields">'+rows+'</div>'
        + '<div class="npo-actions">'
          + (inprog
              ? '<button class="yellow-btn npo-fill" onclick="event.stopPropagation();npFill(\''+o.id+'\')" title="Nasa form na — kumpletuhin at i-Save details"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4 12.5-12.5z"/></svg>Nasa form na — i-Save</button>'
              : '<button class="yellow-btn npo-fill" onclick="event.stopPropagation();npFill(\''+o.id+'\')"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>Confirm order</button>')
          + '<button class="ghost-btn" onclick="event.stopPropagation();npDismiss(\''+o.id+'\')" style="padding:9px 12px" aria-label="Dismiss"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>'
        + '</div>'
      + '</div>'
    + '</div>';
  }).join('');
}

function npToggle(id){ npOpenId = npOpenId === id ? null : id; npRenderOrders(); }

// Buuin ang formatted brief text mula sa order
function npBuildBrief(o){
  var lines = [];
  if (o.client_name) lines.push('Client Name: ' + o.client_name);
  if (o.fb_page) lines.push('FB Page: ' + o.fb_page);
  if (o.goal) lines.push('Goal: ' + o.goal);
  if (o.voice) lines.push('Voice Actor/Avatar: ' + o.voice);
  if (o.language) lines.push('Language: ' + o.language);
  if (o.video_size) lines.push('Video Size: ' + o.video_size);
  if (o.video_type) lines.push('Video Type: ' + o.video_type);
  if (o.avatar_details) lines.push('Model/Avatar: ' + o.avatar_details);
  if (o.emphasize) lines.push('Emphasize: ' + o.emphasize);
  if (o.tone) lines.push('Tone: ' + o.tone);
  if (o.attire) lines.push('Attire/Requests: ' + o.attire);
  if (o.outfit) lines.push('Outfit: ' + o.outfit);
  if (o.raw_materials) lines.push('Raw Materials: ' + o.raw_materials);
  if (o.contact) lines.push('Contact: ' + o.contact);
  return lines.join('\n');
}

// Confirm & fill → papasok sa brief textbox + mark In progress (nananatili sa list)
async function npFill(id){
  var o = npOrders.find(function(x){ return x.id === id; });
  if (!o) return;
  // Lumipat sa Paste tab tapos i-fill ang textarea
  if (typeof switchTab === 'function') switchTab('paste');
  var ta = document.getElementById('f-brief');
  if (ta){ ta.value = npBuildBrief(o); ta.dispatchEvent(new Event('input')); }
  var cli = document.getElementById('f-client');
  if (cli && o.client_name && !cli.value) cli.value = o.client_name;
  // Mark as inprogress sa DB + local
  o.status = 'inprogress';
  window._npFillingOrderId = id;  // itrack para ma-auto-done pag na-save na
  try { await sb.from('synced_orders').update({ status:'inprogress' }).eq('id', id); } catch(e){}
  npRenderOrders();
  if (typeof showNotif === 'function') showNotif('Nailagay sa brief — kumpletuhin at i-Save details na', 'success');
}

// (DEPRECATED) Dating gumagawa ng sariling project — nagdodoble. Ngayon,
// ang tamang flow ay: Fill → Save details = tapos na (auto-done ang order).
// Kung mapindot man 'to, i-fill na lang niya ang order, hindi gagawa ng project.
async function npSubmit(id){
  return npFill(id);
}

async function npDismiss(id){
  try { await sb.from('synced_orders').update({ status:'dismissed' }).eq('id', id); } catch(e){}
  npOrders = npOrders.filter(function(x){ return x.id !== id; });
  if (npOpenId === id) npOpenId = null;
  npRenderOrders();
}

// 24/7 feel: mag-poll kada 20s habang nasa New Project page
var npRealtimeChan = null;
function npStartPolling(){
  npLoadOrders();
  if (npPollTimer) clearInterval(npPollTimer);
  npPollTimer = setInterval(function(){
    var pg = document.getElementById('page-new-project');
    if (pg && pg.classList.contains('active')) npLoadOrders();
  }, 5000);
  // ── REALTIME — instant refresh pag may bagong order (walang delay) ──
  try {
    if (!npRealtimeChan && sb && typeof sb.channel === 'function'){
      npRealtimeChan = sb.channel('synced_orders_rt')
        .on('postgres_changes',
            { event:'*', schema:'public', table:'synced_orders' },
            function(){
              var pg = document.getElementById('page-new-project');
              if (pg && pg.classList.contains('active')) npLoadOrders();
            })
        .subscribe();
    }
  } catch(e){ /* realtime optional — poll pa rin ang fallback */ }
}

async function loadAssignDropdown(){
  var sel=document.getElementById('f-assign-to');
  if(!sel)return;
  var{data}=await sb.from('profiles').select('id,name,email').eq('role','editor').order('name');
  sel.innerHTML='<option value="">Unassigned (assign later)</option>'+(data||[]).map(function(e){
    return '<option value="'+e.id+'">'+(e.name||e.email)+'</option>';
  }).join('');
  if (typeof fbLoadEditors === 'function') { await fbLoadEditors(); fbSyncSummary(); }
}
// ALL PROJECTS
async function loadAllProjects(){
  const{data}=await sb.from('projects').select('*').order('created_at',{ascending:false});
  allProjects=data||[];
  var df=document.getElementById('proj-date-from');
  var dt=document.getElementById('proj-date-to');
  if(df && dt && !df.value && !dt.value){
    var monthPill=document.querySelector('.proj-preset-pill[onclick*="\'month\'"]');
    projDatePreset('month',monthPill);
  } else {
    renderProjectsTable(allProjects);
    updateProjRangeLabel();
  }
}

function projFmtDate(d){
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
}

function computeDatePresetRange(kind){
  var now=new Date();
  var nDaysMatch=/^(\d+)d$/.exec(kind);
  if(kind==='today'){
    return{from:projFmtDate(now),to:projFmtDate(now)};
  } else if(kind==='yesterday'){
    var y=new Date(now); y.setDate(now.getDate()-1);
    return{from:projFmtDate(y),to:projFmtDate(y)};
  } else if(nDaysMatch){
    var n=parseInt(nDaysMatch[1],10);
    var start=new Date(now); start.setDate(now.getDate()-(n-1));
    return{from:projFmtDate(start),to:projFmtDate(now)};
  } else if(kind==='month'){
    var start2=new Date(now.getFullYear(),now.getMonth(),1);
    var end2=new Date(now.getFullYear(),now.getMonth()+1,0);
    return{from:projFmtDate(start2),to:projFmtDate(end2)};
  } else if(kind==='lastmonth'){
    var start3=new Date(now.getFullYear(),now.getMonth()-1,1);
    var end3=new Date(now.getFullYear(),now.getMonth(),0);
    return{from:projFmtDate(start3),to:projFmtDate(end3)};
  } else if(kind==='week'){
    var dow=now.getDay(); var diffToMon=(dow===0?6:dow-1);
    var wkStart=new Date(now); wkStart.setDate(now.getDate()-diffToMon);
    var wkEnd=new Date(wkStart); wkEnd.setDate(wkStart.getDate()+6);
    return{from:projFmtDate(wkStart),to:projFmtDate(wkEnd)};
  } else if(kind==='lastweek'){
    var dow2=now.getDay(); var diffToMon2=(dow2===0?6:dow2-1);
    var thisWkStart=new Date(now); thisWkStart.setDate(now.getDate()-diffToMon2);
    var lwEnd=new Date(thisWkStart); lwEnd.setDate(thisWkStart.getDate()-1);
    var lwStart=new Date(lwEnd); lwStart.setDate(lwEnd.getDate()-6);
    return{from:projFmtDate(lwStart),to:projFmtDate(lwEnd)};
  }
  return{from:'',to:''};
}

function projDatePreset(kind,btnEl){
  var df=document.getElementById('proj-date-from');
  var dt=document.getElementById('proj-date-to');
  if(!df||!dt) return;
  var range=computeDatePresetRange(kind);
  df.value=range.from; dt.value=range.to;
  document.querySelectorAll('#proj-date-presets .proj-preset-pill').forEach(function(p){ p.classList.remove('active'); });
  if(btnEl) btnEl.classList.add('active');
  updateProjRangeLabel();
  filterProjects();
}

function outputsDatePreset(kind,btnEl){
  var df=document.getElementById('outputs-date-from');
  var dt=document.getElementById('outputs-date-to');
  if(!df||!dt) return;
  var range=computeDatePresetRange(kind);
  df.value=range.from; dt.value=range.to;
  document.querySelectorAll('#outputs-date-presets .proj-preset-pill').forEach(function(p){ p.classList.remove('active'); });
  if(btnEl) btnEl.classList.add('active');
  updateOutputsRangeLabel();
  loadOutputsTable();
}

function dashDatePreset(kind,btnEl){
  var df=document.getElementById('dash-date-from');
  var dt=document.getElementById('dash-date-to');
  if(!df||!dt) return;
  var range=computeDatePresetRange(kind);
  df.value=range.from; dt.value=range.to;
  document.querySelectorAll('#dash-date-presets .proj-preset-pill').forEach(function(p){ p.classList.remove('active'); });
  if(btnEl) btnEl.classList.add('active');
  updateDashRangeLabel();
  loadDashboard();
}

function clearDashboardFilters(){
  document.getElementById('dash-date-from').value='';
  document.getElementById('dash-date-to').value='';
  document.querySelectorAll('#dash-date-presets .proj-preset-pill').forEach(function(p){ p.classList.remove('active'); });
  var allPill=document.querySelector('#dash-date-presets .proj-preset-pill[onclick*="\'all\'"]');
  if(allPill) allPill.classList.add('active');
  updateDashRangeLabel();
  loadDashboard();
}

function finDatePreset(kind,btnEl){
  var df=document.getElementById('fin-date-from');
  var dt=document.getElementById('fin-date-to');
  if(!df||!dt) return;
  var range=computeDatePresetRange(kind);
  df.value=range.from; dt.value=range.to;
  document.querySelectorAll('#fin-date-presets .proj-preset-pill').forEach(function(p){ p.classList.remove('active'); });
  if(btnEl) btnEl.classList.add('active');
  updateFinRangeLabel();
  loadFinancePage();
}

function updateRangeLabel(fromId,toId,labelId){
  var df=document.getElementById(fromId)?.value||'';
  var dt=document.getElementById(toId)?.value||'';
  var el=document.getElementById(labelId);
  if(!el) return;
  if(!df&&!dt){ el.textContent='All time'; return; }
  var from=df||dt, to=dt||df;
  var days=Math.round((new Date(to+'T00:00:00')-new Date(from+'T00:00:00'))/86400000)+1;
  var fmt=function(s){ var d=new Date(s+'T00:00:00'); return d.toLocaleDateString('en-PH',{month:'short',day:'numeric',year:'numeric'}); };
  el.textContent=(from===to?fmt(from):fmt(from)+' → '+fmt(to))+' ('+days+'d)';
}

function updateProjRangeLabel(){
  updateRangeLabel('proj-date-from','proj-date-to','proj-range-label');
}

function updateOutputsRangeLabel(){
  updateRangeLabel('outputs-date-from','outputs-date-to','outputs-range-label');
}

function updateDashRangeLabel(){
  updateRangeLabel('dash-date-from','dash-date-to','dash-range-label');
}

function updateFinRangeLabel(){
  updateRangeLabel('fin-date-from','fin-date-to','fin-range-label');
}

function filterProjects(){
  var q=(document.getElementById('search-projects')?.value||'').toLowerCase();
  var s=document.getElementById('filter-status')?.value||'';
  var pr=document.getElementById('filter-priority')?.value||'';
  var df=document.getElementById('proj-date-from')?.value||'';
  var dt=document.getElementById('proj-date-to')?.value||'';
  renderProjectsTable(allProjects.filter(function(p){
    var matchQ=!q||
      (p.client_name||'').toLowerCase().includes(q)||
      (p.business_type||'').toLowerCase().includes(q)||
      (p.goal||'').toLowerCase().includes(q)||
      (p.language||'').toLowerCase().includes(q)||
      (p.status||'').toLowerCase().includes(q)||
      (p.product||'').toLowerCase().includes(q);
    var matchS=!s||p.status===s;
    var matchP=!pr||p.priority===pr;
    var activityDate=p.updated_at||p.created_at;
    var matchDF=!df||new Date(activityDate)>=new Date(df+'T00:00:00');
    var matchDT=!dt||new Date(activityDate)<=new Date(dt+'T23:59:59');
    return matchQ&&matchS&&matchP&&matchDF&&matchDT;
  }));
  if(document.getElementById('ap-outputs-body'))loadApOutputsTable();
}

function clearProjectFilters(){
  ['search-projects','proj-date-from','proj-date-to'].forEach(function(id){
    var el=document.getElementById(id);if(el)el.value='';
  });
  document.getElementById('filter-status').value='';
  document.getElementById('filter-priority').value='';
  document.querySelectorAll('#proj-date-presets .proj-preset-pill').forEach(function(p){ p.classList.remove('active'); });
  var allPill=document.querySelector('#proj-date-presets .proj-preset-pill[onclick*="\'all\'"]');
  if(allPill) allPill.classList.add('active');
  updateProjRangeLabel();
  filterProjects();
}

// ═══════════════════════════════════════
// CUSTOM DATE RANGE MODAL (calendar picker)
// Shared by All Projects and Outputs pages — DR_TARGETS keys which
// inputs/label/preset-group/reload-fn to use for each context.
// ═══════════════════════════════════════
var drState={left:{y:0,m:0},right:{y:0,m:0},from:null,to:null,target:'projects'};
var DR_MONTH_NAMES=['January','February','March','April','May','June','July','August','September','October','November','December'];
var DR_TARGETS={
  projects:{from:'proj-date-from',to:'proj-date-to',label:'proj-range-label',customPill:'proj-preset-custom',presetSelector:'#proj-date-presets .proj-preset-pill',reload:function(){filterProjects();}},
  outputs:{from:'outputs-date-from',to:'outputs-date-to',label:'outputs-range-label',customPill:'outputs-preset-custom',presetSelector:'#outputs-date-presets .proj-preset-pill',reload:function(){loadOutputsTable();}},
  dashboard:{from:'dash-date-from',to:'dash-date-to',label:'dash-range-label',customPill:'dash-preset-custom',presetSelector:'#dash-date-presets .proj-preset-pill',reload:function(){loadDashboard();}},
  finance:{from:'fin-date-from',to:'fin-date-to',label:'fin-range-label',customPill:'fin-preset-custom',presetSelector:'#fin-date-presets .proj-preset-pill',reload:function(){loadFinancePage();}},
  yearly:{from:'hy-date-from',to:'hy-date-to',label:'hy-range-label',customPill:'hy-preset-custom',presetSelector:'#hy-presets .proj-preset-pill',reload:function(){finHistView('custom');}},
  'call-tracker':{from:'ct-date-from',to:'ct-date-to',label:'ct-range-label',customPill:'ct-preset-custom',presetSelector:'#ct-date-presets .proj-preset-pill',reload:function(){renderCallLogs();}},
  'sales-tracker':{from:'st-date-from',to:'st-date-to',label:'st-range-label',customPill:'st-preset-custom',presetSelector:'#st-date-presets .proj-preset-pill',reload:function(){renderSalesDashboard();}}
};

function openDateRangeModal(target){
  drState.target=target||'projects';
  var cfg=DR_TARGETS[drState.target];
  if(!cfg){ console.error('openDateRangeModal: unknown target',drState.target); showNotif('Date picker not ready — refresh the page','error'); return; }
  var df=document.getElementById(cfg.from)?.value||'';
  var dt=document.getElementById(cfg.to)?.value||'';
  var base=df?new Date(df+'T00:00:00'):new Date();
  drState.from=df||null;
  drState.to=dt||null;
  drState.left={y:base.getFullYear(),m:base.getMonth()};
  var rb=new Date(drState.left.y,drState.left.m+1,1);
  drState.right={y:rb.getFullYear(),m:rb.getMonth()};
  var yr=new Date().getFullYear();
  ['q1','q2','q3','q4'].forEach(function(q,i){
    var b=document.getElementById('dr-'+q+'-btn');
    if(b) b.textContent=q.toUpperCase()+' '+yr;
  });
  renderDrAll();
  document.getElementById('daterange-modal').classList.add('open');
}

function closeDateRangeModal(){
  document.getElementById('daterange-modal').classList.remove('open');
}

function drNavMonth(delta){
  function shift(o){ var d=new Date(o.y,o.m+delta,1); o.y=d.getFullYear(); o.m=d.getMonth(); }
  shift(drState.left); shift(drState.right);
  renderDrAll();
}

function drSetMonth(which,val){ drState[which].m=parseInt(val,10); renderDrAll(); }
function drSetYear(which,val){ drState[which].y=parseInt(val,10); renderDrAll(); }

function drYearOptions(selectedY){
  var nowY=new Date().getFullYear();
  var opts='';
  for(var y=nowY-4;y<=nowY+1;y++){
    opts+='<option value="'+y+'" '+(y===selectedY?'selected':'')+'>'+y+'</option>';
  }
  return opts;
}

function drPickDay(dateStr){
  if(!drState.from||(drState.from&&drState.to)){
    drState.from=dateStr; drState.to=null;
  } else if(dateStr<drState.from){
    drState.to=drState.from; drState.from=dateStr;
  } else {
    drState.to=dateStr;
  }
  renderDrAll();
}

function drQuickSelect(kind){
  var now=new Date();
  var y=now.getFullYear();
  var from,to;
  if(kind==='thisyear'){ from=y+'-01-01'; to=projFmtDate(now); }
  else if(kind==='lastyear'){ from=(y-1)+'-01-01'; to=(y-1)+'-12-31'; }
  else if(kind==='2years'){ from=(y-2)+'-01-01'; to=projFmtDate(now); }
  else if(kind==='last6m'){ var d=new Date(now); d.setMonth(d.getMonth()-6); from=projFmtDate(d); to=projFmtDate(now); }
  else if(kind==='q1'){ from=y+'-01-01'; to=y+'-03-31'; }
  else if(kind==='q2'){ from=y+'-04-01'; to=y+'-06-30'; }
  else if(kind==='q3'){ from=y+'-07-01'; to=y+'-09-30'; }
  else if(kind==='q4'){ from=y+'-10-01'; to=y+'-12-31'; }
  else return;
  drState.from=from; drState.to=to;
  var base=new Date(from+'T00:00:00');
  drState.left={y:base.getFullYear(),m:base.getMonth()};
  var rb=new Date(drState.left.y,drState.left.m+1,1);
  drState.right={y:rb.getFullYear(),m:rb.getMonth()};
  renderDrAll();
}

function renderDrCalendar(containerId,y,m,side){
  var dows=['Su','Mo','Tu','We','Th','Fr','Sa'];
  var first=new Date(y,m,1).getDay();
  var days=new Date(y,m+1,0).getDate();
  var navLeft=side==='left'?'<button type="button" class="dr-cal-nav" onclick="drNavMonth(-1)">‹</button>':'<span class="dr-cal-nav dr-cal-nav-spacer">‹</span>';
  var navRight=side==='right'?'<button type="button" class="dr-cal-nav" onclick="drNavMonth(1)">›</button>':'<span class="dr-cal-nav dr-cal-nav-spacer">›</span>';
  var html='<div class="dr-cal-head">'+navLeft
    +'<select class="dr-cal-select" onchange="drSetMonth(\''+side+'\',this.value)">'
    +DR_MONTH_NAMES.map(function(mn,i){ return '<option value="'+i+'" '+(i===m?'selected':'')+'>'+mn+'</option>'; }).join('')
    +'</select>'
    +'<select class="dr-cal-select" onchange="drSetYear(\''+side+'\',this.value)">'+drYearOptions(y)+'</select>'
    +navRight+'</div>';
  html+='<div class="dr-cal-grid">'+dows.map(function(dw){ return '<div class="dr-cal-dow">'+dw+'</div>'; }).join('');
  for(var i=0;i<first;i++) html+='<div class="dr-cal-day other-month"></div>';
  for(var d=1;d<=days;d++){
    var dateStr=y+'-'+String(m+1).padStart(2,'0')+'-'+String(d).padStart(2,'0');
    var cls='dr-cal-day';
    if(drState.from&&dateStr===drState.from) cls+=' range-start';
    if(drState.to&&dateStr===drState.to) cls+=' range-end';
    if(drState.from&&drState.to&&dateStr>drState.from&&dateStr<drState.to) cls+=' in-range';
    html+='<div class="'+cls+'" onclick="drPickDay(\''+dateStr+'\')">'+d+'</div>';
  }
  html+='</div>';
  document.getElementById(containerId).innerHTML=html;
}

function renderDrSummary(){
  var fl=document.getElementById('dr-from-label'),tl=document.getElementById('dr-to-label'),dl=document.getElementById('dr-days-label');
  var fmt=function(s){ var d=new Date(s+'T00:00:00'); return d.toLocaleDateString('en-PH',{year:'numeric',month:'short',day:'numeric'}); };
  if(fl) fl.textContent=drState.from?fmt(drState.from):'—';
  if(tl) tl.textContent=drState.to?fmt(drState.to):(drState.from?fmt(drState.from):'—');
  if(dl){
    if(drState.from){
      var to=drState.to||drState.from;
      var days=Math.round((new Date(to+'T00:00:00')-new Date(drState.from+'T00:00:00'))/86400000)+1;
      dl.textContent=days+' day'+(days===1?'':'s');
    } else dl.textContent='';
  }
}

function renderDrAll(){
  renderDrCalendar('dr-cal-left',drState.left.y,drState.left.m,'left');
  renderDrCalendar('dr-cal-right',drState.right.y,drState.right.m,'right');
  renderDrSummary();
}

function applyDateRangeModal(){
  if(!drState.from){ showNotif('Pick a date range first','error'); return; }
  var to=drState.to||drState.from;
  var cfg=DR_TARGETS[drState.target||'projects'];
  document.getElementById(cfg.from).value=drState.from;
  document.getElementById(cfg.to).value=to;
  document.querySelectorAll(cfg.presetSelector).forEach(function(p){ p.classList.remove('active'); });
  var customPill=document.getElementById(cfg.customPill);
  if(customPill) customPill.classList.add('active');
  updateRangeLabel(cfg.from,cfg.to,cfg.label);
  closeDateRangeModal();
  cfg.reload();
}

function renderProjectsTable(projects){
  var isAdmin=currentUserRole==='admin';
  document.getElementById('all-projects-body').innerHTML=projects.length?projects.map(p=>`
    <div class="table-row" style="grid-template-columns:32px 2fr 1fr 1.2fr 0.8fr 80px 32px" onclick="openModal('${p.id}')">
      <div onclick="toggleSelect('${p.id}',event)" style="display:flex;align-items:center;justify-content:center">
        <input type="checkbox" id="cb-${p.id}" class="proj-checkbox" style="cursor:pointer;width:14px;height:14px;accent-color:var(--yellow)" ${selectedProjects.has(p.id)?'checked':''}/>
      </div>
      <div><div class="row-name">${p.client_name ? escapeHtml(p.client_name) : '<span style="color:var(--h-8a8a95);font-style:italic">Unnamed client</span>'} ${priorityBadge(p.priority)}</div><div class="row-sub">${ctEsc(p.video_size||'')} · ${ctEsc(p.language||'')}</div></div>
      <div class="row-meta">${ctEsc(p.business_type||'—')}</div>
      <div>${statusBadge(p.status)}</div>
      <div class="row-date" title="Created: ${fmtDate(p.created_at)}">${fmtDate(p.updated_at||p.created_at)}</div>
      <div class="row-date">${p.deadline?getDeadlineStatus(p.deadline):'<span style="color:var(--h-7a7a85)">—</span>'}</div>
      ${isAdmin?`<div onclick="deleteProjectRow('${p.id}',event)" class="proj-row-del" title="Delete">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>
      </div>`:'<div></div>'}
    </div>`).join(''):'<div class="table-empty"><div class="table-empty-icon">🔍</div>No projects found.</div>';
}

async function deleteProjectRow(id,event){
  if(event) event.stopPropagation();
  if(currentUserRole!=='admin'){ showNotif('Admin only — editors can\'t delete client tasks.','error'); return; }
  if(!confirm('Delete this project permanently?'))return;
  try{
    var r=await sb.from('projects').delete().eq('id',id).select();
    if(r.error) throw r.error;
    if(!r.data || r.data.length===0){
      showNotif('Delete blocked — check database permissions (RLS) on the projects table','error');
      console.error('deleteProjectRow: 0 rows affected, likely RLS blocking delete for id:',id);
      return;
    }
    // I-clean din ang mga kaugnay na freebies/creative rows para hindi maiwan sa staff
    await sb.from('creatives_upload').delete().eq('project_id', id);
    showNotif('Project deleted','success');
    if(selectedProjects.has(id)){ selectedProjects.delete(id); updateBulkBar(); }
    await loadAllProjects();
    loadDashboard();
  }catch(err){ showNotif('Delete failed: '+(err.message||err),'error'); }
}

// ═══════════════════════════════════════
// SUBMIT COMPLETED OUTPUT — All Projects page panel
// (same idea as My Tasks' panel, but with its own project picker
// since it's not scoped to one already-open project)
// ═══════════════════════════════════════
async function loadApSubmitProjectSelect(){
  var sel=document.getElementById('ap-submit-project-select');
  if(!sel)return;
  var{data}=await sb.from('projects').select('id,client_name,status')
    .neq('status','Approved / Done')
    .order('client_name');
  sel.innerHTML='<option value="">Select project...</option>'
    +'<option value="__new__">+ New client (not listed / type name)</option>'
    +(data||[]).map(function(p){
    return '<option value="'+p.id+'">'+ctEsc(p.client_name)+' ('+ctEsc(p.status)+')</option>';
  }).join('');
}

// Task 1 — modern custom business type dropdown (Add done output form)
function apBizToggle(e){
  if(e) e.stopPropagation();
  var dd=document.getElementById('ap-biz-dd');
  if(dd) dd.classList.toggle('open');
}
function apBizSetActive(el){
  var menu=document.querySelector('#ap-biz-dd .ob-dd-menu');
  if(menu) menu.querySelectorAll('.ob-dd-item').forEach(function(i){ i.classList.remove('active'); });
  if(el) el.classList.add('active');
}
function apBizPick(value, label, el){
  document.getElementById('ap-submit-biztype').value=value;
  var lbl=document.getElementById('ap-biz-label'); if(lbl){ lbl.textContent=label; lbl.style.color='var(--h-f2f0ea)'; }
  // kopyahin ang icon ng napiling item papunta sa button
  var iconWrap=document.getElementById('ap-biz-icon');
  if(iconWrap && el){ var svg=el.querySelector('svg'); if(svg) iconWrap.innerHTML=svg.outerHTML; iconWrap.style.color=value?'var(--h-facc15)':'var(--h-8a8a95)'; }
  var custom=document.getElementById('ap-submit-biztype-custom');
  if(custom){ custom.style.display='none'; custom.value=''; }
  apBizSetActive(el);
  var dd=document.getElementById('ap-biz-dd'); if(dd) dd.classList.remove('open');
}
function apBizPickCustom(el){
  document.getElementById('ap-submit-biztype').value='__custom__';
  var lbl=document.getElementById('ap-biz-label'); if(lbl){ lbl.textContent='Custom'; lbl.style.color='var(--h-f2f0ea)'; }
  var iconWrap=document.getElementById('ap-biz-icon');
  if(iconWrap && el){ var svg=el.querySelector('svg'); if(svg) iconWrap.innerHTML=svg.outerHTML; iconWrap.style.color='var(--h-facc15)'; }
  apBizSetActive(el);
  var dd=document.getElementById('ap-biz-dd'); if(dd) dd.classList.remove('open');
  var custom=document.getElementById('ap-submit-biztype-custom');
  if(custom){ custom.style.display='block'; custom.focus(); }
}
// isara pag nag-click sa labas
document.addEventListener('click', function(e){
  if(!e.target.closest('#ap-biz-dd')){
    var dd=document.getElementById('ap-biz-dd'); if(dd) dd.classList.remove('open');
  }
});

async function loadApSubmitClientDetails(){
  var sel=document.getElementById('ap-submit-project-select');
  var newNameInput=document.getElementById('ap-submit-new-client-name');
  var detailsEl=document.getElementById('ap-submit-client-details');
  if(!sel)return;
  if(sel.value==='__new__'){
    window._currentApSubmitProject=null;
    if(newNameInput){ newNameInput.style.display='block'; newNameInput.focus(); }
    if(detailsEl) detailsEl.style.display='none';
    return;
  }
  if(newNameInput){ newNameInput.style.display='none'; newNameInput.value=''; }
  if(!sel.value)return;
  var{data}=await sb.from('projects').select('*').eq('id',sel.value).maybeSingle();
  if(!data)return;
  window._currentApSubmitProject=data;
  var el=document.getElementById('ap-submit-client-details');
  if(el){
    el.innerHTML='<strong style="color:var(--yellow)">'+ctEsc(data.client_name||'—')+'</strong>'
      +(data.business_type?'<br>Type: '+ctEsc(data.business_type):'')
      +(data.product?'<br>Product: '+ctEsc(data.product.substring(0,80))+'...':'')
      +(data.audience?'<br>Audience: '+ctEsc(data.audience):'')
      +(data.goal?'<br>Goal: '+ctEsc(data.goal):'')
      +(data.video_size?'<br>Size: '+ctEsc(data.video_size):'')
      +(data.color_primary?'<br>Brand color: '+ctEsc(data.color_primary):'');
  }
}

function apToggleClientDetails(){
  var el=document.getElementById('ap-submit-client-details');
  if(!el)return;
  if(el.style.display==='none'||!el.style.display){
    if(!window._currentApSubmitProject){showNotif('Select a project first','error');return;}
    el.style.display='block';
    document.getElementById('ap-view-client-btn').textContent='🙈';
  } else {
    el.style.display='none';
    document.getElementById('ap-view-client-btn').textContent='👁';
  }
}

async function submitApAndMarkDone(){
  await submitApOutput(true);
}

async function submitApOutput(markDone){
  var submitBtn=document.getElementById('ap-submit-output-btn');
  var doneBtn=document.getElementById('ap-submit-mark-done-btn');
  if(submitBtn&&submitBtn.disabled) return; // already submitting — ignore extra clicks
  var projectId=document.getElementById('ap-submit-project-select')?.value;
  var newClientName=document.getElementById('ap-submit-new-client-name')?.value?.trim()||'';
  var url=document.getElementById('ap-submit-output-url')?.value?.trim();
  var sheetUrl=document.getElementById('ap-submit-output-sheet')?.value?.trim()||'';
  var type=document.getElementById('ap-submit-output-type')?.value||'video';
  var notes=document.getElementById('ap-submit-output-notes')?.value?.trim()||'';
  if(!projectId){showNotif('Select a project first','error');return;}
  if(projectId==='__new__'&&!newClientName){showNotif('Type the new client / project name','error');return;}
  if(!url){showNotif('Paste the Google Drive / Video link','error');return;}

  var submitBtnHtml=submitBtn?submitBtn.innerHTML:'';
  var doneBtnHtml=doneBtn?doneBtn.innerHTML:'';
  if(submitBtn){submitBtn.disabled=true;doneBtn&&(doneBtn.disabled=true);submitBtn.innerHTML='<span class="spinner"></span> Submitting...';}
  else if(doneBtn){doneBtn.disabled=true;doneBtn.innerHTML='<span class="spinner"></span> Submitting...';}

  // Task 1 — kunin ang business type (hidden input mula sa modern dropdown)
  var bizSel=document.getElementById('ap-submit-biztype')?.value||'';
  var bizType=bizSel==='__custom__'?(document.getElementById('ap-submit-biztype-custom')?.value?.trim()||''):(bizSel||'');

  try{
    // "+ New client" — create a minimal project row first so this output
    // (and the client) shows up properly across All Projects / analytics
    if(projectId==='__new__'){
      var{data:newProj,error:newProjErr}=await sb.from('projects').insert({
        client_name:newClientName,
        business_type:bizType||null,
        status:'New Input',
        assigned_to:currentUser.id
      }).select().maybeSingle();
      if(newProjErr){showNotif('Error creating client: '+newProjErr.message,'error');return;}
      projectId=newProj.id;
      logActivity('PROJECT_CREATED',newClientName+' (via Submit Output)');
    }
    var{data:project}=await sb.from('projects').select('*').eq('id',projectId).maybeSingle();
    // Task 1 — kung may pinili/tinype na business type at existing project, i-update lang kung wala pang laman
    if(bizType && project && !project.business_type){
      try{ await sb.from('projects').update({business_type:bizType}).eq('id',projectId); }catch(e){}
    }
    var typeLabels={video:'Video output',image:'Image output',blueprint:'Blueprint PDF',other:'File'};
    var label=typeLabels[type]||'Output';
    if(notes)label=label+' — '+notes.substring(0,30);
    var{error}=await sb.from('project_outputs').insert({
      project_id:projectId,
      user_id:currentUser.id,
      url:url,
      type:type,
      label:label
    });
    if(error){showNotif('Error: '+error.message,'error');return;}
    if(sheetUrl && sheetUrl!==url){
      try{
        await sb.from('project_outputs').insert({
          project_id:projectId,
          user_id:currentUser.id,
          url:sheetUrl,
          type:'other',
          label:'📊 Excel / Sheet'+(notes?' — '+notes.substring(0,20):'')
        });
      }catch(e){}
    }
    logActivity('OUTPUT_SUBMITTED',(project?.client_name||'Project')+' — '+type+(sheetUrl?' + Sheet':''));
    if(markDone){
      await sb.from('projects').update({status:'Approved / Done',updated_at:new Date().toISOString()}).eq('id',projectId);
      showNotif('Output submitted + marked Done! ✅','success');
    } else {
      await sb.from('projects').update({updated_at:new Date().toISOString()}).eq('id',projectId);
      showNotif('Output submitted! ✓','success');
    }
    try{
      await sb.from('notifications').insert({
        user_id:null,
        message:'New output submitted: "'+(project?.client_name||'Project')+'" — '+type+(sheetUrl?' + Sheet link':''),
        type:'output',
        project_id:projectId,
        is_read:false
      });
    }catch(e){}
    document.getElementById('ap-submit-output-url').value='';
    document.getElementById('ap-submit-output-sheet').value='';
    document.getElementById('ap-submit-output-notes').value='';
    var bizSelEl=document.getElementById('ap-submit-biztype'); if(bizSelEl)bizSelEl.value='';
    var bizCustomEl=document.getElementById('ap-submit-biztype-custom'); if(bizCustomEl){bizCustomEl.style.display='none';bizCustomEl.value='';}
    var bizLbl=document.getElementById('ap-biz-label'); if(bizLbl){bizLbl.textContent='None';bizLbl.style.color='';}
    var bizIcon=document.getElementById('ap-biz-icon'); if(bizIcon){bizIcon.innerHTML='<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><line x1="8" y1="12" x2="16" y2="12"/></svg>';bizIcon.style.color='var(--h-8a8a95)';}
    var bizMenu=document.querySelector('#ap-biz-dd .ob-dd-menu'); if(bizMenu){bizMenu.querySelectorAll('.ob-dd-item').forEach(function(i,ix){i.classList.toggle('active',ix===0);});}
    document.getElementById('ap-submit-client-details').style.display='none';
    document.getElementById('ap-view-client-btn').textContent='👁';
    window._currentApSubmitProject=null;
    document.getElementById('ap-submit-project-select').value='';
    var newNameEl=document.getElementById('ap-submit-new-client-name');
    if(newNameEl){ newNameEl.style.display='none'; newNameEl.value=''; }
    loadApSubmitProjectSelect();
    loadApOutputsTable();
    loadAllProjects();
    if(currentUserRole==='admin')loadDashboard();
    apToggleForm(true); // collapse the form back closed after a successful submit
  } catch(err){
    showNotif('Error: '+(err?.message||err),'error');
  } finally {
    if(submitBtn){submitBtn.disabled=false;submitBtn.innerHTML=submitBtnHtml;}
    if(doneBtn){doneBtn.disabled=false;doneBtn.innerHTML=doneBtnHtml;}
  }
}

// Toggle the "Add done output" collapsible form open/closed (matches the
// For Upload "+ Add creative" pattern). Pass forceClose=true to always close.
var apFormOpen=false;
function apToggleForm(forceClose){
  apFormOpen = forceClose ? false : !apFormOpen;
  var wrap=document.getElementById('ap-form-wrap');
  var btn=document.getElementById('ap-toggle-btn');
  if(!wrap) return;
  if(apFormOpen){
    wrap.style.maxHeight='900px'; wrap.style.opacity='1'; wrap.style.marginBottom='16px';
    if(btn) btn.style.opacity='0.55';
    // pagkatapos ng open animation, i-visible ang overflow para hindi maputol ang dropdown
    setTimeout(function(){ if(apFormOpen) wrap.style.overflow='visible'; }, 320);
  } else {
    wrap.style.overflow='hidden'; // ibalik bago mag-collapse
    wrap.style.maxHeight='0'; wrap.style.opacity='0'; wrap.style.marginBottom='0';
    if(btn) btn.style.opacity='1';
  }
}

// Table of done-output submissions on the All Projects page —
// #, Client Name, FB Page, Link, Date Submitted (same format as the
// admin Output tracker), sourced straight from project_outputs.
async function loadApOutputsEditorFilter(){
  var sel=document.getElementById('ap-outputs-editor-filter');
  if(!sel||sel.options.length>1) return; // already loaded once
  var{data}=await sb.from('profiles').select('id,name,email').order('name');
  sel.innerHTML='<option value="">All editors</option>'+(data||[]).map(function(p){
    return '<option value="'+p.id+'">'+ctEsc(p.name||p.email)+'</option>';
  }).join('');
}

async function loadApOutputsTable(){
  var bodyEl=document.getElementById('ap-outputs-body');
  if(!bodyEl) return;
  var isAdmin=currentUserRole==='admin';
  if(isAdmin) loadApOutputsEditorFilter();
  var editorFilter=isAdmin?(document.getElementById('ap-outputs-editor-filter')?.value||''):currentUser.id;
  var df=document.getElementById('proj-date-from')?.value||'';
  var dt=document.getElementById('proj-date-to')?.value||'';
  // NOTE: fetch project_outputs on its own (no embedded join) — if RLS
  // blocks reading the related project/profile row (e.g. a project not
  // assigned to this editor), an embedded select can silently drop the
  // whole output row. Fetching separately guarantees the editor's own
  // submissions always show, even if client/FB page can't be resolved.
  var query=sb.from('project_outputs')
    .select('*')
    .order('created_at',{ascending:false})
    .limit(300);
  if(editorFilter) query=query.eq('user_id',editorFilter);
  if(df) query=query.gte('created_at',df+'T00:00:00');
  if(dt) query=query.lte('created_at',dt+'T23:59:59');
  var{data,error}=await query;
  if(error){ bodyEl.innerHTML='<div class="table-empty"><div class="table-empty-icon">⚠️</div>Couldn\'t load: '+error.message+'</div>'; return; }
  var outputs=data||[];

  // Batch-fetch related project + profile info separately (best-effort —
  // if some rows can't be resolved due to permissions, show "—" instead
  // of hiding the row entirely)
  var projectIds=[...new Set(outputs.map(function(o){return o.project_id;}).filter(Boolean))];
  var userIds=[...new Set(outputs.map(function(o){return o.user_id;}).filter(Boolean))];
  var projectsById={},profilesById={};
  if(projectIds.length){
    try{
      var{data:projs}=await sb.from('projects').select('id,client_name,fb_page').in('id',projectIds);
      (projs||[]).forEach(function(p){projectsById[p.id]=p;});
    }catch(e){}
  }
  if(userIds.length){
    try{
      var{data:profs}=await sb.from('profiles').select('id,name,email').in('id',userIds);
      (profs||[]).forEach(function(p){profilesById[p.id]=p;});
    }catch(e){}
  }
  outputs.forEach(function(o){
    o.projects=projectsById[o.project_id]||null;
    o.profiles=profilesById[o.user_id]||null;
  });

  // ── Stat cards: total/video/image (own totals for editors, everyone's for admin) ──
  var totalVideo=outputs.filter(function(o){return o.type==='video';}).length;
  var totalImage=outputs.filter(function(o){return o.type==='image';}).length;
  document.getElementById('ap-stat-total').textContent=outputs.length;
  document.getElementById('ap-stat-video').textContent=totalVideo;
  document.getElementById('ap-stat-image').textContent=totalImage;
  var perEditorEl=document.getElementById('ap-stat-per-editor');
  if(isAdmin){
    var perEditor={};
    outputs.forEach(function(o){
      var name=o.profiles?.name||o.profiles?.email||'Unknown';
      perEditor[name]=perEditor[name]||{count:0,id:o.user_id};
      perEditor[name].count++;
    });
    var editorNames=Object.keys(perEditor).sort(function(a,b){return perEditor[b].count-perEditor[a].count;});
    perEditorEl.innerHTML=editorNames.map(function(name){
      var e=perEditor[name];
      return '<div onclick="openUserStatsModal(\''+e.id+'\')" style="cursor:pointer;display:flex;align-items:center;gap:6px;padding:8px 14px;background:var(--bg3);border:0.5px solid var(--border2);border-radius:12px" title="View '+name+'\'s full stats">'
        +'<span style="font-size:13px;font-weight:700;color:var(--text)">'+e.count+'</span>'
        +'<span style="font-size:10px;color:var(--h-9a9aa5)">'+name+'</span>'
        +'</div>';
    }).join('');
  } else {
    perEditorEl.innerHTML='';
  }

  if(!outputs.length){
    bodyEl.innerHTML='<div class="table-empty"><div class="table-empty-icon">📦</div>No done outputs '+((isAdmin&&editorFilter)||df||dt?'match this filter.':'submitted yet.')+'</div>';
    return;
  }
  var typeIcons={video:'🎬',image:'🖼️',blueprint:'📄',other:'📎'};
  bodyEl.innerHTML=outputs.map(function(o,i){
    var date=new Date(o.created_at).toLocaleDateString('en-PH',{month:'short',day:'numeric',year:'numeric'});
    var client=ctEsc(o.projects?.client_name||'—');
    var fbPage=o.projects?.fb_page||'';
    var editor=ctEsc(o.profiles?.name||o.profiles?.email||'Unknown').replace(/'/g,'&#39;');
    var icon=typeIcons[o.type]||'📎';
    var shortUrl=o.url.length>40?o.url.substring(0,40)+'...':o.url;
    var rowNum=outputs.length-i;
    return '<div class="table-row" style="grid-template-columns:0.4fr 1.4fr 1.3fr 1.7fr 0.9fr 1.1fr 32px">'
      +'<div style="color:var(--text3);font-size:11px">'+rowNum+'</div>'
      +'<div><div class="row-name">'+client+'</div><div class="row-sub">'+icon+' '+o.type+'</div></div>'
      +'<div>'+(fbPage?'<a href="'+ctHref(fbPage)+'" target="_blank" style="font-size:11px;color:var(--yellow);word-break:break-all">'+ctEsc(fbPage)+'</a>':'<span style="color:var(--text3);font-size:11px">—</span>')+'</div>'
      +'<div><a href="'+ctHref(o.url)+'" target="_blank" style="font-size:11px;color:var(--yellow);word-break:break-all">'+ctEsc(shortUrl)+'</a></div>'
      +'<div class="row-date">'+date+'</div>'
      +'<div onclick="openUserStatsModal(\''+(o.user_id||'')+'\')" style="cursor:pointer;font-size:11px;color:var(--text2);text-decoration:underline;text-decoration-color:transparent" onmouseover="this.style.textDecorationColor=\'var(--yellow)\';this.style.color=\'var(--yellow)\'" onmouseout="this.style.textDecorationColor=\'transparent\';this.style.color=\'var(--text2)\'" title="View '+editor+'\'s full stats">'+editor+'</div>'
      +((currentUserRole==='admin'||o.user_id===currentUser.id)?'<div class="proj-row-del" title="Delete" onclick="deleteOutputRow(\''+o.id+'\')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg></div>':'<div></div>')
      +'</div>';
  }).join('');
}

// EDITOR PORTAL
async function loadEditorPortal(){
  // Load submit output form
  loadEditorOutputProjectSelect();
  loadEditorRecentOutputs();
  // Show assigned projects for editors, all Ready for Editor for admin
  var query;
  if(currentUserRole==='editor'){
    query=sb.from('projects').select('*').eq('assigned_to',currentUser.id).neq('status','Approved / Done').order('created_at',{ascending:false});
  } else {
    query=sb.from('projects').select('*').eq('status','Ready for Editor').order('created_at',{ascending:false});
  }
  const{data}=await query;
  const projects=data||[];
  const tb=document.getElementById('tasks-badge');
  tb.textContent=projects.length;tb.style.display=projects.length>0?'':'none';
  document.getElementById('editor-projects-body').innerHTML=projects.length?projects.map(p=>`
    <div class="editor-card">
      <div class="editor-card-top">
        <div>
          <div class="editor-card-name">${ctEsc(p.client_name)}</div>
          <div class="editor-card-meta">${ctEsc(p.business_type||'')} · ${ctEsc(p.goal||'')} · ${ctEsc(p.video_size||'')} · ${ctEsc(p.language||'')} · ${statusBadge(p.status)}</div>
        </div>
        <div style="display:flex;gap:6px;align-items:center">
          ${getDeadlineStatus(p.deadline)}
        </div>
      </div>
      ${p.emphasize?`<div style="font-size:12px;color:var(--text2);margin-bottom:12px">${ctEsc(p.emphasize)}</div>`:''}
      <div class="editor-card-actions">
        <button class="ghost-btn" onclick="openModal('${p.id}')">📄 View blueprint</button>
        <button class="ghost-btn" onclick="openClientTracking('${p.id}')">📍 Client tracking</button>
        ${p.status==='Ready for Editor'?`<button class="yellow-btn" onclick="markInProduction('${p.id}')">🎬 Start production</button>`:''}
        ${p.status==='In Production'?`<button class="yellow-btn" style="background:var(--green-dim);color:var(--green);border:0.5px solid rgba(var(--r-22c55e),0.3)" onclick="quickApprove('${p.id}',event)">✅ Mark done</button>`:''}
      </div>
    </div>`).join(''):'<div class="table-empty"><div class="table-empty-icon">✅</div><div>No assigned projects yet</div><div style="font-size:11px;margin-top:4px;color:var(--text3)">Admin will assign projects to you</div></div>';
  loadEditorFreebiesTasks();
}

async function loadEditorFreebiesTasks(){
  var box=document.getElementById('editor-freebies-body');
  if(!box) return;
  var query;
  if(currentUserRole==='editor'||currentUserRole==='brand_intern'){
    query=sb.from('creatives_upload').select('*').eq('owner_id',currentUser.id).eq('is_freebies',true).order('created_at',{ascending:false});
  } else {
    query=sb.from('creatives_upload').select('*').eq('is_freebies',true).order('created_at',{ascending:false});
  }
  var{data,error}=await query;
  var items=data||[];
  // Kunin ang fb_page separately (para iwas 400 error sa join)
  try{
    var pids=items.map(function(c){return c.project_id;}).filter(Boolean);
    if(pids.length){
      var pr=await sb.from('projects').select('id,fb_page').in('id',pids);
      var pmap={};(pr.data||[]).forEach(function(p){pmap[p.id]=p.fb_page;});
      items.forEach(function(c){ c.projects={fb_page:pmap[c.project_id]||''}; });
    }
  }catch(e){}
  // DEBUG — makikita sa browser console (F12) kung bakit walang lumalabas
  try{
    console.log('[FREEBIES TASKS] role=',currentUserRole,'currentUser.id=',currentUser&&currentUser.id,'items=',items.length,'error=',error&&(error.message||error.details||JSON.stringify(error)));
    if(items.length) console.log('[FREEBIES TASKS] sample owner_id=',items[0].owner_id,'is_freebies=',items[0].is_freebies,'status=',items[0].status);
  }catch(e){}
  if(!items.length){
    box.innerHTML='<div class="table-empty"><div class="table-empty-icon">'+ICO_MEGAPHONE+'</div><div>No freebies tasks yet</div><div style="font-size:11px;margin-top:4px;color:var(--text3)">Assigned freebies from new projects will show up here</div></div>';
    return;
  }
  box.innerHTML=items.map(function(c,i){
    var isDone=c.status==='Done'||c.status==='Published';
    var fbPage=c.projects?.fb_page||'';
    var rowNum=items.length-i;
    var clientLabel=c.client_name||c.project_name||'—';
    var dateStr=isDone?fmtDate(c.created_at):'—';
    var linkCell=isDone
      ? '<a href="'+ctHref(c.file_link||'#')+'" target="_blank" style="font-size:11px;color:var(--yellow);word-break:break-all">'+(c.file_link?'Open':'—')+'</a>'
      : '<div style="display:flex;gap:6px;align-items:center">'
        + '<input class="form-input" id="fbtask-link-'+c.id+'" placeholder="Paste file link..." value="'+(c.file_link?escapeHtml(c.file_link):'')+'" style="font-size:11px;padding:6px 8px"/>'
        + '</div>';
    var statusCell=isDone
      ? '<span style="background:rgba(var(--r-4ade80),0.14);color:var(--h-4ade80);font-size:10px;font-weight:650;padding:4px 10px;border-radius:20px;white-space:nowrap">✓ Done</span>'
      : '<button class="yellow-btn" style="font-size:11px;padding:5px 10px;white-space:nowrap" onclick="freebiesQuickSubmit(\''+c.id+'\')">Submit</button>'
        + '<span style="display:block;margin-top:4px;background:rgba(var(--r-facc15),0.14);color:var(--h-facc15);font-size:9px;font-weight:650;padding:2px 8px;border-radius:20px;text-align:center">Pending</span>';
    return '<div class="table-row" style="grid-template-columns:0.4fr 1.6fr 1.6fr 2fr 1fr 1.2fr;align-items:center">'
      +'<div style="color:var(--text3);font-size:11px">'+rowNum+'</div>'
      +'<div><div class="row-name">'+escapeHtml(clientLabel)+'</div><div class="row-sub">'+(c.freebies_count||0)+' freebies'+(c.details?' · '+escapeHtml(c.details):'')+(c.rush?'<span class="fin-ctag rush">Rush</span>':'')+'</div></div>'
      +'<div>'+(fbPage?'<a href="'+ctHref(fbPage)+'" target="_blank" style="font-size:11px;color:var(--yellow);word-break:break-all">'+ctEsc(fbPage)+'</a>':'<span style="color:var(--text3);font-size:11px">—</span>')+'</div>'
      +'<div>'+linkCell+'</div>'
      +'<div class="row-date">'+dateStr+'</div>'
      +'<div>'+statusCell+'</div>'
      +'</div>';
  }).join('');
}

async function freebiesQuickSubmit(id,inputId){
  var input=document.getElementById(inputId||'fbtask-link-'+id);
  var link=input?input.value.trim():'';
  if(!link){ showNotif('Paste the file link first','error'); if(input) input.focus(); return; }
  if(!/^https?:\/\//i.test(link)){ showNotif('Ang link ay dapat nagsisimula sa https://','error'); input.focus(); return; }
  try{
    var was=(await sb.from('creatives_upload').select('*').eq('id',id).maybeSingle()).data;
    var up=await sb.from('creatives_upload').update({file_link:link,status:'Done'}).eq('id',id).select().maybeSingle();
    if(up.error||!up.data) throw new Error(up.error?up.error.message:'no access');
    var task=up.data, noLink=false;
    try{
      if(task.sale_id){
        var tr=await sb.from('video_tracking').select('project_id').eq('sale_id',task.sale_id).maybeSingle(); if(tr.error) throw new Error(tr.error.message);
        tr=tr.data; noLink=!tr;
        var pid=tr&&tr.project_id, types=String(task.details||'').split(' · ').pop().split(' + '); // the order's video may already be in All projects
        if(!task.project_id&&!tr&&types.indexOf('Image')>=0&&types.indexOf('Video')<0){ // an image order has no video that would bring it there
          var np=await sb.from('projects').insert({client_name:task.client_name,status:types.indexOf('Website')<0?'Approved / Done':'In Production',assigned_to:task.owner_id||currentUser.id}).select().maybeSingle();
          if(np.error||!np.data) throw new Error(np.error?np.error.message:'no access');
          pid=np.data.id;
        }
        if(!task.project_id&&pid){ task.project_id=pid; await sb.from('creatives_upload').update({project_id:pid}).eq('id',id); }
      }
      await fbToOutputs(task,was&&was.file_link);
    }catch(e){ console.error('freebies output',e); }
    // Notify admin
    try{
      var editorLabel=(await sb.from('profiles').select('name,email').eq('id',currentUser.id).maybeSingle()).data;
      await sb.from('notifications').insert({
        user_id:null,
        message:(editorLabel?.name||editorLabel?.email||'An editor')+' finished a freebies task: "'+(task?.client_name||task?.project_name||'Freebies')+'"',
        type:'output',
        project_id:task?.project_id||null,
        is_read:false
      });
    }catch(e){}
    showNotif(noLink?'Done na! ✓ I-send ang link sa client, wala siyang tracking page.':'Done na! ✓ Makikita na ito ng client.','success');
    loadEditorFreebiesTasks();
    if(document.getElementById('page-for-upload')?.classList.contains('active')) loadForUpload();
  }catch(err){ showNotif('Error: '+(err?.message||err),'error'); }
}

// Finished freebies count as one image output of the image creator, once per project.
async function fbToOutputs(task,oldLink){
  if(!task.project_id||!task.file_link) return;
  var res=await sb.from('project_outputs').select('id,url,type').eq('project_id',task.project_id); if(res.error) throw new Error(res.error.message);
  var had=(res.data||[]).find(function(o){ return o.type==='image'&&(o.url===task.file_link||(oldLink&&o.url===oldLink)); });
  if(had){ if(had.url!==task.file_link) await sb.from('project_outputs').update({url:task.file_link}).eq('id',had.id); return; }
  await sb.from('project_outputs').insert({
    project_id:task.project_id, user_id:task.owner_id||currentUser.id, url:task.file_link, type:'image',
    label:'🎁 Freebies — '+(task.client_name||task.project_name||'')
  });
  await sb.from('projects').update({updated_at:new Date().toISOString()}).eq('id',task.project_id);
}

async function markInProduction(id){
  await sb.from('projects').update({status:'In Production',updated_at:new Date().toISOString()}).eq('id',id);
  showNotif('Marked as In Production! 🎬','success');
  loadEditorPortal();
  if(currentUserRole==='admin')loadDashboard();
}

// USERS
async function loadUsers(){
  const{data}=await sb.from('profiles').select('*').order('created_at',{ascending:false});
  document.getElementById('users-body').innerHTML=(data||[]).length?(data).map(u=>`
    <div class="table-row user-table-cols" style="cursor:pointer" onclick="openUserStatsModal('${u.id}')" title="View output stats">
      <div><div class="row-name">${ctEsc(u.name||'—')}</div><div class="row-sub">${ctEsc(u.email||'')}</div></div>
      <div><span class="user-role-badge ${u.role==='admin'?'role-admin':'role-editor'}">${u.role}</span></div>
      <div class="row-date">${fmtDate(u.created_at)}</div>
      <div><button class="ghost-btn" style="font-size:11px;padding:4px 10px;color:var(--red);border-color:rgba(var(--r-ef4444),0.2)" onclick="event.stopPropagation();deleteUser('${u.id}')">Remove</button></div>
    </div>`).join(''):'<div class="table-empty">No team members yet.</div>';
}

async function addUser(){
  const name=document.getElementById('new-user-name').value.trim();
  const email=document.getElementById('new-user-email').value.trim();
  const pass=document.getElementById('new-user-pass').value;
  const role=document.getElementById('new-user-role').value;
  if(!name||!email||!pass){showNotif('Fill in all fields.','error');return;}
  if(pass.length<6){showNotif('Password must be at least 6 characters.','error');return;}
  const btn=document.getElementById('add-user-btn');
  btn.disabled=true;btn.innerHTML='<span class="spinner"></span> Adding...';
  const{data,error}=await sb.rpc('create_user_with_profile',{user_email:email,user_password:pass,user_name:name,user_role:role});
  if(error||!data?.success){showNotif('Error: '+(error?.message||data?.error||'Unknown'),'error');btn.disabled=false;btn.textContent='Add team member';return;}
  showNotif('Team member added! ✓','success');
  ['new-user-name','new-user-email','new-user-pass'].forEach(id=>document.getElementById(id).value='');
  btn.disabled=false;btn.textContent='Add team member';loadUsers();
}

async function deleteUser(id){
  if(!confirm('Remove this team member?'))return;
  await sb.from('profiles').delete().eq('id',id);
  showNotif('Removed.','success');loadUsers();
}

// TAB SWITCH
function switchTab(tab){
  document.getElementById('input-manual').style.display=tab==='manual'?'block':'none';
  document.getElementById('input-paste').style.display=tab==='paste'?'block':'none';
  document.getElementById('tab-manual').classList.toggle('active',tab==='manual');
  document.getElementById('tab-paste').classList.toggle('active',tab==='paste');
  if(typeof fbValidateSubmit==='function') setTimeout(fbValidateSubmit,0);
  // Panel palaging nakikita (para lagi visible ang History). Sa Manual tab,
  // itago lang ang New Orders section — History nananatili.
  var op=document.getElementById('np-orders');
  if(op) op.style.display = 'flex';
  var noHead=document.querySelector('#np-orders .npo-head');
  var noList=document.getElementById('npo-list');
  var showOrders=(tab==='paste');
  if(noHead) noHead.style.display=showOrders?'':'none';
  if(noList) noList.style.display=showOrders?'':'none';
  var lay=document.querySelector('.np-layout');
  if(lay) lay.style.gridTemplateColumns = 'minmax(0,1fr) 420px';
}

// BLUEPRINT GENERATOR
async function generateBlueprint(){
  // Detect active tab
  const isPaste=document.getElementById('tab-paste').classList.contains('active');
  const btn=document.getElementById('generate-btn');
  const status=document.getElementById('gen-status');
  const allNotes=[...adminNotes.map(n=>'[Admin] '+n),...clientNotes.map(n=>'[Client] '+n)].join(' | ');
  const script=document.getElementById('f-script').value.trim();
  let userPrompt='';

  if(isPaste){
    const brief=document.getElementById('f-brief').value.trim();
    if(!brief){showNotif('Please paste the client brief first.','error');return;}
    userPrompt=`CLIENT BRIEF (extract ALL details from this and generate blueprint):
${brief}

ADDITIONAL SPECS:
- Video Size: ${document.getElementById('f-size').value}
- Duration: ${document.getElementById('f-duration').value}
- Language: ${document.getElementById('f-lang').value}
- Tone: ${selectedToneVal||'choose best fit based on brand'}
${script?'- Script/Notes: '+script:''}
${allNotes?'- Internal Notes: '+allNotes:''}`;
  } else {
    const client=document.getElementById('f-client').value.trim();
    const biztype=document.getElementById('f-biztype').value;
    const product=document.getElementById('f-product').value.trim();
    const pain=document.getElementById('f-pain').value.trim();
    const usp=document.getElementById('f-usp').value.trim();
    if(!client||!biztype||!product||!pain||!usp){showNotif('Fill in required fields: Client, Type, Product, Pain Point, USP.','error');return;}
    userPrompt=`Generate full video ad blueprint:
- Client: ${client}
- FB Page: ${document.getElementById('f-fb').value||'N/A'}
- Website: ${document.getElementById('f-website').value||'N/A'}
- Business Type: ${biztype}
- Product/Service: ${product}
- Brand Colors: ${document.getElementById('f-color1').value||'N/A'} / ${document.getElementById('f-color2').value||'N/A'}
- Target Audience: ${document.getElementById('f-audience').value||'N/A'}
- Pain Point: ${pain}
- USP: ${usp}
- Intro Idea: ${document.getElementById('f-intro').value||'N/A'}
- Emphasize: ${document.getElementById('f-emphasize').value||'N/A'}
- Goal: ${document.getElementById('f-goal').value||'N/A'}
- Voice/Avatar: ${document.getElementById('f-voice').value||'N/A'}
- Model: ${document.getElementById('f-avatar').value||'N/A'}
- Video Size: ${document.getElementById('f-size').value}
- Duration: ${document.getElementById('f-duration').value}
- Language: ${document.getElementById('f-lang').value}
- Tone: ${selectedToneVal||'N/A'}
${script?'- Script/Notes: '+script:''}
${allNotes?'- Internal Notes: '+allNotes:''}`;
  }

  btn.disabled=true;btn.innerHTML='<span class="spinner"></span> Generating...';
  status.textContent='⚡ AI is building your blueprint (10-20 seconds)...';
  document.getElementById('blueprint-output').style.display='none';

  const systemPrompt=`ROLE: Elite AI Creative Director for high-performance Filipino Video Ads Agency. Generate hyper-optimized, high-converting scene-by-scene advertising blueprint. Output requires ZERO manual rewrites.
RULES: 8-12 scenes, 3-5 second visual reset, append "9:16 vertical aspect ratio, mobile-optimized composition, portrait orientation" to EVERY image prompt, establish Visual Anchor in Scene 1 inject to ALL scenes, photorealistic studio commercial photography no text/logos, cinematic video commands, Taglish ElevenLabs script with tone cues.
OUTPUT FORMAT: ### 📊 AUTOMATED PROJECT OVERVIEW\n### 🎙️ ELEVENLABS AUDIO SCRIPT\n### 🎬 SCENE-BY-SCENE PRODUCTION BLUEPRINT`;

  try{
    const res=await apiFetch('/api/generate',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({model:'claude-sonnet-4-6',max_tokens:4000,system:systemPrompt,messages:[{role:'user',content:userPrompt}]})
    });
    const d=await res.json();
    const text=d.content?.map(i=>i.text||'').join('')||'Error generating blueprint.';
    document.getElementById('blueprint-text').textContent=text;
    document.getElementById('blueprint-output').style.display='block';
    status.textContent='✓ Blueprint ready ('+text.split('\n').length+' lines) — review and save!';
  }catch(e){showNotif('Error: '+e.message,'error');status.textContent='';}
  finally{btn.disabled=false;btn.innerHTML='⚡ Generate blueprint';}
}

// SAVE PROJECT
async function saveProject(){
  const blueprint=document.getElementById('blueprint-text').textContent;
  if(!blueprint)return;
  const btn=document.getElementById('save-btn');
  btn.disabled=true;btn.innerHTML='<span class="spinner"></span> Saving...';
  const isPaste=document.getElementById('tab-paste').classList.contains('active');
  let clientName='New Project',product='',emphasize='';
  if(isPaste){
    const brief=document.getElementById('f-brief').value.trim();
    // Extract helper
    function extractF(text,keys){
      var ls=text.split('\n');
      for(var i=0;i<ls.length;i++){
        var l=ls[i];
        for(var k=0;k<keys.length;k++){
          if(l.toLowerCase().indexOf(keys[k].toLowerCase())>=0){
            var ci=l.indexOf(':');
            if(ci>0){var v=l.substring(ci+1).trim().replace(/[*_\[\]]/g,'').trim();if(v)return v;}
          }
        }
      }
      return '';
    }
    clientName=extractF(brief,['client name','business name','brand name','company name','client:'])||'Client '+new Date().toLocaleDateString('en-PH',{month:'short',day:'numeric'});
    var pFB=extractF(brief,['fb page','facebook page','fb link','facebook link','facebook.com','fb.com']);
    // Also check for raw URLs in brief
    var urlMatch=brief.match(/https?:\/\/(?:www\.)?facebook\.com\/[^\s]+/i);
    if(!pFB&&urlMatch)pFB=urlMatch[0];
    var pWebsite=extractF(brief,['website','web link','site url','www.']);
    var pBizType=extractF(brief,['business type','type of business','industry','niche']);
    var pAudience=extractF(brief,['target audience','audience','target market']);
    var pPain=extractF(brief,['pain point','problem','challenge']);
    var pUSP=extractF(brief,['usp','unique selling','advantage']);
    var pGoal=extractF(brief,['goal','objective','main goal','purpose']);
    var pColor=extractF(brief,['brand color','primary color','color']);
    var pModel=extractF(brief,['model','avatar','voice actor','character','brand avatar']);
    var pTone=extractF(brief,['tone of voice','tone:','voice tone']);
    product=extractF(brief,['product','service','offering','what we sell'])||brief.substring(0,300);
    emphasize=document.getElementById('f-script')?.value||extractF(brief,['emphasize','script','highlight','focus','what things']);
  } else {
    clientName=document.getElementById('f-client').value.trim()||'Client '+new Date().toLocaleDateString('en-PH',{month:'short',day:'numeric'});
    product=document.getElementById('f-product').value.trim();
    emphasize=document.getElementById('f-emphasize').value||'';
  }
  const{data,error}=await sb.from('projects').insert({
    client_name:clientName,
    business_type:isPaste?'':document.getElementById('f-biztype').value,
    product,
    fb_page:isPaste?(pFB||null):document.getElementById('f-fb')?.value?.trim()||null,
    website:isPaste?(pWebsite||null):document.getElementById('f-website')?.value?.trim()||null,
    color_primary:isPaste?(pColor||null):document.getElementById('f-color1').value||null,
    color_secondary:isPaste?null:document.getElementById('f-color2').value||null,
    audience:isPaste?(pAudience||''):document.getElementById('f-audience').value||'',
    pain_point:isPaste?(pPain||''):document.getElementById('f-pain').value.trim()||'',
    usp:isPaste?(pUSP||''):document.getElementById('f-usp').value.trim()||'',
    goal:isPaste?(pGoal||''):document.getElementById('f-goal').value||'',
    business_type:isPaste?(pBizType||''):document.getElementById('f-biztype').value||'',
    voice_actor:isPaste?(pModel||null):document.getElementById('f-voice').value||null,
    avatar_desc:isPaste?(pModel||null):document.getElementById('f-avatar').value||null,
    video_size:document.getElementById('f-size').value,
    duration:document.getElementById('f-duration')?.value||'',
    language:document.getElementById('f-lang').value,
    emphasize,tone:isPaste?(pTone||selectedToneVal):selectedToneVal,
    status:'New Input',blueprint:blueprint||null,
    assigned_to:document.getElementById('f-assign-to')?.value||null,
    created_by:currentUser?.id,
    gdrive_link:document.getElementById('f-gdrive')?.value?.trim()||null,
    moodboard_link:document.getElementById('f-moodboard')?.value?.trim()||null,
    sample_video_link:document.getElementById('f-sample-video')?.value?.trim()||null,
    client_extra:document.getElementById('f-client-extra')?.value?.trim()||null
  }).select();
  btn.disabled=false;btn.innerHTML=FB_SEND_LABEL;
  if(error){showNotif('Save error: '+error.message,'error');return;}
  showNotif('Project saved! Ready for editor','success');
  if (typeof fbCreateForUploadRow === 'function') { await fbCreateForUploadRow(data && data[0] && data[0].id, clientName); fbResetForm(); }
  var videoEditorId=document.getElementById('f-assign-to')?.value||'';
  if(videoEditorId){ await notifyEditorAssigned(videoEditorId, clientName); }
  document.getElementById('blueprint-output').style.display='none';
  document.getElementById('gen-status').textContent='';
  document.getElementById('f-brief').value='';
  document.getElementById('f-script').value='';
  adminNotes=[];clientNotes=[];
  renderNotes('admin');renderNotes('client');
  selectedToneVal='';
  document.querySelectorAll('.tone-opt').forEach(t=>t.classList.remove('selected'));
  showPage('dashboard');
}

// MODAL
function copyClientDetails(){
  var text=window.currentModalPlainText||'';
  if(!text){ showNotif('Wala pang details na makokopya','error'); return; }
  navigator.clipboard.writeText(text).then(function(){
    showNotif('Nakopya ang client details!','success');
  }).catch(function(){
    showNotif('Hindi na-copy — subukan mo mano-mano','error');
  });
}

async function openModal(id){
  var p=allProjects.find(x=>x.id===id);
  if(!p){
    var r=await sb.from('projects').select('*').eq('id',id).maybeSingle();
    p=r.data;
    if(p) allProjects.push(p);
  }
  if(!p)return;
  currentProjectId=id;
  document.getElementById('modal-client-name').textContent=p.client_name;
  document.getElementById('modal-date').textContent=fmtDate(p.created_at)+' · '+p.business_type;
  document.getElementById('modal-status-select').value=p.status;
  document.getElementById('modal-blueprint').textContent=p.blueprint||'No blueprint yet.';
  // Get assigned editor name
  var assignedName='Unassigned';
  if(p.assigned_to){
    const{data:edData}=await sb.from('profiles').select('name,email').eq('id',p.assigned_to).maybeSingle();
    if(edData)assignedName=edData.name||edData.email;
  }
  // Build material links
  var gdriveHtml=p.gdrive_link?'<a href="'+ctHref(p.gdrive_link)+'" target="_blank" style="color:var(--yellow)">'+ctEsc(p.gdrive_link)+'</a>':'—';
  var moodHtml=p.moodboard_link?'<a href="'+ctHref(p.moodboard_link)+'" target="_blank" style="color:var(--yellow)">'+ctEsc(p.moodboard_link)+'</a>':'—';
  var sampleHtml=p.sample_video_link?'<a href="'+ctHref(p.sample_video_link)+'" target="_blank" style="color:var(--yellow)">'+ctEsc(p.sample_video_link)+'</a>':'—';
  var colorsHtml=(p.color_primary||p.color_secondary)
    ? [p.color_primary,p.color_secondary].filter(Boolean).join(' / ')
    : '—';
  var detailLines=[ // label, value, raw link (only when the value is ready-made HTML)
    ['Client',p.client_name],['Business type',p.business_type],
    ['FB Page',p.fb_page?('<a href="'+ctHref(p.fb_page)+'" target="_blank" style="color:var(--yellow)">'+ctEsc(p.fb_page)+'</a>'):'—',p.fb_page],
    ['Website',p.website?('<a href="'+ctHref(p.website)+'" target="_blank" style="color:var(--yellow)">'+ctEsc(p.website)+'</a>'):'—',p.website],
    ['Goal',p.goal],['Language',p.language],
    ['Video size',p.video_size],['Duration',p.duration],
    ['Tone',p.tone],['Brand colors',colorsHtml],
    ['Audience',p.audience],['Assigned to',assignedName],
    ['Pain point',p.pain_point],['USP',p.usp],
    ['Product / Service',p.product],
    ['Script / Emphasis',p.emphasize],
    ['GDrive Materials',gdriveHtml,p.gdrive_link],
    ['Moodboard',moodHtml,p.moodboard_link],
    ['Sample Video',sampleHtml,p.sample_video_link]
  ];
  if(p.client_extra) detailLines.push(['Extra Notes',p.client_extra]);
  document.getElementById('modal-detail-grid').innerHTML=detailLines.map(function(pair){
    return '<span class="db-line"><span class="db-label">'+pair[0]+':</span> '+(pair.length>2?pair[1]:ctEsc(pair[1]||'—'))+'</span>';
  }).join('');
  // I-save ang plain-text version (walang HTML tags) para sa Copy button
  window.currentModalPlainText=detailLines.map(function(pair){
    var v=String((pair.length>2?pair[2]:pair[1])||'—');
    return pair[0]+': '+v;
  }).join('\n');
  // Load team members for assignment
  const{data:members}=await sb.from('profiles').select('id,name,email,role').order('name');
  const assignSelect=document.getElementById('modal-assign-select');
  const editors=(members||[]).filter(m=>m.role==='editor');
  assignSelect.innerHTML='<option value="">Unassigned</option>'+editors.map(m=>`<option value="${m.id}" ${p.assigned_to===m.id?'selected':''}>${ctEsc(m.name||m.email)}</option>`).join('');
  // Show priority in modal
  const prioSelect=document.getElementById('modal-priority-select');
  if(prioSelect)prioSelect.value=p.priority||'normal';
  // Show deadline in modal
  const deadlineRow=document.getElementById('modal-deadline-row');
  if(deadlineRow){
    var dval=p.deadline||"";
    var did=p.id;
    deadlineRow.innerHTML='<span style="font-size:11px;color:var(--text2);font-weight:500">Deadline:</span>'
      +'<input type="date" class="status-select" id="modal-deadline-input" value="'+dval+'" onchange="setDeadline(\''+did+'\',this.value)" style="cursor:pointer"/>'  
      +getDeadlineStatus(p.deadline);
  }
  document.getElementById('project-modal').classList.add('open');
  loadComments(id);
  loadOutputs(id);
  loadRevisions(id);
  if(p.blueprint)renderBlueprintScenes(p.blueprint,'modal-scenes');
  // Show client approval section if there are outputs and user is client or admin
  var approvalSection=document.getElementById('client-approval-section');
  if(approvalSection){
    var showApproval=(currentUserRole==='client'||currentUserRole==='admin')&&p.status==='In Production';
    approvalSection.style.display=showApproval?'block':'none';
  }
}

function closeModal(){document.getElementById('project-modal').classList.remove('open');currentProjectId=null;}

async function updateProjectStatus(){
  if(!currentProjectId)return;
  const status=document.getElementById('modal-status-select').value;
  const oldProject=allProjects.find(p=>p.id===currentProjectId);
  const oldStatus=oldProject?.status;
  await sb.from('projects').update({status,updated_at:new Date().toISOString()}).eq('id',currentProjectId);
  if(oldStatus&&oldStatus!==status)logStatusChange(currentProjectId,oldStatus,status);
  allProjects=allProjects.map(p=>p.id===currentProjectId?{...p,status}:p);
  showNotif('Status: '+status,'success');loadDashboard();
}

async function deleteProject(){
  if(!currentProjectId||!confirm('Delete this project permanently?'))return;
  await sb.from('projects').delete().eq('id',currentProjectId);
  showNotif('Project deleted.','success');closeModal();loadDashboard();
}

function copyBlueprint(){navigator.clipboard.writeText(document.getElementById('blueprint-text').textContent);showNotif('Copied! ✓','success');}
function copyModalBlueprint(){navigator.clipboard.writeText(document.getElementById('modal-blueprint').textContent);showNotif('Copied! ✓','success');}

// NOTIFICATIONS
let notifCount=0;

async function loadNotifications(){
  const{data}=await sb.from('projects')
    .select('*')
    .eq('status','Ready for Editor')
    .order('created_at',{ascending:false});
  const items=data||[];
  notifCount=items.length;
  const bell=document.getElementById('notif-bell-count');
  if(bell){bell.textContent=notifCount;bell.style.display=notifCount>0?'flex':'none';}
}

async function toggleNotifPanel(){
  const panel=document.getElementById('notif-panel');
  if(!panel)return;
  const isOpen=panel.style.display==='block';
  panel.style.display=isOpen?'none':'block';
  if(!isOpen){
    const{data}=await sb.from('projects').select('*').in('status',['Ready for Editor','In Production']).order('updated_at',{ascending:false}).limit(10);
    panel.innerHTML=(data||[]).length?(data).map(p=>`
      <div onclick="openModal('${p.id}');toggleNotifPanel()" style="padding:10px 14px;border-bottom:0.5px solid var(--border);cursor:pointer;transition:background 0.1s" onmouseover="this.style.background='var(--bg3)'" onmouseout="this.style.background=''">
        <div style="font-size:12px;color:var(--text);font-weight:600;margin-bottom:2px">${ctEsc(p.client_name)}</div>
        <div style="display:flex;align-items:center;gap:6px"><span style="font-size:9px;color:var(--text3)">${fmtDate(p.updated_at||p.created_at)}</span>${statusBadge(p.status)}</div>
      </div>`).join(''):'<div style="padding:1.5rem;text-align:center;font-size:12px;color:var(--text3)">No active projects</div>';
  }
}

// COMMENTS
let currentComments=[];

async function loadComments(projectId){
  const{data}=await withNames(sb.from('project_comments').select('*').eq('project_id',projectId).order('created_at',{ascending:true}).limit(20));
  currentComments=data||[];
  renderComments();
}

function renderComments(){
  const box=document.getElementById('modal-comments');
  if(!box)return;
  box.innerHTML=currentComments.length?currentComments.map(c=>`
    <div style="display:flex;gap:8px;margin-bottom:8px;align-items:flex-start">
      <div style="width:22px;height:22px;border-radius:50%;background:var(--yellow-dim);border:0.5px solid var(--yellow);display:flex;align-items:center;justify-content:center;font-size:9px;font-weight:700;color:var(--yellow);flex-shrink:0">${((c.profiles?.name||c.profiles?.email||'?')[0]).toUpperCase()}</div>
      <div style="flex:1;background:var(--bg3);border:0.5px solid var(--border2);border-radius:var(--radius);padding:7px 10px">
        <div style="font-size:9px;color:var(--text3);margin-bottom:3px">${ctEsc(c.profiles?.name||c.profiles?.email||'Unknown')} · ${fmtDate(c.created_at)}</div>
        <div style="font-size:12px;color:var(--text2)">${ctEsc(c.comment)}</div>
      </div>
    </div>`).join(''):'<div style="font-size:11px;color:var(--text3);padding:8px 0">No comments yet.</div>';
}

async function addComment(){
  if(!currentProjectId)return;
  const input=document.getElementById('modal-comment-input');
  const text=input.value.trim();if(!text)return;
  await sb.from('project_comments').insert({project_id:currentProjectId,user_id:currentUser.id,comment:text});
  input.value='';
  loadComments(currentProjectId);
}

// DEADLINE
async function setDeadline(id,date){
  await sb.from('projects').update({deadline:date,updated_at:new Date().toISOString()}).eq('id',id);
  allProjects=allProjects.map(p=>p.id===id?{...p,deadline:date}:p);
  showNotif('Deadline set! ✓','success');
}

function getDeadlineStatus(deadline){
  if(!deadline)return'';
  var d=new Date(deadline);var now=new Date();now.setHours(0,0,0,0);d.setHours(0,0,0,0);
  var diff=Math.ceil((d-now)/(1000*60*60*24));
  if(diff<0)return'<span style="color:var(--red);font-size:10px;font-weight:700;background:var(--red-dim);padding:1px 6px;border-radius:4px">⚠ OVERDUE '+Math.abs(diff)+'d</span>';
  if(diff===0)return'<span style="color:var(--red);font-size:10px;font-weight:700;background:var(--red-dim);padding:1px 6px;border-radius:4px">🔴 DUE TODAY</span>';
  if(diff<=3)return'<span style="color:var(--red);font-size:10px;font-weight:600;background:var(--red-dim);padding:1px 6px;border-radius:4px">🔴 '+diff+'d left</span>';
  if(diff<=6)return'<span style="color:var(--amber);font-size:10px;font-weight:600;background:var(--amber-dim);padding:1px 6px;border-radius:4px">🟡 '+diff+'d left</span>';
  return'<span style="color:var(--text3);font-size:10px">'+diff+'d left</span>';
}

// DUPLICATE PROJECT
async function duplicateProject(id){
  const p=allProjects.find(x=>x.id===id);if(!p)return;
  const newName=p.client_name+' (Copy)';
  const{error}=await sb.from('projects').insert({
    client_name:newName,business_type:p.business_type,product:p.product,
    color_primary:p.color_primary,color_secondary:p.color_secondary,
    audience:p.audience,pain_point:p.pain_point,usp:p.usp,goal:p.goal,
    video_size:p.video_size,duration:p.duration,language:p.language,voice_actor:p.voice_actor,
    avatar_desc:p.avatar_desc,emphasize:p.emphasize,tone:p.tone,
    status:'New Input',blueprint:p.blueprint,assigned_to:null,
    created_by:currentUser?.id
  });
  if(!error){showNotif('Project duplicated! ✓','success');closeModal();loadDashboard();}
  else showNotif('Error: '+error.message,'error');
}

// QUICK APPROVE
async function quickApprove(id,e){
  e.stopPropagation();
  await sb.from('projects').update({status:'Approved / Done',updated_at:new Date().toISOString()}).eq('id',id);
  showNotif('Approved! ✓','success');loadDashboard();
}

// ASSIGN PROJECT
async function assignProject(){
  if(!currentProjectId)return;
  const assignedTo=document.getElementById('modal-assign-select').value;
  await sb.from('projects').update({assigned_to:assignedTo||null,updated_at:new Date().toISOString()}).eq('id',currentProjectId);
  allProjects=allProjects.map(p=>p.id===currentProjectId?{...p,assigned_to:assignedTo}:p);
  if(assignedTo){
    var proj=allProjects.find(function(p){return p.id===currentProjectId;});
    await sb.from('notifications').insert({
      user_id:assignedTo,
      message:'🎯 New project assigned to you: "'+(proj?.client_name||'Project')+'" — check My Tasks!',
      type:'assignment',project_id:currentProjectId,is_read:false
    }).then(function(){},function(){});
    showNotif('Assigned! Editor notified ✓','success');
  } else {
    showNotif('Unassigned.','success');
  }
  loadDashboard();
}

// EXPORT PDF
function exportPDF(){
  const p=allProjects.find(x=>x.id===currentProjectId);
  if(!p)return;
  const blueprint=document.getElementById('modal-blueprint').textContent;
  const win=window.open('','_blank');
  win.document.write(`
    <!DOCTYPE html><html><head>
    <meta charset="UTF-8">
    <title>${ctEsc(p.client_name)} — Blueprint</title>
    <style>
      body{font-family:Arial,sans-serif;font-size:13px;line-height:1.8;padding:40px;max-width:800px;margin:0 auto;color:#111}
      h1{font-size:20px;margin-bottom:4px}
      .meta{font-size:11px;color:#666;margin-bottom:24px}
      pre{white-space:pre-wrap;font-family:inherit;font-size:12px;line-height:1.9;background:#f5f5f5;padding:20px;border-radius:6px}
      @media print{body{padding:20px}}
    </style>
    </head><body>
    <h1>${ctEsc(p.client_name)}</h1>
    <div class="meta">${ctEsc(p.business_type||'')} · ${ctEsc(p.video_size||'')} · ${ctEsc(p.language||'')} · ${fmtDate(p.created_at)}</div>
    <pre>${ctEsc(blueprint)}</pre>
    <script>window.onload=()=>window.print();</script>
    </body></html>
  `);
  win.document.close();
}

// ANALYTICS
async function loadClientAnalytics(){
  var box=document.getElementById('analytics-clients');
  if(!box) return;
  box.innerHTML='<div style="padding:20px;color:var(--h-8a8a95);font-size:11.5px">Loading...</div>';

  var[{data:outputs},{data:projects}]=await Promise.all([
    sb.from('project_outputs').select('project_id,type,created_at'),
    sb.from('projects').select('id,client_name')
  ]);
  outputs=outputs||[]; projects=projects||[];

  var clientMap={};
  projects.forEach(function(p){ clientMap[p.id]=p.client_name||'Unnamed client'; });

  var stats={}; // stats[clientName] = {video, image, total, last}
  outputs.forEach(function(o){
    var name=clientMap[o.project_id]||'Unknown client';
    if(!stats[name]) stats[name]={video:0,image:0,total:0,last:null};
    stats[name].total++;
    if(o.type==='video') stats[name].video++;
    if(o.type==='image') stats[name].image++;
    if(!stats[name].last || new Date(o.created_at)>new Date(stats[name].last)) stats[name].last=o.created_at;
  });

  var names=Object.keys(stats).sort(function(a,b){ return stats[b].total-stats[a].total; });
  if(!names.length){
    box.innerHTML='<div class="table-empty"><div class="table-empty-icon">📊</div>No client outputs yet.</div>';
    return;
  }
  box.innerHTML=names.map(function(name){
    var s=stats[name];
    var lastStr=s.last?new Date(s.last).toLocaleDateString('en-PH',{month:'short',day:'numeric',year:'numeric'}):'—';
    return '<div class="table-row" style="grid-template-columns:2fr 0.8fr 0.8fr 0.8fr 1fr">'
      + '<div><div class="row-name">'+escapeHtml(name)+'</div></div>'
      + '<div style="text-align:center;color:var(--purple)">'+s.video+'</div>'
      + '<div style="text-align:center;color:var(--green)">'+s.image+'</div>'
      + '<div style="text-align:center;color:var(--yellow);font-weight:700">'+s.total+'</div>'
      + '<div class="row-date">'+lastStr+'</div>'
      + '</div>';
  }).join('');
}

async function loadAnalytics(){
  var monthFilter=document.getElementById('analytics-month-filter')?.value||'';
  var aFrom=document.getElementById('analytics-date-from')?.value||'';
  var aTo=document.getElementById('analytics-date-to')?.value||'';
  var query=sb.from('projects').select('*').order('created_at',{ascending:false});
  if(monthFilter){
    var start=new Date(monthFilter+'-01');
    var end=new Date(start.getFullYear(),start.getMonth()+1,0,23,59,59);
    query=query.gte('created_at',start.toISOString()).lte('created_at',end.toISOString());
  } else if(aFrom||aTo){
    if(aFrom)query=query.gte('created_at',aFrom+'T00:00:00');
    if(aTo)query=query.lte('created_at',aTo+'T23:59:59');
  }
  const[{data:projects},{data:members}]=await Promise.all([
    query,
    sb.from('profiles').select('*').eq('role','editor')
  ]);
  const all=projects||[];const eds=members||[];
  
  const total=all.length;
  const done=all.filter(p=>p.status==='Approved / Done').length;
  const inProd=all.filter(p=>p.status==='In Production').length;
  const rate=total>0?Math.round((done/total)*100):0;
  
  document.getElementById('analytics-stats').innerHTML=`
    <div class="stat-card c-yellow"><div class="stat-icon" style="background:var(--yellow-dim)"><svg viewBox="0 0 24 24" fill="none" stroke="var(--yellow)" stroke-width="2"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg></div><div class="stat-label">Total projects</div><div class="stat-val">${total}</div></div>
    <div class="stat-card c-green"><div class="stat-icon" style="background:var(--green-dim)"><svg viewBox="0 0 24 24" fill="none" stroke="var(--green)" stroke-width="2"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11"/></svg></div><div class="stat-label">Completed</div><div class="stat-val" style="color:var(--green)">${done}</div></div>
    <div class="stat-card c-amber"><div class="stat-icon" style="background:var(--amber-dim)"><svg viewBox="0 0 24 24" fill="none" stroke="var(--amber)" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg></div><div class="stat-label">In production</div><div class="stat-val" style="color:var(--amber)">${inProd}</div></div>
    <div class="stat-card c-purple"><div class="stat-icon" style="background:var(--purple-dim)"><svg viewBox="0 0 24 24" fill="none" stroke="var(--purple)" stroke-width="2"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg></div><div class="stat-label">Completion rate</div><div class="stat-val" style="color:var(--purple)">${rate}%</div></div>
  `;

  // Status breakdown
  const statuses=['New Input','Generating AI','Ready for Editor','In Production','Approved / Done'];
  const colors={'New Input':'var(--text2)','Generating AI':'var(--purple)','Ready for Editor':'var(--green)','In Production':'var(--amber)','Approved / Done':'var(--h-4caf50)'};
  document.getElementById('analytics-status').innerHTML=statuses.map(s=>{
    const count=all.filter(p=>p.status===s).length;
    const pct=total>0?Math.round((count/total)*100):0;
    return`<div style="padding:10px 16px;border-bottom:0.5px solid var(--border);display:flex;align-items:center;gap:10px">
      <div style="flex:1;font-size:12px;color:var(--text2)">${s}</div>
      <div style="font-size:13px;font-weight:600;color:${colors[s]};min-width:24px;text-align:right">${count}</div>
      <div style="width:80px;height:4px;background:var(--border2);border-radius:4px;overflow:hidden">
        <div style="width:${pct}%;height:100%;background:${colors[s]};border-radius:4px"></div>
      </div>
      <div style="font-size:10px;color:var(--text3);min-width:28px">${pct}%</div>
    </div>`;
  }).join('');

  loadClientAnalytics();

  // Load performance scores
  var perfData=await loadEditorPerformance();
  var perfMap={};
  perfData.forEach(function(d){perfMap[d.editor.id]=d;});

  // Per-editor stats
  const editorStats=eds.map(e=>{
    var perf=perfMap[e.id]||{score:0,onTimeRate:0,avgTurnaround:0};
    const assigned=all.filter(p=>p.assigned_to===e.id);
    const edDone=assigned.filter(p=>p.status==='Approved / Done').length;
    const edProd=assigned.filter(p=>p.status==='In Production').length;
    const edReady=assigned.filter(p=>p.status==='Ready for Editor').length;
    var sc=perf.score;var scColor=scoreColor(sc);
    return`<div style="padding:12px 16px;border-bottom:0.5px solid var(--border);display:flex;align-items:center;gap:12px">
      <div style="width:32px;height:32px;border-radius:50%;background:var(--yellow-dim);border:0.5px solid var(--yellow);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:var(--yellow);flex-shrink:0">${(e.name||e.email||'?')[0].toUpperCase()}</div>
      <div style="flex:1">
        <div style="font-size:12px;color:var(--text);font-weight:600">${ctEsc(e.name||e.email)}</div>
        <div style="font-size:10px;color:var(--text3);margin-top:2px">${assigned.length} assigned · ${edProd} in prod · ${edDone} done · avg ${perf.avgTurnaround||0}d</div>
      </div>
      <div style="display:flex;gap:6px;align-items:center">
        <div style="text-align:center;padding:4px 8px;background:var(--bg4);border-radius:var(--radius);border:0.5px solid var(--border2)">
          <div style="font-size:14px;font-weight:700;color:${scColor}">${sc}</div>
          <div style="font-size:8px;color:var(--text3);text-transform:uppercase">Score</div>
        </div>
        <div style="text-align:center;padding:4px 8px;background:var(--bg4);border-radius:var(--radius);border:0.5px solid var(--border2)">
          <div style="font-size:14px;font-weight:700;color:var(--green)">${perf.onTimeRate||0}%</div>
          <div style="font-size:8px;color:var(--text3);text-transform:uppercase">On time</div>
        </div>
      </div>
    </div>`;
  }).join('')||'<div style="padding:2rem;text-align:center;font-size:12px;color:var(--text3)">No editors yet.</div>';

  document.getElementById('analytics-activity').innerHTML=editorStats;

  // All projects table
  document.getElementById('analytics-projects').innerHTML=all.map(p=>{
    const editor=eds.find(e=>e.id===p.assigned_to);
    return`<div class="table-row" style="grid-template-columns:2fr 1fr 1fr 1fr" onclick="openModal('${p.id}')">
      <div><div class="row-name">${ctEsc(p.client_name)}</div><div class="row-sub">${ctEsc(p.video_size||'')} · ${ctEsc(p.language||'')}</div></div>
      <div>${statusBadge(p.status)}</div>
      <div class="row-meta" style="font-size:11px">${ctEsc(editor?editor.name||editor.email:'Unassigned')}</div>
      <div class="row-date">${fmtDate(p.created_at)}</div>
    </div>`;
  }).join('')||'<div class="table-empty">No projects yet.</div>';
}



// PRIORITY SYSTEM
async function setPriority(id, priority){
  await sb.from('projects').update({priority, updated_at:new Date().toISOString()}).eq('id',id);
  allProjects=allProjects.map(p=>p.id===id?{...p,priority}:p);
  showNotif('Priority set! ✓','success');
}

function priorityBadge(p){
  if(!p||p==='normal')return '';
  if(p==='urgent')return '<span style="font-size:9px;padding:2px 7px;border-radius:20px;background:var(--h-2a0a0a);color:var(--h-ef4444);border:0.5px solid rgba(var(--r-ef4444),0.3);font-weight:700">URGENT</span>';
  if(p==='low')return '<span style="font-size:9px;padding:2px 7px;border-radius:20px;background:var(--bg4);color:var(--text3);border:0.5px solid var(--border3);font-weight:600">LOW</span>';
  return '';
}

// BULK ACTIONS
let selectedProjects=new Set();

function toggleSelect(id,e){
  e.stopPropagation();
  if(selectedProjects.has(id))selectedProjects.delete(id);
  else selectedProjects.add(id);
  updateBulkBar();
  const cb=document.getElementById('cb-'+id);
  if(cb)cb.checked=selectedProjects.has(id);
}

function updateBulkBar(){
  const bar=document.getElementById('bulk-action-bar');
  const count=document.getElementById('bulk-count');
  if(!bar)return;
  if(selectedProjects.size>0){
    bar.style.display='flex';
    if(count)count.textContent=selectedProjects.size+' selected';
  } else {
    bar.style.display='none';
  }
}

async function bulkApprove(){
  if(!selectedProjects.size)return;
  await Promise.all([...selectedProjects].map(id=>
    sb.from('projects').update({status:'Approved / Done',updated_at:new Date().toISOString()}).eq('id',id)
  ));
  showNotif(`${selectedProjects.size} projects approved! ✓`,'success');
  selectedProjects.clear();updateBulkBar();loadDashboard();loadAllProjects();
}

async function bulkAssign(){
  if(!selectedProjects.size)return;
  const{data:members}=await sb.from('profiles').select('id,name,email').eq('role','editor');
  const editors=members||[];
  if(!editors.length){showNotif('No editors found.','error');return;}
  const opts=editors.map(function(e){return e.name||e.email;}).join(", ");
  var editorList="";
  editors.forEach(function(e,i){editorList+=(i+1)+". "+(e.name||e.email)+"\n";});
  const choice=prompt("Assign to which editor?\n\n"+editorList+"\nEnter number:");
  const idx=parseInt(choice)-1;
  if(isNaN(idx)||idx<0||idx>=editors.length)return;
  const editor=editors[idx];
  await Promise.all([...selectedProjects].map(id=>
    sb.from('projects').update({assigned_to:editor.id,updated_at:new Date().toISOString()}).eq('id',id)
  ));
  showNotif(selectedProjects.size+' projects assigned to '+(editor.name||editor.email)+'! ✓','success');
  selectedProjects.clear();updateBulkBar();loadAllProjects();
}

async function bulkDelete(){
  if(currentUserRole!=='admin'){ showNotif('Admin only — editors can\'t delete client tasks.','error'); return; }
  if(!selectedProjects.size)return;
  if(!confirm(`Delete ${selectedProjects.size} projects permanently?`))return;
  var ids=[...selectedProjects];
  var results=await Promise.all(ids.map(id=>
    sb.from('projects').delete().eq('id',id).select()
  ));
  var deletedCount=results.filter(r=>r.data&&r.data.length>0).length;
  var blockedCount=results.length-deletedCount;
  // I-clean din ang mga kaugnay na freebies/creative rows
  await Promise.all(ids.map(id=>sb.from('creatives_upload').delete().eq('project_id',id)));
  if(blockedCount>0){
    showNotif(deletedCount+' deleted, '+blockedCount+' blocked (check RLS permissions)','error');
  } else {
    showNotif(`${deletedCount} projects deleted.`,'success');
  }
  selectedProjects.clear();updateBulkBar();loadDashboard();loadAllProjects();
}

function clearSelection(){
  selectedProjects.clear();
  updateBulkBar();
  document.querySelectorAll('.proj-checkbox').forEach(cb=>cb.checked=false);
}

// EXPORT CSV
function exportCSV(){
  const headers=['Client','Business Type','Goal','Status','Language','Video Size','Tone','Priority','Date Created','Last Activity'];
  const rows=allProjects.map(p=>[
    p.client_name||'',p.business_type||'',p.goal||'',p.status||'',
    p.language||'',p.video_size||'',p.tone||'',p.priority||'',
    p.created_at?new Date(p.created_at).toLocaleDateString('en-PH'):'',
    (p.updated_at||p.created_at)?new Date(p.updated_at||p.created_at).toLocaleDateString('en-PH'):''
  ].map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(','));
  const csv=[headers.join(',')].concat(rows).join('\n');
  const blob=new Blob([csv],{type:'text/csv'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url;a.download='ai-creatives-projects-'+new Date().toISOString().slice(0,10)+'.csv';
  a.click();URL.revokeObjectURL(url);
  showNotif('CSV exported! ✓','success');
}

// STATUS HISTORY LOG
async function loadStatusHistory(projectId){
  const{data}=await sb.from('project_history').select('*').eq('project_id',projectId).order('created_at',{ascending:false}).limit(10);
  return data||[];
}

async function logStatusChange(projectId,oldStatus,newStatus){
  try{
    await sb.from('project_history').insert({
      project_id:projectId,
      user_id:currentUser?.id,
      old_status:oldStatus,
      new_status:newStatus,
      changed_at:new Date().toISOString()
    });
  }catch(e){}
}

// WEEKLY REPORT
async function generateWeeklyReport(){
  const oneWeekAgo=new Date();oneWeekAgo.setDate(oneWeekAgo.getDate()-7);
  const{data}=await sb.from('projects').select('*').gte('created_at',oneWeekAgo.toISOString()).order('created_at',{ascending:false});
  const projects=data||[];
  const done=projects.filter(p=>p.status==='Approved / Done').length;
  const inProd=projects.filter(p=>p.status==='In Production').length;
  const ready=projects.filter(p=>p.status==='Ready for Editor').length;
  var divider="==================================================";
  var projList=projects.length?projects.map(function(p){return "• "+p.client_name+" — "+p.status+" ("+(p.language||"")+")";}).join("\n"):"No projects this week.";
  var rate=projects.length>0?Math.round((done/projects.length)*100):0;
  var report="📊 WEEKLY REPORT — "+new Date().toLocaleDateString("en-PH",{month:"long",day:"numeric",year:"numeric"})+"\n"
    +divider+"\n\nSUMMARY\n"
    +"• New projects this week: "+projects.length+"\n"
    +"• Completed: "+done+"\n"
    +"• In production: "+inProd+"\n"
    +"• Ready for editor: "+ready+"\n"
    +"• Completion rate: "+rate+"%\n\n"
    +"PROJECTS THIS WEEK\n"+projList+"\n\n"
    +divider+"\nGenerated by AdGenius Marketing Agency";
  
  const win=window.open('','_blank');
  win.document.write('<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Weekly Report</title>'
    +'<style>body{font-family:monospace;font-size:13px;padding:40px;background:#111;color:#f0f0f0;line-height:1.8;white-space:pre-wrap}'
    +'h1{color:#FACC15;font-size:16px}@media print{body{background:#fff;color:#111}}</style></head>'
    +'<body>'+report+'<'+'script>window.onload=()=>window.print();<'+'/script></body></html>');
  win.document.close();
  showNotif('Report generated! 📊','success');
}

// BLUEPRINT TEMPLATES
const TEMPLATES={
  aesthetics:{
    client:'[Clinic Name]',biztype:'Service-Based',
    product:'Aesthetic treatments (facial, skin whitening, hair loss, slimming)',
    pain:'Insecure sa itsura, hindi confident, may skin/hair/body concerns',
    usp:'FDA-approved treatments, certified doctors, visible results in [X] sessions',
    audience:'Women 25-45, Metro Manila, beauty-conscious, may budget',
    goal:'Lead Generation',tone:'💎 Luxurious & aspirational',
    emphasize:'Before/after results, doctor credentials, promo offers, limited slots'
  },
  food:{
    client:'[Food Brand]',biztype:'E-Commerce',
    product:'[Food product] — [flavor/variant]',
    pain:'Hinahangad ng masarap pero healthy na pagkain, walang time magluto',
    usp:'Authentic taste, fresh ingredients, delivered to your door',
    audience:'Foodies 18-40, online shoppers, health-conscious',
    goal:'Sales / Conversion',tone:'😊 Friendly & relatable',
    emphasize:'Taste, convenience, value for money, limited offer'
  },
  fashion:{
    client:'[Fashion Brand]',biztype:'E-Commerce',
    product:'[Clothing/accessories line]',
    pain:'Gusto mag-look good pero hindi alam ang style, limited budget',
    usp:'Trendy designs, affordable prices, high quality materials',
    audience:'Women/Men 18-35, fashion-conscious, social media active',
    goal:'Sales / Conversion',tone:'⚡ Energetic & hype',
    emphasize:'Style, affordability, limited stocks, influencer looks'
  },
  fitness:{
    client:'[Gym/Fitness Brand]',biztype:'Service-Based',
    product:'Gym membership / fitness program / supplements',
    pain:'Gusto magpayat pero walang motivation, hindi alam saan magsimula',
    usp:'Expert trainers, proven programs, real results guaranteed',
    audience:'Men/Women 20-40, health-conscious, wants to lose weight',
    goal:'Bookings / Appointments',tone:'🔥 Urgent & direct',
    emphasize:'Results, community, trainer expertise, promo rates'
  }
};

function applyTemplate(type){
  const t=TEMPLATES[type];if(!t)return;
  const set=(id,val)=>{const el=document.getElementById(id);if(el)el.value=val;};
  set('f-client',t.client);set('f-biztype',t.biztype);
  set('f-product',t.product);set('f-pain',t.pain);
  set('f-usp',t.usp);set('f-audience',t.audience);
  set('f-goal',t.goal);set('f-emphasize',t.emphasize);
  // Set tone
  document.querySelectorAll('.tone-opt').forEach(el=>{
    if(el.textContent.trim()===t.tone){selectTone(el);}
  });
  showNotif('Template applied! ✓','success');
  // Switch to manual tab
  switchTab('manual');
}




// ═══════════════════════════════════════
// EDITOR PROFILE
// ═══════════════════════════════════════

async function loadProfile(){
  if(!currentUser)return;
  var{data}=await sb.from('profiles').select('*').eq('id',currentUser.id).maybeSingle();
  var profile=data||{};
  var nameEl=document.getElementById('profile-name-input');
  var emailEl=document.getElementById('profile-email-display');
  var roleEl=document.getElementById('profile-role-display');
  var joinedEl=document.getElementById('profile-joined-display');
  var statsEl=document.getElementById('profile-stats');
  var recentEl=document.getElementById('profile-recent-outputs');
  var displayName=profile.name||currentUser.email||'';
  if(nameEl)nameEl.value=displayName;
  if(emailEl)emailEl.textContent=currentUser.email||'';
  if(roleEl)roleEl.textContent=currentUserRole==='admin'?'Super Admin':'Editor';
  if(joinedEl&&profile.created_at) joinedEl.textContent='Member since '+fmtDate(profile.created_at);
  // Fix profile display
  var nameDisplay=document.getElementById('profile-name-display');
  var avatarEl=document.getElementById('profile-avatar');
  if(nameDisplay)nameDisplay.textContent=displayName||'—';
  if(avatarEl)avatarEl.textContent=(displayName[0]||'?').toUpperCase();

  // Load stats — pulls from actual delivered output (project_outputs +
  // For Upload creatives), same data source as the admin's per-editor view,
  // so what you see here matches what admin sees when they check on you.
  if(statsEl){
    var[{data:assignedProjects},{data:outputs},{data:uploads}]=await Promise.all([
      sb.from('projects').select('status,assigned_to').eq('assigned_to',currentUser.id),
      sb.from('project_outputs').select('type,created_at').eq('user_id',currentUser.id),
      sb.from('creatives_upload').select('is_freebies,status,file_link').eq('owner_id',currentUser.id)
    ]);
    var all=assignedProjects||[];
    var done=all.filter(function(p){return p.status==='Approved / Done';}).length;
    var inProd=all.filter(function(p){return p.status==='In Production';}).length;
    outputs=outputs||[];
    var delivered=(uploads||[]).filter(function(u){return u.file_link;});
    var totalOutputs=outputs.length+delivered.length;
    var totalVideo=outputs.filter(function(o){return o.type==='video';}).length;
    var totalImage=outputs.filter(function(o){return o.type==='image';}).length+delivered.length;
    var freebies=(uploads||[]).filter(function(u){return u.is_freebies;});
    var freebiesDone=freebies.filter(function(f){return f.status==='Done'||f.status==='Published';}).length;
    statsEl.innerHTML='<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;margin-bottom:10px">'
      +'<div class="stat-card c-yellow" style="text-align:center"><div class="stat-label">Total outputs</div><div class="stat-val">'+totalOutputs+'</div></div>'
      +'<div class="stat-card c-purple" style="text-align:center"><div class="stat-label">Videos</div><div class="stat-val" style="color:var(--purple)">'+totalVideo+'</div></div>'
      +'<div class="stat-card c-green" style="text-align:center"><div class="stat-label">Images</div><div class="stat-val" style="color:var(--green)">'+totalImage+'</div></div>'
      +'</div>'
      +'<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px">'
      +'<div class="stat-card c-amber" style="text-align:center"><div class="stat-label">Assigned</div><div class="stat-val" style="color:var(--amber)">'+all.length+'</div></div>'
      +'<div class="stat-card c-amber" style="text-align:center"><div class="stat-label">In prod</div><div class="stat-val" style="color:var(--amber)">'+inProd+'</div></div>'
      +'<div class="stat-card c-green" style="text-align:center"><div class="stat-label">Completed</div><div class="stat-val" style="color:var(--green)">'+done+'</div></div>'
      +'</div>'
      +(freebies.length?'<div style="margin-top:10px;font-size:11px;color:var(--text2)">🎁 Freebies done: <strong style="color:var(--h-4ade80)">'+freebiesDone+' / '+freebies.length+'</strong></div>':'');
  }

  // Recent submissions — quick self-service access to your own last few outputs
  if(recentEl){
    var[{data:recentOutputs},{data:recentUploads}]=await Promise.all([
      sb.from('project_outputs').select('*,projects(client_name)').eq('user_id',currentUser.id).order('created_at',{ascending:false}).limit(20),
      sb.from('creatives_upload').select('*').eq('owner_id',currentUser.id).not('file_link','is',null).order('created_at',{ascending:false}).limit(20)
    ]);
    var typeIcons={video:'🎬',image:'🖼️',blueprint:'📄',other:'📎'};
    var combined=(recentOutputs||[]).map(function(o){
      return{created_at:o.created_at,icon:typeIcons[o.type]||'📎',label:o.projects?.client_name||'—',url:o.url};
    }).concat((recentUploads||[]).map(function(u){
      return{created_at:u.created_at,icon:u.is_freebies?'🎁':'🖼️',label:u.client_name||u.project_name||'—',url:u.file_link};
    })).sort(function(a,b){return new Date(b.created_at)-new Date(a.created_at);}).slice(0,5);
    recentEl.innerHTML=combined.length?combined.map(function(r){
      var date=new Date(r.created_at).toLocaleDateString('en-PH',{month:'short',day:'numeric',year:'numeric'});
      return '<div style="display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:0.5px solid var(--border);font-size:12px">'
        +'<span>'+r.icon+'</span>'
        +'<span style="flex:1;color:var(--text)">'+ctEsc(r.label)+'</span>'
        +'<a href="'+ctHref(r.url)+'" target="_blank" style="color:var(--yellow);font-size:11px">Open</a>'
        +'<span style="color:var(--text3);font-size:11px;white-space:nowrap">'+date+'</span>'
        +'</div>';
    }).join(''):'<div style="color:var(--text3);font-size:12px">No submissions yet.</div>';
  }
}

async function saveProfile(){
  var name=document.getElementById('profile-name-input')?.value?.trim();
  if(!name){showNotif('Name required','error');return;}
  var{error}=await sb.from('profiles').update({name:name}).eq('id',currentUser.id);
  if(error){showNotif('Error: '+error.message,'error');return;}
  document.getElementById('user-role-label').textContent=currentUserRole==='admin'?'Super Admin':'Editor';
  showNotif('Profile updated! ✓','success');
  loadUserRole(currentUser);
}

async function changePassword(){
  var newPass=document.getElementById('profile-new-pass')?.value?.trim();
  if(!newPass||newPass.length<6){showNotif('Password must be at least 6 characters','error');return;}
  var{error}=await sb.auth.updateUser({password:newPass});
  if(error){showNotif('Error: '+error.message,'error');return;}
  document.getElementById('profile-new-pass').value='';
  showNotif('Password changed! ✓','success');
}


// ═══════════════════════════════════════
// TEAM CHAT SYSTEM
// ═══════════════════════════════════════

var currentRoom='general';
var chatSubscription=null;
var replyToMsg=null;
var lastReadTimes={};

var CHANNEL_INFO={
  announcements:{title:'📢 announcements',desc:'Admin only — important updates & announcements',adminOnly:true},
  general:{title:'# general',desc:'General chat — everyone',adminOnly:false},
  editors:{title:'# editors',desc:'Editors chat — production updates',adminOnly:false},
  admin:{title:'🔐 admin',desc:'Admin only — private channel',adminOnly:true},
  revisions:{title:'✏️ revisions',desc:'Revision requests & feedback',adminOnly:false},
  images:{title:'🖼️ images',desc:'Image references & creative assets',adminOnly:false}
};

async function loadChat(){
  // Attach click to static channel items
  document.querySelectorAll('.ch-item[data-room]').forEach(function(el){
    el.onclick=null;
    el.addEventListener('click',function(){switchChatRoom(this.dataset.room);});
  });
  await loadDMList();
  await switchChatRoom('general');
  loadUnreadBadges();
}

async function loadDMList(){
  var{data}=await sb.from('profiles').select('id,name,email,role').order('name');
  var members=(data||[]).filter(function(m){return m.id!==currentUser?.id;});
  var dmList=document.getElementById('dm-list');
  if(!dmList)return;
  if(!members.length){
    dmList.innerHTML='<div style="font-size:11px;color:var(--text3);padding:6px 10px">No teammates yet</div>';
    return;
  }
  dmList.innerHTML=members.map(function(m){
    var initial=(m.name||m.email||'?')[0].toUpperCase();
    var roomId='dm_'+m.id;
    var roleColor=m.role==='admin'?'var(--yellow)':'var(--purple)';
    var roleBg=m.role==='admin'?'var(--yellow-dim)':'var(--purple-dim)';
    return '<div class="ch-item" data-room="'+roomId+'" style="padding:7px 10px;border-radius:var(--radius);cursor:pointer;margin-bottom:1px;display:flex;align-items:center;gap:8px">'
      +'<div style="width:26px;height:26px;border-radius:50%;background:'+roleBg+';border:0.5px solid '+roleColor+';display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;color:'+roleColor+';flex-shrink:0">'+initial+'</div>'
      +'<div style="flex:1;min-width:0">'
      +'<div style="font-size:12px;font-weight:500;color:var(--text2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+(m.name||m.email)+'</div>'
      +'<div style="font-size:9px;color:var(--text3)">'+(m.role==='admin'?'Admin':'Editor')+'</div>'
      +'</div>'
      +'<span class="ch-badge" id="badge-'+roomId+'" style="display:none;background:var(--red);color:#fff;font-size:9px;font-weight:700;padding:1px 5px;border-radius:10px">0</span>'
      +'</div>';
  }).join('');
  dmList.querySelectorAll('.ch-item').forEach(function(el){
    el.addEventListener('click',function(){switchChatRoom(this.dataset.room);});
  });
}

async function switchChatRoom(room){
  currentRoom=room;
  // Hide admin channel for non-admins
  document.querySelectorAll('.ch-item[data-room="admin"]').forEach(function(el){
    el.style.display=currentUserRole==='admin'?'flex':'none';
  });
  // Update active channel UI
  document.querySelectorAll('.ch-item').forEach(function(el){
    el.style.background='';el.style.border='';
  });
  var activeEl=document.querySelector('[data-room="'+room+'"]');
  if(activeEl){
    activeEl.style.background='var(--yellow-dim)';
    activeEl.style.border='0.5px solid rgba(var(--r-facc15),0.2)';
  }
  // Update header
  var info=CHANNEL_INFO[room];
  var isDM=room.startsWith('dm_');
  var titleEl=document.getElementById('chat-room-title');
  var descEl=document.getElementById('chat-room-desc');
  var inputEl=document.getElementById('chat-input');
  var announceNotice=document.getElementById('announce-notice');
  if(titleEl)titleEl.textContent=info?info.title:(isDM?'💬 Direct Message':'# '+room);
  if(descEl)descEl.textContent=info?info.desc:(isDM?'Private conversation':'');
  // Announcements — editor read-only. Re-verify the role fresh from the
  // database (instead of trusting the possibly-stale currentUserRole
  // global) so a real admin never gets incorrectly locked out.
  if(info&&info.adminOnly&&currentUser?.id){
    try{
      var{data:freshProfile}=await sb.from('profiles').select('role').eq('id',currentUser.id).maybeSingle();
      if(freshProfile?.role) currentUserRole=freshProfile.role;
    }catch(e){}
  }
  var isAdminOnlyRoom=info&&info.adminOnly&&currentUserRole!=='admin';
  if(inputEl){
    inputEl.disabled=isAdminOnlyRoom;
    inputEl.placeholder=isAdminOnlyRoom?'Read only — admin posts here...':'Message '+(info?info.title:'...');
  }
  if(announceNotice)announceNotice.style.display=isAdminOnlyRoom?'block':'none';
  var sendBtn=document.querySelector('[onclick="sendMessage()"]');
  if(sendBtn)sendBtn.disabled=isAdminOnlyRoom;
  // Clear reply
  cancelReply();
  // Hide pinned
  var pinnedSection=document.getElementById('pinned-section');
  if(pinnedSection)pinnedSection.style.display='none';
  // Load messages
  await loadMessages(room);
  // Mark as read
  lastReadTimes[room]=new Date().toISOString();
  var badge=document.getElementById('badge-'+room);
  if(badge)badge.style.display='none';
  // Resubscribe
  if(chatSubscription){try{sb.removeChannel(chatSubscription);}catch(e){}}
  chatSubscription=sb.channel('chat-room-'+room+'-'+Date.now())
    .on('postgres_changes',{event:'INSERT',schema:'public',table:'chat_messages'},
      function(payload){
        if(payload.new&&payload.new.room===room)loadMessages(room);
      })
    .subscribe(function(status){
      console.log('Chat subscription:',status);
    });
}

async function loadMessages(room){
  try{
    // Step 1: Get messages
    var{data:msgs,error:msgErr}=await sb.from('chat_messages')
      .select('id,room,user_id,message,reply_to_id,reply_to_text,is_pinned,reactions,created_at')
      .eq('room',room)
      .order('created_at',{ascending:true})
      .limit(100);
    if(msgErr){console.error('loadMessages error:',msgErr);return;}
    var messages=msgs||[];
    if(!messages.length){renderMessages([]);return;}
    // Step 2: Get unique user IDs
    var userIds=[...new Set(messages.map(function(m){return m.user_id;}).filter(Boolean))];
    var userMap={};
    if(userIds.length){
      var{data:profiles}=await sb.from('profiles').select('id,name,email').in('id',userIds);
      (profiles||[]).forEach(function(p){userMap[p.id]=p;});
    }
    // Step 3: Attach profile to messages
    messages=messages.map(function(m){
      return Object.assign({},m,{profiles:userMap[m.user_id]||null});
    });
    renderMessages(messages);
  }catch(e){
    console.error('loadMessages catch:',e);
  }
}

function renderMessages(messages){
  var box=document.getElementById('chat-messages');
  if(!box)return;
  if(!messages.length){
    box.innerHTML='<div style="text-align:center;padding:3rem;color:var(--text3);font-size:12px">No messages yet — be the first! 👋</div>';
    return;
  }
  var html='';
  var lastDate='';
  messages.forEach(function(m){
    var isMe=m.user_id===currentUser?.id;
    var name=m.profiles?.name||m.profiles?.email||'Unknown';
    var initial=(name[0]||'?').toUpperCase();
    var msgDate=new Date(m.created_at).toLocaleDateString('en-PH',{month:'short',day:'numeric'});
    var msgTime=new Date(m.created_at).toLocaleTimeString('en-PH',{hour:'2-digit',minute:'2-digit'});
    // Date divider
    if(msgDate!==lastDate){
      html+='<div style="text-align:center;margin:12px 0"><span style="font-size:10px;color:var(--text3);background:var(--bg3);padding:3px 10px;border-radius:20px">'+msgDate+'</span></div>';
      lastDate=msgDate;
    }
    // Reply preview
    var replyHtml='';
    if(m.reply_to_text){
      replyHtml='<div style="background:rgba(var(--r-facc15),0.05);border-left:2px solid var(--yellow);padding:4px 8px;border-radius:4px;margin-bottom:4px;font-size:10px;color:var(--text3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'
        +'↩ '+escapeHtml(m.reply_to_text.substring(0,60))+'</div>';
    }
    // Reactions
    var reactions='';
    try{
      if(m.reactions){
        var rxData={};
        try{rxData=typeof m.reactions==='string'?JSON.parse(m.reactions):(m.reactions||{});}catch(ex2){rxData={};}
        var rxEntries=Object.entries(rxData||{});
        if(rxEntries.length)reactions=rxEntries.map(function(e){
          return '<span style="cursor:pointer;font-size:12px;padding:2px 6px;background:var(--bg4);border-radius:20px">'+e[0]+' '+e[1]+'</span>';
        }).join('');
      }
    }catch(ex){reactions='';}
    html+='<div class="msg-row" data-id="'+m.id+'" style="display:flex;gap:8px;align-items:flex-start;padding:3px 0;'+(isMe?'flex-direction:row-reverse':'')+'" onmouseenter="showMsgActions(this)" onmouseleave="hideMsgActions(this)">'
      +'<div style="width:28px;height:28px;border-radius:50%;background:'+(isMe?'var(--yellow-dim)':'var(--bg4)')+';border:0.5px solid '+(isMe?'var(--yellow)':'var(--border2)')+';display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;color:'+(isMe?'var(--yellow)':'var(--text2)')+';flex-shrink:0">'+initial+'</div>'
      +'<div style="max-width:65%;'+(isMe?'align-items:flex-end;':'')+'display:flex;flex-direction:column">'
      +'<div style="font-size:9px;color:var(--text3);margin-bottom:2px;'+(isMe?'text-align:right':'')+'">'+name+' · '+msgTime+(m.is_pinned?' 📌':'')+'</div>'
      +replyHtml
      +'<div style="background:'+(isMe?'var(--yellow-dim)':'var(--bg3)')+';border:0.5px solid '+(isMe?'rgba(var(--r-facc15),0.2)':'var(--border2)')+';border-radius:'+(isMe?'12px 4px 12px 12px':'4px 12px 12px 12px')+';padding:8px 12px;font-size:13px;color:'+(isMe?'var(--yellow)':'var(--text)')+';line-height:1.5;word-break:break-word">'+escapeHtml(m.message)+'</div>'
      +(reactions?'<div style="display:flex;gap:4px;margin-top:4px;flex-wrap:wrap">'+reactions+'</div>':'')
      +'<div class="msg-actions" style="display:none;gap:4px;margin-top:4px;flex-wrap:wrap">'
      +'<button data-action="reply" data-id="'+m.id+'" data-name="'+name+'" data-text="'+escapeHtml(m.message).substring(0,50)+'" style="font-size:10px;padding:2px 8px;background:var(--bg3);border:0.5px solid var(--border2);border-radius:4px;cursor:pointer;color:var(--text2)">↩ Reply</button>'
      +'<button data-action="react" data-id="'+m.id+'" style="font-size:10px;padding:2px 8px;background:var(--bg3);border:0.5px solid var(--border2);border-radius:4px;cursor:pointer;color:var(--text2)">😊</button>'
      +(currentUserRole==="admin"?'<button data-action="pin" data-id="'+m.id+'" data-pinned="'+m.is_pinned+'" style="font-size:10px;padding:2px 8px;background:var(--bg3);border:0.5px solid var(--border2);border-radius:4px;cursor:pointer;color:var(--text2)">'+(!m.is_pinned?"📌 Pin":"Unpin")+'</button>':"")
      +'</div>'
      +'</div></div>';
  });
  box.innerHTML=html;
  box.scrollTop=box.scrollHeight;
  // Event delegation for message actions
  box.querySelectorAll('[data-action]').forEach(function(btn){
    btn.addEventListener('click',function(e){
      e.stopPropagation();
      var action=this.dataset.action;
      var id=this.dataset.id;
      if(action==='reply')replyTo(id,this.dataset.name,this.dataset.text);
      else if(action==='react')reactToMsg(id);
      else if(action==='pin')pinMessage(id,this.dataset.pinned!=='true');
    });
  });
}

function showMsgActions(el){
  var actions=el.querySelector('.msg-actions');
  if(actions)actions.style.display='flex';
}
function hideMsgActions(el){
  var actions=el.querySelector('.msg-actions');
  if(actions)actions.style.display='none';
}

function escapeHtml(text){
  if(!text)return'';
  return String(text).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

async function sendMessage(){
  var input=document.getElementById('chat-input');
  if(!input)return;
  var msg=input.value.trim();
  if(!msg){return;}
  if(!currentUser){showNotif('Not logged in','error');return;}
  var info=CHANNEL_INFO[currentRoom];
  if(info&&info.adminOnly&&currentUserRole!=='admin'){
    try{
      var{data:freshProfile}=await sb.from('profiles').select('role').eq('id',currentUser.id).maybeSingle();
      if(freshProfile?.role) currentUserRole=freshProfile.role;
    }catch(e){}
  }
  if(info&&info.adminOnly&&currentUserRole!=='admin'){
    showNotif('Only admins can post in #'+currentRoom,'error');return;
  }
  var savedMsg=msg;
  input.value='';
  try{
    var insertData={room:currentRoom,user_id:currentUser.id,message:savedMsg};
    if(replyToMsg){
      insertData.reply_to_id=replyToMsg.id;
      insertData.reply_to_text=replyToMsg.text;
    }
    var{error}=await sb.from('chat_messages').insert(insertData);
    if(error){
      console.error('Chat error:',error);
      showNotif('Send failed: '+error.message,'error');
      input.value=savedMsg;
      return;
    }
    cancelReply();
    await loadMessages(currentRoom);
  }catch(e){
    console.error('Send error:',e);
    showNotif('Error: '+e.message,'error');
    input.value=savedMsg;
  }
}

function replyTo(id,name,text){
  replyToMsg={id:id,text:text};
  var preview=document.getElementById('reply-preview');
  var nameEl=document.getElementById('reply-to-name');
  var textEl=document.getElementById('reply-preview-text');
  if(preview)preview.style.display='block';
  if(nameEl)nameEl.textContent=name;
  if(textEl)textEl.textContent=text;
  document.getElementById('chat-input')?.focus();
}

function cancelReply(){
  replyToMsg=null;
  var preview=document.getElementById('reply-preview');
  if(preview)preview.style.display='none';
}

async function pinMessage(id,pin){
  await sb.from('chat_messages').update({is_pinned:pin}).eq('id',id);
  loadMessages(currentRoom);
  showNotif(pin?'Message pinned! 📌':'Message unpinned','success');
}

async function togglePinnedMessages(){
  var section=document.getElementById('pinned-section');
  if(!section)return;
  var isShowing=section.style.display!=='none';
  if(isShowing){section.style.display='none';return;}
  var{data}=await withNames(sb.from('chat_messages').select('*').eq('room',currentRoom).eq('is_pinned',true).order('created_at',{ascending:false}));
  var pinned=data||[];
  var box=document.getElementById('pinned-messages');
  if(box)box.innerHTML=pinned.length?pinned.map(function(m){
    return '<div style="font-size:11px;color:var(--text2);padding:4px 0;border-bottom:0.5px solid rgba(var(--r-f59e0b),0.1)">'
      +'<span style="color:var(--amber);font-weight:600">'+ctEsc(m.profiles?.name||'?')+': </span>'+escapeHtml(m.message)+'</div>';
  }).join(''):'<div style="font-size:11px;color:var(--text3)">No pinned messages.</div>';
  section.style.display='block';
}

var quickReactions=['👍','🔥','✅','❌','😂','👀'];
function reactToMsg(msgId){
  var row=document.querySelector('[data-id="'+msgId+'"]');
  if(!row)return;
  var existing=row.querySelector('.quick-reactions');
  if(existing){existing.remove();return;}
  var div=document.createElement('div');
  div.className='quick-reactions';
  div.style.cssText='display:flex;gap:4px;margin-top:4px;flex-wrap:wrap';
  quickReactions.forEach(function(e){
    var btn=document.createElement('button');
    btn.textContent=e;
    btn.style.cssText='font-size:16px;padding:2px 6px;background:var(--bg3);border:0.5px solid var(--border2);border-radius:20px;cursor:pointer';
    btn.onclick=function(){addReaction(msgId,e);div.remove();};
    div.appendChild(btn);
  });
  var actions=row.querySelector('.msg-actions');
  if(actions)row.querySelector('[style*="flex-direction:column"]').insertBefore(div,actions);
}

async function addReaction(msgId,emoji){
  var{data}=await sb.from('chat_messages').select('reactions').eq('id',msgId).maybeSingle();
  var reactions={};
  try{
    var raw=data?.reactions;
    if(raw)reactions=typeof raw==='string'?JSON.parse(raw):raw;
  }catch(e){reactions={};}
  reactions[emoji]=(reactions[emoji]||0)+1;
  await sb.from('chat_messages').update({reactions:JSON.stringify(reactions)}).eq('id',msgId);
  loadMessages(currentRoom);
}

function toggleEmojiPicker(){
  var picker=document.getElementById('emoji-picker');
  if(!picker)return;
  picker.style.display=picker.style.display==='flex'?'none':'flex';
}

function insertEmoji(emoji){
  var input=document.getElementById('chat-input');
  if(!input)return;
  input.value+=emoji;input.focus();
  var picker=document.getElementById('emoji-picker');
  if(picker)picker.style.display='none';
}

async function loadUnreadBadges(){
  var rooms=['announcements','general','editors','admin','revisions','images'];
  for(var i=0;i<rooms.length;i++){
    var room=rooms[i];
    if(room===currentRoom)continue;
    var lastRead=lastReadTimes[room]||new Date(0).toISOString();
    var{count}=await sb.from('chat_messages').select('id',{count:'exact',head:true}).eq('room',room).gt('created_at',lastRead);
    var badge=document.getElementById('badge-'+room);
    if(badge&&count>0){badge.textContent=count;badge.style.display='inline-block';}
  }
}


// ═══════════════════════════════════════
// TOOL SETTINGS
// ═══════════════════════════════════════


// ═══════════════════════════════════════
// AUTOMATION PIPELINE
// ═══════════════════════════════════════

var autoProject=null;
var autoScenes=[];
var autoAvatarUrl=null;
var autoOutputs=[];

async function loadAutomationProjects(){
  var sel=document.getElementById('auto-project-select');
  if(!sel)return;
  var{data}=await sb.from('projects').select('id,client_name,status,blueprint')
    .not('blueprint','is',null).order('created_at',{ascending:false});
  sel.innerHTML='<option value="">Select project...</option>';
  (data||[]).forEach(function(p){
    var opt=document.createElement('option');
    opt.value=p.id;
    opt.textContent=p.client_name+' ('+p.status+')';
    sel.appendChild(opt);
  });
}

async function loadAutomationProject(){
  var sel=document.getElementById('auto-project-select');
  if(!sel||!sel.value)return;
  var{data}=await sb.from('projects').select('*').eq('id',sel.value).maybeSingle();
  autoProject=data;
  if(!data)return;
  // Show project info
  var info=document.getElementById('auto-project-info');
  if(info){
    info.style.display='block';
    info.innerHTML='<strong>'+ctEsc(data.client_name)+'</strong> · '+ctEsc(data.business_type)+' · '+ctEsc(data.video_size)
      +'<br><span style="color:var(--text3);font-size:11px">Blueprint: '+( data.blueprint?data.blueprint.length+' chars':'Not generated')+'</span>';
  }
  // Parse scenes from blueprint
  if(data.blueprint){
    autoScenes=parseBlueprint(data.blueprint);
    renderAutomationScenes();
  }
  var avatarEl=document.getElementById('auto-avatar-prompt');
  if(avatarEl&&data.avatar_desc){avatarEl.value=data.avatar_desc+', 9:16 portrait, photorealistic, studio lighting';}
  var avatarEl=document.getElementById('auto-avatar-prompt');
  if(avatarEl&&data.avatar_desc){avatarEl.value=data.avatar_desc+', 9:16 portrait, photorealistic, studio lighting';}
}

function renderAutomationScenes(){
  var grid=document.getElementById('auto-scenes-grid');
  if(!grid)return;
  grid.innerHTML=autoScenes.map(function(s,i){
    return '<div style="background:var(--bg3);border:0.5px solid var(--border2);border-radius:var(--radius);overflow:hidden" id="scene-card-'+i+'">'
      +'<div style="aspect-ratio:9/16;background:var(--bg4);display:flex;align-items:center;justify-content:center;position:relative" id="scene-img-container-'+i+'">'
      +'<div style="font-size:10px;color:var(--text3);text-align:center;padding:8px">Scene '+s.num+'<br>'+s.name+'</div>'
      +'</div>'
      +'<div style="padding:8px">'
      +'<div style="font-size:9px;color:var(--text3);margin-bottom:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+(s.imagePrompt||s.videoPrompt||'').substring(0,50)+'...</div>'
      +'<div style="display:flex;gap:4px">'
      +'<button class="gen-scene-btn" data-idx="'+i+'" style="flex:1;font-size:10px;padding:3px;background:var(--yellow-dim);border:0.5px solid rgba(var(--r-facc15),0.2);border-radius:4px;color:var(--yellow);cursor:pointer">🎨 Gen</button>'
      +'<span id="scene-status-'+i+'" style="font-size:9px;color:var(--text3);display:flex;align-items:center"></span>'
      +'</div></div></div>';
  }).join('');
  // Attach handlers
  grid.querySelectorAll('.gen-scene-btn').forEach(function(btn){
    btn.addEventListener('click',function(){generateSceneImage(parseInt(this.dataset.idx));});
  });
}

async function generateAvatar(){
  var promptEl=document.getElementById('auto-avatar-prompt');
  var prompt=promptEl?.value?.trim();
  if(!prompt){showNotif('Add avatar description first','error');return;}
  var apiKey=getSecureApiKey('dalle')||getToolSetting('dalle-api-key');
  if(!apiKey){showNotif('Set DALL-E API key in Settings first!','error');showPage('settings');return;}
  var btn=document.getElementById('gen-avatar-btn');
  var status=document.getElementById('avatar-gen-status');
  if(btn)btn.disabled=true;
  if(status)status.textContent='⚡ Generating avatar...';
  try{
    var res=await apiFetch('/api/nano-generate',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({
        prompt:prompt+' 9:16 vertical portrait aspect ratio, mobile-optimized',
        type:'avatar',
        apiKey:apiKey,
        size:'1024x1536',
        quality:getToolSetting('dalle-quality','hd'),
        style:getToolSetting('dalle-style','vivid')
      })
    });
    var d=await res.json();
    if(d.url){
      autoAvatarUrl=d.url;
      var preview=document.getElementById('avatar-preview');
      var result=document.getElementById('avatar-result');
      if(preview)preview.src=d.url;
      if(result)result.style.display='block';
      if(status)status.textContent='✅ Avatar generated!';
      // Save to project outputs
      if(autoProject?.id){
        await sb.from('project_outputs').insert({
          project_id:autoProject.id,user_id:currentUser.id,
          url:d.url,type:'image',label:'Avatar'
        });
      }
      logActivity('AVATAR_GENERATED',autoProject?.client_name||'');
    } else {
      if(status)status.textContent='Error: '+(d.error||'Failed');
      showNotif('DALL-E error: '+(d.error||'Failed'),'error');
    }
  }catch(e){
    if(status)status.textContent='Error: '+e.message;
    showNotif('Error: '+e.message,'error');
  }finally{
    if(btn)btn.disabled=false;
  }
}

async function uploadOwnAvatar(e){
  var file=e.target.files&&e.target.files[0];
  if(!file)return;
  var status=document.getElementById('avatar-gen-status');
  if(status)status.textContent='⚡ Uploading your avatar...';
  try{
    var reader=new FileReader();
    reader.onload=function(ev){
      var pv=document.getElementById('avatar-preview');
      var rs=document.getElementById('avatar-result');
      if(pv)pv.src=ev.target.result;
      if(rs)rs.style.display='block';
    };
    reader.readAsDataURL(file);
    var ext=(file.name.split('.').pop()||'png').toLowerCase();
    var filePath='images/uploaded-avatar-'+Date.now()+'.'+ext;
    var upl=await sb.storage.from(STORAGE_BUCKET).upload(filePath,file,{contentType:file.type||'image/png',upsert:true});
    if(upl.error){
      console.error('Avatar upload error:',upl.error);
      if(status)status.textContent='⚠️ Preview only (storage failed) — pwede ka pa ring mag-proceed.';
      return;
    }
    var urlData=sb.storage.from(STORAGE_BUCKET).getPublicUrl(filePath);
    autoAvatarUrl=urlData?.data?.publicUrl||null;
    if(autoAvatarUrl){
      var pv2=document.getElementById('avatar-preview');
      if(pv2)pv2.src=autoAvatarUrl;
    }
    if(status)status.textContent='✅ Avatar uploaded! Ito na mismong mukha ang gagamitin sa lahat ng scenes.';
    if(autoProject&&autoProject.id){
      try{await sb.from('project_outputs').insert({project_id:autoProject.id,user_id:currentUser.id,url:autoAvatarUrl,type:'image',label:'Avatar (uploaded)'});}catch(err){}
    }
    if(typeof logActivity==='function')logActivity('AVATAR_UPLOADED',autoProject?.client_name||'');
  }catch(err){
    if(status)status.textContent='Error: '+err.message;
    showNotif('Upload error: '+err.message,'error');
  }finally{
    e.target.value='';
  }
}

function approveAvatar(){
  // Unlock Phase 2
  var phase2=document.getElementById('auto-phase2');
  if(phase2){phase2.style.opacity='1';phase2.style.pointerEvents='auto';}
  var p1status=document.getElementById('phase1-status');
  if(p1status){p1status.textContent='✅ Done';p1status.style.color='var(--green)';}
  var p2status=document.getElementById('phase2-status');
  if(p2status)p2status.textContent='⚡ Auto-generating all scenes...';
  showNotif('Avatar approved! Auto-generating scene images... ✓','success');
  // AUTO-START scene generation
  setTimeout(function(){generateAllScenes();},500);
}

async function generateSceneImage(idx){
  var scene=autoScenes[idx];
  if(!scene)return;
  var statusEl=document.getElementById('scene-status-'+idx);
  var container=document.getElementById('scene-img-container-'+idx);
  if(statusEl)statusEl.textContent='⏳';
  // SCENE-ONLY prompt — ang mukha ay galing sa avatarUrl reference, hindi sa text
  var prompt=scene.imagePrompt||scene.videoPrompt||scene.visual||'';
  try{
    var res=await apiFetch('/api/nano-generate',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({
        prompt:prompt,
        type:'scene',
        sceneNum:idx+1,
        avatarUrl:autoAvatarUrl||'',
        avatarDesc:autoProject?.avatar_desc||'',
        size:'1024x1536'
      })
    });
    var d=await res.json();
    if(d.url){
      // Show image in card
      if(container){
        container.innerHTML='<img src="'+d.url+'" style="width:100%;height:100%;object-fit:cover"/>'
          +'<div style="position:absolute;bottom:4px;right:4px;display:flex;gap:3px">'
          +'<button class="regen-scene" data-idx="'+idx+'" style="font-size:9px;padding:2px 6px;background:rgba(0,0,0,0.7);color:#fff;border:none;border-radius:3px;cursor:pointer">🔄</button>'
          +'<button class="approve-scene" data-idx="'+idx+'" data-url="'+d.url+'" style="font-size:9px;padding:2px 6px;background:rgba(34,197,94,0.8);color:#fff;border:none;border-radius:3px;cursor:pointer">✓</button>'
          +'</div>';
        container.style.position='relative';
        container.querySelectorAll('.regen-scene').forEach(function(b){b.addEventListener('click',function(){generateSceneImage(parseInt(this.dataset.idx));});});
        container.querySelectorAll('.approve-scene').forEach(function(b){
          b.addEventListener('click',function(){approveSceneImage(parseInt(this.dataset.idx),this.dataset.url);});
        });
      }
      if(statusEl)statusEl.textContent='✅';
      // Save to autoOutputs
      autoOutputs[idx]={url:d.url,type:'image',scene:scene,approved:false};
    } else {
      if(statusEl)statusEl.textContent='❌';
      showNotif('Scene '+scene.num+' error: '+(d.error||'Failed'),'error');
    }
  }catch(e){
    if(statusEl)statusEl.textContent='❌';
  }
}

function approveSceneImage(idx,url){
  if(autoOutputs[idx])autoOutputs[idx].approved=true;
  var btn=document.querySelector('#scene-img-container-'+idx+' .approve-scene');
  if(btn){btn.textContent='✓';btn.style.background='rgba(var(--r-facc15),0.8)';}
  // Check if all approved
  var allApproved=autoScenes.every(function(_,i){return autoOutputs[i]?.approved;});
  if(allApproved){
    var phase3=document.getElementById('auto-phase3');
    if(phase3){phase3.style.opacity='1';phase3.style.pointerEvents='auto';}
    var phase4=document.getElementById('auto-phase4');
    if(phase4){phase4.style.opacity='1';phase4.style.pointerEvents='auto';}
    var p2s=document.getElementById('phase2-status');
    if(p2s){p2s.textContent='✅ All approved!';p2s.style.color='var(--green)';}
    var p3s=document.getElementById('phase3-status');
    if(p3s)p3s.textContent='✅ Ready — pick video tool per scene or animate all';
    showNotif('All scenes approved! Choose video tool to generate 🎬','success');
  }
}

async function generateAllScenes(){
  if(!autoScenes.length){showNotif('Load a project with blueprint first','error');return;}
  var progress=document.getElementById('scenes-progress');
  var btn=document.getElementById('gen-all-scenes-btn');
  if(btn)btn.disabled=true;
  for(var i=0;i<autoScenes.length;i++){
    if(progress)progress.textContent='Generating scene '+(i+1)+' of '+autoScenes.length+'...';
    await generateSceneImage(i);
    await new Promise(function(r){setTimeout(r,8000);}); // 8s delay — respeto sa Gemini rate limits, iwas 429
  }
  if(progress)progress.textContent='All scenes generated! Review and approve each.';
  if(btn)btn.disabled=false;
}

function animateAllScenes(){
  var approvedScenes=autoOutputs.filter(function(o){return o&&o.approved;});
  if(!approvedScenes.length){showNotif('Approve scene images first!','error');return;}
  showNotif('Opening Higgsfield for animation — prompts copied!','success');
  approvedScenes.forEach(function(o,i){
    var animPrompt='Animate this image: '+o.scene.videoPrompt+' Duration: 8-10 seconds, smooth cinematic motion, 9:16 vertical';
    setTimeout(function(){
      navigator.clipboard.writeText(animPrompt);
      window.open('https://higgsfield.ai/create','_blank');
    },i*1500);
  });
  // Unlock phase 4
  setTimeout(function(){
    var phase4=document.getElementById('auto-phase4');
    if(phase4){phase4.style.opacity='1';phase4.style.pointerEvents='auto';}
    var p4s=document.getElementById('phase4-status');
    if(p4s)p4s.textContent='Compile outputs when done animating';
  },2000);
}

async function downloadAllOutputs(){
  var approved=autoOutputs.filter(function(o){return o&&o.url;});
  if(!approved.length){showNotif('No outputs to download','error');return;}
  // Save all to project outputs in DB
  if(autoProject?.id){
    for(var i=0;i<approved.length;i++){
      await sb.from('project_outputs').insert({
        project_id:autoProject.id,user_id:currentUser.id,
        url:approved[i].url,type:'image',
        label:'Scene '+(i+1)+' image'
      }).then(function(){},function(){});
    }
    loadOutputs(autoProject.id);
  }
  // Open each image in new tab for manual download
  approved.forEach(function(o,i){
    setTimeout(function(){window.open(o.url,'_blank');},i*500);
  });
  showNotif('Opening all outputs — save each one ✓','success');
  // Unlock compile
  var p4s=document.getElementById('phase4-status');
  if(p4s){p4s.textContent='✅ Done!';p4s.style.color='var(--green)';}
}

function copyAllLinks(){
  var links=autoOutputs.filter(function(o){return o&&o.url;}).map(function(o,i){return 'Scene '+(i+1)+': '+o.url;}).join('\n');
  navigator.clipboard.writeText(links);
  showNotif('All links copied! ✓','success');
}

async function notifyClientDone(){
  if(!autoProject)return;
  if(autoProject.client_id){
    await sb.from('notifications').insert({
      user_id:autoProject.client_id,
      message:'Your project "'+autoProject.client_name+'" is complete and ready for review!',
      type:'output',is_read:false
    }).then(function(){},function(){});
  }
  await sb.from('projects').update({status:'Approved / Done',updated_at:new Date().toISOString()}).eq('id',autoProject.id);
  showNotif('Client notified! Project marked complete ✅','success');
  logActivity('PROJECT_COMPLETED',autoProject.client_name);
}


// ═══════════════════════════════════════
// SECURE API KEY MANAGEMENT
// ═══════════════════════════════════════

// Simple obfuscation (not true encryption but prevents casual viewing)
function obfuscate(str){
  return btoa(str.split('').map(function(c,i){
    return String.fromCharCode(c.charCodeAt(0)^(i%7+3));
  }).join(''));
}

function deobfuscate(str){
  try{
    return atob(str).split('').map(function(c,i){
      return String.fromCharCode(c.charCodeAt(0)^(i%7+3));
    }).join('');
  }catch(e){return str;}
}

async function saveApiKey(tool){
  // Admin only
  if(currentUserRole!=='admin'){showNotif('Admin only!','error');return;}
  var input=document.getElementById(tool+'-api-key');
  if(!input)return;
  var key=input.value.trim();
  if(!key){showNotif('Paste your API key first','error');return;}
  // Validate format
  var valid=false;
  if(tool==='grok'&&key.startsWith('xai-'))valid=true;
  if(tool==='veo')valid=true; // Google keys vary in format
  if(tool==='higgs')valid=true;
  if(tool==='dalle'&&key.startsWith('sk-'))valid=true;
  if(!valid){showNotif('Invalid key format for '+tool,'error');return;}
  // Save obfuscated to localStorage (admin browser)
  localStorage.setItem('ace_secure_'+tool, obfuscate(key));
  localStorage.setItem('ace_'+tool+'-api-key', obfuscate(key));
  // Also save to Supabase for team access (obfuscated)
  try{
    await sb.from('app_settings').upsert({
      key:'api_'+tool,
      value:obfuscate(key),
      updated_by:currentUser?.id,
      updated_at:new Date().toISOString()
    },{onConflict:'key'});
  }catch(e){console.log('Settings save:',e);}
  // Show status
  var statusEl=document.getElementById(tool+'-key-status');
  if(statusEl){
    statusEl.textContent='✅ Saved! Key ends in ...'+key.slice(-6);
    statusEl.style.color='var(--green)';
  }
  input.value=key;
  showNotif(tool+' API key saved! ✓','success');
  logActivity('API_KEY_UPDATED',tool+' API key updated');
}

function getSecureApiKey(tool){
  // Check localStorage first (fast, admin browser)
  var val=localStorage.getItem('ace_secure_'+tool)||localStorage.getItem('ace_'+tool+'-api-key')||'';
  if(val){try{return deobfuscate(val);}catch(e){return val;}}
  // Check in-memory cache (loaded from Supabase)
  if(window._apiKeyCache&&window._apiKeyCache[tool])return window._apiKeyCache[tool];
  return'';
}

// Load API keys from Supabase for editors
async function loadTeamApiKeys(){
  try{
    var{data}=await sb.from('app_settings').select('key,value').like('key','api_%');
    if(!data||!data.length)return;
    window._apiKeyCache=window._apiKeyCache||{};
    data.forEach(function(row){
      var tool=row.key.replace('api_','');
      try{window._apiKeyCache[tool]=deobfuscate(row.value);}catch(e){window._apiKeyCache[tool]=row.value;}
    });
    console.log('Team API keys loaded for tools:', Object.keys(window._apiKeyCache).join(', '));
  }catch(e){console.log('No team API keys found');}
}

function saveToolSetting(key, val){
  localStorage.setItem('ace_'+key, val);
}

function getToolSetting(key, def){
  var val=localStorage.getItem('ace_'+key)||def||'';
  // Deobfuscate if it looks encoded
  if(key.endsWith('-api-key')&&val&&!val.startsWith('xai-')&&!val.startsWith('AIza')&&!val.startsWith('higgs')){
    try{val=deobfuscate(val);}catch(e){}
  }
  return val;
}

function loadSettings(){
  // Load all saved settings
  var fields=['higgs-mode','higgs-api-key','higgs-model','higgs-duration',
    'grok-mode','grok-api-key','grok-model','grok-duration',
    'veo-mode','veo-api-key','veo-model','veo-duration'];
  fields.forEach(function(f){
    var el=document.getElementById(f);
    if(el){
      var val=getToolSetting(f);
      if(val)el.value=val;
    }
  });
  // Apply mode toggles
  var grokMode=getToolSetting('grok-mode')||'api';
  var veoMode=getToolSetting('veo-mode')||'api';
  switchToolMode('grok', grokMode);
  switchToolMode('veo', veoMode);
  // Restore API key values + show status
  var tools=['grok','veo','higgs','dalle'];
  tools.forEach(function(t){
    var key=getSecureApiKey(t)||getToolSetting(t+'-api-key');
    var input=document.getElementById(t+'-api-key');
    var statusEl=document.getElementById(t+'-key-status');
    if(input&&key)input.value=key;
    if(statusEl&&key){
      statusEl.textContent='✅ Key saved — ends in ...'+key.slice(-6);
      statusEl.style.color='var(--green)';
    } else if(statusEl){
      statusEl.textContent='⚠️ No API key saved yet';
      statusEl.style.color='var(--amber)';
    }
  });
}

function switchToolMode(tool, mode){
  saveToolSetting(tool+'-mode', mode);
  // Update button states
  var apiBtn=document.getElementById(tool+'-btn-api');
  var accBtn=document.getElementById(tool+'-btn-account');
  if(apiBtn){
    apiBtn.style.background=mode==='api'?'var(--yellow-dim)':'var(--bg3)';
    apiBtn.style.color=mode==='api'?'var(--yellow)':'var(--text3)';
    apiBtn.style.borderColor=mode==='api'?'var(--yellow)':'var(--border2)';
  }
  if(accBtn){
    accBtn.style.background=mode==='account'?'var(--yellow-dim)':'var(--bg3)';
    accBtn.style.color=mode==='account'?'var(--yellow)':'var(--text3)';
    accBtn.style.borderColor=mode==='account'?'var(--yellow)':'var(--border2)';
  }
  // Show/hide sections
  var apiSection=document.getElementById(tool+'-api-section');
  var accSection=document.getElementById(tool+'-account-section');
  if(apiSection)apiSection.style.display=mode==='api'?'block':'none';
  if(accSection)accSection.style.display=mode==='account'?'block':'none';
  // Also update generateWithTool to use new mode
  var modeEl=document.getElementById(tool+'-mode');
  if(modeEl)modeEl.value=mode;
}

function toggleToolMode(tool, mode){
  var apiField=document.getElementById(tool+'-api-field');
  if(apiField){
    apiField.style.display=mode==='api'?'block':'none';
    apiField.style.flex=mode==='api'?'1':'';
  }
  // Update select value
  var sel=document.getElementById(tool+'-mode');
  if(sel&&sel.value!==mode)sel.value=mode;
  // Save
  saveToolSetting(tool+'-mode',mode);
}

function testConnection(tool){
  var urls={
    higgsfield:'https://higgsfield.ai',
    grok:'https://x.ai/grok',
    veo:'https://aistudio.google.com'
  };
  var status=document.getElementById(tool.replace('higgsfield','higgs')+'-status');
  if(urls[tool]){
    window.open(urls[tool],'_blank');
    if(status)status.textContent='✓ Opened '+tool+' in new tab';
    if(status)status.style.color='var(--green)';
  }
}

// ═══════════════════════════════════════
// VIDEO/IMAGE GENERATION
// ═══════════════════════════════════════

function generateWithTool(tool, prompt, type){
  var mode=getToolSetting(tool+'-mode')||(tool==='higgsfield'?'account':'api');
  
  if(mode==='account'){
    // Copy prompt to clipboard
    navigator.clipboard.writeText(prompt).then(function(){
      showNotif('✓ Prompt copied! Opening '+tool+'...','success');
    }).catch(function(){
      showNotif('Opening '+tool+' — paste your prompt there','success');
    });
    // Open the right tool URL
    var urls={
      higgsfield:'https://higgsfield.ai/create',
      grok:'https://grok.com',
      veo:'https://flow.google.com/video'
    };
    setTimeout(function(){
      window.open(urls[tool]||'https://'+tool+'.ai','_blank');
    },300);
    return;
  }

  // API mode — check for key
  var apiKey=getToolSetting(tool+'-api-key')||getSecureApiKey(tool);
  if(!apiKey){
    showNotif('No API key for '+tool+' — set it in Settings!','error');
    setTimeout(function(){showPage('settings');},1500);
    return;
  }

  // Show loading
  showNotif('⚡ Generating with '+tool+'...','success');

  if(tool==='grok'){
    generateGrok(prompt, apiKey, type);
  } else if(tool==='veo'){
    generateVeo(prompt, apiKey, type);
  } else if(tool==='higgsfield'){
    generateHiggsfield(prompt, apiKey, type);
  }
}

// Higgsfield API mode
async function generateHiggsfield(prompt, apiKey, type){
  try{
    showNotif('⚡ Sending to Higgsfield API...','success');
    var res=await fetch('/api/media-generate',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({provider:'higgs',prompt:prompt,apiKey:apiKey,type:type,
        model:getToolSetting('higgs-model','soul-2'),
        duration:parseInt(getToolSetting('higgs-duration','4'))})
    });
    var d=await res.json();
    if(d.url){
      showNotif('✅ Generated! Opening output...','success');
      window.open(d.url,'_blank');
      // Auto-save to project
      if(currentProjectId){
        await sb.from('project_outputs').insert({
          project_id:currentProjectId,user_id:currentUser.id,
          url:d.url,type:type,label:'Higgsfield '+type
        });
        loadOutputs(currentProjectId);
      }
    } else if(d.status==='processing'){
      showNotif('⏳ Generating... Check Higgsfield in ~30 seconds','success');
    } else {
      showNotif('Error: '+(d.error||'Generation failed'),'error');
    }
  }catch(e){
    showNotif('Higgsfield error: '+e.message,'error');
  }
}

async function generateGrok(prompt, apiKey, type){
  try{
    showNotif('⚡ Grok generating (may take 30-60 sec)...','success');
    var model=getToolSetting('grok-model','grok-imagine-video-1.5-preview');
    var duration=parseInt(getToolSetting('grok-duration','8'));
    var res=await fetch('/api/media-generate',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({provider:'grok',prompt:prompt,apiKey:apiKey,model:model,duration:duration,type:type})
    });
    var d=await res.json();
    if(d.url){
      showNotif('✅ Grok video ready! Opening...','success');
      window.open(d.url,'_blank');
      // Auto-save output
      if(currentProjectId){
        await sb.from('project_outputs').insert({
          project_id:currentProjectId,user_id:currentUser.id,
          url:d.url,type:'video',label:'Grok video'
        });
        loadOutputs(currentProjectId);
      }
    } else if(d.status==='processing'){
      showNotif('⏳ Still generating — check back in 1 minute','success');
    } else {
      showNotif('Grok error: '+(d.error||'Failed'),'error');
    }
  }catch(e){
    showNotif('Grok error: '+e.message,'error');
  }
}

async function generateVeo(prompt, apiKey, type){
  try{
    showNotif('⚡ Veo generating (1-3 minutes)...','success');
    var model=getToolSetting('veo-model','veo-3');
    var duration=parseInt(getToolSetting('veo-duration','8'));
    var res=await fetch('/api/media-generate',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({provider:'veo',prompt:prompt,apiKey:apiKey,model:model,duration:duration,type:type})
    });
    var d=await res.json();
    if(d.url){
      showNotif('✅ Veo video ready! Opening...','success');
      window.open(d.url,'_blank');
      // Auto-save output
      if(currentProjectId){
        await sb.from('project_outputs').insert({
          project_id:currentProjectId,user_id:currentUser.id,
          url:d.url,type:'video',label:'Veo video'
        });
        loadOutputs(currentProjectId);
      }
    } else if(d.status==='processing'){
      showNotif('⏳ Veo is still processing — check Google AI Studio','success');
    } else {
      showNotif('Veo error: '+(d.error||'Failed'),'error');
    }
  }catch(e){
    showNotif('Veo error: '+e.message,'error');
  }
}

// Parse blueprint and extract scenes with prompts
function parseBlueprint(blueprintText){
  var scenes=[];

  // Clean a captured value: strip markdown (**, ▸, #), surrounding quotes, and labels.
  function cleanVal(s){
    if(!s) return '';
    s=s.replace(/\*\*/g,'').replace(/[▸►#]/g,'').trim();
    // If the label has a "(...)" qualifier before the colon we already skipped it in the regex.
    // Prefer text inside the first pair of double quotes (that's the real prompt).
    var q=s.match(/[\"\u201c]([^\"\u201d]+)[\"\u201d]/);
    if(q) return q[1].trim();
    return s.replace(/^["'\u201c\u201d\s:]+|["'\u201c\u201d\s]+$/g,'').trim();
  }

  // Grab the FIRST match of a label that may have an optional "(label)" before the colon.
  // e.g. "IMAGE PROMPT (PRIMARY — Woman):", "**IMAGE PROMPT:**", "VIDEO PROMPT:"
  function grab(block, label){
    // Matches:  LABEL: value  |  LABEL — value  |  LABEL (qualifier): value  |  **LABEL:** value
    // Optional (qualifier) in parens, then a separator (: or – or — or -), then the value.
    var re=new RegExp(label+'\\s*(?:\\([^)]*\\))?\\s*[:\\u2013\\u2014\\-]+\\s*\\**\\s*([^\\n]+)','i');
    var m=block.match(re);
    return m?cleanVal(m[1]):'';
  }

  var matches=blueprintText.match(/SCENE\s+\d+[^]*?(?=SCENE\s+\d+|(?:PRODUCTION|═{5}|$))/gi)||[];
  matches.forEach(function(block){
    var numMatch=block.match(/SCENE\s+(\d+)/i);
    var nameMatch=block.match(/SCENE\s+\d+\s*[-\u2014]\s*\**\s*([^\n(*]+)/i);
    var img=grab(block,'IMAGE PROMPT');
    var vid=grab(block,'VIDEO PROMPT');
    var vo=grab(block,'VOICEOVER');
    var vis=grab(block,'VISUAL');
    scenes.push({
      num:numMatch?numMatch[1]:'?',
      name:nameMatch?nameMatch[1].replace(/\*/g,'').trim():'Scene',
      imagePrompt:img,
      videoPrompt:vid,
      voiceover:vo,
      visual:vis
    });
  });
  return scenes;
}

function renderBlueprintScenes(blueprintText, containerId){
  var container=document.getElementById(containerId);
  if(!container)return;
  
  // Simple scene extraction
  var sceneBlocks=blueprintText.split(/SCENE\s+\d+/i).filter(function(b){return b.trim();});
  var sceneNums=blueprintText.match(/SCENE\s+(\d+)/gi)||[];
  
  if(!sceneBlocks.length){
    container.innerHTML='<div style="font-size:12px;color:var(--text3);padding:1rem">Blueprint rendered above. Use Copy buttons to grab prompts.</div>';
    return;
  }

  var html='';
  sceneBlocks.forEach(function(block, idx){
    var num=sceneNums[idx]?sceneNums[idx].replace(/SCENE\s+/i,''):(idx+1).toString();
    
    // Extract prompts
    var imgMatch=block.match(/IMAGE PROMPT[:\s]+([^\n\u25B8]+)/i);
    var vidMatch=block.match(/VIDEO PROMPT[:\s]+([^\n\u25B8]+)/i);
    var voMatch=block.match(/VOICEOVER[:\s]+"?([^\n"]+)"?/i);
    
    var imgPrompt=imgMatch?imgMatch[1].trim():'';
    var vidPrompt=vidMatch?vidMatch[1].trim():'';
    var vo=voMatch?voMatch[1].trim():'';
    
    if(!imgPrompt&&!vidPrompt)return;
    
    html+='<div style="background:var(--bg3);border:0.5px solid var(--border2);border-radius:10px;padding:12px;margin-bottom:8px">';
    html+='<div style="font-size:10px;font-weight:700;color:var(--yellow);margin-bottom:8px;text-transform:uppercase">Scene '+num+'</div>';
    
    if(vo){
      html+='<div style="font-size:11px;color:var(--text2);margin-bottom:8px;padding:7px 10px;background:var(--bg4);border-radius:6px;font-style:italic">&ldquo;'+vo.substring(0,120)+'&rdquo;</div>';
    }
    
    if(imgPrompt){
      html+='<div style="margin-bottom:8px">';
      html+='<div style="font-size:9px;color:var(--text3);font-weight:600;text-transform:uppercase;margin-bottom:4px">Image Prompt</div>';
      html+='<div style="font-size:11px;color:var(--text2);margin-bottom:5px">'+imgPrompt.substring(0,120)+'...</div>';
      html+='<div style="display:flex;gap:5px;flex-wrap:wrap">';
      html+='<button class="tool-btn higgs-btn" data-prompt="'+encodeURIComponent(imgPrompt)+'" data-type="image" style="font-size:10px;padding:3px 9px;background:var(--bg2);border:0.5px solid var(--border2);border-radius:5px;color:var(--text2);cursor:pointer">🎬 Higgsfield</button>';
      html+='<button class="copy-btn" data-prompt="'+encodeURIComponent(imgPrompt)+'" style="font-size:10px;padding:3px 9px;background:var(--bg2);border:0.5px solid var(--border3);border-radius:5px;color:var(--text3);cursor:pointer">📋 Copy</button>';
      html+='</div></div>';
    }
    
    if(vidPrompt){
      html+='<div>';
      html+='<div style="font-size:9px;color:var(--text3);font-weight:600;text-transform:uppercase;margin-bottom:4px">Video Prompt</div>';
      html+='<div style="font-size:11px;color:var(--text2);margin-bottom:5px">'+vidPrompt.substring(0,120)+'...</div>';
      html+='<div style="display:flex;gap:5px;flex-wrap:wrap">';
      html+='<button class="tool-btn higgs-btn" data-prompt="'+encodeURIComponent(vidPrompt)+'" data-type="video" style="font-size:10px;padding:3px 9px;background:var(--yellow-dim);border:0.5px solid rgba(var(--r-facc15),0.2);border-radius:5px;color:var(--yellow);cursor:pointer;font-weight:600">⚡ Higgsfield</button>';
      html+='<button class="tool-btn grok-btn" data-prompt="'+encodeURIComponent(vidPrompt)+'" data-type="video" style="font-size:10px;padding:3px 9px;background:var(--purple-dim);border:0.5px solid rgba(var(--r-7f77dd),0.2);border-radius:5px;color:var(--purple);cursor:pointer;font-weight:600">⚡ Grok</button>';
      html+='<button class="tool-btn veo-btn" data-prompt="'+encodeURIComponent(vidPrompt)+'" data-type="video" style="font-size:10px;padding:3px 9px;background:var(--amber-dim);border:0.5px solid rgba(var(--r-f59e0b),0.2);border-radius:5px;color:var(--amber);cursor:pointer;font-weight:600">⚡ Veo</button>';
      html+='<button class="copy-btn" data-prompt="'+encodeURIComponent(vidPrompt)+'" style="font-size:10px;padding:3px 9px;background:var(--bg2);border:0.5px solid var(--border3);border-radius:5px;color:var(--text3);cursor:pointer">📋 Copy</button>';
      html+='</div></div>';
    }
    
    html+='</div>';
  });
  
  container.innerHTML=html||'<div style="font-size:12px;color:var(--text3);padding:1rem">No scene prompts found.</div>';
  
  // Attach event listeners
  container.querySelectorAll('.higgs-btn').forEach(function(btn){
    btn.addEventListener('click',function(){
      generateWithTool('higgsfield',decodeURIComponent(this.dataset.prompt)+' 9:16 vertical',this.dataset.type);
    });
  });
  container.querySelectorAll('.grok-btn').forEach(function(btn){
    btn.addEventListener('click',function(){
      generateWithTool('grok',decodeURIComponent(this.dataset.prompt)+' 9:16 vertical',this.dataset.type);
    });
  });
  container.querySelectorAll('.veo-btn').forEach(function(btn){
    btn.addEventListener('click',function(){
      generateWithTool('veo',decodeURIComponent(this.dataset.prompt)+' 9:16 vertical',this.dataset.type);
    });
  });
  container.querySelectorAll('.copy-btn').forEach(function(btn){
    btn.addEventListener('click',function(){
      navigator.clipboard.writeText(decodeURIComponent(this.dataset.prompt));
      showNotif('Copied! ✓','success');
    });
  });
}


function showNotif(msg,type){
  const n=document.getElementById('notif');
  var clean=String(msg||'').replace(/^[\u2600-\u27BF\u2190-\u21FF\u2B00-\u2BFF\uD800-\uDFFF\s]+/,'').trim();
  var icons={
    success:'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><circle cx="12" cy="12" r="9"/><polyline points="8 12 11 15 16 9"/></svg>',
    error:'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="13"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
    '':'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><circle cx="12" cy="12" r="9"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>'
  };
  n.innerHTML=(icons[type]||icons[''])+'<span>'+escapeHtml(clean)+'</span>';
  n.className='notif show '+(type||'');
  setTimeout(()=>{n.className='notif';},3000);
}

sb.auth.getSession().then(({data})=>{
  if(data.session){currentUser=data.session.user;loadUserRole(currentUser);showApp();}
});
document.getElementById('project-modal').addEventListener('click',function(e){if(e.target===this)closeModal();});
// ═══════════════════════════════════════
// WORK LOG SYSTEM
// ═══════════════════════════════════════

var sessionTimer=null;

async function loadWorkLog(){
  if(!currentUser)return;
  // Update session banner
  var banner=document.getElementById('worklog-session-banner');
  var elapsedEl=document.getElementById('session-elapsed');
  if(banner){
    if(currentTimeInRecord){
      banner.style.display='flex';
      // Update elapsed every minute
      if(sessionTimer)clearInterval(sessionTimer);
      sessionTimer=setInterval(function(){
        if(elapsedEl)elapsedEl.textContent=getElapsed(currentTimeInRecord.time_in)+' elapsed';
      },60000);
      if(elapsedEl)elapsedEl.textContent=getElapsed(currentTimeInRecord.time_in)+' elapsed';
    } else {
      banner.style.display='none';
    }
  }
  await loadWorkLogTasks();
  await loadWorkLogProjectSelect();
  await loadWorkUpdates();
}

async function loadWorkLogTasks(){
  if(!currentUser)return;
  var el=document.getElementById('worklog-tasks');
  if(!el)return;
  // Get assigned tasks
  var{data:projects}=await sb.from('projects')
    .select('id,client_name,status,deadline,priority')
    .eq('assigned_to',currentUser.id)
    .neq('status','Approved / Done')
    .order('created_at',{ascending:false});
  var tasks=projects||[];
  if(!tasks.length){
    el.innerHTML='<div style="font-size:12px;color:var(--text3);padding:8px 0">No tasks assigned yet.</div>';
    return;
  }
  el.innerHTML=tasks.map(function(p){
    var deadline=p.deadline?getDeadlineStatus(p.deadline):'';
    var prioColor=p.priority==='urgent'?'var(--red)':p.priority==='normal'?'var(--amber)':'var(--text3)';
    return '<div style="display:flex;align-items:center;gap:10px;padding:10px 12px;background:var(--bg3);border:0.5px solid var(--border2);border-radius:var(--radius);margin-bottom:6px">'
      +'<div style="flex:1">'
      +'<div style="font-size:12px;font-weight:600;color:var(--text)">'+ctEsc(p.client_name)+'</div>'
      +'<div style="font-size:10px;color:var(--text3);margin-top:2px;display:flex;gap:8px;align-items:center">'
      +statusBadge(p.status)+' '+deadline
      +'</div></div>'
      +'<div style="display:flex;gap:6px">'
      +'<button data-pid="'+p.id+'" data-pname="'+ctEsc(p.client_name)+'" class="update-task-btn" style="font-size:10px;padding:3px 10px;background:var(--yellow-dim);border:0.5px solid rgba(var(--r-facc15),0.2);border-radius:4px;color:var(--yellow);cursor:pointer;font-weight:600">📝 Update</button>'
      +'<button data-pid="'+p.id+'" class="done-task-btn" style="font-size:10px;padding:3px 10px;background:var(--green-dim);border:0.5px solid rgba(var(--r-22c55e),0.2);border-radius:4px;color:var(--green);cursor:pointer;font-weight:600">✅ Done</button>'
      +'</div></div>';
  }).join('');
  // Attach handlers
  el.querySelectorAll('.update-task-btn').forEach(function(btn){
    btn.addEventListener('click',function(){
      document.getElementById('worklog-project-select').value=this.dataset.pid;
      document.getElementById('worklog-update-text').focus();
      document.getElementById('worklog-update-text').scrollIntoView({behavior:'smooth'});
    });
  });
  el.querySelectorAll('.done-task-btn').forEach(function(btn){
    btn.addEventListener('click',function(){markTaskDoneFromLog(this.dataset.pid);});
  });
}

async function loadWorkLogProjectSelect(){
  var sel=document.getElementById('worklog-project-select');
  if(!sel)return;
  var{data}=await sb.from('projects').select('id,client_name')
    .eq('assigned_to',currentUser.id).neq('status','Approved / Done');
  sel.innerHTML=(data||[]).map(function(p){
    return '<option value="'+p.id+'">'+ctEsc(p.client_name)+'</option>';
  }).join('');
}

async function loadWorkUpdates(){
  var el=document.getElementById('worklog-updates-list');
  if(!el)return;
  var today=new Date().toISOString().slice(0,10);
  var{data}=await withNames(sb.from('work_updates')
    .select('*')
    .eq('user_id',currentUser.id)
    .gte('created_at',today+'T00:00:00')
    .order('created_at',{ascending:false}),'projects','client_name','project_id');
  var updates=data||[];
  if(!updates.length){
    el.innerHTML='<div style="font-size:12px;color:var(--text3);padding:8px 0">No updates yet today.</div>';
    return;
  }
  var statusColors={'in-progress':'var(--amber)','done':'var(--green)','blocked':'var(--red)','review':'var(--purple)'};
  var statusIcons={'in-progress':'🔄','done':'✅','blocked':'🚫','review':'👀'};
  el.innerHTML=updates.map(function(u){
    var time=new Date(u.created_at).toLocaleTimeString('en-PH',{hour:'2-digit',minute:'2-digit'});
    var color=statusColors[u.status]||'var(--text2)';
    var icon=statusIcons[u.status]||'📝';
    var eta=u.eta?'<span style="font-size:9px;color:var(--purple)">ETA: '+u.eta+'</span>':'';
    return '<div style="padding:10px 12px;background:var(--bg3);border:0.5px solid var(--border2);border-left:2px solid '+color+';border-radius:var(--radius);margin-bottom:6px">'
      +'<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px">'
      +'<div style="font-size:11px;font-weight:600;color:'+color+'">'+icon+' '+ctEsc(u.projects?.client_name||'Project')+'</div>'
      +'<div style="display:flex;gap:8px;align-items:center">'+eta+'<span style="font-size:10px;color:var(--text3)">'+time+'</span></div>'
      +'</div>'
      +'<div style="font-size:12px;color:var(--text2)">'+ctEsc(u.notes)+'</div>'
      +'</div>';
  }).join('');
}

async function submitWorkUpdate(){
  var projectId=document.getElementById('worklog-project-select')?.value;
  var status=document.getElementById('worklog-status-select')?.value||'in-progress';
  var notes=document.getElementById('worklog-update-text')?.value?.trim();
  var eta=document.getElementById('worklog-eta')?.value||null;
  if(!notes){showNotif('Add a note first','error');return;}
  if(!projectId){showNotif('Select a project','error');return;}
  var{error}=await sb.from('work_updates').insert({
    user_id:currentUser.id,
    project_id:projectId,
    status:status,
    notes:notes,
    eta:eta
  });
  if(error){showNotif('Error: '+error.message,'error');return;}
  // Update project status if done
  if(status==='done'){
    await sb.from('projects').update({status:'Approved / Done',updated_at:new Date().toISOString()}).eq('id',projectId);
  } else if(status==='in-progress'){
    await sb.from('projects').update({status:'In Production',updated_at:new Date().toISOString()}).eq('id',projectId);
  } else if(status==='review'){
    await sb.from('projects').update({status:'Ready for Editor',updated_at:new Date().toISOString()}).eq('id',projectId);
  }
  document.getElementById('worklog-update-text').value='';
  document.getElementById('worklog-eta').value='';
  showNotif('Update submitted! ✓','success');
  logActivity('WORK_UPDATE',notes.substring(0,50));
  // Notify admin
  await sb.from('notifications').insert({
    user_id:null,message:'Work update: '+notes.substring(0,60),
    type:'work_update',is_read:false
  }).then(function(){},function(){});
  loadWorkUpdates();
  loadWorkLogTasks();
}

async function markTaskDoneFromLog(projectId){
  await sb.from('projects').update({status:'Approved / Done',updated_at:new Date().toISOString()}).eq('id',projectId);
  showNotif('Task marked done! ✓','success');
  logActivity('TASK_DONE','Project completed');
  loadWorkLog();
}


// ═══════════════════════════════════════
// ATTENDANCE / TIME-IN SYSTEM
// ═══════════════════════════════════════

var currentTimeInRecord=null;

async function initTimeInSystem(){
  if(!currentUser)return;
  var today=new Date().toISOString().slice(0,10);
  var{data}=await sb.from('attendance')
    .select('*').eq('user_id',currentUser.id)
    .eq('date',today).is('time_out',null).maybeSingle();
  currentTimeInRecord=data;
  updateTimeInUI();
  // Load active now for dashboard
  loadActiveNow();
}

function updateTimeInUI(){
  var btn=document.getElementById('timein-btn');
  var status=document.getElementById('timein-status');
  if(!btn)return;
  if(currentTimeInRecord){
    btn.style.background='var(--red-dim)';
    btn.style.color='var(--red)';
    btn.style.borderColor='rgba(var(--r-ef4444),0.3)';
    btn.textContent='🔴 Time Out';
    btn.onclick=openTimeOutModal;
    var timeIn=new Date(currentTimeInRecord.time_in).toLocaleTimeString('en-PH',{hour:'2-digit',minute:'2-digit'});
    var elapsed=getElapsed(currentTimeInRecord.time_in);
    if(status)status.innerHTML='Timed in: <strong style="color:var(--green)">'+timeIn+'</strong><br>'+elapsed+' elapsed';
  } else {
    btn.style.background='var(--green-dim)';
    btn.style.color='var(--green)';
    btn.style.borderColor='rgba(var(--r-22c55e),0.3)';
    btn.textContent='🟢 Time In';
    btn.onclick=openTimeInModal;
    if(status)status.textContent='';
  }
}

function getElapsed(timeIn){
  var ms=Date.now()-new Date(timeIn).getTime();
  var h=Math.floor(ms/(1000*60*60));
  var m=Math.floor((ms%(1000*60*60))/(1000*60));
  return h+'h '+m+'m';
}

async function openTimeInModal(){
  // Load assigned tasks
  var{data:projects}=await sb.from('projects')
    .select('id,client_name,status,business_type')
    .eq('assigned_to',currentUser.id)
    .neq('status','Approved / Done')
    .order('created_at',{ascending:false});
  var tasks=projects||[];
  var listEl=document.getElementById('timein-task-list');
  if(listEl){
    listEl.innerHTML=tasks.length?tasks.map(function(p){
      return '<label style="display:flex;align-items:center;gap:10px;padding:8px 10px;background:var(--bg3);border:0.5px solid var(--border2);border-radius:var(--radius);margin-bottom:6px;cursor:pointer">'
        +'<input type="checkbox" value="'+p.id+'" class="task-checkbox" style="width:14px;height:14px;accent-color:var(--yellow);cursor:pointer"/>'
        +'<div><div style="font-size:12px;color:var(--text);font-weight:500">'+ctEsc(p.client_name)+'</div>'
        +'<div style="font-size:10px;color:var(--text3)">'+p.status+' · '+ctEsc(p.business_type)+'</div></div>'
        +'</label>';
    }).join(''):'<div style="font-size:12px;color:var(--text3);padding:8px">No assigned tasks — admin will assign shortly.</div>';
  }
  var modal=document.getElementById('timein-modal');
  if(modal)modal.style.display='flex';
}

async function confirmTimeIn(){
  var now=new Date();
  var today=now.toISOString().slice(0,10);
  // Get selected tasks
  var selectedTasks=[];
  document.querySelectorAll('.task-checkbox:checked').forEach(function(cb){
    selectedTasks.push(cb.value);
  });
  var notes=document.getElementById('timein-notes')?.value||'';
  var{data,error}=await sb.from('attendance').insert({
    user_id:currentUser.id,
    date:today,
    time_in:now.toISOString(),
    status:'present',
    tasks:JSON.stringify(selectedTasks),
    notes:notes
  }).select().maybeSingle();
  if(error){showNotif('Error: '+error.message,'error');return;}
  currentTimeInRecord=data;
  // Update task statuses to in-progress
  for(var i=0;i<selectedTasks.length;i++){
    await sb.from('projects').update({status:'In Production',updated_at:now.toISOString()}).eq('id',selectedTasks[i]);
  }
  var modal=document.getElementById('timein-modal');
  if(modal)modal.style.display='none';
  updateTimeInUI();
  var timeStr=now.toLocaleTimeString('en-PH',{hour:'2-digit',minute:'2-digit'});
  showNotif('Timed in at '+timeStr+'! '+selectedTasks.length+' task(s) active ✓','success');
  logActivity('TIME_IN','Time in: '+timeStr+' | Tasks: '+selectedTasks.length);
  loadActiveNow();
}

async function openTimeOutModal(){
  if(!currentTimeInRecord)return;
  var timeIn=new Date(currentTimeInRecord.time_in);
  var elapsed=getElapsed(currentTimeInRecord.time_in);
  var timeInStr=timeIn.toLocaleTimeString('en-PH',{hour:'2-digit',minute:'2-digit'});
  // Load tasks worked on
  var tasks=[];
  try{tasks=JSON.parse(currentTimeInRecord.tasks||'[]');}catch(e){}
  var taskDetails='';
  if(tasks.length){
    var{data}=await sb.from('projects').select('client_name,status').in('id',tasks);
    taskDetails=(data||[]).map(function(p){return '• '+ctEsc(p.client_name)+' ('+p.status+')'}).join('<br>');
  }
  var summaryEl=document.getElementById('timeout-summary');
  if(summaryEl){
    summaryEl.innerHTML='<div style="margin-bottom:6px"><span style="color:var(--text3)">Time in:</span> <strong>'+timeInStr+'</strong></div>'
      +'<div style="margin-bottom:6px"><span style="color:var(--text3)">Duration:</span> <strong style="color:var(--yellow)">'+elapsed+'</strong></div>'
      +(taskDetails?'<div style="color:var(--text3);font-size:10px;margin-top:6px">Tasks:<br>'+taskDetails+'</div>':'');
  }
  var modal=document.getElementById('timeout-modal');
  if(modal)modal.style.display='flex';
}

async function confirmTimeOut(){
  if(!currentTimeInRecord)return;
  var now=new Date();
  var durationMs=now-new Date(currentTimeInRecord.time_in);
  var durationMins=Math.floor(durationMs/(1000*60));
  var notes=document.getElementById('timeout-notes')?.value||'';
  await sb.from('attendance').update({
    time_out:now.toISOString(),
    duration_minutes:durationMins,
    end_notes:notes
  }).eq('id',currentTimeInRecord.id);
  var modal=document.getElementById('timeout-modal');
  if(modal)modal.style.display='none';
  var h=Math.floor(durationMins/60);var m=durationMins%60;
  showNotif('Timed out! Duration: '+h+'h '+m+'m ✓','success');
  logActivity('TIME_OUT','Duration: '+h+'h '+m+'m');
  currentTimeInRecord=null;
  updateTimeInUI();
  loadActiveNow();
}

// Handle old time in button
async function handleTimeIn(){openTimeInModal();}
async function handleTimeOut(){openTimeOutModal();}

// ACTIVE NOW - show who is currently timed in
async function loadActiveNow(){
  var el=document.getElementById('active-now-list');
  if(!el)return;
  var today=new Date().toISOString().slice(0,10);
  var{data}=await withNames(sb.from('attendance')
    .select('*')
    .eq('date',today).is('time_out',null)
    .order('time_in',{ascending:true}));
  var active=data||[];
  if(!active.length){
    el.innerHTML='<div style="font-size:11px;color:var(--text3);padding:6px 0">No one timed in yet today.</div>';
    return;
  }
  el.innerHTML=active.map(function(r){
    var name=r.profiles?.name||r.profiles?.email||'?';
    var initial=name[0].toUpperCase();
    var timeIn=new Date(r.time_in).toLocaleTimeString('en-PH',{hour:'2-digit',minute:'2-digit'});
    var elapsed=getElapsed(r.time_in);
    var tasks=[];
    try{tasks=JSON.parse(r.tasks||'[]');}catch(e){}
    return '<div style="background:var(--bg3);border:0.5px solid var(--green-dim);border-left:2px solid var(--green);border-radius:var(--radius-lg);padding:10px 14px;display:flex;align-items:center;gap:10px;min-width:200px">'
      +'<div style="position:relative">'
      +'<div style="width:32px;height:32px;border-radius:50%;background:var(--yellow-dim);border:1.5px solid var(--yellow);display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;color:var(--yellow)">'+initial+'</div>'
      +'<div style="position:absolute;bottom:0;right:0;width:10px;height:10px;background:var(--green);border-radius:50%;border:1.5px solid var(--bg3)"></div>'
      +'</div>'
      +'<div>'
      +'<div style="font-size:12px;font-weight:600;color:var(--text)">'+name+'</div>'
      +'<div style="font-size:10px;color:var(--text3)">In since '+timeIn+' · '+elapsed+'</div>'
      +(tasks.length?'<div style="font-size:9px;color:var(--green);margin-top:2px">'+tasks.length+' task(s) active</div>':'')
      +'</div></div>';
  }).join('');
}

async function loadAttendance(){
  var dateFilter=document.getElementById('attendance-date')?.value||new Date().toISOString().slice(0,10);
  var editorFilter=document.getElementById('attendance-editor-filter')?.value||'';
  var{data:editors}=await sb.from('profiles').select('id,name,email').eq('role','editor').order('name');
  var filterEl=document.getElementById('attendance-editor-filter');
  if(filterEl&&filterEl.options.length<=1){
    (editors||[]).forEach(function(e){
      var opt=document.createElement('option');
      opt.value=e.id;opt.textContent=e.name||e.email;
      filterEl.appendChild(opt);
    });
  }
  var query=sb.from('attendance').select('*').eq('date',dateFilter).order('time_in',{ascending:true});
  if(editorFilter)query=query.eq('user_id',editorFilter);
  var{data}=await withNames(query);
  var records=data||[];
  var statsEl=document.getElementById('attendance-stats');
  if(statsEl){
    var present=records.length;
    var timedOut=records.filter(function(r){return r.time_out;}).length;
    var avgDur=records.filter(function(r){return r.duration_minutes;});
    var avgMins=avgDur.length?Math.round(avgDur.reduce(function(a,r){return a+r.duration_minutes;},0)/avgDur.length):0;
    statsEl.innerHTML=
      '<div class="stat-card c-green"><div class="stat-label">Present</div><div class="stat-val" style="color:var(--green)">'+present+'</div></div>'
      +'<div class="stat-card c-yellow"><div class="stat-label">Timed out</div><div class="stat-val">'+timedOut+'</div></div>'
      +'<div class="stat-card c-purple"><div class="stat-label">Still in</div><div class="stat-val" style="color:var(--purple)">'+(present-timedOut)+'</div></div>'
      +'<div class="stat-card c-amber"><div class="stat-label">Avg hours</div><div class="stat-val" style="color:var(--amber)">'+Math.floor(avgMins/60)+'h '+(avgMins%60)+'m</div></div>';
  }
  var bodyEl=document.getElementById('attendance-body');
  if(!bodyEl)return;
  if(!records.length){bodyEl.innerHTML='<div class="table-empty"><div class="table-empty-icon">🕐</div>No attendance records for this date.</div>';return;}
  bodyEl.innerHTML=records.map(function(r){
    var name=r.profiles?.name||r.profiles?.email||'Unknown';
    var timeIn=r.time_in?new Date(r.time_in).toLocaleTimeString('en-PH',{hour:'2-digit',minute:'2-digit'}):'—';
    var timeOut=r.time_out?new Date(r.time_out).toLocaleTimeString('en-PH',{hour:'2-digit',minute:'2-digit'}):'—';
    var dur=r.duration_minutes?Math.floor(r.duration_minutes/60)+'h '+(r.duration_minutes%60)+'m':'🟢 Still in';
    var tasks=[];try{tasks=JSON.parse(r.tasks||'[]');}catch(e){}
    var isLate=r.time_in&&new Date(r.time_in).getHours()>=9;
    var timeInDisplay=timeIn+(isLate?' <span style="font-size:9px;color:var(--amber);font-weight:600">Late</span>':'');
    return '<div class="table-row" style="grid-template-columns:1.5fr 0.8fr 1fr 1fr 1fr 1fr;cursor:pointer" data-rid="'+r.id+'" class2="att-row">'
      +'<div><div class="row-name">'+ctEsc(name)+'</div>'+(tasks.length?'<div class="row-sub">'+tasks.length+' task(s)</div>':'')+'</div>'
      +'<div class="row-date">'+r.date+'</div>'
      +'<div style="font-size:12px">'+timeInDisplay+'</div>'
      +'<div style="font-size:12px;color:var(--text2)">'+timeOut+'</div>'
      +'<div style="font-size:12px;color:var(--yellow);font-weight:600">'+dur+'</div>'
      +'<div>'+(r.time_out?'<span style="font-size:10px;padding:2px 8px;border-radius:20px;background:var(--bg4);color:var(--text3)">Done</span>':'<span style="font-size:10px;padding:2px 8px;border-radius:20px;background:var(--green-dim);color:var(--green);font-weight:600">🟢 Active</span>')+'</div>'
      +'</div>';
  }).join('');
}

async function showAttendanceDetail(recordId){
  var{data}=await withNames(sb.from('attendance').select('*').eq('id',recordId).maybeSingle());
  if(!data)return;
  var name=data.profiles?.name||data.profiles?.email||'Unknown';
  var tasks=[];try{tasks=JSON.parse(data.tasks||'[]');}catch(e){}
  var taskDetails='No tasks selected';
  if(tasks.length){
    var{data:projs}=await sb.from('projects').select('client_name,status').in('id',tasks);
    taskDetails=(projs||[]).map(function(p){return '• '+p.client_name+' ('+p.status+')';}).join('\n');
  }
  var timeIn=new Date(data.time_in).toLocaleTimeString('en-PH',{hour:'2-digit',minute:'2-digit'});
  var timeOut=data.time_out?new Date(data.time_out).toLocaleTimeString('en-PH',{hour:'2-digit',minute:'2-digit'}):'Still in';
  var msg=name+" — "+data.date+"\n";
  msg+="Time In: "+timeIn+"\n";
  msg+="Time Out: "+timeOut+"\n";
  msg+="Duration: "+dur+"\n";
  msg+="\nTasks:\n"+taskDetails;
  if(data.notes)msg+="\n\nPlan:\n"+data.notes;
  if(data.end_notes)msg+="\n\nEnd of day:\n"+data.end_notes;
  alert(msg);
}

function exportAttendanceCSV(){
  var rows=document.querySelectorAll('#attendance-body .table-row');
  var csvRows=['"Editor","Date","Time In","Time Out","Duration","Status"'];
  rows.forEach(function(row){
    var cells=row.querySelectorAll('div:not(div div)');
    var vals=[];
    cells.forEach(function(c,i){if(i<6)vals.push('"'+c.textContent.trim().replace(/"/g,'""')+'"');});
    if(vals.length)csvRows.push(vals.join(','));
  });
  var blob=new Blob([csvRows.join('\n')],{type:'text/csv'});
  var a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download='attendance-'+new Date().toISOString().slice(0,10)+'.csv';
  a.click();
  showNotif('Exported! ✓','success');
}



// ═══════════════════════════════════════
// CLIENTS
// ═══════════════════════════════════════
async function loadClients(){
  var{data}=await sb.from('profiles').select('*').eq('role','client').order('created_at',{ascending:false});
  var clients=data||[];
  var statsEl=document.getElementById('clients-stats');
  if(statsEl){
    var paid=clients.filter(function(c){return c.payment_status==='paid';}).length;
    var unpaid=clients.filter(function(c){return c.payment_status==='unpaid';}).length;
    var overdue=clients.filter(function(c){return c.payment_status==='overdue';}).length;
    statsEl.innerHTML='<div class="stat-card c-yellow"><div class="stat-label">Total clients</div><div class="stat-val">'+clients.length+'</div></div>'
      +'<div class="stat-card c-green"><div class="stat-label">Paid</div><div class="stat-val" style="color:var(--green)">'+paid+'</div></div>'
      +'<div class="stat-card c-red"><div class="stat-label">Unpaid</div><div class="stat-val" style="color:var(--red)">'+unpaid+'</div></div>'
      +'<div class="stat-card c-amber"><div class="stat-label">Overdue</div><div class="stat-val" style="color:var(--amber)">'+overdue+'</div></div>';
  }
  var badge=document.getElementById('clients-badge');
  if(badge){badge.textContent=clients.length;badge.style.display=clients.length>0?'':'none';}
  document.getElementById('clients-body').innerHTML=clients.length?clients.map(function(c){
    var payColor=c.payment_status==='paid'?'var(--green)':c.payment_status==='overdue'?'var(--red)':'var(--amber)';
    var payIcon=c.payment_status==='paid'?'✅':c.payment_status==='overdue'?'⚠️':'❌';
    return '<div class="table-row" style="grid-template-columns:2fr 1.5fr 1fr 1fr 1fr 100px">'
      +'<div><div class="row-name">'+ctEsc(c.name||'—')+'</div><div class="row-sub">'+ctEsc(c.company)+'</div></div>'
      +'<div><div class="row-meta" style="font-size:11px">'+(c.email||'')+'</div><div class="row-sub">'+(c.phone||'')+'</div></div>'
      +'<div class="row-meta">'+(c.plan||'basic')+'</div>'
      +'<div><span style="font-size:10px;color:'+payColor+';font-weight:600">'+payIcon+' '+(c.payment_status||'unpaid')+'</span></div>'
      +'<div class="row-date">'+(c.payment_due||'—')+'</div>'
      +'<div><button onclick="deleteClient(\''+c.id+'\')" class="ghost-btn" style="font-size:10px;padding:3px 8px;color:var(--red);border-color:rgba(var(--r-ef4444),0.2)">Remove</button></div>'
      +'</div>';
  }).join(''):'<div class="table-empty"><div class="table-empty-icon">👥</div>No clients yet.</div>';
}

async function addClient(){
  var name=document.getElementById('new-client-name')?.value?.trim();
  var company=document.getElementById('new-client-company')?.value?.trim();
  var email=document.getElementById('new-client-email')?.value?.trim();
  var phone=document.getElementById('new-client-phone')?.value?.trim();
  var pass=document.getElementById('new-client-pass')?.value;
  var plan=document.getElementById('new-client-plan')?.value||'basic';
  var due=document.getElementById('new-client-due')?.value||null;
  var payment=document.getElementById('new-client-payment')?.value||'unpaid';
  if(!name||!email||!pass){showNotif('Fill in name, email, password','error');return;}
  if(pass.length<6){showNotif('Password min 6 characters','error');return;}
  var btn=document.getElementById('add-client-btn');
  btn.disabled=true;btn.textContent='Adding...';
  var{data,error}=await sb.rpc('create_user_with_profile',{user_email:email,user_password:pass,user_name:name,user_role:'client'});
  if(error||!data?.success){showNotif('Error: '+(error?.message||'Failed'),'error');btn.disabled=false;btn.textContent='Add client';return;}
  if(data.user_id){await sb.from('profiles').update({company:company,phone:phone,plan:plan,payment_due:due,payment_status:payment}).eq('id',data.user_id);}
  showNotif('Client added! ✓','success');
  ['new-client-name','new-client-company','new-client-email','new-client-phone','new-client-pass'].forEach(function(id){var el=document.getElementById(id);if(el)el.value='';});
  btn.disabled=false;btn.textContent='Add client';
  loadClients();
}

async function deleteClient(id){
  if(!confirm('Remove this client?'))return;
  await sb.from('profiles').delete().eq('id',id);
  showNotif('Client removed','success');loadClients();
}

function filterClients(){
  var q=(document.getElementById('search-clients')?.value||'').toLowerCase();
  var pay=document.getElementById('filter-payment')?.value||'';
  document.querySelectorAll('#clients-body .table-row').forEach(function(row){
    var text=row.textContent.toLowerCase();
    row.style.display=(!q||text.includes(q))&&(!pay||text.includes(pay))?'':'none';
  });
}

// ═══════════════════════════════════════
// ACTIVITY LOG
// ═══════════════════════════════════════
async function loadActivityLog(){
  var from=document.getElementById('activity-date-from')?.value||'';
  var to=document.getElementById('activity-date-to')?.value||'';
  var query=sb.from('activity_logs').select('*').order('created_at',{ascending:false}).limit(100);
  if(from)query=query.gte('created_at',from+'T00:00:00');
  if(to)query=query.lte('created_at',to+'T23:59:59');
  var{data}=await withNames(query);
  var records=data||[];
  var bodyEl=document.getElementById('activity-log-body');
  if(!bodyEl)return;
  if(!records.length){bodyEl.innerHTML='<div class="table-empty"><div class="table-empty-icon">📋</div>No activity yet.</div>';return;}
  var actionColor={LOGIN:'var(--green)',TIME_IN:'var(--green)',TIME_OUT:'var(--red)',OUTPUT_ADDED:'var(--amber)',API_KEY_UPDATED:'var(--purple)',AVATAR_GENERATED:'var(--purple)',WORK_UPDATE:'var(--amber)',PROJECT_COMPLETED:'var(--h-4caf50)'};
  bodyEl.innerHTML=records.map(function(r){
    var name=r.profiles?.name||r.profiles?.email||'System';
    var time=new Date(r.created_at).toLocaleString('en-PH',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
    var color=actionColor[r.action]||'var(--text2)';
    return '<div class="table-row" style="grid-template-columns:1.5fr 1fr 2fr 1fr">'
      +'<div class="row-meta">'+ctEsc(name)+'</div>'
      +'<div><span style="font-size:10px;color:'+color+';font-weight:600;background:var(--bg3);padding:2px 8px;border-radius:20px">'+ctEsc(r.action)+'</span></div>'
      +'<div style="font-size:11px;color:var(--text3)">'+ctEsc(r.details||'—')+'</div>'
      +'<div class="row-date">'+time+'</div>'
      +'</div>';
  }).join('');
}

// ═══════════════════════════════════════
// REVISIONS
// ═══════════════════════════════════════
async function loadRevisions(projectId){
  var{data}=await withNames(sb.from('project_revisions').select('*').eq('project_id',projectId).order('created_at',{ascending:false}));
  var revisions=data||[];
  var badge=document.getElementById('revision-count-badge');
  if(badge)badge.textContent=revisions.length;
  var el=document.getElementById('modal-revisions');
  if(!el)return;
  if(!revisions.length){el.innerHTML='<div style="font-size:11px;color:var(--text3);padding:4px 0">No revisions yet.</div>';return;}
  el.innerHTML=revisions.map(function(r){
    var time=new Date(r.created_at).toLocaleDateString('en-PH',{month:'short',day:'numeric'});
    var doneBtn=r.is_done?'<span style="font-size:9px;color:var(--green);padding:1px 6px;border-radius:3px;background:var(--green-dim)">✓ Done</span>':'<button onclick="markRevisionDone(\''+r.id+'\')" style="font-size:9px;padding:1px 8px;background:var(--green-dim);color:var(--green);border:none;border-radius:3px;cursor:pointer">✓ Done</button>';
    return '<div style="padding:7px 10px;background:var(--bg3);border:0.5px solid '+(r.is_done?'var(--border2)':'rgba(var(--r-f59e0b),0.2)')+';border-radius:var(--radius);margin-bottom:4px;display:flex;align-items:flex-start;gap:8px">'
      +'<div style="flex:1"><div style="font-size:11px;color:'+(r.is_done?'var(--text3)':'var(--text2)')+';'+(r.is_done?'text-decoration:line-through':'')+'">'+ctEsc(r.description)+'</div>'
      +'<div style="font-size:9px;color:var(--text3);margin-top:2px">'+ctEsc(r.profiles?.name||r.profiles?.email||'?')+' · '+time+'</div></div>'
      +doneBtn+'</div>';
  }).join('');
}

async function addRevision(){
  if(!currentProjectId)return;
  var input=document.getElementById('revision-input');
  var desc=input?.value?.trim();
  if(!desc){showNotif('Describe the revision','error');return;}
  await sb.from('project_revisions').insert({project_id:currentProjectId,user_id:currentUser.id,description:desc,is_done:false});
  input.value='';
  showNotif('Revision requested ✓','success');
  loadRevisions(currentProjectId);
}

async function markRevisionDone(id){
  await sb.from('project_revisions').update({is_done:true}).eq('id',id);
  loadRevisions(currentProjectId);
  showNotif('Revision done ✓','success');
}

// ═══════════════════════════════════════
// EDITOR PERFORMANCE
// ═══════════════════════════════════════
async function loadEditorPerformance(){
  var{data:editors}=await sb.from('profiles').select('id,name,email').eq('role','editor');
  var results=[];
  for(var i=0;i<(editors||[]).length;i++){
    var e=editors[i];
    var{data:projects}=await sb.from('projects').select('*').eq('assigned_to',e.id);
    var all=projects||[];
    var done=all.filter(function(p){return p.status==='Approved / Done';});
    var onTime=done.filter(function(p){return !p.deadline||new Date(p.updated_at)<=new Date(p.deadline);}).length;
    var onTimeRate=done.length?Math.round((onTime/done.length)*100):0;
    var score=Math.min(100,Math.round((done.length*20)+(onTimeRate*0.5)));
    var totalDays=done.reduce(function(acc,p){return acc+Math.round((new Date(p.updated_at)-new Date(p.created_at))/(1000*60*60*24));},0);
    var avgTurnaround=done.length?Math.round(totalDays/done.length):0;
    results.push({editor:e,score:score,onTimeRate:onTimeRate,avgTurnaround:avgTurnaround});
  }
  return results;
}

function scoreColor(score){
  if(score>=80)return'var(--green)';
  if(score>=50)return'var(--amber)';
  return'var(--red)';
}

// ═══════════════════════════════════════
// CLIENT DASHBOARD
// ═══════════════════════════════════════
async function loadClientDashboard(){
  if(!currentUser)return;
  renderClientOnbView();
  var{data:projects}=await sb.from('projects').select('*').eq('created_by',currentUser.id).order('created_at',{ascending:false});
  var all=projects||[];
  var statsEl=document.getElementById('client-stats');
  if(statsEl){
    statsEl.innerHTML='<div class="stat-card c-yellow"><div class="stat-label">My projects</div><div class="stat-val">'+all.length+'</div></div>'
      +'<div class="stat-card c-green"><div class="stat-label">Completed</div><div class="stat-val" style="color:var(--green)">'+all.filter(function(p){return p.status==='Approved / Done';}).length+'</div></div>'
      +'<div class="stat-card c-amber"><div class="stat-label">In progress</div><div class="stat-val" style="color:var(--amber)">'+all.filter(function(p){return p.status==='In Production';}).length+'</div></div>'
      +'<div class="stat-card c-purple"><div class="stat-label">Ready</div><div class="stat-val" style="color:var(--purple)">'+all.filter(function(p){return p.status==='Ready for Editor';}).length+'</div></div>';
  }
  var bodyEl=document.getElementById('client-projects-body');
  if(bodyEl){bodyEl.innerHTML=all.length?all.map(function(p){return '<div class="editor-card"><div class="editor-card-top"><div><div class="editor-card-name">'+ctEsc(p.client_name)+'</div><div class="editor-card-meta">'+fmtDate(p.created_at)+' · '+ctEsc(p.video_size)+'</div></div>'+statusBadge(p.status)+'</div></div>';}).join(''):'<div class="table-empty"><div class="table-empty-icon">📋</div>No projects yet.</div>';}
}

async function submitClientBrief(){
  var brief=document.getElementById('client-brief-input')?.value?.trim();
  if(!brief){showNotif('Please describe your project first','error');return;}
  var btn=document.getElementById('client-submit-btn');
  var status=document.getElementById('client-submit-status');
  btn.disabled=true;if(status)status.textContent='⚡ Generating blueprint...';
  try{
    var res=await apiFetch('/api/generate',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({model:'claude-sonnet-4-6',max_tokens:3000,
        system:'You are an expert video ad blueprint generator for Filipino businesses.',
        messages:[{role:'user',content:brief}]})});
    var d=await res.json();
    var blueprint=d.content?.map(function(i){return i.text||'';}).join('')||'';
    if(blueprint){
      await sb.from('projects').insert({client_name:currentUser.email,blueprint:blueprint,status:'New Input',created_by:currentUser.id,
        video_size:document.getElementById('client-size')?.value||'9:16 Vertical',
        language:document.getElementById('client-lang')?.value||'Taglish'});
      showNotif('Brief submitted! ✓','success');
      document.getElementById('client-brief-input').value='';
      loadClientDashboard();
    }
  }catch(e){showNotif('Error: '+e.message,'error');}
  btn.disabled=false;if(status)status.textContent='';
}

// ═══════════════════════════════════════
// AUTOMATION — PHASE 3 VIDEO (per scene, editor picks model)
// ═══════════════════════════════════════

// Override renderAutomationScenes to include video generation per scene
function renderAutomationScenes(){
  var grid=document.getElementById('auto-scenes-grid');
  if(!grid)return;
  var videoSize=autoProject?.video_size||'9:16';
  var isSquare=videoSize.includes('1:1');
  var sizeLabel=isSquare?'1:1':'9:16';
  var dalleSize=isSquare?'1024x1024':'1024x1536';

  grid.innerHTML=autoScenes.map(function(s,i){
    var aspectStyle=isSquare?'aspect-ratio:1/1':'aspect-ratio:9/16';
    return '<div style="background:var(--bg3);border:0.5px solid var(--border2);border-radius:var(--radius);overflow:hidden" id="scene-card-'+i+'">'
      +'<div style="'+aspectStyle+';background:var(--bg4);display:flex;align-items:center;justify-content:center;position:relative;max-height:200px" id="scene-img-container-'+i+'">'
      +'<div style="font-size:10px;color:var(--text3);text-align:center;padding:8px">Scene '+s.num+'<br><span style="font-size:9px;color:var(--yellow)">'+sizeLabel+'</span></div>'
      +'</div>'
      +'<div style="padding:8px">'
      +'<div style="font-size:9px;color:var(--text3);margin-bottom:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+(s.voiceover||s.imagePrompt||'').substring(0,50)+'...</div>'
      // Image generation
      +'<div style="display:flex;gap:4px;margin-bottom:6px">'
      +'<button class="gen-scene-btn" data-idx="'+i+'" data-size="'+dalleSize+'" style="flex:1;font-size:10px;padding:4px;background:var(--yellow-dim);border:0.5px solid rgba(var(--r-facc15),0.2);border-radius:4px;color:var(--yellow);cursor:pointer;font-weight:600">🎨 Gen Image</button>'
      +'<span id="scene-status-'+i+'" style="font-size:9px;color:var(--text3);display:flex;align-items:center;padding:0 4px"></span>'
      +'</div>'
      // Video generation — editor picks model
      +'<div style="font-size:9px;color:var(--text3);margin-bottom:4px;font-weight:600;text-transform:uppercase">🎬 Generate Video:</div>'
      +'<div style="display:flex;gap:3px;flex-wrap:wrap">'
      +'<button class="gen-video-btn" data-idx="'+i+'" data-tool="higgsfield" style="font-size:9px;padding:3px 6px;background:var(--bg2);border:0.5px solid var(--border2);border-radius:4px;color:var(--text2);cursor:pointer">Higgsfield</button>'
      +'<button class="gen-video-btn" data-idx="'+i+'" data-tool="grok" style="font-size:9px;padding:3px 6px;background:var(--purple-dim);border:0.5px solid rgba(var(--r-7f77dd),0.2);border-radius:4px;color:var(--purple);cursor:pointer">Grok</button>'
      +'<button class="gen-video-btn" data-idx="'+i+'" data-tool="veo" style="font-size:9px;padding:3px 6px;background:var(--amber-dim);border:0.5px solid rgba(var(--r-f59e0b),0.2);border-radius:4px;color:var(--amber);cursor:pointer">Veo</button>'
      +'</div>'
      +'<div id="scene-video-status-'+i+'" style="font-size:9px;color:var(--text3);margin-top:4px"></div>'
      +'</div></div>';
  }).join('');

  // Attach image gen handlers
  grid.querySelectorAll('.gen-scene-btn').forEach(function(btn){
    btn.addEventListener('click',function(){
      generateSceneImage(parseInt(this.dataset.idx),this.dataset.size);
    });
  });

  // Attach video gen handlers — per scene, editor picks tool
  grid.querySelectorAll('.gen-video-btn').forEach(function(btn){
    btn.addEventListener('click',function(){
      generateSceneVideo(parseInt(this.dataset.idx),this.dataset.tool);
    });
  });
}

// Generate video per scene with chosen tool
async function generateSceneVideo(idx,tool){
  var scene=autoScenes[idx];
  if(!scene){showNotif('No scene found','error');return;}
  var statusEl=document.getElementById('scene-video-status-'+idx);
  if(statusEl)statusEl.textContent='⏳ Generating with '+tool+'...';

  var videoSize=autoProject?.video_size||'9:16';
  var sizeTag=videoSize.includes('1:1')?'1:1 square format, equal width and height':'9:16 vertical portrait, mobile-optimized';
  var prompt=(scene.videoPrompt||scene.imagePrompt||scene.visual||'Cinematic video clip')
    +' Duration: 8-10 seconds, smooth cinematic motion, '+sizeTag+', photorealistic, no text overlays';

  // Add avatar context
  if(autoProject?.avatar_desc)prompt='Featuring: '+autoProject.avatar_desc+'. '+prompt;

  if(tool==='higgsfield'){
    // Own account — copy prompt + open tab
    navigator.clipboard.writeText(prompt).catch(function(){});
    window.open('https://higgsfield.ai/create','_blank');
    if(statusEl)statusEl.innerHTML='✅ Prompt copied! <span style="color:var(--yellow)">Paste in Higgsfield →</span>';
    // Save placeholder output
    if(autoProject?.id){
      autoOutputs[idx]=autoOutputs[idx]||{};
      autoOutputs[idx].videoTool='higgsfield';
      autoOutputs[idx].videoPrompt=prompt;
    }
  } else {
    // API mode — Grok or Veo
    var apiKey=getSecureApiKey(tool)||getToolSetting(tool+'-api-key');
    if(!apiKey){showNotif('No API key for '+tool+' — set in Settings!','error');showPage('settings');return;}
    try{
      var model=tool==='grok'?getToolSetting('grok-model','grok-imagine-video-1.5-preview'):getToolSetting('veo-model','veo-3');
      var res=await fetch('/api/media-generate',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({provider:tool,prompt:prompt,apiKey:apiKey,model:model,duration:8,type:'video'})});
      var d=await res.json();
      if(d.url){
        if(statusEl)statusEl.innerHTML='✅ Video ready! <a href="'+d.url+'" target="_blank" style="color:var(--yellow)">Open →</a>';
        // Save to outputs
        if(autoProject?.id){
          try{await sb.from('project_outputs').insert({project_id:autoProject.id,user_id:currentUser.id,url:d.url,type:'video',label:'Scene '+scene.num+' video ('+tool+')'});}catch(err){}
        }
        autoOutputs[idx]=autoOutputs[idx]||{};
        autoOutputs[idx].videoUrl=d.url;
        autoOutputs[idx].videoTool=tool;
        showNotif('Scene '+scene.num+' video done! ✓','success');
        // Unlock phase 4 if any video done
        var phase4=document.getElementById('auto-phase4');
        if(phase4){phase4.style.opacity='1';phase4.style.pointerEvents='auto';}
      } else if(d.status==='processing'){
        if(statusEl)statusEl.textContent='⏳ Processing... check back in 1 min';
      } else {
        if(statusEl)statusEl.textContent='❌ Error: '+(d.error||'Failed');
        showNotif(tool+' error: '+(d.error||'Failed'),'error');
      }
    }catch(e){
      if(statusEl)statusEl.textContent='❌ '+e.message;
      showNotif('Error: '+e.message,'error');
    }
  }
}

// Override generateSceneImage to support 1:1 size
async function generateSceneImage(idx, dalleSize){
  var scene=autoScenes[idx];
  if(!scene)return;
  var apiKey=getSecureApiKey('dalle')||getToolSetting('dalle-api-key');
  if(!apiKey){showNotif('Set DALL-E API key in Settings!','error');showPage('settings');return;}
  var statusEl=document.getElementById('scene-status-'+idx);
  var container=document.getElementById('scene-img-container-'+idx);
  if(statusEl)statusEl.textContent='⏳';
  var videoSize=autoProject?.video_size||'9:16';
  var isSquare=videoSize.includes('1:1');
  var imgSize=dalleSize||(isSquare?'1024x1024':'1024x1536');
  var sizeTag=isSquare?'1:1 square format, equal dimensions':'9:16 vertical portrait, mobile-optimized';
  var prompt=scene.imagePrompt||scene.videoPrompt||scene.visual||'';
  
  if(autoProject?.color_primary)prompt+='. Brand color: '+autoProject.color_primary;
  prompt+=' '+sizeTag+', photorealistic, natural lighting, no text, no logos';
  try{
    var res=await apiFetch('/api/nano-generate',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({prompt:prompt,apiKey:apiKey,size:imgSize,quality:getToolSetting('dalle-quality','hd'),style:getToolSetting('dalle-style','vivid')})});
    var d=await res.json();
    if(d.url){
      if(container){
        var aspectStyle=isSquare?'aspect-ratio:1/1':'aspect-ratio:9/16';
        container.innerHTML='<img src="'+d.url+'" style="width:100%;height:100%;object-fit:cover;max-height:200px"/>'
          +'<div style="position:absolute;bottom:4px;right:4px;display:flex;gap:3px">'
          +'<button class="regen-scene" data-idx="'+idx+'" style="font-size:9px;padding:2px 6px;background:rgba(0,0,0,0.7);color:#fff;border:none;border-radius:3px;cursor:pointer">🔄</button>'
          +'<button class="approve-scene" data-idx="'+idx+'" data-url="'+d.url+'" style="font-size:9px;padding:2px 6px;background:rgba(34,197,94,0.8);color:#fff;border:none;border-radius:3px;cursor:pointer">✅</button>'
          +'</div>';
        container.style.position='relative';
        container.querySelectorAll('.regen-scene').forEach(function(b){b.addEventListener('click',function(){generateSceneImage(parseInt(this.dataset.idx));});});
        container.querySelectorAll('.approve-scene').forEach(function(b){b.addEventListener('click',function(){approveSceneImage(parseInt(this.dataset.idx),this.dataset.url);});});
      }
      if(statusEl)statusEl.textContent='✅';
      autoOutputs[idx]=autoOutputs[idx]||{};
      autoOutputs[idx].url=d.url;autoOutputs[idx].type='image';autoOutputs[idx].scene=scene;
      // Save to DB
      if(autoProject?.id){
        try{await sb.from('project_outputs').insert({project_id:autoProject.id,user_id:currentUser.id,url:d.url,type:'image',label:'Scene '+scene.num+' image'});}catch(err){}
      }
    } else {
      if(statusEl)statusEl.textContent='❌';
      showNotif('Scene '+scene.num+' error: '+(d.error||'Failed'),'error');
    }
  }catch(e){if(statusEl)statusEl.textContent='❌';}
}


// ═══════════════════════════════════════
// SUPABASE STORAGE — AUTO-UPLOAD IMAGES
// Bucket: "Ai creatives system storage"
// Prevents DALL-E URL expiry (1 hour limit)
// ═══════════════════════════════════════

var STORAGE_BUCKET='Ai creatives system storage';

// Upload image from URL to Supabase Storage
// Returns permanent Supabase URL or original URL if fails
async function uploadImageToStorage(imageUrl, fileName){
  try{
    // Fetch the image
    var response=await fetch(imageUrl);
    if(!response.ok)throw new Error('Failed to fetch image');
    var blob=await response.blob();
    // Upload to Supabase Storage
    var filePath='images/'+fileName;
    var{data,error}=await sb.storage.from(STORAGE_BUCKET).upload(filePath,blob,{
      contentType:'image/png',
      upsert:true
    });
    if(error){console.error('Storage upload error:',error);return imageUrl;}
    // Get public URL
    var{data:urlData}=sb.storage.from(STORAGE_BUCKET).getPublicUrl(filePath);
    return urlData?.publicUrl||imageUrl;
  }catch(e){
    console.error('Storage upload failed:',e);
    return imageUrl; // Fallback to original URL
  }
}

// Generate unique filename
function genFileName(prefix,idx){
  var ts=Date.now();
  var proj=autoProject?.id?.slice(0,8)||'proj';
  return prefix+'-'+proj+'-'+(idx!==undefined?idx+'-':'')+ts+'.png';
}

// Override generateAvatar to auto-save to storage
var _origGenerateAvatar=generateAvatar;
generateAvatar=async function(){
  var promptEl=document.getElementById('auto-avatar-prompt');
  var prompt=promptEl?.value?.trim();
  if(!prompt){showNotif('Add avatar description first','error');return;}
  var apiKey=getSecureApiKey('dalle')||getToolSetting('dalle-api-key');
  // Nano Banana: server-side GEMINI_API_KEY na ang gamit — hindi na required ang DALL-E key
  var btn=document.getElementById('gen-avatar-btn');
  var status=document.getElementById('avatar-gen-status');
  if(btn)btn.disabled=true;
  if(status)status.textContent='⚡ Generating avatar...';
  try{
    var res=await apiFetch('/api/nano-generate',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({
        prompt:prompt+' 9:16 vertical portrait aspect ratio, mobile-optimized',
        apiKey:apiKey,
        type:'avatar',
        avatarDesc:prompt,
        brandType:autoProject?.business_type||'',
        sceneNum:1,
        size:'1024x1536',
        quality:getToolSetting('dalle-quality','hd'),
        style:getToolSetting('dalle-style','vivid')
      })
    });
    var d=await res.json();
    if(d.url){
      if(status)status.textContent='⚡ Saving to storage...';
      // Upload to Supabase Storage
      var fileName=genFileName('avatar');
      var permanentUrl=await uploadImageToStorage(d.url,fileName);
      autoAvatarUrl=permanentUrl;
      var preview=document.getElementById('avatar-preview');
      var result=document.getElementById('avatar-result');
      if(preview)preview.src=permanentUrl;
      if(result)result.style.display='block';
      if(status)status.textContent='✅ Avatar saved to storage!';
      // Save permanent URL to project outputs
      if(autoProject?.id){
        await sb.from('project_outputs').insert({
          project_id:autoProject.id,user_id:currentUser.id,
          url:permanentUrl,type:'image',label:'Avatar'
        });
      }
      logActivity('AVATAR_GENERATED',autoProject?.client_name||'');
    } else {
      if(status)status.textContent='Error: '+(d.error||'Failed');
      showNotif('DALL-E error: '+(d.error||'Failed'),'error');
    }
  }catch(e){
    if(status)status.textContent='Error: '+e.message;
    showNotif('Error: '+e.message,'error');
  }finally{
    if(btn)btn.disabled=false;
  }
};

// Override generateSceneImage to auto-save to storage
var _origGenerateSceneImage=generateSceneImage;
generateSceneImage=async function(idx,dalleSize){
  var scene=autoScenes[idx];
  if(!scene)return;
  var apiKey=getSecureApiKey('dalle')||getToolSetting('dalle-api-key');
  // Nano Banana: server-side GEMINI_API_KEY na ang gamit — hindi na required ang DALL-E key
  var statusEl=document.getElementById('scene-status-'+idx);
  var container=document.getElementById('scene-img-container-'+idx);
  if(statusEl)statusEl.textContent='⏳';
  var videoSize=autoProject?.video_size||'9:16';
  var isSquare=videoSize.includes('1:1');
  var imgSize=dalleSize||(isSquare?'1024x1024':'1024x1536');
  var sizeTag=isSquare?'1:1 square format':'9:16 vertical portrait, mobile-optimized';
  var prompt=scene.imagePrompt||scene.videoPrompt||scene.visual||'';
  
  if(autoProject?.color_primary)prompt+='. Brand color: '+autoProject.color_primary;
  prompt+=' '+sizeTag+', photorealistic, natural lighting, no text, no logos';
  try{
    var res=await apiFetch('/api/nano-generate',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({prompt:prompt,apiKey:apiKey,size:imgSize,
        type:'scene',
        avatarUrl:autoAvatarUrl||'',
        avatarDesc:autoProject?.avatar_desc||'',
        brandType:autoProject?.business_type||'',
        product:autoProject?.product||'',
        sceneNum:idx+1,
        quality:getToolSetting('dalle-quality','hd'),
        style:getToolSetting('dalle-style','vivid')})
    });
    var d=await res.json();
    if(d.url){
      if(statusEl)statusEl.textContent='💾';
      // Upload to Supabase Storage
      var fileName=genFileName('scene',idx);
      var permanentUrl=await uploadImageToStorage(d.url,fileName);
      if(container){
        var aspectStyle=isSquare?'aspect-ratio:1/1':'aspect-ratio:9/16';
        container.innerHTML='<img src="'+permanentUrl+'" style="width:100%;height:100%;object-fit:cover;max-height:200px"/>'
          +'<div style="position:absolute;bottom:4px;right:4px;display:flex;gap:3px">'
          +'<button class="regen-scene" data-idx="'+idx+'" style="font-size:9px;padding:2px 6px;background:rgba(0,0,0,0.7);color:#fff;border:none;border-radius:3px;cursor:pointer">🔄</button>'
          +'<button class="approve-scene" data-idx="'+idx+'" data-url="'+permanentUrl+'" style="font-size:9px;padding:2px 6px;background:rgba(34,197,94,0.8);color:#fff;border:none;border-radius:3px;cursor:pointer">✅</button>'
          +'</div>';
        container.style.position='relative';
        container.querySelectorAll('.regen-scene').forEach(function(b){b.addEventListener('click',function(){generateSceneImage(parseInt(this.dataset.idx));});});
        container.querySelectorAll('.approve-scene').forEach(function(b){b.addEventListener('click',function(){approveSceneImage(parseInt(this.dataset.idx),this.dataset.url);});});
      }
      if(statusEl)statusEl.textContent='✅';
      autoOutputs[idx]=autoOutputs[idx]||{};
      autoOutputs[idx].url=permanentUrl;
      autoOutputs[idx].type='image';
      autoOutputs[idx].scene=scene;
      // Save permanent URL to DB
      if(autoProject?.id){
        try{
          await sb.from('project_outputs').insert({
            project_id:autoProject.id,user_id:currentUser.id,
            url:permanentUrl,type:'image',label:'Scene '+scene.num+' image'
          });
        }catch(err){}
      }
    } else {
      if(statusEl)statusEl.textContent='❌';
      showNotif('Scene '+scene.num+' error: '+(d.error||'Failed'),'error');
    }
  }catch(e){
    if(statusEl)statusEl.textContent='❌';
    console.error('Scene gen error:',e);
  }
};



// ═══════════════════════════════════════
// EDITOR OUTPUT SUBMISSION
// ═══════════════════════════════════════

async function loadEditorOutputProjectSelect(){
  var sel=document.getElementById('submit-project-select');
  if(!sel)return;
  var{data}=await sb.from('projects').select('id,client_name,status')
    .eq('assigned_to',currentUser.id)
    .neq('status','Approved / Done')
    .order('client_name');
  sel.innerHTML='<option value="">Select project...</option>'+(data||[]).map(function(p){
    return '<option value="'+p.id+'">'+ctEsc(p.client_name)+' ('+ctEsc(p.status)+')</option>';
  }).join('');
}

async function loadEditorRecentOutputs(){
  var el=document.getElementById('editor-recent-outputs');
  if(!el)return;
  var{data}=await sb.from('project_outputs')
    .select('*,projects(client_name,business_type,audience,goal,video_size,color_primary,product)')
    .eq('user_id',currentUser.id)
    .order('created_at',{ascending:false})
    .limit(8);
  var outputs=data||[];
  if(!outputs.length){
    el.innerHTML='<div style="font-size:12px;color:var(--text3);padding:8px 0">No outputs submitted yet.</div>';
    return;
  }
  var typeIcons={video:'🎬',image:'🖼️',blueprint:'📄',other:'📎'};
  el.innerHTML=outputs.map(function(o){
    var date=new Date(o.created_at).toLocaleDateString('en-PH',{month:'short',day:'numeric'});
    return '<div style="display:flex;align-items:center;gap:8px;padding:8px 10px;background:var(--bg3);border:0.5px solid var(--border2);border-radius:var(--radius);margin-bottom:6px">'
      +'<span style="font-size:16px">'+(typeIcons[o.type]||'📎')+'</span>'
      +'<div style="flex:1;min-width:0">'
      +'<div style="font-size:11px;font-weight:600;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+ctEsc(o.projects?.client_name||'Project')+'</div>'
      +'<a href="'+ctHref(o.url)+'" target="_blank" style="font-size:10px;color:var(--yellow);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:block">'+ctEsc(o.url.substring(0,40))+'...</a>'
      +'</div>'
      +'<div style="font-size:9px;color:var(--text3);white-space:nowrap">'+date+'</div>'
      +'</div>';
  }).join('');
}

// Load client details when project selected
async function loadSubmitClientDetails(){
  var sel=document.getElementById('submit-project-select');
  if(!sel||!sel.value)return;
  var{data}=await sb.from('projects').select('*').eq('id',sel.value).maybeSingle();
  if(!data)return;
  // Store for later use
  window._currentSubmitProject=data;
  var el=document.getElementById('submit-client-details');
  if(el){
    el.innerHTML='<strong style="color:var(--yellow)">'+ctEsc(data.client_name||'—')+'</strong>'
      +(data.business_type?'<br>Type: '+ctEsc(data.business_type):'')
      +(data.product?'<br>Product: '+ctEsc(data.product.substring(0,80))+'...':'')
      +(data.audience?'<br>Audience: '+ctEsc(data.audience):'')
      +(data.goal?'<br>Goal: '+ctEsc(data.goal):'')
      +(data.video_size?'<br>Size: '+ctEsc(data.video_size):'')
      +(data.color_primary?'<br>Brand color: '+ctEsc(data.color_primary):'');
  }
}

function toggleClientDetails(){
  var el=document.getElementById('submit-client-details');
  if(!el)return;
  if(el.style.display==='none'||!el.style.display){
    if(!window._currentSubmitProject){showNotif('Select a project first','error');return;}
    el.style.display='block';
    document.getElementById('view-client-btn').textContent='🙈';
  } else {
    el.style.display='none';
    document.getElementById('view-client-btn').textContent='👁';
  }
}

async function submitEditorOutput(markDone){
  var submitBtn=document.getElementById('submit-output-btn');
  var doneBtn=document.getElementById('submit-mark-done-btn');
  if(submitBtn&&submitBtn.disabled) return; // already submitting — ignore extra clicks
  var projectId=document.getElementById('submit-project-select')?.value;
  var url=document.getElementById('submit-output-url')?.value?.trim();
  var sheetUrl=document.getElementById('submit-output-sheet')?.value?.trim()||'';
  var type=document.getElementById('submit-output-type')?.value||'video';
  var notes=document.getElementById('submit-output-notes')?.value?.trim()||'';
  if(!projectId){showNotif('Select a project first','error');return;}
  if(!url){showNotif('Paste the Google Drive / Video link','error');return;}

  var submitBtnOrigHtml=submitBtn?submitBtn.innerHTML:'';
  var doneBtnOrigHtml=doneBtn?doneBtn.innerHTML:'';
  if(submitBtn){submitBtn.disabled=true;doneBtn&&(doneBtn.disabled=true);submitBtn.innerHTML='<span class="spinner"></span> Submitting...';}
  else if(doneBtn){doneBtn.disabled=true;doneBtn.innerHTML='<span class="spinner"></span> Submitting...';}

  try{
    var{data:project}=await sb.from('projects').select('*').eq('id',projectId).maybeSingle();
    var typeLabels={video:'Video output',image:'Image output',blueprint:'Blueprint PDF',other:'File'};
    var label=typeLabels[type]||'Output';
    if(notes)label=label+' — '+notes.substring(0,30);
    // Save main output (GDrive/video link)
    var{error}=await sb.from('project_outputs').insert({
      project_id:projectId,
      user_id:currentUser.id,
      url:url,
      type:type,
      label:label
    });
    if(error){showNotif('Error: '+error.message,'error');return;}
    // Save sheet link if provided
    if(sheetUrl && sheetUrl!==url){
      try{
        await sb.from('project_outputs').insert({
          project_id:projectId,
          user_id:currentUser.id,
          url:sheetUrl,
          type:'other',
          label:'📊 Excel / Sheet'+(notes?' — '+notes.substring(0,20):'')
        });
      }catch(e){}
    }
    // Log activity
    logActivity('OUTPUT_SUBMITTED',(project?.client_name||'Project')+' — '+type+(sheetUrl?' + Sheet':''));
    // Mark done if requested — otherwise still touch updated_at so this shows up
    // in the admin's "All Projects" list/date-filter as fresh activity today
    if(markDone){
      await sb.from('projects').update({status:'Approved / Done',updated_at:new Date().toISOString()}).eq('id',projectId);
      showNotif('Output submitted + marked Done! ✅','success');
    } else {
      await sb.from('projects').update({updated_at:new Date().toISOString()}).eq('id',projectId);
      showNotif('Output submitted! ✓','success');
    }
    // Notify admin
    try{
      await sb.from('notifications').insert({
        user_id:null,
        message:'New output from editor: "'+(project?.client_name||'Project')+'" — '+type+(sheetUrl?' + Sheet link':''),
        type:'output',
        project_id:projectId,
        is_read:false
      });
    }catch(e){}
    // Clear form
    document.getElementById('submit-output-url').value='';
    document.getElementById('submit-output-sheet').value='';
    document.getElementById('submit-output-notes').value='';
    document.getElementById('submit-client-details').style.display='none';
    document.getElementById('view-client-btn').textContent='👁';
    window._currentSubmitProject=null;
    // Reload
    loadEditorRecentOutputs();
    loadEditorPortal();
  } catch(err){
    showNotif('Error: '+(err?.message||err),'error');
  } finally {
    if(submitBtn){submitBtn.disabled=false;submitBtn.innerHTML=submitBtnOrigHtml;}
    if(doneBtn){doneBtn.disabled=false;doneBtn.innerHTML=doneBtnOrigHtml;}
  }
}

async function submitAndMarkDone(){
  await submitEditorOutput(true);
}

// ═══════════════════════════════════════
// ADMIN OUTPUTS TABLE
// ═══════════════════════════════════════

function getLast6MonthsList(){
  var now=new Date();
  var months=[];
  for(var i=5;i>=0;i--){
    var d=new Date(now.getFullYear(),now.getMonth()-i,1);
    months.push({key:d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0'),label:d.toLocaleString('en-PH',{month:'short'})});
  }
  return months;
}

async function loadMonthlyOutputSummary(){
  var box=document.getElementById('monthly-output-table');
  if(!box) return;
  box.innerHTML='<div style="padding:20px;color:var(--h-8a8a95);font-size:11.5px">Loading...</div>';

  var[{data:eds},{data:allOutputs}]=await Promise.all([
    sb.from('profiles').select('id,name,email').eq('role','editor').order('name'),
    sb.from('project_outputs').select('user_id,type,created_at')
  ]);
  eds=eds||[]; allOutputs=allOutputs||[];

  // Bumuo ng last 6 months rolling papuntang kasalukuyan (halimbawa: Mar–Aug)
  var months=getLast6MonthsList();

  // I-group ang outputs kada editor kada buwan (kasama video/image breakdown)
  var grid={}; // grid[editorId][monthKey] = {total,video,image}
  allOutputs.forEach(function(o){
    if(!o.user_id||!o.created_at) return;
    var d=new Date(o.created_at);
    var mk=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
    grid[o.user_id]=grid[o.user_id]||{};
    grid[o.user_id][mk]=grid[o.user_id][mk]||{total:0,video:0,image:0};
    grid[o.user_id][mk].total++;
    if(o.type==='video') grid[o.user_id][mk].video++;
    if(o.type==='image') grid[o.user_id][mk].image++;
  });

  if(!eds.length){
    box.innerHTML='<div class="table-empty"><div class="table-empty-icon">📊</div>No editors yet.</div>';
    return;
  }

  var headCells=months.map(function(m){ return '<span style="text-align:center">'+m.label+'</span>'; }).join('');
  var head='<div class="table-head" style="grid-template-columns:1.6fr repeat(6,0.7fr) 0.7fr">'
    + '<span>Editor</span>'+headCells+'<span style="text-align:center">Total</span></div>';

  var rows=eds.map(function(e){
    var perMonth=grid[e.id]||{};
    var total=0,totalVideo=0,totalImage=0;
    var cells=months.map(function(m){
      var c=perMonth[m.key]||{total:0,video:0,image:0};
      total+=c.total; totalVideo+=c.video; totalImage+=c.image;
      var tip='🎬 '+c.video+' video · 🖼️ '+c.image+' image';
      return '<div title="'+tip+'" style="text-align:center;cursor:default;color:'+(c.total>0?'var(--h-f2f0ea)':'var(--h-7a7a85)')+';font-weight:'+(c.total>0?'650':'400')+'">'+c.total+'</div>';
    }).join('');
    return '<div class="table-row" style="grid-template-columns:1.6fr repeat(6,0.7fr) 0.7fr">'
      + '<div><div class="row-name" style="cursor:pointer;text-decoration:underline;text-decoration-color:transparent" onmouseover="this.style.textDecorationColor=\'var(--yellow)\'" onmouseout="this.style.textDecorationColor=\'transparent\'" onclick="openUserStatsModal(\''+e.id+'\')">'+escapeHtml(e.name||e.email)+'</div></div>'
      + cells
      + '<div style="text-align:center;color:var(--yellow);font-weight:700" title="🎬 '+totalVideo+' video · 🖼️ '+totalImage+' image">'+total+'</div>'
      + '</div>';
  }).join('');

  box.innerHTML=head+rows;
}

// ═══════════════════════════════════════
// PER-EDITOR STATS MODAL — click an editor/graphics team member
// (Team members page, or Monthly output summary name) to see their
// personal total output, monthly breakdown, and recent submissions.
// ═══════════════════════════════════════
async function openUserStatsModal(userId){
  var modal=document.getElementById('user-stats-modal');
  if(!modal) return;
  modal.classList.add('open');
  document.getElementById('us-name').textContent='Loading...';
  document.getElementById('us-role-badge').textContent='';
  document.getElementById('us-stats-cards').innerHTML='';
  document.getElementById('us-monthly-table').innerHTML='<div style="padding:16px;color:var(--text3);font-size:11.5px">Loading...</div>';
  document.getElementById('us-recent-list').innerHTML='';

  var[{data:profile},{data:outputs},{data:uploads}]=await Promise.all([
    sb.from('profiles').select('*').eq('id',userId).maybeSingle(),
    sb.from('project_outputs').select('*,projects(client_name,fb_page)').eq('user_id',userId).order('created_at',{ascending:false}).limit(300),
    sb.from('creatives_upload').select('*').eq('owner_id',userId).order('created_at',{ascending:false}).limit(300)
  ]);
  outputs=outputs||[];
  uploads=uploads||[];
  if(!profile){ document.getElementById('us-name').textContent='Team member not found'; return; }

  // Freebies task rows (assignment placeholders, may or may not have a file yet)
  var freebies=uploads.filter(function(u){return u.is_freebies;});
  var pendingFreebies=freebies.filter(function(f){return !f.file_link;}).length;

  // For Upload submissions that actually have a delivered file/link — this is
  // the image creatives team's real output (freebies or otherwise), same idea
  // as "Submit output" but done through For Upload instead. Freebies aren't a
  // separate bucket from Images — for this team they're the same work, so we
  // fold them into one Images number instead of showing two conflicting counts.
  var delivered=uploads.filter(function(u){return u.file_link;});

  document.getElementById('us-name').textContent=profile.name||profile.email||'—';
  document.getElementById('us-role-badge').innerHTML='<span class="user-role-badge '+(profile.role==='admin'?'role-admin':'role-editor')+'">'+(profile.role||'')+'</span>';

  var totalVideo=outputs.filter(function(o){return o.type==='video';}).length;
  var totalImage=outputs.filter(function(o){return o.type==='image';}).length+delivered.length;
  var totalProjects=new Set(outputs.map(function(o){return o.project_id;}).concat(delivered.map(function(u){return u.project_id;}))).size;
  var grandTotal=outputs.length+delivered.length;
  document.getElementById('us-stats-cards').innerHTML=
    '<div class="stat-card c-yellow"><div class="stat-label">Total outputs</div><div class="stat-val" title="'+outputs.length+' via Submit output + '+delivered.length+' via Client Freebies Upload">'+grandTotal+'</div></div>'
    +'<div class="stat-card c-purple"><div class="stat-label">Videos</div><div class="stat-val" style="color:var(--purple)">'+totalVideo+'</div></div>'
    +'<div class="stat-card c-green"><div class="stat-label">Images'+(freebies.length?' / Freebies':'')+'</div><div class="stat-val" style="color:var(--green)">'+totalImage+'</div>'
    +(pendingFreebies?'<div style="font-size:9px;color:var(--text3);margin-top:2px">+'+pendingFreebies+' freebies task'+(pendingFreebies===1?'':'s')+' pending</div>':'')+'</div>'
    +'<div class="stat-card c-amber"><div class="stat-label">Projects</div><div class="stat-val" style="color:var(--amber)">'+totalProjects+'</div></div>';

  // Monthly breakdown (last 6 months) — merges both sources
  var months=getLast6MonthsList();
  var perMonth={};
  function bumpMonth(dateStr,type){
    if(!dateStr) return;
    var d=new Date(dateStr);
    var mk=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
    perMonth[mk]=perMonth[mk]||{total:0,video:0,image:0};
    perMonth[mk].total++;
    if(type==='video') perMonth[mk].video++;
    if(type==='image') perMonth[mk].image++;
  }
  outputs.forEach(function(o){ bumpMonth(o.created_at,o.type); });
  delivered.forEach(function(u){ bumpMonth(u.created_at,'image'); });
  var mHead='<div class="table-head" style="grid-template-columns:repeat(6,1fr)">'
    +months.map(function(m){ return '<span style="text-align:center">'+m.label+'</span>'; }).join('')+'</div>';
  var mRow='<div class="table-row" style="grid-template-columns:repeat(6,1fr)">'
    +months.map(function(m){
      var c=perMonth[m.key]||{total:0,video:0,image:0};
      var tip='🎬 '+c.video+' video · 🖼️ '+c.image+' image';
      return '<div title="'+tip+'" style="text-align:center;color:'+(c.total>0?'var(--h-f2f0ea)':'var(--h-7a7a85)')+';font-weight:'+(c.total>0?'650':'400')+'">'+c.total+'</div>';
    }).join('')+'</div>';
  document.getElementById('us-monthly-table').innerHTML=mHead+mRow;

  // Recent submissions (last 10) — merged + sorted, each with an Open link
  var typeIcons={video:'🎬',image:'🖼️',blueprint:'📄',other:'📎'};
  var combined=outputs.map(function(o){
    return{created_at:o.created_at,icon:typeIcons[o.type]||'📎',label:o.projects?.client_name||'—',url:o.url};
  }).concat(delivered.map(function(u){
    return{created_at:u.created_at,icon:u.is_freebies?'🎁':'🖼️',label:u.client_name||u.project_name||'—',url:u.file_link};
  })).sort(function(a,b){ return new Date(b.created_at)-new Date(a.created_at); });
  var recent=combined.slice(0,10);
  document.getElementById('us-recent-list').innerHTML=recent.length?recent.map(function(r){
    var date=new Date(r.created_at).toLocaleDateString('en-PH',{month:'short',day:'numeric',year:'numeric'});
    return '<div style="display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:0.5px solid var(--border);font-size:12px">'
      +'<span>'+r.icon+'</span>'
      +'<span style="flex:1;color:var(--text)">'+escapeHtml(r.label)+'</span>'
      +'<a href="'+ctHref(r.url)+'" target="_blank" style="color:var(--yellow);font-size:11px">Open</a>'
      +'<span style="color:var(--text3);font-size:11px;white-space:nowrap">'+date+'</span>'
      +'</div>';
  }).join(''):'<div style="padding:12px 0;color:var(--text3);font-size:11.5px">No submissions yet.</div>';
}

function closeUserStatsModal(){
  document.getElementById('user-stats-modal').classList.remove('open');
}

async function loadOutputsTable(){
  var editorFilter=document.getElementById('outputs-editor-filter')?.value||'';
  var typeFilter=document.getElementById('outputs-type-filter')?.value||'';
  var dateFrom=document.getElementById('outputs-date-from')?.value||'';
  var dateTo=document.getElementById('outputs-date-to')?.value||'';
  updateOutputsRangeLabel();

  // Load editors for filter dropdown
  var filterEl=document.getElementById('outputs-editor-filter');
  if(filterEl&&filterEl.options.length<=1){
    var{data:eds}=await sb.from('profiles').select('id,name,email').eq('role','editor').order('name');
    (eds||[]).forEach(function(e){
      var opt=document.createElement('option');
      opt.value=e.id;opt.textContent=e.name||e.email;
      filterEl.appendChild(opt);
    });
  }

  // Build query
  var query=sb.from('project_outputs')
    .select('*,projects(client_name,status,fb_page)')
    .order('created_at',{ascending:false})
    .limit(200);
  if(editorFilter)query=query.eq('user_id',editorFilter);
  if(typeFilter)query=query.eq('type',typeFilter);
  if(dateFrom)query=query.gte('created_at',dateFrom+'T00:00:00');
  if(dateTo)query=query.lte('created_at',dateTo+'T23:59:59');

  var{data}=await withNames(query);
  var outputs=data||[];

  // Stats
  var statsEl=document.getElementById('outputs-stats');
  if(statsEl){
    var videos=outputs.filter(function(o){return o.type==='video';}).length;
    var images=outputs.filter(function(o){return o.type==='image';}).length;
    var total=outputs.length;
    // Count unique projects
    var uniqueProjects=new Set(outputs.map(function(o){return o.project_id;})).size;
    statsEl.innerHTML=
      '<div class="stat-card c-yellow"><div class="stat-label">Total outputs</div><div class="stat-val">'+total+'</div></div>'
      +'<div class="stat-card c-purple"><div class="stat-label">Videos</div><div class="stat-val" style="color:var(--purple)">'+videos+'</div></div>'
      +'<div class="stat-card c-green"><div class="stat-label">Images</div><div class="stat-val" style="color:var(--green)">'+images+'</div></div>'
      +'<div class="stat-card c-amber"><div class="stat-label">Projects</div><div class="stat-val" style="color:var(--amber)">'+uniqueProjects+'</div></div>';
  }

  // Update badge
  var badge=document.getElementById('outputs-badge');
  if(badge){badge.textContent=outputs.length;badge.style.display=outputs.length>0?'':'none';}

  // Table body
  var bodyEl=document.getElementById('outputs-table-body');
  if(!bodyEl)return;
  if(!outputs.length){
    bodyEl.innerHTML='<div class="table-empty"><div class="table-empty-icon">📦</div>No outputs yet.</div>';
    return;
  }
  var typeIcons={video:'🎬',image:'🖼️',blueprint:'📄',other:'📎'};
  bodyEl.innerHTML=outputs.map(function(o,i){
    var date=new Date(o.created_at).toLocaleDateString('en-PH',{month:'short',day:'numeric',year:'numeric'});
    var editor=ctEsc(o.profiles?.name||o.profiles?.email||'Unknown').replace(/'/g,'&#39;');
    var client=ctEsc(o.projects?.client_name||'—');
    var projStatus=ctEsc(o.projects?.status);
    var fbPage=o.projects?.fb_page||'';
    var icon=typeIcons[o.type]||'📎';
    var shortUrl=o.url.length>40?o.url.substring(0,40)+'...':o.url;
    var rowNum=outputs.length-i; // number ascending from oldest = 1
    return '<div class="table-row" style="grid-template-columns:0.4fr 1.6fr 1.6fr 2fr 1fr 32px">'
      +'<div style="color:var(--text3);font-size:11px">'+rowNum+'</div>'
      +'<div><div class="row-name">'+client+'</div><div class="row-sub">'+icon+' '+o.type+' · '+editor+(projStatus?' · '+projStatus:'')+'</div></div>'
      +'<div>'+(fbPage?'<a href="'+ctHref(fbPage)+'" target="_blank" style="font-size:11px;color:var(--yellow);word-break:break-all">'+ctEsc(fbPage)+'</a>':'<span style="color:var(--text3);font-size:11px">—</span>')+'</div>'
      +'<div><a href="'+ctHref(o.url)+'" target="_blank" style="font-size:11px;color:var(--yellow);word-break:break-all">'+ctEsc(shortUrl)+'</a>'
      +(o.label?'<div style="font-size:10px;color:var(--text3)">'+ctEsc(o.label)+'</div>':'')+'</div>'
      +'<div class="row-date">'+date+'</div>'
      +'<div class="proj-row-del" title="Delete (e.g. accidental duplicate)" onclick="deleteOutputRow(\''+o.id+'\')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg></div>'
      +'</div>';
  }).join('');
}

async function deleteOutputRow(id){
  try{
    var{data:row}=await sb.from('project_outputs').select('user_id').eq('id',id).maybeSingle();
    if(currentUserRole!=='admin' && row?.user_id!==currentUser.id){
      showNotif('You can only delete your own submissions.','error'); return;
    }
  }catch(e){}
  if(!confirm('Delete this output entry? (Use this to remove accidental duplicate submissions.)'))return;
  try{
    await sb.from('project_outputs').delete().eq('id',id);
    showNotif('Output entry deleted.','success');
    loadOutputsTable();
    loadMonthlyOutputSummary();
    if(typeof loadApOutputsTable==='function')loadApOutputsTable();
  }catch(err){ showNotif('Delete failed: '+(err?.message||err),'error'); }
}

// ═══════════════════════════════════════
// SALES & EXPENSES (FINANCE) — admin-only
// ═══════════════════════════════════════
var finActiveTab='sales', finTag='';
var FIN_TAGS=[['','All'],['new','New client'],['repeat','Repeat'],['Website','Website'],['Image','Image'],['invoice','May invoice']];
function finHasType(o,t){ return Array.isArray(o.order_types)&&o.order_types.indexOf(t)>=0; }
function finHasTag(o,t){ return !t||(t==='new'?o.customer_type==='New':t==='repeat'?o.customer_type==='Repeat':t==='invoice'?!!o.invoices:finHasType(o,t)); }
function finPickTag(t){ finTag=t; finFilterSales(); }
function finRenderTags(){
  var box=document.getElementById('fin-sales-tags'),all=window._finSalesCache||[]; if(!box) return;
  box.innerHTML=FIN_TAGS.map(function(t){ var on=finTag===t[0]; return '<button type="button" class="proj-preset-pill'+(on?' active':'')+'" aria-pressed="'+on+'" onclick="finPickTag(\''+t[0]+'\')">'+t[1]+' ('+all.filter(function(o){return finHasTag(o,t[0]);}).length+')</button>'; }).join('');
}
var finPHP=function(n){ return '₱'+Number(n||0).toLocaleString('en-PH',{maximumFractionDigits:2}); };

function finApplySalesSearch(salesArr){
  var q=(document.getElementById('fin-sales-search')?.value||'').trim().toLowerCase();
  var statusFilter=document.getElementById('fin-sales-status-filter')?.value||'';
  var sourceFilter=document.getElementById('fin-sales-source-filter')?.value||'';
  var out=salesArr;
  if(statusFilter){ out=out.filter(function(o){ return statusFilter==='Balance'?finBalAmt(o)>0:statusFilter==='Paid'?(o.paid_status!=='Refunded'&&finBalAmt(o)===0&&(Number(o.sales_amount)||0)>0):(o.paid_status||'Balance')===statusFilter; }); }
  if(finTag) out=out.filter(function(o){ return finHasTag(o,finTag); });
  if(sourceFilter){ out=out.filter(function(o){ return (o.sale_source||'VA Sale')===sourceFilter; }); }
  if(q){
    out=out.filter(function(o){
      return (o.client_name||'').toLowerCase().includes(q)
        || (o.business||'').toLowerCase().includes(q)
        || (o.contact||'').toLowerCase().includes(q)
        || (o.email||'').toLowerCase().includes(q);
    });
  }
  return out;
}

function finQuickFilterBalance(){ finQuickFilterStatus('Balance'); }
function finQuickFilterStatus(st){
  var sel=document.getElementById('fin-sales-status-filter');
  var on=!(sel && sel.value===st);
  if(sel) sel.value=on?st:'';
  if(typeof finSwitchTab==='function') finSwitchTab('sales');
  finFilterSales();
  finSyncCardFilter();
  if(on){ var t=document.getElementById('fin-sales-body'); if(t) setTimeout(function(){ t.scrollIntoView({behavior:'smooth',block:'start'}); },60); }
}
function finSyncCardFilter(){
  var v=document.getElementById('fin-sales-status-filter')?.value||'';
  var p=document.getElementById('fin-card-paid'), b=document.getElementById('fin-card-balance');
  if(p) p.classList.toggle('on',v==='Paid'); if(b) b.classList.toggle('on',v==='Balance');
}

function renderFinBalanceChip(sales){
  var chip=document.getElementById('fin-balance-chip');
  if(!chip) return;
  var balanceRows=(sales||[]).filter(function(o){ return finBalAmt(o)>0; });
  if(!balanceRows.length){ chip.style.display='none'; return; }
  var totalBalance=balanceRows.reduce(function(s,o){ return s+finBalAmt(o); },0);
  chip.innerHTML='<span class="fin-pill-ic">'+gIcon('triangle-alert','var(--h-f59e0b)',13)+' '+balanceRows.length+' may balance — '+finPHP(totalBalance)+'</span>';
  chip.style.display='';
}

// Payment helpers (amount_paid column; fallback sa paid_status para sa lumang records)
// Only a Video order counts as videos. Old sales have no type saved yet, so they count as before.
function finVideos(o){ if(Array.isArray(o.order_types)&&!finHasType(o,'Video')) return 0; var v=parseInt(o.video_count,10); return v>0?v:1; }
function finVideosCount(rows){ return (rows||[]).reduce(function(t,o){ return t+finVideos(o); },0); }
function finOrdersCount(rows){ return (rows||[]).length; }
function finSetCtype(v){
  var inp=document.getElementById('fin-sale-ctype'); if(inp) inp.value=v;
  document.querySelectorAll('#fin-sale-ctype-wrap button').forEach(function(b){ b.classList.toggle('on',b.dataset.v===v); });
}
function finRenderRetention(sales){
  var rep=sales.filter(function(o){ return o.customer_type==='Repeat'; }).length, tot=sales.length, nw=tot-rep;
  var pct=tot?Math.round(rep/tot*100):0;
  var set=function(id,v){ var el=document.getElementById(id); if(el) el.textContent=v; };
  set('fin-ret-pct',pct+'%'); set('fin-ret-rep',rep); set('fin-ret-new',nw);
  set('fin-ret-sub',tot?rep+' sa '+tot+' orders ay galing sa repeat customers':'Walang orders sa period na ito');
  var bar=document.getElementById('fin-ret-bar'); if(bar) bar.style.width=pct+'%';
}
function finPaidAmt(o){
  if(o.paid_status==='Refunded') return 0;
  if(o.amount_paid!==null && o.amount_paid!==undefined && o.amount_paid!=='') return Number(o.amount_paid)||0;
  return o.paid_status==='Paid'?(Number(o.sales_amount)||0):0;
}
function finBalAmt(o){
  if(o.paid_status==='Refunded') return 0;
  return Math.max(0,(Number(o.sales_amount)||0)-finPaidAmt(o));
}
function finAutoStatus(total,paid,cur){
  if(cur==='Refunded'||cur==='Pending') return cur;
  return (total>0 && paid>=total)?'Paid':'Balance';
}
function finSalePayCalc(){
  var t=parseFloat(document.getElementById('fin-sale-amount')?.value)||0;
  var p=parseFloat(document.getElementById('fin-sale-amount-paid')?.value)||0;
  var b=Math.max(0,t-p), v=document.getElementById('fin-sale-balance-view'), bar=document.getElementById('fin-sale-pay-bar');
  if(v){ v.textContent=finPHP(b); v.classList.toggle('zero',t>0&&b===0); }
  if(bar) bar.style.width=(t>0?Math.min(100,Math.round(p/t*100)):0)+'%';
  var st=document.getElementById('fin-sale-paid');
  if(st && (st.value==='Paid'||st.value==='Balance') && t>0) st.value=p>=t?'Paid':'Balance';
}
function finSalePayFull(){ var t=document.getElementById('fin-sale-amount')?.value||''; var p=document.getElementById('fin-sale-amount-paid'); if(p){ p.value=t; finSalePayCalc(); } }
// sumulat; kung wala pang amount_paid column, ulitin nang wala ito
async function finSaleWrite(fn,payload){
  var r=await fn(payload);
  var tries=0;
  while(r.error && tries<5){
    var col=['amount_paid','video_count','customer_type','order_types','rush'].find(function(c){ return new RegExp(c,'i').test(r.error.message||'') && (c in payload); });
    if(!col) break;
    payload=Object.assign({},payload); delete payload[col]; tries++;
    r=await fn(payload);
    if(!r.error) showNotif('Na-save, pero i-run muna ang SQL para ma-save ang '+(col==='video_count'?'no. of videos':col==='customer_type'?'customer type':col==='order_types'?'klase ng order':col==='rush'?'rush':'amount paid'),'error');
  }
  return r;
}
async function finAddPayment(id){
  var cache=window._finSalesCache||[], o=cache.find(function(x){ return x.id===id; }); if(!o) return;
  var bal=finBalAmt(o), chips=[];
  if(bal>0){ chips.push({label:'Buong balance '+finPHP(bal),value:bal}); if(bal>1) chips.push({label:'Kalahati '+finPHP(Math.round(bal/2)),value:Math.round(bal/2)}); }
  var v=await uiDialog({title:'Add payment — '+(o.client_name||''),message:'Total '+finPHP(o.sales_amount)+' · Bayad na '+finPHP(finPaidAmt(o))+' · Balance '+finPHP(bal),icon:'hand-coins',iconColor:'var(--r-4ade80)',
    input:{prefix:'₱',value:bal>0?String(bal):'',placeholder:'Magkano binayad ngayon'},chips:chips,okText:'Add payment'});
  if(v===null) return;
  var amt=parseFloat(String(v).replace(/[,₱\s]/g,''));
  if(!(amt>0)){ showNotif('Maglagay ng tamang halaga','error'); return; }
  var newPaid=finPaidAmt(o)+amt, total=Number(o.sales_amount)||0;
  var payload={amount_paid:newPaid,paid_status:finAutoStatus(total,newPaid,o.paid_status)};
  var r=await finSaleWrite(function(p){ return sb.from('sales_orders').update(p).eq('id',id); },payload);
  if(r.error){ showNotif('Error: '+r.error.message,'error'); return; }
  showNotif(newPaid>=total?'Fully paid na! ✓':'Payment added · Balance '+finPHP(Math.max(0,total-newPaid)),'success');
  loadFinancePage();
}

function finRenderPayments(sales){
  var paid=sales.filter(function(o){ return o.paid_status!=='Refunded' && (Number(o.sales_amount)||0)>0 && finBalAmt(o)===0; });
  var bal=sales.filter(function(o){ return finBalAmt(o)>0; });
  var collected=sales.reduce(function(s,o){ return s+finPaidAmt(o); },0);
  var owed=sales.reduce(function(s,o){ return s+finBalAmt(o); },0);
  var set=function(id,v){ var el=document.getElementById(id); if(el) el.innerHTML=v; };
  set('fin-stat-paid',finPHP(collected));
  set('fin-stat-paid-sub','Total na nabayaran · <b>'+paid.length+'</b> fully paid · click para makita');
  set('fin-stat-balance',finPHP(owed));
  set('fin-stat-balance-sub',bal.length?'<b>'+bal.length+'</b> client'+(bal.length===1?'':'s')+' may balance · click para makita':'Wala nang balance');
}

var FIN_MON=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function finShortDate(s){ var p=s.split('-'); return FIN_MON[+p[1]-1]+' '+(+p[2]); }
async function finRenderComparison(df,dt,curSales){
  var lbl=document.getElementById('fin-cmp-label'), val=document.getElementById('fin-cmp-val'),
      sub=document.getElementById('fin-cmp-sub');
  if(!val) return;
  var{data,error}=await sb.from('sales_orders').select('*').order('order_date',{ascending:false}).limit(5000);
  if(error){ val.textContent='—'; sub.textContent=''; return; }
  data=data||[];
  var sumRange=function(a,b){ return data.reduce(function(s,o){ var d=o.order_date||''; return (d>=a&&d<=b)?s+(Number(o.sales_amount)||0):s; },0); };
  // Best month (lahat ng records)
  var byMonth={};
  data.forEach(function(o){ var m=(o.order_date||'').slice(0,7); if(m) byMonth[m]=(byMonth[m]||0)+(Number(o.sales_amount)||0); });
  if(await finHist.p) byMonth=finHistSummary().byMonth;   // kasama ang manual na past months
  var bestAmt=finSetBest(byMonth);
  if(!df||!dt){
    ['sales','exp','net','orders','ads','roas','msgs'].forEach(function(k){ var e=document.getElementById('fin-d-'+k); if(e) e.innerHTML=''; });
    lbl.textContent='vs Last Month'; val.textContent='—'; finCmpIcon('trendingUp'); val.style.color='var(--text3)';
    sub.textContent='Pumili ng date range para may comparison';
    return;
  }
  var today=projFmtDate(new Date());
  var end=dt>today?today:dt;            // wag isama yung future days
  if(end<df) end=df;
  var s=new Date(df+'T00:00:00'), e=new Date(end+'T00:00:00');
  var ps,pe,pfe,isMonth=df.slice(8)==='01';
  if(isMonth){
    // Same days last month (e.g. Nov 1–25 vs Oct 1–25)
    ps=new Date(s.getFullYear(),s.getMonth()-1,1);
    var lastDay=new Date(s.getFullYear(),s.getMonth(),0);
    pe=new Date(ps); pe.setDate(ps.getDate()+Math.round((e-s)/86400000)); if(pe>lastDay) pe=lastDay;
    pfe=lastDay;
  } else {
    var span=Math.round((e-s)/86400000)+1;
    pe=new Date(s); pe.setDate(s.getDate()-1);
    ps=new Date(pe); ps.setDate(pe.getDate()-(span-1));
  }
  var psS=projFmtDate(ps), peS=projFmtDate(pe);
  var cur=sumRange(df,end), prev=sumRange(psS,peS);
  window._finCmpCur=cur;
  lbl.textContent=isMonth?'vs Last Month':'vs Previous Period';
  if(prev>0){
    var pct=Math.round((cur-prev)/prev*100);
    val.textContent=(pct>=0?'↑ +':'↓ ')+pct+'%';
    val.style.color=pct>=0?'var(--green)':'var(--h-f87171)';
    finCmpIcon(pct>=0?'trendingUp':'trendingDown');
  } else { val.textContent=cur>0?'↑ New':'—'; val.style.color=cur>0?'var(--green)':'var(--text3)'; finCmpIcon('trendingUp'); }
  var mx=Math.max(cur,prev,1);
  var bar=function(lbl,v,col){ return '<div class="fin-cb"><span>'+lbl+'</span><div class="fin-cb-t"><i style="width:'+Math.max(2,Math.round(v/mx*100))+'%;background:'+col+'"></i></div><b>'+finPHP(v)+'</b></div>'; };
  var html='<div class="fin-cbars">'+bar(finShortDate(df)+'–'+finShortDate(end).replace(/^\D+/,''),cur,cur>=prev?'var(--h-4ade80)':'var(--h-f87171)')+bar(finShortDate(psS)+'–'+finShortDate(peS).replace(/^\D+/,''),prev,'rgba(var(--r-ffffff),.28)')+'</div>'
    +'<div class="fin-cnote">'+(cur>=prev?'Mas mataas ng ':'Mas mababa ng ')+'<b>'+finPHP(Math.abs(cur-prev))+'</b> (parehong araw)</div>';
  finRenderDeltas(psS,peS,prev,data,isMonth?FIN_MON[ps.getMonth()]:'prev');
  var lastFull=isMonth?sumRange(psS,projFmtDate(pfe)):prev;
  window._finCmp={lastFull:lastFull,best:bestAmt};
  if(isMonth) html+='<div class="fin-cnote">Buong '+FIN_MON[ps.getMonth()]+': <b>'+finPHP(lastFull)+'</b></div>';
  sub.innerHTML=html;
}

function finCompareOn(){ try{ return localStorage.getItem('finCompare')!=='0'; }catch(e){ return true; } }
function finSyncCompareBtn(){ var pg=document.getElementById('page-finance'); if(pg) pg.classList.toggle('fin-cmp-on',finCompareOn()); }
function finToggleCompare(){ try{ localStorage.setItem('finCompare',finCompareOn()?'0':'1'); }catch(e){} finSyncCompareBtn(); if(finCompareOn()) finRenderMonthCompare(); }

// ---- Month vs Month (e.g. October vs November) ----
var FIN_MONTH_FULL=['January','February','March','April','May','June','July','August','September','October','November','December'];
function finMonthRange(k){ var y=+k.slice(0,4), m=+k.slice(5); var last=new Date(y,m,0).getDate(); return {from:k+'-01',to:k+'-'+String(last).padStart(2,'0'),days:last}; }
function finMcBuildOptions(){
  var a=document.getElementById('fin-mc-a'), b=document.getElementById('fin-mc-b'); if(!a||!b) return;
  if(a.options.length) return;
  var now=new Date(), opts='';
  for(var i=0;i<24;i++){ var d=new Date(now.getFullYear(),now.getMonth()-i,1); var k=projFmtDate(d).slice(0,7); opts+='<option value="'+k+'">'+FIN_MONTH_FULL[d.getMonth()]+' '+d.getFullYear()+'</option>'; }
  a.innerHTML=opts; b.innerHTML=opts;
  b.selectedIndex=0; a.selectedIndex=1;   // default: last month vs this month
}
async function finMcFetch(r){
  var q=await Promise.all([
    sb.from('sales_orders').select('*').gte('order_date',r.from).lte('order_date',r.to).limit(2000),
    sb.from('business_expenses').select('amount').gte('expense_date',r.from).lte('expense_date',r.to).limit(2000),
    sb.from('ads_spend_log').select('total_ads_spent,total_messages,cost_per_message').gte('spend_date',r.from).lte('spend_date',r.to).limit(2000)
  ]);
  var s=q[0].data||[], e=q[1].data||[], ad=q[2].data||[];
  var sum=function(arr,f){ return arr.reduce(function(t,x){ return t+(Number(x[f])||0); },0); };
  var sales=sum(s,'sales_amount'), ads=sum(ad,'total_ads_spent'), other=sum(e,'amount'), msgs=sum(ad,'total_messages');
  return {rows:s,sales:sales,orders:finOrdersCount(s),videos:finVideosCount(s),paid:s.reduce(function(t,o){ return t+finPaidAmt(o); },0),
    balance:s.reduce(function(t,o){ return t+finBalAmt(o); },0),
    ads:ads,other:other,exp:ads+other,net:sales-ads-other,msgs:msgs,roas:(ads+other)>0?sales/(ads+other):0,cpm:(function(){ var c=ad.filter(function(x){return Number(x.cost_per_message)>0;}); return c.length?c.reduce(function(t,x){return t+Number(x.cost_per_message);},0)/c.length:0; })()};  // same as Avg Cost/Message card
}
var finMcSeq=0;
async function finRenderMonthCompare(){
  finMcBuildOptions();
  var body=document.getElementById('fin-mc-body'); if(!body) return;
  var ka=document.getElementById('fin-mc-a').value, kb=document.getElementById('fin-mc-b').value;
  var ra=finMonthRange(ka), rb=finMonthRange(kb), seq=++finMcSeq;
  body.style.opacity='.5';
  var res=await Promise.all([finMcFetch(ra),finMcFetch(rb)]); if(seq!==finMcSeq) return;
  body.style.opacity='';
  var A=res[0], B=res[1];
  var na=FIN_MONTH_FULL[+ka.slice(5)-1], nb=FIN_MONTH_FULL[+kb.slice(5)-1];
  var sa=na.slice(0,3), sbn=nb.slice(0,3);
  var today=projFmtDate(new Date());
  var partial=function(r){ return today>=r.from&&today<r.to?+today.slice(8):0; };
  var pa=partial(ra), pb=partial(rb);
  var money=function(v){ return finPHP(v); };
  var fmt={sales:money,exp:money,net:money,orders:function(v){return v;},videos:function(v){return v;},paid:money,balance:money,ads:money,msgs:function(v){return Math.round(v).toLocaleString();},roas:function(v){return v.toFixed(2)+'x';},cpm:money};
  var M=[['sales','Total Sales','hand-coins','var(--h-4ade80)',0],['exp','Total Expenses','receipt','var(--h-f87171)',1],['net','Net Profit','coins','var(--h-facc15)',0],['orders','Orders','list-checks','var(--h-f59e0b)',0],['videos','Total Videos','chart-column','var(--h-facc15)',0],
         ['paid','Total Paid','circle-check','var(--h-4ade80)',0],['balance','Balance pa','clock','var(--h-f59e0b)',1],['ads','Ads Spent','megaphone','var(--h-a78bfa)',1],['msgs','Messages','phone','var(--h-f59e0b)',0],['roas','True ROAS','trending-up','var(--h-4ade80)',0],['cpm','Cost / Message','target','var(--h-a78bfa)',1]];
  var dline=function(k,a,b,inv){
    var d=b-a, good=inv?d<0:d>0, cls=d===0?'fin-n':(good?'fin-g':'fin-r');
    var pct=a?Math.round(d/Math.abs(a)*100):(b?100:0);
    var amt=k==='roas'?(d>=0?'+':'−')+Math.abs(d).toFixed(2)+'x':(d>=0?'+':'−')+fmt[k](Math.abs(d));
    return '<div class="fin-mc-d '+cls+'">'+(d>0?'↑ ':d<0?'↓ ':'')+(a||!b?(d>=0?'+':'')+pct+'%':'New')+'<small>'+amt+'</small></div>';
  };
  // hero: sales A vs B
  var d=B.sales-A.sales, pct=A.sales?Math.round(d/A.sales*100):0, cls=d>=0?'fin-g':'fin-r';
  var html='<div class="fin-mc-hero">'
    +'<div class="fin-mc-m"><div class="fin-mc-ml">'+na+' '+ka.slice(0,4)+' · Sales</div><div class="fin-mc-mv">'+money(A.sales)+'</div><div class="fin-mc-ms">'+A.orders+' orders · Net '+money(A.net)+(pa?' · hanggang '+sa+' '+pa:'')+'</div></div>'
    +'<div class="fin-mc-mid"><div class="fin-mc-pct '+cls+'">'+(d>=0?'↑ +':'↓ ')+pct+'%</div><div class="fin-mc-diff '+cls+'">'+(d>=0?'+':'−')+money(Math.abs(d))+'</div></div>'
    +'<div class="fin-mc-m b"><div class="fin-mc-ml">'+nb+' '+kb.slice(0,4)+' · Sales</div><div class="fin-mc-mv">'+money(B.sales)+'</div><div class="fin-mc-ms">'+B.orders+' orders · Net '+money(B.net)+(pb?' · hanggang '+sbn+' '+pb:'')+'</div></div>'
    +'</div>';
  html+='<div class="fin-mc-tbl"><div class="fin-mc-row h"><span>Metric</span><span>'+na+'</span><span>'+nb+'</span><span style="text-align:right">Difference</span></div>';
  M.forEach(function(m){
    var k=m[0], a=A[k], b=B[k], mx=Math.max(Math.abs(a),Math.abs(b),0.0001);
    var cell=function(v,strong){ return '<div class="fin-mc-cell"><b>'+fmt[k](v)+'</b><div class="fin-mc-bar"><i style="width:'+Math.max(1,Math.round(Math.abs(v)/mx*100))+'%;background:'+(strong?m[3]:'rgba(var(--r-ffffff),.25)')+'"></i></div></div>'; };
    html+='<div class="fin-mc-row"><span class="lbl">'+gIcon(m[2],m[3],14)+m[1]+'</span>'+cell(a,false)+cell(b,true)+dline(k,a,b,m[4])+'</div>';
  });
  html+='</div>';
  // paalala kung kasalukuyang buwan (hindi pa tapos)
  var part=pb?{k:'b',day:pb,other:A,otherKey:ka,cur:B,name:nb,on:na}:(pa?{k:'a',day:pa,other:B,otherKey:kb,cur:A,name:na,on:nb}:null);
  if(part){
    var lim=part.otherKey+'-'+String(Math.min(part.day,finMonthRange(part.otherKey).days)).padStart(2,'0');
    var same=part.other.rows.filter(function(o){ return o.order_date<=lim; }).reduce(function(t,o){return t+(Number(o.sales_amount)||0);},0);
    var dd=part.cur.sales-same, c2=dd>=0?'fin-g':'fin-r';
    html+='<div class="fin-mc-note">'+gIcon('calendar-days','var(--h-facc15)',13)+'<span>Hindi pa tapos ang '+part.name+' (day '+part.day+'). Sa parehong araw, '+part.on+' 1–'+part.day+': <b>'+money(same)+'</b> → <b class="'+c2+'">'+(dd>=0?'+':'−')+money(Math.abs(dd))+' ('+(same?(dd>=0?'+':'')+Math.round(dd/same*100)+'%':'—')+')</b></span></div>';
  }
  body.innerHTML=html;
}
async function finRenderDeltas(ps,pe,prevSales,salesData,label){
  var cur=window._finCur||{};
  var r=await Promise.all([
    sb.from('business_expenses').select('amount').gte('expense_date',ps).lte('expense_date',pe).limit(2000),
    sb.from('ads_spend_log').select('total_ads_spent,total_messages').gte('spend_date',ps).lte('spend_date',pe).limit(2000)
  ]);
  var exp=(r[0].data||[]).reduce(function(s,e){return s+(Number(e.amount)||0);},0);
  var ads=(r[1].data||[]).reduce(function(s,a){return s+(Number(a.total_ads_spent)||0);},0);
  var msgs=(r[1].data||[]).reduce(function(s,a){return s+(Number(a.total_messages)||0);},0);
  var orders=finOrdersCount(salesData.filter(function(o){ return o.order_date>=ps&&o.order_date<=pe; }));
  var prev={sales:prevSales,exp:exp+ads,net:prevSales-exp-ads,orders:orders,ads:ads,msgs:msgs,roas:(exp+ads)>0?prevSales/(exp+ads):0};
  var lab=label==='prev'?'prev':label;
  // ihambing yung current hanggang ngayon lang (hindi future days) — sales galing sa parehong window
  var invert={exp:1,ads:1};
  Object.keys(prev).forEach(function(k){
    var el=document.getElementById('fin-d-'+k); if(!el) return;
    var c=Number(cur[k])||0, p=prev[k];
    if(k==='sales') c=window._finCmpCur!=null?window._finCmpCur:c;
    var d=c-p, good=invert[k]?d<0:d>0, cls=d===0?'flat':(good?'up':'down');
    var pct=p?Math.round(d/Math.abs(p)*100):(c?100:0);
    var txt=k==='roas'?((d>=0?'+':'')+d.toFixed(2)+'x'):((d>=0?'+':'')+pct+'%');
    var fmt=function(v){ return k==='orders'||k==='msgs'?Math.round(v).toLocaleString():k==='roas'?v.toFixed(2)+'x':finPHP(v); };
    var diff=k==='roas'?'':((d>=0?'+':'−')+fmt(Math.abs(d)));
    el.className='fin-d '+cls;
    el.innerHTML='<div class="fin-d-top"><span class="fin-d-badge">'+(d>0?'↑':d<0?'↓':'→')+' '+txt+'</span>'+(diff?'<span class="fin-d-amt">'+diff+'</span>':'')+'</div>'
      +'<div class="fin-d-prev">'+finShortDate(ps)+'–'+finShortDate(pe)+': <b>'+fmt(p)+'</b></div>';
    el.title='Previous ('+finShortDate(ps)+'–'+finShortDate(pe)+'): '+(k==='orders'||k==='msgs'?p:k==='roas'?p.toFixed(2)+'x':finPHP(p));
  });
}
var finCmpAnim=null, finCmpKind='';
function finCmpIcon(kind){
  var box=document.getElementById('fin-cmp-lt'), ic=document.getElementById('fin-cmp-ic'); if(!box) return;
  var up=kind!=='trendingDown';
  if(ic) ic.style.setProperty('--ic',up?'var(--r-4ade80)':'var(--r-f87171)');
  if(finCmpKind!==kind || !box.firstChild){
    if(finCmpAnim) finCmpAnim.destroy(); box.innerHTML='';
    finCmpAnim=atLottie(box,kind,up?[.29,.87,.5]:[.97,.44,.44]); finCmpKind=kind;
  }
  finCmpAnim.goToAndPlay(0,true);
}
function finCmpPlay(){ if(finCmpAnim) finCmpAnim.goToAndPlay(0,true); }

function finFilterSales(){
  setTimeout(finSyncCardFilter,0);
  renderFinSalesTable(finApplySalesSearch(window._finSalesCache||[]));
}

async function updateSaleStatus(id,newStatus){
  var cache=window._finSalesCache||[];
  var row=cache.find(function(o){ return o.id===id; });
  var payload={paid_status:newStatus};
  if(newStatus==='Paid' && row) payload.amount_paid=Number(row.sales_amount)||0;
  var{error}=await finSaleWrite(function(p){ return sb.from('sales_orders').update(p).eq('id',id); },payload);
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  if(row){ row.paid_status=newStatus; if('amount_paid' in payload) row.amount_paid=payload.amount_paid; }
  finRenderPayments(cache);
  renderFinSalesTable(finApplySalesSearch(cache));
  renderFinBalanceChip(cache);
  showNotif('Status updated','success');
}

function renderAdsSpendChart(adsLog){
  var wrap=document.getElementById('fin-ads-chart-wrap');
  if(!wrap) return;
  if(!adsLog.length){ wrap.innerHTML=''; return; }
  var sorted=adsLog.slice().sort(function(a,b){ return a.spend_date<b.spend_date?-1:1; });
  var maxVal=Math.max.apply(null,sorted.map(function(a){return Number(a.total_ads_spent)||0;}));
  if(maxVal<=0) maxVal=1;
  var h=140, padBottom=22, padTop=10;
  var slotW=Math.max(30,Math.min(48,900/sorted.length));
  var w=Math.max(300,sorted.length*slotW+20);
  var barW=Math.max(6,slotW-10);
  var bars=sorted.map(function(a,i){
    var val=Number(a.total_ads_spent)||0;
    var barH=Math.max(2,(val/maxVal)*(h-padBottom-padTop));
    var x=10+i*slotW;
    var y=h-padBottom-barH;
    var isMax=val===maxVal;
    var dayLabel=String(a.spend_date||'').slice(8,10);
    return '<rect x="'+x+'" y="'+y+'" width="'+barW+'" height="'+barH+'" rx="3" fill="'+(isMax?'var(--h-facc15)':'var(--h-a78bfa)')+'" fill-opacity="'+(isMax?'1':'0.75')+'" data-tip="'+fmtDate(a.spend_date)+'|'+finPHP(val)+'"></rect>'
      +'<text x="'+(x+barW/2)+'" y="'+(h-8)+'" font-size="8" fill="var(--h-8a8a95)" text-anchor="middle">'+dayLabel+'</text>';
  }).join('');

  var maxEntry=sorted.reduce(function(m,a){ return (Number(a.total_ads_spent)||0)>(Number(m.total_ads_spent)||0)?a:m; },sorted[0]);
  var cpmEntries=sorted.filter(function(a){return Number(a.cost_per_message)>0;});
  var bestCpm=cpmEntries.length?cpmEntries.reduce(function(m,a){return Number(a.cost_per_message)<Number(m.cost_per_message)?a:m;}):null;

  wrap.innerHTML='<div class="form-card-title" style="margin-bottom:8px">'+gIcon('chart-column','var(--h-a78bfa)',16)+' Daily ad spend trend</div>'
    +'<div style="overflow-x:auto;margin-bottom:10px;background:var(--bg4);border:0.5px solid var(--border2);border-radius:var(--radius);padding:10px"><svg width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'" style="display:block">'+bars+'</svg></div>'
    +'<div style="display:flex;gap:18px;flex-wrap:wrap;font-size:11px;color:var(--text3);margin-bottom:16px">'
    +'<div class="fin-pill-ic">'+gIcon('trending-up','var(--h-f87171)',13)+' Highest spend: <b style="color:var(--text)">'+fmtDate(maxEntry.spend_date)+'</b> — <b style="color:var(--purple)">'+finPHP(maxEntry.total_ads_spent)+'</b></div>'
    +(bestCpm?'<div class="fin-pill-ic">'+gIcon('circle-check','var(--h-4ade80)',13)+' Best cost/msg: <b style="color:var(--text)">'+fmtDate(bestCpm.spend_date)+'</b> — <b style="color:var(--green)">'+finPHP(bestCpm.cost_per_message)+'</b></div>':'')
    +'</div>';
}

function renderFinAdsTable(adsLog){
  var body=document.getElementById('fin-ads-body');
  if(!body) return;
  window._finAdsCache=adsLog;
  body.innerHTML=adsLog.length?adsLog.map(function(a,i){
    return '<div class="table-row" style="grid-template-columns:0.4fr 1.2fr 1fr 1fr 1.6fr 32px 32px">'
      +'<div style="color:var(--text3);font-size:11px">'+(adsLog.length-i)+'</div>'
      +'<div class="row-date">'+fmtDate(a.spend_date)+'</div>'
      +'<div style="font-weight:650;color:var(--purple)">'+finPHP(a.total_ads_spent)+'</div>'
      +'<div style="font-size:11px;color:var(--text2)">'+(a.cost_per_message?finPHP(a.cost_per_message):'—')+'</div>'
      +'<div style="font-size:11px;color:var(--text2)">'+(a.total_messages||0)+' msgs'+(a.notes?' · '+ctEsc(a.notes):'')+'</div>'
      +'<div class="proj-row-del" title="Edit" onclick="editAdsSpend(\''+a.id+'\')" style="color:var(--yellow)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></div>'
      +'<div class="proj-row-del" title="Delete" onclick="deleteAdsSpend(\''+a.id+'\')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg></div>'
      +'</div>';
  }).join(''):'<div class="table-empty"><div class="table-empty-icon">'+gIcon('megaphone','var(--h-a78bfa)',30)+'</div>No ads spend logged in this period yet.</div>';
}

function finStatusSelect(o,sc){
  var statuses=['Balance','Paid','Pending','Refunded'];
  return '<select onchange="updateSaleStatus(\''+o.id+'\',this.value)" style="font-size:10px;font-weight:650;padding:3px 22px 3px 9px;border-radius:20px;background:color-mix(in srgb,'+sc+' 13%,transparent);color:'+sc+';border:0.5px solid color-mix(in srgb,'+sc+' 33%,transparent);cursor:pointer;appearance:auto">'
    +statuses.map(function(s){ return '<option value="'+s+'"'+((o.paid_status||'Balance')===s?' selected':'')+'>'+(s==='Paid'?'Fully Paid':s)+'</option>'; }).join('')
    +'</select>';
}

function renderFinSalesTable(sales){
  finRenderTags();
  var salesBody=document.getElementById('fin-sales-body');
  if(!salesBody) return;
  salesBody.innerHTML=sales.length?sales.map(function(o,i){
    var statusColors={Paid:'var(--h-4ade80)',Balance:'var(--h-facc15)',Pending:'var(--h-fb923c)',Refunded:'var(--h-f87171)'};
    var sc=statusColors[o.paid_status]||'var(--h-9a9aa5)';
    var subParts=[o.business||o.contact,o.notes].filter(Boolean);
    var pd=finPaidAmt(o), bl=finBalAmt(o), tt=Number(o.sales_amount)||0;
    var amtCell='<div style="font-weight:650;color:var(--green)">'+finPHP(tt)+'</div>'
      +(o.paid_status==='Refunded'?'':(bl>0?'<div class="fin-amt-sub"><span>Paid <b style="color:var(--h-4ade80)">'+finPHP(pd)+'</b></span><span>Bal <b style="color:var(--h-f59e0b)">'+finPHP(bl)+'</b></span></div>':(tt>0?'<div class="fin-amt-sub"><b style="color:var(--h-4ade80)">Fully paid</b></div>':'')))
      ;
    return '<div class="table-row" style="grid-template-columns:0.4fr 0.9fr 1.6fr 0.9fr 0.6fr 1.25fr 1fr 1fr 32px 32px 32px;cursor:pointer" onclick="editSale(\''+o.id+'\')" title="Click to view / edit">'
      +'<div style="color:var(--text3);font-size:11px">'+(sales.length-i)+'</div>'
      +'<div class="row-date">'+fmtDate(o.order_date)+'</div>'
      +'<div><div class="row-name">'+ctEsc(o.client_name||'—')+(o.customer_type==='Repeat'?'<span class="fin-ctag rep">Repeat</span>':o.customer_type==='New'?'<span class="fin-ctag new">New</span>':'')+(o.rush?'<span class="fin-ctag rush">Rush</span>':'')+(finHasType(o,'Website')?'<span class="fin-ctag web">Website</span>':'')+(finHasType(o,'Image')?'<span class="fin-ctag img">Image</span>':'')+(o.invoices?'<span class="fin-ctag inv">Invoice '+o.invoices.map(invPad).join(', ')+'</span>':'')+'</div><div class="row-sub">'+ctEsc(subParts.join(' · '))+'</div></div>'
      +'<div style="font-size:11px;color:var(--text2)">'+ctEsc(o.order_package||'—')+'</div>'
      +'<div style="font-size:13px;font-weight:700;color:'+(finVideos(o)>1?'var(--yellow)':'var(--text2)')+'">'+(finVideos(o)||'—')+'</div>'
      +'<div>'+amtCell+'</div>'
      +'<div style="font-size:11px;color:var(--text2)">'+ctEsc(o.va_name||'—')+(o.sale_source==='Organic'?' <span style="font-size:9px;font-weight:700;color:var(--h-4ade80);border:1px solid rgba(var(--r-4ade80),0.35);border-radius:8px;padding:1px 6px;margin-left:3px">'+gIcon('sprout','var(--h-4ade80)',11)+' Organic</span>':'')+'</div>'
      +'<div onclick="event.stopPropagation()">'+finStatusSelect(o,sc)+'</div>'
      +'<div class="proj-row-del" title="Edit" onclick="event.stopPropagation();editSale(\''+o.id+'\')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></div>'
      +'<div class="proj-row-del" title="Generate Invoice" onclick="event.stopPropagation();openInvoiceModal(\''+o.id+'\')" style="color:var(--yellow)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="9" y1="13" x2="15" y2="13"/><line x1="9" y1="17" x2="15" y2="17"/></svg></div>'
      +'<div class="proj-row-del" title="Delete" onclick="event.stopPropagation();deleteSale(\''+o.id+'\')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg></div>'
      +'</div>';
  }).join(''):'<div class="table-empty"><div class="table-empty-icon">'+gIcon('hand-coins','var(--h-4ade80)',30)+'</div>No sales match'+(finTag||document.getElementById('fin-sales-search')?.value?' your search or filter.':' in this period yet.')+'</div>';
}

async function promptFinTarget(){
  var{data:row}=await sb.from('app_settings').select('value').eq('key','monthly_sales_target').maybeSingle();
  var current=row?row.value:'';
  var cmp=window._finCmp||{}, chips=[];
  if(cmp.lastFull>0){ chips.push({label:'Last month '+finPHP(cmp.lastFull),value:Math.round(cmp.lastFull)}); chips.push({label:'+20% vs last month',value:Math.round(cmp.lastFull*1.2/1000)*1000}); }
  if(cmp.best>0) chips.push({label:'Best month '+finPHP(cmp.best),value:Math.round(cmp.best)});
  var input=await uiDialog({title:'Set sales target',message:'Para sa napiling date range. Lalabas sa "Gap to Target" kung magkano pa kulang.',icon:'target',iconColor:'var(--r-a78bfa)',
    input:{prefix:'₱',value:current||'',placeholder:'e.g. 200000'},chips:chips,okText:'Save target'});
  if(input===null) return;
  var val=parseFloat(String(input).replace(/[,₱\s]/g,''));
  if(isNaN(val)||val<0){ showNotif('Enter a valid number','error'); return; }
  try{
    await sb.from('app_settings').upsert({key:'monthly_sales_target',value:String(val),updated_at:new Date().toISOString()});
    showNotif('Target updated! ✓','success');
    loadFinancePage();
  }catch(err){ showNotif('Error: '+(err?.message||err),'error'); }
}

function finSwitchTab(tab){
  finActiveTab=tab;
  document.getElementById('fin-sales-tab').style.display=tab==='sales'?'block':'none';
  document.getElementById('fin-expenses-tab').style.display=tab==='expenses'?'block':'none';
  document.getElementById('fin-ads-tab').style.display=tab==='ads'?'block':'none';
  document.getElementById('fin-daily-tab').style.display=tab==='daily'?'block':'none';
  document.getElementById('fin-tab-sales-btn').classList.toggle('active',tab==='sales');
  document.getElementById('fin-tab-expenses-btn').classList.toggle('active',tab==='expenses');
  document.getElementById('fin-tab-ads-btn').classList.toggle('active',tab==='ads');
  document.getElementById('fin-tab-daily-btn').classList.toggle('active',tab==='daily');
}

function finResetSaleForm(){
  cancelSaleEdit();
  ['fin-sale-client','fin-sale-contact','fin-sale-business','fin-sale-email','fin-sale-videotype','fin-sale-videos','fin-sale-amount','fin-sale-amount-paid','fin-sale-va','fin-sale-notes'].forEach(function(id){
    var el=document.getElementById(id); if(el) el.value='';
  });
  var pk=document.getElementById('fin-sale-package'); if(pk&&pk.options.length) pk.value=[].some.call(pk.options,function(o){return o.value==='Pro';})?'Pro':pk.options[0].value;
  var src=document.getElementById('fin-sale-source'); if(src) src.value='VA Sale';
  var st=document.getElementById('fin-sale-paid'); if(st) st.value='Balance';
  finSetCtype('New');
  var dt=document.getElementById('fin-sale-date'); if(dt) dt.value=projFmtDate(new Date());
  if(typeof finSalePayCalc==='function') finSalePayCalc();
}
// Add sale: laging malinis na form (hindi na dala yung huling na-edit)
function finNewSale(){
  var wrap=document.getElementById('fin-sales-form-wrap');
  var isOpen=wrap&&wrap.style.maxHeight&&wrap.style.maxHeight!=='0px'&&wrap.style.maxHeight!=='0';
  var editing=!!document.getElementById('fin-sale-edit-id')?.value;
  if(isOpen && !editing){ finCloseSaleForm(); return; }
  finResetSaleForm();
  if(!isOpen) finToggleSalesForm();
  setTimeout(function(){ var c=document.getElementById('fin-sale-client'); if(c){ c.scrollIntoView({behavior:'smooth',block:'center'}); c.focus({preventScroll:true}); } },250);
}
function finCloseSaleForm(){ finToggleSalesForm(true); finResetSaleForm(); }

function finToggleSalesForm(forceClose){
  vtFillSaleEditors();
  var wrap=document.getElementById('fin-sales-form-wrap');
  var isOpen=wrap.style.maxHeight&&wrap.style.maxHeight!=='0px'&&wrap.style.maxHeight!=='0';
  var open=forceClose?false:!isOpen;
  if(open){
    wrap.style.maxHeight='2000px'; wrap.style.opacity='1'; wrap.style.marginBottom='16px';
    var dateEl=document.getElementById('fin-sale-date');
    if(dateEl&&!dateEl.value) dateEl.value=new Date().toISOString().slice(0,10);
  } else {
    wrap.style.maxHeight='0'; wrap.style.opacity='0'; wrap.style.marginBottom='0';
  }
}

function finToggleExpenseForm(forceClose){
  var wrap=document.getElementById('fin-expense-form-wrap');
  var isOpen=wrap.style.maxHeight&&wrap.style.maxHeight!=='0px'&&wrap.style.maxHeight!=='0';
  var open=forceClose?false:!isOpen;
  if(open){
    wrap.style.maxHeight='700px'; wrap.style.opacity='1'; wrap.style.marginBottom='16px';
    var dateEl=document.getElementById('fin-exp-date');
    if(dateEl&&!dateEl.value) dateEl.value=new Date().toISOString().slice(0,10);
  } else {
    wrap.style.maxHeight='0'; wrap.style.opacity='0'; wrap.style.marginBottom='0';
  }
}

function finToggleAdsForm(forceClose){
  var wrap=document.getElementById('fin-ads-form-wrap');
  var isOpen=wrap.style.maxHeight&&wrap.style.maxHeight!=='0px'&&wrap.style.maxHeight!=='0';
  var open=forceClose?false:!isOpen;
  if(open){
    wrap.style.maxHeight='700px'; wrap.style.opacity='1'; wrap.style.marginBottom='16px';
    var dateEl=document.getElementById('fin-ads-date');
    if(dateEl&&!dateEl.value) dateEl.value=new Date().toISOString().slice(0,10);
  } else {
    wrap.style.maxHeight='0'; wrap.style.opacity='0'; wrap.style.marginBottom='0';
  }
}

async function submitAdsSpend(){
  var btn=document.getElementById('fin-ads-submit-btn');
  if(btn&&btn.disabled) return;
  var payload={
    spend_date:document.getElementById('fin-ads-date')?.value||new Date().toISOString().slice(0,10),
    total_ads_spent:parseFloat(document.getElementById('fin-ads-spent')?.value)||0,
    cost_per_message:parseFloat(document.getElementById('fin-ads-cpm')?.value)||0,
    total_messages:parseInt(document.getElementById('fin-ads-msgs')?.value)||0,
    notes:document.getElementById('fin-ads-notes')?.value?.trim()||null
  };
  var editId=document.getElementById('fin-ads-edit-id')?.value||'';
  var origHtml=btn?btn.innerHTML:'';
  if(btn){ btn.disabled=true; btn.innerHTML='<span class="spinner"></span> Saving...'; }
  try{
    var error;
    if(editId){
      ({error}=await sb.from('ads_spend_log').update(payload).eq('id',editId));
    } else {
      payload.created_by=currentUser.id;
      ({error}=await sb.from('ads_spend_log').insert(payload));
    }
    if(error){ showNotif('Error: '+error.message,'error'); return; }
    showNotif(editId?'Ads spend updated! ✓':'Ads spend saved! ✓','success');
    ['fin-ads-spent','fin-ads-cpm','fin-ads-msgs','fin-ads-notes'].forEach(function(id){
      var el=document.getElementById(id); if(el)el.value='';
    });
    cancelAdsSpendEdit();
    finToggleAdsForm(true);
    loadFinancePage();
  }catch(err){ showNotif('Error: '+(err?.message||err),'error'); }
  finally{ if(btn){ btn.disabled=false; btn.innerHTML=origHtml; } }
}

function editAdsSpend(id){
  var entry=(window._finAdsCache||[]).find(function(a){ return a.id===id; });
  if(!entry){ showNotif('Entry not found','error'); return; }
  finToggleAdsForm();
  var wrap=document.getElementById('fin-ads-form-wrap');
  if(wrap && (!wrap.style.maxHeight || wrap.style.maxHeight==='0px' || wrap.style.maxHeight==='0')){
    wrap.style.maxHeight='700px'; wrap.style.opacity='1'; wrap.style.marginBottom='16px';
  }
  document.getElementById('fin-ads-edit-id').value=id;
  document.getElementById('fin-ads-date').value=entry.spend_date?String(entry.spend_date).slice(0,10):'';
  document.getElementById('fin-ads-spent').value=entry.total_ads_spent||0;
  document.getElementById('fin-ads-cpm').value=entry.cost_per_message||0;
  document.getElementById('fin-ads-msgs').value=entry.total_messages||0;
  document.getElementById('fin-ads-notes').value=entry.notes||'';
  var titleEl=document.getElementById('fin-ads-form-title');
  if(titleEl){ titleEl.innerHTML=gIcon('pencil','var(--h-facc15)',14)+' Editing ads spend — '+ctEsc(fmtDate(entry.spend_date)); titleEl.style.display=''; }
  var submitBtn=document.getElementById('fin-ads-submit-btn');
  if(submitBtn) submitBtn.innerHTML='Update ads spend';
  var cancelBtn=document.getElementById('fin-ads-cancel-edit-btn');
  if(cancelBtn) cancelBtn.style.display='';
  document.getElementById('fin-ads-date')?.scrollIntoView({behavior:'smooth',block:'center'});
}

function cancelAdsSpendEdit(){
  document.getElementById('fin-ads-edit-id').value='';
  var titleEl=document.getElementById('fin-ads-form-title');
  if(titleEl){ titleEl.textContent=''; titleEl.style.display='none'; }
  var submitBtn=document.getElementById('fin-ads-submit-btn');
  if(submitBtn) submitBtn.innerHTML='<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-2px;margin-right:2px"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg> Save ads spend';
  var cancelBtn=document.getElementById('fin-ads-cancel-edit-btn');
  if(cancelBtn) cancelBtn.style.display='none';
}

async function deleteAdsSpend(id){
  if(!(await uiConfirm('Delete ads spend entry?','Hindi na ito maibabalik.')))return;
  try{
    await sb.from('ads_spend_log').delete().eq('id',id);
    showNotif('Entry deleted.','success');
    loadFinancePage();
  }catch(err){ showNotif('Delete failed: '+(err?.message||err),'error'); }
}

// ── Client autocomplete for Add Sale — pulls from previous sales so you
// don't have to retype details for a client you've already sold to ──
var _finClientLookup={};
function finPopulateClientDatalist(){
  var dl=document.getElementById('fin-client-datalist');
  if(!dl) return;
  var salesCache=window._finAllSalesEver||[];
  _finClientLookup={};
  salesCache.forEach(function(o){
    if(o.client_name) _finClientLookup[o.client_name]=o; // last one wins = most recent
  });
  dl.innerHTML=Object.keys(_finClientLookup).sort().map(function(name){
    return '<option value="'+name.replace(/"/g,'&quot;')+'">';
  }).join('');
}
function finAutofillClient(){
  var name=document.getElementById('fin-sale-client')?.value;
  var match=_finClientLookup[name];
  var editing=!!document.getElementById('fin-sale-edit-id')?.value;
  if(!editing) finSetCtype(match?'Repeat':'New');
  if(!match) return;
  var c=document.getElementById('fin-sale-contact'); if(c&&!c.value) c.value=match.contact||'';
  var b=document.getElementById('fin-sale-business'); if(b&&!b.value) b.value=match.business||'';
  var e=document.getElementById('fin-sale-email'); if(e&&!e.value) e.value=match.email||'';
  showNotif('Filled in from a previous sale for '+name,'success');
}

// Klase ng order: decides which boxes the sale form shows.
function finTypes(){ return [].map.call(document.querySelectorAll('#fin-sale-types button.on'),function(b){ return b.dataset.v; }); }
function finSetTypes(list){
  document.querySelectorAll('#fin-sale-types button').forEach(function(b){ var on=list.indexOf(b.dataset.v)>=0; b.classList.toggle('on',on); b.setAttribute('aria-pressed',on); });
  var video=list.indexOf('Video')>=0, editing=!!document.getElementById('fin-sale-edit-id').value;
  function show(id,yes){ document.getElementById(id).style.display=yes?'':'none'; }
  show('fin-sale-videos-wrap',video); show('fin-sale-editor-wrap',video&&!editing); show('fin-sale-freebies-wrap',!editing);
  show('fin-sale-track-wrap',video&&!editing); // when editing, the tracker already exists
  var n=document.getElementById('fin-sale-freebies'); if(!n.dataset.typed) n.value=video||list.indexOf('Image')>=0?30:0;
}
function finToggleType(b){
  var t=finTypes(), i=t.indexOf(b.dataset.v); if(i>=0) t.splice(i,1); else t.push(b.dataset.v);
  if(!t.length){ showNotif('Pumili ng kahit isang klase ng order','error'); return; }
  finSetTypes(t);
}

async function submitSale(){
  var btn=document.getElementById('fin-sale-submit-btn');
  if(btn&&btn.disabled) return;
  var payload={
    order_date:document.getElementById('fin-sale-date')?.value||new Date().toISOString().slice(0,10),
    client_name:document.getElementById('fin-sale-client')?.value?.trim(),
    contact:document.getElementById('fin-sale-contact')?.value?.trim()||null,
    business:document.getElementById('fin-sale-business')?.value?.trim()||null,
    email:document.getElementById('fin-sale-email')?.value?.trim()||null,
    order_package:document.getElementById('fin-sale-package')?.value||null,
    video_type:document.getElementById('fin-sale-videotype')?.value?.trim()||null,
    order_types:finTypes(),
    rush:!!document.getElementById('fin-sale-rush')?.checked,
    video_count:finTypes().indexOf('Video')>=0?(parseInt(document.getElementById('fin-sale-videos')?.value,10)||1):null,
    customer_type:document.getElementById('fin-sale-ctype')?.value||'New',
    sales_amount:parseFloat(document.getElementById('fin-sale-amount')?.value)||0,
    va_name:document.getElementById('fin-sale-va')?.value?.trim()||null,
    sale_source:document.getElementById('fin-sale-source')?.value||'VA Sale',
    amount_paid:parseFloat(document.getElementById('fin-sale-amount-paid')?.value)||0,
    paid_status:document.getElementById('fin-sale-paid')?.value||'Balance',
    notes:document.getElementById('fin-sale-notes')?.value?.trim()||null
  };
  if(!payload.client_name){ showNotif('Client name is required','error'); return; }
  if(payload.amount_paid>payload.sales_amount && payload.sales_amount>0){ showNotif('Mas malaki ang binayad kaysa total amount — pakicheck','error'); return; }
  payload.paid_status=finAutoStatus(payload.sales_amount,payload.amount_paid,payload.paid_status);
  var editId=document.getElementById('fin-sale-edit-id')?.value||'';
  var isVideo=payload.order_types.indexOf('Video')>=0;
  var track=!editId&&isVideo&&document.getElementById('fin-sale-track')?.checked,editorId=isVideo&&document.getElementById('fin-sale-editor')?.value||'';
  var freebies=editId?0:Math.max(0,Math.min(99,parseInt(document.getElementById('fin-sale-freebies')?.value,10)||0)),creatorId=document.getElementById('fin-sale-creator')?.value||'';
  var origHtml=btn?btn.innerHTML:'';
  if(btn){ btn.disabled=true; btn.innerHTML='<span class="spinner"></span> Saving...'; }
  try{
    var error,data;
    if(editId){
      ({error}=await finSaleWrite(function(p){ return sb.from('sales_orders').update(p).eq('id',editId); },payload));
      if(!error) vtSyncSale(editId,payload).catch(function(){});
    } else {
      payload.created_by=currentUser.id;
      ({error,data}=await finSaleWrite(function(p){ return sb.from('sales_orders').insert(p).select('id').maybeSingle(); },payload));
    }
    if(error){ showNotif('Error: '+error.message,'error'); return; }
    var fr=freebies&&data?await fbSaveRow({n:freebies,editorId:creatorId,clientName:payload.client_name,saleId:data.id,details:vtSaleDetails(payload),rush:payload.rush}):null;
    if(track&&data) await vtFromSale(data.id,payload,editorId); else showNotif(editId?'Sale updated! ✓':'Sale saved! ✓','success');
    if(fr&&fr.error) showNotif('Sale saved, pero hindi nagawa ang freebies row: '+fr.error,'error');
    ['fin-sale-client','fin-sale-contact','fin-sale-business','fin-sale-email','fin-sale-videotype','fin-sale-videos','fin-sale-amount','fin-sale-amount-paid','fin-sale-va','fin-sale-notes'].forEach(function(id){
      var el=document.getElementById(id); if(el)el.value='';
    });
    finSalePayCalc();
    var srcSel=document.getElementById('fin-sale-source'); if(srcSel)srcSel.value='VA Sale';
    cancelSaleEdit();
    finToggleSalesForm(true);
    loadFinancePage();
  }catch(err){ showNotif('Error: '+(err?.message||err),'error'); }
  finally{ if(btn){ btn.disabled=false; btn.innerHTML=origHtml; } }
}

function editSale(id){
  var sale=(window._finSalesCache||[]).find(function(o){ return o.id===id; });
  if(!sale){ showNotif('Sale not found','error'); return; }
  finToggleSalesForm(); // buksan yung form kung sarado pa
  var wrap=document.getElementById('fin-sales-form-wrap');
  if(wrap && (!wrap.style.maxHeight || wrap.style.maxHeight==='0px' || wrap.style.maxHeight==='0')){
    wrap.style.maxHeight='2000px'; wrap.style.opacity='1'; wrap.style.marginBottom='16px';
  }
  document.getElementById('fin-sale-edit-id').value=id;
  finSetTypes(Array.isArray(sale.order_types)&&sale.order_types.length?sale.order_types:['Video']);
  document.getElementById('fin-sale-rush').checked=!!sale.rush;
  document.getElementById('fin-sale-date').value=sale.order_date?String(sale.order_date).slice(0,10):'';
  document.getElementById('fin-sale-client').value=sale.client_name||'';
  document.getElementById('fin-sale-contact').value=sale.contact||'';
  document.getElementById('fin-sale-business').value=sale.business||'';
  document.getElementById('fin-sale-email').value=sale.email||'';
  document.getElementById('fin-sale-package').value=sale.order_package||'Pro';
  document.getElementById('fin-sale-videotype').value=sale.video_type||'';
  document.getElementById('fin-sale-videos').value=sale.video_count||'';
  finSetCtype(sale.customer_type==='Repeat'?'Repeat':'New');
  document.getElementById('fin-sale-amount').value=sale.sales_amount||0;
  document.getElementById('fin-sale-va').value=sale.va_name||'';
  document.getElementById('fin-sale-source').value=sale.sale_source||'VA Sale';
  document.getElementById('fin-sale-paid').value=sale.paid_status||'Balance';
  document.getElementById('fin-sale-amount-paid').value=finPaidAmt(sale)||'';
  finSalePayCalc();
  document.getElementById('fin-sale-notes').value=sale.notes||'';
  var titleEl=document.getElementById('fin-sale-form-title');
  if(titleEl){ titleEl.innerHTML=gIcon('pencil','var(--h-facc15)',14)+' Editing sale — '+ctEsc(sale.client_name||''); titleEl.style.display=''; }
  var submitBtn=document.getElementById('fin-sale-submit-btn');
  if(submitBtn) submitBtn.innerHTML='Update sale';
  var cancelBtn=document.getElementById('fin-sale-cancel-edit-btn');
  if(cancelBtn) cancelBtn.style.display='';
  document.getElementById('fin-sale-client')?.scrollIntoView({behavior:'smooth',block:'center'});
}

function cancelSaleEdit(){
  document.getElementById('fin-sale-track').checked=true; // every new sale starts with a tracking link
  document.getElementById('fin-sale-edit-id').value='';
  delete document.getElementById('fin-sale-freebies').dataset.typed; finSetTypes(['Video']);
  document.getElementById('fin-sale-rush').checked=false; document.getElementById('fin-sale-editor').value='';
  var cr=document.getElementById('fin-sale-creator'),cd=fbDefaultCreator(vtTeam); cr.value=cd?cd.id:'';
  var titleEl=document.getElementById('fin-sale-form-title');
  if(titleEl){ titleEl.textContent=''; titleEl.style.display='none'; }
  var submitBtn=document.getElementById('fin-sale-submit-btn');
  if(submitBtn) submitBtn.innerHTML='<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-2px;margin-right:2px"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg> Save sale';
  var cancelBtn=document.getElementById('fin-sale-cancel-edit-btn');
  if(cancelBtn) cancelBtn.style.display='none';
}

async function submitExpense(){
  var btn=document.getElementById('fin-exp-submit-btn');
  if(btn&&btn.disabled) return;
  var payload={
    expense_date:document.getElementById('fin-exp-date')?.value||new Date().toISOString().slice(0,10),
    category:document.getElementById('fin-exp-category')?.value||'Other',
    item_name:document.getElementById('fin-exp-item')?.value?.trim(),
    amount:parseFloat(document.getElementById('fin-exp-amount')?.value)||0,
    notes:document.getElementById('fin-exp-notes')?.value?.trim()||null
  };
  if(!payload.item_name){ showNotif('Item / description is required','error'); return; }
  var editId=document.getElementById('fin-exp-edit-id')?.value||'';
  var origHtml=btn?btn.innerHTML:'';
  if(btn){ btn.disabled=true; btn.innerHTML='<span class="spinner"></span> Saving...'; }
  try{
    var error;
    if(editId){
      ({error}=await sb.from('business_expenses').update(payload).eq('id',editId));
    } else {
      payload.created_by=currentUser.id;
      ({error}=await sb.from('business_expenses').insert(payload));
    }
    if(error){ showNotif('Error: '+error.message,'error'); return; }
    showNotif(editId?'Expense updated! ✓':'Expense saved! ✓','success');
    ['fin-exp-item','fin-exp-amount','fin-exp-notes'].forEach(function(id){
      var el=document.getElementById(id); if(el)el.value='';
    });
    cancelExpenseEdit();
    finToggleExpenseForm(true);
    loadFinancePage();
  }catch(err){ showNotif('Error: '+(err?.message||err),'error'); }
  finally{ if(btn){ btn.disabled=false; btn.innerHTML=origHtml; } }
}

function editExpense(id){
  var entry=(window._finExpCache||[]).find(function(e){ return e.id===id; });
  if(!entry){ showNotif('Entry not found','error'); return; }
  finToggleExpenseForm();
  var wrap=document.getElementById('fin-expense-form-wrap');
  if(wrap && (!wrap.style.maxHeight || wrap.style.maxHeight==='0px' || wrap.style.maxHeight==='0')){
    wrap.style.maxHeight='700px'; wrap.style.opacity='1'; wrap.style.marginBottom='16px';
  }
  document.getElementById('fin-exp-edit-id').value=id;
  document.getElementById('fin-exp-date').value=entry.expense_date?String(entry.expense_date).slice(0,10):'';
  document.getElementById('fin-exp-category').value=entry.category||'Other';
  document.getElementById('fin-exp-item').value=entry.item_name||'';
  document.getElementById('fin-exp-amount').value=entry.amount||0;
  document.getElementById('fin-exp-notes').value=entry.notes||'';
  var titleEl=document.getElementById('fin-exp-form-title');
  if(titleEl){ titleEl.innerHTML=gIcon('pencil','var(--h-facc15)',14)+' Editing expense — '+ctEsc(entry.item_name||''); titleEl.style.display=''; }
  var submitBtn=document.getElementById('fin-exp-submit-btn');
  if(submitBtn) submitBtn.innerHTML='Update expense';
  var cancelBtn=document.getElementById('fin-exp-cancel-edit-btn');
  if(cancelBtn) cancelBtn.style.display='';
  document.getElementById('fin-exp-date')?.scrollIntoView({behavior:'smooth',block:'center'});
}

function cancelExpenseEdit(){
  document.getElementById('fin-exp-edit-id').value='';
  var titleEl=document.getElementById('fin-exp-form-title');
  if(titleEl){ titleEl.textContent=''; titleEl.style.display='none'; }
  var submitBtn=document.getElementById('fin-exp-submit-btn');
  if(submitBtn) submitBtn.innerHTML='<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-2px;margin-right:2px"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg> Save expense';
  var cancelBtn=document.getElementById('fin-exp-cancel-edit-btn');
  if(cancelBtn) cancelBtn.style.display='none';
}

async function deleteSale(id){
  if(!(await uiConfirm('Delete this sale?','Mawawala rin ang tracking link ng client. Hindi na ito maibabalik.')))return;
  try{
    await sb.from('sales_orders').delete().eq('id',id);
    showNotif('Sale deleted.','success');
    loadFinancePage();
  }catch(err){ showNotif('Delete failed: '+(err?.message||err),'error'); }
}

async function deleteExpense(id){
  if(!(await uiConfirm('Delete this expense?','Hindi na ito maibabalik.')))return;
  try{
    await sb.from('business_expenses').delete().eq('id',id);
    showNotif('Expense deleted.','success');
    loadFinancePage();
  }catch(err){ showNotif('Delete failed: '+(err?.message||err),'error'); }
}

// ═══════════════════════════════════════
// YEARLY DATA PAGE — sales · expenses · net profit, kada buwan / taon / petsa
// Auto   = galing sa system: sales_orders | business_expenses + ads_spend_log
// Manual = tina-type ni admin para sa mga buwan na wala sa system (app_settings, hiwalay na key):
//          monthly_sales_history    → {"months":{"2025-03":120000},"start":2024}
//          monthly_expenses_history → {"months":{"2025-03":80000}}
// Kapag may manual ang isang buwan, iyon ang bilang (hindi dinadagdag sa auto, para walang doble).
// Ang current month ay laging auto.
// Net profit = mga buwan na may expenses lang, para hindi lumobo ang net kapag kulang pa ang data.
// ═══════════════════════════════════════
var FIN_HF={
  s:{key:'monthly_sales_history',name:'Sales',rec:'order'},
  e:{key:'monthly_expenses_history',name:'Expenses',rec:'record'},
  n:{name:'Net Profit'}
};
var finHist={rec:{s:{},e:{}},day:{s:{},e:{}},saved:{s:{months:{},start:0},e:{months:{},start:0}},pend:{},ready:false,p:null,q:Promise.resolve(),sig:'',busy:false,
  view:{kind:'all',from:'',to:''},metric:'s'};

function finHistCanEdit(){ return currentUserRole==='admin'; }
function finHistName(k){ return FIN_MON[+k.slice(5,7)-1]+' '+(k.length>7?+k.slice(8)+', ':'')+k.slice(0,4); }
function finHistRound(v){ return Math.round(v*100)/100; }
function finHistMoney(v){ return (v<0?'−':'')+finPHP(Math.abs(v)); }
function finHistParse(s){
  var t=String(s==null?'':s).replace(/[₱,\s]/g,'').toLowerCase(); if(t==='') return null;
  var m=/^(\d+(?:\.\d+)?|\.\d+)(k|m)?$/.exec(t); if(!m) return NaN;
  return finHistRound(parseFloat(m[1])*(m[2]==='k'?1e3:m[2]==='m'?1e6:1));
}

// ---- Basa / sulat ----
// Isa-isa lang para hindi magkapatungan kapag mabilis mag-type
function finHistQueue(fn){ var p=finHist.q.then(fn); finHist.q=p.catch(function(){}); return p; }
async function finHistRead(f){
  var{data,error}=await sb.from('app_settings').select('value').eq('key',FIN_HF[f].key).maybeSingle();
  if(error) throw new Error(error.message);
  if(!data||!data.value) return {months:{},start:0};
  var j=typeof data.value==='string'?JSON.parse(data.value):data.value;
  return {months:Object.assign({},j.months),start:+j.start||0};
}
// Laging basahin muna ang latest bago sumulat — yung binago lang ang papalitan
function finHistWrite(f,apply){
  return finHistQueue(async function(){
    var d=await finHistRead(f);
    if(!Object.keys(d.months).length && Object.keys(finHist.saved[f].months).length) throw new Error('hindi mabasa ang dating history, i-refresh muna ang page');
    apply(d);
    var{error}=await sb.from('app_settings').upsert({key:FIN_HF[f].key,value:JSON.stringify(d),updated_by:currentUser?.id,updated_at:new Date().toISOString()},{onConflict:'key'});
    if(error) throw new Error(error.message);
    finHist.saved[f]=d;
  });
}
async function finHistRows(table,dcol,acol){
  var rows=[], total=null;
  while(total===null||rows.length<total){   // per page — may limit ang Supabase kada request
    var r=await sb.from(table).select(dcol+','+acol,{count:'exact'}).order(dcol).order('id').range(rows.length,rows.length+999);
    if(r.error) throw new Error(r.error.message);
    if(!r.data||!r.data.length) break;
    rows=rows.concat(r.data); total=r.count==null?rows.length:r.count;
  }
  return rows.map(function(x){ return [String(x[dcol]||'').slice(0,10),Number(x[acol])||0]; }).filter(function(x){ return x[0]; });
}
function finHistIndex(f,rows){
  var D={}, M={}, add=function(o,k,v){ o[k]=o[k]||{total:0,count:0}; o[k].total=finHistRound(o[k].total+v); o[k].count++; };
  rows.forEach(function(r){ add(D,r[0],r[1]); add(M,r[0].slice(0,7),r[1]); });
  finHist.day[f]=D; finHist.rec[f]=M;
}
async function finHistLoad(){
  try{
    var R=await Promise.all([
      finHistRows('sales_orders','order_date','sales_amount'),
      finHistRows('business_expenses','expense_date','amount'),
      finHistRows('ads_spend_log','spend_date','total_ads_spent'),
      finHistQueue(async function(){ var r=await Promise.all([finHistRead('s'),finHistRead('e')]); finHist.saved={s:r[0],e:r[1]}; })
    ]);
    finHistIndex('s',R[0]); finHistIndex('e',R[1].concat(R[2]));
    finHist.ready=true;
  }catch(e){
    if(!finHist.ready){ var b=document.getElementById('fin-hy-body'); if(b) b.innerHTML='<div class="table-empty"><div class="table-empty-icon">'+gIcon('triangle-alert','var(--h-f59e0b)',30)+'</div>Hindi ma-load ang yearly data: '+ctEsc(e.message||e)+'</div>'; }
    else showNotif('Hindi na-refresh ang yearly data: '+(e.message||e),'error');
    return finHist.ready;
  }
  finHistPaint();
  return true;
}

// ---- Kuwenta ----
function finHistCur(){ return projFmtDate(new Date()).slice(0,7); }
function finHistCell(f,k){
  var r=finHist.rec[f][k]||null, p=finHist.pend[f+k], man=p?p.v:finHist.saved[f].months[k], has=k<finHistCur()&&man!=null;
  return {v:has?Number(man)||0:(r?r.total:null),src:has?'manual':(r?'auto':''),rec:r};
}
function finHistRow(k,s,e){ return {k:k,s:s,e:e,n:{v:e.v===null?null:finHistRound((s.v||0)-e.v),src:'net'}}; }
function finHistAcc(){ var o=function(){ return {t:0,c:0,dt:0,dc:0}; }; return {s:o(),e:o(),n:o(),ns:0,miss:[],best:null,bestV:0}; }
function finHistAdd(A,r,done){
  ['s','e','n'].forEach(function(f){ var v=r[f].v; if(v===null) return; A[f].t+=v; A[f].c++; if(done){ A[f].dt+=v; A[f].dc++; } });   // average = tapos na buwan lang
  if(r.n.v!==null) A.ns+=r.s.v||0; else if(r.s.v!==null) A.miss.push(r.k);
  if(r.s.v>A.bestV){ A.bestV=r.s.v; A.best=r.k; }
}
function finHistSummary(){
  var now=new Date(), cur=finHistCur(), cy=now.getFullYear(), first=cy-1, st=finHist.saved.s.start; if(st) first=Math.min(first,st);
  [finHist.rec.s,finHist.rec.e,finHist.saved.s.months,finHist.saved.e.months].forEach(function(o){ Object.keys(o).forEach(function(k){ first=Math.min(first,+k.slice(0,4)||first); }); });
  Object.keys(finHist.pend).forEach(function(k){ if(finHist.pend[k].v!==null) first=Math.min(first,+k.slice(1,5)); });
  var S={cur:cur,cy:cy,today:projFmtDate(now),years:[],cells:{},byMonth:{}};
  for(var y=first;y<=cy;y++){
    var Y=Object.assign(finHistAcc(),{y:y,slots:y<cy?12:+cur.slice(5),cmpA:0,cmpB:0,cmpN:0});
    for(var m=1;m<=12;m++){
      var k=y+'-'+String(m).padStart(2,'0'), r=finHistRow(k,finHistCell('s',k),finHistCell('e',k));
      S.cells[k]=r; finHistAdd(Y,r,k<cur);
      if(r.s.v===null) continue;
      S.byMonth[k]=r.s.v;
      var pk=(y-1)+k.slice(4);   // vs last year: parehong buwan lang na parehong may data
      if(k<cur&&S.byMonth[pk]!=null){ Y.cmpA+=S.byMonth[pk]; Y.cmpB+=r.s.v; Y.cmpN++; }
    }
    S.years.push(Y);
  }
  return S;
}
// Bahagi lang ng buwan → mga naka-record per araw lang ang mabibilang
function finHistPart(f,c,a,z){
  var t=0, n=0; Object.keys(finHist.day[f]).forEach(function(d){ if(d>=a&&d<=z){ t+=finHist.day[f][d].total; n+=finHist.day[f][d].count; } });
  return {v:c.rec?finHistRound(t):null,src:c.rec?'auto':'',rec:{total:finHistRound(t),count:n}};
}
function finHistDays(a,z){ return Math.round((new Date(z+'T00:00:00')-new Date(a+'T00:00:00'))/864e5)+1; }
function finHistPeriod(S){
  var V=finHist.view, P=finHistAcc(); P.rows=[]; P.part=[]; P.all=!V.from;
  if(P.all){ Object.keys(S.cells).forEach(function(k){ finHistAdd(P,S.cells[k],k<S.cur); }); return P; }
  P.short=finHistDays(V.from,V.to)<=62;
  var ds=finHist.day.s, de=finHist.day.e, last=V.to.slice(0,7);
  for(var y=+V.from.slice(0,4), m=+V.from.slice(5,7), k; (k=y+'-'+String(m).padStart(2,'0'))<=last; m===12?(y++,m=1):m++){
    var R=finMonthRange(k), full=V.from<=R.from&&(V.to>=R.to||(k===S.cur&&V.to>=S.today));
    var s=finHistCell('s',k), e=finHistCell('e',k), a=V.from>R.from?V.from:R.from, z=V.to<R.to?V.to:R.to, r;
    if(full) r=finHistRow(k,s,e);
    else {
      r=finHistRow(k,finHistPart('s',s,a,z),finHistPart('e',e,a,z));
      if(s.src==='manual'||e.src==='manual') P.part.push(k);
    }
    if(k>S.cur&&r.s.v===null&&r.e.v===null) continue;
    r.full=full; r.a=a; r.z=z; r.days=[];
    if(P.short&&V.from!==V.to){
      var all={}; Object.keys(ds).concat(Object.keys(de)).forEach(function(d){ if(d>=a&&d<=z) all[d]=1; });
      r.days=Object.keys(all).sort().map(function(d){
        var sv=ds[d]?ds[d].total:null, ev=de[d]?de[d].total:null;
        return {k:d,s:{v:sv,src:'auto',rec:ds[d]},e:{v:ev,src:'auto',rec:de[d]},n:{v:e.rec?finHistRound((sv||0)-(ev||0)):null,src:'net'}};
      });
    }
    P.rows.push(r); finHistAdd(P,r,full&&k<S.cur);
  }
  if(P.short){   // maikling range → best day at average kada araw
    P.best=null; P.bestV=0;
    Object.keys(ds).forEach(function(d){ if(d>=V.from&&d<=V.to&&ds[d].total>P.bestV){ P.best=d; P.bestV=ds[d].total; } });
    P.gone=Math.max(1,finHistDays(V.from,V.to<S.today?V.to:S.today));
  }
  return P;
}
function finSetBest(byMonth){
  var bestM=Object.keys(byMonth).sort(function(a,b){ return byMonth[b]-byMonth[a]; })[0], best=document.getElementById('fin-best-sub');
  if(best) best.innerHTML=bestM?'<span class="fin-pill-ic">'+gIcon('crown','var(--h-facc15)',12)+' Best month:</span> <b>'+finHistName(bestM)+'</b> · <b>'+finPHP(byMonth[bestM])+'</b>':'';
  return bestM?byMonth[bestM]:0;
}
function finHistGrowth(Y){
  if(!Y.cmpN||!Y.cmpA) return '';
  var p=Math.round((Y.cmpB-Y.cmpA)/Y.cmpA*100);
  return '<b class="'+(p>=0?'fin-g':'fin-r')+'">'+(p>=0?'↑ +':'↓ ')+p+'%</b> vs '+(Y.y-1)+' (parehong '+Y.cmpN+' buwan)';
}
function finHistMargin(n,s){ return s>0?String(Math.round(n/s*100)).replace('-','−')+'%':''; }

// ---- Filter ----
function finHistView(kind){
  var f=document.getElementById('hy-date-from'), t=document.getElementById('hy-date-to'), r;
  if(kind==='custom') r={from:f.value,to:t.value};
  else if(/^y\d{4}$/.test(kind)) r={from:kind.slice(1)+'-01-01',to:kind.slice(1)+'-12-31'};
  else if(/^\d{4}-\d{2}$/.test(kind)) r=finMonthRange(kind);
  else if(kind==='all') r={from:'',to:''};
  else r=computeDatePresetRange(kind);
  f.value=r.from; t.value=r.to;
  finHist.view={kind:kind,from:r.from,to:r.to};
  finHistPaint();
}
function finHistMetric(f){ finHist.metric=f; finHistPaint(); }
// Diretso sa unang buwan na wala pang expenses
function finHistFill(){
  var find=function(){ var P=finHistPeriod(finHistSummary()); return P.miss.map(function(k){ return document.querySelector('#fin-hy-body td[data-k="'+k+'"][data-f="e"] input'); }).filter(Boolean)[0]; };
  var i=find(); if(!i){ finHist.metric='e'; finHistView('all'); i=find(); }
  if(i){ i.scrollIntoView({behavior:'smooth',block:'center'}); i.focus({preventScroll:true}); }
}
function finHistPaintFilter(S){
  var box=document.getElementById('hy-presets'), sel=document.getElementById('hy-month'), V=finHist.view; if(!box||!sel) return;
  var ks=[['all','General']].concat(S.years.map(function(Y){ return ['y'+Y.y,Y.y]; }).reverse(),[['month','This Month'],['lastmonth','Last Month'],['today','Today']]), sig=ks.join()+S.cur;
  if(box.dataset.sig!==sig){
    box.dataset.sig=sig;
    box.innerHTML=ks.map(function(x){ return '<button type="button" class="proj-preset-pill" data-v="'+x[0]+'" onclick="finHistView(\''+x[0]+'\')">'+x[1]+'</button>'; }).join('')
      +'<button type="button" class="proj-preset-pill" id="hy-preset-custom" data-v="custom" onclick="openDateRangeModal(\'yearly\')">Custom</button>';
    sel.innerHTML='<option value="">Pumili ng buwan</option>'+Object.keys(S.cells).filter(function(k){ return k<=S.cur; }).reverse().map(function(k){ return '<option value="'+k+'">'+FIN_MONTH_FULL[+k.slice(5)-1]+' '+k.slice(0,4)+'</option>'; }).join('');
  }
  box.querySelectorAll('[data-v]').forEach(function(b){ var on=b.dataset.v===V.kind; b.classList.toggle('active',on); b.setAttribute('aria-pressed',on); });
  sel.value=/^\d{4}-\d{2}$/.test(V.kind)?V.kind:''; if(sel._ui) sel._ui.sync();
  updateRangeLabel('hy-date-from','hy-date-to','hy-range-label');
  if(!V.from) document.getElementById('hy-range-label').textContent='Lahat ng petsa';
}

// ---- Cards ----
function finHistCards(S,P){
  var V=finHist.view, set=function(id,v){ var e=document.getElementById(id); if(e) e.innerHTML=v; };
  var val=function(id,v,color){ var e=document.getElementById(id); if(!e) return; e.textContent=v===null?'—':finHistMoney(Math.round(v)); if(color) e.style.color=color; };
  var Y=S.years.filter(function(y){ return V.kind==='y'+y.y; })[0], pre=P.all?'Lifetime':Y?String(Y.y):'Total', ks=Object.keys(S.byMonth).sort();
  var recs=function(f){ var n=P.rows.reduce(function(t,r){ return t+(r[f].src==='auto'&&r[f].rec?r[f].rec.count:0); },0); return n?'<b>'+n+'</b> '+FIN_HF[f].rec+(n===1?'':'s'):P[f].t?'Monthly total':'Walang record'; };
  set('hy-s-lbl',pre+' Sales'); val('hy-s',P.s.c?P.s.t:null);
  set('hy-s-sub',!P.s.c?'Wala pang sales data':P.all?finHistName(ks[0])+(ks.length>1?' – '+finHistName(ks[ks.length-1]):'')+' · <b>'+P.s.c+'</b> buwan may data'
    :Y?finHistGrowth(Y)||'<b>'+Y.s.c+'</b> sa '+Y.slots+' buwan may data':P.short?recs('s'):'<b>'+P.s.c+'</b> buwan may data');
  set('hy-e-lbl',pre+' Expenses'); val('hy-e',P.e.c?P.e.t:null);
  set('hy-e-sub',!P.e.c?'Wala pang naka-encode':P.short?recs('e'):'<b>'+P.e.c+'</b> buwan may expenses');
  var mg=finHistMargin(P.n.t,P.ns);
  set('hy-n-lbl',pre+' Net Profit'); val('hy-n',P.n.c?P.n.t:null,P.n.c&&P.n.t<0?'var(--h-f87171)':'var(--green)');
  set('hy-n-sub',!P.n.c?'Kailangan muna ng expenses':[mg?'<b>'+mg+'</b> ng sales':'',P.miss.length?'base sa <b>'+P.n.c+'</b> buwan na may expenses':''].filter(Boolean).join(' · '));
  if(P.short){
    set('hy-a-lbl','Average Sales / Day'); val('hy-a',P.s.c?P.s.t/P.gone:null); set('hy-a-sub',P.s.c?'Base sa <b>'+P.gone+'</b> araw':'');
  } else {
    set('hy-a-lbl','Average Sales / Month'); val('hy-a',P.s.dc?P.s.dt/P.s.dc:null);
    set('hy-a-sub',P.s.dc?'Base sa <b>'+P.s.dc+'</b> tapos na buwan'+(P.n.dc?'<br>Net: <b>'+finHistMoney(Math.round(P.n.dt/P.n.dc))+'</b>/month':''):'Wala pang tapos na buwan');
  }
  set('hy-b-lbl',P.short?'Best Day':'Best Month'); val('hy-b',P.best?P.bestV:null); set('hy-b-sub',P.best?finHistName(P.best):'');
  // Paalala: ano ang hindi kasama sa bilang
  var names=function(a){ return a.length>3?a.length+' buwan':a.map(finHistName).join(', '); }, h='';
  if(P.part.length) h+='<div class="fin-hy-note">'+gIcon('calendar-days','var(--h-facc15)',14)+'<span class="tx">Monthly total lang ang naka-encode sa <b>'+names(P.part)+'</b>, kaya hindi ito mahahati per araw. Mga naka-record sa system lang ang bilang dito. Piliin ang buong buwan para makita ang total.</span></div>';
  if(P.miss.length) h+='<div class="fin-hy-note">'+gIcon('receipt','var(--h-facc15)',14)+'<span class="tx">Wala pang expenses ang <b>'+names(P.miss)+'</b>, kaya hindi pa kasama sa net profit.</span>'+(finHistCanEdit()&&P.miss.some(function(k){ return k<S.cur; })?'<button type="button" class="ghost-btn" onclick="finHistFill()">Ilagay ang expenses</button>':'')+'</div>';
  set('hy-note',h);
}

// ---- Table ----
// General = buwan × taon, isang metric. May filter = Sales | Expenses | Net Profit kada buwan (+ per araw kung maikli ang range).
function finHistTable(S,P,edit){
  var T={rows:[]}, F=['s','e','n'], cell=function(r,f,ok){ return {k:r.k,f:f,c:r[f],r:r,inp:edit&&ok&&f!=='n'&&r.k<S.cur}; };
  if(P.all){
    var f=finHist.metric; T.head=S.years.map(function(Y){ return Y.y; }); T.sum=S.years.map(function(Y){ return Y[f]; });
    FIN_MONTH_FULL.forEach(function(name,i){ T.rows.push({label:name,cells:S.years.map(function(Y){ return cell(S.cells[Y.y+'-'+String(i+1).padStart(2,'0')],f,true); })}); });
    return T;
  }
  var V=finHist.view, noYr=V.from.slice(0,4)===V.to.slice(0,4)&&!P.short;
  T.head=F.map(function(f){ return FIN_HF[f].name; }); T.sum=F.map(function(f){ return P[f]; });
  P.rows.forEach(function(r){
    var i=+r.k.slice(5)-1, yr=r.k.slice(0,4);
    T.rows.push({label:r.full?FIN_MONTH_FULL[i]+(noYr?'':' '+yr):r.a===r.z?finHistName(r.a):FIN_MON[i]+' '+(+r.a.slice(8))+'–'+(+r.z.slice(8))+(noYr?'':', '+yr),cells:F.map(function(f){ return cell(r,f,r.full); })});
    r.days.forEach(function(d){ T.rows.push({day:true,label:FIN_MON[i]+' '+(+d.k.slice(8)),cells:F.map(function(f){ return cell(d,f,false); })}); });
  });
  return T;
}
function finHistBuild(S,P,T,edit){
  var first=S.years[0].y, drop=edit&&P.all&&first<S.cy-1, body=document.getElementById('fin-hy-body');
  var foot=edit&&(P.all||T.rows.some(function(r){ return r.cells.some(function(x){ return x.inp; }); }));
  var h='<div class="fin-hy"><div class="data-table fin-hy-box">'
    +(P.all?'<div class="fin-hy-tabs" role="group" aria-label="Ipakita sa table">'+['s','e','n'].map(function(f){ return '<button type="button" class="proj-preset-pill" data-m="'+f+'" onclick="finHistMetric(\''+f+'\')">'+FIN_HF[f].name+'</button>'; }).join('')+'</div>':'')
    +'<div class="fin-hy-scroll"><table class="fin-hy-t'+(P.all?'':' per')+'"><thead><tr><th>'+(P.short?'Petsa':'Buwan')+'</th>'
    +T.head.map(function(x,i){ return '<th>'+x+(i===0&&drop?' <button type="button" class="fin-hy-x" onclick="finHistStart('+(first+1)+')" title="Tanggalin ang '+x+'" aria-label="Tanggalin ang '+x+'">×</button>':'')+'</th>'; }).join('')+'</tr></thead><tbody>';
  T.rows.forEach(function(r){
    h+='<tr'+(r.day?' class="day"':'')+'><th>'+r.label+'</th>'+r.cells.map(function(x){
      return '<td data-k="'+x.k+'" data-f="'+x.f+'">'+(x.inp?'<input class="fin-hy-in" inputmode="decimal" autocomplete="off" placeholder="Ilagay" aria-label="'+FIN_HF[x.f].name+' ng '+finHistName(x.k)+'">':'<span class="fin-hy-v"></span>')+'<small></small></td>';
    }).join('')+'</tr>';
  });
  if(!T.rows.length) h+='<tr><td colspan="4" class="fin-hy-none">Walang data sa petsang ito.</td></tr>';
  var blank=T.sum.map(function(){ return '<td></td>'; }).join('');
  h+='</tbody><tfoot><tr class="tot"><th>Total</th>'+blank+'</tr>'+(P.short?'':'<tr class="avg"><th>Average / month</th>'+blank+'</tr>')+'</tfoot></table></div>'
    +(foot?'<div class="fin-hy-foot">'+(P.all?'<button type="button" class="ghost-btn" onclick="finHistStart('+(first-1)+')">+ Add '+(first-1)+'</button>':'')+'<span>Enter = susunod na buwan · pwede ang 150k · burahin para bumalik sa auto</span></div>':'')
    +'</div><div class="data-table fin-hy-yrs"><div class="fin-hy-h">Kada taon</div><div id="fin-hy-years"></div></div></div>';
  // Panatilihin ang cursor at ang tina-type kapag nagbago ang table
  var a=document.activeElement, td=a&&a.classList.contains('fin-hy-in')?a.closest('td'):null, typed=td&&a.value;
  finHist.busy=true; body.innerHTML=h; finHist.busy=false;
  if(td){ var n=body.querySelector('td[data-k="'+td.dataset.k+'"][data-f="'+td.dataset.f+'"] input'); if(n){ n.focus(); n.value=typed; } }
}
function finHistSmall(S,x){
  var c=x.c, f=x.f, n=c.rec?c.rec.count+' '+FIN_HF[f].rec+(c.rec.count===1?'':'s'):'', mg;
  if(finHist.pend[f+x.k]) return 'Sine-save…';
  if(f==='n'){ if(c.v===null) return x.r.s.v!==null&&x.k.length===7?'Wala pang expenses':''; mg=finHistMargin(c.v,x.r.s.v||0); return mg?mg+' ng sales':''; }
  if(x.k.length>7) return c.v===null?'':n;
  if(x.k===S.cur&&x.r.full!==false) return 'Ngayong buwan'+(n?' · '+n:'');
  if(c.src==='manual') return 'Manual'+(c.rec?' · sa system: '+finPHP(c.rec.total):'');
  return c.src==='auto'?(c.rec.count?'Auto · '+n:'Walang record'):'';
}
function finHistPaint(){
  if(!finHist.ready) return;
  var S=finHistSummary(), P=finHistPeriod(S), edit=finHistCanEdit(), body=document.getElementById('fin-hy-body');
  var bv=finSetBest(S.byMonth); if(window._finCmp) window._finCmp.best=bv;
  if(!body) return;
  finHistPaintFilter(S); finHistCards(S,P);
  var T=finHistTable(S,P,edit);
  var sig=[edit,S.cur,P.all,P.short,T.head].join('|')+T.rows.map(function(r){ return r.label+r.cells.map(function(x){ return x.k+x.f+(x.inp?1:0); }); }).join();
  if(sig!==finHist.sig||!body.querySelector('.fin-hy')){ finHistBuild(S,P,T,edit); finHist.sig=sig; }
  body.querySelectorAll('[data-m]').forEach(function(b){ var on=b.dataset.m===finHist.metric; b.classList.toggle('active',on); b.setAttribute('aria-pressed',on); });
  var x=body.querySelector('.fin-hy-x'); if(x) x.style.display=S.years[0].s.c||S.years[0].e.c?'none':'';   // itago lang, huwag i-rebuild (nawawala ang cursor)
  var tds=body.querySelectorAll('td[data-k]'), i=0;
  T.rows.forEach(function(r){ r.cells.forEach(function(x){
    var td=tds[i++], v=x.c.v, inp=td.querySelector('input'), txt=v===null?'':finHistMoney(v);
    if(inp){ if(inp!==document.activeElement) inp.value=txt; } else td.querySelector('.fin-hy-v').textContent=txt||'—';
    td.className=(v===null?'none':x.f==='n'?(v<0?'neg':'pos'):x.c.src)+(x.f==='s'&&x.k===P.best?' best':'')+(finHist.pend[x.f+x.k]?' saving':'');
    td.querySelector('small').textContent=finHistSmall(S,x);
  }); });
  var tot=body.querySelectorAll('tfoot .tot td'), avg=body.querySelectorAll('tfoot .avg td');
  T.sum.forEach(function(A,j){ tot[j].textContent=A.c?finHistMoney(finHistRound(A.t)):'—'; if(avg[j]) avg[j].textContent=A.dc?finHistMoney(Math.round(A.dt/A.dc)):'—'; });
  finHistPaintYears(S);
}
function finHistPaintYears(S){
  var mx=Math.max.apply(null,S.years.map(function(y){ return Math.max(y.s.t,y.e.t); }).concat(1));
  var line=function(name,A,color){
    return '<div class="ln"><span>'+name+'</span><b>'+(A.c?finHistMoney(finHistRound(A.t)):'—')+'</b></div><div class="fin-hy-bar">'+(A.t>0?'<i style="width:'+Math.max(1,A.t/mx*100).toFixed(1)+'%;background:'+color+'"></i>':'')+'</div>';
  };
  document.getElementById('fin-hy-years').innerHTML=S.years.slice().reverse().map(function(y){
    var g=finHistGrowth(y), mg=y.n.c?finHistMargin(y.n.t,y.ns):'';
    return '<div class="fin-hy-yr'+(finHist.view.kind==='y'+y.y?' on':'')+'"><div class="t"><span>'+y.y+(y.y===S.cy?' <small>to date</small>':'')+'</span><button type="button" onclick="finHistView(\'y'+y.y+'\')" aria-label="Tingnan ang '+y.y+'">Tingnan</button></div>'
      +line('Sales',y.s,'var(--green)')+line('Expenses',y.e,'var(--h-f87171)')
      +'<div class="ln net"><span>Net profit</span><b class="'+(!y.n.c?'':y.n.t<0?'fin-r':'fin-g')+'">'+(y.n.c?finHistMoney(finHistRound(y.n.t)):'—')+'</b></div>'
      +'<div class="fin-sub">'+(mg?'<b>'+mg+'</b> ng sales ang net · ':'')+'sales avg <b>'+(y.s.dc?finPHP(Math.round(y.s.dt/y.s.dc)):'—')+'</b>/month'+(g?'<br>Sales '+g:'')
      +(y.miss.length?'<br><span class="fin-hy-miss">'+y.miss.length+' buwan wala pang expenses</span>':'')+'</div></div>';
  }).join('');
}

// ---- Pag-edit ----
function finHistSet(f,k,v){
  var tok={v:v}, id=f+k, name=FIN_HF[f].name+' ng '+finHistName(k); finHist.pend[id]=tok; finHistPaint();
  var end=function(){ if(finHist.pend[id]===tok) delete finHist.pend[id]; finHistPaint(); };
  return finHistWrite(f,function(d){ if(v===null) delete d.months[k]; else d.months[k]=v; }).then(function(){
    end(); showNotif(v===null?name+': tinanggal ang manual total':name+' saved: '+finPHP(v),'success');
  },function(e){ end(); showNotif('Hindi na-save ang '+name+': '+(e.message||e),'error'); });
}
function finHistStart(y){
  finHistWrite('s',function(d){ d.start=y; }).then(finHistPaint,function(e){ showNotif('Hindi na-save: '+(e.message||e),'error'); });
}
async function finHistCommit(inp){
  var td=inp.closest('td'), k=td.dataset.k, f=td.dataset.f, c=finHistCell(f,k), v=inp._esc?undefined:finHistParse(inp.value); inp._esc=false;
  if(v!==v){ showNotif('Numero lang, halimbawa 150000 o 150k','error'); v=undefined; }
  if(v===null && c.src!=='manual') v=undefined;                        // blangko pa rin / balik sa auto
  if(v!=null && c.src==='manual' && c.rec && v===c.rec.total) v=null;   // kapareho ng nasa system = auto ulit
  if(v===undefined || v===c.v){ finHistPaint(); return; }
  if(v!==null && c.src==='auto'){
    var ok=await uiDialog({title:'Palitan ang '+FIN_HF[f].name.toLowerCase()+' ng '+finHistName(k)+'?',message:'Galing sa '+(f==='s'?'orders':'Expenses at Ads Spend')+' ang '+finPHP(c.v)+'. Kapag pinalitan ng '+finPHP(v)+', ito na ang bibilangin kahit may idagdag pa sa buwang iyon. Burahin lang ang laman para bumalik sa auto.',icon:'pencil',okText:'Palitan'});
    if(!ok){ finHistPaint(); return; }
  }
  finHistSet(f,k,v);
}
(function(){
  var b=document.getElementById('fin-hy-body'); if(!b) return;
  var is=function(e){ return e.target.classList&&e.target.classList.contains('fin-hy-in'); };
  b.addEventListener('focusin',function(e){ if(!is(e)) return; var d=e.target.closest('td').dataset, c=finHistCell(d.f,d.k); e.target.value=c.v===null?'':String(c.v); e.target.select(); });
  b.addEventListener('focusout',function(e){ if(is(e)&&!finHist.busy) finHistCommit(e.target); });
  b.addEventListener('keydown',function(e){
    if(!is(e)) return;
    if(e.key==='Escape'){ e.target._esc=true; e.target.blur(); return; }
    var dir=e.key==='Enter'||e.key==='ArrowDown'?1:e.key==='ArrowUp'?-1:0; if(!dir) return;
    e.preventDefault();
    var key=function(x){ return x.closest('td').dataset.k; };
    var all=[].slice.call(b.querySelectorAll('td[data-f="'+e.target.closest('td').dataset.f+'"] .fin-hy-in')).sort(function(x,y){ return key(x)<key(y)?-1:1; });
    var n=all[all.indexOf(e.target)+dir]; if(n) n.focus(); else e.target.blur();
  });
})();
function loadYearlyPage(){
  giHydrate(document.getElementById('page-yearly-data'));
  finHist.p=finHistLoad();
}

async function loadFinancePage(){
  var salesBody=document.getElementById('fin-sales-body');
  var expBody=document.getElementById('fin-expenses-body');
  if(!salesBody||!expBody) return;
  var dfEl=document.getElementById('fin-date-from');
  var dtEl=document.getElementById('fin-date-to');
  if(dfEl && dtEl && !dfEl.value && !dtEl.value){
    var monthPill=document.querySelector('#fin-date-presets .proj-preset-pill[onclick*="\'month\'"]');
    finDatePreset('month',monthPill);
    return;
  }
  updateFinRangeLabel();
  giHydrate(document.getElementById('page-finance'));
  var df=dfEl?.value||'';
  var dt=dtEl?.value||'';

  var salesQuery=sb.from('sales_orders').select('*').order('order_date',{ascending:false}).limit(500);
  if(df) salesQuery=salesQuery.gte('order_date',df);
  if(dt) salesQuery=salesQuery.lte('order_date',dt);
  var expQuery=sb.from('business_expenses').select('*').order('expense_date',{ascending:false}).limit(500);
  if(df) expQuery=expQuery.gte('expense_date',df);
  if(dt) expQuery=expQuery.lte('expense_date',dt);
  var adsQuery=sb.from('ads_spend_log').select('*').order('spend_date',{ascending:false}).limit(500);
  if(df) adsQuery=adsQuery.gte('spend_date',df);
  if(dt) adsQuery=adsQuery.lte('spend_date',dt);

  var[{data:sales,error:salesErr},{data:expenses,error:expErr},{data:adsLog,error:adsErr},{data:invoices}]=await Promise.all([salesQuery,expQuery,adsQuery,sb.from('sales_invoices').select('sale_id,invoice_no').order('invoice_no',{ascending:true})]);

  // Client lookup for autofill — pulls from ALL sales ever (not just this
  // date range) so past clients are always found regardless of filter
  sb.from('sales_orders').select('client_name,contact,business,email').order('created_at',{ascending:true}).limit(1000)
    .then(function(res){ window._finAllSalesEver=res.data||[]; finPopulateClientDatalist(); });

  if(salesErr){
    salesBody.innerHTML='<div class="table-empty"><div class="table-empty-icon">'+gIcon('triangle-alert','var(--h-f59e0b)',30)+'</div>Couldn\'t load sales — make sure the <code>sales_orders</code> table exists in Supabase (see setup SQL).</div>';
  }
  if(expErr){
    expBody.innerHTML='<div class="table-empty"><div class="table-empty-icon">'+gIcon('triangle-alert','var(--h-f59e0b)',30)+'</div>Couldn\'t load expenses — make sure the <code>business_expenses</code> table exists in Supabase (see setup SQL).</div>';
  }
  sales=sales||[]; expenses=expenses||[]; adsLog=adsLog||[];
  (invoices||[]).forEach(function(v){ var o=sales.find(function(x){ return x.id===v.sale_id; }); if(o) (o.invoices=o.invoices||[]).push(v.invoice_no); });
  if(adsErr){
    var adsBodyErr=document.getElementById('fin-ads-body');
    if(adsBodyErr) adsBodyErr.innerHTML='<div class="table-empty"><div class="table-empty-icon">'+gIcon('triangle-alert','var(--h-f59e0b)',30)+'</div>Couldn\'t load ads spend — make sure the <code>ads_spend_log</code> table exists in Supabase (see setup SQL).</div>';
  }

  // ── Stats ──
  var totalSales=sales.reduce(function(s,o){return s+(Number(o.sales_amount)||0);},0);
  var totalExpenses=expenses.reduce(function(s,e){return s+(Number(e.amount)||0);},0);
  var totalAds=adsLog.reduce(function(s,a){return s+(Number(a.total_ads_spent)||0);},0);
  var totalMsgs=adsLog.reduce(function(s,a){return s+(Number(a.total_messages)||0);},0);
  var cpmEntries=adsLog.filter(function(a){return Number(a.cost_per_message)>0;});
  var avgCpm=cpmEntries.length?cpmEntries.reduce(function(s,a){return s+Number(a.cost_per_message);},0)/cpmEntries.length:0;
  // Expenses = business expenses + ads spent (gastos din ang ads)
  var allExpenses=totalExpenses+totalAds;
  var net=totalSales-allExpenses;
  var elS=document.getElementById('fin-stat-sales'); if(elS)elS.textContent=finPHP(totalSales);
  var elE=document.getElementById('fin-stat-expenses'); if(elE)elE.textContent=finPHP(allExpenses);
  var elES=document.getElementById('fin-stat-exp-sub'); if(elES)elES.innerHTML='Ads <b>'+finPHP(totalAds)+'</b> + Others <b>'+finPHP(totalExpenses)+'</b>';
  finRenderPayments(sales);
  finRenderRetention(sales);
  window._finCur={sales:totalSales,exp:allExpenses,net:net,orders:finOrdersCount(sales),ads:totalAds,msgs:totalMsgs,roas:allExpenses>0?totalSales/allExpenses:0};
  finSyncCompareBtn();
  if(finCompareOn()) finRenderMonthCompare();
  finHist.p=finHistLoad();
  finRenderComparison(df,dt,totalSales);
  var elN=document.getElementById('fin-stat-net'); if(elN){ elN.textContent=finPHP(net); elN.style.color=net>=0?'var(--green)':'var(--h-f87171)'; }
  var elA=document.getElementById('fin-stat-ads'); if(elA)elA.textContent=finPHP(totalAds);
  var elCpm=document.getElementById('fin-stat-cpm'); if(elCpm)elCpm.textContent=finPHP(avgCpm);
  var elMsgs=document.getElementById('fin-stat-msgs'); if(elMsgs)elMsgs.textContent=totalMsgs;
  var elO=document.getElementById('fin-stat-orders'); if(elO)elO.textContent=finOrdersCount(sales);
  var elV=document.getElementById('fin-stat-videos'); if(elV)elV.textContent=finVideosCount(sales);
  var adRoas=totalAds>0?(totalSales/totalAds):0;
  // True ROAS = Total sales ÷ Total expenses (ads + iba pang gastos)
  var netRoas=allExpenses>0?totalSales/allExpenses:0;
  var elRoas=document.getElementById('fin-stat-roas'); if(elRoas){ elRoas.textContent=netRoas.toFixed(2)+'x'; elRoas.style.color=netRoas>=1?'var(--green)':'var(--h-f87171)'; }
  var elRoasS=document.getElementById('fin-stat-roas-sub'); if(elRoasS) elRoasS.innerHTML=allExpenses>0?'Sales ÷ Total Expenses · Ads lang: <b>'+adRoas.toFixed(2)+'x</b>':'Walang expenses sa period na ito';
  var avgDaily=adsLog.length?(totalAds/adsLog.length):0;
  var elAvgDaily=document.getElementById('fin-stat-avgdaily'); if(elAvgDaily)elAvgDaily.textContent=finPHP(avgDaily);

  // ── Ads Spend table + trend chart ──
  if(!adsErr){
    renderFinAdsTable(adsLog);
    renderAdsSpendChart(adsLog);
  }


  // ── Sales Target / Gap ──
  try{
    var{data:targetRow}=await sb.from('app_settings').select('value').eq('key','monthly_sales_target').maybeSingle();
    var target=targetRow?parseFloat(targetRow.value):0;
    var gapLabelEl=document.getElementById('fin-target-label');
    var gapValEl=document.getElementById('fin-stat-gap');
    if(target>0){
      var gap=target-totalSales;
      if(gapLabelEl) gapLabelEl.textContent='(of '+finPHP(target)+')';
      if(gapValEl){
        gapValEl.textContent=gap>0?finPHP(gap)+' to go':'Target hit! +'+finPHP(-gap);
        gapValEl.style.color=gap>0?'var(--h-facc15)':'var(--h-4ade80)';
        gapValEl.style.fontSize='22px';
        gapValEl.style.letterSpacing='-0.3px';
        gapValEl.style.textDecoration='none';
      }
    } else {
      if(gapLabelEl) gapLabelEl.textContent='';
      if(gapValEl){ gapValEl.textContent='+ Set target'; gapValEl.style.color='var(--yellow)'; gapValEl.style.fontSize='20px'; gapValEl.style.letterSpacing='normal'; gapValEl.style.textDecoration='underline'; gapValEl.style.textDecorationStyle='dotted'; }
    }
  }catch(e){}

  // ── Top VA Performers ──
  var vaBoard=document.getElementById('fin-va-leaderboard');
  if(vaBoard){
    var perVa={};
    sales.forEach(function(o){
      // Organic = lahat ng sale na Sale Source "Organic" (kahit may VA na naka-tag) + VA na "organic"
      var raw=(o.va_name||'').trim();
      var isOrg=o.sale_source==='Organic' || raw.toLowerCase()==='organic';
      if(!raw && !isOrg) return;
      var name=isOrg?'Organic':raw.charAt(0).toUpperCase()+raw.slice(1).toLowerCase();
      perVa[name]=perVa[name]||{sales:0,orders:0,videos:0};
      perVa[name].sales+=Number(o.sales_amount)||0;
      perVa[name].orders++;
      perVa[name].videos+=finVideos(o);
    });
    var vaNames=Object.keys(perVa).sort(function(a,b){return perVa[b].sales-perVa[a].sales;});
    vaBoard.innerHTML=vaNames.length?vaNames.map(function(name,i){
      var v=perVa[name];
      var mc=i===0?'var(--r-facc15)':i===1?'var(--r-cbd5e1)':i===2?'var(--r-d98c50)':'var(--r-a1a1aa)';
      var medal='<span class="fin-medal" style="--ic:'+mc+'">'+gIcon(i===0?'crown':i<3?'award':'user','rgb('+mc+')',18)+'</span>';
      return '<div style="display:flex;align-items:center;gap:10px;padding:10px 16px;background:'+(i===0?'rgba(var(--r-facc15),0.08)':'var(--bg3)')+';border:0.5px solid '+(i===0?'rgba(var(--r-facc15),0.3)':'var(--border2)')+';border-radius:12px">'
        +medal
        +'<div><div style="font-size:12px;font-weight:700;color:var(--text)">'+name+'</div>'
        +'<div style="font-size:11px;color:var(--green);font-weight:650">'+finPHP(v.sales)+'</div>'
        +'<div style="font-size:10px;color:var(--text3)">'+v.orders+' order'+(v.orders===1?'':'s')+' · '+v.videos+' video'+(v.videos===1?'':'s')+'</div></div>'
        +'</div>';
    }).join(''):'<div style="font-size:11.5px;color:var(--text3)">No VA-tagged sales in this period yet.</div>';
  }

  // ── Daily Breakdown ──
  var dailyBody=document.getElementById('fin-daily-body');
  if(dailyBody){
    if(!df||!dt){
      dailyBody.innerHTML='<div class="table-empty"><div class="table-empty-icon">'+gIcon('calendar-days','var(--h-f59e0b)',30)+'</div>Pick a specific date range above to see the daily breakdown.</div>';
    } else {
      var start=new Date(df+'T00:00:00'), end=new Date(dt+'T00:00:00');
      var spanDays=Math.round((end-start)/86400000)+1;
      if(spanDays>62){
        dailyBody.innerHTML='<div class="table-empty"><div class="table-empty-icon">'+gIcon('calendar-days','var(--h-f59e0b)',30)+'</div>Range is over 2 months — narrow it down (e.g. This Month) for a readable daily list.</div>';
      } else {
        var byDate={};
        sales.forEach(function(o){
          byDate[o.order_date]=byDate[o.order_date]||{total:0,count:0};
          byDate[o.order_date].total+=Number(o.sales_amount)||0;
          byDate[o.order_date].count++;
        });
        var rows=[];
        for(var d=new Date(start); d<=end; d.setDate(d.getDate()+1)){
          var key=d.toISOString().slice(0,10);
          var info=byDate[key]||{total:0,count:0};
          var hasSale=info.count>0;
          rows.push('<div class="table-row" style="grid-template-columns:1.2fr 1fr 1fr 1fr">'
            +'<div class="row-date">'+fmtDate(key)+'</div>'
            +'<div style="font-size:11px;color:var(--text2)">'+info.count+'</div>'
            +'<div style="font-weight:650;color:'+(hasSale?'var(--green)':'var(--text3)')+'">'+finPHP(info.total)+'</div>'
            +'<div><span style="font-size:10px;font-weight:650;padding:3px 9px;border-radius:20px;background:'+(hasSale?'rgba(var(--r-4ade80),0.14);color:var(--h-4ade80)':'rgba(var(--r-ef4444),0.1);color:var(--h-f87171)')+'">'+(hasSale?'Has Sale':'No Sale')+'</span></div>'
            +'</div>');
        }
        dailyBody.innerHTML=rows.reverse().join('');
      }
    }
  }

  // ── Sales table ──
  window._finSalesCache=sales;
  if(!salesErr){
    renderFinSalesTable(finApplySalesSearch(sales));
    renderFinBalanceChip(sales);
  }

  // ── Expenses table ──
  window._finExpCache=expenses;
  if(!expErr){
    expBody.innerHTML=expenses.length?expenses.map(function(e,i){
      return '<div class="table-row" style="grid-template-columns:0.4fr 0.9fr 1.2fr 1.6fr 1fr 1.4fr 32px 32px">'
        +'<div style="color:var(--text3);font-size:11px">'+(expenses.length-i)+'</div>'
        +'<div class="row-date">'+fmtDate(e.expense_date)+'</div>'
        +'<div style="font-size:11px;color:var(--text2)">'+ctEsc(e.category||'—')+'</div>'
        +'<div class="row-name">'+ctEsc(e.item_name||'—')+'</div>'
        +'<div style="font-weight:650;color:var(--h-f87171)">'+finPHP(e.amount)+'</div>'
        +'<div style="font-size:11px;color:var(--text3)">'+ctEsc(e.notes||'—')+'</div>'
        +'<div class="proj-row-del" title="Edit" onclick="editExpense(\''+e.id+'\')" style="color:var(--yellow)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></div>'
        +'<div class="proj-row-del" title="Delete" onclick="deleteExpense(\''+e.id+'\')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg></div>'
        +'</div>';
    }).join(''):'<div class="table-empty"><div class="table-empty-icon">'+gIcon('receipt','var(--h-f87171)',30)+'</div>No expenses in this period yet.</div>';
  }
}

async function exportFinanceCSV(){
  var df=document.getElementById('fin-date-from')?.value||'';
  var dt=document.getElementById('fin-date-to')?.value||'';
  var salesQuery=sb.from('sales_orders').select('*').order('order_date',{ascending:false});
  if(df) salesQuery=salesQuery.gte('order_date',df);
  if(dt) salesQuery=salesQuery.lte('order_date',dt);
  var expQuery=sb.from('business_expenses').select('*').order('expense_date',{ascending:false});
  if(df) expQuery=expQuery.gte('expense_date',df);
  if(dt) expQuery=expQuery.lte('expense_date',dt);
  var adsQuery=sb.from('ads_spend_log').select('*').order('spend_date',{ascending:false});
  if(df) adsQuery=adsQuery.gte('spend_date',df);
  if(dt) adsQuery=adsQuery.lte('spend_date',dt);
  var[{data:sales},{data:expenses},{data:adsLog}]=await Promise.all([salesQuery,expQuery,adsQuery]);
  var esc=function(v){ return '"'+String(v==null?'':v).replace(/"/g,'""')+'"'; };
  var rows=['SALES','Date,Client,Contact,Business,Email,Package,Video Type,Total Amount,Amount Paid,Balance,VA,Status,Notes'];
  (sales||[]).forEach(function(o){
    rows.push([o.order_date,o.client_name,o.contact,o.business,o.email,o.order_package,o.video_type,o.sales_amount,finPaidAmt(o),finBalAmt(o),o.va_name,o.paid_status,o.notes].map(esc).join(','));
  });
  rows.push('');
  rows.push('EXPENSES');
  rows.push('Date,Category,Item,Amount,Notes');
  (expenses||[]).forEach(function(e){
    rows.push([e.expense_date,e.category,e.item_name,e.amount,e.notes].map(esc).join(','));
  });
  rows.push('');
  rows.push('ADS SPEND');
  rows.push('Date,Total Ads Spent,Cost Per Message,Total Messages,Notes');
  (adsLog||[]).forEach(function(a){
    rows.push([a.spend_date,a.total_ads_spent,a.cost_per_message,a.total_messages,a.notes].map(esc).join(','));
  });
  var blob=new Blob([rows.join('\n')],{type:'text/csv'});
  var url=URL.createObjectURL(blob);
  var a=document.createElement('a');
  a.href=url; a.download='sales-expenses-'+new Date().toISOString().slice(0,10)+'.csv';
  a.click();
  URL.revokeObjectURL(url);
}

// ═══════════════════════════════════════
// INVOICE GENERATOR — replicates the Adgenius Service Invoice layout.
// Business header is fixed here to match the letterhead; ask Claude to
// update BIZ_INFO below if the company details ever change.
// ═══════════════════════════════════════
var BIZ_INFO={
  name:'ADGENIUS DIGITAL MARKETING SERVICES',
  prop:'REODEL A. BASALAN - Prop.',
  tinLine:'NONVAT Reg. TIN: 375-724-693-00000',
  address:'42 C. Vizcara St., Purok 1 New Lower Bicutan, City of Taguig NCR, Second District Philippines'
};
// Printer accreditation footer — best-effort reading from the physical
// invoice booklet photo (some fields were blurry). Confirm/correct with
// Del kung may mali, then i-update dito.
var PRINTER_INFO={
  name:'R.A Delos Santos Printing Press-Non VAT Reg. TIN: 164-782-188-000',
  prop:'ROWENA A. DELOS SANTOS - Prop.',
  address:'5235 Demetillo St., Brgy. G.T.D.I, Valenzuela City',
  accredNo:'024MP2024000000004',
  accredDate:'02/22/2024',
  validUntil:'02/21/2029',
  atpNo:'_Au2026_',
  dateIssued:'__/__/2026',
  series:'0001 - 0500 10Booklets (50x2)'
};
var INV_LAST_NO=500; // end of the approved series in PRINTER_INFO.series
var _invCurrentSale=null, _invRecord=null, _invNextNo=null, _invDbReady=true;

function invEl(id){ return document.getElementById(id); }
function invNum(id){ return parseFloat(invEl(id).value)||0; }
function invPad(n){ return String(n).padStart(4,'0'); }
function invRound(n){ return Math.round(n*100)/100; }

function invItemDesc(sale){
  var pkg=sale.order_package&&sale.order_package!=='Custom'?sale.order_package+' package':'';
  var detail=sale.video_type||(pkg?'':sale.notes)||'';
  var n=finVideos(sale);
  return [pkg,detail].filter(Boolean).join(' - ')||(n?n+' video creative'+(n>1?'s':''):sale.order_types.join(' + '));
}

async function openInvoiceModal(saleId){
  var{data:sale}=await sb.from('sales_orders').select('*').eq('id',saleId).maybeSingle();
  if(!sale){ showNotif('Could not load this sale','error'); return; }
  var res=await Promise.all([
    sb.from('sales_invoices').select('*').eq('sale_id',saleId).order('invoice_no',{ascending:false}).limit(1),
    sb.from('sales_invoices').select('details').eq('client_name',sale.client_name||'').order('invoice_no',{ascending:false}).limit(1),
    sb.rpc('next_invoice_no')
  ]);
  _invDbReady=!res[0].error&&!res[2].error;
  _invCurrentSale=sale;
  _invRecord=_invDbReady&&res[0].data[0]||null;
  _invNextNo=_invDbReady?res[2].data:null;

  // A saved invoice reopens as it was; a new one starts from the sale and the client's last TIN and address
  var last=(res[1].data&&res[1].data[0]&&res[1].data[0].details)||{};
  var qty=finVideos(sale)||1, amount=Number(sale.sales_amount)||0;
  var d=Object.assign({
    date:String(sale.order_date||'').slice(0,10),
    saleType:sale.paid_status==='Paid'?'Cash Sales':'Charge Sales',
    name:sale.client_name||'', tin:last.tin||'', address:last.address||'',
    item:invItemDesc(sale), qty:qty, unit:invRound(amount/qty), amount:amount,
    discount:0, wtax:0
  },(_invRecord&&_invRecord.details)||{},{received:finPaidAmt(sale)});
  invEl('inv-date').value=d.date;
  invEl('inv-sale-type').value=d.saleType;
  invEl('inv-client-name').value=d.name;
  invEl('inv-tin').value=d.tin;
  invEl('inv-address').value=d.address;
  invEl('inv-item-desc').value=d.item;
  invEl('inv-qty').value=d.qty;
  invEl('inv-unit-price').value=d.unit;
  invEl('inv-amount').value=d.amount;
  invEl('inv-discount').value=d.discount;
  invEl('inv-wtax').value=d.wtax;
  invEl('inv-received').value=d.received;
  invEl('inv-preview-summary').innerHTML='<strong style="color:var(--yellow)">'+ctEsc(sale.client_name||'—')+'</strong> · '+fmtDate(sale.order_date)+' · '+finPHP(sale.sales_amount)+'<br>Review the details below, then generate the PDF.';
  invShowNumber();
  invEl('invoice-modal').classList.add('open');
}

function invShowNumber(){
  invEl('inv-number').value=_invRecord?invPad(_invRecord.invoice_no):(_invNextNo?invPad(_invNextNo):'');
  var hint=invEl('inv-number-hint');
  if(!_invDbReady) hint.textContent='Hindi pa naka-on ang auto number. I-run muna ang supabase/sales-invoices.sql, o i-type ang number mula sa booklet.';
  else if(_invRecord) hint.innerHTML='May invoice na ang sale na ito. <button type="button" class="ghost-btn" style="font-size:10px;padding:2px 8px" onclick="invNewNumber()">Gumawa ng bagong number</button>';
  else if(!_invNextNo) hint.textContent='Unang invoice sa system: i-type ang susunod na number sa booklet. Automatic na ang mga kasunod.';
  else hint.textContent='Automatic na susunod na number.';
}

// Downpayment and balance can each need an invoice of their own
function invNewNumber(){ _invRecord=null; invShowNumber(); }

// The amount is what the client pays, so quantity only changes the price per piece
function invCalc(from){
  var qty=invNum('inv-qty')||1;
  if(from==='unit') invEl('inv-amount').value=invRound(qty*invNum('inv-unit-price'));
  else invEl('inv-unit-price').value=invRound(invNum('inv-amount')/qty);
}

function closeInvoiceModal(){
  invEl('invoice-modal').classList.remove('open');
}

async function generateInvoicePDF(){
  if(typeof window.jspdf==='undefined'){ showNotif('PDF library failed to load — check your connection and try again.','error'); return; }
  var no=parseInt(invEl('inv-number').value,10);
  if(!(no>0)){ showNotif('Ilagay ang Invoice No.','error'); return; }
  if(no>INV_LAST_NO){ showNotif('Lampas na sa approved series (hanggang '+invPad(INV_LAST_NO)+')','error'); return; }
  var inv={
    date:invEl('inv-date').value, saleType:invEl('inv-sale-type').value,
    name:invEl('inv-client-name').value.trim(), tin:invEl('inv-tin').value.trim(), address:invEl('inv-address').value.trim(),
    item:invEl('inv-item-desc').value.trim(), qty:invNum('inv-qty')||1, unit:invNum('inv-unit-price'), amount:invNum('inv-amount'),
    discount:invNum('inv-discount'), wtax:invNum('inv-wtax')
  };
  if(!inv.name||!inv.date||!inv.item){ showNotif('Kailangan ang name, date at item','error'); return; }
  inv.totalDue=invRound(inv.amount-inv.discount-inv.wtax);
  if(inv.totalDue<0){ showNotif('Mas malaki ang bawas kaysa amount — pakicheck','error'); return; }
  inv.received=Math.min(invNum('inv-received'),inv.totalDue);

  var btn=invEl('inv-generate-btn');
  if(btn.disabled) return;
  btn.disabled=true;
  try{
    if(_invDbReady){
      var row={invoice_no:no,sale_id:_invCurrentSale.id,client_name:inv.name,total_due:inv.totalDue,details:inv,updated_at:new Date().toISOString()};
      var r=_invRecord
        ? await sb.from('sales_invoices').update(row).eq('id',_invRecord.id).select('*').maybeSingle()
        : await sb.from('sales_invoices').insert(row).select('*').maybeSingle();
      if(r.error){
        showNotif(r.error.code==='23505'?'Nagamit na ang Invoice No. '+invPad(no)+'. Isara at buksan ulit para sa susunod na number.':'Hindi na-save ang invoice: '+r.error.message,'error');
        return;
      }
      _invRecord=r.data;
      var listed=(window._finSalesCache||[]).find(function(o){ return o.id===_invCurrentSale.id; });
      if(listed){ listed.invoices=(listed.invoices||[]).filter(function(n){ return n!==no; }).concat(no); finFilterSales(); }
    }
    buildInvoiceDoc(inv,invPad(no)).save('Invoice-'+invPad(no)+'-'+inv.name.replace(/[^a-z0-9]/gi,'')+'.pdf');
    closeInvoiceModal();
    showNotif(_invDbReady?'Invoice generated! 🧾':'Na-generate, pero hindi naitala ang number '+invPad(no)+'. I-run muna ang SQL.',_invDbReady?'success':'error');
  } finally { btn.disabled=false; }
}

// Drawn on a 924 x 1311 grid measured from the BIR invoice PDF, scaled down to an A4-size page.
function buildInvoiceDoc(inv,invNo){
  var k=595.28/924;
  var doc=new window.jspdf.jsPDF({unit:'pt',format:[924*k,1311*k]});
  // The PDF's built-in font has no emoji or fancy letters
  function clean(s){ return String(s).normalize('NFKC').replace(/[\u2013\u2014]/g,'-').replace(/[\u2018\u2019]/g,"'").replace(/[\u201c\u201d]/g,'"').replace(/₱/g,'P').replace(/[^\x20-\x7e\xa0-\xff]/g,'').trim(); }
  function money(n){ return Number(n).toLocaleString('en-PH',{minimumFractionDigits:n%1?2:0,maximumFractionDigits:2}); }
  function font(size,bold){ doc.setFont('helvetica',bold?'bold':'normal'); doc.setFontSize(size*k); }
  function text(s,x,y,size,bold,align,fitW){
    font(size,bold);
    // The scale sticks in the PDF until it is set again, so every text sets it
    doc.text(s,x*k,y*k,{align:align||'left',horizontalScale:fitW?fitW*k/doc.getTextWidth(s):1});
  }
  function box(x1,y1,x2,y2,w,fill){ doc.setLineWidth((w||2)*k); doc.rect(x1*k,y1*k,(x2-x1)*k,(y2-y1)*k,fill?'FD':'S'); }
  function line(x1,y1,x2,y2,w){ doc.setLineWidth((w||2)*k); doc.line(x1*k,y1*k,x2*k,y2*k); }
  function tick(x,y){
    doc.setDrawColor(58,181,74); doc.setLineCap('round');
    line(x,y+9,x+9,y+18,6); line(x+9,y+18,x+27,y-10,6);
    doc.setDrawColor(0); doc.setLineCap('butt');
  }
  // One line if it fits, else two smaller ones; bottom line stays on y
  function fit(s,cx,y,maxW,size,minSize){
    s=clean(s); if(!s) return;
    var lines;
    for(var z=size;;z--){
      font(z,true); lines=doc.splitTextToSize(s,maxW*k);
      if(lines.length===1||(lines.length===2&&z<=16)||z<=minSize) break;
    }
    lines=lines.slice(0,3);
    lines.forEach(function(l,i){ text(l,cx,y-(lines.length-1-i)*z*1.15,z,true,'center'); });
  }
  doc.setDrawColor(0); doc.setTextColor(0);

  text(BIZ_INFO.name,80,63,37,true,'left',577);
  text(BIZ_INFO.prop,80,87,15.5,true);
  text(BIZ_INFO.tinLine,80,108,15.5,true);
  var cut=BIZ_INFO.address.indexOf('City of');
  text(BIZ_INFO.address.slice(0,cut).trim(),80,129,15.5,true);
  text(BIZ_INFO.address.slice(cut),80,150,15.5,true);

  text('SERVICE',726,92,20,false,'center');
  text('INVOICE',726,120,20,true,'center');
  doc.setTextColor(158,42,43); text('No. '+invNo,726,163,33,true,'center'); doc.setTextColor(0);

  box(83,184,110,206); text('CASH SALES',125,201,20);
  box(83,208,110,229); text('CHARGE SALES',125,227,20);
  tick(88,inv.saleType==='Cash Sales'?184:208);
  box(495,180,842,227,3);
  text('DATE:',504,214,24);
  var dp=inv.date.split('-');
  text(dp[1]+'/'+dp[2]+'/'+dp[0],726,215,31,false,'center');

  box(80,234,842,448,3); line(80,277,842,277,3);
  text('SOLD TO:',91,268,22.5,true);
  text('Registered Name:',103,315,23); line(303,320,762,320);
  text('TIN:',103,367,23); line(153,367,766,367);
  text('Business Address:',103,420,23); line(306,420,768,420);
  fit(inv.name,532,313,450,23,13);
  fit(inv.tin,460,360,500,23,13);
  fit(inv.address,537,414,456,23,13);

  var rows=[523,566,616,655,699,740,793,839,885], cols=[434,543,673];
  doc.setFillColor(166,166,166); box(80,464,842,523,3,true);
  text('Item Description/Nature of Service',261,500,18.5,false,'center');
  text('Quantity',488,503,23.5,false,'center');
  text('Unit Cost/Price',608,500,17.5,false,'center');
  text('Amount',758,504,23.5,false,'center');
  box(80,523,842,885,3);
  rows.slice(1,-1).forEach(function(y){ line(80,y,842,y); });
  cols.forEach(function(x){ line(x,464,x,885); });
  fit(inv.item,257,605,340,22,13);
  fit(String(inv.qty),488,605,100,23,13);
  fit(money(inv.unit),608,605,120,22,13);
  fit(money(inv.amount),758,605,158,23,13);

  box(450,892,842,1071,3); line(682,892,682,1071);
  [935,978,1019].forEach(function(y){ line(450,y,842,y); });
  text('Total Sales',676,925,22,true,'right');
  text('Less: Discount',676,954,19,false,'right');
  text('(SC/PWD/NAAC/MOV/SP)',676,972,17,false,'right');
  text('Less: Withholding Tax',676,1009,21,false,'right');
  text('TOTAL AMOUNT DUE',676,1055,20.5,true,'right');
  fit(money(inv.amount),762,922,150,23,13);
  if(inv.discount) fit(money(inv.discount),762,965,150,23,13);
  if(inv.wtax) fit(money(inv.wtax),762,1007,150,23,13);
  fit(money(inv.totalDue),762,1055,150,23,13);

  box(125,937,143,957); text('Received the amount of',152,956,20.5);
  if(inv.received>0){ tick(125,936); fit(money(inv.received),257,1007,280,23,13); }
  line(96,1017,391,1017);

  text('\u201cTHIS DOCUMENT IS',244,1099,22,true,'center');
  text('NOT VALID FOR CLAIM',244,1126,22,true,'center');
  text('OF INPUT TAXES\u201d',244,1153,22,true,'center');

  box(670,1082,842,1166,3); line(670,1124,842,1124);
  text('SC/PWD/NAAC/MOV/',661,1105,15,false,'right');
  text('Solo Parent ID No.:',661,1120,15,false,'right');
  text('SC/PWD/NAAC/MOV/',661,1147,15,false,'right');
  text('Signature:',661,1162,15,true,'right');

  box(80,1187,842,1261,3); box(89,1191,393,1257,1);
  text(PRINTER_INFO.name,96,1203,9.6,true,'left',284);
  text(PRINTER_INFO.prop,96,1213.5,9.6,true);
  text(PRINTER_INFO.address,96,1224,9.6,true);
  text("Printer's Accreditation: "+PRINTER_INFO.accredNo,96,1234,9.6);
  text('Date of Accreditation: '+PRINTER_INFO.accredDate,96,1243.5,9.6);
  text('Valid Until: '+PRINTER_INFO.validUntil,96,1253,9.6);
  text('BIR AUTHORITY TO PRINT NO. OCN '+PRINTER_INFO.atpNo+'_____',415,1213,16.5,false,'left',403);
  text('Date Issued '+PRINTER_INFO.dateIssued,415,1231,16.5);
  text('Approved Series: '+PRINTER_INFO.series,415,1249,16.5,false,'left',353);
  return doc;
}

function exportOutputsCSV(){
  var rows=document.querySelectorAll('#outputs-table-body .table-row');
  var csvRows=['"Editor","Client","Type","Status","URL","Label","Date"'];
  rows.forEach(function(row){
    var cells=row.querySelectorAll('div.row-name,div.row-sub,span,a,div.row-date');
    // Better approach - re-fetch from table data
  });
  // Export from current data
  withNames(sb.from('project_outputs').select('*,projects(client_name,status,fb_page)').order('created_at',{ascending:false}).limit(500))
    .then(function({data}){
      var outputs=data||[];
      var csv=['"#","Client Name","FB Page","Link","Type","Editor","Date Submitted"'].concat(
        outputs.map(function(o,i){
          return [
            outputs.length-i,
            o.projects?.client_name||'',
            o.projects?.fb_page||'',
            o.url||'',
            o.type||'',
            o.profiles?.name||o.profiles?.email||'',
            o.created_at?new Date(o.created_at).toLocaleDateString('en-PH'):''
          ].map(function(v){return '"'+String(v).replace(/"/g,'""')+'"';}).join(',');
        })
      ).join('\n');
      var blob=new Blob([csv],{type:'text/csv'});
      var a=document.createElement('a');
      a.href=URL.createObjectURL(blob);
      a.download='outputs-'+new Date().toISOString().slice(0,10)+'.csv';
      a.click();
      showNotif('Exported! ✓','success');
    });
}

// ═══════════════════════════════════════
// QUICK ASSIGN FROM DASHBOARD
// ═══════════════════════════════════════

async function quickAssignModal(projectId, e){
  e.stopPropagation();
  var{data:editors}=await sb.from('profiles').select('id,name,email').eq('role','editor').order('name');
  if(!editors||!editors.length){showNotif('No editors found','error');return;}
  var proj=allProjects.find(function(p){return p.id===projectId;});
  var projName=proj?.client_name||'Project';
  // Build picker UI
  var picker=document.getElementById('quick-assign-picker');
  if(!picker){
    picker=document.createElement('div');
    picker.id='quick-assign-picker';
    picker.style.cssText='position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);background:var(--bg2);border:0.5px solid var(--border2);border-radius:var(--radius-lg);padding:1.25rem;z-index:9999;min-width:280px;box-shadow:0 16px 48px rgba(var(--r-shadow),calc(0.6*var(--shk)))';
    document.body.appendChild(picker);
  }
  picker.innerHTML='<div style="font-size:13px;font-weight:700;color:var(--text);margin-bottom:4px">Assign project</div>'
    +'<div style="font-size:11px;color:var(--text3);margin-bottom:1rem">'+projName+'</div>'
    +editors.map(function(e){
      var eName=e.name||e.email;
      return '<div onclick="doQuickAssign(\"'+projectId+'\",\"'+e.id+'\",\"'+eName+'\")" style="padding:10px 12px;background:var(--bg3);border:0.5px solid var(--border2);border-radius:var(--radius);margin-bottom:6px;cursor:pointer;display:flex;align-items:center;gap:10px" onmouseover="this.style.borderColor=\'var(--yellow)\'" onmouseout="this.style.borderColor=\'var(--border2)\'">'
        +'<div style="width:28px;height:28px;border-radius:50%;background:var(--yellow-dim);border:1.5px solid var(--yellow);display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;color:var(--yellow)">'+eName[0].toUpperCase()+'</div>'
        +'<div><div style="font-size:12px;font-weight:600;color:var(--text)">'+eName+'</div>'
        +'<div style="font-size:10px;color:var(--text3)">Editor</div></div>'
        +'</div>';
    }).join('')
    +'<button onclick="closeQuickAssign()" style="width:100%;margin-top:8px;padding:8px;background:var(--bg3);border:0.5px solid var(--border2);border-radius:var(--radius);color:var(--text3);cursor:pointer;font-size:12px">Cancel</button>';
  picker.style.display='block';
  // Click outside to close
  setTimeout(function(){
    document.addEventListener('click',function handler(ev){
      if(!picker.contains(ev.target)){closeQuickAssign();document.removeEventListener('click',handler);}
    });
  },100);
}

function closeQuickAssign(){
  var picker=document.getElementById('quick-assign-picker');
  if(picker)picker.style.display='none';
}

async function doQuickAssign(projectId, editorId, editorName){
  await sb.from('projects').update({assigned_to:editorId,updated_at:new Date().toISOString()}).eq('id',projectId);
  allProjects=allProjects.map(function(p){return p.id===projectId?Object.assign({},p,{assigned_to:editorId}):p;});
  // Notify editor
  var proj=allProjects.find(function(p){return p.id===projectId;});
  try{
    await sb.from('notifications').insert({
      user_id:editorId,
      message:'New project assigned to you: "'+(proj?.client_name||'Project')+'" — check My Tasks!',
      type:'assignment',
      project_id:projectId,
      is_read:false
    });
  }catch(e){}
  closeQuickAssign();
  showNotif('Assigned to '+editorName+'! ✓','success');
  // Update local allProjects so tag shows immediately
  allProjects=allProjects.map(function(p){return p.id===projectId?Object.assign({},p,{assigned_to:editorId}):p;});
  loadDashboard();
}


/* ═══════════════════════════════════════════════════════════
   AI IMAGE CREATIVES — JS FUNCTIONS
   Paste at the END of app.js (before the last closing lines)
   ═══════════════════════════════════════════════════════════ */

// ─── STATE ───
var icState = {
  prompts: [],           // array of 15 {name, tagline, subheadline, imagePrompt, bullets, cta}
  images: [],            // generated image URLs
  currentIdx: 0,         // which prompt is being generated
  batchNumber: 1,        // current batch
  usedAngles: [],        // track used creative angles across batches
  isRunning: false,      // auto-generate running
  stopRequested: false   // stop signal
};

// ─── MEGA SYSTEM PROMPT (from doc) ───
function getICSystemPrompt() {
  return `Act as a senior graphic designer, creative strategist, direct-response copywriter, and performance marketer for the Philippine market in 2026.

Your task is to generate HIGH-CONVERTING STATIC IMAGE AD CREATIVE STRATEGIES for Facebook and Instagram Ads.

The goal is to create message-first, scroll-stopping, conversion-focused 1080x1080 static image ads.

RULES:
- Tagline/Headline must be the BIGGEST visual element
- Logo must be minimal only — small corner placement
- Image must instantly communicate the offer within 1-2 seconds
- Must be Meta Ads Policy and Community Standards compliant
- No misleading claims, no guaranteed results, no before-and-after exaggeration
- No direct personal callouts about sensitive topics
- Performance over aesthetics. Message-first always.

PREMIUM QUALITY STANDARD (critical — the output must look like a real agency ad, NOT a cheap AI image):
- Direct like a professional photographer: soft diffused natural or golden-hour light, shallow depth of field, clean intentional composition, editorial quality. NOT a flat, harsh, or random snapshot.
- Realistic Filipino model with natural skin texture and a genuine, believable expression. Premium product staging with clean accurate packaging.
- Reserve clean negative space for text so it never overlaps the face or product label.

TEXT ACCURACY (most important — prevents garbled/misspelled text):
- In every imagePrompt, spell out each on-image text element inside quotes and explicitly instruct that it be rendered with PERFECT, CORRECT SPELLING in clean modern sans-serif typography.
- Keep total on-image text minimal and legible. Fewer words = cleaner render.
- Always include a negative instruction against misspelled/garbled text, clutter, harsh lighting, and cheap stock staging.

FOR EACH CREATIVE, respond with ONLY valid JSON. No markdown, no explanation.`;
}

// ─── BUILD USER PROMPT ───
function buildICUserPrompt(batchNum, usedAngles) {
  var brand = document.getElementById('ic-brand').value.trim();
  var biztype = document.getElementById('ic-biztype').value;
  var product = document.getElementById('ic-product').value.trim();
  var audience = document.getElementById('ic-audience').value.trim();
  var goal = document.getElementById('ic-goal').value;
  var usp = document.getElementById('ic-usp').value.trim();
  var pain = document.getElementById('ic-pain').value.trim();
  var price = document.getElementById('ic-price').value.trim();
  var colors = document.getElementById('ic-colors').value.trim();
  var tone = document.getElementById('ic-tone').value;
  var notes = document.getElementById('ic-notes').value.trim();

  var avoidAngles = usedAngles.length > 0
    ? 'IMPORTANT: Do NOT repeat these angles already used in previous batches: ' + usedAngles.join(', ') + '. Generate 15 completely new and different angles.'
    : '';

  return `Generate exactly 15 high-converting static image ad creative strategies (Batch ${batchNum}) for the following business:

BRAND: ${brand}
BUSINESS TYPE: ${biztype}
PRODUCT/SERVICE: ${product}
TARGET AUDIENCE: ${audience}
MAIN GOAL: ${goal}
KEY BENEFITS/USP: ${usp}
PAIN POINTS: ${pain}
PRICE/OFFER: ${price || 'Not specified'}
BRAND COLORS: ${colors || 'Not specified'}
BRAND TONE: ${tone}
ADDITIONAL NOTES: ${notes || 'None'}

${avoidAngles}

Return ONLY a valid JSON array of exactly 15 objects. Each object must have these exact keys:
{
  "id": 1,
  "name": "Creative Name",
  "angle": "brief angle description for tracking",
  "tagline": "Main headline — biggest text in design",
  "subheadline": "One supporting line",
  "bullets": ["Bullet 1", "Bullet 2", "Bullet 3", "Bullet 4"],
  "cta": "CTA text",
  "colorStyle": "Color direction",
  "imagePrompt": "A complete, premium-grade image generation prompt for a 1080x1080 square Facebook/Instagram static ad. STRUCTURE the prompt in this order: (1) PHOTOGRAPHY — describe a professional editorial-quality photo, NOT a cheap snapshot: specify soft diffused natural window light or warm golden-hour light, shallow depth of field as if shot on a 50mm lens, clean intentional composition with clear negative space reserved for text, realistic Filipino model with natural skin texture and genuine expression, premium product staging with accurate clean packaging and realistic reflections. (2) LAYOUT — describe exactly where text sits and where the model/product sits so text never overlaps faces or product labels; reserve a clean band (top or bottom third) for text. (3) TEXT TO RENDER — you MUST spell out each text element in quotes with an instruction to render it with PERFECT, CORRECT SPELLING and clean modern sans-serif typography, e.g. render the headline text exactly and correctly spelled: '<tagline>' as the largest element; render the sub-line exactly: '<subheadline>'; render these benefit lines exactly and correctly spelled: '<bullet1>', '<bullet2>', '<bullet3>'; render the button text exactly: '<cta>'. Keep total text minimal and legible. Small brand name in one corner only. (4) BRAND — apply the specified brand colors consistently across background, text, and accents for a cohesive premium look. (5) NEGATIVE — end with: 'Avoid: misspelled or garbled text, cluttered layout, harsh flat lighting, oversaturation, cheap stock-photo staging, plastic-looking product, watermark, distorted hands or faces.' The whole thing must look like a real professional agency ad, Meta Ads compliant, no misleading claims, no guaranteed results, no before-and-after."
}

Return ONLY the JSON array. No markdown, no explanation, no extra text.`;
}

// ─── STEP 1: GENERATE 15 PROMPTS ───
async function generateICPrompts() {
  var brand = document.getElementById('ic-brand').value.trim();
  var product = document.getElementById('ic-product').value.trim();
  if (!brand || !product) {
    showNotif('Fill in Brand Name and Product/Service first!', 'error');
    return;
  }

  var btn = document.getElementById('ic-gen-prompts-btn');
  var status = document.getElementById('ic-prompt-status');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Generating 15 strategies...';
  status.textContent = 'Calling Claude AI...';

  try {
    var res = await apiFetch('/api/video-prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system: getICSystemPrompt(),
        prompt: buildICUserPrompt(icState.batchNumber, icState.usedAngles),
        max_tokens: 8000
      })
    });

    // Fallback: try Anthropic directly if video-prompt not available
    if (!res.ok) {
      res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'claude-sonnet-4-6',
          max_tokens: 8000,
          system: getICSystemPrompt(),
          messages: [{ role: 'user', content: buildICUserPrompt(icState.batchNumber, icState.usedAngles) }]
        })
      });
    }

    var data = await res.json();
    var text = '';

    // Handle both response formats
    if (data.content && Array.isArray(data.content)) {
      text = data.content.filter(b => b.type === 'text').map(b => b.text).join('');
    } else if (data.result) {
      text = data.result;
    } else if (data.text) {
      text = data.text;
    }

    // Parse JSON
    var jsonMatch = text.match(/\[[\s\S]*\]/);
    if (!jsonMatch) throw new Error('No JSON array found in response');

    icState.prompts = JSON.parse(jsonMatch[0]);
    icState.images = new Array(icState.prompts.length).fill(null);

    // Track angles for future batches
    icState.prompts.forEach(function(p) {
      if (p.angle) icState.usedAngles.push(p.angle);
    });

    renderICPromptsList();
    document.getElementById('ic-step2').style.display = 'block';
    document.getElementById('ic-batch-badge').style.display = 'inline-flex';
    document.getElementById('ic-batch-badge').textContent = 'Batch ' + icState.batchNumber;
    status.textContent = '✅ 15 strategies ready!';

  } catch(e) {
    console.error(e);
    showNotif('Error generating strategies: ' + e.message, 'error');
    status.textContent = 'Error: ' + e.message;
  }

  btn.disabled = false;
  btn.innerHTML = '⚡ Generate 15 Image Strategies';
}

// ─── RENDER PROMPTS LIST ───
function renderICPromptsList() {
  var list = document.getElementById('ic-prompts-list');
  list.innerHTML = '';
  icState.prompts.forEach(function(p, i) {
    var div = document.createElement('div');
    div.style.cssText = 'background:var(--bg3);border:0.5px solid var(--border2);border-radius:var(--radius);padding:10px 14px;display:flex;align-items:flex-start;gap:12px;transition:all 0.2s';
    div.id = 'ic-prompt-row-' + i;
    div.innerHTML = `
      <div style="width:24px;height:24px;border-radius:50%;background:var(--yellow-dim);border:1.5px solid var(--yellow);display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;color:var(--yellow);flex-shrink:0">${i+1}</div>
      <div style="flex:1;min-width:0">
        <div style="font-size:12px;font-weight:700;color:var(--text);margin-bottom:2px">${p.name}</div>
        <div style="font-size:11px;color:var(--yellow);margin-bottom:3px">"${p.tagline}"</div>
        <div style="font-size:10px;color:var(--text3)">${p.subheadline || ''}</div>
      </div>
      <div id="ic-prompt-status-${i}" style="font-size:10px;color:var(--text3);white-space:nowrap;flex-shrink:0">Pending</div>
    `;
    list.appendChild(div);
  });
}

// ─── STEP 3: AUTO-GENERATE IMAGES ───
async function startAutoGenerate() {
  var apiKey = localStorage.getItem('dalle-api-key') || localStorage.getItem('replicate-key');
  if (!apiKey) {
    showNotif('Set your image API key in Settings first!', 'error');
    return;
  }

  icState.isRunning = true;
  icState.stopRequested = false;
  icState.currentIdx = 0;
  icState.images = new Array(icState.prompts.length).fill(null);

  document.getElementById('ic-step3').style.display = 'block';
  document.getElementById('ic-images-grid').innerHTML = '';
  document.getElementById('ic-download-all-wrap').style.display = 'none';
  document.getElementById('ic-stop-btn').style.display = 'inline-flex';
  document.getElementById('ic-start-btn').disabled = true;
  document.getElementById('ic-start-btn').textContent = '⏳ Generating...';

  // Pre-render empty cards
  var grid = document.getElementById('ic-images-grid');
  icState.prompts.forEach(function(p, i) {
    var card = document.createElement('div');
    card.id = 'ic-card-' + i;
    card.style.cssText = 'background:var(--bg3);border:0.5px solid var(--border2);border-radius:var(--radius-lg);overflow:hidden;position:relative';
    card.innerHTML = `
      <div style="aspect-ratio:1;display:flex;align-items:center;justify-content:center;background:var(--bg4)" id="ic-card-img-${i}">
        <div style="text-align:center;color:var(--text3)">
          <div style="font-size:18px;margin-bottom:4px">🖼️</div>
          <div style="font-size:9px">${i+1}. ${p.name}</div>
        </div>
      </div>
      <div style="padding:8px">
        <div style="font-size:10px;font-weight:600;color:var(--text);margin-bottom:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${p.tagline}</div>
        <div style="font-size:9px;color:var(--text3)">${p.cta || 'Message Us'}</div>
      </div>
    `;
    grid.appendChild(card);
  });

  // Generate one by one
  for (var i = 0; i < icState.prompts.length; i++) {
    if (icState.stopRequested) break;

    icState.currentIdx = i;
    updateICProgress(i);

    // Update prompt row status
    var row = document.getElementById('ic-prompt-row-' + i);
    var rowStatus = document.getElementById('ic-prompt-status-' + i);
    if (row) row.style.borderColor = 'rgba(var(--r-facc15),0.4)';
    if (rowStatus) rowStatus.innerHTML = '<span class="spinner"></span>';

    // Update card
    var cardImg = document.getElementById('ic-card-img-' + i);
    if (cardImg) {
      cardImg.innerHTML = '<div style="text-align:center;color:var(--yellow)"><span class="spinner" style="width:20px;height:20px"></span><div style="font-size:9px;margin-top:6px">Generating...</div></div>';
    }

    try {
      var imgUrl = await generateSingleICImage(icState.prompts[i], i);
      icState.images[i] = imgUrl;

      // Update card with image
      if (cardImg && imgUrl) {
        cardImg.innerHTML = `<img src="${imgUrl}" style="width:100%;height:100%;object-fit:cover" />`;
      }

      // Add download button
      var card = document.getElementById('ic-card-' + i);
      if (card) {
        var dlBtn = document.createElement('button');
        dlBtn.style.cssText = 'position:absolute;top:6px;right:6px;background:rgba(0,0,0,0.7);border:0.5px solid rgba(255,255,255,0.2);border-radius:6px;color:#fff;font-size:10px;padding:3px 8px;cursor:pointer;backdrop-filter:blur(4px)';
        dlBtn.textContent = '↓ Save';
        dlBtn.onclick = (function(url, name) {
          return function() { downloadICImage(url, name); };
        })(imgUrl, icState.prompts[i].name);
        card.appendChild(dlBtn);
      }

      if (row) row.style.borderColor = 'rgba(var(--r-22c55e),0.3)';
      if (rowStatus) rowStatus.innerHTML = '<span style="color:var(--green)">✓ Done</span>';

    } catch(e) {
      console.error('Error on image', i, e);
      if (cardImg) {
        cardImg.innerHTML = '<div style="text-align:center;color:var(--red);font-size:10px;padding:8px">Error<br>' + e.message + '</div>';
      }
      if (rowStatus) rowStatus.innerHTML = '<span style="color:var(--red)">✗ Error</span>';
    }

    // Small delay between generations
    if (!icState.stopRequested) {
      await new Promise(r => setTimeout(r, 800));
    }
  }

  // Done
  icState.isRunning = false;
  document.getElementById('ic-stop-btn').style.display = 'none';
  document.getElementById('ic-start-btn').disabled = false;
  document.getElementById('ic-start-btn').textContent = '🎨 Auto-Generate All Images';

  var successCount = icState.images.filter(Boolean).length;
  updateICProgress(icState.prompts.length, true);

  if (successCount > 0) {
    document.getElementById('ic-download-all-wrap').style.display = 'block';
    document.getElementById('ic-new-batch-btn').style.display = 'inline-flex';
    document.getElementById('ic-batch-info').textContent = successCount + '/' + icState.prompts.length + ' images generated';
    showNotif('✅ ' + successCount + ' creatives generated!', 'success');
  }
}

// ─── GENERATE SINGLE IMAGE ───
async function generateSingleICImage(promptObj, idx) {
  var finalPrompt = promptObj.imagePrompt;

  // Try /api/dalle-generate (existing endpoint)
  var res = await apiFetch('/api/dalle-generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: finalPrompt,
      mode: 'scene',
      type: 'imagecreative',        // hindi 'scene' para di mag-require ng face-lock avatar
      model: 'gpt-image-2',         // PREMIUM: latest flagship, medium quality (~$0.04/img)
      sceneIndex: idx,
      size: '1024x1024',
      clientName: document.getElementById('ic-brand').value.trim() || 'client'
    })
  });

  var data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Generation failed');
  // FIX: ang backend ay nagbabalik ng `url`, hindi `imageUrl`
  var imageUrl = data.url || data.imageUrl;
  if (!imageUrl) throw new Error('No image URL returned');

  return imageUrl;
}

// ─── PROGRESS ───
function updateICProgress(current, done) {
  var total = icState.prompts.length;
  var pct = done ? 100 : Math.round((current / total) * 100);
  document.getElementById('ic-progress-bar').style.width = pct + '%';
  document.getElementById('ic-gen-progress').textContent = done
    ? '✅ Complete — ' + icState.images.filter(Boolean).length + '/' + total + ' generated'
    : 'Generating ' + (current + 1) + ' of ' + total + '...';
}

// ─── STOP ───
function stopImageCreatives() {
  icState.stopRequested = true;
  icState.isRunning = false;
  showNotif('Stopping after current image...', 'error');
  document.getElementById('ic-stop-btn').style.display = 'none';
  document.getElementById('ic-stop-btn2').style.display = 'none';
}

// ─── DOWNLOAD SINGLE ───
function downloadICImage(url, name) {
  var a = document.createElement('a');
  a.href = url;
  a.download = (name || 'creative').replace(/[^a-z0-9]/gi, '-') + '.png';
  a.target = '_blank';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

// ─── DOWNLOAD ALL ───
async function downloadAllICImages() {
  var generated = icState.images.filter(Boolean);
  if (generated.length === 0) {
    showNotif('No images to download!', 'error');
    return;
  }
  showNotif('Downloading ' + generated.length + ' images...', 'success');
  for (var i = 0; i < icState.images.length; i++) {
    if (icState.images[i]) {
      await new Promise(r => setTimeout(r, 300));
      downloadICImage(icState.images[i], icState.prompts[i] ? icState.prompts[i].name : ('creative-' + (i+1)));
    }
  }
}

// ─── NEW BATCH ───
function newICBatch() {
  icState.batchNumber++;
  icState.prompts = [];
  icState.images = [];
  icState.currentIdx = 0;
  icState.isRunning = false;
  icState.stopRequested = false;

  // Reset UI
  document.getElementById('ic-step2').style.display = 'none';
  document.getElementById('ic-step3').style.display = 'none';
  document.getElementById('ic-images-grid').innerHTML = '';
  document.getElementById('ic-prompts-list').innerHTML = '';
  document.getElementById('ic-progress-bar').style.width = '0%';
  document.getElementById('ic-gen-progress').textContent = '';
  document.getElementById('ic-download-all-wrap').style.display = 'none';
  document.getElementById('ic-new-batch-btn').style.display = 'none';
  document.getElementById('ic-stop-btn').style.display = 'none';
  document.getElementById('ic-batch-badge').textContent = 'Batch ' + icState.batchNumber;
  document.getElementById('ic-prompt-status').textContent = '';
  document.getElementById('ic-start-btn').textContent = '🎨 Auto-Generate All Images';
  document.getElementById('ic-start-btn').disabled = false;

  showNotif('Ready for Batch ' + icState.batchNumber + ' — ' + icState.usedAngles.length + ' angles will be avoided!', 'success');

  // Auto-generate new prompts
  generateICPrompts();
}
// ═══════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════
// CREATIVES UPLOAD — v6 (custom dropdowns, filters sa baba, contrast)
// PALITAN ang buong lumang CREATIVES UPLOAD JS section ng ito.
// ═══════════════════════════════════════════════════════════

var forUploadState = { items: [], filtered: [], formOpen: false, allStaff: [], showArchive: false };

function fuToggleForm(){
  forUploadState.formOpen = !forUploadState.formOpen;
  var wrap = document.getElementById('fu-form-wrap');
  var btn = document.getElementById('fu-toggle-btn');
  if (!wrap) return;
  if (forUploadState.formOpen){
    wrap.style.maxHeight = '640px'; wrap.style.opacity = '1'; wrap.style.marginBottom = '20px';
    if (btn) btn.style.opacity = '0.55';
    if (typeof fuSyncFormCategory === 'function') fuSyncFormCategory();
    fuLoadClientOptions();
    // pagkatapos ng open animation, i-visible ang overflow para hindi maputol
    // ang form kapag lumaki (hal. pag custom client name ang pinili)
    setTimeout(function(){ if(forUploadState.formOpen) wrap.style.overflow='visible'; }, 380);
  } else {
    wrap.style.overflow = 'hidden'; // ibalik bago mag-collapse
    wrap.style.maxHeight = '0'; wrap.style.opacity = '0'; wrap.style.marginBottom = '0';
    if (btn) btn.style.opacity = '1';
  }
}

// Populate the custom Client dropdown with real clients/projects so freebies
// submissions link back to the correct project instead of free-typed text
var fuClientOptions = [];
async function fuLoadClientOptions(){
  var list = document.getElementById('fu-client-dd-list');
  if (!list || fuClientOptions.length) { fuRenderClientDd(); return; } // load once
  try {
    var { data:projs } = await sb.from('projects').select('id,client_name').order('client_name');
    var seen = {};
    fuClientOptions = (projs||[]).filter(function(p){
      if (!p.client_name) return false;
      var k = p.client_name.trim().toLowerCase();
      if (seen[k]) return false; seen[k] = 1; return true;
    }).map(function(p){ return { id:p.id, name:p.client_name.trim() }; });
  } catch(e){ fuClientOptions = []; }
  fuRenderClientDd();
}
function fuRenderClientDd(filter){
  var list = document.getElementById('fu-client-dd-list');
  if (!list) return;
  var f = (filter||'').trim().toLowerCase();
  var items = fuClientOptions.filter(function(o){ return !f || o.name.toLowerCase().indexOf(f)>=0; });
  if (!items.length){
    list.innerHTML = '<div style="padding:10px 11px;font-size:12px;color:var(--h-7a7a85)">No match — use \'Type new\' below</div>';
    return;
  }
  list.innerHTML = items.map(function(o){
    return '<div class="fu-dd-item" onclick="fuClientDdPick(\''+o.id+'\', \''+o.name.replace(/'/g,"\\'").replace(/"/g,'&quot;')+'\')">'
      + '<span class="fu-dd-dot" style="background:rgba(var(--r-ffffff),0.2)"></span>'
      + escapeHtml(o.name) + '</div>';
  }).join('');
}
function fuClientDdToggle(){
  var dd = document.getElementById('fu-dd-client');
  if (!dd) return;
  var wasOpen = dd.classList.contains('open');
  document.querySelectorAll('.fu-dd.open').forEach(function(x){ x.classList.remove('open'); });
  if (!wasOpen){
    dd.classList.add('open');
    fuRenderClientDd('');
    var srch = document.getElementById('fu-client-search');
    if (srch){ srch.value=''; setTimeout(function(){ srch.focus(); }, 40); }
  }
}
function fuClientDdFilter(v){ fuRenderClientDd(v); }
function fuClientDdSetLabel(text, isPlaceholder){
  var dd = document.getElementById('fu-dd-client');
  var lbl = dd ? dd.querySelector('[data-label]') : null;
  if (lbl){ lbl.textContent = text; lbl.style.color = isPlaceholder ? 'var(--h-8a8a95)' : 'var(--h-f2f2f5)'; }
}
function fuClientDdPick(pid, name){
  document.getElementById('fu-client-select').value = pid;      // real project id
  document.getElementById('fu-client-project-id').value = pid;
  var nameInput = document.getElementById('fu-client-name');
  if (nameInput){ nameInput.style.display='none'; nameInput.value = name; }
  fuClientDdSetLabel(name, false);
  var dd = document.getElementById('fu-dd-client'); if (dd) dd.classList.remove('open');
}
function fuClientDdPickCustom(){
  document.getElementById('fu-client-select').value = '__custom__';
  document.getElementById('fu-client-project-id').value = '';
  var nameInput = document.getElementById('fu-client-name');
  if (nameInput){ nameInput.style.display='block'; nameInput.value=''; nameInput.focus(); }
  fuClientDdSetLabel('Type new / not listed', false);
  var dd = document.getElementById('fu-dd-client'); if (dd) dd.classList.remove('open');
  // siguraduhing hindi maputol ang form
  var wrap = document.getElementById('fu-form-wrap');
  if (wrap){ wrap.style.overflow='visible'; wrap.style.maxHeight='760px'; }
}

function fuClientSelectChange(){
  var sel = document.getElementById('fu-client-select');
  var nameInput = document.getElementById('fu-client-name');
  var pidInput = document.getElementById('fu-client-project-id');
  if (!sel) return;
  var wrap = document.getElementById('fu-form-wrap');
  if (sel.value === '__custom__'){
    if (nameInput){ nameInput.style.display = 'block'; nameInput.value = ''; nameInput.focus(); }
    if (pidInput) pidInput.value = '';
    if (wrap){ wrap.style.overflow='visible'; wrap.style.maxHeight='760px'; }
  } else if (sel.value === ''){
    if (nameInput){ nameInput.style.display = 'none'; nameInput.value = ''; }
    if (pidInput) pidInput.value = '';
  } else {
    var label = sel.options[sel.selectedIndex].textContent;
    if (nameInput){ nameInput.style.display = 'none'; nameInput.value = label; }
    if (pidInput) pidInput.value = sel.value;
  }
}

// ── CUSTOM DROPDOWN ──
function fuDdToggle(id){
  var dd = document.getElementById(id);
  if (!dd) return;
  var wasOpen = dd.classList.contains('open');
  // isara lahat muna
  document.querySelectorAll('.fu-dd.open').forEach(function(x){ x.classList.remove('open'); });
  if (!wasOpen) dd.classList.add('open');
}
function fuDdPick(ddId, hiddenId, val, itemEl, label){
  var dd = document.getElementById(ddId);
  var hidden = document.getElementById(hiddenId);
  if (dd){
    var lbl = dd.querySelector('[data-label]');
    if (lbl) lbl.textContent = label;
    dd.querySelectorAll('.fu-dd-item').forEach(function(x){ x.classList.remove('active'); });
    if (itemEl) itemEl.classList.add('active');
    dd.classList.remove('open');
  }
  if (hidden){ hidden.value = val; }
  filterForUpload();
}
// isara ang dropdown pag nag-click sa labas
document.addEventListener('click', function(e){
  if (!e.target.closest('.fu-dd')) {
    document.querySelectorAll('.fu-dd.open').forEach(function(x){ x.classList.remove('open'); });
  }
});

// ══════════════════════════════════════════════
// FOR UPLOAD — List / History tabs
// Same behavior as Own Brand Creatives history: logs
// every publish/unpublish/status action with actor + date
// ══════════════════════════════════════════════
var fuHistoryItems=[];

function fuSwitchView(view){
  var listV=document.getElementById('fu-view-list');
  var histV=document.getElementById('fu-view-history');
  var tabL=document.getElementById('fu-tab-list');
  var tabH=document.getElementById('fu-tab-history');
  if(view==='history'){
    if(listV) listV.style.display='none';
    if(histV) histV.style.display='';
    if(tabL) tabL.classList.remove('active');
    if(tabH) tabH.classList.add('active');
    loadFuHistory();
  } else {
    if(histV) histV.style.display='none';
    if(listV) listV.style.display='';
    if(tabH) tabH.classList.remove('active');
    if(tabL) tabL.classList.add('active');
  }
}

async function loadFuHistory(){
  var box=document.getElementById('fu-history-body');
  if(!box) return;
  skelRows('fu-history-body', 4);
  try{
    var r=await sb.from('creatives_upload_log').select('*').order('created_at',{ascending:false}).limit(200);
    fuHistoryItems=r.data||[];
  }catch(e){ fuHistoryItems=[]; }
  if(!fuHistoryItems.length){
    box.innerHTML=emptyState(ICO_INBOX,'No history yet','Publish, unpublish, and status changes will be logged here.');
    return;
  }
  box.innerHTML=fuHistoryItems.map(function(h){
    var act=(h.action||'').toLowerCase();
    var conf={
      'published':{bg:'rgba(var(--r-5eead4),0.14)',c:'var(--h-5eead4)',t:'Published'},
      'unpublished':{bg:'rgba(var(--r-fb923c),0.15)',c:'var(--h-fb923c)',t:'Unpublished'},
      'done':{bg:'rgba(var(--r-facc15),0.14)',c:'var(--h-facc15)',t:'Done'},
      'uploaded':{bg:'rgba(var(--r-60a5fa),0.14)',c:'var(--h-7db4fb)',t:'Uploaded'}
    };
    var cf=conf[act]||{bg:'rgba(var(--r-ffffff),0.06)',c:'var(--h-c8c8d0)',t:(h.action||'\u2014')};
    var badge='<span style="background:'+cf.bg+';color:'+cf.c+';font-size:10px;font-weight:650;padding:3px 9px;border-radius:20px">'+cf.t+'</span>';
    var when=h.created_at?new Date(h.created_at).toLocaleString('en-PH',{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'}):'\u2014';
    return '<div class="ob-hist-row">'
      + '<div class="ob-hist-name">'+escapeHtml(h.page_name||h.project_name||'\u2014')+'</div>'
      + '<div>'+badge+'</div>'
      + '<div class="ob-hist-actor">'+escapeHtml(h.actor_name||'Someone')+'</div>'
      + '<div class="ob-hist-date">'+when+'</div>'
      + '</div>';
  }).join('');
}

// Same as obLogHistory — tinatawag tuwing may status change
async function fuLogHistory(creative, action){
  try{
    var actorName=(currentUser && (currentUser.user_metadata && currentUser.user_metadata.name || currentUser.email)) || 'Someone';
    await sb.from('creatives_upload_log').insert({
      creative_id: creative && creative.id || null,
      project_name: creative && creative.project_name || null,
      page_name: (creative && creative.content_type) || (creative && creative.project_name) || null,
      action: action,
      actor_id: currentUser && currentUser.id || null,
      actor_name: actorName
    });
  }catch(e){ console.error('fuLogHistory failed:', e); }
}

async function loadForUpload(){
  skelRows('fu-table-body', 5);
  var nowIso = new Date().toISOString();
  // ARCHIVE (hindi na delete): kapag lampas na sa 48h ang published creative,
  // itatago na lang sa main list pero mananatili sa database para sa tracking.
  // Admin lang ang makakakita nito sa Archive tab.
  try {
    await sb.from('creatives_upload')
      .update({ archived: true })
      .lt('expires_at', nowIso)
      .not('expires_at','is',null)
      .neq('archived', true);
  } catch(e){ console.log('Archive skip:', e.message); }

  try {
    var { data:staff } = await sb.from('profiles').select('name,email').order('name',{ascending:true});
    forUploadState.allStaff = (staff||[]).map(function(s){ return s.name || s.email; }).filter(Boolean);
  } catch(e){ forUploadState.allStaff = []; }

  var { data } = await sb.from('creatives_upload')
    .select('*')
    .order('created_at', { ascending:false });
  forUploadState.items = data || [];

  // Populate CUSTOM staff dropdown menu
  var staffMenu = document.getElementById('fu-dd-staff-menu');
  var hiddenOwner = document.getElementById('fu-owner-filter');
  if (staffMenu){
    var names = forUploadState.allStaff.slice();
    forUploadState.items.forEach(function(c){ if (c.owner_name && names.indexOf(c.owner_name)<0) names.push(c.owner_name); });
    var html = '<div class="fu-dd-item active" data-val="" onclick="fuDdPick(\'fu-dd-staff\',\'fu-owner-filter\',\'\',this,\'All staff\')">All staff</div>';
    names.forEach(function(name){
      var safe = escapeHtml(name);
      html += '<div class="fu-dd-item" data-val="'+safe+'" onclick="fuDdPick(\'fu-dd-staff\',\'fu-owner-filter\',\''+safe.replace(/'/g,"\\'")+'\',this,\''+safe.replace(/'/g,"\\'")+'\')">'+safe+'</div>';
    });
    staffMenu.innerHTML = html;
    // sync hidden select options
    if (hiddenOwner){
      hiddenOwner.innerHTML = '<option value=""></option>' + names.map(function(n){ return '<option value="'+escapeHtml(n)+'"></option>'; }).join('');
    }
  }

  var waiting = forUploadState.items.filter(function(c){ return c.status !== 'Published'; }).length;
  var published = forUploadState.items.filter(function(c){ return c.status === 'Published'; }).length;
  var freebiesDone = forUploadState.items.filter(function(c){ return c.is_freebies && c.status === 'Done'; }).length;
  var wEl = document.getElementById('fu-waiting-count');
  var pEl = document.getElementById('fu-published-count');
  var fdEl = document.getElementById('fu-freebies-done-count');
  if (wEl) wEl.textContent = waiting;
  if (pEl) pEl.textContent = published;
  if (fdEl) fdEl.textContent = freebiesDone;

  filterForUpload();
}

function filterForUpload(){
  var q = (document.getElementById('fu-search')?.value || '').toLowerCase();
  var owner = document.getElementById('fu-owner-filter')?.value || '';
  var status = document.getElementById('fu-status-filter')?.value || '';
  var pageF = document.getElementById('fu-page-filter')?.value || '';
  var catF = (typeof fuActiveCat !== 'undefined' && fuActiveCat)
    ? fuActiveCat
    : (document.getElementById('fu-cat-filter')?.value || '');
  var archiveView = forUploadState.showArchive === true;
  if (typeof fuUpdateCatCounts === 'function') fuUpdateCatCounts();
  forUploadState.filtered = forUploadState.items.filter(function(c){
    // Archive view = archived lang; Main view = hindi archived
    var isArchived = c.archived === true;
    if (archiveView !== isArchived) return false;
    var matchQ = !q ||
      (c.project_name||'').toLowerCase().includes(q) ||
      (c.owner_name||'').toLowerCase().includes(q) ||
      (c.headline||'').toLowerCase().includes(q) ||
      (c.ad_copy||'').toLowerCase().includes(q) ||
      (c.client_name||'').toLowerCase().includes(q);
    var matchOwner = !owner || c.owner_name === owner;
    var matchStatus = !status || c.status === status;
    var matchPage = !pageF || c.content_type === pageF;
    var matchCat = !catF || c.category === catF;
    return matchQ && matchOwner && matchStatus && matchPage && matchCat;
  });
  renderForUpload();
}

// ═══════════════════════════════════════════
// API CONNECTORS (BYOK) — Settings page
// ═══════════════════════════════════════════
var CONNECTORS = [
  {
    id: 'openai', name: 'OpenAI', sub: 'GPT Image 2 — static ad creatives',
    icon: '◉', iconBg: 'rgba(var(--r-4ade80),0.1)', iconColor: 'var(--h-6ee7a0)',
    placeholder: 'sk-...', keyUrl: 'https://platform.openai.com/api-keys',
    keyUrlLabel: 'platform.openai.com', available: true
  },
  {
    id: 'grok', name: 'Grok — xAI', sub: 'Image at text generation',
    icon: '𝕏', iconBg: 'rgba(var(--r-ffffff),0.06)', iconColor: 'var(--h-e8e8ec)',
    placeholder: 'xai-...', keyUrl: 'https://console.x.ai',
    keyUrlLabel: 'console.x.ai', available: true
  },
  {
    id: 'gemini', name: 'Google Gemini / Veo', sub: 'Image at video generation',
    icon: '◆', iconBg: 'rgba(var(--r-60a5fa),0.12)', iconColor: 'var(--h-7db4fb)',
    placeholder: 'AIza...', keyUrl: 'https://aistudio.google.com/apikey',
    keyUrlLabel: 'aistudio.google.com', available: true
  },
  {
    id: 'flow', name: 'Google Flow', sub: 'Walang public API — hindi maikokonekta',
    icon: '▶', iconBg: 'rgba(var(--r-ffffff),0.04)', iconColor: 'var(--h-8a8a95)',
    available: false,
    note: 'Ang Flow ay consumer app lang — walang API na pwedeng tawagin mula dito. Para magamit ang Flow account mo, kailangan ng browser extension (AdFlow), hindi sa loob ng AdGenius Marketing Agency.'
  }
];

var connectorState = {};

async function loadConnectors(){
  var wrap = document.getElementById('conn-list');
  if (!wrap) return;
  try {
    var r = await sb.from('api_connectors').select('provider,status,last_tested_at,api_key');
    connectorState = {};
    (r.data || []).forEach(function(row){
      connectorState[row.provider] = {
        status: row.status,
        lastTested: row.last_tested_at,
        masked: maskKey(row.api_key)
      };
    });
  } catch(e){ connectorState = {}; }
  renderConnectors();
}

function maskKey(k){
  if (!k) return '';
  if (k.length <= 10) return k.slice(0,3) + '••••';
  return k.slice(0,4) + '••••••••••••••••' + k.slice(-4);
}

function renderConnectors(){
  var wrap = document.getElementById('conn-list');
  if (!wrap) return;
  wrap.innerHTML = CONNECTORS.map(function(c){
    if (!c.available){
      return '<div class="conn-card unavailable">'
        + '<div class="conn-top">'
        +   '<div class="conn-ico" style="background:'+c.iconBg+';color:'+c.iconColor+'">'+c.icon+'</div>'
        +   '<div style="flex:1"><div class="conn-name" style="color:var(--h-8a8a95)">'+c.name+'</div><div class="conn-sub">'+c.sub+'</div></div>'
        +   '<span class="conn-badge" style="background:rgba(var(--r-ffffff),0.04);color:var(--h-8a8a95);border:0.5px solid rgba(var(--r-ffffff),0.08)">Unavailable</span>'
        + '</div>'
        + '<div class="conn-body"><div class="conn-note" style="margin-top:0">'+c.note+'</div></div>'
        + '</div>';
    }

    var st = connectorState[c.id];
    var isConn = st && st.masked;
    var badge = isConn
      ? '<span class="conn-badge" style="background:rgba(var(--r-4ade80),0.16);color:var(--h-6ee7a0);border:0.5px solid rgba(var(--r-4ade80),0.35)">● Connected</span>'
      : '<span class="conn-badge" style="background:rgba(var(--r-ffffff),0.05);color:var(--h-8a8a95);border:0.5px solid rgba(var(--r-ffffff),0.1)">Not connected</span>';

    var body;
    if (isConn){
      var tested = '';
      if (st.status === 'working') tested = 'Huling na-test: <b style="color:var(--h-6ee7a0)">gumagana</b>';
      else if (st.status === 'failed') tested = 'Huling na-test: <b style="color:var(--h-f87171)">hindi gumana</b>';
      else tested = 'Hindi pa na-test';
      if (st.lastTested) tested += ' · ' + new Date(st.lastTested).toLocaleString('en-PH', { month:'short', day:'numeric', hour:'numeric', minute:'2-digit' });

      body = '<div class="conn-body">'
        + '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">'
        +   '<span style="font-family:ui-monospace,monospace;font-size:12px;color:var(--h-9a9aa5);flex:1;min-width:180px">'+st.masked+'</span>'
        +   '<button class="conn-btn ghost" onclick="testConnector(\''+c.id+'\')" id="conn-test-'+c.id+'">Test</button>'
        +   '<button class="conn-btn" onclick="disconnectConnector(\''+c.id+'\')" style="background:rgba(var(--r-ef4444),0.12);color:var(--h-f87171);border:0.5px solid rgba(var(--r-ef4444),0.3)">Disconnect</button>'
        + '</div>'
        + '<div class="conn-note">'+tested+'</div>'
        + '</div>';
    } else {
      body = '<div class="conn-body">'
        + '<input class="conn-in" id="conn-key-'+c.id+'" placeholder="'+c.placeholder+'" autocomplete="off"/>'
        + '<div style="display:flex;gap:9px;margin-top:10px">'
        +   '<button class="conn-btn" onclick="saveConnector(\''+c.id+'\')" style="background:var(--yellow,var(--h-facc15));color:var(--h-111111)" id="conn-save-'+c.id+'">Connect</button>'
        + '</div>'
        + '<div class="conn-note">Kunin ang key sa <a class="conn-link" href="'+c.keyUrl+'" target="_blank" rel="noopener">'+c.keyUrlLabel+'</a> — kailangan ng billing account.</div>'
        + '</div>';
    }

    return '<div class="conn-card'+(isConn?' connected':'')+'">'
      + '<div class="conn-top">'
      +   '<div class="conn-ico" style="background:'+c.iconBg+';color:'+c.iconColor+'">'+c.icon+'</div>'
      +   '<div style="flex:1"><div class="conn-name">'+c.name+'</div><div class="conn-sub">'+c.sub+'</div></div>'
      +   badge
      + '</div>'
      + body
      + '</div>';
  }).join('');
}

async function saveConnector(provider){
  var input = document.getElementById('conn-key-' + provider);
  var key = input ? input.value.trim() : '';
  if (!key){ showNotif('Ilagay muna ang API key', 'error'); return; }

  var btn = document.getElementById('conn-save-' + provider);
  if (btn){ btn.disabled = true; btn.textContent = 'Connecting...'; }

  try {
    var u = await sb.auth.getUser();
    var uid = u?.data?.user?.id;
    if (!uid) throw new Error('Not signed in');

    var r = await sb.from('api_connectors').upsert({
      user_id: uid,
      provider: provider,
      api_key: key,
      status: 'untested',
      updated_at: new Date().toISOString()
    }, { onConflict: 'user_id,provider' });

    if (r.error) throw new Error(r.error.message);

    showNotif('Connected ✓ — i-test mo para masiguro', 'success');
    await loadConnectors();
    testConnector(provider);
  } catch(e){
    showNotif('Hindi na-save: ' + e.message, 'error');
    if (btn){ btn.disabled = false; btn.textContent = 'Connect'; }
  }
}

async function testConnector(provider){
  var btn = document.getElementById('conn-test-' + provider);
  if (btn){ btn.disabled = true; btn.textContent = 'Testing...'; }
  try {
    var key = await getUserApiKey(provider);
    if (!key) throw new Error('Walang naka-save na key');

    var res = await fetch('/api/test-connector', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: provider, apiKey: key })
    });
    var d = await res.json();
    var ok = d.ok === true;

    var u = await sb.auth.getUser();
    var uid = u?.data?.user?.id;
    if (uid){
      await sb.from('api_connectors')
        .update({ status: ok ? 'working' : 'failed', last_tested_at: new Date().toISOString() })
        .eq('user_id', uid).eq('provider', provider);
    }
    showNotif(ok ? 'Gumagana ang key ✓' : ('Hindi gumana: ' + (d.error || 'invalid key')), ok ? 'success' : 'error');
    await loadConnectors();
  } catch(e){
    showNotif('Test failed: ' + e.message, 'error');
    if (btn){ btn.disabled = false; btn.textContent = 'Test'; }
  }
}

async function disconnectConnector(provider){
  if (!confirm('Tanggalin ang key na ito?')) return;
  try {
    var u = await sb.auth.getUser();
    var uid = u?.data?.user?.id;
    if (!uid) throw new Error('Not signed in');
    var r = await sb.from('api_connectors').delete().eq('user_id', uid).eq('provider', provider);
    if (r.error) throw new Error(r.error.message);
    showNotif('Disconnected', 'success');
    await loadConnectors();
  } catch(e){
    showNotif('Hindi natanggal: ' + e.message, 'error');
  }
}

// Kunin ang user key para sa isang provider (ginagamit sa generation)
async function getUserApiKey(provider){
  try {
    var r = await sb.from('api_connectors').select('api_key,status').eq('provider', provider).maybeSingle();
    if (r.data && r.data.api_key) return r.data.api_key;
  } catch(e){}
  return null;
}

// ── TAGS (Freebies / Direct client) ──
var fuTags = { freebies: false, direct: false };
function fuToggleTag(which){
  fuTags[which] = !fuTags[which];
  var el = document.getElementById(which === 'freebies' ? 'fu-tag-freebies' : 'fu-tag-direct');
  if (el) el.classList.toggle('on', fuTags[which]);
}
function fuResetTags(){
  fuTags = { freebies: false, direct: false };
  ['fu-tag-freebies','fu-tag-direct'].forEach(function(id){
    var el = document.getElementById(id);
    if (el) el.classList.remove('on');
  });
}

// ── ARCHIVE TOGGLE (admin only) ──
function fuToggleArchive(){
  if (currentUserRole !== 'admin'){ showNotif('Admin only', 'error'); return; }
  forUploadState.showArchive = !forUploadState.showArchive;
  var btn = document.getElementById('fu-archive-btn');
  if (btn){
    if (forUploadState.showArchive){
      btn.style.background = 'rgba(var(--r-facc15),0.16)';
      btn.style.color = 'var(--yellow)';
      btn.style.borderColor = 'rgba(var(--r-facc15),0.45)';
      btn.innerHTML = "<svg width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='1.8' style='vertical-align:-2px;margin-right:6px'><rect x='2' y='4' width='20' height='5' rx='1'/><path d='M4 9v9a2 2 0 002 2h12a2 2 0 002-2V9'/><line x1='10' y1='13' x2='14' y2='13'/></svg>Viewing Archive — back to Active";
    } else {
      btn.style.background = 'var(--bg2,var(--h-17171b))';
      btn.style.color = 'var(--text2,var(--h-c8c8d0))';
      btn.style.borderColor = 'rgba(var(--r-ffffff),0.09)';
      btn.innerHTML = "<svg width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='1.8' style='vertical-align:-2px;margin-right:6px'><rect x='2' y='4' width='20' height='5' rx='1'/><path d='M4 9v9a2 2 0 002 2h12a2 2 0 002-2V9'/><line x1='10' y1='13' x2='14' y2='13'/></svg>Archive (tracking)";
    }
  }
  filterForUpload();
}

function fuCountdown(expiresAt){
  if (!expiresAt) return '';
  var ms = new Date(expiresAt) - new Date();
  if (ms <= 0) return '<span style="font-size:9px;color:var(--text3)">Archiving...</span>';
  var h = Math.floor(ms / (1000*60*60));
  var m = Math.floor((ms % (1000*60*60)) / (1000*60));
  var label = h > 0 ? ('Archives in ' + h + 'h') : ('Archives in ' + m + 'm');
  return '<div style="font-size:9px;color:var(--h-f5a623);margin-top:4px;font-weight:600;display:flex;align-items:center;gap:3px"><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>' + label + '</div>';
}

function fuPageBadge(page){
  if (!page) return '<span style="color:var(--h-8a8a95)">—</span>';
  var styles = {
    'VIRAL UGC':       { bg:'rgba(var(--r-a78bfa),0.16)', c:'var(--h-b9a5fc)', bd:'rgba(var(--r-a78bfa),0.4)' },
    'HCSI':            { bg:'rgba(var(--r-facc15),0.16)',  c:'var(--h-fbd94f)', bd:'rgba(var(--r-facc15),0.4)' },
    'AI UNIVERSITY':   { bg:'rgba(var(--r-60a5fa),0.16)',  c:'var(--h-7db4fb)', bd:'rgba(var(--r-60a5fa),0.4)' },
    'MERCH CREATIVES': { bg:'rgba(var(--r-4ade80),0.16)',  c:'var(--h-6ee7a0)', bd:'rgba(var(--r-4ade80),0.4)' },
    'BATIK MALONG':    { bg:'rgba(var(--r-f472b6),0.16)', c:'var(--h-f792c4)', bd:'rgba(var(--r-f472b6),0.4)' },
    'BATIK BAG':       { bg:'rgba(var(--r-fb923c),0.16)',  c:'var(--h-fcae72)', bd:'rgba(var(--r-fb923c),0.4)' }
  };
  var s = styles[page] || { bg:'rgba(var(--r-ffffff),0.06)', c:'var(--h-c8c8d0)', bd:'rgba(var(--r-ffffff),0.12)' };
  return '<span style="font-size:9px;padding:4px 12px;border-radius:20px;background:'+s.bg+';color:'+s.c+';border:0.5px solid '+s.bd+';font-weight:750;letter-spacing:0.03em">'+escapeHtml(page)+'</span>';
}

function fuStaffChip(name){
  name = name || 'Unknown';
  var initial = name.trim().charAt(0).toUpperCase();
  var colors = ['var(--h-f472b6)','var(--h-38bdf8)','var(--h-a78bfa)','var(--h-34d399)','var(--h-fbbf24)','var(--h-fb7185)','var(--h-22d3ee)','var(--h-c084fc)'];
  var idx = 0; for (var i=0;i<name.length;i++){ idx += name.charCodeAt(i); }
  var col = colors[idx % colors.length];
  return '<div style="display:flex;align-items:center;gap:9px">'
    + '<div style="width:28px;height:28px;border-radius:50%;background:color-mix(in srgb,'+col+' 15%,transparent);border:0.5px solid color-mix(in srgb,'+col+' 40%,transparent);color:'+col+';display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:750;flex-shrink:0">'+initial+'</div>'
    + '<span style="font-size:12px;font-weight:600;color:var(--h-d4d4dc)">'+escapeHtml(name)+'</span>'
    + '</div>';
}

function fuViewAdCopy(id){
  var c = forUploadState.items.find(function(x){ return x.id === id; });
  if (!c || !c.ad_copy) return;
  var el = document.getElementById('fu-adcopy-text');
  var modal = document.getElementById('fu-adcopy-modal');
  if (el) el.textContent = c.ad_copy;
  if (modal) modal.style.display = 'flex';
}
function fuCloseAdCopy(){
  var modal = document.getElementById('fu-adcopy-modal');
  if (modal) modal.style.display = 'none';
}
function fuCopyAdCopy(btn){
  var txt = document.getElementById('fu-adcopy-text')?.textContent || '';
  navigator.clipboard.writeText(txt).then(function(){
    if (btn){
      var orig = btn.innerHTML;
      btn.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg> Copied!';
      setTimeout(function(){ btn.innerHTML = orig; }, 1500);
    }
    if (typeof showNotif==='function') showNotif('Ad copy copied! ✓','success');
  });
}

function fuCopyHeadline(text){
  if (!text) return;
  navigator.clipboard.writeText(text).then(function(){
    if (typeof showNotif==='function') showNotif('Headline copied! ✓','success');
  });
}

// ═══════════════════════════════════════════════════════════
// CREATIVES UPLOAD — v7 PATCH (capsule status dropdown per row)
//
// DALAWANG BAGAY LANG ANG PAPALITAN — hindi buong file:
//
// PALIT A: Ang `renderForUpload` function (buong function)
// PALIT B: Idagdag ang bagong status-dropdown functions + CSS
//
// Hanapin sa app.js: function renderForUpload(){
// Palitan ang BUONG renderForUpload ng version sa baba.
// Tapos idagdag ang bagong functions PAGKATAPOS ng fuDelete.
// ═══════════════════════════════════════════════════════════

// ─────────────────────────────────────────
// PALIT A — Buong renderForUpload (may capsule status)
// ─────────────────────────────────────────
function renderForUpload(){
  var body = document.getElementById('fu-table-body');
  if (!body) return;
  var head = document.getElementById('fu-table-head');
  if (head){
    head.style.gridTemplateColumns = '0.9fr 2.2fr 1fr 0.9fr 0.8fr 0.55fr 0.6fr 0.8fr 0.9fr 1.1fr';
    head.innerHTML = '<span>Staff</span><span>Project name</span><span>New client</span><span>Page</span><span>Tags</span><span>Ad copy</span><span>File link</span><span>Headline</span><span>Date uploaded</span><span>Status</span>';
  }

  var items = forUploadState.filtered;
  if (!items.length){
    body.innerHTML = '<div class="table-empty"><div class="table-empty-icon">'
      + '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="var(--h-8a8a95)" stroke-width="1.5"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>'
      + '</div>No creatives yet in <b style="color:var(--h-facc15)">'+escapeHtml(fuActiveCat)+'</b>. Click "Add creative" above!</div>';
    return;
  }
  body.innerHTML = items.map(function(c){
    var d = new Date(c.created_at);
    var dateMain = d.toLocaleDateString('en-PH',{month:'short',day:'numeric'});
    var dateYear = d.toLocaleDateString('en-PH',{year:'numeric'});
    var dateTime = d.toLocaleTimeString('en-PH',{hour:'numeric',minute:'2-digit'});
    var isPublished = c.status === 'Published';
    var adCopy = c.ad_copy
      ? '<button class="fu-adcopy-btn" data-id="'+c.id+'" style="cursor:pointer;color:var(--yellow);background:none;border:none;font-size:11px;font-weight:600;display:inline-flex;align-items:center;gap:4px;padding:0"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>View</button>'
      : '<span style="color:var(--h-8a8a95)">—</span>';
    var fileLink = c.file_link ? '<a href="'+ctHref(c.file_link)+'" target="_blank" rel="noopener" style="color:var(--yellow);font-size:11px;font-weight:600;display:inline-flex;align-items:center;gap:4px"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 13a5 5 0 007 0l3-3a5 5 0 00-7-7l-1 1"/><path d="M14 11a5 5 0 00-7 0l-3 3a5 5 0 007 7l1-1"/></svg>Open</a>' : '<span style="color:var(--h-8a8a95)">—</span>';
    var headline = c.headline
      ? '<button class="fu-headline-btn" data-headline="'+escapeHtml(c.headline)+'" title="Click to copy" style="cursor:pointer;background:none;border:none;color:var(--h-d4d4dc);font-size:11px;text-align:left;padding:0;display:inline-flex;align-items:center;gap:5px">'+escapeHtml(c.headline.substring(0,26))+(c.headline.length>26?'…':'')+'<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="var(--h-8a8a95)" stroke-width="2" style="flex-shrink:0"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg></button>'
      : '<span style="color:var(--h-8a8a95)">—</span>';

    // ── CAPSULE STATUS DROPDOWN ──
    var isDone = c.status === 'Done';
    var pillText  = isPublished ? 'var(--h-4ade80)' : (isDone ? 'var(--h-facc15)' : 'var(--h-f87171)');
    var pillBorder= isPublished ? 'rgba(var(--r-22c55e),0.45)' : (isDone ? 'rgba(var(--r-facc15),0.45)' : 'rgba(var(--r-ef4444),0.45)');
    var pillBg    = isPublished ? 'linear-gradient(180deg,rgba(var(--r-22c55e),0.22),rgba(var(--r-22c55e),0.12))' : (isDone ? 'linear-gradient(180deg,rgba(var(--r-facc15),0.22),rgba(var(--r-facc15),0.12))' : 'linear-gradient(180deg,rgba(var(--r-ef4444),0.22),rgba(var(--r-ef4444),0.12))');
    var statusCell =
      '<div class="fu-status-dd" id="fu-sdd-'+c.id+'">'
      + '<button class="fu-status-pill" onclick="fuStatusToggle(\''+c.id+'\')" style="background:'+pillBg+';color:'+pillText+';border:0.5px solid '+pillBorder+'">'
      +   '<span class="fu-pill-dot" style="background:'+pillText+'"></span>'
      +   '<span>'+c.status+'</span>'
      +   '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"/></svg>'
      + '</button>'
      + '<div class="fu-status-menu">'
      +   '<div class="fu-status-opt" onclick="fuStatusPick(\''+c.id+'\',\'Unpublished\')"><span class="fu-pill-dot" style="background:var(--h-f87171)"></span>Unpublished</div>'
      +   '<div class="fu-status-opt" onclick="fuStatusPick(\''+c.id+'\',\'Done\')"><span class="fu-pill-dot" style="background:var(--h-facc15)"></span>Done</div>'
      +   '<div class="fu-status-opt" onclick="fuStatusPick(\''+c.id+'\',\'Published\')"><span class="fu-pill-dot" style="background:var(--h-4ade80)"></span>Published</div>'
      + '</div>'
      + (isPublished ? fuCountdown(c.expires_at) : '')
      + '</div>';

    var namingTag = (c.rush?'<span class="fin-ctag rush">Rush</span>':'')+(c.details?'<div class="row-sub">'+escapeHtml(c.details)+'</div>':'');
    var giveLink = c.is_freebies && c.status === 'Unpublished'
      ? '<div class="fu-give"><input class="form-input" id="fu-link-'+c.id+'" type="url" placeholder="Drive link ng freebies" aria-label="Link ng freebies" value="'+ctEsc(c.file_link)+'"/><button type="button" class="yellow-btn" onclick="freebiesQuickSubmit(\''+c.id+'\',\'fu-link-'+c.id+'\')">Done</button></div>' : '';
    var newClientCell = c.client_name
      ? '<div class="fu-newclient">'
        + '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>'
        + '<span>'+escapeHtml(c.client_name)+'</span></div>'
      : '<span style="color:var(--h-7a7a85);font-size:11px">—</span>';
    var tagsCell = '';
    if (c.is_freebies) tagsCell += '<span class="fu-row-tag" style="background:rgba(var(--r-4ade80),0.14);color:var(--h-6ee7a0);border:0.5px solid rgba(var(--r-4ade80),0.3)">Freebies</span>';
    if (c.is_direct_client) tagsCell += '<span class="fu-row-tag" style="background:rgba(var(--r-60a5fa),0.14);color:var(--h-7db4fb);border:0.5px solid rgba(var(--r-60a5fa),0.3)">Direct client</span>';
    if (!tagsCell) tagsCell = '<span style="color:var(--h-7a7a85);font-size:11px">—</span>';

    return '<div class="table-row fu-row'+(c.is_freebies?' fu-gift':'')+'" style="grid-template-columns:0.9fr 2.2fr 1fr 0.9fr 0.8fr 0.55fr 0.6fr 0.8fr 0.9fr 1.1fr;align-items:center">'
      + '<div>'+fuStaffChip(c.owner_name)+'</div>'
      + '<div><div class="row-name" style="font-weight:600;color:var(--h-f4f4f7)">'+escapeHtml(c.project_name||'—')+'</div>'+namingTag+fuFreebiesTag(c)+giveLink+'</div>'
      + '<div>'+newClientCell+'</div>'
      + '<div>'+fuPageBadge(c.content_type)+'</div>'
      + '<div style="display:flex;flex-wrap:wrap;gap:3px">'+tagsCell+'</div>'
      + '<div>'+adCopy+'</div>'
      + '<div>'+fileLink+'</div>'
      + '<div>'+headline+'</div>'
      + '<div><div style="font-size:12px;font-weight:600;color:var(--h-e8e8ec)">'+dateMain+'</div><div style="font-size:9px;color:var(--h-7a7a85);margin-top:1px">'+dateYear+' · '+dateTime+'</div></div>'
      + '<div style="display:flex;align-items:center;gap:8px">'+statusCell
      +   (currentUserRole==='admin'?'<button class="fu-del-btn" data-id="'+c.id+'" style="background:none;border:none;color:var(--h-8a8a95);cursor:pointer;font-size:12px">✕</button>':'')
      + '</div>'
      + '</div>';
  }).join('');

  body.querySelectorAll('.fu-del-btn').forEach(function(btn){
    btn.addEventListener('click', function(){ fuDelete(this.dataset.id); });
  });
  body.querySelectorAll('.fu-adcopy-btn').forEach(function(btn){
    btn.addEventListener('click', function(){ fuViewAdCopy(this.dataset.id); });
  });
  body.querySelectorAll('.fu-headline-btn').forEach(function(btn){
    btn.addEventListener('click', function(){ fuCopyHeadline(this.dataset.headline); });
  });
}

// ─────────────────────────────────────────
// PALIT B — Idagdag ITO pagkatapos ng fuDelete function
// ─────────────────────────────────────────
function fuStatusToggle(id){
  var dd = document.getElementById('fu-sdd-'+id);
  if (!dd) return;
  var wasOpen = dd.classList.contains('open');
  document.querySelectorAll('.fu-status-dd.open').forEach(function(x){ x.classList.remove('open'); });
  if (!wasOpen) dd.classList.add('open');
}
async function fuStatusPick(id, status){
  var dd = document.getElementById('fu-sdd-'+id);
  if (dd) dd.classList.remove('open');
  await fuSetStatus(id, status);
}
async function fuSetStatus(id, status){
  // ── OPTIMISTIC UPDATE: agad baguhin sa UI bago pa mag-database ──
  var item = forUploadState.items.find(function(x){ return x.id === id; });
  if (item && item.is_freebies && status === 'Done' && !item.file_link){
    showNotif('I-paste muna ang link ng freebies, tapos pindutin ang Done.', 'error');
    var li = document.getElementById('fu-link-'+id); if (li) li.focus();
    return;
  }
  var prevSnapshot = item ? { status:item.status, published_at:item.published_at, expires_at:item.expires_at } : null;

  var update = { status: status };
  if (status === 'Published'){
    var now = new Date();
    var expires = new Date(now.getTime() + 48*60*60*1000); // +48 hours
    update.published_at = now.toISOString();
    update.expires_at = expires.toISOString();
  } else {
    update.published_at = null;
    update.expires_at = null;
  }

  // Instant: i-apply agad sa local state + re-render (walang hintay)
  if (item){
    item.status = update.status;
    item.published_at = update.published_at;
    item.expires_at = update.expires_at;
    // update rin ang counts sa header
    var waiting = forUploadState.items.filter(function(c){ return c.status !== 'Published'; }).length;
    var published = forUploadState.items.filter(function(c){ return c.status === 'Published'; }).length;
    var freebiesDone = forUploadState.items.filter(function(c){ return c.is_freebies && c.status === 'Done'; }).length;
    var wEl = document.getElementById('fu-waiting-count');
    var pEl = document.getElementById('fu-published-count');
    var fdEl = document.getElementById('fu-freebies-done-count');
    if (wEl) wEl.textContent = waiting;
    if (pEl) pEl.textContent = published;
    if (fdEl) fdEl.textContent = freebiesDone;
    filterForUpload();
  }

  // Sa likod: i-sync sa Supabase
  var { error } = await sb.from('creatives_upload').update(update).eq('id', id);
  if (error){
    // Kung nag-fail, ibalik sa dati
    if (item && prevSnapshot){
      item.status = prevSnapshot.status;
      item.published_at = prevSnapshot.published_at;
      item.expires_at = prevSnapshot.expires_at;
      filterForUpload();
    }
    showNotif('Error: '+error.message, 'error');
    return;
  }
  showNotif(status === 'Published' ? 'Published! Auto-removes in 48h ✓' : 'Set to '+status+' ✓', 'success');
  if (typeof logActivity === 'function') logActivity('CREATIVE_'+status.toUpperCase(), id);
  // Log sa History (same as Own Brand Creatives)
  if (typeof fuLogHistory === 'function') fuLogHistory(item, status.toLowerCase());
  var histV=document.getElementById('fu-view-history');
  if(histV && histV.style.display!=='none' && typeof loadFuHistory==='function') loadFuHistory();
}
// isara ang status dropdown pag nag-click sa labas
document.addEventListener('click', function(e){
  if (!e.target.closest('.fu-status-dd')) {
    document.querySelectorAll('.fu-status-dd.open').forEach(function(x){ x.classList.remove('open'); });
  }
});

async function fuAddCreative(){
  var projectName = document.getElementById('fu-project-name')?.value?.trim();
  if (!projectName){ showNotif('Project name required', 'error'); return; }
  var customPage = document.getElementById('fu-page-custom');
  if (customPage && customPage.style.display !== 'none' && !customPage.value.trim()){
    showNotif('Type the custom page name', 'error'); return;
  }
  var btn = document.getElementById('fu-add-btn');
  if (btn){ btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Adding...'; }

  var ownerName = currentUser?.email || 'Unknown';
  try {
    var { data:prof } = await sb.from('profiles').select('name').eq('id', currentUser.id).maybeSingle();
    if (prof?.name) ownerName = prof.name;
  } catch(e){}

  // If a brand-new client name was typed (not picked from the list), create
  // a real project for it first so it registers team-wide — shows up in
  // All Projects, and becomes selectable in every other client dropdown
  // (Add done output, My Freebies Tasks, etc.) for every editor/admin.
  var fuClientSel = document.getElementById('fu-client-select');
  var fuTypedClientName = document.getElementById('fu-client-name')?.value?.trim() || '';
  var fuResolvedProjectId = document.getElementById('fu-client-project-id')?.value || null;
  if (fuClientSel?.value === '__custom__' && fuTypedClientName && !fuResolvedProjectId) {
    try{
      var { data:newProj, error:newProjErr } = await sb.from('projects').insert({
        client_name: fuTypedClientName,
        status: 'New Input',
        assigned_to: currentUser.id
      }).select().maybeSingle();
      if (!newProjErr && newProj) {
        fuResolvedProjectId = newProj.id;
        logActivity('PROJECT_CREATED', fuTypedClientName+' (via Add creative)');
      }
    }catch(e){}
  }

  var { error } = await sb.from('creatives_upload').insert({
    owner_id: currentUser?.id,
    owner_name: ownerName,
    project_name: projectName,
    gender: 'All',
    content_type: document.getElementById('fu-page')?.value || 'VIRAL UGC',
    ad_copy: document.getElementById('fu-ad-copy')?.value?.trim() || null,
    client_name: document.getElementById('fu-client-name')?.value?.trim() || null,
    project_id: fuResolvedProjectId || null,
    category: (typeof fuActiveCat !== 'undefined' && fuActiveCat) ? fuActiveCat : (document.getElementById('fu-category')?.value || null),
    is_freebies: fuTags.freebies || fuActiveCat === FU_CATS[1],
    is_direct_client: fuTags.direct,
    file_link: document.getElementById('fu-file-link')?.value?.trim() || null,
    headline: document.getElementById('fu-headline')?.value?.trim() || null,
    status: 'Unpublished'
  });

  if (btn){ btn.disabled = false; btn.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="vertical-align:-2px"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg> Add creative'; }
  if (error){ showNotif('Error: '+error.message, 'error'); return; }
  showNotif('Creative added! ✓', 'success');
  if (typeof logActivity === 'function') logActivity('CREATIVE_ADDED', projectName);
  try{
    await sb.from('notifications').insert({
      user_id:null,
      message:ownerName+' added a creative: "'+projectName+'"'+(fuTags.freebies?' (freebies)':''),
      type:'output',
      project_id:fuResolvedProjectId||null,
      is_read:false
    });
  }catch(e){}

  // If this creative is linked to a real project and already has a file,
  // also record it as a done output so it flows into Done Output
  // Submissions / Output tracker / per-editor stats (same pipeline as
  // regular Submit Output and the My Freebies Tasks quick-submit).
  var fuFileLink = document.getElementById('fu-file-link')?.value?.trim() || null;
  var fuClientLabel = fuTypedClientName || document.getElementById('fu-client-name')?.value?.trim() || projectName;
  if (fuResolvedProjectId && fuFileLink) {
    try{
      await sb.from('project_outputs').insert({
        project_id: fuResolvedProjectId,
        user_id: currentUser.id,
        url: fuFileLink,
        type: 'image',
        label: (fuTags.freebies?'🎁 Freebies':'📦 Creative')+' — '+fuClientLabel
      });
      await sb.from('projects').update({updated_at:new Date().toISOString()}).eq('id',fuResolvedProjectId);
    }catch(e){}
  }

  fuResetTags();
  fuResetCategory();
  var cp = document.getElementById('fu-page-custom');
  if (cp){ cp.style.display = 'none'; cp.value = ''; }
  ['fu-project-name','fu-ad-copy','fu-file-link','fu-headline','fu-client-name'].forEach(function(id){
    var el = document.getElementById(id); if (el) el.value = '';
  });
  var clientSel = document.getElementById('fu-client-select');
  if (clientSel) clientSel.value = '';
  var clientPid = document.getElementById('fu-client-project-id');
  if (clientPid) clientPid.value = '';
  var clientNameEl = document.getElementById('fu-client-name');
  if (clientNameEl) clientNameEl.style.display = 'none';
  if (typeof fuClientDdSetLabel === 'function') fuClientDdSetLabel('Select client', true);
  fuToggleForm();
  loadForUpload();
}

async function fuDelete(id){
  if (currentUserRole!=='admin'){ showNotif('Admin only — editors can\'t delete client tasks.', 'error'); return; }
  if (!confirm('Delete this creative?')) return;
  await sb.from('creatives_upload').delete().eq('id', id);
  showNotif('Deleted.', 'success');
  loadForUpload();
}
// ══════════════════════════════════════════════
// CATEGORY TABS — 5 sections, per-tab upload
// ══════════════════════════════════════════════
// Icon labels (walang emoji)
var FB_SAVE_LABEL = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;margin-right:5px"><path d="M19 21H5a2 2 0 01-2-2V5a2 2 0 012-2h11l5 5v11a2 2 0 01-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>Save &amp; Submit';
var FB_SEND_LABEL = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;margin-right:5px"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>Save &amp; send to editor';

// Badge kapag freebies row (galing New project)
function fuFreebiesTag(c){
  var n = parseInt(c && c.freebies_count, 10) || 0;
  if (!n) return '';
  return '<div style="display:inline-flex;align-items:center;gap:5px;margin-top:5px;font-size:9.5px;font-weight:650;'
    + 'padding:3px 9px;border-radius:20px;background:rgba(var(--r-facc15),0.12);color:var(--h-facc15);border:0.5px solid rgba(var(--r-facc15),0.28)">'
    + '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">'
    + '<polyline points="20 12 20 22 4 22 4 12"/><rect x="2" y="7" width="20" height="5"/><line x1="12" y1="22" x2="12" y2="7"/>'
    + '<path d="M12 7H7.5a2.5 2.5 0 010-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 000-5C13 2 12 7 12 7z"/></svg>'
    + n + ' freebies</div>';
}

var FU_CATS = [
  'Video editor team',
  'Viral clients freebies images',
  'Viral direct video',
  "Dell's direct client outputs"
];
var fuActiveCat = FU_CATS[1]; // freebies first

// Pindutin ang tab — pumapalit ng view AT ng auto-category ng upload form
function fuCatTab(cat){
  if (FU_CATS.indexOf(cat) === -1) return;
  fuActiveCat = cat;

  var tabs = document.getElementById('fu-cat-tabs');
  if (tabs){
    tabs.querySelectorAll('.fu-cat-tab').forEach(function(t){
      t.classList.toggle('active', t.getAttribute('data-cat') === cat);
    });
  }

  var f = document.getElementById('fu-cat-filter');
  if (f) f.value = cat;

  fuSyncFormCategory();
  filterForUpload();
}

// I-sync ang locked "Section" field ng form sa active tab
function fuSyncFormCategory(){
  var hidden = document.getElementById('fu-category');
  var lbl = document.getElementById('fu-formcat-label');
  if (hidden) hidden.value = fuActiveCat;
  if (lbl) lbl.textContent = fuActiveCat;
}

// Backward-compat — tinawag pa rin pagkatapos mag-add
function fuResetCategory(){ fuSyncFormCategory(); }

// Bilang ng items kada tab (hindi kasama ang archived)
function fuUpdateCatCounts(){
  var items = (forUploadState && forUploadState.items) || [];
  FU_CATS.forEach(function(cat, i){
    var n = items.filter(function(c){
      return c.archived !== true && c.category === cat;
    }).length;
    var el = document.getElementById('fu-cnt-'+i);
    if (el) el.textContent = n;
  });
}

function fuCatBadge(cat){
  if (!cat) return '<span style="color:var(--h-7a7a85);font-size:11px">—</span>';
  var styles = {
    'Video editor team':             { bg:'rgba(var(--r-facc15),0.16)',  c:'var(--h-facc15)', bd:'rgba(var(--r-facc15),0.4)',  short:'Video editor team' },
    'Viral clients freebies images': { bg:'rgba(var(--r-a78bfa),0.16)', c:'var(--h-b9a5fc)', bd:'rgba(var(--r-a78bfa),0.4)', short:'Viral clients freebies' },
    'Viral direct video':            { bg:'rgba(var(--r-4ade80),0.16)',  c:'var(--h-6ee7a0)', bd:'rgba(var(--r-4ade80),0.4)',  short:'Viral direct video' },
    "Dell's direct client outputs":  { bg:'rgba(var(--r-60a5fa),0.16)',  c:'var(--h-7db4fb)', bd:'rgba(var(--r-60a5fa),0.4)',  short:"Dell's direct outputs" }
  };
  var s = styles[cat] || { bg:'rgba(var(--r-ffffff),0.06)', c:'var(--h-9a9aa5)', bd:'rgba(var(--r-ffffff),0.1)', short:cat };
  return '<span title="'+escapeHtml(cat)+'" style="display:inline-block;font-size:9.5px;font-weight:600;padding:4px 10px;border-radius:20px;background:'+s.bg+';color:'+s.c+';border:0.5px solid '+s.bd+';white-space:nowrap">'+escapeHtml(s.short)+'</span>';
}

function fuFormPagePick(page, color, itemEl){
  var dd = document.getElementById('fu-dd-formpage');
  var hidden = document.getElementById('fu-page');
  var dot = document.getElementById('fu-formpage-dot');
  var custom = document.getElementById('fu-page-custom');
  if (custom){ custom.style.display = 'none'; custom.value = ''; }
  if (dd){
    var lbl = dd.querySelector('[data-label]');
    if (lbl) lbl.textContent = page;
    dd.querySelectorAll('.fu-dd-item').forEach(function(x){ x.classList.remove('active'); });
    if (itemEl) itemEl.classList.add('active');
    dd.classList.remove('open');
  }
  if (hidden) hidden.value = page;
  if (dot) dot.style.background = color;
}

// Custom page — pwedeng mag-type ng ibang page, hindi nase-save sa listahan
function fuFormPageCustom(itemEl){
  var dd = document.getElementById('fu-dd-formpage');
  var hidden = document.getElementById('fu-page');
  var dot = document.getElementById('fu-formpage-dot');
  var custom = document.getElementById('fu-page-custom');
  if (dd){
    var lbl = dd.querySelector('[data-label]');
    if (lbl) lbl.textContent = 'Custom page';
    dd.querySelectorAll('.fu-dd-item').forEach(function(x){ x.classList.remove('active'); });
    if (itemEl) itemEl.classList.add('active');
    dd.classList.remove('open');
  }
  if (dot) dot.style.background = 'rgba(var(--r-ffffff),0.25)';
  if (hidden) hidden.value = '';
  if (custom){ custom.style.display = 'block'; custom.focus(); }
}

// ══════════════════════════════════════════════
// SOCIAL POSTING — compose, schedule, planner
// (UI + Supabase muna; aktwal na pag-post kapag konektado na ang Meta API)
// ══════════════════════════════════════════════
var spPlatforms = { fb:true, ig:false };
var spType = 'feed';
var spCalDate = new Date();
var spPosts = [];

function spSwitchView(view){
  var c=document.getElementById('sp-view-compose');
  var pl=document.getElementById('sp-view-planner');
  var tc=document.getElementById('sp-tab-compose');
  var tp=document.getElementById('sp-tab-planner');
  if(view==='planner'){
    c.style.display='none'; pl.style.display='';
    tc.classList.remove('active'); tp.classList.add('active');
    spRenderCalendar();
  } else {
    c.style.display=''; pl.style.display='none';
    tp.classList.remove('active'); tc.classList.add('active');
  }
}

function spToggleChip(plat){
  spPlatforms[plat]=!spPlatforms[plat];
  var el=document.getElementById('sp-plat-'+plat);
  if(el) el.classList.toggle('active', spPlatforms[plat]);
  // IG note
  var note=document.getElementById('sp-ig-note');
  if(note) note.style.display = spPlatforms.ig ? 'flex' : 'none';
}

function spSetType(t){
  spType=t;
  document.getElementById('sp-type-feed').classList.toggle('active', t==='feed');
  document.getElementById('sp-type-story').classList.toggle('active', t==='story');
}

async function loadSocial(){
  // populate page dropdown from clients/pages
  var sel=document.getElementById('sp-page');
  if(sel && sel.options.length<=1){
    try{
      var r=await sb.from('clients').select('id,name').order('name');
      (r.data||[]).forEach(function(c){
        var o=document.createElement('option'); o.value=c.id; o.textContent=c.name; sel.appendChild(o);
      });
    }catch(e){}
  }
  await spLoadPosts();
}

async function spLoadPosts(){
  skelCards('sp-list', 3);
  try{
    var r=await sb.from('scheduled_posts').select('*').order('scheduled_at',{ascending:true});
    spPosts=r.data||[];
  }catch(e){ spPosts=[]; }
  spRenderList();
}

function spPlatLabel(p){
  var arr=[];
  if(p.platforms && p.platforms.indexOf('fb')!==-1) arr.push('FB');
  if(p.platforms && p.platforms.indexOf('ig')!==-1) arr.push('IG');
  return arr.join('+')||'—';
}

function spRenderList(){
  var box=document.getElementById('sp-list');
  if(!box) return;
  if(!spPosts.length){ box.innerHTML=emptyState(ICO_SEND,'No posts scheduled yet','Compose one on the left and pick a date to see it here.'); return; }
  box.innerHTML=spPosts.map(function(p){
    var st=p.status||'scheduled';
    var badge = st==='posted'?'sp-b-posted':(st==='failed'?'sp-b-failed':'sp-b-sched');
    var when = p.scheduled_at ? new Date(p.scheduled_at).toLocaleString('en-PH',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : '';
    var typeTag = p.post_type==='story' ? ' · Story' : '';
    return '<div class="sp-item">'
      + '<div class="sp-item-top">'
      +   '<span class="sp-item-title">'+escapeHtml((p.content||'(walang caption)').slice(0,42))+'</span>'
      +   '<span class="sp-badge '+badge+'">'+st.toUpperCase()+'</span>'
      + '</div>'
      + '<div class="sp-item-top">'
      +   '<span class="sp-item-meta"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>'
      +   escapeHtml(spPlatLabel(p))+typeTag+' · '+when+'</span>'
      +   '<button class="sp-item-del" onclick="spDeletePost(\''+p.id+'\')" title="Burahin"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg></button>'
      + '</div>'
      + '</div>';
  }).join('');
}

function spCollectPost(){
  var plats=[];
  if(spPlatforms.fb) plats.push('fb');
  if(spPlatforms.ig) plats.push('ig');
  var content=(document.getElementById('sp-content')?.value||'').trim();
  var media=(document.getElementById('sp-media')?.value||'').trim();
  var pageSel=document.getElementById('sp-page');
  var pageId=pageSel?.value||null;
  var pageName=pageSel?(pageSel.options[pageSel.selectedIndex]?.text||''):'';
  var dt=document.getElementById('sp-datetime')?.value||'';

  if(!plats.length){ showNotif('Select a platform (Facebook or Instagram)','error'); return null; }
  if(!content && !media){ showNotif('Add content or media','error'); return null; }
  if(spPlatforms.ig && !media){ showNotif('Instagram requires media','error'); return null; }
  return {
    platforms:plats, post_type:spType, content:content, media_url:media||null,
    page_id:pageId, page_name:pageName||null,
    scheduled_at: dt? new Date(dt).toISOString() : null
  };
}

async function spSchedule(){
  var post=spCollectPost();
  if(!post) return;
  if(!post.scheduled_at){ showNotif('Select a date and time','error'); return; }
  post.status='scheduled';
  try{
    var r=await sb.from('scheduled_posts').insert(post).select();
    if(r.error) throw r.error;
    showNotif('Post scheduled!','success');
    spResetForm();
    await spLoadPosts();
  }catch(err){ showNotif('Error: '+(err.message||err),'error'); }
}

async function spPostNow(){
  var post=spCollectPost();
  if(!post) return;
  post.scheduled_at=new Date().toISOString();
  post.status='scheduled'; // magiging 'posted' kapag konektado na ang API
  try{
    var r=await sb.from('scheduled_posts').insert(post).select();
    if(r.error) throw r.error;
    showNotif('Queued — this will post once Facebook/Instagram is connected','success');
    spResetForm();
    await spLoadPosts();
  }catch(err){ showNotif('Error: '+(err.message||err),'error'); }
}

async function spDeletePost(id){
  try{
    await sb.from('scheduled_posts').delete().eq('id',id);
    await spLoadPosts();
    if(document.getElementById('sp-view-planner').style.display!=='none') spRenderCalendar();
  }catch(e){ showNotif('Delete failed','error'); }
}

// ── MEDIA UPLOAD (direct file → Supabase Storage) ──
async function spHandleFile(input){
  var file=input.files&&input.files[0];
  if(!file) return;
  var empty=document.getElementById('sp-upload-empty');
  var prev=document.getElementById('sp-upload-preview');
  var prog=document.getElementById('sp-upload-progress');
  var img=document.getElementById('sp-preview-img');
  var vid=document.getElementById('sp-preview-vid');
  var nm=document.getElementById('sp-preview-name');
  var isVideo=(file.type||'').startsWith('video');

  // local preview agad
  var localUrl=URL.createObjectURL(file);
  if(empty) empty.style.display='none';
  if(prog) prog.style.display='flex';
  if(prev) prev.style.display='none';

  try{
    var ext=(file.name.split('.').pop()||(isVideo?'mp4':'png')).toLowerCase();
    var path='social/'+Date.now()+'-'+Math.random().toString(36).slice(2,8)+'.'+ext;
    var upl=await sb.storage.from(STORAGE_BUCKET).upload(path,file,{contentType:file.type||'application/octet-stream',upsert:true});
    if(upl.error) throw upl.error;
    var urlData=sb.storage.from(STORAGE_BUCKET).getPublicUrl(path);
    var publicUrl=urlData?.data?.publicUrl||null;
    document.getElementById('sp-media').value=publicUrl||'';

    if(prog) prog.style.display='none';
    if(prev) prev.style.display='block';
    if(nm) nm.textContent=file.name;
    if(isVideo){
      if(vid){ vid.src=localUrl; vid.style.display='block'; vid.setAttribute('controls','controls'); }
      if(img) img.style.display='none';
    } else {
      if(img){ img.src=localUrl; img.style.display='block'; }
      if(vid) vid.style.display='none';
    }
  }catch(err){
    if(prog) prog.style.display='none';
    if(empty) empty.style.display='flex';
    showNotif('Upload failed: '+(err.message||err),'error');
  }
}

function spRemoveFile(ev){
  if(ev) ev.stopPropagation();
  document.getElementById('sp-media').value='';
  document.getElementById('sp-file').value='';
  var empty=document.getElementById('sp-upload-empty');
  var prev=document.getElementById('sp-upload-preview');
  var prog=document.getElementById('sp-upload-progress');
  if(empty) empty.style.display='flex';
  if(prev) prev.style.display='none';
  if(prog) prog.style.display='none';
}

function spResetForm(){
  var c=document.getElementById('sp-content'); if(c) c.value='';
  var m=document.getElementById('sp-media'); if(m) m.value='';
  var d=document.getElementById('sp-datetime'); if(d) d.value='';
  spRemoveFile();
}

function spCalMove(delta){
  spCalDate.setMonth(spCalDate.getMonth()+delta);
  spRenderCalendar();
}

function spRenderCalendar(){
  var grid=document.getElementById('sp-cal-grid');
  var title=document.getElementById('sp-cal-title');
  if(!grid) return;
  var y=spCalDate.getFullYear(), m=spCalDate.getMonth();
  title.textContent=spCalDate.toLocaleString('en-PH',{month:'long',year:'numeric'});
  var first=new Date(y,m,1), startDow=first.getDay();
  var daysInMonth=new Date(y,m+1,0).getDate();
  var prevDays=new Date(y,m,0).getDate();
  var today=new Date(); var todayStr=today.toDateString();

  // group posts by date
  var byDay={};
  spPosts.forEach(function(p){
    if(!p.scheduled_at) return;
    var d=new Date(p.scheduled_at);
    if(d.getFullYear()===y && d.getMonth()===m){
      var k=d.getDate();
      (byDay[k]=byDay[k]||[]).push(p);
    }
  });

  var cells='';
  for(var i=0;i<startDow;i++){
    cells+='<div class="sp-cell sp-other"><span class="sp-cell-num">'+(prevDays-startDow+1+i)+'</span></div>';
  }
  for(var d=1;d<=daysInMonth;d++){
    var isToday=(new Date(y,m,d).toDateString()===todayStr);
    var evs=(byDay[d]||[]).map(function(p){
      var cls = p.post_type==='story' ? 'sp-ev-story' : (p.platforms&&p.platforms.indexOf('ig')!==-1&&p.platforms.indexOf('fb')===-1?'sp-ev-ig':'sp-ev-fb');
      var t=new Date(p.scheduled_at).toLocaleString('en-PH',{hour:'numeric',minute:'2-digit'});
      return '<div class="sp-ev '+cls+'">'+t+' · '+escapeHtml(spPlatLabel(p))+'</div>';
    }).join('');
    cells+='<div class="sp-cell'+(isToday?' sp-today':'')+'"><span class="sp-cell-num">'+d+'</span>'+evs+'</div>';
  }
  var totalCells=startDow+daysInMonth;
  var trail=(7-(totalCells%7))%7;
  for(var t=1;t<=trail;t++){
    cells+='<div class="sp-cell sp-other"><span class="sp-cell-num">'+t+'</span></div>';
  }
  grid.innerHTML=cells;
}

// ══════════════════════════════════════════════
// OWN BRAND CREATIVES — AI Creatives' own content, permanent (no auto-archive)
// ══════════════════════════════════════════════
var obItems = [];

function obToggleForm(){
  var wrap=document.getElementById('ob-form');
  var btn=document.getElementById('ob-toggle-btn');
  var lbl=document.getElementById('ob-toggle-label');
  var isOpen=wrap.style.maxHeight && wrap.style.maxHeight!=='0px';
  if(isOpen){
    wrap.style.maxHeight='0'; wrap.style.opacity='0'; wrap.style.marginBottom='0'; wrap.style.paddingTop='0'; wrap.style.paddingBottom='0';
    wrap.style.overflowY='hidden';
    if(btn) btn.style.opacity='1';
    if(lbl) lbl.textContent='Add creative';
  } else {
    wrap.style.paddingTop='22px'; wrap.style.paddingBottom='22px';
    var cap=Math.round(window.innerHeight*0.75);
    wrap.style.maxHeight=Math.min(wrap.scrollHeight,cap)+'px';
    wrap.style.overflowY=wrap.scrollHeight>cap?'auto':'hidden';
    wrap.style.opacity='1'; wrap.style.marginBottom='16px';
    if(btn) btn.style.opacity='0.55';
    if(lbl) lbl.textContent='Close form';
    obBsSyncStrategyFields();
  }
}

function obDdToggle(id){
  var dd=document.getElementById(id);
  if(!dd) return;
  var wasOpen=dd.classList.contains('open');
  document.querySelectorAll('.ob-dd.open').forEach(function(d){ d.classList.remove('open'); });
  if(!wasOpen) dd.classList.add('open');
}
document.addEventListener('click', function(e){
  if(!e.target.closest || !e.target.closest('.ob-dd')){
    document.querySelectorAll('.ob-dd.open').forEach(function(d){ d.classList.remove('open'); });
  }
});
function obTagColor(tag){
  var presets={'Brand promo':'var(--h-facc15)','Announcement':'var(--h-60a5fa)','Recruitment':'var(--h-a78bfa)','Testimonial':'var(--h-4ade80)','Behind the scenes':'var(--h-f472b6)'};
  if(presets[tag]) return presets[tag];
  var palette=['var(--h-facc15)','var(--h-60a5fa)','var(--h-a78bfa)','var(--h-4ade80)','var(--h-f472b6)','var(--h-fb923c)','var(--h-22d3ee)','var(--h-c084fc)'];
  var h=0; for(var i=0;i<tag.length;i++){ h=(h*31+tag.charCodeAt(i))>>>0; }
  return palette[h%palette.length];
}
function obTagBadge(tag){
  if(!tag) return '<span style="color:var(--h-7a7a85)">—</span>';
  var c=obTagColor(tag);
  return '<span style="display:inline-flex;align-items:center;gap:5px;font-size:10px;color:'+c+'"><span style="width:6px;height:6px;border-radius:50%;background:'+c+';display:inline-block"></span>'+escapeHtml(tag)+'</span>';
}

// brand-based accent color para sa color strip (match kahit nasaan sa name)
function obBrandColor(name){
  var n=(name||'').toUpperCase();
  if(n.indexOf('ACU')>=0) return 'var(--h-facc15)';               // yellow
  if(n.indexOf('VUP')>=0||n.indexOf('VIRAL')>=0) return 'var(--h-a78bfa)'; // purple
  if(n.indexOf('GLUTA')>=0) return 'var(--h-4ade80)';             // green
  if(n.indexOf('FATBURNER')>=0) return 'var(--h-fb923c)';         // orange
  if(n.indexOf('COLLAGEN')>=0) return 'var(--h-f472b6)';          // pink
  if(n.indexOf('SLIM')>=0) return 'var(--h-22d3ee)';              // cyan
  // fallback: consistent auto-color base sa name hash
  var palette=['var(--h-60a5fa)','var(--h-a78bfa)','var(--h-4ade80)','var(--h-f472b6)','var(--h-fb923c)','var(--h-22d3ee)','var(--h-c084fc)','var(--h-facc15)'];
  var h=0; for(var i=0;i<n.length;i++){ h=(h*31+n.charCodeAt(i))>>>0; }
  return palette[h%palette.length];
}

async function loadBrandCreatives(){
  obInitParticles();
  // siguraduhing sarado ang form on load
  var _f=document.getElementById('ob-form');
  if(_f){ _f.style.maxHeight='0'; _f.style.opacity='0'; _f.style.marginBottom='0'; _f.style.paddingTop='0'; _f.style.paddingBottom='0'; }
  var _lbl=document.getElementById('ob-toggle-label'); if(_lbl) _lbl.textContent='Add creative';
  var _btn=document.getElementById('ob-toggle-btn'); if(_btn) _btn.style.opacity='1';
  skelRows('ob-rows', 4);
  try{
    var r=await sb.from('brand_creatives').select('*').order('created_at',{ascending:false});
    if(r.error) throw r.error;
    obItems=r.data||[];
  }catch(e){ obItems=[]; console.error('loadBrandCreatives error:',e); }
  obRenderRows();
}

// generate drifting gold particles (once)
function obInitParticles(){
  var box=document.getElementById('ob-particles');
  if(!box || box.childNodes.length) return;
  var anims=['obP1','obP2','obP3','obP4'], out='';
  for(var i=0;i<14;i++){
    var top=Math.floor(Math.random()*92)+4, left=Math.floor(Math.random()*94)+3;
    var sz=Math.floor(Math.random()*4)+3, dur=Math.floor(Math.random()*8)+9, a=anims[i%4];
    out+='<span style="width:'+sz+'px;height:'+sz+'px;top:'+top+'%;left:'+left+'%;animation:'+a+' '+dur+'s ease-in-out infinite"></span>';
  }
  box.innerHTML=out;
}

var OB_ARCHIVE_MS=48*60*60*1000; // 48 hours

function obIsArchived(c){
  // Published = agad mawala sa list, punta History
  return (c.status||'')==='Published';
}

var obWinnerFilterVal='';
function obRenderWinnerFilter(){
  var el=document.getElementById('ob-winner-filter');
  if(!el) return;
  var TROPHY='<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><path d="M10 14.66V17a1 1 0 0 1-1 1 2 2 0 0 0-2 2v2"/><path d="M14 14.66V17a1 1 0 0 0 1 1 2 2 0 0 1 2 2v2"/><path d="M17.916 10H19.5A2.5 2.5 0 0 0 22 7.5V5a1 1 0 0 0-1-1h-3"/><path d="M4 22h16"/><path d="M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z"/><path d="M6.084 10H4.5A2.5 2.5 0 0 1 2 7.5V5a1 1 0 0 1 1-1h3"/></svg>';
  var FLASK='<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><path d="M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2"/><path d="M6.453 15h11.094"/><path d="M8.5 2h7"/></svg>';
  var XICO='<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
  var opts=[
    {v:'',label:'All',ic:'',c:'var(--text2)'},
    {v:'Winner',label:'Winner',ic:TROPHY,c:'var(--h-22c55e)'},
    {v:'Testing',label:'Testing',ic:FLASK,c:'var(--h-f59e0b)'},
    {v:'Killed',label:'Killed',ic:XICO,c:'var(--h-ef4444)'}
  ];
  el.innerHTML=opts.map(function(o){
    var active=obWinnerFilterVal===o.v;
    return '<button type="button" onclick="obSetWinnerFilter(\''+o.v+'\')" style="font-size:11px;font-weight:650;padding:5px 12px;border-radius:20px;cursor:pointer;display:inline-flex;align-items:center;gap:5px;background:'+(active?'color-mix(in srgb,'+o.c+' 13%,transparent)':'transparent')+';color:'+(active?o.c:'var(--text3)')+';border:0.5px solid '+(active?'color-mix(in srgb,'+o.c+' 33%,transparent)':'var(--border2)')+'">'+(o.ic?o.ic:'')+o.label+'</button>';
  }).join('');
}
function obSetWinnerFilter(v){
  obWinnerFilterVal=v;
  obRenderWinnerFilter();
  obRenderRows();
}

function obPopulateFormatFilter(){
  var sel=document.getElementById('ob-format-filter');
  if(!sel) return;
  var cur=sel.value;
  var formats=Array.from(new Set((obItems||[]).map(function(c){return c.format;}).filter(Boolean))).sort();
  sel.innerHTML='<option value="">All formats</option>'+formats.map(function(f){ return '<option value="'+escapeHtml(f)+'">'+escapeHtml(f)+'</option>'; }).join('');
  sel.value=cur;

  var aSel=document.getElementById('ob-angle-filter');
  if(aSel){
    var curA=aSel.value;
    var angles=Array.from(new Set((obItems||[]).map(function(c){return c.angle_hook;}).filter(Boolean))).sort();
    aSel.innerHTML='<option value="">All angles/hooks</option>'+angles.map(function(a){ return '<option value="'+escapeHtml(a)+'">'+escapeHtml(a)+'</option>'; }).join('');
    aSel.value=curA;
  }
}

function obClearFilters(){
  var s=document.getElementById('ob-brand-search'); if(s)s.value='';
  var f=document.getElementById('ob-format-filter'); if(f)f.value='';
  var a=document.getElementById('ob-angle-filter'); if(a)a.value='';
  var b=document.getElementById('ob-brand-filter'); if(b)b.value='';
  var df=document.getElementById('ob-date-from'); if(df)df.value='';
  var dt=document.getElementById('ob-date-to'); if(dt)dt.value='';
  obWinnerFilterVal='';
  obRenderWinnerFilter();
  obRenderRows();
}

function obRenderRows(){
  var box=document.getElementById('ob-rows');
  if(!box) return;
  obRenderWinnerFilter();
  obPopulateFormatFilter();
  // Auto-hide: Published na lagpas 48hrs -> History na lang, wala na sa list
  var visible=obItems.filter(function(c){ return !obIsArchived(c); });
  if(obWinnerFilterVal){ visible=visible.filter(function(c){ return (c.winner_status||'Testing')===obWinnerFilterVal; }); }
  var fmtVal=document.getElementById('ob-format-filter')?.value||'';
  if(fmtVal){ visible=visible.filter(function(c){ return (c.format||'')===fmtVal; }); }
  var angleVal=document.getElementById('ob-angle-filter')?.value||'';
  if(angleVal){ visible=visible.filter(function(c){ return (c.angle_hook||'')===angleVal; }); }
  var brandVal=document.getElementById('ob-brand-filter')?.value||'';
  if(brandVal==='VUP'){ visible=visible.filter(function(c){ var n=(c.page_name||'').toUpperCase(); return n.indexOf('VUP')>=0||n.indexOf('VIRAL')>=0; }); }
  else if(brandVal){ visible=visible.filter(function(c){ return (c.page_name||'').toUpperCase().indexOf(brandVal)>=0; }); }
  var q=(document.getElementById('ob-brand-search')?.value||'').toLowerCase().trim();
  if(q){
    visible=visible.filter(function(c){
      var hay=[c.page_name,c.angle_hook,c.concept,c.script,c.format].filter(Boolean).join(' ').toLowerCase();
      return hay.indexOf(q)>=0;
    });
  }
  var dFrom=document.getElementById('ob-date-from')?.value||'';
  var dTo=document.getElementById('ob-date-to')?.value||'';
  if(dFrom||dTo){
    visible=visible.filter(function(c){
      var d=(c.created_at||'').slice(0,10);
      if(!d) return false;
      if(dFrom && d<dFrom) return false;
      if(dTo && d>dTo) return false;
      return true;
    });
  }
  if(!visible.length){ box.innerHTML=emptyState(ICO_MEGAPHONE, (obWinnerFilterVal||fmtVal||angleVal||q)?'Walang tugmang creative':'No active brand creatives', (obWinnerFilterVal||fmtVal||angleVal||q)?'Baguhin ang filter/search para makita ang iba.':'Published items auto-move to History. Click "Add creative" to log a new one.'); return; }
  var isAdmin=currentUserRole==='admin';
  box.innerHTML=visible.map(function(c){ return obBuildRowHtml(c,isAdmin); }).join('');
}

function obBuildRowHtml(c,isAdmin){
    var linkChips=[
      c.link_url?('<a href="'+c.link_url+'" target="_blank" class="ob-openlink" onclick="event.stopPropagation()" title="Creative file">🎬 Open</a>'):'',
      c.adset_link?('<a href="'+c.adset_link+'" target="_blank" class="ob-openlink" onclick="event.stopPropagation()" title="Adset">📊 Adset</a>'):'',
      c.ads_manager_link?('<a href="'+c.ads_manager_link+'" target="_blank" class="ob-openlink" onclick="event.stopPropagation()" title="Ads Manager">📈 Ads Mgr</a>'):''
    ].filter(Boolean);
    var link=linkChips.length?linkChips.join(' '):'<span class="ob-muted">\u2014</span>';
    var date=c.created_at?new Date(c.created_at).toLocaleDateString('en-PH',{month:'short',day:'numeric'}):'\u2014';
    var st=c.status||'Pending approval';
    var stColors={
      'Pending approval':{bg:'rgba(var(--r-fb923c),0.15)',c:'var(--h-fb923c)'},
      'Draft':{bg:'rgba(var(--r-8a8781),0.15)',c:'var(--h-a6a39c)'},
      'Approved':{bg:'rgba(var(--r-60a5fa),0.15)',c:'var(--h-7db4fb)'},
      'Published':{bg:'rgba(var(--r-5eead4),0.14)',c:'var(--h-5eead4)'}
    };
    var sc=stColors[st]||stColors['Pending approval'];
    var brandColor=obBrandColor(c.page_name);
    var winStatus=c.winner_status||'Testing';
    var TROPHY='<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 14.66V17a1 1 0 0 1-1 1 2 2 0 0 0-2 2v2"/><path d="M14 14.66V17a1 1 0 0 0 1 1 2 2 0 0 1 2 2v2"/><path d="M17.916 10H19.5A2.5 2.5 0 0 0 22 7.5V5a1 1 0 0 0-1-1h-3"/><path d="M4 22h16"/><path d="M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z"/><path d="M6.084 10H4.5A2.5 2.5 0 0 1 2 7.5V5a1 1 0 0 1 1-1h3"/></svg>';
    var FLASK='<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2"/><path d="M6.453 15h11.094"/><path d="M8.5 2h7"/></svg>';
    var XICO='<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
    var winMeta={'Winner':{c:'var(--h-22c55e)',bg:'rgba(var(--r-22c55e),0.14)',ic:TROPHY},'Testing':{c:'var(--h-f59e0b)',bg:'rgba(var(--r-f59e0b),0.14)',ic:FLASK},'Killed':{c:'var(--h-ef4444)',bg:'rgba(var(--r-ef4444),0.14)',ic:XICO}};
    var wm=winMeta[winStatus]||winMeta['Testing'];
    var isAdmin=currentUserRole==='admin';

    var winnerBadge='<div class="ob-status-dd" id="ob-wdd-'+c.id+'" style="position:relative">'
      +'<button class="ob-winpill" onclick="obWinnerToggle(\''+c.id+'\')" style="background:'+wm.bg+';color:'+wm.c+';border-color:color-mix(in srgb,'+wm.c+' 27%,transparent)">'
      +wm.ic+' '+winStatus
      +'<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="6 9 12 15 18 9"/></svg>'
      +'</button>'
      +'<div class="ob-status-menu" style="display:none;position:absolute;right:0;margin-top:4px;background:var(--h-16161a);border:0.5px solid rgba(var(--r-ffffff),0.1);border-radius:9px;padding:4px;z-index:100;min-width:112px">'
      +'<div onclick="obWinnerPick(\''+c.id+'\',\'Winner\')" style="padding:7px 10px;border-radius:6px;font-size:11px;color:var(--h-c9c6be);cursor:pointer;display:flex;align-items:center;gap:7px">'+TROPHY+' Winner</div>'
      +'<div onclick="obWinnerPick(\''+c.id+'\',\'Testing\')" style="padding:7px 10px;border-radius:6px;font-size:11px;color:var(--h-c9c6be);cursor:pointer;display:flex;align-items:center;gap:7px">'+FLASK+' Testing</div>'
      +'<div onclick="obWinnerPick(\''+c.id+'\',\'Killed\')" style="padding:7px 10px;border-radius:6px;font-size:11px;color:var(--h-c9c6be);cursor:pointer;display:flex;align-items:center;gap:7px">'+XICO+' Killed</div>'
      +'</div></div>';

    var statusPill='<div class="ob-status-dd" id="ob-sdd-'+c.id+'" style="position:relative">'
      +'<button class="ob-statuspill" onclick="obStatusToggle(\''+c.id+'\')" style="background:'+sc.bg+';color:'+sc.c+';border-color:color-mix(in srgb,'+sc.c+' 27%,transparent)">'
      +st+'<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"/></svg></button>'
      +'<div class="ob-status-menu" style="display:none;position:absolute;margin-top:4px;background:var(--h-16161a);border:0.5px solid rgba(var(--r-ffffff),0.1);border-radius:9px;padding:4px;z-index:100;min-width:150px">'
      +'<div onclick="obStatusPick(\''+c.id+'\',\'Pending approval\')" style="padding:7px 10px;border-radius:6px;font-size:11px;color:var(--h-c9c6be);cursor:pointer">Pending approval</div>'
      +'<div onclick="obStatusPick(\''+c.id+'\',\'Approved\')" style="padding:7px 10px;border-radius:6px;font-size:11px;color:var(--h-c9c6be);cursor:pointer">Approved</div>'
      +'<div onclick="obStatusPick(\''+c.id+'\',\'Published\')" style="padding:7px 10px;border-radius:6px;font-size:11px;color:var(--h-c9c6be);cursor:pointer">Published</div>'
      +'</div></div>';

    var approveBtn=(isAdmin && st==='Pending approval')
      ? '<button class="ob-lbtn approve" onclick="obApprove(\''+c.id+'\')" title="Approve"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="8 12 11 15 16 9"/></svg>Approve</button>'
      : '';
    var publishBtn=(st==='Approved')
      ? '<button class="ob-lbtn pub" onclick="obPublish(\''+c.id+'\')" title="Mark as published"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>Publish</button>'
      : '';
    var detailsBtn='<button class="ob-lbtn icon" onclick="openObBrandDetailModal(\''+c.id+'\')" title="Details"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button>';
    var delBtn='<button class="ob-lbtn icon del" onclick="obDeleteCreative(\''+c.id+'\')" title="Delete"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg></button>';

    var sub='';
    if(c.format||c.angle_hook){
      sub='<div class="ob-lsub">'+(c.format?'<span class="ob-lfmt">'+escapeHtml(c.format)+'</span>':'')+(c.format&&c.angle_hook?' \u00b7 ':'')+escapeHtml(c.angle_hook||'')+'</div>';
    }
    if(c.persona_id || c.market_awareness || c.problem_text){
      var personaObj=bsPersonas.find(function(p){return p.id===c.persona_id;});
      var bits=[];
      if(personaObj) bits.push(escapeHtml(personaObj.name));
      if(c.problem_text) bits.push(escapeHtml((c.problem_text||'').slice(0,60)));
      if(c.market_awareness) bits.push(escapeHtml(bsLabelFor(BS_AWARENESS,c.market_awareness).split(' \u2014 ')[0]));
      if(bits.length) sub+='<div class="ob-lsub" style="color:var(--yellow2);opacity:.85;">\ud83c\udfaf '+bits.join(' \u00b7 ')+'</div>';
    }
    var tagCell=c.tag?('<span class="ob-tagchip"><span class="ob-tagdot" style="background:'+obTagColor(c.tag)+'"></span>'+escapeHtml(c.tag)+'</span>'):'<span class="ob-muted">\u2014</span>';

    return '<div class="ob-item" data-id="'+c.id+'" style="--ac:'+brandColor+'">'
      +'<div class="ob-lmain"><div class="ob-lname">'+escapeHtml(c.page_name||'\u2014')+'</div>'+sub+'</div>'
      +'<div class="ob-ltag">'+tagCell+'</div>'
      +'<div class="ob-ldate"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>'+date+'</div>'
      +'<div class="ob-llink">'+link+'</div>'
      +'<div class="ob-lwin">'+winnerBadge+'</div>'
      +'<div class="ob-lactions">'+statusPill+approveBtn+publishBtn+detailsBtn+delBtn+'</div>'
      +'</div>';
}


async function obApprove(id){
  try{
    await sb.from('brand_creatives').update({status:'Approved'}).eq('id',id);
    showNotif('Creative approved','success');
    await loadBrandCreatives();
  }catch(e){ showNotif('Approve failed','error'); }
}

async function obLogHistory(creativeId, pageName, action, item){
  try{
    var actorName=(currentUser && (currentUser.user_metadata?.name || currentUser.email)) || 'Someone';
    var row={
      creative_id: creativeId, page_name: pageName, action: action,
      actor_id: currentUser?.id || null, actor_name: actorName
    };
    // isama buong details para makita sa History (best-effort; skip kung walang column)
    if(item){
      row.ad_copy=item.ad_copy||null;
      row.link_url=item.link_url||null;
      row.tag=item.tag||null;
      row.creative_date=item.created_at||null;
    }
    var r=await sb.from('brand_creatives_log').insert(row);
    if(r.error){
      // fallback kung wala pang extra columns — i-log yung basic lang
      await sb.from('brand_creatives_log').insert({
        creative_id: creativeId, page_name: pageName, action: action,
        actor_id: currentUser?.id || null, actor_name: actorName
      });
    }
  }catch(e){ console.error('obLogHistory failed:', e); }
}

async function obPublish(id){
  try{
    var item=obItems.find(function(x){ return x.id===id; });
    await sb.from('brand_creatives').update({status:'Published', published_at:new Date().toISOString()}).eq('id',id);
    await obLogHistory(id, item?item.page_name:'', 'published', item);
    showNotif('Marked as published','success');
    await loadBrandCreatives();
  }catch(e){ showNotif('Publish failed','error'); }
}

async function obUnpublish(id){
  try{
    var item=obItems.find(function(x){ return x.id===id; });
    await sb.from('brand_creatives').update({status:'Approved'}).eq('id',id);
    await obLogHistory(id, item?item.page_name:'', 'unpublished', item);
    showNotif('Marked as unpublished','success');
    await loadBrandCreatives();
  }catch(e){ showNotif('Unpublish failed','error'); }
}

var obHistoryItems=[], obHistCreatives={};

async function loadObHistory(){
  var box=document.getElementById('ob-history-body');
  if(!box) return;
  skelRows('ob-history-body', 4);
  try{
    var r=await sb.from('brand_creatives_log').select('*').order('created_at',{ascending:false}).limit(200);
    obHistoryItems=r.data||[];
    // kunin yung kasalukuyang creative para pareho ang pangalan sa List
    var ids=obHistoryItems.map(function(h){ return h.creative_id; }).filter(Boolean).filter(function(v,i,a){ return a.indexOf(v)===i; });
    obHistCreatives={};
    if(ids.length){
      var c=await sb.from('brand_creatives').select('*').in('id',ids);
      (c.data||[]).forEach(function(x){ obHistCreatives[x.id]=x; });
    }
  }catch(e){ obHistoryItems=[]; }
  obRenderHistoryRows();
}

// ── History date filter (From/To + presets) — client-side lang, kasabay ng
// paglo-load ng obHistoryItems sa loadObHistory() ──
function obHistSetDatePreset(preset){
  var now=new Date();
  var y=now.getFullYear(), m=now.getMonth();
  if(preset==='last_month'){ m=m-1; if(m<0){ m=11; y=y-1; } }
  var first=new Date(y,m,1);
  var last=new Date(y,m+1,0);
  function toISO(d){ return d.toISOString().slice(0,10); }
  document.getElementById('ob-hist-date-from').value=toISO(first);
  document.getElementById('ob-hist-date-to').value=toISO(last);
  obRenderHistoryRows();
}
function obHistClearDates(){
  var df=document.getElementById('ob-hist-date-from'); if(df)df.value='';
  var dt=document.getElementById('ob-hist-date-to'); if(dt)dt.value='';
  obRenderHistoryRows();
}

function obRenderHistoryRows(){
  var box=document.getElementById('ob-history-body');
  if(!box) return;
  var rows=obHistoryItems;
  var dFrom=document.getElementById('ob-hist-date-from')?.value||'';
  var dTo=document.getElementById('ob-hist-date-to')?.value||'';
  if(dFrom||dTo){
    rows=rows.filter(function(h){
      var d=(h.created_at||'').slice(0,10);
      if(!d) return false;
      if(dFrom && d<dFrom) return false;
      if(dTo && d>dTo) return false;
      return true;
    });
  }
  if(!rows.length){
    box.innerHTML=emptyState(ICO_MEGAPHONE,'No publish history yet',(dFrom||dTo)?'Walang tugma sa napiling date range — subukan i-widen o i-clear ang filter.':'Publish or unpublish actions will be logged here.');
    return;
  }
  box.innerHTML=rows.map(function(h){
    var isPub=h.action==='published';
    var badge=isPub
      ? '<span style="background:rgba(var(--r-5eead4),0.14);color:var(--h-5eead4);font-size:10px;font-weight:650;padding:3px 9px;border-radius:20px">Published</span>'
      : '<span style="background:rgba(var(--r-fb923c),0.15);color:var(--h-fb923c);font-size:10px;font-weight:650;padding:3px 9px;border-radius:20px">Unpublished</span>';
    var when=h.created_at?new Date(h.created_at).toLocaleString('en-PH',{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'}):'—';
    var tagCell=h.tag?obTagBadge(h.tag):'<span style="color:var(--h-7a7a85)">—</span>';
    var linkCell=h.link_url
      ? '<a href="'+escapeHtml(h.link_url)+'" target="_blank" rel="noopener" style="color:var(--yellow);font-size:11px;font-weight:600">Open</a>'
      : '<span style="color:var(--h-7a7a85)">—</span>';
    var editCell=h.creative_id
      ? '<div class="proj-row-del" title="Edit creative (winner tag, ads manager link, atbp.)" onclick="openObBrandDetailModal(\''+h.creative_id+'\')" style="color:var(--yellow)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></div>'
      : '<span style="color:var(--h-7a7a85)">—</span>';
    var cr=obHistCreatives[h.creative_id];
    var nm=(cr&&cr.page_name)||h.page_name||'—';
    var subTxt=cr?[cr.format,cr.angle_hook].filter(Boolean).join(' · '):'';
    // Reopen: kung ito yung pinakahuling "published" ng creative at Published pa rin siya
    var latest=obHistoryItems.find(function(x){ return x.creative_id===h.creative_id; });
    var canReopen=isPub && cr && cr.status==='Published' && latest===h;
    var reopenBtn=canReopen?'<button type="button" class="ob-reopen" title="Ibalik sa List (hindi pa published)" onclick="obReopen(\''+h.creative_id+'\')"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>Reopen</button>':'';
    return '<div class="ob-hist-row obh">'
      + '<div style="min-width:0"><div class="ob-hist-name">'+escapeHtml(nm)+'</div>'+(subTxt?'<div class="ob-hist-sub">'+escapeHtml(subTxt)+'</div>':'')+'</div>'
      + '<div>'+badge+'</div>'
      + '<div>'+tagCell+'</div>'
      + '<div>'+linkCell+'</div>'
      + '<div class="ob-hist-actor">'+escapeHtml(h.actor_name||'Someone')+'</div>'
      + '<div class="ob-hist-date">'+when+'</div>'
      + '<div class="ob-hist-acts">'+reopenBtn+editCell+'</div>'
      + '</div>';
  }).join('');
}

// Reopen: ibalik sa List kung napindot by mistake ang Publish
async function obReopen(id){
  var cr=obHistCreatives[id]||{};
  var ok=await uiDialog({title:'Reopen creative?',message:'Babalik sa List ang "'+(cr.page_name||'creative')+'" bilang Approved (hindi na published). Ma-log din ito sa History.',icon:'refresh-cw',iconColor:'251,146,60',okText:'Reopen'});
  if(!ok) return;
  try{
    var r=await sb.from('brand_creatives').update({status:'Approved',published_at:null}).eq('id',id).select('id');
    if(r.error) throw r.error;
    if(!r.data||!r.data.length) throw new Error('Walang permiso o hindi nahanap ang creative');
    await obLogHistory(id, cr.page_name||'', 'unpublished', cr);
    showNotif('Reopened — nasa List na ulit','success');
    await Promise.all([loadObHistory(), loadBrandCreatives()]);
  }catch(e){ showNotif('Reopen failed: '+(e.message||e),'error'); }
}

async function obDeleteCreative(id){
  try{
    await sb.from('brand_creatives').delete().eq('id',id);
    await loadBrandCreatives();
    showNotif('Creative deleted','success');
  }catch(e){ showNotif('Delete failed','error'); }
}

function obStatusToggle(id){
  var menu=document.querySelector('#ob-sdd-'+id+' .ob-status-menu');
  document.querySelectorAll('.ob-status-menu').forEach(function(m){ if(m!==menu) m.style.display='none'; });
  document.querySelectorAll('.ob-item.dd-open').forEach(function(r){ r.classList.remove('dd-open'); });
  if(menu){
    var show=(menu.style.display==='none'||!menu.style.display);
    menu.style.display = show ? 'block' : 'none';
    var row=menu.closest('.ob-item'); if(row && show) row.classList.add('dd-open');
  }
}
document.addEventListener('click', function(e){
  if(!e.target.closest || !e.target.closest('.ob-status-dd')){
    document.querySelectorAll('.ob-status-menu').forEach(function(m){ m.style.display='none'; });
    document.querySelectorAll('.ob-item.dd-open').forEach(function(r){ r.classList.remove('dd-open'); });
  }
});

async function obStatusPick(id, status){
  var item=obItems.find(function(x){ return x.id===id; });
  var prev=item?item.status:null;
  try{
    if(item) item.status=status;
    var upd={status:status};
    if(status==='Published'){ upd.published_at=new Date().toISOString(); if(item) item.published_at=upd.published_at; }
    if(status==='Published'){
      // Published = mawawala sa list — fade out yung row bago mag-reload
      var row=document.querySelector('.ob-item[data-id="'+id+'"]');
      if(row){ row.style.transition='opacity .3s,transform .3s'; row.style.opacity='0'; row.style.transform='translateX(20px)'; }
    } else {
      obUpdateRow(id);  // in-place update, walang blink
    }
    await sb.from('brand_creatives').update(upd).eq('id',id);
    if(status==='Published'){
      await obLogHistory(id, item?item.page_name:'', 'published', item);
      setTimeout(function(){ loadBrandCreatives(); }, 320);
    }
  }catch(e){
    if(item) item.status=prev; obUpdateRow(id);
    showNotif('Hindi na-update ang status','error');
  }
}

function obWinnerToggle(id){
  var menu=document.querySelector('#ob-wdd-'+id+' .ob-status-menu');
  document.querySelectorAll('.ob-status-menu').forEach(function(m){ if(m!==menu) m.style.display='none'; });
  document.querySelectorAll('.ob-item.dd-open').forEach(function(r){ r.classList.remove('dd-open'); });
  if(menu){
    var show=(menu.style.display==='none'||!menu.style.display);
    menu.style.display = show ? 'block' : 'none';
    var row=menu.closest('.ob-item'); if(row && show) row.classList.add('dd-open');
  }
}

async function obWinnerPick(id, winnerStatus){
  var item=obItems.find(function(x){ return x.id===id; });
  var prev=item?item.winner_status:null;
  try{
    if(item) item.winner_status=winnerStatus;
    obUpdateRow(id);  // in-place, walang blink
    await sb.from('brand_creatives').update({winner_status:winnerStatus}).eq('id',id);
    showNotif(winnerStatus==='Winner'?'Marked as Winner!':'Updated','success');
  }catch(e){
    if(item) item.winner_status=prev; obUpdateRow(id);
    showNotif('Hindi na-update','error');
  }
}


// build row html for a single id (para sa in-place update)
function obRowHtml(id){
  var c=obItems.find(function(x){ return x.id===id; });
  if(!c) return '';
  return obBuildRowHtml(c, currentUserRole==='admin');
}

// update ONE row in place (walang full re-render = walang blink)
function obUpdateRow(id){
  var oldRow=document.querySelector('.ob-item[data-id="'+id+'"]');
  if(!oldRow){ obRenderRows(); return; }
  var html=obRowHtml(id);
  if(!html){ obRenderRows(); return; }
  var tmp=document.createElement('div');
  tmp.innerHTML=html;
  var newRow=tmp.firstElementChild;
  oldRow.replaceWith(newRow);
}

// ---- Detail modal (script/concept/angle/format + winner) ----
var OB_WINNER_STATES=[
  {key:'Winner', ic:'<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><path d="M10 14.66V17a1 1 0 0 1-1 1 2 2 0 0 0-2 2v2"/><path d="M14 14.66V17a1 1 0 0 0 1 1 2 2 0 0 1 2 2v2"/><path d="M17.916 10H19.5A2.5 2.5 0 0 0 22 7.5V5a1 1 0 0 0-1-1h-3"/><path d="M4 22h16"/><path d="M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z"/><path d="M6.084 10H4.5A2.5 2.5 0 0 1 2 7.5V5a1 1 0 0 1 1-1h3"/></svg>', c:'var(--h-22c55e)'},
  {key:'Testing', ic:'<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><path d="M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2"/><path d="M6.453 15h11.094"/><path d="M8.5 2h7"/></svg>', c:'var(--h-f59e0b)'},
  {key:'Killed', ic:'<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>', c:'var(--h-ef4444)'}
];
async function openObBrandDetailModal(id){
  var c=obItems.find(function(x){ return x.id===id; });
  if(!c){
    // Hindi na kasama sa List (naka-History na / naka-publish lagpas 48h) —
    // kunin diretso sa Supabase para pede pa rin i-edit (winner tag, ads manager link, atbp.)
    try{
      var r=await sb.from('brand_creatives').select('*').eq('id',id).single();
      c=r.data;
    }catch(e){}
  }
  if(!c){ showNotif('Not found','error'); return; }
  document.getElementById('obd-id').value=id;
  document.getElementById('ob-brand-detail-title').textContent='🎬 '+(c.page_name||'Creative details');
  document.getElementById('obd-angle').value=c.angle_hook||'';
  document.getElementById('obd-format').value=c.format||'';
  document.getElementById('obd-concept').value=c.concept||'';
  document.getElementById('obd-script').value=c.script||'';
  document.getElementById('obd-sizing').value=c.sizing||'';
  document.getElementById('obd-outputlink').value=c.link_url||'';
  document.getElementById('obd-adsetlink').value=c.adset_link||'';
  document.getElementById('obd-adsmanagerlink').value=c.ads_manager_link||'';
  document.getElementById('obd-bs-headline').value=c.headline||'';
  var res=c.results||{};
  document.getElementById('obd-res-ctr').value=res.ctr||'';
  document.getElementById('obd-res-cpc').value=res.cpc||'';
  document.getElementById('obd-res-cpa').value=res.cpa||'';
  document.getElementById('obd-res-roas').value=res.roas||'';
  document.getElementById('obd-res-hookrate').value=res.hookRate||'';
  document.getElementById('obd-res-holdrate').value=res.holdRate||'';
  document.getElementById('obd-res-notes').value=res.notes||'';
  var cur=c.winner_status||'Testing';
  var picker=document.getElementById('obd-winner-picker');
  picker.setAttribute('data-current',cur);
  picker.innerHTML=OB_WINNER_STATES.map(function(w){
    var active=w.key===cur;
    return '<button type="button" onclick="obdSetWinner(\''+w.key+'\')" data-winner="'+w.key+'" style="font-size:11px;font-weight:650;padding:5px 11px;border-radius:20px;cursor:pointer;background:'+(active?'color-mix(in srgb,'+w.c+' 13%,transparent)':'transparent')+';color:'+(active?w.c:'var(--text3)')+';border:0.5px solid '+(active?'color-mix(in srgb,'+w.c+' 33%,transparent)':'var(--border2)')+'">'+w.ic+' '+w.key+'</button>';
  }).join('');

  // ---- Strategy cascading dropdowns, pre-filled with this creative's saved values ----
  if(Object.keys(bsBrands).length===0) await bsLoadBrands();
  if(bsProducts.length===0 && bsPersonas.length===0) await bsLoadLibrary();
  var awSel=document.getElementById('obd-bs-awareness');
  awSel.innerHTML='<option value="">Select…</option>'+BS_AWARENESS.map(function(a){ return '<option value="'+a[0]+'"'+(a[0]===c.market_awareness?' selected':'')+'>'+escapeHtml(a[1].split(' — ')[0])+'</option>'; }).join('');
  var soSel=document.getElementById('obd-bs-sophistication');
  var BS_SOPHISTICATION=[['first','First Stage'],['second','Second Stage'],['third','Third Stage'],['fourth','Fourth Stage']];
  soSel.innerHTML='<option value="">Select…</option>'+BS_SOPHISTICATION.map(function(s){ return '<option value="'+s[0]+'"'+(s[0]===c.market_sophistication?' selected':'')+'>'+escapeHtml(s[1])+'</option>'; }).join('');

  var brandSel=document.getElementById('obd-bs-brand');
  brandSel.innerHTML='<option value="">Select brand…</option>'+Object.keys(bsBrands).map(function(bid){ return '<option value="'+escapeHtml(bid)+'"'+(bid===c.brand_id?' selected':'')+'>'+escapeHtml(bsBrands[bid].name)+'</option>'; }).join('');

  async function refreshObdProductPersona(brandId, keepProductId, keepPersonaId){
    var prodSel=document.getElementById('obd-bs-product');
    var perSel=document.getElementById('obd-bs-persona');
    prodSel.innerHTML='<option value="">Select product…</option>'+bsProducts.filter(function(p){return p.brand_id===brandId;}).map(function(p){ return '<option value="'+p.id+'"'+(p.id===keepProductId?' selected':'')+'>'+escapeHtml(p.name)+'</option>'; }).join('');
    perSel.innerHTML='<option value="">Select persona…</option>'+bsPersonas.filter(function(p){return p.brand_id===brandId;}).map(function(p){ return '<option value="'+p.id+'"'+(p.id===keepPersonaId?' selected':'')+'>'+escapeHtml(p.name)+'</option>'; }).join('');
    await refreshObdProblem(keepPersonaId, c.problem_id);
  }
  async function refreshObdProblem(personaId, keepProblemId){
    var probSel=document.getElementById('obd-bs-problem');
    if(!personaId){ probSel.innerHTML='<option value="">Select problem…</option>'; return; }
    var problems=await bsLoadProblemsFor(personaId);
    var ranked=problems.slice().sort(function(a,b){return b.total_score-a.total_score;});
    probSel.innerHTML='<option value="">Select problem…</option>'+ranked.map(function(p,i){ return '<option value="'+p.id+'"'+(p.id===keepProblemId?' selected':'')+'>'+(i===0?'⭐ ':'')+escapeHtml(p.problem)+' (Score '+p.total_score+')</option>'; }).join('');
  }
  await refreshObdProductPersona(c.brand_id, c.product_id, c.persona_id);

  brandSel.onchange=function(){ refreshObdProductPersona(brandSel.value, null, null); };
  document.getElementById('obd-bs-persona').onchange=function(){ refreshObdProblem(document.getElementById('obd-bs-persona').value, null); };

  var savedHooks=(c.hook_pattern||'').split(',').map(function(s){return s.trim();}).filter(Boolean);
  bsRenderHookChecks('obd-hook-checks', savedHooks);
  var savedTypeOfAd=(c.type_of_ad||'').split(',').map(function(s){return s.trim();}).filter(Boolean);
  bsRenderTypeOfAdChecks('obd-typeofad-checks', c.market_awareness||'', savedTypeOfAd);
  awSel.onchange=function(){ bsRenderTypeOfAdChecks('obd-typeofad-checks', awSel.value, []); };
  bsWireCustomAdd('obd-typeofad-custom','obd-typeofad-add','obd-typeofad-checks',3);
  bsWireCustomAdd('obd-hook-custom','obd-hook-add','obd-hook-checks',3);

  document.getElementById('obd-copy-details').onclick=function(){ bsCopyDetailsForGpt(c); };

  document.getElementById('ob-brand-detail-modal').classList.add('open');
}
function obdSetWinner(key){
  document.querySelectorAll('#obd-winner-picker button').forEach(function(btn){
    var w=OB_WINNER_STATES.find(function(x){return x.key===btn.getAttribute('data-winner');});
    var active=btn.getAttribute('data-winner')===key;
    btn.style.background=active?'color-mix(in srgb,'+w.c+' 13%,transparent)':'transparent';
    btn.style.color=active?w.c:'var(--text3)';
    btn.style.border='0.5px solid '+(active?'color-mix(in srgb,'+w.c+' 33%,transparent)':'var(--border2)');
  });
  document.getElementById('obd-winner-picker').setAttribute('data-current',key);
}
function closeObBrandDetailModal(){
  document.getElementById('ob-brand-detail-modal').classList.remove('open');
}
async function saveObBrandDetails(){
  var id=document.getElementById('obd-id').value;
  if(!id) return;
  var picker=document.getElementById('obd-winner-picker');
  var winnerStatus=picker.getAttribute('data-current')||'Testing';
  var personaId=document.getElementById('obd-bs-persona').value||null;
  var problemId=document.getElementById('obd-bs-problem').value||null;
  var personaObj=bsPersonas.find(function(p){return p.id===personaId;});
  var problemObj=(bsProblemsCache[personaId]||[]).find(function(p){return p.id===problemId;});
  var payload={
    angle_hook:(document.getElementById('obd-angle').value||'').trim()||null,
    format:(document.getElementById('obd-format').value||'').trim()||null,
    concept:(document.getElementById('obd-concept').value||'').trim()||null,
    script:(document.getElementById('obd-script').value||'').trim()||null,
    winner_status:winnerStatus,
    link_url:(document.getElementById('obd-outputlink').value||'').trim()||null,
    sizing:(document.getElementById('obd-sizing').value||'').trim()||null,
    adset_link:(document.getElementById('obd-adsetlink').value||'').trim()||null,
    ads_manager_link:(document.getElementById('obd-adsmanagerlink').value||'').trim()||null,
    brand_id:document.getElementById('obd-bs-brand').value||null,
    product_id:document.getElementById('obd-bs-product').value||null,
    persona_id:personaId,
    problem_id:problemId,
    problem_text:problemObj?problemObj.problem:null,
    desire:personaObj?personaObj.desire:null,
    market_awareness:document.getElementById('obd-bs-awareness').value||null,
    market_sophistication:document.getElementById('obd-bs-sophistication').value||null,
    type_of_ad:bsCollectChecks('obd-typeofad-checks').join(', ')||null,
    hook_pattern:bsCollectChecks('obd-hook-checks').join(', ')||null,
    headline:(document.getElementById('obd-bs-headline').value||'').trim()||null,
    results:{
      ctr:(document.getElementById('obd-res-ctr').value||'').trim(),
      cpc:(document.getElementById('obd-res-cpc').value||'').trim(),
      cpa:(document.getElementById('obd-res-cpa').value||'').trim(),
      roas:(document.getElementById('obd-res-roas').value||'').trim(),
      hookRate:(document.getElementById('obd-res-hookrate').value||'').trim(),
      holdRate:(document.getElementById('obd-res-holdrate').value||'').trim(),
      notes:(document.getElementById('obd-res-notes').value||'').trim()
    }
  };
  try{
    var{error}=await sb.from('brand_creatives').update(payload).eq('id',id);
    if(error) throw error;
    showNotif('Details saved! ✓','success');
    closeObBrandDetailModal();
    await loadBrandCreatives();
  }catch(e){ showNotif('Error: '+(e.message||e),'error'); }
}

// ---- Analytics ----
async function loadObAnalytics(){
  var statsBox=document.getElementById('ob-analytics-stats');
  var breakBox=document.getElementById('ob-analytics-breakdown');
  if(!statsBox) return;
  if(!obItems.length){ await loadBrandCreatives(); }
  if(Object.keys(bsBrands).length===0) await bsLoadBrands();
  if(bsProducts.length===0 && bsPersonas.length===0) await bsLoadLibrary();
  var items=obItems||[];
  var total=items.length;
  var winners=items.filter(function(c){ return c.winner_status==='Winner'; });
  var testing=items.filter(function(c){ return (c.winner_status||'Testing')==='Testing'; });
  var killed=items.filter(function(c){ return c.winner_status==='Killed'; });
  var decided=winners.length+killed.length;
  var winRate=decided?Math.round(winners.length/decided*100):0;

  if(!total){
    statsBox.innerHTML=emptyState(ICO_MEGAPHONE,'Walang data pa','Mag-add ng creatives para makita ang analytics.');
    breakBox.innerHTML='';
    document.getElementById('ob-analytics-winners-body').innerHTML='';
    return;
  }

  function groupBy(list, keyFn){
    var g={};
    list.forEach(function(c){
      var k=keyFn(c)||'(walang laman)';
      if(!g[k]) g[k]={total:0,winners:0};
      g[k].total++;
      if(c.winner_status==='Winner') g[k].winners++;
    });
    return g;
  }
  var byFormat=groupBy(items, function(c){return c.format;});
  var byAngle=groupBy(items, function(c){return c.angle_hook;});

  function renderGroupTable(g){
    var keys=Object.keys(g).sort(function(a,b){ return g[b].winners-g[a].winners || g[b].total-g[a].total; });
    if(!keys.length) return '<div style="font-size:11px;color:var(--text3);padding:8px 0">Walang data.</div>';
    return keys.map(function(k){
      var d=g[k];
      var pct=d.total?Math.round(d.winners/d.total*100):0;
      return '<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-top:0.5px solid var(--border)">'
        +'<span style="flex:1;font-size:12px;color:var(--text2)">'+escapeHtml(k)+'</span>'
        +'<span style="font-size:11px;color:var(--text3)">'+d.winners+'/'+d.total+' winners</span>'
        +'<span style="font-size:11px;font-weight:700;color:'+(pct>=50?'var(--h-22c55e)':pct>0?'var(--h-f59e0b)':'var(--text3)')+';min-width:38px;text-align:right">'+pct+'%</span>'
        +'</div>';
    }).join('');
  }

  statsBox.innerHTML='<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px;margin-bottom:20px">'
    +statCard('Total creatives',total,'var(--text)')
    +statCard('🏆 Winners',winners.length,'var(--h-22c55e)')
    +statCard('🧪 Testing',testing.length,'var(--h-f59e0b)')
    +statCard('❌ Killed',killed.length,'var(--h-ef4444)')
    +statCard('Win rate',winRate+'%','var(--h-a78bfa)')
    +'</div>';

  breakBox.innerHTML='<div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:8px">'
    +'<div class="form-card"><div class="form-card-title" style="margin-bottom:4px">By Format</div>'+renderGroupTable(byFormat)+'</div>'
    +'<div class="form-card"><div class="form-card-title" style="margin-bottom:4px">By Angle / Hook</div>'+renderGroupTable(byAngle)+'</div>'
    +'</div>';

  // populate format + angle filter (base sa formats/angles ng mga WINNER, para relevant sa review na ito)
  var fmtSel=document.getElementById('ob-ana-format-filter');
  if(fmtSel){
    var curFmt=fmtSel.value;
    var formats=Array.from(new Set(winners.map(function(c){return c.format;}).filter(Boolean))).sort();
    fmtSel.innerHTML='<option value="">All formats</option>'+formats.map(function(f){ return '<option value="'+escapeHtml(f)+'">'+escapeHtml(f)+'</option>'; }).join('');
    fmtSel.value=curFmt;
  }
  var angleSel=document.getElementById('ob-ana-angle-filter');
  if(angleSel){
    var curAngle=angleSel.value;
    var angles=Array.from(new Set(winners.map(function(c){return c.angle_hook;}).filter(Boolean))).sort();
    angleSel.innerHTML='<option value="">All angles/hooks</option>'+angles.map(function(a){ return '<option value="'+escapeHtml(a)+'">'+escapeHtml(a)+'</option>'; }).join('');
    angleSel.value=curAngle;
  }

  obRenderWinnersList();
}

function obRenderWinnersList(){
  var box=document.getElementById('ob-analytics-winners-body');
  if(!box) return;
  var winners=(obItems||[]).filter(function(c){ return c.winner_status==='Winner'; });

  var fmtVal=document.getElementById('ob-ana-format-filter')?.value||'';
  if(fmtVal){ winners=winners.filter(function(c){ return (c.format||'')===fmtVal; }); }
  var angleVal=document.getElementById('ob-ana-angle-filter')?.value||'';
  if(angleVal){ winners=winners.filter(function(c){ return (c.angle_hook||'')===angleVal; }); }
  var q=(document.getElementById('ob-ana-search')?.value||'').toLowerCase().trim();
  if(q){
    winners=winners.filter(function(c){
      var hay=[c.page_name,c.angle_hook,c.concept,c.script,c.format].filter(Boolean).join(' ').toLowerCase();
      return hay.indexOf(q)>=0;
    });
  }

  var winnersListHtml=winners.length?winners.map(function(c){
    var meta=[c.format,c.angle_hook].filter(Boolean).join(' · ');
    var personaObj=bsPersonas.find(function(p){return p.id===c.persona_id;});
    var strategyBits=[];
    if(personaObj) strategyBits.push('<b>Persona:</b> '+escapeHtml(personaObj.name));
    if(c.problem_text) strategyBits.push('<b>Problem:</b> '+escapeHtml(c.problem_text));
    if(c.desire) strategyBits.push('<b>Desire:</b> '+escapeHtml(c.desire));
    if(c.market_awareness) strategyBits.push('<b>Awareness:</b> '+escapeHtml(bsLabelFor(BS_AWARENESS,c.market_awareness).split(' \u2014 ')[0]));
    if(c.market_sophistication) strategyBits.push('<b>Sophistication:</b> '+escapeHtml(c.market_sophistication));
    if(c.type_of_ad) strategyBits.push('<b>Type of Ad:</b> '+escapeHtml(c.type_of_ad));
    if(c.hook_pattern) strategyBits.push('<b>Hook Pattern:</b> '+escapeHtml(c.hook_pattern));
    if(c.headline) strategyBits.push('<b>Headline:</b> '+escapeHtml(c.headline));
    var strategyHtml=strategyBits.length?'<div style="font-size:11px;color:var(--text2);margin-bottom:6px;line-height:1.6;background:var(--bg3);border-radius:6px;padding:8px 10px;">'+strategyBits.join('<br>')+'</div>':'';
    var res=c.results||{};
    var resBits=[res.ctr?('CTR '+res.ctr):'', res.cpc?('CPC '+res.cpc):'', res.cpa?('CPA '+res.cpa):'', res.roas?('ROAS '+res.roas):'', res.hookRate?('Hook Rate '+res.hookRate):'', res.holdRate?('Hold Rate '+res.holdRate):''].filter(Boolean);
    var resHtml=resBits.length?'<div style="display:flex;gap:10px;flex-wrap:wrap;font-size:11px;color:var(--h-22c55e);margin-bottom:6px;font-weight:600;">'+resBits.map(function(b){return '<span>'+b+'</span>';}).join('')+'</div>':'';
    return '<div class="form-card" style="padding:12px 14px;margin-bottom:8px;cursor:pointer" onclick="openObBrandDetailModal(\''+c.id+'\')">'
      +'<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:4px">'
      +'<div style="font-size:13px;font-weight:700">🏆 '+escapeHtml(c.page_name||'—')+'</div>'
      +'<span style="font-size:10px;color:var(--text3)">📝 View full details →</span>'
      +'</div>'
      +(meta?'<div style="font-size:11px;color:var(--h-22c55e);margin-bottom:6px">'+escapeHtml(meta)+'</div>':'')
      +resHtml
      +strategyHtml
      +(c.concept?'<div style="font-size:11.5px;color:var(--text2);margin-bottom:4px"><b style="color:var(--text3);font-weight:600">Concept:</b> '+escapeHtml(c.concept)+'</div>':'')
      +(c.script?'<div style="font-size:11.5px;color:var(--text3);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden"><b style="color:var(--text3);font-weight:600">Script:</b> '+escapeHtml(c.script)+'</div>':'')
      +(!c.concept&&!c.script&&!strategyBits.length?'<div style="font-size:11px;color:var(--text3);font-style:italic">Wala pang script/concept/strategy. Click para dagdagan.</div>':'')
      +'</div>';
  }).join(''):'<div style="font-size:11px;color:var(--text3);padding:12px 0;text-align:center">'+((fmtVal||angleVal||q)?'Walang winner na tugma sa filter/search.':'Wala pang winner. I-mark yung mga panalong creative para makita dito.')+'</div>';

  box.innerHTML=winnersListHtml;
}

function statCard(label,value,color){
  return '<div class="form-card" style="padding:14px;text-align:center">'
    +'<div style="font-size:22px;font-weight:700;color:'+color+'">'+value+'</div>'
    +'<div style="font-size:10px;color:var(--text3);text-transform:uppercase;letter-spacing:0.06em;margin-top:4px">'+label+'</div>'
    +'</div>';
}

function obSwitchView(view){
  var listV=document.getElementById('ob-view-list');
  var histV=document.getElementById('ob-view-history');
  var anaV=document.getElementById('ob-view-analytics');
  var stratV=document.getElementById('ob-view-strategy');
  var tabL=document.getElementById('ob-tab-list');
  var tabH=document.getElementById('ob-tab-history');
  var tabA=document.getElementById('ob-tab-analytics');
  var tabS=document.getElementById('ob-tab-strategy');
  listV.style.display='none'; histV.style.display='none'; anaV.style.display='none'; if(stratV) stratV.style.display='none';
  tabL.classList.remove('active'); tabH.classList.remove('active'); tabA.classList.remove('active'); if(tabS) tabS.classList.remove('active');
  if(view==='history'){
    histV.style.display=''; tabH.classList.add('active');
    loadObHistory();
  } else if(view==='analytics'){
    anaV.style.display=''; tabA.classList.add('active');
    loadObAnalytics();
  } else if(view==='strategy'){
    if(stratV) stratV.style.display='';
    if(tabS) tabS.classList.add('active');
    loadBrandStrategy();
  } else {
    listV.style.display=''; tabL.classList.add('active');
  }
}

async function obHandleFile(input){
  var file=input.files&&input.files[0];
  if(!file) return;
  var empty=document.getElementById('ob-upload-empty');
  var prev=document.getElementById('ob-upload-preview');
  var prog=document.getElementById('ob-upload-progress');
  var img=document.getElementById('ob-preview-img');
  var vid=document.getElementById('ob-preview-vid');
  var nm=document.getElementById('ob-preview-name');
  var isVideo=(file.type||'').startsWith('video');
  var localUrl=URL.createObjectURL(file);

  if(empty) empty.style.display='none';
  if(prog) prog.style.display='flex';
  if(prev) prev.style.display='none';

  try{
    var ext=(file.name.split('.').pop()||(isVideo?'mp4':'png')).toLowerCase();
    var path='brand/'+Date.now()+'-'+Math.random().toString(36).slice(2,8)+'.'+ext;
    var upl=await sb.storage.from(STORAGE_BUCKET).upload(path,file,{contentType:file.type||'application/octet-stream',upsert:true});
    if(upl.error) throw upl.error;
    var urlData=sb.storage.from(STORAGE_BUCKET).getPublicUrl(path);
    var publicUrl=urlData?.data?.publicUrl||null;
    var linkInput=document.getElementById('ob-link');
    if(linkInput && !linkInput.value) linkInput.value=publicUrl||'';

    if(prog) prog.style.display='none';
    if(prev) prev.style.display='block';
    if(nm) nm.textContent=file.name;
    if(isVideo){ if(vid){ vid.src=localUrl; vid.style.display='block'; vid.setAttribute('controls','controls'); } if(img) img.style.display='none'; }
    else { if(img){ img.src=localUrl; img.style.display='block'; } if(vid) vid.style.display='none'; }
  }catch(err){
    if(prog) prog.style.display='none';
    if(empty) empty.style.display='flex';
    showNotif('Upload failed: '+(err.message||err),'error');
  }
}

function obRemoveFile(ev){
  if(ev) ev.stopPropagation();
  document.getElementById('ob-file').value='';
  var empty=document.getElementById('ob-upload-empty');
  var prev=document.getElementById('ob-upload-preview');
  var prog=document.getElementById('ob-upload-progress');
  if(empty) empty.style.display='flex';
  if(prev) prev.style.display='none';
  if(prog) prog.style.display='none';
}

async function obAddCreative(){
  var page=(document.getElementById('ob-page')?.value||'').trim();
  var adcopy=(document.getElementById('ob-adcopy')?.value||'').trim();
  var link=(document.getElementById('ob-link')?.value||'').trim();
  if(!page){ showNotif('Enter a page name','error'); return; }
  try{
    var tag=(document.getElementById('ob-tag')?.value||'').trim()||null;
    var angle=(document.getElementById('ob-angle')?.value||'').trim()||null;
    var format=(document.getElementById('ob-format')?.value||'').trim()||null;
    var concept=(document.getElementById('ob-concept')?.value||'').trim()||null;
    var script=(document.getElementById('ob-script')?.value||'').trim()||null;
    var sizing=(document.getElementById('ob-sizing')?.value||'').trim()||null;
    var adsetLink=(document.getElementById('ob-adsetlink')?.value||'').trim()||null;
    var adsManagerLink=(document.getElementById('ob-adsmanagerlink')?.value||'').trim()||null;

    var bsBrandId=(document.getElementById('ob-bs-brand')?.value||'')||null;
    var bsProductId=(document.getElementById('ob-bs-product')?.value||'')||null;
    var bsPersonaId=(document.getElementById('ob-bs-persona')?.value||'')||null;
    var bsProblemId=(document.getElementById('ob-bs-problem')?.value||'')||null;
    var bsAwareness=(document.getElementById('ob-bs-awareness')?.value||'')||null;
    var bsSophistication=(document.getElementById('ob-bs-sophistication')?.value||'')||null;
    var bsTypeOfAd=bsCollectChecks('ob-typeofad-checks').join(', ')||null;
    var bsHookPattern=bsCollectChecks('ob-hook-checks').join(', ')||null;
    var bsHeadline=(document.getElementById('ob-bs-headline')?.value||'').trim()||null;
    var bsPersonaObj=bsPersonas.find(function(p){return p.id===bsPersonaId;});
    var bsDesire=bsPersonaObj?bsPersonaObj.desire:null;
    var bsProblemObj=(bsProblemsCache[bsPersonaId]||[]).find(function(p){return p.id===bsProblemId;});
    var bsProblemText=bsProblemObj?bsProblemObj.problem:null;

    var r=await sb.from('brand_creatives').insert({page_name:page, ad_copy:adcopy||null, link_url:link||null, tag:tag, status:'Pending approval', angle_hook:angle, format:format, concept:concept, script:script, winner_status:'Testing', sizing:sizing, adset_link:adsetLink, ads_manager_link:adsManagerLink,
      brand_id:bsBrandId, product_id:bsProductId, persona_id:bsPersonaId, problem_id:bsProblemId, problem_text:bsProblemText, desire:bsDesire,
      market_awareness:bsAwareness, market_sophistication:bsSophistication, type_of_ad:bsTypeOfAd, hook_pattern:bsHookPattern, headline:bsHeadline});
    if(r.error) throw r.error;
    showNotif('Brand creative added!','success');
    document.getElementById('ob-page').value='';
    document.getElementById('ob-adcopy').value='';
    document.getElementById('ob-link').value='';
    document.getElementById('ob-tag').value='';
    var aEl=document.getElementById('ob-angle'); if(aEl)aEl.value='';
    var fEl=document.getElementById('ob-format'); if(fEl)fEl.value='';
    var cEl=document.getElementById('ob-concept'); if(cEl)cEl.value='';
    var sEl=document.getElementById('ob-script'); if(sEl)sEl.value='';
    var bsFieldIds=['ob-bs-brand','ob-bs-product','ob-bs-persona','ob-bs-problem','ob-bs-awareness','ob-bs-sophistication','ob-bs-headline','ob-sizing','ob-adsetlink','ob-adsmanagerlink'];
    bsFieldIds.forEach(function(id){ var el=document.getElementById(id); if(el) el.value=''; });
    document.querySelectorAll('.ob-hook-checks-cb').forEach(function(cb){ cb.checked=false; });
    bsRenderTypeOfAdChecks('ob-typeofad-checks','',[]);
    obRemoveFile();
    obToggleForm();
    await loadBrandCreatives();
  }catch(err){ showNotif('Error: '+(err.message||err),'error'); console.error('obAddCreative error:',err); }
}


// ============================================================
// CALL TRACKER
// ============================================================
var callLogsCache=[];

async function loadCallTracker(){
  var isAdmin=currentUserRole==='admin';
  // Admin sees all; caller/others see only their own calls
  var q=sb.from('call_logs').select('*').order('call_at',{ascending:false,nullsFirst:false});
  if(!isAdmin && currentUser?.id){ q=q.eq('agent_id',currentUser.id); }
  var{data,error}=await q;
  if(error){ showNotif('Error loading calls: '+error.message,'error'); callLogsCache=[]; }
  else { callLogsCache=data||[]; }

  // Toggle admin-only bits
  document.querySelectorAll('#page-call-tracker .admin-only').forEach(function(el){el.style.display=isAdmin?'':'none';});

  // Populate Agent dropdown (admin only) — pili kung kaninong VA yung call
  if(isAdmin){
    var{data:profs}=await sb.from('profiles').select('id,name,email,role').order('name');
    var vas=(profs||[]).filter(function(p){ return p.role==='caller'||p.role==='admin'||p.role==='editor'; });
    var agentSel=document.getElementById('ct-agent');
    if(agentSel){
      var curA=agentSel.value;
      agentSel.innerHTML='<option value="">— Ako (admin) —</option>'+vas.map(function(p){
        return '<option value="'+p.id+'" data-name="'+ctEsc(p.name||p.email)+'">'+ctEsc(p.name||p.email)+'</option>';
      }).join('');
      agentSel.value=curA;
    }
    // VA filter dropdown — gamitin ang profile names (mas malinis kaysa email)
    var vaSel=document.getElementById('ct-filter-va');
    if(vaSel){
      var curF=vaSel.value;
      // isama lahat ng may logs + lahat ng VA
      var names={};
      vas.forEach(function(p){ names[p.id]=p.name||p.email; });
      callLogsCache.forEach(function(c){ if(c.agent_id&&!names[c.agent_id]) names[c.agent_id]=c.agent_name||'Unknown'; });
      vaSel.innerHTML='<option value="">All VAs</option>'+Object.keys(names).map(function(id){
        return '<option value="'+id+'">'+ctEsc(names[id])+'</option>';
      }).join('');
      vaSel.value=curF;
    }
  }

  ctBuildMonthOptions();
  renderCallStats();
  renderCallLogs();
  if(isAdmin) renderVAPerformance();
}

// ---- Analytics per month ----
var CT_MON=['January','February','March','April','May','June','July','August','September','October','November','December'];
var ctMonth='', ctMonths=[], ctCalAnim=null;
function ctMonthKey(c){ return c.call_at?projFmtDate(new Date(c.call_at)).slice(0,7):''; }
function ctMonthName(k){ return k==='all'?'All time':CT_MON[+k.slice(5)-1]+' '+k.slice(0,4); }
function ctBuildMonthOptions(){
  var nowKey=projFmtDate(new Date()).slice(0,7), seen={}, cnt={};
  seen[nowKey]=1;
  callLogsCache.forEach(function(c){ var k=ctMonthKey(c); if(k){ seen[k]=1; cnt[k]=(cnt[k]||0)+1; } });
  ctMonths=Object.keys(seen).sort().reverse();
  ctMonths.cnt=cnt;
  if(!ctMonth || (ctMonth!=='all' && !seen[ctMonth])) ctMonth=nowKey;
  giHydrate(document.getElementById('page-call-tracker'));
  if(!ctCalAnim){ ctCalAnim=atLottie(document.getElementById('ct-mlt'),'calendar',AT_GOLD); }
  ctSyncMonthUI();
}
function ctSyncMonthUI(){
  var nowKey=projFmtDate(new Date()).slice(0,7);
  var lab=document.getElementById('ct-mlabel'); if(lab) lab.textContent=ctMonth===nowKey?'This month':ctMonthName(ctMonth);
  var i=ctMonths.indexOf(ctMonth);
  var pv=document.getElementById('ct-mprev'), nx=document.getElementById('ct-mnext');
  if(pv) pv.disabled=ctMonth!=='all' && i>=ctMonths.length-1;
  if(nx) nx.disabled=ctMonth!=='all' && i<=0;
  var menu=document.getElementById('ct-mmenu'); if(!menu) return;
  menu.innerHTML=ctMonths.map(function(k){
    var c=ctMonths.cnt[k]||0;
    return '<button type="button" class="'+(k===ctMonth?'on':'')+'" onclick="ctPickMonth(\''+k+'\')">'+ctMonthName(k)+(k===nowKey?' · now':'')+'<small>'+c+' call'+(c===1?'':'s')+'</small></button>';
  }).join('')+'<hr><button type="button" class="'+(ctMonth==='all'?'on':'')+'" onclick="ctPickMonth(\'all\')">All time<small>'+callLogsCache.length+' calls</small></button>';
}
function ctToggleMonthMenu(force){
  var p=document.getElementById('ct-mpick'); if(!p) return;
  var open=typeof force==='boolean'?force:!p.classList.contains('open');
  p.classList.toggle('open',open);
}
document.addEventListener('click',function(e){ var p=document.getElementById('ct-mpick'); if(p&&p.classList.contains('open')&&!p.contains(e.target)) p.classList.remove('open'); });
function ctPickMonth(k){ ctMonth=k; ctToggleMonthMenu(false); ctSyncMonthUI(); ctRenderAnalytics(); ctCalPlay(); }
function ctCalPlay(){ if(ctCalAnim) ctCalAnim.goToAndPlay(0,true); }
function ctStatsRows(){
  return (!ctMonth||ctMonth==='all')?callLogsCache:callLogsCache.filter(function(c){ return ctMonthKey(c)===ctMonth; });
}
function ctRenderAnalytics(){ renderCallStats(); if(currentUserRole==='admin') renderVAPerformance(); }
function ctShiftMonth(dir){   // -1 = mas luma, +1 = mas bago
  var i=ctMonth==='all'?(dir<0?-1:ctMonths.length):ctMonths.indexOf(ctMonth);
  var ni=i-dir;
  if(ni<0||ni>=ctMonths.length) return;
  ctPickMonth(ctMonths[ni]);
}

function ctEsc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
// Links typed by clients: anything that would run as code instead of opening a page becomes '#'.
function ctHref(u){ u=String(u==null?'':u); return /^(javascript|data|vbscript):/i.test(u.replace(/[\x00-\x20]/g,''))?'#':ctEsc(u); }
function ctPeso(n){ return '₱'+(Number(n)||0).toLocaleString('en-PH',{maximumFractionDigits:0}); }

function ctFilteredLogs(){
  var q=(document.getElementById('ct-search')?.value||'').toLowerCase().trim();
  var va=document.getElementById('ct-filter-va')?.value||'';
  var deal=document.getElementById('ct-filter-deal')?.value||'';
  var from=document.getElementById('ct-date-from')?.value||''; // YYYY-MM-DD
  var to=document.getElementById('ct-date-to')?.value||'';     // YYYY-MM-DD
  return callLogsCache.filter(function(c){
    if(va && c.agent_id!==va) return false;
    if(deal && (c.deal_status||'')!==deal) return false;
    if(from||to){
      // Local date (hindi UTC) — para tugma sa "Today"/"This Week" na local time din ang basehan
      var d=c.call_at?projFmtDate(new Date(c.call_at)):'';
      if(!d) return false;
      if(from && d<from) return false;
      if(to && d>to) return false;
    }
    if(q){
      var hay=((c.client||'')+' '+(c.contact||'')+' '+(c.phone||'')+' '+(c.package||'')+' '+(c.agent_name||'')+' '+(c.notes||'')).toLowerCase();
      if(hay.indexOf(q)===-1) return false;
    }
    return true;
  });
}

function ctDatePreset(kind,btnEl){
  var df=document.getElementById('ct-date-from');
  var dt=document.getElementById('ct-date-to');
  if(!df||!dt) return;
  var range=(typeof computeDatePresetRange==='function')?computeDatePresetRange(kind):{from:'',to:''};
  df.value=range.from||''; dt.value=range.to||'';
  document.querySelectorAll('#ct-date-presets .proj-preset-pill').forEach(function(p){ p.classList.remove('active'); });
  if(btnEl) btnEl.classList.add('active');
  if(typeof updateRangeLabel==='function') updateRangeLabel('ct-date-from','ct-date-to','ct-range-label');
  renderCallLogs();
}

function ctPrevMonthKey(k){ var y=+k.slice(0,4), m=+k.slice(5); m--; if(m<1){ m=12; y--; } return y+'-'+String(m).padStart(2,'0'); }
function ctAgg(rows){
  var won=rows.filter(function(c){return (c.deal_status||'')==='Won';}).length;
  return {total:rows.length,won:won,conv:rows.length?Math.round(won/rows.length*100):0,value:rows.reduce(function(s,c){return s+(Number(c.est_value)||0);},0)};
}
function ctDelta(cur,prev,label,isPct){
  if(prev===null) return '';
  var d=cur-prev, cls=d>0?'up':d<0?'down':'flat';
  var txt=isPct?(d>0?'+':'')+d+' pts':(prev>0?((d>=0?'+':'')+Math.round(d/prev*100)+'%'):(cur>0?'New':'0%'));
  return '<div class="ct-delta '+cls+'">'+(d>0?'↑':d<0?'↓':'→')+' '+txt+'<small>vs '+label+'</small></div>';
}
function renderCallStats(){
  // Stats always reflect the current user's visible scope (all for admin, own for caller)
  var rows=ctStatsRows();
  var scope=document.getElementById('ct-stats-scope');
  if(scope) scope.textContent='· '+ctMonthName(ctMonth||'all');
  var a=ctAgg(rows), p=null, pl='';
  if(ctMonth && ctMonth!=='all'){
    var pk=ctPrevMonthKey(ctMonth); pl=CT_MON[+pk.slice(5)-1].slice(0,3);
    p=ctAgg(callLogsCache.filter(function(c){ return ctMonthKey(c)===pk; }));
  }
  var el=document.getElementById('ct-stats');
  if(el){
    el.innerHTML=''
      +'<div class="stat-card c-yellow"><div class="stat-label">Total calls</div><div class="stat-val">'+a.total+'</div>'+(p?ctDelta(a.total,p.total,pl):'')+'</div>'
      +'<div class="stat-card c-green"><div class="stat-label">Won</div><div class="stat-val" style="color:var(--green)">'+a.won+'</div>'+(p?ctDelta(a.won,p.won,pl):'')+'</div>'
      +'<div class="stat-card c-purple"><div class="stat-label">Conversion rate</div><div class="stat-val">'+a.conv+'%</div>'+(p?ctDelta(a.conv,p.conv,pl,true):'')+'</div>'
      +'<div class="stat-card c-amber"><div class="stat-label">Total value</div><div class="stat-val" style="color:var(--amber)">'+ctPeso(a.value)+'</div>'+(p?ctDelta(a.value,p.value,pl):'')+'</div>';
  }
  ctRenderSide(rows);
}

function ctRenderSide(rows){
  // ---- chart ----
  var box=document.getElementById('ct-chart'), title=document.getElementById('ct-chart-title');
  if(box){
    var buckets=[], all=!ctMonth||ctMonth==='all';
    if(all){
      var now=new Date();
      for(var i=11;i>=0;i--){ var d=new Date(now.getFullYear(),now.getMonth()-i,1); var k=projFmtDate(d).slice(0,7); buckets.push({k:k,lab:CT_MON[d.getMonth()].slice(0,3),c:0,w:0}); }
      var idx={}; buckets.forEach(function(b,i){ idx[b.k]=i; });
      rows.forEach(function(c){ var k=ctMonthKey(c); if(k in idx){ buckets[idx[k]].c++; if(c.deal_status==='Won') buckets[idx[k]].w++; } });
      if(title) title.textContent='Monthly calls · last 12 months';
    } else {
      var y=+ctMonth.slice(0,4), m=+ctMonth.slice(5), days=new Date(y,m,0).getDate();
      for(var dd=1;dd<=days;dd++) buckets.push({lab:String(dd),c:0,w:0});
      rows.forEach(function(c){ if(!c.call_at) return; var di=new Date(c.call_at).getDate()-1; if(buckets[di]){ buckets[di].c++; if(c.deal_status==='Won') buckets[di].w++; } });
      if(title) title.textContent='Daily calls · '+CT_MON[m-1];
    }
    var W=buckets.length*20, H=130, max=Math.max(1,Math.max.apply(null,buckets.map(function(b){return b.c;})));
    var step=all?1:(buckets.length>20?5:2);
    var svg='<svg viewBox="0 0 '+W+' '+(H+18)+'" preserveAspectRatio="none">';
    [0.25,0.5,0.75,1].forEach(function(g){ var yy=H-H*g; svg+='<line x1="0" x2="'+W+'" y1="'+yy+'" y2="'+yy+'" stroke="rgba(var(--r-ffffff),.05)" stroke-width="1"/>'; });
    buckets.forEach(function(b,i){
      var x=i*20+4, bw=12, hc=b.c/max*H, hw=b.w/max*H;
      svg+='<g><title>'+(all?b.lab:CT_MON[+ctMonth.slice(5)-1].slice(0,3)+' '+b.lab)+': '+b.c+' call'+(b.c===1?'':'s')+', '+b.w+' won</title>'
        +'<rect x="'+(x-2)+'" y="0" width="'+(bw+4)+'" height="'+H+'" fill="transparent"/>'
        +(b.c?'<rect class="b" x="'+x+'" y="'+(H-hc)+'" width="'+bw+'" height="'+hc+'" rx="3" fill="url(#ctg)"/>':'<rect x="'+x+'" y="'+(H-2)+'" width="'+bw+'" height="2" rx="1" fill="rgba(var(--r-ffffff),.08)"/>')
        +(b.w?'<rect x="'+x+'" y="'+(H-hw)+'" width="'+bw+'" height="'+hw+'" rx="3" fill="var(--h-4ade80)"/>':'')
        +((i%step===0||i===buckets.length-1)?'<text x="'+(x+bw/2)+'" y="'+(H+14)+'" text-anchor="middle" font-size="9" fill="rgba(var(--r-ffffff),.35)">'+b.lab+'</text>':'')
        +'</g>';
    });
    svg+='<defs><linearGradient id="ctg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--h-facc15)"/><stop offset="1" stop-color="var(--h-facc15)" stop-opacity=".35"/></linearGradient></defs></svg>';
    box.innerHTML=svg;
  }
  // ---- pipeline ----
  var pipe=document.getElementById('ct-pipeline');
  if(pipe){
    var ST=[['Prospect','var(--h-a78bfa)'],['Negotiating','var(--h-f59e0b)'],['Won','var(--h-4ade80)'],['Lost','var(--h-f87171)'],['Cold Lead','var(--h-71717a)']];
    var tot=rows.length||1;
    pipe.innerHTML='<div class="ct-pipe">'+ST.map(function(s){
      var r=rows.filter(function(c){ return (c.deal_status||'Prospect')===s[0]; });
      var v=r.reduce(function(t,c){return t+(Number(c.est_value)||0);},0);
      return '<div class="ct-pipe-row"><span>'+s[0]+'</span><div class="ct-pipe-bar"><i style="width:'+Math.round(r.length/tot*100)+'%;background:'+s[1]+'"></i></div><b>'+r.length+'<small>'+ctPeso(v)+'</small></b></div>';
    }).join('')+'</div>';
  }
  // ---- insights ----
  var ins=document.getElementById('ct-insights');
  if(ins){
    var byDay={}, byVA={}, fu=0;
    rows.forEach(function(c){
      if(c.call_at){ var k=projFmtDate(new Date(c.call_at)); byDay[k]=(byDay[k]||0)+1; }
      var vn=c.agent_name||'Unknown'; byVA[vn]=byVA[vn]||{n:0,w:0}; byVA[vn].n++; if(c.deal_status==='Won') byVA[vn].w++;
      fu+=Number(c.follow_up_count)||0;
    });
    var dayKeys=Object.keys(byDay), bestDay=dayKeys.sort(function(a,b){return byDay[b]-byDay[a];})[0];
    var active=dayKeys.length, avg=active?(rows.length/active):0;
    var topVA=Object.keys(byVA).sort(function(a,b){ return byVA[b].w-byVA[a].w||byVA[b].n-byVA[a].n; })[0];
    var openDeals=rows.filter(function(c){ return c.deal_status==='Negotiating'; });
    var item=function(icon,color,l,v,s){ return '<div class="ct-ins"><div class="ct-ins-l">'+gIcon(icon,color,12)+l+'</div><div class="ct-ins-v">'+v+'</div><div class="ct-ins-s">'+s+'</div></div>'; };
    ins.innerHTML=rows.length?(
      item('calendar-days','var(--h-facc15)','Best day',bestDay?finShortDate(bestDay):'—',bestDay?byDay[bestDay]+' calls':'')
      +item('chart-line','var(--h-a78bfa)','Avg / active day',avg.toFixed(1),active+' active day'+(active===1?'':'s'))
      +item('crown','var(--h-facc15)','Top closer',ctEsc(topVA||'—'),topVA?byVA[topVA].w+' won · '+byVA[topVA].n+' calls':'')
      +item('refresh-cw','var(--h-f59e0b)','Follow-ups',fu,openDeals.length+' negotiating · '+ctPeso(openDeals.reduce(function(t,c){return t+(Number(c.est_value)||0);},0)))
    ):'<div class="ct-ins-s" style="grid-column:1/-1;padding:8px 0">Wala pang calls sa period na ito.</div>';
  }
}

function renderCallLogs(){
  var body=document.getElementById('ct-body');
  if(!body)return;
  var isAdmin=currentUserRole==='admin';
  var rows=ctFilteredLogs();
  if(!rows.length){ body.innerHTML='<div class="table-empty"><div class="table-empty-icon">'+gIcon('phone','var(--h-f59e0b)',30)+'</div>No calls logged yet.</div>'; return; }
  body.innerHTML=rows.map(function(c){
    var dealColor=c.deal_status==='Won'?'var(--green)':c.deal_status==='Lost'?'var(--red)':c.deal_status==='Negotiating'?'var(--amber)':c.deal_status==='Cold Lead'?'var(--text3)':'var(--purple)';
    var callDate='—',callTime='';
    if(c.call_at){
      var d=new Date(c.call_at);
      callDate=projFmtDate(d);
      callTime=d.toLocaleTimeString('en-PH',{hour:'numeric',minute:'2-digit',hour12:true});
    }
    var vaLine=isAdmin&&c.agent_name?'<div class="row-sub fin-pill-ic" style="font-size:10px">'+gIcon('user','var(--h-a1a1aa)',11)+' '+ctEsc(c.agent_name)+'</div>':'';
    var fuCount=Number(c.follow_up_count)||0;
    var followUpTag=fuCount>0?'<span style="display:inline-block;margin-left:6px;font-size:9px;font-weight:700;padding:1px 6px;border-radius:10px;background:rgba(var(--r-f59e0b),0.15);color:var(--amber);vertical-align:middle"><span class="fin-pill-ic">'+gIcon('refresh-cw','var(--h-f59e0b)',10)+' F/U x'+fuCount+'</span></span>':'';
    var noteIcon=c.notes?'<span title="'+ctEsc(c.notes)+'" style="margin-left:6px;font-size:11px;cursor:help;vertical-align:middle">'+gIcon('sticky-note','var(--h-facc15)',13)+'</span>':'';
    return '<div class="table-row" style="grid-template-columns:1.6fr 1.3fr 1.1fr 1fr 0.9fr 160px;cursor:pointer" onclick="editCallLog(\''+c.id+'\')" title="Click to view / edit">'
      +'<div><div class="row-name">'+ctEsc(c.client||'—')+followUpTag+noteIcon+'</div><div class="row-sub">'+ctEsc(c.contact||'')+'</div>'+vaLine+'</div>'
      +'<div><div class="row-meta" style="font-size:11px">'+ctEsc(c.phone||'—')+'</div><div class="row-sub">'+ctEsc(c.package||'')+'</div></div>'
      +'<div><div class="row-meta" style="font-size:11px">'+callDate+'</div><div class="row-sub">'+callTime+'</div><div class="row-sub" style="font-size:10px">'+ctEsc(c.call_status||'')+'</div></div>'
      +'<div><span style="font-size:10px;color:'+dealColor+';font-weight:700">'+ctEsc(c.deal_status||'Prospect')+'</span></div>'
      +'<div class="row-meta" style="font-size:11px;color:'+(Number(c.est_value)>0?'var(--amber)':'var(--text3)')+'">'+ctPeso(c.est_value)+'</div>'
      +'<div style="display:flex;gap:4px" onclick="event.stopPropagation()"><button onclick="bumpFollowUp(\''+c.id+'\')" class="ghost-btn" title="Log another follow-up" style="font-size:10px;padding:3px 6px"><span class="fin-pill-ic">'+gIcon('refresh-cw','var(--h-f59e0b)',11)+'+1</span></button><button onclick="editCallLog(\''+c.id+'\')" class="ghost-btn" style="font-size:10px;padding:3px 6px">Edit</button><button onclick="deleteCallLog(\''+c.id+'\')" class="ghost-btn" style="font-size:10px;padding:3px 6px;color:var(--red);border-color:rgba(var(--r-ef4444),0.2)">Del</button></div>'
      +'</div>';
  }).join('');
}

function renderVAPerformance(){
  var body=document.getElementById('ct-performance-body');
  if(!body)return;
  var byVA={};
  ctStatsRows().forEach(function(c){
    var k=c.agent_id||'unknown';
    if(!byVA[k]) byVA[k]={name:c.agent_name||'Unknown',total:0,won:0,value:0};
    byVA[k].total++;
    byVA[k].value+=(Number(c.est_value)||0); // total value = lahat ng est. value
    if((c.deal_status||'')==='Won'){ byVA[k].won++; }
  });
  var list=Object.keys(byVA).map(function(k){return byVA[k];}).sort(function(a,b){return b.value-a.value;});
  if(!list.length){ body.innerHTML='<div class="table-empty"><div class="table-empty-icon">'+gIcon('chart-column','var(--h-facc15)',30)+'</div>No data yet.</div>'; return; }
  body.innerHTML=list.map(function(v){
    var conv=v.total?Math.round(v.won/v.total*100):0;
    return '<div class="table-row" style="grid-template-columns:2fr 1fr 1fr 1fr 1.2fr;cursor:default">'
      +'<div class="row-name">'+ctEsc(v.name)+'</div>'
      +'<div class="row-meta">'+v.total+'</div>'
      +'<div class="row-meta" style="color:var(--green)">'+v.won+'</div>'
      +'<div class="row-meta">'+conv+'%</div>'
      +'<div class="row-meta" style="color:var(--amber)">'+ctPeso(v.value)+'</div>'
      +'</div>';
  }).join('');
}

async function saveCallLog(){
  var client=document.getElementById('ct-client')?.value?.trim();
  if(!client){ showNotif('Client / Company is required','error'); return; }
  var callDate=document.getElementById('ct-calldate')?.value||''; // YYYY-MM-DD
  var callTime=document.getElementById('ct-calltime')?.value||''; // HH:MM
  var callAt=null;
  if(callDate){
    var dObj=new Date((callTime?callDate+'T'+callTime:callDate+'T00:00'));
    if(dObj.getFullYear()<100){ dObj.setFullYear(dObj.getFullYear()+2000); } // auto-fix kung na-type na 2-digit year (e.g. "26" -> 0026)
    callAt=dObj.toISOString();
  } else {
    callAt=new Date().toISOString();
  }
  // Agent: kung admin at may pinili sa dropdown, gamitin yun; kung wala, sarili
  var agentId=currentUser?.id;
  var agentName=document.getElementById('user-name-display')?.textContent||currentUser?.email||'';
  var agentSel=document.getElementById('ct-agent');
  if(currentUserRole==='admin' && agentSel && agentSel.value){
    agentId=agentSel.value;
    var opt=agentSel.options[agentSel.selectedIndex];
    agentName=opt?.getAttribute('data-name')||opt?.textContent||agentName;
  }
  var payload={
    agent_id:agentId,
    agent_name:agentName,
    client:client,
    contact:document.getElementById('ct-contact')?.value?.trim()||null,
    phone:document.getElementById('ct-phone')?.value?.trim()||null,
    package:document.getElementById('ct-package')?.value?.trim()||null,
    call_at:callAt,
    call_status:document.getElementById('ct-callstatus')?.value||null,
    deal_status:document.getElementById('ct-dealstatus')?.value||'Prospect',
    est_value:Number(document.getElementById('ct-value')?.value)||0,
    follow_up_count:Number(document.getElementById('ct-followup')?.value)||0,
    notes:document.getElementById('ct-notes')?.value?.trim()||null
  };
  var editId=document.getElementById('ct-edit-id')?.value||'';
  var btn=document.getElementById('ct-save-btn');
  if(btn){btn.disabled=true;btn.textContent=editId?'Updating...':'Saving...';}
  var error;
  if(editId){
    ({error}=await sb.from('call_logs').update(payload).eq('id',editId));
  } else {
    ({error}=await sb.from('call_logs').insert(payload));
  }
  if(btn){btn.disabled=false;btn.textContent='Log call';}
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  showNotif(editId?'Call updated! ✓':'Call logged! ✓','success');
  ['ct-client','ct-contact','ct-phone','ct-package','ct-calldate','ct-calltime','ct-value','ct-followup','ct-notes'].forEach(function(id){var el=document.getElementById(id);if(el)el.value='';});
  var ds=document.getElementById('ct-dealstatus'); if(ds)ds.value='Prospect';
  var cs=document.getElementById('ct-callstatus'); if(cs)cs.value='Completed';
  cancelCallLogEdit();
  loadCallTracker();
}

function editCallLog(id){
  var c=callLogsCache.find(function(x){ return x.id===id; });
  if(!c){ showNotif('Call not found','error'); return; }
  document.getElementById('ct-edit-id').value=id;
  document.getElementById('ct-client').value=c.client||'';
  document.getElementById('ct-contact').value=c.contact||'';
  document.getElementById('ct-phone').value=c.phone||'';
  document.getElementById('ct-package').value=c.package||'';
  if(c.call_at){
    var d=new Date(c.call_at);
    var pad=function(n){return String(n).padStart(2,'0');};
    document.getElementById('ct-calldate').value=d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
    document.getElementById('ct-calltime').value=pad(d.getHours())+':'+pad(d.getMinutes());
  }
  document.getElementById('ct-callstatus').value=c.call_status||'Completed';
  document.getElementById('ct-dealstatus').value=c.deal_status||'Prospect';
  document.getElementById('ct-value').value=c.est_value||0;
  document.getElementById('ct-followup').value=c.follow_up_count||0;
  document.getElementById('ct-notes').value=c.notes||'';
  var agentSel=document.getElementById('ct-agent');
  if(agentSel && currentUserRole==='admin'){ agentSel.value=c.agent_id||''; }
  var titleEl=document.getElementById('ct-form-title'); if(titleEl) titleEl.textContent='Edit call — '+(c.client||'');
  var saveBtn=document.getElementById('ct-save-btn'); if(saveBtn) saveBtn.textContent='Update call';
  var cancelBtn=document.getElementById('ct-cancel-edit-btn'); if(cancelBtn) cancelBtn.style.display='';
  document.getElementById('ct-client')?.scrollIntoView({behavior:'smooth',block:'center'});
}

function cancelCallLogEdit(){
  document.getElementById('ct-edit-id').value='';
  var titleEl=document.getElementById('ct-form-title'); if(titleEl) titleEl.textContent='Log a call';
  var saveBtn=document.getElementById('ct-save-btn'); if(saveBtn) saveBtn.textContent='Log call';
  var cancelBtn=document.getElementById('ct-cancel-edit-btn'); if(cancelBtn) cancelBtn.style.display='none';
}

async function bumpFollowUp(id){
  var c=callLogsCache.find(function(x){ return x.id===id; });
  if(!c){ showNotif('Call not found','error'); return; }
  var newCount=(Number(c.follow_up_count)||0)+1;
  var{error}=await sb.from('call_logs').update({follow_up_count:newCount}).eq('id',id);
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  showNotif('Follow-up logged (x'+newCount+') ✓','success');
  loadCallTracker();
}

async function deleteCallLog(id){
  if(!(await uiConfirm('Delete this call log?','Hindi na ito maibabalik.')))return;
  var{error}=await sb.from('call_logs').delete().eq('id',id);
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  showNotif('Call deleted','success');
  loadCallTracker();
}

function clearCallFilters(){
  ['ct-search','ct-filter-va','ct-filter-deal','ct-date-from','ct-date-to'].forEach(function(id){var el=document.getElementById(id);if(el)el.value='';});
  // reset preset pills to All time
  document.querySelectorAll('#ct-date-presets .proj-preset-pill').forEach(function(p){ p.classList.remove('active'); });
  var allBtn=document.querySelector('#ct-date-presets .proj-preset-pill[onclick*="\'all\'"]');
  if(allBtn) allBtn.classList.add('active');
  if(typeof updateRangeLabel==='function') updateRangeLabel('ct-date-from','ct-date-to','ct-range-label');
  renderCallLogs();
}


// useAnimations (MIT) — https://useanimations.com
var AT_UA={"plusToX":{"nm":"plus-to-x","v":"5.6.5","fr":30,"ip":0,"op":30,"w":32,"h":32,"ddd":0,"assets":[],"layers":[{"ddd":0,"ind":1,"ty":4,"sr":1,"ks":{"o":{"a":0,"k":100},"r":{"a":0,"k":0},"p":{"a":0,"k":[16,16,0]},"a":{"a":0,"k":[0,0,0]},"s":{"a":0,"k":[100,100,100]}},"ao":0,"shapes":[{"ty":"gr","it":[{"ind":0,"ty":"sh","ks":{"a":0,"k":{"i":[[0,0],[0,0]],"o":[[0,0],[0,0]],"v":[[5,12],[19,12]],"c":false}}},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2,"bm":0},{"ty":"tr","p":{"a":0,"k":[0,0]},"a":{"a":0,"k":[12,12]},"s":{"a":0,"k":[100,100]},"r":{"a":1,"k":[{"i":{"x":[0.501],"y":[1]},"o":{"x":[0.502],"y":[0]},"t":0,"s":[0]},{"t":30,"s":[135]}]},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0},{"ty":"gr","it":[{"ind":0,"ty":"sh","ks":{"a":0,"k":{"i":[[0,0],[0,0]],"o":[[0,0],[0,0]],"v":[[12,5],[12,19]],"c":false}}},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2,"bm":0},{"ty":"tr","p":{"a":0,"k":[0,0]},"a":{"a":0,"k":[12,12]},"s":{"a":0,"k":[100,100]},"r":{"a":1,"k":[{"i":{"x":[0.501],"y":[1]},"o":{"x":[0.502],"y":[0]},"t":0,"s":[0]},{"t":30,"s":[315]}]},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0}],"ip":0,"op":30,"st":0,"bm":0}],"markers":[]},"searchToX":{"nm":"search-to-x","v":"5.6.5","fr":30,"ip":0,"op":30,"w":32,"h":32,"ddd":0,"assets":[],"layers":[{"ddd":0,"ind":1,"ty":4,"sr":1,"ks":{"o":{"a":0,"k":100},"r":{"a":0,"k":0},"p":{"a":0,"k":[16,16,0]},"a":{"a":0,"k":[12,12,0]},"s":{"a":0,"k":[100,100,100]}},"ao":0,"shapes":[{"ty":"gr","it":[{"ty":"gr","it":[{"ind":0,"ty":"sh","ks":{"a":0,"k":{"i":[[0,0],[0,0]],"o":[[0,0],[0,0]],"v":[[-6,-6],[6,6]],"c":false}}},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2,"bm":0},{"ty":"tr","p":{"a":0,"k":[12,12]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":1,"k":[{"i":{"x":[0.7],"y":[1]},"o":{"x":[0.7],"y":[0]},"t":10,"s":[0]},{"t":29,"s":[270]}]},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0},{"ty":"gr","it":[{"ind":0,"ty":"sh","ks":{"a":0,"k":{"i":[[0,0],[0,0]],"o":[[0,0],[0,0]],"v":[[6,-6],[-6,6]],"c":false}}},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2,"bm":0},{"ty":"tr","p":{"a":0,"k":[12,12]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":1,"k":[{"i":{"x":[0.7],"y":[1]},"o":{"x":[0.7],"y":[0]},"t":10,"s":[90]},{"t":29,"s":[270]}]},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0},{"ty":"tr","p":{"a":0,"k":[12,12]},"a":{"a":0,"k":[12,12]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":0},"o":{"a":1,"k":[{"i":{"x":[0.833],"y":[0.833]},"o":{"x":[0.167],"y":[0.167]},"t":9,"s":[0]},{"t":10,"s":[100]}]},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0},{"ty":"gr","it":[{"ty":"gr","it":[{"ind":0,"ty":"sh","ks":{"a":1,"k":[{"i":{"x":0.31,"y":1},"o":{"x":0.3,"y":0},"t":0,"s":[{"i":[[-4.142,0],[0,-4.142],[4.143,0],[0,4.143]],"o":[[4.143,0],[0,4.143],[-4.142,0],[0,-4.142]],"v":[[0,-7.5],[7.5,0],[0,7.5],[-7.5,0]],"c":true}]},{"t":10,"s":[{"i":[[-4.142,0],[0.013,0.044],[4.143,0],[0.053,0.022]],"o":[[4.143,0],[-0.009,0.022],[-4.142,0],[0.009,-0.022]],"v":[[0,-0.031],[7.5,0],[-0.018,-0.074],[-7.5,0]],"c":true}]}]}},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2,"bm":0},{"ty":"tr","p":{"a":1,"k":[{"i":{"x":0.3,"y":1},"o":{"x":0.3,"y":0},"t":5,"s":[10.5,10.5],"to":[0.167,0.167],"ti":[-0.167,-0.167]},{"t":10,"s":[11.5,11.5]}]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":45},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0},{"ty":"gr","it":[{"ind":0,"ty":"sh","ks":{"a":0,"k":{"i":[[0,0],[0,0]],"o":[[0,0],[0,0]],"v":[[2.6,2.6],[-2.6,-2.6]],"c":false}}},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2,"bm":0},{"ty":"tr","p":{"a":1,"k":[{"i":{"x":0.3,"y":1},"o":{"x":0.3,"y":0},"t":5,"s":[18.4,18.4],"to":[-0.573,-0.562],"ti":[0.573,0.562]},{"t":10,"s":[14.962,15.025]}]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":0},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0},{"ty":"tr","p":{"a":0,"k":[12,12]},"a":{"a":0,"k":[12,12]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":0},"o":{"a":1,"k":[{"i":{"x":[0.833],"y":[0.833]},"o":{"x":[0.167],"y":[0.167]},"t":9,"s":[100]},{"t":10,"s":[0]}]},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0}],"ip":0,"op":30,"st":0,"bm":0}],"markers":[]},"trash2":{"nm":"trash-V2","v":"5.6.5","fr":30,"ip":0,"op":5,"w":32,"h":32,"ddd":0,"assets":[],"layers":[{"ddd":0,"ind":1,"ty":4,"sr":1,"ks":{"o":{"a":0,"k":100},"r":{"a":0,"k":0},"p":{"a":0,"k":[16,18.5,0]},"a":{"a":0,"k":[16,16,0]},"s":{"a":0,"k":[100,100,100]}},"ao":0,"shapes":[{"ty":"gr","it":[{"ty":"gr","it":[{"ind":0,"ty":"sh","ks":{"a":0,"k":{"i":[[0,0],[0,0],[-1.104,0],[0,0],[0,-1.104],[0,0]],"o":[[0,0],[0,-1.104],[0,0],[1.104,0],[0,0],[0,0]],"v":[[-4,2],[-4,0],[-2,-2],[2,-2],[4,0],[4,2]],"c":false}}},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2,"bm":0},{"ty":"tr","p":{"a":0,"k":[16,8]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":0},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0},{"ty":"gr","it":[{"ind":0,"ty":"sh","ks":{"a":0,"k":{"i":[[0,0],[0,0],[0,0]],"o":[[0,0],[0,0],[0,0]],"v":[[7,10],[9,10],[25,10]],"c":false}}},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2,"bm":0},{"ty":"tr","p":{"a":0,"k":[0,0]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":0},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0},{"ty":"tr","p":{"a":1,"k":[{"i":{"x":0.794,"y":1},"o":{"x":0.157,"y":0},"t":0,"s":[23.003,9],"to":[0,-0.133],"ti":[0,0.034]},{"t":5,"s":[23.003,6]}]},"a":{"a":0,"k":[23.003,10]},"s":{"a":0,"k":[100,100]},"r":{"a":1,"k":[{"i":{"x":[0.667],"y":[1]},"o":{"x":[0.333],"y":[0]},"t":0,"s":[0]},{"t":5,"s":[20]}]},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0},{"ty":"gr","it":[{"ty":"gr","it":[{"ind":0,"ty":"sh","ks":{"a":0,"k":{"i":[[0,0],[0,0]],"o":[[0,0],[0,0]],"v":[[18,15],[18,21]],"c":false}}},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2,"bm":0},{"ty":"tr","p":{"a":0,"k":[0,0]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":0},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0},{"ty":"gr","it":[{"ind":0,"ty":"sh","ks":{"a":0,"k":{"i":[[0,0],[0,0]],"o":[[0,0],[0,0]],"v":[[14,15],[14,21]],"c":false}}},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2,"bm":0},{"ty":"tr","p":{"a":0,"k":[0,0]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":0},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0},{"ty":"gr","it":[{"ind":0,"ty":"sh","ks":{"a":0,"k":{"i":[[0,0],[0,0],[1.104,0],[0,0],[0,1.104],[0,0]],"o":[[0,0],[0,1.104],[0,0],[-1.104,0],[0,0],[0,0]],"v":[[7,-8],[7,6],[5,8],[-5,8],[-7,6],[-7,-8]],"c":false}}},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2,"bm":0},{"ty":"tr","p":{"a":0,"k":[16,18]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":0},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0},{"ty":"tr","p":{"a":1,"k":[{"i":{"x":0.833,"y":1},"o":{"x":0.167,"y":0},"t":0,"s":[16,18],"to":[0,0.167],"ti":[0,-0.167]},{"t":5,"s":[16,19]}]},"a":{"a":0,"k":[16,18]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":0},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0}],"ip":0,"op":5,"st":0,"bm":0}],"markers":[]},"edit":{"nm":"edit","v":"5.6.5","fr":30,"ip":0,"op":60,"w":32,"h":32,"ddd":0,"assets":[],"layers":[{"ddd":0,"ind":1,"ty":4,"sr":1,"ks":{"o":{"a":0,"k":100},"r":{"a":0,"k":0},"p":{"a":0,"k":[17.5,18.5,0]},"a":{"a":0,"k":[16,16,0]},"s":{"a":0,"k":[100,100,100]}},"ao":0,"shapes":[{"ty":"gr","it":[{"ind":0,"ty":"sh","ks":{"a":0,"k":{"i":[[0,0],[0,0],[0,0],[0,0],[0,0]],"o":[[0,0],[0,0],[0,0],[0,0],[0,0]],"v":[[3.5,-7.5],[7.5,-3.5],[-3.5,7.5],[-7.5,7.5],[-7.5,3.5]],"c":true}}},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2,"bm":0},{"ty":"tr","p":{"a":1,"k":[{"i":{"x":0.667,"y":1},"o":{"x":0.217,"y":0},"t":0,"s":[14.5,13.5],"to":[-1,-0.25],"ti":[1,0.25]},{"i":{"x":0.7,"y":0.7},"o":{"x":0.188,"y":0.188},"t":10,"s":[8.5,12],"to":[0,0],"ti":[0,0]},{"i":{"x":0.7,"y":1},"o":{"x":0.167,"y":0},"t":18,"s":[8.5,12],"to":[1.667,-0.083],"ti":[-0.833,0]},{"i":{"x":0.7,"y":1},"o":{"x":0.167,"y":0},"t":32,"s":[18.5,11.5],"to":[0.833,0],"ti":[-0.833,0.083]},{"i":{"x":0.7,"y":1},"o":{"x":0.167,"y":0},"t":42,"s":[13.5,12],"to":[0.833,-0.083],"ti":[-1.667,0.167]},{"t":60,"s":[23.5,11]}]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":1,"k":[{"i":{"x":[0.667],"y":[1]},"o":{"x":[0.333],"y":[0]},"t":0,"s":[0]},{"i":{"x":[0.667],"y":[1]},"o":{"x":[0.333],"y":[0]},"t":10,"s":[-10]},{"i":{"x":[0.667],"y":[1]},"o":{"x":[0.333],"y":[0]},"t":18,"s":[-10]},{"i":{"x":[0.667],"y":[1]},"o":{"x":[0.333],"y":[0]},"t":32,"s":[-20]},{"i":{"x":[0.667],"y":[1]},"o":{"x":[0.333],"y":[0]},"t":42,"s":[-10]},{"t":60,"s":[-26]}]},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0},{"ty":"gr","it":[{"ind":0,"ty":"sh","ks":{"a":0,"k":{"i":[[0,0],[0,0]],"o":[[0,0],[0,0]],"v":[[7,26],[25,26]],"c":false}}},{"ty":"tm","s":{"a":0,"k":0},"e":{"a":1,"k":[{"i":{"x":[0.667],"y":[1]},"o":{"x":[0.333],"y":[0]},"t":18,"s":[0]},{"i":{"x":[0.667],"y":[1]},"o":{"x":[0.333],"y":[0]},"t":32,"s":[65]},{"i":{"x":[0.667],"y":[1]},"o":{"x":[0.333],"y":[0]},"t":42,"s":[28]},{"t":60,"s":[100]}]},"o":{"a":0,"k":0},"m":1},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2,"bm":0},{"ty":"tr","p":{"a":0,"k":[-5,-5]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":0},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0}],"ip":0,"op":60,"st":0,"bm":0}],"markers":[]},"checkmark":{"nm":"checkMark","v":"5.7.1","fr":30,"ip":0,"op":45,"w":32,"h":32,"ddd":0,"assets":[],"layers":[{"ddd":0,"ind":1,"ty":4,"sr":1,"ks":{"o":{"a":1,"k":[{"i":{"x":[0.833],"y":[0.833]},"o":{"x":[0.167],"y":[0.167]},"t":0,"s":[0]},{"t":5,"s":[100]}]},"r":{"a":0,"k":0},"p":{"a":0,"k":[16,16,0]},"a":{"a":0,"k":[12,12,0]},"s":{"a":0,"k":[100,100,100]}},"ao":0,"shapes":[{"ty":"gr","it":[{"ind":0,"ty":"sh","ks":{"a":0,"k":{"i":[[0,0],[0,0],[0,0]],"o":[[0,0],[0,0],[0,0]],"v":[[8,-5.5],[-3,5.5],[-8,0.5]],"c":false}}},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2,"bm":0},{"ty":"tm","s":{"a":1,"k":[{"i":{"x":[0.3],"y":[1]},"o":{"x":[0.3],"y":[0]},"t":0,"s":[100]},{"t":45,"s":[0]}]},"e":{"a":0,"k":100},"o":{"a":0,"k":0},"m":1},{"ty":"tr","p":{"a":0,"k":[12,11.5]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":0},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0}],"ip":0,"op":45,"st":0,"bm":0}],"markers":[]}};
// theSVG brand icons (MIT) — https://thesvg.org
var AT_BRAND={"meta":"data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%22256%22%20height%3D%22171%22%20preserveAspectRatio%3D%22xMidYMid%22%20viewBox%3D%220%200%20256%20171%22%3E%3Cdefs%3E%3ClinearGradient%20id%3D%22a%22%20x1%3D%2213.878%25%22%20x2%3D%2289.144%25%22%20y1%3D%2255.934%25%22%20y2%3D%2258.694%25%22%3E%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22%230064E1%22%2F%3E%3Cstop%20offset%3D%2240%25%22%20stop-color%3D%22%230064E1%22%2F%3E%3Cstop%20offset%3D%2283%25%22%20stop-color%3D%22%230073EE%22%2F%3E%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22%230082FB%22%2F%3E%3C%2FlinearGradient%3E%3ClinearGradient%20id%3D%22b%22%20x1%3D%2254.315%25%22%20x2%3D%2254.315%25%22%20y1%3D%2282.782%25%22%20y2%3D%2239.307%25%22%3E%3Cstop%20offset%3D%220%25%22%20stop-color%3D%22%230082FB%22%2F%3E%3Cstop%20offset%3D%22100%25%22%20stop-color%3D%22%230064E0%22%2F%3E%3C%2FlinearGradient%3E%3C%2Fdefs%3E%3Cpath%20fill%3D%22%230081FB%22%20d%3D%22M27.651%20112.136c0%209.775%202.146%2017.28%204.95%2021.82%203.677%205.947%209.16%208.466%2014.751%208.466%207.211%200%2013.808-1.79%2026.52-19.372%2010.185-14.092%2022.186-33.874%2030.26-46.275l13.675-21.01c9.499-14.591%2020.493-30.811%2033.1-41.806C161.196%204.985%20172.298%200%20183.47%200c18.758%200%2036.625%2010.87%2050.3%2031.257C248.735%2053.584%20256%2081.707%20256%20110.729c0%2017.253-3.4%2029.93-9.187%2039.946-5.591%209.686-16.488%2019.363-34.818%2019.363v-27.616c15.695%200%2019.612-14.422%2019.612-30.927%200-23.52-5.484-49.623-17.564-68.273-8.574-13.23-19.684-21.313-31.907-21.313-13.22%200-23.859%209.97-35.815%2027.75-6.356%209.445-12.882%2020.956-20.208%2033.944l-8.066%2014.289c-16.203%2028.728-20.307%2035.271-28.408%2046.07-14.2%2018.91-26.324%2026.076-42.287%2026.076-18.935%200-30.91-8.2-38.325-20.556C2.973%20139.413%200%20126.202%200%20111.148l27.651.988Z%22%2F%3E%3Cpath%20fill%3D%22url(%23a)%22%20d%3D%22M21.802%2033.206C34.48%2013.666%2052.774%200%2073.757%200%2085.91%200%2097.99%203.597%20110.605%2013.897c13.798%2011.261%2028.505%2029.805%2046.853%2060.368l6.58%2010.967c15.881%2026.459%2024.917%2040.07%2030.205%2046.49%206.802%208.243%2011.565%2010.7%2017.752%2010.7%2015.695%200%2019.612-14.422%2019.612-30.927l24.393-.766c0%2017.253-3.4%2029.93-9.187%2039.946-5.591%209.686-16.488%2019.363-34.818%2019.363-11.395%200-21.49-2.475-32.654-13.007-8.582-8.083-18.615-22.443-26.334-35.352l-22.96-38.352C118.528%2064.08%20107.96%2049.73%20101.845%2043.23c-6.578-6.988-15.036-15.428-28.532-15.428-10.923%200-20.2%207.666-27.963%2019.39L21.802%2033.206Z%22%2F%3E%3Cpath%20fill%3D%22url(%23b)%22%20d%3D%22M73.312%2027.802c-10.923%200-20.2%207.666-27.963%2019.39-10.976%2016.568-17.698%2041.245-17.698%2064.944%200%209.775%202.146%2017.28%204.95%2021.82L9.027%20149.482C2.973%20139.413%200%20126.202%200%20111.148%200%2083.772%207.514%2055.24%2021.802%2033.206%2034.48%2013.666%2052.774%200%2073.757%200l-.445%2027.802Z%22%2F%3E%3C%2Fsvg%3E","tiktok":"data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20id%3D%22Layer_2%22%20viewBox%3D%220%200%20352.28%20398.67%22%3E%3Cdefs%3E%3Cstyle%3E.cls-2%7Bfill%3A%23fe2c55%7D.cls-3%7Bfill%3A%2325f4ee%7D%3C%2Fstyle%3E%3C%2Fdefs%3E%3Cg%20id%3D%22Layer_1-2%22%3E%3Cpath%20d%3D%22M137.17%20156.98v-15.56c-5.34-.73-10.76-1.18-16.29-1.18C54.23%20140.24%200%20194.47%200%20261.13c0%2040.9%2020.43%2077.09%2051.61%2098.97-20.12-21.6-32.46-50.53-32.46-82.31%200-65.7%2052.69-119.28%20118.03-120.81Z%22%20class%3D%22cls-3%22%2F%3E%3Cpath%20d%3D%22M140.02%20333c29.74%200%2054-23.66%2055.1-53.13l.11-263.2h48.08c-1-5.41-1.55-10.97-1.55-16.67h-65.67l-.11%20263.2c-1.1%2029.47-25.36%2053.13-55.1%2053.13-9.24%200-17.95-2.31-25.61-6.34C105.3%20323.9%20121.6%20333%20140.02%20333ZM333.13%20106V91.37c-18.34%200-35.43-5.45-49.76-14.8%2012.76%2014.65%2030.09%2025.22%2049.76%2029.43Z%22%20class%3D%22cls-3%22%2F%3E%3Cpath%20d%3D%22M283.38%2076.57c-13.98-16.05-22.47-37-22.47-59.91h-17.59c4.63%2025.02%2019.48%2046.49%2040.06%2059.91ZM120.88%20205.92c-30.44%200-55.21%2024.77-55.21%2055.21%200%2021.2%2012.03%2039.62%2029.6%2048.86-6.55-9.08-10.45-20.18-10.45-32.2%200-30.44%2024.77-55.21%2055.21-55.21%205.68%200%2011.13.94%2016.29%202.55v-67.05c-5.34-.73-10.76-1.18-16.29-1.18-.96%200-1.9.05-2.85.07v51.49c-5.16-1.61-10.61-2.55-16.29-2.55Z%22%20class%3D%22cls-2%22%2F%3E%3Cpath%20d%3D%22M333.13%20106v51.04c-34.05%200-65.61-10.89-91.37-29.38v133.47c0%2066.66-54.23%20120.88-120.88%20120.88-25.76%200-49.64-8.12-69.28-21.91%2022.08%2023.71%2053.54%2038.57%2088.42%2038.57%2066.66%200%20120.88-54.23%20120.88-120.88V144.33c25.76%2018.49%2057.32%2029.38%2091.37%2029.38v-65.68c-6.57%200-12.97-.71-19.14-2.03Z%22%20class%3D%22cls-2%22%2F%3E%3Cpath%20d%3D%22M241.76%20261.13V127.66c25.76%2018.49%2057.32%2029.38%2091.37%2029.38V106c-19.67-4.21-37-14.77-49.76-29.43-20.58-13.42-35.43-34.88-40.06-59.91h-48.08l-.11%20263.2c-1.1%2029.47-25.36%2053.13-55.1%2053.13-18.42%200-34.72-9.1-44.75-23.01-17.57-9.25-29.6-27.67-29.6-48.86%200-30.44%2024.77-55.21%2055.21-55.21%205.68%200%2011.13.94%2016.29%202.55v-51.49C71.83%20158.5%2019.14%20212.08%2019.14%20277.78c0%2031.78%2012.34%2060.71%2032.46%2082.31C71.23%20373.87%2095.12%20382%20120.88%20382c66.65%200%20120.88-54.23%20120.88-120.88Z%22%20style%3D%22fill%3A%23fff%22%2F%3E%3C%2Fg%3E%3C%2Fsvg%3E"};
// ============================================================
// ADVERTISER TASKS  (redesign: stats, list/board, task detail drawer)
// ============================================================
var advTasksCache=[];
var atTeamCache=[];          // [{id,name}]
var atStatFilter='In Progress';   // 'In Progress' | 'Done' | 'Not Done' | ''
var atPeriod='today';        // 'today' | '7d' | 'all' — saklaw ng Done / Not done
var AT_INI={};               // id -> unique initials
var atWho='';                // assignee filter (admin)
var atView='list';           // 'list' | 'board'
var atFormWho=[];            // assignee ids sa New task form
var atFormPlat='meta';
var atPendingTags=[];
var atDrawerId=null, atDraft=null;
var atAnims={}, atRowAnims=[];
var AT_STATUSES=['In Progress','Done','Not Done'];
var AT_TAG_SUGG=['Retargeting','Winner','Testing','Scaling','New launch','Optimization'];
var AT_TAG_COLORS={Retargeting:'var(--h-60a5fa)',Winner:'var(--h-34d399)',Testing:'var(--h-a78bfa)',Scaling:'var(--h-f5c518)','New launch':'var(--h-f472b6)',Optimization:'var(--h-fb923c)'};
var AT_AV_COLORS=['var(--h-f5c518)','var(--h-fb923c)','var(--h-f472b6)','var(--h-a78bfa)','var(--h-60a5fa)','var(--h-34d399)','var(--h-22d3ee)','var(--h-fda4af)','var(--h-c4b5fd)','var(--h-86efac)','var(--h-fcd34d)'];

function atStatusColor(s){ return s==='Done'?'var(--h-34d399)':s==='Not Done'?'var(--h-f87171)':'var(--h-f5a524)'; }
function atIsHistory(t){ return t.status==='Done'||t.status==='Not Done'; }
function atTaskAssignees(t){
  if(Array.isArray(t.assignees)&&t.assignees.length) return t.assignees;
  return t.assignee_id?[{id:t.assignee_id,name:t.assignee_name||''}]:[];
}
function atTaskAssignedTo(t,userId){ return atTaskAssignees(t).some(function(a){ return a.id===userId; }); }
function atTaskAssigneeNames(t){ var a=atTaskAssignees(t); return a.length?a.map(function(x){return x.name;}).join(', '):'—'; }
function atFmtDate(v){
  if(!v) return {d:'—',t:''};
  var d=new Date(v); if(isNaN(d)) return {d:String(v).slice(0,10),t:''};
  return {d:d.toLocaleDateString('en-US',{month:'short',day:'numeric'}), t:d.toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'})};
}
function atInitials(name){
  var p=String(name||'?').replace(/@.*/,'').trim().split(/\s+/);
  return (p.length>1?(p[0][0]+p[1][0]):p[0].slice(0,2)).toUpperCase();
}
function atAvColor(id){ var h=0,s=String(id||''); for(var i=0;i<s.length;i++){ h=(h*31+s.charCodeAt(i))>>>0; } return AT_AV_COLORS[h%AT_AV_COLORS.length]; }
function atBuildInitials(){
  AT_INI={}; var used={};
  atTeamCache.forEach(function(p){
    var nm=String(p.name||'?').replace(/@.*/,'').trim(), parts=nm.split(/\s+/), base=atInitials(nm), ini=base;
    if(used[ini]){
      var w=parts[0].replace(/[^A-Za-z]/g,'')||parts[0];
      for(var k=2;k<w.length&&used[ini];k++) ini=(w[0]+w[k]).toUpperCase();
      if(used[ini]) ini=base[0]+String(Object.keys(used).length%10);
    }
    used[ini]=1; AT_INI[p.id]=ini;
  });
}
function atAvatar(a){ return '<span class="atx-av" style="background:'+atAvColor(a.id)+'" title="'+ctEsc(a.name||'')+'">'+ctEsc(AT_INI[a.id]||atInitials(a.name))+'</span>'; }
function atTagChip(t,removeFn){
  return '<span class="atx-tag"><i style="background:'+(AT_TAG_COLORS[t]||'var(--h-8a857a)')+'"></i>'+ctEsc(t)
    +(removeFn?'<span class="atx-tag-x" onclick="'+removeFn+'(\''+ctEsc(t).replace(/'/g,"\\'")+'\')">\u00d7</span>':'')+'</span>';
}
function atBrand(p,h){ return (p&&AT_BRAND[p])?'<img class="atx-brand" style="height:'+(h||12)+'px" src="'+AT_BRAND[p]+'" alt="'+(p==='meta'?'Meta':'TikTok')+'">':''; }

// ---- animated icons (lottie) ----
function atRecolor(o,c){
  if(Array.isArray(o)){ o.forEach(function(x){ atRecolor(x,c); }); return; }
  if(o&&typeof o==='object'){
    if((o.ty==='st'||o.ty==='fl')&&o.c&&Array.isArray(o.c.k)&&typeof o.c.k[0]==='number'){ o.c.k=[c[0],c[1],c[2],1]; }
    for(var k in o) atRecolor(o[k],c);
  }
}
var AT_NOOP={play:function(){},setDirection:function(){},goToAndPlay:function(){},destroy:function(){}};
function atLottie(el,name,rgb){
  if(!el||!window.lottie||!AT_UA[name]) return AT_NOOP;
  var d=JSON.parse(JSON.stringify(AT_UA[name])); atRecolor(d,rgb);
  try{ return lottie.loadAnimation({container:el,renderer:'svg',loop:false,autoplay:false,animationData:d}); }catch(e){ return AT_NOOP; }
}
var AT_GOLD=[.96,.77,.09], AT_MUTED=[.54,.52,.48], AT_INK=[.1,.08,0], AT_RED=[.97,.44,.44];
// Glass UI icons — thesvg.org/ui (MIT) · Lottie: useanimations.com (MIT)
var GI={"coins":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"coins-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"coins-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"coins-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"3\" y1=\"9\" x2=\"15\" y2=\"21\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"coins-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#coins-glass-gr)\"/></mask><mask id=\"coins-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M15 15C15 18.314 12.314 21 9 21C5.686 21 3 18.314 3 15C3 11.686 5.686 9 9 9C12.314 9 15 11.686 15 15Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"coins-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M11.8 15C11.8 16.546 10.546 17.8 9 17.8C7.454 17.8 6.2 16.546 6.2 15C6.2 13.454 7.454 12.2 9 12.2C10.546 12.2 11.8 13.454 11.8 15Z\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"coins-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M15 15C15 18.314 12.314 21 9 21C5.686 21 3 18.314 3 15C3 11.686 5.686 9 9 9C12.314 9 15 11.686 15 15Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#coins-glass-gp)\"><g mask=\"url(#coins-glass-gs)\"><path d=\"M15 15C15 18.314 12.314 21 9 21C5.686 21 3 18.314 3 15C3 11.686 5.686 9 9 9C12.314 9 15 11.686 15 15Z\" fill=\"url(#coins-glass-g)\" stroke=\"none\"/></g></g><path d=\"M9 9C9 5.686 11.686 3 15 3C18.314 3 21 5.686 21 9C21 12.314 18.314 15 15 15\" fill=\"none\" stroke=\"currentColor\" stroke-opacity=\"0.8\" stroke-width=\"1.44\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#coins-glass-ge)\" mask=\"url(#coins-glass-gm)\"/></svg>\n","calendar":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"calendar-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"calendar-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"calendar-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"3.5\" y1=\"5\" x2=\"20.5\" y2=\"20.5\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"calendar-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#calendar-glass-gr)\"/></mask><mask id=\"calendar-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M7.5 5L16.5 5A4 4 0 0 1 20.5 9L20.5 16.5A4 4 0 0 1 16.5 20.5L7.5 20.5A4 4 0 0 1 3.5 16.5L3.5 9A4 4 0 0 1 7.5 5Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"calendar-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M3.5 10L20.5 10\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"calendar-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M7.5 5L16.5 5A4 4 0 0 1 20.5 9L20.5 16.5A4 4 0 0 1 16.5 20.5L7.5 20.5A4 4 0 0 1 3.5 16.5L3.5 9A4 4 0 0 1 7.5 5Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#calendar-glass-gp)\"><g mask=\"url(#calendar-glass-gs)\"><path d=\"M7.5 5L16.5 5A4 4 0 0 1 20.5 9L20.5 16.5A4 4 0 0 1 16.5 20.5L7.5 20.5A4 4 0 0 1 3.5 16.5L3.5 9A4 4 0 0 1 7.5 5Z\" fill=\"url(#calendar-glass-g)\" stroke=\"none\"/></g></g><path d=\"M3.5 10L20.5 10\" fill=\"none\" stroke=\"url(#calendar-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#calendar-glass-go)\"/><path d=\"M8 3L8 7\" fill=\"none\" stroke=\"currentColor\" stroke-opacity=\"0.8\" stroke-width=\"1.44\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M16 3L16 7\" fill=\"none\" stroke=\"currentColor\" stroke-opacity=\"0.8\" stroke-width=\"1.44\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#calendar-glass-ge)\" mask=\"url(#calendar-glass-gm)\"/></svg>\n","calendar-days":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"calendar-days-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"calendar-days-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"calendar-days-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"3.5\" y1=\"5\" x2=\"20.5\" y2=\"20.5\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"calendar-days-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#calendar-days-glass-gr)\"/></mask><mask id=\"calendar-days-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M7.5 5L16.5 5A4 4 0 0 1 20.5 9L20.5 16.5A4 4 0 0 1 16.5 20.5L7.5 20.5A4 4 0 0 1 3.5 16.5L3.5 9A4 4 0 0 1 7.5 5Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"calendar-days-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M3.5 9.5L20.5 9.5\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M7 13L8.5 13\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M11.25 13L12.75 13\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M15.5 13L17 13\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M7 17L8.5 17\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M11.25 17L12.75 17\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M15.5 17L17 17\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"calendar-days-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M7.5 5L16.5 5A4 4 0 0 1 20.5 9L20.5 16.5A4 4 0 0 1 16.5 20.5L7.5 20.5A4 4 0 0 1 3.5 16.5L3.5 9A4 4 0 0 1 7.5 5Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#calendar-days-glass-gp)\"><g mask=\"url(#calendar-days-glass-gs)\"><path d=\"M7.5 5L16.5 5A4 4 0 0 1 20.5 9L20.5 16.5A4 4 0 0 1 16.5 20.5L7.5 20.5A4 4 0 0 1 3.5 16.5L3.5 9A4 4 0 0 1 7.5 5Z\" fill=\"url(#calendar-days-glass-g)\" stroke=\"none\"/></g></g><path d=\"M3.5 9.5L20.5 9.5\" fill=\"none\" stroke=\"url(#calendar-days-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#calendar-days-glass-go)\"/><path d=\"M7 13L8.5 13\" fill=\"none\" stroke=\"url(#calendar-days-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#calendar-days-glass-go)\"/><path d=\"M11.25 13L12.75 13\" fill=\"none\" stroke=\"url(#calendar-days-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#calendar-days-glass-go)\"/><path d=\"M15.5 13L17 13\" fill=\"none\" stroke=\"url(#calendar-days-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#calendar-days-glass-go)\"/><path d=\"M7 17L8.5 17\" fill=\"none\" stroke=\"url(#calendar-days-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#calendar-days-glass-go)\"/><path d=\"M11.25 17L12.75 17\" fill=\"none\" stroke=\"url(#calendar-days-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#calendar-days-glass-go)\"/><path d=\"M15.5 17L17 17\" fill=\"none\" stroke=\"url(#calendar-days-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#calendar-days-glass-go)\"/><path d=\"M8 3L8 7\" fill=\"none\" stroke=\"currentColor\" stroke-opacity=\"0.8\" stroke-width=\"1.44\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M16 3L16 7\" fill=\"none\" stroke=\"currentColor\" stroke-opacity=\"0.8\" stroke-width=\"1.44\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#calendar-days-glass-ge)\" mask=\"url(#calendar-days-glass-gm)\"/></svg>\n","target":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"target-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"target-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"target-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"2.5\" y1=\"2.5\" x2=\"21.5\" y2=\"21.5\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"target-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#target-glass-gr)\"/></mask><mask id=\"target-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M21.5 12C21.5 17.247 17.247 21.5 12 21.5C6.753 21.5 2.5 17.247 2.5 12C2.5 6.753 6.753 2.5 12 2.5C17.247 2.5 21.5 6.753 21.5 12Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"target-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M17.5 12C17.5 15.038 15.038 17.5 12 17.5C8.962 17.5 6.5 15.038 6.5 12C6.5 8.962 8.962 6.5 12 6.5C15.038 6.5 17.5 8.962 17.5 12Z\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M13.4 12C13.4 12.773 12.773 13.4 12 13.4C11.227 13.4 10.6 12.773 10.6 12C10.6 11.227 11.227 10.6 12 10.6C12.773 10.6 13.4 11.227 13.4 12Z\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"target-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M21.5 12C21.5 17.247 17.247 21.5 12 21.5C6.753 21.5 2.5 17.247 2.5 12C2.5 6.753 6.753 2.5 12 2.5C17.247 2.5 21.5 6.753 21.5 12Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#target-glass-gp)\"><g mask=\"url(#target-glass-gs)\"><path d=\"M21.5 12C21.5 17.247 17.247 21.5 12 21.5C6.753 21.5 2.5 17.247 2.5 12C2.5 6.753 6.753 2.5 12 2.5C17.247 2.5 21.5 6.753 21.5 12Z\" fill=\"url(#target-glass-g)\" stroke=\"none\"/></g></g><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#target-glass-ge)\" mask=\"url(#target-glass-gm)\"/></svg>\n","megaphone":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"megaphone-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"megaphone-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"megaphone-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"3.03\" y1=\"6.4\" x2=\"17\" y2=\"17.6\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"megaphone-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#megaphone-glass-gr)\"/></mask><mask id=\"megaphone-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M5.5 9.5L6.963 9.5A4 4 0 0 0 8.906 8.997L12.976 6.736A2.709 2.709 0 0 1 17 9.103L17 14.897A2.709 2.709 0 0 1 12.976 17.264L8.906 15.003A4 4 0 0 0 6.963 14.5L5.5 14.5A2.5 2.5 0 0 1 3 12A2.5 2.5 0 0 1 5.5 9.5Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"megaphone-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask><mask id=\"megaphone-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M5.5 9.5L6.963 9.5A4 4 0 0 0 8.906 8.997L12.976 6.736A2.709 2.709 0 0 1 17 9.103L17 14.897A2.709 2.709 0 0 1 12.976 17.264L8.906 15.003A4 4 0 0 0 6.963 14.5L5.5 14.5A2.5 2.5 0 0 1 3 12A2.5 2.5 0 0 1 5.5 9.5Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#megaphone-glass-gp)\"><g mask=\"url(#megaphone-glass-gs)\"><path d=\"M5.5 9.5L6.963 9.5A4 4 0 0 0 8.906 8.997L12.976 6.736A2.709 2.709 0 0 1 17 9.103L17 14.897A2.709 2.709 0 0 1 12.976 17.264L8.906 15.003A4 4 0 0 0 6.963 14.5L5.5 14.5A2.5 2.5 0 0 1 3 12A2.5 2.5 0 0 1 5.5 9.5Z\" fill=\"url(#megaphone-glass-g)\" stroke=\"none\"/></g></g><path d=\"M6.5 14.5L7.321 19.015A1.2 1.2 0 0 0 8.501 20L9.248 20A1.105 1.105 0 0 0 10.345 18.758L10 16\" fill=\"none\" stroke=\"currentColor\" stroke-opacity=\"0.8\" stroke-width=\"1.44\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M20.5 10L20.5 14\" fill=\"none\" stroke=\"currentColor\" stroke-opacity=\"0.8\" stroke-width=\"1.44\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#megaphone-glass-ge)\" mask=\"url(#megaphone-glass-gm)\"/></svg>\n","trophy":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"trophy-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"trophy-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"trophy-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"7\" y1=\"3.5\" x2=\"17\" y2=\"21\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"trophy-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#trophy-glass-gr)\"/></mask><mask id=\"trophy-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M9.85 3.5L14.15 3.5A2.85 2.85 0 0 1 17 6.35L17 8.968A2.85 2.85 0 0 1 16.339 10.793L15.355 11.975A2.85 2.85 0 0 1 13.165 13L10.835 13A2.85 2.85 0 0 1 8.645 11.975L7.661 10.793A2.85 2.85 0 0 1 7 8.968L7 6.35A2.85 2.85 0 0 1 9.85 3.5Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M9.05 17.5L14.95 17.5A1.05 1.05 0 0 1 16 18.55L16 19.95A1.05 1.05 0 0 1 14.95 21L9.05 21A1.05 1.05 0 0 1 8 19.95L8 18.55A1.05 1.05 0 0 1 9.05 17.5Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"trophy-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask><mask id=\"trophy-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M9.85 3.5L14.15 3.5A2.85 2.85 0 0 1 17 6.35L17 8.968A2.85 2.85 0 0 1 16.339 10.793L15.355 11.975A2.85 2.85 0 0 1 13.165 13L10.835 13A2.85 2.85 0 0 1 8.645 11.975L7.661 10.793A2.85 2.85 0 0 1 7 8.968L7 6.35A2.85 2.85 0 0 1 9.85 3.5Z\" fill=\"#000\"/><path d=\"M9.05 17.5L14.95 17.5A1.05 1.05 0 0 1 16 18.55L16 19.95A1.05 1.05 0 0 1 14.95 21L9.05 21A1.05 1.05 0 0 1 8 19.95L8 18.55A1.05 1.05 0 0 1 9.05 17.5Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#trophy-glass-gp)\"><g mask=\"url(#trophy-glass-gs)\"><path d=\"M9.85 3.5L14.15 3.5A2.85 2.85 0 0 1 17 6.35L17 8.968A2.85 2.85 0 0 1 16.339 10.793L15.355 11.975A2.85 2.85 0 0 1 13.165 13L10.835 13A2.85 2.85 0 0 1 8.645 11.975L7.661 10.793A2.85 2.85 0 0 1 7 8.968L7 6.35A2.85 2.85 0 0 1 9.85 3.5Z\" fill=\"url(#trophy-glass-g)\" stroke=\"none\"/><path d=\"M9.05 17.5L14.95 17.5A1.05 1.05 0 0 1 16 18.55L16 19.95A1.05 1.05 0 0 1 14.95 21L9.05 21A1.05 1.05 0 0 1 8 19.95L8 18.55A1.05 1.05 0 0 1 9.05 17.5Z\" fill=\"url(#trophy-glass-g)\" stroke=\"none\"/></g></g><path d=\"M7 5.5L4.55 5.5A1.05 1.05 0 0 0 3.5 6.55L3.5 7.891A1.05 1.05 0 0 0 4.029 8.802L7 10.5\" fill=\"none\" stroke=\"currentColor\" stroke-opacity=\"0.8\" stroke-width=\"1.44\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M17 5.5L19.45 5.5A1.05 1.05 0 0 1 20.5 6.55L20.5 7.891A1.05 1.05 0 0 1 19.971 8.802L17 10.5\" fill=\"none\" stroke=\"currentColor\" stroke-opacity=\"0.8\" stroke-width=\"1.44\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M12 13L12 17.5\" fill=\"none\" stroke=\"currentColor\" stroke-opacity=\"0.8\" stroke-width=\"1.44\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#trophy-glass-ge)\" mask=\"url(#trophy-glass-gm)\"/></svg>\n","credit-card":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"credit-card-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"credit-card-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"credit-card-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"2.5\" y1=\"5\" x2=\"21.5\" y2=\"19\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"credit-card-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#credit-card-glass-gr)\"/></mask><mask id=\"credit-card-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M6.5 5L17.5 5A4 4 0 0 1 21.5 9L21.5 15A4 4 0 0 1 17.5 19L6.5 19A4 4 0 0 1 2.5 15L2.5 9A4 4 0 0 1 6.5 5Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"credit-card-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M2.5 9.5L21.5 9.5\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M6.5 15L10.5 15\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"credit-card-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M6.5 5L17.5 5A4 4 0 0 1 21.5 9L21.5 15A4 4 0 0 1 17.5 19L6.5 19A4 4 0 0 1 2.5 15L2.5 9A4 4 0 0 1 6.5 5Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#credit-card-glass-gp)\"><g mask=\"url(#credit-card-glass-gs)\"><path d=\"M6.5 5L17.5 5A4 4 0 0 1 21.5 9L21.5 15A4 4 0 0 1 17.5 19L6.5 19A4 4 0 0 1 2.5 15L2.5 9A4 4 0 0 1 6.5 5Z\" fill=\"url(#credit-card-glass-g)\" stroke=\"none\"/></g></g><path d=\"M2.5 9.5L21.5 9.5\" fill=\"none\" stroke=\"url(#credit-card-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#credit-card-glass-go)\"/><path d=\"M6.5 15L10.5 15\" fill=\"none\" stroke=\"url(#credit-card-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#credit-card-glass-go)\"/><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#credit-card-glass-ge)\" mask=\"url(#credit-card-glass-gm)\"/></svg>\n","circle-check":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"circle-check-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"circle-check-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"circle-check-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"2.5\" y1=\"2.5\" x2=\"21.5\" y2=\"21.5\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"circle-check-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#circle-check-glass-gr)\"/></mask><mask id=\"circle-check-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M21.5 12C21.5 17.247 17.247 21.5 12 21.5C6.753 21.5 2.5 17.247 2.5 12C2.5 6.753 6.753 2.5 12 2.5C17.247 2.5 21.5 6.753 21.5 12Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"circle-check-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M8 12.5L9.939 14.439A1.5 1.5 0 0 0 12.061 14.439L16 10.5\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"circle-check-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M21.5 12C21.5 17.247 17.247 21.5 12 21.5C6.753 21.5 2.5 17.247 2.5 12C2.5 6.753 6.753 2.5 12 2.5C17.247 2.5 21.5 6.753 21.5 12Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#circle-check-glass-gp)\"><g mask=\"url(#circle-check-glass-gs)\"><path d=\"M21.5 12C21.5 17.247 17.247 21.5 12 21.5C6.753 21.5 2.5 17.247 2.5 12C2.5 6.753 6.753 2.5 12 2.5C17.247 2.5 21.5 6.753 21.5 12Z\" fill=\"url(#circle-check-glass-g)\" stroke=\"none\"/></g></g><path d=\"M8 12.5L9.939 14.439A1.5 1.5 0 0 0 12.061 14.439L16 10.5\" fill=\"none\" stroke=\"url(#circle-check-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#circle-check-glass-go)\"/><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#circle-check-glass-ge)\" mask=\"url(#circle-check-glass-gm)\"/></svg>\n","clock":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"clock-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"clock-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"clock-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"3\" y1=\"3\" x2=\"21\" y2=\"21\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"clock-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#clock-glass-gr)\"/></mask><mask id=\"clock-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M21 12C21 16.971 16.971 21 12 21C7.029 21 3 16.971 3 12C3 7.029 7.029 3 12 3C16.971 3 21 7.029 21 12Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"clock-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M12 7L12 11.391A1.05 1.05 0 0 0 12.529 12.302L15.5 14\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"clock-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M21 12C21 16.971 16.971 21 12 21C7.029 21 3 16.971 3 12C3 7.029 7.029 3 12 3C16.971 3 21 7.029 21 12Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#clock-glass-gp)\"><g mask=\"url(#clock-glass-gs)\"><path d=\"M21 12C21 16.971 16.971 21 12 21C7.029 21 3 16.971 3 12C3 7.029 7.029 3 12 3C16.971 3 21 7.029 21 12Z\" fill=\"url(#clock-glass-g)\" stroke=\"none\"/></g></g><path d=\"M12 7L12 11.391A1.05 1.05 0 0 0 12.529 12.302L15.5 14\" fill=\"none\" stroke=\"url(#clock-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#clock-glass-go)\"/><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#clock-glass-ge)\" mask=\"url(#clock-glass-gm)\"/></svg>\n","hand-coins":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"hand-coins-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"hand-coins-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"hand-coins-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"2\" y1=\"2.5\" x2=\"19.5\" y2=\"21\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"hand-coins-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#hand-coins-glass-gr)\"/></mask><mask id=\"hand-coins-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M19.5 7C19.5 9.485 17.485 11.5 15 11.5C12.515 11.5 10.5 9.485 10.5 7C10.5 4.515 12.515 2.5 15 2.5C17.485 2.5 19.5 4.515 19.5 7Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M3.2 14L4.8 14A1.2 1.2 0 0 1 6 15.2L6 19.8A1.2 1.2 0 0 1 4.8 21L3.2 21A1.2 1.2 0 0 1 2 19.8L2 15.2A1.2 1.2 0 0 1 3.2 14Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"hand-coins-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M15 5L15 9\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"hand-coins-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M19.5 7C19.5 9.485 17.485 11.5 15 11.5C12.515 11.5 10.5 9.485 10.5 7C10.5 4.515 12.515 2.5 15 2.5C17.485 2.5 19.5 4.515 19.5 7Z\" fill=\"#000\"/><path d=\"M3.2 14L4.8 14A1.2 1.2 0 0 1 6 15.2L6 19.8A1.2 1.2 0 0 1 4.8 21L3.2 21A1.2 1.2 0 0 1 2 19.8L2 15.2A1.2 1.2 0 0 1 3.2 14Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#hand-coins-glass-gp)\"><g mask=\"url(#hand-coins-glass-gs)\"><path d=\"M19.5 7C19.5 9.485 17.485 11.5 15 11.5C12.515 11.5 10.5 9.485 10.5 7C10.5 4.515 12.515 2.5 15 2.5C17.485 2.5 19.5 4.515 19.5 7Z\" fill=\"url(#hand-coins-glass-g)\" stroke=\"none\"/><path d=\"M3.2 14L4.8 14A1.2 1.2 0 0 1 6 15.2L6 19.8A1.2 1.2 0 0 1 4.8 21L3.2 21A1.2 1.2 0 0 1 2 19.8L2 15.2A1.2 1.2 0 0 1 3.2 14Z\" fill=\"url(#hand-coins-glass-g)\" stroke=\"none\"/></g></g><path d=\"M15 5L15 9\" fill=\"none\" stroke=\"url(#hand-coins-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#hand-coins-glass-go)\"/><path d=\"M6 15.5L9.387 14.049A0.6 0.6 0 0 1 9.623 14L14.751 14A0.6 0.6 0 0 1 15.176 14.176L16.488 15.488A0.3 0.3 0 0 1 16.276 16L11 16\" fill=\"none\" stroke=\"currentColor\" stroke-opacity=\"0.8\" stroke-width=\"1.44\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M6 19.5L13.458 20.898A1.5 1.5 0 0 0 14.479 20.726L19.379 17.926A0.75 0.75 0 0 0 19.189 16.547L17 16\" fill=\"none\" stroke=\"currentColor\" stroke-opacity=\"0.8\" stroke-width=\"1.44\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#hand-coins-glass-ge)\" mask=\"url(#hand-coins-glass-gm)\"/></svg>\n","receipt":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"receipt-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"receipt-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"receipt-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"5\" y1=\"3\" x2=\"19\" y2=\"20.5\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"receipt-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#receipt-glass-gr)\"/></mask><mask id=\"receipt-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M9 3L15 3A4 4 0 0 1 19 7L19 19.46A0.789 0.789 0 0 1 17.75 20.1A2.139 2.139 0 0 0 15.25 20.1A2.139 2.139 0 0 1 12.75 20.1A2.139 2.139 0 0 0 10.25 20.1A2.139 2.139 0 0 1 7.75 20.1L7.451 19.885A1.257 1.257 0 0 0 5.75 20.1A0.424 0.424 0 0 1 5 19.828L5 7A4 4 0 0 1 9 3Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"receipt-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M8 8L16 8\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M8 12L16 12\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M8 16L12 16\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"receipt-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M9 3L15 3A4 4 0 0 1 19 7L19 19.46A0.789 0.789 0 0 1 17.75 20.1A2.139 2.139 0 0 0 15.25 20.1A2.139 2.139 0 0 1 12.75 20.1A2.139 2.139 0 0 0 10.25 20.1A2.139 2.139 0 0 1 7.75 20.1L7.451 19.885A1.257 1.257 0 0 0 5.75 20.1A0.424 0.424 0 0 1 5 19.828L5 7A4 4 0 0 1 9 3Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#receipt-glass-gp)\"><g mask=\"url(#receipt-glass-gs)\"><path d=\"M9 3L15 3A4 4 0 0 1 19 7L19 19.46A0.789 0.789 0 0 1 17.75 20.1A2.139 2.139 0 0 0 15.25 20.1A2.139 2.139 0 0 1 12.75 20.1A2.139 2.139 0 0 0 10.25 20.1A2.139 2.139 0 0 1 7.75 20.1L7.451 19.885A1.257 1.257 0 0 0 5.75 20.1A0.424 0.424 0 0 1 5 19.828L5 7A4 4 0 0 1 9 3Z\" fill=\"url(#receipt-glass-g)\" stroke=\"none\"/></g></g><path d=\"M8 8L16 8\" fill=\"none\" stroke=\"url(#receipt-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#receipt-glass-go)\"/><path d=\"M8 12L16 12\" fill=\"none\" stroke=\"url(#receipt-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#receipt-glass-go)\"/><path d=\"M8 16L12 16\" fill=\"none\" stroke=\"url(#receipt-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#receipt-glass-go)\"/><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#receipt-glass-ge)\" mask=\"url(#receipt-glass-gm)\"/></svg>\n","triangle-alert":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"triangle-alert-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"triangle-alert-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"triangle-alert-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"4.48\" y1=\"6.17\" x2=\"19.53\" y2=\"20\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"triangle-alert-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#triangle-alert-glass-gr)\"/></mask><mask id=\"triangle-alert-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M14.306 7.505L19.196 15.998A2.67 2.67 0 0 1 16.882 20L7.118 20A2.67 2.67 0 0 1 4.804 15.998L9.694 7.505A2.661 2.661 0 0 1 14.306 7.505Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"triangle-alert-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M12 10L12 14.5\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M12 17.5L12 18\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"triangle-alert-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M14.306 7.505L19.196 15.998A2.67 2.67 0 0 1 16.882 20L7.118 20A2.67 2.67 0 0 1 4.804 15.998L9.694 7.505A2.661 2.661 0 0 1 14.306 7.505Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#triangle-alert-glass-gp)\"><g mask=\"url(#triangle-alert-glass-gs)\"><path d=\"M14.306 7.505L19.196 15.998A2.67 2.67 0 0 1 16.882 20L7.118 20A2.67 2.67 0 0 1 4.804 15.998L9.694 7.505A2.661 2.661 0 0 1 14.306 7.505Z\" fill=\"url(#triangle-alert-glass-g)\" stroke=\"none\"/></g></g><path d=\"M12 10L12 14.5\" fill=\"none\" stroke=\"url(#triangle-alert-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#triangle-alert-glass-go)\"/><path d=\"M12 17.5L12 18\" fill=\"none\" stroke=\"url(#triangle-alert-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#triangle-alert-glass-go)\"/><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#triangle-alert-glass-ge)\" mask=\"url(#triangle-alert-glass-gm)\"/></svg>\n","trending-up":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"trending-up-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"trending-up-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.55\"/></linearGradient><mask id=\"trending-up-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M3 17L7 13A2.828 2.828 0 0 1 11 13A2.828 2.828 0 0 0 15 13L21 7\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M15 7L19.2 7A1.8 1.8 0 0 1 21 8.8L21 13\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"trending-up-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask><mask id=\"trending-up-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask></defs><g mask=\"url(#trending-up-glass-gp)\"></g><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#trending-up-glass-ge)\" mask=\"url(#trending-up-glass-gm)\"/></svg>\n","trending-down":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"trending-down-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"trending-down-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.55\"/></linearGradient><mask id=\"trending-down-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M3 7L7 11A2.828 2.828 0 0 0 11 11A2.828 2.828 0 0 1 15 11L21 17\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M15 17L19.2 17A1.8 1.8 0 0 0 21 15.2L21 11\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"trending-down-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask><mask id=\"trending-down-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask></defs><g mask=\"url(#trending-down-glass-gp)\"></g><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#trending-down-glass-ge)\" mask=\"url(#trending-down-glass-gm)\"/></svg>\n","sprout":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"sprout-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"sprout-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"sprout-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"4.04\" y1=\"4.18\" x2=\"20.11\" y2=\"14.66\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"sprout-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#sprout-glass-gr)\"/></mask><mask id=\"sprout-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M9.629 14.661L6.398 14.2A2.1 2.1 0 0 1 4.658 12.63L4.072 10.289A1.568 1.568 0 0 1 5.832 8.359L8.733 8.805A2.1 2.1 0 0 1 10.406 10.217L11.243 12.728A1.48 1.48 0 0 1 9.629 14.661Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M12.431 9.2L12.747 7.147A2.55 2.55 0 0 1 14.61 5.071L17.728 4.239A1.897 1.897 0 0 1 20.094 6.34L19.755 8.714A2.55 2.55 0 0 1 17.731 10.854L14.778 11.444A1.982 1.982 0 0 1 12.431 9.2Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"sprout-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask><mask id=\"sprout-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M9.629 14.661L6.398 14.2A2.1 2.1 0 0 1 4.658 12.63L4.072 10.289A1.568 1.568 0 0 1 5.832 8.359L8.733 8.805A2.1 2.1 0 0 1 10.406 10.217L11.243 12.728A1.48 1.48 0 0 1 9.629 14.661Z\" fill=\"#000\"/><path d=\"M12.431 9.2L12.747 7.147A2.55 2.55 0 0 1 14.61 5.071L17.728 4.239A1.897 1.897 0 0 1 20.094 6.34L19.755 8.714A2.55 2.55 0 0 1 17.731 10.854L14.778 11.444A1.982 1.982 0 0 1 12.431 9.2Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#sprout-glass-gp)\"><g mask=\"url(#sprout-glass-gs)\"><path d=\"M9.629 14.661L6.398 14.2A2.1 2.1 0 0 1 4.658 12.63L4.072 10.289A1.568 1.568 0 0 1 5.832 8.359L8.733 8.805A2.1 2.1 0 0 1 10.406 10.217L11.243 12.728A1.48 1.48 0 0 1 9.629 14.661Z\" fill=\"url(#sprout-glass-g)\" stroke=\"none\"/><path d=\"M12.431 9.2L12.747 7.147A2.55 2.55 0 0 1 14.61 5.071L17.728 4.239A1.897 1.897 0 0 1 20.094 6.34L19.755 8.714A2.55 2.55 0 0 1 17.731 10.854L14.778 11.444A1.982 1.982 0 0 1 12.431 9.2Z\" fill=\"url(#sprout-glass-g)\" stroke=\"none\"/></g></g><path d=\"M12 21L12 12\" fill=\"none\" stroke=\"currentColor\" stroke-opacity=\"0.8\" stroke-width=\"1.44\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#sprout-glass-ge)\" mask=\"url(#sprout-glass-gm)\"/></svg>\n","pencil":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"pencil-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"pencil-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"pencil-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"3.85\" y1=\"4.97\" x2=\"19.01\" y2=\"20.16\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"pencil-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#pencil-glass-gr)\"/></mask><mask id=\"pencil-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M3.85 18.15L4.006 17.106A4 4 0 0 1 5.133 14.867L14.2 5.8A2.828 2.828 0 0 1 18.2 5.8A2.828 2.828 0 0 1 18.2 9.8L9.133 18.867A4 4 0 0 1 6.894 19.994L5.85 20.15A1.76 1.76 0 0 1 3.85 18.15Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"pencil-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M13.5 6.5L17.5 10.5\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"pencil-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M3.85 18.15L4.006 17.106A4 4 0 0 1 5.133 14.867L14.2 5.8A2.828 2.828 0 0 1 18.2 5.8A2.828 2.828 0 0 1 18.2 9.8L9.133 18.867A4 4 0 0 1 6.894 19.994L5.85 20.15A1.76 1.76 0 0 1 3.85 18.15Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#pencil-glass-gp)\"><g mask=\"url(#pencil-glass-gs)\"><path d=\"M3.85 18.15L4.006 17.106A4 4 0 0 1 5.133 14.867L14.2 5.8A2.828 2.828 0 0 1 18.2 5.8A2.828 2.828 0 0 1 18.2 9.8L9.133 18.867A4 4 0 0 1 6.894 19.994L5.85 20.15A1.76 1.76 0 0 1 3.85 18.15Z\" fill=\"url(#pencil-glass-g)\" stroke=\"none\"/></g></g><path d=\"M13.5 6.5L17.5 10.5\" fill=\"none\" stroke=\"url(#pencil-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#pencil-glass-go)\"/><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#pencil-glass-ge)\" mask=\"url(#pencil-glass-gm)\"/></svg>\n","crown":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"crown-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"crown-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"crown-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"3\" y1=\"7.39\" x2=\"21\" y2=\"18\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"crown-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#crown-glass-gr)\"/></mask><mask id=\"crown-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M3 14.1L3 11.202A1.539 1.539 0 0 1 5.5 10A2.739 2.739 0 0 0 9.588 9.22L10 8.5A2.304 2.304 0 0 1 14 8.5L14.412 9.22A2.739 2.739 0 0 0 18.5 10A1.539 1.539 0 0 1 21 11.202L21 14.1A3.9 3.9 0 0 1 17.1 18L6.9 18A3.9 3.9 0 0 1 3 14.1Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"crown-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask><mask id=\"crown-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M3 14.1L3 11.202A1.539 1.539 0 0 1 5.5 10A2.739 2.739 0 0 0 9.588 9.22L10 8.5A2.304 2.304 0 0 1 14 8.5L14.412 9.22A2.739 2.739 0 0 0 18.5 10A1.539 1.539 0 0 1 21 11.202L21 14.1A3.9 3.9 0 0 1 17.1 18L6.9 18A3.9 3.9 0 0 1 3 14.1Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#crown-glass-gp)\"><g mask=\"url(#crown-glass-gs)\"><path d=\"M3 14.1L3 11.202A1.539 1.539 0 0 1 5.5 10A2.739 2.739 0 0 0 9.588 9.22L10 8.5A2.304 2.304 0 0 1 14 8.5L14.412 9.22A2.739 2.739 0 0 0 18.5 10A1.539 1.539 0 0 1 21 11.202L21 14.1A3.9 3.9 0 0 1 17.1 18L6.9 18A3.9 3.9 0 0 1 3 14.1Z\" fill=\"url(#crown-glass-g)\" stroke=\"none\"/></g></g><path d=\"M3 21L21 21\" fill=\"none\" stroke=\"currentColor\" stroke-opacity=\"0.8\" stroke-width=\"1.44\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#crown-glass-ge)\" mask=\"url(#crown-glass-gm)\"/></svg>\n","award":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"award-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"award-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"award-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"5.5\" y1=\"2.5\" x2=\"18.5\" y2=\"15.5\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"award-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#award-glass-gr)\"/></mask><mask id=\"award-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M18.5 9C18.5 12.59 15.59 15.5 12 15.5C8.41 15.5 5.5 12.59 5.5 9C5.5 5.41 8.41 2.5 12 2.5C15.59 2.5 18.5 5.41 18.5 9Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"award-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M14.5 9C14.5 10.381 13.381 11.5 12 11.5C10.619 11.5 9.5 10.381 9.5 9C9.5 7.619 10.619 6.5 12 6.5C13.381 6.5 14.5 7.619 14.5 9Z\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"award-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M18.5 9C18.5 12.59 15.59 15.5 12 15.5C8.41 15.5 5.5 12.59 5.5 9C5.5 5.41 8.41 2.5 12 2.5C15.59 2.5 18.5 5.41 18.5 9Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#award-glass-gp)\"><g mask=\"url(#award-glass-gs)\"><path d=\"M18.5 9C18.5 12.59 15.59 15.5 12 15.5C8.41 15.5 5.5 12.59 5.5 9C5.5 5.41 8.41 2.5 12 2.5C15.59 2.5 18.5 5.41 18.5 9Z\" fill=\"url(#award-glass-g)\" stroke=\"none\"/></g></g><path d=\"M8.5 14.5L7.522 19.063A1.198 1.198 0 0 0 9.229 20.385L11.061 19.47A2.1 2.1 0 0 1 12.939 19.47L14.771 20.385A1.198 1.198 0 0 0 16.478 19.063L15.5 14.5\" fill=\"none\" stroke=\"currentColor\" stroke-opacity=\"0.8\" stroke-width=\"1.44\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#award-glass-ge)\" mask=\"url(#award-glass-gm)\"/></svg>\n","user":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"user-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"user-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"user-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"8\" y1=\"4\" x2=\"16\" y2=\"12\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"user-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#user-glass-gr)\"/></mask><mask id=\"user-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M16 8C16 10.209 14.209 12 12 12C9.791 12 8 10.209 8 8C8 5.791 9.791 4 12 4C14.209 4 16 5.791 16 8Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"user-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask><mask id=\"user-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M16 8C16 10.209 14.209 12 12 12C9.791 12 8 10.209 8 8C8 5.791 9.791 4 12 4C14.209 4 16 5.791 16 8Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#user-glass-gp)\"><g mask=\"url(#user-glass-gs)\"><path d=\"M16 8C16 10.209 14.209 12 12 12C9.791 12 8 10.209 8 8C8 5.791 9.791 4 12 4C14.209 4 16 5.791 16 8Z\" fill=\"url(#user-glass-g)\" stroke=\"none\"/></g></g><path d=\"M4.5 20.5L4.5 19.621A1.5 1.5 0 0 1 4.939 18.561L7.561 15.939A1.5 1.5 0 0 1 8.621 15.5L15.379 15.5A1.5 1.5 0 0 1 16.439 15.939L19.061 18.561A1.5 1.5 0 0 1 19.5 19.621L19.5 20.5\" fill=\"none\" stroke=\"currentColor\" stroke-opacity=\"0.8\" stroke-width=\"1.44\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#user-glass-ge)\" mask=\"url(#user-glass-gm)\"/></svg>\n","phone":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"phone-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"phone-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"phone-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"3.38\" y1=\"4.41\" x2=\"19.61\" y2=\"20.58\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"phone-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#phone-glass-gr)\"/></mask><mask id=\"phone-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M4.118 5.882L5 5A2.116 2.116 0 0 1 8.354 5.483L9.233 7.095A2.406 2.406 0 0 1 9 9.75A1.96 1.96 0 0 0 9.025 12.23L10.5 14L11.75 15A2.001 2.001 0 0 0 14.25 15A2.406 2.406 0 0 1 16.905 14.767L18.517 15.646A2.116 2.116 0 0 1 19 19L18.458 19.542A3.641 3.641 0 0 1 15 20.5L13.672 20.168A4 4 0 0 1 12.424 19.616L7.884 16.589A4 4 0 0 1 6.525 15.05L4 10L3.5 8.5A2.558 2.558 0 0 1 4.118 5.882Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"phone-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask><mask id=\"phone-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M4.118 5.882L5 5A2.116 2.116 0 0 1 8.354 5.483L9.233 7.095A2.406 2.406 0 0 1 9 9.75A1.96 1.96 0 0 0 9.025 12.23L10.5 14L11.75 15A2.001 2.001 0 0 0 14.25 15A2.406 2.406 0 0 1 16.905 14.767L18.517 15.646A2.116 2.116 0 0 1 19 19L18.458 19.542A3.641 3.641 0 0 1 15 20.5L13.672 20.168A4 4 0 0 1 12.424 19.616L7.884 16.589A4 4 0 0 1 6.525 15.05L4 10L3.5 8.5A2.558 2.558 0 0 1 4.118 5.882Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#phone-glass-gp)\"><g mask=\"url(#phone-glass-gs)\"><path d=\"M4.118 5.882L5 5A2.116 2.116 0 0 1 8.354 5.483L9.233 7.095A2.406 2.406 0 0 1 9 9.75A1.96 1.96 0 0 0 9.025 12.23L10.5 14L11.75 15A2.001 2.001 0 0 0 14.25 15A2.406 2.406 0 0 1 16.905 14.767L18.517 15.646A2.116 2.116 0 0 1 19 19L18.458 19.542A3.641 3.641 0 0 1 15 20.5L13.672 20.168A4 4 0 0 1 12.424 19.616L7.884 16.589A4 4 0 0 1 6.525 15.05L4 10L3.5 8.5A2.558 2.558 0 0 1 4.118 5.882Z\" fill=\"url(#phone-glass-g)\" stroke=\"none\"/></g></g><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#phone-glass-ge)\" mask=\"url(#phone-glass-gm)\"/></svg>\n","chart-column":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"chart-column-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"chart-column-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"chart-column-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"4\" y1=\"5.5\" x2=\"20\" y2=\"20.5\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"chart-column-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#chart-column-glass-gr)\"/></mask><mask id=\"chart-column-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M5.2 12L6.8 12A1.2 1.2 0 0 1 8 13.2L8 19.3A1.2 1.2 0 0 1 6.8 20.5L5.2 20.5A1.2 1.2 0 0 1 4 19.3L4 13.2A1.2 1.2 0 0 1 5.2 12Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M11.2 5.5L12.8 5.5A1.2 1.2 0 0 1 14 6.7L14 19.3A1.2 1.2 0 0 1 12.8 20.5L11.2 20.5A1.2 1.2 0 0 1 10 19.3L10 6.7A1.2 1.2 0 0 1 11.2 5.5Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M17.2 9L18.8 9A1.2 1.2 0 0 1 20 10.2L20 19.3A1.2 1.2 0 0 1 18.8 20.5L17.2 20.5A1.2 1.2 0 0 1 16 19.3L16 10.2A1.2 1.2 0 0 1 17.2 9Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"chart-column-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask><mask id=\"chart-column-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M5.2 12L6.8 12A1.2 1.2 0 0 1 8 13.2L8 19.3A1.2 1.2 0 0 1 6.8 20.5L5.2 20.5A1.2 1.2 0 0 1 4 19.3L4 13.2A1.2 1.2 0 0 1 5.2 12Z\" fill=\"#000\"/><path d=\"M11.2 5.5L12.8 5.5A1.2 1.2 0 0 1 14 6.7L14 19.3A1.2 1.2 0 0 1 12.8 20.5L11.2 20.5A1.2 1.2 0 0 1 10 19.3L10 6.7A1.2 1.2 0 0 1 11.2 5.5Z\" fill=\"#000\"/><path d=\"M17.2 9L18.8 9A1.2 1.2 0 0 1 20 10.2L20 19.3A1.2 1.2 0 0 1 18.8 20.5L17.2 20.5A1.2 1.2 0 0 1 16 19.3L16 10.2A1.2 1.2 0 0 1 17.2 9Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#chart-column-glass-gp)\"><g mask=\"url(#chart-column-glass-gs)\"><path d=\"M5.2 12L6.8 12A1.2 1.2 0 0 1 8 13.2L8 19.3A1.2 1.2 0 0 1 6.8 20.5L5.2 20.5A1.2 1.2 0 0 1 4 19.3L4 13.2A1.2 1.2 0 0 1 5.2 12Z\" fill=\"url(#chart-column-glass-g)\" stroke=\"none\"/><path d=\"M11.2 5.5L12.8 5.5A1.2 1.2 0 0 1 14 6.7L14 19.3A1.2 1.2 0 0 1 12.8 20.5L11.2 20.5A1.2 1.2 0 0 1 10 19.3L10 6.7A1.2 1.2 0 0 1 11.2 5.5Z\" fill=\"url(#chart-column-glass-g)\" stroke=\"none\"/><path d=\"M17.2 9L18.8 9A1.2 1.2 0 0 1 20 10.2L20 19.3A1.2 1.2 0 0 1 18.8 20.5L17.2 20.5A1.2 1.2 0 0 1 16 19.3L16 10.2A1.2 1.2 0 0 1 17.2 9Z\" fill=\"url(#chart-column-glass-g)\" stroke=\"none\"/></g></g><path d=\"M2.5 21L21.5 21\" fill=\"none\" stroke=\"currentColor\" stroke-opacity=\"0.8\" stroke-width=\"1.44\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#chart-column-glass-ge)\" mask=\"url(#chart-column-glass-gm)\"/></svg>\n","refresh-cw":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"refresh-cw-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"refresh-cw-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.55\"/></linearGradient><mask id=\"refresh-cw-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M19.5 12C19.488 15.314 17.303 18.228 14.125 19.167C10.946 20.106 7.528 18.847 5.718 16.071C3.908 13.295 4.134 9.66 6.274 7.13C8.415 4.6 11.962 3.774 15 5.1\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M15.5 1.5L15.5 4.3A1.2 1.2 0 0 0 16.7 5.5L19.5 5.5\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"refresh-cw-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask><mask id=\"refresh-cw-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask></defs><g mask=\"url(#refresh-cw-glass-gp)\"></g><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#refresh-cw-glass-ge)\" mask=\"url(#refresh-cw-glass-gm)\"/></svg>\n","sticky-note":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"sticky-note-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"sticky-note-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"sticky-note-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"4\" y1=\"4\" x2=\"20\" y2=\"20\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"sticky-note-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#sticky-note-glass-gr)\"/></mask><mask id=\"sticky-note-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M8 4L16 4A4 4 0 0 1 20 8L20 12.343A4 4 0 0 1 18.828 15.172L15.172 18.828A4 4 0 0 1 12.343 20L8 20A4 4 0 0 1 4 16L4 8A4 4 0 0 1 8 4Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"sticky-note-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M14 20L14 15.8A1.8 1.8 0 0 1 15.8 14L20 14\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M8 9L16 9\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M8 13L10.5 13\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"sticky-note-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M8 4L16 4A4 4 0 0 1 20 8L20 12.343A4 4 0 0 1 18.828 15.172L15.172 18.828A4 4 0 0 1 12.343 20L8 20A4 4 0 0 1 4 16L4 8A4 4 0 0 1 8 4Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#sticky-note-glass-gp)\"><g mask=\"url(#sticky-note-glass-gs)\"><path d=\"M8 4L16 4A4 4 0 0 1 20 8L20 12.343A4 4 0 0 1 18.828 15.172L15.172 18.828A4 4 0 0 1 12.343 20L8 20A4 4 0 0 1 4 16L4 8A4 4 0 0 1 8 4Z\" fill=\"url(#sticky-note-glass-g)\" stroke=\"none\"/></g></g><path d=\"M14 20L14 15.8A1.8 1.8 0 0 1 15.8 14L20 14\" fill=\"none\" stroke=\"url(#sticky-note-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#sticky-note-glass-go)\"/><path d=\"M8 9L16 9\" fill=\"none\" stroke=\"url(#sticky-note-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#sticky-note-glass-go)\"/><path d=\"M8 13L10.5 13\" fill=\"none\" stroke=\"url(#sticky-note-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#sticky-note-glass-go)\"/><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#sticky-note-glass-ge)\" mask=\"url(#sticky-note-glass-gm)\"/></svg>\n","inbox":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"inbox-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"inbox-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"inbox-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"6.5\" y1=\"3.5\" x2=\"17.5\" y2=\"12\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"inbox-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#inbox-glass-gr)\"/></mask><mask id=\"inbox-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M9.05 3.5L14.95 3.5A2.55 2.55 0 0 1 17.5 6.05L17.5 9.45A2.55 2.55 0 0 1 14.95 12L9.05 12A2.55 2.55 0 0 1 6.5 9.45L6.5 6.05A2.55 2.55 0 0 1 9.05 3.5Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"inbox-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M6.5 3.5L11.145 7.301A1.35 1.35 0 0 0 12.855 7.301L17.5 3.5\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"inbox-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M9.05 3.5L14.95 3.5A2.55 2.55 0 0 1 17.5 6.05L17.5 9.45A2.55 2.55 0 0 1 14.95 12L9.05 12A2.55 2.55 0 0 1 6.5 9.45L6.5 6.05A2.55 2.55 0 0 1 9.05 3.5Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#inbox-glass-gp)\"><g mask=\"url(#inbox-glass-gs)\"><path d=\"M9.05 3.5L14.95 3.5A2.55 2.55 0 0 1 17.5 6.05L17.5 9.45A2.55 2.55 0 0 1 14.95 12L9.05 12A2.55 2.55 0 0 1 6.5 9.45L6.5 6.05A2.55 2.55 0 0 1 9.05 3.5Z\" fill=\"url(#inbox-glass-g)\" stroke=\"none\"/></g></g><path d=\"M6.5 3.5L11.145 7.301A1.35 1.35 0 0 0 12.855 7.301L17.5 3.5\" fill=\"none\" stroke=\"url(#inbox-glass-ge)\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" mask=\"url(#inbox-glass-go)\"/><path d=\"M4 14L4 18.2A1.8 1.8 0 0 0 5.8 20L18.2 20A1.8 1.8 0 0 0 20 18.2L20 14\" fill=\"none\" stroke=\"currentColor\" stroke-opacity=\"0.8\" stroke-width=\"1.44\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#inbox-glass-ge)\" mask=\"url(#inbox-glass-gm)\"/></svg>\n","chevron-left":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"chevron-left-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"chevron-left-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.55\"/></linearGradient><mask id=\"chevron-left-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M15 6L10.273 10.727A1.8 1.8 0 0 0 10.273 13.273L15 18\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"chevron-left-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask><mask id=\"chevron-left-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask></defs><g mask=\"url(#chevron-left-glass-gp)\"></g><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#chevron-left-glass-ge)\" mask=\"url(#chevron-left-glass-gm)\"/></svg>\n","chevron-right":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"chevron-right-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"chevron-right-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.55\"/></linearGradient><mask id=\"chevron-right-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M9 6L13.727 10.727A1.8 1.8 0 0 1 13.727 13.273L9 18\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"chevron-right-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask><mask id=\"chevron-right-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask></defs><g mask=\"url(#chevron-right-glass-gp)\"></g><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#chevron-right-glass-ge)\" mask=\"url(#chevron-right-glass-gm)\"/></svg>\n","chevron-down":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"chevron-down-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"chevron-down-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.55\"/></linearGradient><mask id=\"chevron-down-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M6 9L10.727 13.727A1.8 1.8 0 0 0 13.273 13.727L18 9\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"chevron-down-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask><mask id=\"chevron-down-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask></defs><g mask=\"url(#chevron-down-glass-gp)\"></g><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#chevron-down-glass-ge)\" mask=\"url(#chevron-down-glass-gm)\"/></svg>\n","wallet-balance":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"wallet-balance-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"wallet-balance-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"wallet-balance-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"3\" y1=\"7\" x2=\"21\" y2=\"20\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"wallet-balance-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#wallet-balance-glass-gr)\"/></mask><mask id=\"wallet-balance-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M6.9 7L17.1 7A3.9 3.9 0 0 1 21 10.9L21 16.1A3.9 3.9 0 0 1 17.1 20L6.9 20A3.9 3.9 0 0 1 3 16.1L3 10.9A3.9 3.9 0 0 1 6.9 7Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"wallet-balance-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M15.35 11.5L19.65 11.5A1.35 1.35 0 0 1 21 12.85L21 14.65A1.35 1.35 0 0 1 19.65 16L15.35 16A1.35 1.35 0 0 1 14 14.65L14 12.85A1.35 1.35 0 0 1 15.35 11.5Z\" fill=\"none\" stroke=\"#000\" stroke-opacity=\"0.92\" stroke-width=\"1.26\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"wallet-balance-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M6.9 7L17.1 7A3.9 3.9 0 0 1 21 10.9L21 16.1A3.9 3.9 0 0 1 17.1 20L6.9 20A3.9 3.9 0 0 1 3 16.1L3 10.9A3.9 3.9 0 0 1 6.9 7Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#wallet-balance-glass-gp)\"><g mask=\"url(#wallet-balance-glass-gs)\"><path d=\"M6.9 7L17.1 7A3.9 3.9 0 0 1 21 10.9L21 16.1A3.9 3.9 0 0 1 17.1 20L6.9 20A3.9 3.9 0 0 1 3 16.1L3 10.9A3.9 3.9 0 0 1 6.9 7Z\" fill=\"url(#wallet-balance-glass-g)\" stroke=\"none\"/></g></g><path d=\"M6 7L14.239 3.796A1.05 1.05 0 0 1 15.474 4.164L17.5 7\" fill=\"none\" stroke=\"currentColor\" stroke-opacity=\"0.8\" stroke-width=\"1.44\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#wallet-balance-glass-ge)\" mask=\"url(#wallet-balance-glass-gm)\"/></svg>\n","sparkles":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"sparkles-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"sparkles-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"sparkles-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"4.45\" y1=\"3.16\" x2=\"20.84\" y2=\"18.55\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"sparkles-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#sparkles-glass-gr)\"/></mask><mask id=\"sparkles-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M10.9 8.1L11.187 9.087A4 4 0 0 0 13.913 11.813L14.9 12.1A0.937 0.937 0 0 1 14.9 13.9L13.913 14.187A4 4 0 0 0 11.187 16.913L10.9 17.9A0.937 0.937 0 0 1 9.1 17.9L8.813 16.913A4 4 0 0 0 6.087 14.187L5.1 13.9A0.937 0.937 0 0 1 5.1 12.1L6.087 11.813A4 4 0 0 0 8.813 9.087L9.1 8.1A0.937 0.937 0 0 1 10.9 8.1Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M19.35 3.4L19.461 3.685A1.5 1.5 0 0 0 20.315 4.539L20.6 4.65A0.376 0.376 0 0 1 20.6 5.35L20.315 5.461A1.5 1.5 0 0 0 19.461 6.315L19.35 6.6A0.376 0.376 0 0 1 18.65 6.6L18.539 6.315A1.5 1.5 0 0 0 17.685 5.461L17.4 5.35A0.376 0.376 0 0 1 17.4 4.65L17.685 4.539A1.5 1.5 0 0 0 18.539 3.685L18.65 3.4A0.376 0.376 0 0 1 19.35 3.4Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"sparkles-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask><mask id=\"sparkles-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M10.9 8.1L11.187 9.087A4 4 0 0 0 13.913 11.813L14.9 12.1A0.937 0.937 0 0 1 14.9 13.9L13.913 14.187A4 4 0 0 0 11.187 16.913L10.9 17.9A0.937 0.937 0 0 1 9.1 17.9L8.813 16.913A4 4 0 0 0 6.087 14.187L5.1 13.9A0.937 0.937 0 0 1 5.1 12.1L6.087 11.813A4 4 0 0 0 8.813 9.087L9.1 8.1A0.937 0.937 0 0 1 10.9 8.1Z\" fill=\"#000\"/><path d=\"M19.35 3.4L19.461 3.685A1.5 1.5 0 0 0 20.315 4.539L20.6 4.65A0.376 0.376 0 0 1 20.6 5.35L20.315 5.461A1.5 1.5 0 0 0 19.461 6.315L19.35 6.6A0.376 0.376 0 0 1 18.65 6.6L18.539 6.315A1.5 1.5 0 0 0 17.685 5.461L17.4 5.35A0.376 0.376 0 0 1 17.4 4.65L17.685 4.539A1.5 1.5 0 0 0 18.539 3.685L18.65 3.4A0.376 0.376 0 0 1 19.35 3.4Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#sparkles-glass-gp)\"><g mask=\"url(#sparkles-glass-gs)\"><path d=\"M10.9 8.1L11.187 9.087A4 4 0 0 0 13.913 11.813L14.9 12.1A0.937 0.937 0 0 1 14.9 13.9L13.913 14.187A4 4 0 0 0 11.187 16.913L10.9 17.9A0.937 0.937 0 0 1 9.1 17.9L8.813 16.913A4 4 0 0 0 6.087 14.187L5.1 13.9A0.937 0.937 0 0 1 5.1 12.1L6.087 11.813A4 4 0 0 0 8.813 9.087L9.1 8.1A0.937 0.937 0 0 1 10.9 8.1Z\" fill=\"url(#sparkles-glass-g)\" stroke=\"none\"/><path d=\"M19.35 3.4L19.461 3.685A1.5 1.5 0 0 0 20.315 4.539L20.6 4.65A0.376 0.376 0 0 1 20.6 5.35L20.315 5.461A1.5 1.5 0 0 0 19.461 6.315L19.35 6.6A0.376 0.376 0 0 1 18.65 6.6L18.539 6.315A1.5 1.5 0 0 0 17.685 5.461L17.4 5.35A0.376 0.376 0 0 1 17.4 4.65L17.685 4.539A1.5 1.5 0 0 0 18.539 3.685L18.65 3.4A0.376 0.376 0 0 1 19.35 3.4Z\" fill=\"url(#sparkles-glass-g)\" stroke=\"none\"/></g></g><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#sparkles-glass-ge)\" mask=\"url(#sparkles-glass-gm)\"/></svg>\n"};
Object.assign(GI,{"funnel-chart":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"funnel-chart-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"funnel-chart-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.12\"/></linearGradient><linearGradient id=\"funnel-chart-glass-gr\" gradientUnits=\"userSpaceOnUse\" x1=\"3.55\" y1=\"3\" x2=\"20.43\" y2=\"21\"><stop offset=\"0.25\" stop-color=\"#fff\"/><stop offset=\"1\" stop-color=\"#9d9d9d\"/></linearGradient><mask id=\"funnel-chart-glass-gs\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#funnel-chart-glass-gr)\"/></mask><mask id=\"funnel-chart-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M4.679 3L19.321 3A1.137 1.137 0 0 1 20.376 4.559L19.377 7.057A1.5 1.5 0 0 1 17.984 8L6.016 8A1.5 1.5 0 0 1 4.623 7.057L3.624 4.559A1.137 1.137 0 0 1 4.679 3Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M7.179 10L16.821 10A1.137 1.137 0 0 1 17.876 11.559L16.877 14.057A1.5 1.5 0 0 1 15.484 15L8.516 15A1.5 1.5 0 0 1 7.123 14.057L6.124 11.559A1.137 1.137 0 0 1 7.179 10Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M9.336 17L14.664 17A0.926 0.926 0 0 1 15.531 18.251L14.792 20.221A1.2 1.2 0 0 1 13.668 21L10.332 21A1.2 1.2 0 0 1 9.208 20.221L8.469 18.251A0.926 0.926 0 0 1 9.336 17Z\" fill=\"none\" stroke=\"#fff\" stroke-width=\"0.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"funnel-chart-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask><mask id=\"funnel-chart-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/><path d=\"M4.679 3L19.321 3A1.137 1.137 0 0 1 20.376 4.559L19.377 7.057A1.5 1.5 0 0 1 17.984 8L6.016 8A1.5 1.5 0 0 1 4.623 7.057L3.624 4.559A1.137 1.137 0 0 1 4.679 3Z\" fill=\"#000\"/><path d=\"M7.179 10L16.821 10A1.137 1.137 0 0 1 17.876 11.559L16.877 14.057A1.5 1.5 0 0 1 15.484 15L8.516 15A1.5 1.5 0 0 1 7.123 14.057L6.124 11.559A1.137 1.137 0 0 1 7.179 10Z\" fill=\"#000\"/><path d=\"M9.336 17L14.664 17A0.926 0.926 0 0 1 15.531 18.251L14.792 20.221A1.2 1.2 0 0 1 13.668 21L10.332 21A1.2 1.2 0 0 1 9.208 20.221L8.469 18.251A0.926 0.926 0 0 1 9.336 17Z\" fill=\"#000\"/></mask></defs><g mask=\"url(#funnel-chart-glass-gp)\"><g mask=\"url(#funnel-chart-glass-gs)\"><path d=\"M4.679 3L19.321 3A1.137 1.137 0 0 1 20.376 4.559L19.377 7.057A1.5 1.5 0 0 1 17.984 8L6.016 8A1.5 1.5 0 0 1 4.623 7.057L3.624 4.559A1.137 1.137 0 0 1 4.679 3Z\" fill=\"url(#funnel-chart-glass-g)\" stroke=\"none\"/><path d=\"M7.179 10L16.821 10A1.137 1.137 0 0 1 17.876 11.559L16.877 14.057A1.5 1.5 0 0 1 15.484 15L8.516 15A1.5 1.5 0 0 1 7.123 14.057L6.124 11.559A1.137 1.137 0 0 1 7.179 10Z\" fill=\"url(#funnel-chart-glass-g)\" stroke=\"none\"/><path d=\"M9.336 17L14.664 17A0.926 0.926 0 0 1 15.531 18.251L14.792 20.221A1.2 1.2 0 0 1 13.668 21L10.332 21A1.2 1.2 0 0 1 9.208 20.221L8.469 18.251A0.926 0.926 0 0 1 9.336 17Z\" fill=\"url(#funnel-chart-glass-g)\" stroke=\"none\"/></g></g><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#funnel-chart-glass-ge)\" mask=\"url(#funnel-chart-glass-gm)\"/></svg>\n","x":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"x-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"x-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.55\"/></linearGradient><mask id=\"x-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M6 6L18 18\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M18 6L6 18\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"x-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask><mask id=\"x-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask></defs><g mask=\"url(#x-glass-gp)\"></g><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#x-glass-ge)\" mask=\"url(#x-glass-gm)\"/></svg>\n","chart-line":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"chart-line-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"chart-line-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.55\"/></linearGradient><mask id=\"chart-line-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M3 3L3 17A4 4 0 0 0 7 21L21 21\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M6.5 16L9.06 12.8A2.228 2.228 0 0 1 12.25 12.5A2.228 2.228 0 0 0 15.44 12.2L20 6.5\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"chart-line-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask><mask id=\"chart-line-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask></defs><g mask=\"url(#chart-line-glass-gp)\"></g><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#chart-line-glass-ge)\" mask=\"url(#chart-line-glass-gm)\"/></svg>\n","arrow-up-down":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"arrow-up-down-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"arrow-up-down-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.55\"/></linearGradient><mask id=\"arrow-up-down-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M8 20L8 4\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M4 8L7.151 4.849A1.2 1.2 0 0 1 8.849 4.849L12 8\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M16 4L16 20\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M12 16L15.151 19.151A1.2 1.2 0 0 0 16.849 19.151L20 16\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"arrow-up-down-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask><mask id=\"arrow-up-down-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask></defs><g mask=\"url(#arrow-up-down-glass-gp)\"></g><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#arrow-up-down-glass-ge)\" mask=\"url(#arrow-up-down-glass-gm)\"/></svg>\n","list-checks":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" overflow=\"visible\"><defs><linearGradient id=\"list-checks-glass-g\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"0.78\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.36\"/></linearGradient><linearGradient id=\"list-checks-glass-ge\" gradientUnits=\"userSpaceOnUse\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"24\"><stop offset=\"0\" stop-color=\"currentColor\" stop-opacity=\"1\"/><stop offset=\"1\" stop-color=\"currentColor\" stop-opacity=\"0.55\"/></linearGradient><mask id=\"list-checks-glass-gm\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><path d=\"M11 6L21 6\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M11 12L21 12\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M11 18L21 18\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M3 6L3.905 6.905A0.919 0.919 0 0 0 5.247 6.86L7.4 4.4\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M3 12L3.905 12.905A0.919 0.919 0 0 0 5.247 12.86L7.4 10.4\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M3 18L3.905 18.905A0.919 0.919 0 0 0 5.247 18.86L7.4 16.4\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></mask><mask id=\"list-checks-glass-gp\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask><mask id=\"list-checks-glass-go\" maskUnits=\"userSpaceOnUse\" x=\"-2\" y=\"-2\" width=\"28\" height=\"28\"><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"#fff\"/></mask></defs><g mask=\"url(#list-checks-glass-gp)\"></g><rect x=\"-2\" y=\"-2\" width=\"28\" height=\"28\" fill=\"url(#list-checks-glass-ge)\" mask=\"url(#list-checks-glass-gm)\"/></svg>\n"});
Object.assign(AT_UA,{"trendingUp":{"nm":"trending-up","v":"5.5.2","fr":30,"ip":0,"op":40,"w":32,"h":32,"ddd":0,"assets":[],"layers":[{"ddd":0,"ind":1,"ty":4,"sr":1,"ks":{"o":{"a":0,"k":100},"r":{"a":0,"k":0},"p":{"a":0,"k":[16,16,0]},"a":{"a":0,"k":[12,12,0]},"s":{"a":0,"k":[100,100,100]}},"ao":0,"shapes":[{"ty":"gr","it":[{"ty":"sh","ks":{"a":0,"k":{"c":false,"v":[[1,18],[8.5,10.5],[13.5,15.5],[23,6]],"i":[[0,0],[0,0],[0,0],[0,0]],"o":[[0,0],[0,0],[0,0],[0,0]]}}},{"ty":"tm","s":{"a":1,"k":[{"t":2,"s":[0],"o":{"x":[0.42],"y":[0]},"i":{"x":[1],"y":[1]}},{"t":9,"s":[100],"h":1},{"t":10,"s":[0],"o":{"x":[0],"y":[0]},"i":{"x":[0.58],"y":[1]}},{"t":24,"s":[0]}]},"e":{"a":1,"k":[{"t":2,"s":[100],"o":{"x":[0.42],"y":[0]},"i":{"x":[1],"y":[1]}},{"t":9,"s":[100],"h":1},{"t":10,"s":[0],"o":{"x":[0],"y":[0]},"i":{"x":[0.58],"y":[1]}},{"t":24,"s":[100]}]},"o":{"a":0,"k":0},"m":1},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2},{"ty":"tr","p":{"a":0,"k":[0,0]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":0},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}]}],"ip":0,"op":40,"st":0,"bm":0},{"ddd":0,"ind":2,"ty":4,"sr":1,"ks":{"o":{"a":1,"k":[{"t":0,"s":[100],"h":1},{"t":8,"s":[0],"h":1},{"t":21,"s":[100]}]},"r":{"a":0,"k":0},"p":{"a":0,"k":[27,10,0]},"a":{"a":0,"k":[23,6,0]},"s":{"a":1,"k":[{"t":0,"s":[100,100,100],"h":1},{"t":21,"s":[50,50,100],"o":{"x":[0.34,0.34,0.34],"y":[1.56,1.56,1.56]},"i":{"x":[0.64,0.64,0.64],"y":[1,1,1]}},{"t":29,"s":[100,100,100]}]}},"ao":0,"shapes":[{"ty":"gr","it":[{"ty":"sh","ks":{"a":0,"k":{"c":false,"v":[[17,6],[23,6],[23,12]],"i":[[0,0],[0,0],[0,0]],"o":[[0,0],[0,0],[0,0]]}}},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2},{"ty":"tr","p":{"a":0,"k":[0,0]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":0},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}]}],"ip":0,"op":40,"st":0,"bm":0}]},"trendingDown":{"nm":"trending-down","v":"5.5.2","fr":30,"ip":0,"op":40,"w":32,"h":32,"ddd":0,"assets":[],"layers":[{"ddd":0,"ind":1,"ty":4,"sr":1,"ks":{"o":{"a":0,"k":100},"r":{"a":0,"k":0},"p":{"a":0,"k":[16,16,0]},"a":{"a":0,"k":[12,12,0]},"s":{"a":0,"k":[100,100,100]}},"ao":0,"shapes":[{"ty":"gr","it":[{"ty":"sh","ks":{"a":0,"k":{"c":false,"v":[[1,6],[8.5,13.5],[13.5,8.5],[23,18]],"i":[[0,0],[0,0],[0,0],[0,0]],"o":[[0,0],[0,0],[0,0],[0,0]]}}},{"ty":"tm","s":{"a":1,"k":[{"t":2,"s":[0],"o":{"x":[0.42],"y":[0]},"i":{"x":[1],"y":[1]}},{"t":9,"s":[100],"h":1},{"t":10,"s":[0],"o":{"x":[0],"y":[0]},"i":{"x":[0.58],"y":[1]}},{"t":24,"s":[0]}]},"e":{"a":1,"k":[{"t":2,"s":[100],"o":{"x":[0.42],"y":[0]},"i":{"x":[1],"y":[1]}},{"t":9,"s":[100],"h":1},{"t":10,"s":[0],"o":{"x":[0],"y":[0]},"i":{"x":[0.58],"y":[1]}},{"t":24,"s":[100]}]},"o":{"a":0,"k":0},"m":1},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2},{"ty":"tr","p":{"a":0,"k":[0,0]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":0},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}]}],"ip":0,"op":40,"st":0,"bm":0},{"ddd":0,"ind":2,"ty":4,"sr":1,"ks":{"o":{"a":1,"k":[{"t":0,"s":[100],"h":1},{"t":8,"s":[0],"h":1},{"t":21,"s":[100]}]},"r":{"a":0,"k":0},"p":{"a":0,"k":[27,22,0]},"a":{"a":0,"k":[23,18,0]},"s":{"a":1,"k":[{"t":0,"s":[100,100,100],"h":1},{"t":21,"s":[50,50,100],"o":{"x":[0.34,0.34,0.34],"y":[1.56,1.56,1.56]},"i":{"x":[0.64,0.64,0.64],"y":[1,1,1]}},{"t":29,"s":[100,100,100]}]}},"ao":0,"shapes":[{"ty":"gr","it":[{"ty":"sh","ks":{"a":0,"k":{"c":false,"v":[[17,18],[23,18],[23,12]],"i":[[0,0],[0,0],[0,0]],"o":[[0,0],[0,0],[0,0]]}}},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2},{"ty":"tr","p":{"a":0,"k":[0,0]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":0},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}]}],"ip":0,"op":40,"st":0,"bm":0}]},"calendar":{"nm":"calendar","v":"5.6.5","fr":30,"ip":0,"op":8,"w":32,"h":32,"ddd":0,"assets":[],"layers":[{"ddd":0,"ind":1,"ty":4,"sr":1,"ks":{"o":{"a":0,"k":100},"r":{"a":0,"k":0},"p":{"a":0,"k":[16,16,0]},"a":{"a":0,"k":[12,12,0]},"s":{"a":0,"k":[100,100,100]}},"ao":0,"shapes":[{"ty":"gr","it":[{"ind":0,"ty":"sh","ks":{"a":0,"k":{"i":[[0,0],[0,0]],"o":[[0,0],[0,0]],"v":[[3,10],[21,10]],"c":false}}},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2,"bm":0},{"ty":"tr","p":{"a":1,"k":[{"i":{"x":0.3,"y":1},"o":{"x":0.3,"y":0},"t":0,"s":[0,0],"to":[0,-0.292],"ti":[0,0.292]},{"t":8,"s":[0,-1.75]}]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":0},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0},{"ty":"gr","it":[{"ind":0,"ty":"sh","ks":{"a":0,"k":{"i":[[0,0],[0,0]],"o":[[0,0],[0,0]],"v":[[8,2],[8,6]],"c":false}}},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2,"bm":0},{"ty":"tr","p":{"a":0,"k":[0,0]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":0},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0},{"ty":"gr","it":[{"ind":0,"ty":"sh","ks":{"a":0,"k":{"i":[[0,0],[0,0]],"o":[[0,0],[0,0]],"v":[[16,2],[16,6]],"c":false}}},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2,"bm":0},{"ty":"tr","p":{"a":0,"k":[0,0]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":0},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0},{"ty":"gr","it":[{"ind":0,"ty":"sh","ks":{"a":1,"k":[{"i":{"x":0.3,"y":1},"o":{"x":0.3,"y":0},"t":0,"s":[{"i":[[-1.104,0],[0,0],[0,-1.104],[0,0],[1.104,0],[0,0],[0,1.104],[0,0]],"o":[[0,0],[1.104,0],[0,0],[0,1.104],[0,0],[-1.104,0],[0,0],[0,-1.104]],"v":[[-7,-9],[7,-9],[9,-7],[9,7],[7,9],[-7,9],[-9,7],[-9,-7]],"c":true}]},{"t":8,"s":[{"i":[[-1.104,0],[0,0],[0,-1.104],[0,0],[1.104,0],[0,0],[0,1.104],[0,0]],"o":[[0,0],[1.104,0],[0,0],[0,1.104],[0,0],[-1.104,0],[0,0],[0,-1.104]],"v":[[-7,-9],[7,-9],[9,-7],[10.719,3.25],[8.719,5.25],[-8.719,5.25],[-10.719,3.25],[-9,-7]],"c":true}]}]}},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2,"bm":0},{"ty":"tr","p":{"a":0,"k":[12,13]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":0},"o":{"a":0,"k":100},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0},{"ty":"gr","it":[{"ind":0,"ty":"sh","ks":{"a":0,"k":{"i":[[0,0],[0,0],[1.104,0],[0,0],[0,1.104],[0,0]],"o":[[0,0],[0,1.104],[0,0],[-1.104,0],[0,0],[0,0]],"v":[[9,5.25],[9,7],[7,9],[-7,9],[-9,7],[-9,5.25]],"c":false}}},{"ty":"tm","s":{"a":1,"k":[{"i":{"x":[0.3],"y":[1]},"o":{"x":[0.3],"y":[0]},"t":0,"s":[15]},{"t":8,"s":[0]}]},"e":{"a":1,"k":[{"i":{"x":[0.3],"y":[1]},"o":{"x":[0.3],"y":[0]},"t":0,"s":[85]},{"t":8,"s":[100]}]},"o":{"a":0,"k":0},"m":1},{"ty":"st","c":{"a":0,"k":[0,0,0,1]},"o":{"a":0,"k":100},"w":{"a":0,"k":2},"lc":2,"lj":2,"bm":0},{"ty":"tr","p":{"a":0,"k":[12,13]},"a":{"a":0,"k":[0,0]},"s":{"a":0,"k":[100,100]},"r":{"a":0,"k":0},"o":{"a":1,"k":[{"i":{"x":[0.833],"y":[0.833]},"o":{"x":[0.167],"y":[0.167]},"t":0,"s":[0]},{"t":1,"s":[100]}]},"sk":{"a":0,"k":0},"sa":{"a":0,"k":0}}],"bm":0}],"ip":0,"op":8,"st":0,"bm":0}],"markers":[]}});
var GI_N=0;
function gIcon(name,color,size,extra){
  var s=GI[name]; if(!s) return "";
  var k=++GI_N; s=s.split(name+"-glass-").join(name+"-g"+k+"-");
  return '<span class="gi" style="color:'+(color||"currentColor")+';width:'+(size||16)+'px;height:'+(size||16)+'px'+(extra?";"+extra:"")+'">'+s+'</span>';
}
function giHydrate(root){
  (root||document).querySelectorAll("[data-gi]").forEach(function(el){
    if(el.dataset.giDone) return; el.dataset.giDone=1;
    el.outerHTML=gIcon(el.dataset.gi,el.dataset.c,+el.dataset.s||16);
  });
}


function atInitParticles(){
  return; // static bg na (walang gumagalaw)
  var box=document.getElementById('at-particles');
  if(!box||box.childNodes.length) return;
  var anims=['obP1','obP2','obP3','obP4'], out='';
  for(var i=0;i<14;i++){
    var top=Math.floor(Math.random()*92)+4, left=Math.floor(Math.random()*94)+3;
    var sz=Math.floor(Math.random()*4)+3, dur=Math.floor(Math.random()*8)+9;
    out+='<span style="width:'+sz+'px;height:'+sz+'px;top:'+top+'%;left:'+left+'%;animation:'+anims[i%4]+' '+dur+'s ease-in-out infinite"></span>';
  }
  box.innerHTML=out;
}
function atInitIcons(){
  if(atAnims.ready) return;
  atAnims.nw=atLottie(document.getElementById('at-lt-new'),'plusToX',AT_INK);
  atAnims.sr=atLottie(document.getElementById('at-lt-search'),'searchToX',AT_MUTED);
  atAnims.ready=!!window.lottie;
}

// ---- load ----
async function loadAdvertiserTasks(){
  var isAdmin=currentUserRole==='admin';
  atInitParticles(); atInitIcons();
  // Active tasks: lahat. Done / Not done: yung sakop lang ng period (default: ngayong araw)
  var since=atPeriodStart();
  var qActive=sb.from('advertiser_tasks').select('*').or('status.eq.In Progress,status.is.null').order('created_at',{ascending:false});
  var qClosed=sb.from('advertiser_tasks').select('*').in('status',['Done','Not Done']).order('done_at',{ascending:false}).limit(1000);
  if(since) qClosed=qClosed.gte('done_at',since.toISOString());
  var res=await Promise.all([qActive,qClosed]);
  var err=res[0].error||res[1].error;
  if(err){ showNotif('Error loading tasks: '+err.message,'error'); }
  advTasksCache=(res[0].data||[]).concat(res[1].data||[]);
  if(!isAdmin && currentUser?.id){
    advTasksCache=advTasksCache.filter(function(t){ return atTaskAssignedTo(t,currentUser.id); });
  }
  document.querySelectorAll('#page-advertiser-tasks .admin-only').forEach(function(el){ el.style.display=isAdmin?'':'none'; });

  if(isAdmin && !atTeamCache.length){
    var{data:profs}=await sb.from('profiles').select('id,name,email,role').order('name');
    atTeamCache=(profs||[]).filter(function(p){ return p.role!=='client'; }).map(function(p){ return {id:p.id,name:p.name||p.email}; });
    atBuildInitials();
  }
  atRenderWho(); atRenderFormPick(); atRenderPlat(); atRenderPendingTags();
  renderAdvertiserTasks();
}

// ---- filters ----
function atFilteredTasks(ignoreStatus){
  var q=(document.getElementById('at-search')?.value||'').toLowerCase().trim();
  return advTasksCache.filter(function(t){
    if(atWho && !atTaskAssignedTo(t,atWho)) return false;
    if(!ignoreStatus && atStatFilter && (t.status||'In Progress')!==atStatFilter) return false;
    if(q){
      var hay=((t.title||'')+' '+(t.details||'')+' '+(Array.isArray(t.tags)?t.tags.join(' '):'')).toLowerCase();
      if(hay.indexOf(q)===-1) return false;
    }
    return true;
  });
}
function atSetStat(s){ atStatFilter=s; renderAdvertiserTasks(); }
function atPeriodStart(){
  if(atPeriod==='all') return null;
  var d=new Date(); d.setHours(0,0,0,0);
  if(atPeriod==='7d') d.setDate(d.getDate()-6);
  return d;
}
function atSetPeriod(p){ if(p===atPeriod) return; atPeriod=p; loadAdvertiserTasks(); }
function atPeriodLabel(){ return atPeriod==='today'?'today':atPeriod==='7d'?'· 7 days':'· all time'; }
function atSetWho(id){ atWho=id; atRenderWho(); renderAdvertiserTasks(); }
function atSetView(v){
  atView=v;
  document.getElementById('at-list-view').style.display=v==='list'?'':'none';
  document.getElementById('at-board-view').style.display=v==='board'?'':'none';
  document.getElementById('at-v-list').classList.toggle('on',v==='list');
  document.getElementById('at-v-board').classList.toggle('on',v==='board');
  renderAdvertiserTasks();
}
var atQHas=false;
function atOnSearch(){
  var has=!!document.getElementById('at-search').value;
  if(has!==atQHas){ atQHas=has; if(atAnims.sr){ atAnims.sr.setDirection(has?1:-1); atAnims.sr.play(); } }
  renderAdvertiserTasks();
}
function atClearSearch(){ if(!atQHas) return; var el=document.getElementById('at-search'); el.value=''; atOnSearch(); el.focus(); }

function atRenderWho(){
  var el=document.getElementById('at-who'); if(!el) return;
  el.innerHTML='<button class="atx-who-all'+(atWho===''?' on':'')+'" onclick="atSetWho(\'\')">All</button>'
    +atTeamCache.map(function(p){
      return '<button class="'+(atWho===p.id?'on':'')+'" onclick="atSetWho(\''+p.id+'\')" title="'+ctEsc(p.name)+'">'+atAvatar(p)+'</button>';
    }).join('');
}

// ---- render ----
function renderAdvertiserTasks(){
  var isAdmin=currentUserRole==='admin';
  var base=atFilteredTasks(true);
  var cnt={'In Progress':0,'Done':0,'Not Done':0};
  base.forEach(function(t){ var s=t.status||'In Progress'; if(cnt[s]!=null) cnt[s]++; });
  var pl=atPeriodLabel();
  var stats=[['In Progress','In progress',cnt['In Progress'],'var(--h-f5a524)'],['Done','Done '+pl,cnt['Done'],'var(--h-34d399)'],['Not Done','Not done '+pl,cnt['Not Done'],'var(--h-f87171)'],['','Total',base.length,'var(--yellow)']];
  var pEl=document.getElementById('at-period');
  if(pEl) pEl.innerHTML=[['today','Today'],['7d','7 days'],['all','All time']].map(function(o){
    return '<button class="'+(atPeriod===o[0]?'on':'')+'" onclick="atSetPeriod(\''+o[0]+'\')">'+o[1]+'</button>';
  }).join('');
  var sEl=document.getElementById('at-stats');
  if(sEl) sEl.innerHTML=stats.map(function(s){
    return '<button class="atx-stat'+(atStatFilter===s[0]?' on':'')+'" onclick="atSetStat(\''+s[0]+'\')"><div class="atx-stat-n">'+s[2]+'</div><div class="atx-stat-l"><span class="atx-dot" style="background:'+s[3]+'"></span>'+s[1]+'</div></button>';
  }).join('');

  var list=atFilteredTasks(false);
  var head=document.getElementById('at-list-head');
  if(head) head.innerHTML='<span>Task</span><span>'+(isAdmin?'Assigned':'')+'</span><span>'+(atStatFilter==='Done'||atStatFilter==='Not Done'?'Closed':'Added')+'</span><span>Status</span><span>Actions</span>';

  var rows=document.getElementById('at-rows');
  atRowAnims.forEach(function(a){ a.destroy(); }); atRowAnims=[];
  if(rows){
    if(!list.length){
      var emptyMsg=atStatFilter==='In Progress'?'Walang active na task. Pindutin ang New task para gumawa.':(atPeriod==='today'&&(atStatFilter==='Done'||atStatFilter==='Not Done'))?'Wala pang na-close ngayong araw. Piliin ang 7 days o All time para makita ang luma.':'Walang task na tugma sa filter na ito.';
      rows.innerHTML='<div class="atx-empty"><b>Wala pa dito</b>'+emptyMsg+'</div>';
    } else {
      rows.innerHTML=list.map(function(t,i){
        var st=t.status||'In Progress';
        var when=atFmtDate(atIsHistory(t)&&t.done_at?t.done_at:t.created_at);
        var det=t.details?String(t.details).replace(/\s*\n+\s*/g,' \u00b7 '):'';
        var tags=(Array.isArray(t.tags)?t.tags:[]).map(function(g){ return atTagChip(g); }).join('');
        var link=t.result_link?'<a class="atx-rlink" href="'+ctEsc(t.result_link)+'" target="_blank" rel="noopener" onclick="event.stopPropagation()">Result \u2197</a>':'';
        return '<article class="atx-row atx-st" style="--sc:'+atStatusColor(st)+';animation-delay:'+Math.min(i*40,400)+'ms">'
          +'<div style="min-width:0"><div class="atx-title" onclick="atOpenDrawer(\''+t.id+'\')">'+ctEsc(t.title||'\u2014')+atBrand(t.platform)+'</div>'
          +(det?'<div class="atx-det" onclick="atOpenDrawer(\''+t.id+'\')">'+ctEsc(det)+'</div>':'')
          +((tags||link)?'<div class="atx-meta">'+tags+link+'</div>':'')+'</div>'
          +'<div class="atx-avs">'+(isAdmin?atTaskAssignees(t).map(atAvatar).join(''):'')+'</div>'
          +'<div class="atx-time"><b>'+when.d+'</b>'+when.t+'</div>'
          +atStatusSelect(t)
          +'<div class="atx-acts"><button class="atx-ib" title="Edit" aria-label="Edit task" onclick="atOpenDrawer(\''+t.id+'\')"><span class="atx-lt" data-ic="edit"></span></button>'
          +'<button class="atx-ib atx-del" title="Delete" aria-label="Delete task" onclick="deleteAdvertiserTask(\''+t.id+'\')"><span class="atx-lt" data-ic="trash2" data-red="1"></span></button></div>'
          +'</article>';
      }).join('');
      rows.querySelectorAll('.atx-lt[data-ic]').forEach(function(el){
        var a=atLottie(el,el.getAttribute('data-ic'),el.getAttribute('data-red')?AT_RED:AT_MUTED);
        atRowAnims.push(a);
        el.closest('button').addEventListener('mouseenter',function(){ a.goToAndPlay(0,true); });
      });
    }
  }

  var board=document.getElementById('at-board-view');
  if(board){
    var bl=atFilteredTasks(true);
    board.innerHTML=AT_STATUSES.map(function(s){
      var items=bl.filter(function(t){ return (t.status||'In Progress')===s; });
      return '<div class="atx-col"><div class="atx-col-h"><span class="atx-dot" style="background:'+atStatusColor(s)+'"></span>'+s+'<span class="atx-col-c">'+items.length+'</span></div>'
        +(items.length?items.map(function(t,i){
          var det=t.details?String(t.details).replace(/\s*\n+\s*/g,' \u00b7 '):'';
          var when=atFmtDate(t.created_at);
          return '<div class="atx-card atx-st" style="animation-delay:'+Math.min(i*40,400)+'ms" onclick="atOpenDrawer(\''+t.id+'\')">'
            +'<div class="atx-title">'+ctEsc(t.title||'\u2014')+atBrand(t.platform)+'</div>'
            +(det?'<div class="atx-det atx-det2">'+ctEsc(det)+'</div>':'')
            +'<div class="atx-meta">'+(Array.isArray(t.tags)?t.tags:[]).map(function(g){ return atTagChip(g); }).join('')+'</div>'
            +'<div class="atx-card-f"><div class="atx-avs">'+(isAdmin?atTaskAssignees(t).map(atAvatar).join(''):'')+'</div><span class="atx-time">'+when.d+'</span></div></div>';
        }).join(''):'<div class="atx-empty atx-empty-sm">Wala pa</div>')
        +'</div>';
    }).join('');
  }
}

// ---- status dropdown (custom) ----
function atStatusSelect(t){
  var st=t.status||'In Progress';
  return '<div class="atx-sel" id="atsel-'+t.id+'"><button class="atx-sel-btn" onclick="atOpenSel(\''+t.id+'\',event)"><span class="atx-dot" style="background:'+atStatusColor(st)+'"></span>'+st
    +'<svg class="atx-chev" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg></button>'
    +'<div class="atx-sel-menu">'+AT_STATUSES.map(function(s){
      return '<div onclick="atPickStatus(\''+t.id+'\',\''+s+'\')"><span class="atx-dot" style="background:'+atStatusColor(s)+'"></span>'+s+'</div>';
    }).join('')+'</div></div>';
}
function atCloseSels(){
  document.querySelectorAll('.atx-sel.open').forEach(function(s){ s.classList.remove('open'); });
  document.querySelectorAll('.atx-row.atx-dd').forEach(function(r){ r.classList.remove('atx-dd'); });
}
function atOpenSel(id,e){
  e.stopPropagation();
  var s=document.getElementById('atsel-'+id), was=s.classList.contains('open');
  atCloseSels();
  if(!was){ s.classList.add('open'); var r=s.closest('.atx-row'); if(r) r.classList.add('atx-dd'); }
}
document.addEventListener('click',function(e){ if(!e.target.closest||!e.target.closest('.atx-sel')) atCloseSels(); });
function atPickStatus(id,s){ atCloseSels(); updateAdvertiserTaskStatus(id,s); }

// ---- new task form ----
function atToggleForm(force){
  var f=document.getElementById('at-form'); if(!f) return;
  var open=typeof force==='boolean'?force:!f.classList.contains('open');
  f.classList.toggle('open',open);
  var lbl=document.getElementById('at-new-lbl'); if(lbl) lbl.textContent=open?'Close':'New task';
  var btn=document.getElementById('at-new-btn'); if(btn) btn.setAttribute('aria-expanded',open);
  if(atAnims.nw){ atAnims.nw.setDirection(open?1:-1); atAnims.nw.play(); }
  if(open) setTimeout(function(){ var t=document.getElementById('at-title'); if(t) t.focus(); },320);
}
function atRenderFormPick(){
  var el=document.getElementById('at-pick'); if(!el) return;
  el.innerHTML=atTeamCache.length?atTeamCache.map(function(p){
    return '<button type="button" class="'+(atFormWho.indexOf(p.id)>=0?'on':'')+'" onclick="atToggleFormWho(\''+p.id+'\')">'+atAvatar(p)+ctEsc(p.name)
      +'<svg class="atx-chk" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M20 6 9 17l-5-5"/></svg></button>';
  }).join(''):'<span style="font-size:12px;color:var(--text3)">Walang team members pa.</span>';
}
function atToggleFormWho(id){ var i=atFormWho.indexOf(id); if(i>=0) atFormWho.splice(i,1); else atFormWho.push(id); atRenderFormPick(); }
function atRenderPlat(){
  var el=document.getElementById('at-plat'); if(!el) return;
  el.innerHTML=['meta','tiktok'].map(function(p){
    return '<button type="button" class="'+(atFormPlat===p?'on':'')+'" onclick="atFormPlat=\''+p+'\';atRenderPlat()">'+atBrand(p,14)+(p==='meta'?'Meta':'TikTok')+'</button>';
  }).join('');
}
function atChipKey(e){
  var inp=e.target;
  if(e.key==='Enter'||e.key===','){
    e.preventDefault(); atAddPendingTag(inp.value); inp.value='';
  } else if(e.key==='Backspace' && !inp.value && atPendingTags.length){
    atPendingTags.pop(); atRenderPendingTags();
  }
}
function atAddPendingTag(v){ v=String(v||'').trim(); if(v&&atPendingTags.indexOf(v)===-1) atPendingTags.push(v); atRenderPendingTags(); }
function atDelPendingTag(v){ atPendingTags=atPendingTags.filter(function(x){ return x!==v; }); atRenderPendingTags(); }
function atRenderPendingTags(){
  var wrap=document.getElementById('at-tagbox'), inp=document.getElementById('at-chipinput');
  if(wrap&&inp){
    wrap.querySelectorAll('.atx-tag').forEach(function(el){ el.remove(); });
    atPendingTags.forEach(function(p){ var s=document.createElement('span'); s.innerHTML=atTagChip(p,'atDelPendingTag'); wrap.insertBefore(s.firstChild,inp); });
  }
  var sg=document.getElementById('at-sugg');
  if(sg) sg.innerHTML=AT_TAG_SUGG.filter(function(g){ return atPendingTags.indexOf(g)<0; }).map(function(g){ return '<button type="button" onclick="atAddPendingTag(\''+g+'\')">+ '+g+'</button>'; }).join('');
}

// Supabase write na may fallback kung wala pang `platform` column
async function atWrite(fn,payload){
  var r=await fn(payload);
  if(r.error && /platform/i.test(r.error.message||'') && 'platform' in payload){
    var p2=Object.assign({},payload); delete p2.platform;
    r=await fn(p2);
    if(!r.error) console.warn('advertiser_tasks.platform column missing — run the migration SQL to save platforms.');
  }
  return r;
}

async function saveAdvertiserTask(){
  var titleEl=document.getElementById('at-title');
  var title=titleEl?.value?.trim();
  if(!title){ if(titleEl){ titleEl.classList.add('atx-err'); titleEl.focus(); } showNotif('Lagyan muna ng task name','error'); return; }
  titleEl.classList.remove('atx-err');
  var assignees=[];
  if(currentUserRole==='admin'){
    atFormWho.forEach(function(id){ var p=atTeamCache.find(function(x){ return x.id===id; }); if(p) assignees.push({id:p.id,name:p.name}); });
  }
  if(!assignees.length){
    assignees.push({id:currentUser?.id, name:document.getElementById('user-name-display')?.textContent||currentUser?.email||''});
  }
  var leftover=document.getElementById('at-chipinput')?.value?.trim();
  if(leftover) atAddPendingTag(leftover);
  var payload={
    title:title,
    details:document.getElementById('at-details')?.value?.trim()||null,
    assignee_id:assignees[0].id,
    assignee_name:assignees[0].name,
    assignees:assignees,
    status:'In Progress',
    tags:atPendingTags.slice(),
    platform:atFormPlat,
    created_by:currentUser?.id,
    created_by_name:document.getElementById('user-name-display')?.textContent||currentUser?.email||''
  };
  var btn=document.getElementById('at-save-btn');
  if(btn){ btn.disabled=true; btn.lastChild.textContent='Adding...'; }
  var{error}=await atWrite(function(p){ return sb.from('advertiser_tasks').insert(p); },payload);
  if(btn){ btn.disabled=false; btn.lastChild.textContent='Add task'; }
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  showNotif('Task added \u2713','success');
  ['at-title','at-details','at-chipinput'].forEach(function(id){ var el=document.getElementById(id); if(el) el.value=''; });
  atFormWho=[]; atPendingTags=[]; atRenderFormPick(); atRenderPendingTags();
  atToggleForm(false);
  atStatFilter='In Progress';
  loadAdvertiserTasks();
}

async function updateAdvertiserTaskStatus(id,status){
  var payload={status:status,updated_at:new Date().toISOString()};
  payload.done_at=(status==='Done'||status==='Not Done')?new Date().toISOString():null;
  var t=advTasksCache.find(function(x){ return x.id===id; });
  if(t){ Object.assign(t,payload); renderAdvertiserTasks(); }   // optimistic, walang reload flash
  var{data,error}=await sb.from('advertiser_tasks').update(payload).eq('id',id).select('id');
  if(!error && (!data||!data.length)) error={message:'Hindi na-save sa database (walang permiso sa task na ito — RLS). Ibabalik ko sa dati.'};
  if(error){ showNotif('Error: '+error.message,'error'); loadAdvertiserTasks(); return; }
  showNotif(status==='In Progress'?'Task reopened':'Status: '+status,'success');
}

async function deleteAdvertiserTask(id){
  if(!confirm('Delete this task?')) return;
  var{data,error}=await sb.from('advertiser_tasks').delete().eq('id',id).select('id');
  if(!error && (!data||!data.length)) error={message:'Hindi na-delete sa database (walang permiso — RLS).'};
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  advTasksCache=advTasksCache.filter(function(x){ return x.id!==id; });
  if(atDrawerId===id) atCloseDrawer();
  renderAdvertiserTasks();
  showNotif('Task deleted','success');
}

// ---- task detail drawer ----
function atOpenDrawer(id){
  var t=advTasksCache.find(function(x){ return x.id===id; });
  if(!t){ showNotif('Task not found','error'); return; }
  atDrawerId=id;
  atDraft={title:t.title||'',details:t.details||'',tags:(Array.isArray(t.tags)?t.tags:[]).slice(),link:t.result_link||'',
    who:atTaskAssignees(t).map(function(a){ return a.id; }),platform:t.platform||'',status:t.status||'In Progress'};
  atRenderDrawer();
  document.getElementById('at-scrim').classList.add('open');
  document.getElementById('at-drawer').classList.add('open');
  setTimeout(function(){ var el=document.getElementById('atd-title'); if(el) el.focus(); },380);
}
function atCloseDrawer(){
  document.getElementById('at-scrim')?.classList.remove('open');
  document.getElementById('at-drawer')?.classList.remove('open');
  atDrawerId=null; atDraft=null;
}
function atDrawerSync(){
  if(!atDraft) return;
  atDraft.title=document.getElementById('atd-title').value;
  atDraft.details=document.getElementById('atd-details').value;
  atDraft.link=document.getElementById('atd-link').value;
}
function atDrawerSet(k,v){
  atDrawerSync();
  if(k==='who'){ var i=atDraft.who.indexOf(v); if(i>=0) atDraft.who.splice(i,1); else atDraft.who.push(v); }
  else if(k==='tag+'){ v=String(v||'').trim(); if(v&&atDraft.tags.indexOf(v)<0) atDraft.tags.push(v); }
  else if(k==='tag-'){ atDraft.tags=atDraft.tags.filter(function(x){ return x!==v; }); }
  else atDraft[k]=v;
  atRenderDrawer();
}
function atDrawerTagKey(e){
  if(e.key==='Enter'||e.key===','){ e.preventDefault(); atDrawerSet('tag+',e.target.value); setTimeout(function(){ var el=document.getElementById('atd-tag'); if(el) el.focus(); },20); }
}
function atDrawerRmTag(v){ atDrawerSet('tag-',v); }
function atDrawerKey(e){
  if(e.key==='Escape'){ e.preventDefault(); atCloseDrawer(); }
  if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){ e.preventDefault(); saveAtDetailEdits(); }
}
function atGrow(el){ if(!el) return; el.style.height='auto'; el.style.height=Math.min(el.scrollHeight+2,440)+'px'; }
function atRenderDrawer(){
  var x=atDraft, t=advTasksCache.find(function(y){ return y.id===atDrawerId; }), d=document.getElementById('at-drawer');
  if(!x||!t||!d) return;
  var isAdmin=currentUserRole==='admin';
  var created=atFmtDate(t.created_at), done=atFmtDate(t.done_at);
  var h='<div class="atx-dr-head"><h2 id="atd-h"><span class="atx-lt" id="atd-lt"></span>Task detail</h2>'
    +'<button class="atx-ib" onclick="atCloseDrawer()" aria-label="Close"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg></button></div>'
    +'<div class="atx-dr-body">'
    +'<div class="atx-field"><label for="atd-title">Task</label><input class="atx-inp atx-dr-title" id="atd-title" value="'+ctEsc(x.title)+'"></div>'
    +'<div class="atx-field"><label for="atd-details">Details</label><textarea class="atx-inp atx-dr-det" id="atd-details" oninput="atGrow(this)" placeholder="Budget, audience, creatives, deadline...">'+ctEsc(x.details)+'</textarea></div>'
    +'<div class="atx-field"><label>Status</label><div class="atx-seg">'+AT_STATUSES.map(function(s){
        return '<button type="button" class="'+(x.status===s?'on':'')+'" onclick="atDrawerSet(\'status\',\''+s+'\')"><span class="atx-dot" style="background:'+atStatusColor(s)+'"></span>'+s+'</button>';
      }).join('')+'</div></div>'
    +'<div class="atx-field"><label>Tags</label><div class="atx-tagbox">'+x.tags.map(function(g){ return atTagChip(g,'atDrawerRmTag'); }).join('')
    +'<input id="atd-tag" placeholder="Type tag + Enter" onkeydown="atDrawerTagKey(event)"></div>'
    +'<div class="atx-sugg">'+AT_TAG_SUGG.filter(function(g){ return x.tags.indexOf(g)<0; }).map(function(g){ return '<button type="button" onclick="atDrawerSet(\'tag+\',\''+g+'\')">+ '+g+'</button>'; }).join('')+'</div></div>'
    +'<div class="atx-field"><label for="atd-link">Result link <span>(Ads Manager URL)</span></label><div class="atx-linkrow">'
    +'<input class="atx-inp" id="atd-link" value="'+ctEsc(x.link)+'" placeholder="https://business.facebook.com/..." oninput="var o=document.getElementById(\'atd-open\');o.classList.toggle(\'off\',!this.value.trim());o.href=this.value">'
    +'<a id="atd-open" class="'+(x.link?'':'off')+'" href="'+ctEsc(x.link)+'" target="_blank" rel="noopener">Open \u2197</a></div></div>'
    +(isAdmin?'<div class="atx-field"><label>Assign to <span>(pwede madami)</span></label><div class="atx-pick">'+atTeamCache.map(function(p){
        return '<button type="button" class="'+(x.who.indexOf(p.id)>=0?'on':'')+'" onclick="atDrawerSet(\'who\',\''+p.id+'\')">'+atAvatar(p)+ctEsc(p.name)
          +'<svg class="atx-chk" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M20 6 9 17l-5-5"/></svg></button>';
      }).join('')+'</div></div>':'')
    +'<div class="atx-field"><label>Platform</label><div class="atx-seg">'+['meta','tiktok'].map(function(p){
        return '<button type="button" class="'+(x.platform===p?'on':'')+'" onclick="atDrawerSet(\'platform\',\''+p+'\')">'+atBrand(p,14)+(p==='meta'?'Meta':'TikTok')+'</button>';
      }).join('')+'</div></div>'
    +'<div class="atx-dr-meta"><div>Created<b>'+created.d+(created.t?' \u00b7 '+created.t:'')+'</b></div><div>Created by<b>'+ctEsc(t.created_by_name||'\u2014')+'</b></div>'
    +(t.done_at?'<div>Closed<b>'+done.d+' \u00b7 '+done.t+'</b></div>':'')+'</div>'
    +'</div>'
    +'<div class="atx-dr-foot"><span class="atx-hint"><span class="atx-kbd">Ctrl</span>+<span class="atx-kbd">Enter</span> save \u00b7 <span class="atx-kbd">Esc</span> close</span>'
    +'<button class="atx-btn atx-btn-del" onclick="deleteAdvertiserTask(\''+t.id+'\')">Delete</button>'
    +'<button class="atx-btn atx-btn-gold" id="atd-save" onclick="saveAtDetailEdits()"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 6 9 17l-5-5"/></svg>Save</button></div>';
  d.innerHTML=h;
  atGrow(document.getElementById('atd-details'));
  if(atAnims.dr) atAnims.dr.destroy();
  atAnims.dr=atLottie(document.getElementById('atd-lt'),'edit',AT_GOLD); atAnims.dr.goToAndPlay(0,true);
}
async function saveAtDetailEdits(){
  if(!atDraft) return;
  atDrawerSync();
  var id=atDrawerId, x=atDraft;
  if(!x.title.trim()){ var ti=document.getElementById('atd-title'); ti.classList.add('atx-err'); ti.focus(); showNotif('Task title is required','error'); return; }
  var t=advTasksCache.find(function(y){ return y.id===id; });
  var payload={title:x.title.trim(), details:x.details.trim()||null, tags:x.tags.slice(), result_link:x.link.trim()||null, platform:x.platform||null, updated_at:new Date().toISOString()};
  if(t && x.status!==(t.status||'In Progress')){
    payload.status=x.status;
    payload.done_at=(x.status==='Done'||x.status==='Not Done')?new Date().toISOString():null;
  }
  if(currentUserRole==='admin' && x.who.length){
    var assignees=x.who.map(function(wid){ var p=atTeamCache.find(function(q){ return q.id===wid; }); return p?{id:p.id,name:p.name}:null; }).filter(Boolean);
    if(assignees.length){ payload.assignees=assignees; payload.assignee_id=assignees[0].id; payload.assignee_name=assignees[0].name; }
  }
  var btn=document.getElementById('atd-save'); if(btn) btn.disabled=true;
  var{data,error}=await atWrite(function(p){ return sb.from('advertiser_tasks').update(p).eq('id',id).select('id'); },payload);
  if(btn) btn.disabled=false;
  if(!error && (!data||!data.length)) error={message:'Hindi na-save sa database (walang permiso sa task na ito — RLS).'};
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  showNotif('Task updated \u2713','success');
  atCloseDrawer();
  loadAdvertiserTasks();
}
// legacy name (kung may tumatawag pa)
function closeAtDetailModal(){ atCloseDrawer(); }
function openAtDetailModal(id){ atOpenDrawer(id); }


// ============================================================
// SALES & ADS TRACKER
// ============================================================
var stPagesCache=[];
var stSalesCache=[];
var stGenderCache=[];

var CURRENCY_SYMBOLS={PHP:'₱',AED:'AED ',SAR:'SAR ',USD:'$'};

function stMoney(amount,currency){
  var cur=currency||'PHP';
  var sym=CURRENCY_SYMBOLS[cur]||(cur+' ');
  return sym+(Number(amount)||0).toLocaleString('en-US',{maximumFractionDigits:2});
}

// Sum a numeric field across rows, grouped by each row's page currency
function stSumByCurrency(rows,pmap,field){
  var sums={};
  rows.forEach(function(r){
    var p=pmap[r.page_id];
    var cur=(p&&p.currency)||'PHP';
    sums[cur]=(sums[cur]||0)+(Number(r[field])||0);
  });
  return sums;
}

// Format {PHP:1000,AED:500} → "₱1,000 + AED 500"
function stFmtCurrencyTotals(sumsObj){
  var keys=Object.keys(sumsObj).filter(function(k){return sumsObj[k];});
  if(!keys.length) return stMoney(0,'PHP');
  return keys.map(function(k){ return stMoney(sumsObj[k],k); }).join(' + ');
}

// ROAS per currency, joined if more than one currency present
function stRoasMulti(salesSums,adspentSums){
  var keys=Array.from(new Set(Object.keys(salesSums).concat(Object.keys(adspentSums))));
  keys=keys.filter(function(k){ return salesSums[k]||adspentSums[k]; });
  if(!keys.length) return '0.00';
  if(keys.length===1){ return stRoas(salesSums[keys[0]]||0,adspentSums[keys[0]]||0); }
  return keys.map(function(k){ return k+' '+stRoas(salesSums[k]||0,adspentSums[k]||0); }).join(' · ');
}

function stRoas(sales,adspent){
  sales=Number(sales)||0; adspent=Number(adspent)||0;
  if(!adspent) return sales>0?'—':'0.00';
  return (sales/adspent).toFixed(2);
}

async function loadSalesTracker(){
  var isAdmin=currentUserRole==='admin';
  var isClient=currentUserRole==='client';

  // Scope pages: client sees only their own; admin/team sees all
  var pq=sb.from('sales_pages').select('*').order('name');
  if(isClient && currentUser?.id){ pq=pq.eq('client_user_id',currentUser.id); }
  var{data:pages,error:perr}=await pq;
  if(perr){ showNotif('Error loading pages: '+perr.message,'error'); stPagesCache=[]; }
  else { stPagesCache=pages||[]; }

  var pageIds=stPagesCache.map(function(p){return p.id;});

  // Load entries scoped to visible pages
  if(pageIds.length){
    var{data:sales}=await sb.from('sales_entries').select('*').in('page_id',pageIds).order('entry_date',{ascending:false});
    stSalesCache=sales||[];
    var{data:gender}=await sb.from('gender_entries').select('*').in('page_id',pageIds).order('entry_date',{ascending:false});
    stGenderCache=gender||[];
  } else { stSalesCache=[]; stGenderCache=[]; }

  // Admin-only bits scoped to this page
  document.querySelectorAll('#page-sales-tracker .admin-only').forEach(function(el){el.style.display=isAdmin?'':'none';});

  // Populate page name suggestions (datalist) for quick-entry auto-create
  var pageListEl=document.getElementById('st-page-list');
  if(pageListEl){
    pageListEl.innerHTML=stPagesCache.map(function(p){ return '<option value="'+ctEsc(p.name)+'"></option>'; }).join('');
  }
  var pageOptsAllHtml='<option value="">All pages</option>'+stPagesCache.map(function(p){
    return '<option value="'+p.id+'">'+ctEsc(p.name)+'</option>';
  }).join('');
  ['se-filter-page','ge-filter-page','st-dash-page'].forEach(function(id){ var el=document.getElementById(id); if(el){var cur=el.value; el.innerHTML=pageOptsAllHtml; el.value=cur;} });

  // Category dropdown + datalist
  var cats=Array.from(new Set(stPagesCache.map(function(p){return p.category;}).filter(Boolean))).sort();
  var catSel=document.getElementById('st-dash-category');
  if(catSel){ var curC=catSel.value; catSel.innerHTML='<option value="">All categories</option>'+cats.map(function(c){return '<option value="'+ctEsc(c)+'">'+ctEsc(c)+'</option>';}).join(''); catSel.value=curC; }
  var catList=document.getElementById('pg-category-list');
  if(catList){ catList.innerHTML=cats.map(function(c){return '<option value="'+ctEsc(c)+'"></option>';}).join(''); }

  // Default dates for entry forms = today
  var todayStr=projFmtDate(new Date());
  var seDate=document.getElementById('se-date'); if(seDate&&!seDate.value) seDate.value=todayStr;
  var geDate=document.getElementById('ge-date'); if(geDate&&!geDate.value) geDate.value=todayStr;

  // Admin: populate client dropdown for page assignment
  if(isAdmin){
    var{data:profs}=await sb.from('profiles').select('id,name,email,role').eq('role','client').order('name');
    var clientSel=document.getElementById('pg-client');
    if(clientSel){
      var curCl=clientSel.value;
      clientSel.innerHTML='<option value="">— Walang client access —</option>'+(profs||[]).map(function(p){
        return '<option value="'+p.id+'">'+ctEsc(p.name||p.email)+'</option>';
      }).join('');
      clientSel.value=curCl;
    }
    renderSalesPagesTable();
  }

  // Default date range = last 30 days (kung wala pang naka-set)
  if(!document.getElementById('st-date-from').value){
    var range=(typeof computeDatePresetRange==='function')?computeDatePresetRange('30d'):{from:'',to:''};
    document.getElementById('st-date-from').value=range.from||'';
    document.getElementById('st-date-to').value=range.to||'';
  }

  renderSalesDashboard();
  renderSalesEntries();
  renderGenderEntries();
}

function stSwitchView(view){
  var views=['dashboard','sales','gender','pages'];
  views.forEach(function(v){
    var el=document.getElementById('st-view-'+v);
    var tab=document.getElementById('st-tab-'+v);
    if(el) el.style.display=(v===view)?'':'none';
    if(tab) tab.classList.toggle('active',v===view);
  });
  if(view==='dashboard') renderSalesDashboard();
}

function stDatePreset(kind,btnEl){
  var df=document.getElementById('st-date-from');
  var dt=document.getElementById('st-date-to');
  if(!df||!dt) return;
  var range=(typeof computeDatePresetRange==='function')?computeDatePresetRange(kind):{from:'',to:''};
  df.value=range.from||''; dt.value=range.to||'';
  document.querySelectorAll('#st-date-presets .proj-preset-pill').forEach(function(p){ p.classList.remove('active'); });
  if(btnEl) btnEl.classList.add('active');
  if(typeof updateRangeLabel==='function') updateRangeLabel('st-date-from','st-date-to','st-range-label');
  renderSalesDashboard();
}

function stPageMap(){
  var m={};
  stPagesCache.forEach(function(p){ m[p.id]=p; });
  return m;
}

function renderSalesDashboard(){
  var from=document.getElementById('st-date-from')?.value||'';
  var to=document.getElementById('st-date-to')?.value||'';
  var catFilter=document.getElementById('st-dash-category')?.value||'';
  var pageFilter=document.getElementById('st-dash-page')?.value||'';
  var pmap=stPageMap();

  function inScope(pageId){
    var p=pmap[pageId];
    if(!p) return false;
    if(pageFilter && pageId!==pageFilter) return false;
    if(catFilter && (p.category||'')!==catFilter) return false;
    return true;
  }
  function inRange(d){
    if(!d) return false;
    if(from && d<from) return false;
    if(to && d>to) return false;
    return true;
  }

  var salesRows=stSalesCache.filter(function(e){ return inScope(e.page_id)&&inRange(e.entry_date); });
  var genderRows=stGenderCache.filter(function(e){ return inScope(e.page_id)&&inRange(e.entry_date); });

  var salesSumsTop=stSumByCurrency(salesRows,pmap,'order_value');
  var adspentSumsTop=stSumByCurrency(salesRows,pmap,'adspent');
  var totalOrders=salesRows.reduce(function(s,e){return s+(Number(e.order_qty)||0);},0);
  var roasStr=stRoasMulti(salesSumsTop,adspentSumsTop);
  var salesStr=stFmtCurrencyTotals(salesSumsTop);
  var adspentStr=stFmtCurrencyTotals(adspentSumsTop);

  var statsEl=document.getElementById('st-stats');
  if(statsEl){
    statsEl.innerHTML=''
      +'<div class="stat-card c-green"><div class="stat-label">Total Sales</div><div class="stat-val" style="color:var(--green);font-size:'+(salesStr.length>14?'16px':'22px')+'">'+salesStr+'</div></div>'
      +'<div class="stat-card c-amber"><div class="stat-label">Total Ad Spend</div><div class="stat-val" style="color:var(--amber);font-size:'+(adspentStr.length>14?'16px':'22px')+'">'+adspentStr+'</div></div>'
      +'<div class="stat-card c-purple"><div class="stat-label">Total ROAS</div><div class="stat-val" style="font-size:'+(roasStr.length>10?'16px':'22px')+'">'+roasStr+'</div></div>'
      +'<div class="stat-card c-yellow"><div class="stat-label">Total Orders</div><div class="stat-val">'+totalOrders+'</div></div>';
  }

  var totalFemale=genderRows.reduce(function(s,e){return s+(Number(e.female_count)||0);},0);
  var totalMale=genderRows.reduce(function(s,e){return s+(Number(e.male_count)||0);},0);
  var totalGenderCount=totalFemale+totalMale;
  var fPct=totalGenderCount?Math.round(totalFemale/totalGenderCount*100):0;
  var mPct=totalGenderCount?100-fPct:0;
  var genderEl=document.getElementById('st-gender-summary');
  if(genderEl){
    if(!totalGenderCount){ genderEl.innerHTML=''; }
    else {
      genderEl.innerHTML='<div class="form-card" style="padding:12px 14px">'
        +'<div class="form-card-title" style="margin-bottom:8px"><span>👥</span> Gender monitoring summary</div>'
        +'<div style="display:flex;gap:20px;align-items:center;flex-wrap:wrap">'
        +'<div><span style="font-size:20px;font-weight:800;color:var(--h-f472b6)">'+fPct+'%</span> <span style="font-size:11px;color:var(--text3)">Female ('+totalFemale+')</span></div>'
        +'<div><span style="font-size:20px;font-weight:800;color:var(--h-60a5fa)">'+mPct+'%</span> <span style="font-size:11px;color:var(--text3)">Male ('+totalMale+')</span></div>'
        +'<div><span style="font-size:20px;font-weight:800;color:var(--text)">'+totalGenderCount+'</span> <span style="font-size:11px;color:var(--text3)">Total Inquiries</span></div>'
        +'</div></div>';
    }
  }

  // Per-category breakdown
  var byCat={};
  salesRows.forEach(function(e){
    var p=pmap[e.page_id]; var cat=(p&&p.category)||'(Uncategorized)';
    var cur=(p&&p.currency)||'PHP';
    if(!byCat[cat]) byCat[cat]={sales:{},adspent:{},orders:0};
    byCat[cat].sales[cur]=(byCat[cat].sales[cur]||0)+(Number(e.order_value)||0);
    byCat[cat].adspent[cur]=(byCat[cat].adspent[cur]||0)+(Number(e.adspent)||0);
    byCat[cat].orders+=(Number(e.order_qty)||0);
  });
  var catBody=document.getElementById('st-category-body');
  if(catBody){
    var catKeys=Object.keys(byCat);
    if(!catKeys.length){ catBody.innerHTML='<div class="table-empty"><div class="table-empty-icon">📁</div>No data for this range.</div>'; }
    else {
      catBody.innerHTML=catKeys.map(function(cat){
        var c=byCat[cat];
        return '<div class="table-row" style="grid-template-columns:1.6fr 1fr 1fr 1fr 1fr">'
          +'<div class="row-name">'+ctEsc(cat)+'</div>'
          +'<div class="row-meta" style="color:var(--green);font-size:11px">'+stFmtCurrencyTotals(c.sales)+'</div>'
          +'<div class="row-meta" style="color:var(--amber);font-size:11px">'+stFmtCurrencyTotals(c.adspent)+'</div>'
          +'<div class="row-meta" style="font-size:11px">'+stRoasMulti(c.sales,c.adspent)+'</div>'
          +'<div class="row-meta">'+c.orders+'</div>'
          +'</div>';
      }).join('');
    }
  }

  // Per-page breakdown
  var byPage={};
  salesRows.forEach(function(e){
    var k=e.page_id;
    if(!byPage[k]) byPage[k]={sales:0,adspent:0,orders:0};
    byPage[k].sales+=(Number(e.order_value)||0);
    byPage[k].adspent+=(Number(e.adspent)||0);
    byPage[k].orders+=(Number(e.order_qty)||0);
  });
  var pageBody=document.getElementById('st-page-body');
  if(pageBody){
    var pageKeys=Object.keys(byPage);
    if(!pageKeys.length){ pageBody.innerHTML='<div class="table-empty"><div class="table-empty-icon">📄</div>No data for this range.</div>'; }
    else {
      pageBody.innerHTML=pageKeys.map(function(pid){
        var p=pmap[pid]||{name:'Unknown',category:'',currency:'PHP'};
        var c=byPage[pid];
        return '<div class="table-row" style="grid-template-columns:1.6fr 1.1fr 1fr 1fr 0.8fr 0.9fr">'
          +'<div class="row-name">'+ctEsc(p.name)+'</div>'
          +'<div class="row-meta" style="font-size:11px">'+ctEsc(p.category||'—')+'</div>'
          +'<div class="row-meta" style="color:var(--green)">'+stMoney(c.sales,p.currency)+'</div>'
          +'<div class="row-meta" style="color:var(--amber)">'+stMoney(c.adspent,p.currency)+'</div>'
          +'<div class="row-meta">'+stRoas(c.sales,c.adspent)+'</div>'
          +'<div class="row-meta">'+c.orders+'</div>'
          +'</div>';
      }).join('');
    }
  }

  // Per-page daily breakdown — lumalabas lang kung specific page ang napili
  var dailyWrap=document.getElementById('st-page-daily-wrap');
  if(dailyWrap){
    if(pageFilter){
      var p=pmap[pageFilter];
      document.getElementById('st-page-daily-name').textContent=p?p.name:'';
      var dailyRows=salesRows.filter(function(e){ return e.page_id===pageFilter; })
        .slice().sort(function(a,b){ return a.entry_date<b.entry_date?-1:1; });
      var dailyBody=document.getElementById('st-page-daily-body');
      if(dailyBody){
        if(!dailyRows.length){ dailyBody.innerHTML='<div class="table-empty"><div class="table-empty-icon">🔍</div>No entries for this range.</div>'; }
        else {
          dailyBody.innerHTML=dailyRows.map(function(e){
            return '<div class="table-row" style="grid-template-columns:1fr 1fr 1fr 1fr 1fr">'
              +'<div class="row-meta" style="font-size:11px">'+ctEsc(e.entry_date)+'</div>'
              +'<div class="row-meta" style="color:var(--green)">'+stMoney(e.order_value,p&&p.currency)+'</div>'
              +'<div class="row-meta" style="color:var(--amber)">'+stMoney(e.adspent,p&&p.currency)+'</div>'
              +'<div class="row-meta">'+stRoas(e.order_value,e.adspent)+'</div>'
              +'<div class="row-meta">'+(e.order_qty||0)+'</div>'
              +'</div>';
          }).join('');
        }
      }
      dailyWrap.style.display='';
    } else {
      dailyWrap.style.display='none';
    }
  }
}

function stFindPageByName(name){
  var n=(name||'').trim().toLowerCase();
  if(!n) return null;
  return stPagesCache.find(function(p){ return (p.name||'').trim().toLowerCase()===n; })||null;
}

async function stResolvePageId(name,category,currency){
  name=(name||'').trim();
  var existing=stFindPageByName(name);
  if(existing) return existing.id;
  // Bagong page — auto-create
  var{data,error}=await sb.from('sales_pages').insert({
    name:name,
    category:(category||'').trim()||null,
    currency:currency||'PHP',
    created_by:currentUser?.id
  }).select().single();
  if(error){ throw new Error(error.message); }
  stPagesCache.push(data);
  return data.id;
}

function stSyncCategoryHint(prefix){
  var nameEl=document.getElementById(prefix+'-page-name');
  var hintEl=document.getElementById(prefix+'-page-hint');
  if(!nameEl||!hintEl) return;
  var existing=stFindPageByName(nameEl.value);
  if(!nameEl.value.trim()){ hintEl.textContent=''; return; }
  if(existing){
    hintEl.innerHTML='✓ Existing page'+(existing.category?' — Category: <b>'+ctEsc(existing.category)+'</b>':'');
    hintEl.style.color='var(--green)';
  } else {
    hintEl.textContent='🆕 Bagong page — ma-a-add sa list';
    hintEl.style.color='var(--amber)';
  }
}

// ── SALES ENTRY ──
function sePreviewRoas(){
  var v=Number(document.getElementById('se-value')?.value)||0;
  var a=Number(document.getElementById('se-adspent')?.value)||0;
  var el=document.getElementById('se-roas-preview');
  if(el) el.value=stRoas(v,a);
}

async function saveSalesEntry(){
  var pageName=document.getElementById('se-page-name')?.value?.trim();
  var date=document.getElementById('se-date')?.value;
  if(!pageName||!date){ showNotif('FB Page name at Date ay required','error'); return; }
  var btn=document.getElementById('se-save-btn');
  if(btn){btn.disabled=true;btn.textContent='Saving...';}
  var pageId;
  try{
    pageId=await stResolvePageId(pageName,document.getElementById('se-category')?.value,document.getElementById('se-currency')?.value);
  }catch(e){
    if(btn){btn.disabled=false;btn.textContent='Save entry';}
    showNotif('Error: '+e.message,'error'); return;
  }
  var payload={
    page_id:pageId,
    entry_date:date,
    order_value:Number(document.getElementById('se-value')?.value)||0,
    order_qty:Number(document.getElementById('se-qty')?.value)||0,
    adspent:Number(document.getElementById('se-adspent')?.value)||0,
    created_by:currentUser?.id,
    created_by_name:document.getElementById('user-name-display')?.textContent||currentUser?.email||''
  };
  var{error}=await sb.from('sales_entries').upsert(payload,{onConflict:'page_id,entry_date'});
  if(btn){btn.disabled=false;btn.textContent='Save entry';}
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  showNotif('Entry saved! ✓','success');
  ['se-value','se-qty','se-adspent'].forEach(function(id){var el=document.getElementById(id);if(el)el.value='';});
  var rp=document.getElementById('se-roas-preview'); if(rp)rp.value='';
  loadSalesTracker();
}

function renderSalesEntries(){
  var filterPage=document.getElementById('se-filter-page')?.value||'';
  var from=document.getElementById('se-filter-from')?.value||'';
  var to=document.getElementById('se-filter-to')?.value||'';
  var pmap=stPageMap();
  var rows=stSalesCache.filter(function(e){
    if(filterPage && e.page_id!==filterPage) return false;
    if(from && e.entry_date<from) return false;
    if(to && e.entry_date>to) return false;
    return true;
  });
  var body=document.getElementById('se-body');
  var totalsEl=document.getElementById('se-totals-row');
  if(!body) return;
  if(!rows.length){
    body.innerHTML='<div class="table-empty"><div class="table-empty-icon">💰</div>No entries yet.</div>';
    if(totalsEl) totalsEl.innerHTML='';
    return;
  }
  body.innerHTML=rows.map(function(e){
    var p=pmap[e.page_id]||{name:'Unknown',currency:'PHP'};
    return '<div class="table-row" style="grid-template-columns:1fr 1.6fr 1fr 1fr 0.8fr 0.9fr 70px">'
      +'<div class="row-meta" style="font-size:11px">'+ctEsc(e.entry_date)+'</div>'
      +'<div class="row-name">'+ctEsc(p.name)+'</div>'
      +'<div class="row-meta" style="color:var(--green)">'+stMoney(e.order_value,p.currency)+'</div>'
      +'<div class="row-meta" style="color:var(--amber)">'+stMoney(e.adspent,p.currency)+'</div>'
      +'<div class="row-meta">'+stRoas(e.order_value,e.adspent)+'</div>'
      +'<div class="row-meta">'+(e.order_qty||0)+'</div>'
      +'<div><button onclick="deleteSalesEntry(\''+e.id+'\')" class="ghost-btn" style="font-size:10px;padding:3px 8px;color:var(--red);border-color:rgba(var(--r-ef4444),0.2)">Del</button></div>'
      +'</div>';
  }).join('');

  // Totals footer — grouped by currency (kasi iba-iba ang currency per page)
  if(totalsEl){
    var salesSums=stSumByCurrency(rows,pmap,'order_value');
    var adspentSums=stSumByCurrency(rows,pmap,'adspent');
    var totalOrders=rows.reduce(function(s,e){return s+(Number(e.order_qty)||0);},0);
    totalsEl.innerHTML='<div class="table-row" style="grid-template-columns:1fr 1.6fr 1fr 1fr 0.8fr 0.9fr 70px;background:var(--bg4);font-weight:700;border-top:1px solid var(--border2)">'
      +'<div class="row-meta" style="font-size:11px;color:var(--text2)">TOTAL</div>'
      +'<div></div>'
      +'<div class="row-meta" style="color:var(--green);font-size:11px">'+stFmtCurrencyTotals(salesSums)+'</div>'
      +'<div class="row-meta" style="color:var(--amber);font-size:11px">'+stFmtCurrencyTotals(adspentSums)+'</div>'
      +'<div class="row-meta" style="font-size:11px">'+stRoasMulti(salesSums,adspentSums)+'</div>'
      +'<div class="row-meta">'+totalOrders+'</div>'
      +'<div></div>'
      +'</div>';
  }
}

async function deleteSalesEntry(id){
  if(!confirm('Delete this entry?'))return;
  var{error}=await sb.from('sales_entries').delete().eq('id',id);
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  showNotif('Entry deleted','success');
  loadSalesTracker();
}

// ── GENDER ENTRY ──
function gePreviewPct(){
  var f=Number(document.getElementById('ge-female')?.value)||0;
  var m=Number(document.getElementById('ge-male')?.value)||0;
  var total=f+m;
  var el=document.getElementById('ge-pct-preview');
  if(!el) return;
  if(!total){ el.textContent=''; return; }
  var fp=Math.round(f/total*100), mp=100-fp;
  el.innerHTML='Preview: <b style="color:var(--h-f472b6)">'+fp+'% Female</b> · <b style="color:var(--h-60a5fa)">'+mp+'% Male</b> · Total: '+total;
}

async function saveGenderEntry(){
  var pageName=document.getElementById('ge-page-name')?.value?.trim();
  var date=document.getElementById('ge-date')?.value;
  if(!pageName||!date){ showNotif('FB Page name at Date ay required','error'); return; }
  var btn=document.getElementById('ge-save-btn');
  if(btn){btn.disabled=true;btn.textContent='Saving...';}
  var pageId;
  try{
    pageId=await stResolvePageId(pageName,null);
  }catch(e){
    if(btn){btn.disabled=false;btn.textContent='Save entry';}
    showNotif('Error: '+e.message,'error'); return;
  }
  var payload={
    page_id:pageId,
    entry_date:date,
    female_count:Number(document.getElementById('ge-female')?.value)||0,
    male_count:Number(document.getElementById('ge-male')?.value)||0,
    created_by:currentUser?.id,
    created_by_name:document.getElementById('user-name-display')?.textContent||currentUser?.email||''
  };
  var{error}=await sb.from('gender_entries').upsert(payload,{onConflict:'page_id,entry_date'});
  if(btn){btn.disabled=false;btn.textContent='Save entry';}
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  showNotif('Entry saved! ✓','success');
  ['ge-female','ge-male'].forEach(function(id){var el=document.getElementById(id);if(el)el.value='';});
  var pp=document.getElementById('ge-pct-preview'); if(pp)pp.innerHTML='';
  loadSalesTracker();
}

function renderGenderEntries(){
  var filterPage=document.getElementById('ge-filter-page')?.value||'';
  var from=document.getElementById('ge-filter-from')?.value||'';
  var to=document.getElementById('ge-filter-to')?.value||'';
  var pmap=stPageMap();
  var rows=stGenderCache.filter(function(e){
    if(filterPage && e.page_id!==filterPage) return false;
    if(from && e.entry_date<from) return false;
    if(to && e.entry_date>to) return false;
    return true;
  });
  var body=document.getElementById('ge-body');
  var totalsEl=document.getElementById('ge-totals-row');
  if(!body) return;
  if(!rows.length){
    body.innerHTML='<div class="table-empty"><div class="table-empty-icon">👥</div>No entries yet.</div>';
    if(totalsEl) totalsEl.innerHTML='';
    return;
  }
  body.innerHTML=rows.map(function(e){
    var p=pmap[e.page_id]||{name:'Unknown'};
    var total=(Number(e.female_count)||0)+(Number(e.male_count)||0);
    var fp=total?Math.round((Number(e.female_count)||0)/total*100):0;
    var mp=total?100-fp:0;
    return '<div class="table-row" style="grid-template-columns:1fr 1.6fr 1fr 1fr 1fr 0.9fr 70px">'
      +'<div class="row-meta" style="font-size:11px">'+ctEsc(e.entry_date)+'</div>'
      +'<div class="row-name">'+ctEsc(p.name)+'</div>'
      +'<div class="row-meta">'+(e.female_count||0)+'</div>'
      +'<div class="row-meta">'+(e.male_count||0)+'</div>'
      +'<div class="row-meta" style="font-size:11px">'+fp+'% / '+mp+'%</div>'
      +'<div class="row-meta">'+total+'</div>'
      +'<div><button onclick="deleteGenderEntry(\''+e.id+'\')" class="ghost-btn" style="font-size:10px;padding:3px 8px;color:var(--red);border-color:rgba(var(--r-ef4444),0.2)">Del</button></div>'
      +'</div>';
  }).join('');

  if(totalsEl){
    var totalFemale=rows.reduce(function(s,e){return s+(Number(e.female_count)||0);},0);
    var totalMale=rows.reduce(function(s,e){return s+(Number(e.male_count)||0);},0);
    var grandTotal=totalFemale+totalMale;
    var tfp=grandTotal?Math.round(totalFemale/grandTotal*100):0;
    var tmp=grandTotal?100-tfp:0;
    totalsEl.innerHTML='<div class="table-row" style="grid-template-columns:1fr 1.6fr 1fr 1fr 1fr 0.9fr 70px;background:var(--bg4);font-weight:700;border-top:1px solid var(--border2)">'
      +'<div class="row-meta" style="font-size:11px;color:var(--text2)">TOTAL</div>'
      +'<div></div>'
      +'<div class="row-meta">'+totalFemale+'</div>'
      +'<div class="row-meta">'+totalMale+'</div>'
      +'<div class="row-meta" style="font-size:11px">'+tfp+'% / '+tmp+'%</div>'
      +'<div class="row-meta">'+grandTotal+'</div>'
      +'<div></div>'
      +'</div>';
  }
}

async function deleteGenderEntry(id){
  if(!confirm('Delete this entry?'))return;
  var{error}=await sb.from('gender_entries').delete().eq('id',id);
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  showNotif('Entry deleted','success');
  loadSalesTracker();
}

// ── MANAGE PAGES (admin only) ──
async function saveSalesPage(){
  var name=document.getElementById('pg-name')?.value?.trim();
  if(!name){ showNotif('Page name is required','error'); return; }
  var payload={
    name:name,
    category:document.getElementById('pg-category')?.value?.trim()||null,
    assigned_name:document.getElementById('pg-assigned')?.value?.trim()||null,
    client_user_id:document.getElementById('pg-client')?.value||null,
    currency:document.getElementById('pg-currency')?.value||'PHP',
    created_by:currentUser?.id
  };
  var btn=document.getElementById('pg-save-btn');
  if(btn){btn.disabled=true;btn.textContent='Adding...';}
  var{error}=await sb.from('sales_pages').insert(payload);
  if(btn){btn.disabled=false;btn.textContent='Add page';}
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  showNotif('Page added! ✓','success');
  ['pg-name','pg-category','pg-assigned'].forEach(function(id){var el=document.getElementById(id);if(el)el.value='';});
  var pc=document.getElementById('pg-client'); if(pc)pc.value='';
  loadSalesTracker();
}

function renderSalesPagesTable(){
  var body=document.getElementById('pg-body');
  if(!body) return;
  if(!stPagesCache.length){ body.innerHTML='<div class="table-empty"><div class="table-empty-icon">⚙️</div>No pages yet.</div>'; return; }
  body.innerHTML=stPagesCache.map(function(p){
    return '<div class="table-row" style="grid-template-columns:1.5fr 1fr 0.9fr 0.7fr 1.1fr 70px">'
      +'<div class="row-name">'+ctEsc(p.name)+'</div>'
      +'<div class="row-meta" style="font-size:11px">'+ctEsc(p.category||'—')+'</div>'
      +'<div class="row-meta" style="font-size:11px">'+ctEsc(p.assigned_name||'—')+'</div>'
      +'<div class="row-meta" style="font-size:11px">'+ctEsc(p.currency||'PHP')+'</div>'
      +'<div class="row-meta" style="font-size:11px">'+(p.client_user_id?'✅ Meron':'—')+'</div>'
      +'<div><button onclick="deleteSalesPage(\''+p.id+'\')" class="ghost-btn" style="font-size:10px;padding:3px 8px;color:var(--red);border-color:rgba(var(--r-ef4444),0.2)">Del</button></div>'
      +'</div>';
  }).join('');
}

async function deleteSalesPage(id){
  if(!confirm('Delete this page? Madedelete din lahat ng entries nito.'))return;
  var{error}=await sb.from('sales_pages').delete().eq('id',id);
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  showNotif('Page deleted','success');
  loadSalesTracker();
}


// ============================================================
// CREATIVES TRACKING (multi-brand, per-page status)
// ============================================================
// ============================================================
// CREATIVES TRACKING v2  (preset auto-load + auto-archive + expandable archive)
// Drop-in replacement — pumapalit sa lumang block (ct-track functions).
// ============================================================
var ctTrackCache=[];        // active creatives
var ctArchiveCache=[];      // archived creatives
var ctPresetCache=[];       // [{id,name,kind,sort}]
var ctPendingTags=[];       // pages para sa bagong creative (auto-loaded from preset)
var ctView='active';        // 'active' | 'archive'
var ctExpanded={};          // archive card expand state {id:true}
var ctActiveExpanded={};    // active card expand state {id:true}
var CT_STATUSES=['To Do','In Progress','Done','Published'];

function ctTrackStatusColor(s){
  return s==='Published'?'var(--h-34d399)':s==='Done'?'var(--green)':s==='In Progress'?'var(--amber)':'var(--text3)';
}
function ctIsWebsite(name){ return /WEBSITE/i.test(name||''); }
function ctPageKind(name){
  var p=ctPresetCache.find(function(x){ return x.name===name; });
  if(p) return p.kind;
  return ctIsWebsite(name)?'website':'messaging';
}
function ctKindTag(name){
  var k=ctPageKind(name);
  return k==='website'
    ? '<span style="font-size:8.5px;font-weight:700;padding:2px 6px;border-radius:5px;text-transform:uppercase;letter-spacing:0.04em;background:rgba(var(--r-5b9dff),0.12);color:var(--h-5b9dff)">Website</span>'
    : '<span style="font-size:8.5px;font-weight:700;padding:2px 6px;border-radius:5px;text-transform:uppercase;letter-spacing:0.04em;background:rgba(var(--r-facc15),0.14);color:var(--h-facc15)">Messaging</span>';
}
// creative is "complete" kapag lahat ng pages Done na
function ctIsComplete(r){
  var t=r.tags||[];
  return t.length>0 && t.every(function(x){ return (x.status||'To Do')==='Done'; });
}
// format: Aug 29, 2026 · 2:30 PM
function ctFmtDateTime(v){
  if(!v) return '';
  var d=new Date(v);
  if(isNaN(d)) return '';
  var date=d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});
  var time=d.toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',hour12:true});
  return date+' \u00b7 '+time;
}

// SVG icons (lucide)
var CTIC={
  clap:'<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12.296 3.464 3.02 3.956"/><path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3z"/><path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="m6.18 5.276 3.1 3.899"/></svg>',
  plus:'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M12 5v14"/></svg>',
  link:'<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
  trash:'<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
  restore:'<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/></svg>',
  check:'<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  chev:'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>',
  gear:'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  archive:'<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/></svg>',
  x:'<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>'
};

// ---- chip input (add form) ----
function ctChipKey(e){
  var inp=e.target;
  if(e.key==='Enter'||e.key===','){
    e.preventDefault();
    var v=inp.value.trim();
    if(v && ctPendingTags.indexOf(v)===-1){ ctPendingTags.push(v); inp.value=''; ctRenderPending(); }
  } else if(e.key==='Backspace' && !inp.value && ctPendingTags.length){
    ctPendingTags.pop(); ctRenderPending();
  }
}
function ctRenderPending(){
  var wrap=document.getElementById('ct-chipwrap');
  var inp=document.getElementById('ct-chipinput');
  if(!wrap||!inp) return;
  wrap.querySelectorAll('.ct-pending-chip').forEach(function(el){ el.remove(); });
  ctPendingTags.forEach(function(p,i){
    var web=ctPageKind(p)==='website';
    var dot=web?'var(--h-5b9dff)':'var(--h-facc15)';
    var s=document.createElement('span');
    s.className='ct-chip ct-pending-chip';
    s.style.background='rgba(var(--r-ffffff),0.03)';
    s.style.color='var(--text)';
    s.style.border='0.5px solid var(--border2)';
    s.innerHTML='<span style="width:6px;height:6px;border-radius:50%;background:'+dot+'"></span>'+ctEsc(p)+'<span class="ct-chip-x" onclick="ctDelPending('+i+')">\u00d7</span>';
    wrap.insertBefore(s,inp);
  });
  // counter label
  var lbl=document.getElementById('ct-preset-count');
  if(lbl){
    var web=ctPendingTags.filter(function(p){return ctPageKind(p)==='website';}).length;
    var msg=ctPendingTags.length-web;
    lbl.innerHTML=CTIC.check+' '+ctPendingTags.length+' pages loaded <span style="color:var(--text3);font-weight:400">\u00b7 '+web+' website \u00b7 '+msg+' messaging</span>';
  }
}
function ctDelPending(i){ ctPendingTags.splice(i,1); ctRenderPending(); }

// load preset from DB into the add form
function ctLoadPresetIntoForm(){
  ctPendingTags=ctPresetCache.slice().sort(function(a,b){return (a.sort||0)-(b.sort||0);}).map(function(p){return p.name;});
  ctRenderPending();
}

async function loadCreativeTrack(){
  if(currentUserRole!=='admin'){ showNotif('Admin only!','error'); showPage('dashboard'); return; }

  // preset pages
  try{
    var pr=await sb.from('ct_preset_pages').select('*').order('sort',{ascending:true});
    ctPresetCache=pr.data||[];
  }catch(e){ ctPresetCache=[]; }

  // creatives (active + archived)
  var{data,error}=await sb.from('creatives_tracking').select('*').order('created_at',{ascending:false});
  if(error){ showNotif('Error loading creatives: '+error.message,'error'); data=[]; }
  var all=(data||[]).map(function(r){ if(!Array.isArray(r.tags)) r.tags=[]; return r; });
  ctTrackCache=all.filter(function(r){ return !r.archived; });
  ctArchiveCache=all.filter(function(r){ return r.archived; });

  // datalist source: preset + sales_pages + existing tags
  var pageNames={};
  ctPresetCache.forEach(function(p){ if(p.name) pageNames[p.name]=1; });
  (stPagesCache||[]).forEach(function(p){ if(p.name) pageNames[p.name]=1; });
  if(!(stPagesCache||[]).length){
    try{ var sp=await sb.from('sales_pages').select('name'); (sp.data||[]).forEach(function(p){ if(p.name) pageNames[p.name]=1; }); }catch(e){}
  }
  all.forEach(function(r){ (r.tags||[]).forEach(function(t){ if(t.page) pageNames[t.page]=1; }); });
  var names=Object.keys(pageNames).sort();

  var dl=document.getElementById('ct-track-page-list');
  if(dl){ dl.innerHTML=names.map(function(n){ return '<option value="'+ctEsc(n)+'"></option>'; }).join(''); }

  var fp=document.getElementById('ct-track-filter-page');
  if(fp){ var cur=fp.value; fp.innerHTML='<option value="">All pages</option>'+names.map(function(n){ return '<option value="'+ctEsc(n)+'">'+ctEsc(n)+'</option>'; }).join(''); fp.value=cur; }

  // populate premium custom page dropdown
  var pm=document.getElementById('ct-dd-page-menu');
  if(pm){
    var curP=(fp&&fp.value)||'';
    var items='<div class="ct-dd-item'+(curP===''?' sel':'')+'" onclick="ctDdPick(\'ct-dd-page\',\'\',\'All pages\')"><svg class="ct-dd-tick" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>All pages</div>';
    items+=names.map(function(n){
      var web=ctPageKind(n)==='website';
      var dot=web?'var(--h-5b9dff)':'var(--h-facc15)';
      return '<div class="ct-dd-item'+(curP===n?' sel':'')+'" onclick="ctDdPick(\'ct-dd-page\',\''+ctEsc(n).replace(/'/g,"\\'")+'\',\''+ctEsc(n).replace(/'/g,"\\'")+'\')"><svg class="ct-dd-tick" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg><span class="ct-dd-sdot" style="background:'+dot+'"></span>'+ctEsc(n)+'</div>';
    }).join('');
    pm.innerHTML=items;
  }

  // if pending is empty (fresh form), auto-load preset
  if(!ctPendingTags.length) ctLoadPresetIntoForm();

  // archive tab count
  var at=document.getElementById('ct-archive-count');
  if(at) at.textContent=ctArchiveCache.length;

  renderCreativeTrack();
}

function ctTrackFiltered(){
  var q=(document.getElementById('ct-track-search')?.value||'').toLowerCase().trim();
  var fpage=document.getElementById('ct-track-filter-page')?.value||'';
  var fstat=document.getElementById('ct-track-filter-status')?.value||'';
  return ctTrackCache.filter(function(r){
    var tags=r.tags||[];
    if(fpage && !tags.some(function(t){ return t.page===fpage; })) return false;
    if(fstat && !tags.some(function(t){ return (t.status||'To Do')===fstat; })) return false;
    if(q){
      var hay=((r.title||'')+' '+(r.notes||'')+' '+tags.map(function(t){return t.page;}).join(' ')).toLowerCase();
      if(hay.indexOf(q)===-1) return false;
    }
    return true;
  });
}
function ctArchiveFiltered(){
  var q=(document.getElementById('ct-arch-search')?.value||'').toLowerCase().trim();
  return ctArchiveCache.filter(function(r){
    if(!q) return true;
    var hay=((r.title||'')+' '+(r.notes||'')+' '+(r.tags||[]).map(function(t){return t.page;}).join(' ')).toLowerCase();
    return hay.indexOf(q)!==-1;
  });
}

function ctTagStatusSelect(cid,ti,cur){
  return '<select class="ct-pstat form-select" style="font-size:10px;padding:4px 8px;width:auto;min-width:90px" onchange="updateCtTagStatus(\''+cid+'\','+ti+',this.value)">'
    +CT_STATUSES.map(function(s){ return '<option value="'+s+'"'+((cur||'To Do')===s?' selected':'')+'>'+s+'</option>'; }).join('')
    +'</select>';
}

// ---- VIEW SWITCH ----
function ctSetView(v){
  ctView=v;
  var ta=document.getElementById('ct-tab-active'), tb=document.getElementById('ct-tab-archive');
  var pa=document.getElementById('ct-panel-active'), pb=document.getElementById('ct-panel-archive');
  if(ta) ta.classList.toggle('active',v==='active');
  if(tb) tb.classList.toggle('active',v==='archive');
  if(pa) pa.style.display=v==='active'?'':'none';
  if(pb) pb.style.display=v==='archive'?'':'none';
  if(v==='archive') renderCreativeArchive();
}

function renderCreativeTrack(){
  var rows=ctTrackFiltered();
  var body=document.getElementById('ct-track-body');
  var badge=document.getElementById('ct-track-badge');
  var activeCount=ctTrackCache.length;
  if(badge){ badge.textContent=activeCount; badge.style.display=activeCount>0?'':'none'; }
  if(!body) return;

  if(!rows.length){ body.innerHTML='<div class="data-table"><div class="table-empty"><div class="table-empty-icon">'+CTIC.clap+'</div>Wala pang creative dito.</div></div>'; return; }

  body.innerHTML=rows.map(function(r){
    var tags=r.tags||[];
    var doneN=tags.filter(function(t){ return (t.status||'To Do')==='Done'; }).length;
    var pct=tags.length?Math.round(doneN/tags.length*100):0;
    var link=r.link
      ? '<a href="'+ctEsc(r.link)+'" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;gap:5px;color:var(--h-5b9dff);font-size:11px;text-decoration:none">'+CTIC.link+' Open link</a>'
      : '<span style="color:var(--text3);font-size:11px">no link</span>';

    var tagRows=tags.length
      ? tags.map(function(t,ti){
          var pub=(t.status||'To Do')==='Done'||(t.status||'To Do')==='Published';
          return '<div style="display:flex;align-items:center;gap:9px;padding:8px 10px;border-radius:9px;background:'+(pub?'rgba(var(--r-22c55e),0.05)':'var(--bg3)')+';border:0.5px solid '+(pub?'rgba(var(--r-22c55e),0.15)':'var(--border)')+';margin-bottom:5px">'
            +'<span style="width:8px;height:8px;border-radius:50%;background:'+ctTrackStatusColor(t.status)+';flex-shrink:0'+(pub?';box-shadow:0 0 7px rgba(var(--r-22c55e),0.5)':'')+'"></span>'
            +'<span style="flex:1;font-size:12px;font-weight:600">'+ctEsc(t.page)+'</span>'
            +ctKindTag(t.page)
            +ctTagStatusSelect(r.id,ti,t.status)
            +'<button onclick="deleteCtTag(\''+r.id+'\','+ti+')" class="ghost-btn" style="font-size:10px;padding:4px 7px;color:var(--red);border-color:rgba(var(--r-ef4444),0.2)">'+CTIC.x+'</button>'
            +'</div>';
        }).join('')
      : '<div style="font-size:11px;color:var(--text3);padding:8px 0">Walang page na naka-tag pa.</div>';

    var open=!!ctActiveExpanded[r.id];
    return '<div class="form-card ct-active-card'+(open?' open':'')+'" data-id="'+r.id+'" style="padding:0;margin-bottom:12px;overflow:hidden;transition:transform 0.7s cubic-bezier(.5,0,.2,1),opacity 0.7s ease,filter 0.5s ease,border-color 0.3s">'
      +'<div onclick="ctToggleActive(\''+r.id+'\')" style="padding:16px;cursor:pointer;display:flex;align-items:flex-start;justify-content:space-between;gap:10px">'
      +'<div style="display:flex;align-items:flex-start;gap:11px;flex:1;min-width:0">'
      +'<span class="ct-act-chev" style="display:grid;place-items:center;color:'+(open?'var(--yellow)':'var(--text3)')+';transition:transform 0.25s;transform:rotate('+(open?'90':'0')+'deg);margin-top:1px;flex-shrink:0">'+CTIC.chev+'</span>'
      +'<div style="min-width:0"><div class="row-name" style="font-size:13.5px;font-weight:700">'+ctEsc(r.title||'\u2014')+'</div>'
      +(r.notes?'<div class="row-sub" style="margin-top:2px">'+ctEsc(r.notes)+'</div>':'')
      +'<div style="margin-top:6px;display:flex;align-items:center;gap:10px;flex-wrap:wrap" onclick="event.stopPropagation()">'+link
      +(r.created_at?'<span style="font-size:10.5px;color:var(--text3);display:inline-flex;align-items:center;gap:4px"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>Added '+ctFmtDateTime(r.created_at)+'</span>':'')
      +'</div></div></div>'
      +'<div style="display:flex;align-items:center;gap:8px;flex-shrink:0">'
      +'<div style="width:70px;height:6px;border-radius:6px;background:rgba(var(--r-ffffff),0.07);overflow:hidden"><div style="height:100%;width:'+pct+'%;background:linear-gradient(90deg,var(--yellow),var(--green));border-radius:6px;transition:0.4s"></div></div>'
      +'<span style="font-size:10px;font-weight:700;padding:3px 9px;border-radius:20px;background:'+(pct===100?'rgba(var(--r-22c55e),0.12)':'rgba(var(--r-facc15),0.1)')+';color:'+(pct===100?'var(--green)':'var(--yellow)')+'">'+doneN+' / '+tags.length+' done</span>'
      +'<button onclick="event.stopPropagation();deleteCreativeTrack(\''+r.id+'\')" class="ghost-btn" style="font-size:10px;padding:4px 8px;color:var(--red);border-color:rgba(var(--r-ef4444),0.2)">'+CTIC.trash+'</button>'
      +'</div></div>'
      +'<div class="ct-act-body" style="max-height:'+(open?'2000px':'0')+';overflow:hidden;transition:max-height 0.4s cubic-bezier(.4,0,.2,1)">'
      +'<div style="padding:0 16px 16px">'
      +'<div style="font-size:9px;color:var(--text3);text-transform:uppercase;letter-spacing:0.08em;margin-bottom:8px;padding-top:2px">Pages ('+tags.length+') \u2014 per-page status</div>'
      +tagRows
      +'<div style="margin-top:8px"><input class="form-input" style="font-size:11px;padding:8px 10px" list="ct-track-page-list" placeholder="+ add page (Enter)" onkeydown="ctAddTagKey(event,\''+r.id+'\')"></div>'
      +'<div style="margin-top:10px;padding-top:10px;border-top:0.5px solid var(--border);font-size:11px;color:var(--text3)">Auto-archive kapag lahat ng pages Done na.</div>'
      +'</div></div>'
      +'</div>';
  }).join('');
}

// ---- ARCHIVE render (expandable) ----
function renderCreativeArchive(){
  var body=document.getElementById('ct-archive-body');
  if(!body) return;
  var rows=ctArchiveFiltered();
  var cnt=document.getElementById('ct-archive-count');
  if(cnt) cnt.textContent=ctArchiveCache.length;

  if(!rows.length){ body.innerHTML='<div class="data-table"><div class="table-empty"><div class="table-empty-icon">'+CTIC.archive+'</div>Wala pang naka-archive.</div></div>'; return; }

  body.innerHTML=rows.map(function(r){
    var tags=r.tags||[];
    var web=tags.filter(function(t){return ctPageKind(t.page)==='website';}).length;
    var msg=tags.length-web;
    var open=!!ctExpanded[r.id];
    var dt=r.archived_at?new Date(r.archived_at):(r.created_at?new Date(r.created_at):null);
    var dstr=dt?dt.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}):'';
    var link=r.link?'<button class="icon-btn2" title="Open link" onclick="event.stopPropagation();window.open(\''+ctEsc(r.link)+'\',\'_blank\')">'+CTIC.link+'</button>':'';

    var pageRows=tags.map(function(t){
      var pub=(t.status||'To Do')==='Done'||(t.status||'To Do')==='Published';
      return '<div style="display:flex;align-items:center;gap:10px;padding:7px 11px;border-radius:8px;background:var(--bg3);border:0.5px solid var(--border);margin-bottom:5px">'
        +'<span style="width:7px;height:7px;border-radius:50%;background:'+ctTrackStatusColor(t.status)+(pub?';box-shadow:0 0 6px rgba(var(--r-22c55e),0.5)':'')+'"></span>'
        +'<span style="flex:1;font-size:12px;font-weight:600">'+ctEsc(t.page)+'</span>'
        +ctKindTag(t.page)
        +'<span style="font-size:10px;font-weight:700;color:'+ctTrackStatusColor(t.status)+';display:flex;align-items:center;gap:4px">'+(pub?CTIC.check:'')+ctEsc(t.status||'To Do')+'</span>'
        +'</div>';
    }).join('');

    return '<div class="ct-arch-card'+(open?' open':'')+'" data-id="'+r.id+'" style="background:var(--bg2);border:0.5px solid '+(open?'var(--border2)':'var(--border)')+';border-radius:12px;margin-bottom:10px;overflow:hidden;transition:border-color 0.2s">'
      +'<div onclick="ctToggleArch(\''+r.id+'\')" style="padding:14px 16px;display:flex;align-items:center;justify-content:space-between;gap:12px;cursor:pointer">'
      +'<div style="display:flex;align-items:center;gap:12px">'
      +'<span class="ct-arch-chev" style="display:grid;place-items:center;color:'+(open?'var(--yellow)':'var(--text3)')+';transition:transform 0.25s;transform:rotate('+(open?'90':'0')+'deg)">'+CTIC.chev+'</span>'
      +'<div><div style="font-size:14px;font-weight:600">'+ctEsc(r.title||'\u2014')+'</div>'
      +'<div style="font-size:12px;color:var(--text3);display:flex;align-items:center;gap:8px;margin-top:2px">'+tags.length+' pages \u00b7 archived '+dstr
      +' <span style="background:rgba(var(--r-5b9dff),0.1);color:var(--h-5b9dff);padding:1px 6px;border-radius:4px;font-size:10px;font-weight:700">'+web+' web</span>'
      +' <span style="background:rgba(var(--r-facc15),0.12);color:var(--h-facc15);padding:1px 6px;border-radius:4px;font-size:10px;font-weight:700">'+msg+' msg</span></div></div>'
      +'</div>'
      +'<div style="display:flex;gap:8px;align-items:center">'
      +'<span style="font-size:10px;font-weight:700;color:var(--green);background:rgba(var(--r-22c55e),0.1);padding:3px 10px;border-radius:20px;text-transform:uppercase;letter-spacing:0.04em;display:inline-flex;align-items:center;gap:4px">'+CTIC.check+'Done</span>'
      +link
      +'<button class="icon-btn2 ok" title="Restore to Active" onclick="event.stopPropagation();ctRestore(\''+r.id+'\')">'+CTIC.restore+'</button>'
      +'<button class="icon-btn2 danger" title="Delete" onclick="event.stopPropagation();deleteCreativeTrack(\''+r.id+'\',true)">'+CTIC.trash+'</button>'
      +'</div></div>'
      +'<div class="ct-arch-body" style="max-height:'+(open?'640px':'0')+';overflow:hidden;transition:max-height 0.35s cubic-bezier(.4,0,.2,1)">'
      +'<div style="padding:4px 16px 16px;border-top:0.5px solid var(--border)">'
      +'<div style="display:flex;gap:18px;padding:12px 2px;font-size:12px;color:var(--text3);flex-wrap:wrap"><span>Total: <b style="color:var(--text)">'+tags.length+'</b></span><span>Completed: <b style="color:var(--green)">'+tags.length+' / '+tags.length+'</b></span>'+(r.created_at?'<span>Added: <b style="color:var(--text)">'+ctFmtDateTime(r.created_at)+'</b></span>':'')+(r.notes?'<span>Notes: <b style="color:var(--text)">'+ctEsc(r.notes)+'</b></span>':'')+'</div>'
      +pageRows
      +'</div></div>'
      +'</div>';
  }).join('');
}
function ctToggleArch(id){ ctExpanded[id]=!ctExpanded[id]; renderCreativeArchive(); }
function ctToggleActive(id){
  ctActiveExpanded[id]=!ctActiveExpanded[id];
  var card=document.querySelector('.ct-active-card[data-id="'+id+'"]');
  if(!card) return;
  var open=ctActiveExpanded[id];
  var body=card.querySelector('.ct-act-body');
  var chev=card.querySelector('.ct-act-chev');
  if(body) body.style.maxHeight=open?'2000px':'0';
  if(chev){ chev.style.transform='rotate('+(open?'90':'0')+'deg)'; chev.style.color=open?'var(--yellow)':'var(--text3)'; }
  card.classList.toggle('open',open);
}

// ---- premium filter dropdowns ----
function ctDdToggle(id,e){
  if(e) e.stopPropagation();
  var dd=document.getElementById(id);
  if(!dd) return;
  var wasOpen=dd.classList.contains('open');
  document.querySelectorAll('.ct-dd.open').forEach(function(d){ d.classList.remove('open'); });
  if(!wasOpen) dd.classList.add('open');
}
function ctDdPick(id,value,label){
  var dd=document.getElementById(id);
  if(!dd) return;
  dd.setAttribute('data-value',value);
  var lbl=dd.querySelector('.ct-dd-label');
  if(lbl) lbl.textContent=label;
  dd.classList.remove('open');
  // sync sa hidden native select para gumana yung existing filter logic
  var nativeId=id==='ct-dd-page'?'ct-track-filter-page':'ct-track-filter-status';
  var nat=document.getElementById(nativeId);
  if(nat){ nat.value=value; }
  // re-mark selected item (status menu is static; page menu re-renders on load)
  dd.querySelectorAll('.ct-dd-item').forEach(function(it){
    it.classList.toggle('sel', it.textContent.trim()===label.trim());
  });
  renderCreativeTrack();
}
// close on outside click
document.addEventListener('click',function(e){
  if(!e.target.closest('.ct-dd')) document.querySelectorAll('.ct-dd.open').forEach(function(d){ d.classList.remove('open'); });
});

async function saveCreativeTrack(){
  var title=document.getElementById('ct-track-title')?.value?.trim();
  if(!title){ showNotif('Creative title is required','error'); return; }
  var leftover=document.getElementById('ct-chipinput')?.value?.trim();
  if(leftover && ctPendingTags.indexOf(leftover)===-1){ ctPendingTags.push(leftover); }
  var tags=ctPendingTags.map(function(p){ return {page:p,status:'To Do'}; });
  var payload={
    title:title,
    link:document.getElementById('ct-track-link')?.value?.trim()||null,
    notes:document.getElementById('ct-track-notes')?.value?.trim()||null,
    tags:tags,
    archived:false,
    created_by:currentUser?.id,
    created_by_name:document.getElementById('user-name-display')?.textContent||currentUser?.email||''
  };
  var btn=document.getElementById('ct-track-save-btn');
  if(btn){btn.disabled=true;btn.textContent='Adding...';}
  var{error}=await sb.from('creatives_tracking').insert(payload);
  if(btn){btn.disabled=false;btn.textContent='Add creative';}
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  showNotif('Creative added! \u2713','success');
  ['ct-track-title','ct-track-link','ct-track-notes'].forEach(function(id){var el=document.getElementById(id);if(el)el.value='';});
  var ci=document.getElementById('ct-chipinput'); if(ci)ci.value='';
  ctLoadPresetIntoForm();   // reload preset for the next creative
  loadCreativeTrack();
}

async function ctAddTagKey(e,cid){
  if(e.key!=='Enter') return;
  e.preventDefault();
  var v=e.target.value.trim();
  if(!v) return;
  var r=ctTrackCache.find(function(x){ return x.id===cid; });
  if(!r) return;
  if(!Array.isArray(r.tags)) r.tags=[];
  if(r.tags.some(function(t){ return t.page===v; })){ showNotif('Naka-tag na yang page','error'); return; }
  r.tags.push({page:v,status:'To Do'});
  var{error}=await sb.from('creatives_tracking').update({tags:r.tags,updated_at:new Date().toISOString()}).eq('id',cid);
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  loadCreativeTrack();
}

async function updateCtTagStatus(cid,ti,status){
  var r=ctTrackCache.find(function(x){ return x.id===cid; });
  if(!r||!r.tags[ti]) return;
  r.tags[ti].status=status;
  var{error}=await sb.from('creatives_tracking').update({tags:r.tags,updated_at:new Date().toISOString()}).eq('id',cid);
  if(error){ showNotif('Error: '+error.message,'error'); return; }

  // AUTO-ARCHIVE check: lahat ng pages Published na?
  if(ctIsComplete(r)){
    ctAnimateArchive(cid);
    var{error:e2}=await sb.from('creatives_tracking').update({archived:true,archived_at:new Date().toISOString()}).eq('id',cid);
    if(e2){ showNotif('Error archiving: '+e2.message,'error'); loadCreativeTrack(); return; }
    setTimeout(function(){
      showNotif('Auto-archived: lahat ng pages Published na \u2713','success');
      loadCreativeTrack();
    },1400);
    return;
  }
  showNotif('Status updated','success');
  renderCreativeTrack();
}

// slide-right + fade animation bago mag-reload
function ctAnimateArchive(cid){
  var el=document.querySelector('.ct-active-card[data-id="'+cid+'"]');
  if(!el) return;
  el.style.borderColor='var(--green)';
  el.style.boxShadow='0 0 0 1px var(--green),0 0 24px rgba(var(--r-22c55e),0.25)';
  setTimeout(function(){
    el.style.transform='translateX(120%) scale(0.96)';
    el.style.opacity='0';
    el.style.filter='blur(3px)';
  },400);
}

async function ctRestore(id){
  var{error}=await sb.from('creatives_tracking').update({archived:false,archived_at:null,updated_at:new Date().toISOString()}).eq('id',id);
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  showNotif('Restored to Active','success');
  delete ctExpanded[id];
  loadCreativeTrack();
}

async function deleteCtTag(cid,ti){
  var r=ctTrackCache.find(function(x){ return x.id===cid; });
  if(!r) return;
  r.tags.splice(ti,1);
  var{error}=await sb.from('creatives_tracking').update({tags:r.tags,updated_at:new Date().toISOString()}).eq('id',cid);
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  loadCreativeTrack();
}

async function deleteCreativeTrack(id,fromArchive){
  if(!confirm('Delete this creative?'))return;
  var{error}=await sb.from('creatives_tracking').delete().eq('id',id);
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  showNotif('Deleted','success');
  if(fromArchive) delete ctExpanded[id];
  loadCreativeTrack();
}

// ============================================================
// MANAGE PRESET PAGES (modal)
// ============================================================
function ctOpenManage(){
  var ov=document.getElementById('ct-manage-overlay');
  if(ov){ ov.style.display='flex'; ctRenderManage(); }
}
function ctCloseManage(){
  var ov=document.getElementById('ct-manage-overlay');
  if(ov) ov.style.display='none';
}
function ctRenderManage(){
  var list=document.getElementById('ct-manage-list');
  if(!list) return;
  var rows=ctPresetCache.slice().sort(function(a,b){return (a.sort||0)-(b.sort||0);});
  if(!rows.length){ list.innerHTML='<div style="font-size:12px;color:var(--text3);padding:12px;text-align:center">Wala pang preset page. Mag-add sa baba.</div>'; return; }
  list.innerHTML=rows.map(function(p){
    var web=p.kind==='website';
    var dot=web?'var(--h-5b9dff)':'var(--h-facc15)';
    return '<div style="display:flex;align-items:center;gap:10px;background:var(--bg3);border:0.5px solid var(--border);border-radius:9px;padding:9px 12px;margin-bottom:6px">'
      +'<span style="width:7px;height:7px;border-radius:50%;background:'+dot+'"></span>'
      +'<span style="flex:1;font-size:13px;font-weight:600">'+ctEsc(p.name)+'</span>'
      +'<span style="font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;padding:2px 6px;border-radius:4px;background:'+(web?'rgba(var(--r-5b9dff),0.1)':'rgba(var(--r-facc15),0.12)')+';color:'+dot+'">'+(web?'Website':'Messaging')+'</span>'
      +'<button onclick="ctDelPreset(\''+p.id+'\')" class="ghost-btn" style="font-size:10px;padding:4px 7px;color:var(--red);border-color:rgba(var(--r-ef4444),0.2)">'+CTIC.x+'</button>'
      +'</div>';
  }).join('');
}
function ctManageKey(e){
  if(e.key!=='Enter') return;
  e.preventDefault();
  var v=e.target.value.trim();
  if(!v) return;
  e.target.value='';
  ctAddPreset(v);
}
async function ctAddPreset(name){
  if(ctPresetCache.some(function(p){return p.name.toLowerCase()===name.toLowerCase();})){ showNotif('Nasa preset na yan','error'); return; }
  var kind=ctIsWebsite(name)?'website':'messaging';
  var sort=(ctPresetCache.reduce(function(m,p){return Math.max(m,p.sort||0);},0))+1;
  var{data,error}=await sb.from('ct_preset_pages').insert({name:name,kind:kind,sort:sort}).select();
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  if(data&&data[0]) ctPresetCache.push(data[0]);
  ctRenderManage();
  showNotif('Added sa preset \u2713','success');
}
async function ctDelPreset(id){
  var{error}=await sb.from('ct_preset_pages').delete().eq('id',id);
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  ctPresetCache=ctPresetCache.filter(function(p){return p.id!==id;});
  ctRenderManage();
}
// after closing manage, re-load preset into form kung fresh pa
function ctSaveManage(){
  ctCloseManage();
  // refresh datalist + counter
  if(ctPendingTags.length===0 || confirm('I-reload ang updated preset pages sa Add Creative form?')){
    ctLoadPresetIntoForm();
  }
  showNotif('Preset saved','success');
}



// ============================================================
// CLIENT ONBOARDING
// ============================================================
var clientOnbCache=[];
var clientLoginEmails=[];
var obTmpSteps=[];   // [{label, done}]
var obTmpFiles=[];   // [{label, url}]
var OB_DEFAULT_STEPS=['Contract signed','Down payment received','Assets / materials received','Kickoff call done','Campaign live'];
var OB_CATEGORIES=[
  {key:'contract', label:'Contract / Agreement', icon:'📄'},
  {key:'invoice',  label:'Invoice / Payment', icon:'💰'},
  {key:'brief',    label:'Brand Guidelines / Brief', icon:'📋'},
  {key:'assets',   label:'Brand Assets (logo, photos)', icon:'🎨'},
  {key:'meeting',  label:'Meeting Notes / Recordings', icon:'📞'},
  {key:'other',    label:'Other', icon:'📎'}
];
function obCatMeta(k){ for(var i=0;i<OB_CATEGORIES.length;i++){ if(OB_CATEGORIES[i].key===k) return OB_CATEGORIES[i]; } return {key:k,label:k,icon:'📎'}; }

// ---------- ADMIN ----------
async function loadClientOnb(){
  if(currentUserRole!=='admin'){ showNotif('Admin only!','error'); showPage('dashboard'); return; }
  // Load client login accounts (para sa email matching helper)
  try{
    var{data:profs}=await sb.from('profiles').select('email,role').eq('role','client');
    clientLoginEmails=(profs||[]).map(function(p){return (p.email||'').toLowerCase().trim();}).filter(Boolean);
  }catch(e){ clientLoginEmails=[]; }
  var{data,error}=await sb.from('clients_onboarding').select('*').order('created_at',{ascending:false});
  if(error){ showNotif('Error loading clients: '+error.message,'error'); clientOnbCache=[]; }
  else { clientOnbCache=(data||[]).map(function(c){ if(!Array.isArray(c.steps))c.steps=[]; if(!Array.isArray(c.files))c.files=[]; return c; }); }
  renderClientOnb();
}

function obProgress(c){
  var s=c.steps||[];
  if(!s.length) return 0;
  return Math.round(s.filter(function(x){return x.done;}).length / s.length * 100);
}

function renderClientOnb(){
  var q=(document.getElementById('ob-search')?.value||'').toLowerCase().trim();
  var f=document.getElementById('ob-filter')?.value||'';
  var rows=clientOnbCache.filter(function(c){
    var p=obProgress(c);
    if(f==='active' && p>=100) return false;
    if(f==='done' && p<100) return false;
    if(q){ var hay=((c.name||'')+' '+(c.email||'')+' '+(c.contact||'')+' '+(c.package||'')).toLowerCase(); if(hay.indexOf(q)===-1) return false; }
    return true;
  });
  var body=document.getElementById('ob-body');
  if(!body) return;
  if(!rows.length){ body.innerHTML='<div class="data-table"><div class="table-empty"><div class="table-empty-icon">\ud83e\udd1d</div>Wala pang client. Click "+ New client".</div></div>'; return; }
  body.innerHTML=rows.map(function(c){
    var p=obProgress(c);
    var doneCount=(c.steps||[]).filter(function(x){return x.done;}).length;
    var pill=p>=100
      ? '<span style="font-size:10px;font-weight:600;padding:2px 8px;border-radius:999px;background:rgba(var(--r-22c55e),0.12);color:var(--h-22c55e);border:0.5px solid rgba(var(--r-22c55e),0.3)">\u2713 Onboarded</span>'
      : '<span style="font-size:10px;font-weight:600;padding:2px 8px;border-radius:999px;background:rgba(var(--r-f59e0b),0.12);color:var(--amber);border:0.5px solid rgba(var(--r-f59e0b),0.3)">In progress</span>';
    return '<div class="form-card" style="padding:14px;margin-bottom:10px;cursor:pointer" onclick="openClientOnbModal(\''+c.id+'\')">'
      +'<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px">'
      +'<div><div class="row-name" style="font-size:13px;font-weight:600">'+ctEsc(c.name||'\u2014')+'</div>'
      +'<div class="row-sub" style="margin-top:2px">'+ctEsc(c.email||'no email')+(c.package?' \u00b7 '+ctEsc(c.package):'')+'</div></div>'
      +pill+'</div>'
      +'<div style="display:flex;align-items:center;gap:10px">'
      +'<div class="ob-progress-bar" style="flex:1"><div class="ob-progress-fill" style="width:'+p+'%"></div></div>'
      +'<span style="font-size:11px;color:var(--text3);white-space:nowrap">'+doneCount+'/'+(c.steps||[]).length+' \u00b7 '+p+'%</span>'
      +'</div>'
      +((c.files||[]).length?'<div style="font-size:10px;color:var(--text3);margin-top:8px">\ud83d\udcce '+(c.files||[]).length+' file(s)</div>':'')
      +'</div>';
  }).join('');
}

// ---- modal (add/edit) ----
function obCheckEmailMatch(){
  var box=document.getElementById('ob-email-match');
  if(!box) return;
  var email=(document.getElementById('ob-email')?.value||'').toLowerCase().trim();
  if(!email){
    // walang laman: ipakita available login emails para makapili
    if(clientLoginEmails.length){
      box.innerHTML='<span style="color:var(--text3)">Client login accounts: </span>'+clientLoginEmails.map(function(e){
        return '<button type="button" onclick="obPickEmail(\''+e.replace(/'/g,"")+'\')" class="ghost-btn" style="font-size:10px;padding:2px 7px;margin:2px 3px 0 0">'+ctEsc(e)+'</button>';
      }).join('');
    } else { box.innerHTML=''; }
    return;
  }
  if(clientLoginEmails.indexOf(email)>=0){
    box.innerHTML='<span style="color:var(--h-22c55e)">\u2713 May katugmang login account. Makikita ni client ang dashboard.</span>';
  } else {
    box.innerHTML='<span style="color:var(--h-f59e0b)">\u26a0 Walang login account na tugma sa email na ito.</span>'
      +(clientLoginEmails.length?'<br><span style="color:var(--text3)">Available: </span>'+clientLoginEmails.map(function(e){
        return '<button type="button" onclick="obPickEmail(\''+e.replace(/'/g,"")+'\')" class="ghost-btn" style="font-size:10px;padding:2px 7px;margin:2px 3px 0 0">'+ctEsc(e)+'</button>';
      }).join(''):'');
  }
}
function obPickEmail(e){
  var el=document.getElementById('ob-email'); if(el){ el.value=e; obCheckEmailMatch(); }
}

function openClientOnbModal(id){
  obTmpSteps=[]; obTmpFiles=[];
  var editId=document.getElementById('ob-edit-id');
  var delBtn=document.getElementById('ob-del-btn');
  var title=document.getElementById('ob-modal-title');
  if(id){
    var c=clientOnbCache.find(function(x){return x.id===id;});
    if(!c){ showNotif('Not found','error'); return; }
    editId.value=c.id;
    title.textContent='\ud83e\udd1d '+(c.name||'Edit client');
    document.getElementById('ob-name').value=c.name||'';
    document.getElementById('ob-email').value=c.email||'';
    document.getElementById('ob-contact').value=c.contact||'';
    document.getElementById('ob-phone').value=c.phone||'';
    document.getElementById('ob-package').value=c.package||'';
    document.getElementById('ob-start').value=c.start_date||'';
    document.getElementById('ob-notes').value=c.notes||'';
    obTmpSteps=JSON.parse(JSON.stringify(c.steps||[]));
    obTmpFiles=JSON.parse(JSON.stringify(c.files||[]));
    delBtn.style.display='';
    obRenderAccessControls(c);
  } else {
    editId.value='';
    title.textContent='\ud83e\udd1d New client';
    ['ob-name','ob-email','ob-contact','ob-phone','ob-package','ob-start','ob-notes'].forEach(function(k){var el=document.getElementById(k);if(el)el.value='';});
    obTmpSteps=OB_DEFAULT_STEPS.map(function(s){return {label:s,done:false};});
    obTmpFiles=[];
    delBtn.style.display='none';
    var pf=document.getElementById('ob-password'); if(pf) pf.value='';
    var ac=document.getElementById('ob-access-controls'); if(ac){ ac.style.display='none'; ac.innerHTML=''; }
    var pfield=document.getElementById('ob-pass-field'); if(pfield) pfield.style.display='';
  }
  obRenderStepsEdit(); obRenderFilesEdit();
  document.getElementById('client-onb-modal').classList.add('open');
  obCheckEmailMatch();
}
function closeClientOnbModal(){ document.getElementById('client-onb-modal').classList.remove('open'); }

function obRenderStepsEdit(){
  var el=document.getElementById('ob-steps-edit'); if(!el) return;
  el.innerHTML=obTmpSteps.map(function(s,i){
    if(!Array.isArray(s.files)) s.files=[];
    var attachList=s.files.map(function(f,fi){
      return '<div style="display:flex;align-items:center;gap:6px;padding:3px 0 3px 30px">'
        +'<span style="flex:1;font-size:11px;color:var(--text2)">📎 '+ctEsc(f.label||f.url)+'</span>'
        +'<button class="ghost-btn" onclick="obDelStepFile('+i+','+fi+')" style="font-size:9px;padding:1px 5px;color:var(--red);border-color:rgba(var(--r-ef4444),0.2)">\u2715</button>'
        +'</div>';
    }).join('');
    return '<div style="border-bottom:0.5px solid var(--border);padding:4px 0">'
      +'<div class="ob-step" style="border:0;padding:6px 0">'
      +'<div class="ob-check'+(s.done?' done':'')+'" onclick="obToggleStep('+i+')">'+(s.done?'\u2713':'')+'</div>'
      +'<span style="flex:1;font-size:12.5px'+(s.done?';color:var(--text3);text-decoration:line-through':'')+'">'+ctEsc(s.label)+'</span>'
      +'<button class="ghost-btn" onclick="obAddStepFilePrompt('+i+')" style="font-size:10px;padding:2px 6px">📎 Attach</button>'
      +'<button class="ghost-btn" onclick="obDelStep('+i+')" style="font-size:10px;padding:2px 6px;color:var(--red);border-color:rgba(var(--r-ef4444),0.2)">\u2715</button>'
      +'</div>'
      +attachList
      +'</div>';
  }).join('')||'<div style="font-size:11px;color:var(--text3);padding:6px 0">Walang step pa.</div>';
}
function obToggleStep(i){ obTmpSteps[i].done=!obTmpSteps[i].done; obRenderStepsEdit(); }
function obDelStep(i){ obTmpSteps.splice(i,1); obRenderStepsEdit(); }
function obDelStepFile(i,fi){ if(obTmpSteps[i]&&obTmpSteps[i].files){ obTmpSteps[i].files.splice(fi,1); obRenderStepsEdit(); } }

// Attach to a step: link or file upload
function obAddStepFilePrompt(i){
  obStepAttachIndex=i;
  document.getElementById('ob-steplink-modal').classList.add('open');
}
var obStepAttachIndex=null;

async function obHandleStepFileUpload(input){
  var file=input.files && input.files[0];
  var i=obStepAttachIndex;
  input.value='';
  if(!file || i===null || !obTmpSteps[i]) return;
  if(!Array.isArray(obTmpSteps[i].files)) obTmpSteps[i].files=[];
  showNotif('Uploading '+file.name+'...','success');
  try{
    var ext=(file.name.split('.').pop()||'bin').toLowerCase();
    var path='client-onboarding/steps/'+Date.now()+'-'+Math.random().toString(36).slice(2,8)+'.'+ext;
    var upl=await sb.storage.from(STORAGE_BUCKET).upload(path,file,{contentType:file.type||'application/octet-stream',upsert:true});
    if(upl.error) throw upl.error;
    var urlData=sb.storage.from(STORAGE_BUCKET).getPublicUrl(path);
    var publicUrl=urlData?.data?.publicUrl;
    if(!publicUrl) throw new Error('No public URL');
    obTmpSteps[i].files.push({label:file.name,url:publicUrl,uploaded:true});
    obRenderStepsEdit();
    showNotif('Attached! \u2713','success');
  }catch(e){ showNotif('Upload error: '+(e.message||e),'error'); }
}

function obAddStepLink(){
  var i=obStepAttachIndex;
  var url=(document.getElementById('ob-steplink-url')?.value||'').trim();
  var label=(document.getElementById('ob-steplink-label')?.value||'').trim();
  if(i===null || !obTmpSteps[i]){ showNotif('Pumili muna ng step','error'); return; }
  if(!url){ showNotif('Link required','error'); return; }
  if(!Array.isArray(obTmpSteps[i].files)) obTmpSteps[i].files=[];
  obTmpSteps[i].files.push({label:label||url,url:url});
  document.getElementById('ob-steplink-url').value='';
  document.getElementById('ob-steplink-label').value='';
  document.getElementById('ob-steplink-modal').classList.remove('open');
  obRenderStepsEdit();
}
function obAddStep(){
  var inp=document.getElementById('ob-newstep');
  var v=inp.value.trim(); if(!v) return;
  obTmpSteps.push({label:v,done:false}); inp.value=''; obRenderStepsEdit();
}

function obRenderFilesEdit(){
  var el=document.getElementById('ob-files-edit'); if(!el) return;
  // populate category dropdown once
  var sel=document.getElementById('ob-file-cat');
  if(sel && !sel.options.length){ sel.innerHTML=OB_CATEGORIES.map(function(c){ return '<option value="'+c.key+'">'+c.label+'</option>'; }).join(''); }
  if(!obTmpFiles.length){ el.innerHTML='<div style="font-size:11px;color:var(--text3);padding:6px 0">Walang material pa. Pumili ng category, add ng link.</div>'; return; }
  // group by category
  var groups={};
  obTmpFiles.forEach(function(f,i){ var k=f.cat||'other'; (groups[k]=groups[k]||[]).push({f:f,i:i}); });
  var html='';
  OB_CATEGORIES.forEach(function(cat){
    var items=groups[cat.key]; if(!items||!items.length) return;
    html+='<div style="margin-top:10px"><div style="font-size:10px;font-weight:600;color:var(--text2);text-transform:uppercase;letter-spacing:0.06em;margin-bottom:2px">'+cat.icon+' '+cat.label+'</div>';
    html+=items.map(function(it){
      var upTag=it.f.uploaded?' <span style="font-size:9px;color:var(--h-34d399);border:0.5px solid rgba(var(--r-34d399),0.3);border-radius:4px;padding:0 4px">uploaded</span>':' <span style="font-size:9px;color:var(--text3);border:0.5px solid var(--border2);border-radius:4px;padding:0 4px">link</span>';
      return '<div class="ob-step"><span style="flex:1;font-size:12px"><a href="'+ctEsc(it.f.url)+'" target="_blank" rel="noopener" style="color:var(--accent,var(--h-378add));text-decoration:none">'+ctEsc(it.f.label||it.f.url)+'</a>'+upTag+'</span>'
        +'<button class="ghost-btn" onclick="obDelFile('+it.i+')" style="font-size:10px;padding:2px 6px;color:var(--red);border-color:rgba(var(--r-ef4444),0.2)">\u2715</button></div>';
    }).join('');
    html+='</div>';
  });
  el.innerHTML=html;
}
function obDelFile(i){ obTmpFiles.splice(i,1); obRenderFilesEdit(); }
function obAddFile(){
  var cat=document.getElementById('ob-file-cat').value||'other';
  var l=document.getElementById('ob-file-label').value.trim();
  var u=document.getElementById('ob-file-url').value.trim();
  if(!u){ showNotif('Link required','error'); return; }
  obTmpFiles.push({cat:cat,label:l||u,url:u});
  document.getElementById('ob-file-label').value=''; document.getElementById('ob-file-url').value='';
  obRenderFilesEdit();
}

async function obUploadFile(input){
  var file=input.files && input.files[0];
  if(!file) return;
  var cat=document.getElementById('ob-file-cat').value||'other';
  var lbl=document.getElementById('ob-file-label').value.trim()||file.name;
  var status=document.getElementById('ob-upload-status');
  var btn=document.getElementById('ob-upload-btn');
  if(btn) btn.disabled=true;
  if(status) status.textContent='Uploading... ('+Math.round(file.size/1024)+'KB)';
  try{
    var ext=(file.name.split('.').pop()||'bin').toLowerCase();
    var path='client-onboarding/'+Date.now()+'-'+Math.random().toString(36).slice(2,8)+'.'+ext;
    var upl=await sb.storage.from(STORAGE_BUCKET).upload(path,file,{contentType:file.type||'application/octet-stream',upsert:true});
    if(upl.error) throw upl.error;
    var urlData=sb.storage.from(STORAGE_BUCKET).getPublicUrl(path);
    var publicUrl=urlData?.data?.publicUrl;
    if(!publicUrl) throw new Error('No public URL');
    obTmpFiles.push({cat:cat,label:lbl,url:publicUrl,uploaded:true});
    document.getElementById('ob-file-label').value='';
    if(status) status.textContent='\u2713 Uploaded';
    setTimeout(function(){ if(status) status.textContent=''; },2500);
    obRenderFilesEdit();
  }catch(e){
    if(status) status.textContent='';
    showNotif('Upload error: '+(e.message||e),'error');
  }
  if(btn) btn.disabled=false;
  input.value='';
}

async function saveClientOnb(){
  var name=document.getElementById('ob-name').value.trim();
  var email=document.getElementById('ob-email').value.trim().toLowerCase();
  if(!name){ showNotif('Client name required','error'); return; }
  if(!email){ showNotif('Login email required','error'); return; }
  var payload={
    name:name, email:email,
    contact:document.getElementById('ob-contact').value.trim()||null,
    phone:document.getElementById('ob-phone').value.trim()||null,
    package:document.getElementById('ob-package').value.trim()||null,
    start_date:document.getElementById('ob-start').value||null,
    notes:document.getElementById('ob-notes').value.trim()||null,
    steps:obTmpSteps, files:obTmpFiles,
    updated_at:new Date().toISOString()
  };
  var editId=document.getElementById('ob-edit-id').value;
  var btn=document.getElementById('ob-save-btn');
  if(btn){btn.disabled=true;btn.textContent='Saving...';}
  var error;
  if(editId){
    var r=await sb.from('clients_onboarding').update(payload).eq('id',editId); error=r.error;
  } else {
    payload.created_by=currentUser?.id;
    var r2=await sb.from('clients_onboarding').insert(payload); error=r2.error;
  }
  if(error){ if(btn){btn.disabled=false;btn.textContent='Save client';} showNotif('Error: '+error.message,'error'); return; }

  // Bagong client + may password? Gumawa ng login account (client-side, walang endpoint).
  var pwd=(document.getElementById('ob-password')?.value||'').trim();
  if(!editId && pwd){
    if(pwd.length<6){ showNotif('Onboarding saved, pero password kulang (min 6). Wala pang account.','error'); }
    else{
      if(btn) btn.textContent='Creating account...';
      var acc=await obCreateClientAccount(email,pwd,name);
      if(acc && acc.ok){
        if(acc.needConfirm){
          showNotif('Account created! PERO kailangan mag-confirm ng email muna si client bago makapasok. I-off ang "Confirm email" sa Supabase para diretso na.','success');
        } else if(acc.warn){
          showNotif(acc.warn,'error');
        } else {
          showNotif('Client + login account created! Ibigay mo email+password sa client. \u2713','success');
        }
      } else {
        showNotif('Account error: '+((acc&&acc.error)||'unknown'),'error');
      }
    }
  } else {
    showNotif('Saved! \u2713','success');
  }
  if(btn){btn.disabled=false;btn.textContent='Save client';}
  closeClientOnbModal();
  loadClientOnb();
}

// ---- CLIENT-SIDE account creation (no endpoint, zero cost) ----
// Gumagamit ng HIWALAY na Supabase client instance para HINDI masira ang admin session.
var _obAuthClient=null;
function obGetAuthClient(){
  if(!_obAuthClient){
    _obAuthClient=createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth:{ persistSession:false, autoRefreshToken:false, storageKey:'ob-temp-auth' }
    });
  }
  return _obAuthClient;
}

async function obCreateClientAccount(email, password, name){
  try{
    var tmp=obGetAuthClient();
    var{data,error}=await tmp.auth.signUp({
      email:email, password:password,
      options:{ data:{ name:name||'', role:'client' } }
    });
    if(error){
      try{ await tmp.auth.signOut(); }catch(e){}
      return {error:error.message};
    }
    var newId=data?.user?.id||null;
    // Kung na-signup pero walang session at may identities na 0 = existing na yung email
    if(data && data.user && Array.isArray(data.user.identities) && data.user.identities.length===0){
      try{ await tmp.auth.signOut(); }catch(e){}
      return {error:'May account na ang email na ito. Gumamit ng ibang email o i-check sa Supabase.'};
    }
    try{ await tmp.auth.signOut(); }catch(e){}
    // set role=client sa profiles
    if(newId){
      var upErr=null;
      try{
        var r=await sb.from('profiles').upsert({ id:newId, email:email, name:name||email, role:'client' }, { onConflict:'id' });
        upErr=r.error;
      }catch(e){ upErr=e; }
      if(upErr){ return {ok:true, user_id:newId, warn:'Account created pero role setup failed: '+(upErr.message||upErr)}; }
    }
    // Check kung kailangan pa ng email confirmation
    var needConfirm = data && data.user && !data.session && !data.user.confirmed_at && !data.user.email_confirmed_at;
    return {ok:true, user_id:newId, needConfirm:needConfirm};
  }catch(e){ return {error:e.message||String(e)}; }
}

function obGenPassword(){
  var chars='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  var p=''; for(var i=0;i<10;i++){ p+=chars.charAt(Math.floor(Math.random()*chars.length)); }
  var el=document.getElementById('ob-password'); if(el){ el.value=p; el.focus(); }
}

// ---- access controls (existing client) ----
function obRenderAccessControls(c){
  var pfield=document.getElementById('ob-pass-field');
  var ac=document.getElementById('ob-access-controls');
  if(!ac) return;
  if(pfield){
    var lbl=pfield.querySelector('.form-label');
    if(lbl) lbl.innerHTML='Password <span class="opt">(existing na \u2014 gamitin ang reset sa baba)</span>';
  }
  var email=(c.email||'').replace(/'/g,"\\'");
  ac.style.display='flex';
  ac.innerHTML=
     '<button type="button" class="ghost-btn" style="font-size:11px" onclick="obSendReset(\''+email+'\')">📧 Send password reset email</button>'
    +'<span style="font-size:10.5px;color:var(--text3);align-self:center">Ii-email si client ng reset link para makapag-set ng bagong password.</span>';
}

async function obSendReset(email){
  if(!confirm('Send password reset email to '+email+'?')) return;
  try{
    var{error}=await sb.auth.resetPasswordForEmail(email);
    if(error){ showNotif('Reset failed: '+error.message,'error'); return; }
    showNotif('Reset email sent sa '+email,'success');
  }catch(e){ showNotif('Error: '+(e.message||e),'error'); }
}

async function deleteClientOnb(){
  var editId=document.getElementById('ob-edit-id').value;
  if(!editId) return;
  if(!confirm('Delete this client onboarding record?')) return;
  var{error}=await sb.from('clients_onboarding').delete().eq('id',editId);
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  showNotif('Deleted','success');
  closeClientOnbModal();
  loadClientOnb();
}

// ---------- CLIENT SIDE (read-only, email-matched) ----------
async function loadClientMaterials(){
  var el=document.getElementById('client-materials-body');
  if(!el || !currentUser) return;
  var email=(currentUser.email||'').toLowerCase().trim();
  var{data:allC}=await sb.from('clients_onboarding').select('*');
  var c=(allC||[]).find(function(x){ return (x.email||'').toLowerCase().trim()===email; });
  if(!c){
    el.innerHTML='<div class="form-card" style="padding:16px;text-align:center;color:var(--text3);font-size:12.5px">Walang naka-link na account. I-contact ang admin.</div>';
    return;
  }
  var files=Array.isArray(c.files)?c.files:[];
  if(!files.length){
    el.innerHTML='<div class="data-table"><div class="table-empty"><div class="table-empty-icon">📁</div>Wala pang materials dito. Babalik ka mamaya!</div></div>';
    return;
  }
  var groups={};
  files.forEach(function(f){ var k=f.cat||'other'; (groups[k]=groups[k]||[]).push(f); });
  var html='';
  OB_CATEGORIES.forEach(function(cat){
    var items=groups[cat.key]; if(!items||!items.length) return;
    html+='<div class="form-card" style="padding:14px;margin-bottom:12px">';
    html+='<div style="font-size:12px;font-weight:700;color:var(--text2);margin-bottom:8px">'+cat.icon+' '+cat.label+' <span style="color:var(--text3);font-weight:400">('+items.length+')</span></div>';
    html+=items.map(function(f){
      var safeUrl=ctEsc(f.url);
      return '<div class="ob-step"><span style="flex:1;font-size:12.5px">📄 '+ctEsc(f.label||f.url)+'</span>'
        +'<button onclick="obPreviewFile(\''+safeUrl+'\',\''+ctEsc((f.label||'file')).replace(/'/g,"")+'\')" class="ghost-btn" style="font-size:10px;padding:3px 8px;color:var(--accent,var(--h-378add))">👁 View</button>'
        +'<a href="'+safeUrl+'" target="_blank" rel="noopener" class="ghost-btn" style="font-size:10px;padding:3px 8px;text-decoration:none;color:var(--accent,var(--h-378add))">Open</a>'
        +'<button onclick="obCopyLink(\''+safeUrl+'\',this)" class="ghost-btn" style="font-size:10px;padding:3px 8px">📋 Copy</button></div>';
    }).join('');
    html+='</div>';
  });
  el.innerHTML=html;
}

async function loadClientCreatives(){
  var el=document.getElementById('client-creatives-body');
  if(!el || !currentUser) return;
  var email=(currentUser.email||'').toLowerCase().trim();
  // hanapin client record para makuha ang name
  var{data:allC}=await sb.from('clients_onboarding').select('*');
  var mine=(allC||[]).find(function(x){ return (x.email||'').toLowerCase().trim()===email; });
  var clientName=mine?(mine.name||''):'';
  if(!clientName){
    el.innerHTML='<div class="form-card" style="padding:16px;text-align:center;color:var(--text3);font-size:12.5px">Walang naka-link na account. I-contact ang admin.</div>';
    return;
  }
  var{data:crv}=await sb.from('creatives_tracking').select('*').order('created_at',{ascending:false});
  var rows=(crv||[]).filter(function(r){
    var tags=Array.isArray(r.tags)?r.tags:[];
    return tags.some(function(t){ return (t.page||'').toLowerCase().trim()===clientName.toLowerCase().trim(); });
  });
  if(!rows.length){
    el.innerHTML='<div class="data-table"><div class="table-empty"><div class="table-empty-icon">🎬</div>Wala pang creatives dito. Babalik ka mamaya!</div></div>';
    return;
  }
  el.innerHTML='<div class="data-table"><div class="table-head" style="grid-template-columns:2fr 1fr 1.1fr"><span>Creative</span><span>Link</span><span>Status</span></div>'
    +rows.map(function(r){
      var tag=(Array.isArray(r.tags)?r.tags:[]).find(function(t){ return (t.page||'').toLowerCase().trim()===clientName.toLowerCase().trim(); })||{};
      var st=tag.status||'To Do';
      var col=st==='Published'?'var(--h-34d399)':st==='Done'?'var(--green)':st==='In Progress'?'var(--amber)':'var(--text3)';
      var link=r.link?'<a href="'+ctEsc(r.link)+'" target="_blank" rel="noopener" style="color:var(--accent,var(--h-378add));font-size:11px;text-decoration:none">🔗 Open</a>':'<span style="color:var(--text3);font-size:11px">\u2014</span>';
      return '<div class="table-row" style="grid-template-columns:2fr 1fr 1.1fr">'
        +'<div><div class="row-name">'+ctEsc(r.title||'\u2014')+'</div>'+(r.notes?'<div class="row-sub">'+ctEsc(r.notes)+'</div>':'')+'</div>'
        +'<div>'+link+'</div>'
        +'<div><span style="font-size:10px;font-weight:700;color:'+col+'">'+ctEsc(st)+'</span></div>'
        +'</div>';
    }).join('')
    +'</div>';
}

function obPreviewFile(url, label){
  var titleEl=document.getElementById('ob-preview-title');
  var bodyEl=document.getElementById('ob-preview-body');
  var openEl=document.getElementById('ob-preview-open');
  if(!bodyEl) return;
  if(titleEl) titleEl.textContent=label||'Preview';
  if(openEl) openEl.href=url;
  var low=url.toLowerCase().split('?')[0];
  var isImg=/\.(png|jpe?g|gif|webp|bmp|svg)$/.test(low);
  var isPdf=/\.pdf$/.test(low);
  if(isImg){
    bodyEl.innerHTML='<img src="'+ctEsc(url)+'" style="max-width:100%;display:block;margin:0 auto;border-radius:8px">';
  } else if(isPdf){
    bodyEl.innerHTML='<iframe src="'+ctEsc(url)+'" style="width:100%;height:70vh;border:0;border-radius:8px"></iframe>';
  } else {
    bodyEl.innerHTML='<div style="padding:40px 20px;text-align:center;color:var(--text3)">'
      +'<div style="font-size:32px;margin-bottom:10px">📄</div>'
      +'<div style="font-size:13px;margin-bottom:6px">Hindi ma-preview ang file type na ito dito.</div>'
      +'<a href="'+ctEsc(url)+'" target="_blank" rel="noopener" class="yellow-btn" style="text-decoration:none;display:inline-block;margin-top:8px">\u2B07 Download / Open</a>'
      +'</div>';
  }
  document.getElementById('ob-preview-modal').classList.add('open');
}
function obClosePreview(){
  var m=document.getElementById('ob-preview-modal');
  if(m) m.classList.remove('open');
  var b=document.getElementById('ob-preview-body');
  if(b) b.innerHTML=''; // stop iframe/video
}

function obCopyLink(url, btn){
  try{
    navigator.clipboard.writeText(url).then(function(){
      var orig=btn.textContent; btn.textContent='\u2713 Copied'; btn.style.color='var(--h-22c55e)';
      setTimeout(function(){ btn.textContent=orig; btn.style.color=''; },1500);
    }).catch(function(){
      // fallback
      var ta=document.createElement('textarea'); ta.value=url; document.body.appendChild(ta); ta.select();
      try{ document.execCommand('copy'); showNotif('Link copied','success'); }catch(e){ showNotif('Copy failed','error'); }
      document.body.removeChild(ta);
    });
  }catch(e){ showNotif('Copy failed','error'); }
}

async function renderClientOnbView(){
  var el=document.getElementById('client-onb-view');
  if(!el || !currentUser) return;
  var email=(currentUser.email||'').toLowerCase().trim();
  // Case-insensitive match: kunin lahat tapos i-match sa JS (para tugma kahit may malaking letra sa DB)
  var{data:allC}=await sb.from('clients_onboarding').select('*');
  var data=(allC||[]).find(function(x){ return (x.email||'').toLowerCase().trim()===email; });
  if(!data){
    el.innerHTML='<div class="form-card" style="padding:16px;text-align:center;color:var(--text3);font-size:12.5px">Wala pang onboarding record na naka-link sa <b style="color:var(--text)">'+ctEsc(currentUser.email||'')+'</b>.<br><span style="font-size:11px">I-contact ang admin — kailangan pareho ang email sa onboarding record at sa login na ito.</span></div>';
    return;
  }
  var c=data;
  if(!Array.isArray(c.steps))c.steps=[];
  if(!Array.isArray(c.files))c.files=[];
  var p=obProgress(c);

  var stepsHtml=(c.steps||[]).map(function(s){
    var atts=Array.isArray(s.files)?s.files:[];
    var attHtml=atts.length?'<div style="padding:2px 0 6px 30px;display:flex;flex-wrap:wrap;gap:6px">'+atts.map(function(f){
      var safeUrl=ctEsc(f.url);
      return '<button onclick="obPreviewFile(\''+safeUrl+'\',\''+ctEsc((f.label||'file')).replace(/'/g,"")+'\')" class="ghost-btn" style="font-size:10px;padding:2px 8px;color:var(--accent,var(--h-378add))">👁 '+ctEsc(f.label||'View')+'</button>';
    }).join('')+'</div>':'';
    return '<div style="border-bottom:0.5px solid var(--border)">'
      +'<div class="ob-step" style="border:0">'
      +'<div class="ob-check'+(s.done?' done':'')+'" style="cursor:default">'+(s.done?'\u2713':'')+'</div>'
      +'<span style="flex:1;font-size:12.5px'+(s.done?';color:var(--text3)':'')+'">'+ctEsc(s.label)+'</span>'
      +(s.done?'<span style="font-size:10px;color:var(--h-22c55e)">Done</span>':'<span style="font-size:10px;color:var(--text3)">Pending</span>')
      +'</div>'
      +attHtml
      +'</div>';
  }).join('')||'<div style="font-size:11px;color:var(--text3);padding:6px 0">Setting up your onboarding...</div>';

  // ---- materials grouped by category ----
  var filesHtml='';
  if((c.files||[]).length){
    var groups={};
    (c.files||[]).forEach(function(f){ var k=f.cat||'other'; (groups[k]=groups[k]||[]).push(f); });
    filesHtml='<div class="section-label" style="margin-top:16px">📁 Your materials</div>';
    OB_CATEGORIES.forEach(function(cat){
      var items=groups[cat.key]; if(!items||!items.length) return;
      filesHtml+='<div style="margin-top:8px"><div style="font-size:10px;font-weight:600;color:var(--text2);text-transform:uppercase;letter-spacing:0.06em;margin-bottom:2px">'+cat.icon+' '+cat.label+'</div>';
      filesHtml+=items.map(function(f){
        var safeUrl=ctEsc(f.url);
        return '<div class="ob-step"><span style="flex:1;font-size:12px">📄 '+ctEsc(f.label||f.url)+'</span>'
          +'<button onclick="obPreviewFile(\''+safeUrl+'\',\''+ctEsc((f.label||'file')).replace(/'/g,"")+'\')" class="ghost-btn" style="font-size:10px;padding:3px 8px;color:var(--accent,var(--h-378add))">👁 View</button>'
        +'<a href="'+safeUrl+'" target="_blank" rel="noopener" class="ghost-btn" style="font-size:10px;padding:3px 8px;text-decoration:none;color:var(--accent,var(--h-378add))">Open</a>'
          +'<button onclick="obCopyLink(\''+safeUrl+'\',this)" class="ghost-btn" style="font-size:10px;padding:3px 8px">📋 Copy link</button></div>';
      }).join('');
      filesHtml+='</div>';
    });
  }

  // ---- creatives auto-pulled from creatives_tracking (page tag matches client name) ----
  var creativesHtml='';
  try{
    var{data:crv}=await sb.from('creatives_tracking').select('*');
    var mine=(crv||[]).filter(function(r){
      var tags=Array.isArray(r.tags)?r.tags:[];
      return tags.some(function(t){ return (t.page||'').toLowerCase()===(c.name||'').toLowerCase(); });
    });
    if(mine.length){
      creativesHtml='<div class="section-label" style="margin-top:16px">🎬 Your creatives</div>';
      creativesHtml+=mine.map(function(r){
        var tag=(Array.isArray(r.tags)?r.tags:[]).find(function(t){ return (t.page||'').toLowerCase()===(c.name||'').toLowerCase(); })||{};
        var st=tag.status||'To Do';
        var col=st==='Published'?'var(--h-34d399)':st==='Done'?'var(--green)':st==='In Progress'?'var(--amber)':'var(--text3)';
        var link=r.link?' <a href="'+ctEsc(r.link)+'" target="_blank" rel="noopener" style="color:var(--accent,var(--h-378add));text-decoration:none;font-size:11px">🔗</a>':'';
        return '<div class="ob-step"><span style="width:6px;height:6px;border-radius:50%;background:'+col+';flex-shrink:0"></span>'
          +'<span style="flex:1;font-size:12px">'+ctEsc(r.title||'\u2014')+link+'</span>'
          +'<span style="font-size:10px;color:'+col+';font-weight:600">'+ctEsc(st)+'</span></div>';
      }).join('');
    }
  }catch(e){}

  el.innerHTML='<div class="form-card" style="padding:16px">'
    +'<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;flex-wrap:wrap">'
    +'<div><div style="font-size:14px;font-weight:700">'+ctEsc(c.name||'Your account')+'</div>'
    +(c.package?'<div style="font-size:11px;color:var(--text3);margin-top:2px">'+ctEsc(c.package)+'</div>':'')+'</div>'
    +'<div style="text-align:right"><div style="font-size:20px;font-weight:700;color:'+(p>=100?'var(--h-22c55e)':'var(--amber)')+'">'+p+'%</div><div style="font-size:10px;color:var(--text3)">onboarded</div></div>'
    +'</div>'
    +'<div class="ob-progress-bar" style="margin-bottom:14px"><div class="ob-progress-fill" style="width:'+p+'%"></div></div>'
    +'<div class="section-label">📋 Onboarding checklist</div>'
    +stepsHtml
    +filesHtml
    +creativesHtml
    +'</div>';
}


// ============================================================
// PROPOSAL BUILDER
// ============================================================
var proposalsCache=[];
var propTmpScope=[];
var propTmpPricing=[];

async function loadProposals(){
  if(currentUserRole!=='admin'){ showNotif('Admin only!','error'); showPage('dashboard'); return; }
  var{data,error}=await sb.from('proposals').select('*').order('created_at',{ascending:false});
  if(error){ showNotif('Error loading proposals: '+error.message,'error'); proposalsCache=[]; }
  else { proposalsCache=(data||[]).map(function(p){ if(!Array.isArray(p.scope_items))p.scope_items=[]; if(!Array.isArray(p.pricing_items))p.pricing_items=[]; return p; }); }
  renderProposals();
}

function propTotal(p){
  return (p.pricing_items||[]).reduce(function(sum,it){ return sum+(Number(it.amount)||0); },0);
}
function propPeso(n){ return '₱'+Number(n||0).toLocaleString('en-PH',{minimumFractionDigits:0,maximumFractionDigits:2}); }

function renderProposals(){
  var q=(document.getElementById('prop-search')?.value||'').toLowerCase().trim();
  var fstat=document.getElementById('prop-filter-status')?.value||'';
  var rows=proposalsCache.filter(function(p){
    if(fstat && (p.status||'Draft')!==fstat) return false;
    if(q){ var hay=((p.client_name||'')+' '+(p.proposal_title||'')+' '+(p.contact_person||'')).toLowerCase(); if(hay.indexOf(q)===-1) return false; }
    return true;
  });
  var box=document.getElementById('prop-body');
  if(!box) return;
  if(!rows.length){ box.innerHTML='<div class="data-table"><div class="table-empty"><div class="table-empty-icon">📄</div>Wala pang proposal. Click "+ New proposal".</div></div>'; return; }

  var statusMeta={
    'Draft':{c:'var(--text3)',bg:'rgba(var(--r-6e6e78),0.12)'},
    'Sent':{c:'var(--h-60a5fa)',bg:'rgba(var(--r-60a5fa),0.12)'},
    'Accepted':{c:'var(--h-22c55e)',bg:'rgba(var(--r-22c55e),0.12)'},
    'Rejected':{c:'var(--h-ef4444)',bg:'rgba(var(--r-ef4444),0.12)'}
  };

  box.innerHTML=rows.map(function(p){
    var total=propTotal(p);
    var st=p.status||'Draft';
    var sm=statusMeta[st]||statusMeta['Draft'];
    var date=p.created_at?new Date(p.created_at).toLocaleDateString('en-PH',{month:'short',day:'numeric',year:'numeric'}):'—';
    return '<div class="form-card" style="padding:14px;margin-bottom:10px">'
      +'<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">'
      +'<div style="cursor:pointer;flex:1;min-width:180px" onclick="openProposalModal(\''+p.id+'\')">'
      +'<div class="row-name" style="font-size:14px">'+ctEsc(p.client_name||'—')+'</div>'
      +'<div class="row-sub">'+ctEsc(p.proposal_title||'Untitled proposal')+' · '+date+'</div>'
      +'</div>'
      +'<div style="font-size:15px;font-weight:700;color:var(--yellow)">'+propPeso(total)+'</div>'
      +'<select class="form-select" style="font-size:11px;padding:5px 8px;width:auto" onchange="updateProposalStatus(\''+p.id+'\',this.value)">'
      +['Draft','Sent','Accepted','Rejected'].map(function(s){ return '<option value="'+s+'"'+(st===s?' selected':'')+'>'+s+'</option>'; }).join('')
      +'</select>'
      +'</div>'
      +'<div style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap">'
      +'<button class="ghost-btn" onclick="generateProposalDoc(\''+p.id+'\')" style="font-size:11px">🖨 Preview / Print</button>'
      +'<button class="ghost-btn" onclick="copyProposalText(\''+p.id+'\')" style="font-size:11px">📋 Copy for email</button>'
      +'<button class="ghost-btn" onclick="openProposalModal(\''+p.id+'\')" style="font-size:11px">Edit</button>'
      +'<button class="ghost-btn" onclick="deleteProposal(\''+p.id+'\')" style="font-size:11px;color:var(--red);border-color:rgba(var(--r-ef4444),0.2)">Delete</button>'
      +'</div>'
      +'</div>';
  }).join('');
}

// ---- scope items (dynamic list) ----
function propRenderScopeEdit(){
  var el=document.getElementById('prop-scope-edit'); if(!el) return;
  el.innerHTML=propTmpScope.map(function(s,i){
    return '<div class="ob-step"><span style="flex:1;font-size:12.5px">'+ctEsc(s)+'</span>'
      +'<button class="ghost-btn" onclick="propDelScope('+i+')" style="font-size:10px;padding:2px 6px;color:var(--red);border-color:rgba(var(--r-ef4444),0.2)">✕</button></div>';
  }).join('')||'<div style="font-size:11px;color:var(--text3);padding:6px 0">Walang scope item pa.</div>';
}
function propAddScope(){
  var inp=document.getElementById('prop-scope-input');
  var v=inp.value.trim(); if(!v) return;
  propTmpScope.push(v); inp.value=''; propRenderScopeEdit();
}
function propDelScope(i){ propTmpScope.splice(i,1); propRenderScopeEdit(); }

// ---- pricing items (dynamic list, description + amount) ----
function propRenderPricingEdit(){
  var el=document.getElementById('prop-pricing-edit'); if(!el) return;
  el.innerHTML=propTmpPricing.map(function(it,i){
    return '<div class="ob-step"><span style="flex:1;font-size:12.5px">'+ctEsc(it.desc)+'</span>'
      +'<span style="font-size:12px;color:var(--yellow);font-weight:600;margin-right:6px">'+propPeso(it.amount)+'</span>'
      +'<button class="ghost-btn" onclick="propDelPricing('+i+')" style="font-size:10px;padding:2px 6px;color:var(--red);border-color:rgba(var(--r-ef4444),0.2)">✕</button></div>';
  }).join('')||'<div style="font-size:11px;color:var(--text3);padding:6px 0">Walang pricing item pa.</div>';
  var total=propTmpPricing.reduce(function(sum,it){ return sum+(Number(it.amount)||0); },0);
  var totalEl=document.getElementById('prop-total-display');
  if(totalEl) totalEl.textContent=propTmpPricing.length?'Total: '+propPeso(total):'';
}
function propAddPricing(){
  var descEl=document.getElementById('prop-price-desc');
  var amtEl=document.getElementById('prop-price-amount');
  var desc=descEl.value.trim();
  var amt=Number(amtEl.value)||0;
  if(!desc){ showNotif('Item description is required','error'); return; }
  propTmpPricing.push({desc:desc,amount:amt});
  descEl.value=''; amtEl.value='';
  propRenderPricingEdit();
}
function propDelPricing(i){ propTmpPricing.splice(i,1); propRenderPricingEdit(); }

// ---- modal open/close/save ----
function openProposalModal(id){
  propTmpScope=[]; propTmpPricing=[];
  var editId=document.getElementById('prop-edit-id');
  var delBtn=document.getElementById('prop-del-btn');
  var title=document.getElementById('prop-modal-title');
  if(id){
    var p=proposalsCache.find(function(x){ return x.id===id; });
    if(!p){ showNotif('Not found','error'); return; }
    editId.value=p.id;
    title.textContent='📄 '+(p.client_name||'Edit proposal');
    document.getElementById('prop-client').value=p.client_name||'';
    document.getElementById('prop-contact').value=p.contact_person||'';
    document.getElementById('prop-title').value=p.proposal_title||'';
    document.getElementById('prop-intro').value=p.intro_text||'';
    document.getElementById('prop-terms').value=p.terms_notes||'';
    propTmpScope=JSON.parse(JSON.stringify(p.scope_items||[]));
    propTmpPricing=JSON.parse(JSON.stringify(p.pricing_items||[]));
    delBtn.style.display='';
  } else {
    editId.value='';
    title.textContent='📄 New proposal';
    ['prop-client','prop-contact','prop-title','prop-intro','prop-terms'].forEach(function(k){var el=document.getElementById(k);if(el)el.value='';});
    delBtn.style.display='none';
  }
  propRenderScopeEdit(); propRenderPricingEdit();
  document.getElementById('proposal-modal').classList.add('open');
}
function closeProposalModal(){ document.getElementById('proposal-modal').classList.remove('open'); }

async function saveProposal(){
  var client=document.getElementById('prop-client').value.trim();
  if(!client){ showNotif('Client name required','error'); return; }
  var payload={
    client_name:client,
    contact_person:document.getElementById('prop-contact').value.trim()||null,
    proposal_title:document.getElementById('prop-title').value.trim()||null,
    intro_text:document.getElementById('prop-intro').value.trim()||null,
    terms_notes:document.getElementById('prop-terms').value.trim()||null,
    scope_items:propTmpScope, pricing_items:propTmpPricing,
    updated_at:new Date().toISOString()
  };
  var editId=document.getElementById('prop-edit-id').value;
  var btn=document.getElementById('prop-save-btn');
  if(btn){btn.disabled=true;btn.textContent='Saving...';}
  var error;
  if(editId){
    var r=await sb.from('proposals').update(payload).eq('id',editId); error=r.error;
  } else {
    payload.status='Draft';
    payload.created_by=currentUser?.id;
    payload.created_by_name=document.getElementById('user-name-display')?.textContent||currentUser?.email||'';
    var r2=await sb.from('proposals').insert(payload); error=r2.error;
  }
  if(btn){btn.disabled=false;btn.textContent='Save proposal';}
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  showNotif('Proposal saved! ✓','success');
  closeProposalModal();
  loadProposals();
}

async function deleteProposalFromModal(){
  var editId=document.getElementById('prop-edit-id').value;
  if(!editId) return;
  closeProposalModal();
  await deleteProposal(editId);
}
async function deleteProposal(id){
  if(!confirm('Delete this proposal?')) return;
  var{error}=await sb.from('proposals').delete().eq('id',id);
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  showNotif('Deleted','success');
  loadProposals();
}
async function updateProposalStatus(id,status){
  var{error}=await sb.from('proposals').update({status:status,updated_at:new Date().toISOString()}).eq('id',id);
  if(error){ showNotif('Error: '+error.message,'error'); return; }
  showNotif('Status updated','success');
  loadProposals();
}

// ---- branded printable proposal (window.print pattern, same style as Weekly Report) ----
function generateProposalDoc(id){
  var p=proposalsCache.find(function(x){ return x.id===id; });
  if(!p){ showNotif('Not found','error'); return; }
  var date=p.created_at?new Date(p.created_at).toLocaleDateString('en-PH',{month:'long',day:'numeric',year:'numeric'}):new Date().toLocaleDateString('en-PH',{month:'long',day:'numeric',year:'numeric'});
  var total=propTotal(p);
  var scopeHtml=(p.scope_items||[]).length
    ? '<ul style="margin:0;padding-left:20px;line-height:1.9">'+(p.scope_items||[]).map(function(s){ return '<li>'+ctEsc(s)+'</li>'; }).join('')+'</ul>'
    : '<p style="color:#888">—</p>';
  var pricingRows=(p.pricing_items||[]).map(function(it){
    return '<tr><td style="padding:8px 10px;border-bottom:1px solid #ddd">'+ctEsc(it.desc)+'</td><td style="padding:8px 10px;border-bottom:1px solid #ddd;text-align:right">'+propPeso(it.amount)+'</td></tr>';
  }).join('');
  var html='<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Proposal — '+ctEsc(p.client_name||'')+'</title>'
    +'<style>'
    +'body{font-family:Georgia,serif;max-width:720px;margin:0 auto;padding:50px 40px;color:#1a1a1a;line-height:1.6}'
    +'.header{border-bottom:3px solid #FACC15;padding-bottom:20px;margin-bottom:30px}'
    +'.biz-name{font-size:20px;font-weight:700;letter-spacing:0.5px}'
    +'.biz-sub{font-size:11px;color:#666;margin-top:4px}'
    +'h1{font-size:24px;margin:24px 0 4px;color:#111}'
    +'.meta{font-size:12px;color:#666;margin-bottom:24px}'
    +'h2{font-size:14px;text-transform:uppercase;letter-spacing:0.08em;color:#333;border-bottom:1px solid #ddd;padding-bottom:6px;margin-top:32px}'
    +'table{width:100%;border-collapse:collapse;margin-top:12px}'
    +'th{text-align:left;padding:8px 10px;background:#f5f5f0;font-size:11px;text-transform:uppercase;letter-spacing:0.05em}'
    +'.total-row td{padding:12px 10px;font-weight:700;font-size:15px;border-top:2px solid #111}'
    +'.terms{white-space:pre-wrap;font-size:13px;color:#444}'
    +'.sign{margin-top:60px;display:flex;justify-content:space-between}'
    +'.sign-block{width:45%;border-top:1px solid #333;padding-top:6px;font-size:12px;color:#555}'
    +'@media print{body{padding:20px}}'
    +'</style></head><body>'
    +'<div class="header"><div class="biz-name">'+ctEsc(BIZ_INFO.name)+'</div><div class="biz-sub">'+ctEsc(BIZ_INFO.address)+'</div></div>'
    +'<h1>'+ctEsc(p.proposal_title||'Proposal')+'</h1>'
    +'<div class="meta">Prepared for: <b>'+ctEsc(p.client_name||'')+'</b>'+(p.contact_person?' ('+ctEsc(p.contact_person)+')':'')+'<br>Date: '+date+'</div>'
    +(p.intro_text?'<p>'+ctEsc(p.intro_text).replace(/\n/g,'<br>')+'</p>':'')
    +(p.scope_items&&p.scope_items.length?'<h2>Scope of Work</h2>'+scopeHtml:'')
    +(p.pricing_items&&p.pricing_items.length?'<h2>Pricing</h2><table><tr><th>Item</th><th style="text-align:right">Amount</th></tr>'+pricingRows+'<tr class="total-row"><td>Total</td><td style="text-align:right">'+propPeso(total)+'</td></tr></table>':'')
    +(p.terms_notes?'<h2>Terms & Notes</h2><div class="terms">'+ctEsc(p.terms_notes)+'</div>':'')
    +'<div class="sign"><div class="sign-block">Client Signature / Date</div><div class="sign-block">'+ctEsc(BIZ_INFO.prop||'')+'</div></div>'
    +'<script>window.onload=()=>window.print();<'+'/script></body></html>';
  var win=window.open('','_blank');
  win.document.write(html);
  win.document.close();
}

// ---- copy formatted proposal text for pasting into an email ----
function copyProposalText(id){
  var p=proposalsCache.find(function(x){ return x.id===id; });
  if(!p){ showNotif('Not found','error'); return; }
  var total=propTotal(p);
  var lines=[];
  lines.push((p.proposal_title||'Proposal')+' — '+(p.client_name||''));
  lines.push('');
  if(p.intro_text){ lines.push(p.intro_text); lines.push(''); }
  if(p.scope_items&&p.scope_items.length){
    lines.push('SCOPE OF WORK');
    p.scope_items.forEach(function(s){ lines.push('• '+s); });
    lines.push('');
  }
  if(p.pricing_items&&p.pricing_items.length){
    lines.push('PRICING');
    p.pricing_items.forEach(function(it){ lines.push('- '+it.desc+': '+propPeso(it.amount)); });
    lines.push('TOTAL: '+propPeso(total));
    lines.push('');
  }
  if(p.terms_notes){ lines.push('TERMS & NOTES'); lines.push(p.terms_notes); lines.push(''); }
  lines.push('— '+(BIZ_INFO.name||'AdGenius Marketing Agency'));
  var text=lines.join('\n');
  try{
    navigator.clipboard.writeText(text).then(function(){
      showNotif('Proposal copied! Paste it sa Gmail/email mo. ✓','success');
    }).catch(function(){
      var ta=document.createElement('textarea'); ta.value=text; document.body.appendChild(ta); ta.select();
      try{ document.execCommand('copy'); showNotif('Proposal copied!','success'); }catch(e){ showNotif('Copy failed','error'); }
      document.body.removeChild(ta);
    });
  }catch(e){ showNotif('Copy failed: '+(e.message||e),'error'); }
}

// =====================================================================
// BRAND STRATEGY SYSTEM (Log Creative / Strategy / Tracker)
// Uses bs_brands / bs_products / bs_personas / bs_problems / bs_creatives.
// Direct sb.from() calls + RLS, matching the rest of this app's pattern.
// =====================================================================
var bsBrands={}, bsProducts=[], bsPersonas=[], bsProblemsCache={};
var bsActiveBrand=null, bsStep=1, bsManagingPersonaId=null, bsInitialized=false;
var bsLockedBrandId=null; // set to a client id while the Strategy wizard is being borrowed by Client Brand Creatives

var BS_DESIRES=[
  ['Recognition','Recognition, respect, fame, exclusivity, prestige, popularity, status'],
  ['Remuneration','Making or saving money, career advancement, success, financial independence'],
  ['Rejuvenation','Longevity, health, fitness, energy, vitality'],
  ['Relaxation','Convenience, leisure, free time, freedom from worry'],
  ['Revenge','Overcoming or proving something after feeling unsuccessful, rejected, disrespected, unloved, or unattractive'],
  ['Relief','Freedom from pain, shame, guilt, difficulty, frustration, or other burdens'],
  ['Results','Proof that the effort or spend paid off — visible, measurable outcomes']
];
var BS_AWARENESS=[
  ['unaware','Unaware — not yet aware of the problem or desire, or won\u2019t honestly admit it'],
  ['problem_aware','Problem Aware — knows they have a problem, but doesn\u2019t connect solving it with your product'],
  ['solution_aware','Solution Aware — knows the kind of solution they want, but doesn\u2019t know your product exists'],
  ['product_aware','Product Aware — knows your product, but isn\u2019t yet convinced they want it'],
  ['most_aware','Most Aware — wants your product, just needs the right offer, timing, or reason to act']
];
function bsLabelFor(list,val){ var f=list.find(function(x){return x[0]===val;}); return f?f[1]:val; }
function bsScoreOptions(sel){ var h=''; for(var i=1;i<=10;i++){ h+='<option value="'+i+'"'+(i===sel?' selected':'')+'>'+i+'</option>'; } return h; }

async function loadBrandStrategy(){
  if(!bsInitialized){
    bsInitialized=true;
    try{ var savedBrand=localStorage.getItem('bs_active_brand'); if(savedBrand) bsActiveBrand=savedBrand; }catch(e){}
    try{ var savedStep=parseInt(localStorage.getItem('bs_step'),10); if(savedStep>=1 && savedStep<=4) bsStep=savedStep; }catch(e){}
  }
  await bsLoadBrands();
  await bsLoadLibrary();
  renderBsBrandSelect();
  if(typeof bsPopulateLogBrandSelect==='function') bsPopulateLogBrandSelect();
  var b=bsBrands[bsActiveBrand];
  var descEl=document.getElementById('bs-brand-desc'); if(descEl) descEl.value = b?(b.description||''):'';
  renderBsProducts();
  renderBsPersonas();
  document.querySelectorAll('.bs-wiz-panel').forEach(function(p){ p.classList.toggle('active', parseInt(p.dataset.bsPanel,10)===bsStep); });
  renderBsWizardHeader();
  if(bsStep===4) renderBsProblemPersonaSelect();
}

function bsSwitchView(view){
  document.querySelectorAll('.bs-view').forEach(function(v){ v.classList.remove('active'); });
  document.querySelectorAll('.bs-tab').forEach(function(t){ t.classList.remove('active'); });
  document.getElementById('bs-view-'+view).classList.add('active');
  document.getElementById('bs-tab-'+view).classList.add('active');
}

async function bsLoadBrands(){
  try{
    var r=await sb.from('bs_brands').select('*').order('name');
    if(r.error) throw r.error;
    bsBrands={};
    (r.data||[]).forEach(function(x){ bsBrands[x.id]=x; });
  }catch(e){ bsBrands={}; console.error('bsLoadBrands',e); }
}
async function bsLoadLibrary(){
  try{ var r=await sb.from('bs_products').select('*').order('created_at'); bsProducts=r.data||[]; }catch(e){ bsProducts=[]; }
  try{ var r2=await sb.from('bs_personas').select('*').order('created_at'); bsPersonas=r2.data||[]; }catch(e){ bsPersonas=[]; }
}
async function bsLoadProblemsFor(personaId){
  try{ var r=await sb.from('bs_problems').select('*').eq('persona_id',personaId).order('total_score',{ascending:false}); bsProblemsCache[personaId]=r.data||[]; }
  catch(e){ bsProblemsCache[personaId]=[]; }
  return bsProblemsCache[personaId];
}

function renderBsBrandSelect(){
  var ids=Object.keys(bsBrands);
  var sel=document.getElementById('bs-brand-select');
  var current=bsLockedBrandId||sel.value||bsActiveBrand;
  sel.innerHTML=ids.map(function(id){ return '<option value="'+ctEsc(id)+'">'+ctEsc(bsBrands[id].name)+'</option>'; }).join('');
  if(ids.indexOf(current)>-1) sel.value=current; else if(ids[0]) sel.value=ids[0];
  bsActiveBrand=bsLockedBrandId||sel.value||null;
  sel.disabled=!!bsLockedBrandId;
  var addToggle=document.getElementById('bs-brand-add-toggle');
  if(addToggle) addToggle.style.display=bsLockedBrandId?'none':'';
  var addBlock=document.getElementById('bs-brand-add-block');
  if(addBlock && bsLockedBrandId) addBlock.style.display='none';
}
document.addEventListener('DOMContentLoaded', function(){
  var sel=document.getElementById('bs-brand-select');
  if(!sel) return;
  sel.addEventListener('change', function(){
    if(bsLockedBrandId){ sel.value=bsLockedBrandId; return; }
    bsActiveBrand=sel.value; bsStep=1; bsManagingPersonaId=null;
    try{ localStorage.setItem('bs_active_brand',bsActiveBrand); localStorage.setItem('bs_step','1'); }catch(e){}
    loadBrandStrategy();
  });
  document.getElementById('bs-brand-add-toggle').addEventListener('click', function(){
    var block=document.getElementById('bs-brand-add-block');
    block.style.display = block.style.display==='none' ? 'flex' : 'none';
  });
  document.getElementById('bs-save-brand').addEventListener('click', async function(){
    var statusEl=document.getElementById('bs-brand-status');
    var name=document.getElementById('bs-new-brand-name').value.trim();
    var site=document.getElementById('bs-new-brand-site').value.trim();
    if(!name){ statusEl.textContent='Type a brand name.'; statusEl.className='bs-status err'; return; }
    var id=name.toLowerCase().trim().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'');
    try{
      var r=await sb.from('bs_brands').upsert({id:id,name:name,website:site||null}).select();
      if(r.error) throw r.error;
      await bsLoadBrands();
      bsActiveBrand=id;
      document.getElementById('bs-new-brand-name').value='';
      document.getElementById('bs-new-brand-site').value='';
      statusEl.textContent='Added ✓'; statusEl.className='bs-status ok';
      loadBrandStrategy();
    }catch(e){ statusEl.textContent='Error: '+(e.message||e); statusEl.className='bs-status err'; console.error('Strategy save error:', e); }
  });
  document.getElementById('bs-save-brand-desc').addEventListener('click', async function(){
    if(!bsActiveBrand) return;
    var statusEl=document.getElementById('bs-brand-desc-status');
    var desc=document.getElementById('bs-brand-desc').value.trim();
    try{
      var r=await sb.from('bs_brands').update({description:desc}).eq('id',bsActiveBrand);
      if(r.error) throw r.error;
      await bsLoadBrands();
      statusEl.textContent='Saved ✓'; statusEl.className='bs-status ok';
      setTimeout(function(){statusEl.textContent='';},2000);
    }catch(e){ statusEl.textContent='Error: '+(e.message||e); statusEl.className='bs-status err'; console.error('Strategy save error:', e); }
  });

  document.getElementById('bs-per-desire').innerHTML = BS_DESIRES.map(function(d){ return '<option value="'+ctEsc(d[0])+'">'+ctEsc(d[0])+'</option>'; }).join('');
  document.getElementById('bs-per-awareness').innerHTML = '<option value="">Select…</option>' + BS_AWARENESS.map(function(a){ return '<option value="'+a[0]+'">'+ctEsc(a[1].split(' — ')[0])+'</option>'; }).join('');

  // ---------- Products ----------
  var bsEditingProductId=null;
  document.getElementById('bs-p-save').addEventListener('click', async function(){
    var statusEl=document.getElementById('bs-p-status');
    if(!bsActiveBrand){ statusEl.textContent='Pick/create a brand first.'; statusEl.className='bs-status err'; return; }
    var name=document.getElementById('bs-p-name').value.trim();
    var details=document.getElementById('bs-p-details').value.trim();
    var positioning=document.getElementById('bs-p-positioning').value.trim();
    if(!name||!positioning){ statusEl.textContent='Product name and Positioning are required.'; statusEl.className='bs-status err'; return; }
    try{
      if(bsEditingProductId){
        var ru=await sb.from('bs_products').update({name:name,details:details||null,positioning:positioning}).eq('id',bsEditingProductId);
        if(ru.error) throw ru.error;
        statusEl.textContent='Saved ✓'; statusEl.className='bs-status ok';
        bsCancelEditProduct();
      } else {
        var r=await sb.from('bs_products').insert({brand_id:bsActiveBrand,name:name,details:details||null,positioning:positioning});
        if(r.error) throw r.error;
        document.getElementById('bs-p-name').value='';
        document.getElementById('bs-p-details').value='';
        document.getElementById('bs-p-positioning').value='';
        statusEl.textContent='Added ✓'; statusEl.className='bs-status ok';
      }
      await bsLoadLibrary(); renderBsProducts(); renderBsWizardHeader();
      setTimeout(function(){statusEl.textContent='';},2000);
    }catch(e){ statusEl.textContent='Error: '+(e.message||e); statusEl.className='bs-status err'; console.error('Strategy save error:', e); }
  });
  window.bsEditProduct=function(id){
    var p=bsProducts.find(function(x){return x.id===id;});
    if(!p) return;
    bsEditingProductId=id;
    document.getElementById('bs-p-name').value=p.name||'';
    document.getElementById('bs-p-details').value=p.details||'';
    document.getElementById('bs-p-positioning').value=p.positioning||'';
    document.getElementById('bs-p-save').textContent='Save changes';
    var cancelBtn=document.getElementById('bs-p-cancel-edit');
    if(cancelBtn) cancelBtn.style.display='inline-block';
    document.getElementById('bs-p-name').scrollIntoView({behavior:'smooth',block:'center'});
  };
  window.bsCancelEditProduct=function(){
    bsEditingProductId=null;
    document.getElementById('bs-p-name').value='';
    document.getElementById('bs-p-details').value='';
    document.getElementById('bs-p-positioning').value='';
    document.getElementById('bs-p-save').textContent='+ Add product';
    var cancelBtn=document.getElementById('bs-p-cancel-edit');
    if(cancelBtn) cancelBtn.style.display='none';
  };

  // ---------- Personas ----------
  var bsEditingPersonaId=null;
  document.getElementById('bs-per-save').addEventListener('click', async function(){
    var statusEl=document.getElementById('bs-per-status');
    if(!bsActiveBrand){ statusEl.textContent='Pick/create a brand first.'; statusEl.className='bs-status err'; return; }
    var name=document.getElementById('bs-per-name').value.trim();
    var desire=document.getElementById('bs-per-desire').value;
    var awareness=document.getElementById('bs-per-awareness').value;
    var desc=document.getElementById('bs-per-desc').value.trim();
    if(!name){ statusEl.textContent='Persona name required.'; statusEl.className='bs-status err'; return; }
    try{
      if(bsEditingPersonaId){
        var ru=await sb.from('bs_personas').update({name:name,desire:desire||null,market_awareness:awareness||null,description:desc||null}).eq('id',bsEditingPersonaId);
        if(ru.error) throw ru.error;
        statusEl.textContent='Saved ✓'; statusEl.className='bs-status ok';
        bsCancelEditPersona();
      } else {
        var r=await sb.from('bs_personas').insert({brand_id:bsActiveBrand,name:name,desire:desire||null,market_awareness:awareness||null,description:desc||null});
        if(r.error) throw r.error;
        document.getElementById('bs-per-name').value='';
        document.getElementById('bs-per-desc').value='';
        statusEl.textContent='Added ✓'; statusEl.className='bs-status ok';
      }
      await bsLoadLibrary(); renderBsPersonas(); renderBsWizardHeader();
      setTimeout(function(){statusEl.textContent='';},2000);
    }catch(e){ statusEl.textContent='Error: '+(e.message||e); statusEl.className='bs-status err'; console.error('Strategy save error:', e); }
  });
  window.bsEditPersona=function(id){
    var p=bsPersonas.find(function(x){return x.id===id;});
    if(!p) return;
    bsEditingPersonaId=id;
    document.getElementById('bs-per-name').value=p.name||'';
    document.getElementById('bs-per-desire').value=p.desire||'';
    document.getElementById('bs-per-awareness').value=p.market_awareness||'';
    document.getElementById('bs-per-desc').value=p.description||'';
    document.getElementById('bs-per-save').textContent='Save changes';
    var cancelBtn=document.getElementById('bs-per-cancel-edit');
    if(cancelBtn) cancelBtn.style.display='inline-block';
    document.getElementById('bs-per-name').scrollIntoView({behavior:'smooth',block:'center'});
  };
  window.bsCancelEditPersona=function(){
    bsEditingPersonaId=null;
    document.getElementById('bs-per-name').value='';
    document.getElementById('bs-per-desire').value='';
    document.getElementById('bs-per-awareness').value='';
    document.getElementById('bs-per-desc').value='';
    document.getElementById('bs-per-save').textContent='+ Add persona';
    var cancelBtn=document.getElementById('bs-per-cancel-edit');
    if(cancelBtn) cancelBtn.style.display='none';
  };

  // ---------- Problems ----------
  document.getElementById('bs-prob-persona-select').addEventListener('change', async function(){
    bsManagingPersonaId=document.getElementById('bs-prob-persona-select').value;
    await bsLoadProblemsFor(bsManagingPersonaId);
    renderBsProblemsWorkspace();
  });
  var bsEditingProblemId=null;
  document.getElementById('bs-prob-save').addEventListener('click', async function(){
    var statusEl=document.getElementById('bs-prob-status');
    if(!bsManagingPersonaId){ statusEl.textContent='Pick a persona first.'; statusEl.className='bs-status err'; return; }
    var problem=document.getElementById('bs-prob-text').value.trim();
    if(!problem){ statusEl.textContent='Type a problem first.'; statusEl.className='bs-status err'; return; }
    var intensity=parseInt(document.getElementById('bs-prob-intensity').value,10);
    var repeatability=parseInt(document.getElementById('bs-prob-repeatability').value,10);
    var scale=parseInt(document.getElementById('bs-prob-scale').value,10);
    try{
      if(bsEditingProblemId){
        var ru=await sb.from('bs_problems').update({problem:problem,intensity:intensity,repeatability:repeatability,scale:scale}).eq('id',bsEditingProblemId);
        if(ru.error) throw ru.error;
        statusEl.textContent='Saved ✓'; statusEl.className='bs-status ok';
        bsCancelEditProblem();
      } else {
        var r=await sb.from('bs_problems').insert({persona_id:bsManagingPersonaId,problem:problem,intensity:intensity,repeatability:repeatability,scale:scale});
        if(r.error) throw r.error;
        document.getElementById('bs-prob-text').value='';
        statusEl.textContent='Added ✓'; statusEl.className='bs-status ok';
      }
      await bsLoadProblemsFor(bsManagingPersonaId); renderBsProblemsWorkspace();
      setTimeout(function(){statusEl.textContent='';},2000);
    }catch(e){ statusEl.textContent='Error: '+(e.message||e); statusEl.className='bs-status err'; console.error('Strategy save error:', e); }
  });
  window.bsEditProblem=function(id){
    var list=bsProblemsCache[bsManagingPersonaId]||[];
    var p=list.find(function(x){return x.id===id;});
    if(!p) return;
    bsEditingProblemId=id;
    document.getElementById('bs-prob-text').value=p.problem||'';
    document.getElementById('bs-prob-intensity').value=p.intensity;
    document.getElementById('bs-prob-repeatability').value=p.repeatability;
    document.getElementById('bs-prob-scale').value=p.scale;
    document.getElementById('bs-prob-save').textContent='Save changes';
    var cancelBtn=document.getElementById('bs-prob-cancel-edit');
    if(cancelBtn) cancelBtn.style.display='inline-block';
    document.getElementById('bs-prob-text').scrollIntoView({behavior:'smooth',block:'center'});
  };
  window.bsCancelEditProblem=function(){
    bsEditingProblemId=null;
    document.getElementById('bs-prob-text').value='';
    document.getElementById('bs-prob-intensity').value='1';
    document.getElementById('bs-prob-repeatability').value='1';
    document.getElementById('bs-prob-scale').value='1';
    document.getElementById('bs-prob-save').textContent='+ Add problem';
    var cancelBtn=document.getElementById('bs-prob-cancel-edit');
    if(cancelBtn) cancelBtn.style.display='none';
  };

  // ---------- Wizard navigation ----------
  document.querySelectorAll('.bs-wiz-step').forEach(function(){});
  document.getElementById('bs-wiz-to-2').addEventListener('click', function(){ bsGoToStep(2); });
  document.getElementById('bs-wiz-to-1-b').addEventListener('click', function(){ bsGoToStep(1); });
  document.getElementById('bs-wiz-to-3').addEventListener('click', function(){ bsGoToStep(3); });
  document.getElementById('bs-wiz-to-2-b').addEventListener('click', function(){ bsGoToStep(2); });
  document.getElementById('bs-wiz-to-4').addEventListener('click', function(){ bsGoToStep(4); });
  document.getElementById('bs-wiz-to-3-b').addEventListener('click', function(){ bsGoToStep(3); });
});

function bsComputeUnlocks(){
  var hasBrand=!!bsActiveBrand;
  var hasProduct=bsProducts.some(function(p){return p.brand_id===bsActiveBrand;});
  var hasPersona=bsPersonas.some(function(p){return p.brand_id===bsActiveBrand;});
  return {1:true,2:hasBrand,3:hasBrand&&hasProduct,4:hasBrand&&hasPersona};
}
function renderBsWizardHeader(){
  var unlocks=bsComputeUnlocks();
  var header=document.getElementById('bs-wiz-header');
  var steps=[['1','Brand'],['2','Products'],['3','Audience'],['4','Problems']];
  var html='';
  steps.forEach(function(s,i){
    var n=parseInt(s[0],10);
    var cls=(n===bsStep?'active':'')+' '+(unlocks[n]&&n<bsStep?'done':'')+' '+(!unlocks[n]?'locked':'');
    html+='<div class="bs-wiz-step '+cls+'" onclick="bsGoToStep('+n+')"><div class="bs-wiz-circle">'+n+'</div><div class="bs-wiz-label">'+s[1]+'</div></div>';
    if(i<steps.length-1) html+='<div class="bs-wiz-line '+(unlocks[n+1]?'done':'')+'"></div>';
  });
  header.innerHTML=html;
  var navMap={'bs-wiz-to-2':2,'bs-wiz-to-3':3,'bs-wiz-to-4':4};
  Object.keys(navMap).forEach(function(id){
    var btn=document.getElementById(id); if(!btn) return;
    var ok=unlocks[navMap[id]];
    btn.disabled=!ok; btn.style.opacity=ok?'1':'.4'; btn.style.pointerEvents=ok?'auto':'none';
  });
}
function bsGoToStep(n){
  var unlocks=bsComputeUnlocks();
  if(!unlocks[n]) return;
  bsStep=n;
  try{ localStorage.setItem('bs_step',String(n)); }catch(e){}
  document.querySelectorAll('.bs-wiz-panel').forEach(function(p){ p.classList.toggle('active', parseInt(p.dataset.bsPanel,10)===n); });
  renderBsWizardHeader();
  if(n===4) renderBsProblemPersonaSelect();
}

function renderBsProducts(){
  var holder=document.getElementById('bs-products-list');
  var list=bsProducts.filter(function(p){return p.brand_id===bsActiveBrand;});
  if(list.length===0){ holder.innerHTML='<div style="font-size:12px;color:var(--text3);">No products yet.</div>'; return; }
  holder.innerHTML=list.map(function(p){
    return '<div class="bs-row" data-id="'+p.id+'"><div><div class="name">'+ctEsc(p.name)+'</div><div class="sub">'+ctEsc((p.positioning||'').slice(0,140))+'</div></div><div class="acts"><button type="button" class="bs-link" onclick="bsEditProduct(\''+p.id+'\')">Edit</button><button type="button" class="bs-danger" onclick="bsDeleteProduct(\''+p.id+'\')">Delete</button></div></div>';
  }).join('');
}
async function bsDeleteProduct(id){
  if(!confirm('Delete this product?')) return;
  await sb.from('bs_products').delete().eq('id',id);
  await bsLoadLibrary(); renderBsProducts(); renderBsWizardHeader();
}

function renderBsPersonas(){
  var holder=document.getElementById('bs-personas-list');
  var list=bsPersonas.filter(function(p){return p.brand_id===bsActiveBrand;});
  if(list.length===0){ holder.innerHTML='<div style="font-size:12px;color:var(--text3);">No personas yet.</div>'; return; }
  holder.innerHTML=list.map(function(p){
    var sub=(p.desire?('Desire: '+ctEsc(p.desire)+' · '):'')+ctEsc((p.description||'').slice(0,100));
    return '<div class="bs-row" data-id="'+p.id+'"><div><div class="name">'+ctEsc(p.name)+'</div><div class="sub">'+sub+'</div></div><div class="acts"><button type="button" class="bs-link" onclick="bsEditPersona(\''+p.id+'\')">Edit</button><button type="button" class="bs-link" onclick="bsManagePersona(\''+p.id+'\')">Manage Problems</button><button type="button" class="bs-danger" onclick="bsDeletePersona(\''+p.id+'\')">Delete</button></div></div>';
  }).join('');
}
function bsManagePersona(id){ bsManagingPersonaId=id; bsGoToStep(4); }
async function bsDeletePersona(id){
  if(!confirm('Delete this persona? Its saved problems will be removed too.')) return;
  await sb.from('bs_personas').delete().eq('id',id);
  await bsLoadLibrary(); renderBsPersonas(); renderBsWizardHeader();
}

async function renderBsProblemPersonaSelect(){
  var sel=document.getElementById('bs-prob-persona-select');
  var list=bsPersonas.filter(function(p){return p.brand_id===bsActiveBrand;});
  var current=(bsManagingPersonaId && list.some(function(p){return p.id===bsManagingPersonaId;})) ? bsManagingPersonaId : (list[0]?list[0].id:null);
  sel.innerHTML=list.map(function(p){ return '<option value="'+p.id+'"'+(p.id===current?' selected':'')+'>'+ctEsc(p.name)+'</option>'; }).join('');
  bsManagingPersonaId=current;
  document.getElementById('bs-prob-intensity').innerHTML=bsScoreOptions(1);
  document.getElementById('bs-prob-repeatability').innerHTML=bsScoreOptions(1);
  document.getElementById('bs-prob-scale').innerHTML=bsScoreOptions(1);
  if(bsManagingPersonaId){ await bsLoadProblemsFor(bsManagingPersonaId); renderBsProblemsWorkspace(); }
}
function renderBsProblemsWorkspace(){
  var list=bsProblemsCache[bsManagingPersonaId]||[];
  var holder=document.getElementById('bs-problems-list');
  holder.innerHTML = list.length===0 ? '<div style="font-size:12px;color:var(--text3);">No problems yet.</div>' : list.map(function(p){
    return '<div class="bs-row" data-id="'+p.id+'"><div><div class="name">'+ctEsc(p.problem)+'</div><div class="sub">Intensity '+p.intensity+' · Repeatability '+p.repeatability+' · Scale '+p.scale+' · Score '+p.total_score+'</div></div><div class="acts"><button type="button" class="bs-link" onclick="bsEditProblem(\''+p.id+'\')">Edit</button><button type="button" class="bs-danger" onclick="bsDeleteProblem(\''+p.id+'\')">Delete</button></div></div>';
  }).join('');
  var top3=list.slice().sort(function(a,b){return b.total_score-a.total_score;}).slice(0,3);
  var t3holder=document.getElementById('bs-top3-list');
  t3holder.innerHTML = top3.length===0 ? '<div style="font-size:12px;color:var(--text3);">No scores yet.</div>' : top3.map(function(p,i){
    return '<div class="bs-top3"><span><span class="rank">#'+(i+1)+'</span>'+ctEsc(p.problem)+'</span><span>'+p.total_score+'</span></div>';
  }).join('');
}
async function bsDeleteProblem(id){
  if(!confirm('Delete this problem?')) return;
  await sb.from('bs_problems').delete().eq('id',id);
  await bsLoadProblemsFor(bsManagingPersonaId); renderBsProblemsWorkspace();
}

// ---------- Log Creative: libraries ----------
var BS_TYPE_OF_AD={
  unaware:['Pattern Interrupt / Curiosity Hook','Entertainment or Story Lead-in'],
  problem_aware:['Agitate the Pain of Problem → Introduce Solution','Educational Content','Quiz','Image w/ Hook Text Overlay','Video w/ Hook Text Overlay','Problem Statistics','How-To / Tutorial of the Benefit','GPAISACA'],
  solution_aware:['Compare solution types','Mechanism explainer','Objection-handling'],
  product_aware:['Direct comparison vs alternatives','Social proof / testimonial-led','Feature-benefit breakdown'],
  most_aware:['Offer / urgency-led','Retarget with a fresh reason to act now']
};
var BS_HOOK_PATTERNS=[
  ['state_promise','State the Promise','e.g. "Double Your Energy in Just 7 Days."'],
  ['specific_numbers','Use Specific Numbers or Facts','e.g. "How 10,000 Women Beat Fatigue."'],
  ['introduce_newness','Introduce Newness','e.g. "Introducing the World\u2019s First..."'],
  ['bold_claim','Make a Bold Claim','e.g. "Never Feel Sore Again\u2014Guaranteed."'],
  ['reveal_secret','Reveal a Secret','e.g. "The Technique They Don\u2019t Want You to Know."'],
  ['ask_question','Ask a Question','e.g. "Tired of Waking Up Sore?"'],
  ['inspire_aspiration','Inspire Aspiration','e.g. "Recover Like the World\u2019s Top Athletes."'],
  ['self_identity','Appeal to Self-Identity','e.g. "For Those Who Take Recovery Seriously."'],
  ['invoke_curiosity','Invoke Curiosity','e.g. "Why Are These Marks a Sign of Success?"'],
  ['state_problem','State the Problem','e.g. "Struggling with Constant Pain?"'],
  ['use_emotion','Use Emotion','e.g. "Feel Stronger Than Ever."'],
  ['command_attention','Command Attention','e.g. "Boost Your Recovery Now!"'],
  ['challenge_reader','Challenge the Reader','e.g. "Everything You Know Is Wrong."'],
  ['contrast','Use Contrast or Opposites','e.g. "Soothe Pain Without Lifting a Finger."'],
  ['speed_convenience','Promise Speed or Convenience','e.g. "Feel the Difference in 5 Minutes."'],
  ['power_words','Use Power Words','"Finally," "Discover," "Proven," "Revealed."'],
  ['how_to','Frame as a How-To','e.g. "How to Eliminate Soreness Forever."'],
  ['visual_language','Use Visual Language','e.g. "Feel Your Muscles Relax."'],
  ['safety_comfort','Appeal to Safety or Comfort','e.g. "Safe, Gentle Relief."'],
  ['relatable','Make It Relatable','e.g. "We Know Soreness Is a Pain."'],
  ['highlight_results','Highlight Results','e.g. "Recover Faster Than Ever."'],
  ['shock_value','Use Shock Value','e.g. "Why Your Routine Is Hurting You."'],
  ['simplify','Simplify Complexity','e.g. "The Solution You\u2019ve Been Waiting For."'],
  ['speak_directly','Speak Directly to the Reader','e.g. "You Deserve to Feel Better."'],
  ['trends','Piggyback on Trends','e.g. "Why Top Athletes Swear By This."'],
  ['educate_sell','Educate While Selling','e.g. "What Makes This #1?"'],
  ['metaphor','Use Metaphors or Analogies','e.g. "Like a Personal Masseuse."'],
  ['novelty','Appeal to Novelty or Innovation','e.g. "The Device Changing How We Heal."'],
  ['common_mistake','Point Out a Common Mistake','e.g. "The #1 Mistake People Make."'],
  ['tap_fear','Tap into Fear','e.g. "What You Don\u2019t Know Could Hurt You."'],
  ['provide_list','Provide a List','e.g. "Top 5 Tips for Faster Recovery."']
];

function bsPopulateLogStaticFields(){
  var awEl=document.getElementById('bs-f-awareness');
  awEl.innerHTML='<option value="">Select…</option>'+BS_AWARENESS.map(function(a){return '<option value="'+a[0]+'">'+ctEsc(a[1].split(' — ')[0])+'</option>';}).join('');
  var hookHolder=document.getElementById('bs-f-hooks');
  hookHolder.innerHTML=BS_HOOK_PATTERNS.map(function(h){
    return '<label style="display:flex;gap:8px;align-items:flex-start;font-size:12px;padding:4px;border-radius:6px;cursor:pointer;"><input type="checkbox" value="'+h[0]+'" class="bs-f-hook-cb" style="margin-top:3px;accent-color:var(--yellow);" /><span><b>'+ctEsc(h[1])+'</b> — <span style="color:var(--text3);">'+ctEsc(h[2])+'</span></span></label>';
  }).join('');
  hookHolder.querySelectorAll('.bs-f-hook-cb').forEach(function(cb){
    cb.addEventListener('change', function(){
      if(hookHolder.querySelectorAll('.bs-f-hook-cb:checked').length>3){ cb.checked=false; showNotif('Up to 3 hook patterns only.','error'); }
    });
  });
  awEl.addEventListener('change', bsUpdateTypeOfAdOptions);
}
function bsUpdateTypeOfAdOptions(){
  var opts=BS_TYPE_OF_AD[document.getElementById('bs-f-awareness').value]||[];
  document.getElementById('bs-f-typeofad').innerHTML='<option value="">Select…</option>'+opts.map(function(o){return '<option value="'+ctEsc(o)+'">'+ctEsc(o)+'</option>';}).join('');
}

document.addEventListener('DOMContentLoaded', function(){
  var brandSel=document.getElementById('bs-f-brand');
  if(!brandSel) return;
  bsPopulateLogStaticFields();

  brandSel.addEventListener('change', bsOnLogBrandChange);
  document.getElementById('bs-f-product').addEventListener('change', function(){
    var p=bsProducts.find(function(x){return x.id===document.getElementById('bs-f-product').value;});
    var wrap=document.getElementById('bs-f-positioning-wrap');
    if(p && p.positioning){ document.getElementById('bs-f-positioning-display').textContent=p.positioning; wrap.hidden=false; }
    else{ wrap.hidden=true; }
  });
  document.getElementById('bs-f-persona').addEventListener('change', async function(){
    var id=document.getElementById('bs-f-persona').value;
    var p=bsPersonas.find(function(x){return x.id===id;});
    document.getElementById('bs-f-desire').value = p ? (p.desire||'') : '';
    if(p && p.market_awareness){ document.getElementById('bs-f-awareness').value=p.market_awareness; bsUpdateTypeOfAdOptions(); }
    var probSel=document.getElementById('bs-f-problem');
    probSel.innerHTML='<option value="">Select problem…</option>';
    if(!id) return;
    var problems=await bsLoadProblemsFor(id);
    var ranked=problems.slice().sort(function(a,b){return b.total_score-a.total_score;});
    probSel.innerHTML='<option value="">Select problem…</option>'+ranked.map(function(pr,i){ return '<option value="'+pr.id+'">'+(i===0?'\u2b50 ':'')+ctEsc(pr.problem)+' (Score '+pr.total_score+')</option>'; }).join('');
  });

  document.getElementById('bs-f-submit').addEventListener('click', bsSubmitCreative);
});

function bsOnLogBrandChange(){
  var brandId=document.getElementById('bs-f-brand').value;
  document.getElementById('bs-f-product').innerHTML='<option value="">Select product…</option>'+bsProducts.filter(function(p){return p.brand_id===brandId;}).map(function(p){return '<option value="'+p.id+'">'+ctEsc(p.name)+'</option>';}).join('');
  document.getElementById('bs-f-persona').innerHTML='<option value="">Select persona…</option>'+bsPersonas.filter(function(p){return p.brand_id===brandId;}).map(function(p){return '<option value="'+p.id+'">'+ctEsc(p.name)+'</option>';}).join('');
  document.getElementById('bs-f-desire').value='';
  document.getElementById('bs-f-positioning-wrap').hidden=true;
  document.getElementById('bs-f-problem').innerHTML='<option value="">Select problem…</option>';
}
function bsPopulateLogBrandSelect(){
  var sel=document.getElementById('bs-f-brand');
  var current=sel.value;
  sel.innerHTML='<option value="">Select brand…</option>'+Object.keys(bsBrands).map(function(id){return '<option value="'+ctEsc(id)+'">'+ctEsc(bsBrands[id].name)+'</option>';}).join('');
  if(bsBrands[current]) sel.value=current;
}

async function bsSubmitCreative(){
  var statusEl=document.getElementById('bs-f-status');
  var name=document.getElementById('bs-f-name').value.trim();
  var creator=document.getElementById('bs-f-creator').value.trim();
  var by=document.getElementById('bs-f-by').value.trim();
  var tagsRaw=document.getElementById('bs-f-tags').value.trim();
  var tags=tagsRaw?tagsRaw.split(',').map(function(t){return t.trim();}).filter(Boolean):[];
  var hookPatterns=Array.from(document.querySelectorAll('.bs-f-hook-cb:checked')).map(function(cb){
    var found=BS_HOOK_PATTERNS.find(function(h){return h[0]===cb.value;});
    return found?found[1]:cb.value;
  });
  var personaId=document.getElementById('bs-f-persona').value||null;
  var problemId=document.getElementById('bs-f-problem').value||null;
  var problemText=null;
  if(personaId && bsProblemsCache[personaId]){
    var pr=bsProblemsCache[personaId].find(function(p){return p.id===problemId;});
    if(pr) problemText=pr.problem;
  }

  if(!name && !creator){ statusEl.textContent='Add at least a title or a concept creator.'; statusEl.className='bs-status err'; return; }

  var payload={
    ad_name: name || ('Untitled — '+new Date().toLocaleDateString()),
    script: document.getElementById('bs-f-script').value.trim(),
    concept_link: document.getElementById('bs-f-conceptlink').value.trim(),
    adset_link: document.getElementById('bs-f-adsetlink').value.trim(),
    ads_manager_link: document.getElementById('bs-f-adsmgrlink').value.trim(),
    tags: tags,
    concept_creator: creator || 'Unassigned',
    editor: document.getElementById('bs-f-editor').value.trim(),
    submitted_by: by || creator || 'Unknown',
    page: document.getElementById('bs-f-page').value.trim() || null,
    date_launched: document.getElementById('bs-f-date').value || null,
    brand_id: document.getElementById('bs-f-brand').value || null,
    product_id: document.getElementById('bs-f-product').value || null,
    persona_id: personaId,
    problem_id: problemId,
    problem_text: problemText,
    desire: document.getElementById('bs-f-desire').value || null,
    market_awareness: document.getElementById('bs-f-awareness').value || null,
    hypothesis: document.getElementById('bs-f-hypothesis').value.trim(),
    type_of_ad: document.getElementById('bs-f-typeofad').value || null,
    hook_patterns: hookPatterns,
    headline: document.getElementById('bs-f-headline').value.trim(),
    ad_copy: document.getElementById('bs-f-adcopy').value.trim(),
    format: document.getElementById('bs-f-format').value || null,
    sizing: document.getElementById('bs-f-sizing').value.trim() || null
  };

  statusEl.innerHTML='Saving…'; statusEl.className='bs-status';
  try{
    var r=await sb.from('bs_creatives').insert(payload);
    if(r.error) throw r.error;
    statusEl.textContent='Logged ✓'; statusEl.className='bs-status ok';
    showNotif('Creative logged! ✓','success');
    ['bs-f-creator','bs-f-editor','bs-f-name','bs-f-page','bs-f-date','bs-f-by','bs-f-tags','bs-f-conceptlink','bs-f-script','bs-f-hypothesis','bs-f-headline','bs-f-adcopy','bs-f-adsetlink','bs-f-adsmgrlink','bs-f-sizing'].forEach(function(id){ document.getElementById(id).value=''; });
    document.getElementById('bs-f-brand').value='';
    bsOnLogBrandChange();
    document.getElementById('bs-f-format').value='';
    document.querySelectorAll('.bs-f-hook-cb').forEach(function(cb){cb.checked=false;});
    setTimeout(function(){statusEl.textContent='';},3000);
  }catch(e){
    statusEl.textContent="Couldn't save: "+(e.message||e); statusEl.className='bs-status err';
  }
}

// ---------- Strategy fields inside the "Add creative" form ----------
async function obBsSyncStrategyFields(){
  if(Object.keys(bsBrands).length===0) await bsLoadBrands();
  if(bsProducts.length===0 && bsPersonas.length===0) await bsLoadLibrary();

  var brandSel=document.getElementById('ob-bs-brand');
  if(brandSel && !brandSel.dataset.wired){
    brandSel.dataset.wired='1';
    brandSel.innerHTML='<option value="">Select brand…</option>'+Object.keys(bsBrands).map(function(id){ return '<option value="'+escapeHtml(id)+'">'+escapeHtml(bsBrands[id].name)+'</option>'; }).join('');
    brandSel.addEventListener('change', obBsOnBrandChange);

    var awSel=document.getElementById('ob-bs-awareness');
    awSel.innerHTML='<option value="">Select…</option>'+BS_AWARENESS.map(function(a){ return '<option value="'+a[0]+'">'+escapeHtml(a[1].split(' — ')[0])+'</option>'; }).join('');
    var soSel=document.getElementById('ob-bs-sophistication');
    var BS_SOPHISTICATION=[['first','First Stage — Be Simple and Direct'],['second','Second Stage — Enlarge the working claim'],['third','Third Stage — New mechanism'],['fourth','Fourth Stage — Elaborate the mechanism']];
    soSel.innerHTML='<option value="">Select…</option>'+BS_SOPHISTICATION.map(function(s){ return '<option value="'+s[0]+'">'+escapeHtml(s[1].split(' — ')[0])+'</option>'; }).join('');

    document.getElementById('ob-bs-persona').addEventListener('change', obBsOnPersonaChange);
    awSel.addEventListener('change', function(){ bsRenderTypeOfAdChecks('ob-typeofad-checks', awSel.value, []); if(typeof obRecalcFormHeight==='function') obRecalcFormHeight(); });
    bsRenderHookChecks('ob-hook-checks', []);
    bsWireCustomAdd('ob-typeofad-custom','ob-typeofad-add','ob-typeofad-checks',3);
    bsWireCustomAdd('ob-hook-custom','ob-hook-add','ob-hook-checks',3);
  } else if(brandSel){
    // brand list may have changed since last open — refresh options, keep selection if still valid
    var cur=brandSel.value;
    brandSel.innerHTML='<option value="">Select brand…</option>'+Object.keys(bsBrands).map(function(id){ return '<option value="'+escapeHtml(id)+'">'+escapeHtml(bsBrands[id].name)+'</option>'; }).join('');
    if(Object.keys(bsBrands).indexOf(cur)>-1) brandSel.value=cur;
  }
}
function obBsOnBrandChange(){
  var brandId=document.getElementById('ob-bs-brand').value;
  var prodSel=document.getElementById('ob-bs-product');
  var perSel=document.getElementById('ob-bs-persona');
  prodSel.innerHTML='<option value="">Select product…</option>'+bsProducts.filter(function(p){return p.brand_id===brandId;}).map(function(p){ return '<option value="'+p.id+'">'+escapeHtml(p.name)+'</option>'; }).join('');
  perSel.innerHTML='<option value="">Select persona…</option>'+bsPersonas.filter(function(p){return p.brand_id===brandId;}).map(function(p){ return '<option value="'+p.id+'">'+escapeHtml(p.name)+'</option>'; }).join('');
  document.getElementById('ob-bs-problem').innerHTML='<option value="">Select problem…</option>';
}
async function obBsOnPersonaChange(){
  var personaId=document.getElementById('ob-bs-persona').value;
  var probSel=document.getElementById('ob-bs-problem');
  probSel.innerHTML='<option value="">Select problem…</option>';
  if(!personaId) return;
  var problems=await bsLoadProblemsFor(personaId);
  var ranked=problems.slice().sort(function(a,b){return b.total_score-a.total_score;});
  probSel.innerHTML='<option value="">Select problem…</option>'+ranked.map(function(p,i){ return '<option value="'+p.id+'">'+(i===0?'⭐ ':'')+escapeHtml(p.problem)+' (Score '+p.total_score+')</option>'; }).join('');
}

// ---------- Type of Ad + Hook Pattern libraries (same as Soul Luna Creative Tracker) ----------
var BS_TYPE_OF_AD = {
  unaware: ['Pattern Interrupt / Curiosity Hook — no problem or product named yet','Entertainment or Story Lead-in'],
  problem_aware: [
    'Agitate the Pain of Problem → Introduce Solution for the first time',
    'Educational Content — what\u2019s causing the pain, what solutions exist, why it matters now',
    'Quiz','Image w/ Hook Pattern Text Overlay','Video w/ Hook Pattern Text Overlay',
    'Problem Statistics — validate the struggle',
    'How-To / Tutorial of the Benefit — no solution introduced yet',
    'GPAISACA — Hook → Problem → Agitate → Invalidate Other Solutions → Solution → Action → Credibility → Action → Outro',
  ],
  solution_aware: [
    'Compare solution types — position product as best of category',
    'Mechanism explainer — why this type of solution works',
    'Objection-handling for this type of solution',
  ],
  product_aware: ['Direct comparison vs alternatives','Social proof / testimonial-led','Feature-benefit breakdown of your product specifically'],
  most_aware: ['Offer / urgency-led — promo, limited slots, deadline','Retarget with a fresh reason to act now'],
};
var BS_HOOK_PATTERNS=[
  ['state_promise','State the Promise','Directly communicate the benefit. e.g. "Double Your Energy in Just 7 Days."'],
  ['specific_numbers','Use Specific Numbers or Facts','Specifics build credibility. e.g. "How 10,000 Women Beat Fatigue\u2014And How You Can Too."'],
  ['introduce_newness','Introduce Newness','Something never seen before. e.g. "Introducing the World\u2019s First Smart Cupping Device."'],
  ['bold_claim','Make a Bold Claim','Confident, attention-grabbing. e.g. "Never Feel Sore Again\u2014Guaranteed."'],
  ['reveal_secret','Reveal a Secret','Product as insider truth. e.g. "The Ancient Recovery Technique Athletes Don\u2019t Want You to Know."'],
  ['ask_question','Ask a Question','Engage curiosity directly. e.g. "Tired of Waking Up Sore?"'],
  ['inspire_aspiration','Inspire Aspiration','Tap the desire to improve. e.g. "Recover Like the World\u2019s Top Athletes."'],
  ['self_identity','Appeal to Self-Identity','See themselves in a select group. e.g. "For Those Who Take Recovery as Seriously as Training."'],
  ['invoke_curiosity','Invoke Curiosity','Mystery or intrigue. e.g. "Why Are These Marks a Sign of Success?"'],
  ['state_problem','State the Problem','Acknowledge the pain point directly. e.g. "Struggling with Constant Muscle Pain?"'],
  ['use_emotion','Use Emotion','Pride, fear, hope, or relief. e.g. "Feel Stronger Than Ever\u2014Starting Today."'],
  ['command_attention','Command Attention','Action verbs to energize. e.g. "Boost Your Recovery Now!"'],
  ['challenge_reader','Challenge the Reader','Provocative or contrarian. e.g. "Everything You Know About Pain Relief Is Wrong."'],
  ['contrast','Use Contrast or Opposites','Unexpected pairing. e.g. "Soothe Pain Without Lifting a Finger."'],
  ['speed_convenience','Promise Speed or Convenience','How fast results come. e.g. "Feel the Difference in Just 5 Minutes."'],
  ['power_words','Use Power Words','"Finally," "Discover," "Proven," "Revealed." e.g. "Discover the Secret to Pain-Free Recovery."'],
  ['how_to','Frame as a How-To','Instructional. e.g. "How to Eliminate Muscle Soreness Forever."'],
  ['visual_language','Use Visual Language','Vivid mental picture. e.g. "Feel Your Muscles Relax Like Never Before."'],
  ['safety_comfort','Appeal to Safety or Comfort','Address fear of danger/discomfort. e.g. "Safe, Gentle Relief for Even the Most Sensitive Muscles."'],
  ['relatable','Make It Relatable','Resonates with their experience. e.g. "We Know Soreness Can Be a Pain\u2014Let\u2019s Fix It."'],
  ['highlight_results','Highlight Results','Outcomes over features. e.g. "Recover Faster and Feel Better Than Ever."'],
  ['shock_value','Use Shock Value','Unexpected or controversial. e.g. "Why Your Recovery Routine Is Hurting You."'],
  ['simplify','Simplify Complexity','Make it easy to understand. e.g. "The Recovery Solution You\u2019ve Been Waiting For."'],
  ['speak_directly','Speak Directly to the Reader','Use "you." e.g. "You Deserve to Feel Better\u2014We Can Help."'],
  ['trends','Piggyback on Trends','Reference something popular. e.g. "Why Top Athletes Swear By This Therapy."'],
  ['nostalgia','Tap into Nostalgia','Longing for the past. e.g. "Rediscover the Ancient Healing Practice Backed by Modern Science."'],
  ['educate_sell','Educate While Selling','Teach something new. e.g. "What Makes Cupping Therapy the #1 Recovery Trend?"'],
  ['metaphor','Use Metaphors or Analogies','Explain creatively. e.g. "This Device Works Like a Personal Masseuse\u2014Anytime, Anywhere."'],
  ['novelty','Appeal to Novelty or Innovation','Cutting-edge angle. e.g. "The Revolutionary Device Changing How We Heal."'],
  ['common_mistake','Point Out a Common Mistake','e.g. "The #1 Mistake People Make When Recovering."'],
  ['tap_fear','Tap into Fear','e.g. "What You Don\u2019t Know About This Could Hurt You."'],
  ['provide_list','Provide a List','e.g. "The Top 5 Tips for Faster Recovery."'],
  ['announce_discovery','Announce a Discovery','e.g. "Scientists Discover a New Way to Ease Muscle Pain."'],
];

function bsWireCheckLimit(containerId, max){
  document.querySelectorAll('.'+containerId+'-cb').forEach(function(cb){
    cb.onchange=function(){
      if(document.querySelectorAll('.'+containerId+'-cb:checked').length>max){ cb.checked=false; showNotif('Hanggang '+max+' lang.','error'); }
    };
  });
}
function bsRenderHookChecks(containerId, selected){
  var holder=document.getElementById(containerId);
  if(!holder) return;
  holder.innerHTML=BS_HOOK_PATTERNS.map(function(h){
    var checked=(selected||[]).indexOf(h[1])>-1;
    return '<label class="bs-check-opt"><input type="checkbox" value="'+h[1]+'" class="'+containerId+'-cb"'+(checked?' checked':'')+' /><span><b>'+escapeHtml(h[1])+'</b> \u2014 '+escapeHtml(h[2])+'</span></label>';
  }).join('');
  bsWireCheckLimit(containerId,3);
}
function bsCollectChecks(containerId){
  return Array.from(document.querySelectorAll('.'+containerId+'-cb:checked')).map(function(cb){ return cb.value; });
}
function bsWireCustomAdd(inputId, btnId, containerId, max){
  var btn=document.getElementById(btnId);
  if(!btn || btn.dataset.wired) return;
  btn.dataset.wired='1';
  btn.addEventListener('click', function(){
    var input=document.getElementById(inputId);
    var val=input.value.trim();
    if(!val) return;
    if(document.querySelectorAll('.'+containerId+'-cb:checked').length>=max){ showNotif('Hanggang '+max+' lang.','error'); return; }
    var holder=document.getElementById(containerId);
    if(holder.children.length===1 && holder.children[0].tagName!=='LABEL') holder.innerHTML='';
    var label=document.createElement('label');
    label.className='bs-check-opt';
    label.innerHTML='<input type="checkbox" value="'+escapeHtml(val)+'" class="'+containerId+'-cb" checked /><span>'+escapeHtml(val)+' (custom)</span>';
    holder.appendChild(label);
    bsWireCheckLimit(containerId,max);
    input.value='';
    if(typeof obRecalcFormHeight==='function') obRecalcFormHeight();
  });
}
function bsRenderTypeOfAdChecks(containerId, awarenessVal, selected){
  var holder=document.getElementById(containerId);
  if(!holder) return;
  var opts=BS_TYPE_OF_AD[awarenessVal]||[];
  if(opts.length===0){ holder.innerHTML='<div style="font-size:11px;color:var(--text3);padding:6px;">Pumili muna ng Market Awareness\u2026</div>'; return; }
  holder.innerHTML=opts.map(function(o){
    var checked=(selected||[]).indexOf(o)>-1;
    return '<label class="bs-check-opt"><input type="checkbox" value="'+escapeHtml(o)+'" class="'+containerId+'-cb"'+(checked?' checked':'')+' /><span>'+escapeHtml(o)+'</span></label>';
  }).join('');
  bsWireCheckLimit(containerId,3);
}

// ---------- Copy Details for GPT (from the Details modal) ----------
function bsCopyDetailsForGpt(c){
  var statusEl=document.getElementById('obd-copy-status');
  var product=bsProducts.find(function(p){return p.id===document.getElementById('obd-bs-product').value;});
  var persona=bsPersonas.find(function(p){return p.id===document.getElementById('obd-bs-persona').value;});
  var awarenessVal=document.getElementById('obd-bs-awareness').value;
  var sophisticationVal=document.getElementById('obd-bs-sophistication').value;
  var awarenessFull=BS_AWARENESS.find(function(a){return a[0]===awarenessVal;});
  var typeOfAdList=bsCollectChecks('obd-typeofad-checks');
  var hookList=bsCollectChecks('obd-hook-checks');
  var headline=(document.getElementById('obd-bs-headline').value||'').trim();
  var problemSel=document.getElementById('obd-bs-problem');
  var problemText=problemSel.options[problemSel.selectedIndex]?problemSel.options[problemSel.selectedIndex].text:'';

  var txt='Ikaw ay isang copywriter para sa Facebook ads. Taglish ang gamitin mo, natural, hindi corporate ang tono.\n\n';
  if(product) txt+='PRODUCT: '+product.name+'\nPositioning: '+(product.positioning||'')+'\n\n';
  if(persona) txt+='PERSONA: '+persona.name+(persona.description?(' — '+persona.description):'')+'\n';
  if(persona && persona.desire) txt+='Desire: '+persona.desire+'\n';
  if(problemText && problemText!=='Select problem…') txt+='Problem: '+problemText+'\n';
  if(awarenessFull) txt+='Market Awareness: '+awarenessFull[1]+'\n';
  if(sophisticationVal) txt+='Market Sophistication: '+sophisticationVal+'\n';
  if(headline) txt+='Current Headline: '+headline+'\n';
  txt+='\n';
  if(typeOfAdList.length) txt+='TYPE OF AD: '+typeOfAdList.join(', ')+'\n';
  if(hookList.length) txt+='HOOK PATTERN(S) TO USE: '+hookList.join(', ')+'\n';
  txt+='\n';
  txt+='TASK:\nGumawa ng buong video ad script na naka-target sa persona at problem sa itaas, gamit ang Type of Ad at Hook Pattern(s) na nabanggit. Taglish, casual, parang totoong tao ang nagsasalita — hindi corporate. Isama rin ang suggested visual direction bawat segment.';

  navigator.clipboard.writeText(txt).then(function(){
    statusEl.textContent='Nakopya ✓ — i-paste sa ChatGPT/Claude.'; statusEl.style.color='var(--green)';
    setTimeout(function(){ statusEl.textContent=''; },3000);
  }).catch(function(){
    var ta=document.createElement('textarea'); ta.value=txt; document.body.appendChild(ta); ta.select();
    try{ document.execCommand('copy'); statusEl.textContent='Nakopya ✓'; statusEl.style.color='var(--green)'; }
    catch(e){ statusEl.textContent='Hindi na-copy — subukan ulit.'; statusEl.style.color='var(--red)'; }
    document.body.removeChild(ta);
  });
}

function obRecalcFormHeight(){
  var wrap=document.getElementById('ob-form');
  if(!wrap) return;
  var formIsOpen=wrap.style.maxHeight && wrap.style.maxHeight!=='0px';
  if(formIsOpen){
    setTimeout(function(){
      var cap=Math.round(window.innerHeight*0.75);
      wrap.style.maxHeight=Math.min(wrap.scrollHeight,cap)+'px';
      wrap.style.overflowY=wrap.scrollHeight>cap?'auto':'hidden';
    }, 10);
  }
}
function obToggleStrategySection(){
  var body=document.getElementById('ob-strategy-body');
  var chevron=document.getElementById('ob-strategy-chevron');
  var isOpen=body.style.display!=='none';
  body.style.display=isOpen?'none':'block';
  chevron.style.transform=isOpen?'rotate(0deg)':'rotate(180deg)';
  obRecalcFormHeight();
}

function obSetDatePreset(preset){
  var now=new Date();
  var y=now.getFullYear(), m=now.getMonth();
  if(preset==='last_month'){ m=m-1; if(m<0){ m=11; y=y-1; } }
  var first=new Date(y,m,1);
  var last=new Date(y,m+1,0);
  function toISO(d){ return d.toISOString().slice(0,10); }
  document.getElementById('ob-date-from').value=toISO(first);
  document.getElementById('ob-date-to').value=toISO(last);
  obRenderRows();
}

// ---------- Continue from Strategy Step 4 straight into Add Creative ----------
document.addEventListener('DOMContentLoaded', function(){
  var contBtn=document.getElementById('bs-continue-to-add-creative');
  if(contBtn){
    contBtn.addEventListener('click', async function(){
      if(bsLockedBrandId){
        cbSwitchView('list');
        var cwrap=document.getElementById('cb-form');
        var cIsOpen=cwrap.style.maxHeight && cwrap.style.maxHeight!=='0px';
        if(!cIsOpen) cbToggleForm();
        if(bsManagingPersonaId){
          var cbPersonaSel=document.getElementById('cb-bs-persona');
          if(cbPersonaSel){ cbPersonaSel.value=bsManagingPersonaId; await cbOnPersonaChange(); }
        }
        var cbody=document.getElementById('cb-strategy-body');
        if(cbody && cbody.style.display==='none') cbToggleStrategySection();
        setTimeout(function(){
          var ctarget=document.getElementById('cb-strategy-body');
          if(ctarget) ctarget.scrollIntoView({behavior:'smooth',block:'start'});
        },150);
        return;
      }
      obSwitchView('list');
      var wrap=document.getElementById('ob-form');
      var isOpen=wrap.style.maxHeight && wrap.style.maxHeight!=='0px';
      if(!isOpen) obToggleForm();
      await obBsSyncStrategyFields();
      if(bsActiveBrand){
        document.getElementById('ob-bs-brand').value=bsActiveBrand;
        obBsOnBrandChange();
      }
      if(bsManagingPersonaId){
        document.getElementById('ob-bs-persona').value=bsManagingPersonaId;
        await obBsOnPersonaChange();
      }
      var body=document.getElementById('ob-strategy-body');
      if(body && body.style.display==='none') obToggleStrategySection();
      setTimeout(function(){
        var target=document.getElementById('ob-strategy-body');
        if(target) target.scrollIntoView({behavior:'smooth',block:'start'});
      },150);
    });
  }
  var copyBtn=document.getElementById('bs-copy-strategy-prompt');
  if(copyBtn){
    copyBtn.addEventListener('click', async function(){
      var statusEl=document.getElementById('bs-copy-strategy-status');
      var b=bsBrands[bsActiveBrand];
      var products=bsProducts.filter(function(p){return p.brand_id===bsActiveBrand;});
      var persona=bsPersonas.find(function(p){return p.id===bsManagingPersonaId;});
      var problems=(bsProblemsCache[bsManagingPersonaId]||[]).slice().sort(function(a,b){return b.total_score-a.total_score;}).slice(0,3);
      var txt='Ikaw ay isang creative strategist at copywriter para sa Facebook ads. Taglish ang gamitin mo, natural, hindi corporate ang tono.\n\n';
      txt+='BRAND: '+(b?b.name:'')+'\n';
      if(b && b.description) txt+=b.description+'\n';
      txt+='\n';
      if(products.length){
        txt+='PRODUCT/S:\n';
        products.forEach(function(p){ txt+='- '+p.name+(p.details?(' ('+p.details+')'):'')+': '+(p.positioning||'')+'\n'; });
        txt+='\n';
      }
      if(persona){
        txt+='PERSONA: '+persona.name+(persona.description?(' — '+persona.description):'')+'\n';
        if(persona.desire) txt+='Desire: '+persona.desire+'\n';
        if(persona.market_awareness) txt+='Market Awareness: '+bsLabelFor(BS_AWARENESS,persona.market_awareness)+'\n';
        if(persona.market_sophistication) txt+='Market Sophistication: '+persona.market_sophistication+'\n';
      }
      txt+='\n';
      if(problems.length){
        txt+='TOP PROBLEMS (ranked, Intensity × Repeatability × Scale):\n';
        problems.forEach(function(p,i){ txt+=(i+1)+'. '+p.problem+' (Score: '+p.total_score+')\n'; });
        txt+='\n';
      }
      txt+='TASK:\nGumawa ng creative concept at buong video ad script na naka-target sa persona at problem sa itaas. Taglish, casual, parang totoong tao ang nagsasalita — hindi corporate. Isama rin ang suggested visual direction bawat segment.';

      try{
        await navigator.clipboard.writeText(txt);
        statusEl.textContent='Nakopya ✓ — i-paste sa ChatGPT/Claude.'; statusEl.className='bs-status ok';
        setTimeout(function(){statusEl.textContent='';},3000);
      }catch(err){
        var ta=document.createElement('textarea'); ta.value=txt; document.body.appendChild(ta); ta.select();
        try{ document.execCommand('copy'); statusEl.textContent='Nakopya ✓'; statusEl.className='bs-status ok'; }
        catch(e2){ statusEl.textContent='Hindi na-copy — subukan ulit.'; statusEl.className='bs-status err'; }
        document.body.removeChild(ta);
      }
    });
  }
});

// =====================================================================
// CLIENT BRAND CREATIVES — separate module, reuses the shared Strategy
// library (bs_brands/bs_products/bs_personas/bs_problems) but its own
// independent client_creatives table.
// =====================================================================
var cbActiveClient=null, cbItems=[], cbInitialized=false;

async function loadClientBrandCreatives(){
  cbInitParticles();
  var _cf=document.getElementById('cb-form');
  if(_cf){ _cf.style.maxHeight='0'; _cf.style.opacity='0'; _cf.style.marginBottom='0'; _cf.style.paddingTop='0'; _cf.style.paddingBottom='0'; }
  var _clbl=document.getElementById('cb-toggle-label'); if(_clbl) _clbl.textContent='+ Add creative';
  if(!cbInitialized){
    cbInitialized=true;
    if(Object.keys(bsBrands).length===0) await bsLoadBrands();
    if(bsProducts.length===0 && bsPersonas.length===0) await bsLoadLibrary();
    var sel=document.getElementById('cb-client-select');
    sel.innerHTML='<option value="">Select client…</option>'+Object.keys(bsBrands).map(function(id){ return '<option value="'+escapeHtml(id)+'">'+escapeHtml(bsBrands[id].name)+'</option>'; }).join('');
    try{ var saved=localStorage.getItem('cb_active_client'); if(saved && bsBrands[saved]){ sel.value=saved; cbActiveClient=saved; } }catch(e){}
    sel.addEventListener('change', function(){
      cbActiveClient=sel.value;
      try{ localStorage.setItem('cb_active_client', cbActiveClient); }catch(e){}
      cbOnClientChange();
    });
    document.getElementById('cb-client-add-toggle').addEventListener('click', function(){
      var block=document.getElementById('cb-client-add-block');
      block.style.display = block.style.display==='none' ? 'flex' : 'none';
    });
    document.getElementById('cb-save-client').addEventListener('click', async function(){
      var statusEl=document.getElementById('cb-client-status');
      var name=document.getElementById('cb-new-client-name').value.trim();
      var site=document.getElementById('cb-new-client-site').value.trim();
      if(!name){ statusEl.textContent='Type a client name.'; statusEl.className='bs-status err'; return; }
      var id=name.toLowerCase().trim().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'');
      try{
        var r=await sb.from('bs_brands').upsert({id:id,name:name,website:site||null}).select();
        if(r.error) throw r.error;
        await bsLoadBrands();
        var sel2=document.getElementById('cb-client-select');
        sel2.innerHTML='<option value="">Select client…</option>'+Object.keys(bsBrands).map(function(bid){ return '<option value="'+escapeHtml(bid)+'">'+escapeHtml(bsBrands[bid].name)+'</option>'; }).join('');
        sel2.value=id;
        cbActiveClient=id;
        try{ localStorage.setItem('cb_active_client', id); }catch(e){}
        document.getElementById('cb-new-client-name').value='';
        document.getElementById('cb-new-client-site').value='';
        statusEl.textContent='Added ✓'; statusEl.className='bs-status ok';
        cbOnClientChange();
      }catch(e){ statusEl.textContent='Error: '+(e.message||e); statusEl.className='bs-status err'; }
    });
    // (form fields wired once via the DOMContentLoaded listener below)
  }
  if(cbActiveClient) cbOnClientChange();
}
function wireCbFormOnce(){
  if(window.__cbFormWired) return;
  window.__cbFormWired=true;
  var awSel=document.getElementById('cb-bs-awareness');
  awSel.innerHTML='<option value="">Select…</option>'+BS_AWARENESS.map(function(a){ return '<option value="'+a[0]+'">'+escapeHtml(a[1].split(' — ')[0])+'</option>'; }).join('');
  var BS_SOPHISTICATION=[['first','First Stage'],['second','Second Stage'],['third','Third Stage'],['fourth','Fourth Stage']];
  document.getElementById('cb-bs-sophistication').innerHTML='<option value="">Select…</option>'+BS_SOPHISTICATION.map(function(s){ return '<option value="'+s[0]+'">'+escapeHtml(s[1])+'</option>'; }).join('');
  document.getElementById('cb-bs-persona').addEventListener('change', cbOnPersonaChange);
  awSel.addEventListener('change', function(){ bsRenderTypeOfAdChecks('cb-typeofad-checks', awSel.value, []); cbRecalcFormHeight(); });
  bsRenderHookChecks('cb-hook-checks', []);
  bsWireCustomAdd('cb-typeofad-custom','cb-typeofad-add','cb-typeofad-checks',3);
  bsWireCustomAdd('cb-hook-custom','cb-hook-add','cb-hook-checks',3);
  document.getElementById('cb-save-creative-btn').addEventListener('click', cbSaveCreative);
}
function cbOnClientChange(){
  var mainArea=document.getElementById('cb-main-area');
  var emptyState=document.getElementById('cb-empty-state');
  if(!cbActiveClient){ mainArea.style.display='none'; emptyState.style.display='block'; return; }
  mainArea.style.display='block'; emptyState.style.display='none';
  var prodSel=document.getElementById('cb-bs-product');
  var perSel=document.getElementById('cb-bs-persona');
  prodSel.innerHTML='<option value="">Select product…</option>'+bsProducts.filter(function(p){return p.brand_id===cbActiveClient;}).map(function(p){ return '<option value="'+p.id+'">'+escapeHtml(p.name)+'</option>'; }).join('');
  perSel.innerHTML='<option value="">Select persona…</option>'+bsPersonas.filter(function(p){return p.brand_id===cbActiveClient;}).map(function(p){ return '<option value="'+p.id+'">'+escapeHtml(p.name)+'</option>'; }).join('');
  document.getElementById('cb-bs-problem').innerHTML='<option value="">Select problem…</option>';
  if(typeof cbSwitchView==='function') cbSwitchView('list');
  cbLoadCreatives();
}
async function cbOnPersonaChange(){
  var personaId=document.getElementById('cb-bs-persona').value;
  var probSel=document.getElementById('cb-bs-problem');
  probSel.innerHTML='<option value="">Select problem…</option>';
  if(!personaId) return;
  var problems=await bsLoadProblemsFor(personaId);
  var ranked=problems.slice().sort(function(a,b){return b.total_score-a.total_score;});
  probSel.innerHTML='<option value="">Select problem…</option>'+ranked.map(function(p,i){ return '<option value="'+p.id+'">'+(i===0?'⭐ ':'')+escapeHtml(p.problem)+' (Score '+p.total_score+')</option>'; }).join('');
}
function cbToggleStrategySection(){
  var body=document.getElementById('cb-strategy-body');
  var chevron=document.getElementById('cb-strategy-chevron');
  var isOpen=body.style.display!=='none';
  body.style.display=isOpen?'none':'block';
  chevron.style.transform=isOpen?'rotate(0deg)':'rotate(180deg)';
  cbRecalcFormHeight();
}
function cbRecalcFormHeight(){
  var wrap=document.getElementById('cb-form');
  if(!wrap) return;
  var formIsOpen=wrap.style.maxHeight && wrap.style.maxHeight!=='0px';
  if(formIsOpen){
    setTimeout(function(){
      var cap=Math.round(window.innerHeight*0.75);
      wrap.style.maxHeight=Math.min(wrap.scrollHeight,cap)+'px';
      wrap.style.overflowY=wrap.scrollHeight>cap?'auto':'hidden';
    }, 10);
  }
}
function cbToggleForm(){
  var wrap=document.getElementById('cb-form');
  var lbl=document.getElementById('cb-toggle-label');
  var isOpen=wrap.style.maxHeight && wrap.style.maxHeight!=='0px';
  if(isOpen){
    wrap.style.maxHeight='0'; wrap.style.opacity='0'; wrap.style.marginBottom='0'; wrap.style.paddingTop='0'; wrap.style.paddingBottom='0';
    wrap.style.overflowY='hidden';
    lbl.textContent='+ Add creative';
  } else {
    wrap.style.paddingTop='22px'; wrap.style.paddingBottom='22px';
    var cap=Math.round(window.innerHeight*0.75);
    wrap.style.maxHeight=Math.min(wrap.scrollHeight,cap)+'px';
    wrap.style.overflowY=wrap.scrollHeight>cap?'auto':'hidden';
    wrap.style.opacity='1'; wrap.style.marginBottom='16px';
    lbl.textContent='Close form';
  }
}
async function cbHandleFile(input){
  var file=input.files&&input.files[0];
  if(!file) return;
  var empty=document.getElementById('cb-upload-empty');
  var prev=document.getElementById('cb-upload-preview');
  var prog=document.getElementById('cb-upload-progress');
  var img=document.getElementById('cb-preview-img');
  var vid=document.getElementById('cb-preview-vid');
  var nm=document.getElementById('cb-preview-name');
  var isVideo=(file.type||'').startsWith('video');
  var localUrl=URL.createObjectURL(file);

  if(empty) empty.style.display='none';
  if(prog) prog.style.display='flex';
  if(prev) prev.style.display='none';

  try{
    var ext=(file.name.split('.').pop()||(isVideo?'mp4':'png')).toLowerCase();
    var path='client/'+Date.now()+'-'+Math.random().toString(36).slice(2,8)+'.'+ext;
    var upl=await sb.storage.from(STORAGE_BUCKET).upload(path,file,{contentType:file.type||'application/octet-stream',upsert:true});
    if(upl.error) throw upl.error;
    var urlData=sb.storage.from(STORAGE_BUCKET).getPublicUrl(path);
    var publicUrl=urlData?.data?.publicUrl||null;
    var linkInput=document.getElementById('cb-link');
    if(linkInput && !linkInput.value) linkInput.value=publicUrl||'';

    if(prog) prog.style.display='none';
    if(prev) prev.style.display='block';
    if(nm) nm.textContent=file.name;
    if(isVideo){ if(vid){ vid.src=localUrl; vid.style.display='block'; vid.setAttribute('controls','controls'); } if(img) img.style.display='none'; }
    else { if(img){ img.src=localUrl; img.style.display='block'; } if(vid) vid.style.display='none'; }
  }catch(err){
    if(prog) prog.style.display='none';
    if(empty) empty.style.display='flex';
    showNotif('Upload failed: '+(err.message||err),'error');
  }
}
function cbRemoveFile(ev){
  if(ev) ev.stopPropagation();
  var f=document.getElementById('cb-file'); if(f) f.value='';
  var empty=document.getElementById('cb-upload-empty');
  var prev=document.getElementById('cb-upload-preview');
  var prog=document.getElementById('cb-upload-progress');
  if(empty) empty.style.display='flex';
  if(prev) prev.style.display='none';
  if(prog) prog.style.display='none';
}
function cbInitParticles(){
  var box=document.getElementById('cb-particles');
  if(!box || box.childNodes.length) return;
  var anims=['obP1','obP2','obP3','obP4'], out='';
  for(var i=0;i<14;i++){
    var top=Math.floor(Math.random()*92)+4, left=Math.floor(Math.random()*94)+3;
    var sz=Math.floor(Math.random()*4)+3, dur=Math.floor(Math.random()*8)+9, a=anims[i%4];
    out+='<span style="width:'+sz+'px;height:'+sz+'px;top:'+top+'%;left:'+left+'%;animation:'+a+' '+dur+'s ease-in-out infinite"></span>';
  }
  box.innerHTML=out;
}

async function cbSaveCreative(){
  var statusEl=document.getElementById('cb-save-status');
  var page=(document.getElementById('cb-page').value||'').trim();
  if(!page){ statusEl.textContent='Enter a page name.'; statusEl.className='bs-status err'; return; }
  if(!cbActiveClient){ statusEl.textContent='Pick a client first.'; statusEl.className='bs-status err'; return; }
  try{
    var personaId=document.getElementById('cb-bs-persona').value||null;
    var problemId=document.getElementById('cb-bs-problem').value||null;
    var personaObj=bsPersonas.find(function(p){return p.id===personaId;});
    var problemObj=(bsProblemsCache[personaId]||[]).find(function(p){return p.id===problemId;});
    var payload={
      client_brand_id:cbActiveClient,
      page_name:page,
      ad_copy:(document.getElementById('cb-adcopy').value||'').trim()||null,
      link_url:(document.getElementById('cb-link').value||'').trim()||null,
      tag:(document.getElementById('cb-tag').value||'').trim()||null,
      status:'Pending approval',
      angle_hook:(document.getElementById('cb-angle').value||'').trim()||null,
      format:(document.getElementById('cb-format').value||'').trim()||null,
      concept:(document.getElementById('cb-concept').value||'').trim()||null,
      script:(document.getElementById('cb-script').value||'').trim()||null,
      winner_status:'Testing',
      sizing:(document.getElementById('cb-sizing').value||'').trim()||null,
      adset_link:(document.getElementById('cb-adsetlink').value||'').trim()||null,
      ads_manager_link:(document.getElementById('cb-adsmanagerlink').value||'').trim()||null,
      product_id:document.getElementById('cb-bs-product').value||null,
      persona_id:personaId,
      problem_id:problemId,
      problem_text:problemObj?problemObj.problem:null,
      desire:personaObj?personaObj.desire:null,
      market_awareness:document.getElementById('cb-bs-awareness').value||null,
      market_sophistication:document.getElementById('cb-bs-sophistication').value||null,
      type_of_ad:bsCollectChecks('cb-typeofad-checks').join(', ')||null,
      hook_pattern:bsCollectChecks('cb-hook-checks').join(', ')||null,
      headline:(document.getElementById('cb-bs-headline').value||'').trim()||null
    };
    var r=await sb.from('client_creatives').insert(payload);
    if(r.error) throw r.error;
    statusEl.textContent='Creative added ✓'; statusEl.className='bs-status ok';
    ['cb-page','cb-link','cb-sizing','cb-tag','cb-adsetlink','cb-adsmanagerlink','cb-adcopy','cb-angle','cb-format','cb-concept','cb-script','cb-bs-headline'].forEach(function(id){ document.getElementById(id).value=''; });
    document.getElementById('cb-bs-product').value='';
    document.getElementById('cb-bs-persona').value='';
    document.getElementById('cb-bs-problem').innerHTML='<option value="">Select problem…</option>';
    document.getElementById('cb-bs-awareness').value='';
    document.getElementById('cb-bs-sophistication').value='';
    document.querySelectorAll('.cb-hook-checks-cb').forEach(function(cb){ cb.checked=false; });
    bsRenderTypeOfAdChecks('cb-typeofad-checks','',[]);
    cbRemoveFile();
    cbToggleForm();
    await cbLoadCreatives();
    setTimeout(function(){statusEl.textContent='';},3000);
  }catch(e){ statusEl.textContent='Error: '+(e.message||e); statusEl.className='bs-status err'; console.error('Client creative save error:',e); }
}
async function cbLoadCreatives(){
  if(!cbActiveClient){ cbItems=[]; return; }
  try{
    var r=await sb.from('client_creatives').select('*').eq('client_brand_id',cbActiveClient).order('created_at',{ascending:false});
    if(r.error) throw r.error;
    cbItems=r.data||[];
  }catch(e){ cbItems=[]; console.error('cbLoadCreatives error:',e); }
  cbRenderRows();
}
// ========================================================================
// CLIENT BRAND CREATIVES — List/History/Analytics parity with Own Brand
// ========================================================================
var cbWinnerFilterVal='';
var CB_ARCHIVE_MS=48*60*60*1000; // unused directly but kept for parity/reference

function cbIsArchived(c){
  // Published = agad mawala sa List, punta History (same rule as Own Brand)
  return (c.status||'')==='Published';
}

function cbRenderWinnerFilter(){
  var el=document.getElementById('cb-winner-filter');
  if(!el) return;
  var TROPHY='<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><path d="M10 14.66V17a1 1 0 0 1-1 1 2 2 0 0 0-2 2v2"/><path d="M14 14.66V17a1 1 0 0 0 1 1 2 2 0 0 1 2 2v2"/><path d="M17.916 10H19.5A2.5 2.5 0 0 0 22 7.5V5a1 1 0 0 0-1-1h-3"/><path d="M4 22h16"/><path d="M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z"/><path d="M6.084 10H4.5A2.5 2.5 0 0 1 2 7.5V5a1 1 0 0 1 1-1h3"/></svg>';
  var FLASK='<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><path d="M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2"/><path d="M6.453 15h11.094"/><path d="M8.5 2h7"/></svg>';
  var XICO='<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
  var opts=[
    {v:'',label:'All',ic:'',c:'var(--text2)'},
    {v:'Winner',label:'Winner',ic:TROPHY,c:'var(--h-22c55e)'},
    {v:'Testing',label:'Testing',ic:FLASK,c:'var(--h-f59e0b)'},
    {v:'Killed',label:'Killed',ic:XICO,c:'var(--h-ef4444)'}
  ];
  el.innerHTML=opts.map(function(o){
    var active=cbWinnerFilterVal===o.v;
    return '<button type="button" onclick="cbSetWinnerFilter(\''+o.v+'\')" style="font-size:11px;font-weight:650;padding:5px 12px;border-radius:20px;cursor:pointer;display:inline-flex;align-items:center;gap:5px;background:'+(active?'color-mix(in srgb,'+o.c+' 13%,transparent)':'transparent')+';color:'+(active?o.c:'var(--text3)')+';border:0.5px solid '+(active?'color-mix(in srgb,'+o.c+' 33%,transparent)':'var(--border2)')+'">'+(o.ic?o.ic:'')+o.label+'</button>';
  }).join('');
}
function cbSetWinnerFilter(v){ cbWinnerFilterVal=v; cbRenderWinnerFilter(); cbRenderRows(); }

function cbPopulateFormatFilter(){
  var sel=document.getElementById('cb-format-filter');
  if(!sel) return;
  var cur=sel.value;
  var formats=Array.from(new Set((cbItems||[]).map(function(c){return c.format;}).filter(Boolean))).sort();
  sel.innerHTML='<option value="">All formats</option>'+formats.map(function(f){ return '<option value="'+escapeHtml(f)+'">'+escapeHtml(f)+'</option>'; }).join('');
  sel.value=cur;
  var aSel=document.getElementById('cb-angle-filter');
  if(aSel){
    var curA=aSel.value;
    var angles=Array.from(new Set((cbItems||[]).map(function(c){return c.angle_hook;}).filter(Boolean))).sort();
    aSel.innerHTML='<option value="">All angles/hooks</option>'+angles.map(function(a){ return '<option value="'+escapeHtml(a)+'">'+escapeHtml(a)+'</option>'; }).join('');
    aSel.value=curA;
  }
}
function cbClearFilters(){
  var s=document.getElementById('cb-search'); if(s)s.value='';
  var f=document.getElementById('cb-format-filter'); if(f)f.value='';
  var a=document.getElementById('cb-angle-filter'); if(a)a.value='';
  var df=document.getElementById('cb-date-from'); if(df)df.value='';
  var dt=document.getElementById('cb-date-to'); if(dt)dt.value='';
  cbWinnerFilterVal='';
  cbRenderWinnerFilter();
  cbRenderRows();
}
function cbSetDatePreset(preset){
  var now=new Date();
  var y=now.getFullYear(), m=now.getMonth();
  if(preset==='last_month'){ m=m-1; if(m<0){ m=11; y=y-1; } }
  var first=new Date(y,m,1);
  var last=new Date(y,m+1,0);
  function toISO(d){ return d.toISOString().slice(0,10); }
  document.getElementById('cb-date-from').value=toISO(first);
  document.getElementById('cb-date-to').value=toISO(last);
  cbRenderRows();
}

function cbRenderRows(){
  var box=document.getElementById('cb-rows');
  if(!box) return;
  cbRenderWinnerFilter();
  cbPopulateFormatFilter();
  var visible=cbItems.filter(function(c){ return !cbIsArchived(c); });
  if(cbWinnerFilterVal){ visible=visible.filter(function(c){ return (c.winner_status||'Testing')===cbWinnerFilterVal; }); }
  var fmtVal=document.getElementById('cb-format-filter')?.value||'';
  if(fmtVal){ visible=visible.filter(function(c){ return (c.format||'')===fmtVal; }); }
  var angleVal=document.getElementById('cb-angle-filter')?.value||'';
  if(angleVal){ visible=visible.filter(function(c){ return (c.angle_hook||'')===angleVal; }); }
  var q=(document.getElementById('cb-search')?.value||'').toLowerCase().trim();
  if(q){
    visible=visible.filter(function(c){
      var hay=[c.page_name,c.angle_hook,c.concept,c.script,c.format].filter(Boolean).join(' ').toLowerCase();
      return hay.indexOf(q)>=0;
    });
  }
  var dFrom=document.getElementById('cb-date-from')?.value||'';
  var dTo=document.getElementById('cb-date-to')?.value||'';
  if(dFrom||dTo){
    visible=visible.filter(function(c){
      var d=(c.created_at||'').slice(0,10);
      if(!d) return false;
      if(dFrom && d<dFrom) return false;
      if(dTo && d>dTo) return false;
      return true;
    });
  }
  if(!visible.length){ box.innerHTML='<div style="text-align:center;padding:30px;color:var(--text3);font-size:12px;">'+((cbWinnerFilterVal||fmtVal||angleVal||q)?'Walang tugmang creative.':'Walang creatives pa para dito.')+'</div>'; return; }
  box.innerHTML=visible.map(function(c){ return cbBuildRowHtml(c); }).join('');
}

function cbBuildRowHtml(c){
  var linkChips=[
    c.link_url?('<a href="'+c.link_url+'" target="_blank" class="ob-openlink" onclick="event.stopPropagation()" title="Creative file">🎬 Open</a>'):'',
    c.adset_link?('<a href="'+c.adset_link+'" target="_blank" class="ob-openlink" onclick="event.stopPropagation()" title="Adset">📊 Adset</a>'):'',
    c.ads_manager_link?('<a href="'+c.ads_manager_link+'" target="_blank" class="ob-openlink" onclick="event.stopPropagation()" title="Ads Manager">📈 Ads Mgr</a>'):''
  ].filter(Boolean);
  var link=linkChips.length?linkChips.join(' '):'<span class="ob-muted">—</span>';
  var date=c.created_at?new Date(c.created_at).toLocaleDateString('en-PH',{month:'short',day:'numeric'}):'—';
  var st=c.status||'Pending approval';
  var stColors={
    'Pending approval':{bg:'rgba(var(--r-fb923c),0.15)',c:'var(--h-fb923c)'},
    'Draft':{bg:'rgba(var(--r-8a8781),0.15)',c:'var(--h-a6a39c)'},
    'Approved':{bg:'rgba(var(--r-60a5fa),0.15)',c:'var(--h-7db4fb)'},
    'Published':{bg:'rgba(var(--r-5eead4),0.14)',c:'var(--h-5eead4)'}
  };
  var sc=stColors[st]||stColors['Pending approval'];
  var brandColor=obBrandColor(c.page_name);
  var winStatus=c.winner_status||'Testing';
  var TROPHY='<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 14.66V17a1 1 0 0 1-1 1 2 2 0 0 0-2 2v2"/><path d="M14 14.66V17a1 1 0 0 0 1 1 2 2 0 0 1 2 2v2"/><path d="M17.916 10H19.5A2.5 2.5 0 0 0 22 7.5V5a1 1 0 0 0-1-1h-3"/><path d="M4 22h16"/><path d="M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z"/><path d="M6.084 10H4.5A2.5 2.5 0 0 1 2 7.5V5a1 1 0 0 1 1-1h3"/></svg>';
  var FLASK='<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2"/><path d="M6.453 15h11.094"/><path d="M8.5 2h7"/></svg>';
  var XICO='<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
  var winMeta={'Winner':{c:'var(--h-22c55e)',bg:'rgba(var(--r-22c55e),0.14)',ic:TROPHY},'Testing':{c:'var(--h-f59e0b)',bg:'rgba(var(--r-f59e0b),0.14)',ic:FLASK},'Killed':{c:'var(--h-ef4444)',bg:'rgba(var(--r-ef4444),0.14)',ic:XICO}};
  var wm=winMeta[winStatus]||winMeta['Testing'];
  var isAdmin=currentUserRole==='admin';

  var winnerBadge='<div class="ob-status-dd" id="cb-wdd-'+c.id+'" style="position:relative">'
    +'<button class="ob-winpill" onclick="cbWinnerToggle(\''+c.id+'\')" style="background:'+wm.bg+';color:'+wm.c+';border-color:color-mix(in srgb,'+wm.c+' 27%,transparent)">'
    +wm.ic+' '+winStatus
    +'<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="6 9 12 15 18 9"/></svg>'
    +'</button>'
    +'<div class="ob-status-menu" style="display:none;position:absolute;right:0;margin-top:4px;background:var(--h-16161a);border:0.5px solid rgba(var(--r-ffffff),0.1);border-radius:9px;padding:4px;z-index:100;min-width:112px">'
    +'<div onclick="cbWinnerPick(\''+c.id+'\',\'Winner\')" style="padding:7px 10px;border-radius:6px;font-size:11px;color:var(--h-c9c6be);cursor:pointer;display:flex;align-items:center;gap:7px">'+TROPHY+' Winner</div>'
    +'<div onclick="cbWinnerPick(\''+c.id+'\',\'Testing\')" style="padding:7px 10px;border-radius:6px;font-size:11px;color:var(--h-c9c6be);cursor:pointer;display:flex;align-items:center;gap:7px">'+FLASK+' Testing</div>'
    +'<div onclick="cbWinnerPick(\''+c.id+'\',\'Killed\')" style="padding:7px 10px;border-radius:6px;font-size:11px;color:var(--h-c9c6be);cursor:pointer;display:flex;align-items:center;gap:7px">'+XICO+' Killed</div>'
    +'</div></div>';

  var statusPill='<div class="ob-status-dd" id="cb-sdd-'+c.id+'" style="position:relative">'
    +'<button class="ob-statuspill" onclick="cbStatusToggle(\''+c.id+'\')" style="background:'+sc.bg+';color:'+sc.c+';border-color:color-mix(in srgb,'+sc.c+' 27%,transparent)">'
    +st+'<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"/></svg></button>'
    +'<div class="ob-status-menu" style="display:none;position:absolute;margin-top:4px;background:var(--h-16161a);border:0.5px solid rgba(var(--r-ffffff),0.1);border-radius:9px;padding:4px;z-index:100;min-width:150px">'
    +'<div onclick="cbStatusPick(\''+c.id+'\',\'Pending approval\')" style="padding:7px 10px;border-radius:6px;font-size:11px;color:var(--h-c9c6be);cursor:pointer">Pending approval</div>'
    +'<div onclick="cbStatusPick(\''+c.id+'\',\'Approved\')" style="padding:7px 10px;border-radius:6px;font-size:11px;color:var(--h-c9c6be);cursor:pointer">Approved</div>'
    +'<div onclick="cbStatusPick(\''+c.id+'\',\'Published\')" style="padding:7px 10px;border-radius:6px;font-size:11px;color:var(--h-c9c6be);cursor:pointer">Published</div>'
    +'</div></div>';

  var approveBtn=(isAdmin && st==='Pending approval')
    ? '<button class="ob-lbtn approve" onclick="cbApprove(\''+c.id+'\')" title="Approve"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="8 12 11 15 16 9"/></svg>Approve</button>'
    : '';
  var publishBtn=(st==='Approved')
    ? '<button class="ob-lbtn pub" onclick="cbPublish(\''+c.id+'\')" title="Mark as published"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>Publish</button>'
    : '';
  var detailsBtn='<button class="ob-lbtn icon" onclick="openCbDetailModal(\''+c.id+'\')" title="Details"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button>';
  var delBtn='<button class="ob-lbtn icon del" onclick="cbDeleteCreative(\''+c.id+'\')" title="Delete"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg></button>';

  var sub='';
  if(c.format||c.angle_hook){
    sub='<div class="ob-lsub">'+(c.format?'<span class="ob-lfmt">'+escapeHtml(c.format)+'</span>':'')+(c.format&&c.angle_hook?' · ':'')+escapeHtml(c.angle_hook||'')+'</div>';
  }
  if(c.persona_id || c.market_awareness || c.problem_text){
    var personaObj=bsPersonas.find(function(p){return p.id===c.persona_id;});
    var bits=[];
    if(personaObj) bits.push(escapeHtml(personaObj.name));
    if(c.problem_text) bits.push(escapeHtml((c.problem_text||'').slice(0,60)));
    if(c.market_awareness) bits.push(escapeHtml(bsLabelFor(BS_AWARENESS,c.market_awareness).split(' — ')[0]));
    if(bits.length) sub+='<div class="ob-lsub" style="color:var(--yellow2);opacity:.85;">🎯 '+bits.join(' · ')+'</div>';
  }
  var tagCell=c.tag?('<span class="ob-tagchip"><span class="ob-tagdot" style="background:'+obTagColor(c.tag)+'"></span>'+escapeHtml(c.tag)+'</span>'):'<span class="ob-muted">—</span>';

  return '<div class="ob-item" data-id="'+c.id+'" style="--ac:'+brandColor+'">'
    +'<div class="ob-lmain"><div class="ob-lname">'+escapeHtml(c.page_name||'—')+'</div>'+sub+'</div>'
    +'<div class="ob-ltag">'+tagCell+'</div>'
    +'<div class="ob-ldate"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>'+date+'</div>'
    +'<div class="ob-llink">'+link+'</div>'
    +'<div class="ob-lwin">'+winnerBadge+'</div>'
    +'<div class="ob-lactions">'+statusPill+approveBtn+publishBtn+detailsBtn+delBtn+'</div>'
    +'</div>';
}

function cbRowHtml(id){
  var c=cbItems.find(function(x){ return x.id===id; });
  return c?cbBuildRowHtml(c):'';
}
function cbUpdateRow(id){
  var row=document.querySelector('.ob-item[data-id="'+id+'"]');
  if(row) row.outerHTML=cbRowHtml(id);
}

async function cbLogHistory(creativeId, pageName, action, item){
  try{
    var actorName=(currentUser && (currentUser.user_metadata?.name || currentUser.email)) || 'Someone';
    var row={
      creative_id: creativeId, client_brand_id: cbActiveClient, page_name: pageName, action: action,
      actor_id: currentUser?.id || null, actor_name: actorName
    };
    if(item){
      row.ad_copy=item.ad_copy||null;
      row.link_url=item.link_url||null;
      row.tag=item.tag||null;
      row.creative_date=item.created_at||null;
    }
    var r=await sb.from('client_creatives_log').insert(row);
    if(r.error){
      await sb.from('client_creatives_log').insert({
        creative_id: creativeId, client_brand_id: cbActiveClient, page_name: pageName, action: action,
        actor_id: currentUser?.id || null, actor_name: actorName
      });
    }
  }catch(e){ console.error('cbLogHistory failed:', e); }
}

async function cbApprove(id){
  try{
    await sb.from('client_creatives').update({status:'Approved'}).eq('id',id);
    showNotif('Creative approved','success');
    await cbLoadCreatives();
  }catch(e){ showNotif('Approve failed','error'); }
}
async function cbPublish(id){
  try{
    var item=cbItems.find(function(x){ return x.id===id; });
    await sb.from('client_creatives').update({status:'Published', published_at:new Date().toISOString()}).eq('id',id);
    await cbLogHistory(id, item?item.page_name:'', 'published', item);
    showNotif('Marked as published','success');
    await cbLoadCreatives();
  }catch(e){ showNotif('Publish failed','error'); }
}
async function cbUnpublish(id){
  try{
    var item=cbItems.find(function(x){ return x.id===id; });
    await sb.from('client_creatives').update({status:'Approved'}).eq('id',id);
    await cbLogHistory(id, item?item.page_name:'', 'unpublished', item);
    showNotif('Marked as unpublished','success');
    await cbLoadCreatives();
  }catch(e){ showNotif('Unpublish failed','error'); }
}
async function cbDeleteCreative(id){
  try{
    await sb.from('client_creatives').delete().eq('id',id);
    await cbLoadCreatives();
    showNotif('Creative deleted','success');
  }catch(e){ showNotif('Delete failed','error'); }
}

function cbStatusToggle(id){
  var menu=document.querySelector('#cb-sdd-'+id+' .ob-status-menu');
  document.querySelectorAll('.ob-status-menu').forEach(function(m){ if(m!==menu) m.style.display='none'; });
  document.querySelectorAll('.ob-item.dd-open').forEach(function(r){ r.classList.remove('dd-open'); });
  if(menu){
    var show=(menu.style.display==='none'||!menu.style.display);
    menu.style.display = show ? 'block' : 'none';
    var row=menu.closest('.ob-item'); if(row && show) row.classList.add('dd-open');
  }
}
async function cbStatusPick(id, status){
  var item=cbItems.find(function(x){ return x.id===id; });
  var prev=item?item.status:null;
  try{
    if(item) item.status=status;
    var upd={status:status};
    if(status==='Published'){ upd.published_at=new Date().toISOString(); if(item) item.published_at=upd.published_at; }
    if(status==='Published'){
      var row=document.querySelector('.ob-item[data-id="'+id+'"]');
      if(row){ row.style.transition='opacity .3s,transform .3s'; row.style.opacity='0'; row.style.transform='translateX(20px)'; }
    } else {
      cbUpdateRow(id);
    }
    await sb.from('client_creatives').update(upd).eq('id',id);
    if(status==='Published'){
      await cbLogHistory(id, item?item.page_name:'', 'published', item);
      setTimeout(function(){ cbLoadCreatives(); }, 320);
    }
  }catch(e){
    if(item) item.status=prev; cbUpdateRow(id);
    showNotif('Hindi na-update ang status','error');
  }
}
function cbWinnerToggle(id){
  var menu=document.querySelector('#cb-wdd-'+id+' .ob-status-menu');
  document.querySelectorAll('.ob-status-menu').forEach(function(m){ if(m!==menu) m.style.display='none'; });
  document.querySelectorAll('.ob-item.dd-open').forEach(function(r){ r.classList.remove('dd-open'); });
  if(menu){
    var show=(menu.style.display==='none'||!menu.style.display);
    menu.style.display = show ? 'block' : 'none';
    var row=menu.closest('.ob-item'); if(row && show) row.classList.add('dd-open');
  }
}
async function cbWinnerPick(id, winnerStatus){
  var item=cbItems.find(function(x){ return x.id===id; });
  var prev=item?item.winner_status:null;
  try{
    if(item) item.winner_status=winnerStatus;
    cbUpdateRow(id);
    await sb.from('client_creatives').update({winner_status:winnerStatus}).eq('id',id);
    showNotif(winnerStatus==='Winner'?'Marked as Winner!':'Updated','success');
  }catch(e){
    if(item) item.winner_status=prev; cbUpdateRow(id);
    showNotif('Hindi na-update','error');
  }
}

// ---------- History tab ----------
var cbHistoryItems=[];
async function loadCbHistory(){
  var box=document.getElementById('cb-history-body');
  if(!box) return;
  if(!cbActiveClient){ box.innerHTML=''; return; }
  skelRows('cb-history-body', 4);
  try{
    var r=await sb.from('client_creatives_log').select('*').eq('client_brand_id',cbActiveClient).order('created_at',{ascending:false}).limit(200);
    cbHistoryItems=r.data||[];
  }catch(e){ cbHistoryItems=[]; }
  if(!cbHistoryItems.length){
    box.innerHTML=emptyState(ICO_MEGAPHONE,'No publish history yet','Publish or unpublish actions will be logged here.');
    return;
  }
  box.innerHTML=cbHistoryItems.map(function(h){
    var isPub=h.action==='published';
    var badge=isPub
      ? '<span style="background:rgba(var(--r-5eead4),0.14);color:var(--h-5eead4);font-size:10px;font-weight:650;padding:3px 9px;border-radius:20px">Published</span>'
      : '<span style="background:rgba(var(--r-fb923c),0.15);color:var(--h-fb923c);font-size:10px;font-weight:650;padding:3px 9px;border-radius:20px">Unpublished</span>';
    var when=h.created_at?new Date(h.created_at).toLocaleString('en-PH',{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'}):'—';
    var tagCell=h.tag?obTagBadge(h.tag):'<span style="color:var(--h-7a7a85)">—</span>';
    var linkCell=h.link_url
      ? '<a href="'+escapeHtml(h.link_url)+'" target="_blank" rel="noopener" style="color:var(--yellow);font-size:11px;font-weight:600">Open</a>'
      : '<span style="color:var(--h-7a7a85)">—</span>';
    return '<div class="ob-hist-row">'
      + '<div class="ob-hist-name">'+escapeHtml(h.page_name||'—')+'</div>'
      + '<div>'+badge+'</div>'
      + '<div>'+tagCell+'</div>'
      + '<div>'+linkCell+'</div>'
      + '<div class="ob-hist-actor">'+escapeHtml(h.actor_name||'Someone')+'</div>'
      + '<div class="ob-hist-date">'+when+'</div>'
      + '</div>';
  }).join('');
}

// ---------- Analytics tab ----------
async function loadCbAnalytics(){
  var statsBox=document.getElementById('cb-analytics-stats');
  var breakBox=document.getElementById('cb-analytics-breakdown');
  if(!statsBox) return;
  if(!cbActiveClient){ statsBox.innerHTML=''; breakBox.innerHTML=''; return; }
  var items=cbItems||[];
  var total=items.length;
  var winners=items.filter(function(c){ return c.winner_status==='Winner'; });
  var testing=items.filter(function(c){ return (c.winner_status||'Testing')==='Testing'; });
  var killed=items.filter(function(c){ return c.winner_status==='Killed'; });
  var decided=winners.length+killed.length;
  var winRate=decided?Math.round(winners.length/decided*100):0;

  if(!total){
    statsBox.innerHTML=emptyState(ICO_MEGAPHONE,'Walang data pa','Mag-add ng creatives para makita ang analytics.');
    breakBox.innerHTML='';
    document.getElementById('cb-analytics-winners-body').innerHTML='';
    return;
  }
  function groupBy(list, keyFn){
    var g={};
    list.forEach(function(c){
      var k=keyFn(c)||'(walang laman)';
      if(!g[k]) g[k]={total:0,winners:0};
      g[k].total++;
      if(c.winner_status==='Winner') g[k].winners++;
    });
    return g;
  }
  var byFormat=groupBy(items, function(c){return c.format;});
  var byAngle=groupBy(items, function(c){return c.angle_hook;});
  function renderGroupTable(g){
    var keys=Object.keys(g).sort(function(a,b){ return g[b].winners-g[a].winners || g[b].total-g[a].total; });
    if(!keys.length) return '<div style="font-size:11px;color:var(--text3);padding:8px 0">Walang data.</div>';
    return keys.map(function(k){
      var d=g[k];
      var pct=d.total?Math.round(d.winners/d.total*100):0;
      return '<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-top:0.5px solid var(--border)">'
        +'<span style="flex:1;font-size:12px;color:var(--text2)">'+escapeHtml(k)+'</span>'
        +'<span style="font-size:11px;color:var(--text3)">'+d.winners+'/'+d.total+' winners</span>'
        +'<span style="font-size:11px;font-weight:700;color:'+(pct>=50?'var(--h-22c55e)':pct>0?'var(--h-f59e0b)':'var(--text3)')+';min-width:38px;text-align:right">'+pct+'%</span>'
        +'</div>';
    }).join('');
  }
  statsBox.innerHTML='<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px;margin-bottom:20px">'
    +statCard('Total creatives',total,'var(--text)')
    +statCard('🏆 Winners',winners.length,'var(--h-22c55e)')
    +statCard('🧪 Testing',testing.length,'var(--h-f59e0b)')
    +statCard('❌ Killed',killed.length,'var(--h-ef4444)')
    +statCard('Win rate',winRate+'%','var(--h-a78bfa)')
    +'</div>';
  breakBox.innerHTML='<div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:8px">'
    +'<div class="form-card"><div class="form-card-title" style="margin-bottom:4px">By Format</div>'+renderGroupTable(byFormat)+'</div>'
    +'<div class="form-card"><div class="form-card-title" style="margin-bottom:4px">By Angle / Hook</div>'+renderGroupTable(byAngle)+'</div>'
    +'</div>';

  var fmtSel=document.getElementById('cb-ana-format-filter');
  if(fmtSel){
    var curFmt=fmtSel.value;
    var formats=Array.from(new Set(winners.map(function(c){return c.format;}).filter(Boolean))).sort();
    fmtSel.innerHTML='<option value="">All formats</option>'+formats.map(function(f){ return '<option value="'+escapeHtml(f)+'">'+escapeHtml(f)+'</option>'; }).join('');
    fmtSel.value=curFmt;
  }
  var angleSel=document.getElementById('cb-ana-angle-filter');
  if(angleSel){
    var curAngle=angleSel.value;
    var angles=Array.from(new Set(winners.map(function(c){return c.angle_hook;}).filter(Boolean))).sort();
    angleSel.innerHTML='<option value="">All angles/hooks</option>'+angles.map(function(a){ return '<option value="'+escapeHtml(a)+'">'+escapeHtml(a)+'</option>'; }).join('');
    angleSel.value=curAngle;
  }
  cbRenderWinnersList();
}
function cbRenderWinnersList(){
  var box=document.getElementById('cb-analytics-winners-body');
  if(!box) return;
  var winners=(cbItems||[]).filter(function(c){ return c.winner_status==='Winner'; });
  var fmtVal=document.getElementById('cb-ana-format-filter')?.value||'';
  if(fmtVal){ winners=winners.filter(function(c){ return (c.format||'')===fmtVal; }); }
  var angleVal=document.getElementById('cb-ana-angle-filter')?.value||'';
  if(angleVal){ winners=winners.filter(function(c){ return (c.angle_hook||'')===angleVal; }); }
  var q=(document.getElementById('cb-ana-search')?.value||'').toLowerCase().trim();
  if(q){
    winners=winners.filter(function(c){
      var hay=[c.page_name,c.angle_hook,c.concept,c.script,c.format].filter(Boolean).join(' ').toLowerCase();
      return hay.indexOf(q)>=0;
    });
  }
  var winnersListHtml=winners.length?winners.map(function(c){
    var meta=[c.format,c.angle_hook].filter(Boolean).join(' · ');
    var personaObj=bsPersonas.find(function(p){return p.id===c.persona_id;});
    var strategyBits=[];
    if(personaObj) strategyBits.push('<b>Persona:</b> '+escapeHtml(personaObj.name));
    if(c.problem_text) strategyBits.push('<b>Problem:</b> '+escapeHtml(c.problem_text));
    if(c.desire) strategyBits.push('<b>Desire:</b> '+escapeHtml(c.desire));
    if(c.market_awareness) strategyBits.push('<b>Awareness:</b> '+escapeHtml(bsLabelFor(BS_AWARENESS,c.market_awareness).split(' — ')[0]));
    if(c.market_sophistication) strategyBits.push('<b>Sophistication:</b> '+escapeHtml(c.market_sophistication));
    if(c.type_of_ad) strategyBits.push('<b>Type of Ad:</b> '+escapeHtml(c.type_of_ad));
    if(c.hook_pattern) strategyBits.push('<b>Hook Pattern:</b> '+escapeHtml(c.hook_pattern));
    if(c.headline) strategyBits.push('<b>Headline:</b> '+escapeHtml(c.headline));
    var strategyHtml=strategyBits.length?'<div style="font-size:11px;color:var(--text2);margin-bottom:6px;line-height:1.6;background:var(--bg3);border-radius:6px;padding:8px 10px;">'+strategyBits.join('<br>')+'</div>':'';
    var res=c.results||{};
    var resBits=[res.ctr?('CTR '+res.ctr):'', res.cpc?('CPC '+res.cpc):'', res.cpa?('CPA '+res.cpa):'', res.roas?('ROAS '+res.roas):'', res.hookRate?('Hook Rate '+res.hookRate):'', res.holdRate?('Hold Rate '+res.holdRate):''].filter(Boolean);
    var resHtml=resBits.length?'<div style="display:flex;gap:10px;flex-wrap:wrap;font-size:11px;color:var(--h-22c55e);margin-bottom:6px;font-weight:600;">'+resBits.map(function(b){return '<span>'+b+'</span>';}).join('')+'</div>':'';
    return '<div class="form-card" style="padding:12px 14px;margin-bottom:8px;cursor:pointer" onclick="openCbDetailModal(\''+c.id+'\')">'
      +'<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:4px">'
      +'<div style="font-size:13px;font-weight:700">🏆 '+escapeHtml(c.page_name||'—')+'</div>'
      +'<span style="font-size:10px;color:var(--text3)">📝 View full details →</span>'
      +'</div>'
      +(meta?'<div style="font-size:11px;color:var(--h-22c55e);margin-bottom:6px">'+escapeHtml(meta)+'</div>':'')
      +resHtml
      +strategyHtml
      +(c.concept?'<div style="font-size:11.5px;color:var(--text2);margin-bottom:4px"><b style="color:var(--text3);font-weight:600">Concept:</b> '+escapeHtml(c.concept)+'</div>':'')
      +(c.script?'<div style="font-size:11.5px;color:var(--text3);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden"><b style="color:var(--text3);font-weight:600">Script:</b> '+escapeHtml(c.script)+'</div>':'')
      +(!c.concept&&!c.script&&!strategyBits.length?'<div style="font-size:11px;color:var(--text3);font-style:italic">Wala pang script/concept/strategy. Click para dagdagan.</div>':'')
      +'</div>';
  }).join(''):'<div style="font-size:11px;color:var(--text3);padding:12px 0;text-align:center">'+((fmtVal||angleVal||q)?'Walang winner na tugma sa filter/search.':'Wala pang winner. I-mark yung mga panalong creative para makita dito.')+'</div>';
  box.innerHTML=winnersListHtml;
}

// ---------- Tabs (List / History / Analytics / Strategy) ----------
// The Strategy tab borrows the SAME wizard DOM+logic Own Brand uses (ob-view-strategy) —
// it gets moved into Client Brand Creatives' slot and locked to the active client, then
// moved back home when you leave. Keeps one wizard implementation instead of two.
function cbEnterStrategy(){
  var wiz=document.getElementById('ob-view-strategy');
  var slot=document.getElementById('cb-view-strategy');
  if(!wiz||!slot||!cbActiveClient) return;
  if(!window.__obStrategyHomeParent){
    window.__obStrategyHomeParent=wiz.parentNode;
    window.__obStrategyHomeNext=wiz.nextSibling;
  }
  if(!bsLockedBrandId){ window.__obStrategyOwnBrand=bsActiveBrand; }
  if(wiz.parentNode!==slot) slot.appendChild(wiz);
  wiz.style.display='';
  bsLockedBrandId=cbActiveClient;
  bsActiveBrand=cbActiveClient;
  bsStep=1; bsManagingPersonaId=null;
  loadBrandStrategy();
}
function cbRestoreStrategyHome(){
  var wiz=document.getElementById('ob-view-strategy');
  if(!wiz || !window.__obStrategyHomeParent) return;
  if(wiz.parentNode!==window.__obStrategyHomeParent){
    if(window.__obStrategyHomeNext && window.__obStrategyHomeNext.parentNode===window.__obStrategyHomeParent){
      window.__obStrategyHomeParent.insertBefore(wiz, window.__obStrategyHomeNext);
    } else {
      window.__obStrategyHomeParent.appendChild(wiz);
    }
  }
  if(bsLockedBrandId){
    bsLockedBrandId=null;
    if(window.__obStrategyOwnBrand){ bsActiveBrand=window.__obStrategyOwnBrand; }
  }
}
function cbSwitchView(view){
  var listV=document.getElementById('cb-view-list');
  var histV=document.getElementById('cb-view-history');
  var anaV=document.getElementById('cb-view-analytics');
  var stratSlot=document.getElementById('cb-view-strategy');
  var tabL=document.getElementById('cb-tab-list');
  var tabH=document.getElementById('cb-tab-history');
  var tabA=document.getElementById('cb-tab-analytics');
  var tabS=document.getElementById('cb-tab-strategy');
  if(!listV||!histV||!anaV||!tabL||!tabH||!tabA) return;
  listV.style.display='none'; histV.style.display='none'; anaV.style.display='none'; if(stratSlot) stratSlot.style.display='none';
  tabL.classList.remove('active'); tabH.classList.remove('active'); tabA.classList.remove('active'); if(tabS) tabS.classList.remove('active');
  if(view==='history'){ histV.style.display=''; tabH.classList.add('active'); cbRestoreStrategyHome(); loadCbHistory(); }
  else if(view==='analytics'){ anaV.style.display=''; tabA.classList.add('active'); cbRestoreStrategyHome(); loadCbAnalytics(); }
  else if(view==='strategy'){ if(stratSlot) stratSlot.style.display=''; if(tabS) tabS.classList.add('active'); cbEnterStrategy(); }
  else { listV.style.display=''; tabL.classList.add('active'); cbRestoreStrategyHome(); }
}

// ---------- Details modal ----------
async function openCbDetailModal(id){
  var c=cbItems.find(function(x){return x.id===id;});
  if(!c){ showNotif('Not found','error'); return; }
  document.getElementById('cbd-id').value=id;
  document.getElementById('cb-detail-title').textContent='🎬 '+(c.page_name||'Creative details');
  document.getElementById('cbd-angle').value=c.angle_hook||'';
  document.getElementById('cbd-format').value=c.format||'';
  document.getElementById('cbd-concept').value=c.concept||'';
  document.getElementById('cbd-script').value=c.script||'';
  document.getElementById('cbd-outputlink').value=c.link_url||'';
  document.getElementById('cbd-sizing').value=c.sizing||'';
  document.getElementById('cbd-adsetlink').value=c.adset_link||'';
  document.getElementById('cbd-adsmanagerlink').value=c.ads_manager_link||'';
  document.getElementById('cbd-bs-headline').value=c.headline||'';
  var res=c.results||{};
  document.getElementById('cbd-res-ctr').value=res.ctr||'';
  document.getElementById('cbd-res-cpc').value=res.cpc||'';
  document.getElementById('cbd-res-cpa').value=res.cpa||'';
  document.getElementById('cbd-res-roas').value=res.roas||'';
  document.getElementById('cbd-res-hookrate').value=res.hookRate||'';
  document.getElementById('cbd-res-holdrate').value=res.holdRate||'';
  document.getElementById('cbd-res-notes').value=res.notes||'';

  var cur=c.winner_status||'Testing';
  var picker=document.getElementById('cbd-winner-picker');
  picker.setAttribute('data-current',cur);
  picker.innerHTML=OB_WINNER_STATES.map(function(w){
    var active=w.key===cur;
    return '<button type="button" onclick="cbdSetWinner(\''+w.key+'\')" data-winner="'+w.key+'" style="font-size:11px;font-weight:650;padding:5px 11px;border-radius:20px;cursor:pointer;background:'+(active?'color-mix(in srgb,'+w.c+' 13%,transparent)':'transparent')+';color:'+(active?w.c:'var(--text3)')+';border:0.5px solid '+(active?'color-mix(in srgb,'+w.c+' 33%,transparent)':'var(--border2)')+'">'+w.ic+' '+w.key+'</button>';
  }).join('');

  var awSel=document.getElementById('cbd-bs-awareness');
  awSel.innerHTML='<option value="">Select…</option>'+BS_AWARENESS.map(function(a){ return '<option value="'+a[0]+'"'+(a[0]===c.market_awareness?' selected':'')+'>'+escapeHtml(a[1].split(' — ')[0])+'</option>'; }).join('');
  var BS_SOPHISTICATION=[['first','First Stage'],['second','Second Stage'],['third','Third Stage'],['fourth','Fourth Stage']];
  document.getElementById('cbd-bs-sophistication').innerHTML='<option value="">Select…</option>'+BS_SOPHISTICATION.map(function(s){ return '<option value="'+s[0]+'"'+(s[0]===c.market_sophistication?' selected':'')+'>'+escapeHtml(s[1])+'</option>'; }).join('');

  var prodSel=document.getElementById('cbd-bs-product');
  prodSel.innerHTML='<option value="">Select product…</option>'+bsProducts.filter(function(p){return p.brand_id===c.client_brand_id;}).map(function(p){ return '<option value="'+p.id+'"'+(p.id===c.product_id?' selected':'')+'>'+escapeHtml(p.name)+'</option>'; }).join('');
  var perSel=document.getElementById('cbd-bs-persona');
  perSel.innerHTML='<option value="">Select persona…</option>'+bsPersonas.filter(function(p){return p.brand_id===c.client_brand_id;}).map(function(p){ return '<option value="'+p.id+'"'+(p.id===c.persona_id?' selected':'')+'>'+escapeHtml(p.name)+'</option>'; }).join('');
  async function refreshCbdProblem(personaId, keepProblemId){
    var probSel=document.getElementById('cbd-bs-problem');
    if(!personaId){ probSel.innerHTML='<option value="">Select problem…</option>'; return; }
    var problems=await bsLoadProblemsFor(personaId);
    var ranked=problems.slice().sort(function(a,b){return b.total_score-a.total_score;});
    probSel.innerHTML='<option value="">Select problem…</option>'+ranked.map(function(p,i){ return '<option value="'+p.id+'"'+(p.id===keepProblemId?' selected':'')+'>'+(i===0?'⭐ ':'')+escapeHtml(p.problem)+' (Score '+p.total_score+')</option>'; }).join('');
  }
  await refreshCbdProblem(c.persona_id, c.problem_id);
  perSel.onchange=function(){ refreshCbdProblem(perSel.value, null); };

  var savedHooks=(c.hook_pattern||'').split(',').map(function(s){return s.trim();}).filter(Boolean);
  bsRenderHookChecks('cbd-hook-checks', savedHooks);
  var savedTypeOfAd=(c.type_of_ad||'').split(',').map(function(s){return s.trim();}).filter(Boolean);
  bsRenderTypeOfAdChecks('cbd-typeofad-checks', c.market_awareness||'', savedTypeOfAd);
  awSel.onchange=function(){ bsRenderTypeOfAdChecks('cbd-typeofad-checks', awSel.value, []); };
  bsWireCustomAdd('cbd-typeofad-custom','cbd-typeofad-add','cbd-typeofad-checks',3);
  bsWireCustomAdd('cbd-hook-custom','cbd-hook-add','cbd-hook-checks',3);

  document.getElementById('cbd-copy-details').onclick=function(){ cbCopyDetailsForGpt(c); };

  document.getElementById('cb-detail-modal').classList.add('open');
}
function closeCbDetailModal(){ document.getElementById('cb-detail-modal').classList.remove('open'); }
function cbdSetWinner(key){ document.getElementById('cbd-winner-picker').setAttribute('data-current',key); document.getElementById('cbd-id').dataset.pendingWinner=key;
  document.querySelectorAll('#cbd-winner-picker button').forEach(function(btn){
    var active=btn.dataset.winner===key;
    var w=OB_WINNER_STATES.find(function(x){return x.key===btn.dataset.winner;});
    btn.style.background=active?'color-mix(in srgb,'+w.c+' 13%,transparent)':'transparent'; btn.style.color=active?w.c:'var(--text3)'; btn.style.border='0.5px solid '+(active?'color-mix(in srgb,'+w.c+' 33%,transparent)':'var(--border2)');
  });
}
async function saveCbDetails(){
  var id=document.getElementById('cbd-id').value;
  if(!id) return;
  var picker=document.getElementById('cbd-winner-picker');
  var winnerStatus=picker.getAttribute('data-current')||'Testing';
  var personaId=document.getElementById('cbd-bs-persona').value||null;
  var problemId=document.getElementById('cbd-bs-problem').value||null;
  var personaObj=bsPersonas.find(function(p){return p.id===personaId;});
  var problemObj=(bsProblemsCache[personaId]||[]).find(function(p){return p.id===problemId;});
  var payload={
    angle_hook:(document.getElementById('cbd-angle').value||'').trim()||null,
    format:(document.getElementById('cbd-format').value||'').trim()||null,
    concept:(document.getElementById('cbd-concept').value||'').trim()||null,
    script:(document.getElementById('cbd-script').value||'').trim()||null,
    winner_status:winnerStatus,
    link_url:(document.getElementById('cbd-outputlink').value||'').trim()||null,
    sizing:(document.getElementById('cbd-sizing').value||'').trim()||null,
    adset_link:(document.getElementById('cbd-adsetlink').value||'').trim()||null,
    ads_manager_link:(document.getElementById('cbd-adsmanagerlink').value||'').trim()||null,
    product_id:document.getElementById('cbd-bs-product').value||null,
    persona_id:personaId,
    problem_id:problemId,
    problem_text:problemObj?problemObj.problem:null,
    desire:personaObj?personaObj.desire:null,
    market_awareness:document.getElementById('cbd-bs-awareness').value||null,
    market_sophistication:document.getElementById('cbd-bs-sophistication').value||null,
    type_of_ad:bsCollectChecks('cbd-typeofad-checks').join(', ')||null,
    hook_pattern:bsCollectChecks('cbd-hook-checks').join(', ')||null,
    headline:(document.getElementById('cbd-bs-headline').value||'').trim()||null,
    results:{
      ctr:(document.getElementById('cbd-res-ctr').value||'').trim(),
      cpc:(document.getElementById('cbd-res-cpc').value||'').trim(),
      cpa:(document.getElementById('cbd-res-cpa').value||'').trim(),
      roas:(document.getElementById('cbd-res-roas').value||'').trim(),
      hookRate:(document.getElementById('cbd-res-hookrate').value||'').trim(),
      holdRate:(document.getElementById('cbd-res-holdrate').value||'').trim(),
      notes:(document.getElementById('cbd-res-notes').value||'').trim()
    }
  };
  try{
    var{error}=await sb.from('client_creatives').update(payload).eq('id',id);
    if(error) throw error;
    showNotif('Details saved! ✓','success');
    closeCbDetailModal();
    await cbLoadCreatives();
  }catch(e){ showNotif('Error: '+(e.message||e),'error'); }
}
function cbCopyDetailsForGpt(c){
  var statusEl=document.getElementById('cbd-copy-status');
  var client=bsBrands[c.client_brand_id];
  var product=bsProducts.find(function(p){return p.id===document.getElementById('cbd-bs-product').value;});
  var persona=bsPersonas.find(function(p){return p.id===document.getElementById('cbd-bs-persona').value;});
  var awarenessVal=document.getElementById('cbd-bs-awareness').value;
  var awarenessFull=BS_AWARENESS.find(function(a){return a[0]===awarenessVal;});
  var typeOfAdList=bsCollectChecks('cbd-typeofad-checks');
  var hookList=bsCollectChecks('cbd-hook-checks');
  var headline=(document.getElementById('cbd-bs-headline').value||'').trim();
  var problemSel=document.getElementById('cbd-bs-problem');
  var problemText=problemSel.options[problemSel.selectedIndex]?problemSel.options[problemSel.selectedIndex].text:'';

  var txt='Ikaw ay isang copywriter para sa Facebook ads. Taglish ang gamitin mo, natural, hindi corporate ang tono.\n\n';
  if(client) txt+='CLIENT/BRAND: '+client.name+(client.description?('\n'+client.description):'')+'\n\n';
  if(product) txt+='PRODUCT: '+product.name+'\nPositioning: '+(product.positioning||'')+'\n\n';
  if(persona) txt+='PERSONA: '+persona.name+(persona.description?(' — '+persona.description):'')+'\n';
  if(persona && persona.desire) txt+='Desire: '+persona.desire+'\n';
  if(problemText && problemText!=='Select problem…') txt+='Problem: '+problemText+'\n';
  if(awarenessFull) txt+='Market Awareness: '+awarenessFull[1]+'\n';
  if(headline) txt+='Current Headline: '+headline+'\n';
  txt+='\n';
  if(typeOfAdList.length) txt+='TYPE OF AD: '+typeOfAdList.join(', ')+'\n';
  if(hookList.length) txt+='HOOK PATTERN(S) TO USE: '+hookList.join(', ')+'\n';
  txt+='\nTASK:\nGumawa ng buong video ad script na naka-target sa persona at problem sa itaas. Taglish, casual, parang totoong tao ang nagsasalita — hindi corporate.';

  navigator.clipboard.writeText(txt).then(function(){
    statusEl.textContent='Nakopya ✓'; statusEl.style.color='var(--green)';
    setTimeout(function(){statusEl.textContent='';},3000);
  }).catch(function(){
    var ta=document.createElement('textarea'); ta.value=txt; document.body.appendChild(ta); ta.select();
    try{ document.execCommand('copy'); statusEl.textContent='Nakopya ✓'; statusEl.style.color='var(--green)'; }
    catch(e){ statusEl.textContent='Hindi na-copy.'; statusEl.style.color='var(--red)'; }
    document.body.removeChild(ta);
  });
}
document.addEventListener('DOMContentLoaded', function(){
  var el=document.getElementById('cb-client-select');
  if(el) wireCbFormOnce();
});

// ============================================================
// UI KIT — custom dropdown + dialog (pamalit sa native select/prompt/confirm)
// ============================================================
(function(){
  var desc=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value');
  Object.defineProperty(HTMLSelectElement.prototype,'value',{configurable:true,get:function(){return desc.get.call(this);},
    set:function(v){ desc.set.call(this,v); if(this._ui) this._ui.sync(); }});
  var dsi=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'selectedIndex');
  Object.defineProperty(HTMLSelectElement.prototype,'selectedIndex',{configurable:true,get:function(){return dsi.get.call(this);},
    set:function(v){ dsi.set.call(this,v); if(this._ui) this._ui.sync(); }});
})();
var uiOpenSel=null;
function uiSelectEnhance(sel){
  if(!sel||sel._ui||sel.multiple) return;
  var wrap=document.createElement('div'); wrap.className='ui-sel';
  var btn=document.createElement('button'); btn.type='button'; btn.className='ui-sel-btn';
  var compact=sel.classList.contains('dr-cal-select');
  var pill=!compact && !sel.classList.contains('form-select');           // inline status pill (table)
  if(compact) wrap.classList.add('compact');
  if(pill){ wrap.classList.add('pill'); btn.style.cssText=sel.style.cssText; btn.style.appearance='none'; }
  else { if(sel.style.maxWidth) wrap.style.maxWidth=sel.style.maxWidth; if(sel.style.minWidth) wrap.style.minWidth=sel.style.minWidth; }
  if(sel.classList.contains('admin-only')) wrap.classList.add('admin-only');
  btn.innerHTML='<span class="ui-sel-lbl"></span><svg class="ui-sel-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
  sel.parentNode.insertBefore(wrap,sel); wrap.appendChild(btn); wrap.appendChild(sel);
  sel.classList.add('ui-sel-native'); sel.tabIndex=-1;
  var api={wrap:wrap,btn:btn,
    sync:function(){
      var o=sel.options[sel.selectedIndex]; btn.querySelector('.ui-sel-lbl').textContent=o?o.text:'';
      if(pill) btn.style.cssText=sel.style.cssText+';appearance:none';
      wrap.style.display=sel.style.display==='none'?'none':'';
    }};
  sel._ui=api; api.sync();
  new MutationObserver(function(){ api.sync(); }).observe(sel,{childList:true,attributes:true,attributeFilter:['style']});
  btn.addEventListener('click',function(e){ e.stopPropagation(); uiOpenSel===sel?uiCloseSel():uiShowMenu(sel); });
  btn.addEventListener('keydown',function(e){
    if(e.key==='ArrowDown'||e.key==='ArrowUp'||e.key==='Enter'||e.key===' '){ e.preventDefault(); if(uiOpenSel!==sel) uiShowMenu(sel); }
  });
}
function uiShowMenu(sel){
  uiCloseSel();
  var m=document.createElement('div'); m.className='ui-sel-menu'; m.setAttribute('role','listbox');
  Array.prototype.forEach.call(sel.options,function(o,i){
    if(o.hidden) return;
    var b=document.createElement('button'); b.type='button'; b.textContent=o.text;
    if(i===sel.selectedIndex) b.className='on';
    if(o.disabled) b.disabled=true;
    b.addEventListener('click',function(e){
      e.stopPropagation();
      var changed=sel.selectedIndex!==i; sel.selectedIndex=i; uiCloseSel(); sel._ui.btn.focus();
      if(changed){ sel.dispatchEvent(new Event('input',{bubbles:true})); sel.dispatchEvent(new Event('change',{bubbles:true})); }
    });
    m.appendChild(b);
  });
  m.addEventListener('keydown',function(e){
    var items=[].slice.call(m.querySelectorAll('button:not(:disabled)')), k=items.indexOf(document.activeElement);
    if(e.key==='ArrowDown'){ e.preventDefault(); (items[k+1]||items[0]).focus(); }
    else if(e.key==='ArrowUp'){ e.preventDefault(); (items[k-1]||items[items.length-1]).focus(); }
    else if(e.key==='Escape'){ uiCloseSel(); sel._ui.btn.focus(); }
  });
  document.body.appendChild(m);
  var r=sel._ui.btn.getBoundingClientRect(), mh=Math.min(m.scrollHeight,280);
  m.style.minWidth=Math.max(r.width,150)+'px';
  var below=window.innerHeight-r.bottom>mh+12;
  m.style.left=Math.min(r.left,window.innerWidth-Math.max(r.width,150)-8)+'px';
  m.style.top=(below?r.bottom+6:r.top-mh-6)+'px';
  m.classList.toggle('up',!below);
  uiOpenSel=sel; sel._ui.wrap.classList.add('open');
  requestAnimationFrame(function(){ m.classList.add('show'); var on=m.querySelector('.on')||m.querySelector('button'); if(on){ on.focus({preventScroll:true}); on.scrollIntoView({block:'nearest'}); } });
}
function uiCloseSel(){
  var m=document.querySelector('.ui-sel-menu'); if(m) m.remove();
  if(uiOpenSel&&uiOpenSel._ui) uiOpenSel._ui.wrap.classList.remove('open');
  uiOpenSel=null;
}
document.addEventListener('click',function(){ if(uiOpenSel) uiCloseSel(); });
window.addEventListener('resize',function(){ if(uiOpenSel) uiCloseSel(); });
document.addEventListener('scroll',function(e){ if(uiOpenSel && !(e.target.classList&&e.target.classList.contains('ui-sel-menu'))) uiCloseSel(); },true);
function uiEnhanceAll(root){ if(root) root.querySelectorAll('select').forEach(uiSelectEnhance); }
['page-finance','page-yearly-data','page-call-tracker','daterange-modal'].forEach(function(id){
  var el=document.getElementById(id); if(!el) return;
  uiEnhanceAll(el);
  new MutationObserver(function(){ uiEnhanceAll(el); }).observe(el,{childList:true,subtree:true});
});

// Dialog: uiDialog({title,message,icon,iconColor,input:{value,placeholder,prefix},chips:[{label,value}],okText,danger}) -> Promise
function uiDialog(o){
  return new Promise(function(res){
    var ov=document.createElement('div'); ov.className='ui-dlg-ov';
    var c=o.iconColor||'var(--r-facc15)';
    ov.innerHTML='<div class="ui-dlg" role="dialog" aria-modal="true">'
      +'<div class="ui-dlg-head">'+(o.icon?'<div class="ui-dlg-ic" style="--ic:'+c+'">'+gIcon(o.icon,'rgb('+c+')',24)+'</div>':'')
      +'<div><div class="ui-dlg-title">'+ctEsc(o.title||'')+'</div>'+(o.message?'<div class="ui-dlg-msg">'+ctEsc(o.message)+'</div>':'')+'</div></div>'
      +(o.input?'<div class="ui-dlg-field">'+(o.input.prefix?'<span>'+ctEsc(o.input.prefix)+'</span>':'')+'<input inputmode="decimal" placeholder="'+ctEsc(o.input.placeholder||'')+'" value="'+ctEsc(o.input.value||'')+'"></div>':'')
      +(o.chips&&o.chips.length?'<div class="ui-dlg-chips">'+o.chips.map(function(ch,i){ return '<button type="button" data-i="'+i+'">'+ctEsc(ch.label)+'</button>'; }).join('')+'</div>':'')
      +'<div class="ui-dlg-foot"><button type="button" class="ui-dlg-btn ghost">Cancel</button><button type="button" class="ui-dlg-btn '+(o.danger?'danger':'gold')+'">'+ctEsc(o.okText||'OK')+'</button></div></div>';
    document.body.appendChild(ov);
    var inp=ov.querySelector('input'), btns=ov.querySelectorAll('.ui-dlg-foot button');
    function done(v){ ov.classList.remove('show'); setTimeout(function(){ ov.remove(); },180); document.removeEventListener('keydown',kd,true); res(v); }
    function ok(){ done(inp?inp.value:true); }
    function kd(e){ if(e.key==='Escape'){ e.preventDefault(); done(inp?null:false); } else if(e.key==='Enter'){ e.preventDefault(); ok(); } }
    document.addEventListener('keydown',kd,true);
    btns[0].onclick=function(){ done(inp?null:false); }; btns[1].onclick=ok;
    ov.addEventListener('mousedown',function(e){ if(e.target===ov) done(inp?null:false); });
    ov.querySelectorAll('.ui-dlg-chips button').forEach(function(b){ b.onclick=function(){ inp.value=o.chips[+b.dataset.i].value; inp.focus(); }; });
    requestAnimationFrame(function(){ ov.classList.add('show'); (inp||btns[1]).focus(); if(inp) inp.select(); });
  });
}
function uiConfirm(title,message,okText){ return uiDialog({title:title,message:message,icon:'triangle-alert',iconColor:'var(--r-f87171)',okText:okText||'Delete',danger:true}); }

// Combobox: pamalit sa native <datalist> (lumalabas sa gilid sa Chrome)
var uiCombo=null;
function uiComboEnhance(inp){
  if(!inp||inp._combo) return;
  var listId=inp.getAttribute('list'); if(!listId) return;
  inp._combo={listId:listId}; inp.removeAttribute('list'); inp.setAttribute('autocomplete','off');
  inp.addEventListener('focus',function(){ uiComboOpen(inp); });
  inp.addEventListener('input',function(){ uiComboOpen(inp); });
  inp.addEventListener('blur',function(){ setTimeout(function(){ if(uiCombo&&uiCombo.inp===inp) uiComboClose(); },150); });
  inp.addEventListener('keydown',function(e){
    if(!uiCombo||uiCombo.inp!==inp) return;
    var items=uiCombo.menu.querySelectorAll('button'); if(!items.length) return;
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault(); uiCombo.i=(uiCombo.i+(e.key==='ArrowDown'?1:-1)+items.length)%items.length;
      items.forEach(function(b,k){ b.classList.toggle('on',k===uiCombo.i); }); items[uiCombo.i].scrollIntoView({block:'nearest'});
    } else if(e.key==='Enter' && uiCombo.i>=0){ e.preventDefault(); items[uiCombo.i].click(); }
    else if(e.key==='Escape'){ uiComboClose(); }
  });
}
function uiComboOpen(inp){
  var dl=document.getElementById(inp._combo.listId); if(!dl) return;
  var q=(inp.value||'').trim().toLowerCase();
  var vals=[].map.call(dl.options,function(o){ return o.value; }).filter(Boolean);
  var hits=vals.filter(function(v){ return !q || v.toLowerCase().indexOf(q)>=0; });
  if(q && hits.length===1 && hits[0].toLowerCase()===q){ uiComboClose(); return; }
  hits.sort(function(a,b){ var A=a.toLowerCase().indexOf(q)===0, B=b.toLowerCase().indexOf(q)===0; return A===B?a.localeCompare(b):(A?-1:1); });
  hits=hits.slice(0,60);
  if(!hits.length){ uiComboClose(); return; }
  if(!uiCombo||uiCombo.inp!==inp){
    uiComboClose();
    var m=document.createElement('div'); m.className='ui-sel-menu ui-combo-menu';
    m.addEventListener('mousedown',function(e){ e.preventDefault(); });
    document.body.appendChild(m); uiCombo={inp:inp,menu:m,i:-1};
  }
  var esc=function(s){ return String(s).replace(/[&<>"]/g,function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); };
  var hl=function(v){ if(!q) return esc(v); var i=v.toLowerCase().indexOf(q); return i<0?esc(v):esc(v.slice(0,i))+'<mark>'+esc(v.slice(i,i+q.length))+'</mark>'+esc(v.slice(i+q.length)); };
  uiCombo.i=-1;
  uiCombo.menu.innerHTML='<div class="ui-combo-h">'+(q?hits.length+' match'+(hits.length===1?'':'es'):'Previous clients')+'</div>'+hits.map(function(v){ return '<button type="button" data-v="'+esc(v)+'">'+hl(v)+'</button>'; }).join('');
  uiCombo.menu.querySelectorAll('button').forEach(function(b){ b.onclick=function(){
    inp.value=b.dataset.v; uiComboClose(); inp.dispatchEvent(new Event('input',{bubbles:true})); inp.dispatchEvent(new Event('change',{bubbles:true})); uiComboClose();
  }; });
  var r=inp.getBoundingClientRect(), m=uiCombo.menu;
  m.style.left=r.left+'px'; m.style.width=r.width+'px'; m.style.minWidth='0';
  var below=window.innerHeight-r.bottom>240;
  m.style.top=(below?r.bottom+6:Math.max(8,r.top-6-Math.min(m.scrollHeight,280)))+'px';
  requestAnimationFrame(function(){ m.classList.add('show'); });
}
function uiComboClose(){ if(uiCombo){ uiCombo.menu.remove(); uiCombo=null; } }
document.addEventListener('scroll',function(e){ if(uiCombo && !(e.target.classList&&e.target.classList.contains('ui-combo-menu'))) uiComboClose(); },true);
['page-finance','page-call-tracker'].forEach(function(id){
  var el=document.getElementById(id); if(!el) return;
  var run=function(){ el.querySelectorAll('input[list]').forEach(uiComboEnhance); };
  run(); new MutationObserver(run).observe(el,{childList:true,subtree:true});
});

// Date + time picker: pamalit sa native calendar/clock ng browser
(function(){
  var d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');
  Object.defineProperty(HTMLInputElement.prototype,'value',{configurable:true,get:function(){ return d.get.call(this); },
    set:function(v){ d.set.call(this,v); if(this._dp) this._dp.sync(); }});
})();
var UI_MON=['January','February','March','April','May','June','July','August','September','October','November','December'];
var uiPick=null;
function uiPad(n){ return String(n).padStart(2,'0'); }
function uiDateEnhance(inp){
  if(!inp||inp._dp) return;
  var isTime=inp.type==='time';
  var wrap=document.createElement('div'); wrap.className='ui-dp';
  var btn=document.createElement('button'); btn.type='button'; btn.className='ui-sel-btn ui-dp-btn';
  btn.innerHTML=gIcon(isTime?'clock':'calendar','var(--h-facc15)',15)+'<span class="ui-dp-lbl"></span>';
  inp.parentNode.insertBefore(wrap,inp); wrap.appendChild(btn); wrap.appendChild(inp);
  inp.classList.add('ui-sel-native'); inp.tabIndex=-1;
  inp._dp={btn:btn,wrap:wrap,isTime:isTime,sync:function(){
    var v=inp.value, l=btn.querySelector('.ui-dp-lbl');
    if(!v){ l.textContent=isTime?'Select time':'Select date'; l.classList.add('ph'); return; }
    l.classList.remove('ph');
    if(isTime){ var h=+v.slice(0,2), m=v.slice(3,5); l.textContent=((h%12)||12)+':'+m+' '+(h<12?'AM':'PM'); }
    else { var p=v.split('-'); l.textContent=UI_MON[+p[1]-1].slice(0,3)+' '+(+p[2])+', '+p[0]; }
  }};
  inp._dp.sync();
  btn.addEventListener('click',function(e){ e.stopPropagation(); if(uiPick&&uiPick.inp===inp) uiPickClose(); else (isTime?uiTimeOpen:uiDateOpen)(inp); });
}
function uiPickPlace(m,inp){
  document.body.appendChild(m);
  var r=inp._dp.btn.getBoundingClientRect(), h=m.offsetHeight, w=m.offsetWidth;
  m.style.left=Math.max(8,Math.min(r.left,window.innerWidth-w-8))+'px';
  m.style.top=(window.innerHeight-r.bottom>h+12?r.bottom+6:Math.max(8,r.top-h-6))+'px';
  inp._dp.wrap.classList.add('open');
  requestAnimationFrame(function(){ m.classList.add('show'); });
}
function uiPickSet(inp,v){ inp.value=v; inp.dispatchEvent(new Event('input',{bubbles:true})); inp.dispatchEvent(new Event('change',{bubbles:true})); }
function uiDateOpen(inp,y,mo){
  uiPickClose();
  var cur=inp.value?inp.value.split('-').map(Number):null, today=new Date();
  y=y!=null?y:(cur?cur[0]:today.getFullYear()); mo=mo!=null?mo:(cur?cur[1]-1:today.getMonth());
  var m=document.createElement('div'); m.className='ui-pop ui-cal';
  var first=new Date(y,mo,1).getDay(), days=new Date(y,mo+1,0).getDate(), prevDays=new Date(y,mo,0).getDate();
  var tKey=today.getFullYear()+'-'+uiPad(today.getMonth()+1)+'-'+uiPad(today.getDate());
  var cells='';
  for(var i=0;i<42;i++){
    var dn,yy=y,mm=mo,out=false;
    if(i<first){ dn=prevDays-first+i+1; mm=mo-1; out=true; } else if(i>=first+days){ dn=i-first-days+1; mm=mo+1; out=true; } else dn=i-first+1;
    var dt=new Date(yy,mm,dn), k=dt.getFullYear()+'-'+uiPad(dt.getMonth()+1)+'-'+uiPad(dt.getDate());
    cells+='<button type="button" data-k="'+k+'" class="'+(out?'out ':'')+(k===inp.value?'sel ':'')+(k===tKey?'today':'')+'">'+dn+'</button>';
  }
  m.innerHTML='<div class="ui-cal-h"><button type="button" class="ui-cal-nav" data-n="-1">'+gIcon('chevron-left','currentColor',16)+'</button><div class="ui-cal-t">'+UI_MON[mo]+' <span>'+y+'</span></div><button type="button" class="ui-cal-nav" data-n="1">'+gIcon('chevron-right','currentColor',16)+'</button></div>'
    +'<div class="ui-cal-w">'+['Su','Mo','Tu','We','Th','Fr','Sa'].map(function(d){return '<span>'+d+'</span>';}).join('')+'</div>'
    +'<div class="ui-cal-g">'+cells+'</div>'
    +'<div class="ui-cal-f"><button type="button" data-a="clear">Clear</button><button type="button" data-a="today">Today</button></div>';
  m.addEventListener('click',function(e){
    e.stopPropagation();
    var b=e.target.closest('button'); if(!b) return;
    if(b.dataset.n){ var nm=mo+(+b.dataset.n); uiDateOpen(inp,y+Math.floor(nm/12),(nm%12+12)%12); return; }
    if(b.dataset.k){ uiPickSet(inp,b.dataset.k); uiPickClose(); return; }
    if(b.dataset.a==='today'){ uiPickSet(inp,tKey); uiPickClose(); }
    if(b.dataset.a==='clear'){ uiPickSet(inp,''); uiPickClose(); }
  });
  uiPick={inp:inp,menu:m}; uiPickPlace(m,inp);
}
function uiTimeOpen(inp){
  uiPickClose();
  var v=inp.value||'', h=v?+v.slice(0,2):9, mi=v?+v.slice(3,5):0, ap=h<12?'AM':'PM', h12=(h%12)||12;
  var m=document.createElement('div'); m.className='ui-pop ui-time';
  var col=function(name,arr,sel){ return '<div class="ui-time-c" data-c="'+name+'">'+arr.map(function(x){ return '<button type="button" data-v="'+x+'" class="'+(String(x)===String(sel)?'sel':'')+'">'+x+'</button>'; }).join('')+'</div>'; };
  var mins=[]; for(var k=0;k<60;k+=5) mins.push(uiPad(k));
  var minSel=uiPad(Math.round(mi/5)*5%60);
  m.innerHTML='<div class="ui-time-g">'+col('h',[1,2,3,4,5,6,7,8,9,10,11,12],h12)+col('m',mins,minSel)+col('ap',['AM','PM'],ap)+'</div>'
    +'<div class="ui-cal-f"><button type="button" data-a="now">Now</button><button type="button" data-a="ok" class="ok">Set time</button></div>';
  var state={h:h12,m:minSel,ap:ap};
  var commit=function(){ var hh=(+state.h%12)+(state.ap==='PM'?12:0); uiPickSet(inp,uiPad(hh)+':'+state.m); };
  m.addEventListener('click',function(e){
    e.stopPropagation(); var b=e.target.closest('button'); if(!b) return;
    var c=b.parentNode.dataset.c;
    if(c){ state[c]=b.dataset.v; b.parentNode.querySelectorAll('button').forEach(function(x){ x.classList.toggle('sel',x===b); }); commit(); return; }
    if(b.dataset.a==='now'){ var n=new Date(); uiPickSet(inp,uiPad(n.getHours())+':'+uiPad(n.getMinutes())); uiPickClose(); }
    if(b.dataset.a==='ok'){ commit(); uiPickClose(); }
  });
  uiPick={inp:inp,menu:m}; uiPickPlace(m,inp);
  m.querySelectorAll('.ui-time-c .sel').forEach(function(s){ s.scrollIntoView({block:'center'}); });
}
function uiPickClose(){ if(uiPick){ uiPick.inp._dp.wrap.classList.remove('open'); uiPick.menu.remove(); uiPick=null; } }
document.addEventListener('click',function(){ uiPickClose(); });
document.addEventListener('keydown',function(e){ if(e.key==='Escape') uiPickClose(); });
document.addEventListener('scroll',function(e){ if(uiPick && !uiPick.menu.contains(e.target)) uiPickClose(); },true);
['page-finance','page-call-tracker','page-brand'].forEach(function(id){
  var el=document.getElementById(id); if(!el) return;
  var run=function(){ el.querySelectorAll('input[type=date],input[type=time]').forEach(uiDateEnhance); };
  run(); new MutationObserver(run).observe(el,{childList:true,subtree:true});
});

// ============================================================
// TASK SCHEDULER — weekly planner (Mon–Sun), drag & drop, tags + colors
// Data: app_settings key "task_scheduler_<userId>" (JSON) + localStorage cache
// ============================================================
var TS_COLORS=['#FACC15','#F97316','#EF4444','#EC4899','#A855F7','#3B82F6','#06B6D4','#22C55E','#84CC16','#9CA3AF'];
var TS_DEFAULT_TAGS=[
  {id:'client',name:'Client Work',color:'#FACC15'},
  {id:'content',name:'Content',color:'#EC4899'},
  {id:'ads',name:'Ads / Meta',color:'#3B82F6'},
  {id:'sales',name:'Sales / Leads',color:'#22C55E'},
  {id:'admin',name:'Admin',color:'#9CA3AF'},
  {id:'personal',name:'Personal',color:'#A855F7'}
];
var TS_DAYS=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
var TS_DAYS_FULL=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
var tsState={tasks:[],tags:TS_DEFAULT_TAGS.slice()};
var tsWeekStart=null, tsTagFilter=null, tsDragId=null, tsPickedColor='', tsSaveTimer=null, tsLoadedKey=null;

function tsKey(){ return 'task_scheduler_'+(currentUser&&currentUser.id?currentUser.id:'local'); }
function tsEsc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }
function tsISO(d){ return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
function tsTodayISO(){ return tsISO(new Date()); }
function tsParse(iso){ var p=iso.split('-'); return new Date(+p[0],+p[1]-1,+p[2]); }
function tsMonday(d){ var x=new Date(d.getFullYear(),d.getMonth(),d.getDate()); var wd=(x.getDay()+6)%7; x.setDate(x.getDate()-wd); return x; }
function tsAddDays(d,n){ var x=new Date(d); x.setDate(x.getDate()+n); return x; }
function tsUid(){ return 't'+Date.now().toString(36)+Math.random().toString(36).slice(2,7); }
function tsFmtTime(t){ if(!t) return ''; var p=t.split(':'); var h=+p[0], m=p[1]; var ap=h>=12?'PM':'AM'; h=h%12||12; return h+':'+m+' '+ap; }
function tsTag(id){ for(var i=0;i<tsState.tags.length;i++){ if(tsState.tags[i].id===id) return tsState.tags[i]; } return null; }

async function loadTaskScheduler(){
  if(!tsWeekStart) tsWeekStart=tsMonday(new Date());
  if(tsLoadedKey!==tsKey()){
    tsState={tasks:[],tags:TS_DEFAULT_TAGS.slice()};
    try{ var c=localStorage.getItem('ace_'+tsKey()); if(c){ var j=JSON.parse(c); if(j&&j.tasks) tsState=j; } }catch(e){}
    renderTaskScheduler();
    try{
      var{data,error}=await sb.from('app_settings').select('value').eq('key',tsKey()).maybeSingle();
      if(!error && data && data.value){ var v=JSON.parse(data.value); if(v&&v.tasks){ tsState=v; } }
    }catch(e){ console.log('TS load:',e); }
    if(!tsState.tags||!tsState.tags.length) tsState.tags=TS_DEFAULT_TAGS.slice();
    tsLoadedKey=tsKey();
  }
  renderTaskScheduler();
}

function tsPersist(){
  try{ localStorage.setItem('ace_'+tsKey(),JSON.stringify(tsState)); }catch(e){}
  clearTimeout(tsSaveTimer);
  tsSaveTimer=setTimeout(async function(){
    try{
      var{error}=await sb.from('app_settings').upsert({key:tsKey(),value:JSON.stringify(tsState),updated_by:currentUser?.id,updated_at:new Date().toISOString()},{onConflict:'key'});
      if(error){ console.log('TS save:',error); showNotif('Saved locally lang — cloud sync failed: '+error.message,'error'); }
    }catch(e){ console.log('TS save:',e); }
  },600);
}

function tsShiftWeek(n){ tsWeekStart=tsAddDays(tsWeekStart,7*n); renderTaskScheduler(); }
function tsGoToday(){ tsWeekStart=tsMonday(new Date()); renderTaskScheduler(); }
function tsSetFilter(id){ tsTagFilter=(tsTagFilter===id?null:id); renderTaskScheduler(); }

function tsSorted(list){
  return list.slice().sort(function(a,b){
    var ta=a.start||'99:99', tb=b.start||'99:99';
    if(ta!==tb) return ta<tb?-1:1;
    return (a.order||0)-(b.order||0);
  });
}

function renderTaskScheduler(){
  var board=document.getElementById('ts-board'); if(!board) return;
  if(!tsWeekStart) tsWeekStart=tsMonday(new Date());
  var end=tsAddDays(tsWeekStart,6);
  var opt={month:'short',day:'numeric'};
  document.getElementById('ts-range').textContent=tsWeekStart.toLocaleDateString('en-US',opt)+' – '+end.toLocaleDateString('en-US',opt)+', '+end.getFullYear();

  // filters
  var fh='<span style="font-size:11px;color:var(--text3);margin-right:2px">Filter:</span>';
  fh+='<span class="ts-chip'+(tsTagFilter===null?' on':'')+'" style="'+(tsTagFilter===null?'background:var(--yellow)':'')+'" onclick="tsSetFilter(null)">All</span>';
  tsState.tags.forEach(function(t){
    var on=tsTagFilter===t.id;
    fh+='<span class="ts-chip'+(on?' on':'')+'" style="'+(on?'background:'+t.color:'')+'" onclick="tsSetFilter(\''+t.id+'\')"><span class="ts-dot" style="background:'+t.color+'"></span>'+tsEsc(t.name)+'</span>';
  });
  document.getElementById('ts-filters').innerHTML=fh;

  var today=tsTodayISO();
  var weekIsos=[]; for(var i=0;i<7;i++) weekIsos.push(tsISO(tsAddDays(tsWeekStart,i)));
  var visible=tsState.tasks.filter(function(t){ return !tsTagFilter||t.tag===tsTagFilter; });

  var weekTasks=tsState.tasks.filter(function(t){ return weekIsos.indexOf(t.date)>=0; });
  var done=weekTasks.filter(function(t){return t.done;}).length;
  document.getElementById('ts-stats').innerHTML='This week: <span><b>'+done+'</b>/'+weekTasks.length+' done</span>';

  var html='';
  weekIsos.forEach(function(iso,i){
    var d=tsParse(iso);
    var list=tsSorted(visible.filter(function(t){return t.date===iso;}));
    html+='<div class="ts-col'+(iso===today?' today':'')+'" data-date="'+iso+'" ondragover="tsDragOver(event)" ondragleave="tsDragLeave(event)" ondrop="tsDrop(event)">'
      +'<div class="ts-colhead"><div><div class="ts-dayname" title="'+TS_DAYS_FULL[i]+'">'+TS_DAYS_FULL[i]+(iso===today?' • Today':'')+'</div><div class="ts-date">'+d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})+'</div></div><span class="ts-count">'+list.length+'</span></div>'
      +'<div class="ts-list">'+list.map(tsCardHTML).join('')+'</div>'
      +'<button class="ts-add" onclick="tsOpenTask(null,\''+iso+'\')">+ Add</button></div>';
  });
  var backlog=tsSorted(visible.filter(function(t){return !t.date;}));
  html+='<div class="ts-col backlog" data-date="" ondragover="tsDragOver(event)" ondragleave="tsDragLeave(event)" ondrop="tsDrop(event)">'
    +'<div class="ts-colhead"><div><div class="ts-dayname">Backlog</div><div class="ts-date">Wala pang schedule</div></div><span class="ts-count">'+backlog.length+'</span></div>'
    +'<div class="ts-list">'+backlog.map(tsCardHTML).join('')+'</div>'
    +'<button class="ts-add" onclick="tsOpenTask(null,\'\')">+ Add</button></div>';
  board.innerHTML=html;
  tsRenderStrip(weekIsos,today);
  tsBindTouch();
  if(tsIsMobile()){
    var target=tsMobileDay&&weekIsos.indexOf(tsMobileDay)>=0?tsMobileDay:(weekIsos.indexOf(today)>=0?today:weekIsos[0]);
    tsScrollToDay(target,false);
  }
}
var tsMobileDay=null;
function tsIsMobile(){ return window.matchMedia&&window.matchMedia('(max-width:768px)').matches; }
function tsIsTouch(){ return window.matchMedia&&window.matchMedia('(hover:none)').matches; }
function tsRenderStrip(weekIsos,today){
  var s=document.getElementById('ts-strip'); if(!s) return;
  s.innerHTML=weekIsos.map(function(iso,i){
    var has=tsState.tasks.some(function(t){return t.date===iso&&!t.done;});
    return '<div class="ts-sd'+(iso===today?' today':'')+(iso===tsMobileDay?' cur':'')+(has?' has':'')+'" data-date="'+iso+'" onclick="tsScrollToDay(\''+iso+'\',true)"><b>'+TS_DAYS[i].toUpperCase()+'</b><span>'+tsParse(iso).getDate()+'</span><i></i></div>';
  }).join('');
}
function tsScrollToDay(iso,smooth){
  var board=document.getElementById('ts-board'); if(!board) return;
  var col=board.querySelector('.ts-col[data-date="'+iso+'"]'); if(!col) return;
  tsMobileDay=iso;
  board.scrollTo({left:col.offsetLeft-board.offsetLeft-(board.clientWidth-col.clientWidth)/2,behavior:smooth?'smooth':'auto'});
  document.querySelectorAll('#ts-strip .ts-sd').forEach(function(d){ d.classList.toggle('cur',d.getAttribute('data-date')===iso); });
}
function tsOnBoardScroll(){
  if(!tsIsMobile()) return;
  var board=document.getElementById('ts-board'); var mid=board.scrollLeft+board.clientWidth/2, best=null, bd=1e9;
  board.querySelectorAll('.ts-col').forEach(function(c){ var cm=c.offsetLeft-board.offsetLeft+c.clientWidth/2; var d=Math.abs(cm-mid); if(d<bd){bd=d;best=c;} });
  if(!best) return;
  var iso=best.getAttribute('data-date'); if(!iso) return;
  tsMobileDay=iso;
  document.querySelectorAll('#ts-strip .ts-sd').forEach(function(d){ d.classList.toggle('cur',d.getAttribute('data-date')===iso); });
}

// ---- touch drag (long-press) ----
var tsT={timer:null,id:null,card:null,ghost:null,sx:0,sy:0,dx:0,dy:0,active:false,over:null,lastY:0,suppressClick:false,scrollRaf:null,edge:0};
function tsBindTouch(){
  var board=document.getElementById('ts-board'); if(!board||board._tsBound) return;
  board._tsBound=true;
  board.addEventListener('scroll',function(){ clearTimeout(board._st); board._st=setTimeout(tsOnBoardScroll,80); },{passive:true});
  board.addEventListener('touchstart',tsTouchStart,{passive:true});
  document.addEventListener('touchmove',tsTouchMove,{passive:false});
  document.addEventListener('touchend',tsTouchEnd,{passive:false});
  document.addEventListener('touchcancel',tsTouchCancel,{passive:true});
  board.addEventListener('contextmenu',function(e){ if(e.target.closest('.ts-card')) e.preventDefault(); });
}
function tsTouchStart(e){
  var card=e.target.closest('.ts-card'); if(!card||e.target.closest('.ts-check')) return;
  var p=e.touches[0]; tsT.sx=p.clientX; tsT.sy=p.clientY; tsT.card=card; tsT.id=card.getAttribute('data-id');
  clearTimeout(tsT.timer);
  tsT.timer=setTimeout(function(){ tsLift(p.clientX,p.clientY); },380);
}
function tsLift(x,y){
  var card=tsT.card; if(!card) return;
  var r=card.getBoundingClientRect();
  tsT.dx=x-r.left; tsT.dy=y-r.top; tsT.active=true; tsT.lastY=y;
  var g=card.cloneNode(true); g.classList.add('ts-ghost'); g.style.width=r.width+'px'; g.style.left=r.left+'px'; g.style.top=r.top+'px';
  document.body.appendChild(g); tsT.ghost=g; card.classList.add('ts-lifting');
  try{ if(navigator.vibrate) navigator.vibrate(25); }catch(x){}
}
function tsTouchMove(e){
  if(!tsT.card) return;
  var p=e.touches[0];
  if(!tsT.active){
    if(Math.abs(p.clientX-tsT.sx)>10||Math.abs(p.clientY-tsT.sy)>10){ clearTimeout(tsT.timer); tsT.card=null; }
    return;
  }
  e.preventDefault();
  tsT.ghost.style.left=(p.clientX-tsT.dx)+'px'; tsT.ghost.style.top=(p.clientY-tsT.dy)+'px'; tsT.lastY=p.clientY;
  var el=document.elementFromPoint(p.clientX,p.clientY);
  var tgt=el?(el.closest('#ts-strip .ts-sd')||el.closest('#ts-board .ts-col')):null;
  if(tgt!==tsT.over){ if(tsT.over) tsT.over.classList.remove('drag-over'); tsT.over=tgt; if(tgt) tgt.classList.add('drag-over'); }
  // auto-scroll board pag malapit sa gilid
  var board=document.getElementById('ts-board'), br=board.getBoundingClientRect();
  tsT.edge = (p.clientX<br.left+30)?-1:(p.clientX>br.right-30?1:0);
  if(tsT.edge&&!tsT.scrollRaf){ var step=function(){ if(!tsT.active||!tsT.edge){tsT.scrollRaf=null;return;} board.scrollLeft+=tsT.edge*9; tsT.scrollRaf=requestAnimationFrame(step); }; tsT.scrollRaf=requestAnimationFrame(step); }
}
function tsTouchEnd(e){
  clearTimeout(tsT.timer);
  if(tsT.active){
    e.preventDefault();
    var tgt=tsT.over, id=tsT.id;
    tsTouchCleanup();
    tsT.suppressClick=true; setTimeout(function(){tsT.suppressClick=false;},400);
    if(tgt){
      var date=tgt.getAttribute('data-date')||'';
      if(tgt.classList.contains('ts-sd')){ tsMoveTask(id,date,null,null); tsMobileDay=date; renderTaskScheduler(); }
      else tsMoveTask(id,date,tsT.lastY,tgt);
    } else renderTaskScheduler();
  }
  tsT.card=null;
}
function tsTouchCancel(){ clearTimeout(tsT.timer); if(tsT.active){ tsTouchCleanup(); renderTaskScheduler(); } tsT.card=null; }
function tsTouchCleanup(){
  tsT.active=false; tsT.edge=0;
  if(tsT.ghost) tsT.ghost.remove(); tsT.ghost=null;
  if(tsT.over) tsT.over.classList.remove('drag-over'); tsT.over=null;
  if(tsT.card) tsT.card.classList.remove('ts-lifting');
}

function tsCardHTML(t){
  var tag=tsTag(t.tag);
  var color=t.color||(tag?tag.color:'#FACC15');
  var time=t.start?(tsFmtTime(t.start)+(t.end?' – '+tsFmtTime(t.end):'')):'';
  var prio=t.prio==='high'?'<span class="ts-prio">🔥</span>':(t.prio==='low'?'<span class="ts-prio" style="color:var(--text4)">low</span>':'');
  return '<div class="ts-card'+(t.done?' done':'')+'" draggable="'+(tsIsTouch()?'false':'true')+'" data-id="'+t.id+'" style="border-left-color:'+color+';background:linear-gradient(90deg,'+color+'14,var(--bg3) 60%)" ondragstart="tsDragStart(event)" ondragend="tsDragEnd(event)" onclick="if(!tsT.suppressClick)tsOpenTask(\''+t.id+'\')">'
    +(time||prio?'<div class="ts-time">'+(time?'🕒 '+time:'')+prio+'</div>':'')
    +'<div class="ts-title">'+tsEsc(t.title)+'</div>'
    +(t.notes?'<div class="ts-notes">'+tsEsc(t.notes)+'</div>':'')
    +'<div class="ts-cardfoot">'+(tag?'<span class="ts-tag" style="background:'+tag.color+'">'+tsEsc(tag.name)+'</span>':'<span></span>')
    +'<input type="checkbox" class="ts-check" title="Mark done" '+(t.done?'checked':'')+' onclick="event.stopPropagation()" onchange="tsToggleDone(\''+t.id+'\',this.checked)"></div>'
    +'</div>';
}

// ---- drag & drop ----
function tsDragStart(e){ tsDragId=e.currentTarget.getAttribute('data-id'); e.currentTarget.classList.add('dragging'); try{ e.dataTransfer.setData('text/plain',tsDragId); e.dataTransfer.effectAllowed='move'; }catch(x){} }
function tsDragEnd(e){ e.currentTarget.classList.remove('dragging'); document.querySelectorAll('#ts-board .ts-col.drag-over').forEach(function(c){c.classList.remove('drag-over');}); }
function tsDragOver(e){ e.preventDefault(); e.currentTarget.classList.add('drag-over'); }
function tsDragLeave(e){ if(!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.classList.remove('drag-over'); }
function tsDrop(e){
  e.preventDefault();
  var col=e.currentTarget; col.classList.remove('drag-over');
  var id=tsDragId||(e.dataTransfer&&e.dataTransfer.getData('text/plain')); tsDragId=null;
  tsMoveTask(id,col.getAttribute('data-date')||'',e.clientY,col);
}
function tsMoveTask(id,newDate,clientY,col){
  var t=tsState.tasks.find(function(x){return x.id===id;}); if(!t) return;
  if(col){
    // position inside the column (para sa mga walang oras)
    var cards=[].slice.call(col.querySelectorAll('.ts-card')).filter(function(c){return c.getAttribute('data-id')!==id;});
    var idx=cards.length;
    for(var i=0;i<cards.length;i++){ var r=cards[i].getBoundingClientRect(); if(clientY<r.top+r.height/2){ idx=i; break; } }
    cards.forEach(function(c,i){ var o=tsState.tasks.find(function(x){return x.id===c.getAttribute('data-id');}); if(o) o.order=(i>=idx?i+1:i); });
    t.order=idx;
  } else t.order=999;
  var moved=t.date!==newDate;
  t.date=newDate;
  tsPersist(); renderTaskScheduler();
  if(moved&&newDate) showNotif('Moved to '+tsParse(newDate).toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'}),'success');
}

function tsToggleDone(id,val){ var t=tsState.tasks.find(function(x){return x.id===id;}); if(!t) return; t.done=!!val; tsPersist(); renderTaskScheduler(); }

// ---- task modal ----
function tsRenderSwatches(){
  document.getElementById('ts-f-colors').innerHTML='<div class="ts-sw'+(!tsPickedColor?' on':'')+'" title="Same as tag" style="background:linear-gradient(135deg,var(--h-333333) 50%,var(--h-555555) 50%)" onclick="tsPickColor(\'\')"></div>'
    +TS_COLORS.map(function(c){ return '<div class="ts-sw'+(tsPickedColor===c?' on':'')+'" style="background:'+c+'" onclick="tsPickColor(\''+c+'\')"></div>'; }).join('');
}
function tsPickColor(c){ tsPickedColor=c; tsRenderSwatches(); }
function tsOpenTask(id,date){
  var t=id?tsState.tasks.find(function(x){return x.id===id;}):null;
  document.getElementById('ts-modal-title').textContent=t?'Edit task':'New task';
  document.getElementById('ts-f-id').value=t?t.id:'';
  document.getElementById('ts-f-title').value=t?t.title:'';
  document.getElementById('ts-f-date').value=t?(t.date||''):(date||'');
  document.getElementById('ts-f-start').value=t?(t.start||''):'';
  document.getElementById('ts-f-end').value=t?(t.end||''):'';
  document.getElementById('ts-f-prio').value=t?(t.prio||''):'';
  document.getElementById('ts-f-notes').value=t?(t.notes||''):'';
  document.getElementById('ts-f-done').checked=t?!!t.done:false;
  document.getElementById('ts-f-tag').innerHTML='<option value="">— No tag —</option>'+tsState.tags.map(function(g){return '<option value="'+g.id+'">'+tsEsc(g.name)+'</option>';}).join('');
  document.getElementById('ts-f-tag').value=t?(t.tag||''):(tsTagFilter||'');
  tsPickedColor=t?(t.color||''):'';
  tsRenderSwatches();
  document.getElementById('ts-f-del').style.visibility=t?'visible':'hidden';
  document.getElementById('ts-modal').classList.add('open');
  setTimeout(function(){document.getElementById('ts-f-title').focus();},50);
}
function tsCloseModal(){ document.getElementById('ts-modal').classList.remove('open'); }
function tsSaveTask(){
  var title=document.getElementById('ts-f-title').value.trim();
  if(!title){ showNotif('Lagyan mo ng task name','error'); return; }
  var id=document.getElementById('ts-f-id').value;
  var data={
    title:title,
    date:document.getElementById('ts-f-date').value||'',
    start:document.getElementById('ts-f-start').value||'',
    end:document.getElementById('ts-f-end').value||'',
    prio:document.getElementById('ts-f-prio').value||'',
    tag:document.getElementById('ts-f-tag').value||'',
    color:tsPickedColor||'',
    notes:document.getElementById('ts-f-notes').value.trim(),
    done:document.getElementById('ts-f-done').checked
  };
  if(id){ var t=tsState.tasks.find(function(x){return x.id===id;}); if(t) Object.assign(t,data); }
  else { data.id=tsUid(); data.order=999; data.created_at=new Date().toISOString(); tsState.tasks.push(data); }
  // jump to the week of the task kung ibang linggo
  if(data.date){ var m=tsMonday(tsParse(data.date)); if(tsISO(m)!==tsISO(tsWeekStart)) tsWeekStart=m; }
  tsCloseModal(); tsPersist(); renderTaskScheduler();
  showNotif(id?'Task updated':'Task added','success');
}
function tsDeleteTask(){
  var id=document.getElementById('ts-f-id').value; if(!id) return;
  if(!confirm('Delete this task?')) return;
  tsState.tasks=tsState.tasks.filter(function(x){return x.id!==id;});
  tsCloseModal(); tsPersist(); renderTaskScheduler();
}

// ---- tags modal ----
function tsOpenTags(){
  document.getElementById('ts-taglist').innerHTML=tsState.tags.map(function(g){return tsTagRowHTML(g);}).join('');
  document.getElementById('ts-tags-modal').classList.add('open');
}
function tsTagRowHTML(g){
  return '<div class="ts-tagrow" data-id="'+tsEsc(g.id)+'"><input type="color" value="'+g.color+'"><input type="text" value="'+tsEsc(g.name)+'" placeholder="Tag name"><button class="ts-btn" style="padding:5px 9px" onclick="this.parentNode.remove()">✕</button></div>';
}
function tsAddTagRow(){
  var wrap=document.createElement('div');
  wrap.innerHTML=tsTagRowHTML({id:'g'+Date.now().toString(36),name:'',color:TS_COLORS[tsState.tags.length%TS_COLORS.length]});
  document.getElementById('ts-taglist').appendChild(wrap.firstChild);
}
function tsCloseTags(){ document.getElementById('ts-tags-modal').classList.remove('open'); }
function tsSaveTags(){
  var rows=document.querySelectorAll('#ts-taglist .ts-tagrow'), tags=[];
  rows.forEach(function(r){
    var name=r.querySelector('input[type=text]').value.trim(); if(!name) return;
    tags.push({id:r.getAttribute('data-id'),name:name,color:r.querySelector('input[type=color]').value});
  });
  tsState.tags=tags;
  var ids=tags.map(function(t){return t.id;});
  tsState.tasks.forEach(function(t){ if(t.tag&&ids.indexOf(t.tag)<0) t.tag=''; });
  if(tsTagFilter&&ids.indexOf(tsTagFilter)<0) tsTagFilter=null;
  tsCloseTags(); tsPersist(); renderTaskScheduler();
}
document.addEventListener('keydown',function(e){ if(e.key==='Escape'){ var m=document.getElementById('ts-modal'); if(m&&m.classList.contains('open')) tsCloseModal(); var g=document.getElementById('ts-tags-modal'); if(g&&g.classList.contains('open')) tsCloseTags(); } });

// ─── MOBILE NAV DRAWER ───
function mnavToggle(force){
  var open=typeof force==='boolean'?force:!document.body.classList.contains('mnav-open');
  document.body.classList.toggle('mnav-open',open);
}
document.addEventListener('click',function(e){
  if(document.body.classList.contains('mnav-open') && e.target.closest('.sidebar-nav .nav-item')) mnavToggle(false);
});
document.addEventListener('keydown',function(e){ if(e.key==='Escape') mnavToggle(false); });

// ChatGPT Proposal: the form becomes one prompt, copied and ready to paste in ChatGPT.
var PG_KEY='ace_proposal_gpt';
var PG_FIELDS=[
  ['client','Client'],['brand','Brand / business'],['offer','What they sell'],['goal','Client goal'],
  ['discussed','What we discussed'],['wants','What the client wants'],['objection','Client objection'],
  ['packages','Package'],['price','Price and payment terms'],['services','Services we will provide'],
  ['help','How we will help the brand reach the goal']
];
var PG_OUTPUT={
  'Caption na pang-send sa chat':'one message ready to send in Messenger: short paragraphs, easy to read on a phone, up to 200 words',
  'Buong proposal':'a full proposal with these parts: greeting, client goal, our plan, what is included, price and terms, next step',
  'Caption at buong proposal':'two parts. Part 1: one Messenger message of up to 200 words. Part 2: a full proposal with greeting, client goal, our plan, what is included, price and terms, next step'
};

function pgEl(id){ return document.getElementById('pg-'+id); }
function pgBoxes(){ return Array.from(document.querySelectorAll('input[name="pg-package"]')); }

function pgRead(){
  var v={output:pgEl('output').value,lang:pgEl('lang').value};
  PG_FIELDS.forEach(function(f){ if(f[0]!=='packages') v[f[0]]=pgEl(f[0]).value; });
  v.packages=pgBoxes().filter(function(b){ return b.checked; }).map(function(b){ return b.value; }).join(', ');
  return v;
}

function pgPrompt(v){
  var facts=PG_FIELDS.filter(function(f){ return v[f[0]].trim(); }).map(function(f){ return '- '+f[1]+': '+v[f[0]].trim(); });
  return [
    'You are the sales copywriter of AdGenius Digital Marketing Services, a Philippine agency that makes video ads and runs ad campaigns.',
    'Write a proposal for the client below.',
    '',
    'CLIENT DETAILS',
    facts.join('\n'),
    '',
    'OUTPUT',
    '- Write '+PG_OUTPUT[v.output]+'.',
    '- Language: '+v.lang+'. Warm, polite and natural, like a real person talking to the client.',
    '- Start with the client\'s goal, then show how each service helps reach it.',
  ].concat(v.objection.trim()?['- Answer the objection kindly and honestly, without pressure.']:[],[
    '- Use only the details above. Do not invent prices, results, freebies or deadlines, and do not guarantee sales.',
    '- If an important detail is missing, list it at the end under "Kulang na detalye" instead of guessing.',
    '- End with one clear next step.'
  ]).join('\n');
}

function pgUpdate(){
  var v=pgRead();
  pgEl('preview').textContent=pgPrompt(v);
  try{ sessionStorage.setItem(PG_KEY,JSON.stringify(v)); }catch(e){}
}

function loadProposalGpt(){
  var v=null;
  try{ v=JSON.parse(sessionStorage.getItem(PG_KEY)); }catch(e){}
  if(v){
    Object.keys(v).forEach(function(k){ if(k!=='packages'&&pgEl(k)) pgEl(k).value=v[k]; });
    var on=(v.packages||'').split(', ');
    pgBoxes().forEach(function(b){ b.checked=on.indexOf(b.value)>=0; });
  }
  pgUpdate();
}

async function pgSend(open){
  var v=pgRead();
  var missing=!v.client.trim()?'client':!v.goal.trim()?'goal':'';
  if(missing){
    showNotif(missing==='client'?'Ilagay ang pangalan ng client':'Ilagay ang goal ng client','error');
    pgEl(missing).focus(); return;
  }
  try{ await navigator.clipboard.writeText(pgPrompt(v)); }
  catch(e){ showNotif('Hindi na-copy. I-select ang prompt sa kanan at i-copy.','error'); return; }
  // The client's details stay out of the link, so they are pasted instead of sent in the address
  if(open) window.open('https://chatgpt.com/','_blank','noopener');
  showNotif(open?'Copied! I-paste (Ctrl+V) sa ChatGPT ✓':'Prompt copied! ✓','success');
}

async function pgClear(){
  if(!await uiConfirm('Bagong client?','Mabubura ang nakasulat sa form.','Oo, burahin')) return;
  pgEl('form').reset();
  pgUpdate();
  pgEl('client').focus();
}

/* 2D scenes for the client tracking page: the AdGenius sun mascot doing the current step.
   scene(stage) = the big picture, rider() = the mascot on a scooter (also the marker on the road).
   Colors: --prop is the client's brand color, the mascot is always yellow. Motion: SCENES section in track.html. */
var INK='#2a1c08', PAPER='#fffdf7';
var S='stroke="'+INK+'" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"';
function g(cls,origin,body){return '<g class="'+cls+'"'+(origin?' style="transform-origin:'+origin+'"':'')+'>'+body+'</g>';}
function at(x,y,body,more){return '<g transform="translate('+x+' '+y+')'+(more||'')+'">'+body+'</g>';}
function box(x,y,w,h,r,fill){return '<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+r+'" fill="'+fill+'" '+S+'/>';}
function dot(x,y,r,fill,line){return '<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+fill+'"'+(line===0?'':' '+S)+'/>';}
function line(d,w,color){return '<path d="'+d+'" fill="none" stroke="'+(color||INK)+'" stroke-width="'+(w||4)+'" stroke-linecap="round" stroke-linejoin="round"/>';}
function play(x,y,s,fill){return '<path d="M'+(x-s*.45)+' '+(y-s*.6)+'L'+(x+s*.65)+' '+y+'L'+(x-s*.45)+' '+(y+s*.6)+'Z" fill="'+fill+'" stroke="'+fill+'" stroke-width="3" stroke-linejoin="round"/>';}
function tick(x,y,s,w,color){return line('M'+(x-s)+' '+y+'l'+s*.7+' '+s*.7+'l'+s*1.3+' '+-s*1.4,w,color);}
function star(x,y,s){return '<path class="twinkle" style="transform-origin:'+x+'px '+y+'px" d="M'+x+' '+(y-s)+'Q'+x+' '+y+' '+(x+s)+' '+y+'Q'+x+' '+y+' '+x+' '+(y+s)+'Q'+x+' '+y+' '+(x-s)+' '+y+'Q'+x+' '+y+' '+x+' '+(y-s)+'Z" fill="'+PAPER+'" stroke="'+INK+'" stroke-width="3" stroke-linejoin="round"/>';}
function arm(d,x,y){return line(d,6)+dot(x,y,8,PAPER);}
var RIM=(function(){var d='';for(var i=0;i<=120;i++){var a=i/120*Math.PI*2,r=45+3.6*Math.cos(a*12);d+=(i?'L':'M')+(r*Math.cos(a)).toFixed(1)+' '+(r*Math.sin(a)).toFixed(1);}return d+'Z';})();
// head only, centre 0,0. look = where the eyes point, big = open happy mouth
function head(look,big){
  look=look||[0,0];
  function eye(x){return '<ellipse cx="'+(x+look[0])+'" cy="'+(-6+look[1])+'" rx="8" ry="11" fill="#17100a"/>'+dot(x+look[0]+2.5+look[0]*.3,-10+look[1]*1.2,3.2,'#fff',0);}
  return g('rock','0 0','<path d="'+RIM+'" fill="#ffb300" '+S+'/>')+dot(0,0,37,'#ffd23f',0)
    +g('blink','0 -6px',eye(-14)+eye(14))+'<ellipse cx="-26" cy="9" rx="6" ry="4" fill="#ff8f5a"/><ellipse cx="26" cy="9" rx="6" ry="4" fill="#ff8f5a"/>'
    +(big?'<path d="M-13 10Q0 13 13 10Q11 27 0 27Q-11 27 -13 10Z" fill="#7a1f14" '+S+'/><path d="M-6 22Q0 17 6 22Q3 26 0 26Q-3 26 -6 22Z" fill="#ff7a6b"/>':line('M-11 13Q0 23 11 13',4));
}
function legs(){return line('M-15 44V62M15 44V62',6)+'<path d="M-29 67q0-9 10-9h9v9zM10 67v-9h9q10 0 10 9z" fill="'+INK+'"/>';}
function desk(){return box(62,170,276,13,5,'#c98f55')+line('M86 184V208M314 184V208',7);}
function parcel(x,y){return box(x,y,40,34,5,'var(--prop)')+dot(x+20,y+17,10,PAPER,0)+play(x+20,y+17,8,INK);}

function rider(){ // about 130 wide, wheels stand on y=100
  function wheel(x){return dot(x,87,13,'#3b3226')+g('spin',x+'px 87px',line('M'+(x-7)+' 87h14M'+x+' 80v14',3,'#d8cfbd'));}
  return g('puff','8px 88px',dot(6,88,5,PAPER,0)+dot(-3,84,3.5,PAPER,0))
    +wheel(30)+wheel(104)
    +'<path d="M16 76Q18 60 36 60H60L68 76H84L92 40H100L108 74Q96 72 90 84H46Q44 72 30 72Q20 72 16 76Z" fill="var(--prop)" '+S+'/>'
    +line('M92 40L86 32M86 32h-9',5)+dot(103,52,5,'#fff3b8')
    +g('jiggle','30px 58px',parcel(8,22))
    +line('M62 56Q74 62 72 74',7)+'<path d="M66 79q0-8 8-8h6v8z" fill="'+INK+'"/>'
    +g('jiggle','62px 50px',at(62,20,head([5,0],true),' scale(.72)'))+line('M74 48Q82 50 82 36',6)+dot(82,33,6,PAPER);
}

var SCENES={
  received:function(){return star(60,60,11)+star(352,120,9)
    +g('float','',box(298,42,58,40,5,PAPER)+line('M300 46L327 66L354 46')+dot(352,42,9,'var(--prop)'))
    +g('bob','',at(140,138,legs()+g('wave','-36px 6px',arm('M-38 6Q-62 2 -62 -28',-62,-34))+head([4,1],true)))
    +g('bob','',box(208,96,76,96,7,'var(--prop)')+box(216,106,60,78,3,PAPER)+box(230,89,32,15,5,'#d8cfbd')
      +[122,144,166].map(function(y,i){return g('pop p'+i,'230px '+y+'px',tick(229,y,5,4,'#1f8a4c'))+line('M244 '+y+'h22',4,'#b9ae99');}).join('')
      +line('M176 146Q194 158 206 150',6)+dot(210,149,8,PAPER));},
  script:function(){return g('glow','',dot(150,34,14,'#fff3b8')+line('M145 51h10M147 56h6',3)+line('M126 34h-8M174 34h8M133 16l-5-5M167 16l5-5',3))
    +g('bob','',at(150,118,head([8,6])+arm('M-36 14Q-54 30 -40 46',-38,48)))+desk()
    +g('','','<g transform="rotate(4 266 118)">'+box(222,66,88,108,5,PAPER)+line('M234 84h38',6,'var(--prop)')
      +[102,118,134,150].map(function(y,i){return '<path class="write w'+i+'" pathLength="1" d="M234 '+y+'h'+(i===3?40:64)+'" fill="none" stroke="'+INK+'" stroke-width="4" stroke-linecap="round"/>';}).join('')+'</g>')
    +g('scribble','','<path d="M230 148L262 104L271 110L239 154L227 158Z" fill="#ffb300" '+S+'/>'+dot(240,138,8,PAPER));},
  production:function(){return '<path class="glow" d="M206 100L340 90V166L206 122Z" fill="#fff7d1" opacity=".75"/>'
    +box(306,164,60,42,4,'#c98f55')+g('float','',box(318,122,36,40,5,'var(--prop)')+dot(336,142,10,PAPER,0)+play(336,142,8,INK))
    +line('M170 128L146 206M170 128L196 206M170 128V200',6)
    +g('','',g('spin','152px 74px',dot(152,74,17,PAPER)+dot(152,65,3,INK,0)+dot(160,79,3,INK,0)+dot(144,79,3,INK,0))+g('spin','186px 78px',dot(186,78,13,PAPER)+dot(186,71,2.6,INK,0)+dot(192,82,2.6,INK,0)+dot(180,82,2.6,INK,0)))
    +box(134,90,66,42,7,'var(--prop)')+'<path d="M200 102L216 94V128L200 120Z" fill="#3b3226" '+S+'/>'+g('rec','',dot(146,102,4.5,'#ff3b30',0))
    +g('bob','',at(82,138,legs()+head([7,-2],true)+line('M36 6Q48 -2 54 -10',6)+dot(56,-13,8,PAPER)))
    +g('bob','',line('M46 144Q24 138 28 112',6)+box(12,72,50,34,4,PAPER)+line('M20 88h34M20 97h20',3,'#b9ae99')
      +g('clap','14px 70px',box(12,58,50,12,3,INK)+line('M22 67l6-7M36 67l6-7M50 67l6-7',4,PAPER))+dot(28,110,8,PAPER));},
  editing:function(){return g('bob','',at(124,116,head([9,2])))+desk()
    +line('M262 152V168M240 169h44',7)+box(186,50,152,104,9,'#3b3226')+'<rect x="195" y="59" width="134" height="52" rx="4" fill="var(--prop)"/>'+g('pulse','262px 85px',dot(262,85,16,PAPER)+play(262,85,13,INK))
    +'<rect x="195" y="116" width="134" height="29" rx="3" fill="#1c1710"/>'
    +'<rect class="cut c0" x="199" y="120" width="38" height="9" rx="2" fill="#ffd23f"/><rect class="cut c1" x="241" y="120" width="26" height="9" rx="2" fill="#7fd1ff"/><rect class="cut c2" x="271" y="120" width="52" height="9" rx="2" fill="#ff9d7a"/><rect x="199" y="133" width="70" height="8" rx="2" fill="#8fe0a8"/><rect x="273" y="133" width="50" height="8" rx="2" fill="#c9a8ff"/>'
    +g('scrub','',line('M200 114V145',3,'#fff'))
    +box(98,161,74,10,4,PAPER)+g('type','',line('M92 132Q84 152 108 154',6)+dot(112,155,8,PAPER))+g('type t2','',line('M160 130Q172 148 154 154',6)+dot(150,155,8,PAPER))
    +g('float','',at(56,62,g('snipA','0 0',line('M0 0L22 -20',5)+dot(-8,8,7,'none'))+g('snipB','0 0',line('M0 0L22 -8',5)+dot(-11,-4,7,'none'))));},
  qc:function(){return star(54,58,10)+box(196,54,154,108,9,PAPER)+'<rect x="207" y="65" width="132" height="66" rx="4" fill="var(--prop)"/>'+dot(273,98,17,PAPER)+play(273,98,14,INK)
    +line('M209 146h126',6,'#d8cfbd')+line('M209 146h84',6,'var(--prop)')+line('M236 164L226 206M310 164L320 206',6)
    +g('pop p2','346px 54px',dot(346,54,18,'#1f8a4c')+tick(345,55,7,5,'#fff'))
    +g('bob','',at(112,138,legs()+arm('M-37 8Q-58 20 -44 38',-41,40)+head([8,-4])))
    +g('inspect','',line('M192 142L212 122',9)+'<circle cx="228" cy="104" r="24" fill="rgba(255,255,255,.45)" '+S+'/>'+line('M216 96Q220 88 228 87',4,'#fff')+dot(190,146,8,PAPER));},
  review:function(){return star(56,56,12)+star(340,64,10)+star(350,150,8)
    +g('bob','',at(130,138,legs()+g('wave','-36px 6px',arm('M-38 6Q-62 2 -62 -28',-62,-34))+head([5,0],true)+arm('M37 10Q58 18 66 2',68,-2)))
    +g('sway','262px 206px',box(218,42,88,158,14,'#3b3226')+'<rect x="226" y="54" width="72" height="128" rx="5" fill="var(--prop)"/>'+line('M254 191h16',4,'#d8cfbd')
      +g('pulse','262px 112px',dot(262,112,22,PAPER)+play(262,112,18,INK))+line('M236 166h52',5,'rgba(255,255,255,.5)')+line('M236 166h30',5,PAPER))
    +['210 76','318 104','214 128'].map(function(p,i){var q=p.split(' ');return g('heart h'+i,'',at(q[0],q[1],'<path d="M0 7Q-11 -1 -7 -7Q-3 -11 0 -5Q3 -11 7 -7Q11 -1 0 7Z" fill="#ff5a5f" stroke="'+INK+'" stroke-width="3" stroke-linejoin="round"/>'));}).join('');},
  delivered:function(){return star(70,50,11)+star(214,44,9)
    +box(276,112,90,94,3,PAPER)+'<path d="M264 116L321 66L378 116Z" fill="var(--prop)" '+S+'/>'+box(308,152,28,54,3,'#c98f55')+dot(329,180,2.6,INK,0)+box(284,130,17,17,2,'#bfe6ff')+box(343,130,17,17,2,'#bfe6ff')
    +g('arrive','',at(74,70,rider(),' scale(1.36)'));}
};

// DESIGN 2: map. The mascot rides a route with one stop per stage.
var ORDER=['received','script','production','editing','qc','review','delivered'];
var ROUTE=[[42,196],[42,124],[124,124],[124,54],[214,54],[214,164],[300,164],[300,78],[326,78]];
function along(f){
  var len=[],sum=0,i; for(i=1;i<ROUTE.length;i++){var l=Math.abs(ROUTE[i][0]-ROUTE[i-1][0])+Math.abs(ROUTE[i][1]-ROUTE[i-1][1]);len.push(l);sum+=l;}
  var d=f*sum; for(i=0;i<len.length;i++){if(d<=len[i]+.01){var p=ROUTE[i],q=ROUTE[i+1],k=d/len[i];return [p[0]+(q[0]-p[0])*k,p[1]+(q[1]-p[1])*k];}d-=len[i];}
  return ROUTE[ROUTE.length-1];
}
function tree(x,y){return g('sway',x+'px '+(y+12)+'px',line('M'+x+' '+y+'v13',4)+dot(x,y-4,9,'#7cc47f'));}
function block(x,y,w,h,c){return box(x,y,w,h,4,c)+'<rect x="'+(x+7)+'" y="'+(y+8)+'" width="7" height="7" fill="'+PAPER+'"/><rect x="'+(x+w-14)+'" y="'+(y+8)+'" width="7" height="7" fill="'+PAPER+'"/>';}
function mapScene(stage,from){
  var n=ORDER.indexOf(stage),a=from==null?Math.max(0,n-1):from,path='M'+ROUTE.map(function(p){return p.join(' ');}).join('L');
  var streets='M42 -10V250M124 -10V250M214 -10V250M300 -10V250M-10 54H410M-10 124H410M-10 196H410M214 164H410M300 78H410';
  var calm=window.matchMedia&&matchMedia('(prefers-reduced-motion:reduce)').matches;
  return line(streets,20,'var(--ground)')+line(streets,16,PAPER)
    +block(60,74,46,34,'#ffb38a')+block(144,76,50,32,'#a9d5ff')+block(60,12,44,28,'#d9c4ff')+block(236,76,44,34,'#ffd98a')+block(144,142,48,38,'#ffb3c1')+block(236,8,44,32,'#a9e5c4')+block(320,104,54,42,'#a9d5ff')+block(236,184,44,34,'#d9c4ff')
    +tree(24,86)+tree(88,166)+tree(66,166)+tree(168,28)+tree(328,214)+tree(350,214)+tree(20,24)
    +(calm?'':g('','','<g>'+box(-10,-6,20,12,4,'#7fd1ff')+'<animateMotion dur="7s" repeatCount="indefinite" path="M-20 200H420"/></g>'))
    +line(path,9,INK)+line(path,5,'#fff')
    +'<path d="'+path+'" pathLength="1" fill="none" stroke="var(--prop)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="1 1" stroke-dashoffset="'+(1-n/6)+'">'+(calm?'':'<animate attributeName="stroke-dashoffset" from="'+(1-a/6)+'" to="'+(1-n/6)+'" dur="2.6s"/>')+'</path>'
    +ORDER.map(function(s,i){var p=along(i/6);return i===6?'':dot(p[0],p[1],7,i<=n?'var(--prop)':PAPER);}).join('')
    +at(374,80,box(-15,-20,30,26,2,PAPER)+'<path d="M-22 -18L0 -38L22 -18Z" fill="var(--prop)" '+S+'/>'+box(-5,-8,10,14,1,'#c98f55'))
    +'<g>'+g('ping','0 0','<circle r="17" fill="none" stroke="var(--prop)" stroke-width="4"/>')+at(-27,-50,rider(),' scale(.5)')
      +'<animateMotion path="'+path+'" calcMode="linear" keyTimes="0;1" keyPoints="'+(calm?n:a)/6+';'+n/6+'" dur="'+(calm?'0.01':'2.6')+'s" fill="freeze"/></g>';
}

// DESIGN 3: video factory. Raw clips go in, the machine does the current step, the mascot pulls the lever.
var ICON={
  received:box(-13,-16,26,32,3,PAPER)+line('M-6 -6H6M-6 1H6M-6 8H2',3),
  script:'<path d="M-12 14L-8 2L8 -14L15 -7L-1 9Z" fill="#ffb300" '+S+'/>',
  production:box(-17,-10,24,20,4,PAPER)+'<path d="M7 -3L17 -9V9L7 3Z" fill="'+PAPER+'" '+S+'/>'+dot(-5,0,4,'#ff3b30',0),
  editing:line('M-6 4L12 -14M-6 -4L12 14',5)+dot(-11,8,6,PAPER)+dot(-11,-8,6,PAPER),
  qc:line('M5 5L15 15',7)+dot(-3,-3,12,PAPER),
  review:dot(0,0,16,PAPER)+play(0,0,13,INK),
  delivered:dot(0,0,16,'#1f8a4c')+tick(-1,1,7,5,'#fff')
};
function factoryScene(stage){
  var n=ORDER.indexOf(stage),teeth='';
  for(var i=0;i<8;i++)teeth+='<rect x="-4" y="-21" width="8" height="8" fill="'+INK+'" transform="rotate('+i*45+')"/>';
  function gear(x,y,k,cls){return at(x,y,g('spin '+cls,'0 0',teeth+dot(0,0,14,'#d8cfbd')+dot(0,0,4,INK,0)),' scale('+k+')');}
  return gear(300,58,1.1,'slow')+gear(336,82,.8,'slow back')
    +g('bob','',at(70,122,legs()+arm('M-37 8Q-56 22 -46 40',-44,42)+head([7,-2],true)+line('M36 4Q42 -8 40 -24',6)+dot(40,-28,8,PAPER)
      +'<path d="M-34 -32Q-30 -62 0 -62Q30 -62 34 -32Z" fill="#fff" '+S+'/>'+line('M-42 -32H42',6))
    +box(-10,176,420,16,8,'#3b3226')+g('belt','',line('M-40 184H440',3,'#8a7d66').replace('<path','<path stroke-dasharray="14 14"'))
    +[40,120,200,280,360].map(function(x){return g('spin',x+'px 200px',dot(x,200,9,'#d8cfbd')+line('M'+x+' 194v12',3));}).join('')
    +g('goin','',box(0,142,40,32,4,PAPER)+line('M8 152h24M8 160h24M8 168h14',3,'#b9ae99'))
    +g('goout','',parcel(0,140)+star(44,138,7))
    +g('hum','200px 176px',box(140,74,120,102,12,'var(--prop)')+'<path d="M140 176V142H158V176ZM242 176V142H260V176Z" fill="'+INK+'"/>'+box(166,88,68,56,8,'#fff3d0')
      +g('pulse','200px 116px',at(200,116,ICON[stage]))
      +ORDER.map(function(s,i){return '<circle '+(i===n?'class="rec" ':'')+'cx="'+(170+i*10)+'" cy="158" r="3.6" fill="'+(i<=n?'#ffe14d':INK)+'"/>';}).join('')
      +box(222,46,18,28,3,'#3b3226'))
    +g('puff','231px 38px',dot(231,36,8,PAPER,0)+dot(240,26,6,PAPER,0))
    +g('lever','136px 130px',line('M136 130L112 96',6)+dot(110,93,8,'#ff5a4d')));
}
var DESIGNS={story:function(s){return SCENES[s]();},map:mapScene,factory:factoryScene};
function scene(stage,design,from){return '<svg viewBox="0 0 400 240">'+(DESIGNS[design]||DESIGNS.story)(stage,from)+'</svg>';}

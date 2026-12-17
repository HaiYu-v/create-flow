// 《活着》原动画的逐帧绘图。运镜与文字由宿主时间轴单独调度。
import {keys} from './story';

// 79 bpm. First percussion downbeat in the excerpt: 8.15 s.
const beat=60/79, tau=Math.PI*2;
const {sin,cos,abs,pow,PI}=Math;
type Ink=string|CanvasGradient;
let c:CanvasRenderingContext2D, seed=1;
const r=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
const sat=(x:number)=>Math.max(0,Math.min(1,x));
function ease(x:number){x=sat(x);return x*x*(3-2*x)}
function box(x:number,y:number,w:number,h:number,f:Ink){c.fillStyle=f;c.fillRect(x,y,w,h)}
function path(d:string,f:Ink){c.fillStyle=f;c.fill(new Path2D(d))}
function line(d:string,f:Ink,w=1){c.strokeStyle=f;c.lineWidth=w;c.stroke(new Path2D(d))}
function oval(x:number,y:number,a:number,b:number,f:Ink,angle=0){
 c.fillStyle=f;c.beginPath();c.ellipse(x,y,a,b,angle,0,tau);c.fill()
}
function push(x=0,y=0,s=1,a=0){c.save();c.translate(x,y);c.scale(s,s);c.rotate(a)}
function pop(){c.restore()}
function fade(alpha:number){c.globalAlpha*=sat(alpha)}
function grad(y:number,end:number,...cols:string[]){
 const g=c.createLinearGradient(0,y,0,end);cols.forEach((col,i)=>g.addColorStop(i/(cols.length-1),col));return g
}
function halo(x:number,y:number,radius:number,color:string){
 const g=c.createRadialGradient(x,y,0,x,y,radius);g.addColorStop(0,color);g.addColorStop(1,color.slice(0,7)+'00');
 box(x-radius,y-radius,2*radius,2*radius,g)
}
const cache=new Map<string,HTMLCanvasElement>();
function layer(key:string,fn:()=>void,x=0,y=0,w=1920,h=1080){
 let can=cache.get(key);
 if(!can){
  can=document.createElement('canvas');can.width=w;can.height=h;
  const out=c, old=seed;c=can.getContext('2d')!;c.lineCap='round';c.lineJoin='round';seed=8326;
  try { fn() } finally { c=out;seed=old }
  if(cache.size>=9)cache.delete(cache.keys().next().value!);
  cache.set(key,can);
 }
 c.drawImage(can,x,y);
}
function paper(){
 // Print grain and long paper fibres. Tile is stationary to keep dark tones clean.
 layer('paper',()=>{
   const d=c.createImageData(1920,1080);
   for(let i=0;i<d.data.length;i+=4){
    const a=r()+r()+r()-1.5,v=a<0?16:255;
    d.data[i]=v;d.data[i+1]=v*.93;d.data[i+2]=v*.78;d.data[i+3]=abs(a)*23;
   }
   c.putImageData(d,0,0);
   for(let i=0;i<13000;i++){
    const x=r()*1920,y=r()*1080;
    oval(x,y,r()**4*12+.35,r()*.86,r()>.52?'#fff3bf27':'#3c14131f',r()*.5-.25)
   }
   for(let i=0;i<330;i++)oval(r()*1920,r()*1080,40*r(),r()*.9,'#ffedb219',-.12);
 });
}
function bird(x:number,y:number,s:number,t:number,color:string){
 push(x,y,s,-.1);
 const w=sin(t*7);
 path(`M-27 ${w*18-3}Q-12 ${w*11-10} 0 -1 Q8 ${w*14-12} 24 ${w*16-5} Q8 ${w*11-7} 1 4 L-3 3 Q-12 ${w*9-4} -27 ${w*18-3}`,color);
 pop();
}
function ridge(y:number,am:number,k:number,col:Ink,tree:string,top:number){
 const points:number[]=[];let d='M-200 800';
 for(let x=-200;x<2240;x+=4){
  const q=x+k*618;
  const z=y+am*(.58*sin(q*.004)+.23*cos(q*.009)+.074*sin(q*.033)+.04*cos(q*.051)+.019*cos(q*.172))+r()*4;
  d+='L'+x+' '+z;points.push(z);
 }
 path(d+'V850H-200Z',col);
 for(let j=0;j<points.length;j++){
  const x=j*4-200,yy=points[j],h=r()**3*top*(.51+.49*cos(x*.02+k));
  if(h>2){
   path(`M${x-4} ${yy+5}l4 -${h}l5 ${h}`,tree);
   oval(x,yy-h*.57,2+h*.12,h*.49,tree);
  }
  if(r()<.6)line(`M${x} ${yy+4+r()*5}l${-7-r()*36} ${r()*44}`,'#fadb971c',r()*2);
 }
}
function house(x:number,y:number,s:number,night:boolean){
 push(x,y,s);
 const roof=night?'#182531':'#502f2a';
 box(0,-52,124,52,night?'#5c6461':'#e3aa6b');box(87,-52,37,52,night?'#394753':'#985943');
 path('M-18 -46Q0 -47 17 -82H94Q119 -49 140 -46L134 -40H-15Z',roof);
 line('M-16 -49Q3 -46 15 -83H98L106 -72',night?'#bea17c':'#ffcd87',2);
 for(let i=0;i<10;i++)line(`M${i*8+19} -79l-14 30`,'#b88b642e',2)
 box(22,-30,17,30,roof);box(60,-28,14,13,night?'#ffc774':roof);box(66,-28,2,13,roof);
 pop();
}
function twig(x:number,y:number,len:number,a:number,depth:number,col:string){
 const dx=Math.cos(a)*len,dy=sin(a)*len;
 const b=len*(depth+1)*.023;
 path(`M${x-b} ${y}q${dx*.22} ${dy*.53} ${dx+b*.6} ${dy}h${b*.8}Q${x+dx*.35+b} ${y+dy*.57} ${x+b} ${y}`,col);
 if(depth>0){
  twig(x+dx,y+dy,len*(.72+.19*r()),a+.46*r()-.08,depth-1,col);
  twig(x+dx*.83,y+dy*.83,len*(.52+.29*r()),a-.28-.7*r(),depth-1,col)
 }else for(let j=0;j<23;j++)oval(x+dx+(r()-.5)*len*1.9,y+dy+(r()-.5)*len,1+r()*len*.31,1+r()*len*.14,col,r()-.8);
}
function hills(i:number,night:boolean,sx:number,sy:number,rad:number){
 const cool=i===3;
 box(0,0,2160,1080,night?grad(0,650,'#172838','#405966','#9d8374','#ffac68'):cool?grad(0,610,'#819597','#d8c6a4','#f8d396'):grad(0,620,'#c36142','#f3a751','#ffdb8c','#ffdb98'));
 halo(sx,sy,rad*2.5,night?'#ff713866':'#ffef9cbe');
 oval(sx,sy,rad,rad,night?'#ff9258':cool?'#ffebb8':'#fff1b8');
 for(let n=0;n<85;n++){
  const x=r()*2160,y=r()*450,len=25+r()**2*570;
  for(let j=0;j<14;j++)oval(x+r()*len*.35,y+r()*15,len*r()*.65,1+r()*3,night?'#ffe1a509':'#fff3ba0f',-.028);
 }
 ridge(388,112,4,grad(300,520,night?'#505565':cool?'#9d9381':'#d88954',night?'#b88466':cool?'#e9cda2':'#ffd690'),'#86604a21',8);
 ridge(460,85,2,grad(390,570,night?'#33404d':cool?'#697779':'#a75939',night?'#986353':cool?'#ccad89':'#efaa63'),'#5b39272c',22);
 ridge(546,51,7,grad(475,610,night?'#1d303d':cool?'#354d51':'#703e32',night?'#4e4c50':cool?'#827a68':'#bf7348'),night?'#253541':cool?'#435656':'#7d4634',46);
 for(let n=0;n<18;n++)house((n<10?40:1440)+r()*540,590+r()*14,.3+r()*.54,night);
 for(let j=0;j<9;j++)twig(65+j*52,610,24+r()*39,-1.7,4,night?'#202f36':'#4d352d');
 box(0,595,2160,485,night?grad(590,1100,'#ab7360','#364857','#131f2c'):cool?grad(590,1100,'#edc088','#656e65','#20373a'):grad(590,1100,'#eda461','#a65736','#452b28'));
 for(let n=0;n<2400;n++){
  const x=r()*2160,y=594+r()**1.5*475;
  oval(x,y,r()**3*122+1,.25+r()*1.35,abs(x-sx)<rad*r()*1.4?'#ffe093af':r()>.55?'#ffd28a4f':'#3823354a',.005);
 }
 for(let j=0;j<6;j++){
  const y=599+9*j*j,th=3+j*2,ink=night?'#172533':cool?'#2b4445':'#502e29';
  path(`M0 ${y}Q430 ${y+th*3} 1090 ${y-th} T2160 ${y+th}v${th}Q1450 ${y} 1090 ${y}T0 ${y+th}`,ink);
  for(let n=0;n<90;n++){
    const x=r()*2160;oval(x,y+sin(x/335)*th+2,3+27*r(),1+r()*th*.46,ink);
  }
 }
}
function reeds(x:number,y:number,s:number,t:number,color:string){
 push(x,y,s);
 for(let i=0;i<24;i++){
  const a=r()*290-145,b=r()*170+35,h=r()**2*180+75;
  const wind=12*sin(t*1.65+i*.11+x)+12;
  const dx=(r()-.4)*86+wind;
  path(`M${a} 15 q${dx*.48} -${h*.85} ${dx} -${h} q${-dx*.64} ${h*.4} ${-dx+7} ${h}`,color);
  if(i%3===0){
    line(`M${a} 0 q10 -${b} ${dx} -${b*1.45}`,color,2);
    for(let j=0;j<12;j++) oval(a+dx+j*dx*.014+(j%2)*4,-b*1.45-j*3,2.7,8,color,.32+dx*.006-(j%2)*.7)
  }
 }
 pop();
}
function breeze(t:number,night:boolean,count=80){
 seed=821;
 for(let j=0;j<count;j++){
  const x=(r()*2180+t*(22+r()*60))%2180-100,y=100+r()*910+sin(t*1.4+j)*23;
  push(x,y,.25+r(),t*1.6+j);
  fade(.25+.5*r());oval(0,0,r()*7+1,1.35,night?'#fed391':'#fff4c3');pop()
 }
}

const dark='#211c21', dk='#352324', bronze='#945035', light='#f8bf68', coal='#19191e';
function oxHead(t:number){
 // cheek, backward-curving horns, twitching ear, eye, halter and bell
 path('M10 -16Q49 -32 41 -82Q66 -19 24 -4',dark);
 line('M41 -80Q47 -36 20 -25',light,2);
 path('M-42 -36Q-8 -17 15 -27Q36 -27 43 -3L48 16Q48 29 67 49Q76 58 69 70L52 80Q40 83 34 70L12 52Q-12 48 -22 25L-44 20Z',dk);
 path('M-34 -9Q-5 -32 21 -25L35 -18L12 -14Q-6 1 4 24Q8 39 24 47L43 66L36 69L9 52Q-18 51 -35 13',dark);
 path('M12 -25Q37 -28 43 3L47 20L70 52L58 49L35 19L34 1Z','#633729');
 line('M21 -26Q39 -22 43 -1L48 20L68 48',light,2.5);
 path('M8 -17C-20 -6 -53 -24 -58 -73Q-45 -43 -22 -42Q-5 -41 14 -28Z',coal);
 path('M-58 -73Q-47 -37 -23 -37L11 -26L5 -32L-22 -42Q-49 -47 -58 -73',light);
 line('M-48 -43Q-31 -23 -8 -25','#794637',2);
 for(let j=0;j<8;j++)line(`M${-17+j*3.6} ${-34+j*.9}l-2 8`,'#936042',.85);
 push(-6,-11,1,.13*sin(t*2)+.27*pow(Math.max(0,sin(4*t)),8));
 path('M5 3Q-14 -14 -42 3Q-24 24 -7 14Z',coal);
 path('M-38 4Q-16 -6 -1 5Q-13 4 -23 10Z',bronze);
 line('M-42 3Q-26 -7 -9 -3',light,1.5);pop();
 line('M14 1Q24 -7 35 2M14 7Q23 2 32 5M13 19Q21 26 30 22','#975337',1.6);
 push(25,12);c.scale(1,1-.95*pow(Math.max(0,cos(t*3.4)),64));
 path('M-10 -2Q0 -7 8 0Q-3 10 -10 -2',coal);oval(2,-1,2,1.55,'#ffde95');pop();
 for(let j=0;j<6;j++)line(`M${31+j*2} ${24+j*3}l5 3`,'#a25e3f',1.1);
 path('M39 66Q44 49 64 48Q80 51 72 68L53 80Q43 80 39 66',coal);
 path('M47 59Q63 41 71 55L65 61L60 54Z','#7c4834');
 line('M50 72Q65 69 71 63','#bf7b49',1.3);
 line('M-17 -21Q-28 3 -17 36Q-2 50 25 54L56 39','#bc4a2c',4);
 line('M-17 -21Q-27 3 -17 36Q-2 50 25 54L56 39','#ffd279',.85);
 line('M31 57L56 37M33 61L59 40','#cd7b40',2);
 oval(-17,33,5,5,'#b77641');oval(-17,33,3,3,coal);
 push(-16,37,1,.16*sin(t*4));line('M0 0V17',dark,3);
 oval(0,33,4,5,coal);path('M-6 19Q0 10 6 19L10 34H-10Z','#c58640');
 path('M-5 19L1 16L-1 34H-9Z','#5a3427');line('M6 21L8 30M-10 33H9','#ffdc88',1.8);pop()
}
function cattleLeg(x:number,k:number,front:boolean,far:boolean){
 const phase=k%1;
 const dx=phase<.63?44-88*phase/.63:-44+88*ease((phase-.63)/.37);
 const dy=phase<.63?0:-22*sin((phase-.63)/.37*PI);
 const kneeX=(front?1:-1)*(10-dy*.72)+dx*.5;
 const col=far?coal:dk;
 push(x,-121);
 path(`M-20 -24Q-28 7 ${kneeX-11} 53L${dx-8} ${110+dy}l3 8h21l-9 -13L${kneeX+10} 58Q25 10 22 -13Z`,col);
 line(`M${kneeX+8} 52L${dx+5} ${101+dy}`,far?'#42292a':'#985439',2);
 path(`M${dx-8} ${106+dy}l13 -3l14 16l-29 1Z`,coal);pop()
}
function cattle(t:number){
 const k=t/(beat*2),j=sin(tau*2*k)*3;
 cattleLeg(46,k+.5,false,true);cattleLeg(227,k+.76,true,true);
 push(0,j);
 const tail=sin(3*t)*21;
 line(`M50 -211C-20 -208 30 -118 ${tail-6} -71`,coal,5);
 path(`M${tail-6} -80q-18 18 -11 42q4 -12 11 -18q7 -4 0 -24`,coal);
 path('M13 -172Q22 -220 57 -213C119 -197 164 -203 198 -220Q244 -227 274 -189L310 -162L290 -111Q252 -128 246 -107L221 -93Q191 -82 157 -85L86 -91Q48 -82 24 -111Q3 -129 13 -172',dark);
 path('M17 -170Q24 -219 62 -211Q146 -186 202 -218Q242 -226 277 -184L298 -168L269 -146Q210 -175 206 -119Q188 -168 117 -154L75 -173Q38 -172 17 -138',dk);
 path('M12 -166Q22 -224 62 -213C124 -196 161 -202 195 -219Q240 -234 273 -193Q232 -223 199 -210Q129 -189 58 -206Q31 -209 12 -166',bronze);
 line('M17 -187Q33 -221 65 -212Q148 -189 198 -221Q234 -230 260 -206',light,2);
 for(let j=0;j<11;j++)line(`M${73+11*j} -186q14 21 9 ${25+12*sin(j*.38)}`,'#ac65402f',2.5);
 for(let j=0;j<7;j++)line(`M${221+j*7} ${-194+j*2}q-21 25 -18 57`,'#a9613936',2);
 pop();
 cattleLeg(49,k,false,false);cattleLeg(222,k+.26,true,false);
 path('M21 -116Q54 -186 72 -123L62 -90L29 -92M201 -104Q208 -163 245 -129L236 -88L209 -88',dk);
 line('M220 -220Q251 -169 234 -105L246 -107Q268 -176 234 -223',coal,6);
 line('M224 -223Q256 -156 237 -107','#a76837',3);
 line('M202 -233L249 -214',coal,14);line('M201 -238L249 -219','#d88447',3);
 push(299,-145+j*1.6,1,.075*sin(k*tau)+.06);oxHead(t);pop()
}
function face(t:number,call:boolean){
 // chin at (18, 37), crown at (-2,-38)
 const talk=call?pow(Math.max(0,sin(tau*t/beat+.5)),2):0;
 path('M-32 -15Q-30 -42 2 -40Q26 -37 27 -17L26 -5L36 9L28 13L30 18L27 20L29 28Q28 39 17 38L3 35L-8 56L-45 32L-29 9Z','#713c2b');
 path('M-30 -24L16 -29L13 -8L4 -2L-3 19L7 30L21 38L2 35L-11 57L-40 32L-27 2Z',dk);
 path('M26 -18L26 -4L36 9L28 13L31 17L22 16L19 8L25 8L21 3L21 -9Z','#e69a56');
 line('M25 -20L27 -5L36 9L28 12M28 23L29 31L23 37','#ffcf77',1.5);
 path('M-32 14Q-42 0 -35 -23L2 -37L-9 -1L-14 4L-15 22L-22 15L-29 24Z','#afa283');
 for(let i=0;i<12;i++)line(`M${-31+i*2.5} -23q-12 16 -5 ${31+i%4*3}`,i%2?'#4b3930':'#d8b777',1.1);
 oval(-10,4,7,12,'#88472c',-.34);line('M-15 -1Q-9 -11 -5 3L-10 9','#ec9b55',1.5);
 path('M4 -2Q14 -12 25 -8L22 -5L5 0',coal);line('M6 -4Q16 -12 24 -8','#ffce78',1.5);
 path('M10 2Q17 4 23 0L20 5L15 6Z',coal);
 line('M5 0L10 3L4 3M10 6L17 8L21 6M8 9L15 11M13 15L8 23M17 12L12 21M-1 22L4 31M-24 26L-12 34','#bf7040',.95);
 path(`M16 19Q27 16 30 19L28 ${21+talk*5}L21 22Z`,coal);
 path('M25 13Q15 12 10 24L20 19L31 18Z','#b89463');
 path(`M19 ${23+talk*3}L31 ${22+talk*4}L28 34L20 40L19 36L16 41L12 32Z`,'#c59c65');
 line('M15 27l4 9M22 27l1 8M28 26l-2 7','#73503c');
 // woven bamboo hat
 push(-5,-26,1,-.12);
 oval(-2,1,82,10,coal);
 path('M-87 1Q-45 -17 0 -49Q42 -19 85 1Q6 -8 -87 1','#8e4825');
 path('M-85 0L0 -49Q34 -25 86 1L-12 -7Z','#c47a34');
 path('M-85 0L0 -49L-24 -7Z','#764024');
 for(let j=-17;j<=17;j++)line(`M0 -48L${j*4.8} ${-6+abs(j)*.36}`,j%3?'#552a1e99':'#ffd476',.85);
 for(let j=0;j<8;j++)line(`M${-10-j*10} ${-43+j*6}q${10+j*10} ${-j*1.8} ${20+j*20} 0`,'#482620a6',1);
 line('M-84 1Q-8 -9 85 1L0 -49','#ffcf71',2);
 for(let j=0;j<16;j++)line(`M${j*11-86} ${-3+r()*3}l${r()*7-3} ${r()*6}`,'#673820');
 oval(0,-48,5,3,dk);pop();
 line('M-37 -18Q-21 53 7 44Q17 44 19 37','#ad6c39',1.6)
}
function peasant(t:number,call=false){
 const k=t/(beat*2),j=sin(k*tau*2)*3;
 for(const p of [.5,0]){
  const u=(k+p)%1,dx=u<.6?42-84*u/.6:-42+84*ease((u-.6)/.4),dy=u<.6?0:-23*sin((u-.6)/.4*PI);
  const q=dx*.45+19-dy;
  push(-274,0);
  path(`M-31 -159L25 -153L${q+16} -77L${dx+14} ${dy-38}L${dx-12} ${dy-33}L${q-19} -70Z`,p?coal:'#29262a');
  path(`M${dx-11} ${dy-38}l20 -3l-1 26l21 10l-4 5h-36l-4 -7Z`,p?dark:'#76432d');
  path(`M${dx-14} ${dy-14}l19 5l9 -4l14 6l2 8h-44Z`,coal);
  line(`M${q+16} -77L${dx+13} ${dy-38}l-24 5`,'#a35b36',2);pop()
 }
 push(0,j);
 path('M-281 -205L-219 -143L-167 -152L-171 -171L-203 -177L-225 -228Z',coal);
 path('M-315 -126Q-303 -255 -248 -258L-211 -228L-238 -175L-221 -136L-261 -141L-294 -128Z','#27272a');
 path('M-316 -125Q-300 -227 -273 -240L-286 -186L-276 -179L-297 -141L-260 -153L-236 -142Z','#151920');
 path('M-264 -245L-246 -261L-208 -226L-240 -186L-233 -219Z','#985338');
 path('M-283 -235Q-256 -261 -234 -231L-214 -184L-176 -170L-184 -138L-242 -157Z','#3e3833');
 path('M-276 -222L-244 -204L-261 -213L-239 -163L-187 -147L-184 -137L-243 -155Z',coal);
 line('M-275 -239Q-254 -253 -236 -227L-213 -185L-177 -171M-230 -186L-216 -181M-231 -175L-212 -180M-246 -217L-242 -206','#c67b45',2);
 path('M-184 -167L-154 -159L-145 -149L-157 -136L-161 -143L-177 -145L-185 -151Z','#a05a31');
 line('M-180 -167L-154 -160L-149 -154M-165 -148L-158 -141',light,2);
 line('M-184 -174L-191 -141','#a7895c',5);
 push(-210,-267,1,.18+.04*sin(t*3)-(call?.29:0));face(t,call);pop();
 pop()
}
function team(x:number,y:number,s:number,t:number){
 push(x,y,s);
 oval(2,1,348,7,'#1918209c');
 line('M-104 -34L213 -222',coal,6);
 line('M-104 -37L213 -225','#b86739',1.8);
 path('M-177 -163Q-125 -98 -90 -29L-75 -15L-36 -4L-116 2L-127 -8L-105 -31Q-145 -111 -188 -160Z',dark);
 line('M-180 -164L-91 -31L-71 -16L-35 -4','#cd8244',3);
 line('M-131 -96L-86 -14',dark,6);
 cattle(t);
 line(`M-164 -153Q42 ${-18+sin(t*4)*14} 281 ${-113+sin(t*4)*4}`,coal,3.5);
 line(`M-164 -154Q42 ${-19+sin(t*4)*14} 281 ${-114+sin(t*4)*4}`,'#e4823b',1.2);
 peasant(t);
 pop();
}

function bank(night:boolean){
 const ink=night?'#0c1922':'#211d20';
 path('M0 759Q480 771 941 754Q1511 747 2240 765V854H0Z',ink);
 for(let j=0;j<4300;j++){
  const x=r()*2240,y=762-9*cos((x-1300)*.004)+r()**2*85;
  oval(x,y,r()*19,r()*5+1,r()>.78?'#cc87553d':ink);
  if(j%4===0)line(`M${x} ${y}l${r()*16-6} ${-r()*23}`,ink,1.25)
 }
 box(0,850,2240,300,night?grad(850,1070,'#5c5960','#12212b'):grad(850,1050,'#ae603b','#241f24'));
 for(let n=0;n<1300;n++)oval(r()*2240,850+280*r(),r()**2*80,.5+1.5*r(),r()>.55?'#fac27b54':'#17141a68')
}
function field(i:number,p:number,t:number){
 const night=i===6,wide=i===3;
 const [sx,sy,rad]=[[1390,299,187],[1420,288,235],[118,277,225],[806,360,87],[0,0,0],[0,0,0],[643,431,152]][i];
 push();
 layer('h'+i,()=>hills(i,night,sx,sy,rad),-42-55*p,0,2160);
 seed=391;
 for(let u=0;u<58;u++){
   const x=sx-64-55*p+(r()-.5)*rad*2.2;
   oval(x+11*sin(u+t*2),610+r()*370,2+r()**2*62,1.25,'#ffe49d8a')
 }
 if(i!==2){
  seed=850;
  for(let j=0;j<(wide?9:5);j++){
   const x=(wide?720:i===1?350:night?330:465)+j*78+t*58;
   bird(x,164+abs(j-3)*27+sin(j*4)*50+15*cos(t+j),(.46+r()*.35)*(wide?.72:1),t+j*.65,'#342329')
  }
 }
 if(i===1){
  // Close on the head as it nods against the yoke.
  const j=sin(t*PI/beat)*15;
  push(1015+60*p,435+j,4.58+.29*p,-.02+.064*sin(PI*t/beat));
  path('M-345 -187L-139 -98Q-88 -103 -53 -63L-12 -23L-11 37L-47 27Q-172 93 -353 18Z',dark);
  path('M-269 -102L-147 -100Q-80 -101 -40 -43L-25 -22L-89 -39L-166 -19Z',dk);
  line('M-220 -119L-146 -99Q-91 -104 -52 -61L-14 -26',light,2);
  for(let n=0;n<9;n++)line(`M${-115+n*9} ${-85+n*5}q-42 27 -36 78`,'#72402e',1.3);
  line('M-122 -110Q-59 -86 -86 47',coal,21);line('M-114 -113Q-50 -70 -81 44','#b5703b',2.6);
  line('M-135 -120L-82 -90',coal,16);line('M-134 -126L-82 -96','#b86c36',2);
  oxHead(t);line(`M-17 33Q-135 ${73+sin(t*3)*5} -280 27`,'#b76533',3);
  line(`M-17 32Q-135 ${72+sin(t*3)*5} -280 26`,light,.55);
  pop();
 }else if(i===2){
   push(432-36*p,407,4.72+p*.26,-.095);
   path('M-170 162L-115 87L-38 27L9 45L-5 83L-30 170Z','#24252a');
   path('M-122 154L-101 81L-40 36L-15 74L-44 102L-84 120Z','#3b3635');
   path('M-52 29L-18 38L14 52L-4 75Z','#ac5330');line('M-63 53L-45 26L12 51','#ffb05a',2);
   face(t,true);pop();
 }else{
   if(wide||night){
    layer('tree'+i,()=>{seed=731;twig(night?1640:253,760,night?261:197,-1.64,6,night?'#101c26':'#182729')},-37-88*p,0,2150,850)
   }
   const s=wide?.40:night?.79:1.46;
   const x=(wide?1040:night?900:676)+p*(wide?103:night?199:408);
   const y=758;
   layer('b'+night,()=>bank(night),-p*(wide?66:night?120:279),0,2240,1140);
   push(0,y+90);c.scale(1,-.6);fade(.42);team(x,0,s,t);pop();
   seed=226;
   for(let n=0;n<240;n++)oval(x+(r()-.5)*s*770,850+r()*197,1+r()*65,1+r()*2,night?'#67524c61':'#f9aa5d52');
   seed=877;team(x,y,s,t);
   for(let j=0;j<28;j++){
    const k=(t*1.7+j/28)%1;
    oval(x-s*(111+k*83),y-23*sin(PI*k)*sin(j*2)**2,2+3*k,1+2*k,'#201818')
   }
 }
 pop();
 seed=301;
 for(let j=0;j<12;j++){
  const x=(j<6?-102:1770)+j%6*61-p*(i===1?210:98);
  reeds(x,1120,(.53+r()*1.88)*(wide?.7:1),t,night?'#0d1921':'#1b1b1ef7')
 }
 breeze(t,night,night?120:62);
}
function nameCall(sec:number,names:string[],color:string){
 names.forEach((str,j)=>{
  const u=sec-j*beat+.095;
  if(u<=0)return;
  push(862+j*206+u*9,184+(j%2)*58-14*ease(u/.4)-u*6);
  fade(ease(u/.21)*(1-ease((sec-4.13)/.42)));
  c.textAlign='center';c.textBaseline='middle';c.font='bold 112px KaiTi, serif';
  c.fillStyle=color;
  for(let n=0;n<str.length;n++){
    push(0,n*123);fade(ease((u-.076*n)/.18));c.fillText(str[n],0,0);pop();
  }
  oval(0,227,4,4,'#ae3926');
  pop();
 });
}

function room(){
 box(0,0,1920,1080,grad(0,680,'#131e28','#344247','#161d25'));
 // faded lattice, blue hills glimpsed through a paper window
 push(393,-110);
 box(-59,-10,1250,550,'#0e1821');box(-28,0,1190,510,grad(0,530,'#406073','#92a49c','#eeb779'));
 c.save();c.beginPath();c.rect(-29,0,1190,508);c.clip();
 ridge(371,93,3,'#68797c','#647178',14);ridge(422,75,1,'#46575b','#46565a',34);
 twig(1000,576,188,-1.98,5,'#36464a');
 pop();
 for(let j=0;j<5;j++){
  const x=j*236-24;
  box(x,0,21,502,'#19232b');box(x+20,0,3,502,'#c09865');
  for(let n=1;n<=3;n++)box(x+n*55+5,0,8,502,'#22303a');
  for(let n=0;n<2;n++){
   const yy=n*289+137;
   box(x,yy,230,10,'#192530');box(x,yy+49,230,9,'#192530')
  }
 }
 box(-70,509,1280,22,'#0d1720');box(-70,509,1280,4,'#cc965a');pop();
 for(const x of [254,1620]){
  box(x,0,46,600,'#15191f');box(x+35,0,7,610,'#5f4232')
 }
 for(const x of [515,1000,1490]){
  push(x,511);
  path('M-166 118L-176 -84Q-191 -92 -184 -102Q12 -87 182 -102L188 -90L169 -76L159 129L139 130L146 -65L-151 -65L-142 119Z','#1a1c22');
  box(-53,-73,106,201,'#151d26');
  line('M-184 -102Q12 -87 182 -102','#de9d57',3);pop()
 }
 path('M210 551L1664 551L2290 1080H-450Z',grad(551,1080,'#67422e','#56352b','#281e22'));
 for(let n=0;n<700;n++){
   const y=556+r()*520,x=r()*1920;
   oval(x,y,r()**3*250,.4+r()*1.05,r()>.4?'#efbe7429':'#171d26a3');
 }
 for(let j=0;j<6;j++)box(0,559+j*j*19,1920,5,'#211b1db0');
}
function bowl(x:number,y:number,s:number,num:number){
 push(x,y,s);
 oval(15,39,132,17,'#211c20b0');
 box(-47,26,94,16,'#665c4b');oval(0,41,47,6,'#30282a');
 path('M-106 -43Q-90 24 -42 33Q0 42 42 33Q87 22 106 -43Z',grad(-42,33,'#e4cb94','#a5997c','#565753'));
 path('M-105 -42Q-75 35 -27 35Q-50 12 -49 -20Z','#354450ab');
 line('M-98 -22Q0 19 98 -22','#344755',6);
 line('M-95 -14Q0 26 95 -14','#394952',1.7);
 oval(0,-42,106,24,'#ffdea1');oval(0,-42,101,20,'#3a3935');
 oval(4,-38,85,15,'#8b7254');
 if(num===5){
  oval(0,-46,96,18,'#ddd2ae');oval(2,-54,74,19,'#f9e1ad');
  for(let j=0;j<95;j++)oval((r()-.5)*151,-65+r()*29,3,1.7,r()>.6?'#fff2ca':'#dbc294',r()*3)
 }
 line('M-98 -33Q0 -1 97 -32','#f6d299',2);
 for(const yy of [0,9])line(`M-111 ${49+yy}l227 3`,'#23191c',6);
 line('M-112 47l223 3','#bd7743',1.7);
 pop()
}
const places=[[562,605,.78],[974,603,.78],[1390,605,.78],[290,745,1.04],[1610,745,1.04],[960,790,1.48]];
function supper(p:number,sec:number){
 push();
 layer('room',room);
 halo(915,633,571,'#ffb25540');
 for(let j=0;j<6;j++){
  const [x,y,s]=places[j];
  push();
  if(j!==5)fade(1-ease((sec-.10-j*beat)/.53));
  bowl(x,y,s,j);pop();
 }
 for(let n=0;n<6;n++){
  const x=925+n*15;
  for(let j=0;j<16;j++){
   const k=((j/16+sec*.44+n*.13)%1);
   const dx=(a:number)=>x+sin(a*8+sec*2+n*.62)*(9+28*a);
   line(`M${dx(k)} ${703-240*k}L${dx(k+.064)} ${703-240*(k+.064)}`,`rgba(255,231,191,${(1-k)*.12})`,3+9*k)
  }
 }
 pop();
 box(0,0,1920,1080,`rgba(14,32,47,${.26*p})`);breeze(sec,true,32);
}
function lantern(x:number,y:number,s:number,t:number){
 push(x,y,s,.06*sin(t*2+x));line('M0 -265V10',coal,6);
 box(-43,-9,86,18,'#362223');box(-39,131,78,19,'#542326');
 oval(0,70,79,68,'#ae261f');oval(0,70,57,68,'#e4421f');oval(0,70,36,67,'#ff7c2b');
 for(let j=0;j<9;j++)line(`M${-35+j*9} 6q${(j-4)*19} 64 0 128`,'#70212491',3);
 box(-28,148,56,6,'#eea943');line('M0 151v27','#eb9f3a',5);
 path('M-5 176L-11 246L1 232L9 245L6 175Z','#e44622');halo(0,72,170,'#fc58287e');
 pop()
}
function mansion(){
 box(0,0,1920,1080,grad(0,795,'#c65c3c','#ffc865','#ffedb0'));
 oval(971,330,233,233,'#ffefac');
 twig(379,629,294,-1.73,6,'#773727');twig(1566,556,239,-1.4,6,'#93452a');
 box(0,517,1920,334,'#8d3829');
 box(0,805,1920,295,grad(810,1080,'#e99448','#692e25'));
 for(let j=0;j<9;j++){
  const y=814+j*j*5;
  box(0,y,1920,4,'#67362b');box(0,y+4,1920,3,'#ffc579');
 }
 for(let j=0;j<3;j++){
  const x=[66,1342,610][j],s=j===2?1:.73;
  push(x,j===2?332:445,s);
  box(0,0,700,475,'#7c2b22');
  for(let m=0;m<6;m++){
   box(45+104*m,32,87,327,'#401f20');box(49+104*m,52,79,182,'#f39e41');
   for(let n=0;n<7;n++)box(51+104*m+n*12,53,5,184,'#65221e');
   for(let n=0;n<10;n++)box(49+104*m,53+n*20,80,5,'#65221e');
   box(54+104*m,254,66,91,'#9e3824')
  }
  box(0,361,700,120,'#56262a');
  for(let n=0;n<5;n++){
   box(99-n*31,375+n*21,502+n*62,8,'#db9553');
  }
  path('M-124 -29Q42 -12 115 -184H585Q691 -17 824 -29Q785 21 732 24H-33Q-78 10 -124 -29',coal);
  for(let j=0;j<46;j++)line(`M${120+j*10} -176Q${24+j*14} -40 ${-87+j*19} -12`,'#78402b',4);
  line('M-116 -24Q48 -8 112 -184H587Q692 -21 818 -29M-61 11H762','#e79d4a',5);
  box(65,-201,568,15,coal);box(65,-202,568,4,'#f6af55');
  for(const x of [10,234,456,674]){
    box(x,10,21,366,'#401f1d');box(x,12,8,357,'#d24923')
  }
  pop();
 }
}
function courtyard(_p:number,sec:number){
 push();
 layer('estate',mansion);
 for(const x of [696,1224,264,1656])lantern(x,x===696||x===1224?357:458,.50,sec);
 // vanishing red lacquer gates
 const f=ease((sec-1.44)/1.62);
 for(const side of [-1,1]){
  push(960+side*(630*(1-f)),0);c.scale(side,1);
  layer('gate',()=>{
   box(0,0,1060,1080,grad(0,1080,'#391e21','#922c22','#481c1a'));
   for(let j=0;j<9;j++){
    box(j*127,0,7,1080,'#472021');box(j*127+7,0,2,1080,'#b94a2e');
    for(let n=0;n<90;n++)oval(127*j+r()*124,r()*1080,1.55,12+r()*156,'#260e1114')
   }
   box(0,0,52,1080,'#431c1c');box(10,0,6,1080,'#c87539');
   for(const y of [123,766]){
    box(0,y-34,1080,68,'#471f1c');
    for(let x=69;x<1080;x+=151){oval(x,y,14,14,'#a15c2e');oval(x-4,y-3,8,7,'#eda145')}
   }
   const x=151,y=431;push(x,y);
   for(let j=0;j<12;j++){push(0,0,1,j*PI/6);oval(0,41,16,39,'#cb7938');oval(0,42,13,35,'#77361e');pop()}
   oval(0,0,51,51,'#d58b42');oval(0,3,48,46,'#77361e');
   line('M0 0a53 53 0 1 0 .1 0','#32191a',20);line('M0 0a53 53 0 1 0 .1 0','#bf7436',13);
   line('M-53 52Q-52 2 0 0','#ffcb6b',4);oval(0,0,19,18,'#eca146');pop();
  },0,0,1060,1080);
  pop();
 }
 if(f<.999)halo(960,498,615,'#ffbd5832');
 pop();
 breeze(sec,false,71);
 box(0,0,1920,1080,`rgba(16,16,24,${.63*ease((sec-3.02)/.75)})`);
}
function words(i:number,str:string,time:number,dur:number,color:string){
 const size=i===6?60:62;
 const y=933;
 box(0,690,1920,390,grad(690,1080,'#0a101600','#0a0e1691','#090d13e8'));
 push(960,y+8*(1-ease(time/.46)));
 fade(ease((time-.07)/.33)*ease((dur-time)/.24));
 c.font='650 '+size+'px "Noto Serif SC", SimSun, serif';c.textAlign='center';c.textBaseline='middle';
 c.letterSpacing='4px';c.shadowColor='#0e1016';c.shadowBlur=8;c.shadowOffsetY=3;
 c.fillStyle=color;c.fillText(str,0,0,1780);
 pop()
}
export function paintScene(ctx: CanvasRenderingContext2D, i: number, p: number, local: number) {
 if(!keys[i])return
 c=ctx;seed=3729;c.lineJoin='round';c.lineCap='round';
 if(i>=19) narrative(keys[i],p,local);else if(i>=7)actOne(keys[i],p,local);else if(i===4)supper(p,local);else if(i===5)courtyard(p,local);else field(i,p,local);
}

export function finishScene(ctx: CanvasRenderingContext2D) {
 c=ctx
 const vign=c.createRadialGradient(960,480,422,960,480,1150);
 vign.addColorStop(0,'#150f1300');vign.addColorStop(1,'#120f1a74');box(0,0,1920,1080,vign);
 paper()
}

export function paintWords(ctx: CanvasRenderingContext2D, style: string, str: string, color: string, p: number, dur: number) {
 c=ctx
 const t=p*dur
 if(style==='names') {
   nameCall(t,str.split(/[、，,\s]+/).filter(Boolean),color)
 }else if(style==='title'){
   const match=str.match(/^(.*?)《(.+)》$/)
   push(958,365,1+ease(p)*.06);fade(ease(p*3.8));
   const title=match?.[2]??str
   label(title,0,16,Math.min(308,1080/Math.max(1,title.length)),color)
   if(match)vertical(match[1],-1,210,61,'#ffdc9e')
   pop()
 }else if(['quote','purpose','question'].includes(style)){
   const question=style==='question', dusk=style!=='quote'
   if(dusk)box(0,0,1920,660,grad(0,650,'#0f172544','#0c172682','#0c182300'));
   push(960,(question?411:392)+14*(1-ease(p*3)));fade(ease(p*3.3)*ease((1-p)*5))
   c.letterSpacing='6px';c.shadowColor=dusk?'#111825':'#fee89d';c.shadowBlur=11
   label(str,0,0,Math.min(question?64:68,1660/Math.max(1,str.length)),color,'"Noto Serif SC"')
   pop()
 }else words(style==='dusk'?6:0,str,t,dur,color)
}

// Profiles from the same carved blocks, with articulated legs, sleeves and heads.
function label(str:string,x:number,y:number,sz:number,ink:string,style='KaiTi'){
 c.save();c.textAlign='center';c.textBaseline='middle';c.fillStyle=ink;c.font='bold '+sz+'px '+style+',SimSun,serif';c.fillText(str,x,y);pop();
}
function vertical(str:string,x:number,y:number,sz:number,ink:string){[...str].forEach((s,i)=>label(s,x,y+i*sz*1.12,sz,ink))}
function actor(role:string,x:number,y:number,s:number,t:number,dir=1,walk=0,reach=0,bow=0){
 const female=['wife','pregnant','bride','girl','mother'].includes(role);
 const child=['boy','girl','kid'].includes(role),old=['father','mother','elder'].includes(role);
 const rich=['young','father','lord'].includes(role),army=role==='army',red=role==='bride'||role==='groom';
 const cloth=red?'#ae3621':rich?'#573841':army?'#575044':female?'#864034':child?'#bb7338':'#38434a';
 const bright=red?'#ec6536':rich?'#975544':army?'#8e875c':female?'#cd7751':child?'#edb763':'#647376';
 const skin=female?'#dc9260':'#b46b41',shade='#71392a',hair=old?'#969182':'#1a1920';
 const phase=t*tau/(walk>1?.65:1.38),bob=walk?4*abs(sin(phase)):1.25*sin(t*2.5);
 push(x,y,s);c.scale(dir,1);
 if(t!==0)oval(0,0,66,6,'#1916219c');
 for(let j=0;j<2;j++){
  const step=walk?cos(phase+j*PI)*36:13*(j?1:-1);
  const foot=walk?-Math.max(0,sin(phase+j*PI))*(walk>1?38:20):0;
  const knee=step*.51+6-foot*.61;
  path(`M-25 -141L28 -144L${knee+15} -79L${step+11} ${foot-29}l-24 1L${knee-19} -73Z`,j?'#302d30':'#161b24');
  line(`M${knee+14} -78L${step+9} ${foot-28}l-23 -1`,'#a27552',1.8);
  push(step,foot);path('M-12 -32L10 -33L11 -14Q40 -5 26 0H-11Z',child?'#a86138':'#201d21');
  line('M-12 -2H27',child?'#c08053':'#c7a97c',2);pop()
 }
 push(0,-135-bob,1,bow*.48+(walk?.085:0));c.translate(0,135);
 path('M-31 -227L23 -236L45 -170L35 -135L-44 -120Z',dark);
 if(role==='pregnant')oval(23,-169,39,43,bright,-.3);
 const hem=rich||red||female?71:119;
 path(`M-51 -${hem}L-35 -163Q-42 -227 -16 -236L15 -242Q44 -217 34 -163L50 -${hem+3}L-9 -${hem-4}Z`,cloth);
 path(`M-40 -${hem}L-32 -184L-5 -211L-11 -151L17 -${hem+5}L-4 -${hem-4}Z`,'#171b2480');
 line(`M-47 -${hem+5}L4 -${hem+2}L48 -${hem+9}M-19 -235L24 -211L30 -165`,bright,3);
 if(rich||red){
  for(let j=0;j<4;j++)for(let k=0;k<4;k++){const a=-26+j*17,b=-154+k*20;line(`M${a} ${b}l4 -4l4 4l-4 4z`,'#ebbc6c6b',1)}
 }
 if(role!=='pregnant'){box(-37,-162,76,10,red?'#f2ab4e':coal);line('M-32 -161L37 -159',bright,1.4)}
 path('M-11 -266L17 -262L18 -233L7 -221L-14 -236Z',shade);
 path('M-22 -247L8 -232L20 -240L25 -229L10 -220L-23 -235Z',bright);
 push(2,-265,child?1.25:1,bow*.5+.038*sin(t*2));
 path('M-23 -14Q-22 -37 4 -33Q25 -29 24 -8L32 4L26 7L25 19Q19 30 3 21L-19 10Z',skin);
 path('M-24 -14L9 -20L3 -5L0 8L13 24L-12 17L-25 7Z',shade);
 line('M24 -11L31 3L25 7M26 17L22 23L16 23',light,1.4);
 line('M8 -6L20 -7M11 -1L18 0L21 -2',coal,1.8);line('M18 11L25 10','#6e251e',1.6);
 path('M-27 16Q-48 -33 -8 -39Q22 -45 27 -19L5 -20L-6 1L-12 -4L-15 17Z',hair);
 for(let j=0;j<5;j++)line(`M${-10+j*6} -34q-21 7 -19 28`,'#e6b87944',1.25);
 oval(-8,2,5,8,skin);
 if(old&&!female){path('M13 7L28 8L29 14L12 12L19 18L27 16L21 38L14 31L10 17Z',hair);line('M4 0L10 3L4 6M8 -13L23 -15',shade)}
 if(female){
  oval(-32,-17,18,20,hair);
  line('M-44 -28L-19 -3',red?'#e83922':'#c69d62',3);
  if(role==='girl'||role==='bride')for(let k=0;k<6;k++)oval(-33-k*1.1,-2+10*k,7-k*.51,9,hair,-.18);
  if(red){for(let k=0;k<5;k++)oval(-26+9*cos(k*1.257),-25+9*sin(k*1.257),7,8,'#ff562d');oval(-26,-25,4,5,light);line('M-7 8V21',light,1.8);oval(-7,23,3,5,light)}
 }else if(rich||army){
  path('M-33 -12Q-35 -51 9 -44L27 -40L31 -16Z',army?'#686847':'#171822');
  line('M-32 -16L30 -19',army?'#b89957':'#a66a43',3);oval(13,-24,4,4,light);
  if(army)path('M9 -18L46 -13L10 -10Z',coal)
 }else if(!child){
  path('M-41 -15L-35 -33L-11 -40L26 -31L27 -19L-24 -20Z','#c5a878');
  line('M-36 -24L12 -28','#825739',2)
 }
 pop();
 // Near sleeve rotates about the shoulder. Hand and props follow the cuff.
 push(-16,-219,1,-.10-reach+(walk?sin(phase)*.42:0));
 path('M-18 3Q-2 -18 15 -4L20 45L30 80L-5 92L-19 39Z',bright);
 path('M-15 5L0 33L2 51L19 80L-4 88L-19 42Z',cloth);
 line('M-16 41L7 52L-14 45M-5 85L26 75',dark,2);
 path('M-2 90L17 84L27 95L25 106L11 109L4 101Z',skin);line('M21 86L27 98',light,1.7);
 if(role==='boy'&&walk){push(18,103,.35,reach+.2);shoePair();pop()}
 if(role==='hoer'){
  push(14,101,1,-.45);line('M-4 -79L12 163',dark,8);line('M-2 -77L14 161','#c78b51',2);
  path('M6 152L12 169L67 173L71 158L53 151Z',coal);line('M15 168L65 172',light,2);pop()
 }
 pop();
 if(army){line('M-44 -275L-49 -94',dark,10);line('M-44 -313L-44 -205',coal,5);box(-55,-151,16,47,'#683d2b')}
 if(role==='groom'){oval(27,-213,18,17,'#f55225');oval(27,-213,12,10,'#a92923');path('M21 -208L5 -175L28 -186L39 -172L32 -208Z','#ea4323')}
 pop();pop()
}
function shoePair(){
 for(let j=0;j<2;j++){
 push(j?29:-27,j?4:0,1,j?-.26:.25);line('M0 0L-9 48M0 0L15 49','#ddb680',3);
 path('M-28 50Q3 33 23 46L29 90Q54 141 13 148Q-22 153 -22 119Z','#151e2a');
 oval(-1,65,19,22,'#524335');oval(-1,64,12,17,coal);
 line('M-30 49L-23 120Q-21 151 13 148Q38 147 36 123','#e1ca99',5);
 line('M-19 98Q3 85 26 96M-19 103Q3 91 28 102','#9e8657',2);pop()
 }
}
function clouds(p:number,night=false){
 layer('plain'+night,()=>hills(0,night,1400,284,176),-80*p,0,2160);
 for(let j=0;j<4;j++)bird(380+j*86+300*p,162+sin(j*4)*51,.6,tau*p+j,dark)
}
function ground(y:number,col='#33252a'){
 box(0,y,1920,1100-y,grad(y,1080,col,'#171921'));
 for(let j=0;j<430;j++)oval(r()*1920,y+240*r(),r()*83,.6+r(),j%2?'#e9ab622a':'#130f1c4a')
}
function hut(x:number,y:number,s:number,warm=false){
 push(x,y,s);
 box(-240,-251,477,251,grad(-222,0,'#79412a','#be8249','#94603a'));
 box(-54,-177,102,177,warm?'#ec9135':'#2d2524');box(-48,-170,60,170,'#402a21');
 for(const a of [-180,92]){
  box(a,-165,76,82,dark);box(a+6,-159,64,70,warm?'#fcb44f':'#7d472e');
  for(let k=0;k<4;k++)box(a+k*18,-160,4,73,dark);box(a,-124,72,6,dark)
 }
 for(const a of [-239,-65,49,220])box(a,-245,13,245,'#432925');
 for(let j=0;j<110;j++)oval(r()*465-234,-r()*225,8*r(),1,'#43262754');
 path('M-313 -204L-153 -356L126 -357L307 -211L269 -194L109 -213L3 -201L-92 -212L-169 -194Z','#4c3026');
 for(let j=0;j<310;j++){
  const x=r()*550-275;line(`M${x*.51-8} ${-355+r()*12}L${x} ${-201-r()*42}`,['#a16530','#84502b','#d69744','#673b26'][j%4],1+r()*5)
 }
 line('M-172 -357L149 -356','#442b21',10);line('M-155 -363L143 -362',light,3);
 if(warm)halo(132,-133,174,'#f29c463d');pop()
}
function fence(x:number,y:number,s:number,count=8){
 push(x,y,s);for(let j=0;j<count;j++)line(`M${j*48} 0l${r()*24-12} ${-94-r()*56}`,dark,11);
 for(let j=0;j<2;j++)line(`M-30 ${-44-j*33}l${count*48} -8`,'#60402f',8);pop()
}
function coins(x:number,y:number,s:number,a:number){
 push(x,y,s,a);c.scale(1,.72);
 oval(0,6,51,51,'#542b1d');oval(0,0,51,51,'#d29138');oval(0,0,45,45,'#734120');oval(0,0,41,41,'#b8772b');
 box(-12,-12,24,24,'#573221');box(-8,-9,17,17,'#19191e');
 for(let j=0;j<4;j++){push(0,0,1,j*PI/2);label('通寶銅錢'[j],0,-28,15,'#ffe08c');pop()}
 pop()
}
function casino(_p:number,t:number){
 box(0,0,1920,1080,grad(0,950,'#191621','#762521','#3f1c20'));
 for(let x=60;x<1920;x+=305){
  box(x,43,239,622,'#341b20');box(x+18,68,202,452,'#a83e21');
  for(let j=0;j<9;j++)box(x+20+24*j,69,7,465,dk);
  for(let j=0;j<14;j++)box(x,70+35*j,235,7,dk)
 }
 for(const x of [245,970,1660])lantern(x,37,1.32,t);
 ground(658,'#532524');halo(950,415,580,'#ffaa4739')
}
function die(x:number,y:number,s:number,a:number,v:number){
 push(x,y,s,a);oval(-7,70,100,21,'#21141bb8');
 path('M-76 -59L-36 -94L99 -84L71 -53Z','#fff2bc');
 path('M71 -53L99 -84L103 36L72 78Z','#9d6540');
 path('M-76 -59L71 -53L72 78L-71 72Z',grad(-54,79,'#ffdc90','#ca9058'));
 for(const i of v===1?[4]:v===4?[0,2,6,8]:[0,2,3,5,6,8])oval(-42+i%3*40,-30+Math.floor(i/3)*39,v===1?21:13,v===1?21:13,v===6?coal:'#b5321b');
 for(let j=0;j<3;j++)oval(-22+j*42,-71,10,5,coal);
 oval(86,-10,6,11,coal);oval(89,30,6,11,coal);pop()
}

function tabletop(){
 box(0,0,1920,1080,grad(0,900,'#271921','#86442d','#432424'));
 for(let j=0;j<800;j++)oval(r()*1920,r()*1080,r()*212,.5+r()*1.5,j%2?'#e9994d25':'#1a101840');
 for(let j=0;j<7;j++)box(0,64+j*166,1920,7,'#21161ba9');
 halo(960,444,820,'#f8a54562')
}
function deed(p:number){
 layer('wood',tabletop);push(1020,465,1+p*.13,-.118);
 box(-552,-328,1130,703,'#231b1b91');box(-567,-349,1120,695,grad(-349,346,'#e2ac62','#ffdc91','#d59a53'));
 line('M-528 -309H510V307H-528Z','#8c4127',5);line('M-518 -300H499V297H-518Z','#8c4127',2);
 for(let j=0;j<14;j++)box(-441+j*60,-298,1.5,595,'#7a3f2859');
 vertical('田房契約',430,-202,70,dk);
 ['立契人徐福貴','今將名下良田百畝','連同祖宅一所','悉數抵與龍二','自此銀契兩清','立此為據'].forEach((s,j)=>vertical(s,308-j*61,-249,38,'#633620'));
 vertical('徐福貴',-215,-76,49,'#4f3228');vertical('龍二',-391,80,61,dk);
 push(-219,95,1.1,-.12);fade(ease((p-.47)/.045));box(-65,-65,130,130,'#a6271af1');
 line('M-57 -57H57V57H-57Z','#ffbb65',4);label('抵',0,2,95,'#ffd698');pop();pop();
 for(let j=0;j<24;j++)coins(320+r()*221,549+r()*230,.9+r()*.55,r()*5);
}
function oil(x:number,y:number,s:number,t:number,f:number){
 push(x,y,s);
 oval(0,2,145,18,'#1b151c8c');
 path('M-96 -2Q-83 -24 -25 -34L-17 -135H17L30 -34Q81 -23 93 -2Z','#241c22');
 line('M-93 -4Q-81 -22 -30 -34L-24 -132','#ac6942',6);
 path('M-100 -163Q-70 -79 0 -88Q66 -86 112 -163Z','#391f1d');oval(5,-163,108,23,'#c07c3e');oval(4,-161,102,17,'#572c23');
 line('M-5 -160L-13 -187',coal,9);
 if(f>.001){
  push(-12,-176,f,.08*sin(t*8)+.045*cos(t*18));halo(0,-38,365,'#ff8b26a8');
  path('M0 4Q-49 -12 -8 -78L2 -120Q60 -6 0 4','#ff9723');
  path('M0 0Q-18 -26 5 -75Q24 -11 0 0','#fff4a5');pop()
 }else for(let j=0;j<60;j++){let u=(j/60+t*.38)%1;oval(-12+24*sin(t*3-8*u)*u,-188-u*205,2+10*u,4+11*u,'#ffe6bf08')}
 pop()
}
function rural(p:number,t:number,night=false){
 clouds(p,night);
 layer('barn'+night,()=>{
  ground(707,night?'#423339':'#976133');twig(1525,710,264,-1.7,6,night?'#1a2329':'#462b25');hut(1316,716,1.26,true);fence(32,751,1.28);fence(1550,736,.97)
 });
 for(let n=0;n<7;n++){const u=(t*.15+n/7)%1;oval(1451+132*u,290-u*270,26+67*u,15+37*u,'#f8d99f15')}
}
function actOne(k:string,p:number,t:number){
 if(k==='young'||k==='plea'||k==='shame'){
  push();casino(p,t);
  const a=k==='young',b=k==='shame',f=ease((p-.19)/.10)-ease((p-.33)/.3);
  if(a){
   actor('lord',1460,806,1.97,t,-1,0,.6);actor('young',676,887,2.49,t,1,0,.75+.24*sin(t*4));
   path('M215 639L1574 639L1832 852H31Z','#263939');box(30,846,1802,256,dk);box(31,847,1801,16,'#b97d3a');
   for(let j=0;j<36;j++)coins(432+r()*912,673+r()*140,.63+r()*.29,r()*PI);
   die(838+210*ease(p*2),703-116*abs(sin(t*6))*sat(1-1.6*p),.7,t*3*sat(1-1.6*p),4);
   die(853,738,.64,-.22,1)
  }else{
   const retreat=ease((p-.25)/.4);
   actor('pregnant',b?829-retreat*166:482+298*ease(p*1.5),829,2.05,t,1,b?0:1,b?.16:.8,b?.35*retreat:.12);
   actor('young',b?1080:1220,833,2.26,t,-1,0,b?.3+1.3*f:.31,b?f*.34:0);
   if(b){const a=ease((p-.25)/.33);push(749-a*56,311+a*488,1,p*11);line('M-38 0H39',light,5);oval(32,0,12,12,'#ee4b21');pop()}
   for(let j=0;j<2;j++)actor('lord',j?1780:145,870,1.84,t,j?-1:1)
  }
  pop()
 }else if(k==='dice'){
  layer('wood',tabletop);oval(942,455,846,374,dk);oval(942,445,839,363,'#daa35c');oval(942,445,830,351,'#263938');
  for(let j=0;j<40;j++)coins(j%2?r()*333:1587+r()*278,r()*654+160,1+r(),r()*6);
  for(let j=0;j<3;j++){
   const u=sat(p*1.5-.06*j),a=1-(1-u)**2;
   die(177+360*j+a*435,494+j*45-445*(1-a)-abs(sin(u*PI*4))*210*(1-u),1.73,(1-a)*7+.18*(j-1),[1,4,6][j])
  }
 }else if(k==='deed')deed(p);
 else if(k==='father'||k==='lamp'){
  layer('room',room);box(0,0,1920,1080,'#14101a94');
  if(k==='father'){
   push(542,576,1.35,.14);line('M0 -332Q-51 -385 -91 -349Q-129 -311 -103 -284','#30191a',24);line('M0 -339L0 188','#522720',23);line('M-6 -334L-6 182','#b9763a',5);pop();
   push(1189,721,2.1);path('M-113 4Q-67 -55 -36 -128L38 -128Q85 -70 116 5Z','#201d24');line('M-77 -103Q2 -77 86 -104','#c78d53',5);oval(0,-131,53,11,'#13171b');pop();
  }
  oil(k==='father'?853:960,774,k==='father'?1.23:2.01,t,1-ease((p-.42)/.16));box(0,0,1920,1080,`rgba(9,16,24,${.54*ease((p-.48)/.44)})`)
 }else if(k==='hut'||k==='home'||k==='return'||k==='medicine'){
  const back=k==='return',small=k==='hut',med=k==='medicine';
  push(960,590,back?1+.105*p:1);c.translate(-960,-590);rural(p,t,back||med);
  if(small||back||med)actor('man',med?1048-p*442:384+389*p,789,back?1.52:1.28,t,med?-1:1,1,.19,back?.41:.22);
  if(med){line('M1086 266L1081 602','#39241e',8);lantern(1085,494,.57,t)}
  else if(back){actor('wife',1130,793,1.36,t,-1,0,.32,.22);actor('girl',949,798,.92,t,-1,0,.05,.24)}
  else{
   actor('wife',small?224+p*365:350+p*350,797,1.23,t,1,1,.46);
   actor('girl',small?86+p*368:550+360*p,814,.78,t,1,1,.15);
   if(!small){actor('man',1149,784,1.4,t,-1,0,1.1,.3);actor('kid',824+167*p,805,.54,t,1,1)}
  }
  pop()
 }else if(k==='work'){
  clouds(p);ground(769,'#8d5230');
  for(let j=0;j<12;j++)line(`M${j*215-700} 1100L${612+j*99} 739`,'#382326',22);
  const f=(1-cos(t*PI/beat))*.5;
  actor('hoer',889,791,1.99,t,1,0,.02+f*.88,.42-.2*f);
  for(let j=0;j<35;j++)oval(1160+r()*129,795-r()*78*(1-f)**5,r()*10,4,'#311e20');
  reeds(244,1094,1.9,t,dark);reeds(1727,1110,2,t,dk)
 }else if(k==='march'||k==='war'){
  const war=k==='war';clouds(p,true);box(0,0,1920,1080,'#20232b89');
  for(let i=0;i<15;i++){let x=i*149-90*p;line(`M${x} 731l47 -327l-6 -78M${x+34} 493l-62 -106M${x+47} 423l44 -41`,'#201e27',10)}
  ground(670,'#626063');
  if(war){
   const q=t<2?t-.45:t-2.29,x=t<2?422:1456;
   if(q>0){
    halo(x,487,755,`#ff8b3e${Math.floor(255*Math.exp(-q*2)).toString(16).padStart(2,'0')}`);
    for(let n=0;n<54;n++){const f=r();oval(x+(r()-.5)*(332+q*181),645-q*f*445,r()*116+7,r()*99+28,q*f<.11?'#db6a348a':'#34303954')}
   }
   for(let j=0;j<8;j++){push(j*289,736+r()*65,1.2,j%2?1.49:-1.49);actor('army',0,0,1,0);pop()}
   actor('army',937,973-192*ease(p),1.53,t,1,0,.68,.85-.46*p);
  }else{
   for(let j=0;j<11;j++)actor('army',j*187-39+157*p,680,.76,t,1,1,.46,.24);
   for(let j=0;j<5;j++)actor(j===2?'man':'army',j*381-78+p*488,848,1.95,t,1,1,.21,j===2?.43:.14)
  }
  for(let n=0;n<240;n++)oval((r()*2000+600*t)%2000,(r()*1080+130*t)%1080,r()*5+1,1.5,'#fff3dc90',.3)
 }
}
function steam(x:number,y:number,t:number){
 for(let i=0;i<9;i++)for(let j=0;j<30;j++){
  const u=(j/30+t*.47+i*.057)%1;
  oval(x+i*10-40+(12+30*u)*sin(u*8-3*t+i*.44),y-u*257,3+13*u,12,`rgba(255,236,195,${.054*(1-u)})`)
 }
}
function dinner(k:string,p:number,t:number){
 push(960,632,k==='letter'?1.63+.24*p:k==='pair'?1:1+.11*p);c.translate(-960,-632);
 layer('room',room);
 if(k==='pair'){
  actor('elder',533,947,2.57,t,1,0,.62,.26);
  actor('kid',1306,859,1.74,t,-1,0,.32,.2)
 }else if(k==='family'){
  ['man','girl','boy','wife'].forEach((who,j)=>actor(who,331+416*j,j===0||j===3?854:766,j===0||j===3?2.12:1.38,t,j<2?1:-1,0,.48+.27*sin(t*2+j),.17));
 }
 if(k!=='letter'){
  box(0,578,1920,502,grad(580,1010,'#7e4d30','#341e21'));
  for(let j=0;j<500;j++)oval(r()*1920,581+480*r(),r()*130,1,j%2?'#de945424':'#21192268');
  for(let j=0;j<4;j++)box(0,638+119*j,1920,6,'#21161b78')
 }
 if(k==='family'||k==='pair'){
  const pair=k==='pair';
  (pair?[535,1288]:[380,776,1136,1500]).forEach((x,i)=>{bowl(x,689,pair?1.33:1.17,5);steam(x,615,t+i)});
  if(pair)oil(897,721,.55,t,1);
  halo(963,525,770,'#ffb44629')
 }else{bowl(959,651,1.71,5);steam(960,553,t);halo(960,480,500,'#ffc36438');box(0,0,1920,1080,`rgba(17,24,35,${.74*ease((p-.61)/.4)})`)}
 pop()
}
function wall(hospital:boolean){
 box(0,0,1920,1080,grad(0,620,hospital?'#405760':'#8d6042',hospital?'#b2b49a':'#f3c278'));
 box(0,498,1920,278,hospital?'#36565b':'#6b3a2a');
 for(let x=68;x<1900;x+=409){
  box(x,124,315,328,'#2b3032');box(x+9,135,296,306,grad(133,457,'#678288','#f9d396'));
  for(let j=0;j<5;j++)box(x+12+j*58,130,11,316,'#28363b');
  box(x,288,315,10,'#263238')
 }
 box(656,-9,608,782,hospital?'#ded1a6':'#8e4c30');
 for(let j=0;j<2;j++){
  box(712+j*250,234,247,545,'#243339');box(724+j*250,247,220,506,hospital?'#456367':'#713b26');
  box(746+j*250,279,175,188,grad(275,469,'#8f9490','#ffc784'));box(891+j*96,504,39,10,'#e6bc74')
 }
 if(hospital){oval(960,121,87,87,'#f9e5b6');box(897,103,126,37,'#a63824');box(941,60,37,123,'#a63824')}
 else{box(692,69,534,112,'#402326');label('學 堂',959,128,74,'#f4c879')}
 ground(769,'#6f5c4a')
}
function graveyard(k:string,p:number,t:number){
 const last=k==='last';clouds(p,true);box(0,0,1920,1080,'#22344976');
 layer('graves'+last,()=>{
  ground(728,'#4e4131');twig(1671,745,298,-1.71,6,'#101d29');
  for(let j=0;j<(last?5:1);j++){
   const x=last?325+j*319:1182,y=last?681+sin(j)*43:742;
   push(x,y,last?.73:1.18);
   path('M-233 19Q-168 -126 -20 -95Q109 -128 214 11Z','#272629');
   path('M-190 6Q-117 -101 -2 -86L-126 -48L-160 -15','#614234');
   path('M-32 14L-36 -157Q-32 -205 12 -188L32 -165L35 14Z','#191b20');
   line('M-33 5L-36 -160Q-26 -190 0 -188','#bc8354',3);
   for(let u=0;u<64;u++){const a=r()*411-202;line(`M${a} 10l${r()*37-16} -${r()*46}`,'#171d20',2)}
   pop()
  }
 });
 if(!last){actor('man',649,825,1.66,t,1,0,.09,.48);push(1107,741,.61,-1.16);shoePair();pop()}
 else{actor('elder',902,847,1.25,t,1,0,.02,.68);bowl(1286,797,.71,0)}
 for(let j=0;j<3;j++)reeds(60+j*890,1110,1.32,t,coal);
 rain(t,330)
}
function rain(t:number,n:number){
 for(let j=0;j<n;j++){
  const x=(r()*2180+t*315)%2180-160,y=(r()*1150+t*880)%1150-66;
  line(`M${x} ${y}l12 38`,'#cce0dc52',1.5)
 }
}
function actTwo(k:string,p:number,t:number){
 push();
 if(['letter','family','pair'].includes(k))dinner(k,p,t);
 if(k==='return'||k==='lamp')actOne(k,p,t);
 if(k==='daughter'){
  rural(p,t);
  actor('girl',766,1388,3.94,t,-1,0,.2,.24);
  actor('man',1379,1320,3.95,t,-1,0,1.26,.3);
  box(0,0,1920,1080,`rgba(26,48,68,${.53*ease(p)})`)
 }
 if(k==='reform'){
  layer('reform',()=>{
   mansion();box(0,0,1920,1080,'#201e2aa1');box(0,176,1920,208,'#8f291c');
   label('土   地   改   革',960,284,114,'#ffdd94');ground(782,'#463538')
  });
  actor('lord',931,823,1.28,t,1,0,.14,.55);actor('army',440,856,1.58,t,1,0,.12,.22);actor('army',1472,830,1.5,t,-1,0,.25);
  if(t>2.65){box(0,0,1920,1080,`rgba(13,19,29,${ease((t-2.65)/.34)})`);
   for(let i=0;i<11;i++)bird(880+sin(i*2.7)*(t-2.65)*553,721-(t-2.65)*(270+12*i),1.2,t+i,'#b39165')}
 }
 if(k==='reprieve'){
  clouds(p);ground(713,'#935833');actor('man',724,1085,3.1,t,1,0,.07,.28-.14*p);
  for(let i=0;i<4;i++){push(1363+i*81+44*sin(t+i),-229+((p*1.15+i*.23)%1)*1400,1,t*1.8+i);c.scale(.15+.85*abs(sin(t*3+i)),1);box(-93,-110,186,227,'#f5c274');vertical('田契',0,-56,55,dk);box(29,48,37,37,'#b32d20');pop()}
  reeds(1750,1126,2,t,dark)
 }
 if(k==='school'||k==='hospital'){
  const hospital=k==='hospital';layer('wall'+hospital,()=>wall(hospital));
  if(hospital){actor('wife',1446,805,1.65,t,-1,0,.82);actor('man',1635,813,1.97,t,-1,0,.04,.05)}
  actor('boy',95+p*(hospital?979:1538),834,1.32,t,1,2,.53,.35);
  if(hospital)box(0,0,1920,1080,`rgba(15,26,37,${.48*ease((p-.65)/.35)})`)
 }
 if(k==='shoes'){
  clouds(p);ground(719,'#976342');push(885+102*p,134+38*sin(t*8),3.97,sin(t*7)*.27);
  path('M-78 -168L4 -164L23 -32L-36 -13Z','#965029');
  line('M-38 -19L19 -39','#eaba6e',7);
  path('M-33 -14L13 -33L28 -6L23 13L-8 19L-25 9Z','#c37942');
  for(let n=0;n<3;n++)line(`M${n*9-11} 13l5 -13`,'#693528',1.8);
  shoePair();pop()
 }
 if(k==='blood'){
  layer('clinic',()=>{wall(true);box(0,0,1920,1080,'#102733da')});
  push(943,395,1.45+.1*p);
  line('M-184 466V-222Q-173 -254 -126 -254H98','#171f28',16);line('M-177 456V-224Q-169 -247 -126 -247H100','#789b96',3);
  line('M12 -248L-92 -139M12 -248L120 -139','#ceb890',4);
  box(-95,-144,218,298,'#afcfbd3c');line('M-95 -144H123V144L48 176H-28L-95 144Z','#a6bca5',6);
  box(-88,144-275*p,204,275*p,grad(-120,145,'#d65734','#7f2024'));path('M-89 142H119L41 173H-27Z','#8a2824');
  for(let n=0;n<10;n++)box(-83,118-n*26,n%2?24:49,3,'#e9dcb5');
  line('M11 176V231Q7 350 277 283T694 385','#b04a33',9);
  box(-14,198,50,94,'#293c42');box(-8,201,38,83,'#e5cfa6');
  const drop=(t*1.9)%1;oval(10,210+drop*67,6,9,'#a23427');
  pop();box(0,0,1920,1080,`rgba(7,13,22,${.89*ease((p-.73)/.26)})`)
 }
 if(k==='grave'||k==='last')graveyard(k,p,t);
 if(k==='road'){
  clouds(p,true);ground(604,'#503d36');
  path('M1510 606Q705 632 1046 744Q1468 947 -181 1080H887Q1733 915 1117 738Q788 648 1517 607','#be8656');
  twig(349,785,282,-1.62,6,'#17232b');fence(1320,921,1.54);
  const u=.5-.5*cos(tau*p);
  actor('man',761+354*u,908-139*u,1.11-u*.48,t,p<.5?1:-1,1,0,.42);
  box(0,0,1920,1080,`rgba(10,22,43,${.69*ease(p*1.3)})`);halo(1418,604,83,'#f7943d88')
 }
 if(k==='bed'){
  layer('room',room);box(0,0,1920,1080,'#17182459');box(182,648,1578,238,dk);box(180,658,1580,18,'#876039');
  actor('girl',1415,872,2.07,t,-1,0,.47,.26);
  push(1099,657,1.99,-1.3);actor('wife',0,0,1,0,1,0,.06,.2);pop();
  oval(436,611,177,39,'#765236');
  path(`M610 558Q756 ${453+8*sin(t*3)} 1025 548Q1448 574 1611 652L1553 775H657Z`,'#384b4a');
  for(let j=0;j<12;j++)line(`M${631+76*j} ${545+Math.max(0,j-5)*14}l49 214`,'#ae997758',6);
  oil(289,739,.78,t,1)
 }
 if(k==='match'||k==='wedding'){
  const marry=k==='wedding';
  if(!marry)rural(p,t);else{
   layer('wed',()=>{mansion();box(0,0,1920,1080,'#42131877')});
   for(const x of [253,576,1343,1663])lantern(x,76,1.17,t);
   oval(960,208,138,138,'#b53021');label('囍',960,217,202,'#ffdf88')
  }
  const b=marry?.42*pow(sin(PI*p),3):.1;
  actor(marry?'bride':'girl',marry?746:625+87*p,827,marry?1.73:1.81,t,1,0,.43,b+.13);
  actor(marry?'groom':'man',marry?1145:1280-190*p,827,marry?1.85:2,t,-1,0,.66,b+.16);
  if(marry){line('M827 532Q936 749 1056 523','#df4622',16);
   for(let j=0;j<116;j++)oval((r()*2000+t*84)%2000,(r()*1152+t*(130+r()*120))%1152,8,4,j%3?'#f7af54':'#e24123',j+t*2)}
 }
 if(k==='baby'){
  layer('wood',tabletop);halo(965,420,820,'#ffbb686b');
  push(960,459,1.4,-.42+.08*sin(t*2));
  oval(0,0,197,326,'#cd9863');oval(0,-138,161,181,'#f0d197');
  oval(0,-145,109,109,'#c4784a');oval(7,-140,97,101,'#e5a16d');
  path('M-98 -180Q-32 -320 92 -207L39 -190L30 -207L-14 -177Z',dk);
  line('M-63 -136Q-38 -119 -19 -136M19 -136Q38 -119 63 -136M-11 -87Q0 -81 11 -87',dk,5);
  path('M-181 -127Q-2 -32 178 121Q147 299 0 321Q-204 299 -181 -127','#862f22');
  path('M183 -116Q129 -47 -174 59Q-180 283 0 321Q212 269 183 -116','#b84b2a');
  line('M179 -104Q91 -32 -175 67M-161 126Q3 201 160 104','#f5ae56',13);
  pop()
 }
 if(k==='loss'){
  layer('walltrue',()=>wall(true));box(0,0,1920,1080,'#172936a6');
  const u=ease((p-.19)/.66);
  push(960,103+u*555,1.55,.35*u+.12*sin(4*t));
  for(let j=0;j<16;j++){const a=tau*j/16;oval(47*cos(a),46*sin(a),52,32,j%2?'#8c251c':'#dc4425',a)}
  oval(0,0,35,35,'#af2b1d');oval(0,0,19,19,'#ed8435');
  for(let j=-1;j<2;j+=2){push(j*22,24,.95,-j*(.28+u*.91));path('M-22 0H23L39 176L0 153L-35 182Z','#c12a1e');pop()}pop();
  box(0,0,1920,1080,`rgba(10,17,28,${.7*ease((p-.74)/.26)})`)
 }
 pop()
}
function construction(_p:number,t:number){
 box(0,0,1920,1080,grad(0,950,'#354c58','#ffcd8d','#9f7147'));
 for(let j=0;j<7;j++){
  const x=j*342-42,h=r()*342+312;
  box(x,h,310,720,'#666261');
  for(let u=0;u<5;u++)for(let n=0;n<3;n++)box(x+31+n*96,h+32+u*112,57,78,'#353942');
  for(let n=0;n<3;n++)line(`M${x+n*128} 800v-681l120 202l-120 179l122 182`,'#37323b',8)
 }
 ground(789,'#625348');actor('man',974,810,1.41,t,1,0,.45,.19);
 const a=ease((t-1.14)/.91);
 for(let side of [-1,1]){
  push(960+side*418*(1-a),-10,1,-.025*side*(1-a));c.scale(side,1);
  box(-5,-20,980,840,grad(0,807,'#656765','#888378','#423d39'));
  box(0,0,65,827,'#34353a');box(65,0,10,807,'#aa9c85');
  for(let j=0;j<530;j++)oval(79+r()*900,r()*819,2+r()*7,1+r()*4,'#28263544');
  for(let n=0;n<7;n++)box(72,58+n*119,948,3,'#322c2a77');
  pop()
 }
 if(t>2)for(let j=0;j<98;j++){const u=t-2;oval(960+u*764*(r()-.5),792-u*r()*448,7+r()*85,23+r()*54,'#ccb7922a')}
 box(0,0,1920,1080,`rgba(10,17,28,${.93*ease((t-2)/1.18)})`)
}
function beans(p:number,t:number,cook:boolean){
 layer('wood',tabletop);push();
 if(cook){
  box(0,0,1920,1080,'#11131ab5');halo(965,709,728,'#ff8129c1');
  for(let j=0;j<15;j++){
   const x=627+j*48;push(x,835,1+.28*sin(t*7+j),.13*sin(t*8+j));
   path('M-27 0Q-63 -61 -3 -174Q61 -47 27 0','#ed5a22');path('M-18 -12Q-16 -55 6 -111Q33 -43 18 -8','#ffc44a');pop()
  }
  for(let j=0;j<4;j++)line(`M532 ${826+16*j}L1376 ${877-j*15}`,dk,23);
  path('M487 396Q487 796 794 804H1143Q1422 793 1425 396Z',grad(397,806,'#4f3832','#1b1c23','#923b25'));
  line('M485 453Q302 387 350 490Q385 537 531 552M1427 453Q1610 387 1562 490Q1527 537 1381 552','#19171c',36);
  oval(957,396,472,104,'#181923');oval(957,396,435,84,'#975437');
  for(let j=0;j<72;j++){
   const a=r()*tau,d=Math.sqrt(r());oval(957+394*d*cos(a),395+68*d*sin(a)+7*sin(6*t+j),21,10,j%2?'#f6c166':'#cc783c',sin(t+j)*.46)
  }
  for(let j=0;j<4;j++)steam(680+143*j,379,t+j);
 }else{
  const a=ease((p-.07)/.59);
  push(969,532,2.71);bowl(0,0,1,0);pop();
  for(let j=0;j<147;j++){
   const b=tau*r(),d=Math.sqrt(r()),x=965+d*215*cos(b),y=429+d*31*sin(b)-35*(1-d);
   push(x,y,r()*.3+.8,r()-.5);fade(1-ease((a-j/180)/.17));oval(0,0,24,14,'#c77836');oval(-3,-4,20,11,'#fcc778');line('M-7 4Q0 1 8 4','#a65125',3);pop()
  }
  for(let j=0;j<2;j++)line(`M585 ${722+26*j}L${1342+26*j} ${655+32*j}`,dk,17);
  const u=sat((p-.51)/.4);
  push(1262+u*393,680-abs(sin(u*9))*108*(1-u)+u*54,1,u*16);oval(0,0,28,17,'#efa54d');line('M-8 6L8 7',dk,3);pop();
  box(0,0,1920,1080,`rgba(8,18,34,${.72*ease((p-.52)/.41)})`)
 }
 pop()
}
function saved(p:number,t:number,kind:string){
 const sell=kind==='market';
 if(kind==='coins'){
  layer('wood',tabletop);
  push(1100,480,1,.18);
  path('M-438 -213L-226 -319L38 -264L249 -295L410 -151L375 245L220 301L-167 287L-457 203Z','#464b48');
  line('M-424 -196L-217 -292L55 -246L250 -280L396 -149L358 231L207 275L-187 267L-435 190Z','#bc9c60',6);pop();
  for(let j=0;j<14;j++){
   const u=ease((p-j*.031)/.36);
   const x=751+r()*560,y=317+r()*328;
   coins(x-585*(1-u),y-379*(1-u)-123*abs(sin(PI*u*3))*(1-u),1.3+.15*r(),(1-u)*4+r())
  }
  return
 }
 clouds(p);
 if(sell){
  for(let j=0;j<3;j++)house(213+j*603,647,3.53,false);ground(700,'#875237');fence(443,761,2.24,14);
  actor('lord',1544,818,2.04,t,-1,0,.37,.04);
  push(732,800,1.76);cattle(t*.048+.13);pop();
  line('M1225 604Q1417 796 1486 565',dark,6);box(1353,315,32,543,dk);
  for(let j=0;j<5;j++)line(`M1347 ${523+10*j}l47 -8`,'#b68652',6)
 }else{
  ground(813,'#995537');
  push(1513,1042,2.69);c.scale(-1,1);cattle(t*.041+.2);pop();
  actor('elder',446,921,2.26,t,1,0,1.01+.1*sin(3*t),.19);
  line('M605 621Q606 724 802 709',dk,6);
  push(1042,167);fade(ease((p-.08)/.31));label('福 贵',0,0,147,'#4e211b');pop()
 }
}
function ending(k:string,p:number,t:number){
 const title=k==='title',question=k==='question',late=k==='purpose',gold=title||k==='quote';
 const travel=late?.5+p/2:k==='quote'?p/2:p;
 if(title){
  layer('cover',()=>{
   box(0,0,1920,1080,grad(0,1020,'#ddad6d','#ffe3a4','#e4aa62'));
   oval(948,461,334,334,'#b73923');
   for(let j=0;j<370;j++)oval(764+r()*440,148+r()*650,r()**4*131,r()*1.5,'#f5cb8626');
   push(0,282);ridge(447,99,5,'#9f472e','#a25736',26);ridge(569,96,3,'#542a27','#5d2922',39);ridge(663,81,2,'#211b21','#28191e',38);pop()
  });
  for(let j=0;j<5;j++)bird(198+136*p+94*j,147+66*sin(j),.77,t+j,dk);
  push(938,959,.53);team(202*p,0,1,t);pop()
 }else{
  const dusk=question||late;
  layer('ending'+dusk,()=>hills(0,dusk,dusk?1410:437,307,189),-75*p,0,2160);
  layer('b'+dusk,()=>bank(dusk),-travel*174,0,2240,1140);
  team(question?938+129*p:568+686*travel,754,question?.49:.67,t);
  for(let j=0;j<4;j++)bird(1085+180*p+91*j,205+43*sin(j*3.7),.68,t+j,dk);
  for(let j=0;j<2;j++)reeds(j?1820:120,1115,1.65,t,coal);

 }
 breeze(t,!gold,48)
}
function finalAct(k:string,p:number,t:number){
 if(k==='site')construction(p,t);
 else if(k==='pair')dinner(k,p,t);
 else if(k==='pot'||k==='beans')beans(p,t,k==='pot');
 else if(k==='last')graveyard(k,p,t);
 else if(k==='market'||k==='coins'||k==='same')saved(p,t,k);
 else if(k==='call'){field(2,p,t)}
 else if(k==='furrows')field(3,p,t);
 else if(k==='evening'){
  clouds(p,true);layer('btrue',()=>bank(true),-92*p,0,2240,1140);
  push(638+520*p,757,1.37);
  actor('elder',-162,0,1,t,1,1,.77,.3);cattle(t);
  const swing=.87-.42*sin(t*tau/1.38);
  line(`M${-160+102*sin(swing)+12*cos(swing)} ${-222+103*cos(swing)-12*sin(swing)}Q87 ${52+18*sin(3*t)} 282 -108`,'#391f1b',3);
  pop();
  reeds(125,1109,1.84,t,coal);reeds(1845,1120,1.8,t,coal);
  box(0,0,1920,1080,`rgba(20,15,21,${.72*ease((p-.76)/.25)})`)
 }else ending(k,p,t)
}
function narrative(key:string,p:number,t:number){if(keys.indexOf(key)<37)actTwo(key,p,t);else finalAct(key,p,t)}

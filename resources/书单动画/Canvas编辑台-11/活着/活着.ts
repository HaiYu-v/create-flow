import {makeScene2D, Node} from '@motion-canvas/2d'
import {tween} from '@motion-canvas/core'

// 画面坐标 1280 × 720。两次曝光固定纸纹，移动景层时不会闪烁。
const cut=160/30
const startFrame=0, frameCount=900
const {sin,cos,PI,abs,pow}=Math
const smooth=(x:number)=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x)}
let seed=17
function r(){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296}
let paper:HTMLCanvasElement
function grain(){
 if(paper)return paper
 const el=document.createElement('canvas');el.width=1920;el.height=1080
 const g=el.getContext('2d')!,d=g.createImageData(1920,1080)
 for(let i=0;i<d.data.length;i+=4){
  let k=70+112*r()+r()*10;d.data[i]=k+9;d.data[i+1]=k+2;d.data[i+2]=k-10;d.data[i+3]=255
 }
 g.putImageData(d,0,0)
 for(let i=0;i<16500;i++){
  g.fillStyle=r()>.5?'#fff6c954':'#41271844';g.fillRect(r()*1920,r()*1080,1+11*r(),r()*1.4)
 }
 return paper=el
}
function paint(c:CanvasRenderingContext2D,t:number){
 seed=9135
 c.lineCap='round';c.lineJoin='round'
 const ink='#281e21',rim='#ffdb86',dark='#4c2a24'
 function p(s:string,f:any,l?:string,w=1){
  const a=new Path2D(s);if(f){c.fillStyle=f;c.fill(a)}if(l){c.strokeStyle=l;c.lineWidth=w;c.stroke(a)}
 }
 function line(s:string,l:string,w=1){p(s,null,l,w)}
 function oval(x:number,y:number,a:number,b:number,f:any,rot=0){c.beginPath();c.ellipse(x,y,a,b,rot,0,PI*2);c.fillStyle=f;c.fill()}
 function rect(x:number,y:number,w:number,h:number,f:any){c.fillStyle=f;c.fillRect(x,y,w,h)}
 function scope(x:number,y:number,z:number,angle:number,draw:()=>void){c.save();c.translate(x,y);c.scale(z,z);c.rotate(angle);draw();c.restore()}
 function grad(y:number,b:number,...colors:string[]){let a=c.createLinearGradient(0,y,0,b);colors.forEach((v,i)=>a.addColorStop(i/(colors.length-1),v));return a}
 function halo(x:number,y:number,s:number,color:string){let a=c.createRadialGradient(x,y,0,x,y,s);a.addColorStop(0,color);a.addColorStop(1,color.slice(0,7)+'00');oval(x,y,s,s,a)}
 function stroke(x:number,y:number,X:number,Y:number,col:string,w:number){c.beginPath();c.moveTo(x,y);c.lineTo(X,Y);c.strokeStyle=col;c.lineWidth=w;c.stroke()}
 const close=t>=cut&&t<10, u=close?t-cut:t
 const sunX=close?665:916,sunY=close?185:225
 function sky(){
  rect(-80,-80,1500,880,grad(-20,405,'#b66552','#f39560','#ffcc79','#ffe9aa'))
  halo(sunX,sunY,388,'#ffdd7cee');halo(sunX,sunY,182,'#fff8aeed')
  oval(sunX,sunY,close?111:76,close?111:76,'#fff9c5')
  for(let i=0;i<37;i++){
   const x=r()*1530-190+t*(1+i%4), y=25+r()*242,w=42+260*r()
   c.globalAlpha=.045+r()*.13
   p(`M${x} ${y} q${w*.32} -3 ${w*.46} -5 q${w*.22} -5 ${w*.54} 4 l${-w*.75} 3Z`,i%3?'#fff2bd':'#af5443')
  }
  c.globalAlpha=1
  for(let j=0;j<3;j++){
   let s='M-120 445'
   for(let x=-120;x<=1450;x+=4){
    let y=235+j*42+40*sin(x*.005+4.7+j*.13)+12*cos(x*.022+j*4)+6*sin(x*.057+1)+3*r()
    y+=42*Math.exp(-((x-sunX)**2)/50000)
    s+='L'+x+' '+y
   }
   p(s+'V490H-120Z',grad(222+j*42,360+j*23,['#b9634d99','#a75842bc','#724343'][j],'#f7bb72'))
  }
 }
 function tree(x:number,y:number,h:number,col:string,light:string){
  stroke(x,y,x-2,y-h*.65,col,h*.07)
  for(let j=0;j<12;j++){
   const a=x+(r()-.5)*h*.78,b=y-h*(.4+.51*r()),s=h*(.09+.14*r())
   stroke(x,y-.27*h,a,b,col,h*.028);oval(a,b,s,s*.83,col)
   for(let k=0;k<28;k++){
    const z=r()*PI*2,d=s*(.65+.49*r())
    oval(a+d*cos(z),b+d*.8*sin(z),s*(.09+r()*.2),s*.13,cos(z)<-.45&&sin(z)<.1&&k%2?light:col,z*.36)
   }
  }
 }
 function cottage(x:number,y:number,z:number){
  scope(x,y,z,0,()=>{
   rect(-50,-40,93,40,'#fcd88f');rect(-50,-40,37,40,'#995641')
   p('M-52 -35L-31 -57L-11 -33Z','#d28a5e')
   p('M-61 -32Q-43 -36 -33 -61L29 -61Q37 -39 57 -34L-11 -31L-31 -55Q-40 -36 -61 -32','#433137')
   stroke(-31,-61,29,-61,'#ffce77',2)
   rect(4,-24,12,24,'#643838');rect(27,-23,9,11,'#6c4138');rect(-39,-21,8,10,'#593438')
   stroke(-12,-32,45,-34,'#ad6840',3)
  })
 }
 function village(){
  for(let i=0;i<32;i++){let x=-60+i*47;tree(x,368,17+r()*32,'#724334','#ab6040')}
  for(const x of [69,98,144,224,278,1082,1137,1193,1292])cottage(x,366+r()*6,.45+r()*.53)
  for(const x of [-13,48,166,320,343,997,1048,1250])tree(x,376,49+r()*64,'#4b3730','#b96737')
  for(let j=0;j<2;j++)for(let i=0;i<48;i++){
   const f=(i/48+t*.09)%1
   oval((j?1132:254)+29*f+7*sin(8*f+t*.5),331-f*103,2+f*17,4+f*6,'#ffebbf16')
  }
  rect(-100,367,1500,12,'#62422d')
  halo(sunX,323,258,'#ffb34fbb')
 }
 function paddies(){
  rect(-100,378,1530,410,grad(376,705,'#ef9d4d','#ffc275','#b06245','#4f3840','#211e27'))
  for(let i=0;i<940;i++){
   let y=379+pow(r(),1.8)*339,x=r()*1500-120
   const glint=abs(x-sunX)<(y-280)*(.21+r()*.39)
   oval(x+sin(4*t+i)*3,y,(1+19*r())*(y/450),.2+r()*1.2,glint?'#fff9adad':i%3?'#ffc47652':'#752e264d')
  }
  for(let i=0;i<100;i++){
   let y=380+189*r(),x=sunX+(r()-.5)*(.75*(y-350))
   oval(x+4*sin(3*t+i),y,1+14*r(),.35+abs(sin(2.8*t+i))*.98,'#fff8b5')
  }
  p('M-90 382Q461 386 766 401Q267 404 -80 444L-90 423Q197 407 583 400L-90 394Z','#91522a')
  p('M1440 384Q780 401 731 423Q1002 427 1370 445V424L826 420Q933 405 1440 397Z','#9e4c24')
  p('M-130 470 Q315 413 664 426Q125 439 -84 508Z','#623220')
  p('M-90 526Q633 489 1440 472L1440 496Q766 498 -90 556Z','#663228')
  line('M-90 523Q633 487 1440 470','#ffcf75',3)
  for(let i=0;i<360;i++){
   let x=-93+r()*1570,y=525-.068*x+.000019*x*x+5*r()
   stroke(x,y,x+3*r(),y-r()*9,'#6c3d21',1+r()*2)
  }
 }
 function birds(){
  for(let j=0;j<7;j++){
   let x=246+j*48+t*(39+j*.7),y=176-54*sin(j*.55)+j*4-10*t+6*cos(t*1.8+j)
   scope(x,y,(j%3+3)*.145,-.1,()=>{
    let a=sin(t*5.4+j*1.6)
    p(`M-24 ${a*14}Q-13 ${a*14-3} 0 -2 Q12 ${-6+a*14} 24 ${a*14-3} Q10 ${a*10-2} 0 4 Q-12 ${a*11} -24 ${a*14}Z`,'#5a3430')
   })
  }
 }
 function grasses(){
  p('M-190 568Q23 536 208 634Q505 702 904 632Q1161 616 1450 495V830H-190Z',grad(516,721,'#593121','#2a2024','#181a22'))
  for(let i=0;i<525;i++){
   const x=r()*1580-125,y=656-.000235*(x-606)**2+67*r(),h=12+r()**3*92+abs(x-610)*.044
   const dx=sin(i*5)*h*.48+h*.15*sin(t*2.5+x/95)
   const col=i%3?'#261f23':i%4?'#492826':'#8b4927'
   line(`M${x} ${y}q${dx*.19} ${-h*.75} ${dx} ${-h}`,col,1+r()*2.8)
   if(i%4===0){
    oval(x+dx,y-h,h*.032,h*.14,i%12?'#402522':'#c97631',Math.atan(dx/h)*1.8)
    stroke(x+dx-1,y-h,x+dx*1.13,y-h*1.11,'#f9a64290',1)
   }
  }
 }
 // 侧脸以耳根为转轴，保留额头、眼睑和下颌各自的运动。
 function elder(blink:number,call:number){
  p('M-33 1L-42 63L-12 88L14 51L23 32Z','#6f3426',ink,1.5)
  p('M-33 16Q-25 40 5 55L-9 61L-29 43Z','#412328')
  p('M-42 -21Q-41 -58 -9 -61Q29 -65 40 -39L44 -20L41 -12Q46 -2 54 4Q57 10 44 11L45 19L41 23Q44 28 40 30Q46 45 31 51Q14 54 -1 44L-25 20Z',grad(-44,51,'#e29054','#b35834','#77382a'),ink,1.7)
  p('M-34 -13L-12 -24L4 -39L32 -39L42 -20L37 -12L30 -6L22 -7L14 4L0 11L8 24L-2 20L6 39L-9 37L-26 11Z','#90402c')
  p('M35 -39L42 -20L39 -12L54 6L43 8L39 4L32 9L39 -9L32 -17L16 -22Z','#ffba68')
  p('M13 0Q26 -6 35 2L25 14L15 13L7 8Z','#d9753e')
  line('M42 -24L43 -19L41 -13Q47 -2 54 4Q55 7 50 8M44 16L44 19M41 32Q44 43 33 49',rim,1.8)
  p('M-36 17Q-51 8 -54 -9L-56 -5L-54 -26L-58 -23Q-56 -45 -39 -53L-44 -54Q-24 -67 -4 -65L-9 -69Q15 -67 28 -56L25 -61Q44 -51 41 -37L33 -40L30 -37L23 -40L12 -38L4 -30L-4 -29L-2 -20L-8 -15L-8 -3L-18 3L-28 0L-31 21Z','#b9a48a',ink,1.5)
  p('M-54 -26Q-49 -46 -31 -54L-38 -53Q-13 -68 10 -60Q28 -57 38 -43L24 -47L28 -44L10 -47L-2 -42L-18 -39L-13 -43L-29 -37Z','#f4d8a6')
  p('M-51 -20L-30 -30L-33 -26L-13 -31L-19 -25L-8 -26L-14 -9L-27 2L-34 14L-45 2Z','#756a62')
  line('M-49 -36Q-31 -60 -5 -59M-10 -65Q28 -63 39 -42M-29 -42Q-9 -52 10 -49M-56 -31L-42 -47','#fff0bd',2)
  for(let k=0;k<37;k++){
   let x=-49+r()*49,y=-21-r()*23-12*(x+49)/49
   stroke(x,y,x+4+r()*7,y-2-r()*4,k%3?'#fff4d581':'#70554d99',.35+r()*.65)
  }
  p('M-12 1Q-17 -17 -28 -9Q-37 -4 -27 11Q-17 23 -11 12','#b8603a',dark,1.6)
  line('M-26 3Q-30 -6 -24 -5Q-15 -4 -19 7L-15 9M-32 14Q-24 27 -10 30M1 10Q3 24 18 34','#6c3028',1.2)
  line('M6 -27Q21 -34 34 -29M12 -23Q24 -29 36 -25M19 -20Q27 -23 32 -22M12 -10L2 -15M11 -7L1 -6M15 -3L7 1M20 0Q26 4 32 0M30 10Q38 13 36 29M26 15Q32 22 32 30M7 23L18 33M19 38L26 40','#793528',.88)
  line('M9 -28Q25 -35 34 -30M18 2L25 6M34 10L38 15','#f8a357',.83)
  p('M10 -12Q24 -22 38 -17L35 -12L28 -14L30 -12L20 -13Z','#4b3029')
  line('M12 -14Q27 -22 37 -17','#e8bf87',1.35)
  scope(27,-7,1,-.06,()=>{
   c.scale(1,1-blink*.94)
   p('M-10 0 Q-1 -6 8 -1 Q3 4 -10 0','#f4be7c')
   oval(2,-.6,3.4,3.2,ink);oval(3,-1.6,.88,.84,'#fff7d8')
  })
  line('M16 -8Q24 '+(-12+5*blink)+' 35 -8',ink,1.55)
  p('M36 8Q41 4 44 10L39 9Z',ink)
  p('M23 23Q32 26 44 21Q43 '+(25+call*5)+' 35 '+(25+call*5)+'Z',ink)
  if(call>.4)oval(38,24+call*3,4.2,1.25*call,'#8e3a31')
  p('M20 20L31 16L38 13L45 15L48 22L41 19L42 22L36 20L33 22L32 20L24 24Z','#d4a574')
  line('M41 31Q34 34 31 32M21 26Q28 31 30 37','#532723',1)
  for(let i=0;i<33;i++){
   let x=1+r()*38,y=32+r()*10+4*sin(x/14)
   stroke(x,y,x-1,y+r()*3+1,i%3?'#e5bd878c':'#3d2525',.62)
  }
 }
 function oxFace(blink:number,ear:number,breath:number){
  p('M42 -14Q72 -35 68 -69Q87 -37 63 -8L53 4Z','#634233',ink,2)
  p('M62 -21Q71 -36 68 -69Q81 -33 66 -23Z','#f0c582')
  p('M-29 -2Q-23 -31 20 -28L51 -22Q69 -14 74 9L85 46L110 75Q123 93 105 104L85 108Q69 108 57 94L40 80Q9 73 -9 45L-34 25Z',grad(-22,103,'#d68036','#ae5524','#7d3821','#4e2923'),ink,2.1)
  p('M49 -20Q69 -12 73 12L85 47L109 77L98 82L80 64L78 69L67 42L61 34L65 28L53 10L33 3Z','#ee9d43')
  line('M52 -21Q70 -9 74 12L85 46L109 75','#ffe195',2.7)
  p('M-28 -4L6 -21L27 -3L18 11L45 21L29 29L39 47L56 53L60 75L79 97L57 94L39 79Q1 77 -23 36Z','#733321')
  p('M-3 22Q22 19 37 44L47 63Q14 62 -3 22','#9c4421')
  p('M4 47Q22 68 37 66L56 83L34 76Q14 69 4 47','#522523')
  p('M36 15Q43 4 57 8L66 21L60 29L46 31L34 26Z','#603022')
  scope(51,21,1,.19,()=>{
   c.scale(1,1-.95*blink)
   p('M-13 1Q-2 -12 12 -2Q4 10 -13 1','#e29446')
   oval(1,-.5,7.1,6.1,'#291c1b');oval(1,-.3,5.4,4.3,'#100f14');oval(3,-2,1.7,1.6,'#fff4c3')
  })
  line('M38 20Q52 '+(7+19*blink)+' 64 21M39 27Q46 34 57 31M30 17L39 16',ink,1.65)
  line('M34 13Q48 -2 61 9M41 29Q48 34 56 33M68 28L74 39','#f3a34c',1.4)
  scope(-3,1,1,ear,()=>{
   p('M13 4Q-20 -26 -64 2Q-52 26 -17 18L7 12Z','#a54c26',ink,1.9)
   p('M-56 4Q-34 -7 -6 6Q-27 23 -56 4Z','#522623')
   line('M-63 2Q-28 -17 -2 -4',rim,2)
   line('M-48 6L-27 9L-32 5L-14 8','#cd6941',1.5)
  })
  p('M13 -7Q-35 -15 -39 -70Q-30 -49 -10 -41Q8 -33 30 -32L40 -23L33 -11Z',grad(-59,-7,'#3c2926','#ca995f','#ffe3a2','#99704a'),ink,1.9)
  p('M-39 -70Q-27 -48 -12 -42L-20 -35Q-36 -45 -39 -70',ink)
  line('M-29 -53Q-15 -35 27 -32','#fff0b1',1.6)
  for(let i=0;i<6;i++)line(`M${5+4*i} ${-34+i}q-5 8 -2 ${12+i}`,'#68443199',.8)
  p('M27 -22L32 -32L40 -29L44 -34L52 -27L56 -29L65 -17L57 -20L58 -13L47 -19L49 -12L36 -17L31 -12Z','#9d4921')
  for(let i=0;i<32;i++){let x=32+r()*27,y=-26+r()*12;stroke(x,y,x+3,y+3+r()*4,i%2?'#ffcb68a3':'#67301bc7',.68)}
  p('M75 80Q91 67 106 72Q121 77 118 91Q116 103 100 103L82 102Q65 97 75 80',grad(72,103,'#926056','#40252a','#261b22'),ink,1.7)
  oval(101,84,7.7,4.7+breath,'#1e1619',-.32)
  line('M92 83Q100 74 110 80M111 75L116 80','#ffc581',1.4)
  line('M65 94Q80 100 97 99M68 101Q82 110 104 105',ink,1.8)
  for(let k=0;k<13;k++){let x=79+r()*16,y=85+r()*9;stroke(x,y,x+3,y+2,'#f2c3877a',.48)}
  line('M-9 10Q10 41 58 74L75 79M57 87Q74 75 91 54',ink,5.8)
  line('M-9 10Q10 41 58 74L75 79M57 87Q74 75 91 54','#bd7738',3.4)
  line('M6 29Q23 50 58 73M65 81L89 55','#fcd380',1.12)
  oval(63,79,5,4,'#703822');line('M59 78L63 82M62 76L66 80','#f6b55e',1.4)
 }
 const phase=PI*2*(t-.02)/1.52
 function stride(q:number){
  const f=(q/(2*PI)%1+1)%1
  return [f<.6?17-34*f/.6:-17+34*smooth((f-.6)/.4),f<.6?0:13*sin(PI*(f-.6)/.4)]
 }
 function walk(){
  const bob=2.8*cos(phase*2),nod=4*sin(phase+.3)
  function leg(x:number,q:number,fore:boolean,far:boolean){
   const [a,b]=stride(q),k=a*.45+(fore?b*.75:-b*.88),y=-b
   scope(x,0,1,0,()=>{
    p(`M-22 -108Q-25 -89 ${k-10} -52L${a-6} ${y-14}L${a+6} ${y-12}L${k+9} -50Q${k+9} -61 ${k+13} -70L24 -112Z`,far?'#442323':grad(-99,-8,'#9a4120','#6b2b20','#382023'),ink,2)
    p(`M${a-7} ${y-16}l13 1 9 12 -2 3h-22Z`,ink)
    if(!far)line(`M${a+6} ${y-17}L${k+9} -52L${k+10} -61`,'#e08739',1.9)
    oval(a,y+1,17,2,'#402427b0')
    const splash=((q/(2*PI)%1+1)%1)
    if(splash<.22){
     const m=splash/.22
     oval(a-10*m,0,8+29*m,1.6*(1-m),'#ffcc78')
     for(let j=0;j<6;j++)oval(a+m*(j*11-30),-sin(m*PI)*(3+8*abs(cos(37*j))),1.3,1.7,'#ffe0a2')
    }
   })
  }
  leg(66,phase+PI,false,true);leg(236,phase+PI*.45,true,true)
  scope(0,bob,1,0,()=>{
   const tx=-28+18*sin(phase*.53),ty=-33+8*cos(phase*.83)
   line(`M28 -156Q-9 -160 -7 -111Q-8 -66 ${tx} ${ty}`,'#49231c',5.8)
   p(`M${tx} ${ty-13}q-19 17 -9 30q4 -4 12 -7l3 -17Z`,ink)
   p('M7 -140Q23 -175 66 -165Q137 -153 189 -168Q225 -191 249 -160L289 -145L266 -77Q244 -65 220 -73Q154 -47 92 -70L32 -80Q0 -97 7 -140Z',grad(-172,-57,'#d57629','#a24a1f','#74301d','#42211e'),ink,2.6)
   p('M21 -149Q53 -166 89 -152L178 -159L156 -146L170 -143L103 -137L69 -143L54 -135Z','#e48a31')
   p('M72 -126Q89 -74 184 -84L159 -75L110 -71L70 -80L53 -90Z','#5b281f')
   line('M9 -141Q21 -172 66 -165Q145 -153 189 -168Q214 -183 231 -174L246 -160L280 -148','#ffca60',3.2)
   for(let i=0;i<8;i++)line(`M${87+12*i} -139q-9 29 5 43`,'#63281e73',1.7)
   line('M15 -120Q32 -144 61 -117M197 -148Q175 -119 198 -95M230 -100L255 -83','#6c2b1d',3)
   p('M230 -155L258 -161L280 -149L278 -98L259 -78L245 -89L256 -92L237 -112Z','#87381d')
  })
  leg(41,phase,false,false);leg(207,phase+PI*1.45,true,false)
  p('M17 -111L25 -133Q59 -149 72 -113L57 -80L32 -70Z','#984020')
  line('M34 -138Q95 -136 55 -77M191 -136Q184 -102 203 -81','#60271f',2.6)
  line('M-94 -23L30 -83L227 -163','#3c2420',9)
  line('M-94 -25L30 -85L227 -165','#e19a48',2.5)
  line('M-91 -7Q-77 -71 -130 -118L-155 -122','#3a2422',10)
  line('M-96 -10Q-80 -70 -132 -116L-155 -120','#d89045',2.4)
  p('M-125 -11L-100 -17L-48 -1L-55 3L-108 1Z',ink)
  scope(274,-139+bob+nod,.82,.07+.065*sin(phase),()=>oxFace(pow(Math.max(0,cos(t*2.67+1)),140),.08*sin(t*5),.5))
  line('M218 -174Q229 -171 235 -147Q249 -109 220 -72','#37201b',12)
  line('M215 -177Q225 -176 232 -149L239 -131','#e88a39',3)
  line('M212 -170L232 -177M218 -162L236 -168M225 -155L237 -160','#ffcf7a',2.5)
  scope(242,-82,1,.18*sin(phase*2),()=>{
   p('M-4 0H5L10 14H-10Z','#cd802c',ink,1.5);stroke(-8,11,8,11,'#ffdd85',2);oval(0,16,3,3,ink)
  })
  // 牵绳随步伐松紧，犁柄在手下摆动。
  line(`M-110 ${-143+bob}Q47 ${-89+nod} 225 -160`,'#35231f',2.5)
  scope(-205,0,1,0,()=>{
   function foot(q:number,far:boolean){
    let [a,b]=stride(q)
    a*=1.27
    const k=a*.55+b,x=a+2,y=-b
    p(`M-20 -96L${k-12} -54L${x-8} ${y-12}L${x+6} ${y-12}L${k+15} -49L16 -85Z`,far?'#573129':'#994a2c',ink,2)
    p(`M-26 -103L${k-19} -39L${k+17} -38L${k+21} -54L25 -100Z`,far?'#171b21':'#27303a',ink,2)
    stroke(k-17,-41,k+15,-40,far?'#494044':'#716258',7)
    p(`M${x-9} ${y-16}l15 2 15 9 1 5h-32Z`,'#211b1b')
    stroke(x-9,y-2,x+20,y-2,'#b58756',2)
   }
   foot(phase+.5,true);foot(phase+PI+.5,false)
   scope(0,bob,1,0,()=>{
    p('M21 -182L55 -174L74 -150L97 -151L100 -134L68 -129L44 -141Z','#26303b',ink,2)
    oval(98,-143,8,10,'#ac542d',.4)
    scope(33,-205,.51,.11+.05*sin(phase),()=>elder(0,(1+sin(14*t))*.5))
    p('M-38 -86L-31 -143Q-24 -188 16 -194L37 -181L43 -152L23 -98L27 -84L8 -89L-1 -84Z',grad(-182,-83,'#3d4850','#24313d','#191e29'),ink,2.5)
    p('M-28 -151Q-16 -181 8 -185L-5 -161L-1 -151L-19 -135L-10 -112L-27 -120Z','#566066')
    line('M-30 -151Q-20 -187 15 -194L35 -181L36 -170','#fcb35c',2.7)
    p('M14 -184Q34 -183 42 -155L50 -135L72 -128L65 -106L26 -116L5 -154Z','#32404c',ink,2)
    line('M16 -171L32 -137L23 -144L34 -124L51 -118M3 -118L-16 -105','#1a222d',3)
    stroke(63,-128,56,-111,'#7b7564',9)
    p('M68 -127L84 -127L90 -120L88 -113L81 -110L72 -114L62 -113Z','#bd6636',ink,1.5)
    line('M69 -126L83 -127L89 -120','#ffbb67',2)
    line('M0 -185L26 -177L39 -186M-29 -101L2 -95','#897968',1.7)
    p('M-26 -131L-11 -135L-8 -120L-23 -118Z','#555961',ink,1)
   })
  })
 }
 function field(){
  const z=1.01+.07*smooth(u/cut)
  scope(640,395,z,0,()=>{
   c.translate(-640,-395)
   sky();birds()
   scope(-5*u,0,1,0,village);scope(-8*u,0,1,0,paddies)
   const x=513+29.3*u,y=514-1.16*u
   oval(x+70,y,339,10,'#351b20a8')
   // 水面倒影逐条折射，波纹与蹄印向外扩散。
   const reflection=document.createElement('canvas');reflection.width=1050;reflection.height=390
   const orig=c;c=reflection.getContext('2d')!;c.scale(1.55,1.55);c.translate(266,244);c.lineCap='round';c.lineJoin='round';walk();c=orig
   c.save();c.translate(x,y);c.scale(1,-.68)
   for(let j=0;j<240;j+=3){
    c.globalAlpha=.42*(1-j/260)
    c.drawImage(reflection,0,(241-j)*1.55,1050,4.65,-266+(2+j/17)*sin(j*2.77+t*4),-3-j,1050/1.55,3)
   }
   c.restore()
   scope(x,y,1,0,walk)
   for(let j=0;j<89;j++){
    let xx=x+r()*700-300,yy=y+4+r()**2*84
    oval(xx+6*sin(t*3+j),yy,1+r()*11,.3+r()*.9,j%3?'#ed92575e':'#ffdb8b9c')
   }
   scope(-u*22,4,1,0,grasses)
  })
 }
 function portrait(){
  const touch=smooth((u-.43)/1.25),rest=smooth((u-1.54)/1.26),rub=sin((u-1.8)*3.3)*rest
  const breathe=sin(u*2.9),z=1+.049*smooth(u/4.65)
  const bx=1056-47*touch-13*rest+3*breathe,by=230+6*touch+7*rest+4*breathe
  scope(640,324,z,0,()=>{
   c.translate(-640,-324)
   sky()
   c.save();c.globalAlpha=.58;village();paddies();c.restore()
   halo(605,370,395,'#ffcc72df')
   for(let k=0;k<55;k++){
    const x=r()*1450-40+u*6,y=r()*680+55+sin(k+t)*11
    oval(x,y,r()*6+1,1+r()*4,'#fff3a85a')
   }
   // 牛顺着抚摸的方向压低额头，眨眼，耳朵抖动。
   p('M970 247Q1148 89 1420 100V817H727Q894 686 900 437Z',grad(105,695,'#c06829','#72311f','#331d21'),ink,5)
   p('M1065 492Q1181 366 1383 316V735H847L988 577Z','#542622')
   for(let j=0;j<6;j++)line(`M${903+j*24} 675q152 -35 225 -195`,'#33192094',4)
   scope(bx,by,3.25,.08-.14*rest,()=>{
    c.scale(-1,1)
    oxFace(Math.exp(-((u-2.39)**2)/.029)+.88*smooth((u-3.86)/.74),-.09+.07*sin(u*3)+.33*sin(16*u)*Math.exp(-((u-3.1)**2)/.12),1.2*breathe)
   })
   // 粗布短褂、领口和抬起的袖筒。
   scope(327+14*touch,267+6*rest+2*breathe,3.48,.045+.088*rest,()=>{
    elder(Math.exp(-((u-.74)**2)/.019)+.85*Math.exp(-((u-3.91)**2)/.26),.07)
   })
   p('M-96 439Q51 382 156 346L284 475L357 430L383 510L343 795H-80Z',grad(384,737,'#4d5553','#283946','#14212e'),ink,5)
   p('M-82 484Q49 397 143 386L169 426L93 442L115 455L32 465L0 526Z','#64706b')
   p('M97 376L142 336Q210 417 302 462L321 516Q190 470 97 376Z','#394452',ink,4)
   line('M114 362Q193 442 310 493M341 454L366 511','#c99e67',4)
   line('M-55 443Q54 377 102 371L143 334','#ffcf70',7)
   let hx=570+186*touch-22*rest+rub*8,hy=500-206*touch+27*rest+rub*17
   const rot=-.27+.35*touch-.1*rub
   const handX=(a:number,b:number)=>hx+1.2*(a*cos(rot)-b*sin(rot)),handY=(a:number,b:number)=>hy+1.2*(a*sin(rot)+b*cos(rot))
   const ex=461+19*touch,ey=679-71*touch+12*rub
   p(`M${ex-66} ${ey-42}Q${hx-100} ${hy+109} ${handX(-54,52)} ${handY(-54,52)}L${handX(-3,65)} ${handY(-3,65)}Q${hx-39} ${hy+160} ${ex+48} ${ey+43}Z`,grad(hy,ey,'#ca6837','#763626','#492626'),ink,4)
   line(`M${ex-60} ${ey-42}Q${hx-97} ${hy+109} ${handX(-54,52)} ${handY(-54,52)}`,'#ffc666',6)
   scope(hx,hy,1.2,rot,()=>{
    p('M-54 52Q-33 17 -40 -16L-42 -64Q-36 -80 -27 -65L-20 -34L-11 -91Q-8 -108 2 -104Q8 -101 6 -87L4 -56L15 -102Q21 -117 30 -109Q35 -106 31 -89L23 -55L37 -87Q44 -102 52 -95Q58 -91 51 -72L38 -36L51 -56Q61 -69 66 -58L65 -51L45 -3Q37 19 12 41L-3 65',grad(-109,56,'#e59755','#c06635','#8c4129'),dark,3.3)
    line('M-52 52L-4 65','#8c4129',6)
    p('M-34 -5L-20 -21L-14 -4L-6 -23L-4 6L16 -15L11 6L35 -10L24 16L0 35L-26 33Z','#a94d2b')
    line('M-53 50Q-33 17 -40 -16L-42 -64Q-36 -80 -27 -65M-19 -36L-10 -92Q-8 -104 0 -104M6 -67L15 -102Q19 -113 27 -111M31 -72L39 -90M44 -43L56 -60','#ffcd79',3.4)
    line('M-19 -31Q-20 -13 -26 4M4 -56L-5 -31L-6 -12M23 -55L12 -25L7 -6M38 -36L26 -13M-17 11L-25 28M-10 18L-14 35M-5 -76L3 -74M15 -81L25 -78M34 -70L43 -67M-39 -44L-30 -45M-6 -42L1 -40M15 -36L23 -33','#843924',1.8)
   })
   p(`M76 531Q120 418 217 469Q316 511 ${ex-65} ${ey-83}L${ex+32} ${ey-123}L${ex+117} ${ey-36}Q${ex+128} ${ey+46} 441 736L323 794H38Z`,grad(453,745,'#536366','#324551','#182432'),ink,5)
   p(`M${ex-56} ${ey-86}l80 -63q76 22 112 111l-73 68Q${ex+20} ${ey-51} ${ex-56} ${ey-86}`,'#686d64',ink,4)
   line(`M${ex-30} ${ey-91}q52 30 110 97M${ex-65} ${ey-83}l90 -67`,'#d6a063',5)
   line(`M101 499Q167 432 257 495L${ex-71} ${ey-81}`,'#f4b45e',5)
   line('M179 501L341 622L280 548M355 600L408 634L401 600M93 618L227 660L159 616','#1d2e3c',9)
   halo(587,198,208,'#ffda6b48')
  })
 }
 function legend(){
  c.save()
  c.globalAlpha=1-smooth((t-4.4)/.65)
  c.fillStyle='#372322';c.textAlign='center';c.textBaseline='middle';c.font='bold 82px KaiTi, STKaiti, serif'
  c.fillText('活',106,98);c.fillText('着',103,174)
  p('M151 164L177 163L178 210L151 211Z','#ad3220')
  c.fillStyle='#ffe4a5';c.font='20px KaiTi,serif';c.fillText('余',164,177);c.fillText('华',164,198)
  c.restore()
 }
 // 第三镜：五张面孔在同一片暖光里显影。
 const namesAt=[11.42,12.18,12.94,13.69,14.45]
 function familyFace(i:number,v:number){
  const woman=i<2, child=i===2||i===4, hair='#2b2123'
  const blink=Math.exp(-((v-1.7-i*.11)**2)/.009)
  const coat=['#567271','#ad4940','#857451','#4a5051','#b37433'][i]
  const shade=['#233f45','#792e30','#58422e','#263139','#813b25'][i]
  const skin=['#e9945d','#f7af72','#e08b4c','#c16a3e','#f4a354'][i]
  // 发髻、双辫、平头与小孩的桃形发分别刻画。
  if(!i){oval(36,-14,27,32,hair);line('M41 -41Q61 -38 62 -15','#ffcd7f',2)}
  if(i===1)for(const k of [-1,1])scope(35*k,10,1,k*.07+.05*sin(v*3),()=>{
   for(let j=0;j<10;j++)oval(0,j*9,9-j*.29,9,hair,.4*(j%2?1:-1))
   p('M0 76L-14 70L-10 88L0 82L9 91L13 74Z','#cc3827')
  })
  if(!child)oval(0,-15,49,56,hair)
  p('M-22 30L-24 58L-65 73Q-85 80 -94 157L-106 233H96L82 104Q78 79 60 70L22 54L20 24Z',grad(47,207,coat,shade),ink,2)
  p('M-19 22L-19 51L-5 67L17 52L18 21Z','#96482e')
  p('M-29 48L-2 62L23 45L31 57L1 77L-30 60Z',child?'#e6c08a':shade,ink,1.8)
  line('M-25 51L-2 65L24 48M-71 87L-57 125L-59 153M62 91L49 139',child?'#ffe3a4':'#ebbc7799',1.8)
  line(woman?'M0 75Q23 98 55 94L61 190':'M1 74L1 192',ink,1.6)
  for(let j=0;j<4;j++){
   let x=woman?j*8+7:0,y=woman?81+j*5:84+j*26
   if(!woman||j===0||j===3){stroke(x-8,y,x+7,y,'#302329',3);oval(x+3,y,3,2.6,'#e7b566')}
  }
  if(i===0||i===1)for(let j=0;j<25;j++){
   const x=(j%6)*21-52+(j%2)*3,y=103+Math.floor(j/6)*21
   for(let k=0;k<4;k++)oval(x+3*cos(k*1.57),y+3*sin(k*1.57),1.5,1.5,'#ffe2a64a')
  }
  scope(0,-1+1.5*sin(v*2+i),child?1.03:.97,-.12+.025*sin(v*2+i),()=>{
   oval(40,2,11,14,skin);oval(-42,2,10,14,skin)
   p('M-45 -26Q-42 -57 3 -57Q49 -56 43 -9L40 13Q32 36 10 46L-8 47Q-37 37 -42 13Z',skin,ink,2)
   p('M13 -48Q37 -36 28 -16L33 4L25 5L22 23L10 34L-8 46L12 45L37 24L44 -10L41 -44Z','#993d264d')
   p('M-43 -28Q-27 -64 4 -57L-11 -42L-23 -22L-30 5L-40 15Z','#ffd89375')
   if(woman){
    p(i===0?'M-44 3Q-59 -56 -17 -64Q36 -79 50 -31L43 15L33 -8Q15 -12 -12 -46Q-17 -27 -39 -17Z':'M-44 7Q-61 -61 -9 -63Q41 -71 47 -28L42 11L29 -20L1 -27L7 -19L-21 -23L-17 -18L-37 -20Z',hair)
    line(i===0?'M-46 -25Q-42 -50 -19 -56M-5 -53Q8 -31 35 -21':'M-44 -27Q-37 -60 -2 -59M3 -57Q23 -51 35 -32','#825441',2.4)
    if(!i)line('M-40 -18Q-22 -26 -18 -44M3 -51Q19 -32 35 -27','#d2ae79',1.3)
   }else if(i===4){
    p('M-40 -31Q-37 -56 -13 -61L-19 -67L2 -63L0 -70Q21 -63 27 -46L0 -40L-6 -28L-22 -36Z',hair)
   }else{
    p(i===3?'M-43 -6L-52 -36L-46 -35L-46 -51L-30 -48L-15 -63L-7 -58L12 -65L38 -53L40 -47L51 -36L42 6L29 -28L22 -23L13 -32L-4 -26L-6 -30L-33 -26Z':'M-44 -5L-50 -31Q-47 -53 -18 -61L-25 -65Q3 -69 15 -56L24 -63L43 -46L46 -25L39 -4L31 -32L23 -26L8 -35L-5 -27L-5 -35L-31 -28Z',hair)
    line('M-39 -41L-30 -49L-32 -46L-14 -53M-6 -53L5 -50','#875c46',2)
   }
   for(const x of [-24,13]){
    scope(x,-1,1,.02,()=>{
     line('M-10 -10Q-2 -16 10 -11','#502c22',i===3?4:2.5)
     c.scale(1,1-.94*blink)
     p('M-10 0Q-2 -7 10 0Q-1 5 -10 0','#fff0c1')
     oval(-2,-.5,3.9,4.1,ink);oval(-3.3,-2,.94,.94,'#fff5c5')
     line('M-10 0Q-3 -6 10 0',ink,2)
    })
    oval(x,12,9,4,'#c74b353e')
   }
   p('M-8 -7L-14 11L-4 14L0 11L-7 9Z','#aa5030')
   line('M-18 22Q-6 27 9 21',woman?'#9e3029':'#662d23',2.2)
   line('M-11 28L-4 29','#ffdd9d',1.7)
   if(child)p('M-18 22Q-5 27 9 21Q-6 38 -18 22','#853226')
   if(!i)line('M-28 10L-34 8M14 8L26 5M-21 14L-26 22M8 14L15 21','#ac5637',1.2)
   line('M-46 -19Q-45 -54 -19 -60','#ffe7a2',2)
  })
 }
 function memories(){
  const a=t-10, fade=smooth((a-5.1)/.83)
  const call=namesAt.reduce((m,b)=>Math.max(m,Math.exp(-((t-b-.19)**2)/.045)*(.63+.37*sin(t*19))),0)
  sky();village();paddies()
  rect(0,0,1280,720,grad(0,720,'#61283647','#f3974055','#371c29a8'))
  halo(822,264,584,'#ffe497eb')
  // 人物的大合影从淡金色薄雾中浮现，按前后遮挡次序绘制。
  scope(819,344,1+.045*smooth(a/5),0,()=>{
   c.translate(-819,-344)
   const positions=[[550,228,1.27],[778,196,1.26],[659,366,1.06],[1024,216,1.34],[921,400,.92]]
   for(const i of [3,1,0,2,4]){
    const v=t-namesAt[i],f=smooth((v+.09)/.56)*(1-fade)
    if(!f)continue
    const [x,y,z]=positions[i]
    c.save();c.globalAlpha=.9*f
    halo(x,y,194,'#ffeba877')
    scope(x+22*(1-f),y+29*(1-f),z,0,()=>familyFace(i,v))
    c.restore()
   }
  })
  rect(0,381,1280,335,grad(381,620,'#ffca7000','#f5ab5f99','#9b4834f5','#452433'))
  for(let i=0;i<46;i++){
   const x=395+i*22+sin(t+i)*25,y=550+42*sin(i*3.1+t*.7)
   oval(x,y,94,10,'#f9bb6415',-.09)
  }
  // 福贵昂起头，喊声间略作停顿。
  scope(205-17*a/6,325+3*sin(a*3),2.98+.07*a/6,-.08-call*.065+.13*fade,()=>elder(.93*Math.exp(-((a-4.96)**2)/.075),call*1.65))
  p('M-55 468Q19 422 93 401L232 510L272 475L340 574L396 762H-52Z',grad(442,707,'#4b5960','#1c2c3c','#101a24'),ink,5)
  p('M-47 471L86 422L230 523L125 492L24 536L65 493Z','#64716b')
  p('M47 428L86 396L233 494L278 470L301 509L250 552L185 535Z','#343947',ink,4)
  line('M57 419L187 516L243 538L282 496M-8 449L64 418','#f6b865',4)
  line('M-5 543Q118 495 220 611L142 588L204 657M287 572L314 652','#223142',9)
  halo(427,347,184,'#ffbd5e47')
  if(fade>0)rect(0,0,1280,720,'rgba(255,216,136,'+fade*.42+')')
 }
 // 第四镜：层层田埂和柳梢拉开距离，只剩田中一人一牛。
 function willows(x:number,y:number,z:number){
  scope(x,y,z,0,()=>{
   p('M-140 -140L85 -75Q154 15 381 15Q247 48 91 3L130 38L201 97L117 60L-19 22L-120 40Z','#2f2929')
   for(let j=0;j<72;j++){
    const xx=-75+8*j,yy=-55+43*sin(j*.062),h=(272+r()*164)*(1-j/87),d=42*sin(t*1.64+j*.045)+44
    const col=['#30272a','#4e3827','#6a4225','#3d3024'][j%4]
    line(`M${xx} ${yy}q-13 ${h*.56} ${d} ${h}`,col,1.4)
    for(let k=0;k<17;k++){
     const f=k/17+r()*.04,px=xx-26*f*(1-f)+d*f*f,py=yy+h*(1.12*f-.12*f*f)
     scope(px,py,.58+r()*.71,(k%2?.35:-.48)-d*.005,()=>{
      p('M0 0Q-9 14 2 40Q8 12 0 0Z',col)
      if(k%4===0)stroke(2,7,2,28,'#df9c4f88',.85)
     })
    }
   }
  })
 }
 function egret(v:number){
  const x=1360-1610*v,y=346-223*v-61*sin(v*PI),a=sin(11.6*v+1.1)
  scope(x,y,1.17-.79*v,.09,()=>{
   p(`M12 2Q40 ${-52*a} 110 ${-85*a-11}L95 ${-56*a}L67 ${-40*a+7}L21 11Z`,'#c8976b','#885639',1)
   line('M20 5L69 13L108 11M19 6L77 17L106 18','#57382a',2.1)
   p('M-62 -9L-41 -15Q-30 -19 -23 -7Q-14 -14 12 -9L50 5L22 10Q-5 17 -29 1Q-38 -10 -44 -8Z','#fff5c3','#be7f50',1.3)
   p('M-78 -7L-43 -14L-46 -9Z','#a25027');oval(-39,-12,1.8,1.8,ink)
   p(`M-14 -4Q-28 ${-72*a} 39 ${-88*a}Q70 ${-105*a} 99 ${-121*a}L80 ${-92*a}L94 ${-93*a}L69 ${-74*a}L78 ${-73*a}L48 ${-47*a}L39 ${-28*a}Q21 12 -14 -4Z`,grad(-91,41,'#ffedb4','#fff7d8','#d9a470'),'#cd8950',1.3)
   for(let i=0;i<4;i++)stroke(20+i*5,-a*(24+i*11),50+i*10,-a*(55+i*13),'#c88b5877',1.4)
  })
 }
 function emptyFields(){
  const v=(t-479/30)/(137/30),f=1-(1-v)**2
  scope(640,396,1.49-.49*f,0,()=>{
   c.translate(-640,-396)
   rect(-200,-200,1750,1000,grad(-20,339,'#89676c','#f1a266','#ffe09b','#f4a057'))
   halo(749,151,362,'#ffdf8eeb');oval(749,145,53,53,'#ffefb5')
   for(let i=0;i<4;i++){
    let path='M-120 285'
    for(let j=-120;j<=1460;j+=6){
     const h=131+i*31+27*sin(j*.008+i*.71)+11*cos(j*.024+i)+4*sin(j*.05)+r()*4+26*Math.exp(-((j-750)**2)/69000)
     path+='L'+j+' '+h
    }
    p(path+'V320H-120Z',grad(115+i*31,261+i*22,['#c87756','#ae6751','#815054','#594247'][i],'#e9a360'))
   }
   for(let i=0;i<70;i++){
    let x=i*20-30
    if(i%9<3)cottage(x,257,.23+r()*.33)
    else tree(x,259,13+r()*33,'#674036','#a15331')
   }
   rect(-100,256,1500,565,grad(255,735,'#e89850','#fbc874','#d48248','#94504a','#422d3c'))
   halo(746,243,188,'#ffd474b6')
   for(let i=0;i<1600;i++){
    const x=r()*1450-70,y=257+480*r()**1.62
    const d=abs(x-749)<(y-105)*r()*.46
    oval(x+sin(t*4+i)*5,y,r()*20+.6,.22+r()*(y/570),d?'#fff4a5bb':i%4?'#ffcd7957':'#67424853')
   }
   const dykes=[
    'M-60 276Q554 254 1360 268L1360 273Q577 264 -60 279Z',
    'M-60 337Q298 293 1399 284L1399 293Q225 304 -60 349Z',
    'M-40 286Q280 281 503 309L432 312Q252 290 -40 292Z',
    'M1390 306Q456 308 -50 398L-50 415Q528 318 1390 315Z',
    'M192 366Q606 396 1380 339L1380 352Q710 408 123 374Z',
    'M-93 504Q586 386 1396 409L1396 432Q565 401 -93 533Z',
    'M-69 608Q35 480 303 442L345 442Q66 507 -58 659Z',
    'M-50 671Q419 476 1330 497V526Q366 522 -50 711Z',
    'M1362 640Q950 486 876 425L915 425Q1046 505 1362 581Z',
    'M162 773Q860 523 1360 696V766Q819 604 338 777Z'
   ]
   dykes.forEach((d,i)=>p(d,grad(265,690,'#a66934','#623731','#34252c'),'#ffcb6d88',i*.28+.4))
   for(let i=0;i<590;i++){
    const x=r()*1440-67,y=490-.285*x+.000162*x*x
    stroke(x,y,x+r()*5,y-r()*6,'#76401ec4',.5+r())
   }
   const x=568+58*v,y=431-v*4
   oval(x+30,y,152,5,'#65312584')
   scope(x,y,.465,0,walk)
   c.save();c.globalAlpha=.34;c.translate(x,y+7);c.scale(.465,-.32);walk();c.restore()
   for(let j=0;j<54;j++)oval(470+r()*309,439+r()*64,3+18*r(),.8,'#ffb9599c')
  })
  scope(-84-42*f,50,1.07,0,grasses)
  willows(-172+141*f,-78+59*f,1.12)
  c.save();c.translate(1394-50*f,-133+71*f);c.scale(-1,1);willows(0,0,.84);c.restore()
  egret(v)
  rect(0,0,1280,720,'rgba(255,216,136,'+(.42*(1-smooth(v*7)))+')')
  const grey=smooth((v-.82)/.18)
  rect(0,0,1280,720,'rgba(47,64,71,'+(.46*grey)+')')
 }
 function chrysanthemum(x:number,y:number,z:number){
  scope(x,y,z,.1*sin(t*2+x),()=>{
   line('M-7 48Q3 18 0 0','#6b7549',2)
   p('M-4 37Q-31 29 -27 14Q-13 18 -4 37M-1 24Q9 5 18 7L10 20Z','#868446')
   for(let j=0;j<19;j++){
    const a=j*PI*2/19,d=j%2?7:10
    oval(d*cos(a),d*sin(a),9,2.8,j%3?'#f5e8b5':'#b9ae80',a)
   }
   oval(0,0,6,6,'#cb8831');oval(-1,-2,4,3,'#ffd575')
  })
 }
 function grave(x:number,y:number,z:number,i:number){
  scope(x,y,z,(i-2)*.018,()=>{
   oval(0,0,161,15,'#192329b4')
   p('M-160 -2Q-128 -23 -116 -51Q-89 -97 -41 -100Q-13 -121 50 -100Q95 -92 119 -47Q132 -17 165 1Q14 20 -160 -2Z',grad(-109,8,'#85734a','#694c35','#382f2b','#28252a'))
   p('M-156 -6Q-109 -31 -116 -54Q-74 -115 -28 -105Q36 -126 88 -83L32 -98L53 -84L-24 -89L-14 -80L-94 -51Z','#a3844a')
   for(let j=0;j<135;j++){
    const a=r()*2-1,h=(1-a*a)*94,b=149*a,k=-r()*h
    oval(b,k,r()*10+.7,1+r()*2,j%3?'#29232268':'#ecb06651',a*.41)
    if(j<69)stroke(b,-h,b+(r()-.5)*15+4*sin(3*t+i),-h-r()*21,'#887a40',1.4)
   }
   scope(-5,7,1,.026*(i-2),()=>{
    p('M-28 0L-28 -121L-21 -143L-16 -136L-12 -148L22 -145L29 -135L27 -1Z','#412f28','#241e23',2)
    p('M-27 -2L-28 -128L-22 -143L-18 -139L-11 -148L20 -144L19 -2Z',grad(-147,3,'#d3a363','#9a673e','#63402e'))
    line('M-27 -3L-27 -125L-21 -142M-9 -147L18 -144','#ffda8c',2.6)
    for(let j=0;j<13;j++){
     const xx=-24+r()*41,yy=-129+r()*84
     stroke(xx,yy,xx+r()*2,yy+r()*45,'#59342775',.5+r()*1.3)
    }
    // 木牌上的人名与上一镜逐个对应。
    c.fillStyle='#372526';c.font='bold 28px KaiTi, serif';c.textAlign='center'
    const name=['家珍','凤霞','有庆','二喜','苦根'][i]
    c.fillText(name[0],-4,-91);c.fillText(name[1],-4,-56)
   })
   for(let j=0;j<6;j++)chrysanthemum(28+r()*38,-6-r()*27,.37+r()*.42)
   for(let j=0;j<43;j++){
    const xx=(r()-.5)*297,yy=r()*13
    stroke(xx,yy,xx+sin(t*2+xx)*7,yy-r()*14,'#59603c',1.8)
   }
  })
 }
 function burial(){
  const v=(t-616/30)/(137/30),z=1.07-.065*smooth(v)
  scope(640,365,z,0,()=>{
   c.translate(-640,-365)
   rect(-125,-55,1600,845,grad(0,410,'#415363','#868681','#ffc074','#d59453'))
   halo(923,213,388,'#ffd47fba');oval(923,213,54,54,'#ffe4a5')
   for(let i=0;i<4;i++){
    let d='M-100 460'
    for(let x=-100;x<1450;x+=7)d+='L'+x+' '+(135+i*57+44*sin(x*.007+i)+18*cos(x*.013-i)+r()*5)
    p(d+'V505H-100Z',grad(140+i*37,370+i*44,['#6c6964','#585955','#40494c','#283942'][i],'#a08a66'))
   }
   for(let j=0;j<75;j++){
    const x=-25+j*18,h=47+r()*138*(.3+abs(x-800)/570)
    const col=j%3?'#273b3b':'#354442'
    p(`M${x-26} 340l18 ${-h*.67} 10 ${-h*.33} 18 ${h}Z`,col)
    for(let k=0;k<32;k++){
     const q=r(),b=340-h*q
     oval(x+5*sin(j+q),b,(1-q)*21+3,3+r()*8,col,.25*sin(j+k))
    }
   }
   halo(924,234,295,'#ffe5aa65')
   p('M-90 318Q272 350 730 312Q1023 292 1400 340V817H-90Z',grad(296,726,'#776440','#47402d','#24282a','#121c26'))
   for(let j=0;j<730;j++){
    let x=1370*r(),y=337+r()*390
    stroke(x,y,x+8*r(),y-19*r(),j%4?'#25272478':'#c297524f',1+r()*2)
   }
   grave(492,346,.86,0);grave(773,330,.91,1);grave(1074,342,.92,2)
   grave(650,491,1.08,3);grave(1018,482,1.13,4)
   // 以手握处和锹头为约束，推铲、扬土、停顿。
   const beat=t-616/30
   const lift=smooth((beat-1.27)/.91),tip=smooth((beat-2.19)/.48),back=smooth((beat-2.96)/1.14)
   const bend=smooth(beat/.9)-lift*.86+back*.55
   const sx=221+bend*44,sy=344+bend*40
   const ax=sx+18+lift*2,ay=sy-10+tip*32
   const bx=446+97*lift+26*tip-104*back,by=548+19*bend-129*lift-4*tip+119*back
   const angle=Math.atan2(by-ay,bx-ax)
   oval(273,597,234,24,'#151820a6')
   p('M80 551L241 467L311 483L349 555L321 585L205 607L50 599Z','#1f2631',ink,5)
   p('M68 555L-1 573L-6 612L119 597L151 573Z','#17191c')
   line('M-7 609L121 593M294 514Q337 532 316 567L206 587','#777067',5)
   p(`M63 529Q107 313 ${sx-45} ${sy-33}L${sx+30} ${sy-32}L${sx+60} ${sy+25}L257 521L227 552L127 543Z`,grad(307,548,'#53666a','#2f4049','#182632'),ink,4)
   line(`M76 475Q118 302 ${sx-33} ${sy-34}L${sx+23} ${sy-34}`,'#ffc877',5)
   line('M101 466L156 483L131 452L171 467M113 519L189 525M210 514L257 469','#182633',5)
   scope(sx+52,sy-76,1.48,.25+.33*bend+.13*back,()=>elder(.85,0))
   p(`M${sx-60} ${sy-23}l56 -36 66 48 -12 30Z`,'#36404a',ink,3)
   const middle=(n:number)=>[ax+(bx-ax)*n,ay+(by-ay)*n]
   const [x1,y1]=middle(.67),[x2,y2]=middle(.22)
   line(`M${sx+16} ${sy+12}L${sx+59} ${sy+77}L${x1} ${y1}`,'#202d35',44)
   stroke(x1-42,y1+6,x1,y1,'#a55b35',25)
   stroke(ax-44*cos(angle),ay-44*sin(angle),bx,by,'#261d22',15)
   stroke(ax-45*cos(angle),ay-45*sin(angle),bx,by,'#aa6b36',9)
   stroke(ax-45*cos(angle),ay-45*sin(angle)-3,bx,by-3,'#f3bd64',2)
   scope(bx,by,1,angle+.37*tip,()=>{
    p('M-23 -6L-6 -29L50 -27Q75 1 51 31L-7 25L-24 6Z',grad(-29,31,'#a1987b','#645a4b','#342d2b'),ink,3)
    line('M50 -27Q75 1 51 31M-23 -6L-7 -27','#d9b97c',3.2)
    if(lift>0&&tip<1)oval(27,-20,31*(1-tip),18*(1-tip),'#513524')
   })
   for(let i=0;i<83;i++){
    let k=(beat-2.24-r()*.25)/.66,dx=118*r()
    const rw=2+6*r(),rh=1+r()*4
    if(k>0&&k<1)oval(577+dx*k,446+88*k*k-51*k,rw,rh,'#583722',i+5*k)
   }
   for(const [xx,yy] of [[x1,y1],[x2,y2]]){
    scope(xx,yy,1,angle,()=>{
     p('M-22 4L-16 -13Q-9 -20 7 -14L19 -8L16 11L10 15L-8 13Z','#a65a36',ink,2.8)
     line('M-10 -12L-9 5M-1 -12L0 6M8 -10L8 6','#5e3325',1.9)
     line('M-18 -8L-9 -15L6 -13','#ffbf6d',2)
    })
   }
   p(`M${sx-55} ${sy-9}Q${sx-18} ${sy-40} ${sx+5} ${sy+6}L${x2-65} ${y2+35}L${x2-19} ${y2-9}L${x2-4} ${y2+21}L${x2-75} ${y2+87}L${sx-72} ${sy+59}Z`,'#384852',ink,3)
   stroke(x2-32,y2+7,x2-11,y2+26,'#787563',13)
   line(`M${sx-62} ${sy+7}l20 46 25 12 -14 -20`,'#23303c',4)
   scope(-55,41,1.08,0,grasses)
   for(let j=0;j<21;j++)chrysanthemum(837+475*r(),568+113*r(),.57+r()*.81)
   for(let j=0;j<56;j++){
    const x=(1430*r()+beat*86)%1430-60,y=(685*r()+beat*51)%698
    oval(x,y,r()*7+2,1+r()*2,'#d6a35595',sin(j+beat*3))
   }
   halo(974,195,214,'#ffd98561')
  })
  const flash=smooth((v-.907)/.093)
  rect(0,0,1280,720,'rgba(255,234,184,'+flash*.8+')')
 }
 // 第六镜：晨光里的徐家。门外是层叠的稻田，扇骨逐根展开。
 function lantern(x:number,y:number,z:number){
  scope(x,y,z,.075*sin(t*2+x),()=>{
   stroke(0,-40,0,35,'#362024',4)
   rect(-23,25,46,18,'#46211d')
   oval(0,90,54,57,'#5b191b')
   oval(0,90,52,55,grad(32,148,'#9c241e','#ed5025','#ba221c','#6b1519'))
   halo(-19,82,45,'#ffac397d')
   for(let i=-2;i<=2;i++)line(`M${i*9} 39Q${i*31} 88 ${i*9} 141`,'#67191b',2)
   line('M-19 41Q-69 89 -21 136M-8 37Q-35 87 -11 142','#ffb056',2.4)
   rect(-24,138,48,15,'#6a281e');rect(-25,139,50,4,'#f6b540')
   stroke(0,152,0,180,'#ffb347',3);oval(0,173,7,8,'#e49731')
   scope(0,179,1,.09*sin(t*4+x),()=>{
    p('M-5 0L6 0L10 54L-13 56Z','#be2a1d')
    for(let i=-2;i<3;i++)stroke(i*2,6,i*5,57,'#f47e29',1)
   })
  })
 }
 function mansion(){
  rect(571,15,800,705,'#e8c58b')
  rect(577,134,565,521,'#542321')
  for(let i=0;i<10;i++){
   const x=603+52*i
   rect(x,166,49,449,grad(158,625,'#54171a','#ad3224','#77201d','#42191c'))
   stroke(x,175,x,618,'#ef7742',2)
   for(let j=0;j<6;j++){
    let y=244+j*63
    oval(x+21,y,6,7,'#4b201c');oval(x+21,y-2,5,5,'#ce872f');oval(x+20,y-4,2,2,'#ffdf80')
   }
  }
  for(const x of [546,1118]){
   rect(x,95,62,539,'#401921');rect(x+6,102,43,515,'#88281c')
   rect(x+9,149,9,465,'#dd5730');rect(x+4,152,43,8,'#cd8034')
   rect(x-7,588,75,61,'#574343');rect(x-14,588,87,13,'#9f8061')
   rect(x-12,606,86,6,'#362c2d')
  }
  for(let i=0;i<4;i++){rect(470-i*50,634+i*26,1010,28,'#624643');rect(470-i*50,632+i*26,1010,10,'#c9ab82')}
  rect(1200,181,126,359,'#452421')
  for(let i=0;i<8;i++)for(let j=0;j<13;j++){
   const x=1211+i*24,y=199+j*25
   p(`M${x} ${y-9}l8 9 -8 10 -8 -10Z`,'#d8a561')
  }
  p('M391 87Q530 82 564 -47H1391V151L567 149L460 131Z','#292631',ink,3)
  for(let j=0;j<45;j++){
   const x=428+24*j,y=134-56*Math.exp(-((x-412)**2)/4900)
   line(`M${x} ${y}q${(780-x)*.16} -27 ${(780-x)*.23} -175`,'#525257',10)
   line(`M${x-4} ${y}q${(780-x)*.16} -27 ${(780-x)*.23} -175`,'#90867a',1.7)
   oval(x,y,11,8,'#161f28');oval(x-2,y-2,7,5,'#63605b')
  }
  p('M376 62Q429 81 475 75L447 91Q523 134 667 134H1370V173L588 171Q449 160 376 62Z','#36242a')
  line('M377 61Q467 143 617 139H1360M464 139L558 159L1119 163','#d38e41',4)
  c.save();c.translate(0,-12);rect(745,83,282,96,'#221b23');rect(752,89,268,83,'#c58132');rect(757,94,258,73,'#2c1b21')
  c.font='bold 56px KaiTi, serif';c.fillStyle='#ffc863';c.textAlign='center';c.fillText('徐 府',887,151)
  for(const x of [773,999])for(const y of [107,152])oval(x,y,4,4,'#ffc863')
  c.restore();lantern(570,152,.97);lantern(1152,152,1.07)
 }
 function youngFace(v:number){
  const blink=Math.exp(-((v-1.4)**2)/.017)+Math.exp(-((v-4.12)**2)/.012)
  p('M-30 19L-27 61L-13 87L33 70L32 10Z','#a65833',ink,2)
  p('M-37 1L18 36L-25 64Z','#703421')
  p('M-50 -38Q-36 -63 5 -61Q52 -50 43 -2Q38 29 18 42L-6 57Q-22 61 -30 52L-46 30L-51 2Z',grad(-53,52,'#f5a758','#e58b51','#bf6237'),ink,1.9)
  p('M-49 -29L-33 -40L-21 -16L-32 -12L-30 1L-41 13L-33 23L-43 32L-52 7Z','#ffcb7c')
  p('M7 -40L35 -22L29 -13L27 6L14 16L6 35L-9 55L28 34L45 2L45 -44Z','#b54e2c88')
  p('M-51 -13L-57 -31L-52 -38Q-74 -58 -41 -69L-49 -73Q-13 -89 17 -72Q63 -69 55 -23L47 10L32 14L29 -18Q22 -22 17 -45Q-5 -28 -39 -37L-47 -30Z',grad(-81,-4,'#352b2d','#161924','#110f15'),ink,2)
  p('M-54 -49Q-35 -79 9 -66L-14 -62L14 -59Q-8 -48 -34 -48L-15 -54Z','#4c4140')
  line('M-56 -46Q-62 -61 -30 -70M-43 -70Q-14 -82 13 -69M17 -49Q-8 -33 -36 -39','#fbbe6a',1.9)
  line('M-37 -60Q-14 -69 6 -66M28 -52Q47 -38 42 -17M34 -56L44 -43','#8f6a50',1.5)
  p('M36 0Q49 -20 53 -4Q56 10 40 19L32 16','#c66e40',dark,1.8)
  line('M39 5Q49 -6 48 1L44 11','#7b3829',1.7)
  for(const x of [-38,2])scope(x,-4,x<0?.84:1,-.04,()=>{
   p('M-16 -9Q-3 -18 15 -16L21 -12Q1 -12 -12 -6Z',ink)
   scope(0,0,1,-.06,()=>{
    c.scale(1,1-.97*blink)
    p('M-13 1Q-3 -6 13 0Q2 7 -13 1','#fff2c9')
    const gaze=-3-2*smooth((v-1.35)/.24)
    oval(gaze,.6,4.8,4.7,ink);oval(gaze-1.5,-1,1.2,1.2,'#fffbea')
   })
   line('M-13 1Q-2 -5 14 -1',ink,2)
   line('M-6 6Q-1 8 6 5','#af512d',1.1)
  })
  p('M-22 -6L-33 16L-25 20L-17 16L-22 11Z','#ffbf71')
  line('M-28 5L-34 15L-26 19M-22 17L-16 16','#833c27',1.5)
  p('M-32 30Q-10 31 4 23Q-14 41 -32 30','#883326')
  line('M-31 29Q-12 32 4 23','#592624',1.5)
  line('M-25 36L-12 36M-49 -26L-50 -4L-45 24L-32 44','#ffd284',1.4)
 }
 function silkFan(open:number){
  const arc=.12+1.88*open,count=22
  const pt=(a:number,d:number):[number,number]=>[sin(a)*d,-cos(a)*d]
  for(let i=0;i<count;i++){
   const a=-arc*.5+arc*i/count,b=a+arc/count
   p(`M${pt(a,87)}L${pt(a,233)}L${pt(b,233)}L${pt(b,87)}Z`,i%2?'#f5d991':'#ffe9b1','#bb8744',.85)
   stroke(0,0,pt(a,96)[0],pt(a,96)[1],'#8f5326',4.2)
   if(i%2===1)stroke(...pt(a,96),...pt(a,226),'#b3834266',1)
  }
  if(open>.35){
   c.save();c.globalAlpha=smooth((open-.35)/.56)
   c.scale(open,1)
   p('M-123 -117L-78 -151L-61 -146L-28 -182L9 -151L43 -170L116 -114L63 -116L27 -129L-4 -116L-33 -126L-80 -112Z','#59645880')
   p('M-96 -106L-53 -126L-27 -114L20 -147L44 -127L62 -132L107 -101L53 -108L24 -103L0 -113L-27 -101Z','#30413fba')
   oval(69,-166,15,15,'#c14924')
   for(let i=0;i<12;i++){let x=-106+i*4;stroke(x,-100,x,-131-15*sin(i),'#3d4740',1.7)}
   c.restore()
  }
  for(const a of [-arc/2,arc/2]){
   const [x,y]=pt(a,237);stroke(0,0,x,y,'#4f281a',9);stroke(0,0,x,y,'#d18a3e',3)
  }
  oval(0,0,8,8,ink);oval(0,0,4,4,'#ffbe48')
 }
 function heir(){
  const v=t-25.1,advance=smooth(v/4.9),open=smooth((v-1.42)/.53)
  scope(725,324,1+.098*advance,0,()=>{
   c.translate(-725,-324)
   rect(-100,-100,1550,930,grad(0,454,'#628991','#d9d6ac','#ffe6a1'))
   halo(163,158,344,'#ffe894d6');oval(165,146,62,62,'#fff6c7')
   for(let i=0;i<3;i++){
    let d='M-100 380'
    for(let x=-100;x<=750;x+=4)d+='L'+x+' '+(188+i*39+31*sin(x*.015+i)+9*cos(x*.035+i)+r()*4)
    p(d+'V418H-100Z',grad(148+i*41,349,['#9eaa84','#6c8870','#4d6652'][i],'#e5c777'))
   }
   for(let i=0;i<24;i++)tree(25*i,330,30+61*r(),'#415438','#839245')
   for(let i=0;i<4;i++)cottage(94+i*70,333,.71+r()*.4)
   rect(-90,330,800,428,grad(330,683,'#f2d05d','#bfa03b','#705c29','#39392c'))
   for(let i=0;i<8;i++){
    let y=338+i*i*6
    p(`M-90 ${y}Q121 ${y+17} 650 ${y-i*6}l3 ${5+i}Q180 ${y+41} -90 ${y+5+i}Z`,i%2?'#7f722c':'#e5d191')
   }
   for(let i=0;i<1900;i++){
    const x=r()*665-80,y=335+r()**1.4*371,h=(y-320)*.15*r()
    const d=h*.3*sin(3*t+x*.027)
    stroke(x,y,x+d,y-h,i%3?'#92832b':'#ffe064',.6+r()*1.2)
    oval(x+d,y-h,1+h*.028,1+h*.125,i%4?'#e8a733':'#ffdb5c',-.4+sin(t*3+x)*.26)
   }
   halo(194,310,224,'#ffe6928a')
   scope(-33*advance,0,1,0,mansion)
   const x=855-42*advance,y=345+4*advance
   scope(x,y,1+.05*advance,0,()=>{
    p('M-245 444L-204 191Q-198 144 -164 133L-60 91L57 86L161 132Q199 144 213 210L257 443Z',grad(92,393,'#394047','#191e29','#10151d'),ink,5)
    p('M-163 139L-61 96L63 91L132 126L79 391L-126 393Z','#232730',ink,3)
    for(let j=0;j<28;j++){
     const a=-92+j%5*42,b=162+Math.floor(j/5)*46
     scope(a,b,1,0,()=>{
      line('M0 -14Q9 -6 13 0Q6 5 0 14Q-7 6 -13 0Z','#b795513a',1.4)
      oval(0,0,4,4,'#ceac6040')
     })
    }
    scope(0,-7+3*sin(v*2.2),1.71,-.065+.1*smooth((v-.3)/1.12)-.065*open,()=>youngFace(v))
    p('M-80 85L-40 113L56 73L76 104L-24 150L-86 117Z','#dfc38c',ink,3)
    p('M-87 91L-32 126L70 83L85 113L-22 163L-94 119Z','#2b313a',ink,4)
    line('M-83 101L-31 135L73 93M-29 136L-34 416','#c79853',3)
    for(let j=0;j<5;j++){
     stroke(-55,172+j*46,-11,172+j*46,'#ad8850',4)
     oval(-34,172+j*46,5,6,'#f6d583')
    }
    line('M-199 183Q-184 142 -96 117M129 129Q196 145 208 205','#f7c470',4)
    line('M148 170L135 288L160 248L152 331M203 324L174 346','#111821',9)
    const fx=-193-37*open,fy=250-23*open+6*sin(v*3.3)
    p(`M-206 182L${fx+1} ${fy+20}L${fx-39} ${fy+101}L-183 407L-93 388L-137 246Z`,'#37414a',ink,4)
    scope(fx,fy,1,-.39+.11*sin(v*3.3)*open,()=>{
     p('M-43 31L40 31L49 78L-47 67Z','#d1ba8d',ink,3)
     p('M-31 42L-33 -4Q-32 -29 -12 -32L14 -29L31 -8L32 31L18 43Z','#af5732',ink,3)
     silkFan(open)
     p('M-33 10L-34 -25Q-24 -45 -11 -38L4 -24L12 -37Q22 -40 26 -27L16 6L-6 23Z','#df8c4c',dark,2.5)
     line('M-31 -18L-8 -8M-33 -6L-10 3M-26 -30L-6 -19','#8f422b',2)
    })
   })
   halo(482,174,214,'#ffdb704f')
  })
  rect(0,0,1280,720,'rgba(255,234,184,'+.8*(1-smooth(v/.47))+')')
 }
 // 以整数帧落点切换镜头。
 if(t<cut){field();legend()}
 else if(t<10)portrait()
 else if(t<479/30)memories()
 else if(t<616/30)emptyFields()
 else if(t<753/30)burial()
 else heir()
 // 飘动的草屑只亮在逆光面。
 seed=231
 for(let i=0;i<62;i++){
  const x=(r()*1340+t*(8+16*r()))%1340,y=170+(r()*525-8*t+525)%525+10*sin(t*1.2+i)
  const a=.5+.5*sin(t*2+i*.64)
  oval(x,y,(close?3:1.8)*a+.1,a+.14,'#ffe39caa',sin(i+t))
 }
 c.save();c.globalCompositeOperation='overlay';c.globalAlpha=.39;c.drawImage(grain(),0,0,1280,720);c.restore()
 rect(0,522,1280,200,grad(522,722,'#100e1800','#0f0d174a','#100c16bb'))
 const lines:[[number,number,string],...Array<[number,number,string]>]=[
  [.18,2.93,'老人只赶着一头牛，'],[3.02,5.29,'却喊了六个名字。'],
  [5.38,7.49,'他叫福贵，'],[7.59,9.97,'牛也叫福贵。'],
  [10.02,11.4,'他又挨个儿喊起了'],[11.42,15.78,'家珍、凤霞、有庆、二喜、苦根。'],
  [16.16,17.82,'没人应声。'],[18.04,20.44,'田里只有一人一牛。'],
  [20.63,22.5,'这五个亲人，'],[22.62,24.98,'都是他亲手埋的。'],
  [25.28,26.58,'从前，'],[26.61,29.97,'他是家有百亩良田的地主少爷。']
 ]
 for(const [a,b,s] of lines)if(t>=a&&t<b){
  c.save()
  const v=smooth((t-a)/.2)
  c.globalAlpha=v*smooth((b-t)/.14)
  c.font='bold 39px KaiTi, STKaiti, serif';c.textAlign='center';c.textBaseline='middle'
  c.shadowBlur=10;c.shadowColor='#140f18';c.shadowOffsetY=2
  c.strokeStyle='#261b1caa';c.lineWidth=2.4
  for(let i=0;i<s.length;i++){
   const x=640+(i-(s.length-1.57)/2)*43,y=(close?659:639)+(1-v)*6
   c.save()
   if(a===11.42){
    const delay=t-namesAt[Math.min(4,Math.floor(i/3))]
    c.globalAlpha*=smooth(delay/.17)
    c.translate(0,(1-smooth(delay/.3))*8)
    c.fillStyle=delay<.72?'#ffdd85':'#fff5d7'
   }else c.fillStyle='#fff5d7'
   c.strokeText(s[i],x,y);c.fillText(s[i],x,y);c.restore()
  }
  c.restore()
 }
}
export default makeScene2D(function*(view){
 let now=startFrame/30
 class Etching extends Node{
  protected draw(ctx:CanvasRenderingContext2D){
   ctx.save()
   ctx.scale(view.width()/1280,view.height()/720);ctx.translate(-640,-360)
   paint(ctx,now)
   ctx.restore()
  }
 }
 view.add(new Etching({}))
 yield* tween(frameCount/30,v=>{now=(startFrame+v*frameCount)/30})
})

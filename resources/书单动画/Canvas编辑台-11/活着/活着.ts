import {makeScene2D, Node} from '@motion-canvas/2d'
import {tween} from '@motion-canvas/core'

// 画面坐标 1280 × 720。两次曝光固定纸纹，移动景层时不会闪烁。
const cut=160/30
const startFrame=0, frameCount=300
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
 const ink='#281e21',rim='#ffdb86',clay='#ac5831',dark='#4c2a24'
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
 const close=t>=cut, u=close?t-cut:t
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
 if(close)portrait();else {field();legend()}
 // 飘动的草屑只亮在逆光面。
 seed=231
 for(let i=0;i<62;i++){
  const x=(r()*1340+t*(8+16*r()))%1340,y=170+r()*525-8*t+10*sin(t*1.2+i)
  const a=.5+.5*sin(t*2+i*.64)
  oval(x,y,(close?3:1.8)*a+.1,a+.14,'#ffe39caa',sin(i+t))
 }
 c.save();c.globalCompositeOperation='overlay';c.globalAlpha=.39;c.drawImage(grain(),0,0,1280,720);c.restore()
 rect(0,522,1280,200,grad(522,722,'#100e1800','#0f0d174a','#100c16bb'))
 const lines:[[number,number,string],...Array<[number,number,string]>]=[
  [.18,2.93,'老人只赶着一头牛，'],[3.02,5.29,'却喊了六个名字。'],
  [5.38,7.49,'他叫福贵，'],[7.59,9.97,'牛也叫福贵。']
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
   c.strokeText(s[i],x,y);c.fillStyle='#fff5d7';c.fillText(s[i],x,y)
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

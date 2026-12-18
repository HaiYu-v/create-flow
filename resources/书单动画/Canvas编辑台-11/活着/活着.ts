import {makeScene2D, Node} from '@motion-canvas/2d'
import {tween} from '@motion-canvas/core'

// 画面坐标 1280 × 720。两次曝光固定纸纹，移动景层时不会闪烁。
const cut=160/30
const startFrame=0, frameCount=6975
const {sin,cos,PI,abs,pow}=Math
const smooth=(x:number)=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x)}
let seed=17
function r(){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296}
let paper:HTMLCanvasElement
function grain(){
 if(paper)return paper
 const el=document.createElement('canvas');el.width=960;el.height=540
 const g=el.getContext('2d')!,d=g.createImageData(960,540)
 for(let i=0;i<d.data.length;i+=4){
  let k=70+112*r()+r()*10;d.data[i]=k+9;d.data[i+1]=k+2;d.data[i+2]=k-10;d.data[i+3]=255
 }
 g.putImageData(d,0,0)
 for(let i=0;i<4125;i++){
  g.fillStyle=r()>.5?'#fff6c954':'#41271844';g.fillRect(r()*960,r()*540,1+11*r(),r()*1.4)
 }
 return paper=el
}
const sequence:number[]=[900,1026,1163,1299,1436,1573,1709,1846,1983,2119,2256,2393,2530,2666,2803,2940,3076,3213,3350,3487,3623,3760,3897,4033,4170,4307,4444,4580,4717,4854,4990,5127,5264,5378,5514,5651,5788,5925,6038,6175,6312,6426,6540,6654,6813,6975]
const captions:string[]=["一无所有的他，|怎么还能平静地活下去？","年轻时的福贵，整日泡在赌场。","家珍挺着大肚子来劝他，|他却当众打骂她。","他不知道，|庄家龙二早就设好了局。","一夜之间，百亩良田和祖宅，|全输光了。","父亲一口气没上来，就这么走了。","福贵带着妻儿，搬进了茅草屋。","他脱下长衫，租了地，学着种田。","家珍没嫌弃他。|一家人总算过上了安稳日子。","母亲病重，福贵赶进城去抓药。","刚到城门口，|他就被抓去当了壮丁。","他被推上战场，|在死人堆里熬过了寒冬。","他心里只剩一个念头，|活着回家。","九死一生回到家，|母亲却已经不在了。","一场高烧后，凤霞再也听不见，|也说不出话了。","只要一家人还在，|他就觉得日子能熬过去。","土改来了。|龙二成了地主，被枪毙了。","福贵输光家产，成了贫农，|反倒捡回一条命。","他只想守着家珍、凤霞和有庆，|把日子过下去。","县长夫人难产，急需输血。","学校带学生去医院，|有庆跑在最前头。","他的血型，正好对上了。","医生不停地抽血，|有庆再也没能走出医院。","埋了儿子，福贵慢慢往城里走。","走到天黑，他又一个人走回来。","家珍得了软骨病，|再也下不了床。","福贵给凤霞找了个老实人，叫二喜。","成亲那天，家里久违地有了笑声。","孩子生下来了。|凤霞却因大出血，没能回来。","没过多久，家珍也安静地走了。","陪着他的，只剩二喜和外孙苦根。","两块水泥板，|在工地上夺走了二喜的命。","家里只剩下一老一小。","苦根病了。|福贵心疼他平时吃不饱。","他给孩子煮了满满一锅豆子。","饿极了的苦根吃得太多，|竟活活撑死了。","最后一个亲人，也由他亲手埋下。","从锦衣玉食的少爷，|到孤身一人的老农。","他送走了所有亲人，|自己却还活着。","后来，他拿出积蓄，|买下一头快要被宰的老牛。","他给牛取了自己的名字，福贵。","他没怨过谁，|只管日出而作，日落而息。","这就是余华的《活着》。","人是为了活着本身而活着的，|不是为了活着之外的任何事物所活着。","如果所有依靠都被拿走，|你还能靠什么继续走下去？"]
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
 function familyFace(i:number,v:number,headOnly=false,mood='smile',grey=false){
  const woman=i<2, child=i===2||i===4, hair=grey?'#998778':'#2b2123'
  const blink=mood==="closed"?1:Math.exp(-((v-1.7-i*.11)**2)/.009)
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
  if(!headOnly){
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
   line(mood==='smile'?'M-18 22Q-6 27 9 21':'M-18 26Q-7 21 9 25',woman?'#9e3029':'#662d23',2.2)
   line('M-11 28L-4 29','#ffdd9d',1.7)
   if(child&&mood==='smile')p('M-18 22Q-5 27 9 21Q-6 38 -18 22','#853226')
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
 function youngFace(v:number,sad=false){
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
  if(!sad)p('M-32 30Q-10 31 4 23Q-14 41 -32 30','#883326')
  line(sad?'M-32 32Q-14 26 2 33':'M-31 29Q-12 32 4 23','#592624',1.5)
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
   c.save();c.globalAlpha*=smooth((open-.35)/.56)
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
 // 人物的头部沿用开篇造型，动作以肩、手腕、脚掌的局部坐标驱动。
 const upcoming=sequence.findIndex(n=>n>t*30+.0001)
 const frame=upcoming<0?sequence.length-2:Math.max(0,upcoming-1)
 const sec=t-sequence[frame]/30, duration=(sequence[frame+1]-sequence[frame])/30, progress=smooth(sec/duration)
 const beat=sec*PI*79/60
 function ease(a:number,b:number){return smooth((sec-a)/(b-a))}
 function alpha(f:number,fn:()=>void){c.save();c.globalAlpha*=Math.max(0,Math.min(1,f));fn();c.restore()}
 function typeAt(s:string,x:number,y:number,h:number,col:string,rot=0){
  scope(x,y,1,rot,()=>{c.textAlign='center';c.textBaseline='middle';c.font='bold '+h+'px KaiTi,serif';c.fillStyle=col;c.fillText(s,0,0)})
 }
 function camera(x:number,y:number,k:number,act:()=>void,pan=0){
  scope(x+pan*progress,y,1+Math.abs(k)*(k<0?1-progress:progress),0,()=>{c.translate(-x,-y);act()})
 }
 function palm(x:number,y:number,rot:number,z=1){
  scope(x,y,z,rot,()=>{
   p('M-22 -11L-9 -17L12 -14Q23 -11 18 -3L20 3L15 13L4 16L-13 10L-21 5Z','#c37243',dark,2)
   line('M-19 -9L-8 -14L8 -12M-15 -2L-4 1','#ffbf73',2)
   line('M3 -11L1 5M9 -10L8 8M15 -8L14 6','#854029',1.5)
  })
 }
 function person(who:string,x:number,y:number,z:number,flip=1,pose='',tilt=0,hands:number[]=[],mood='sad',speed=0){
  const index=['珍','霞','庆','喜','苦'].indexOf(who)
  const kid=who==='庆'||who==='苦'||pose==='小', girl=index===0||index===1||who==='母',old=who==='老'||who==='父'
  const doc=who==='医',soldier=who==='兵',rich=who==='少'||who==='龙'
  const cols:Record<string,string[]>={
   珍:['#607f78','#283e43'],霞:['#a44037','#5c2931'],庆:['#ac9250','#5a4933'],喜:['#526978','#273443'],苦:['#c58736','#743923'],
   母:['#725960','#302633'],龙:['#795438','#371e20'],父:['#4e4342','#29232a'],少:['#363642','#111826'],兵:['#757458','#3a392f'],医:['#e2e3cd','#829993'],民:['#7a7061','#433936'],妻:['#baa09a','#69424a']
  }
  let [coat,shade]=cols[who]||['#465b65','#1c2937']
  if(pose==='喜服'){coat='#c83726';shade='#6c161c'}
  if(pose==='素衣'){coat='#dad4b1';shade='#837755'}
  const f=beat*speed,step=speed?sin(f):0,dy=speed?5*abs(sin(f)):1.5*sin(sec*2+x*.01)
  const feet=kid?331:425,waist=kid?180:219
  scope(x,y,z,0,()=>{
   c.scale(flip,1)
   oval(0,feet+5,110,10,'#18182259')
   for(const k of [-1,1]){
    const offset=k*(speed?18:38)+k*step*57,lift=Math.max(0,k*cos(f))*abs(speed)*30
    const knee=offset*.68-lift*.9
    const bottom=feet-18-lift
    p(`M${k*32-40} ${waist-23}L${knee-30} ${(waist+feet)*.5}L${offset-24} ${bottom}h48L${knee+32} ${(waist+feet)*.5}L${k*32+38} ${waist-24}Z`,k<0?'#1b202c':'#29313b',ink,2)
    p(`M${offset-24} ${bottom-7}q-37 9 -28 23h80l-4 -24Z`,'#19191e',ink,2)
    stroke(offset-49,bottom+16,offset+27,bottom+16,'#c5a776',3)
    stroke(offset-22,bottom-7,offset+22,bottom-7,'#605c52',8)
   }
   c.translate(0,dy)
   if((girl&&!kid)||rich)p('M-68 165L-97 373Q-11 387 88 375L72 165Z',grad(160,385,shade,'#212430'),ink,3)
   const cuff=kid?32:39
   function arm(k:number){
    const j=k<0?0:2,X=hands[j]??(k*89-k*step*49),Y=hands[j+1]??(waist+28-abs(step)*20)
    const ax=k*57,ay=85
    const ex=(X+ax)*.5+k*(Y<145?27:9),ey=(ay+Y)/2+Math.max(12,(210-Y)*.42)
    const d=Math.hypot(X-ex,Y-ey)||1,wx=X-(X-ex)*.23,wy=Y-(Y-ey)*.23
    const path=`M${ax} ${ay}Q${k*77} ${ay+4} ${ex} ${ey}L${wx} ${wy}`
    line(path,ink,cuff+10);line(path,k<0?shade:coat,cuff+5)
    stroke(ex,ey,wx,wy,k<0?shade:coat,cuff+4)
    stroke(wx,wy,X,Y,'#a85432',21)
    stroke(wx-(Y-ey)/d*18,wy+(X-ex)/d*18,wx+(Y-ey)/d*18,wy-(X-ex)/d*18,rich?'#e0c394':doc?'#ece8cc':'#938472',9)
    palm(X,Y,Math.atan2(Y-ey,X-ex),kid?.85:1)
   }
   arm(-1)
   p(`M-26 34L-29 58L-67 68Q-87 74 -82 115L-76 ${waist-36}L-87 ${waist+21}Q-21 ${waist+34} 83 ${waist+20}L74 162L83 83Q76 67 29 56L21 33Z`,grad(64,waist+25,coat,shade),ink,2.8)
   if(pose==='孕')p('M-69 120Q-142 174 -109 236Q-88 249 -44 240L14 195L-5 149Z',grad(135,239,coat,shade))
   line('M-78 93Q-81 71 -31 59L-4 83L33 59L68 72','#eabb79',2.7)
   p('M-29 49L-4 67L29 45L33 63L-2 91L-36 62Z',doc?'#fffadd':shade,ink,1.6)
   line(girl?'M-2 88Q12 110 47 113L53 213':'M-2 85L-3 204',rich?'#ac864c':ink,2)
   for(let j=0;j<4;j++){
    const xx=girl?45+j:0,yy=girl?116+j*23:102+j*26
    stroke(xx-9,yy,xx+7,yy,shade,5);oval(xx-2,yy,3,3,rich?'#efbf53':'#e5ca93')
   }
   if(girl||rich)for(let j=0;j<25;j++){
    const a=-55+j%5*24,b=106+Math.floor(j/5)*21
    line(`M${a} ${b-6}l5 6 -5 6 -5 -6Z`,'#ffe19b47',1.6)
   }
   if(soldier){stroke(-61,75,61,210,'#423329',13);stroke(-60,76,60,209,'#947343',7)}
   if(who==='贵'||old)p('M-62 162l36 -6 4 32 -36 5Z','#746d5c',ink,1.3)
   if(pose==='喜服'||pose==='新郎')rosette(-30,106,.5)
   scope(0,0,1,tilt+.028*sin(sec*2.5+x*.01),()=>{
    if(old){c.scale(-1,1);elder(mood==='closed'?1:Math.exp(-((sec-2.14)**2)/.014),0)}
    else if(who==='贵'||who==='少'||who==='龙'){
     youngFace(sec+.41*sin(x*.023),mood!=='smile')
     if(who==='贵'){
      line('M-42 -24L-23 -27M-20 -28L5 -29M0 6L10 4M-11 17L-4 23M-25 42L-18 46M28 -24L33 -11','#86432b',1.4)
      for(let i=0;i<10;i++)stroke(-22+i*3,47-abs(i-5),-21+i*3,51-abs(i-5),'#5e382b',.9)
      p('M31 -34L40 -23L34 -5Z','#997760')
     }
     if(who==='龙'){
      p('M-48 -18Q-61 -67 0 -75Q47 -75 55 -27L41 -20L5 -35Z','#171a21',ink,3)
      stroke(-51,-21,46,-29,'#71502b',7);oval(-13,-24,6,6,'#65a183')
      p('M-21 21Q-37 19 -43 34L-22 27L4 32Q-6 18 -21 21','#211b1b')
     }
    }else familyFace(who==='母'||who==='妻'?0:index>=0?index:3,sec+.49*sin(x*.051),true,mood,who==='母')
    if(doc){
     p('M-51 -28L-47 -83L44 -81L51 -21Q-4 -38 -51 -28Z','#f5efd9','#526465',2)
     rect(-13,-67,32,10,'#af4132');rect(-2,-78,10,31,'#af4132')
     p('M-44 7L-7 -1L39 9L22 39L-3 48L-33 34Z','#c4d6c9','#7e988f',1.6)
    }
    if(soldier){
     p('M-54 -21Q-53 -76 0 -75Q56 -79 56 -20L-50 -18L-77 -16L-57 -30Z','#646044',ink,3)
     stroke(-52,-30,46,-31,'#988355',6);oval(-13,-47,9,9,'#324566');oval(-13,-47,4,4,'#eee4c7')
    }
   })
   if(pose!=='探温')arm(1)
  })
 }
 function rosette(x:number,y:number,z:number){
  scope(x,y,z,0,()=>{
   p('M-10 19L-13 119L7 99L20 123L12 23Z','#bb231b')
   for(let i=0;i<14;i++)oval(20*cos(i*.45),20*sin(i*.45),22,12,i%2?'#e83721':'#a71a1c',i*.45)
   oval(0,0,17,16,'#f64c2a');oval(-3,-4,8,7,'#ff9953')
  })
 }
 function steam(x:number,y:number,z=1,color='#fff3cf'){
  for(let j=0;j<5;j++)for(let i=0;i<32;i++){
   const f=(i/32+sec*(.29+.026*j))%1
   oval(x+z*(j*11-22+sin(f*8+j+sec)*21*f),y-z*f*158,z*(4+f*14),z*(4+f*11),color+(f<.65?'10':'06'))
  }
 }
 function windowPane(x:number,y:number,w:number,h:number,cold=false){
  rect(x-14,y-14,w+28,h+28,'#281f22');rect(x,y,w,h,grad(y,y+h,cold?'#94bdbf':'#f4a542',cold?'#e1ddd0':'#ffdf92'))
  for(let i=1;i<7;i++)rect(x+i*w/7-4,y,8,h,'#4b3028')
  for(const f of [.13,.52,.87])rect(x,y+f*h,w,8,'#4b3028')
  for(let i=0;i<7;i++)for(let j=0;j<2;j++){
   const a=x+(i+.5)*w/7,b=y+(.32+j*.378)*h
   line(`M${a} ${b-h*.135}l${w/16} ${h*.135}l${-w/16} ${h*.135}l${-w/16} ${-h*.135}Z`,'#714631',3)
  }
 }
 function interior(mode='hut'){
  const rich=mode==='hall'||mode==='den'||mode==='wedding',cool=mode==='night'
  rect(-135,-120,1600,980,grad(-25,695,...(cool?['#24313f','#495550','#172431']:rich?['#29191f','#834029','#391c20']:['#473131','#ad7347','#38292a'])))
  for(let i=0;i<340;i++){
   let a=r()*1520-100,b=r()*620
   stroke(a,b,a+2+r()*39,b+r()*5,'#29192221',r()*4+.8)
  }
  for(let i=0;i<9;i++){let x=-95+i*189;rect(x,0,17,610,rich?'#411d1f':'#50342b');rect(x,0,3,610,'#bc7641')}
  rect(-100,515,1600,310,grad(514,744,rich?'#703327':'#694831','#241d24'))
  for(let j=0;j<12;j++)stroke(640+(j-6)*86,515,640+(j-6)*220,764,'#281e21',2)
  for(const y of [521,567,646])rect(-100,y,1500,3,'#2d2225')
  if(rich){
   for(const x of [60,817])windowPane(x,90,395,314)
   for(let j=0;j<4;j++){
    let x=37+j*404;rect(x-14,-10,32,532,'#4e1e1c');rect(x-9,0,6,511,'#a74a28')
   }
   rect(-110,15,1550,39,'#381d1d');rect(-110,49,1550,5,'#c98743')
   lantern(146,12,.94);lantern(1120,10,.94)
   halo(166,103,260,'#f887364e');halo(1114,120,266,'#ff742843')
   if(mode==='wedding'){
    for(const x of [0,640,1280]){
     line(`M${x-330} -13Q${x} 207 ${x+330} -13`,'#ac171c',57)
     line(`M${x-332} -18Q${x} 193 ${x+332} -18`,'#fb5226',11)
    }
    p('M640 72L780 212L640 352L500 212Z','#c82c1d','#ef9644',4)
    typeAt('囍',640,219,123,'#ffdc70')
   }
  }else{
   windowPane(135,74,376,270,cool)
   halo(296,210,351,cool?'#9bbaca4e':'#ffb34375')
   p('M142 349L515 349L1187 642L616 615Z',cool?'#b2cccc18':'#ffe49c26')
   for(const x of [880,937,999]){stroke(x,0,x,157,'#342429',3);for(let i=0;i<12;i++)oval(x+sin(i*2)*12,83+i*11,8,21,'#7b3222',sin(i)*.6)}
   rect(760,379,455,22,'#3d2324');rect(780,399,20,129,'#362126');rect(1150,399,20,129,'#362126')
   jar(1069,380,.72);jar(965,380,.46)
  }
 }
 function jar(x:number,y:number,z:number){
  scope(x,y,z,0,()=>{
   p('M-44 0Q-90 -107 -24 -112L-27 -137H29L26 -112Q86 -98 43 0Z',grad(-139,0,'#362226','#9c5737','#36232a'),ink,3)
   oval(0,-133,37,8,'#442526');stroke(-27,-103,14,-105,'#f8b675',4)
   p('M0 -87L31 -59L0 -29L-32 -60Z','#b83423')
   typeAt('酒',0,-58,31,'#341f20')
  })
 }
 function wood(y:number){
  rect(-100,y,1550,805-y,grad(y,725,'#b26a36','#603323','#301f24'))
  for(let j=0;j<124;j++){const x=r()*1450-120,b=y+r()*(741-y);stroke(x,b,x+r()*175,b+r()*3,j%3?'#381d2066':'#ffd57c48',1+r()*2)}
  rect(-100,y,1520,5,'#edab58')
 }
 function lamp(x:number,y:number,z:number,f=1){
  scope(x,y,z,0,()=>{
   oval(0,1,89,12,'#201b228c')
   p('M-54 0L-48 -20L-27 -28L-37 -67L-33 -80L33 -80L37 -67L27 -28L48 -20L54 0Z',grad(-81,0,'#e0a751','#603725','#281f28'),ink,3)
   p('M-33 -78Q-60 -103 -29 -146L-26 -186H25L30 -146Q62 -103 34 -78Z','#ffe39a32','#f5d497',3)
   line('M-27 -174Q-22 -140 -39 -115L-32 -96','#ffe7b6',4)
   if(f>0){
    const d=(1+.06*sin(22*t)+.04*sin(31*t))*f
    halo(0,-110,234*d,'#ff9224ae');halo(0,-110,76*d,'#fff19cce')
    scope(0,-80,d,0,()=>p(`M-12 -1Q-24 -27 ${8*sin(t*7)} -66Q34 -18 10 -1Z`,'#fff8bf'))
   }
   rect(-37,-84,74,11,'#422926');rect(-35,-83,69,3,'#f3b75d')
  })
 }
 function bowl(x:number,y:number,z:number,food='rice',hot=false){
  scope(x,y,z,0,()=>{
   oval(0,4,100,13,'#221d2585')
   p('M-92 -62Q-81 -16 -33 -7L-31 1H32L36 -7Q80 -20 92 -62Z',grad(-65,1,'#ffebbc','#cbb48c','#736555'),ink,2.8)
   line('M-85 -49Q0 -26 85 -49M-36 -11H35','#345570',4)
   oval(0,-62,94,22,'#ffe4b0');oval(0,-62,86,17,'#917354')
   if(food==='rice')p('M-80 -60Q-44 -115 0 -98Q48 -102 82 -60Q0 -40 -80 -60Z','#fff0c1')
   if(food==='beans')beans(0,-66,.64)
   if(hot)steam(0,-78,.86)
  })
 }
 function beans(x:number,y:number,z:number){
  for(let i=0;i<108;i++){
   const a=i*2.4,d=Math.sqrt(i/108),xx=x+cos(a)*117*d*z,yy=y+sin(a)*33*d*z
   oval(xx,yy,12*z,8*z,'#613124',a);oval(xx,yy-2*z,10*z,6*z,i%2?'#da8539':'#ae562a',a)
   oval(xx-2*z,yy-3*z,3*z,1.7*z,'#ffce72')
  }
 }

 function landscape(mode='day'){
  const night=mode==='night',cold=mode==='cold',dusk=mode==='dusk'||mode==='set'
  const colors=night?['#11213b','#455574','#99776b']:cold?['#536670','#a5b4ad','#e2c898']:dusk?['#a46159','#f6a05f','#ffdc88']:['#649393','#c4c7a0','#ffe6a3']
  rect(-160,-160,1650,990,grad(-30,408,...colors))
  const x=night?872:301,y=night?149:194
  if(mode!=='rise'&&mode!=='set'){halo(x,y,256,night?'#dae3e355':'#ffd974b5');oval(x,y,night?45:63,night?45:63,night?'#f2e2bf':'#fff6c5')}
  if(night)for(let j=0;j<91;j++)oval(1250*r(),290*r(),r()+.3,.93,'#ffebcabb')
  for(let i=0;i<3;i++){
   let path='M-160 458'
   for(let j=-160;j<=1510;j+=6)path+='L'+j+' '+(218+i*52+38*sin(j*.009+i)+14*cos(j*.028-i)+r()*6)
   p(path+'V494H-160Z',grad(170+i*65,381+i*48,night?['#364863','#2b384b','#192c3d'][i]:dusk?['#c76e4f','#aa5845','#663c3a'][i]:['#85968a','#586f65','#384e43'][i],night?'#624e54':dusk?'#e29b59':'#bdaf79'))
  }
  for(let k=0;k<27;k++){
   let xx=-60+57*k
   if(k%10<3)cottage(xx,390,.78+r()*.61)
   else tree(xx,393,45+r()*90,night?'#1b2632':'#3e4930',night?'#42414a':'#8a7934')
  }
  rect(-160,386,1650,514,grad(385,735,...(night?['#56484f','#1d2a3b','#101925']:cold?['#b9b094','#716a59','#3c3940']:['#e8b052','#aa6f36','#453022'])))
  for(let i=0;i<480;i++){
   const a=r()*1520-115,b=391+360*r()
   stroke(a,b,a+3+r()*44,b+1,i%4?'#30263543':'#ffe1944d',r()*2.6+.7)
  }
  for(let i=0;i<4;i++){
   const k=401+i*i*17
   line(`M-110 ${k}Q393 ${k-54*i*.34} 1430 ${k+7}`,night?'#342f3b':'#74542e',6+i*3)
  }
  if(night||cold)rect(-100,-20,1540,800,night?'#15213a6b':'#32566a32')
 }
 function pathHome(){
  p('M502 382Q970 405 731 461Q536 505 1240 785H-70Q32 566 559 458Q855 414 502 382',grad(382,763,'#ebaf68','#bd8149','#543832'))
  line('M502 382Q970 405 731 461Q536 505 1240 785','#efb968',3)
  for(let j=0;j<94;j++){
   let x=r()*1310,y=445+267*r()
   oval(x,y,2+r()*10,1+r()*3,'#3e2b285c')
  }
 }
 function hut(x:number,y:number,z:number){
  scope(x,y,z,0,()=>{
   oval(0,2,369,35,'#362d2c99')
   p('M-263 0V-210L-132 -298L247 -234L280 -7Z',grad(-219,0,'#91603d','#d79954','#8c552f'),ink,4)
   p('M-262 -212L-103 -243L-100 0L-260 -4Z','#704330')
   for(let i=0;i<110;i++){let a=-249+510*r(),b=-199+185*r();stroke(a,b,a+12*r(),b-4*r(),'#51352866',2)}
   rect(-35,-178,100,178,'#271d22');rect(14,-168,47,166,'#4b2b23')
   windowPane(110,-161,108,98)
   p('M-346 -175Q-259 -243 -218 -345L164 -342L346 -163Q-35 -208 -346 -175Z','#785028',ink,4)
   for(let i=0;i<233;i++){
    let xx=r()*389-222,a=(xx+220)/389,b=-186+r()*34
    stroke(xx,-336-r()*13,xx-110+a*273,b,i%5===0?'#ffda72':i%2?'#a5682f':'#c98b3b',2+r()*6)
   }
   stroke(-224,-346,170,-347,'#533020',13)
   for(let i=0;i<9;i++)stroke(-349+i*21,-82+r()*14,-346+i*21,23,'#533525',8)
   stroke(-363,-49,-161,-30,'#4d3125',7)
   p('M-237 -294L-239 -406L-202 -411L-201 -314Z','#673f33')
   steam(-219,-409,1.37)
  })
 }
 function gate(x:number,y:number,z:number){
  scope(x,y,z,0,()=>{
   rect(-726,-243,1480,245,'#727268');rect(-259,-395,518,395,'#68625a')
   for(let j=0;j<14;j++)for(let i=0;i<20;i++){
    const x=-734+i*76+(j%2)*38,h=-j*26
    if(j<9||abs(x)<211)rect(x,h-23,73,21,j%3?'#827862':'#5d6059')
   }
   p('M-98 4V-137C-97 -277 98 -277 98 -137V4Z','#24232b','#d6af74',11)
   p('M-75 1L-57 -129Q0 -193 68 -101L79 -1Z','#a26c45')
   rect(-221,-514,442,119,'#9a5135')
   for(let i=-3;i<=3;i++)rect(i*62-19,-486,38,69,'#31282b')
   for(const h of [-403,-516])scope(0,h,1,0,()=>{
    p('M-341 11Q-235 0 -174 -99H171Q227 -4 344 11Q0 44 -341 11Z','#302b31')
    for(let i=-14;i<=14;i++)stroke(i*12,-94,i*22,11,'#5d5652',3)
    line('M-341 11Q0 44 344 11','#e8a85b',5)
   })
   rect(-106,-344,212,74,'#362428');typeAt('城 門',0,-306,49,'#e0b76c')
  })
 }
 function weapon(x:number,y:number,z:number,a:number){
  scope(x,y,z,a,()=>{
   p('M-17 104L-6 26L-9 -122H10V68L21 109Z','#6b3923',ink,4)
   rect(-5,-232,11,157,'#1d2229');stroke(-4,-221,-4,-104,'#8a9891',2)
   rect(-13,-113,26,45,'#25262a');rect(6,-37,17,26,'#282325')
   line('M12 62Q71 -57 6 -181','#4e3524',4)
  })
 }
 function falling(kind:string){
  const snow=kind==='snow',rain=kind==='rain'
  for(let i=0;i<(rain?370:snow?225:95);i++){
   const x=(r()*1480+sec*(rain?106:22+103*r()))%1480-100
   const y=(r()*840+sec*(rain?890:37+96*r()))%840-60
   if(rain)stroke(x,y,x+4,y+31,'#daebec66',1.4)
   else oval(x,y,snow?1+3*r():2+5*r(),1+r()*2,snow?'#fff9dfab':i%3?'#edac4bba':'#ea4929be',t*3+i)
  }
 }
 function casino(){
  interior('den')
  for(let i=0;i<7;i++)person(i%2?'喜':'民',87+i*185,231+16*sin(i),.82,i<3?-1:1,'',.09*sin(beat+i))
  rect(-100,-100,1550,960,'#32101b93')
  steam(823,322,2.6);steam(300,350,1.8)
 }
 function coin(x:number,y:number,z:number){
  scope(x,y,z,0,()=>{
   oval(0,4,37,19,'#663824');oval(0,0,37,19,'#f4b649');oval(0,-1,31,15,'#a96628');oval(0,0,28,13,'#e59934')
   rect(-7,-5,14,10,'#4c2721');stroke(-28,-7,-16,-11,'#fff49a',3)
  })
 }
 function tile(x:number,y:number,z:number,a:number,n:number){
  scope(x,y,z,a,()=>{
   rect(-21,-46,46,99,'#130f16');rect(-21,-48,43,92,'#37282a');rect(-18,-45,37,85,'#1d1a20')
   stroke(-19,-46,21,-46,'#db9751',2)
   for(let j=0;j<2;j++){
    let k=1+(n+j*3)%6
    for(let i=0;i<k;i++){
     const xx=k===1||i===4&&k===5?0:i%2?9:-9,yy=-26+j*42+(k===1?0:i<2?-9:i>=4?0:9)
     oval(xx,yy,4.2,4.2,k===1||k===4?'#f33b22':'#fff1b5')
    }
   }
  })
 }
 function stakes(y:number){
  wood(y)
  for(let i=0;i<21;i++)coin(220+i*7+10*sin(i),y+75+cos(i)*25,1.1)
  for(let i=0;i<8;i++)tile(466+i*41,y+97+33*sin(i),.94,sin(i*2)*.41,i)
  for(let j=0;j<3;j++)for(let k=0;k<4+j;k++)coin(933+j*75,y+120-k*7-j*10,1.13)
 }
 function riceField(){
  for(let i=0;i<700;i++){
   const x=1440*r()-80,y=491+281*r(),h=16+r()*95,d=sin(x*.012+sec*2.4)*13
   stroke(x,y,x+d,y-h,i%2?'#9d7933':'#66532d',2)
   oval(x+d,y-h,h*.048,h*.21,i%3?'#df9e33':'#ffdc66',-.23+d*.02)
  }
 }
 function dining(family:number){
  interior()
  const happy=family===1||family===2
  if(family!==4)person(family===3?'喜':'珍',268,281,1.49,-1,'',-.1,[-45,186,113,143+9*sin(beat)],happy?'smile':'sad')
  person(family>=3?'老':'贵',965,250,1.66,1,'',-.02,[-89,164,-128,152+sin(beat)*7],happy?'smile':'sad')
  if(family<=2){person('霞',513,362,1.08,-1,'小',-.08,[],'smile');person('庆',731,384,.92,1,'',.07,[],'smile')}
  else person('苦',549,358,1.04,-1,'',-.04,[],family===3?'smile':'sad')
  wood(516)
  for(const xx of family<3?[284,520,736,959]:family===3?[303,533,961]:[547,974])bowl(xx,591,.72,'rice',true)
  lamp(110,578,.73)
  if(family===4){bowl(272,605,.89,'');rect(240,612,179,6,'#311f21')}
 }
 function quilt(x:number,y:number,z:number,id:string,awake=false){
  scope(x,y,z,0,()=>{
   rect(-154,-141,53,418,'#472721');rect(-146,-144,10,381,'#925134')
   p('M-153 152L-138 -34Q-124 -101 -57 -90L139 -53L194 120Z','#d0ad78',ink,4)
   scope(0,0,1,1.1+.018*sin(beat),()=>{
    if(id==='老'){elder(1,0)}else familyFace(id==='霞'?1:id==='庆'?2:id==='苦'?4:0,sec,true,awake?'sad':'closed',id==='母')
   })
   p('M23 48Q111 -11 197 18L523 56L581 235H-143V143Z',grad(2,221,'#9a5d4c','#593538','#342633'),ink,3)
   for(let k=0;k<10;k++)for(let j=0;j<3;j++){
    const xx=52+k*55,yy=86+j*53+11*sin(k)
    for(let i=0;i<5;i++)oval(xx+8*cos(i*1.257),yy+8*sin(i*1.257),4,6,'#e09d6157',i*1.257)
   }
   line('M-132 155Q-10 98 103 37Q130 25 179 29L539 78','#d19967',12)
   rect(-173,216,874,32,'#382022');rect(-164,216,845,5,'#b27345')
  })
 }
 function clinic(){
  rect(-100,-100,1500,950,grad(-20,715,'#597882','#cbd3bc','#839d94','#2e434a'))
  windowPane(755,31,430,289,true);halo(988,134,358,'#faffdf94')
  rect(-90,353,1530,18,'#4d655f')
  for(let i=0;i<20;i++)rect(80*i,369,2,362,'#3b595644')
  for(let j=0;j<5;j++)rect(-80,370+j*80,1560,2,'#3b595644')
  rect(118,54,186,173,'#ebead3');rect(191,74,42,132,'#b22a24');rect(147,119,131,42,'#b22a24')
 }
 function bottle(x:number,y:number,z:number,f:number){
  scope(x,y,z,0,()=>{
   stroke(0,-140,0,6,'#3d4e4f',4)
   line('M-63 -1L0 -89L63 -1','#445355',3)
   p('M-62 -16Q-64 -31 -37 -31H42Q62 -31 62 -13V129Q61 149 21 158V182H-21V158Q-62 146 -62 120Z','#d4e2d6bf','#3b4a4c',4)
   const top=130-147*f
   p(`M-55 ${top}Q0 ${top+sin(beat*3)*6} 55 ${top}V127Q49 141 14 151V172H-14V151Q-55 143 -55 118Z`,grad(0,151,'#bd4434','#76131d'))
   for(let j=0;j<10;j++)stroke(21,j*13,45,j*13,'#432c30',2)
   line('M-41 -13V104M-34 -16V21','#f9fff0',5)
   rect(-27,166,54,24,'#454547');rect(-22,168,38,4,'#abb5a7')
  })
 }

 // 败家、迁居、离散
 function s07(){
  camera(434,316,.12,()=>{
   landscape('dusk');alpha(.38,()=>paddies())
   scope(1048,326,1.54,0,()=>{c.scale(-1,1);p('M-337 360L-211 95Q-160 -168 22 -12L48 91L97 385Z',grad(-90,189,'#ab5728','#482124'));oxFace(.24,.09*sin(beat),1)})
   p('M-90 389L230 344Q349 379 472 781H-100Z',grad(353,709,'#536069','#1d2836'),ink,4)
   scope(238,254,2.75,.085+.14*progress,()=>elder(ease(2.26,2.81),0))
   p('M-20 433L83 352L252 452L288 431L352 494L205 536Z','#344750',ink,5)
   line('M21 408L90 369L242 469L290 445','#ffa855',5)
   for(let i=0;i<5;i++)alpha(.18*(1-ease(.1,2.3)),()=>scope(626+i*131,264+33*sin(i)-43*progress,1,0,()=>familyFace(i,sec)))
  })
 }
 function s08(){
  camera(610,490,.14,()=>{
   casino()
   person('少',496,177,1.81,-1,'',-.08,[-77,152,122-58*ease(.64,1.36),132+20*sin(beat)],'smile')
   person('龙',1043,241,1.39,1,'',.1,[-53,175,-98,147],'smile')
   stakes(435);jar(163,585,1.58)
   for(let j=0;j<3;j++){
    const f=ease(.67+j*.15,1.65+j*.17)
    tile(368+f*(134+140*j),342+209*f-sin(f*PI)*96,1.03,5*f+j*1.7,j)
   }
   lamp(1176,597,1.16)
  })
 }
 function s09(){
  camera(621,285,.07,()=>{
   casino()
   const shove=ease(1.87,2.15)-ease(2.32,3.18),back=ease(2,2.44)
   person('珍',433-74*back,169+22*back,1.39,-1,'孕',-.07-.3*back,[-108,145,-104,180],'sad')
   person('少',846+28*shove,150,1.51,1,'',-.18+.14*shove,[-68,188,-123-99*shove,119-77*shove])
   alpha(.99,()=>scope(0,491,1,0,()=>{wood(23);tile(281,82,1,.23,4);tile(398,100,.98,-.3,5)}))
   jar(1101,640,1.43);lamp(113,627,1.12)
  })
 }
 function s10(){
  camera(869,294,.16,()=>{
   casino();person('龙',903,222,2.24,1,'',.04,[-54,188,-138+ease(.5,2.2)*71,151],'smile')
   stakes(482);lamp(201,582,1.74)
   const f=ease(.75,2.03)
   scope(500+115*f,526-35*sin(f*PI),1.25,.28*f,()=>{
    tile(-5,10,1,-.21,5)
    p('M210 -28L70 -20L2 -39L-39 -14L-48 2L-17 7L-9 34L24 38L56 24L215 42Z','#b9673c',ink,3)
    line('M-37 -11L6 -21L27 -12M-17 5L-3 -5L28 0M-9 17L16 11','#733b2b',3)
    p('M103 -33L252 -58V52L112 48Z','#403038',ink,3)
    stroke(110,-33,114,45,'#d29e64',17)
   })
  })
 }
 function s11(){
  const f=ease(1.45,2.12)
  landscape();mansion()
  rect(-90,0,1510,760,'#21162278');wood(367)
  scope(635+196*ease(2.67,4.36),324+32*f,1.09,-.14+.18*progress,()=>{
   p('M-211 -241L206 -250L219 223L-205 237Z',grad(-228,212,'#f1c476','#ffe1a0','#cb9253'),'#583123',5)
   c.strokeStyle='#89462e';c.lineWidth=4;c.strokeRect(-181,-214,366,416)
   typeAt('田 房 契 据',0,-159,46,'#552520')
   ;['徐家祖宅一座','水田一百亩','立契为凭','徐福贵','龙二','银钱两清','永不反悔'].forEach((word,i)=>[...word].forEach((letter,j)=>typeAt(letter,128-i*42,-88+26*j,23,'#75402b')))
   if(f>.8){rect(-117,75,87,87,'#a73224');typeAt('押',-74,122,60,'#ffba70')}
   if(sec<2.8)scope(-78,110-318*(1-f)-370*ease(2.13,2.8),1,0,()=>{
    rect(-53,-89,106,93,'#70221c');rect(-54,-29,109,29,'#c23e20');rect(-27,-181,54,97,'#553127')
    p('M-153 -362L21 -322L34 -182L66 -141L42 -99L-50 -117L-86 -154L-89 -234Z','#a85935',ink,3)
    line('M-36 -166L39 -150M-45 -149L36 -134','#683224',4)
   })
  })
  for(let i=0;i<16;i++)coin(153+i*8+36*sin(i),475+72*cos(i),1.26)
  tile(1056,475,2.13,.3,2);tile(1153,512,1.8,.26,3)
 }
 function s12(){
  const f=ease(1.01,2.86)
  interior('hall')
  rect(653,193,378,461,'#2a1c1c');rect(677,221,325,413,'#6c3927')
  person('父',818+72*f,185+109*f,1.72,1,'',.07-.71*f,[-90,190,-38+79*f,121+57*f],f>.6?'closed':'sad')
  person('少',234,231,1.6,-1,'',.14,[-65,154,140,136])
  wood(545)
  bowl(505-56*f,596,.68,'')
  scope(716-151*f,523+72*f,1,.16+1.25*f,()=>{rect(-19,-59,53,72,'#dcd4af');oval(7,-57,27,8,'#735236');rect(-18,-41,51,6,'#416582')})
  rect(0,0,1280,720,'rgba(32,29,47,'+f*.37+')')
 }
 function s13(){
  camera(801,400,-.18,()=>{
   landscape('dusk');pathHome();hut(928,438,.82)
   const x=357+147*progress
   person('珍',x-195,308,.66,-1,'',-.05,[-70,218,81,172],'sad',.92)
   person('霞',x-83,407,.52,-1,'小',-.07,[],'sad',1.22)
   person('贵',x+175,256,.84,-1,'',-.25,[-71,172,67,75],'sad',.94)
   const yy=319+4*abs(sin(beat*.94))
   stroke(x+8,yy+9,x+312,yy-9,'#4a2a1e',10)
   line(`M${x-31} ${yy+129}L${x+12} ${yy+9}L${x+62} ${yy+127}`,'#382125',4)
   oval(x+14,yy+128,57,41,'#65453f');stroke(x+11,yy+87,x+6,yy+165,'#aa805c',6)
   scope(0,45,1,0,grasses)
  })
 }
 function s14(){
  landscape();pathHome()
  const q=(1-cos(beat*1.33))*.5
  scope(540,435,1,0,()=>{
   const ax=20,ay=-143+q*105,bx=411-77*q,by=-81+223*q
   person('贵',-32,-247+q*68,1.06,-1,'',-.24-.23*q,[-(ax+32),98+q*39,-(ax+32+.53*(bx-ax)),101+q*36+.5*(by-ay)])
   stroke(ax-66,ay-12,bx,by,'#432820',13);stroke(ax-66,ay-14,bx,by-3,'#c88748',6)
   p(`M${bx-10} ${by-6}l54 10 -62 60 -49 -12Z`,'#504441',ink,3)
   for(let j=0;j<15;j++)oval(bx-37+j*5,607-435-abs(sin(beat*1.33))*j*1.2,3,2,'#69402c')
  })
  stroke(149,310,148,626,'#4d2f23',12);stroke(41,342,272,343,'#5b3925',9)
  p('M71 350L138 312L211 347L239 437L198 453L185 416L199 587L87 573L95 421L54 461L31 425Z','#2c2c39',ink,4)
  line('M95 343L143 369L184 338M143 369L148 568','#aa8149',3)
  scope(0,75,1,0,grasses)
 }
 function s15(){camera(660,414,.084,()=>dining(1))}
 function s16(){
  interior('night');quilt(290,323,1.5,'母')
  person('贵',1018,183,1.62,1,'',-.24,[-64,194,-141,135])
  wood(563);lamp(1152,587,.94);bowl(808,602,1,'',true)
  scope(603,535,1,.06,()=>{
   p('M-105 -11L-29 -72L101 -48L125 26L28 64L-89 38Z','#ce9c52',ink,3)
   line('M-103 -9L11 12L102 -46M-23 -70L17 13L31 63','#744529',5)
   typeAt('藥',-40,10,38,'#823825')
  })
 }
 function s17(){
  camera(728,331,.12,()=>{
   landscape('cold');pathHome();gate(697,423,.67)
   const hit=ease(.9,1.7)
   person('贵',635+24*hit,202,1.06,1,'',.18*hit,[-96,175,116,145])
   for(let i=0;i<2;i++){
    const f=i?1:-1,x=i?1074-hit*153:173+hit*226
    person('兵',x,188,1.17,f,'',0,[-163,108,68,167])
    weapon(x+74*f,354,1.32,-f*.24)
   }
   falling('rain')
  })
 }
 function s18(){
  const blast=Math.pow(Math.max(0,cos(beat*1.5)),12)
  rect(-100,-100,1520,980,grad(0,630,'#28343e','#817775','#bcb3a0','#585658'))
  halo(929,242,240+176*blast,'#fe9038ba')
  for(let k=0;k<4;k++){
   const x=160+k*290
   for(let j=0;j<43;j++){
    const v=(j/43+sec*.18)%1
    oval(x+92*v+34*sin(j*5),277-v*337,27+75*v,39+48*v,'#34353a37')
   }
   for(let j=0;j<14;j++)oval(x+j*7,294,13,r()*64+30+blast*64,'#fb762cb3',sin(j+t)*.45)
  }
  p('M-80 244L135 297L236 266L396 323L652 284L918 335L1400 241V803H-80Z',grad(256,699,'#3c3840','#bfbab1','#54545a'))
  for(let i=0;i<7;i++){
   let x=61+i*205,y=409+62*sin(i*4)
   scope(x,y,.67,.2*sin(i),()=>{oval(0,0,102,33,'#35333a');oval(101,0,29,24,'#574135');oval(109,-10,27,18,'#413b31');stroke(-61,2,-145,9,'#333239',32);stroke(20,18,96,45,'#39363c',21)})
  }
  scope(320+124*progress,0,1,0,()=>{
   person('贵',86,255,.97,-1,'',-.37,[-115,178,61,42],'sad',1.35)
   weapon(-12,350,1.2,.46)
   stroke(22,204,139,212,'#6a6547',26);oval(83,192,51,30,'#57553d')
  })
  for(let j=0;j<3;j++){const x=66+529*j;stroke(x,617,x+105,377,'#25242c',19);stroke(x+146,619,x+21,421,'#28242b',22)}
  line('M-90 485Q499 642 1400 433','#252329',5)
  falling('snow');rect(0,0,1280,720,'rgba(255,189,96,'+blast*.21+')')
 }
 function s19(){
  rect(0,0,1280,720,grad(0,710,'#243041','#748082','#3c383a'))
  halo(745,313,480,'#f7bb6acc')
  alpha(.87,()=>{hut(874,398,.64);person('珍',817,360,.44,-1,'',0,[],'smile');person('霞',944,406,.39,1,'小',0,[],'smile')})
  scope(296,286,2.66,.19-.25*progress,()=>{c.scale(-1,1);youngFace(sec,true);line('M23 -4L15 11L19 17L12 21M-33 -20L-15 -23','#873e2c',2)})
  p('M-50 405L154 353L302 453L399 411L521 546L683 766H-80Z','#454637',ink,5)
  line('M100 403L277 500L388 437M-9 449L253 676','#a29066',17)
  weapon(115,382,1.8,-.41);falling('snow')
 }
 function s20(){
  camera(475,360,.13,()=>{
   interior('night')
   scope(434,334,1.4,0,()=>{
    for(const x of [-94,94])stroke(x,-119,x,185,'#4e3325',15)
    for(let i=-1;i<=1;i++)rect(i*50-6,-102,13,145,'#68412a')
    rect(-115,-126,230,18,'#925737');rect(-122,35,244,24,'#683823')
    p('M-113 31L-96 -56L-17 -4L24 34L-48 53L-65 141L-127 126Z','#675465',ink,3)
    line('M-113 18L-56 46L-79 134','#a99488',3)
    chrysanthemum(8,2,1);chrysanthemum(33,11,.86)
   })
   person('贵',964,183+progress*28,1.63,1,'',-.31*progress)
   rect(-98,0,198,755,'#2e2020');rect(1126,0,195,755,'#35211d')
  })
 }
 function s21(){
  camera(400,309,.15,()=>{
   interior('night');person('珍',817,166,1.64,1,'',-.21,[-87,170,-146,127])
   quilt(328,337,1.57,'霞')
   scope(383,303,.81,-.44,()=>{rect(-24,-64,45,127,'#d4ceb1');rect(-18,-61,5,120,'#899c92')})
   wood(572);lamp(1104,629,1.14);bowl(870,621,.76,'')
  })
 }
 function s22(){
  camera(656,401,-.14,()=>{
   landscape('dusk');hut(828,447,.92)
   person('珍',938,282,.86,1,'',-.17,[-94,172,-62,152],'smile')
   person('贵',425,311,.97,-1,'',-.28,[-101,153,-122,96],'smile')
   person('霞',602,406,.67,1,'小',-.16,[-95,120,83,136],'smile')
   person('庆',775,433,.59,1,'',-.08,[-83,117,71,138],'smile')
   const x=541+10*sin(beat),y=396+4*sin(beat)
   stroke(x-12,y+25,x+26,y-49,'#794124',4)
   for(let j=0;j<4;j++)scope(x+26,y-49,1,sec*4+j*PI/2,()=>{
    p('M0 0L-20 -30L21 -33L7 -10Z',j%2?'#b2291e':'#ffcd54',ink,1.3)
   })
   oval(x+26,y-49,5,5,'#fff3b4')
   scope(-68,47,1.12,0,grasses)
  })
 }

 // 出城与归来
 function notice(x:number,y:number,z:number,word:string){
  scope(x,y,z,-.04,()=>{
   p('M-121 -154L120 -166L114 161L-114 150L-127 122Z','#e2c694','#633328',3)
   typeAt(word,0,-99,58,'#9f3123')
   for(let i=-3;i<4;i++)for(let j=0;j<11;j++)stroke(i*26,-46+15*j,i*26+8+r()*6,-45+15*j,'#835740',3)
   rect(35,60,56,58,'#a13a27bb');typeAt('印',63,90,37,'#e6ae71')
  })
 }
 function s23(){
  landscape('cold')
  rect(-10,87,543,434,'#81533b')
  for(let j=0;j<10;j++)rect(j*59-19,87,6,442,'#4d3023')
  notice(239,304,1.17,'土改')
  const flash=ease(2.7,2.78)-ease(2.78,3.12),fall=ease(2.75,3.63)
  person('龙',744,268+fall*254,1.21,1,'',-.2-.54*fall,[-32,203,-17,199])
  stroke(654,442+254*fall,829,453+254*fall,'#cfa658',9)
  person('兵',1151,205,1.14,1,'',.035,[-138,110,-98,88])
  weapon(1091+flash*26,322,1.04,-1.54)
  for(let j=0;j<6;j++)oval(29+j*243,644+32*sin(j),144,103,'#262428')
  rect(0,0,1280,720,'rgba(255,231,178,'+flash*.96+')')
  rect(0,0,1280,720,'rgba(23,22,33,'+fall*.78+')')
 }
 function s24(){
  landscape()
  hut(233,400,.49)
  camera(520,348,.09,()=>{
   person('贵',588,222,1.74,-1,'',.19,[-118,120,53,150])
   scope(640,448,1,-.14+.09*sin(sec*2),()=>{
    rect(-150,-88,300,173,'#dec485')
    typeAt('贫  农',-14,-20,59,'#34252a')
    rect(76,12,56,55,'#a33122');typeAt('印',104,42,38,'#f5ceb4')
    palm(-149,22,.1,1.5)
   })
   scope(0,99,1,0,riceField)
  })
 }
 function s25(){
  landscape();pathHome();hut(190,415,.48)
  const f=progress*273
  person('贵',291+f,233,.78,-1,'',-.12,[],'smile',1.03)
  person('珍',141+f,291,.71,-1,'',-.1,[],'smile',1)
  person('霞',452+f,293,.64,-1,'小',-.14,[],'smile',1.3)
  person('庆',668+progress*397,366,.63,-1,'',-.16,[],'smile',1.84)
  scope(-30,52,1.07,0,grasses)
  egret(progress)
 }
 function s26(){
  camera(689,299,.098,()=>{
   clinic()
   rect(395,0,474,720,'#345459');rect(420,18,424,675,'#768f8a')
   rect(425,52,414,97,'#e5d9bc');typeAt('产　房',632,100,56,'#962c28')
   person('医',997-264*progress,191,1.37,1,'',-.12,[-74,152,110,114],'sad',1)
   quilt(209+183*progress,385,1.18,'妻')
   rect(0,634,1255,14,'#b2c7bd')
   const x=1161-264*progress
   bottle(x,190,1.03,.04)
   typeAt('急 诊',208,263,43,'#642b2a')
  })
 }
 function s27(){
  landscape()
  rect(-30,129,578,327,'#aa6e44');rect(58,244,297,220,'#3b2c22')
  p('M-65 153L41 37L436 46L613 167Z','#3d3839')
  for(let j=0;j<20;j++)stroke(36+j*21,57,-48+j*32,149,'#755949',4)
  rect(65,118,330,81,'#edd09a');typeAt('小　学',230,160,54,'#482827')
  const d=progress*580
  for(let j=0;j<4;j++)person(j%2?'霞':'庆',55+j*126+d*.77,328+sin(j)*11,.62,-1,'小',-.13,[],'smile',1.65+j*.105)
  scope(0,0,1,0,()=>{person('庆',607+d*.9,297,.89,-1,'',-.22,[],'smile',2.13)})
  scope(-124*progress,64,1.16,0,grasses)
 }
 function s28(){
  clinic()
  person('庆',299,257,1.91,-1,'',-.05,[-86,159,150,148],'smile')
  person('医',974,183,1.92,1,'',-.18,[-125,154,-93,118])
  wood(531)
  scope(697,395-49*progress,1.25,-.18+.25*progress,()=>{
   rect(-104,-121,208,242,'#d4c48c');rect(-93,-112,186,223,'#eee1ba')
   typeAt('验 血 单',0,-75,31,'#414345');typeAt('徐有庆',0,-23,30,'#45372d')
   stroke(-69,10,68,10,'#88765c',2)
   alpha(ease(1.34,1.63),()=>{typeAt('相 符',0,58,35,'#ac291d');c.strokeStyle='#a93120';c.strokeRect(-61,27,122,58)})
   palm(103,25,-.9,1.42)
  })
  bowl(115,600,.62,'')
 }
 function s29(){
  camera(831,298,.127,()=>{
   clinic();quilt(254,357,1.65,'庆',sec<1.95)
   person('医',1203,202,1.46,1,'',-.2,[-68,132,-115,133])
   const fill=ease(.15,3.63)
   stroke(976,20,976,622,'#5b6663',12);stroke(845,33,978,33,'#343934',8)
   line('M855 463Q866 586 708 516Q511 437 370 518','#b8b9a4',9)
   line('M855 463Q866 586 708 516Q511 437 370 518','#862424',4)
   bottle(854,175,1.55,fill)
   rect(-60,0,1430,735,'rgba(30,47,61,'+fill*.46+')')
   alpha(ease(2.97,4.34),()=>rect(0,0,1280,720,grad(0,720,'#2736421a','#16212bd9')))
  })
 }
 function road(home:boolean){
  const f=home?1-progress:progress
  landscape(home?'night':'dusk')
  gate(1105,397,.38);pathHome()
  if(!home)grave(187,497,1,2)
  else {hut(73,414,.36);halo(106,371,71,'#f7ac4199')}
  const z=.83-.45*f,x=367+536*f,y=613-161*f
  person('贵',x,y-z*426,z,home?1:-1,'',home?-.36:.38,[],'sad',.9)
  if(home)falling('rain')
  else for(let i=0;i<16;i++)chrysanthemum(30+i*18,535+56*r(),.42+r()*.66)
  scope(0,63,1,0,grasses)
  if(home)rect(0,0,1280,720,'#10233945')
 }
 function s30(){road(false)}
 function s31(){road(true)}
 function s32(){
  camera(461,336,.12,()=>{
   interior('night')
   person('贵',939,195+33*progress,1.58,1,'',-.23,[-76,179,-149,164])
   quilt(308,342,1.47,'珍',true)
   wood(583);bowl(732,617,.83,'',true);lamp(163,609,1.04)
   scope(1133,583,.97,0,()=>{
    rect(-45,-195,90,203,'#b5572c');rect(-33,-224,66,38,'#847253')
    line('M43 -174Q116 -189 52 -66','#442d26',13)
    typeAt('囍',1,-107,47,'#e0ad66')
   })
  })
 }
 function s33(){
  camera(649,274,.11,()=>{
   landscape();hut(703,407,.69)
   person('贵',209,227,1.16,-1,'',.09,[-88,203,145,131],'smile')
   person('霞',532,249,1.15,-1,'',-.12,[-36,170,-11,176],'smile')
   person('喜',935-94*progress,202,1.27,1,'',.24+.11*sin(PI*progress),[-58,176,-32,183],'smile')
   scope(0,34,1,0,grasses)
  })
 }
 function s34(){
  camera(646,345,-.104,()=>{
   interior('wedding')
   person('珍',159,320,1.18,-1,'',.05,[],'smile')
   person('贵',1097,282,1.35,1,'',-.12,[],'smile')
   const bow=sin(PI*ease(.69,2.91))
   person('霞',455,252+38*bow,1.4,-1,'喜服',-.15-.33*bow,[-41,182,11,179],'smile')
   person('喜',839,220+44*bow,1.46,1,'新郎',.15-.44*bow,[-22,178,-9,175],'smile')
   rosette(402,196+42*bow,.48)
   wood(540);jar(635,610,1.04);bowl(854,611,.83,'beans');bowl(424,613,.82,'beans')
   falling('confetti')
  })
 }
 function baby(x:number,y:number,z:number){
  scope(x,y,z,.29+.04*sin(beat),()=>{
   p('M-64 3Q-53 -82 11 -73Q63 -68 63 4L61 153Q0 199 -57 145Z','#e2c796',ink,3)
   oval(0,-3,45,48,'#db8a58');oval(-19,11,9,5,'#de684c');oval(20,10,9,5,'#de684c')
   line('M-29 -3Q-17 4 -9 -4M10 -4Q18 3 29 -5','#64372d',3)
   oval(0,23,7,3+2*sin(beat*3),'#803221')
   p('M-63 10L60 91L58 145L-61 126Z','#bb7862')
   line('M59 16L-49 84M-60 19L44 82','#f4daa4',14)
  })
 }
 function s35(){
  clinic();person('医',1021,169,1.51,1,'',-.18,[-87,152,-156,155])
  quilt(251,365,1.43,'霞');bottle(449,123,1.05,.71-.6*progress)
  baby(823,273,1.21)
  const f=ease(2.14,4.01)
  for(let i=0;i<18;i++){
   let x=-77+(i-17)*71+f*752
   rect(x,-10,74,791,grad(0,733,'#b9d3c3','#698887','#3a5c61'))
   rect(x,0,11,789,'#283e4938');rect(x+18,0,8,789,'#fff9ce43')
  }
  rect(0,0,1280,720,'rgba(20,38,49,'+.3*f+')')
 }
 function s36(){
  camera(721,335,.095,()=>{
   interior('night');quilt(426,320,1.41,'珍')
   person('贵',1094,183+47*progress,1.56,1,'',-.1-.28*progress,[-93,202,-156,185])
   wood(556)
   const f=1-ease(2.33,3.18)
   lamp(225,582,1.93,f)
   if(f<.4)steam(231,414,.84)
   rect(0,0,1280,720,'rgba(12,24,38,'+(.49*(1-f))+')')
  })
 }
 function s37(){camera(583,376,.083,()=>dining(3))}
 function s38(){
  const f=ease(1.39,2.9)
  rect(0,0,1280,720,grad(0,720,'#648090','#e0c397','#776355'))
  for(let i=0;i<9;i++){
   const x=i*186-159
   rect(x,162,154,407,'#84685b')
   for(let k=0;k<8;k++)rect(x+13+k%2*68,195+Math.floor(k/2)*89,51,65,'#3a4046')
   stroke(x,0,x,593,'#44392f',9);stroke(x,13,x+186,601,'#625043',6)
  }
  rect(0,570,1280,162,'#675043')
  person('喜',647,213,1.02,1,'',.21,[-137,115,139,124])
  for(const k of [-1,1])scope(640+k*(548-260*f),338,1,k*.04*(1-f),()=>{
   for(const a of [-149,145])stroke(a,-242,a*.3,-450,'#211e21',8)
   rect(-275,-245,550,540,grad(-242,306,'#9a9584','#69655b','#434147'))
   rect(-277,-245,554,19,'#c4ae8a');rect(-271,-223,9,510,'#504a42')
   for(let j=0;j<170;j++)oval(r()*519-258,r()*482-214,1+r()*7,r()*4,'#32272b3a')
   line('M-228 104L-109 42L-91 0L-51 -20L-44 -58M-111 41L-45 52L-10 28','#453d3b',2)
  })
  const hit=ease(2.48,2.85)
  alpha(hit,()=>{for(let i=0;i<131;i++)oval(640+sin(i*2.1)*r()*360,533-r()*300*hit,12+42*r(),8+r()*25,'#ddc9a922')})
  rect(-100,0,1480,720,'rgba(23,24,33,'+ease(2.68,3.65)*.68+')')
 }
 function s39(){camera(482,310,-.28,()=>dining(4))}

 // 豆子、故人、归途
 function s40(){
  interior('night')
  person('老',820,187+26*progress,1.83,1,'探温',-.24,[-93,148,-109,97])
  quilt(325,340,1.4,'苦')
  const x=894-99*ease(.18,2.13)
  scope(x,299-3*progress,1,0,()=>{
   const armPath=`M${900-x} 70L-145 94Q-234 15 -336 0`
   line(armPath,ink,86);line(armPath,'#41505b',78)
   stroke(-324,-36,-334,33,'#91816a',15)
   line('M-188 85L-158 105L-178 66M-125 91L-142 113','#223344',5)
   stroke(-336,0,-404,5,'#ab5c37',38)
   scope(-411,5,1,.16,()=>{
    p('M50 -21L-6 -30L-54 -25Q-63 -15 -49 -11L-68 -7Q-75 2 -61 6L-65 12Q-60 22 -42 22L-26 28L12 28L45 19Z','#cf7c46',dark,3)
    line('M-55 -11L-12 -9M-61 5L-18 3M-57 17L-13 16M-13 -20Q-4 0 13 0','#90422d',2)
    line('M-49 -23L-7 -28L34 -23','#ffd181',3)
   })
  })
  wood(566);lamp(130,593,1.08);bowl(1057,613,.87,'')
 }
 function s41(){
  camera(605,423,.17,()=>{
   interior('night')
   for(let j=0;j<25;j++){
    const x=335+j*24,h=70+r()*62+43*sin(sec*9+j)
    p(`M${x} 625q-40 -19 9 ${-h}q49 73 8 ${h}Z`,j%2?'#e9511c':'#ffbb31')
   }
   rect(0,601,1280,180,'#30252a')
   for(const x of [154,941])rect(x,515,183,98,'#7f4430')
   oval(646,415,451,163,'#1c2025')
   p('M195 387Q257 597 631 595Q1021 589 1097 386Z',grad(384,596,'#706052','#30262b','#121621'),ink,6)
   for(const x of [191,1093])oval(x,389,86,29,'#20242a')
   oval(646,380,457,111,'#a18a69');oval(646,380,445,104,'#251e23');oval(646,382,415,90,'#804025')
   for(let j=0;j<400;j++){
    let a=j*2.4+.27*sin(beat)*.5,b=Math.sqrt(j/400)
    const x=646+377*b*cos(a),y=379+78*b*sin(a)+4*sin(j+t*5)
    oval(x,y,24,13,'#54291d',a);oval(x,y-3,20,11,j%2?'#d48b37':'#ad4c24',a)
    oval(x-5,y-6,6,3,'#ffd579',a)
   }
   for(let j=0;j<90;j++)oval(283+r()*704,342+r()*74,2+abs(5*sin(t*4+j)),3,'#ffc66caa')
   scope(639+174*sin(beat*.56),370+29*cos(beat*.56),1,.5+.31*sin(beat*.56),()=>{
    stroke(0,0,0,-583,ink,40);stroke(0,0,0,-580,'#9f572d',31)
    oval(0,0,90,38,'#71381f');oval(0,-7,84,30,'#b66d33');beans(0,-9,.61)
   })
   for(let j=0;j<6;j++)steam(350+j*112,351,1.69,'#ffedbd')
   halo(636,578,291,'#f7682348')
  })
 }
 function s42(){
  const f=ease(2.18,3.14)
  interior('night')
  alpha(1-f,()=>{
   person('苦',622,245,2.47,1,'',.1,[-62,116,57,112],'smile')
   const lift=sin(beat*1.1)
   stroke(720,454,607,350+46*lift,'#d8a46b',12);oval(604,347+46*lift,29,11,'#794126')
   oval(606,338+46*lift,13,7,'#e69939')
   palm(709,446,.2,2.22)
  })
  wood(497)
  lamp(1065,545,1.39,1-f*.89)
  scope(606+219*f,534+61*f,1.44,-1.16*f,()=>bowl(0,0,1,f>.3?'':'beans',false))
  for(let j=0;j<18;j++){
   const x=672-(215+r()*410)*f,y=561+cos(j)*47-abs(sin(PI*f*3))*80*(1-f)
   if(f<.12)continue
   oval(x,y,17,10,'#361f1e',j+f*5);oval(x-1,y-2,14,8,'#ba642e',j+f*5)
  }
  rect(0,0,1280,720,'rgba(18,22,37,'+f*.41+')')
 }
 function s43(){
  landscape('cold')
  rect(0,0,1280,720,'#1831427e')
  for(let i=0;i<4;i++)grave(164+i*305,395,.83,i)
  grave(717,575,1.79,4)
  scope(236,331,1,.12+.15*progress,()=>{
   scope(0,0,2.09,.4,()=>elder(.89,0))
   p('M-375 480L-306 201L-143 19L-4 144L-9 200L-111 438Z','#303a49',ink,4)
   line('M-155 40L-1 183M-222 176L-141 234','#af8e5e',6)
  })
  const v=ease(.56,2.88)
  scope(311+220*v,437+83*v,1,.29-.46*v,()=>{
   stroke(-217,84,-63,17,ink,87);stroke(-217,84,-63,17,'#45525e',79)
   stroke(-59,18,-6,0,'#a75835',50);palm(0,0,0,2.1)
   if(v<.98)chrysanthemum(48,-35,1.46)
  })
  if(v>=.98)chrysanthemum(576,480,1.46)
  falling('rain')
 }
 function s44(){
  const f=ease(1.48,2.91)
  landscape('dusk');alpha(1-f,()=>mansion())
  scope(652,277,1,0,()=>{
   alpha(1-f,()=>{person('少',0,0,2.06,1,'',-.08,[-109,124,91,157],'smile');scope(-229,265,1.02,-.68,()=>silkFan(1))})
   alpha(f,()=>person('老',0,29,2.13,1,'',-.22,[-63,186,86,131]))
  })
  for(let j=0;j<64;j++){
   const x=f*1620-j*4-68,y=j*12
   if(f>.01&&f<.99)oval(x+sin(j+beat)*26,y,77,10+r()*18,'#fcd47b4d',-.26)
  }
  scope(-40,65,1.05,0,grasses)
 }
 function s45(){
  interior('night')
  for(let i=0;i<5;i++){
   const x=[165,397,562,848,1049][i]
   alpha(.76*(1-ease(.24+i*.56,1.47+i*.56)),()=>person(['珍','霞','庆','喜','苦'][i],x,271+(i===2||i===4?101:0)-22*progress,i===2||i===4?.91:1.26,i<3?-1:1,'',.01,[],'smile'))
  }
  wood(475)
  for(let j=0;j<5;j++)bowl(167+j*221,541+20*sin(j),.65,'')
  person('老',692,279,1.58,1,'',-.22-.12*progress)
  wood(592);lamp(328,615,.91,.8)
 }
 function s46(){
  landscape('cold')
  for(const x of [95,1184]){rect(x,0,33,560,'#522f24');rect(x,0,6,560,'#9c6136')}
  stroke(5,58,1283,58,'#492f22',40)
  scope(784,134,.85,.13*sin(beat),()=>{
   rect(-14,-106,28,107,'#6c3825')
   p('M-18 -2H81V117Q-6 123 -18 78Z',grad(0,120,'#756e64','#dad1aa','#77787a'),ink,4)
   line('M-4 91L77 107','#ffe9bc',6)
  })
  person('民',1045,214,1.3,1,'',-.02,[-113,166,-98,161])
  person('老',254,192,1.42,-1,'',.2,[-121,155,-135-75*ease(.89,2.09),129])
  scope(620,341,1.65,-.01+.05*sin(beat),()=>{
   p('M-120 217Q-146 -75 4 -16L59 110L171 258Z','#834022',ink,3)
   oxFace(.25,.08*sin(beat),1)
  })
  line('M731 466Q1082 554 950 401','#c38643',6)
  wood(526)
  for(let j=0;j<9;j++){
   const f=ease(1.04+.12*j,2.22+.12*j)
   coin(225+f*(573+j*24),546+cos(j*2)*35-129*sin(PI*f),1.13)
  }
 }
 function s47(){
  landscape('dusk')
  camera(709,314,.098,()=>{
   scope(894,263,2.28,-.13+.18*ease(1.61,3.81),()=>{
    c.scale(-1,1)
    p('M-206 278L-164 -9Q-54 -32 3 0L28 179L55 244Z',grad(-42,267,'#cc782f','#55241c'),ink,3)
    oxFace(ease(2.33,2.65)-ease(2.7,3.1),.14*sin(beat*2),sin(beat))
   })
   person('老',295,228,1.86,-1,'',.12,[-72,186,-126,139],'smile')
   line('M749 451Q563 586 526 480',ink,9);line('M749 451Q563 586 526 480','#d5914d',5)
   halo(558,157,225,'#fff18354')
  })
 }
 function s48(){
  const f=progress
  landscape('rise')
  seed=9135;alpha(f,()=>landscape('set'))
  halo(188+887*f,235-146*sin(f*PI),196,'#ffed92cf')
  oval(188+887*f,235-146*sin(f*PI),53,53,'#fff3b2')
  scope(467+208*f,533,1.1,0,walk)
  scope(-20,7,1.03,0,grasses)
 }
 function s49(){
  wood(-30)
  scope(653,337,1+.083*progress,-.073,()=>{
   for(let i=18;i>=0;i--)rect(-178+i,-266+i,370,521,i%2?'#c5975c':'#dec386')
   rect(-189,-275,377,535,'#87291e')
   rect(-173,-275,4,535,'#ce5633');rect(-151,-275,339,535,grad(-275,257,'#dd5831','#b4321e','#8e261d'))
   oval(29,41,122,124,'#e56d3c')
   typeAt('活',17,-150,111,'#fff0c1');typeAt('着',17,-35,110,'#fff0c1');typeAt('余 华',15,88,30,'#ffe9ab')
   p('M-150 214Q-20 137 185 198V260H-150Z','#412126')
   scope(-15,208,.365,0,walk)
  })
  lamp(228,535,2.15,.82)
  for(let j=0;j<9;j++)scope(973+j*43,659,.7+r()*.54,-.35,()=>{
   const bend=sin(beat*.8+j)*24
   line(`M0 122Q-17 -191 ${bend} -400`,'#ba853b',3)
   for(let k=0;k<17;k++)oval(bend+sin(k*3)*11,-400+11*k,6,14,'#f2b449',k%2?.61:-.6)
  })
 }
 function s50(){
  rect(0,0,1280,720,grad(0,715,'#e18151','#ffe490','#e79750','#533040'))
  for(let j=0;j<880;j++){
   let x=r()*1280,y=r()*720
   oval(x+sin(beat+j)*3,y,5+r()*38,r()*1.8,j%3?'#ffefa33a':'#844a3735')
  }
  const x=428+276*progress
  c.save();c.translate(x,316);c.scale(.93,-.79);c.globalAlpha=.41;walk();c.restore()
  for(let j=0;j<168;j++)oval(112+r()*1142,320+r()*246,10+14*r(),.6+r(),j%2?'#ffc65c77':'#fff6c2a1')
  p('M-120 268Q610 231 1420 270V309Q756 285 -120 321Z','#573025')
  scope(x,285,.93,0,walk)
  for(let j=0;j<9;j++){
   const f=(sec*.57+j*.19)%1
   c.beginPath();c.ellipse(166+j*141,382+90*sin(j),f*83,f*14,0,0,2*PI);c.strokeStyle='rgba(255,229,149,'+(1-f)*.79+')';c.lineWidth=2;c.stroke()
  }
  scope(-36,66,1.05,0,grasses)
 }
 function s51(){
  const f=progress
  camera(716,342,-.34,()=>{
   sky();village();paddies()
   scope(600+97*f,450,.58,0,walk)
   c.save();c.globalAlpha=.36;c.translate(600+97*f,459);c.scale(.58,-.39);walk();c.restore()
   scope(-26,0,1.07,0,grasses)
   willows(-21,-38,.84)
   for(let i=0;i<5;i++)scope(552+49*i+sec*39,145+29*sin(i)-8*sec,.8,0,()=>{
    const v=11*sin(beat+i)
    line(`M-17 ${v}Q-5 -5 0 2Q6 -5 17 ${v}`,'#503128',2)
   })
  })
  alpha(ease(1.15,2.16),()=>{typeAt('活',1104,113,81,ink);typeAt('着',1104,191,81,ink);rect(1145,185,27,51,'#9c241f');typeAt('余',1158,197,21,'#ffd693');typeAt('华',1158,220,21,'#ffd693')})
 }


 const scenes=[s07,s08,s09,s10,s11,s12,s13,s14,s15,s16,s17,s18,s19,s20,s21,s22,s23,s24,s25,s26,s27,s28,s29,s30,s31,s32,s33,s34,s35,s36,s37,s38,s39,s40,s41,s42,s43,s44,s45,s46,s47,s48,s49,s50,s51]
 // 以整数帧落点切换镜头。
 if(t<cut){field();legend()}
 else if(t<10)portrait()
 else if(t<479/30)memories()
 else if(t<616/30)emptyFields()
 else if(t<753/30)burial()
 else if(t<30)heir()
 else scenes[frame]()
 // 飘动的草屑只亮在逆光面。
 seed=231
 for(let i=0;i<62;i++){
  const x=(r()*1340+t*(8+16*r()))%1340,y=170+((r()*525-8*t)%525+525)%525+10*sin(t*1.2+i)
  const a=.5+.5*sin(t*2+i*.64)
  oval(x,y,(close?3:1.8)*a+.1,a+.14,'#ffe39caa',sin(i+t))
 }
 c.save();c.globalCompositeOperation='overlay';c.globalAlpha=.39
 const texture=grain()
 for(let y=0;y<720;y+=360)for(let x=0;x<1280;x+=640)c.drawImage(texture,x,y,640,360)
 c.restore()
 rect(0,522,1280,200,grad(522,722,'#100e1800','#0f0d174a','#100c16bb'))
 const lines:[[number,number,string],...Array<[number,number,string]>]=[
  [.18,2.93,'老人只赶着一头牛，'],[3.02,5.29,'却喊了六个名字。'],
  [5.38,7.49,'他叫福贵，'],[7.59,9.97,'牛也叫福贵。'],
  [10.02,11.4,'他又挨个儿喊起了'],[11.42,15.78,'家珍、凤霞、有庆、二喜、苦根。'],
  [16.16,17.82,'没人应声。'],[18.04,20.44,'田里只有一人一牛。'],
  [20.63,22.5,'这五个亲人，'],[22.62,24.98,'都是他亲手埋的。'],
  [25.28,26.58,'从前，'],[26.61,29.97,'他是家有百亩良田的地主少爷。']
 ]
 if(t>=30&&captions[frame]){
  const start=sequence[frame]/30,parts=captions[frame].split('|')
  const split=parts.length===1?duration:duration*Math.min(.6,Math.max(.38,parts[0].length/(parts[0].length+parts[1].length)))
  lines.push([start+.05,start+split-.035,parts[0]])
  if(parts[1])lines.push([start+split,start+duration-.04,parts[1]])
 }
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

from pathlib import Path
import json,subprocess
import numpy as np
from scipy import signal
root=Path('src/utils/huozhe')
dest=Path('resources/canvas-examples/huozhe')
dest.mkdir(parents=True,exist_ok=True)
sr=24000
cuts=json.loads((root/'story.ts').read_text(encoding='utf8').split('cuts=')[1].split(';')[0])
length=cuts[-1]*800
events=[]
parts=[]
def at(i):return cuts[i]/30
def duration(i):return at(i+1)-at(i)
def put(t,x,v,pan=0):
 parts.append((round(t*sr), (x*v)[:,None]*np.sqrt([1-pan,1+pan])))
def event(group,name,t,fn,*args):
 # Align the transient to the first matching video frame. Keep pre-roll and reverb.
 parts.clear()
 frame=round(t*30)
 if not 0<=frame<cuts[-1]:return
 fn(frame/30,*args)
 start=max(0,min(n for n,_ in parts))
 stop=min(length,max(n+len(x) for n,x in parts)+round(.302*sr))
 data=np.zeros((stop-start,2))
 for n,x in parts:
  if n>=stop:continue
  a=max(0,start-n)
  data[n+a-start:min(stop,n+len(x))-start]+=x[a:stop-n]
 dry=data.copy()
 for dt,g in [(.033,.089),(.069,.06),(.102,.05),(.167,.037),(.302,.022)]:
  n=round(dt*sr)
  data[n:]+=dry[:-n,::-1]*g
 data*=1.07
 data*=np.minimum(1,(length-np.arange(start,stop))/.81/sr)[:,None]
 data[:48]*=np.linspace(0,1,48)[:,None]
 data[-240:]*=np.linspace(1,0,240)[:,None]
 events.append((group,name,frame,start,data))

rng=np.random.default_rng(5193)
U=rng.uniform
pi=np.pi
b=60/79
time=lambda s:np.arange(round(s*sr))/sr
def clip(x):return np.clip(x,0,1)
def noise(x,l,h):
 m=signal.sosfilt(signal.butter(2,[l,h],btype='bandpass',fs=sr,output='sos'),rng.normal(size=len(x)))
 return m/max(1e-6,np.std(m))
def air(start,d,l,h,v,pan=0,attack=.06,release=.16):
 x=time(d)
 e=clip(x/attack)*clip((d-x)/release)
 put(start,noise(x,l,h)*e,v,pan)
def gust(a,d,v=.016):
 for ch in [-.7,.7]:
  x=time(d);e=clip(x/1.1)*clip((d-x)/1.32)*(.68+.27*np.sin(2.1*x+ch)+.14*np.cos(3.61*x))
  put(a,e*(noise(x,75,336)+.33*noise(x,510,1288)+.12*noise(x,2700,6960)),v,ch)
def impact(t,f,v,pan=0,decay=.09):
 x=time(decay*7)
 z=(np.sin(2*pi*f*x+2.8*(1-np.exp(-68*x)))+.42*np.sin(2*pi*f*2.28*x)+.26*noise(x,90,850))*np.exp(-x/decay)
 z+=.75*noise(x,235,4800)*np.exp(-x/(decay*.19))
 put(t,z*clip(x/.001),v,pan)
def ring(t,f,v,d=.4,p=0,mode=0):
 modes=[[1,1.47,2.37,3.75,4.77,6.16],[1,1.99,3.02,4.92],[1,1.31,2.74,3.4,4.54]][mode]
 x=time(d*6);y=np.zeros(len(x))
 for j,m in enumerate(modes):
  if f*m>10800:continue
  y+=np.sin(2*pi*f*m*x+U(0,2))*np.exp(-x*(1+j*.47)/d)/(1+j*.48)
 put(t,y*clip(x/.002),v,p)
 impact(t,f*.61,v*.5,p,.021)
def bell(t,v=.09,p=.15):
 ring(t,534,v,.44,p);ring(t+.094,704,v*.49,.23,p+.08,2)
def step(t,v=.1,p=.1):
 impact(t,U(78,116),v,p,.055)
 impact(t+.057,U(145,192),.39*v,p,.042)
 x=time(.31)
 put(t-.029,(.16*noise(x,312,1208)+.12*noise(x,1760,5200))*np.sin(pi*x/.31)**2*(1+.57*np.sin(184*x)),v,p)
 for j in range(6):impact(t+U(.04,.18),U(420,1060),v*U(.04,.125),p,.009)
def rustle(t,v):
 for j in range(4):air(t+j*.061,U(.11,.34),430,4300,v*U(.38,.85),U(-.42,.42))
def boom(t,v,p):
 x=time(2.6)
 y=noise(x,38,130)*np.exp(-x/.47)+.62*noise(x,102,720)*np.exp(-x/.27)+.44*noise(x,930,4500)*np.exp(-x/.067)
 put(t,y*clip(x/.004),v,p);impact(t,56,v*1.31,p,.145)
 for j in range(3):put(t+.159*(j+1),y,v*.32/(1+j),-p)
def clink(t,p=.1):ring(t,U(1360,1570),.046,.136,p,2);impact(t+.02,268,.037,p,.055)
def heartbeat(t,v):
 impact(t,58,v,.02,.094);impact(t+.21,61,v*.6,.02,.065)
def lowing(t):
 x=time(1.51);f=110+24*np.sin(3*x)-12*x+2*np.sin(14*x)
 ph=np.cumsum(f)*2*pi/sr
 z=sum(np.sin(ph*i)/(1+abs(i-3)) for i in range(1,9))
 put(t,z*np.sin(pi*x/1.51)**1.45,.038,-.23)
# Calls use shot-relative times in seconds.
def cue(i,dt,name,fn,*args,group='拟音'):
 event(group,name,at(i)+dt,fn,*args)
def walk(i,stepTime,count,name='脚步',vol=.08,first=0.03):
 for j in range(count):
  if first+j*stepTime>=duration(i) or at(i)+first+j*stepTime>=at(-1)-.55:break
  cue(i,first+j*stepTime,name,step,vol,-.35+j*.7/count,group='脚步')
def wind(i,d):
 cue(i,0,'田野风声',gust,d,group='风雨')
def birds(i):
 for j in range(4):
  cue(i,.22+.31*j,'鸟鸣',chirp,group='鸟兽')
def chirp(t):
 d=U(.096,.29);x=time(d);f=U(1670,2440)
 put(t,np.sin(2*pi*np.cumsum(f*(1+.195*np.sin(13*x)-x))/sr)*np.sin(pi*x/d)**2,.021,U(-.78,.78))
def rain(t,d):
 for p in [-.65,.65]:
  air(t,d,1320,8400,.011,p,.55,.75)
  for j in range(int(16*d)):
   x=time(.061);f=U(700,2570)
   put(t+U(0,d),np.sin(2*pi*x*f*(1+8*x))*np.exp(-x/.009),U(.009,.033),p)
def bubble(t):
 x=time(.112);f=U(183,745)
 put(t,np.sin(2*pi*f*x*(1+6*x))*np.exp(-x/.023)*clip(x/.002),U(.012,.048),U(-.41,.37))
def dice(t,j,n):
 impact(t,568+17*j+12*n,.12/n**.55,(j-1)*.49,.031)
 impact(t+.04,741,.05/n,.1,.018)
for i,d in [(0,8),(3,4.57),(6,4.41),(13,8),(17,9),(20,7),(30,4.55),(42,4.2),(45,9),(47,7),(50,10.1)]:wind(i,d)
for i in [0,13,15,20,32,46,51]:birds(i)
for i in [0,3,6,46,47,49,50,51]:
 walk(i,b,int(duration(i)/b)+1,'蹄声',.071 if i==0 else .046,0)
 for j in range(3 if i==0 else 1):
  cue(i,.39+j*1.57,'牛铃',bell,.073 if i in (0,47) else .058,group='牛铃')
for i,t in [(1,.39),(1,1.96),(44,.45),(51,3.13)]:cue(i,t,'牛铃',bell,.086,group='牛铃')
for j in range(7):cue(0,.08+j*b,'犁土',air,.55,150,1690,.017,-.16,.088,.22)
for j in range(5):cue(4,.365+j*b,'碗筷轻响',clink,(j-2)*.22)
cue(5,1.44,'门轴',air,1.62,87,458,.025)
cue(5,3.06,'关门',impact,79,.154,0,.14)
cue(5,3.14,'门环',impact,189,.067)
for j in range(4):cue(7,(j+1)*pi/6,'赌桌骰子',dice,0,j+1)
walk(8,.69,4)
cue(9,.68,'挥袖',rustle,.045)
cue(9,duration(9)*.29,'挥掌',impact,239,.096)
cue(9,duration(9)*.58,'发簪落地',ring,1350,.067,.29,-.26,2)
for j in range(3):
 for n in range(1,5):
  cue(10,duration(10)*(n/4+.06*j)/1.5,'骰子'+str(j+1)+' · 第'+str(n)+'次落桌',dice,j,n,group='骰子')
cue(11,.18,'契纸',rustle,.043)
cue(11,duration(11)*.49,'落印',impact,98,.19,.05,.122)
for i in [12,36]:cue(i,duration(i)*.48,'灯灭',air,.96,400,2414,.023)
walk(13,.69,6)
for j in [1,2]:
 cue(14,j*b*2,'锄地',step,.14,.21)
 cue(14,j*b*2,'泥土飞散',air,.35,212,2600,.029,.23)
walk(15,.69,6)
walk(16,.69,6)
for j in range(6):
 for z in [-1,1]:cue(17,.13+j*.69+.09*z,'行军',step,.076,z*.38,group='脚步')
for dt,p in [(.45,-.48),(2.29,.35)]:cue(18,dt,'炮击',boom,.115,p,group='冲击')
walk(20,.69,6)
for i in [19,22,38,40]:
 cue(i,.44,'瓷碗',clink,-.24)
 if i in [22,38]:cue(i,2.28,'碰筷',clink,.26)
cue(23,2.65,'枪响',boom,.105,-.15,group='冲击')
for t in [.45,2.34]:cue(24,t,'纸张飘动',rustle,.032)
for i in (25,26,27):walk(i,.325,int(duration(i)/.325),'赤脚奔跑',.054 if i==26 else .086)
cue(25,.16,'上课铃',ring,863,.069,.84,-.26,1)
for j,v in enumerate([.144,.131,.123,.09]):cue(28,.15+j**1.3*.72,'心跳',heartbeat,v,group='心跳')
for i in [29,41]:
 wind(i,duration(i))
 cue(i,0,'雨声',rain,duration(i),group='雨滴')
walk(30,.69,6,'夜路脚步')
for i,t in [(31,1.2),(34,.39),(35,1.43),(48,.05)]:cue(i,t,'衣料摩擦' if i!=48 else '翻页',rustle,.026)
for j in range(16):cue(33,.12+j*.097,'爆竹',impact,U(150,486),U(.025,.073),U(-.6,.6),.036)
for j,r in enumerate([1,1.25,1.5,2]):cue(33,b*(j+.3),'喜乐',ring,392*r,.043,.46,.23,1,group='喜乐')
cue(37,1.14,'水泥板移动',air,.91,75,420,.041)
cue(37,2.05,'水泥板合拢',impact,64,.188,.01,.179,group='冲击')
cue(37,2.08,'尘土',air,1.76,130,1683,.028,.17,.02,1.54)
cue(39,0,'炉火',air,4.33,252,1262,.018,0,.3,.48,group='炉火')
for j in range(63):cue(39,U(.08,4.24),'煮豆气泡',bubble,group='沸水')
for j,u in enumerate([pi/9,2*pi/9,1]):
 cue(40,duration(40)*(.51+.4*u),'豆子落桌',impact,842+97*j,.088/(j+1),.38+j*.08,.026)
for i,t in [(42,.76),(44,1.85)]:cue(i,t,'牛鸣',lowing,group='鸟兽')
for j in range(14):cue(43,duration(43)*(.36+j*.031),'铜钱落下',ring,U(1560,2210),.041,.121,U(-.31,.31),2,group='铜钱')
# Single sample bank with guard gaps. Metadata uses sample offsets, not rounded seconds.
events.sort(key=lambda e:e[3])
bank=[];offset=0;rows=[]
for group,name,frame,start,data in events:
 bank.extend([data,np.zeros((1200,2))])
 peaks=[round(float(np.max(np.abs(window)))**.5*100) for window in np.array_split(data,64)]
 rows.append([group,name,frame,start,offset,len(data),peaks])
 offset+=len(data)+1200
subprocess.run(['ffmpeg','-v','error','-y','-f','s16le','-ar','24000','-ac','2','-i','pipe:0','-codec:a','libmp3lame','-q:a','2',str(dest/'events.mp3')],input=(np.clip(np.vstack(bank),-1,1)*32767).astype('<i2').tobytes(),check=True)
(root/'events.json').write_text(json.dumps(rows,ensure_ascii=False,separators=(',',':')).replace('],["','],\n["'),encoding='utf8')
print(len(rows),'events',offset/sr,'seconds')

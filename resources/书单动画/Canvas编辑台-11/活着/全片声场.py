"""按编辑台的帧号安排双声道拟音和音乐包络。先执行 node 同步.mjs --draft。"""
import json
from pathlib import Path
import os, subprocess
import numpy as np
from scipy.signal import butter, sosfilt
from scipy.io.wavfile import write, read

os.chdir(Path(__file__).parent)
board=json.loads(Path('校对.json').read_text('utf8'))
clips=next(t['clips'] for t in board['tracks'] if t['kind']=='animation')
sr=48000
total=round((clips[-1]['start']+clips[-1]['duration'])*sr)
bus=np.zeros((total,2),np.float32)
rng=np.random.default_rng(16079)
pi=np.pi
def stamp(i):
    return clips[i-1]['start']
def duration(i):
    return clips[i-1]['duration']
def clock(d):
    return np.arange(round(sr*d))/sr
def band(t,lo,hi):
    v=sosfilt(butter(3,[lo,hi],fs=sr,btype='bandpass',output='sos'),rng.standard_normal(len(t)))
    return v/max(np.std(v),.00001)
def osc(f):
    return np.sin((2*pi/sr)*np.cumsum(f))
def put(at,y,pan,gain):
    p=np.clip(pan,-.95,.95)
    y[:60]*=np.linspace(0,1,60)
    y[-100:]*=np.linspace(1,0,100)
    for channel in (0,1):
        side=channel*2-1
        a=int(at*sr)+round(max(0,-p*side)*29)
        n=min(len(y),total-a)
        if n>0:bus[a:a+n,channel]+=y[:n]*(gain*np.sqrt((1+p*side)/2))
def rust(at,d,p,vol=.02,lo=270,hi=4100):
    t=clock(d)
    put(at,band(t,lo,hi)*np.sin(pi*t/d)**1.7*(.8+.22*np.sin(t*35)),p,vol)
def tap(at,p,hz=212,vol=.073,kind='wood'):
    t=clock(.65)
    if kind=='ceramic':env=10;ratios=[1,1.63,2.88,4.15]
    elif kind=='metal':env=6;ratios=[1,1.011,1.85,2.58,4.13]
    else:env=37;ratios=[1,1.44,2.9]
    y=sum(np.sin(2*pi*t*hz*r)*np.exp(-env*(r*.4+.6)*t)/r for r in ratios)
    y+=band(t,820,5300)*np.exp(-138*t)*.72
    put(at,y,p,vol)
    put(at+.068,y.copy(),-p,.085*vol)
def foot(at,p,vol=.06,ground='soil'):
    t=clock(.29)
    y=(band(t,60,199)+band(t,250,1200)*.53)*np.exp(-t*25)
    put(at,y,p,vol)
    if ground=='soil':rust(at-.026,.138,p,vol*.49,630,4000)
    elif ground=='mud':rust(at,.18,p,vol*.54,410,2500)
    else:tap(at,p,163,vol*.42)
def bird(at,p,g=.026):
    for j in range(3):
        d=rng.uniform(.081,.18)
        t=clock(d)
        v=osc(rng.uniform(1600,2450)*(1+.18*np.sin(t*4/d)+.02*np.sin(t*142)))*np.sin(pi*t/d)**1.55
        put(at+j*.211,v,p,g)
        put(at+j*.211+.147,v.copy(),-p,.19*g)
def pebbles(at,d,p,n,g=.017):
    for _ in range(n):
        t=clock(.075)
        sig=(band(t,150,690)+.36*band(t,1600,6600))*np.exp(-t*rng.uniform(52,116))
        put(at+d*rng.random(),sig,p+rng.uniform(-.27,.27),g*rng.uniform(.38,1.2))
def boom(at,p,g=.17):
    t=clock(1.36)
    y=(band(t,47,129)*np.exp(-4*t)+band(t,137,399)*np.exp(-11*t)+.63*band(t,890,4400)*np.exp(-67*t))
    put(at,y,p,g);put(at+.185,y.copy(),-p,g*.27)
def low(at,p,f=117):
    t=clock(1.32)
    phase=2*pi*np.cumsum(f*(.86+.15*np.sin(pi*t)+.018*np.sin(25*t)))/sr
    y=sum(np.sin(phase*k)*(.7/k+.34*np.exp(-((k*f-386)/129)**2)) for k in range(1,11))
    put(at,y*np.sin(pi*t/1.32)**1.7,p,.059)
def kettle(at,p,d):
    rust(at,d,p,.035,175,645)
    for _ in range(85):
        t=clock(.08)
        put(at+rng.uniform(0,d),osc(rng.uniform(305,1044)*(1+11*t))*np.exp(-t*50),p+rng.uniform(-.25,.25),rng.uniform(.008,.026))
def sigh(at,p):
    rust(at,.7,p,.037,135,512);rust(at+.14,.68,p,.022,664,2507)

# 片头沿用已校准的蹄声、牛铃和田野环境。
if not Path('晚风30.wav').exists():subprocess.run(['python','田野声场.py'],check=True)
rate,prologue=read('晚风30.wav')
assert rate==sr
bus[:len(prologue)]=prologue/32768
# 房间、田野、雨夜各自的底声，桥接镜头首尾。
for i in range(7,52):
    a=stamp(i);d=duration(i)
    exterior=i in [7,13,14,17,18,19,22,23,24,25,27,30,31,33,38,43,44,46,47,48,50,51]
    rain=i in [17,31,43]
    for p in (-.85,.85):
        t=clock(d+.54)
        env=np.minimum(1,np.minimum(t/.4,(d+.54-t)/.42))
        if rain:
            y=band(t,110,820)*.85+band(t,1550,11500)*.63
            pebbles(a,d,p,61,.008)
        elif exterior:
            y=(band(t,70,392)+band(t,710,2350)*.32)*(.82+.22*np.sin(t*3.1+p))
        else:
            y=.38*band(t,54,421)+.13*band(t,710,2030)
        put(a-.27,y*env,p,.019 if rain else .013)
    if i in [7,13,14,22,24,25,27,33,44,47,48,51]:bird(a+.46,(-1)**i*.68,.021)
    if i in [15,16,20,21,32,36,37,39,40,41,42,45,49]:pebbles(a,d,-.67,26,.009)
    if i in [13,17,18,25,26,27,30,31]:
        gap={27:.36,30:.835,31:.835}.get(i,.72)
        for j,dt in enumerate(np.arange(.15,d,gap)):
            pos=(-.56+dt*1.16/d)*(-1 if i==31 else 1)
            foot(a+dt,pos,.057,'mud' if rain else 'floor' if i==26 else 'soil')
            if i in [13,17,25,27]:foot(a+dt+.17,pos-.26,.031)
    if i in [8,9,10,11,12,15,16,21,28,32,33,34,35,36,39,40,45]:
        rust(a+.29,.86,-.31,.023);rust(a+2.12,.81,.4,.015)
# 八仙桌上的牌九、筹码、押印和碰倒的茶盏。
for i in [8,9,10]:
    a=stamp(i)
    for _ in range(12):tap(a+rng.uniform(.08,4),rng.uniform(-.81,.77),rng.uniform(303,530),.029)
    for _ in range(8):tap(a+rng.uniform(.62,3.36),.64,rng.uniform(1093,1684),.012,'metal')
for j in range(3):tap(stamp(8)+1.65+j*.17,-.25+.25*j,340+40*j,.098)
rust(stamp(9)+1.75,.36,-.24,.072);tap(stamp(9)+2.08,-.29,164,.084)
rust(stamp(10)+.74,1.35,.12,.04,650,2400)
rust(stamp(11)+.22,.62,-.22,.025);tap(stamp(11)+2.03,.21,166,.18)
rust(stamp(11)+2.72,1.43,.58,.048,2100,6890)
tap(stamp(12)+2.41,-.19,1002,.069,'ceramic');sigh(stamp(12)+.75,.48)
for j in range(4):
    a=stamp(14)+.57+j*1.14
    foot(a,.3,.104);pebbles(a,.24,.4,27);rust(a-.45,.37,.18,.037)
    tap(a,.35,384,.045,'metal')
for i in (15,16,32,37,39):
    a=stamp(i);tap(a+.54,-.23,945,.041,'ceramic');tap(a+2.08,.25,1110,.024,'ceramic')
    if i in (15,16):kettle(a+.16,-.18,3.7)
# 城楼、战场的远近回声和骤静。
tap(stamp(17)+1.32,.34,536,.047,'metal')
for dt,p,g in [(0,.63,.12),(1.52,-.6,.09),(3.04,.25,.15)]:
    boom(stamp(18)+dt,p,g)
rust(stamp(19),3.85,.29,.036,70,340)
tap(stamp(20)+1.07,-.41,183,.043);sigh(stamp(21)+.74,-.43)
for i in range(17):rust(stamp(22)+.19+.23*i,.118,-.1,.021,620,3100)
boom(stamp(23)+2.735,.58,.133);rust(stamp(24)+.7,2.21,.12,.041,1440,6800)
for i in [26,28,29,35]:
    tap(stamp(i)+.79,.37,1358,.025,'ceramic');rust(stamp(i)+.16,.65,-.63,.029)
for j in range(5):
    for off in (0,.133):tap(stamp(29)+.17+j*.78+off,-.24,69,.061*(1-j*.13))
for j in range(11):tap(stamp(34)+.41+j*.122,rng.uniform(-.68,.72),rng.uniform(126,387),.074)
tap(stamp(34)+2.3,.3,1289,.038,'ceramic');tap(stamp(34)+2.53,-.46,1272,.036,'ceramic')
rust(stamp(35)+2.19,1.97,-.49,.047,240,2900)
sigh(stamp(36)+.65,-.1);rust(stamp(36)+2.68,.45,-.72,.043)
# 混凝土板、锅灶、碗沿和滚落的豆子。
rust(stamp(38)+1.18,1.76,.1,.057,65,330)
tap(stamp(38)+1.65,-.58,656,.048,'metal')
boom(stamp(38)+2.71,.08,.192);pebbles(stamp(38)+2.81,1.1,.23,92,.027)
sigh(stamp(40)+1.46,-.44)
kettle(stamp(41),.04,4.25)
for dt in [.78,2.14,3.53]:tap(stamp(41)+dt,.08,443,.048,'metal')
tap(stamp(42)+.76,-.02,934,.048,'ceramic')
tap(stamp(42)+2.73,.31,724,.083,'ceramic');pebbles(stamp(42)+2.52,.98,-.22,74,.031)
rust(stamp(43)+.71,1.88,-.39,.034)
rust(stamp(44)+1.26,1.44,-.2,.052,112,789)
for j in range(9):tap(stamp(46)+2.22+.12*j,.28+j*.034,1082+j*47,.028,'metal')
low(stamp(47)+1.07,.35);sigh(stamp(47)+2.59,.22)
for i in (48,49,50,51):
    for j in range(4):
        a=stamp(i)+.28+j*1.52
        if a>stamp(i)+duration(i)-.15:continue
        if i!=49:
            foot(a,.29,.055,'mud');foot(a+.42,.17,.041,'mud')
            tap(a+.03,.42,681,.032,'metal')
        else:rust(a,.74,.18,.028,960,4030)
bird(stamp(51)+2.86,-.45)
bus[-sr:]*=np.linspace(1,0,sr)[:,None]
write('人间声场.wav',sr,(np.clip(bus,-1,1)*32767).astype('int16'))
# 按乐段平衡动态，保留原轨音量供编辑台独立调整。
src=next(Path('../../').glob('BGM*/*/Hero*.mp3'))
music=np.frombuffer(subprocess.check_output(['ffmpeg','-loglevel','error','-i',str(src),'-t','232.5','-ar',str(sr),'-ac','2','-f','f32le','-']),np.float32).reshape(-1,2)
assert len(music)==total
points=[(0,0),(.035,.75),(9.7,.75),(10.56,.61),(11.93,.51),(12.17,.38),(15.35,.38),(16,.305),(19.95,.31),(20.53,.277),(24.7,.277),(25.1,.39)]
for i,gain in [(7,.39),(12,.305),(13,.38),(18,.304),(19,.33),(22,.41),(23,.32),(25,.39),(29,.235),(30,.31),(34,.4),(35,.29),(38,.26),(39,.32),(40,.41),(42,.32),(43,.315),(44,.37),(46,.32),(48,.31),(50,.285),(51,.27)]:
    a=stamp(i);points.extend([(a-.47,points[-1][1]),(a+.03,gain)])
points.extend([(231,.27),(232.5,0)])
times,levels=zip(*points)
out=np.zeros_like(bus)
for j in range(0,total,sr*4):
    k=min(j+sr*4,total)
    out[j:k]=music[j:k]*np.interp(np.arange(j,k)/sr,times,levels)[:,None]
write('Hero全曲.wav',sr,(np.clip(out,-1,1)*32767).astype('int16'))
print('seconds',total/sr,'peak',np.max(abs(out*.5+bus)),'effects',np.max(abs(bus)))

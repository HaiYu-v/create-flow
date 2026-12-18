"""按蹄步与抚摸时刻制作双声道拟音。运行前需安装 numpy、scipy 及 ffmpeg。"""
import subprocess, os
from pathlib import Path
import numpy as np
from scipy.io.wavfile import write
from scipy.signal import butter, sosfilt
os.chdir(Path(__file__).parent)
rng=np.random.default_rng(6154)
sr=48000
bus=np.zeros((30*sr,2))
pi=np.pi
def time(s):
    return np.arange(round(s*sr))/sr
def noise(t,lo,hi):
    y=sosfilt(butter(3,[lo,hi],fs=sr,btype='bandpass',output='sos'),rng.normal(size=len(t)))
    return y/(np.std(y)+1e-10)
def put(at,y,pan,gain):
    # 近耳和远耳之间最多相差约 0.56 毫秒。
    y=y*np.minimum(1,np.arange(len(y))/80)*np.minimum(1,np.arange(len(y))[::-1]/480)
    for ch in range(2):
        side=2*ch-1
        start=round(at*sr)+round(max(0,-side*pan)*27)
        n=min(len(y),len(bus)-start)
        if n>0:
            bus[start:start+n,ch]+=y[:n]*gain*np.sqrt((1+side*pan)/2)
def tone(f):
    return np.sin((2*pi/sr)*np.cumsum(f))
t=time(10)
for p in [-.85,.85]:
    w=noise(t,85,430)*.77+noise(t,650,2450)*.29+noise(t,3700,8100)*.13
    put(0,w*(.7+.23*np.sin(2.3*t+p)+.12*np.sin(3.7*t-p)),p,.015)
    n=noise(t,2400,5100)
    put(0,n*(.5+.5*np.sin(2*pi*13*t+p))**3*(.64+.31*np.sin(4*t+p)),p,.004)
# 远处两组鸟鸣，带有逐渐消散的回声。
for a,f,p in [(.38,2180,-.72),(.59,2440,-.67),(.83,2010,-.58),(3.34,1840,.59),(3.52,2070,.66),(8.74,2260,-.68),(9.0,2000,-.59)]:
    d=rng.uniform(.115,.203);t=time(d);x=t/d
    y=tone(f*(1+.16*np.sin(4*x)+.021*np.sin(85*t)))*np.sin(pi*x)**1.7
    put(a,y,p,.023);put(a+.115,y,-p,.004)
# 牛蹄踩水，泥浆挤压与短促的水珠声。
for i,a in enumerate(np.arange(.035,5.33,.38)):
    a+=.041*(i%2)
    pan=.08+a*.059+(.1 if i%2 else -.13)
    amp=rng.uniform(.78,1.12)
    t=time(.32)
    y=noise(t,56,172)*np.exp(-27*t)+.62*tone(135*np.exp(-10*t)+40)*np.exp(-25*t)
    put(a,y,pan,.102*amp)
    put(a+.006,(noise(t,380,1700)+.6*noise(t,1800,4950))*np.exp(-16*t)*(.65+.35*np.cos(122*t)),pan,.041*amp)
    for _ in range(18):
        t=time(.047)
        put(a+rng.uniform(.008,.184),tone(rng.uniform(580,2900)*(1+13*t))*np.exp(-105*t),pan+rng.uniform(-.1,.1),rng.uniform(.004,.023))
for a in np.arange(.65,5.33,.76):
    t=time(.31)
    put(a,(noise(t,75,390)+.4*noise(t,590,1780))*np.exp(-16*t),-.39+a*.045,.045)
# 犁木拉动，牛铃震动的非整数倍泛音。
for a in [.93,2.43,3.93]:
    t=time(.37)
    y=tone(246+63*np.sin(12*t)+9*np.sin(94*t))+.5*noise(t,360,680)
    put(a,y*np.sin(pi*t/.37)**2,-.23,.014)
for a,v,p in [(.12,.047,.17),(1.57,.032,.24),(2.35,.019,.26),(3.09,.041,.32),(4.59,.031,.34),(5.52,.019,.57),(7.03,.027,.48)]:
    t=time(1.24)
    y=sum(amp*np.sin(2*pi*hz*t)*np.exp(-decay*t) for hz,amp,decay in [(685,1,4),(693,.45,4.4),(1260,.65,6.9),(1781,.52,9),(2847,.26,12),(3964,.1,18)])
    put(a,y,p,v);put(a+.065,y,-p,v*.15)
# 布袖掠过、手掌擦过牛毛，再接一声鼻息和低哞。
for a,d,p in [(5.8,.95,-.31),(6.88,.58,.16),(7.67,.58,.11),(8.66,.55,.15)]:
    t=time(d)
    put(a,noise(t,670,4600)*np.sin(t*pi/d)**2*(.79+.21*np.sin(58*t)),p,.014)
for a,d in [(5.46,.64),(8.11,1.32)]:
    t=time(d);x=t/d
    y=noise(t,84,322)*.95+noise(t,530,1140)*.33+noise(t,1780,3900)*.19
    put(a,y*np.sin(pi*x)**1.4*(.81+.19*np.cos(t*32)),.37,.045)
t=time(1.42);x=t/1.42
f=96+19*np.sin(pi*x**.65)-11*x+1.7*np.sin(t*26)+.8*noise(t,5,14)
phase=2*pi*np.cumsum(f)/sr
y=sum(np.sin(phase*k+.13*k)*(1.25/k+.4*np.exp(-((k*f-374)/95)**2)+.15*np.exp(-((k*f-735)/129)**2)) for k in range(1,13))
put(7.26,y*np.sin(pi*x)**1.6,.31,.069)
put(7.34,y*np.sin(pi*x)**1.6,-.26,.011)
# 五声由远到近的泛音，声音从左向右移，和亲人的出现同步。
for i,(at,hz,pan) in enumerate([(11.42,523.25,-.28),(12.18,659.25,.18),(12.94,783.99,-.02),(13.69,587.33,.64),(14.45,880,.38)]):
    t=time(1.6)
    y=sum(g*np.sin(2*pi*hz*f*t)*np.exp(-t*d) for g,f,d in [(1,1,3.2),(.27,2.003,5.6),(.16,3.06,8.5)])
    put(at,y*(1-np.exp(-t*39)),pan,.021)
    put(at+.12,y*(1-np.exp(-t*34)),-pan,.009)
# 风吹稻叶和柳梢，近距离掠过的白鹭逐次拍翅。
for at,d,pan in [(9.42,4.4,-.78),(12.91,3.9,.64),(14.93,4.7,-.79),(15.41,5.39,.74),(19.51,4.5,-.62),(20.23,4.88,.72),(24.86,5.14,-.83),(25.27,4.73,.87)]:
    t=time(d)
    w=noise(t,115,480)*.8+noise(t,880,3920)*.28+noise(t,5500,9600)*.12
    put(at,w*np.sin(pi*t/d)**.81*(1+.19*np.sin(t*6.2)+.17*np.sin(t*3.2)),pan,.017)
    put(at,noise(t,3500,5800)*(.5+.5*np.sin(2*pi*15*t))**3*np.sin(pi*t/d),-pan,.004)
for start,pan in [(16.5,.74),(17.72,.09),(18.97,-.69)]:
    for a,g in [(0,.054),(.19,.026)]:
        t=time(.36)
        wash=noise(t,100,455)+.4*noise(t,780,3200)*(.7+.27*np.sin(110*t))
        put(start+a,wash*np.sin(pi*t/.36)**2,pan,g)
for a in np.arange(16.02,20.52,.38):
    t=time(.275)
    y=(noise(t,82,235)+.52*noise(t,550,3150))*np.exp(-t*20)
    put(a,y,.06,.036)
for a in [16.86,18.41,19.9]:
    t=time(1)
    y=np.sin(2*pi*685*t)*np.exp(-5*t)+.42*np.sin(2*pi*1260*t)*np.exp(-7*t)
    put(a,y,.17,.014)
# 锹尖插地、粗砂擦过铁面、碎土滚落。低频只留在落地和扬土瞬间。
for a in [21.31,24.46]:
    t=time(.48)
    y=(noise(t,54,162)+.6*noise(t,450,1380))*np.exp(-t*18)
    put(a,y,-.38,.106)
    put(a+.026,(np.sin(2*pi*376*t)+.33*np.sin(2*pi*817*t))*np.exp(-15*t),-.32,.032)
for a,d in [(20.74,.61),(21.73,.9),(22.74,.64),(23.69,.87)]:
    t=time(d)
    rub=(noise(t,180,780)*.89+noise(t,1310,4200)*.58)*np.sin(pi*t/d)**1.6
    put(a,rub*(.8+.24*np.sin(t*34)),-.43,.042)
for i in range(145):
    t=time(.114)
    a=22.85+rng.random()**.84*.87
    y=(noise(t,174,580)+.47*noise(t,960,4570))*np.exp(-rng.uniform(35,94)*t)
    put(a,y,rng.uniform(-.23,.11),rng.uniform(.006,.029))
# 回忆转场中的气流、稻田鸟鸣、折扇竹骨与绸缎摩擦。
t=time(1.21)
put(24.38,(noise(t,100,290)+.29*noise(t,1500,6300))*np.sin(pi*t/1.21)**3,.08,.046)
for at,f,pan in [(25.43,2480,-.8),(25.68,2190,-.69),(27.92,2630,.7),(28.12,2270,.64),(28.26,2010,.61)]:
    t=time(.156)
    put(at,tone(f*(1+.16*np.sin(t*27)+.018*np.sin(t*231)))*np.sin(pi*t/.156)**2,pan,.032)
for i in range(23):
    at=26.57+i*.0177
    t=time(.065)
    y=(noise(t,800,5400)*.82+.4*np.sin(2*pi*(1350+i*29)*t))*np.exp(-104*t)
    put(at,y,.04-i*.016,.017+i*.0018)
t=time(.26)
put(27.04,(noise(t,520,4200)+.51*np.sin(2*pi*547*t))*np.exp(-t*42),-.24,.11)
for a in [26.43,27.81,28.77]:
    t=time(.57)
    put(a,noise(t,720,4450)*np.sin(pi*t/.57)**2,-.2,.017)
t=time(30)
bus*=np.clip(np.minimum(t/.075,(30-t)/.45),0,1)[:,None]
write('晚风30.wav',sr,(np.clip(bus,-1,1)*32767).astype('int16'))
src=next(Path('../../').glob('BGM*/*/Hero*.mp3'))
music=np.frombuffer(subprocess.check_output(['ffmpeg','-loglevel','error','-i',str(src),'-t','30','-ar',str(sr),'-ac','2','-f','f32le','-']),np.float32).reshape(-1,2)
# 鼓组进入时收低伴奏，空镜留白，转回徐府时再恢复音量。
amp=np.interp(t,[0,.035,9.7,10.56,11.93,12.17,15.35,16,19.95,20.53,24.7,25.1,29.48,30],[0,.75,.75,.61,.51,.38,.38,.305,.31,.277,.277,.39,.39,0])
write('Hero30.wav',sr,(np.clip(music*amp[:,None],-1,1)*32767).astype('int16'))
print('田野声场峰值',np.max(abs(bus)),'平均电平',20*np.log10(np.mean(bus**2)**.5))

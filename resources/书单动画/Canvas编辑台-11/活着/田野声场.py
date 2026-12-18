"""按蹄步与抚摸时刻制作双声道拟音。运行前需安装 numpy、scipy 及 ffmpeg。"""
import subprocess, os
from pathlib import Path
import numpy as np
from scipy.io.wavfile import write
from scipy.signal import butter, sosfilt
os.chdir(Path(__file__).parent)
rng=np.random.default_rng(6154)
sr=48000
bus=np.zeros((10*sr,2))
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
t=time(10)
bus*=np.clip(np.minimum(t/.075,(10-t)/.45),0,1)[:,None]
write('晚风.wav',sr,(np.clip(bus,-1,1)*32767).astype('int16'))
src=next(Path('../../').glob('BGM*/*/Hero*.mp3'))
subprocess.run(['ffmpeg','-y','-loglevel','error','-i',str(src),'-t','10','-ar',str(sr),'-ac','2','-af','volume=0.75,afade=t=in:d=0.035,afade=t=out:st=9.42:d=0.58','Hero.wav'],check=True)
print('田野声场峰值',np.max(abs(bus)),'平均电平',20*np.log10(np.mean(bus**2)**.5))

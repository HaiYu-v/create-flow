from pathlib import Path
import numpy as np
from scipy.signal import butter,sosfilt
from scipy.io.wavfile import write
from subprocess import check_output,run
import os
os.chdir(Path(__file__).parent)
sr=48000
N=sr*10
rng=np.random.default_rng(79)
r=rng.uniform
tau=2*np.pi
ts=lambda seconds:np.arange(round(seconds*sr))/sr
T=ts(10)
def noise(t,lo,hi):
    x=sosfilt(butter(3,(lo,hi),fs=sr,btype='band',output='sos'),rng.normal(size=len(t)))
    return x/(x.std()+1e-8)
def add(out,t,x,pan=0):
    i=int(t*sr)
    for channel,direction in enumerate((-1,1)):
        delay=round(max(0,-pan*direction)*28)
        a=i+delay
        if a<N:out[a:a+len(x),channel]+=x[:N-a]*np.sqrt((1+direction*pan)*.5)
def bell(t):return np.sin(np.pi*np.arange(len(t))/len(t))**1.5
def tone(f):return np.sin(tau*np.cumsum(f)/sr)
def attack(t,s):return 1-np.exp(-t/s)
# 水田的左右两侧各有风和虫声
air=np.zeros((N,2))
foley=air.copy()
for pan in [-.91,.83]:
    wave=.65+.22*np.sin(T*2.14+pan*3)+.1*np.sin(T*3.57)
    add(air,0,(noise(T,75,370)*.008+noise(T,900,3350)*.0032)*wave,pan)
    for j in range(8):
        t=ts(r(.8,2.2))
        add(air,r(0,9.6),.004*noise(t,2400,7500)*bell(t)*(.85+.13*np.sin(22*t)),pan)
    for j in range(19):
        t=ts(.19)
        z=4100+r(-370,370)+58*np.sin(t*66)
        add(air,j*.52+r(.02,.21),tone(z)*bell(t)*np.maximum(0,np.sin(t*138))**2*.0032,pan)
# 远处归鸟，尾音在对岸
for time,pan,f in [(.42,-.8,2180),(.69,-.68,2550),(1.09,-.56,2010),(2.94,.54,1780),(3.21,.52,2260),(5.66,-.68,2200),(9.17,.73,1820),(9.46,.69,2240)]:
    t=ts(r(.13,.27));u=t/t[-1]
    hz=f*(.89+.26*np.sin(u*4.8)+.04*np.sin(31*u))
    x=.017*(tone(hz)+.12*tone(hz*2))*bell(t)
    add(air,time,x,pan);add(air,time+.116,x*.19,-pan)
# 两对蹄子与较轻的布鞋，木犁翻动泥土
beat=60/79
for j in range(7):
    a=.04+j*beat
    pan=-.12+j*.079
    for delay,volume,p in [(0,1,pan),(.344,.71,pan-.12),(.536,.49,pan-.52)]:
        t=ts(.32)
        hit=(noise(t,78,292)*.069+tone(81+75*np.exp(-28*t))*.085)*np.exp(-t*21)*attack(t,.002)
        grit=noise(t,650,4250)*.026*np.exp(-t*27)*attack(t,.006)
        add(foley,a+delay,volume*(hit+grit),p)
        for k in range(10):
            s=ts(.082)
            z=r(420,1950)*(1+2.7*s)
            add(foley,a+delay+r(.007,.124),volume*.019*tone(z)*np.exp(-s*69)*attack(s,.002),p+r(-.08,.08))
    s=ts(.45)
    add(foley,a+.11,.007*noise(s,245,1760)*bell(s)*(1+.4*np.sin(65*s)),pan-.25)
    if j in (1,3,5):
        t=ts(.29);f=345+63*np.sin(12*t)+noise(t,20,75)*9
        add(foley,a+.14,.012*bell(t)*(tone(f)+.54*tone(f*2)+.41*tone(f*3))*(1+.25*np.sin(147*t)),pan-.32)
# 抬袖，手掌擦过牛毛，右耳轻动
for a,d,v,p in [(6.06,1.14,.015,-.35),(7.48,.39,.017,.2),(7.83,1.45,.011,.16),(8.37,.21,.017,.78)]:
    t=ts(d)
    add(foley,a,v*bell(t)*(.6*noise(t,340,1350)+.43*noise(t,1540,6900))*(1+.18*np.sin(41*t)),p)
# 鼻息和低鸣，音高、气流和泛音随呼吸变化
for a,d,v,p in [(1.71,.62,.013,.18),(5.37,.85,.028,.44),(8.31,1.36,.036,.23)]:
    t=ts(d)
    breath=noise(t,91,387)+.62*noise(t,480,895)+.23*noise(t,1400,3550)
    add(foley,a,v*breath*bell(t)*(.68+.24*np.sin(t*26)+.13*np.sin(t*44)),p)
t=ts(1.59);u=t/t[-1]
f=79+18*np.sin(np.pi*u)-9*u+1.4*np.sin(27*t)+noise(t,9,50)*.69
voice=sum(w*tone(f*i) for i,w in enumerate([0,.4,1,.61,.38,.28,.22,.1,.07,.06,.03]))
add(foley,7.94,.046*voice*bell(t)*(.91+.09*np.sin(t*32)),.33)
add(air,8.06,.006*voice*bell(t),-.61)
music=next(Path('../..').glob('BGM*/*/Hero*.mp3'))
bgm=np.frombuffer(check_output(['ffmpeg','-loglevel','error','-i',str(music),'-t','10','-ar',str(sr),'-ac','2','-f','f32le','-']),'<f4').reshape(-1,2)
fade=np.minimum(1,T*34)*np.minimum(1,(10-T)/.44)
mix=np.zeros_like(air)
for name,x in [('Hero',bgm*.46),('风与归鸟',air),('脚步木犁与牛息',foley)]:
    x=x*fade[:,None]*1.90
    print(name,'peak',abs(x).max(),'rms',x.std())
    assert abs(x).max()<1
    write(name+'.wav',sr,np.round(x*32767).astype('int16'))
    mix+=x
print('mix',abs(mix).max(),mix.std())
assert abs(mix).max()<.98
write('检查/混音.wav',sr,np.round(mix*32767).astype('int16'))
run(['ffmpeg','-loglevel','error','-y','-i','检查/画面.mp4','-i','检查/混音.wav','-c:v','copy','-c:a','aac','-b:a','256k','-movflags','+faststart','-t','10','活着-前10秒.mp4'],check=True)

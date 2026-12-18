from pathlib import Path
import numpy as np
from scipy.signal import butter,sosfilt
from scipy.io.wavfile import write
from subprocess import check_output,run
import os
os.chdir(Path(__file__).parent)
sr=48000
N=sr*30
rng=np.random.default_rng(79)
r=rng.uniform
tau=2*np.pi
ts=lambda seconds:np.arange(round(seconds*sr))/sr
T=ts(30)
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
    for j in range(22):
        t=ts(r(.8,2.2))
        add(air,r(0,29.6),.004*noise(t,2400,7500)*bell(t)*(.85+.13*np.sin(22*t)),pan)
    for j in range(48):
        t=ts(.19)
        z=4100+r(-370,370)+58*np.sin(t*66)
        add(air,j*.52+r(.02,.21),tone(z)*bell(t)*np.maximum(0,np.sin(t*138))**2*.0032,pan)
# 远处归鸟，尾音在对岸
for time,pan,f in [(.42,-.8,2180),(.69,-.68,2550),(1.09,-.56,2010),(2.94,.54,1780),(3.21,.52,2260),(5.66,-.68,2200),(9.17,.73,1820),(9.46,.69,2240),(17.79,-.69,1740),(18.05,-.63,2300),(25.59,.74,2800),(25.83,.69,2500),(28.32,-.65,2190),(28.81,-.47,2470)]:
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
# 五个身影接连出现。草叶和衣料的摩擦随每个人的位置向右移。
for j in range(5):
    a=11.29+j*beat
    t=ts(.58)
    x=(noise(t,320,1150)*.008+noise(t,1700,4200)*.004)*bell(t)
    add(foley,a,x,-.18+j*.235)
    add(air,a+.07,x*.42,.36-j*.18)
for j in range(10):
    t=ts(.076);a=14.41+j*.111
    add(foley,a,noise(t,1500,5200)*.006*bell(t),.58)
# 风过田野，近处无应答，脚步渐远
for a,d,pan,k in [(10.08,1.33,-.62,.006),(15.21,2.63,.68,.017),(15.49,3.8,-.79,.012),(19.94,2.38,-.59,.012),(22.37,2.48,.49,.012),(25.64,3.9,.86,.007)]:
    t=ts(d)
    add(air,a,bell(t)*(noise(t,92,490)+.47*noise(t,1100,4500))*k,pan)
for j in range(6):
    for delay,v in [(0,1),(.35,.6),(.54,.37)]:
        a=15.98+beat*j+delay
        t=ts(.286)
        step=(noise(t,65,262)*.044+tone(79+65*np.exp(-26*t))*.034+noise(t,764,3490)*.014)
        add(foley,a,v*step*np.exp(-t*22)*attack(t,.004),-.28+.069*j)
        for k in range(6):
            t=ts(.049)
            add(foley,a+r(.018,.106),.009*tone(r(550,1760)*(1+4*t))*bell(t),-.22+j*.069)
# 袖筒移动、细土散落、枯叶与泥块撞地
for a,d,pan,gain in [(21.03,1.02,-.58,.023),(22.2,.6,-.3,.011),(23.89,1.08,-.6,.018),(26.23,.47,-.42,.018),(27.61,.42,-.31,.009),(29.06,.43,-.28,.009)]:
    t=ts(d)
    x=bell(t)*(noise(t,240,840)+noise(t,1450,5340)*.37)*gain
    add(foley,a,x,pan)
for k in range(400):
    a=22.45+r(0,1.43)
    t=ts(r(.019,.12))
    x=noise(t,r(270,860),r(1500,7500))*r(.002,.019)*np.exp(-t*71)*attack(t,.001)
    add(foley,a,x,r(-.23,.21))
    if k%8==0:add(foley,a+.14,.028*noise(t,88,480)*np.exp(-t*69)*attack(t,.001),r(-.2,.18))
for k in range(8):
    t=ts(r(.079,.25))
    add(foley,r(20.56,24.71),.009*noise(t,2600,8700)*bell(t),r(-.88,.88))
# 扇骨张开时的连续轻响和首尾两声脆响
for k in range(16):
    t=ts(.12);a=26.53+.46*(k/16)**.8
    hz=r(740,1040)
    x=(tone(hz+0*t)+tone(hz*2.37+0*t)*.3+noise(t,980,6900)*.87)*attack(t,.001)*np.exp(-68*t)
    add(foley,a,x*(.058 if k in [0,15] else .019),-.31+.031*k)
for a in [26.49,27.16,27.91,28.68,29.45]:
    t=ts(.39)
    add(foley,a,(.014*noise(t,290,1320)+.006*noise(t,1250,4900))*bell(t),-.11)
# 保留乐曲的连续起拍，转回空田时短暂压低伴奏。
music=next(Path('../..').glob('BGM*/*/Hero*.mp3'))
bgm=np.frombuffer(check_output(['ffmpeg','-loglevel','error','-i',str(music),'-t','30','-ar',str(sr),'-ac','2','-f','f32le','-']),'<f4').reshape(-1,2)
level=np.interp(T,[0,10.3,11.97,15.58,15.96,17.2,18.28,20.2,20.58,24.72,25.14,30],[.46,.46,.32,.32,.144,.145,.28,.28,.235,.235,.33,.33])
fade=np.minimum(1,T*34)*np.minimum(1,(30-T)/.33)
mix=np.zeros_like(air)
tracks=[('Hero',bgm*level[:,None]),('风与归鸟',air),('脚步木犁与牛息',foley)]
for name,x in tracks:
    x=x*fade[:,None]*1.90
    print(name,'peak',abs(x).max(),'rms',x.std())
    assert abs(x).max()<1
    write(name+'-30s.wav',sr,np.round(x*32767).astype('int16'))
    mix+=x
print('mix',abs(mix).max(),mix.std())
assert abs(mix).max()<.98
write('检查/混音30.wav',sr,np.round(mix*32767).astype('int16'))
run(['ffmpeg','-loglevel','error','-y','-i','检查/画面30.mp4','-i','检查/混音30.wav','-c:v','copy','-c:a','aac','-b:a','256k','-movflags','+faststart','-t','30','活着-前30秒.mp4'],check=True)

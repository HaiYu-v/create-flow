"""按分镜拍数截取本机配乐，叠加可重复生成的立体声环境与动作音效。"""
from pathlib import Path
from itertools import accumulate
import json
import math
import subprocess

import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, sosfilt, fftconvolve

folder = Path(__file__).resolve().parent
song = next((folder.parents[1] / 'BGM下载-19').glob('*/Hero *Inst*.mp3'))
sr = 48000
plan = json.loads((folder / '分镜.json').read_text(encoding='utf8'))
fps = plan['fps']
beats = accumulate(shot['beats'] for shot in plan['shots'])
ends = [math.ceil(beat*fps*60/plan['bpm'])/fps for beat in beats]
cut, chamber, study, street = ends[:4]
length = ends[-1]
rng = np.random.default_rng(173)
tau = np.pi * 2
size = round(sr * length)
master = np.zeros((size, 2))


def clock(span):
    return np.arange(round(span * sr)) / sr


def band(t, low, high):
    sos = butter(3, (low, high), btype='bandpass', fs=sr, output='sos')
    signal = sosfilt(sos, rng.standard_normal(len(t)))
    return signal / signal.std()


def decay(t, rise, tail):
    return -np.expm1(-t/rise) * np.exp(-t/tail)


def place(at, signal, pan):
    # 左右耳的微小时差与等功率声像。
    theta = (pan+1)*np.pi/4
    for ch, amp in enumerate([np.cos(theta), np.sin(theta)]):
        start = round(at*sr + max(0, pan*(1-2*ch))*27)
        count = min(len(signal), size-start)
        if count>0:
            master[start:start+count,ch] += amp * signal[:count]


def chime(at, hz, span, amp, pan, bend=0, rise=.002):
    t = clock(span)
    phase = tau*hz*(t+bend*.052*np.expm1(-t/.052))
    place(at, np.sin(phase)*decay(t,rise,.22*span)*amp, pan)


def rustle(at, span, low, high, rise, tail, amp, pan):
    t = clock(span)
    place(at, band(t,low,high)*decay(t,rise,tail)*amp, pan)


def bubble(at, freq, amp, pan):
    t=clock(.121)
    phase=tau*freq*t*(1+.68*t)
    place(at, (np.sin(phase)+.18*np.sin(phase*2.06))*amp*decay(t,.0009,.018),pan)


# 夜风、远水与烛芯卷起的细小爆裂声。
for side in (-1,1):
    t = clock(cut+.65)
    wind = band(t,95,480)*.017 + band(t,620,3700)*.004
    drift = .35 + .29*np.sin(t*2+side)+.23*np.sin(t*3.6)
    place(0, wind*drift*np.minimum(1,(cut+.65-t)/.83),side*.81)
    for _ in range(28):
        bubble(rng.uniform(.1,cut), rng.uniform(680,2300),.007,side*rng.uniform(.14,.9))
rustle(.49,.66,130,1400,.046,.09,.081,.43)
rustle(.62,.45,2300,7800,.004,.067,.04,.43)
for at in rng.uniform(.68,4.68,27):
    rustle(at,.04,2200,9400,.0005,.003,.024,.36)

# 水珠压出极短的水腔，气泡音由低向高，涟漪在两岸先后回响。
drop = 3.04
chime(drop,212,.4,.15,.2,-.45)
chime(drop+.012,744,.43,.21,.22,.55)
chime(drop+.016,1472,.25,.071,.25,.56)
rustle(drop,.25,440,5800,.002,.04,.105,.31)
for i in range(14):
    bubble(drop+.025+rng.uniform(0,.156),rng.uniform(1020,3100),.03,rng.uniform(.05,.5))
for side in (-1,1):
    rustle(drop+.13,.98,165,990,.076,.24,.029,side*.6)
    chime(drop+.145+side*.019,740,1.42,.017,side*.75,.33)
# 纸边互擦、翻动和落回木案。
for at,pan in [(3.85,.43),(4.01,.14),(4.16,-.09)]:
    rustle(at,.39,1280,7800,.047,.079,.041,pan)
    for _ in range(9):
        rustle(at+rng.uniform(0,.18),.046,880,5400,.001,.009,.023,pan)
rustle(4.33,.25,110,570,.005,.046,.069,.13)
chime(4.33,118,.4,.053,.17,-.14)

# 从水声切入炉膛，低频风箱与飞溅的氧化皮逐渐靠近右侧。
for side in (-1,1):
    t = clock(4.65)
    flame = band(t,45,207)*.038 + band(t,280,2300)*.008
    gust = .62+.18*np.sin(5.5*t+side)+.13*np.sin(11*t)
    place(cut-.46,flame*gust*np.minimum(1,t/.55)*np.clip((3.7-t)/1.25,0,1),side*.59)
for _ in range(74):
    at = cut+rng.uniform(-.15,2.22)
    pan = rng.uniform(-.32,.95)
    rustle(at,.095,1600,11200,.0006,rng.uniform(.002,.012),rng.uniform(.018,.065),pan)
    if rng.random()<.25:
        chime(at, rng.uniform(1690,4560),.115,.016,pan,.12)
for at in [cut,cut+1.5,cut+1.62]:
    force = 1 if at==cut+1.5 else .42
    rustle(at,.074,370,7000,.0007,.013,.16*force,.28)
    for hz,span,amp in [(196,.4,.11),(571,.62,.09),(1177,1.15,.074),(1968,1.38,.051),(3390,.83,.028)]:
        chime(at,hz,span,amp*force,.26)
rustle(cut+1.59,.62,890,4400,.056,.138,.055,.36)
rustle(cut+1.95,.49,105,680,.103,.121,.094,.59)

# 钢坯入水。沉闷的冲击、冰裂、近处气泡和向两侧扩张的蒸汽分开起音。
quench = cut + 2.28
chime(quench,58,.89,.217,.28,-1.87)
rustle(quench,.48,88,1250,.002,.078,.177,.33)
for _ in range(105):
    age=rng.exponential(.21)
    bubble(quench+age,rng.uniform(350,2270),rng.uniform(.012,.051),rng.uniform(-.29,.78))
for side in (-1,1):
    t = clock(3.05)
    hiss = .042*band(t,1300,7400)+.023*band(t,370,1190)
    plume = decay(t,.049,.68)*(1+.1*np.sin(t*29+side))
    place(quench+.016,hiss*plume,.23+.47*side)
    rustle(quench+.12,2.27,4000,12600,.12,.48,.019,.85*side)
    rustle(quench+.33,1.99,135,480,.072,.59,.035,.57*side)
    for _ in range(11):
        chime(quench+rng.uniform(0,.43),rng.uniform(2400,6200),.142,.017,.16+side*.51)
for hz,amp in [(744,.041),(1513,.026),(3207,.014)]:
    chime(cut+4.06,hz,1.7,amp,.29,0,.05)

# 石室。冷钢的余音在两侧石壁间反射，叶片舒展时带动细小的水滴。
for side in (-1,1):
    t = clock(6.3)
    gust = .54+.22*np.sin(1.8*t+side)+.16*np.sin(4*t)
    wind = band(t,135,390)*.019 + band(t,620,2800)*.005
    place(chamber-.54,wind*gust*np.sin(np.pi*t/6.3),side*.84)
    rustle(chamber+.03,2.1,60,162,.06,.49,.058,side*.43)
for hz,gain in [(481,.042),(962,.024),(1650,.017),(2710,.008)]:
    chime(chamber+1.12,hz,2.4,gain,.45,.007,.068)
    chime(chamber+1.24,hz*.997,2.3,gain*.44,-.73,.004,.073)
for onset,pan in [(1.95,.43),(2.24,.38),(2.48,.27),(3.16,.34)]:
    rustle(chamber+onset,.49,2100,7200,.028,.092,.02,pan)
    for _ in range(7):
        rustle(chamber+onset+rng.uniform(.02,.18),.045,1050,5450,.002,.007,.018,pan)
dew = chamber+3.80
chime(dew,586,.28,.119,.34,.56)
chime(dew+.009,1352,.33,.053,.34,.39)
rustle(dew,.21,960,4900,.002,.021,.045,.34)
for delay,pan in [(.08,.11),(.16,-.34),(.31,-.73)]:
    chime(dew+delay,589,.72,.027*(1-delay*2),pan,.45)
for _ in range(10):
    bubble(dew+rng.uniform(.018,.21),rng.uniform(990,2080),.015,.33)

# 写字台。风声从窗外收远，黄铜灯开关、钢笔、纸页和硬封面依次响起。
for side in (-1,1):
    rustle(study-.32,2.64,110,1460,.19,.53,.035,side*.82)
    rustle(study+.18,5.35,170,790,.4,1.39,.007,side*.56)
lamp = study+.76
for delay,gain in [(0,1),(.042,.64)]:
    rustle(lamp+delay,.087,760,5910,.0006,.012,.103*gain,.46)
    chime(lamp+delay,414,.16,.081*gain,.47,-.16)
    chime(lamp+delay,2132,.37,.031*gain,.48)
for at in [1.22,1.47,1.58,1.87]:
    rustle(study+at,.168,2080,6700,.012,.031,.022,.14)
    rustle(study+at,.08,440,1680,.004,.013,.034,.19)
for at,pan in [(2.08,.51),(2.23,.39),(2.35,.18),(2.51,.03)]:
    rustle(study+at,.44,440,2730,.044,.083,.048,pan)
    rustle(study+at,.25,3200,8600,.023,.051,.028,pan)
    for _ in range(6):
        rustle(study+at+rng.uniform(.01,.13),.072,520,4960,.001,.009,.03,pan)
rustle(study+2.66,.25,123,464,.006,.043,.092,.07)
for hz,gain in [(132,.062),(276,.032),(1240,.012)]:
    chime(study+3.79,hz,.78,gain,.39,-.07,.013)
rustle(study+3.57,.82,83,590,.109,.16,.041,.21)

# 清晨街道。马蹄四拍、车轮滚动和木轴吱呀从远处经过，脚步贴近栅栏。
for side in (-1,1):
    t = clock(length-street+.51)
    breeze = band(t,145,680)*.014+band(t,940,3110)*.005
    place(street-.51,breeze*(.63+.24*np.sin(2.5*t+side))*np.clip(t/.47,0,1),side*.91)
for step in range(19):
    at = .067+.261*step+[0,.015,-.034,.012][step%4]
    pan = np.interp(at,[0,1.62,2.61,4.9],[.58,.09,-.53,-.44])
    weight = np.interp(at,[0,1.2,3.0,5],[.82,1,.48,.18])
    strike = street+at
    chime(strike,[135,111,153,123][step%4],.22,.116*weight,pan,-.54)
    chime(strike+.019,353,.129,.051*weight,pan,-.22)
    rustle(strike,.145,90,810,.002,.026,.102*weight,pan)
    rustle(strike+.024,.21,1160,4300,.004,.041,.039*weight,pan)
    rustle(strike+.085,.27,62,217,.021,.077,.04*weight,pan-.14)
    if step%4==2:
        t = clock(.4)
        pitch = 530+40*np.sin(t*16)+4*band(t,3,27)
        axle = np.sin(tau*np.cumsum(pitch)/sr)*np.sin(np.pi*t/.4)**2
        place(strike,.018*weight*axle,pan-.12)
for hz in (142,274,685):
    chime(street+1.49,hz,.76,.03,.36,.12,.045)
for at in [2.32,2.5,2.73,2.91,3.21]:
    rustle(street+at,.19,2230,9200,.008,.041,.033,.51)
    for _ in range(5):
        rustle(street+at+rng.uniform(.01,.1),.032,970,6600,.001,.008,.026,.48)
for at,pan in [(3.92,.45),(4.37,.25),(4.82,.08)]:
    rustle(street+at-.13,.32,520,3200,.043,.052,.037,pan+.05)
    rustle(street+at,.28,45,235,.004,.056,.111,pan)
    rustle(street+at+.042,.21,490,2760,.009,.063,.048,pan)
    for _ in range(8):
        bubble(street+at+rng.uniform(.017,.108),rng.uniform(440,1300),.021,pan)

# 稀疏的早期反射与短混响，声尾在样片终点前收束。
dry = master.copy()
for ch in range(2):
    t = clock(.86)
    room = band(t,135,5800)*decay(t,.032,.155)
    room *= .245/np.linalg.norm(room)
    master[:,ch] += fftconvolve(dry[:,1-ch],room)[:size]
    for ms,amp in [(36,.11),(89,.067),(147,.04)]:
        lag = round(sr*(ms+ch*7)/1000)
        master[lag:,ch] += dry[:-lag,1-ch]*amp

pcm = subprocess.check_output(['ffmpeg','-v','error','-ss',str(plan['musicStart']),'-i',str(song),
    '-t',str(length),'-ac','2','-ar',str(sr),'-f','f32le','-'])
music = np.frombuffer(pcm,dtype='<f4').reshape(-1,2)[:size].astype(float)
t = clock(length)
fade = np.minimum(1,t/.069)*np.minimum(1,(length-t)/.61)
# 原曲鼓组进入后电平升高，用短渐变保持前奏和后续镜头的音量平衡。
intro = slice(0,round(chamber*sr))
level = np.interp(t,[cut+3.2,cut+4.54],[1,.67])
music *= (.068/np.sqrt(np.mean(music[intro]**2)))*(level*fade)[:,None]
master *= (.030/np.sqrt(np.mean(master[intro]**2)))*fade[:,None]
for event in (drop,cut+1.5,quench,dew,lamp,study+2.28,street+1.49,street+3.92):
    music *= (1-.32*np.exp(-((t-event)/.26)**2))[:,None]
gain = min(1,.9/max(np.max(abs(sig)) for sig in (master,music,music+master)))
for name,sig in [('Hero配乐',music),('立体声拟音',master)]:
    print(name,sig.shape,'peak',np.max(np.abs(sig*gain)),'rms',np.sqrt(np.mean((sig*gain)**2)))
    wavfile.write(folder/(name+'.wav'),sr,np.rint(sig*gain*32767).astype('<i2'))

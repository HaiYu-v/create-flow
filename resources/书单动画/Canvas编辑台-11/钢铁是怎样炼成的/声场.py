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
    t = clock(ends[4]-street+.51)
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

# 后续镜头与剪辑共用帧对齐后的起点，环境提前半拍交接。
(kitchen, battle, rail, ward, despair, halt, dawn, dictation, parcel, seasons,
 edition, watch, translation, gallery, birch, lake, station, office, park,
 proof, rising, finale) = ends[4:-1]


def air(start, stop, low, high, amp, gust=1.5):
    t = clock(stop-start+.65)
    envelope = np.minimum(1, t/.39)*np.clip((t[-1]-t)/.55, 0, 1)
    for side in (-1, 1):
        swell = .68+.19*np.sin(gust*t+side)+.13*np.sin(t*3.3-side)
        place(start-.31, band(t,low,high)*amp*envelope*swell, side*.85)


def impact(at, pan, fundamental, amp, metallic=False):
    """木头和金属接触时，初撞、腔体与高频泛音分开衰减。"""
    rustle(at,.096,310,5200,.0007,.013,.66*amp,pan)
    modes = [(1,1,.62),(2.67,.48,.43),(4.23,.29,.36),(6.69,.21,.21)] if metallic else [
        (1,1,.23),(1.59,.55,.13),(2.37,.39,.08)]
    for ratio, strength, span in modes:
        chime(at,fundamental*ratio,span,amp*strength,pan,-.02 if metallic else -.24)


def breath(at, pan, duration, weight):
    t = clock(duration)
    envelope = np.sin(np.pi*t/duration)**1.35
    airways = band(t,520,1190)+.39*band(t,1600,3400)+.48*band(t,155,340)
    place(at, airways*envelope*weight*(.87+.13*np.sin(34*t)), pan)


def fabric(at, pan, weight=1):
    rustle(at,.37,230,1360,.036,.102,.044*weight,pan)
    rustle(at+.06,.3,1120,3930,.038,.058,.031*weight,pan)


def step(at, pan, weight=1, snow=False):
    rustle(at,.27,50,215,.003,.059,.106*weight,pan)
    rustle(at+.039,.28,245,940,.008,.062,.058*weight,pan)
    for _ in range(13 if snow else 5):
        rustle(at+rng.uniform(.01,.15),.058,1310,6900,.001,.009,
               rng.uniform(.011,.034)*weight,pan)
    if snow:
        rustle(at+.045,.25,640,2390,.023,.05,.05*weight,pan)


def paper(at, pan, weight=1):
    rustle(at,.39,510,3420,.024,.092,.063*weight,pan)
    rustle(at+.043,.28,2180,8300,.03,.059,.043*weight,pan+.05)
    for _ in range(11):
        rustle(at+rng.uniform(.005,.19),.042,930,7900,.001,.007,.033*weight,pan)
    impact(at+.26,pan+.08,132,.027*weight)


def pencil(at, pan, count, weight=1):
    for i in range(count):
        duration = rng.uniform(.047,.141)
        t = clock(duration)
        rasp = band(t,850,3880)+.32*band(t,3900,8200)
        stroke = np.sin(np.pi*t/duration)*(.85+.15*np.cos(t*283))
        place(at,rasp*stroke*.017*weight,pan+.018*i)
        chime(at,824, .045,.013*weight,pan,-.14)
        at += duration+rng.uniform(.019,.062)


def whistle(at, pan, weight):
    t = clock(1.9)
    pitch = 348+11*np.tanh(4*(.95-t))-27*np.exp(-28*t)+.65*np.sin(21*t)
    phase = tau*np.cumsum(pitch)/sr
    steam = .71*np.sin(phase)+.44*np.sin(phase*1.255)+.25*np.sin(2.006*phase)
    env = np.minimum(t/.18,1)*np.clip((1.62-t)/.59,0,1)
    place(at,weight*env*(steam+.24*band(t,315,1200)),pan)
    place(at+.27,.22*weight*env*steam,-pan*.74)


def songbird(at, pan):
    for i,freq in enumerate((2450,3080,2610)):
        t = clock(.108)
        pitch = freq+320*np.sin(46*t+i)-2420*t
        note = np.sin(tau*np.cumsum(pitch)/sr)*np.sin(np.pi*t/.108)**2
        place(at+i*.137,note*.018,pan)


# 餐馆：门外细雨沿屋檐滴落，门轴、木柴、炉膛和铜壶。
air(kitchen,kitchen+1.7,1450,7400,.013)
for _ in range(40):
    bubble(kitchen+rng.uniform(-.15,1.55),rng.uniform(660,2630),.017,rng.uniform(-.85,.5))
t = clock(.76)
creak = np.sin(tau*np.cumsum(292+49*np.sin(t*5)+8*np.sin(t*113))/sr)
place(kitchen+.33,creak*np.sin(np.pi*t/.76)**2*.028,-.56)
air(kitchen+1.06,battle,64,340,.02)
for i in range(29):
    rustle(kitchen+rng.uniform(1.16,5.2),.065,1900,7800,.001,.008,.028,.52)
for i in range(4):
    impact(kitchen+1.62+i*.061,.16,154+i*41,.054)
for i in range(3):
    step(kitchen+1.92+i*.48,-.28+.25*i,.71)
rustle(kitchen+2.07,2.12,1940,7400,.16,.48,.029,.55)
impact(kitchen+3.81,.41,392,.103,True)
impact(kitchen+3.89,.42,876,.063,True)
impact(kitchen+4.09,.33,1431,.028,True)

# 前线短促三连蹄，炮火远近错开，进入野战棚后只余呼吸。
air(battle,battle+3.18,80,1100,.023,2.63)
for i in range(5):
    for j,delay in enumerate((0,.096,.236)):
        at = battle+i*.52+delay
        pan = -.65+i*.3
        impact(at,pan,111+j*19,.084)
        step(at+.018,pan,.57)
for delay,pan,weight in [(.76,.76,.47),(2.28,-.46,.8),(3.04,.58,1)]:
    at = battle+delay
    rustle(at,.14,370,6300,.001,.024,.12*weight,pan)
    rustle(at+.016,1.36,39,183,.008,.29,.17*weight,pan)
    rustle(at+.086,.72,134,990,.012,.157,.065*weight,-pan)
    chime(at,52,.87,.136*weight,pan,-1.76)
fabric(battle+3.16,-.04)
for i in range(3):
    breath(battle+3.24+i*.68,.16,.51,.027)

# 雪地的持续侧风，铁轨牵动、鞋底压雪和铁锹落地。
air(rail,ward+.16,96,640,.031,2.37)
air(rail,ward,740,3040,.011,3.16)
for at,pan in [(.64,-.42),(1.42,.28),(2.04,-.16),(3.19,.19),(3.74,.33)]:
    step(rail+at,pan,.82,True)
for at,pan in [(1.59,-.45),(1.73,.45),(2.44,.39)]:
    impact(rail+at,pan,281,.069,True)
rustle(rail+1.69,1.19,110,920,.054,.29,.046,.2)
breath(rail+2.43,.2,.54,.032)
impact(rail+3.04,.26,187,.119,True)
step(rail+3.10,.25,.72,True)
impact(rail+4.55,.49,464,.105,True)
step(rail+4.60,.42,.7,True)
breath(rail+4.43,.14,.78,.031)

# 病房：窗外声渐窄，铁床、抽屉和呼吸靠近，停顿后才听见被褥承重。
air(ward,despair+2.81,90,415,.009)
air(ward,ward+2.57,1200,3300,.004)
fabric(ward+.98,.32,.62)
chime(ward+1.19,261,.73,.027,-.32,.23,.036)
breath(ward+1.74,.29,1.24,.014)
for i in range(6):
    impact(ward+.12+i*.76,-.58,912 if i%2 else 1278,.021)
rustle(despair+.29,.85,115,887,.068,.22,.055,-.42)
impact(despair+.82,-.37,148,.051)
impact(despair+1.04,-.32,579,.041,True)
fabric(despair+1.68,-.24)
breath(despair+1.57,.27,.79,.023)
breath(despair+2.81,.11,.54,.021)
for beat in [3.43,4.11,4.71,5.13,5.64]:
    chime(despair+beat,57,.43,.101,0,-.63,.012)
    chime(despair+beat+.151,73,.28,.054,.033,-.4,.007)
air(halt+1.46,dictation+.27,115,690,.008)
breath(halt+.82,.06,1.19,.02)
fabric(halt+1.77,.17,.82)
rustle(halt+3.04,.42,51,310,.004,.083,.147,.32)
impact(halt+3.05,.32,237,.05,True)
fabric(halt+3.06,.39,1.43)
fabric(halt+3.78,-.21)
breath(halt+3.91,.04,1.14,.021)
air(dawn,dictation+.9,630,2690,.004)
songbird(dawn+1.17,-.67)
fabric(dawn+2.44,.29)
paper(dawn+3.04,.33,.49)
songbird(dawn+4.21,.69)

# 纸板格、铅笔断续的涩响与另一侧接续的速记。
air(dictation,parcel,172,680,.007)
impact(dictation+.17,-.33,157,.048)
pencil(dictation+.31,-.42,8,1.23)
paper(dictation+1.42,-.25,.64)
breath(dictation+1.81,-.35,.39,.015)
breath(dictation+2.43,-.37,.43,.012)
for at in [2.12,3.09,4.16]:
    pencil(dictation+at,.35,6)
fabric(dictation+3.51,.46,.5)

# 邮戳、麻袋、行车节律，远处汽笛随镜头切回空桌。
paper(parcel+.01,-.41)
rustle(parcel+.24,.54,147,1670,.028,.14,.054,-.18)
impact(parcel+.81,.02,135,.16)
impact(parcel+.87,.06,469,.052,True)
fabric(parcel+1.16,.36,1.7)
air(parcel+1.53,parcel+3.76,49,251,.032)
whistle(parcel+1.73,.46,.041)
for i in range(6):
    for dt in (0,.106):
        impact(parcel+1.48+i*.347+dt,.2+i*.1,187,.096*(1-i*.14),True)
air(parcel+3.57,seasons,172,965,.006)
rustle(parcel+4.19,.34,680,1700,.018,.085,.02,.22)

# 四时流转，纸张由单页汇成一阵掠向远方的纸浪。
air(seasons,seasons+1.56,130,1260,.017)
songbird(seasons+.93,-.5)
air(seasons+1.3,seasons+2.4,620,2400,.012)
pencil(seasons+1.66,.12,9)
impact(seasons+2.43,.42,106,.083)
for i in range(12):
    paper(seasons+2.97+.145*i,-.78+.127*i,.48)
for i in range(5):
    impact(seasons+4.03+i*.234,.45-.12*i,117,.065-i*.006)

# 译本与怀表，茶杯落在桌上，镜片轻碰铜书签，钢笔改字。
air(edition,gallery,95,550,.007)
impact(edition+.36,-.57,1113,.047,True)
chime(edition+.41,2182,.61,.023,-.56)
rustle(edition+.21,1.6,1940,6300,.24,.42,.008,-.53)
paper(edition+1.63,.26)
impact(edition+2.53,-.18,721,.038,True)
paper(edition+3.14,.08,.63)
for tick in range(13):
    at = watch+.05+tick*.38
    pan = -.13-.035*tick
    impact(at,pan,1270 if tick%2 else 934,.046-.0019*tick)
    chime(at+.019,2684,.091,.018,pan)
fabric(watch+1.45,.59,.43)
impact(watch+3.55,.45,815,.052,True)
paper(translation+.16,-.27)
paper(translation+.66,.08,.52)
impact(translation+.84,.31,635,.047,True)
chime(translation+.95,1697,.84,.022,.34)
pencil(translation+2.07,-.16,2)
for i in range(4):
    pencil(translation+2.28+i*.38,.06+i*.12,3,1.13)
impact(translation+3.8,.48,353,.029)

# 石廊回声、水珠、林间铜镜，尾音由回廊延伸至枝叶。
air(gallery,birch,69,410,.015)
for i in range(4):
    at = gallery+.11+i*.53
    pan = (.63 if i%2 else -.56)
    step(at,pan,.67)
    for dt,amp in [(.139,.42),(.312,.27),(.58,.14)]:
        step(at+dt,-pan,amp)
for at,pan in [(2.28,.24),(3.8,-.24),(4.56,.21)]:
    bubble(gallery+at,653,.094,pan)
    for _ in range(7):
        bubble(gallery+at+rng.uniform(.015,.124),rng.uniform(980,1920),.021,pan)
    chime(gallery+at+.05,494,1.61,.018,-pan)
air(birch,lake+.14,550,3500,.011)
songbird(birch+.34,.63)
songbird(birch+3.91,-.39)
for hz,pan in [(587,-.12),(882,.21),(1764,.45)]:
    chime(birch+2.24,hz,2.59,.031,pan,.006,.042)
for _ in range(27):
    rustle(birch+rng.uniform(.16,5.11),.24,1920,7600,.023,.034,.011,rng.uniform(-.85,.85))

# 湖边细浪、三次轻响；重逢时蒸汽机车盖过两人的脚步。
def waves(start, cycles):
    for i in range(cycles):
        pan = .59*np.cos(i*2.03)
        at = start+i*1.31
        rustle(at,1.69,128,560,.259,.35,.042,pan)
        rustle(at+.13,1.41,1230,4600,.179,.283,.022,pan)
        for _ in range(27):
            bubble(at+rng.uniform(.27,.95),rng.uniform(470,1950),.012,pan+rng.uniform(-.31,.31))


waves(lake,4)
for i,hz in enumerate((493,587,740)):
    chime(lake+1.64+i*.73,hz,1.82,.025,-.44+i*.44,.001,.041)
air(lake+2.23,station,720,2970,.009)
air(station,office,49,305,.021)
whistle(station-.19,-.54,.05)
for pan in [-.6,.38]:
    rustle(station+.04,2.31,420,6200,.043,.48,.049,pan)
    rustle(station+3.53,1.97,340,3410,.15,.43,.036,-pan)
fabric(station+.85,.38)
step(station+1.59,-.23,.92)
for _ in range(22):
    bubble(station+1.63+rng.uniform(0,.16),rng.uniform(310,1460),.02,-.22)
impact(station+2.28,-.54,283,.046,True)
air(office,park,130,530,.007)
paper(office+1.16,-.14,.66)
rustle(office+1.66,.57,345,2510,.052,.129,.028,.06)
fabric(office+2.83,.17,.73)
step(office+3.75,.38,.49)
chime(office+3.92,237,.59,.02,-.28,.24,.09)
waves(park,4)
air(park,proof,790,3370,.009)
fabric(park+1.49,.29)
fabric(park+2.41,-.15,.87)
for i in range(4):
    step(park+3.09+.52*i,-.19,.61-i*.063)
    step(park+3.21+.52*i,.28,.49-i*.064)

# 删痕与断钢，衣料掠过窗沿，城市从远处醒来。
paper(proof+.04,.21,.68)
for at in [.36,.81,1.19,1.73]:
    rustle(proof+at,.18,950,6200,.014,.052,.052,-.21)
    pencil(proof+at,-.18,1,1.37)
paper(proof+2.2,.25)
air(proof+2.72,rising,71,296,.017)
chime(proof+3.44,105,1.84,.064,.11,-.06,.049)
air(rising,finale+.35,67,876,.021,2.38)
for i in range(11):
    at = rising+rng.uniform(.01,1.46)
    impact(at,rng.uniform(-.77,.72),rng.uniform(428,1592),rng.uniform(.023,.061),True)
fabric(rising+1.94,-.2)
step(rising+2.47,.03,1.11)
breath(rising+2.76,.14,.85,.021)
for i,hz in enumerate((196,392,588,981)):
    chime(rising+3.47+i*.067,hz,2.31,.043/(1+.41*i),-.45+i*.26,.013,.034)
air(finale,length,63,290,.014)
air(finale,length,610,2620,.008)
paper(finale+.39,-.51,.56)
fabric(finale+1.56,.23,1.46)
for i in range(5):
    paper(finale+1.98+i*.247,-.6+i*.26,.6)
rustle(finale+2.74,.52,55,490,.016,.108,.074,.08)
songbird(finale+3.71,.63)
chime(finale+3.85,588,1.65,.029,-.22,.002,.071)

# 稀疏的早期反射与短混响。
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
fade = np.minimum(1,t/.069)*np.sin(np.minimum(1,(length-t)/1.46)*np.pi/2)**2
# 原曲鼓组进入后电平升高，用短渐变保持前奏和后续镜头的音量平衡。
intro = slice(0,round(chamber*sr))
level = np.interp(t,[cut+3.2,cut+4.54],[1,.67])
music *= (.068/np.sqrt(np.mean(music[intro]**2)))*(level*fade)[:,None]
master *= (.030/np.sqrt(np.mean(master[intro]**2)))*fade[:,None]
for event in (drop,cut+1.5,quench,dew,lamp,study+2.28,street+1.49,street+3.92,
              kitchen+3.81,battle+3.04,rail+4.55,halt+3.04,dictation+.31,parcel+.81,
              seasons+3.21,edition+1.63,watch+.43,translation+3.14,gallery+2.41,
              birch+2.24,lake+1.64,station+.04,office+1.66,park+2.41,proof+.81,
              rising+2.47,finale+1.98):
    window = slice(round((event-1.4)*sr),round((event+1.4)*sr))
    music[window] *= (1-.32*np.exp(-((t[window]-event)/.26)**2))[:,None]
# 病房的音乐渐弱，在停手后的晨光里恢复，结尾留出一拍余韵。
music *= np.interp(t,[ward-.33,ward+1.5,despair+2.5,halt+.52,dawn+1.58,finale+3.36,length],
                   [1,.77,.48,.43,1,1,.55])[:,None]
# 衣料、铅笔、怀表与海浪需要从编曲中透出来，火车和铁器保留冲击的余量。
master *= np.interp(t,[dawn-.4,dawn+.27,parcel-.32,parcel,seasons,seasons+1,station-.3,
                       station,office,office+.4,park+.1,proof,rising,finale],
                    [1,1.77,1.77,1,1,1.52,1.52,1,1,1.92,1.42,1.35,1,1.1])[:,None]
gain = min(1,.9/max(np.max(abs(sig)) for sig in (master,music,music+master)))
for name,sig in [('Hero配乐',music),('立体声拟音',master)]:
    print(name,sig.shape,'peak',np.max(np.abs(sig*gain)),'rms',np.sqrt(np.mean((sig*gain)**2)))
    wavfile.write(folder/(name+'.wav'),sr,np.rint(sig*gain*32767).astype('<i2'))

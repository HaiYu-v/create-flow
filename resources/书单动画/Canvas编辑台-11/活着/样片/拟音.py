from pathlib import Path
import subprocess

import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, sosfilt, fftconvolve

folder = Path(__file__).resolve().parent
source = next((folder.parents[2] / "BGM下载-19").glob("*/Hero*Inst*.mp3"))
rate = 44100
beat = 60 / 79
duration = round(beat * 6 * 30) * 2 / 30
size = round(rate * duration)
mix = np.zeros((size, 2))
rng = np.random.default_rng(882)
tau = 2 * np.pi


def clock(seconds):
    return np.arange(round(seconds * rate)) / rate


def noise(t, low, high):
    filt = butter(3, [low, high], btype='bandpass', output='sos', fs=rate)
    wave = sosfilt(filt, rng.standard_normal(len(t)))
    return wave / wave.std()


def add(at, wave, pan):
    start = round(at * rate)
    n = min(len(wave), size - start)
    if n > 0:
        balance = (pan + 1) * np.pi / 4
        mix[start:start+n] += wave[:n,None] * np.array([np.cos(balance), np.sin(balance)])


def env(t, attack, release):
    return (1 - np.exp(-t / attack)) * np.exp(-t / release)


def whistle(at, pan, start, finish, span):
    t = clock(span)
    freq = np.linspace(start, finish, len(t)) + 43 * np.sin(t * 94)
    phase = tau * np.cumsum(freq) / rate
    song = np.sin(phase) + .12 * np.sin(phase * 2)
    add(at, .024 * song * np.sin(np.pi*t/span)**2, pan)


# 两岸的苇叶、水底细流和远处的鸣鸟
for side in [-1,1]:
    t = clock(duration)
    breeze = .45 + .22*np.sin(2.2*t+side) + .12*np.sin(t*5.8)
    add(0, .009 * breeze * noise(t,180,940) + .004*noise(t,920,4700), side*.84)
    for _ in range(52):
        t = clock(.38)
        freq = rng.uniform(580,2100)
        wave = np.sin(tau*freq*t*(1+t*.82)) * env(t,.002,.024)
        add(rng.uniform(0,duration), .013*wave, side*rng.uniform(.1,.96))
for start,side in [(.18,.74),(1.05,.48),(3.69,-.73),(8.17,-.63)]:
    whistle(start,side,2330,3120,.145)
    whistle(start+.17,side,3060,1920,.18)

# 远处自行车的双击铃和链条
for at,pan in [(.69,-.29),(.84,-.23)]:
    t = clock(1.16)
    bell = sum(a*np.sin(tau*f*t)*np.exp(-d*t) for f,a,d in [
        (1392,1,5),(1399,.6,6),(2701,.25,7),(3324,.22,11),(4737,.19,15)])
    add(at, .044*bell*(1-np.exp(-t/.002)), pan)
for at in np.arange(.08,2.04,.052):
    t = clock(.08)
    add(at, .011*env(t,.001,.008)*noise(t,2100,6200), at*.31-.52)


def splash(at,pan,weight):
    t = clock(.47)
    mud = np.sin(tau*(71*t+5*(1-np.exp(-34*t)))) * env(t,.004,.045)
    water = .6*noise(t,230,1650)*env(t,.013,.081) + .14*noise(t,1200,6200)*env(t,.018,.126)
    add(at,weight*(.81*mud+water),pan)
    for _ in range(25):
        drop = clock(.16)
        hz = rng.uniform(360,2450)
        bubbles = np.sin(tau*hz*drop*(1+3*drop))*env(drop,.002,.017)
        add(at+rng.exponential(.076),weight*.18*bubbles,pan+rng.uniform(-.13,.13))


# 踏泥、犁头水声、受力的木轭与扬绳
for step in range(3,9):
    splash(step*beat-.07,.35,.133)
    splash(step*beat+.11,-.42,.078)
    t = clock(.35)
    creak = np.sin(tau*(305*t+22*t*t+.14*np.sin(92*t))) + .52*np.sin(1700*t)
    add(step*beat+.17, .027*creak*env(t,.03,.075),.12)
for at in [7.19,7.68]:
    splash(at,-.19,.094)
t = clock(4.7)
add(1.84, .019*noise(t,170,1890)*np.sin(np.pi*t/4.7)**.7, -.21)
for at,pan in [(4.94,.21),(5.76,-.25),(6.88,.4)]:
    t=clock(.39)
    add(at, .036*noise(t,370,2400)*np.sin(t*np.pi/.39)**4,pan)

# 水牛低鸣以起伏的基频、喉部共振峰和呼气声叠合
t = clock(1.32)
base = np.interp(t,[0,.17,.43,.87,1.32],[73,91,98,88,68])
base += .9*np.sin(29*t)+.48*noise(t,4,37)
phase = tau*np.cumsum(base)/rate
voice = np.zeros_like(t)
for h in range(1,28):
    hz=h*base
    gain = (1.2/h + .83*np.exp(-((hz-310)/120)**2) + .26*np.exp(-((hz-790)/127)**2))
    voice += np.sin(h*phase+.6*h)*gain
breath = noise(t,130,1020)
vowel = np.interp(t,[0,.16,.41,.69,1.03,1.32],[0,.45,1,.8,.34,0])
add(6.42, (.063*voice+.014*breath)*vowel,.34)
add(6.18, .022*breath*env(t,.09,.43),.51)
for at in [8.16,8.77]:
    t=clock(.22)
    pat=noise(t,65,340)+.34*noise(t,780,2200)
    add(at,.13*pat*env(t,.002,.029),-.07)

for side in [0,1]:
    t=clock(.58)
    response = noise(t,220,4600)*env(t,.022,.111)
    response *= .145/np.linalg.norm(response)
    mix[:,side] += fftconvolve(mix[:,side],response)[:size]

data = subprocess.check_output(['ffmpeg','-v','error','-i',str(source),'-t',str(duration),
                                '-ac','2','-ar',str(rate),'-f','f32le','-'])
music = np.frombuffer(data,dtype='<f4').reshape(-1,2).astype(float)[:size]
music *= .089/np.sqrt(np.mean(music**2))
mix *= .033/np.sqrt(np.mean(mix**2))
t = clock(duration)
fade = np.minimum(1,t/.036)*np.minimum(1,(duration-t)/.43)
scale = min(1,.934/np.max(np.abs(music+mix)))
for name,wave in [('Hero前奏',music),('田野拟音',mix)]:
    signal = wave * fade[:,None] * scale
    print(name,len(signal),np.max(abs(signal)),np.sqrt(np.mean(signal**2)))
    assert np.max(abs(signal))<1
    wavfile.write(folder / (name+'.wav'),rate,np.round(signal*32767).astype('<i2'))

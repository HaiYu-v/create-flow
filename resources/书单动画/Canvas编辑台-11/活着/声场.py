"""截取工作流指定的伴奏，并按《水田》的步态合成立体声拟音。"""
from pathlib import Path
import subprocess
import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, sosfilt

root = Path(__file__).resolve().parent
song = next((root.parents[1] / 'BGM下载-19').rglob('Hero*.mp3'))
rate = 48000
duration = 30
beat = 60 / 79
rng = np.random.default_rng(312)
music = np.frombuffer(subprocess.check_output([
    'ffmpeg', '-loglevel', 'error', '-i', str(song), '-t', str(duration), '-ac', '2',
    '-ar', str(rate), '-f', 'f32le', '-'
]), dtype='<f4').reshape(-1, 2)
field = np.zeros((rate*duration, 2))
clock = np.arange(rate*duration)/rate
def ramp(start, width):
    return np.clip((clock-start)/width, 0, 1)

# 鼓组在第十六拍进入，预先收低伴奏，远景里再让出一点空间。
music = music * ((1 - .42*ramp(11.6, .56)) * (1 - .23*ramp(16.5,.5) + .23*ramp(25.5,.5)))[:,None]

def tone(hz):
    return np.sin(np.cumsum(hz) * (2*np.pi/rate))

def noise(t, low, high):
    sos = butter(3, (low, high), 'bandpass', fs=rate, output='sos')
    filtered = sosfilt(sos, rng.normal(size=len(t)))
    return filtered / filtered.std()

def sound(start, clip, pan, gain):
    pos = round(start * rate)
    # 左右声道独立到达时间和声压
    for ch, side in enumerate((-1, 1)):
        first = pos + round((1-side*pan)*.00032*rate)
        stop = min(len(clock), first+len(clip))
        if first < stop:
            field[first:stop, ch] += clip[:stop-first] * gain * np.sqrt((1+pan*side)/2)

for side in (-.9, .9):
    wind = noise(clock, 90, 600) * (.6+.32*np.sin(clock*2+side))
    grass = noise(clock, 1800, 6800) * (.5+.4*np.sin(clock*3+side))
    water = noise(clock, 360, 2100) * (.65+.23*np.sin(clock*5-side))
    sound(0, wind + grass*.3 + water*.63*(1-ramp(20.7,.6)), side, .012)
    for _ in range(12):
        t = np.arange(9600)/rate
        chirp = tone(rng.uniform(4100, 5200)+110*np.sin(170*t))
        sound(rng.uniform(0,30), chirp*np.sin(t*5*np.pi)**2*np.sin(t*96)**6, side, .005)

# 隔岸的鸟鸣和回声
for start, pitch, pan in [(.36, 1900, -.7), (1.84, 1630, -.47), (7.14, 1460, .76), (18.9, 970,-.87), (27.6, 2000,.63)]:
    for i in range(3):
        t = np.arange(9400)/rate
        note = tone(pitch+320*np.sin(t*19)+i*183+40*np.sin(t*109))
        note *= np.sin(np.pi*t/t[-1])**3
        sound(start+.235*i, note, pan, .032-i*.005)
        sound(start+.235*i+.124, note, -.55*pan, .006)

# 近处泥水、分散小水珠、蹄底低频冲击、木轭轻响
for index, start in enumerate(np.arange(.03, 21.2, beat/2)):
    if 13.68 <= start < 16.7:
        continue
    pan = [.02, .33, .1, .42][index%4] + min(start*.022, .19)
    for delay, balance, weight in [(0, pan, 1), (beat/4, -.36, .56 if index%2 else 0)]:
        if not weight:
            continue
        t = np.arange(24000)/rate
        strength = weight*rng.uniform(.78, 1.15) * (1 if start < 10.7 else .26)
        impact = tone(62+140*np.exp(-38*t))*.89 + noise(t, 75, 230)*.47
        sound(start+delay, impact*(1-np.exp(-450*t))*np.exp(-t*24), balance, .15*strength)
        spray = noise(t, 330, 1400)+noise(t, 1700, 5500)*.5
        sound(start+delay, spray*(1-np.exp(-130*t))*np.exp(-t*13), balance, .046*strength)
        for drop in range(16):
            freq = rng.uniform(270, 1850)
            bubble = tone(freq*(1-np.exp(-t*47)*.5))*np.exp(-t*rng.uniform(32, 100))
            sound(start+delay+rng.uniform(.01, .19), bubble, balance+rng.uniform(-.19,.19), .034*strength)
    if index%4 == 2 and start < 13.7:
        rub = tone(263+35*np.sin(t*12)+noise(t, 12, 76)*4)
        sound(start+.13, rub*np.sin(t*2*np.pi)**4, -.17, .018)
    if index%4 == 0 and start < 13.7:
        bell = sum(tone(np.full(len(t), h))*(848/h) for h in (848, 1366, 2258, 3532))
        sound(start+.08, bell*np.exp(-10*t), pan, .028)

for start in (2.12, 6.85, 11.7):
    t = np.arange(60000)/rate
    f = 81+16*np.sin(t*3.6)+2.2*np.sin(t*26)
    breath = sum(tone(f*i)/i**.87 for i in range(1,10)) + .2*noise(t,100,500)
    sound(start, breath*np.sin(np.pi*t/1.25)**2, .48, .068)

# 五声短促的风铃依次移过窗格，最后一声随回忆散去。
for i, hz in enumerate((659, 784, 880, 1175, 1318)):
    t = np.arange(rate*2)/rate
    chime = sum(np.sin(2*np.pi*t*hz*n)/n for n in (1,2.62,4.07))
    sound(13.7+i*.27, chime*(1-np.exp(-260*t))*np.exp(-3*t), -.72+i*.36, .051)

for start,pan in [(16.42,.55),(21.02,-.5),(23.65,.74),(25.41,-.85),(28.4,.7)]:
    t = np.arange(rate*2)/rate
    breeze = noise(t,130,510)+.36*noise(t,900,4000)
    sound(start,breeze*np.sin(t*np.pi/2)**3,pan,.026)

# 枯叶掠过坟头，木门开启时门轴先响，随后传来门环的金属声。
for _ in range(42):
    t = np.arange(11520)/rate
    rustle = noise(t,1700,5900)*np.sin(np.pi*t/.24)**3
    sound(rng.uniform(21.3,25.6),rustle,rng.uniform(-.92,.92),.014)

t = np.arange(rate*3)/rate
hinge = tone(163-19*t+9*np.sin(t*11)+noise(t,8,32)*3)
sound(25.9, (hinge+.25*noise(t,130,620))*np.sin(np.pi*t/3)**2,-.58,.031)
for start, gain in [(25.88,.12),(28.73,.088)]:
    knock = noise(t,56,220)*np.exp(-t*18)
    ring = (np.sin(t*2*np.pi*647)+.42*np.sin(t*2*np.pi*1083))*np.exp(-t*5)
    sound(start,knock,-.33,gain)
    sound(start+.073,ring,-.36,gain*.33)

def write(name, audio, peak):
    fade = np.minimum(1, np.minimum(clock/.025,(duration-clock)/.35))[:, None]
    samples = audio * fade
    samples *= peak / np.abs(samples).max()
    print(name, 'RMS (dB)', 10*np.log10(np.mean(samples**2)))
    wavfile.write(root/name, rate, np.round(samples*32767).astype('<i2'))

write('Hero开篇.wav', music, .54)
write('水田拟音.wav', field, .41)

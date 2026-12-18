"""按《Hero》前奏的拍点截取音乐，为水田镜头制作双声道拟音。"""
from pathlib import Path
import subprocess
import wave
import numpy as np
from scipy.signal import butter, sosfilt

folder = Path(__file__).resolve().parent
song = next((folder.parents[1] / 'BGM下载-19').rglob('Hero*Inst*.mp3'))
rate = 48000
beat = 60 / 79
frames = 296 * rate // 30
rng = np.random.default_rng(912)
mix = np.zeros((frames, 2))


def write(name, data, peak):
    data = data * (peak / np.max(np.abs(data)))
    data[:4800] *= np.linspace(0, 1, 4800)[:, None]
    data[-19200:] *= np.linspace(1, 0, 19200)[:, None]
    with wave.open(str(folder / name), 'wb') as wav:
        wav.setparams((2, 2, rate, 0, 'NONE', ''))
        wav.writeframes(np.rint(data * 32767).astype('<i2').tobytes())
    return data


def seconds(length):
    return np.arange(round(length * rate)) / rate


def noise(t, low, high):
    filt = butter(3, [low, high], 'bandpass', fs=rate, output='sos')
    source = sosfilt(filt, rng.standard_normal(len(t)))
    return source / np.std(source)


def voice(freq):
    return np.sin(np.cumsum(freq) * (2 * np.pi / rate))


def place(start, mono, pan):
    for channel, side in enumerate((-1, 1)):
        pos = round(rate * (start + .00055 * max(0, -side*pan)))
        count = min(len(mono), frames-pos)
        if count <= 0:
            continue
        mix[pos:pos+count, channel] += mono[:count] * np.sqrt(.5+.5*pan*side)


def splash(start, pan, size):
    t = seconds(.52)
    pressure = voice(64+85*np.exp(-27*t)) * .26 + noise(t, 75, 345) * .18
    spray = noise(t, 580, 3700) * (.018 + .073*np.exp(-((t-.09)/.033)**2))
    place(start, size * (pressure*np.exp(-19*t)+spray*np.exp(-6*t)) * (1-np.exp(-180*t)), pan)
    for _ in range(17):
        u = seconds(.105)
        f = rng.uniform(390, 2480)
        bubble = voice(f*(1+.43*(1-np.exp(-38*u)))) * np.exp(-60*u) * (1-np.exp(-430*u))
        place(start + rng.uniform(.025, .3), bubble * size * .06, pan+rng.uniform(-.11,.11))


# 稻叶擦动、田沟水声，左右岸各有风向。
clock = np.arange(frames)/rate
for side in (-1, 1):
    wind = .014 * noise(clock, 95, 560) + .004 * noise(clock, 2100, 6550)
    place(0, wind * (.8 + .32*np.sin(2.7*clock+side)), .84*side)
    trickle = noise(clock, 370, 1450) * (.009 + .004*np.sin(11*clock+2*side))
    place(0, trickle, side*.5)

for j in range(26):
    x = j*beat/2
    # 前后蹄交替落水，老人的脚略早于后蹄。
    splash(x, (-.15 if j%2==0 else .18)-x*.024, .88 if j%2==0 else .62)
    if j%2:
        splash(x-.015, .62-x*.047, .53)
        t = seconds(.33)
        wood = voice(410+105*np.sin(15*t)+10*np.sin(170*t)) + .3*noise(t,1300,2600)
        place(x+.09, wood*np.sin(np.pi*t/.33)**3 * .026, .4)
    if j%4 == 2:
        t = seconds(.6)
        ring = sum(np.sin(2*np.pi*f*t)*np.exp(-d*t) for f,d in [(788,7),(1142,10),(1828,16)])
        place(x+.04, .019*ring, -.29)

for when, pan, f in [(.46,-.7,2390),(.72,-.67,2630),(2.45,.84,1850),(3.03,.78,2200),(5.48,-.77,1930),(5.71,-.74,2310),(9.14,.62,2040)]:
    t = seconds(.21)
    chirp = voice(f+490*np.sin(t*21)+110*np.sin(t*114))
    place(when, .033*chirp*np.sin(np.pi*t/.21)**2, pan)

# 老牛低哼和鼻息随摇镜移到画面中央。
t = seconds(1.42)
pitch = 78 + 14*np.sin(t*3.1) + 1.5*np.sin(t*25)
low = sum(a*voice(n*pitch) for n,a in enumerate([0,.61,.8,.3,.24,.17,.07]))
place(7.71, (low+.13*noise(t,130,640))*np.sin(t*np.pi/1.42)**1.7*.117, -.12)
t = seconds(.83)
place(8.77, noise(t,180,1090)*np.sin(np.pi*t/.83)**3*.046, -.35)

music = subprocess.check_output(['ffmpeg','-v','error','-i',str(song),'-ss',str(2*beat),
                                 '-t','10','-ac','2','-ar',str(rate),'-f','f32le','-'])
bgm = np.frombuffer(music, dtype='<f4').reshape(-1, 2)[:frames]
assert bgm.shape == mix.shape
music_track = write('Hero前奏.wav', bgm, .69)
field_track = write('水田拟音.wav', mix, .78)
combined = music_track*.73 + field_track*.63
for name, data in [('音乐',music_track*.73),('拟音',field_track*.63),('总线',combined)]:
    print(name, '峰值', np.max(abs(data)), 'RMS', np.sqrt(np.mean(data**2, axis=0)))

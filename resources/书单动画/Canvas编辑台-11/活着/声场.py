"""按全片的镜头帧表混合《Hero》和分场立体声拟音。"""
from pathlib import Path
import json
import subprocess
import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, sosfilt

root = Path(__file__).resolve().parent
song = next((root.parents[1] / 'BGM下载-19').rglob('Hero*.mp3'))
rate = 48000
duration = 232.5
starts = [0] + [row['frame']/30 for row in json.loads((root/'节拍.json').read_text('utf8'))] + [duration]
beat = 60 / 79
rng = np.random.default_rng(312)
music = np.frombuffer(subprocess.check_output([
    'ffmpeg', '-loglevel', 'error', '-i', str(song), '-t', str(duration), '-ac', '2',
    '-ar', str(rate), '-f', 'f32le', '-'
]), dtype='<f4').reshape(-1, 2)
field = np.zeros((round(rate*duration), 2), dtype='f')
clock = np.arange(len(field))/rate
assert music.shape == field.shape
def ramp(start, width):
    return np.clip((clock-start)/width, 0, 1)

# 鼓组在第十六拍进入，预先收低伴奏，远景里再让出一点空间。
gain = (1 - .42*ramp(11.6, .56)) * (1 - .23*ramp(16.5,.5) + .23*ramp(25.5,.5))
for first,last in [(14,14),(20,21),(27,29),(34,38),(42,43),(45,50)]:
    gain *= 1 - .28*(ramp(starts[first]-.28,.54)-ramp(starts[last+1]-.26,.62))
gain *= 1-.25*ramp(202.3,4)
music = music * gain[:,None]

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

intro = clock[:30*rate]
for side in (-.9, .9):
    wind = noise(intro, 90, 600) * (.6+.32*np.sin(intro*2+side))
    grass = noise(intro, 1800, 6800) * (.5+.4*np.sin(intro*3+side))
    water = noise(intro, 360, 2100) * (.65+.23*np.sin(intro*5-side))
    sound(0, (wind + grass*.3 + water*.63*(1-np.clip((intro-20.7)/.6,0,1)))*np.clip(30-intro,0,1), side, .012)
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

def seconds(length):
    return np.arange(round(length*rate))/rate

def hit(at, pan, frequency, strength=.08, decay=14):
    t = seconds(min(2.2, 9/decay))
    wood = np.sin(t*2*np.pi*frequency)+.45*np.sin(t*2*np.pi*frequency*1.64)
    click = noise(t, 310, 4700)*np.exp(-t*130)
    sound(at,(wood*np.exp(-t*decay)+.58*click),pan,strength)

def air(at, length, pan, low, high, strength):
    t = seconds(length)
    shape = np.sin(np.pi*t/length)**1.4
    sound(at,noise(t,low,high)*shape,pan,strength)

def report(at, pan, strength):
    t = seconds(2.4)
    body = noise(t,42,154)*np.exp(-t*4.3)
    crack = noise(t,380,5100)*np.exp(-t*32)
    echo = np.roll(.4*body+.24*crack,int(.21*rate))
    sound(at,(body+.8*crack)*strength,pan,.075)
    sound(at,echo*strength,-pan,.065)

# 各空间的底噪及远近层次
indoors = {9,10,11,12,14,17,18,25,32,33,34,35,38,40,41,42,43,47,48,49}
for scene in range(8,61):
    start = starts[scene]
    length = starts[scene+1]-start
    for pan in [-.85,.85]:
        if scene in indoors:
            air(start-.17,length+.34,pan,72,280,.005)
        else:
            air(start-.23,length+.46,pan,86,590,.018 if scene in [19,20,21,22] else .01)
            air(start-.2,length+.4,pan,1380,4700,.005)

for scene in [8,15,16,23,24,26,30,39,51,52,54,57,60]:
    for i in range(3):
        t = seconds(.25)
        note = tone(rng.uniform(1230,2160)+390*np.sin(t*18)+35*np.sin(t*82))
        sound(starts[scene]+.29+i*.26,note*np.sin(t*4*np.pi)**2,(-1)**scene*.6,.022)

# 骰盅、银元、落印、衣料与脚步
for scene in (9,12):
    for i in range(15):
        hit(starts[scene]+.58+.071*i,-.42+i*.052,rng.uniform(340,840),.085-i*.003,48)
    for i in range(5):
        hit(starts[scene]+1.78+i*.084,.38,1460+i*111,.049,8)
for scene in [10,15,18,19,22,23,31,37,44]:
    for i,offset in enumerate(np.arange(.08,(starts[scene+1]-starts[scene])*.81,beat/2)):
        hit(starts[scene]+offset,-.5+i*.069,89,.048,26)
        air(starts[scene]+offset,.23,-.47+i*.069,420,2600,.021)
for scene,delay in [(11,.43),(13,.43),(13,1.2),(14,2.02),(26,1.4),(28,.27),(51,1.32)]:
    hit(starts[scene]+delay,0,117,.14,14)
    air(starts[scene]+delay-.12,.25,-.1,450,5400,.043)
for scene in [12,13,15,18,21,22,26,28,33,51,58]:
    air(starts[scene]+.9,.75,-.24,1440,6700,.021)
for scene in [17,25,38,43,46,48,49]:
    for i in range(20):
        hit(starts[scene]+rng.uniform(.03,2.97),.66,rng.uniform(186,567),.011,78)
for scene in [16,29,30,31,36,50]:
    for offset in (.39,1.89):
        hit(starts[scene]+offset,-.32,154,.066,23)
        air(starts[scene]+offset,.46,-.32,305,2360,.034)

# 战场与村口，枪声后留出空拍
for scene,offset,pan,strength in [(19,.35,.7,.94),(19,2.22,-.67,.67),(20,1.95,.53,.54),(21,.56,-.8,.31),(27,1.93,-.4,1.23)]:
    report(starts[scene]+offset,pan,strength)
for scene in [19,20,21,22]:
    t = seconds(3.81)
    sound(starts[scene],tone(360+30*np.sin(t*2))*np.sin(t*np.pi/3.81)**3,-.69,.016)
for scene in [25,32,33,34,35,38,41,42,47,49]:
    hit(starts[scene]+.52,.32,1028,.036,6)
    hit(starts[scene]+.73,.29,1684,.021,7)
for scene in [34,35,42,43,47,49]:
    for i in range(4 if scene in [34,47] else 2):
        hit(starts[scene]+i*beat+.12,-.12,58,.092,16)
        hit(starts[scene]+i*beat+.29,.06,75,.058,20)
sound(starts[37]+2.39,hinge[:rate]*1.4*np.sin(np.pi*seconds(1)),.42,.049)
hit(starts[37]+3.39,.56,96,.11)
for i in range(26):
    report(starts[40]+.11*i,rng.uniform(-.7,.7),.12)
for scene in [44,45]:
    for i in range(5):
        hit(starts[scene]+i*.32,.61,337+i*45,.061,17)
air(starts[45]+.96,1.06,.47,160,1510,.058)
report(starts[45]+2.02,-.21,1.04)
air(starts[45]+1.89,2.1,.17,82,302,.031)
for scene in [16,41]:
    for i in range(2):
        t = seconds(.77)
        f = 448+160*np.sin(4.4*t)+10*np.sin(72*t)
        sound(starts[scene]+.45+i*.86,(tone(f)+.29*tone(f*2))*np.sin(t*np.pi/.77)**2,.32,.022)
for i in range(63):
    offset = rng.uniform(.98,2.76)
    hit(starts[48]+offset,.21,rng.uniform(270,830),.023,57)
    t=seconds(.14)
    sound(starts[48]+offset,tone(356+2100*t)*np.exp(-t*32),.13,.016)
for i in range(3):
    hit(starts[49]+.36+i*.5,.18,1540,.036,10)
hit(starts[49]+2.38,.18,533,.105)
air(starts[50]-.52,5.7,-.7,930,5500,.033)
air(starts[50]-.28,5.5,.7,600,3900,.03)
for i in range(5):
    hit(starts[53]+.47+.12*i,-.45,1038+192*i,.056,8)

# 田野尾声的蹄声远去，回收开头的水花与牛鸣。
for scene in [53,54]:
    sound(starts[scene]+1.32,breath,.59,.063)
for scene,offset,level in [(55,4.6,.84),(56,1.3,.24),(57,0,.62),(59,0,.47),(60,0,.22)]:
    length=starts[scene+1]-starts[scene]
    clip=field[int(rate*offset):int(rate*offset)+round(length*rate)]
    env=np.minimum(1,np.minimum(seconds(length),length-seconds(length))/.09)
    first=round(starts[scene]*rate)
    field[first:first+len(clip)] += clip*env[:,None]*level

def write(name, audio, peak):
    fade = np.minimum(1, np.minimum(clock/.025,(duration-clock)/.35))[:, None]
    samples = audio * fade
    samples *= peak / np.abs(samples).max()
    print(name, 'RMS (dB)', 10*np.log10(np.mean(samples**2)))
    wavfile.write(root/name, rate, np.round(samples*32767).astype('<i2'))

write('Hero全片.wav', music, .54)
# 保留左右声道的方位，让骰子、碎步和水花在鼓组之上可辨。
write('全片拟音.wav', np.tanh(5.8*field), .47)

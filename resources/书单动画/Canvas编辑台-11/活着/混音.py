"""《活着》立体声混音。运行 python 混音.py，时间轴两条音轨均用 100%。"""
import json
import re
import subprocess
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter1d, maximum_filter1d
from scipy.signal import butter, oaconvolve, sosfilt

ROOT = Path(__file__).resolve().parent
SHOTS = json.loads((ROOT / '分镜.json').read_text('utf-8-sig'))
RATE = 48000
FRAME = RATE // 30
BEAT = 60 / 79
END = SHOTS[-1]['last'] * FRAME
INTRO = SHOTS[1]['last'] * FRAME
PI = np.pi
rng = np.random.default_rng(91249)
rand = rng.uniform
field = np.zeros((END, 2), np.float32)

assert len(SHOTS) == 49 and END == 6927 * FRAME and SHOTS[0]['first'] == 0
assert all(a['last'] == b['first'] for a, b in zip(SHOTS, SHOTS[1:]))


def at(shot, beat=0):
    return SHOTS[shot-1]['first'] / 30 + beat * BEAT


def progress(shot, fraction):
    return at(shot) + fraction * (at(shot+1)-at(shot))


def clock(length):
    return np.arange(round(length * RATE)) / RATE


def decode(path, offset=0):
    raw = subprocess.check_output([
        'ffmpeg', '-v', 'error', '-i', str(path), '-ss', str(offset),
        '-ar', str(RATE), '-ac', '2', '-f', 'f32le', '-'])
    return np.frombuffer(raw, '<f4').reshape(-1, 2)


def encode(name, data):
    assert data.shape == (END, 2) and data.dtype == np.float32
    assert np.max(abs(data)) < 1
    subprocess.run([
        'ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(RATE),
        '-ac', '2', '-i', '-', '-c:a', 'libmp3lame', '-b:a', '320k',
        '-compression_level', '0', '-write_xing', '1', str(ROOT / name)],
        input=memoryview(data).cast('B'), check=True)


def automate(data, points):
    # 小块插值，避免在内存里展开整片的双精度包络。
    times, gains = np.array(points).T
    for start in range(0, len(data), RATE):
        chunk = data[start:start+RATE]
        chunk *= np.interp((start + np.arange(len(chunk))) / RATE, times, gains)[:, None]


def music():
    song = next((ROOT.parents[1] / 'BGM下载-19').rglob('Hero*Inst*.mp3'))
    source = decode(song, 2 * BEAT)
    print('音乐源', song, '末尾裁去采样数', len(source) - END)
    assert len(source) >= END
    track = source[:END].copy()
    del source
    # 用原曲连续波形保留跨镜的延音。前奏复现样片增益，鼓组进来前收低，
    # 给枪响、病房、坍塌和翻页留出空间，最后一段副歌本身更响。
    intro_gain = .73 * .69 / np.max(abs(track[:INTRO]))
    automate(track, [
        (0, 0), (.1, intro_gain), (9.48, intro_gain), (10.02, .39),
        (14.7, .39), (16, .43), (19, .43), (20.3, .36), (24, .36),
        (26, .43), (29, .41), (30, .345), (34.7, .36), (36, .414),
        (46, .394), (49, .41), (52, .36), (60, .378), (69, .37),
        (77, .35), (85, .36), (89.6, .435), (98, .435), (106, .37),
        (109.5, .31), (111.6, .31), (114, .38), (124, .37),
        (130, .34), (134, .31), (139, .34), (145, .38), (149.6, .35),
        (153, .32), (157, .32), (160, .365), (164, .31), (166, .32),
        (170, .38), (179, .37), (182, .46), (187, .47), (194, .524),
        (199, .48), (202, .445), (204.8, .34), (206, .30),
        (210, .30), (214.8, .27), (216, .23), (219, .24),
        (221, .30), (225.57, .30), (227.8, .215), (229.6, .055),
        (230.8, 0)])
    encode('配乐.mp3', track)


def band(signal, low, high):
    sos = butter(3, [low, high], 'bandpass', fs=RATE, output='sos')
    return sosfilt(sos, signal)


def noise(t, low, high):
    wave = band(rng.standard_normal(len(t)), low, high)
    return wave / wave.std()


def osc(freq):
    return np.sin(np.cumsum(freq) * (2 * PI / RATE))


def smooth(t, speed):
    knots = np.arange(0, t[-1]+2/speed, 1/speed)
    return np.interp(t, knots, rand(.25, 1, len(knots)))


def put(start, wave, pan, peak=None):
    # 等功率声像和双耳时差。近物在中间，左右岸各用独立声源。
    pan = np.clip(pan, -.96, .96)
    if peak is not None:
        wave = wave * (peak / np.max(abs(wave)))
    for channel, side in enumerate((-1, 1)):
        i = round(RATE * (start + .00056 * max(0, -side * pan)))
        count = min(len(wave), END-i)
        if count > 0:
            field[i:i+count, channel] += wave[:count] * np.sqrt(.5+.5*side*pan)


def brush(start, pan, length, peak, low=340, high=3800, rough=33):
    t = clock(length)
    grain = smooth(t, rough)**1.7
    wave = noise(t, low, high) + .25*noise(t, low*.45, high*.45)
    put(start, wave * grain * np.sin(PI*t/length)**1.35, pan, peak)


# 材料的共振频率、振幅、衰减率。敲击还包含接触面释放的一小段宽带声。
modes = {
    'wood': [(222, 1, 24), (479, .6, 46), (822, .34, 56), (1690, .17, 67)],
    'tile': [(682, .75, 38), (1290, 1, 43), (2310, .46, 60), (3810, .3, 90)],
    'bowl': [(704, 1, 8), (1328, .76, 11), (2159, .38, 14), (3570, .19, 23)],
    'glass': [(1260, 1, 6), (2124, .42, 11), (3382, .33, 13), (4701, .25, 27)],
    'iron': [(326, .81, 5), (771, 1, 8), (1121, .7, 10), (2170, .37, 13)],
    'bell': [(788, 1, 7), (1142, .95, 10), (1828, .8, 16)],
    'gong': [(270, 1, 2.4), (274, .47, 2.9), (721, .64, 4), (943, .26, 8)],
    'earth': [(78, 1, 27), (132, .46, 32), (229, .19, 44)],
}


def hit(start, pan, material, peak, pitch=1):
    modeset = modes[material]
    t = clock(6/modeset[0][2])
    pitch *= rand(.986, 1.014)
    wave = sum(a*np.sin(t*2*PI*f*pitch)*np.exp(-d*t) for f, a, d in modeset)
    hard = material != 'earth'
    wave += noise(t, 120 if hard else 45, 6200 if hard else 420) * np.exp(-105*t)
    put(start, wave*(1-np.exp(-1800*t)), pan, peak)


def grains(start, pan, length, count, peak, low, high):
    # 松散碎粒有各自的着地和二次弹跳时间。
    for _ in range(count):
        t = clock(rand(.022, .093))
        f = rand(low, high)
        wave = noise(t, f*.55, f*1.5)*np.exp(-t*rand(60, 180))*(1-np.exp(-2000*t))
        pos = pan + rand(-.18, .18)
        when = start + length*rand()**1.45
        gain = peak*rand(.2, 1)
        put(when, wave, pos, gain)
        if gain > .72*peak:
            put(when+rand(.026, .083), wave, pos+.04, gain*.4)


def creak(start, pan, length, peak, freq):
    t = clock(length)
    friction = smooth(t, 42)
    f = freq*(.64+.46*np.sin(PI*t/length)+.18*friction+.032*np.sin(123*t))
    wood = osc(f)+.46*osc(2.06*f)+.19*osc(4.27*f)+.43*noise(t, 300, 1800)
    put(start, wood*friction**2*np.sin(PI*t/length), pan, peak)


def steps(start, count, interval, left, right, peak, surface='dirt'):
    for j, pan in enumerate(np.linspace(left, right, count)):
        when = start+j*interval+rand(-.023, .023)
        gain = peak*rand(.79, 1.12)*(1 if j%2 == 0 else .78)
        pan += .049*(-1)**j
        hit(when, pan, 'wood' if surface == 'board' else 'earth', gain, rand(.78, 1.13))
        hit(when+.073, pan, 'earth', gain*.46, 1.33)
        if surface in ('snow', 'dirt'):
            snow = surface == 'snow'
            brush(when-.027, pan, .28, gain*.72, 390, 7900 if snow else 3050, 81)
            grains(when+.01, pan, .19, 24 if snow else 10, gain*.28, 450, 4550 if snow else 1990)
            if snow:
                creak(when+.04, pan, .21, gain*.27, 630)
        else:
            brush(when-.065, pan, .18, gain*.42, 520, 2200)
        brush(when+.13, pan, .26, gain*.25, 380, 4500)


def breath(start, pan, length, peak):
    t = clock(length)
    air = noise(t, 180, 790)+.4*noise(t, 920, 1460)+.21*noise(t, 2530, 5560)
    put(start, air*smooth(t, 21)**.52*np.sin(PI*t/length)**1.8, pan, peak)


def pulse(start, count, interval, peak):
    for j in range(count):
        when = start + interval*j
        for delay, f, level in [(0, 61, 1), (.18, 79, .66)]:
            t = clock(.25)
            wall = osc(f+28*np.exp(-t*34))+.74*noise(t, 42, 123)
            put(when+delay, wall*t*np.exp(-26*t), -.03, peak*level*(1-.13*j))


def call(start, pan, length, peak, pitch, formants):
    # 气流脉冲经过不同的共鸣腔，只用非语言的远呼、牛哼和初生啼声。
    t = clock(length)
    contour = np.interp(t/length, [0, .19, .54, .84, 1], [.72, 1.04, 1, .86, .67])
    f = pitch*contour*(1+.024*noise(t, 8, 34)+.021*np.sin(34*t))
    phase = np.cumsum(f) * (2*PI/RATE)
    throat = sum(np.sin(h*phase)/h**.86 for h in range(1, 32))
    throat += .062*noise(t, 160, 3900)
    voice = .36*throat
    for center, width, strength in formants:
        voice += strength*band(throat, center-width, center+width)
    wave = voice*np.sin(PI*t/length)**.86*smooth(t, 12)**.39
    put(start, wave, pan, peak)
    echo = band(wave, 170, 1470)
    for delay, side, gain in [(.135, -pan-.32, .16), (.278, .52, .085)]:
        put(start+delay, echo, side, peak*gain)


def names(shot, pitches, level):
    breath(at(shot, .06), .19, .36, level*.46)
    for j, pitch in enumerate(pitches):
        when = at(shot, .15+j)+rand(-.019, .019)
        pan = .39-j*.047 if shot == 3 else .58-j*.093
        call(when, pan, rand(.35, .56), level*rand(.72, 1.07)*(1-.067*j), pitch,
             [(520+rand(-90, 85), 122, 3.7), (1020, 165, 2), (2410, 263, 1.16)])


def ox(start, pan, level):
    call(start, pan, 1.43, level, 88, [(162, 58, 1.9), (425, 100, 1), (829, 142, .74)])
    breath(start+1.12, pan-.08, .72, level*.58)


def infant(start, pan, level):
    for delay, pitch, length in [(0, 511, .65), (.91, 463, .49)]:
        call(start+delay, pan, length, level, pitch,
             [(894, 250, 2.2), (1630, 255, 1.7), (2960, 320, 1.15)])


def bird(start, pan, freq, peak, count=3):
    for j in range(count):
        length = rand(.1, .245)
        t = clock(length)
        pitch = freq*rand(.87, 1.11)*(1+.24*np.sin(4*t/length)+.05*np.sin(143*t))
        wave = osc(pitch)+.17*osc(2*pitch)+.034*noise(t, 2100, 5800)
        put(start, wave*np.sin(PI*t/length)**2, pan+j*.026, peak*rand(.65, 1.13))
        start += length+rand(.048, .19)


def crickets(start, length, peak):
    for side in (-.8, .66):
        f = rand(3450, 4550)
        when = start+rand(.05, .69)
        while when < start+length:
            t = clock(.031)
            level = peak*rand(.22, 1)
            for _ in range(rng.integers(3, 7)):
                wave = osc(f*(1+.022*np.sin(144*t)))+.23*noise(t, f*.9, f*1.08)
                put(when, wave*np.sin(PI*t/.031)**2, side, level)
                when += rand(.043, .063)
            when += rand(.39, 1.34)


def drops(start, pan, length, count, peak, low=450):
    for _ in range(count):
        t = clock(.116)
        pitch = rand(low, low*3.9)*(1+.44*(1-np.exp(-t*42)))
        wave = osc(pitch)+.3*noise(t, 730, 4500)
        put(start+rand(0, length), wave*np.exp(-t*60)*(1-np.exp(-t*520)),
            pan+rand(-.14, .14), peak*rand(.25, 1))


def paddy(start, count, pan, level, recede=1):
    for j in range(count):
        when = start+j*BEAT/2
        x = j / max(1, count-1)
        pos = pan-.27*x+.093*(-1)**j
        size = level*(1-x+x*recede)*rand(.83, 1.06)
        if j%2:
            size *= .76
            brush(when-.087, pos+.31, .36, size*.58, 320, 2100)
        t = clock(.48)
        mud = osc(64+87*np.exp(-28*t))+.77*noise(t, 74, 331)
        wave = mud*np.exp(-18*t)+.32*noise(t, 520, 3700)*np.exp(-7*t)
        put(when, wave*(1-np.exp(-185*t)), pos, size)
        drops(when+.019, pos, .28, 17, size*.24)
        brush(when+.034, pos, .29, size*.42, 380, 3000, 44)
        if j%4 == 2:
            hit(when+.04, pos, 'bell', size*.24)
        if j%4 == 1:
            creak(when+.096, pos+.24, .32, size*.27, 442)


def hoof_time(shot, offset):
    # 回声.ts 给每组人牛不同的行走起相，水纹每半拍从蹄下展开一次。
    return at(shot) + (-offset) % (BEAT/2)


def boom(start, pan, peak, distant=False):
    t = clock(1.89)
    wave = .62*noise(t, 34, 93)*np.exp(-3.2*t)+noise(t, 96, 480)*np.exp(-12*t)
    if not distant:
        wave += noise(t, 620, 7400)*np.exp(-52*t)
    put(start, wave*(1-np.exp(-t*(42 if distant else 2300))), pan, peak)
    for side in (-.72, .81):
        brush(start+rand(.05, .125), side, 1.07, peak*.26, 45, 290, 11)


def page(start, pan, peak):
    # 指腹搓开页角、书页拱起掠过、落到另一侧。
    brush(start, pan, .28, peak*.47, 1100, 7900, 84)
    for j in range(5):
        pos = pan*(1-.49*j)
        brush(start+.19+j*.078, pos, .245, peak*(1-.14*abs(j-2)), 373, 6100, 52)
        grains(start+.2+j*.078, pos, .083, 13, peak*.29, 1200, 5430)
    hit(start+.664, -pan, 'earth', peak*.81, 2.1)
    brush(start+.624, -pan, .23, peak*.7, 170, 2900)

def countryside():
    # 3–5 呼声由近到远，田水留白，五座坟下的枯叶从左到右掠过。
    names(3, [169, 154, 187, 164, 149], .205)
    paddy(at(3, .26), 12, -.14, .174)
    paddy(hoof_time(4, 16), 11, .16, .194, .59)
    bird(at(4, 1.4), .77, 1800, .046, 2)
    brush(at(4, 2.8), -.64, 1.62, .104, 660, 5340, 22)
    breath(at(4, 3.9), -.16, .84, .087)
    for j in range(5):
        x = -.69+.336*j
        when = at(5, .32+1.24*j)
        brush(when, x, .73, .092, 310, 3200, 21)
        grains(when+.19, x, .35, 22, .034, 580, 3070)
    brush(at(5, 3.6), .32, 2.54, .096, 79, 360, 6)
    brush(at(5, 1.17), .61, .87, .118, 176, 1780)
    grains(at(5, 1.42), .48, .86, 40, .057, 210, 2380)

    # 6 折扇在右侧铺开后摇动，7 回到眼前的呼吸、衣襟和脉搏。
    grains(at(6, .13), .33, .49, 37, .087, 700, 3650)
    hit(at(6, .78), .32, 'wood', .115, 2.03)
    for beat in (.16, 1.6, 3.34, 4.94):
        brush(at(6, beat), .28, .57, .142, 550, 4200)
    steps(at(6, .87), 3, .85, .52, .29, .168, 'board')
    bird(at(6, .13), .72, 2090, .068, 4)
    bird(at(6, 4), -.73, 2420, .046, 2)
    pulse(at(7, .5), 4, 1.06, .213)
    breath(at(7, .48), .08, 1.21, .152)
    brush(at(7, 2.46), .23, .81, .127, 540, 3060)
    breath(at(7, 3.35), -.07, 1.67, .18)
    for j in range(5):
        drops(at(7, .51+j*.93), .19-.089*j, .34, 6, .077, 365)
    brush(at(7, 1.92), -.3, 1.81, .127, 210, 1490, 11)


def gambling():
    # 8 骰盅在桌上画弧，先密后疏，最后几粒停在桌角。
    for j in range(33):
        t = j/33
        hit(at(8, .16+2.51*t**1.46), -.26+.14*np.sin(11*t), 'tile',
            rand(.046, .18), rand(.82, 1.37))
    hit(at(8, 3.25), -.22, 'wood', .34, .78)
    hit(at(8, 3.28), -.24, 'bowl', .105, .72)
    for j in range(4):
        hit(at(8, 1.89+j*.24), .35-.073*j, 'iron', .082, rand(1.68, 2.34))
    for j in range(8):
        hit(at(8, 3.48+j*.118), -.22+.038*j, 'tile', .18-.016*j, 1.16)
    brush(at(8, 1.64), .21, 1.19, .124, 260, 1980)
    # 9 大小两行脚步与拉袖。
    steps(at(9, .22), 5, .56, -.78, -.13, .218, 'board')
    steps(at(9, .41), 7, .372, -.55, .09, .125, 'board')
    brush(at(9, 3.65), -.16, .88, .19, 420, 4210)
    breath(at(9, 4.78), -.13, .69, .132)
    for j in range(7):
        hit(at(9, rand(.1, 4.9)), .69, 'tile', rand(.03, .081), rand(.84, 1.1))
    # 10 起身、扬袖、掌声、踉跄。
    creak(at(10, .12), .37, .53, .203, 323)
    brush(at(10, 1.38), .19, .353, .19, 178, 1905)
    when = at(10, 1.8)
    hit(when, -.1, 'earth', .33, 1.94)
    grains(when, -.11, .026, 17, .111, 620, 4480)
    brush(when+.027, -.24, .267, .241, 230, 3700)
    steps(at(10, 2.42), 3, .314, -.23, -.55, .245, 'board')
    breath(at(10, 3.32), -.49, .73, .19)
    for j, beat in enumerate([3.94, 4.23, 4.39, 4.5]):
        hit(at(10, beat), .44-.04*j, 'iron', .145/(1+.65*j), 2.16)
    # 11 牌、钱、地契同时被收走。
    for j in range(5):
        hit(at(11, .32+j*.37), .32-j*.12, 'tile', .233, rand(.63, .97))
    page(at(11, 3.24), -.44, .155)
    for j in range(17):
        hit(at(11, 3.45+.09*j), j*.048-.22, 'iron', rand(.032, .107), rand(1.6, 2.7))
    brush(at(11, 3.78), .46, 1.03, .177)
    hit(at(11, 5.24), .48, 'wood', .296, .53)
    # 12 闷落，随后换到挑担的土路和茅屋。
    breath(at(12, .1), -.26, .53, .17)
    brush(at(12, .66), -.35, .79, .238, 110, 2300)
    hit(at(12, 2.41), -.22, 'bowl', .213, .94)
    hit(at(12, 2.63), -.25, 'tile', .174, .77)
    drops(at(12, 2.28), -.21, .651, 26, .061)
    brush(at(12, 1.82), .24, 1.03, .196, 110, 1900)
    hit(at(12, 2.54), .27, 'earth', .264, .73)
    rain(at(12, 2.92), 3.14, .112)
    steps(at(12, 3.17), 5, .528, -.38, .43, .212)
    creak(at(12, 4.23), .09, .65, .127, 419)
    brush(at(12, 5.18), .69, 1.21, .107, 1300, 5900)
    # 13 退去长衫，锄尖入土。
    brush(at(13, .07), -.29, 1.14, .204)
    brush(at(13, .82), .33, .61, .143, 192, 2410)
    bird(at(13, 1.05), -.79, 1960, .047)
    steps(at(13, 1.4), 2, .56, .31, .16, .196)
    when = progress(13, .726)
    brush(when-.39, .19, .41, .137, 154, 1270)
    hit(when, -.18, 'earth', .345)
    hit(when+.012, -.19, 'iron', .084, .8)
    grains(when+.03, -.2, .52, 33, .081, 160, 2350)
    brush(when+.085, -.13, .85, .189, 150, 1660, 81)
    # 14 婴儿和襁褓，15 病榻前搁下药碗。
    brush(at(14, .36), .23, .93, .176)
    infant(at(14, 1.55), .14, .127)
    creak(at(14, 3.41), .41, .51, .107, 303)
    breath(at(14, 4.41), -.17, .885, .154)
    crickets(at(14, 2.3), 2.31, .021)
    rain(at(15)-.26, 4.87, .073)
    for beat in (.18, 1.18, 2.18):
        when = at(15, beat)
        brush(when-.039, -.25, .155, .231, 249, 2170, 42)
        call(when, -.24, .157, .119, 161, [(660, 182, 2.34)])
        breath(when+.06, -.22, rand(.31, .43), .162)
    brush(at(15, 2.2), .19, .862, .162, 211, 2190)
    hit(at(15, 3.4), -.38, 'wood', .183)
    hit(at(15, 3.43), -.38, 'bowl', .156)
    drops(at(15, 3.57), -.31, .29, 6, .037)
    creak(at(15, 4.41), .44, .82, .128, 251)


def rain(start, length, level):
    for pan in (-.84, .63):
        t = clock(length)
        mist = noise(t, 660, 6700)+.86*noise(t, 190, 1450)
        edge = np.clip(np.minimum(t, t[-1]-t)/.41, 0, 1)
        put(start, mist*edge*(.6+smooth(t, 6)), pan, level)
        grains(start+.2, pan, length-.37, 85, level*.39, 1040, 5750)
        drops(start+.19, pan, length-.42, 31, level*.34)


def winter():
    # 16 药铺纸包被打断，军靴和金属扣从画外逼近。
    page(at(16, .27), .43, .14)
    hit(at(16, 1.43), .36, 'wood', .233)
    steps(at(16, 1.91), 7, .391, -.85, .39, .29, 'road')
    for j in range(4):
        hit(at(16, 2.5+j*.83), -.46+.23*j, 'iron', .104, 1.53)
    brush(at(16, 2.27), -.15, .51, .29, 163, 3100)
    when = progress(16, .68)
    hit(when, -.13, 'earth', .253, 1.77)
    brush(when-.13, -.15, .39, .19, 1030, 7100, 96)
    grains(when, -.12, .69, 68, .07, 530, 5200)
    brush(at(16, 5.21), .34, .94, .173)
    # 17–19 风口窄带啸声、压雪、远炮，收进衣领里的气息。
    for beat, pan, f in [(.14, -.69, 472), (3.62, .7, 649)]:
        brush(at(17, beat), pan, 3.52, .091, f, f+49, 4)
    steps(at(17, .09), 6, BEAT, .42, -.37, .256, 'snow')
    boom(at(17, 2.7), -.51, .27, True)
    boom(at(18, .54), .49, .266, True)
    boom(at(18, 1.02), .71, .149, True)
    grains(at(18, 1.33), .26, 1.45, 62, .048, 380, 3570)
    brush(at(18, 2.02), -.33, 1.41, .205, 177, 2670)
    breath(at(18, 4.04), .04, .87, .194)
    pulse(at(19, .08), 4, .83, .252)
    grains(at(19, .18), -.39, 3.18, 49, .054, 680, 4300)
    breath(at(19, .29), -.04, .65, .216)
    brush(at(19, 1.53), .22, .63, .149)
    breath(at(19, 2.25), .07, 1.31, .211)
    bird(at(19, 4.45), -.73, 1640, .024, 2)
    # 20 路费、脚步、村口。
    for j in range(3):
        hit(progress(20, .247+.037*j), .19, 'iron', .153, rand(1.7, 2.42))
    brush(at(20, 1.98), .28, .56, .163)
    steps(at(20, 3.23), 5, .596, -.54, .08, .268)
    bird(at(20, 3.78), .7, 2150, .064)
    bird(at(20, 5.47), -.64, 1720, .053, 2)
    # 21 门开后收窄高频，22 孩子退回门内，23 围桌。
    creak(at(21, .19), -.44, .95, .185, 374)
    hit(at(21, 1.61), -.43, 'wood', .209, .8)
    brush(at(21, 2.07), .18, 1.59, .121, 88, 390, 7)
    pulse(at(21, 3.52), 2, .89, .138)
    steps(at(22, 1.97), 4, .368, .19, .55, .151, 'board')
    brush(at(22, 2.68), .42, .685, .134)
    breath(at(22, .28), -.11, .93, .156)
    creak(at(22, 3.67), .68, .56, .114, 287)
    for beat, pan in [(.52, -.24), (1.16, .39), (3.69, .1), (4.26, -.46)]:
        hit(at(23, beat), pan, 'bowl', .139, rand(.74, 1.27))
        hit(at(23, beat)+.07, pan, 'wood', .124, 1.42)
    drops(at(23, 1.8), -.07, 1.26, 95, .064, 324)
    grains(at(23), -.71, 4.16, 62, .051, 810, 4570)
    brush(at(23, 1.57), -.08, 1.783, .108, 490, 3300)
    crickets(at(23), 4.2, .024)


def village():
    # 24 告示纸、枪声、远处回响与惊起的鸟。
    page(at(24, .07), -.31, .183)
    steps(at(24, 1.25), 3, .394, .62, .37, .198)
    boom(at(24, 4), .22, .59)
    for j in range(9):
        brush(at(24, 4.09)+j*.144, -.27-.069*j, .17, .167-j*.013, 144, 2540)
    bird(at(24, 4.42), -.6, 1640, .078, 2)
    # 25 呼吸渐缓，26 重复劳作。
    pulse(at(25), 4, .808, .228)
    page(at(25, 1.43), -.19, .138)
    breath(at(25, .38), -.15, .74, .174)
    breath(at(25, 2.43), -.09, 1.53, .214)
    brush(at(25, 3.4), .37, 1.07, .12)
    bird(at(26, .12), .77, 2360, .053, 3)
    for beat in (.82, 2.82, 4.82):
        when = at(26, beat)
        brush(when-.29, -.12, .35, .143, 154, 1630)
        hit(when, .16, 'earth', .334)
        grains(when+.014, .21, .44, 44, .085, 230, 2990)
        brush(when+.046, .26, .516, .153, 175, 1760, 72)
    # 27 竹篮落地后向左滚，衣物从篮中滑出。
    creak(at(27, .57), .19, .811, .218, 226)
    brush(at(27, 1.41), .1, .734, .176)
    when = progress(27, .414)
    hit(when, -.31, 'wood', .229, 1.49)
    hit(when+.093, -.38, 'earth', .164, 1.37)
    grains(when, -.37, .61, 29, .074, 460, 2810)
    brush(when+.07, -.59, 1.29, .155, 254, 2560)
    steps(at(27, 2.02), 4, .39, .69, .23, .163)
    breath(at(27, 3.12), .14, 1.21, .226)
    crickets(at(27, .23), 4.13, .019)
    # 28 校钟和队列，两排脚步错开。29 玻璃器械与渐慢、停下的脉搏。
    for beat in (.16, .98, 1.8):
        hit(at(28, beat), -.61, 'gong', .137, 1.79)
    steps(at(28, 1.66), 10, .353, -.67, .49, .209, 'road')
    steps(at(28, 1.97), 9, .376, -.48, .84, .175, 'road')
    creak(at(28, 5.68), .48, .671, .139, 514)
    hit(at(29, .38), -.41, 'glass', .166)
    hit(at(29, .61), -.36, 'iron', .105, 2.57)
    brush(at(29, .73), .27, .54, .165)
    for beat, gain in [(1.1, .23), (1.91, .213), (2.91, .176), (4.32, .122)]:
        pulse(at(29, beat), 1, 1, gain)
        drops(at(29, beat), -.27, .086, 1, .083, 659)
    breath(at(29, 3.56), .07, .935, .134)
    # 30–31 天黑才归，门闩、床架、棉被。
    crickets(at(30), 7.92, .034)
    steps(at(30, .22), 5, .672, -.63, .17, .252)
    hit(at(30, 4.48), .42, 'wood', .247)
    creak(at(30, 4.89), .41, 1.09, .158, 312)
    brush(at(31, .52), .31, 1.153, .195, 234, 2870)
    creak(at(31, 1.43), .23, .974, .142, 203)
    hit(progress(31, .555), .13, 'earth', .159, 1.47)
    brush(at(31, 2.94), .11, .637, .146, 520, 3860)
    breath(at(31, 2.84), .09, .923, .196)
    brush(at(31, 4.18), -.15, .93, .151)
    # 32 喜锣、小串爆竹、衣料轻响。
    for beat, pitch in [(.34, 1), (1.33, 1.37), (1.8, 1.37), (2.34, 1)]:
        hit(at(32, beat), -.39, 'gong', .148, pitch)
        hit(at(32, beat)+.019, -.33, 'earth', .206, 1.25)
    for _ in range(27):
        when = at(32, rand(1.92, 5.22))
        grains(when, .62, .021, 7, rand(.051, .139), 514, 4132)
        hit(when, .59, 'earth', .12, 2.14)
    brush(at(32, 4.72), -.17, 1.29, .186, 790, 5100)
    # 33 新生和离去，34 窗外风穿过床前。
    bird(at(33, .13), -.63, 2230, .051, 2)
    infant(at(33, 1.05), .29, .159)
    hit(at(33, 3.32), -.37, 'iron', .144, 1.27)
    steps(at(33, 3.48), 5, .26, -.67, .15, .18, 'road')
    brush(at(33, 4.67), -.08, .851, .17)
    pulse(at(34, .17), 2, 1.36, .158)
    breath(at(34, .18), .02, 1.633, .182)
    brush(at(34, 1.94), .13, .978, .134, 280, 2410)
    brush(at(34, 2.44), -.69, 1.97, .093, 190, 1480, 12)

def grandson():
    # 35–36 工地远锤、肩上绳索的摩擦、板边刮擦与碎石余震。
    for beat, pan in [(.07, -.73), (.63, -.73), (2.3, .64), (3.1, .64), (4.68, -.74)]:
        hit(at(35, beat), pan, 'iron', .166, 1.08)
        hit(at(35, beat)+.016, pan, 'wood', .192, .66)
    steps(at(35, .09), 5, BEAT, -.31, .23, .279)
    creak(at(35, 1.76), .16, .98, .162, 237)
    breath(at(35, 3.41), -.15, .722, .176)
    creak(at(36, .29), -.22, 1.231, .186, 379)
    for j in range(4):
        brush(at(36, 1.61+.41*j), -.5+.17*j, .796, .102+j*.065, 94, 1320, 71)
    hit(progress(36, .32), -.27, 'iron', .183, 1.32)
    when = progress(36, .62)
    boom(when, .05, .535)
    hit(when+.09, .13, 'wood', .266, .55)
    hit(progress(36, .81), -.2, 'iron', .179, 1.72)
    hit(progress(36, .843), -.28, 'iron', .084, 1.72)
    grains(when+.06, -.23, 1.61, 154, .137, 90, 3450)
    grains(when+.16, .39, 2.12, 105, .093, 263, 2870)
    # 37–38 屋檐、相拥、探额，呼吸贴近镜头。
    brush(at(37, .04), -.65, 2.45, .097, 840, 4100, 18)
    creak(at(37, .85), .27, .607, .163, 231)
    brush(at(37, 1.42), .14, 1.61, .172)
    breath(at(37, 3.12), -.04, 1.09, .162)
    crickets(at(37), 8.7, .019)
    brush(at(38, .38), .36, 1.51, .161, 436, 4800)
    for beat in (.16, 1.82, 3.79, 5.08):
        breath(at(38, beat), .037, rand(.53, .87), .182)
    brush(at(38, 3.21), -.24, .76, .13, 235, 2040)
    # 39 灶中柴火、沸水，55 颗豆在画面进度 25% 到 74% 之间触水。
    grains(at(39), -.46, 4.35, 184, .072, 740, 5610)
    brush(at(39), -.27, 4.61, .183, 130, 1390, 36)
    drops(at(39), -.32, 4.45, 356, .093, 147)
    hit(at(39, .63), .09, 'bowl', .113)
    for j in range(55):
        when = progress(39, .25+.009*j)
        hit(when-.46, .04, 'wood', rand(.04, .105), rand(1.63, 2.84))
        drops(when, -.19, .03, 2, .119, 416)
    # 40 三次舀食与木勺脱手，余下几颗滚到桌边。
    duration = at(41)-at(40)
    for j in range(3):
        when = at(40)+j*duration/6
        hit(when+.037, -.04, 'bowl', .15, .79)
        brush(when+.03, -.091, .316, .129, 270, 2450)
        drops(when+.317, .014, .185, 12, .087, 224)
        breath(when+.35, .056, .297, .131)
    brush(at(40)+duration*.53, .15, .983, .138)
    for j in range(3):
        hit(at(40)+duration*.761+j*.092, .2+.05*j, 'wood', .271/(j+1), 1.37)
        grains(at(40)+duration*(.79+.047*j), .19+j*.089, .31, 7, .069, 312, 1650)
    # 41 坟前湿土和衣襟。42 村里新瓦，43 零钞、牵牛绳和牛鼻息。
    hit(at(41, .65), -.14, 'earth', .21)
    grains(at(41, .68), -.21, 1.21, 86, .091, 145, 1750)
    brush(at(41, 1.85), -.23, .91, .15, 473, 3210)
    breath(at(41, 3.07), .26, 1.198, .139)
    brush(at(41, 3.65), .63, 1.65, .137, 450, 3500)
    bird(at(42, .32), -.71, 1720, .074)
    page(at(42, .67), -.43, .116)
    for beat, pan in [(1.15, .62), (1.82, .64), (3.19, -.43), (3.7, -.45)]:
        hit(at(42, beat), pan, 'tile', .164, .67)
        hit(at(42, beat)+.06, pan, 'wood', .165, .91)
    steps(at(42, 2.62), 4, .534, .12, -.29, .202)
    brush(at(43, .51), -.23, .82, .178, 1120, 6940, 85)
    grains(at(43, 1.15), -.31, .61, 35, .067, 1200, 5800)
    brush(at(43, 1.73), -.35, .75, .154, 670, 3600)
    creak(at(43, 3.12), -.21, .65, .129, 424)
    hit(at(43, 3.72), .42, 'bell', .127)
    ox(at(43, 3.12), .43, .257)


def sunset():
    # 44 拉远，45 两位旁观者在近处，46 日出到日落。
    names(44, [147, 163, 178, 166, 151, 137], .134)
    paddy(hoof_time(44, 14), 14, .27, .304, .56)
    paddy(hoof_time(45, 19), 14, .07, .142, .82)
    brush(at(45, .27), -.77, 1.27, .138)
    breath(at(45, 1.53), -.67, 1.14, .142)
    brush(at(45, 3.38), .73, .725, .139, 510, 3550)
    breath(at(45, 4.39), .7, 1.214, .121)
    paddy(hoof_time(46, 13), 14, .31, .232, .76)
    bird(at(46, .21), .79, 2210, .061)
    bird(at(46, 1.79), -.61, 1860, .049, 2)
    crickets(at(46, 4.01), 2.14, .031)
    # 47 纸页从右到左，封面压上木桌，窗外延续田野的风。
    page(at(47, .02), .49, .254)
    page(at(47, .88), .38, .178)
    hit(at(47, 1.93), -.05, 'earth', .277, 1.36)
    hit(at(47, 1.95), -.06, 'wood', .143, .61)
    brush(at(47, 2.52), -.12, 1.32, .134, 853, 5100, 64)
    brush(at(47, 4.07), .62, 1.49, .091, 800, 3410)
    # 48–49 横跨两镜，同一行蹄声向水田深处渐远。
    paddy(hoof_time(48, 17), 27, .24, .249, .19)
    bird(at(48, .57), .69, 2040, .055, 3)
    bird(at(48, 3.26), -.71, 1830, .039, 2)
    crickets(at(48, 1.6), 8.87, .027)
    brush(at(48, 3.8), -.67, 2.621, .115, 621, 3870, 21)
    ox(at(48, 5.66), .01, .13)
    bird(at(49, 1.33), -.79, 1670, .022, 2)
    brush(at(49, 1.4), .72, 2.68, .077, 440, 5100, 18)


def spaces():
    # 先给近场动作加墙面、屋檐、田埂反射。两侧延迟与扩散尾音独立。
    rooms = {8, 9, 10, 11, 14, 15, 21, 22, 23, 29, 31, 33, 34, 37, 38, 39, 40, 47}
    for shot in reversed(SHOTS[2:]):
        i, j = shot['first']*FRAME, shot['last']*FRAME
        close = shot['id'] in rooms
        direct = field[i:j].mean(axis=1)
        for side in range(2):
            t = clock(.54 if close else .84)
            delay = rand(.009, .021) if close else rand(.056, .087)
            ir = band(rng.standard_normal(len(t)), 135, 4200 if close else 2060)
            ir *= np.exp(-t*(13 if close else 8))*np.clip((t-delay)*76, 0, 1)
            ir *= (.18 if close else .093)/np.linalg.norm(ir)
            ir[round(RATE*delay)] += .14 if close else .076
            tail = oaconvolve(direct, ir.astype('f'))
            n = min(END-i, len(tail))
            field[i:i+n, side] += tail[:n]

    # 独立生成左右连续风底、屋内底噪、岸边流水，跨切点等功率衔接。
    water = {3, 4, 7, 13, 26, 44, 45, 46, 48, 49}
    for shot in SHOTS[2:]:
        k = shot['id']
        winter_air = k in (17, 18, 19)
        inside = k in rooms
        gain = .013 if inside else .023
        if winter_air:
            gain = .032
        fade = .36
        start = shot['first']/30 - fade
        t = clock((shot['last']-shot['first'])/30+2*fade)
        window = np.sin(.5*PI*np.clip(np.minimum(t, t[-1]-t)/(2*fade), 0, 1))
        for side in (-1, 1):
            air = noise(t, 61 if winter_air else 97, 376 if inside else 560)
            air += noise(t, 1010, 5740)*(.114 if inside else .233)*smooth(t, 17)
            if k in water:
                air += noise(t, 342, 1530)*smooth(t, 8)*.81
            put(start, air*gain*window*(.32+smooth(t, 1.4)), side*.83)


def finish():
    # 在 1 ms 网格上测两个声道的共同峰值，短时控制偶发的撞击叠加。
    # 与样片仅在末尾 360 ms 混接，避免重新合成开场的落蹄和牛哼。
    peak = np.max(abs(field.reshape(-1, 96)), axis=1)
    envelope = maximum_filter1d(peak, 101)
    scale = gaussian_filter1d(np.minimum(1.46, .56/np.maximum(.01, envelope)), 17)
    for i in range(0, END, RATE):
        block = field[i:i+RATE]
        gains = scale[i//48:i//48+1001]
        block *= np.interp(np.arange(len(block))/48, np.arange(len(gains)), gains)[:, None]
    opening = decode(ROOT / '水田拟音.wav')
    assert len(opening) == INTRO
    field[:INTRO] += opening*.63
    automate(field, [(0, 1), (at(49, .23), 1), (at(49, 3.81), .69),
                     (at(49, 5.92), .17), (END/RATE-.038, 0)])
    encode('环境.mp3', field)


def verify():
    inputs = []
    for name in ('配乐.mp3', '环境.mp3'):
        path = ROOT / name
        assert decode(path).shape == (END, 2), name
        inputs.extend(['-i', str(path)])
    result = subprocess.run([
        'ffmpeg', '-hide_banner', '-nostats', *inputs, '-filter_complex',
        'amix=inputs=2:normalize=0,ebur128=peak=true:framelog=verbose',
        '-f', 'null', '-'], stderr=subprocess.PIPE, check=True)
    summary = result.stderr.decode(errors='replace').split('Summary:')[-1]
    print('每声道采样数', END, '时长', END/RATE, '秒')
    print(summary.split('[out#')[0])
    peak = float(re.search(r'Peak:\s+([-\d.]+)', summary).group(1))
    assert peak <= -1, '混合真峰值余量不足'


if __name__ == '__main__':
    music()
    countryside()
    gambling()
    winter()
    village()
    grandson()
    sunset()
    spaces()
    finish()
    verify()

function drawShot(ctx,t) {
  if (!drawShot.paint) drawShot.paint = prepare()
  drawShot.paint(ctx,t)

  function prepare() {
    const tau = 2*Math.PI
    const ease = (s,a,b) => smooth01((s-a)/(b-a))
    const bell = n => Math.exp(-n*n)
    const mix = (a,b,f) => a+(b-a)*f
    const release = 3.34
    const impact = 3.80
    const waterY = 528

    function ramp(c,x,y,u,v,stops) {
      const g = c.createLinearGradient(x,y,u,v)
      for (const [p,color] of stops) g.addColorStop(p,color)
      return g
    }
    function shape(c,d,fill,edge,width=1) {
      const path = typeof d==='string' ? new Path2D(d) : d
      if (fill) {
        c.fillStyle = fill
        c.fill(path)
      }
      if (edge) {
        c.strokeStyle = edge
        c.lineWidth = width
        c.stroke(path)
      }
      return path
    }
    function line(c,x,y,u,v,color,width=1) {
      c.strokeStyle=color
      c.lineWidth=width
      c.beginPath()
      c.moveTo(x,y)
      c.lineTo(u,v)
      c.stroke()
    }
    function oval(c,x,y,w,h,color,angle=0) {
      c.fillStyle=color
      c.beginPath()
      c.ellipse(x,y,w,h,angle,0,tau)
      c.fill()
    }
    function plate(x,y,w,h,k,paint) {
      const image=sheet(w*k,h*k,c=>{
        c.scale(k,k)
        c.translate(-x,-y)
        paint(c)
      })
      return c=>c.drawImage(image,x,y,w,h)
    }

    // 高窗偏在画外，窗洞的侧墙、窗棂和窗台分别截断晨光。
    const chamber=plate(-48,-32,1392,800,1,c=>{
      const r=seedRandom(358)
      const stone=ramp(c,630,0,1290,0,[
        [0,'#03101d45'],[.36,'#192d405a'],[.66,'#30485c73'],[1,'#071323eb']])
      c.fillStyle=stone
      c.fillRect(-48,-32,1392,800)
      for (const [x,w] of [[486,97],[663,58],[782,19],[1158,86],[1274,78]]) {
        c.fillStyle=ramp(c,x,0,x+w,0,[
          [0,'#030d197a'],[.16,'#07132491'],[.19,'#5972804d'],[.24,'#364c5e44'],
          [.82,'#1d303f79'],[.86,'#647a864f'],[1,'#06121c68']])
        c.fillRect(x,-32,w,492)
        c.fillStyle='#0b182459'
        c.fillRect(x-6,374,w+12,7)
        c.fillRect(x-12,383,w+24,40)
      }
      for(let i=0;i<46;i++) {
        const x=563+r()*741, y=r()*395
        line(c,x,y,x+35+r()*199,y+(y-277)*.02,'#0a162221',r()*1.65+.5)
        line(c,x,y,x+1,y+23+r()*69,'#0b1b2b23',.74)
      }
      shape(c,'M1012 -48H1154V99L961 107L1009 61Z','#122333a3')
      shape(c,'M1012 -48L1040 -48L1039 67L971 101Z','#70849478')
      shape(c,'M1039 67L1123 64L1154 99L967 104Z','#6d838d9c')
      shape(c,'M1040 -44H1124V64L1039 68Z',ramp(c,1040,0,1125,66,[
        [0,'#eef7f4'],[.62,'#fff2c7'],[1,'#a1b4b5']]))
      shape(c,'M1077 -40H1085V66L1078 67Z M1039 23L1124 18V24L1039 28Z','#77848bc9')
      line(c,969,104,1156,98,'#dfce9d8a',2)
      aura(c,1080,38,244,229,'#ffedbe',.48)
      aura(c,927,314,425,298,'#a5c0c9',.41)
      c.save()
      c.translate(1083,22)
      c.rotate(.526)
      for(let i=0;i<106;i++) {
        const x=(r()+r()-1)*116
        const w=.8+r()**2*45
        c.fillStyle=ramp(c,0,-82,0,561,[
          [0,'#fff7db'],[.4,'#ffefc1'],[1,'#f3c47b00']])
        c.globalAlpha=.009+r()*.042
        c.beginPath()
        c.moveTo(x,-100)
        c.lineTo(x+w,-100)
        c.lineTo(x*2.25+w,576)
        c.lineTo(x*2.25,576)
        c.fill()
      }
      c.restore()
      aura(c,989,268,216,241,'#ffdf93',.28)
      for(let i=0;i<97;i++) {
        const x=475+r()*904, y=365+r()*78
        aura(c,x,y,20+r()*190,2+r()*35,i%3?'#c7dae0':'#0a1e32',.09*r(),-.1+r()*.15)
      }
      c.fillStyle=ramp(c,0,405,0,731,[
        [0,'#13233500'],[.075,'#243e50'],[.16,'#406075'],[.36,'#162e40'],[1,'#050e1d']])
      c.fillRect(-48,405,1392,365)
      aura(c,943,463,506,129,'#a5cde0',.52)
      aura(c,1084,506,121,341,'#ffe5a7',.46)
      aura(c,809,508,363,64,'#020b1a',.94)
      for(let i=0;i<4800;i++) {
        const y=421+r()*341, x=244+r()*1120
        const depth=(y-420)/340
        const w=1+r()**4*(29+40*depth)
        c.globalAlpha=(.1+.21*r())*(.59+.41*bell((y-490)/93))
        oval(c,x,y,w,.09+r()**2*(.52+depth),i%4?'#051727':'#c5deda',.009*Math.sin(y))
      }
      for(let i=0;i<620;i++) {
        const y=430+r()*341, x=1084+(r()+r()-1)*(58+.36*(y-425))
        c.globalAlpha=r()*.43*(1-(y-430)/450)
        oval(c,x,y,.5+r()**3*26,.2+r()**2*.85,i%3?'#ffe1a0':'#fffce0')
      }
      c.globalAlpha=1
      c.fillStyle=ramp(c,274,0,803,0,[
        [0,'#040e1bf5'],[.53,'#051220da'],[.79,'#0915246e'],[1,'#07172900']])
      c.fillRect(-48,-32,901,800)
    })

    // 岩层的高度场沿节理错动。取相邻采样的斜率，让碎口向右上受光。
    function schist() {
      const r=seedRandom(818)
      const field=Float32Array.from({length:65536},()=>r()-.5)
      function noise(x,y) {
        const i=Math.floor(x), j=Math.floor(y)
        const a=smooth01(x-i), b=smooth01(y-j)
        const p=(i+j*256)&65535
        return mix(mix(field[p],field[(p+1)&65535],a),
          mix(field[(p+256)&65535],field[(p+257)&65535],a),b)
      }
      return sheet(1000,360,c=>{
        const map=new Float32Array(1000*360)
        const img=c.createImageData(1000,360)
        for(let y=0;y<360;y++) {
          for(let x=0;x<1000;x++) {
            const u=x+noise(x*.021,y*.019)*14
            const v=y+x*.09+noise(x*.01,y*.012)*37+noise(x*.052,y*.04)*6
            const strata=noise(u/48,v/11)
            map[x+y*1000]=noise(u/90,v/62)*14+strata*5+Math.abs(strata)*4
              +noise(u/13,v/6)*2.7+noise(u/5,v/3)*1.25+r()*.74
          }
        }
        for(let i=1001;i<map.length-1;i++) {
          const slope=map[i-999]-map[i]
          const light=slope>0
          const p=i*4
          img.data[p]=light?202:1
          img.data[p+1]=light?213:5
          img.data[p+2]=light?215:12
          img.data[p+3]=Math.min(light?148:212,Math.abs(slope)*(light?31:73))
        }
        c.putImageData(img,0,0)
      })
    }

    // 同一条折线先擦亮断口，再压入暗缝。裂隙末端逐渐收细。
    function fissure(c,points,w,light,seed) {
      const r=seedRandom(seed)
      const segments=[]
      for(let i=1;i<points.length;i++) {
        const [x,y]=points[i-1], [u,v]=points[i]
        const n=Math.ceil(Math.hypot(u-x,v-y)/3)
        for(let j=0;j<n;j++) {
          const a=j/n
          const k=w*(1-(i-1+a)/(points.length-1))**.7
          segments.push([mix(x,u,a)+(r()-.5)*k,mix(y,v,a)+(r()-.5)*k,k*(.6+r()*.83)])
        }
      }
      segments.push([...points[points.length-1],.08])
      for(let i=1;i<segments.length;i++) {
        const [x,y,k]=segments[i-1], [u,v]=segments[i]
        line(c,x+k*.52,y+k*.45,u+k*.5,v+k*.43,light,k*.65+.3)
        line(c,x,y,u,v,'#020811ed',k)
        if (i%6===2) line(c,x,y,x+(r()-.5)*k*8,y+k*(r()-.26)*4,'#060e18ac',k*.3)
      }
    }
    const rock=plate(578,350,500,180,2,c=>{
      const r=seedRandom(939)
      const crown='M606 423L634 405L650 403L670 387L728 378L776 368L824 369L875 361L947 366L978 371L996 384L1019 386L1041 399L1053 415'
      const rim='L1020 425L997 425L971 437L929 440L902 453L860 448L836 452L807 443L783 450L752 438L729 440L700 430L667 434L645 427L618 432Z'
      const cliff=shape(c,crown+'L1047 439L1061 466L1057 480L1068 495L1048 501L1015 502L990 510L910 512L847 519L753 515L690 508L646 505L624 498L601 494L608 478L595 474L601 450Z',
        ramp(c,768,421,765,514,[[0,'#374452'],[.34,'#202a34'],[.67,'#101d28'],[1,'#060e18']]))
      c.save()
      c.clip(cliff)
      for(const [d,color] of [
        ['M600 421L698 424L675 454L680 463L647 488L577 488Z','#0e1924'],
        ['M665 439L749 426L714 470L677 476L691 451Z','#46505a'],
        ['M733 429L756 445L740 465L757 488L690 513L721 471Z','#131f2b'],
        ['M764 431L862 445L824 473L778 484L791 468Z','#313d47'],
        ['M859 433L930 435L910 472L852 496L819 478L849 462Z','#111a22'],
        ['M913 446L946 439L931 461L884 494L898 466Z','#5f5d56'],
        ['M974 429L1028 408L1008 454L984 469L923 488L951 464Z','#3b4447'],
        ['M1028 408L1065 406L1059 450L1025 460L1006 458Z','#687072'],
        ['M978 471L1023 455L1052 457L1061 484L1034 474L996 483Z','#222e39']
      ]) shape(c,d,color)
      shape(c,crown+rim,ramp(c,613,436,1045,391,[
        [0,'#303f4b'],[.26,'#5f6e74'],[.62,'#86959b'],[.83,'#d1c399'],[1,'#758589']]))
      for(let i=0;i<1900;i++) {
        const x=590+r()*480, y=368+r()*152
        const w=.4+r()**5*26, h=.4+r()**4*8
        c.fillStyle=i%4?'#04091636':'#e7e3cc4a'
        c.beginPath()
        c.moveTo(x-w,y+h*.33)
        c.lineTo(x-w*.35,y-h*.4)
        c.lineTo(x+w,y-h)
        c.lineTo(x+w*.37,y+h*.26)
        c.lineTo(x-w*.47,y+h*.62)
        c.fill()
      }
      c.drawImage(schist(),578,350,500,180)
      c.lineCap='round'
      for(const [i,pts] of [
        [[668,387],[694,413],[687,424],[698,441],[677,470],[685,497]],
        [[774,407],[766,427],[786,450],[768,460],[776,473],[757,505]],
        [[854,410],[823,424],[836,441],[824,453],[829,465],[793,495]],
        [[956,393],[971,416],[959,423],[945,441],[948,451],[909,484],[918,504]],
        [[947,451],[973,467],[965,479],[986,503]],
        [[963,420],[994,415],[1012,402],[1052,408]],
        [[957,422],[926,426],[909,419],[867,437],[841,434]],
        [[1055,438],[1024,454],[1015,447],[977,469]],
        [[619,480],[677,470],[717,479],[759,469],[773,475]]
      ].entries()) fissure(c,pts,i===3?8:3.3,'#ede4c478',52+i)
      aura(c,805,397,201,39,'#020610',1,.05)
      aura(c,810,402,164,19,'#01040a',1,.053)
      shape(c,'M628 416L728 386L948 359L953 384L875 413L693 405Z','#020815ae')
      aura(c,970,422,38,6,'#040912',.96,-.23)
      c.fillStyle=ramp(c,0,436,0,519,[[0,'#03101c00'],[.7,'#020b175c'],[1,'#020b17e6']])
      c.fillRect(578,433,500,95)
      c.restore()
      for(let i=0;i<132;i++) {
        const x=681+r()*361, y=415+r()*15
        const a=.3+r()**4*4
        oval(c,x,y,a*1.6,a*.74,'#070f18bd',-.26)
        oval(c,x+a*.21,y-a*.64,a*.92,a*.27,'#e7d9a88c',-.31)
      }
    })

    // 锻坯的三个面各自反射窗光。正面保留氧化皮，破损的倒角露出银白金属。
    const steelEdge='M658 303L665 296L735 264L763 263L771 265L852 270L865 269L933 274L945 281L949 303L948 309L951 359L947 376L884 412L875 415L817 410L811 408L688 399L670 394L665 381L662 339L664 332Z'
    const ridge='M659 303L694 305L705 308L764 312L772 311L791 315L843 318L857 321L879 322L893 317L900 311L944 281'
    const metal=plate(648,256,310,168,2,c=>{
      const r=seedRandom(528)
      const face=shape(c,steelEdge,ramp(c,661,322,886,361,[
        [0,'#9bbaca'],[.045,'#4a6276'],[.16,'#192c3d'],[.34,'#354f65'],
        [.47,'#9ab6c5'],[.57,'#4e6a7d'],[.71,'#233447'],[.91,'#111f32'],[.98,'#445868'],[1,'#9eafad']]))
      c.clip(face)
      c.fillStyle=ramp(c,785,312,777,410,[
        [0,'#e5faff91'],[.08,'#35536500'],[.47,'#08192b5e'],[.82,'#040a17bd'],[1,'#c2e6fb63']])
      c.fillRect(650,300,307,125)
      const side=shape(c,'M879 322L945 278L964 378L881 428L883 386L879 357Z',
        ramp(c,880,354,949,351,[[0,'#cbdadb'],[.06,'#547582'],[.17,'#162534'],
          [.48,'#07121f'],[.74,'#1e3041'],[.91,'#394855'],[1,'#d1b582']]))
      const top=shape(c,ridge+'L941 259L718 246Z',ramp(c,780,263,772,316,[
        [0,'#7d99ac'],[.13,'#cee3ee'],[.22,'#8ca5b7'],[.6,'#47687c'],[.85,'#90b6cc'],[1,'#d4ebf5']]))
      c.save()
      c.clip(top)
      c.fillStyle=ramp(c,682,275,916,318,[[0,'#133047bf'],[.27,'#36596e24'],
        [.51,'#e4feffb0'],[.61,'#c3dce43b'],[.82,'#ffe1a58a'],[1,'#fff7d9']])
      c.fillRect(652,258,300,72)
      c.restore()
      for(let i=0;i<325;i++) {
        const x=651+r()*299, y=260+r()*154
        const patina=i%7===0?'#9b5427':i%3?'#041424':'#c6dfec'
        aura(c,x,y,3+r()**2*28,1+r()**2*11,patina,.07+r()*.23,.088)
      }
      // 锤击的层纹在凹坑周围绕行，侧面折转至消失点。
      for(const [path,start,y0,count,slope] of [[face,658,303,110,.084],[top,654,253,70,.076],[side,878,317,116,-.575]]) {
        c.save()
        c.clip(path)
        if(path===face) c.clip(new Path2D(ridge+'L884 433H654Z'))
        for(let j=0;j<count;j++) {
          const base=y0+j*.9
          const left=start+r()**2*183
          const end=left+7+r()**2*187
          c.beginPath()
          for(let x=left;x<end;x+=2) {
            const dent=bell((x-803)/16)*bell((base-350)/13)
            const wave=Math.sin(x*.047+base*.17)*1.04+Math.sin(x*.105+base*.032)
            const y=base+(x-start)*slope+wave+dent*4+r()*.66
            c.lineTo(x,y)
          }
          c.strokeStyle=j%3?'#dff5ff55':'#011120b3'
          c.lineWidth=.21+r()**3*1.25
          c.stroke()
        }
        c.restore()
      }
      for(const [x,y,w,h] of [[713,345,29,12],[836,368,38,17],[893,302,15,6],[787,290,17,5],[751,382,31,8]]) {
        aura(c,x,y,w*1.65,h*1.75,'#a55b2b',.54,.13)
        aura(c,x,y,w,h,'#09111a',.94,.1)
        for(let i=0;i<48;i++) {
          const px=x+(r()+r()-1)*w, py=y+(r()+r()-1)*h
          oval(c,px,py,.3+r()**4*4,.2+r()*.92,i%4?'#06101db3':'#edab6873',.16)
        }
      }
      shape(c,ridge+'L944 286L887 327L883 352L881 360L878 332L852 324L825 324L782 319L752 318L735 315L665 310L664 329Z',
        ramp(c,656,310,941,311,[[0,'#b9d6eb'],[.32,'#ecfdff'],[.46,'#90b5cc'],[.66,'#e6fcff'],[1,'#ffd18d']]))
      shape(c,'M661 304L671 314L674 371L680 390L875 410L883 407L944 376L881 417L666 397Z','#98b5c278')
      shape(c,'M879 325L885 330L888 382L883 409L879 413L881 391Z','#a3c6d6bf')
      for(let i=0;i<6700;i++) {
        const x=657+r()*294, y=261+r()*154
        const edge=Math.abs(y-304-(x-658)*.085)<5 || x>875&&x<891 || y>389
        const w=.19+r()**6*(edge?4.8:2.6), h=.13+r()**4*(edge?2.5:.98)
        const dy=(r()-.5)*w*.71
        c.fillStyle=i%5===0?'#d4f7ff7d':i%7===0?'#b2825261':'#04122177'
        c.beginPath()
        c.moveTo(x-w,y)
        c.lineTo(x-w*.58,y-h)
        c.lineTo(x+w*.63,y+dy-h*.68)
        c.lineTo(x+w,y+dy)
        c.lineTo(x,y+h)
        c.fill()
        if(h>.84) line(c,x-w,y,x,y+h,'#d7eced9e',.53)
      }
      shape(c,ridge,null,ramp(c,659,304,937,314,[[0,'#b6def2'],[.3,'#fffdec'],
        [.62,'#d4f1ff'],[.77,'#fff9ce'],[1,'#ffde9a']]),1.34)
      shape(c,'M671 298L735 265L855 271M872 271L931 275L945 282L948 301',null,'#fff6d6c4',1.2)
      shape(c,'M884 328L886 370L884 390M667 319L671 375M677 394L792 404',null,'#d5ebfbc4',.87)
      c.lineCap='round'
      fissure(c,[[825,317],[816,327],[818,332],[804,344],[806,353],[799,360],[801,385]],2.46,'#ffdb95',335)
      fissure(c,[[826,317],[838,310],[839,297],[863,289],[869,279]],1.95,'#fff4c0',214)
      fissure(c,[[805,345],[795,349],[787,346],[770,359]],1.24,'#c8e7f2',224)
      fissure(c,[[692,304],[703,319],[699,331],[705,349],[699,357]],1.84,'#c7edfc',48)
      fissure(c,[[884,389],[899,375],[905,376],[926,349],[925,340]],1.67,'#c2eaff',91)
      fissure(c,[[757,405],[770,389],[767,379],[774,371]],1.39,'#c3dfef',74)
      for(let i=0;i<121;i++) {
        const x=672+r()*207, y=306+(x-659)*.081+(r()-.5)*5
        line(c,x,y,x+r()**3*10,y+.5,i%4?'#f4ffffdb':'#092438c7',.32+r()*.91)
      }
    })

    function gleam(c,t) {
      const intensity=bell((t-1.15)/.32)
      if(intensity<.002) return
      const x=825+230*(t-1.15)
      const y=x<879?317.5+.086*(x-825):322-.64*(x-879)
      c.save()
      c.globalAlpha*=intensity
      c.globalCompositeOperation='lighter'
      aura(c,x,y,68,8,'#bfe8ff',.55,.079)
      aura(c,x,y,15,16,'#fff2c4',.83)
      aura(c,x,y,58,1.2,'#efffff',.98,.082)
      aura(c,x,y,1,24,'#fff3df',.74,.49)
      c.clip(new Path2D(steelEdge))
      c.fillStyle=ramp(c,x-62,y-27,x+62,y+27,[[0,'#cefeff00'],[.34,'#9adaff38'],
        [.48,'#fff7d59a'],[.51,'#ffefba45'],[.86,'#fad59400']])
      c.fillRect(651,257,308,167)
      c.restore()
    }

    // 白桦叶片以叶柄为原点，主脉从 (0,0) 延伸至 (100,0)。
    // 两侧不对称的锯齿各与一条侧脉相接，明暗随折面变化。
    function leaf(seed,pale) {
      return plate(-6,-56,112,104,3,c=>{
        const r=seedRandom(seed)
        const bend=x=>-.0037*x*(100-x)
        const edge=(x,side)=>{
          const u=x/100
          const span=Math.pow(Math.max(0,Math.sin(Math.PI*u)),.72)*(1.44-u*1.25)
          return bend(x)+side*span*(side>0?31:36)
        }
        const blade=new Path2D()
        const veins=[]
        for(const side of [-1,1]) {
          blade.moveTo(0,0)
          for(let j=1;j<=15;j++) {
            const x=j*6.25+r()*2
            const y=edge(x,side)+side*r()*2
            const a=(1-x/120)*side
            blade.quadraticCurveTo(x-3,edge(x-3,side)+a,x+1.3,y)
            blade.lineTo(x-.55,y-3*a)
            blade.lineTo(x+3.4,edge(x+3.4,side)+a)
            blade.lineTo(x+2.6,edge(x+2.6,side)-1.45*a)
            if(j%2===0) veins.push([x,y,side])
          }
          blade.lineTo(100,0)
          for(let x=99;x>=0;x--) blade.lineTo(x,bend(x)-side*.48)
          blade.closePath()
        }
        shape(c,blade,ramp(c,15,22,61,-40,pale?
          [[0,'#245526'],[.29,'#61912c'],[.63,'#a3c935'],[.88,'#e6ea64'],[1,'#ffef92']]:
          [[0,'#103a2e'],[.33,'#317432'],[.56,'#72a92e'],[.9,'#c8d749'],[1,'#fcf28c']]),
          '#f1ff96df',1.1)
        c.save()
        c.clip(blade)
        shape(c,'M0 0Q50 -18.5 100 0V42H0Z',ramp(c,10,-10,83,14,[
          [0,'#0d3e27cb'],[.48,'#006444a9'],[1,'#4677304d']]))
        aura(c,3,1,49,46,'#073727',.78)
        aura(c,62,-22,43,25,'#e5ff66',.65,-.14)
        for(let i=0;i<98;i++) {
          const x=r()*100, y=r()*84-48
          aura(c,x,y,2+r()*10,2+r()*6,i%3?'#114b26':'#f3f974',.08+r()*.17,y<0?-.7:.7)
        }
        for(const [x,y,side] of veins) {
          const a=Math.max(1,x-28*(1-x/143)-r()*4)
          const b=bend(a)
          const u=mix(a,x,.39), v=mix(b,y,.75)
          const d=new Path2D()
          d.moveTo(a,b)
          d.quadraticCurveTo(u,v,x+2,y)
          shape(c,d,null,'#16402065',2.65)
          shape(c,d,null,side<0?'#fffc95ed':'#cbec65cc',1.04-a*.006)
          for(let j=1;j<10;j++) {
            const f=j/10
            const px=(1-f)**2*a+2*f*(1-f)*u+f*f*x
            const py=(1-f)**2*b+2*f*(1-f)*v+f*f*y
            const dx=(j%2?1:-1)*r()*6+3
            const dy=side*(3+r()*6)*(1-f*.55)
            line(c,px,py,px+dx,py+dy,'#e6f578a8',.41)
            line(c,px+dx*.47,py+dy*.47,px+dx*.47+3,py+dy*.8,'#d3ec71bb',.25)
          }
        }
        for(let i=0;i<2000;i++) {
          const x=r()*100, y=r()*82-50
          oval(c,x,y,.09+r()**4*.89,.1+r()*.32,i%3?'#0f4d2238':'#fff99d6b')
        }
        shape(c,'M0 1.6Q44 -18.3 100 0Q45 -20.2 0 -1Z','#d3ed6d')
        shape(c,'M1 -.8Q47 -18.8 99 -.3',null,'#fffbb4',.69)
        for(const [x,y,radius] of [[32,-25,2.2],[39,-23,.94],[59,1,2.86],[62,5,.86],[81,-9,1.4],[23,4,1.05]]) {
          oval(c,x-.6,y+1,radius*1.23,radius,'#1139159e')
          oval(c,x,y,radius,radius,ramp(c,x,y-radius,x,y+radius,
            [[0,'#eff9c5'],[.21,'#73a132'],[.52,'#235828'],[1,'#f8ff93']]))
          oval(c,x+radius*.28,y-radius*.51,radius*.32,radius*.24,'#ffffff')
        }
        c.restore()
      })
    }
    const young=leaf(362,true), mature=leaf(943,false)
    function spread(t) {
      return ease(t,1.82,2.74)+.043*bell((t-2.78)/.18)
    }
    function twig(t) {
      const open=spread(t)
      const wind=Math.sin(t*3.7)+.43*Math.sin(t*7.9)
      const angle=.54-.27*open+.022*wind+.045*ease(t,2.92,release)
        -.068*ease(t,release,3.52)+.016*bell((t-3.64)/.12)
      const length=93+26*open
      const x=983+wind*1.5+open*6
      const y=310-10*open+wind*1.3
      return {x,y,angle,wind,open,length,tipX:x+length*Math.cos(angle),tipY:y+length*Math.sin(angle)}
    }
    function sprout(c,t) {
      const {x,y,wind,open,length,angle}=twig(t)
      c.save()
      c.translate(963,423)
      c.transform(1,0,-wind*.012,1,0,0)
      c.translate(-963,-423)
      const stem='M958 424C972 377 943 351 960 310C977 267 958 258 982 214C962 263 980 272 965 310C951 349 980 385 965 423Z'
      shape(c,stem,ramp(c,955,343,975,341,[[0,'#293021'],[.31,'#37401e'],[.62,'#778135'],[1,'#e5dc68']]))
      shape(c,'M964 422C979 372 949 353 964 310C980 265 960 264 982 214',null,'#fff29f',1.19)
      shape(c,'M960 423C975 373 945 352 961 311C978 266 958 261 982 214',null,'#35331d',1.46)
      shape(c,'M961 406Q959 392 953 383Q961 386 966 395Z','#7f722f','#d9b658',.68)
      shape(c,'M958 350Q952 335 941 332Q952 332 959 339Z','#72852a','#d8dd77',.63)
      shape(c,'M969 265Q964 251 946 241M974 236Q982 222 995 220',null,'#394a21',2.86)
      shape(c,'M970 264Q964 249 946 240M975 235Q982 222 995 219',null,'#eff08d',1.02)
      for(const [lx,ly,rotation,width,height,paint] of [
        [979,220,-1.39+.035*wind,.57,.23,young],
        [994,220,-.76+.2*open+.042*wind,.81,.57,young],
        [947,241,.62-.31*open+.032*wind,-.94,.49+.24*open,mature],
        [947,333,-.21+.029*wind,-.68,.29+.14*open,mature]
      ]) {
        c.save()
        c.translate(lx,ly)
        c.rotate(rotation)
        c.scale(width,height)
        paint(c)
        c.restore()
      }
      c.restore()
      c.save()
      const ax=962+wind*1.36
      c.beginPath()
      c.moveTo(ax,314)
      c.quadraticCurveTo(x-12,y-3,x+4,y)
      c.lineWidth=3.6
      c.strokeStyle='#445723'
      c.stroke()
      c.translate(1,-1)
      c.lineWidth=1.47
      c.strokeStyle='#dae46c'
      c.stroke()
      c.restore()
      c.save()
      c.translate(x,y)
      c.rotate(angle)
      c.scale(length/100,.24+.73*open+wind*.024)
      young(c)
      c.restore()
      aura(c,1044,278,90,53,'#c6ee47',.12*open,-.22)
      // 岩隙近侧的一小片岩壳遮住根颈。
      shape(c,'M950 426L956 419L962 422L974 416L982 420L975 429L958 433Z',
        ramp(c,965,418,966,433,[[0,'#b9ad86'],[.23,'#5e6260'],[.47,'#202834'],[1,'#12192300']]))
      shape(c,'M954 422L957 419L962 422L974 416',null,'#f5df9cc2',.87)
    }

    const pearl=plate(-12,-26,24,38,3,c=>{
      oval(c,0,0,9.6,9.8,ramp(c,0,-10,1,10,[
        [0,'#f5ffd2'],[.22,'#709494'],[.49,'#172d35'],[.62,'#061a28'],[.77,'#8db6bc'],[1,'#fff2b0']]))
      shape(c,'M-9 -1C-9 10 7 13 9 1Q3 9 -9 -1Z','#fff8cd')
      shape(c,'M-8 1Q-5 -9 3 -8Q-7 -10 -8 1','#ebffff')
      oval(c,4,-5,2.1,2.9,'#ffffe8',-.6)
      oval(c,6,-1,.95,.86,'#ffffff')
      oval(c,-4,5,1.18,1.67,'#ffeb97',-.43)
    })
    const launch=twig(release)
    const hitX=launch.tipX+2
    function dew(c,t) {
      const {tipX,tipY}=twig(t)
      const fall=ease(t,release,release+.07)
      const pull=ease(t,3.03,release)
      const growth=ease(t,1.48,3.12)
      const r=3.15+3.68*growth
      if (t<impact) {
        const f=Math.max(0,(t-release)/(impact-release))
        const start=launch.tipY+18
        const x=t<release?tipX:launch.tipX+2*f
        const y=t<release?tipY+r+pull*(18-r):mix(start,waterY-3,f*f)
        if(t<release) {
          c.beginPath()
          c.moveTo(x-1.8,tipY-1)
          c.quadraticCurveTo(x-.6,y-r*.74,x-3.2,y-r*.64)
          c.lineTo(x+3.2,y-r*.64)
          c.quadraticCurveTo(x+.6,y-r*.74,x+1.4,tipY)
          c.fillStyle='#d4e7bb'
          c.fill()
        }
        c.save()
        c.translate(x,y)
        c.scale(r*.1,r*.1*(1+.32*pull*(1-fall)+.17*f*f))
        pearl(c)
        c.restore()
        const glint=bell((t-3.05)/.17)
        aura(c,x+r*.43,y-r*.53,16,16,'#fff4ba',.33+.51*glint)
        aura(c,x+r*.43,y-r*.53,25,1.3,'#fff8d9',glint,-.15)
        if(f>.42) {
          c.save()
          c.globalAlpha*=.62*ease(f,.42,.94)
          c.translate(x,2*waterY-y)
          c.scale(.74,-.65)
          pearl(c)
          c.restore()
          aura(c,x,2*waterY-y,9,17,'#f5e7b8',.51*f)
        }
      }
      if(t>=release) {
        c.save()
        c.translate(tipX,tipY+1.6)
        c.scale(.2,.22)
        pearl(c)
        c.restore()
      }
    }

    // 接水轮廓的前缘低、两端高。倒影分别按岩面、锻坯和幼苗的纵深投影。
    // 水中只能看见锻坯立面，朝上的一面被前棱遮住。
    const reflection=sheet(568,324,c=>{
      c.translate(-570,-478)
      c.save()
      c.translate(0,996)
      c.scale(1,-1)
      c.clip(new Path2D(ridge+'L960 420H651Z'))
      metal(c)
      c.restore()
      for(let x=592;x<1072;x+=4) {
        const level=518-(x-846)**2*.00036
        c.save()
        c.beginPath()
        c.rect(x,level-1,4,100)
        c.clip()
        c.translate(0,2*level)
        c.scale(1,-1)
        rock(c)
        c.restore()
      }
      c.globalCompositeOperation='destination-in'
      c.fillStyle=ramp(c,0,494,0,793,[
        [0,'#ffffffed'],[.34,'#ffffffaa'],[.69,'#ffffff60'],[1,'#ffffff1c']])
      c.fillRect(570,478,568,324)
    })
    const reflectedLeaves=sheet(300,204,()=>{})
    const contact=plate(560,474,552,72,1,c=>{
      aura(c,847,517,332,26,'#020b14',.89)
      const r=seedRandom(608)
      for(let i=0;i<113;i++) {
        const x=600+r()*458, y=518-(x-846)**2*.00036+(r()-.21)*6
        oval(c,x,y,.68+r()**3*16,.14+r()*.69,i%5?'#071625c6':'#b1c8c68c')
      }
    })
    function mirrored(c,t) {
      const b=reflectedLeaves.getContext('2d')
      b.clearRect(0,0,300,204)
      b.save()
      b.translate(-840,396)
      b.scale(1,-1)
      sprout(b,t)
      b.restore()
      c.save()
      for(let y=0;y<308;y+=2) {
        const depth=y/308
        const wave=Math.sin(y*.41+t*1.8)+Math.cos(y*1.17+t*2.5)*.52+Math.cos(y*.14-t*1.4)
        const dx=wave*(.44+depth*6)
        const dy=Math.sin(y*.58+t*2.1)*depth*5
        c.globalAlpha=.77+.14*Math.sin(y*2.67+t)
        c.drawImage(reflection,0,y+dy,568,2.4,570+dx,478+y,568,2.42)
        if(y>=132) {
          c.globalAlpha*=.22*(1-ease(y,142,316))
          c.drawImage(reflectedLeaves,0,y-126+dy,300,2.4,840+dx,478+y,300,2.42)
        }
      }
      c.restore()
      contact(c)
      c.save()
      for(let i=0;i<123;i++) {
        const y=448+(i*167)%309
        const x=1086+Math.sin(i*7.1+t*.62)*(19+(y-448)*.17)
        c.globalAlpha=(.42+.36*Math.sin(i*2.59+t*2.52))*(1-.6*ease(y,461,697))
        oval(c,x,y,1+12*bell(Math.sin(i)*1.9),.24+.41*Math.cos(i)**2,'#ffeac0')
      }
      c.restore()
    }
    // 小尺寸离焦层随镜头过渡，焦点从钢坯棱角落到叶脉。
    const softMetal=plate(648,256,310,168,.5,metal)
    const softTree=sheet(144,148,()=>{})
    function rings(c,age) {
      if(age<0) return
      const r=seedRandom(74)
      c.save()
      c.translate(hitX,waterY)
      aura(c,0,0,58,10,'#fff3bb',.67*Math.exp(-age*4))
      // 入水点处的水面向远处压缩，波峰越向前景展开，椭圆的中心越低。
      for(let j=0;j<4;j++) {
        const s=age-.125*j
        if(s<0) continue
        const radius=3+157*s**.76
        const h=radius*.186
        const cy=h*radius/1620
        c.save()
        c.globalAlpha*=Math.exp(-s*.72-j*.47)
        const color=ramp(c,-radius,0,radius,0,[
          [0,'#7cb5cd3b'],[.24,'#add5ddc9'],[.43,'#ffe6a7'],[.55,'#fff9d2'],[.85,'#b3d5d7b3'],[1,'#89b7d959']])
        c.beginPath()
        c.ellipse(0,cy,radius,h,0,0,tau)
        c.strokeStyle='#041c2cb8'
        c.lineWidth=3.3
        c.stroke()
        c.beginPath()
        c.ellipse(0,cy-1.21,radius,h,0,0,tau)
        c.strokeStyle=color
        c.lineWidth=1.44
        c.stroke()
        for(let i=0;i<30;i++) {
          const a=r()*tau
          c.beginPath()
          c.ellipse(0,cy-1.54+r(),radius,h,0,a,a+.018+r()*.17)
          c.strokeStyle=i%3?'#ffeeb7d6':'#d7f6ff'
          c.lineWidth=.4+r()*1.41
          c.stroke()
        }
        c.restore()
      }
      if(age<.47) {
        const height=20*bell((age-.14)/.068)
        const crown=10*bell((age-.057)/.043)
        c.beginPath()
        c.moveTo(-23,0)
        c.quadraticCurveTo(-13,0,-11,-crown)
        c.bezierCurveTo(-4,5,-3,-height,-1,-height)
        c.bezierCurveTo(3,-height,5,5,12,-crown)
        c.quadraticCurveTo(15,0,23,0)
        c.fillStyle=ramp(c,-13,0,14,0,[
          [0,'#6995a9'],[.36,'#102a3a'],[.55,'#ffe4a6'],[.67,'#416271'],[1,'#effffe']])
        c.fill()
        c.strokeStyle='#ffefbf'
        c.lineWidth=.92
        c.stroke()
        for(let i=0;i<10;i++) {
          const f=age/(.23+r()*.22)
          const x=(r()-.5)*74*f
          const y=-(8+r()*15)*4*f*(1-f)
          if(f<1) oval(c,x,y,.88,1.3,'#fff1c5')
        }
        if(age>.13 && age<.43) {
          const f=(age-.13)/.3
          c.translate(-1,-18*(1-f)-22*Math.sin(f*Math.PI))
          c.scale(.29,.33)
          pearl(c)
        }
      }
      c.restore()
    }
    const mist=plate(553,246,640,230,1,c=>{
      const r=seedRandom(593)
      for(let i=0;i<185;i++) {
        const x=628+r()*476
        const y=379+Math.sin(x*.032)*19+(r()+r()-1)*75
        aura(c,x,y,9+r()*77,3+r()*15,'#cce7ed',.14*r(),Math.cos(x*.04)*.37-.18)
      }
    })
    function inscription(c,t,footX,footY) {
      const stone=shotLines[0], spring=shotLines[1]
      const stoneBreak=stone.indexOf('，')+1
      const springBreak=spring.indexOf('，')+1
      const split=ease(t,.54,.83)
      const reach=ease(t,.63,1.34)
      const {wind}=twig(t)

      // 裂纹沿首行下缘展开，绕过题字，接到随镜头移动的岩缝。
      c.save()
      c.beginPath()
      c.rect(278-212*split,120,212*split+(footX-278+6)*reach,448)
      c.clip()
      c.lineCap='round'
      const ice=ramp(c,90,190,footX,footY,[
        [0,'#80accc00'],[.31,'#abd6efcf'],[.66,'#6798ae99'],[1,'#9abcd46b']])
      fissure(c,[[278,181],[254,190],[238,184],[216,188],[200,181],[168,185],[146,176],[81,171]],3.6,ice,232)
      fissure(c,[[278,181],[293,190],[329,182],[343,188],[396,177],[421,190],[462,186],
        [494,217],[487,252],[507,289],[503,319],[548,366],[539,397],[563,411],
        [556,428],[footX-26,footY-9],[footX,footY]],4.6,ice,233)
      fissure(c,[[396,177],[413,158],[410,148],[435,132]],1.9,ice,234)
      fissure(c,[[539,397],[529,435],[497,437],[463,466],[406,477]],1.8,ice,235)
      c.restore()

      function growLeaves(x,y,start) {
        const bud=ease(t,start,start+.29)
        if(bud<=0) return
        const open=ease(t,start+.09,start+.49)
        c.save()
        c.translate(x,y)
        c.rotate(.035*wind)
        c.scale(bud,bud)
        shape(c,'M0 0Q1 -12 14 -20M5 -12Q3 -18 -4 -20',null,'#bfd67ab5',1.35)
        for(const [u,v,angle,width] of [[-4,-20,.64,-.32],[14,-20,-.44,.46]]) {
          c.save()
          c.globalAlpha*=.64*bud
          c.translate(u,v)
          c.rotate(angle+width*(open-1))
          c.scale(width,.09+.22*open)
          young(c)
          c.restore()
        }
        c.restore()
      }

      function writeRow(text,left,y,size,start,interval,accent='',color='#e1e3da',slope=0) {
        let x=left
        for(const [i,glyph] of Array.from(text).entries()) {
          const at=start+i*interval
          const show=ease(t,at,at+.24)
          if(show<=0) break
          const strong=accent.includes(glyph)
          const width=strong?72:size
          const cx=x+width/2
          const cy=y+i*slope+(start<1?-6:14)*(1-show)
          if(glyph==='活') growLeaves(cx+4,cy-14,at+.04)
          letter(c,glyph,cx,cy,width,strong?color:'#e8e3d6',slope*.01,show)
          x+=width
        }
      }

      writeRow(stone.slice(0,stoneBreak),104,152,50,.07,.10,'坚硬','#b4d9ea')
      writeRow(stone.slice(stoneBreak),104,232,42,.68,.09)
      writeRow(spring.slice(0,springBreak),146,325,42,1.68,.11)
      writeRow(spring.slice(springBreak),146,421,50,2.60,.11,'清醒','#f4c17b',-2)
    }
    return function paint(c,time) {
      const push=ease(time,-.62,1.68)
      const focus=ease(time,1.23,2.84)
      const follow=ease(time,3.1,3.93)
      const pull=ease(time,2.84,5.42)
      const nearFocus=ease(time,1.48,2.38)
      const zoom=1+(.22+.18*push-.16*focus)*(1-pull)
      const dx=(53*push-68*focus)*(1-pull)
      const dy=(33+25*push-62*focus-68*follow)*(1-pull)
      c.save()
      c.translate(860+dx*.41,317+dy*.42)
      c.scale(1+(zoom-1)*.41,1+(zoom-1)*.41)
      c.translate(-860,-317)
      chamber(c)
      const wall=c.getTransform()
      c.restore()
      c.save()
      c.translate(860+dx,317+dy)
      c.scale(zoom,zoom)
      c.translate(-860,-317)
      const foot=c.getTransform().transformPoint({x:619,y:480})
      mirrored(c,time)
      rings(c,time-impact)
      aura(c,989,255,201,229,'#ffe19d',.09+.29*focus)
      rock(c)
      metal(c)
      c.save()
      c.globalAlpha*=.74*nearFocus*(1-pull)
      if(c.globalAlpha>0) softMetal(c)
      c.restore()
      gleam(c,time)
      c.save()
      c.translate(time*8-40,-time*7)
      c.globalAlpha*=.33-.21*focus
      mist(c)
      c.restore()
      if(nearFocus<1) {
        const b=softTree.getContext('2d')
        b.clearRect(0,0,144,148)
        b.save()
        b.scale(.5,.5)
        b.translate(-836,-144)
        sprout(b,time)
        b.restore()
        c.save()
        c.globalAlpha*=1-nearFocus
        c.drawImage(softTree,836,144,288,296)
        c.restore()
      }
      if(nearFocus>0) {
        c.save()
        c.globalAlpha*=nearFocus
        sprout(c,time)
        c.restore()
      }
      dew(c,time)
      c.restore()
      c.save()
      c.fillStyle=ramp(c,0,0,728,0,[
        [0,'#02091775'],[.6,'#0412207a'],[.8,'#06102150'],[1,'#03132200']])
      c.fillRect(0,0,728,720)
      c.setTransform(wall)
      const anchor=wall.inverse().transformPoint(foot)
      inscription(c,time,anchor.x,anchor.y)
      c.restore()
    }
  }
}

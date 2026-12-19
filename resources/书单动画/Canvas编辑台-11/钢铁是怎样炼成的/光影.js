// 两镜的天空、斜光与胶片质感。所有画笔在 1280 × 720 的画幅内工作。
function seedRandom(seed) {
  return () => {
    seed = (Math.imul(seed,1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}
function smooth01(value) {
  const f = Math.min(1, Math.max(0, value))
  return f*f*(3-2*f)
}
function sheet(w,h,paint) {
  const canvas=document.createElement('canvas')
  canvas.width=w
  canvas.height=h
  paint(canvas.getContext('2d'))
  return canvas
}
function aura(ctx,x,y,w,h,color,alpha=1,angle=0) {
  ctx.save()
  ctx.translate(x,y)
  ctx.rotate(angle)
  ctx.scale(w,h)
  ctx.globalAlpha*=alpha
  const g=ctx.createRadialGradient(0,0,0,0,0,1)
  g.addColorStop(0,color)
  g.addColorStop(1,color.slice(0,7)+'00')
  ctx.fillStyle=g
  ctx.fillRect(-1,-1,2,2)
  ctx.restore()
}
function backdrop(forge) {
  return sheet(1280,720,ctx=>{
    const random=seedRandom(76)
    ctx.fillStyle=forge?'#080d16':'#051120'
    ctx.fillRect(0,0,1280,720)
    aura(ctx,910,361,766,665,forge?'#5e271d':'#436479',.8)
    aura(ctx,1120,172,456,633,'#477ea0',forge?.38:.48)
    for(let i=0;i<165;i++) {
      const x=510+random()*930
      const y=180+random()*365
      aura(ctx,x,y,60+random()*290,8+random()*72,
        i%4?'#87b3c6':'#091124',random()*.083,random()*.45-.28)
    }
    // 一束透过雾的晨光，分层留出明暗之间的细丝。
    ctx.save()
    ctx.translate(1090,-90)
    ctx.rotate(.51)
    for(let i=0;i<125;i++) {
      const x=(random()+random()-1)*163
      const width=3+random()*49
      const g=ctx.createLinearGradient(0,0,0,830)
      g.addColorStop(0,'#fff5cd')
      g.addColorStop(1,'#efbb7600')
      ctx.fillStyle=g
      ctx.globalAlpha=random()*(forge?.016:.047)
      ctx.beginPath()
      ctx.moveTo(x,0)
      ctx.lineTo(x+width,0)
      ctx.lineTo((x+width)*2,830)
      ctx.lineTo(x*2,830)
      ctx.fill()
    }
    ctx.restore()
    aura(ctx,903,242,176,575,forge?'#ec662d':'#ffe0a4',forge?.08:.18,.54)
    aura(ctx,498,703,857,381,'#010815',.94)
  })
}
const film = sheet(1280,720,ctx=>{
  const random=seedRandom(387)
  const grain=ctx.createImageData(1280,720)
  for(let p=0;p<grain.data.length;p+=4){
    const light=random()>.54
    grain.data[p]=light?249:4
    grain.data[p+1]=light?234:11
    grain.data[p+2]=light?217:26
    grain.data[p+3]=random()*(light?15:42)
  }
  ctx.putImageData(grain,0,0)
  const edge=ctx.createRadialGradient(675,325,290,640,327,765)
  edge.addColorStop(0,'#01061200')
  edge.addColorStop(1,'#00030cb3')
  ctx.fillStyle=edge
  ctx.fillRect(0,0,1280,720)
})
function motes(ctx,t,forge){
  const rand=seedRandom(48)
  ctx.save()
  for(let i=0;i<235;i++){
    const x=rand()*1310+Math.cos(t+i)*9-t*4
    const y=(rand()*775+800-t*(5+rand()*9))%775-12
    const lit=Math.exp(-Math.pow((x+.52*y-1030)/249,2))
    ctx.globalAlpha=(.24+lit*.68)*(.54+.43*Math.cos(t*1.6+i))
    ctx.fillStyle=i%4?'#ffdfa0':'#cddfec'
    ctx.beginPath()
    ctx.arc(x,y,rand()**4*1.65+.39,0,Math.PI*2)
    ctx.fill()
    if(i%31===0) aura(ctx,x,y,9,9,forge?'#ff782b':'#ffe6b2',.7)
  }
  ctx.restore()
}

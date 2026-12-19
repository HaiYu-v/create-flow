// 同一句中的关键词用金箔墨色放大，字随光线浮现。
const stamps=new Map()
function inkStamp(glyph,size,strong,cold) {
  const key=[glyph,size,strong,cold].join(':')
  if(!stamps.has(key)) {
    const image=sheet(124,124,ctx=>{
      ctx.translate(20,88)
      ctx.font=(strong?'bold ':'')+size+'px KaiTi,STKaiti,serif'
      const foil=ctx.createLinearGradient(0,-size,0,6)
      foil.addColorStop(0,cold?'#e1f4ff':'#fff3d8')
      foil.addColorStop(.51,cold?'#a7d9f8':'#fac77c')
      foil.addColorStop(1,cold?'#77a5c1':'#d7823e')
      ctx.fillStyle=strong?foil:'#f3e7d1'
      ctx.shadowColor=strong?(cold?'#8bcaff45':'#ffb7474d'):'#041222'
      ctx.shadowBlur=strong?16:6
      ctx.fillText(glyph,0,0)
    })
    stamps.set(key,image)
  }
  return stamps.get(key)
}
function writeLine(ctx,words,accent,x,y,point,progress,cold=0) {
  const glyphs=Array.from(words)
  let cursor=x
  ctx.save()
  for(const [i,glyph] of glyphs.entries()) {
    const strong=accent.includes(glyph) && !'，。'.includes(glyph)
    const size=strong?point*1.48:point
    const appear=smooth01(progress*(glyphs.length+3)-i)
    if(appear>0) {
      ctx.save()
      ctx.translate(cursor,y+11*(1-appear))
      ctx.globalAlpha*=appear
      if(strong) {
        const burst=4*appear*(1-appear)
        aura(ctx,size*.49,-size*.38,95,82,cold?'#a0dcff':'#f5a03a',.24*burst)
      }
      ctx.drawImage(inkStamp(glyph,size,strong,cold),-20,-88)
      ctx.restore()
    }
    cursor+=size*1.08
  }
  ctx.restore()
}
function wordsOnAir(ctx,t,lines) {
  ctx.save()
  const veil=ctx.createLinearGradient(0,0,679,0)
  veil.addColorStop(0,'#030a14a1')
  veil.addColorStop(.55,'#030a1470')
  veil.addColorStop(1,'#030a1400')
  ctx.fillStyle=veil
  ctx.fillRect(0,0,679,720)
  const drift=6*Math.sin(t*.36)
  // 题字排版依次为正文、着重字、落笔坐标、字号、起笔秒数、显字时长和冷色墨。
  for(const [words,accent,x,y,point,start,duration,cold] of lines) {
    writeLine(ctx,words,accent,x+drift,y,point,(t-start)/duration,cold)
  }
  ctx.restore()
}

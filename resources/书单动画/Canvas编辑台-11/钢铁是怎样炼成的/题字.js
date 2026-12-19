// 同一句中的关键词用金箔墨色放大，字随光线浮现。
const stamps=new Map()
function inkStamp(glyph,size,strong,cold) {
  const key=glyph+size+":"+cold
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
function wordsOnAir(ctx,t,forge) {
  ctx.save()
  const veil=ctx.createLinearGradient(0,0,679,0)
  veil.addColorStop(0,'#030a14a1')
  veil.addColorStop(.55,'#030a1470')
  veil.addColorStop(1,'#030a1400')
  ctx.fillStyle=veil
  ctx.fillRect(0,0,679,720)
  const drift=6*Math.sin(t*.36)
  if(!forge) {
    writeLine(ctx,'人最宝贵的是生命，','生命',90+drift,236,46,(t-.05)/1.29)
    writeLine(ctx,'它只有一次。','一次',154+drift,330,47,(t-.87)/1.22)
    writeLine(ctx,'这句话，陪伴了几代人的青春。','青春',85+drift,427,31,(t-2.14)/1.41)
  } else {
    writeLine(ctx,'钢在烈火中烧透，','烈火',88+drift,222,46,(t-.06)/1.43)
    writeLine(ctx,'再于极冷里定型。','极冷',128+drift,320,46,(t-2.01)/1.46,1)
  }
  ctx.restore()
}

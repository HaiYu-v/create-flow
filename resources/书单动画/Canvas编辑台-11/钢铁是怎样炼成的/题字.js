// 每个镜头自己决定题字的位置、材质与入画时机。只共用单字墨迹。
const impressions = new Map()
function letter(c, glyph, centerX, centerY, size, color, angle=0, opacity=1) {
  if (opacity<=0 || size<=0) return
  const key=glyph+color
  if (!impressions.has(key)) {
    const ink=sheet(156,156,pen=>{
      pen.font='118px KaiTi, STKaiti, serif'
      pen.textBaseline='middle'
      pen.textAlign='center'
      pen.fillStyle=color
      pen.fillText(glyph,78,79)
      const random=seedRandom(glyph.codePointAt(0))
      pen.globalCompositeOperation='destination-out'
      for (let i=0;i<620;i++) {
        pen.globalAlpha=.04+random()*.27
        pen.fillRect(17+random()*120,17+random()*120,.5+random()*3,.4+random())
      }
    })
    impressions.set(key,ink)
  }
  const half=size*78/118
  c.save()
  c.translate(centerX,centerY)
  c.rotate(angle)
  c.globalAlpha*=Math.min(1,opacity)
  c.drawImage(impressions.get(key),-half,-half,2*half,2*half)
  c.restore()
}

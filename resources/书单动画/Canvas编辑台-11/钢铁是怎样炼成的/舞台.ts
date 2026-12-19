import {makeScene2D, Node} from '@motion-canvas/2d'
import {createSignal, tween} from '@motion-canvas/core'

const sky = backdrop(isForge)
export default makeScene2D(function* (view) {
  const clock = createSignal(0)

  class Illustration extends Node {
    protected draw(ctx: CanvasRenderingContext2D) {
      const t = clock()
      ctx.save()
      ctx.translate(-640, -360)
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.drawImage(sky, 0, 0)
      ctx.save()
      drawShot(ctx, t)
      ctx.restore()

      motes(ctx, t, isForge)
      ctx.save()
      // 题字先退入雾中，再从烛光切向火光。
      if (!isForge) ctx.globalAlpha = 1 - smooth01((t - 5.01) / .31)
      wordsOnAir(ctx, t, isForge)
      ctx.restore()
      ctx.drawImage(film, 0, 0)
      ctx.restore()
    }
  }
  view.add(new Illustration({}))
  yield* tween(seconds, fraction => clock(seconds * fraction))
})

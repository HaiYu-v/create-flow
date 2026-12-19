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
      if (shotNumber === 1) ctx.globalAlpha = 1 - smooth01((t - 5.01) / .31)
      if (shotNumber === 3 || shotNumber === 4) {
        ctx.globalAlpha = smooth01((seconds - t) / .28)
      }
      wordsOnAir(ctx, t, shotLines)
      ctx.restore()
      ctx.drawImage(film, 0, 0)
      ctx.restore()
    }
  }
  view.add(new Illustration({}))
  yield* tween(seconds, fraction => clock(seconds * fraction))
})

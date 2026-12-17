import type {Clip} from './canvasTimeline'

// Each URL is decoded once. All clips share the same audio clock, including overlapping tails.
export class PreviewMixer {
  private ctx?: AudioContext
  private buffers = new Map<string, Promise<AudioBuffer>>()
  private sources = new Set<AudioBufferSourceNode>()
  private generation=0
  private zero=0
  private origin=0
  private speed=1

  stop(){
    this.generation++
    for(const node of this.sources) {node.onended=null;node.stop();node.disconnect()}
    this.sources.clear()
  }
  dispose(){
    this.stop()
    this.buffers.clear()
    void this.ctx?.close()
  }
  now(){
    return this.origin+Math.max(0,(this.ctx?.currentTime??0)-this.zero)*this.speed
  }
  async start(clips:Clip[],from:number,to:number,rate:number,url:(src:string)=>string){
    this.stop()
    const token=this.generation
    const ctx=this.ctx??=new AudioContext({sampleRate:24000})
    await ctx.resume()
    if(token!==this.generation)return false
    const plan=clips.filter(c=>c.src && url(c.src) && c.start<to && c.start+c.duration>from)
    const decoded=await Promise.all(plan.map(c=>{
      const key=url(c.src)
      if(!this.buffers.has(key)){
        this.buffers.set(key,fetch(key).then(async response=>{
          if(!response.ok)throw new Error(c.text)
          return ctx.decodeAudioData(await response.arrayBuffer())
        }).catch(()=>{this.buffers.delete(key);throw new Error(c.text||c.type)}))
      }
      return this.buffers.get(key)!
    }))
    if(token!==this.generation)return false
    this.origin=from
    this.speed=rate
    this.zero=ctx.currentTime+.065
    plan.forEach((c,i)=>{
      const begin=Math.max(from,c.start)
      const offset=(c.offset??0)+begin-c.start
      const len=Math.min(to-begin,c.start+c.duration-begin,decoded[i].duration-offset)
      if(len<=0)return
      const node=ctx.createBufferSource()
      node.buffer=decoded[i]
      node.playbackRate.value=rate
      const gain=ctx.createGain()
      gain.gain.value=c.volume/100
      node.connect(gain).connect(ctx.destination)
      this.sources.add(node)
      node.onended=()=>{this.sources.delete(node);node.disconnect();gain.disconnect()}
      const when=this.zero+(begin-from)/rate
      node.start(when,offset)
      node.stop(when+len/rate)
    })
    return true
  }
}

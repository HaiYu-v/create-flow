import {globSync} from 'node:fs'
import {execFileSync} from 'node:child_process'

process.chdir(import.meta.dirname)
const [music] = globSync('../../BGM下载-19/**/Hero*.mp3')
const encode = (...args) => execFileSync('ffmpeg',['-y','-loglevel','error',...args])
encode('-i',music,'-vn','-af','atrim=end=10,afade=t=in:d=0.075,afade=t=out:st=9.42:d=0.58','-ar','48000','-b:a','224k','Hero.m4a')
const notes = [[1.99,.055],[3.51,.03],[5.05,.13],[5.81,.048],[6.57,.069],[8.08,.107],[8.84,.04]]
const ring = notes.map(([onset,level],index)=>{
  const time = '(t-'+onset+')'
  const pitch = index%2 ? 517 : 523
  const partials = [1,1.51,2.38,3.12,4.63,6.35].map((ratio,order)=>
    'sin(2*PI*'+pitch*ratio+'*'+time+')*exp(-'+(3+order*2.1)+'*'+time+')/'+(order+1))
  return 'if(gt(t,'+onset+'),'+level+'*(1-exp(-850*'+time+'))*('+partials.join('+')+'),0)'
})
encode('-f','lavfi','-i',"aevalsrc='"+ring.join('+')+"':s=48000:d=10",'-ac','2','牛铃.wav')

import {readFileSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const read=f=>readFileSync(f,'utf8')
const source=read("活着.ts")
const shot=(i,frame,count,text)=>{
 const start=frame/30,duration=count/30
 const code=source.replace('const startFrame=0, frameCount=300','const startFrame='+frame+', frameCount='+count)
 return {...base,id:'sunset-'+i,type:'MotionCanvas',start,duration,text,shotType:'canvas',animated:true,code}
}
const base={start:0,duration:10,src:'',color:'#f7c475',action:'静止',volume:100,x:0,y:0,scale:100,endX:0,endY:0,endScale:100}
const board=JSON.parse(read('../timeline.json'))
const lane=(kind,name,clips,id=kind)=>({id:board.tracks.find(t=>t.kind===kind&&id===kind)?.id??id,kind,name,locked:false,muted:false,clips})
const audio=(id,type,text,file)=>({...base,id,type,text,src:'活着/'+file})
const result={title:'活着 · 一人一牛',aspect:'16:9',background:'#ffc06c',fps:30,tracks:[
 lane('camera','视角',[]),
 lane('animation','暮色与故人',[shot(1,0,160,'田埂 · 六个名字'),shot(2,160,140,'相依 · 两个福贵')]),
 lane('text','文字旁白（随分镜绘制）',[]),
 lane('audio','田间 · 立体声',[audio('field-stereo','音效','晚风、鸟鸣、蹄声和牛铃','晚风.wav')]),
 lane('audio','配乐',[audio('hero','BGM','Hero · Primary','Hero.wav')],'music')
]}
writeFileSync('../timeline.json',JSON.stringify(result,null,2)+'\n')

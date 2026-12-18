import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const read=f=>readFileSync(f,'utf8')
const board=JSON.parse(read('../timeline.json'))
const scenes=read('分镜.txt').trim().split(/\r?\n/).map(s=>s.split('|'))
const opening=[0,160,300,479,616,753]
const end=6975
// 原曲每分钟 79 拍。结尾给题句和留白各留足时间。
const frames=[...opening,...scenes.map((_,i)=>{
 if(!i)return 900
 const n=i+7
 const beat=39+6*i-(n>=40?1:0)-(n>=45?1:0)-(n>=48?1:0)-(n>=49?1:0)-(n>=50?1:0)+(n>=51?1:0)
 return Math.round((beat*60/79+.016)*30)
}),end]
const spec=[...['田埂 · 六个名字','相依 · 两个福贵','呼唤 · 五位亲人','无人应声 · 田野','入土 · 五座坟','从前 · 徐家少爷'].map(s=>[s]),...scenes]
// 同步单文件场景的节拍和旁白，既支持整片播放，也支持编辑台单独跳转每一镜。
const original=read('活着.ts')
const source=original.replace(/^const sequence:number\[\]=.*$/m,'const sequence:number[]='+JSON.stringify(frames.slice(6)))
  .replace(/^const captions:string\[\]=.*$/m,'const captions:string[]='+JSON.stringify(scenes.map(s=>s.slice(1).join('|'))))
if(source!==original)writeFileSync('活着.ts',source)
const tree=ts.createSourceFile('活着.ts',source,ts.ScriptTarget.Latest,true)
const body=tree.statements.find(st=>ts.isFunctionDeclaration(st)&&st.name.text==='paint').body
const funcs=new Map(body.statements.filter(ts.isFunctionDeclaration).map(st=>[st.name.text,st]))
const draw=['field();legend()','portrait()','memories()','emptyFields()','burial()','heir()']
// 保留每个镜头实际用到的绘图函数，避免编辑台为每段反复载入整部作品。
function build(i,frame,count){
 const call=draw[i]??('s'+String(i+1).padStart(2,'0')+'()')
 const active=new Set()
 function scan(str){
  for(const token of str.match(/[a-zA-Z_]\w*/g)??[]){
   if(!funcs.has(token)||active.has(token))continue
   active.add(token);scan(funcs.get(token).getText(tree))
  }
 }
 const start=source.indexOf(' const scenes=['),stop=source.indexOf(' // 飘动的草屑')
 const head=source.slice(0,start)
 scan(call+ ';'+source.slice(stop)+';p();grad();oval();scope();line();stroke();rect();halo()')
 let code=head
 for(const [name,fn] of [...funcs].reverse())if(!active.has(name))code=code.slice(0,fn.pos)+code.slice(fn.end)
 code+= '\n '+call+'\n'+source.slice(stop)
 return code.replace('const startFrame=0, frameCount=6975','const startFrame='+frame+', frameCount='+count)
   .replace(/^const sequence:number\[\]=.*$/m,'const sequence:number[]='+JSON.stringify([frame,frame+count]))
   .replace(/^const captions:string\[\]=.*$/m,'const captions:string[]='+JSON.stringify([spec[i].slice(1).join('|')]))
}
const base={start:0,duration:end/30,src:'',color:'#f7c475',action:'静止',volume:100,x:0,y:0,scale:100,endX:0,endY:0,endScale:100}
const clips=spec.map(([text],i)=>{
 const frame=frames[i],count=frames[i+1]-frame
 if(count<90||count>180)throw Error('镜头长度异常 '+text+' '+count)
 const code=build(i,frame,count)
 return {...base,id:'sunset-'+(i+1),type:'MotionCanvas',start:frame/30,duration:count/30,text,shotType:'canvas',animated:true,code}
})
const tracks=board.tracks.map(lane=>{
 if(lane.kind==='animation')return {...lane,name:'活着 · 分镜',clips}
 if(lane.kind==='audio'){
  const music=lane.id==='music'
  return {...lane,name:music?'配乐':'场景拟音 · 立体声',clips:[{...base,id:music?'hero':'field-stereo',type:music?'BGM':'音效',text:music?'Hero · Primary':'田野、家宅、战场、医院与归途',src:music?'活着/Hero全曲.wav':'活着/人间声场.wav'}]}
 }
 return lane
})
const result={...board,title:'活着 · 余华',tracks}
const draft=process.argv.includes('--draft')
if(!draft)for(const track of tracks.filter(l=>l.kind==='audio'))for(const clip of track.clips)if(!existsSync('../'+clip.src))throw Error('缺少音轨 '+clip.src)
writeFileSync(draft?'校对.json':'../timeline.json',JSON.stringify(result,null,2)+'\n')
console.log(clips.length,frames.at(-1)/30,JSON.stringify(result).length)
console.log(clips.map((c,i)=>(i+1)+' '+c.text+' '+c.start.toFixed(2)+' '+c.duration.toFixed(2)).join('\n'))

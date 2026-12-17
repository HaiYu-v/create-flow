import ts from 'typescript'
import { foleyPresets, presetNames, type Cue, type Preset } from '../../src/utils/foleySynth'
import { BGM_STYLES, SFX_PRESETS } from './audioSynthRunner'

export interface Extra {
  kind: string
  start: number
  duration: number
  volume: number
  pan: number
  frequency: number
  decay: number
  style: string
  bpm?: number
  fadeInSec?: number
  fadeOutSec?: number
  sample?: (time: number) => number
}

const waves = ['sine','triangle','square','noise','sample','note']
const math = new Map<string,(...args:number[])=>number>([
  ['sin', Math.sin], ['cos', Math.cos], ['exp', Math.exp], ['abs', Math.abs],
  ['sqrt', Math.sqrt], ['floor', Math.floor], ['round',Math.round], ['pow',Math.pow],
  ['max', Math.max], ['min', Math.min],
])
const S=ts.SyntaxKind

// Read syntax only. No transpiled user code, globals or host objects are executed.
export function parseAudio(code:string, fps:number, seed:number, bgmDuration:number) {
  if(!code.trim() || code.length>16000) throw Error('请提供 1～16000 字符的音效代码')
  const file=ts.createSourceFile('audio.ts',code,ts.ScriptTarget.ES2022,true,ts.ScriptKind.TS)
  const errors=(file as ts.SourceFile & {parseDiagnostics:ts.Diagnostic[]}).parseDiagnostics
  if(errors.length) throw Error(ts.flattenDiagnosticMessageText(errors[0].messageText,' '))
  const events:Cue[]=[]
  const extras:Extra[]=[]
  const vars=new Map<string,number>()
  let steps=0, work=0, sampleBudget=0, exprSize=0
  function fail(n:ts.Node, message:string):never {
    throw Error('第 '+(file.getLineAndCharacterOfPosition(n.getStart(file)).line+1)+' 行：'+message)
  }
  function spend(n:ts.Node) {
    if(++steps>50000)fail(n,'代码计算量过大')
  }
  function expr(n:ts.Expression,param='',depth=0):(t:number)=>number {
    spend(n)
    exprSize++
    if(depth>32) fail(n,'表达式嵌套过深')
    const sub=(x:ts.Expression)=>expr(x,param,depth+1)
    if(ts.isNumericLiteral(n)){const value=Number(n.text);return ()=>value}
    if(ts.isParenthesizedExpression(n))return sub(n.expression)
    if(ts.isIdentifier(n)){
      if(n.text===param)return t=>t
      const v=vars.get(n.text)
      if(v!==undefined)return ()=>v
      if(n.text==='PI')return ()=>Math.PI
    }
    if(ts.isPropertyAccessExpression(n)&&n.getText(file)==='Math.PI')return ()=>Math.PI
    if(ts.isPrefixUnaryExpression(n)&&[S.MinusToken,S.PlusToken].includes(n.operator)){
      const fn=sub(n.operand)
      return n.operator===S.MinusToken?t=>-fn(t):fn
    }
    if(ts.isBinaryExpression(n)){
      const a=sub(n.left),b=sub(n.right)
      switch(n.operatorToken.kind){
        case S.PlusToken:return t=>a(t)+b(t)
        case S.MinusToken:return t=>a(t)-b(t)
        case S.AsteriskToken:return t=>a(t)*b(t)
        case S.SlashToken:return t=>a(t)/b(t)
        case S.PercentToken:return t=>a(t)%b(t)
        case S.AsteriskAsteriskToken:return t=>a(t)**b(t)
        case S.LessThanToken:return t=>Number(a(t)<b(t))
        case S.LessThanEqualsToken:return t=>Number(a(t)<=b(t))
      }
    }
    if(ts.isCallExpression(n)&&n.arguments.length<=4){
      const name=n.expression.getText(file).replace(/^Math\./,'')
      const args=n.arguments.map(sub)
      if(name==='random'&&(args.length===0||args.length===2))return t=>{
        seed=(Math.imul(seed,1664525)+1013904223)>>>0
        const a=args[0]?.(t)??0,b=args[1]?.(t)??1
        return a+(b-a)*seed/4294967296
      }
      const fn=math.get(name)
      if(fn)return t=>fn(...args.map(f=>f(t)))
    }
    return fail(n,'不支持的数值表达式 '+n.getText(file).slice(0,50))
  }
  function number(n:ts.Expression){
    const value=expr(n)(0)
    if(!Number.isFinite(value))fail(n,'参数必须是有限数字')
    return value
  }
  function sound(n:ts.CallExpression){
    if(!ts.isIdentifier(n.expression))fail(n,'请直接调用音效函数')
    const kind=n.expression.text
    const preset=presetNames.includes(kind as Preset)
    const sfx=SFX_PRESETS.some(v=>v===kind)
    const bgm=kind==='bgm'
    if(!preset&&!sfx&&!bgm&&!waves.includes(kind))fail(n,'未知音效 '+kind)
    const obj=n.arguments[0]
    if(!obj||!ts.isObjectLiteralExpression(obj)||n.arguments.length!==(kind==='sample'?2:1))fail(n,'请传入音效参数对象')
    const opts=new Map<string,number>()
    const allowed=['start','frame','volume','pan','duration']
    if(kind==='bell'||['sine','triangle','square','note'].includes(kind))allowed.push('frequency')
    if(kind==='bell'||waves.includes(kind))allowed.push('decay')
    if(bgm)allowed.push('bpm','fadeInSec','fadeOutSec')
    let style='ambient'
    for(const p of obj.properties){
      if(!ts.isPropertyAssignment(p)&&!ts.isShorthandPropertyAssignment(p))fail(p,'仅支持普通属性')
      if(!ts.isIdentifier(p.name)&&!ts.isStringLiteral(p.name))fail(p,'请使用固定属性名')
      const key=p.name.text
      const val=ts.isPropertyAssignment(p)?p.initializer:p.name
      if(key==='style'&&bgm&&ts.isStringLiteral(val)&&BGM_STYLES.some(v=>v===val.text)){style=val.text;continue}
      if(!allowed.includes(key))fail(p,'不支持的参数 '+key)
      opts.set(key,number(val))
    }
    const frame=opts.get('frame')
    if(frame!==undefined&&(!Number.isInteger(frame)||opts.has('start')))fail(n,'frame 应为整数且不能和 start 同时使用')
    const start=frame===undefined?opts.get('start')??0:frame/fps
    const duration=opts.get('duration')??(preset?foleyPresets[kind as Preset][1]:bgm?bgmDuration:sfx ? .65 : 1)
    const volume=opts.get('volume')??1, pan=opts.get('pan')??0
    const frequency=opts.get('frequency')??(kind==='bell'?534:440),decay=opts.get('decay')??(kind==='bell' ? .44 : 0)
    if(kind==='bell'&&(decay>1||decay<=0))fail(n,'牛铃衰减时间需大于 0 且不超过 1 秒')
    if(start<0||start>=120||duration<(bgm ? 5 : sfx ? .1 : .05)||duration>(sfx?4:120))fail(n,'起点或时长超限，转场 0.1～4 秒，配乐 5～120 秒，其他 0.05～120 秒')
    if(volume<0||volume>1||Math.abs(pan)>1||frequency<10||frequency>11000||decay<0||decay>120)fail(n,'音量、声像、频率或衰减值超限')
    work+=duration
    if(work>480||events.length+extras.length>=512)fail(n,'最多 512 个声音，累计时长不超过 480 秒')
    if(preset){
      events.push({preset:kind as Preset,time:start,durationSec:duration,volume,pan,frequency,decay})
      return
    }
    const extra:Extra={kind,start,duration,volume,pan,frequency,decay,style,bpm:opts.get('bpm'),fadeInSec:opts.get('fadeInSec'),fadeOutSec:opts.get('fadeOutSec')}
    if(kind==='sample'){
      const fn=n.arguments[1]
      if(!ts.isArrowFunction(fn)||fn.parameters.length!==1||!ts.isIdentifier(fn.parameters[0].name)||ts.isBlock(fn.body))fail(fn,'请使用 t => 数值表达式')
      exprSize=0
      extra.sample=expr(fn.body,fn.parameters[0].name.text)
      sampleBudget+=exprSize*duration*24000
      if(sampleBudget>32000000)fail(n,'自定义波形计算量过大')
    }
    extras.push(extra)
  }
  function declare(list:ts.VariableDeclarationList){
    if(list.declarations.length!==1)fail(list,'每条语句只声明一个数值')
    const d=list.declarations[0]
    if(!ts.isIdentifier(d.name)||!d.initializer)fail(d,'需要有初值的数值变量')
    vars.set(d.name.text,number(d.initializer))
    return d.name.text
  }
  function run(n:ts.Statement,depth=0):void{
    spend(n)
    if(depth>10)fail(n,'嵌套过深')
    if(ts.isEmptyStatement(n))return
    if(ts.isVariableStatement(n)){declare(n.declarationList);return}
    if(ts.isExpressionStatement(n)&&ts.isCallExpression(n.expression))return sound(n.expression)
    if(vars.size>128)fail(n,'数值变量过多')
    const saved=new Map(vars)
    if(ts.isBlock(n))n.statements.forEach(s=>run(s,depth+1))
    else if(ts.isForStatement(n)&&n.initializer&&ts.isVariableDeclarationList(n.initializer)&&n.condition&&n.incrementor){
      const name=declare(n.initializer)
      const inc=n.incrementor
      if(!(ts.isPostfixUnaryExpression(inc)||ts.isPrefixUnaryExpression(inc))||inc.operator!==S.PlusPlusToken||inc.operand.getText(file)!==name)fail(n,'循环请使用 i++')
      for(let i=0;number(n.condition);i++){
        if(i>=512)fail(n,'循环超过 512 次')
        run(n.statement,depth+1)
        vars.set(name,vars.get(name)!+1)
      }
    }else fail(n,'仅支持变量、for 循环与音效函数调用')
    vars.clear()
    saved.forEach((v,k)=>vars.set(k,v))
  }
  file.statements.forEach(n=>run(n))
  if(!events.length&&!extras.length)throw Error('代码没有生成声音')
  return {events,extras}
}

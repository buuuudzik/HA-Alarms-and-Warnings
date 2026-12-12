import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {validateConfig} from '../config.mjs'
import {createRuntime} from '../runtime.mjs'

const config = validateConfig({
  interval:5,exitDelay:10,
  zones:[
    {id:'entry',name:'Entry',detectors:[{entity:'binary_sensor.door',kind:'contact'}]},
    {id:'cellar',name:'Cellar',detectors:[{entity:'binary_sensor.leak',kind:'water'},
      {entity:'binary_sensor.motion',kind:'motion'},{entity:'binary_sensor.fire',kind:'fire'}]},
  ],
  profiles:[{id:'home',name:'Home',zones:['entry'],exitDelay:0}],
  people:[
    {id:'a',name:'A',push:{service:'notify.mobile_app_phone'},email:{service:'notify.smtp',address:'home@example.test'}},
    {id:'b',name:'B',push:{service:'notify.mobile_app_phone'}},
  ],
  groups:[{id:'family',name:'Family',people:['a','b']}],alarmGroups:['family'],
  outputs:[
    {id:'relay',name:'Relay',kind:'siren',targets:['switch.siren'],seconds:2,mode:'once'},
    {id:'audio',name:'Sound',kind:'speaker',targets:['media_player.hall','media_player.kitchen'],
      seconds:5,mode:'until',media:'/local/alarm.mp3'},
  ],
  warnings:[{id:'boiler',name:'Boiler',entity:'sensor.boiler',operator:'gt',value:80,duration:20,message:'Boiler above 80 °C',
    actions:[{kind:'push',groups:['family']},{kind:'email',groups:['family']},{kind:'water',targets:['valve.main']},
      {kind:'speech',provider:'tts.voice',targets:['media_player.kitchen']}]}],
})

function fixture(t) {
  const temp=mkdtempSync(join(tmpdir(),'aw-'))
  let time=1_000_000,listeners
  const calls=[]
  let reject
  const ha={
    connect(events) {listeners=events;return ()=>{}},
    async call(type,action) {
      if (type !== 'call_service') return {notify:{smtp:{}}}
      calls.push(action)
      if (reject?.(action)) throw new Error('test failure')
    },
  }
  const build=()=>createRuntime({ha,file:join(temp,'app.json'),now:()=>time,autoTick:false})
  let runtime=build()
  t.after(async ()=>{await runtime.stop();rmSync(temp,{recursive:true,force:true})})
  const state=(entity_id,value)=>({entity_id,state:value,attributes:{}})
  const snapshot=(overrides={})=>listeners.snapshot(Object.entries({
    'binary_sensor.door':'off','binary_sensor.leak':'off','binary_sensor.motion':'off','binary_sensor.fire':'off','sensor.boiler':'60',...overrides,
  }).map(([entity,value])=>state(entity,value)),'UTC')
  const event=(entity,value)=>listeners.event({data:{entity_id:entity,new_state:state(entity,value)}})
  return {get runtime(){return runtime},calls,snapshot,event,advance:seconds=>{time+=seconds*1000},
    reject:value=>{reject=value},disconnect:()=>listeners.connection(false,'test'),
    restart:async()=>{await runtime.stop();runtime=build()} }
}

test('zones and exit delay gate intrusion, while safety detectors remain active',async t=>{
  const f=fixture(t)
  const {runtime}=f
  await runtime.configure(config)
  f.snapshot()
  await runtime.tick()
  await runtime.arm('partial',['entry'])
  f.event('binary_sensor.motion','on')
  f.event('binary_sensor.door','on')
  await runtime.tick()
  assert.equal(runtime.panel().incidents.length,0)
  f.advance(10)
  await runtime.tick()
  assert.deepEqual(runtime.panel().incidents.map(item=>item.kind),['contact'])
  assert.equal(f.calls.filter(call=>call.service==='mobile_app_phone').length,1)
  assert.equal(f.calls.filter(call=>call.service==='play_media').length,2)
  f.advance(2)
  await runtime.tick()
  assert.ok(f.calls.some(call=>call.service==='turn_off' && call.target.entity_id==='switch.siren'))
  f.advance(3)
  await runtime.tick()
  assert.equal(f.calls.filter(call=>call.service==='play_media').length,4)
  f.event('binary_sensor.leak','on')
  await runtime.tick()
  await runtime.arm('off')
  assert.deepEqual(runtime.panel().incidents.map(item=>item.kind),['water'])
  await runtime.acknowledge()
  assert.ok(f.calls.some(call=>call.service==='media_stop'))
  await runtime.tick()
  assert.equal(runtime.panel().incidents.length,0)
  f.event('binary_sensor.leak','off')
  await runtime.tick()
  f.event('binary_sensor.leak','on')
  await runtime.tick()
  assert.equal(runtime.panel().incidents.length,1)
})

test('warnings require continuous readings, dispatch actions once and reset after clearing',async t=>{
  const f=fixture(t)
  const {runtime}=f
  await runtime.configure(config)
  f.snapshot()
  await runtime.tick()
  f.event('sensor.boiler','81')
  await runtime.tick()
  f.advance(15)
  f.event('sensor.boiler','unavailable')
  await runtime.tick()
  f.event('sensor.boiler','82')
  await runtime.tick()
  f.advance(15)
  await runtime.tick()
  assert.equal(f.calls.length,0)
  f.advance(5)
  await runtime.tick()
  assert.deepEqual(f.calls.map(call=>call.service).sort(),['close_valve','mobile_app_phone','smtp','speak'])
  assert.deepEqual(f.calls.find(call=>call.service==='smtp').service_data.target,['home@example.test'])
  assert.equal(f.calls.find(call=>call.service==='speak').service_data.media_player_entity_id,'media_player.kitchen')
  f.advance(100)
  await runtime.tick()
  assert.equal(f.calls.length,4)
  f.event('sensor.boiler','70')
  await runtime.tick()
  f.event('sensor.boiler','85')
  await runtime.tick()
  f.advance(20)
  await runtime.tick()
  assert.equal(f.calls.length,8)
})

test('a failed stop is retried after reconnect and the persisted alarm mode survives restart',async t=>{
  const f=fixture(t)
  await f.runtime.configure(config)
  f.snapshot()
  await f.runtime.tick()
  await f.runtime.arm('home')
  f.event('binary_sensor.door','on')
  await f.runtime.tick()
  f.reject(action=>['media_stop','turn_off'].includes(action.service))
  await f.runtime.acknowledge()
  assert.ok(f.runtime.panel().logs.some(item=>item.kind==='actionError'))
  await f.restart()
  f.reject()
  f.advance(16)
  f.snapshot({'binary_sensor.door':'on'})
  await f.runtime.tick()
  assert.equal(f.runtime.status().mode,'home')
  assert.equal(f.runtime.panel().incidents.length,0)
  assert.equal(f.calls.filter(call=>call.service==='media_stop').length,4)
})

test('rejects unknown groups, duplicate outputs and unsupported water targets',()=>{
  assert.throws(()=>validateConfig({...config,alarmGroups:['missing']}))
  assert.throws(()=>validateConfig({...config,outputs:[...config.outputs,{...config.outputs[0],id:'duplicate'}]}))
  assert.throws(()=>validateConfig({...config,warnings:[{...config.warnings[0],actions:[{kind:'water',targets:['lock.front']}]}]}))
})

test('tests each saved output type and stops it without reporting an alarm',async t=>{
  const f=fixture(t)
  const {runtime}=f
  await runtime.configure(config)
  await assert.rejects(runtime.testOutput('siren'),/Connect/)
  f.snapshot()
  await runtime.tick()

  assert.deepEqual(await runtime.testOutput('siren'),[])
  assert.deepEqual(f.calls.map(call=>call.service),['turn_on'])
  await assert.rejects(runtime.testOutput('speaker'),/already in progress/)
  f.advance(5)
  await runtime.tick()
  assert.deepEqual(f.calls.map(call=>call.service),['turn_on','turn_off'])

  f.calls.length=0
  assert.deepEqual(await runtime.testOutput('speaker'),[])
  assert.deepEqual(f.calls.map(call=>call.service),['play_media','play_media'])
  assert.equal(f.calls[0].service_data.media_content_id,'/local/alarm.mp3')
  f.advance(5)
  await runtime.tick()
  assert.deepEqual(f.calls.map(call=>call.service),['play_media','play_media','media_stop','media_stop'])
  assert.equal(runtime.panel().active,false)
  assert.equal(runtime.panel().mode,'off')
})

test('a real alarm takes over an output already running a test',async t=>{
  const f=fixture(t)
  const {runtime}=f
  await runtime.configure(config)
  f.snapshot()
  await runtime.tick()
  await runtime.testOutput('siren')
  f.advance(4)
  f.event('binary_sensor.leak','on')
  await runtime.tick()
  await assert.rejects(runtime.testOutput('speaker'),/already in progress/)
  f.advance(1)
  await runtime.tick()
  assert.equal(f.calls.filter(call=>call.service==='turn_off').length,0)
  assert.equal(runtime.panel().active,true)
  f.advance(1)
  await runtime.tick()
  assert.equal(f.calls.filter(call=>call.service==='turn_off').length,1)
})

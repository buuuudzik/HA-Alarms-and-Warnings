import {mkdirSync,readFileSync,writeFileSync,renameSync} from 'node:fs'
import {dirname} from 'node:path'
import {defaultConfig,validateConfig,matches,requestFor} from './config.mjs'

const intrusion = new Set(['motion','contact'])
const detectorKey = (zone,detector) => zone.id + '/' + detector.entity
const unavailable = value => typeof value !== 'string' || !value.trim() || ['unknown','unavailable'].includes(value)

export function createRuntime({ha,file,now=Date.now,onError=console.error,autoTick=true}) {
  mkdirSync(dirname(file),{recursive:true})
  const data = {config:defaultConfig,mode:'off',selected:[],readyAt:0,incidents:[],triggered:[],latched:[],outputs:[],logs:[]}
  try {
    Object.assign(data,JSON.parse(readFileSync(file,'utf8')))
    data.config = validateConfig(data.config)
    for (const entry of data.outputs) if (entry.test) entry.next = now()
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  let connected = false, timezone = 'UTC', queue = Promise.resolve(), nextCheck = 0
  let states = new Map(), services = {}
  const pending = new Map()

  function save() {
    writeFileSync(file+'.tmp',JSON.stringify(data),{mode:0o600})
    renameSync(file+'.tmp',file)
  }
  function log(kind,details={}) {
    data.logs.unshift({at:new Date(now()).toISOString(),kind,...details})
    data.logs.length = Math.min(data.logs.length,1000)
  }
  function enqueue(task) {
    const next = queue.then(task)
    queue = next.catch(error=>onError(error.message))
    return next
  }

  const call = request => ha.call('call_service',request)

  async function attempt(request) {
    try {
      await call(request)
      log('action',{target:request.target?.entity_id ?? request.domain+'.'+request.service,detail:request.service})
      return true
    } catch (error) {
      log('actionError',{target:request.target?.entity_id ?? request.domain+'.'+request.service,detail:error.message})
      return false
    }
  }

  function notifications(groupIds,channels,message,title) {
    const recipients = new Set(data.config.groups.filter(group=>groupIds.includes(group.id)).flatMap(group=>group.people))
    const result = []
    const used = new Set()
    for (const person of data.config.people.filter(person=>recipients.has(person.id))) {
      for (const channel of channels) {
        const address = person[channel]
        if (!address) continue
        const signature = JSON.stringify([address.service,address.entity,address.address])
        if (used.has(signature)) continue
        used.add(signature)
        const [,service] = address.service.split('.')
        const service_data = {message,title,...(address.address ? {target:[address.address]} : {})}
        result.push({domain:'notify',service,service_data,...(address.entity ? {target:{entity_id:address.entity}} : {})})
      }
    }
    return result
  }

  async function perform(requests) {
    await Promise.all(requests.map(attempt))
  }

  const sound = (entry,on) => entry.kind === 'speaker' ? {
    domain:'media_player',service:on?'play_media':'media_stop',target:{entity_id:entry.target},
    ...(on ? {service_data:{media_content_id:entry.media,media_content_type:'music'}} : {}),
  } : requestFor(entry.target,on)

  async function refreshOutputs() {
    if (!connected) return
    const timestamp = now()
    const due = data.outputs.filter(entry=>entry.next <= timestamp)
    if (!due.length) return
    const completed = await Promise.all(due.map(async entry=>{
      const stop = entry.stop || !data.incidents.length || (entry.kind === 'siren' && entry.mode === 'once' && entry.started)
      if (!stop && entry.kind === 'speaker' && entry.mode === 'once' && entry.started) return entry
      const ok = await attempt(sound(entry,!stop))
      entry.next = timestamp + (ok ? entry.seconds : 15)*1000
      if (stop) {
        entry.stop = true
        return ok ? entry : null
      }
      entry.started = ok
      return null
    }))
    data.outputs = data.outputs.filter(entry=>!completed.includes(entry))
    save()
  }

  async function stopOutputs() {
    for (const entry of data.outputs) Object.assign(entry,{stop:true,next:now()})
    save()
    await refreshOutputs()
  }

  const targetsInMode = (mode=data.mode,selected=data.selected) => mode === 'full' ? data.config.zones.map(zone=>zone.id) :
    mode === 'partial' ? selected : data.config.profiles.find(profile=>profile.id === mode)?.zones ?? []

  function detectorState(zone,detector) {
    const state = connected ? states.get(detector.entity)?.state : undefined
    return {entity:detector.entity,kind:detector.kind,available:!unavailable(state),
      active:!unavailable(state) && state === (detector.active ?? 'on'),
      triggered:data.incidents.some(incident=>incident.key === detectorKey(zone,detector))}
  }

  async function evaluateAlarms() {
    if (!connected) return
    const armed = new Set(targetsInMode())
    const seen = new Set()
    const latched = new Set(data.latched)
    const incidents = []
    for (const zone of data.config.zones) {
      for (const detector of zone.detectors) {
        const key = detectorKey(zone,detector)
        if (intrusion.has(detector.kind) && (!armed.has(zone.id) || now() < data.readyAt)) continue
        const state = detectorState(zone,detector)
        if (!state.available && latched.has(key)) seen.add(key)
        if (!state.active) continue
        seen.add(key)
        if (latched.has(key)) continue
        incidents.push({key,zoneId:zone.id,zone:zone.name,entity:detector.entity,kind:detector.kind,at:new Date(now()).toISOString()})
      }
    }
    const next = [...seen]
    if (!incidents.length && next.length === latched.size && next.every(key=>latched.has(key))) return
    data.latched = next
    if (!incidents.length) {save();return}
    const wasQuiet = !data.incidents.length
    for (const incident of incidents) {
      if (!data.incidents.some(item=>item.key === incident.key)) data.incidents.push(incident)
      log('alarm',incident)
    }
    if (wasQuiet) {
      const byTarget = new Map(data.outputs.map(entry=>[entry.target,entry]))
      for (const output of data.config.outputs) for (const target of output.targets) {
        byTarget.set(target,{kind:output.kind,mode:output.mode,seconds:output.seconds,media:output.media,target,next:now()})
      }
      data.outputs = [...byTarget.values()]
    }
    save()
    const message = incidents.map(incident=>incident.zone+' · '+(states.get(incident.entity)?.attributes?.friendly_name ?? incident.entity)).join('\n')
    await Promise.all([perform(notifications(data.config.alarmGroups,['push','email'],message,'Alarms & Warnings')),refreshOutputs()])
    save()
  }

  function warningRequests(rule) {
    return rule.actions.flatMap(action=>{
      if (action.kind === 'speech') return action.targets.map(entityId=>({
        domain:'tts',service:'speak',target:{entity_id:action.provider},
        service_data:{media_player_entity_id:entityId,message:rule.message},
      }))
      if (action.kind === 'water') return action.targets.map(entityId=>entityId.startsWith('valve.') ? {
        domain:'valve',service:'close_valve',target:{entity_id:entityId},
      } : requestFor(entityId,false))
      return notifications(action.groups,[action.kind],rule.message,rule.name)
    })
  }

  async function evaluateWarnings(check) {
    if (!connected) return
    const triggered = new Set(data.triggered)
    const actions = []
    let changed = false
    for (const rule of data.config.warnings) {
      const state = states.get(rule.entity)?.state
      if (rule.enabled === false || !matches(state,rule.operator,rule.value)) {
        pending.delete(rule.id)
        if (rule.enabled === false || !unavailable(state)) {
          if (triggered.delete(rule.id)) {
            changed = true
            log('warningCleared',{target:rule.name})
          }
        }
        continue
      }
      if (!pending.has(rule.id)) pending.set(rule.id,now())
      if (!check || triggered.has(rule.id) || now()-pending.get(rule.id) < (rule.duration ?? 0)*1000) continue
      triggered.add(rule.id)
      changed = true
      log('warning',{target:rule.name,detail:rule.message})
      actions.push(...warningRequests(rule))
    }
    data.triggered = [...triggered]
    if (changed) save()
    if (actions.length) {
      await perform(actions)
      save()
    }
  }

  async function tick() {
    if (!connected) return
    await evaluateAlarms()
    if (now() >= nextCheck) {
      nextCheck = now() + data.config.interval*1000
      await evaluateWarnings(true)
    }
    await refreshOutputs()
  }

  const disconnect = ha.connect({
    snapshot(values,zone) {
      void enqueue(async ()=>{
        states = new Map(values.map(state=>[state.entity_id,state]))
        timezone = zone || 'UTC'
        connected = true
        pending.clear()
        nextCheck = 0
        log('connected')
        save()
        await tick()
      })
      Promise.resolve().then(()=>ha.call('get_services',{})).then(result=>{services = result}).catch(()=>{})
    },
    connection(active,reason) {
      void enqueue(()=>{
        connected = active
        pending.clear()
        log('disconnected',{detail:reason})
        save()
      })
    },
    event(event) {
      const {entity_id,new_state} = event.data ?? {}
      if (!entity_id) return
      const warning = data.config.warnings.some(rule=>rule.entity === entity_id)
      const detector = data.config.zones.some(zone=>zone.detectors.some(item=>item.entity === entity_id))
      const update = ()=>{
        const previous = states.get(entity_id)
        if (new_state) states.set(entity_id,new_state)
        else states.delete(entity_id)
        return previous?.state !== new_state?.state
      }
      if (!warning && !detector) {update();return}
      void enqueue(async ()=>{
        if (!update()) return
        if (warning) await evaluateWarnings(false)
        if (detector) await evaluateAlarms()
      })
    },
  })
  let timer
  function schedule() {
    if (stopped) return
    timer = setTimeout(()=>{void enqueue(tick).finally(schedule).catch(()=>{})},1000)
    timer.unref()
  }
  let stopped = false
  if (autoTick) schedule()
  function status() {
    const armed = targetsInMode()
    return {connected,timezone,mode:data.mode,selected:data.selected,readyAt:data.readyAt,active:data.incidents.length>0,
      zones:data.config.zones.map(zone=>({id:zone.id,name:zone.name,armed:armed.includes(zone.id),
        detectors:zone.detectors.map(detector=>detectorState(zone,detector))}))}
  }

  return {
    status,
    widgetView:()=>({...status(),widgetsAdminOnly:data.config.widgetsAdminOnly}),
    panel:()=>({...status(),outputBusy:data.outputs.length>0,config:data.config,logs:data.logs,incidents:data.incidents,warningStates:data.config.warnings.map(rule=>({
      id:rule.id,state:connected ? states.get(rule.entity)?.state : undefined,since:pending.get(rule.id),triggered:data.triggered.includes(rule.id),
    }))}),
    catalog:()=>({entities:[...states.values()].map(item=>({id:item.entity_id,name:item.attributes?.friendly_name ?? item.entity_id})),
      notify:Object.keys(services?.notify ?? {}).map(service=>'notify.'+service)}),
    configure(value) {
      const next = validateConfig(value)
      return enqueue(async ()=>{
        const previous = data.config
        const oldRules = new Map(previous.warnings.map(rule=>[rule.id,JSON.stringify(rule)]))
        const unchanged = new Set(next.warnings.filter(rule=>oldRules.get(rule.id)===JSON.stringify(rule)).map(rule=>rule.id))
        data.triggered = data.triggered.filter(id=>unchanged.has(id))
        for (const id of pending.keys()) if (!unchanged.has(id)) pending.delete(id)
        data.config = next
        const zoneIds = new Set(next.zones.map(zone=>zone.id))
        data.selected = data.selected.filter(id=>zoneIds.has(id))
        if (data.mode !== 'off' && !targetsInMode().length) data.mode = 'off'
        log('saved')
        save()
        nextCheck = 0
        await tick()
      })
    },
    arm(mode,selected=[]) {
      return enqueue(async ()=>{
        if (!['off','full','partial'].includes(mode) && !data.config.profiles.some(profile=>profile.id===mode)) throw new Error('Unknown arming mode.')
        if (!Array.isArray(selected) || selected.some(id=>!data.config.zones.some(zone=>zone.id===id))) throw new Error('Unknown zone.')
        const next = targetsInMode(mode,selected)
        if (mode !== 'off' && (!connected || !next.length)) throw new Error('Arming requires a connection and at least one zone.')
        if (mode === data.mode && JSON.stringify(next) === JSON.stringify(targetsInMode())) return
        data.mode = mode
        data.selected = mode === 'partial' ? [...new Set(selected)] : []
        const delay = data.config.profiles.find(profile=>profile.id===mode)?.exitDelay ?? data.config.exitDelay ?? 0
        data.readyAt = mode === 'off' ? 0 : now()+delay*1000
        data.incidents = data.incidents.filter(incident=>!intrusion.has(incident.kind) || next.includes(incident.zoneId))
        log('mode',{detail:mode})
        save()
        if (!data.incidents.length) await stopOutputs()
        await evaluateAlarms()
      })
    },
    testOutput(kind) {
      return enqueue(async ()=>{
        if (kind !== 'siren' && kind !== 'speaker') throw new Error('Unknown alarm output type.')
        if (!connected) throw new Error('Connect to Home Assistant before testing.')
        if (data.incidents.length || data.outputs.length) throw new Error('An alarm or an output test is already in progress.')
        const entries = data.config.outputs.filter(output=>output.kind===kind).flatMap(output=>
          output.targets.map(target=>({kind,target,media:output.media,seconds:5,stop:true,test:true,next:now()})))
        if (!entries.length) throw new Error('Save at least one output of this type before testing.')
        // Keep cleanup pending even if a service call fails or the app restarts.
        data.outputs.push(...entries)
        save()
        const failed = await Promise.all(entries.map(async entry=>{
          const started = await attempt(sound(entry,true))
          entry.next = started ? now()+5000 : now()
          return started ? null : entry.target
        }))
        await refreshOutputs()
        save()
        return failed.filter(Boolean)
      })
    },
    acknowledge() {
      return enqueue(async ()=>{
        data.incidents = []
        log('acknowledged')
        await stopOutputs()
      })
    },
    tick:()=>enqueue(tick),
    async stop() {
      stopped = true
      clearTimeout(timer)
      try {
        await enqueue(async ()=>{
          if (!data.outputs.some(entry=>entry.test)) return
          for (const entry of data.outputs) if (entry.test) entry.next = now()
          await refreshOutputs()
        })
      } finally {
        disconnect()
      }
    },
  }
}

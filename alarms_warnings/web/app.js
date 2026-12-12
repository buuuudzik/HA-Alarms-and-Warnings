import {languages,resolveLanguage,t} from './locale.js'
import {readCardStatus} from './widget.js'

const $ = selector=>document.querySelector(selector)
const escape = value=>String(value ?? '').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char])
const homeAssistant = ()=>{try {return window.parent.document.querySelector('home-assistant')?.hass} catch {}}
let preference = 'auto'
try {preference=localStorage.getItem('alarms-warnings-language') ?? 'auto'} catch {}
const language = ()=>resolveLanguage(preference === 'auto' ? homeAssistant()?.locale?.language ?? homeAssistant()?.language : preference)
const label = key=>escape(t(language(),key))
const tabs = ['overview','zones','notifications','warnings','activity','settings']
const tabIcons = ['◈','⌂','◉','!','≡','⚙']
let tab='overview',data,draft,catalog,widgetSetup,busy=false,dirty=false,widgetResult='',widgetZone
const view=$('#view')

const button = (action,key,extra='')=>`<button type="button" data-action="${action}" ${extra}>${label(key)}</button>`
const panel = (key,contents)=>`<section class="panel"><h2>${label(key)}</h2>${contents}</section>`
const field = (path,key,value,attributes='')=>`<label class="field">${label(key)}<input data-path="${path}" value="${escape(value)}" ${attributes}></label>`
const number = (path,key,value,min,max)=>field(path,key,value,`type="number" step="1" min="${min}" max="${max}"`)
const check = (path,key,value)=>`<label class="check"><input type="checkbox" data-path="${path}" ${value?'checked':''}>${label(key)}</label>`
const select = (path,key,value,options,multiple=false)=>`<label class="field">${label(key)}<select data-path="${path}" ${multiple?'multiple':''}>
  ${options.map(([id,text])=>`<option value="${escape(id)}" ${(multiple?value?.includes(id):value===id)?'selected':''}>${escape(text)}</option>`).join('')}</select></label>`
const optionLabels = keys=>keys.map(key=>[key,t(language(),key)])
const records = key=>draft[key].map(item=>[item.id,item.name || item.id])
const id = ()=>Array.from(crypto.getRandomValues(new Uint8Array(8)),byte=>byte.toString(16).padStart(2,'0')).join('')
const entityField = (path,value)=>field(path,'entity',value,'list="entities" placeholder="binary_sensor.…"')
const targets = (path,value)=>field(path,'targets',value?.join(', '),'data-list placeholder="switch.relay, siren.house"')
const date = value=>value ? new Intl.DateTimeFormat(language(),{timeZone:data.timezone,dateStyle:'short',timeStyle:'medium'}).format(new Date(value)) : '—'

async function api(path,method='GET',payload) {
  const response=await fetch('./api/'+path,{method,cache:'no-store',...(payload!==undefined ?
    {headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)} : {})})
  const result=await response.json()
  if (!response.ok) throw new Error(result.error ?? 'HTTP '+response.status)
  return result
}
function note(message,error=false) {
  const notice=$('#notice')
  notice.textContent=message
  notice.hidden=!message
  notice.classList.toggle('error',error)
}
function updateToolbar() {
  const save=$('[data-action="save"]')
  if (save) save.disabled=busy||!dirty
  for (const test of view.querySelectorAll('[data-output-test]')) {
    test.disabled=busy || !data.connected || data.active || data.outputBusy ||
      !data.config.outputs.some(output=>output.kind===test.dataset.outputTest)
  }
}

function overview() {
  const current=data.mode==='off'?'off':data.readyAt>Date.now()?'arming':'armed'
  const active=data.incidents.length
  return panel('system',`<div class="toolbar"><div class="row"><span class="pill">${label(current)}</span>
    <strong>${label(active?'alarm':'systemNormal')}</strong>
    ${current==='arming'?`<span>${escape(date(data.readyAt))}</span>`:''}</div>
    ${active?button('acknowledge','acknowledge','class="danger"'):''}</div>
    <p class="muted spaced">${label('safety')}</p>
    <form id="arm-form" class="spaced"><div class="fields">
    <label class="field">${label('arm')}<select id="mode">
      ${[['off',t(language(),'off')],['full',t(language(),'full')],['partial',t(language(),'partial')],...data.config.profiles.map(item=>[item.id,item.name])]
        .map(([value,name])=>`<option value="${escape(value)}" ${value===data.mode?'selected':''}>${escape(name)}</option>`).join('')}
    </select></label>
    <label class="field">${label('zones')}<select id="armed-zones" multiple>
    ${data.zones.map(zone=>`<option value="${escape(zone.id)}" ${data.selected.includes(zone.id)?'selected':''}>${escape(zone.name)}</option>`).join('')}
    </select></label></div>
    <div class="actionbar"><button class="primary" type="submit">${label('arm')}</button>${data.mode!=='off'?button('disarm','disarm'):''}</div></form>`) +
    (active ? `<section class="panel alert"><h2>${label('alarm')}</h2><ul class="clean">${data.incidents.map(item=>
      `<li>${escape(item.zone)} · ${label(item.kind==='water'?'leak':item.kind)} · <code>${escape(item.entity)}</code> · ${escape(date(item.at))}</li>`).join('')}</ul></section>` : '') +
    panel('zones',`<div class="grid">${data.zones.map(zone=>`<article class="item"><div class="toolbar"><h3>${escape(zone.name)}</h3>
      <span class="pill">${label(zone.armed?'armed':'off')}</span></div><ul class="clean">${zone.detectors.map(detector=>
        `<li><strong>${label(detector.kind==='water'?'leak':detector.kind)}</strong> · <code>${escape(detector.entity)}</code>
          · ${label(detector.triggered?'alarm':!detector.available?'unavailable':detector.active?'active':'ready')}</li>`).join('')}</ul></article>`).join('') || label('empty')}</div>`) +
    panel('warnings',`<ul class="clean">${data.warningStates.map(state=>{
      const rule=data.config.warnings.find(item=>item.id===state.id)
      return `<li><strong>${escape(rule.name)}</strong> · ${escape(state.state ?? t(language(),'unavailable'))} · ${label(rule.enabled===false?'off':state.triggered?'warning':state.since?'conditional':'ready')}</li>`
    }).join('') || `<li>${label('empty')}</li>`}</ul>`)
}

function addition(path,key) {return button('add','add',`data-list-path="${path}" data-kind="${key}" aria-label="${label('add')} · ${label(key)}"`)}
function removal(path) {return button('remove','remove',`data-remove-path="${path}"`)}
function editable(key,items,render) {
  return `<div class="stack">${items.map((item,index)=>`<details class="item editor" data-editor="${key}.${index}" open>
    <summary>${escape(item.name || t(language(),key))}</summary>
    ${render(item,key+'.'+index)}<div class="actionbar">${removal(key+'.'+index)}</div></details>`).join('')}</div>
    <div class="actionbar">${addition(key,key)}</div>`
}
function zones() {
  return panel('zones',editable('zones',draft.zones,(zone,path)=>field(path+'.name','name',zone.name)+
    `<div class="stack spaced">${zone.detectors.map((detector,index)=>{
      const key=path+'.detectors.'+index
      return `<div class="item fields">${select(key+'.kind','kind',detector.kind,
        ['motion','contact','water','fire','gas'].map(kind=>[kind,t(language(),kind==='water'?'leak':kind)]))}
        ${entityField(key+'.entity',detector.entity)}${field(key+'.active','activeState',detector.active,'placeholder="on"')}
        <div>${removal(key)}</div></div>`
    }).join('')}</div><div class="actionbar">${addition(path+'.detectors','detectors')}</div>`))+
    panel('profiles',editable('profiles',draft.profiles,(profile,path)=>`<div class="fields">${field(path+'.name','name',profile.name)}
      ${select(path+'.zones','zones',profile.zones,records('zones'),true)}
      ${number(path+'.exitDelay','exitDelay',profile.exitDelay ?? 0,0,600)}</div>`))
}

function notifications() {
  const channelFields = (person,path,channel)=>{
    const address=person[channel] ?? {}
    const base=path+'.'+channel
    return `<fieldset class="item"><legend>${label(channel)}</legend><div class="fields">
      ${field(base+'.service','notifyService',address.service,'list="notify" placeholder="notify.…"')}
      ${address.service==='notify.send_message' ? entityField(base+'.entity',address.entity) :
        channel==='email'?field(base+'.address','address',address.address,'type="email"'):''}</div></fieldset>`
  }
  return panel('people',editable('people',draft.people,(person,path)=>field(path+'.name','name',person.name)+
    `<div class="grid spaced">${channelFields(person,path,'push')}${channelFields(person,path,'email')}</div>`))+
    panel('groups',editable('groups',draft.groups,(group,path)=>`<div class="fields">${field(path+'.name','name',group.name)}
      ${select(path+'.people','people',group.people,records('people'),true)}</div>`) +
      `<div class="spaced">${select('alarmGroups','alarmGroups',draft.alarmGroups,records('groups'),true)}</div>`) +
    panel('outputs',editable('outputs',draft.outputs,(output,path)=>`<div class="fields">${field(path+'.name','name',output.name)}
      ${select(path+'.kind','kind',output.kind,optionLabels(['siren','speaker']))}${targets(path+'.targets',output.targets)}
      ${select(path+'.mode','operator',output.mode,optionLabels(['once','until']))}
      ${number(path+'.seconds','outputSeconds',output.seconds,1,3600)}
      ${output.kind==='speaker'?field(path+'.media','media',output.media,'placeholder="media-source://media_source/local/alarm.mp3"'):''}</div>`))
}
function warnings() {
  return panel('warnings',editable('warnings',draft.warnings,(rule,path)=>`<div class="fields">
    ${field(path+'.name','name',rule.name)}${entityField(path+'.entity',rule.entity)}
    ${select(path+'.operator','operator',rule.operator,[['gt','>'],['gte','≥'],['lt','<'],['lte','≤'],['eq','='],['neq','≠']])}
    ${field(path+'.value','value',rule.value,'data-threshold')}
    ${check(path+'.textValue','textValue',typeof rule.value==='string')}
    ${number(path+'.duration','duration',rule.duration ?? 0,0,604800)}
    ${field(path+'.message','message',rule.message)}${check(path+'.enabled','enabled',rule.enabled!==false)}</div>
    <div class="stack spaced">${rule.actions.map((action,index)=>{
      const key=path+'.actions.'+index
      return `<div class="item fields">${select(key+'.kind','kind',action.kind,optionLabels(['push','email','speech','water']))}
        ${['push','email'].includes(action.kind) ? select(key+'.groups','groups',action.groups,records('groups'),true) :
          targets(key+'.targets',action.targets)}
        ${action.kind==='speech'?field(key+'.provider','provider',action.provider,'list="entities" placeholder="tts.…"'):''}
        <div>${removal(key)}</div></div>`
    }).join('')}</div><div class="actionbar">${addition(path+'.actions','actions')}</div>`))
}
const logLabels = {acknowledged:'acknowledge',mode:'operator',warningCleared:'ready',action:'actions',actionError:'unavailable'}
function activity() {
  return panel('activity',`<div class="scroll"><table><tbody>${data.logs.slice(0,200).map(item=>`<tr>
    <td>${escape(date(item.at))}</td><th scope="row">${label(logLabels[item.kind] ?? item.kind)}</th>
    <td>${escape(item.target ?? item.zone ?? '')}</td><td>${escape(item.detail ?? item.entity ?? '')}</td></tr>`).join('') ||
    `<tr><td>${label('empty')}</td></tr>`}</tbody></table></div>`)
}
function settings() {
  const zoneId=data.config.zones.some(zone=>zone.id===widgetZone) ? widgetZone : data.config.zones[0]?.id ?? 'entry'
  return panel('settings',`<div class="fields"><label class="field">${label('language')}<select id="language">
    ${[['auto',t(language(),'automatic')],...Object.entries(languages)].map(([key,text])=>
      `<option value="${key}" ${key===preference?'selected':''}>${escape(text)}</option>`).join('')}</select></label>
    ${number('exitDelay','exitDelay',draft.exitDelay ?? 0,0,600)}${number('interval','interval',draft.interval,5,300)}
    ${check('widgetsAdminOnly','adminOnly',draft.widgetsAdminOnly)}</div>`) +
    panel('backup',`<div class="row">${button('download','download')}
      <label id="drop" class="drop field">${label('drop')}<input id="backup-file" type="file" accept=".json,application/json"></label></div>`) +
    panel('cards',`<p>${label('widgetRestart')}</p><p class="spaced">${label('widgetResource')}</p>
      <pre>${escape(widgetSetup?.resource ?? '/local/alarms_warnings/alarms-warnings.js')}</pre>
      ${widgetSetup ? `<p class="muted">${label('cards')}: ${label(widgetSetup.cardsCurrent?'current':'needsInstall')}
        · Core: ${label(widgetSetup.integrationCurrent?'current':'needsInstall')}${widgetSetup.version?' · '+escape(widgetSetup.version):''}</p>` : ''}
      <div class="actionbar">${button('install','install',widgetSetup?.editable?'':'disabled')}${button('verify','verify')}</div>
      ${widgetResult?`<p class="spaced">${escape(widgetResult)}</p>`:''}
      <pre>type: custom:alarms-warnings</pre>
      ${data.config.zones.length ? `<label class="field">${label('zone')}<select id="widget-zone">
        ${data.config.zones.map(zone=>`<option value="${escape(zone.id)}" ${zone.id===zoneId?'selected':''}>${escape(zone.name)}</option>`).join('')}
        </select></label>` : ''}
      <pre>type: custom:alarms-warnings-zone
zone_id: ${escape(JSON.stringify(zoneId))}</pre>
      <h3>${label('demo')}</h3><div class="grid spaced"><alarms-warnings id="demo-system"></alarms-warnings>
        <alarms-warnings-zone id="demo-zone"></alarms-warnings-zone></div>`) +
    panel('outputTests',`<p>${label('outputTestHint')}</p><div class="actionbar">
      ${button('output-test','testSiren','data-output-test="siren"')}
      ${button('output-test','testSpeaker','data-output-test="speaker"')}
      </div>`) +
    `<footer class="support-links">
      <a class="coffee" href="https://buymeacoffee.com/buuuudzik" target="_blank" rel="noopener noreferrer">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 8h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 9h2a2 2 0 0 1 0 4h-2M3 22h15M8 3v2m5-2v2"/></svg>
    Buy me a coffee
  </a>
    </footer>`
}

const editors = {zones,notifications,warnings,settings}
const useEditor = ()=>Object.hasOwn(editors,tab)
let selectedMode, selectedZones
function render() {
  document.documentElement.lang=language()
  $('#tabs').innerHTML=tabs.map((key,index)=>`<button data-tab="${key}" ${key===tab?'aria-current="page"':''}>
    <span aria-hidden="true">${tabIcons[index]}</span> ${label(key)}</button>`).join('')
  $('#connection').textContent=t(language(),data ? data.connected?'connected':'disconnected' : 'loading')
  if (!data) {view.textContent=t(language(),'loading');return}
  const collapsed=new Set([...view.querySelectorAll('details[data-editor]:not([open])')].map(item=>item.dataset.editor))
  const content=tab==='overview'?overview():tab==='activity'?activity():editors[tab]()
  view.innerHTML=(useEditor() ? `<div class="toolbar">${button('save','save','class="primary"')}</div>` : '')+content+
    `<datalist id="entities">${(catalog?.entities ?? []).map(item=>`<option value="${escape(item.id)}">${escape(item.name)}</option>`).join('')}</datalist>
     <datalist id="notify">${(catalog?.notify ?? []).map(service=>`<option value="${escape(service)}"></option>`).join('')}</datalist>`
  for (const details of view.querySelectorAll('details[data-editor]')) if (collapsed.has(details.dataset.editor)) details.open=false
  if (tab==='overview') {
    if (selectedMode && [...$('#mode').options].some(option=>option.value===selectedMode)) $('#mode').value=selectedMode
    if (selectedZones) for (const option of $('#armed-zones').options) option.selected=selectedZones.includes(option.value)
  }
  if (tab==='settings') {
    const demo={connected:true,zones:[{id:'entry',name:t(language(),'zone')+' 1',armed:true,
      detectors:[{entity:'binary_sensor.front_door',kind:'contact',available:true,active:false},
        {entity:'binary_sensor.hall_motion',kind:'motion',available:true,active:true,triggered:true}]}]}
    $('#demo-system').showDemo(demo,language())
    $('#demo-zone').setConfig({zone_id:'entry'})
    $('#demo-zone').showDemo(demo,language())
  }
  updateToolbar()
}

async function refresh() {
  try {
    const next=await api('status')
    if (busy) return
    const first=!data
    data=next
    if (!draft) draft=structuredClone(data.config)
    $('#connection').textContent=t(language(),data.connected?'connected':'disconnected')
    if (first || (!useEditor() && !view.contains(document.activeElement))) render()
    else updateToolbar()
  } catch (error) {if (!busy) note(error.message,true)}
}

async function loadOptions() {
  try {
    const [nextCatalog,nextWidgets]=await Promise.all([api('catalog'),api('widgets')])
    catalog=nextCatalog
    widgetSetup=nextWidgets
    if (useEditor() && !view.contains(document.activeElement)) render()
  } catch (error) {note(error.message,true)}
}

function locate(path) {
  const keys=path.split('.')
  const key=keys.pop()
  const object=keys.reduce((item,part)=>item[part] ??= {},draft)
  return [object,key]
}
const models = {
  zones:()=>({id:id(),name:'',detectors:[]}),
  detectors:()=>({kind:'motion',entity:'',active:'on'}),
  profiles:()=>({id:id(),name:'',zones:[],exitDelay:0}),
  people:()=>({id:id(),name:''}),
  groups:()=>({id:id(),name:'',people:[]}),
  outputs:()=>({id:id(),name:'',kind:'siren',targets:[],mode:'once',seconds:30}),
  warnings:()=>({id:id(),name:'',entity:'',operator:'gt',value:50,duration:0,message:'',enabled:true,actions:[]}),
  actions:()=>({kind:'push',groups:[]}),
}
function prepare(value) {
  const copy=structuredClone(value)
  for (const person of copy.people ?? []) {
    for (const channel of ['push','email']) {
      const row=person[channel]
      if (!row?.service?.trim()) delete person[channel]
      else {
        row.service=row.service.trim()
        if (row.service==='notify.send_message') delete row.address
        else delete row.entity
        if (!row.address?.trim()) delete row.address
      }
    }
  }
  for (const zone of copy.zones ?? []) for (const detector of zone.detectors ?? []) if (!detector.active) delete detector.active
  return copy
}
async function mutate(path,method,payload,resetDraft=false) {
  if (busy) return
  busy=true
  updateToolbar()
  note('')
  try {
    const result=await api(path,method,payload)
    if (path==='widgets') widgetSetup=result
    else if (path==='output-test') {
      data=result.status
      note(result.failed.length ? t(language(),'outputTestFailed')+' '+result.failed.join(', ') : t(language(),'outputTestStarted'),result.failed.length>0)
    }
    else data=result
    if (resetDraft) {draft=structuredClone(data.config);dirty=false;note(t(language(),'saved'))}
  } catch (error) {note(error.message,true)}
  finally {busy=false;render()}
}

view.addEventListener('input',event=>{
  const input=event.target
  if (busy) return
  if (input.id==='mode') selectedMode=input.value
  if (input.id==='armed-zones') selectedZones=[...input.selectedOptions].map(option=>option.value)
  if (input.id==='widget-zone') {widgetZone=input.value;render()}
  if (input.id==='language') {
    preference=input.value
    try {localStorage.setItem('alarms-warnings-language',preference)} catch {}
    render()
  }
  if (!input.dataset.path) return
  const [object,key]=locate(input.dataset.path)
  const value=input.type==='checkbox'?input.checked:input.multiple?[...input.selectedOptions].map(option=>option.value):
    input.hasAttribute('data-list')?[...new Set(input.value.trim().split(/[\s,]+/).filter(Boolean))]:
    input.hasAttribute('data-threshold')?(typeof object.value==='string'?input.value:input.value.trim()?Number(input.value):null):
    input.type==='number'?(input.valueAsNumber || 0):input.value
  if (key==='textValue') object.value=value?String(object.value ?? ''):Number(object.value || 0)
  else object[key]=value
  dirty=true
  if (['kind','textValue'].includes(key) || (key==='service' && event.inputType===undefined)) render()
  else updateToolbar()
})
view.addEventListener('change',event=>{
  if (event.target.id==='backup-file') void restore(event.target.files[0])
  if (event.target.dataset.path?.endsWith('.service')) render()
})
view.addEventListener('submit',event=>{
  if (event.target.id!=='arm-form') return
  event.preventDefault()
  const mode=$('#mode').value,zones=[...$('#armed-zones').selectedOptions].map(option=>option.value)
  selectedMode=selectedZones=undefined
  void mutate('arm','POST',{mode,zones})
})
$('#tabs').addEventListener('click',event=>{
  const next=event.target.closest('[data-tab]')?.dataset.tab
  if (!next) return
  tab=next
  render()
  if (useEditor()) void loadOptions()
})
view.addEventListener('click',async event=>{
  const control=event.target.closest('[data-action]')
  if (!control || busy) return
  const action=control.dataset.action
  if (action==='add') {
    const [object,key]=locate(control.dataset.listPath)
    object[key].push(models[control.dataset.kind]())
    dirty=true
    render()
  } else if (action==='remove') {
    const [items,index]=locate(control.dataset.removePath)
    items.splice(Number(index),1)
    dirty=true
    render()
  } else if (action==='save') await mutate('config','PUT',prepare(draft),true)
  else if (action==='disarm') {selectedMode=selectedZones=undefined;await mutate('arm','POST',{mode:'off'})}
  else if (action==='acknowledge') await mutate('acknowledge','POST',{})
  else if (action==='output-test' && confirm(t(language(),'outputTestConfirm'))) {
    await mutate('output-test','POST',{kind:control.dataset.outputTest})
  }
  else if (action==='install') await mutate('widgets','POST',{})
  else if (action==='download') {
    const url=URL.createObjectURL(new Blob([JSON.stringify(data.config,null,2)],{type:'application/json'}))
    const link=document.createElement('a')
    link.href=url
    link.download='alarms-warnings-backup.json'
    link.click()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
  } else if (action==='verify') {
    control.disabled=true
    try {
      const result=await readCardStatus(homeAssistant())
      widgetResult=t(language(),result.accessDenied?'widgetAdmin':result.connected?'coreReady':'disconnected')
    } catch (error) {widgetResult=t(language(),error.code==='unknown_command'?'widgetRestart':'widgetError')+' · '+error.message}
    render()
  }
})
async function restore(file) {
  if (!file || busy || !confirm(t(language(),'restore'))) return
  try {
    if (file.size>2_000_000) throw new Error('Configuration exceeds 2 MB.')
    await mutate('config','PUT',JSON.parse(await file.text()),true)
  } catch (error) {note(error.message,true)}
}
for (const name of ['dragover','dragleave','drop']) view.addEventListener(name,event=>{
  const drop=event.target.closest('#drop')
  if (!drop) return
  event.preventDefault()
  drop.classList.toggle('over',name==='dragover')
  if (name==='drop') void restore(event.dataTransfer.files[0])
})
render()
void refresh()
setInterval(refresh,3000)

import {resolveLanguage,t} from './locale.js'
const escape = value => String(value ?? '').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char])

export async function readCardStatus(hass) {
  if (typeof hass?.callWS !== 'function') throw new Error('Home Assistant connection unavailable.')
  let timer
  try {
    const view = await Promise.race([
      Promise.resolve().then(()=>hass.callWS({type:'alarms_warnings/status'})),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Home Assistant response timed out.')),9000)}),
    ])
    if (!Array.isArray(view?.zones)) throw new Error('Invalid card response.')
    return view
  } finally {clearTimeout(timer)}
}

const connections = new WeakMap()
function subscribe(hass,render) {
  const key = hass.connection ?? hass
  let channel = connections.get(key)
  if (!channel) {
    channel = {hass,listeners:new Set(),view:null,error:null,timer:null,pending:false}
    connections.set(key,channel)
  }
  channel.hass = hass
  async function poll() {
    if (channel.pending || !channel.listeners.size) return
    channel.pending = true
    try {channel.view = await readCardStatus(channel.hass);channel.error = null}
    catch (error) {channel.view = null;channel.error = error}
    finally {
      channel.pending = false
      for (const listener of channel.listeners) listener(channel.view,channel.error)
      if (channel.listeners.size) channel.timer = setTimeout(poll,5000)
    }
  }
  channel.listeners.add(render)
  render(channel.view,channel.error)
  if (channel.listeners.size === 1) void poll()
  return ()=>{
    channel.listeners.delete(render)
    if (!channel.listeners.size) {
      clearTimeout(channel.timer)
      channel.view = null
      channel.error = null
    }
  }
}

class AlarmCard extends HTMLElement {
  #hass
  #config = {}
  #view
  #error
  #key
  #unsubscribe

  constructor() {super();this.attachShadow({mode:'open'})}
  setConfig(config) {
    if (this.localName === 'alarms-warnings-zone' && typeof config?.zone_id !== 'string') throw new Error('Set zone_id in the card YAML.')
    this.#config = config
    this.#render()
  }
  static getStubConfig() {return {}}
  getCardSize() {return 3}
  set hass(value) {this.#hass=value;this.#connect()}
  connectedCallback() {
    if (Object.hasOwn(this,'hass')) {
      const hass=this.hass
      delete this.hass
      this.hass=hass
    }
    this.#connect()
    this.#render()
  }
  disconnectedCallback() {this.#unsubscribe?.();this.#unsubscribe=undefined;this.#key=undefined}
  showDemo(view,language) {this.#view=view;this.#config={...this.#config,language};this.#render()}
  #connect() {
    if (!this.isConnected || !this.#hass) return
    const key=this.#hass.connection ?? this.#hass
    if (key === this.#key) return
    this.#unsubscribe?.()
    this.#key=key
    this.#unsubscribe=subscribe(this.#hass,(view,error)=>{this.#view=view;this.#error=error;this.#render()})
  }
  #render() {
    const language=resolveLanguage(this.#config.language ?? this.#hass?.locale?.language ?? this.#hass?.language)
    const label=key=>escape(t(language,key))
    const view=this.#view
    const zones=view?.zones.filter(zone=>!this.#config.zone_id || zone.id===this.#config.zone_id) ?? []
    const title=this.#config.title ?? (this.#config.zone_id ? zones[0]?.name ?? t(language,'zone') : 'Alarms & Warnings')
    const row=(detector)=>label(detector.kind==='water'?'leak':detector.kind)
    const contents=this.#error ? `<p>${label(this.#error.code==='unknown_command'?'widgetRestart':'widgetError')}</p>` :
      !view ? `<p>${label('loading')}</p>` : view.accessDenied ? `<p>${label('widgetAdmin')}</p>` :
      `${!view.connected ? `<p>${label('disconnected')}</p>` : ''}
       ${zones.map(zone=>`<section><header><strong>${escape(zone.name)}</strong><span>${label(zone.armed?'armed':'off')}</span></header>
         ${zone.detectors.map(detector=>`<div class="detector"><span>${row(detector)} · ${escape(detector.entity)}</span>
           <b class="${detector.triggered?'alarm':''}">${label(detector.triggered?'alarm':!detector.available?'unavailable':detector.active?'active':'ready')}</b></div>`).join('')}
       </section>`).join('') || `<p>${label('empty')}</p>`}`
    this.shadowRoot.innerHTML=`<style>:host{display:block;color:var(--primary-text-color,#202931)}
      ha-card{display:block;padding:14px}h2{font-size:1.04rem;margin:0 0 8px}p{margin:4px 0}
      section{border-top:1px solid var(--divider-color,#dce1e4);padding:7px 0}header,.detector{display:flex;justify-content:space-between;gap:7px}
      .detector{font-size:.82rem;padding-top:4px;overflow-wrap:anywhere}.alarm{color:var(--error-color,#b42335)}
      header span,b{font-size:.77rem}b{font-weight:550}</style>
      <ha-card><h2>${escape(title)}</h2><div role="status">${contents}</div></ha-card>`
  }
}
class AlarmZoneCard extends AlarmCard {static getStubConfig() {return {zone_id:'entry'}}}
for (const [type,tag,name] of [['alarms-warnings',AlarmCard,'Alarms & Warnings'],['alarms-warnings-zone',AlarmZoneCard,'Alarms & Warnings Zone']]) {
  if (!customElements.get(type)) customElements.define(type,tag)
  window.customCards ??= []
  if (!window.customCards.some(card=>card.type===type)) window.customCards.push({type,name,description:'Alarm status and live detector readings'})
}

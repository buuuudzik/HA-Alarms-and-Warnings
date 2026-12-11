export const detectorKinds = ['motion','contact','water','fire','gas']
export const operators = ['gt','gte','lt','lte','eq','neq']
export const defaultConfig = {
  zones:[], profiles:[], people:[], groups:[], outputs:[], warnings:[],
  alarmGroups:[], widgetsAdminOnly:false, interval:15,
}

const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const id = value => typeof value === 'string' && /^[a-z0-9_-]{1,60}$/.test(value)
const name = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 120
const text = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 2000
const int = (value,min,max) => Number.isInteger(value) && value >= min && value <= max
const entity = (value,domains) => typeof value === 'string' && /^[a-z0-9_]+\.[a-z0-9_]+$/.test(value) &&
  (!domains || domains.includes(value.split('.')[0]))
const list = (value,test,max=100) => Array.isArray(value) && value.length <= max && value.every(test)
const unique = values => new Set(values).size === values.length
const refs = (value,ids) => list(value,item=>ids.has(item)) && unique(value)
const ids = items => new Set(items.map(item=>item.id))
const target = (value,domains) => list(value,item=>entity(item,domains),40) && value.length > 0 && unique(value)

function collection(config,key,check) {
  const values = config[key]
  if (!list(values,item=>plain(item) && id(item.id) && name(item.name) && check(item)) ||
      !unique(values.map(item=>item.id))) throw new Error('Invalid configuration: ' + key)
  return values
}

function notifyAddress(value,channel) {
  if (!plain(value) || typeof value.service !== 'string' || !/^notify\.[a-z0-9_]+$/.test(value.service)) return false
  if (value.service === 'notify.send_message') return entity(value.entity,['notify']) && value.address === undefined
  return value.entity === undefined && (value.address === undefined ||
    (channel === 'email' && typeof value.address === 'string' && /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(value.address)))
}

export function validateConfig(value) {
  if (!plain(value)) throw new Error('Expected a configuration object.')
  const config = {...defaultConfig,...value}
  const zones = collection(config,'zones',zone=>list(zone.detectors,detector=>plain(detector) &&
    entity(detector.entity,['binary_sensor','input_boolean','sensor']) && detectorKinds.includes(detector.kind) &&
    (detector.active === undefined || (text(detector.active) && !['unknown','unavailable'].includes(detector.active)))) &&
    unique(zone.detectors.map(detector=>detector.entity)))
  const zoneIds = ids(zones)
  collection(config,'profiles',profile=>!['full','off','partial'].includes(profile.id) &&
    refs(profile.zones,zoneIds) && profile.zones.length > 0 && int(profile.exitDelay ?? 0,0,600))
  const people = collection(config,'people',person=>['push','email'].some(channel=>person[channel]) &&
    ['push','email'].every(channel=>person[channel] === undefined || notifyAddress(person[channel],channel)))
  const personIds = ids(people)
  const groups = collection(config,'groups',group=>refs(group.people,personIds) && group.people.length > 0)
  const groupIds = ids(groups)
  if (!refs(config.alarmGroups,groupIds) || typeof config.widgetsAdminOnly !== 'boolean' || !int(config.interval,5,300) ||
      !int(config.exitDelay ?? 0,0,600)) throw new Error('Invalid system settings.')

  collection(config,'outputs',output=>{
    if (!['once','until'].includes(output.mode) || !int(output.seconds,1,3600)) return false
    if (output.kind === 'speaker') return target(output.targets,['media_player']) && text(output.media) &&
      /^(https?:\/\/|media-source:\/\/|\/local\/)/.test(output.media)
    return output.kind === 'siren' && target(output.targets,['siren','switch','input_boolean'])
  })
  const outputOwners = config.outputs.flatMap(output=>output.targets)
  if (!unique(outputOwners)) throw new Error('Each alarm output entity must be assigned only once.')

  const actionValid = action=>{
    if (!plain(action)) return false
    if (['push','email'].includes(action.kind)) return refs(action.groups,groupIds) && action.groups.length > 0
    if (action.kind === 'speech') return entity(action.provider,['tts']) && target(action.targets,['media_player'])
    return action.kind === 'water' && target(action.targets,['valve','switch'])
  }
  collection(config,'warnings',rule=>entity(rule.entity) && operators.includes(rule.operator) &&
    (typeof rule.value === 'number' && Number.isFinite(rule.value) || (['eq','neq'].includes(rule.operator) && text(rule.value))) &&
    int(rule.duration ?? 0,0,604800) && (rule.enabled === undefined || typeof rule.enabled === 'boolean') &&
    text(rule.message) && list(rule.actions,actionValid,30) && rule.actions.length > 0)
  return Object.fromEntries([...Object.keys(defaultConfig),'exitDelay'].filter(key=>config[key] !== undefined).map(key=>[key,config[key]]))
}

export function matches(state,operator,expected) {
  if (typeof state !== 'string' || !state.trim() || ['unknown','unavailable'].includes(state)) return false
  if (typeof expected === 'string') return operator === 'eq' ? state === expected : state !== expected
  const actual = Number(state)
  if (!Number.isFinite(actual)) return false
  return {gt:actual>expected,gte:actual>=expected,lt:actual<expected,lte:actual<=expected,eq:actual===expected,neq:actual!==expected}[operator]
}

export function requestFor(entityId,on) {
  const domain = entityId.split('.')[0]
  return {domain,service:on?'turn_on':'turn_off',target:{entity_id:entityId}}
}

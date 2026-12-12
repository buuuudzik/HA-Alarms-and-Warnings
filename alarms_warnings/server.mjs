import {createServer} from 'node:http'
import {chmod,lstat,mkdir,readFile,rename,unlink,writeFile} from 'node:fs/promises'
import {createHash,randomUUID} from 'node:crypto'
import {dirname,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createHomeAssistant} from './home-assistant.mjs'
import {createRuntime} from './runtime.mjs'

const root = new URL('./',import.meta.url)
const moduleName = 'alarms-warnings.js'
const resource = '/local/alarms_warnings/'+moduleName

const json = (response,status,data) => {
  response.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'})
  response.end(JSON.stringify(data))
}

async function body(request) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') throw new Error('Expected application/json.')
  const chunks = []
  let length = 0
  for await (const chunk of request) {
    length += chunk.length
    if (length > 2_000_000) throw new Error('Configuration exceeds 2 MB.')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

async function widgetAssets(home) {
  const bundle = await readFile(new URL('web/widget.js',root))
  const locale = await readFile(new URL('web/locale.js',root))
  const version = createHash('sha256').update(bundle).update(locale).digest('hex').slice(0,16)
  const directory = join(home,'www','alarms_warnings')
  const sources = ['manifest.json','__init__.py']
  const integration = await Promise.all(sources.map(async file=>[
    join(home,'custom_components','alarms_warnings',file),await readFile(new URL('custom_components/alarms_warnings/'+file,root)),
  ]))
  return {version,integration,assets:[
    ...integration,[join(directory,version,'widget.js'),bundle],[join(directory,version,'locale.js'),locale],
    [join(directory,'version.json'),Buffer.from(JSON.stringify({version}))],
    [join(directory,moduleName),Buffer.from(`const r=await fetch(new URL('./version.json',import.meta.url),{cache:'no-store'})
if(!r.ok) throw new Error('Alarms & Warnings widgets are not installed')
const {version}=await r.json()
if(!/^[a-f0-9]{16}$/.test(version)) throw new Error('Invalid Alarms & Warnings resource version')
await import(new URL('./'+version+'/widget.js',import.meta.url).href)
`)],
  ]}
}

const current = async ([path,content]) => (await readFile(path).catch(error=>{
  if (error.code !== 'ENOENT') throw error
}))?.equals(content) ?? false

async function installWidgets(home) {
  for (const [path,content] of (await widgetAssets(home)).assets) {
    await mkdir(dirname(path),{recursive:true})
    const temporary = path+'.'+randomUUID()+'.tmp'
    try {
      await writeFile(temporary,content,{flag:'wx'})
      await rename(temporary,path)
    } finally {await unlink(temporary).catch(()=>{})}
  }
}

async function widgetSetup(home) {
  const {version,integration,assets} = await widgetAssets(home)
  return {version,resource,integrationCurrent:(await Promise.all(integration.map(current))).every(Boolean),
    cardsCurrent:(await Promise.all(assets.slice(integration.length).map(current))).every(Boolean)}
}

const staticFiles = new Map([
  ['',['index.html','text/html']],['index.html',['index.html','text/html']],
  ['app.js',['app.js','text/javascript']],['locale.js',['locale.js','text/javascript']],
  ['widget.js',['widget.js','text/javascript']],['style.css',['style.css','text/css']],
])

export function createApp(runtime,{home='/homeassistant',local=false,ingress='172.30.32.2'}={}) {
  return createServer(async (request,response)=>{
    if (!local && ![ingress,'::ffff:'+ingress].includes(request.socket.remoteAddress)) {
      return json(response,403,{error:'Access denied.'})
    }
    const path = new URL(request.url,'http://localhost').pathname.slice(1)
    try {
      if (request.method === 'GET') {
        if (path === 'api/status') return json(response,200,runtime.panel())
        if (path === 'api/catalog') return json(response,200,runtime.catalog())
        if (path === 'api/widgets') return json(response,200,{...await widgetSetup(home),editable:!local})
        const asset = staticFiles.get(path)
        if (asset) {
          const content = await readFile(new URL('web/'+asset[0],root))
          response.writeHead(200,{'Content-Type':asset[1]+'; charset=utf-8','Cache-Control':'no-cache',
            'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'"})
          return response.end(content)
        }
      }
      if (request.method === 'PUT' && path === 'api/config') {
        await runtime.configure(await body(request))
        return json(response,200,runtime.panel())
      }
      if (request.method === 'POST' && path === 'api/arm') {
        const {mode,zones} = await body(request)
        await runtime.arm(mode,zones)
        return json(response,200,runtime.panel())
      }
      if (request.method === 'POST' && path === 'api/acknowledge') {
        await runtime.acknowledge()
        return json(response,200,runtime.panel())
      }
      if (request.method === 'POST' && path === 'api/output-test') {
        const {kind} = await body(request)
        const failed = await runtime.testOutput(kind)
        return json(response,200,{status:runtime.panel(),failed})
      }
      if (request.method === 'POST' && path === 'api/widgets' && !local) {
        await installWidgets(home)
        return json(response,200,{...await widgetSetup(home),editable:true})
      }
      return json(response,404,{error:'Not found.'})
    } catch (error) {return json(response,400,{error:error.message})}
  })
}

export async function startWidgetBridge(runtime,home) {
  const path = join(home,'.alarms_warnings','cards.sock')
  await mkdir(dirname(path),{recursive:true,mode:0o700})
  try {
    if (!(await lstat(path)).isSocket()) throw new Error('Widget socket path is occupied.')
    await unlink(path)
  } catch (error) {if (error.code !== 'ENOENT') throw error}
  const server = createServer((request,response)=>request.method === 'GET' && request.url === '/view' ?
    json(response,200,runtime.widgetView()) : json(response,404,{error:'Not found.'}))
  await new Promise((resolve,reject)=>{
    server.once('error',reject)
    server.listen(path,()=>{server.off('error',reject);resolve()})
  })
  try {await chmod(path,0o600)} catch (error) {server.close();throw error}
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const local = process.env.ALARMS_WARNINGS_DEV === '1'
  const home = '/homeassistant'
  const ha = createHomeAssistant({token:process.env.SUPERVISOR_TOKEN,core:process.env.ALARMS_WARNINGS_HA_URL})
  const runtime = createRuntime({ha,file:process.env.ALARMS_WARNINGS_DATA ?? '/data/alarms-warnings.json'})
  const bridge = local ? undefined : await startWidgetBridge(runtime,home).catch(error=>{console.error(error.message)})
  if (!local && await lstat(join(home,'www','alarms_warnings')).then(item=>item.isDirectory()).catch(()=>false)) {
    await installWidgets(home).catch(error=>console.error(error.message))
  }
  const server = createApp(runtime,{home,local})
  server.listen(Number(process.env.ALARMS_WARNINGS_PORT ?? 8099),local?'127.0.0.1':'0.0.0.0')
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal,async ()=>{
    server.close()
    bridge?.close()
    await runtime.stop()
  })
}

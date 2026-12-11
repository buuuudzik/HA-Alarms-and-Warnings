import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {request} from 'node:http'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {createApp,startWidgetBridge} from '../server.mjs'

test('ingress installs versioned card assets and the local bridge exposes only its read route',async t=>{
  const home=await mkdtemp('/tmp/aw-test-')
  const view={connected:true,zones:[],widgetsAdminOnly:false}
  const actions=[]
  const runtime={
    panel:()=>({...view,config:{privateSetting:true}}),catalog:()=>({entities:[]}),widgetView:()=>view,
    async arm(mode,zones) {actions.push([mode,zones])},
  }
  const app=createApp(runtime,{home,ingress:'127.0.0.1'})
  app.listen(0,'127.0.0.1')
  await once(app,'listening')
  const bridge=await startWidgetBridge(runtime,home)
  t.after(async ()=>{app.closeAllConnections();app.close();bridge.close();await rm(home,{recursive:true,force:true})})
  const base='http://127.0.0.1:'+app.address().port
  const post=payload=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)})
  const status=async path=>(await fetch(base+path)).json()
  const panel=await (await fetch(base)).text()
  assert.match(panel,/Alarms &amp; Warnings/)
  assert.match(panel,/repository_url=https%3A%2F%2Fgithub.com%2Fbuuuudzik%2FHA-Alarms-and-Warnings/)
  assert.match(panel,/https:\/\/buymeacoffee.com\/buuuudzik/)
  assert.match(await (await fetch(base+'/app.js')).text(),/function restore/)
  assert.equal((await status('/api/widgets')).cardsCurrent,false)
  const setup=await (await fetch(base+'/api/widgets',post({}))).json()
  assert.equal(setup.cardsCurrent,true)
  assert.equal(setup.integrationCurrent,true)
  const file=join(home,'www','alarms_warnings',setup.version,'widget.js')
  assert.match(await readFile(file,'utf8'),/alarms_warnings\/status/)
  assert.equal((await fetch(base+'/api/arm',post({mode:'partial',zones:['entry']}))).status,200)
  assert.deepEqual(actions,[['partial',['entry']]])
  const call=(path,method='GET')=>new Promise((resolve,reject)=>{
    const req=request({socketPath:join(home,'.alarms_warnings','cards.sock'),path,method},res=>{
      res.setEncoding('utf8')
      let body=''
      res.on('data',chunk=>{body+=chunk})
      res.on('end',()=>resolve([res.statusCode,JSON.parse(body)]))
    })
    req.on('error',reject)
    req.end()
  })
  assert.deepEqual(await call('/view'),[200,view])
  assert.equal((await call('/view','POST'))[0],404)
  assert.equal((await call('/api/status'))[0],404)
})

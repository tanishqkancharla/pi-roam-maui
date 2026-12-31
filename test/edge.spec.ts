import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/pi-roam/v1'
import { makeWorkspace, Things } from '@earendil-works/pi-roam/v1/server'
import { SessionWorkspace } from '@earendil-works/pi-roam/v1/sessions'
import { DESKTOP, openPage, owner } from '@earendil-works/pi-roam/v1/testing'


for (const phone of [true,false]) test('edge '+phone, async t => {
  const page = await openPage({
    plugins: [fileURLToPath(new URL('..', import.meta.url))],
    as: owner, viewport: phone ? {width:402,height:874,phone} : DESKTOP, ownServer: 'phone draft',
  }, ctx)
  t.after(() => page.close(ctx))
  const { browser: b, server } = page
  const { workspace, session } = await server.host.root(async root => {
    const things = await root.get(Things, {})
    const workspace = await things.pi({}, root)
    const session = await makeWorkspace(things, SessionWorkspace, {
      workspace, name: 'Travel', input: {}, by: { kind: 'person', person: page.as.person },
    }, root)
    return { workspace, session: session.workspace }
  }, ctx)
  if(phone) await b.call('Page.addScriptToEvaluateOnNewDocument', {
    source: `Object.defineProperty(navigator,'standalone',{value:true})`,
  })
  await page.open(`/w/${workspace}/${session}?app=pi.coding.app`)
  const field = '[data-main-foot] [data-composer-field]'
  const editor = field+' [contenteditable=true]'
  await b.wait(`document.querySelector('${editor}')`)
  await b.evaluate('document.fonts.ready.then(()=>true)')
  const pause = ms=>new Promise(r=>setTimeout(r,ms))
  const out=process.env.OUT
  for(const d of [1,2]) {
    await b.call('Emulation.setDeviceMetricsOverride',{width:phone?402:1280,height:phone?874:900,mobile:phone,deviceScaleFactor:d})
    if(d===2){
      await page.open(`/w/${workspace}/${session}?app=pi.coding.app`)
      await b.wait(`document.querySelector('${editor}') && devicePixelRatio===2`)
      await b.evaluate('document.fonts.ready.then(()=>true)')
      await pause(450)
    }
    for(const mode of ['light','dark'])for(const focus of [false,true]){
      const key=[phone?'phone':'desk',d,mode,+focus].join('-')
      await b.evaluate(`{document.documentElement.dataset.colorScheme='${mode}'; document.querySelector('${editor}').${focus?'focus':'blur'}()}`)
      await pause(350)
      await b.call('Page.captureScreenshot',{format:'png'})
      let baseline
      for(const old of [true,false]){
        const m=await b.evaluate(`(()=>{
          const el=document.querySelector('${field}')
          el.style.cssText=${JSON.stringify(old?'box-shadow:inset 0 0 0 var(--maui-composer-edge) color-mix(in srgb, var(--maui-outline) 55%, transparent),var(--maui-elevation-subtle)':'')}
          const s=getComputedStyle(el),r=el.getBoundingClientRect()
          return {border:s.borderWidth,box:[r.x,r.y,r.width,r.height],bg:s.backgroundColor,focus:el.matches(':focus-within'),radius:s.borderRadius,outline:s.outline,shadow:s.boxShadow,controls:['[data-composer-attach]','[data-composer-send]','[contenteditable=true]'].map(k=>el.querySelector(k).getBoundingClientRect().toJSON())}
        })()`)
        const {border,shadow,...rest}=m
        assert.ok(shadow.includes('0px 0px 0px '+(1/d)+'px inset'))
        rest.elevation=shadow.split('inset')[1]
        console.log(key,old,border,m.box,m.bg,m.focus,m.shadow)
        if(old)baseline=rest
        else {assert.deepEqual(rest,baseline);assert.equal(border,'0px');assert.equal(m.focus,focus)}
        const [x,y,width,height]=m.box
        const clip={x:Math.floor(x)-5,y:Math.floor(y)-5,width:Math.ceil(width)+10,height:Math.ceil(height)+10,scale:1}
        const {data}=await b.call('Page.captureScreenshot',{format:'png',clip})
        writeFileSync(`${out}/${key}-${old?'before':'after'}.png`,Buffer.from(data,'base64'))
        writeFileSync(`${out}/${key}.json`,JSON.stringify({x:Math.round((x-clip.x)*d),y:Math.round((y-clip.y)*d),width:Math.round(width*d),height:Math.round(height*d)}))
      }
    }
  }
  if(phone){
    await b.evaluate(`document.documentElement.dataset.colorScheme='dark'`)
    await b.type(editor,'Check the departure times and book the early train home.')
    await b.evaluate(`document.activeElement.blur()`)
    await pause(500)
    const {y,height}=await b.evaluate(`document.querySelector('${field}').getBoundingClientRect().toJSON()`)
    const {data}=await b.call('Page.captureScreenshot',{format:'png',clip:{x:0,y:y-5,width:402,height:height+11,scale:1}})
    writeFileSync(`${out}/phone-composer.png`,Buffer.from(data,'base64'))
    await b.evaluate(`{document.querySelector('${editor}').focus();document.execCommand('selectAll');document.execCommand('delete');document.documentElement.dataset.colorScheme='light'}`)
    await pause(350)
    for(let i=0;i<24;i++){
      if(i>=4 && i<19)await b.call('Input.insertText',{text:'Check the train times'.slice((i-4)*2,(i-3)*2)||''})
      if(i===19)await b.evaluate(`document.activeElement.blur()`)
      await b.screenshot(`${out}/frame${i}.png`)
      await pause(80)
    }
  }
})
import {writeFileSync} from 'node:fs'

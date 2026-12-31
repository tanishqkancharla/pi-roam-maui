import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { BACKGROUND_CONTEXT as ctx, ThingsList, idOf } from '@earendil-works/pi-roam/v1'
import { makeWorkspace, Things } from '@earendil-works/pi-roam/v1/server'
import { SessionWorkspace, AgentKind, SessionControl } from '@earendil-works/pi-roam/v1/sessions'
import type { ModelId } from '@earendil-works/pi-roam/v1/providers'
import { DESKTOP, PHONE, callAnswer, openPage, owner, TEST_MODEL_PROVIDER, testModelProvider } from '@earendil-works/pi-roam/v1/testing'

for (const viewport of [DESKTOP, PHONE]) for (const reduced of [false, true])
  test(`Regular activity ${viewport.width} reduced=${reduced}`, async t => {
    const page = await openPage({
      plugins: [fileURLToPath(new URL('..', import.meta.url)), TEST_MODEL_PROVIDER],
      as: owner, viewport, ownServer: 'activity spacing',
    }, ctx)
    t.after(() => page.close(ctx))
    const { browser: b, server } = page
    const pi = await server.host.root(async root => (await root.get(Things, {})).pi({}, root), ctx)
    const provider = await testModelProvider(server, { workspace: pi, by: page.as,
      script: [Array.from({length: 60}, (_, i) => `Stop ${i + 1}: A quiet place by the lake.`).join('\n\n'), 'Map saved.', 'Walk planned.', 'Trail update. '+ 'Follow the bend. '.repeat(45)+'Bridge ahead.', 'Marker 19.', 'Marker 20.', 'Marker 21.', 'Finished.', ...Array.from({length:36}, (_,i)=>[
        ...(i%6===5 ? [callAnswer('pi__sessions__session__config', {})] : []),
        `Checkpoint ${i}. Walk on past the old oak and follow the blue trail.` +
        (i%6===5 ? '\n\n```text\n'+'Bridge • '.repeat(40)+'\n```' : '\n\nCross the stream.'.repeat(i%3))
      ]).flat()] }, ctx)
    const session = await server.host.root(async root => {
      const things = await root.get(Things, {})
      const {workspace} = await makeWorkspace(things, SessionWorkspace, {
        workspace: pi, name: 'Field notes', input: {}, by: { kind: 'person', person: page.as.person },
      }, root)
      const list = await root.get(ThingsList, {workspace, kind: AgentKind.name, from: ''})
      const watch = await list.list.watch(root)
      const row = watch.value.rows.at(-1)
      await watch.stop()
      assert.ok(row)
      const agent = await root.get(AgentKind.contract, {workspace, thing: idOf(AgentKind, row)!})
      await agent.setModel!({model: {provider, model: 'faux-1' as ModelId, thinking: 'off'}}, root)
      return workspace
    }, ctx)
    await b.call('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference'}]})
    await page.open(`/w/${pi}/${session}?app=pi.coding.app`)
    const editor = '[data-coding-session] [data-composer-field] [contenteditable=true]'
    const send = async (text: string) => {
      await b.type(editor, text)
      if (viewport.phone) await b.click('[data-composer-send]')
      else await b.enter()
    }
    await send('List the stops.')
    await b.wait(`document.body.innerText.includes('Stop 60') && !document.querySelector('[data-transcript-working]')`)
    for (const reading of [false, true]) {
      // Use an incoming event to
      // measure what happens while reading, without pressing the send button.
      await new Promise(resolve => setTimeout(resolve, 550))
      if (reading) {
        const {x,y} = await b.evaluate<{x:number,y:number}>(`(()=>{
          const box = document.querySelector('[data-transcript-scroller]').getBoundingClientRect()
          return {x:box.left+box.width/2,y:box.top+box.height/2}
        })()`)
        await b.call('Input.dispatchMouseEvent', {type:'mouseWheel', x,y,deltaX:0,deltaY:-180})
        await b.wait(`!!document.querySelector('[data-transcript-to-end][data-shown]')`)
      }
      const idle = await b.evaluate<number>(`(()=>{
        const scroller = document.querySelector('[data-transcript-scroller]')
        const content = scroller.querySelector('[data-selectable]')
        window.samples = []
        const sample = () => {
          const row = content.lastElementChild
          if (!row?.querySelector('[data-transcript-working]')) return
          const line = row.querySelector('[data-transcript-activity]')
          window.samples.push([row.offsetHeight, getComputedStyle(content,'::after').content,
            line?.getAttribute('data-value'), line?.offsetHeight, row.querySelector('[data-transcript-answer]') !== null])
        }
        window.observer = new MutationObserver(sample)
        window.observer.observe(content, {childList:true,subtree:true,attributes:true})
        return parseFloat(getComputedStyle(content,'::after').height)
      })()`)
      assert.ok(idle > 0, `missing reserved line: ${idle}`)
      const anchor = 'document.querySelector("[data-transcript-answer]").getBoundingClientRect().top'
      const before = await b.evaluate<number>(anchor)
      await server.host.root(async root => {
        const control = await root.get(SessionControl, {session})
        await control.send({text: reading ? 'Plan the walk.' : 'Save the map.',
          author: {kind:'plugin', plugin:'tk.maui', name:'Field notes'}, requestId:'route-'+reading}, root)
      }, ctx)
      await b.wait(`document.body.innerText.includes('${reading ? 'Walk planned.' : 'Map saved.'}') && !document.querySelector('[data-transcript-working]')`)
      const samples = await b.evaluate<[number, string][]>('window.observer.disconnect(); window.samples')
      console.log({idle, active: [...new Set(samples.map(s => JSON.stringify(s)))], delta: await b.evaluate<number>(anchor) - before})
      assert.ok(samples.some(([height, content]) => Math.abs(height - idle) <= 1 && content === 'none'))
      if (reading) assert.ok(Math.abs(await b.evaluate<number>(anchor) - before) <= 1)
    }
    if (!viewport.phone && !reduced) {
      const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
      const {x,y} = await b.evaluate<{x:number,y:number}>(`(()=>{
        const box = document.querySelector('[data-transcript-scroller]').getBoundingClientRect()
        return {x:box.left+box.width/2,y:box.top+box.height/2}
      })()`)
      const wheel = (deltaY:number) => b.call('Input.dispatchMouseEvent', {type:'mouseWheel', x,y,deltaX:0,deltaY})
      await b.evaluate(`window.view = document.querySelector('[data-transcript-scroller]');
        window.measure = () => [view.scrollHeight-view.clientHeight-view.scrollTop,
          document.querySelector('[data-transcript-answer]').getBoundingClientRect().top,
          !!document.querySelector('[data-transcript-to-end][data-shown]')]; true`)
      const measure = () => b.evaluate<[number,number,boolean]>('measure()')
      const bottom = async () => { await wheel(3000); await b.wait('measure()[0] <= 1'); await pause(400) }
      await bottom()
      await b.evaluate(`window.trace=[]; window.tick=()=>{trace.push(measure());window.frame=requestAnimationFrame(tick)}; tick();true`)
      for (let i=0; i<8; i++) { await wheel(-4); await pause(40) }
      await pause(350)
      const frames = await b.evaluate<number[][]>('cancelAnimationFrame(frame);trace')
      console.log('upward', JSON.stringify(frames.filter((v,i)=>!i || v[1]!==frames[i-1][1])))
      await bottom()
      await b.evaluate(`window.trace=[]; tick(); true`)
      await wheel(-4)
      await b.wait("measure()[0]===4")
      const incoming = server.host.root(async root => {
        const control = await root.get(SessionControl, {session})
        await control.send({text:'Check the trail.', author:{kind:'plugin',plugin:'tk.maui',name:'Field notes'}, requestId:'trail'},root)
      },ctx)
      for (let i=1;i<20;i++) {await wheel(-4); await pause(42)}
      await incoming
      await b.wait(`document.body.innerText.includes('Bridge ahead.') && !document.querySelector('[data-transcript-working]')`)
      await pause(400)
      const stream = await b.evaluate<number[][]>('cancelAnimationFrame(frame);trace')
      console.log('stream',JSON.stringify(stream.filter((v,i)=>!i || v[0]!==stream[i-1][0])))
      assert.ok(stream.every((f,i)=>!i || f[1]>=stream[i-1][1]-1))
      assert.ok(Math.abs(stream.at(-1)![1]-stream[0][1]-80)<=1)
      const results = []
      for (const gap of [19,20,21]) {
        await bottom(); await wheel(-gap); await pause(400)
        const before = await measure()
        await server.host.root(async root => {
          const control = await root.get(SessionControl, {session})
          await control.send({text: 'Add marker '+gap, author: {kind:'plugin', plugin:'tk.maui', name:'Field notes'}, requestId:'marker-'+gap}, root)
        }, ctx)
        await b.wait(`document.body.innerText.includes('Marker ${gap}.') && !document.querySelector('[data-transcript-working]')`)
        await pause(450)
        const after = await measure()
        console.log('incoming', gap, before, after)
        results.push(before[0] === gap && (gap<=20 ? after[0]<=1 : after[2] && Math.abs(after[1]-before[1])<=1))
      }
      const before = await measure()
      await send('Finish the walk.')
      await b.wait(`document.body.innerText.includes('Finished.') && !document.querySelector('[data-transcript-working]')`)
      await pause(550)
      const after = await measure()
      console.log('local send',before,after)
      await bottom()
      for (let i=0; i<36; i++) {
        await server.host.root(async root => {
          const control = await root.get(SessionControl, {session})
          await control.send({text: 'Continue '+i, author:{kind:'plugin',plugin:'tk.maui',name:'Field notes'},requestId:'walk-'+i},root)
        },ctx)
        await b.wait(`document.body.innerText.includes('Checkpoint ${i}.') && !document.querySelector('[data-transcript-working]')`)
      }
      await page.open(`/w/${pi}/${session}?app=pi.coding.app`)
      await b.wait(`document.body.innerText.includes("Checkpoint 35.")`)
      await b.evaluate(`window.view=document.querySelector("[data-transcript-scroller]");true`)
      await pause(600)
      console.log('mixed',await b.evaluate(`[
        view.querySelectorAll('button[data-transcript-activity]').length,
        [...view.querySelectorAll('*')].filter(el=>el.scrollWidth>el.clientWidth+10 && ['auto','scroll'].includes(getComputedStyle(el).overflowX)).map(el=>el.tagName)
      ]`))
      await b.evaluate(`window.deltas=[];window.prev=null;window.stalls=[];window.track=(t)=>{
        if(prev) stalls.push(t-prev.t)
        const bounds=view.getBoundingClientRect()
        const rows=[...view.querySelectorAll('[data-row-key]')]
        const mid=rows.find(r=>r.getBoundingClientRect().bottom>bounds.top+bounds.height/2)
        const dy=prev?.row?.isConnected ? prev.row.getBoundingClientRect().top-prev.y : null
        if (dy || !prev || prev.h!==view.scrollHeight) deltas.push([dy,view.scrollTop,view.scrollHeight,rows.length])
        prev={t,row:mid,y:mid?.getBoundingClientRect().top,h:view.scrollHeight}
        window.frame=requestAnimationFrame(track)
      }; requestAnimationFrame(track); true`)
      await pause(100)
      for(let i=0;i<26;i++){await wheel(-320);await pause(45)}
      await pause(500)
      const path = await b.evaluate<number[][]>('cancelAnimationFrame(frame);deltas')
      console.log('history',JSON.stringify(path),await b.evaluate('Math.max(...stalls)'))
      await b.screenshot('../scroll-evidence/reading.png')
      const shot = async (i:number) => b.screenshot('../scroll-frames/'+String(i).padStart(3,'0')+'.png')
      for (let i=0; i<40; i++) {
        if (i<18) await wheel(-65)
        if (i===24) await b.click(await b.evaluate<boolean>('!!document.querySelector("[data-maui-to-end]")') ? '[data-maui-to-end]' : '[data-transcript-to-end][data-shown] button')
        await pause(38)
        await shot(i)
      }
      await page.open(`/w/${pi}/${session}?app=pi.coding.app`)
      await b.wait(`document.body.innerText.includes("Checkpoint 35.")`)
      await pause(650)
      await b.evaluate(`window.view=document.querySelector("[data-transcript-scroller]");true`)
      const target = await b.evaluate<{x:number,y:number}|null>(`(()=>{
        const bounds=view.getBoundingClientRect()
        for(const el of view.querySelectorAll('*')) {
          const r=el.getBoundingClientRect()
          if(r.top>bounds.top && r.bottom<bounds.bottom && el.scrollWidth>el.clientWidth+10 && ['auto','scroll'].includes(getComputedStyle(el).overflowX)) return {x:r.left+20,y:r.top+r.height/2}
        }
        return null
      })()`)
      if (target) {
        const start=await b.evaluate<number>('view.scrollTop')
        await b.call('Input.dispatchMouseEvent',{type:'mouseWheel',...target,deltaX:0,deltaY:-120})
        await pause(500)
        console.log('nested',start-await b.evaluate<number>('view.scrollTop'))
      }
      const button = await b.evaluate<{x:number,y:number}|null>(`(()=>{
        const bounds=view.getBoundingClientRect()
        for(const el of view.querySelectorAll('button[data-transcript-activity]')) {
          const r=el.getBoundingClientRect()
          if(r.top>bounds.top && r.bottom<bounds.bottom) {window.line=el;return {x:r.left+20,y:r.top+r.height/2}}
        }
        return null
      })()`)
      if(button){
        const pos=await b.evaluate<number>('line.getBoundingClientRect().top')
        await b.call('Input.dispatchMouseEvent',{type:'mousePressed',...button,button:'left',clickCount:1})
        await b.call('Input.dispatchMouseEvent',{type:'mouseReleased',...button,button:'left',clickCount:1})
        await pause(700)
        console.log('expanded',pos,await b.evaluate('[line.getBoundingClientRect().top,line.getAttribute("aria-expanded"),!!document.querySelector("[data-transcript-steps]")]'))
      }
      const other = await server.host.root(async root => {
        const things = await root.get(Things,{})
        return (await makeWorkspace(things,SessionWorkspace,{workspace:pi,name:'Trail maps',input:{},by:{kind:'person',person:page.as.person}},root)).workspace
      },ctx)
      await page.open(`/w/${pi}/${other}?app=pi.coding.app`)
      await b.wait(`!!document.querySelector('[data-composer-field]')`)
      await page.open(`/w/${pi}/${session}?app=pi.coding.app`)
      await b.wait(`document.body.innerText.includes('Checkpoint 35.')`)
      await pause(650)
      await b.evaluate(`window.view=document.querySelector("[data-transcript-scroller]");true`)
      console.log('switch',await b.evaluate('view.scrollHeight-view.clientHeight-view.scrollTop'))
      const first = await b.evaluate<number>('view.scrollTop')
      const edge = await b.evaluate<number>('view.querySelectorAll("[data-row-key]")[4].getBoundingClientRect().top')
      await b.evaluate('window.item=view.querySelectorAll("[data-row-key]")[4];true')
      await wheel(-first)
      await pause(550)
      console.log('fling',first,edge,await b.evaluate('[item.getBoundingClientRect().top,view.scrollTop,view.scrollHeight,view.querySelectorAll("[data-row-key]").length]'))
      assert.ok(path.some(v=>v[3]>path[0][3]))
      assert.ok(path.every(v=>v[0]>=-2 && v[0]<=322))
      assert.ok(frames.every((f,i)=>!i || f[1]>=frames[i-1][1]-1))
      assert.ok(Math.abs(frames.at(-1)![1]-frames[0][1]-32)<=1)
      assert.deepEqual(results,[true,true,true])
      assert.ok(after[2] && Math.abs(before[1]-after[1])<=1)
    }
    assert.deepEqual(server.errors, [])
    assert.deepEqual(b.errors, [])
  })

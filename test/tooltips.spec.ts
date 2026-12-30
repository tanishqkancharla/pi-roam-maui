import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/pi-roam/v1'
import { makeWorkspace, Things } from '@earendil-works/pi-roam/v1/server'
import { SessionWorkspace } from '@earendil-works/pi-roam/v1/sessions'
import { DESKTOP, openPage, owner } from '@earendil-works/pi-roam/v1/testing'

test('Tooltip timing on attachment and rail controls', async t => {
  const page = await openPage({
    plugins: [fileURLToPath(new URL('..', import.meta.url))],
    as: owner, viewport: DESKTOP, ownServer: 'attachment draft',
  }, ctx)
  t.after(() => page.close(ctx))
  const { browser: b, server } = page
  const pi = await server.host.root(async root => {
    const things = await root.get(Things, {})
    const workspace = await things.pi({}, root)
    await makeWorkspace(things, SessionWorkspace, {
      workspace, name: 'Field notes', input: {}, by: { kind: 'person', person: page.as.person },
    }, root)
    return workspace
  }, ctx)
  await page.open(`/w/${pi}?app=pi.coding.app`)
  assert.deepEqual(server.errors, [])
  await b.click('[data-coding-item-of="session"] a')
  const editor = '[data-coding-session] [data-composer-field] [contenteditable=true]'
  await b.type(editor, 'Keep this caption')
  await b.evaluate(`(async () => {
    const target = document.querySelector('${editor}')
    const transfer = new DataTransfer()
    const image = await new Promise(resolve => document.createElement('canvas').toBlob(resolve))
    transfer.items.add(new File([image], 'garden.png', {type: 'image/png'}))
    for (const event of ['dragover', 'drop']) {
      target.dispatchEvent(new DragEvent(event, {bubbles:true, cancelable:true, dataTransfer:transfer}))
    }
  })()`)
  await b.wait(`!!document.querySelector('button[aria-label="Mention garden.png"]')`)

  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
  const move = (x: number, y: number) => b.call('Input.dispatchMouseEvent', {type:'mouseMoved', x, y})
  await pause(400)
  for (const [target, tip] of [
    ['button[data-maui-tip][data-name="garden.png"]', '[data-maui-tip-popup]'],
    ['[data-coding-pi-settings]', '[data-coding-tip]'],
  ]) {
    const {x,y} = await b.evaluate<{x:number,y:number}>(`(() => {
      const box = document.querySelector('${target}').getBoundingClientRect()
      return {x:box.x + box.width/2, y:box.y + box.height/2}
    })()`)
    const visible = `[...document.querySelectorAll('${tip}')].some(el =>
      el.checkVisibility({visibilityProperty:true, opacityProperty:true}))`
    const leave = () => move(600, 290)
    await move(x,y)
    await pause(650)
    assert.equal(await b.evaluate(visible), false, target)
    await leave()
    await pause(550)
    assert.equal(await b.evaluate(visible), false, 'cancel ' + target)

    const start = performance.now()
    await move(x,y)
    await pause(850)
    assert.equal(await b.evaluate(visible), false, 'early ' + target)
    await b.wait(visible)
    const elapsed = performance.now() - start
    t.diagnostic(target + ' visible after ' + Math.round(elapsed) + ' ms')
    assert.ok(elapsed >= 980 && elapsed < 1500)
    await leave()
    await pause(350)

    // Tab back to the control using the browser's real keyboard modality.
    await b.evaluate(`document.querySelector('${target}').focus()`)
    const tab = async (modifiers: number) => {
      for (const type of ['keyDown','keyUp'])
        await b.call('Input.dispatchKeyEvent', {type, key:'Tab', code:'Tab', windowsVirtualKeyCode:9, modifiers})
    }
    await tab(0)
    await pause(250)
    await tab(8)
    await pause(200)
    assert.equal(await b.evaluate(`document.activeElement.matches('${target}:focus-visible')`), true, target)
    assert.equal(await b.evaluate(visible), true, 'keyboard ' + target)
    await b.evaluate('document.activeElement.blur()')
    await pause(250)

    // Optional post-release capture of the rail's real hover state.
    if (process.env.QA_FRAMES && tip === '[data-coding-tip]') {
      const { writeFile } = await import('node:fs/promises')
      const start = performance.now()
      for (let i = 1; i <= 26; i++) {
        await pause(Math.max(0, start + (i - 1) * 100 - performance.now()))
        if (i === 5) await move(x,y)
        if (i === 24) await leave()
        const {data} = await b.call('Page.captureScreenshot', { format:'png',
          clip:{x:0, y:Math.max(0, Math.floor(y)-190), width:380, height:220, scale:1}
        }) as {data:string}
        await writeFile(process.env.QA_FRAMES + '/' + String(i).padStart(4,'0') + '.png', Buffer.from(data,'base64'))
      }
    }
  }
  assert.deepEqual(b.errors, [])
  assert.deepEqual(server.errors, [])
})

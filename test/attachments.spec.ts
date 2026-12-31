import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/pi-roam/v1'
import { makeWorkspace, Things } from '@earendil-works/pi-roam/v1/server'
import { SessionWorkspace } from '@earendil-works/pi-roam/v1/sessions'
import { DESKTOP, openPage, owner } from '@earendil-works/pi-roam/v1/testing'

// Use browser hit testing: tapping the edge should not require hitting text.
async function pressBlank(b: Awaited<ReturnType<typeof openPage>>['browser'], editor: string, phone: boolean) {
  await b.wait(`!!document.querySelector('${editor}')`)
  const focused = `document.activeElement === document.querySelector('${editor}')`
  await b.evaluate(`document.querySelector('${editor}').blur()`)
  // Separate the two taps and let the viewport settle after keyboard dismissal.
  if (phone) await new Promise(resolve => setTimeout(resolve, 450))
  const { x, y } = await b.evaluate<{x:number, y:number}>(`(() => {
    const input = document.querySelector('${editor}')
    const box = input.closest('[data-composer-field]').getBoundingClientRect()
    return { x: Math.round(box.left + box.width / 2), y: Math.floor(box.bottom - 1) }
  })()`)
  assert.equal(await b.evaluate(focused), false)
  assert.equal(await b.evaluate(`!!document.elementFromPoint(${x},${y})?.closest('[data-composer-field]')`), true)
  await b.evaluate(`{
    window.hits = []
    for(const type of ['touchstart','touchend','pointerdown','mousedown','click','focusin','focusout']) document.addEventListener(type,e=>window.hits.push([type,e.target.outerHTML.slice(0,120)]),{capture:true,once:true})
  }`)
  if (phone) {
    await b.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    await b.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  } else {
    for (const type of ['mousePressed', 'mouseReleased'])
      await b.call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
  }
  for (let i = 0; i < 25; i++) {
    if (await b.evaluate(focused)) return
    await new Promise(resolve => setTimeout(resolve, 40))
  }
  assert.fail(await b.evaluate(`JSON.stringify({hits:window.hits,x:${x}, y:${y}, target:document.elementFromPoint(${x},${y})?.outerHTML.slice(0,120), active:document.activeElement.tagName})`))
}

test('removing a draft image preserves the caption', async t => {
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
  await pressBlank(b, editor, false)
  await b.call('Input.insertText', { text: 'Keep this caption' })
  await b.evaluate(`getSelection().modify('extend','backward','word')`)
  await b.wait(`getSelection().toString() === 'caption'`)
  await pressBlank(b, editor, false)
  assert.equal(await b.evaluate(`getSelection().toString()`), 'caption')
  const fieldStyle = `getComputedStyle(document.querySelector('[data-composer-field]'))`
  assert.equal(await b.evaluate(`${fieldStyle}.borderWidth`), '0px', 'no rim outside the inset hairline')
  const shadow = await b.evaluate(`${fieldStyle}.boxShadow`)
  assert.equal(shadow.match(/inset/g)?.length, 1)
  assert.match(shadow, /0px 0px 0px 1px/)
  const edge = await b.evaluate(`(() => {
    const probe = document.createElement('span')
    probe.style.color = 'var(--maui-outline)'
    document.querySelector('[data-composer-field]').append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  })()`)
  assert.ok(shadow.includes(edge + ' 0px 0px 0px 1px inset'), 'full Maui secondary border color')
  await b.evaluate(`(async () => {
    const target = document.querySelector('${editor}')
    const transfer = new DataTransfer()
    const image = await new Promise(resolve => document.createElement('canvas').toBlob(resolve))
    transfer.items.add(new File([image], 'garden.png', {type: 'image/png'}))
    for (const event of ['dragover', 'drop']) {
      target.dispatchEvent(new DragEvent(event, {bubbles:true, cancelable:true, dataTransfer:transfer}))
    }
  })()`)
  const remove = 'button[aria-label="Remove garden.png"]'
  await b.wait(`!!document.querySelector('button[aria-label="Mention garden.png"]')`)

  await b.click(remove)

  await b.wait(`!document.querySelector('${remove}')`)
  assert.equal(await b.evaluate(`document.querySelector('${editor}').innerText.trim()`), 'Keep this caption')
  assert.deepEqual(b.errors, [])
  assert.deepEqual(server.errors, [])
})

test('installed iPhone chat follows page pan above the keyboard accessory bar', async t => {
  const page = await openPage({
    plugins: [fileURLToPath(new URL('..', import.meta.url))],
    as: owner, viewport: { width: 402, height: 874, phone: true }, ownServer: 'phone draft',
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
  await b.call('Page.addScriptToEvaluateOnNewDocument', {
    source: `Object.defineProperty(navigator,'standalone',{value:true})`,
  })
  await page.open(`/w/${workspace}/${session}?app=pi.coding.app`)
  const field = '[data-main-foot] [data-composer-field]'
  await pressBlank(b, `${field} [contenteditable=true]`, true)
  await b.call('Input.insertText', { text: 'Check the train times' })
  const controls = `(() => {
    const root = document.querySelector('${field}')
    const box = root.getBoundingClientRect()
    const plus = root.querySelector('[data-composer-attach]').getBoundingClientRect()
    const send = root.querySelector('[data-composer-send]').getBoundingClientRect()
    const prompt = root.querySelector('[role=presentation]').getBoundingClientRect()
    return [plus.left - box.left, box.right - send.right, box.bottom - plus.bottom,
      box.bottom - send.bottom, box.height, prompt.left - box.left]
  })()`
  // The touch press briefly scales the field. Measure after it settles.
  await b.wait(`(${controls})[4] === 48`)
  assert.deepEqual(await b.evaluate(controls), [6, 6, 6, 6, 48, 48])
  // Simulate an overlay keyboard, then the separate document pan caused by focus.
  // The OS owns the first 10px between the web view and its rounded accessory bar.
  await b.evaluate(`{
    document.documentElement.style.setProperty('--safe-area-inset-bottom','34px')
    Object.defineProperty(visualViewport,'height',{configurable:true,value:478})
    visualViewport.dispatchEvent(new Event('resize'))
  }`)
  const gap = `visualViewport.pageTop + visualViewport.height + 10 -
    (document.querySelector('${field}').getBoundingClientRect().bottom + scrollY)`
  await b.wait(`Math.abs((${gap}) - 16) < 1`)
  await b.evaluate(`{
    Object.defineProperty(visualViewport,'pageTop',{configurable:true,value:34})
    window.dispatchEvent(new Event('scroll'))
  }`)
  await b.wait(`Math.abs((${gap}) - 16) < 1`)
  await b.evaluate(`{
    delete visualViewport.pageTop
    Object.defineProperty(screen,'width',{configurable:true,value:innerWidth})
    Object.defineProperty(screen,'height',{configurable:true,value:874})
    window.originalHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight')
    Object.defineProperty(window,'innerHeight',{configurable:true,value:478})
    window.dispatchEvent(new Event('resize'))
  }`)
  await b.wait(`Math.abs((${gap}) - 16) < 1`)
  await b.call('Input.insertText', { text: ' and book the early train home.' })
  const wrapped = await b.evaluate(controls)
  assert.deepEqual(wrapped.slice(0, 4), [6, 6, 6, 6])
  assert.ok(wrapped[4] > 48)
  assert.equal(wrapped[5], 6)
  await b.wait(`Math.abs((${gap}) - 16) < 1`)
  await b.evaluate(`{
    Object.defineProperty(window, 'innerHeight', window.originalHeight)
    delete window.originalHeight
    delete screen.height
    delete screen.width
    delete visualViewport.height
    visualViewport.dispatchEvent(new Event('resize'))
  }`)
  await b.wait(`Math.abs(innerHeight - document.querySelector('[data-main-foot]').getBoundingClientRect().bottom) < 1`)
  await pressBlank(b, `${field} [contenteditable=true]`, true)
  assert.equal(await b.evaluate(`document.querySelector('${field} [contenteditable=true]').innerText.trim()`), 'Check the train times and book the early train home.')
  assert.deepEqual(b.errors, [])
  assert.deepEqual(server.errors, [])
})

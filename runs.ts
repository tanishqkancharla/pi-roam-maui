import { watchHistory, watchNearEnd, watchSteps } from "./history.ts";

// Group only consecutive settled activity summaries. Keep Pi's original buttons
// mounted so every run still opens its own Steps view, with the correct target.
const activity = '[data-transcript-activity]';
const scope = '[data-transcript-scroller] [data-selectable]';
type Run = { row: HTMLElement; line: HTMLElement; steps: number; words: string; time: string };
function readRun(row: HTMLElement): Run | undefined {
  const line = row.querySelector<HTMLElement>(activity);
  if (!line || line.querySelector('[data-transcript-working]') || line.parentElement?.hasAttribute('data-active')) return;
  const item = line.querySelector('[class*="ticker-module_item__"]:last-child') ?? line.querySelector('[data-current]');
  if (!item || item.querySelector('[data-semantic="negative"]')) return;
  const match = item.textContent?.trim().match(/^(.*?),?\s+(\d+) steps?$/);
  if (!match) return;
  const time = line.querySelector('[class*="ticker-module_end__"] > span')?.textContent?.trim() ?? '';
  return {row, line, words: match[1]!, steps: Number(match[2]), time};
}
function summarize(batch: Run[]) {
  const steps = batch.reduce((n,r) => n+r.steps,0);
  let scripts = 0, commands = 0;
  const others = new Set<string>();
  for (const run of batch) {
    for (const part of run.words.split(', ')) {
      const m = part.match(/^ran (a|\d+) (script|command)s?$/i);
      if (!m) { others.add(part); continue; }
      const count = m[1] === 'a' ? 1 : Number(m[1]);
      if (m[2] === 'script') scripts += count;
      else commands += count;
    }
  }
  const actions = [];
  if (scripts) actions.push(scripts === 1 ? 'a script' : `${scripts} scripts`);
  if (commands) actions.push(commands === 1 ? 'a command' : `${commands} commands`);
  const labels = actions.length ? [`Ran ${actions.join(' and ')}`] : [];
  // Don't guess quantities for tools with their own custom summary grammar.
  if (others.size && !labels.length) return `${steps} steps`;
  if (others.size) labels.push('other tools');
  return [...labels,`${steps} steps`].join(' · ');
}
type Group = { summary: HTMLElement; runs: Run[] };
function reset(group: Group) {
  group.summary.remove();
  for (const run of group.runs) delete run.row.dataset.mauiRun;
}
function aggregate(batch: Run[]): Group {
  const summary = document.createElement('div');
  summary.dataset.mauiSummary = '';
  const label = document.createElement('span');
  label.textContent = summarize(batch);
  const links = document.createElement('span');
  links.dataset.mauiTimes = '';
  batch.forEach(({line,time,steps},i) => {
    if (!line.matches('button')) return;
    const link = document.createElement('button');
    link.type = 'button';
    link.textContent = time || `#${i+1}`;
    link.dataset.mauiTip = `Run ${i+1}: ${steps} ${steps===1?'step':'steps'}${time?' · '+time:''}`;
    link.setAttribute('aria-label', `Open steps for ${link.dataset.mauiTip}`);
    link.onclick = () => line.click();
    links.append(link);
  });
  summary.append(label,links);
  batch[0]!.row.prepend(summary);
  for (const run of batch) run.row.dataset.mauiRun = '';
  return {summary,runs:batch};
}
// Collapsing adjacent runs can clamp scrollTop to a shorter list. If the
// dock mounts before the browser delivers that scroll event, PlainList
// would interpret the old clamp as the reader scrolling up. Only repair
// that exact clamp, never a restored position or a user scroll.
function following(view: HTMLElement) {
  return !view.matches('[data-reversed],[data-restoring],[data-scroll-wanted]') &&
    !view.parentElement?.querySelector('[data-transcript-to-end][data-shown]');
}
function preserveEnd(view: HTMLElement, before: number, signal: AbortSignal) {
  const clamp = view.scrollTop;
  if (clamp >= before || Math.abs(clamp + view.clientHeight - view.scrollHeight) > 1) return;
  const onScroll = () => {
    if (view.scrollTop === clamp && clamp + view.clientHeight < view.scrollHeight && following(view)) {
      view.scrollTop = view.scrollHeight;
    }
  };
  view.addEventListener('scroll', onScroll, { once: true, capture: true, signal });
  requestAnimationFrame(() => requestAnimationFrame(() => view.removeEventListener('scroll', onScroll, true)));
}
// A streaming row may be removed and replaced between paints. The browser
// clamps scrollTop while the list is short. If it regains exactly its old
// height, ResizeObserver sees nothing, and PlainList mistakes the queued
// clamp event for an upward scroll. Only repair that first event, before
// PlainList receives it. Never take ownership from an actual reader.
function watchTail(signal: AbortSignal) {
  const ends = new WeakMap<Element, number>();
  const replaced = new WeakMap<Element, number>();
  const options = { capture: true, passive: true, signal };
  let handsOff = 0;
  function input() { handsOff = performance.now() + 350; }
  for (const type of ['pointerdown','pointerup','touchstart','touchend','wheel','keydown','focusin']) {
    document.addEventListener(type, input, options);
  }
  document.addEventListener('scroll', event => {
    const view = event.target;
    if (!(view instanceof HTMLElement) || !view.hasAttribute('data-transcript-scroller')) return;
    const last = ends.get(view);
    const changed = replaced.get(view);
    ends.delete(view);
    replaced.delete(view);
    const now = performance.now();
    if (view.matches('[data-reversed],[data-restoring],[data-scroll-wanted]')) return;
    const top = view.scrollTop;
    const end = view.scrollHeight - view.clientHeight;
    if (Math.abs(top - end) <= 1) ends.set(view, end);
    else if (now < handsOff) handsOff = now + 200;
    else if (last !== undefined && changed !== undefined && now - changed < 100 &&
      top >= 0 && top < last - 1 && end >= last - 1 && following(view) &&
      !view.matches(':active,:focus-within') && document.getSelection()?.isCollapsed !== false) {
      view.scrollTop = end;
      ends.set(view, end);
    }
  }, options);
  return (record: MutationRecord) => {
    const parent = record.type === 'characterData' ? record.target.parentElement : record.target;
    if (!(parent instanceof Element)) return;
    if (record.type === 'childList' && !record.removedNodes.length &&
      !(record.addedNodes[0] instanceof Element && record.addedNodes[0].hasAttribute('data-maui-message'))) return;
    // Ignore pagination, toolbar updates and ordinary token appends.
    if (parent.hasAttribute('data-selectable') ? record.nextSibling !== null :
      !parent.closest('[data-selectable] > :last-child,[data-selectable] > :nth-last-child(2)')) return;
    const view = parent.closest('[data-transcript-scroller]');
    if (view && ends.has(view)) replaced.set(view, performance.now());
  };
}
export function groupRuns() {
  const lifetime = new AbortController();
  watchNearEnd(lifetime.signal);
  watchSteps(lifetime.signal);
  const historyChange = watchHistory(lifetime.signal);
  const tailChange = watchTail(lifetime.signal);
  // A second batch can arrive before the first roll settles. Elanor then
  // clears its inline transition to catch up. Keep only an already rolling
  // track moving until it lands, never animate initial placement or gestures.
  const rolling = new Set<HTMLElement>();
  function release(track: HTMLElement) {
    rolling.delete(track);
    delete track.dataset.mauiRolling;
  }
  function roll(event: TransitionEvent) {
    const track = event.target;
    if (event.propertyName !== 'transform' || !(track instanceof HTMLElement)) return;
    if (event.type === 'transitionrun') {
      if (track.style.transition && track.matches('[data-transcript-activity][data-active] [class*="ticker-module_track__"]')) {
        rolling.add(track);
        track.dataset.mauiRolling = '';
      }
    } else if (rolling.has(track)) {
      if (event.type === 'transitioncancel' && track.getAnimations().some(a => a instanceof CSSTransition && a.transitionProperty === 'transform')) return;
      release(track);
    }
  }
  const options = { capture: true, signal: lifetime.signal };
  for (const type of ['transitionrun','transitionend','transitioncancel'] as const) document.addEventListener(type, roll, options);
  for (const type of ['pointerdown','wheel','keydown'] as const) document.addEventListener(type, event => {
    if (!rolling.size || !(event.target instanceof Element)) return;
    const line = event.target.closest('[data-transcript-activity]');
    if (line) for (const track of rolling) if (line.contains(track)) release(track);
  }, { ...options, passive: true });
  const groups = new Map<HTMLElement, Group>();
  function update() {
    for (const track of rolling) if (!track.isConnected) release(track);
    const next = new Map<HTMLElement, Run[]>();
    const ends = new Map<HTMLElement, number>();
    function remember(first: HTMLElement) {
      const view = first.closest<HTMLElement>('[data-transcript-scroller]');
      if (view && !ends.has(view) && following(view) && Math.abs(view.scrollTop + view.clientHeight - view.scrollHeight) <= 1) {
        ends.set(view, view.scrollTop);
      }
    }
    for (const list of document.querySelectorAll(scope)) {
      let batch: Run[] = [];
      for (const row of list.querySelectorAll<HTMLElement>(':scope > [data-row-key]')) {
        const run = readRun(row);
        if (!run) { batch = []; continue; }
        batch.push(run);
        if (batch.length === 2) next.set(batch[0]!.row, batch);
      }
    }
    for (const [first, group] of groups) {
      const batch = next.get(first);
      if (batch && group.summary.isConnected && group.runs.length === batch.length && group.runs.every((r,i) => {
        const b = batch[i];
        return b && r.line === b.line && r.words === b.words && r.steps === b.steps && r.time === b.time;
      })) continue;
      remember(first);
      reset(group);
      groups.delete(first);
    }
    for (const [first,batch] of next) if (!groups.has(first)) {
      remember(first);
      groups.set(first,aggregate(batch));
    }
    for (const [view, before] of ends) preserveEnd(view, before, lifetime.signal);
  }
  const observer = new MutationObserver(records => {
    for (const record of records) {
      historyChange?.(record);
      tailChange(record);
    }
    for (const r of records) {
      if (r.type === 'attributes') {
        if (r.attributeName === 'style' || r.attributeName === 'data-maui-preview') continue;
        const target = r.target as Element;
        // A moving ticker's current item isn't a settled run. Only the
        // active → settled boundary or a hidden Apply card affects groups.
        if (r.attributeName === 'data-active') {
          if (!target.matches('[data-transcript-activity]')) continue;
        } else continue;
      } else {
        if (r.target instanceof Element && r.target.closest('[data-transcript-activity][data-active]')) continue;
        if (![...r.addedNodes,...r.removedNodes].some(n => n instanceof Element &&
          (n.matches('[data-row-key],[data-transcript-activity],[data-transcript-working],[data-selectable]') ||
           n.querySelector('[data-row-key],[data-transcript-activity]')))) continue;
      }
      // Group in the same mutation batch, before PlainList paints and pins.
      update();
      break;
    }
  });
  observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributeFilter:['data-active','data-status','data-maui-preview','style']});
  update();
  return () => { lifetime.abort(); observer.disconnect(); rolling.forEach(release); groups.forEach(reset); };
}

// A fast fling can hit zero between PlainList scheduling and committing an
// earlier page. Chromium then skips anchoring, and PlainList's one-pixel
// nudge comes too late. Repair only that missed prepend, before paint.
export function watchHistory(signal: AbortSignal) {
  if (!CSS.supports('overflow-anchor', 'auto')) return;
  const marks = new WeakMap<HTMLElement, { row: HTMLElement; y: number; height: number }>();
  const skip = '[data-reversed],[data-restoring],[data-scroll-wanted]';
  function remember(view: HTMLElement) {
    marks.delete(view);
    if (view.matches(skip) || view.scrollTop > 4 * view.clientHeight || view.scrollTop < 0 ||
        view.scrollHeight - view.clientHeight - view.scrollTop <= 1) return;
    // The edge itself stays put; its immediate successor may be re-keyed.
    const row = view.firstElementChild?.children[3];
    if (row instanceof HTMLElement && row.hasAttribute('data-row-key')) {
      marks.set(view, { row, y: row.offsetTop, height: view.scrollHeight });
    }
  }
  document.addEventListener('scroll', event => {
    const view = event.target;
    if (view instanceof HTMLElement && view.hasAttribute('data-transcript-scroller')) remember(view);
  }, { capture: true, passive: true, signal });
  return (record: MutationRecord) => {
    const list = record.target;
    if (record.type !== 'childList' || !(list instanceof HTMLElement) || !list.hasAttribute('data-selectable') ||
        !record.nextSibling || !record.addedNodes.length) return;
    const view = list.parentElement;
    if (!view) return;
    const mark = marks.get(view);
    if (!mark) return;
    marks.delete(view);
    if (view.matches(skip) || !view.isConnected || !view.clientHeight || mark.row.parentElement !== list ||
        !(record.addedNodes[0]!.compareDocumentPosition(mark.row) & Node.DOCUMENT_POSITION_FOLLOWING)) return;
    const top = view.scrollTop;
    if (top < 0 || top > 1) return; // native anchoring already worked, or the reader moved on
    const growth = mark.row.offsetTop - mark.y;
    if (growth > 1 && Math.abs(view.scrollHeight - mark.height - growth) <= 2) view.scrollTop = top + growth;
  };
}

// PlainList releases follow on the first upward pixel. Only reclaim its
// native follow mode when content grows after a near-end gesture settled.
// Never round individual wheel steps back to the end.
export function watchNearEnd(signal: AbortSignal) {
  const options = {capture: true, passive: true, signal};
  const marks = new WeakMap<Element, {height: number; top: number; time: number}>();
  const observer = new ResizeObserver(entries => {
    for (const {target} of entries) {
      const mark = marks.get(target);
      const view = target.parentElement;
      if (mark && view?.isConnected && view.scrollHeight === mark.height) continue;
      observer.unobserve(target);
      marks.delete(target);
      if (!mark || !view?.isConnected || performance.now() - mark.time < 180 || view.scrollHeight < mark.height ||
          view.scrollTop !== mark.top || !view.clientHeight || view.matches('[data-restoring],[data-scroll-wanted],:active')) continue;
      view.parentElement?.querySelector<HTMLButtonElement>('[data-transcript-to-end][data-shown] button')?.click();
    }
  });
  signal.addEventListener('abort', () => observer.disconnect(), {once:true});
  document.addEventListener('scroll', event => {
    const view = event.target;
    if (!(view instanceof HTMLElement) || !view.matches('[data-coding-session] [data-transcript-scroller]')) return;
    const rows = view.firstElementChild;
    if (!rows) return;
    const end = view.hasAttribute('data-reversed') ? 0 : view.scrollHeight - view.clientHeight;
    const gap = end - view.scrollTop;
    if (gap > 0 && gap <= 20 && !view.matches('[data-restoring],[data-scroll-wanted]')) {
      marks.set(rows, {height:view.scrollHeight, top:view.scrollTop, time:performance.now()});
      observer.observe(rows);
    } else if (marks.delete(rows)) observer.unobserve(rows);
  }, options);
  for (const type of ['wheel','touchstart','pointerdown']) document.addEventListener(type, event => {
    const rows = event.target instanceof Element && event.target.closest('[data-transcript-scroller]')?.firstElementChild;
    if (rows && marks.delete(rows)) observer.unobserve(rows);
  }, options);
}

// Opening Steps can reparent the pane. Chromium keeps the row nodes but
// resets the connected scroller to zero. Keep the clicked line in place
// only on that first split, never during a subsequent reader gesture.
export function watchSteps(signal: AbortSignal) {
  const options = {capture: true, passive: true, signal};
  let pending: ResizeObserver | undefined;
  let timer: number | undefined;
  function stop() {
    pending?.disconnect();
    pending = undefined;
    clearTimeout(timer);
  }
  signal.addEventListener('abort', stop, {once:true});
  for (const type of ['wheel','pointerdown','keydown','touchstart']) document.addEventListener(type, stop, options);
  document.addEventListener('click', event => {
    stop();
    const line = event.target instanceof Element ? event.target.closest<HTMLElement>('button[data-transcript-activity][aria-expanded="false"]') : null;
    const view = line?.closest<HTMLElement>('[data-coding-session] [data-transcript-scroller]');
    if (!line || !view || view.scrollTop <= 1 || view.scrollHeight - view.clientHeight - view.scrollTop <= 20) return;
    const width = view.clientWidth;
    const y = line.getBoundingClientRect().top - view.getBoundingClientRect().top;
    pending = new ResizeObserver(() => {
      if (view.clientWidth === width) return;
      stop();
      if (!line.isConnected || !view.contains(line) || !view.clientWidth || view.clientWidth >= width ||
          view.scrollTop !== 0 || view.matches('[data-restoring],[data-scroll-wanted]') ||
          line.getAttribute('aria-expanded') !== 'true') return;
      view.scrollTop = line.getBoundingClientRect().top - view.getBoundingClientRect().top - y;
    });
    pending.observe(view);
    timer = window.setTimeout(stop, 500);
  }, options);
}

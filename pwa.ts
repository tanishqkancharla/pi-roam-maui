// Mobile PWA polish for Maui:
// 1. Keep <meta name="theme-color"> synced to Maui's actual title-bar surface
//    (--maui-bg-panel: #ffffff light / #191919 dark) across theme changes and
//    standalone PWA resume, and ensure iOS status-bar meta is present.
// 2. On iOS Safari standalone PWA (which ignores interactive-widget=resizes-content),
//    mirror visualViewport height/offset while the software keyboard is open and
//    the page is not pinch-zoomed, keeping the header and composer visible.
// 3. In installed mobile PWA (standalone/fullscreen), handle left-edge & near-edge
//    rightward swipes (0..48px, the zone Pi Roam's built-in drawer swipe leaves
//    untouched) to open the existing sidebar drawer instead of triggering browser
//    back-swipe where the OS allows it — without history traps or breaking ordinary
//    browser navigation, vertical scroll, horizontal scrollers, inputs, or pinch-zoom.

const LIGHT_BAR = "#ffffff";
const DARK_BAR = "#191919";
const KEYBOARD_THRESHOLD_PX = 100;

// Left-edge swipe constants (inline-start edge, RTL-aware).
// 0..EDGE_PREVENT_PX: tight bezel strip where iOS WebKit starts back-swipe; calling
//   preventDefault() on touchstart suppresses WebKit back-swipe when guards pass.
// EDGE_PREVENT_PX..EDGE_MAX_PX: near-edge strip (also serves as Android fallback when
//   the OS reserves the physical edge); never cancels touchstart so taps/vertical
//   scroll remain 100% native until a deliberate horizontal rightward drag is decided.
// >= EDGE_MAX_PX (48px): handled natively by Pi Roam's built-in useDrawerSwipe.
const EDGE_PREVENT_PX = 20;
const EDGE_MAX_PX = 48;
const DECIDE_PX = 8;
const MAX_ANGLE_TAN = Math.tan((35 * Math.PI) / 180);
const OPEN_DISTANCE_PX = 36;
const FLING_MIN_DISTANCE_PX = 20;
const FLING_VELOCITY_PX_MS = 0.35;
const VELOCITY_WINDOW_MS = 100;

const OWN_DRAG =
  '[data-composer-field], input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="slider"]';
const COMPACT_INTERACTIVE =
  'button, a, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"]';

function isDarkMode(): boolean {
  const explicit = document.documentElement.dataset.colorScheme;
  if (explicit === "dark") return true;
  if (explicit === "light") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function isStandalonePwa(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: fullscreen)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function hasTouchActionNone(target: Element, root: Element): boolean {
  for (let el: Element | null = target; el !== null; el = el.parentElement) {
    if (getComputedStyle(el).touchAction === "none") return true;
    if (el === root) break;
  }
  return false;
}

function scrollerCanScrollTowardStart(target: Element, root: Element): boolean {
  for (let el: Element | null = target; el !== null && el !== root; el = el.parentElement) {
    const room = el.scrollWidth - el.clientWidth;
    if (room < 1) continue;
    const overflowX = getComputedStyle(el).overflowX;
    if (overflowX !== "auto" && overflowX !== "scroll") continue;
    if (Math.abs(el.scrollLeft) > 0.5) return true;
  }
  return false;
}

function triggerOpenDrawer(main: HTMLElement): boolean {
  if (document.querySelector("[data-coding-drawer]")) return false;
  const openBtn = document.querySelector<HTMLButtonElement>("[data-coding-rail-open]");
  if (!openBtn) return false;
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && main.contains(focused)) {
    focused.blur();
  }
  openBtn.click();
  return true;
}

export function watchPwa(): () => void {
  const controller = new AbortController();
  const { signal } = controller;

  // --- 1. Theme-color & iOS status bar sync ---
  const themeMeta = document.createElement("meta");
  themeMeta.name = "theme-color";
  themeMeta.dataset.tkMauiThemeColor = "";

  let addedStatusBarMeta: HTMLMetaElement | null = null;
  if (!document.head.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')) {
    const statusMeta = document.createElement("meta");
    statusMeta.name = "apple-mobile-web-app-status-bar-style";
    statusMeta.content = "default";
    statusMeta.dataset.tkMauiStatusBar = "";
    document.head.append(statusMeta);
    addedStatusBarMeta = statusMeta;
  }

  function syncThemeColor() {
    const color = isDarkMode() ? DARK_BAR : LIGHT_BAR;
    if (themeMeta.content !== color) themeMeta.content = color;
    // Keep Maui's meta first in <head> so iOS Safari and Android Chrome pick it
    // ahead of Pi Roam's default #fcfcfc / #1b1b1b tags.
    if (document.head.firstElementChild !== themeMeta) {
      document.head.prepend(themeMeta);
    }
  }

  syncThemeColor();

  const colorSchemeMedia = window.matchMedia("(prefers-color-scheme: dark)");
  colorSchemeMedia.addEventListener("change", syncThemeColor, { signal });

  const rootObserver = new MutationObserver(syncThemeColor);
  rootObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-color-scheme"],
  });

  // Re-sync when a standalone PWA resumes from background / bfcache.
  window.addEventListener("pageshow", syncThemeColor, { signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "visible") syncThemeColor();
    },
    { signal },
  );

  // --- 2. iOS Safari visualViewport keyboard containment ---
  const coarseMedia = window.matchMedia("(pointer: coarse)");
  const vv = window.visualViewport;
  // iOS exposes this flag in Home Screen web apps, not ordinary Safari tabs.
  const iosApp = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  let raf = 0;

  function clearKeyboardViewport() {
    const root = document.documentElement;
    if (root.hasAttribute("data-tk-maui-vv-kb")) {
      delete root.dataset.tkMauiVvKb;
      delete root.dataset.tkMauiIosKb;
      root.style.removeProperty("--tk-maui-vvh");
      root.style.removeProperty("--tk-maui-vvt");
    }
  }

  function updateKeyboardViewport() {
    raf = 0;
    if (!vv || !coarseMedia.matches) {
      clearKeyboardViewport();
      return;
    }
    // Never interfere with pinch-zoom.
    if (vv.scale > 1.01) {
      clearKeyboardViewport();
      return;
    }
    // Only engage when visualViewport is significantly shorter than innerHeight
    // (iOS Safari overlay keyboard). On Android with interactive-widget=resizes-content,
    // innerHeight already shrinks with the keyboard so this stays a no-op.
    const diff = window.innerHeight - vv.height;
    // A Home Screen app can shrink both viewports together. On an installed
    // phone the screen still spans the keyboard; do not retain the closed
    // dock's home-indicator padding when innerHeight already excludes it.
    const resizedPhone = iosApp && window.innerWidth < 768 &&
      Math.abs(screen.width - window.innerWidth) < 2 &&
      screen.height - vv.height > KEYBOARD_THRESHOLD_PX;
    if (diff > KEYBOARD_THRESHOLD_PX || resizedPhone) {
      const root = document.documentElement;
      root.dataset.tkMauiVvKb = "";
      root.style.setProperty("--tk-maui-vvh", `${Math.round(vv.height)}px`);
      // Focus can pan the document *after* resizing the viewport. The frame
      // is in page coordinates; offsetTop alone omits that document scroll.
      if (iosApp) root.dataset.tkMauiIosKb = "";
      const top = iosApp ? vv.pageTop : vv.offsetTop;
      root.style.setProperty("--tk-maui-vvt", `${Math.max(0, Math.round(top))}px`);
    } else {
      clearKeyboardViewport();
    }
  }

  function scheduleKeyboardUpdate() {
    if (!raf) raf = requestAnimationFrame(updateKeyboardViewport);
  }

  if (vv) {
    scheduleKeyboardUpdate();
    if (iosApp) window.addEventListener("scroll", scheduleKeyboardUpdate, { signal });
    window.addEventListener("pageshow", scheduleKeyboardUpdate, { signal });
    window.addEventListener("resize", scheduleKeyboardUpdate, { signal });
    vv.addEventListener("resize", scheduleKeyboardUpdate, { signal });
    vv.addEventListener("scroll", scheduleKeyboardUpdate, { signal });
    window.addEventListener("orientationchange", scheduleKeyboardUpdate, { signal });
    document.addEventListener("focusin", scheduleKeyboardUpdate, { signal });
    document.addEventListener("focusout", scheduleKeyboardUpdate, { signal });
    coarseMedia.addEventListener("change", scheduleKeyboardUpdate, { signal });
  }

  // --- 3. Installed mobile PWA left-edge swipe right to open sidebar ---
  const standaloneMedia = window.matchMedia("(display-mode: standalone)");
  const fullscreenMedia = window.matchMedia("(display-mode: fullscreen)");

  function syncStandaloneAttr() {
    if (isStandalonePwa()) {
      document.documentElement.dataset.tkMauiStandalone = "";
    } else {
      delete document.documentElement.dataset.tkMauiStandalone;
    }
  }
  syncStandaloneAttr();
  standaloneMedia.addEventListener("change", syncStandaloneAttr, { signal });
  fullscreenMedia.addEventListener("change", syncStandaloneAttr, { signal });

  type EdgeSwipeState = {
    id: number;
    startX: number;
    startY: number;
    sign: 1 | -1;
    main: HTMLElement;
    target: Element;
    locked: boolean;
    samples: { at: number; t: number }[];
  };

  let edgeSwipe: EdgeSwipeState | null = null;

  function clearEdgeSwipe() {
    edgeSwipe = null;
  }

  function onTouchStart(event: TouchEvent) {
    if (event.touches.length !== 1) {
      clearEdgeSwipe();
      return;
    }
    if (!isStandalonePwa() || !coarseMedia.matches) return;
    if ((window.visualViewport?.scale ?? 1) > 1.01) return;

    const touch = event.changedTouches[0];
    if (!touch || !(event.target instanceof Element)) return;

    const app = document.querySelector<HTMLElement>('[data-coding-app="phone"]');
    if (!app) return;
    const main = app.querySelector<HTMLElement>("main");
    if (!main || !main.contains(event.target)) return;

    // Never interfere while the drawer or another modal/dialog is already open.
    if (document.querySelector("[data-coding-drawer]")) return;
    if (document.querySelector('[role="dialog"]:not([data-coding-drawer-kept])')) return;
    if (!document.querySelector("[data-coding-rail-open]")) return;

    // Respect text inputs/sliders, canvas/touch-action:none, active text selection,
    // and horizontal scrollers that can still scroll toward the start edge.
    if (event.target.closest(OWN_DRAG)) return;
    if (hasTouchActionNone(event.target, main)) return;
    if (document.getSelection()?.isCollapsed === false) return;

    const rtl = getComputedStyle(main).direction === "rtl";
    const sign: 1 | -1 = rtl ? -1 : 1;
    const fromEdge = sign === 1 ? touch.clientX : window.innerWidth - touch.clientX;
    if (fromEdge < 0 || fromEdge >= EDGE_MAX_PX) return;

    if (scrollerCanScrollTowardStart(event.target, main)) return;

    // In the tight bezel edge strip, suppress iOS WebKit back-swipe navigation,
    // while leaving compact interactive controls (e.g. composer Attach button) tappable.
    const interactive = event.target.closest(COMPACT_INTERACTIVE);
    const isCompactControl =
      interactive !== null &&
      (interactive.closest("[data-main-foot]") !== null ||
        interactive.getBoundingClientRect().width < 120);
    if (fromEdge <= EDGE_PREVENT_PX && !isCompactControl && event.cancelable) {
      event.preventDefault();
    }

    edgeSwipe = {
      id: touch.identifier,
      startX: touch.clientX,
      startY: touch.clientY,
      sign,
      main,
      target: event.target,
      locked: false,
      samples: [{ at: touch.clientX, t: event.timeStamp }],
    };
  }

  function onTouchMove(event: TouchEvent) {
    if (!edgeSwipe) return;
    if (event.touches.length > 1 || (window.visualViewport?.scale ?? 1) > 1.01) {
      clearEdgeSwipe();
      return;
    }

    let touch: Touch | undefined;
    for (let i = 0; i < event.changedTouches.length; i++) {
      const candidate = event.changedTouches[i];
      if (candidate && candidate.identifier === edgeSwipe.id) {
        touch = candidate;
        break;
      }
    }
    if (!touch) return;

    const dx = touch.clientX - edgeSwipe.startX;
    const dy = touch.clientY - edgeSwipe.startY;
    const along = dx * edgeSwipe.sign;

    if (!edgeSwipe.locked) {
      if (Math.hypot(dx, dy) < DECIDE_PX) return;
      if (along <= 0 || Math.abs(dy) > Math.abs(dx) * MAX_ANGLE_TAN) {
        clearEdgeSwipe();
        return;
      }
      if (
        document.getSelection()?.isCollapsed === false ||
        scrollerCanScrollTowardStart(edgeSwipe.target, edgeSwipe.main)
      ) {
        clearEdgeSwipe();
        return;
      }
      edgeSwipe.locked = true;
    }

    if (event.cancelable) event.preventDefault();
    event.stopPropagation();

    edgeSwipe.samples.push({ at: touch.clientX, t: event.timeStamp });
    while (
      edgeSwipe.samples.length > 2 &&
      event.timeStamp - edgeSwipe.samples[0]!.t > VELOCITY_WINDOW_MS
    ) {
      edgeSwipe.samples.shift();
    }

    if (along >= OPEN_DISTANCE_PX) {
      const main = edgeSwipe.main;
      clearEdgeSwipe();
      triggerOpenDrawer(main);
    }
  }

  function onTouchEnd(event: TouchEvent) {
    if (!edgeSwipe) return;
    let touch: Touch | undefined;
    for (let i = 0; i < event.changedTouches.length; i++) {
      const candidate = event.changedTouches[i];
      if (candidate && candidate.identifier === edgeSwipe.id) {
        touch = candidate;
        break;
      }
    }
    if (!touch) return;

    const state = edgeSwipe;
    clearEdgeSwipe();

    if (event.type === "touchcancel" || !state.locked) return;

    const along = (touch.clientX - state.startX) * state.sign;
    if (along < FLING_MIN_DISTANCE_PX) return;

    const recent = state.samples.filter((s) => event.timeStamp - s.t <= VELOCITY_WINDOW_MS);
    const first = recent[0];
    const last = recent[recent.length - 1];
    const velocity =
      first && last && last.t > first.t
        ? ((last.at - first.at) * state.sign) / (last.t - first.t)
        : 0;

    if (along >= OPEN_DISTANCE_PX || velocity >= FLING_VELOCITY_PX_MS) {
      triggerOpenDrawer(state.main);
    }
  }

  window.addEventListener("touchstart", onTouchStart, { capture: true, passive: false, signal });
  window.addEventListener("touchmove", onTouchMove, { capture: true, passive: false, signal });
  window.addEventListener("touchend", onTouchEnd, { capture: true, passive: true, signal });
  window.addEventListener("touchcancel", onTouchEnd, { capture: true, passive: true, signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "hidden") clearEdgeSwipe();
    },
    { signal },
  );

  return () => {
    controller.abort();
    rootObserver.disconnect();
    if (raf) cancelAnimationFrame(raf);
    clearEdgeSwipe();
    clearKeyboardViewport();
    delete document.documentElement.dataset.tkMauiStandalone;
    themeMeta.remove();
    addedStatusBarMeta?.remove();
  };
}

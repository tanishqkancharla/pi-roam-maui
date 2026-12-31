import { watchTooltips } from "./tooltips.ts";
import { watchPwa } from "./pwa.ts";
import { attachments } from "./attachments.tsx";
import { media } from "./media.tsx";
import { thoughtPreview } from "./thought-preview.tsx";
import "./dock.module.css";
import { watchDockEnd } from "./dock-end.ts";
import { groupRuns } from "./runs.ts";
import "./runs.module.css";
import { watchThinking } from "./thinking.ts";
import "./thinking.module.css";
import { watchQueue } from "./queue.ts";
import { watchCopyLinkToast } from "./copy-toast.ts";
import { watchLinkPreview } from "./link-preview.ts";
import { watchSessionMotion } from "./session-motion.ts";
import { watchSendMotion } from "./send-motion.ts";
import { contribute, defineFacet, plugin, untilAborted } from "@earendil-works/pi-roam/v1";
import { fonts } from "./fonts.ts";
import "./maui.module.css";
import "./controls.module.css";
import "./shell.module.css";
import "./tabs.module.css";
import { masks } from "./icons.ts";
import "./icons.module.css";
import "./details.module.css";
import "./surfaces.module.css";
import "./activity.module.css";
import { watchActivity } from "./activity.ts";
import "./mobile-pwa.module.css";

// Elanor keeps mousedown from blurring the field and restores its saved
// selection on programmatic focus. Use the original press target (including
// a tap's compatibility mouse event), not the common ancestor after a drag.
function focusComposer(event: MouseEvent) {
  const target = event.target;
  if (event.button !== 0 || event.defaultPrevented || !(target instanceof Element)) return;
  const field = target.closest("[data-composer-field]");
  if (!field || field.matches("[data-disabled],[data-readonly],[data-read-only],[inert]")) return;
  if (target.closest(
    "button,a,input,textarea,select,label,summary,[contenteditable],[role=button],[role=menuitem]," +
    "[role=scrollbar],[data-maui-photo],[inert]"
  )) return;
  const prompt = field.querySelector<HTMLElement>("[role=textbox][contenteditable=true]");
  if (!prompt || prompt === document.activeElement || prompt.matches("[aria-disabled=true],[aria-readonly=true]")) return;
  prompt.focus({ preventScroll: true });
}

function installIcons() {
  const root = document.documentElement.style;
  for (const [icon, url] of Object.entries(masks)) root.setProperty(`--tk-maui-${icon}`, `url("${url}")`);
  document.documentElement.dataset.tkMauiIcons = "";
  return () => {
    delete document.documentElement.dataset.tkMauiIcons;
    for (const icon of Object.keys(masks)) root.removeProperty(`--tk-maui-${icon}`);
  };
}

const maui = plugin("tk.maui");
export default defineFacet((host, self) => {
  media(self);
  attachments(self);
  thoughtPreview(self);
  contribute(host, maui.id("glyphs"), (self) => {
    self.onLive(async (ctx) => {
      document.addEventListener("mousedown", focusComposer, true);
      const stopPwa = watchPwa();
      const stopDockEnd = watchDockEnd();
      const stopSessions = watchSessionMotion();
      const stopLinks = watchLinkPreview();
      const stopTooltips = watchTooltips();
      const stopActivity = watchActivity();
      const remove = installIcons(); const stopQueue = watchQueue(); const stopThinking = watchThinking(); const stopGroups = groupRuns(); const stopSend = watchSendMotion(); const stopToast = watchCopyLinkToast();
      try { await untilAborted(ctx); } finally { document.removeEventListener("mousedown", focusComposer, true); stopPwa(); stopDockEnd(); stopTooltips(); stopActivity(); stopLinks(); stopSessions(); stopToast(); stopSend(); stopGroups(); stopThinking(); stopQueue(); remove(); }
    });
  });
  contribute(host, maui.id("fonts"), (self) => {
    self.onLive(async (ctx) => {
      const faces = Object.entries(fonts).map(([style, data]) =>
        new FontFace("Commit Mono", Uint8Array.from(atob(data), c => c.charCodeAt(0)), { style, weight: "400" })
      );
      try {
        await Promise.all(faces.map(face => face.load()));
        ctx.abortSignal?.throwIfAborted();
        for (const face of faces) document.fonts.add(face);
        await untilAborted(ctx);
      } finally {
        for (const face of faces) document.fonts.delete(face);
      }
    });
  });
});

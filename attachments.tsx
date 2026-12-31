import { Composer } from "@earendil-works/elanor-react";
import { type FacetSelf, pathParts, plugin, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import {
  composerPart,
  type ComposerButtonProps,
  type TextSourceProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Preview, paint, mediaKind, rememberLocalMedia } from "./media.tsx";

const maui = plugin("tk.maui");
const messages = maui.messages({ en: { attachments: "Attachments" } });
export function attachments(self: FacetSelf) {
  self.contribute(Translations, messages.translations);
  composerPart(self, { slot: "controls", part: maui.id("photos"), component: Tray });
  composerPart(self, {
    slot: "suggestions",
    part: maui.id("image-names"),
    trigger: { character: "@", spaces: 2 },
    completes: { kind: "text", title: messages.message("attachments"), source: Names },
  });
}

type Part = {
  id: string;
  label: string;
  kind: string;
  type?: string;
  subject?: { machine?: MachineId; path?: string };
};
function photos(value: readonly (string | Part)[]) {
  return value.filter((c): c is Part => {
    if (typeof c === "string") return false;
    if (c.kind === "upload") return true;
    const names = c.type === "pi.files.file" && c.subject?.path && pathParts(c.subject.path)?.names;
    return !!names && ["Pi", "pi"].includes(names.at(-4) ?? "") && names.at(-3) === "uploads";
  });
}
function usePhotos() {
  return Composer.useValue<Part, Part[]>(
    photos,
    (a, b) => a.length === b.length && a.every((c, i) => c === b[i])
  );
}
function name(all: Part[], item: Part) {
  return "@upload " + (all.indexOf(item) + 1);
}
// The attachment itself already carries the file. References are words, not
// duplicate file parts or another upload of the same bytes.
// Quoting prevents picking a filename from immediately reopening the @ menu.
function reference(all: Part[], item: Part) {
  return "`" + name(all, item).replaceAll("`", "\\`") + "`";
}
function Names({ report, query }: TextSourceProps) {
  const all = usePhotos();
  useEffect(
    () =>
      report({
        query,
        done: true,
        items: all
          .filter((c) => (name(all, c) + " " + c.label).toLowerCase().includes(query.toLowerCase()))
          .map((c) => ({
            key: c.id,
            label: name(all, c),
            hint: c.label,
            score: 100,
            insert: reference(all, c) + " ",
          })),
      }),
    [report, query, all]
  );
  return null;
}

function Tray({ where }: ComposerButtonProps) {
  const actions = Composer.useActions<Part>();
  // Intrinsic width handles soft wraps. Explicit breaks can have two short
  // lines that would otherwise still share a row with the phone controls.
  const multiline = Composer.useValue<Part, boolean>((value) =>
    value.some((part) => typeof part === "string" && part.includes("\n"))
  );
  const marker = useRef<HTMLSpanElement>(null);
  const [field, setField] = useState<HTMLElement | null>(null);
  const all = usePhotos();
  const pending = useRef<File[]>([]);
  // Pi replaces an upload with a fresh mention ID, in the same slot. Reuse
  // the thumbnail (and decoded bitmap), not the editor's short-lived key.
  const previous = useRef<{ part: Part; key: string }[]>([]);
  const slots = all.map((part, i) => {
    const existing = previous.current.find((slot) => slot.part.id === part.id);
    const old = previous.current[i];
    const landed =
      old &&
      old.part.kind === "upload" &&
      part.kind === "mention" &&
      old.part.label === part.label &&
      !all.some((c) => c.id === old.part.id) &&
      previous.current.length === all.length;
    return { part, key: existing?.key ?? (landed ? old.key : part.id) };
  });
  useLayoutEffect(() => {
    previous.current = slots;
  }, [slots]);
  useLayoutEffect(() => {
    const root = marker.current?.closest<HTMLElement>("[data-composer-field]");
    if (!root) return;
    setField(root);
    const controller = new AbortController();
    const opts = { capture: true, signal: controller.signal };
    // A new-session draft has no machine path yet. Retain just the native
    // File for the matching upload, and only while the draft contains it.
    function capture(event: Event) {
      const input = event.target;
      const files =
        event instanceof ClipboardEvent
          ? event.clipboardData?.files
          : event instanceof DragEvent
          ? event.dataTransfer?.files
          : input instanceof HTMLInputElement
          ? input.files
          : null;
      if (!files?.length) return;
      const batch = Array.from(files);
      for (const f of batch) rememberLocalMedia(where.workspace as SessionId, f.name, f);
      pending.current = batch;
      setTimeout(() => {
        if (pending.current === batch) pending.current = [];
      }, 1000);
    }
    for (const type of ["change", "paste"]) root.addEventListener(type, capture, opts);
    (root.closest("[data-attach-drop]") ?? root).addEventListener("drop", capture, opts);
    return () => controller.abort();
  }, [where.workspace]);
  useLayoutEffect(() => {
    if (!field) return;
    // InputGroup already prevents blur on mousedown. Use that same event
    // (also emitted for a tap, not a swipe), before a drag can change target.
    const focusPadding = (event: MouseEvent) => {
      const target = event.target;
      if (event.button !== 0 || event.defaultPrevented || !(target instanceof Element)) return;
      if (target.closest(
        'button,a,input,textarea,select,label,summary,[contenteditable],[role=button],[role=menuitem],' +
        '[data-orientation],[data-maui-photo],[inert],[data-disabled],[data-readonly],[data-read-only]'
      )) return;
      const prompt = field.querySelector('[role=textbox][contenteditable=true]');
      if (!prompt || prompt === document.activeElement || prompt.matches('[aria-disabled=true],[aria-readonly=true]')) return;
      actions.focus({ at: "caret" });
    };
    field.addEventListener("mousedown", focusPadding);
    return () => field.removeEventListener("mousedown", focusPadding);
  }, [actions, field]);
  function remove(id: string) {
    let start = 0;
    const value = actions.getValue();
    for (const [i, c] of value.entries()) {
      if (typeof c !== "string" && c.id === id) {
        const next = value[i + 1];
        const space =
          typeof next === "string" &&
          next.startsWith(" ") &&
          (start === 0 || String(value[i - 1]).endsWith(" "));
        actions.insert("", { at: { start, end: start + 1 + Number(space) } });
        actions.focus({ at: "caret" });
        return;
      }
      start += typeof c === "string" ? c.length : 1;
    }
  }
  return (
    <>
      <span hidden ref={marker} data-maui-line-break={multiline ? "" : undefined} />
      {field &&
        all.length > 0 &&
        createPortal(
          <div data-maui-attachments="draft">
            {slots.map(({ part: c, key }) => (
              <Photo
                key={key}
                label={name(all, c)}
                part={c}
                session={where.workspace as SessionId}
                field={field}
                take={() => {
                  const index = pending.current.findIndex((file) => file.name === c.label);
                  if (index >= 0) return pending.current.splice(index, 1)[0];
                  return undefined;
                }}
                remove={() => remove(c.id)}
                mention={() => {
                  actions.insert(reference(all, c), { space: true });
                  actions.focus({ at: "caret" });
                }}
              />
            ))}
          </div>,
          field
        )}
    </>
  );
}
function Photo({
  label,
  part,
  field,
  session,
  take,
  remove,
  mention,
}: {
  label: string;
  part: Part;
  field: HTMLElement;
  session: SessionId;
  take: () => File | undefined;
  remove: () => void;
  mention: () => void;
}) {
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const { path, machine } = part.subject ?? {};
  const [local, setLocal] = useState<File>();
  useLayoutEffect(() => {
    if (part.kind !== "upload" || local) return;
    const file = take();
    if (file && mediaKind(part.label) === "image") {
      rememberLocalMedia(session, part.label, file);
      setLocal(file);
    }
  }, [part, local]);
  useLayoutEffect(() => {
    if (!button || !local) return;
    return paint(button, local, part.label);
  }, [button, local]);
  useLayoutEffect(() => {
    if (!button) return;
    const origin = field.querySelector<HTMLElement>(`[data-message] [data-chip-id="${CSS.escape(part.id)}"]`);
    if (!origin) return;

    const sync = () => {
      if (origin.querySelector('[data-upload="failed"],[data-mention-unavailable]'))
        delete origin.dataset.mauiAttached;
      else origin.dataset.mauiAttached = label;
      origin.dataset.mauiTip = label + " · " + part.label;
    };
    const observer = new MutationObserver(sync);

    observer.observe(origin, {
      subtree: true,
      childList: true,
      attributeFilter: ["data-upload", "data-mention-unavailable"],
    });
    sync();
    return () => {
      observer.disconnect();
      delete origin.dataset.mauiAttached;
      delete origin.dataset.mauiTip;
    };
  }, [button, field, part, label]);
  return (
    <div data-maui-photo="" data-number={label.slice(8)}>
      <button
        type="button"
        ref={setButton}
        data-name={part.label}
        aria-label={(mediaKind(part.label) === "video" ? "Play " : "Mention ") + part.label}
        data-maui-tip={label + " · " + part.label}
        onClick={(event) => {
          if (!event.defaultPrevented) mention();
        }}
      />
      <button type="button" aria-label={"Remove " + part.label} onClick={remove}>
        ×
      </button>
      {!local && button && machine && path && mediaKind(path) && (
        <Preview session={session} file={{ chip: button, path, machine }} />
      )}
    </div>
  );
}

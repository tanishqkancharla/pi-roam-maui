// Maui motion: fast for each composer beat, base for history, slower for the bubble.
const EASE_OUT = "cubic-bezier(0.2, 0.8, 0, 1)";
const BASE = 400;
const MESSAGE = 600;
const FAST = { duration: 160, easing: EASE_OUT };
const OWN = '[data-transcript-user="own"] > [class*="message-module_bubble__"]';

function prefersReducedMotion(): boolean {
	return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

function hasOpenComposerPopup(field: Element): boolean {
	if (field.querySelector('[aria-expanded="true"], [data-popup-open]')) return true;
	const popups = document.querySelectorAll('[role="listbox"], [role="menu"]');
	for (const p of popups) {
		const el = p as HTMLElement;
		if (el.offsetParent !== null || el.getBoundingClientRect().height > 0) return true;
	}
	return false;
}

function findEnabledSend(field: Element): HTMLButtonElement | null {
	const btn = field.querySelector<HTMLButtonElement>("[data-composer-send]");
	if (!btn || btn.disabled || btn.hasAttribute("data-disabled") || btn.getAttribute("aria-disabled") === "true") {
		return null;
	}
	return btn;
}

// The coding app can have several open conversations, each with its own dock.
function listFor(field: HTMLElement) {
	const foot = field.closest<HTMLElement>("[data-main-foot]");
	for (let el = foot?.parentElement; el && el !== document.body; el = el.parentElement) {
		const scroller = el.querySelector<HTMLElement>(":scope > [data-transcript] [data-transcript-scroller]");
		const rows = scroller?.querySelector<HTMLElement>(":scope > [data-selectable]");
		if (foot && scroller && rows) return { foot, scroller, rows };
	}
	return null;
}

// A send is not a request to jump away from the current reading position.
function atEnd(scroller: HTMLElement) {
	const end = scroller.hasAttribute("data-reversed") ? 0 : scroller.scrollHeight - scroller.clientHeight;
	return end - scroller.scrollTop <= 1;
}

// Follow actual rows, not the list's top: prepending history moves that
// top by a whole page even when every visible message stays exactly put.
function smoothHistory(rows: HTMLElement, signal: AbortSignal, stop: () => void) {
	const scroller = rows.parentElement!;
	const history = new Map<HTMLElement, { y: number; animation?: Animation; from: number }>();
	let timer = 0;
	let until = 0;
	function capture() {
		clearTimeout(timer);
		until = performance.now() + MESSAGE;
		timer = window.setTimeout(stop, MESSAGE + BASE);
		const view = scroller.getBoundingClientRect();
		for (let row = rows.lastElementChild; row instanceof HTMLElement; row = row.previousElementSibling) {
			const box = row.getBoundingClientRect();
			if (!box.height) continue;
			if (box.bottom < view.top) break;
			if (box.top < view.bottom && !history.has(row)) {
				history.set(row, { y: row.offsetTop - scroller.scrollTop, from: 0 });
			}
		}
	}
	function adjust() {
		if (signal.aborted || performance.now() > until) return;
		// Read layout before writing. offsetTop excludes our visual translate.
		const moves = [];
		const scroll = scroller.scrollTop;
		for (const [row, state] of history) {
			if (row.parentElement !== rows || !row.offsetHeight) continue;
			const y = row.offsetTop - scroll;
			const delta = state.y - y;
			state.y = y;
			if (Math.abs(delta) <= 1 || Math.abs(delta) > scroller.clientHeight) continue;
			const progress = state.animation?.effect?.getComputedTiming().progress ?? 1;
			moves.push({ row, state, from: delta + state.from * (1 - progress) });
		}
		if (!moves.length) return;
		rows.dataset.mauiPin = "";
		for (const { row, state, from } of moves) {
			state.animation?.cancel();
			state.from = from;
			state.animation = row.animate([{ translate: `0 ${from}px` }, { translate: "0 0" }], {
				duration: BASE, easing: EASE_OUT, fill: "backwards",
			});
		}
	}
	const resize = new ResizeObserver(adjust);
	resize.observe(rows, { box: "border-box" });
	resize.observe(scroller);
	// A native pin can finish after the resize that triggered it.
	scroller.addEventListener("scroll", () => { if (atEnd(scroller)) adjust(); }, { signal, passive: true });
	// A queued row can change position without changing total height.
	const changes = new MutationObserver(adjust);
	changes.observe(rows, { childList: true });
	signal.addEventListener("abort", () => {
		clearTimeout(timer);
		resize.disconnect();
		changes.disconnect();
		delete rows.dataset.mauiPin;
		for (const state of history.values()) state.animation?.cancel();
	}, { once: true });
	return { capture, adjust };
}

function nextMessage(
	rows: HTMLElement,
	tail: Element,
	signal: AbortSignal,
	claimed: WeakSet<Element>,
	onFound: (bubble: HTMLElement) => void,
) {
	const previous = new Set(rows.querySelectorAll(OWN));
	const observer = new MutationObserver(() => {
		// A committed steer can precede existing follow-ups. Don't mistake
		// an old page mounted at the top for the message just submitted.
		for (const candidate of rows.querySelectorAll<HTMLElement>(OWN)) {
			if (previous.has(candidate) || claimed.has(candidate)) continue;
			const row = candidate.closest("[data-row-key]");
			if (tail.isConnected && row && (row.compareDocumentPosition(tail) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
			observer.disconnect();
			claimed.add(candidate);
			onFound(candidate);
			return;
		}
	});
	observer.observe(rows, { childList: true, subtree: true });
	signal.addEventListener("abort", () => observer.disconnect(), { once: true });
}

function snapshot(field: HTMLElement, editor: HTMLElement) {
	const box = field.getBoundingClientRect();
	const rect = editor.getBoundingClientRect();
	const draft = editor.cloneNode(true) as HTMLElement;
	draft.inert = true;
	draft.setAttribute("aria-hidden", "true");
	draft.removeAttribute("id");
	draft.removeAttribute("data-message");
	draft.removeAttribute("contenteditable");
	draft.dataset.mauiDraft = "";
	for (const node of draft.querySelectorAll("[id]")) node.removeAttribute("id");
	Object.assign(draft.style, {
		position: "absolute",
		pointerEvents: "none",
		overflow: "clip",
		left: `${rect.left - box.left - field.clientLeft}px`,
		top: `${rect.top - box.top - field.clientTop}px`,
		width: `${rect.width}px`,
		height: `${rect.height}px`,
		maxHeight: `calc(100% - ${box.height - rect.height}px)`,
	});
	field.append(draft);
	return draft;
}

// Only the real bubble moves, around its own bottom right. PlainList owns
// layout, scrolling and anchoring throughout the send.
function enter(bubble: HTMLElement) {
	if (prefersReducedMotion()) return;
	// Let opacity resolve to Elanor's live value (pending is dimmed). A
	// commit during entry can change it before the animation hands off.
	bubble.animate([
		{ transform: "scale(0.92)", opacity: 0 },
		{ transform: "scale(1)" },
	], { duration: MESSAGE, easing: EASE_OUT, fill: "backwards" });
}

// Hold the draft's border box through the editor clear. At commit, give
// PlainList the final viewport in one layout, while visually shrinking the
// box with an opposite margin. No per-frame scrollTop rounding or re-pin.
const lockedFields = new WeakSet<HTMLElement>();
function lockHeight(field: HTMLElement, signal: AbortSignal) {
	// A second draft can grow while the first send is still committing.
	if (lockedFields.has(field)) return () => {};
	lockedFields.add(field);
	const saved = field.style.minHeight;
	const height = Number.parseFloat(getComputedStyle(field).height);
	field.style.minHeight = `${height}px`;
	let locked = true;
	const release = () => {
		if (!locked) return;
		locked = false;
		clearTimeout(timer);
		lockedFields.delete(field);
		field.style.minHeight = saved;
		const empty = Number.parseFloat(getComputedStyle(field).height);
		if (height <= empty || signal.aborted) return;
		const animation = field.animate([
			{ height: `${height}px`, marginTop: `${empty - height}px` },
			{ height: `${empty}px`, marginTop: "0px" },
		], { duration: FAST.duration * 2, easing: "ease-out", fill: "backwards" });
		field.addEventListener("beforeinput", () => animation.cancel(), { signal, once: true });
	};
	const timer = window.setTimeout(release, MESSAGE);
	signal.addEventListener("abort", release, { once: true });
	return release;
}

function pulse(field: HTMLElement, editor: HTMLElement, signal: AbortSignal) {
	const draft = snapshot(field, editor);
	const press = field.animate([
		{ transform: "scale(1)", easing: EASE_OUT },
		{ transform: "scale(0.99)", easing: EASE_OUT },
		{ transform: "scale(1)" },
	], FAST.duration * 2);
	const fade = draft.animate([{ opacity: 1 }, { opacity: 0 }], { ...FAST, fill: "forwards" });
	const restore = editor.animate([{ opacity: 0 }, { opacity: 1 }], {
		...FAST, delay: FAST.duration, fill: "backwards",
	});
	fade.onfinish = () => draft.remove();
	const cancel = () => {
		draft.remove();
		for (const animation of [press, fade, restore]) animation.cancel();
	};
	signal.addEventListener("abort", cancel, { once: true });
	editor.addEventListener("beforeinput", cancel, { once: true, signal });
}

// Maui Crossfade for the composer's Send <-> Stop button swap (160ms, ease-out).
function watchComposerButtonCrossfade(signal: AbortSignal) {
	// SendOrStop uses separate React keys. SendMenu can wrap Submit in a
	// span. Only animate replacements in an existing field, not initial mounts.
	const selector = "[data-composer-send], [data-composer-stop]";
	const observer = new MutationObserver((records) => {
		if (prefersReducedMotion()) return;
		const fields = new Set<Element>();
		for (const record of records) {
			if (!(record.target instanceof Element)) continue;
			if (!record.removedNodes.length) continue;
			const field = record.target.closest("[data-composer-field]");
			if (!field) continue;
			for (const node of record.removedNodes) {
				if (node instanceof Element && (node.matches(selector) || node.querySelector(selector))) fields.add(field);
			}
		}
		for (const field of fields) {
			// Resolve the end against Elanor's live style: disabled Send is
			// dimmed and would flash if animated to opaque before handoff.
			field.querySelector(selector)?.animate(
				[
					{ opacity: 0, transform: "scale(0.84)", filter: "blur(2px)" },
					{ transform: "scale(1)", filter: "blur(0px)" },
				],
				{ ...FAST, fill: "backwards" },
			);
		}
	});
	observer.observe(document.body, { childList: true, subtree: true });
	signal.addEventListener("abort", () => observer.disconnect(), { once: true });
}

export function watchSendMotion(): () => void {
	const listeners = new AbortController();
	watchComposerButtonCrossfade(listeners.signal);
	const opts = { capture: true, signal: listeners.signal };
	const histories = new Map<HTMLElement, ReturnType<typeof smoothHistory>>();
	const claimed = new WeakSet<Element>();
	function historyFor(rows: HTMLElement) {
		const active = histories.get(rows);
		if (active) return active;
		const controller = new AbortController();
		const { signal } = controller;
		const stop = () => controller.abort();
		listeners.signal.addEventListener("abort", stop, { signal, once: true });
		for (const event of ["wheel", "touchstart", "pointerdown", "keydown"]) {
			rows.parentElement!.addEventListener(event, stop, { signal, passive: true });
		}
		signal.addEventListener("abort", () => histories.delete(rows), { once: true });
		const history = smoothHistory(rows, signal, stop);
		histories.set(rows, history);
		return history;
	}
	function send(field: HTMLElement) {
		const list = listFor(field);
		const editor = field.querySelector<HTMLElement>("[data-message]");
		if (!list || !editor || hasOpenComposerPopup(field) || !findEnabledSend(field)) return;
		const { rows, scroller } = list;
		const reduced = prefersReducedMotion();
		if (reduced || !atEnd(scroller)) return;
		const motion = historyFor(rows);
		motion?.capture();
		const controller = new AbortController();
		const { signal } = controller;
		const timeout = window.setTimeout(() => controller.abort(), 3000);
		const stop = () => controller.abort();
		listeners.signal.addEventListener("abort", stop, { signal, once: true });
		signal.addEventListener("abort", () => clearTimeout(timeout), { once: true });
		let tail = rows.lastElementChild;
		while (tail?.querySelector("[data-pending]")) tail = tail.previousElementSibling;
		const unlock = lockHeight(field, signal);
		nextMessage(rows, tail ?? rows, signal, claimed, bubble => {
			unlock();
			motion?.adjust();
			enter(bubble);
		});
		pulse(field, editor, signal);
	}

	// Never intercept and replay a send. Pi receives the original event,
	// including Alt+Enter and native button activation, in the same turn.
	window.addEventListener("keydown", (e) => {
		if (e.key !== "Enter" || e.shiftKey || e.metaKey || e.ctrlKey || e.isComposing || e.defaultPrevented) return;
		if (!e.altKey && matchMedia("(pointer: coarse)").matches) return;
		const editor = e.target instanceof Element && e.target.closest("[data-message]");
		if (!editor || editor.matches("[data-composing]")) return;
		if (e.repeat || editor.matches("[data-empty]")) return;
		const field = editor.closest<HTMLElement>("[data-composer-field]");
		if (field) send(field);
	}, opts);
	window.addEventListener("click", (e) => {
		if (e.defaultPrevented || e.button !== 0 || !(e.target instanceof Element)) return;
		const field = e.target.closest("[data-composer-send]")?.closest<HTMLElement>("[data-composer-field]");
		if (field) send(field);
	}, opts);
	return () => {
		listeners.abort();
	};
}

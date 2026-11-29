import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { act, type ClipboardEvent } from "react";
import { createRoot } from "react-dom/client";
import { clipboardImageTarget, useClipboardImages } from "../components/clipboard-images.tsx";

test("clipboard images stay with their draft and clear only after acceptance", async () => {
	const { document, window } = parseHTML("<html><body><main></main></body></html>");
	const globals = {
		window, document, Element: window.Element, IS_REACT_ACT_ENVIRONMENT: true,
		FileReader: class {
			result = "data:image/png;base64,iVBORw0KGgo=";
			onload?: () => void;
			readAsDataURL() { queueMicrotask(() => this.onload?.()); }
		},
	};
	const previous = Object.getOwnPropertyDescriptors(globalThis);
	for (const [key, value] of Object.entries(globals)) {
		Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	}
	const host = document.querySelector("main")!;
	const root = createRoot(host);
	let clipboard!: ReturnType<typeof useClipboardImages>;
	const png = new File(["image bytes"], "snip.png", { type: "image/png" });
	function Fixture() {
		clipboard = useClipboardImages();
		return <>
			<div data-testid="thinking-field"><div data-file-path-input="" contentEditable="true" /></div>
			<div data-testid="composer"><div data-file-path-input="" contentEditable="true" /></div>
			<div data-testid="other"><div data-file-path-input="" contentEditable="true" /></div>
			{clipboard.tray("question:1")}
		</>;
	}
	function paste(files: File[]) {
		let prevented = false;
		const event = { clipboardData: { files }, defaultPrevented: false,
			preventDefault() { prevented = true; } } as unknown as ClipboardEvent<HTMLElement>;
		clipboard.paste(event, "question:1", "thinking");
		return prevented;
	}
	try {
		await act(async () => root.render(<Fixture />));
		const target = (name: string) => host.querySelector('[data-testid="' + name + '"] [data-file-path-input]');
		assert.deepEqual(clipboardImageTarget(target("thinking-field"), host), { name: "thinking-field", channel: "thinking" });
		assert.deepEqual(clipboardImageTarget(target("composer"), host), { name: "composer", channel: "content" });
		assert.equal(clipboardImageTarget(target("other"), host), undefined);
		assert.equal(paste([]), false, "leave text pastes to the editor");
		await act(async () => {
			assert.equal(paste([png]), true);
			assert.equal(clipboard.pending("question:1"), true);
		});
		assert.equal(clipboard.pending("question:1"), false);
		const first = clipboard.images("question:1", "thinking");
		assert.equal(first.length, 1);
		assert.deepEqual(clipboard.images("question:1", "answer"), []);
		assert.deepEqual(clipboard.images("question:2", "thinking"), []);
		assert.match(host.innerHTML, /Pasted image 1/);
		await act(async () => { paste([png]); });
		await act(async () => clipboard.accepted("question:1", first));
		assert.equal(clipboard.images("question:1", "thinking").length, 1, "keep an image pasted after capture");
		await act(async () => {
			host.querySelector("button")!.dispatchEvent(new window.Event("click", { bubbles: true }));
		});
		assert.deepEqual(clipboard.images("question:1", "thinking"), []);
		await act(async () => { paste([new File(["svg"], "file.svg", { type: "image/svg+xml" })]); });
		assert.match(host.textContent ?? "", /Paste a PNG/);
	} finally {
		await act(async () => root.unmount());
		for (const key of Object.keys(globals)) {
			if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
			else Reflect.deleteProperty(globalThis, key);
		}
	}
});

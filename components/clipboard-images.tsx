import { useRef, useState, type ClipboardEvent } from "react";
import type { ImageContent } from "@earendil-works/pi-ai";

type Channel = "content" | "answer" | "thinking" | "readingThinking";
type Attachment = { channel: Channel; image: ImageContent; size: number };
const supported = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
// Leave room for base64 overhead and the rest of the request under the desktop body limit.
const maxClipboardBytes = 16 * 1024 * 1024;

const fields = {
	"composer": "content",
	"answer-field": "answer",
	"thinking-field": "thinking",
	"reading-thinking-field": "readingThinking",
	"practice-thinking-field": "content",
} as const;
const fieldSelector = Object.keys(fields).map(name => '[data-testid="' + name + '"]').join(",");

export function clipboardImageTarget(target: EventTarget | null, scope: HTMLElement) {
	if (!(target instanceof Element)) return;
	const editor = target.closest("[data-file-path-input]:not([contenteditable=false])");
	if (!editor) return;
	const field = editor.closest(fieldSelector);
	if (!field || !scope.contains(field)) return;
	const name = field.getAttribute("data-testid") as keyof typeof fields;
	return { name, channel: fields[name] };
}

function readImage(file: File): Promise<ImageContent> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onerror = () => reject(new Error("Could not read the clipboard image."));
		reader.onload = () => {
			const data = typeof reader.result === "string" ? reader.result.split(",", 2)[1] : undefined;
			if (data) resolve({ type: "image", mimeType: file.type, data });
			else reject(new Error("The clipboard image was empty."));
		};
		reader.readAsDataURL(file);
	});
}

type Draft = { attachments: Attachment[]; pending: boolean; notice?: string };
function editDraft(drafts: Map<string, Draft>, key: string): Draft {
	let draft = drafts.get(key);
	if (!draft) {
		draft = { attachments: [], pending: false };
		drafts.set(key, draft);
	}
	return draft;
}

export function useClipboardImages() {
	const drafts = useRef(new Map<string, Draft>()).current;
	const [, refresh] = useState(0);
	const changed = () => refresh(version => version + 1);
	return {
		pending: (key: string) => drafts.get(key)?.pending ?? false,
		images: (key: string, channel: Channel) => drafts.get(key)?.attachments.filter(item => item.channel === channel).map(item => item.image) ?? [],
		accepted(key: string, images: readonly ImageContent[]) {
			const draft = drafts.get(key);
			if (!draft || !images.length) return;
			const submitted = new Set(images);
			draft.attachments = draft.attachments.filter(item => !submitted.has(item.image));
			if (!draft.attachments.length && !draft.pending && !draft.notice) drafts.delete(key);
			changed();
		},
		paste(event: ClipboardEvent<HTMLElement>, key: string, channel: Channel) {
			const files = Array.from(event.clipboardData.files).filter(file => file.type.startsWith("image/"));
			if (!files.length || event.defaultPrevented) return;
			event.preventDefault();
			const draft = editDraft(drafts, key);
			if (draft.pending) return;
			if (files.some(file => !supported.has(file.type))) {
				draft.notice = "Paste a PNG, JPEG, WebP, or GIF image.";
				changed();
				return;
			}
			const bytes = files.reduce((sum, file) => sum + file.size, 0);
			const attachedBytes = draft.attachments.reduce((sum, item) => sum + item.size, 0);
			if (bytes + attachedBytes > maxClipboardBytes) {
				draft.notice = "Clipboard images must total 16 MiB or less per message.";
				changed();
				return;
			}
			draft.pending = true;
			draft.notice = undefined;
			changed();
			void Promise.all(files.map(async file => ({ channel, image: await readImage(file), size: file.size }))).then(attachments => {
				draft.attachments.push(...attachments);
			}).catch(() => {
				draft.notice = "Could not read the clipboard image.";
			}).finally(() => {
				draft.pending = false;
				changed();
			});
		},
		tray(key: string) {
			const draft = drafts.get(key);
			if (!draft || (!draft.attachments.length && !draft.pending && !draft.notice)) return null;
			return (
				<div className="space-y-2 px-4 pt-2">
					{draft.pending && <p role="status" className="text-xs text-muted-foreground">Adding screenshot…</p>}
					{draft.notice && <p role="alert" className="text-xs text-destructive">{draft.notice}</p>}
					{draft.attachments.length > 0 && <ul aria-label="Clipboard attachments" className="flex flex-wrap gap-2">
						{draft.attachments.map(({ image }, index) => (
							<li key={index} className="relative">
								{/* These are local Clipboard images, held with the unsent draft. */}
								{/* eslint-disable-next-line @next/next/no-img-element */}
								<img alt={"Pasted image " + (index + 1)} src={"data:" + image.mimeType + ";base64," + image.data} className="h-14 w-20 rounded border object-contain" />
								<button type="button" aria-label={"Remove pasted image " + (index + 1)} className="absolute -right-1 -top-1 grid size-5 place-items-center rounded-full border bg-card text-xs" onClick={() => {
									draft.attachments = draft.attachments.filter(item => item.image !== image);
									changed();
								}}>×</button>
							</li>
						))}
					</ul>}
				</div>
			);
		},
	};
}

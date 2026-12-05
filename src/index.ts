/**
 * `@c9up/orbit-camera` — take a photo or pick pictures, one call in the
 * browser and on a phone:
 *
 *     import { appendPicture, pickImages, takePhoto } from '@c9up/orbit-camera'
 *     const photo = await takePhoto({ maxWidth: 1600, maxHeight: 1600 })
 *     if (photo !== null) {
 *       const form = new FormData()
 *       appendPicture(form, 'photo', photo)
 *       await server.fetch('/photos', { method: 'POST', body: form })
 *     }
 *
 * In the browser this is `<input type=file accept=image/*>` (with `capture`
 * for a photo, which opens the camera on a phone's browser); call it from a
 * click, or the browser refuses to open the chooser. The picture is decoded,
 * scaled and encoded again on a canvas. On a phone, React Native's bundler
 * takes index.rn.ts instead, which calls the app's OrbitCamera module. On the
 * server every call rejects with `E_ORBIT_CAMERA_UNAVAILABLE`.
 */
// Not `export * as errors from`: React Native's Babel preset (what Metro runs
// over node_modules) does not transform an export namespace, and the bundle fails.
import * as errors from "./errors.js";
import {
	type PickOptions,
	type Picture,
	type PictureOptions,
	type ResolvedOptions,
	resolveLimit,
	resolveOptions,
	scaledSize,
} from "./picture.js";

export type { PickOptions, Picture, PictureOptions } from "./picture.js";
export { errors };

/** The pictures this page wrote, by their `blob:` URL: what `appendPicture` uploads. */
const written = new Map<string, Blob>();
/**
 * Ends the chooser still waiting, with nothing chosen. A browser without the
 * input's `cancel` event never says the user backed out: the next call ends
 * the earlier one instead of finding it still open.
 */
let pending: (() => void) | undefined;

function page(): Document {
	if (typeof document === "undefined") {
		throw new errors.E_ORBIT_CAMERA_UNAVAILABLE([
			"no camera or picker on the server: call it from the browser or the phone",
		]);
	}
	return document;
}

/** Open the browser's file chooser; the files the user chose, none when they backed out. */
function choose(
	doc: Document,
	capture: boolean,
	multiple: boolean,
): Promise<File[]> {
	pending?.();
	const input = doc.createElement("input");
	input.type = "file";
	input.accept = "image/*";
	input.multiple = multiple;
	if (capture) input.setAttribute("capture", "environment");
	input.style.display = "none";
	return new Promise<File[]>((resolve, reject) => {
		const close = () => {
			if (pending === end) pending = undefined;
			input.remove();
		};
		const done = (files: File[]) => {
			close();
			resolve(files);
		};
		const end = () => done([]);
		pending = end;
		input.addEventListener("change", () => done(Array.from(input.files ?? [])));
		input.addEventListener("cancel", end);
		try {
			// In the document: some browsers open no chooser for a detached input.
			doc.body.append(input);
			input.click();
		} catch (error) {
			// Outside a user's click the browser refuses to open the chooser.
			close();
			reject(
				new errors.E_ORBIT_CAMERA_FAILED(
					[
						"this browser refused to open the file chooser: call it from a click",
					],
					{ cause: error },
				),
			);
		}
	});
}

function draw(
	bitmap: ImageBitmap,
	width: number,
	height: number,
	png: boolean,
	quality: number,
	doc: Document,
): Promise<Blob> {
	const type = png ? "image/png" : "image/jpeg";
	const paint = (
		context: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
	) => {
		if (!png) {
			// A JPEG has no transparency: what was transparent becomes white, not black.
			context.fillStyle = "#fff";
			context.fillRect(0, 0, width, height);
		}
		context.drawImage(bitmap, 0, 0, width, height);
	};
	if (typeof OffscreenCanvas === "function") {
		const canvas = new OffscreenCanvas(width, height);
		const context = canvas.getContext("2d");
		if (context === null) return Promise.reject(noCanvas());
		paint(context);
		return canvas.convertToBlob({ type, quality });
	}
	const canvas = doc.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext("2d");
	if (context === null) return Promise.reject(noCanvas());
	paint(context);
	return new Promise((resolve, reject) =>
		canvas.toBlob(
			(blob) => (blob === null ? reject(noCanvas()) : resolve(blob)),
			type,
			quality,
		),
	);
}

function noCanvas(): Error {
	return new errors.E_ORBIT_CAMERA_FAILED([
		"this browser could not draw the picture on a canvas",
	]);
}

/** Decode `file` upright, scale it, encode it again: no metadata survives. */
async function write(
	file: File,
	options: ResolvedOptions,
	doc: Document,
): Promise<Picture> {
	let bitmap: ImageBitmap;
	try {
		// Turned upright by its EXIF orientation (the default `from-image`).
		bitmap = await createImageBitmap(file);
	} catch (error) {
		throw new errors.E_ORBIT_CAMERA_UNREADABLE(
			[`this browser cannot decode ${file.type || "the picture"}`],
			{ cause: error },
		);
	}
	try {
		const png = file.type === "image/png";
		const size = scaledSize(bitmap.width, bitmap.height, options);
		const blob = await draw(
			bitmap,
			size.width,
			size.height,
			png,
			options.quality,
			doc,
		);
		const uri = URL.createObjectURL(blob);
		written.set(uri, blob);
		return {
			uri,
			name: `${crypto.randomUUID()}.${png ? "png" : "jpg"}`,
			mimeType: png ? "image/png" : "image/jpeg",
			width: size.width,
			height: size.height,
			size: blob.size,
		};
	} finally {
		bitmap.close();
	}
}

/**
 * Take a photo: the camera on a phone's browser, a file chooser on a
 * computer. `null` when the user backs out.
 */
export async function takePhoto(
	options: PictureOptions = {},
): Promise<Picture | null> {
	const resolved = resolveOptions(options);
	const doc = page();
	const [file] = await choose(doc, true, false);
	return file === undefined ? null : write(file, resolved, doc);
}

/** Pick up to `limit` pictures. An empty list when the user backs out. */
export async function pickImages(
	options: PickOptions = {},
): Promise<Picture[]> {
	const resolved = resolveOptions(options);
	const limit = resolveLimit(options.limit);
	const doc = page();
	const files = await choose(doc, false, limit > 1);
	const pictures: Picture[] = [];
	try {
		for (const file of files.slice(0, limit)) {
			pictures.push(await write(file, resolved, doc));
		}
	} catch (error) {
		for (const done of pictures) forget(done.uri);
		throw error;
	}
	return pictures;
}

/**
 * Add `picture` to `form` as a file under `field`, for an upload through
 * orbit's server connection (`server.fetch(path, { method: 'POST', body: form })`),
 * which a ream route reads with `request.file(field)`.
 */
export function appendPicture(
	form: FormData,
	field: string,
	picture: Picture,
): void {
	const blob = written.get(picture.uri);
	if (blob === undefined) {
		throw new errors.E_ORBIT_CAMERA_FOREIGN_PICTURE([
			"appendPicture uploads only a picture takePhoto or pickImages returned on this page",
		]);
	}
	form.append(field, blob, picture.name);
}

function forget(uri: string): void {
	written.delete(uri);
	URL.revokeObjectURL(uri);
}

/** Let the browser free the picture once it is no longer needed. */
export async function discardPicture(picture: Picture): Promise<void> {
	if (!written.has(picture.uri)) {
		throw new errors.E_ORBIT_CAMERA_FOREIGN_PICTURE([
			"not a picture takePhoto or pickImages returned on this page",
		]);
	}
	forget(picture.uri);
}

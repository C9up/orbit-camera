/**
 * `@c9up/orbit-camera` on a phone: the app's OrbitCamera TurboModule
 * (android/…/OrbitCameraModule.kt), which React Native's autolinking adds to
 * an app built by `ream android:*`. React Native's bundler takes this file in
 * place of index.ts; it exports what index.ts exports.
 */
import type { ErrorClass, Exception } from "@c9up/flare";
// Not `export * as errors from`: React Native's Babel preset (what Metro runs
// over node_modules) does not transform an export namespace, and the bundle fails.
import * as errors from "./errors.js";
import {
	isPicture,
	type PickOptions,
	type Picture,
	type PictureOptions,
	type ResolvedOptions,
	resolveLimit,
	resolveOptions,
} from "./picture.js";

export type { PickOptions, Picture, PictureOptions } from "./picture.js";
export { errors };

/** The codes the native module rejects with, each to its error. */
const NATIVE_CODES: ReadonlyMap<string, ErrorClass<[string]>> = new Map([
	["E_ORBIT_CAMERA_UNAVAILABLE", errors.E_ORBIT_CAMERA_UNAVAILABLE],
	["E_ORBIT_CAMERA_PERMISSION_DENIED", errors.E_ORBIT_CAMERA_PERMISSION_DENIED],
	["E_ORBIT_CAMERA_BUSY", errors.E_ORBIT_CAMERA_BUSY],
	["E_ORBIT_CAMERA_INVALID_OPTIONS", errors.E_ORBIT_CAMERA_INVALID_OPTIONS],
	["E_ORBIT_CAMERA_UNREADABLE", errors.E_ORBIT_CAMERA_UNREADABLE],
	["E_ORBIT_CAMERA_FOREIGN_PICTURE", errors.E_ORBIT_CAMERA_FOREIGN_PICTURE],
	["E_ORBIT_CAMERA_FAILED", errors.E_ORBIT_CAMERA_FAILED],
]);

interface NativeCamera {
	takePhoto(options: ResolvedOptions): Promise<unknown>;
	pickImages(options: ResolvedOptions & { limit: number }): Promise<unknown>;
	discard(uri: string): Promise<void>;
}

function isNativeCamera(value: unknown): value is NativeCamera {
	return (
		typeof value === "object" &&
		value !== null &&
		["takePhoto", "pickImages", "discard"].every(
			(name) => typeof Reflect.get(value, name) === "function",
		)
	);
}

/**
 * OrbitCamera, as TurboModuleRegistry finds a module: the TurboModule proxy,
 * then `nativeModuleProxy` — the only one a bridgeless app installs.
 */
function lookup(): NativeCamera | undefined {
	const proxy: unknown = Reflect.get(globalThis, "__turboModuleProxy");
	if (typeof proxy === "function") {
		const module: unknown = Reflect.apply(proxy, undefined, ["OrbitCamera"]);
		if (isNativeCamera(module)) return module;
	}
	const modules: unknown = Reflect.get(globalThis, "nativeModuleProxy");
	if (typeof modules === "object" && modules !== null) {
		const module: unknown = Reflect.get(modules, "OrbitCamera");
		if (isNativeCamera(module)) return module;
	}
	return undefined;
}

let cached: NativeCamera | undefined;

function native(): NativeCamera {
	cached ??= lookup();
	if (cached === undefined) {
		throw new errors.E_ORBIT_CAMERA_UNAVAILABLE([
			"the OrbitCamera module is not in the app: build it with `ream android:*`, whose autolinking adds it",
		]);
	}
	return cached;
}

/** The module's rejection, under its own code. */
function failure(error: unknown): Exception {
	const code: unknown =
		typeof error === "object" && error !== null
			? Reflect.get(error, "code")
			: undefined;
	const Failure =
		(typeof code === "string" ? NATIVE_CODES.get(code) : undefined) ??
		errors.E_ORBIT_CAMERA_FAILED;
	return new Failure([error instanceof Error ? error.message : String(error)], {
		cause: error,
	});
}

async function call<T>(run: () => Promise<T>): Promise<T> {
	try {
		return await run();
	} catch (error) {
		throw failure(error);
	}
}

/**
 * The pictures this run of the app wrote. `appendPicture` uploads only these:
 * a `Picture` rebuilt from elsewhere (a server's answer, a stored object)
 * cannot point an upload at another file of the app.
 */
const written = new Set<string>();

function picture(value: unknown): Picture {
	if (!isPicture(value) || !value.uri.startsWith("file:///")) {
		throw new errors.E_ORBIT_CAMERA_FAILED([
			"the OrbitCamera module returned something that is not a picture",
		]);
	}
	written.add(value.uri);
	return {
		uri: value.uri,
		name: value.name,
		mimeType: value.mimeType,
		width: value.width,
		height: value.height,
		size: value.size,
	};
}

/**
 * Take a photo with the phone's camera app. `null` when the user backs out.
 * An app that declares the CAMERA permission is asked for it first; one that
 * does not needs no permission at all.
 */
export async function takePhoto(
	options: PictureOptions = {},
): Promise<Picture | null> {
	const resolved = resolveOptions(options);
	const camera = native();
	const taken = await call(() => camera.takePhoto(resolved));
	return taken === null ? null : picture(taken);
}

/**
 * Pick up to `limit` pictures with the photo picker, which needs no storage
 * permission. An empty list when the user backs out.
 */
export async function pickImages(
	options: PickOptions = {},
): Promise<Picture[]> {
	const resolved = resolveOptions(options);
	const limit = resolveLimit(options.limit);
	const camera = native();
	const picked = await call(() => camera.pickImages({ ...resolved, limit }));
	if (!Array.isArray(picked)) {
		throw new errors.E_ORBIT_CAMERA_FAILED([
			"the OrbitCamera module returned something that is not a list of pictures",
		]);
	}
	return picked.map(picture);
}

/** The part React Native's FormData sends as a file: it reads the file at `uri`. */
interface FilePart {
	uri: string;
	name: string;
	type: string;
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
	if (!written.has(picture.uri)) {
		throw new errors.E_ORBIT_CAMERA_FOREIGN_PICTURE([
			"appendPicture uploads only a picture takePhoto or pickImages returned in this run of the app",
		]);
	}
	const part: FilePart = {
		uri: picture.uri,
		name: picture.name,
		type: picture.mimeType,
	};
	// React Native's FormData takes this object where the DOM's types say Blob.
	Reflect.apply(form.append, form, [field, part]);
}

/**
 * Delete the picture's file from the app's cache once it is no longer needed.
 * Only a picture this run wrote and has not discarded yet: the module's own
 * check (a file of its pictures folder) is the second barrier, not the first.
 */
export async function discardPicture(picture: Picture): Promise<void> {
	if (!written.has(picture.uri)) {
		throw new errors.E_ORBIT_CAMERA_FOREIGN_PICTURE([
			"discardPicture deletes only a picture takePhoto or pickImages returned in this run of the app",
		]);
	}
	const camera = native();
	await call(() => camera.discard(picture.uri));
	written.delete(picture.uri);
}

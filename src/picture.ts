/**
 * What both entries share: the options a call takes, the picture it returns,
 * and the checks an option goes through before anything opens.
 */
import { E_ORBIT_CAMERA_INVALID_OPTIONS } from "./errors.js";

/** How a picture is written before it is handed back. */
export interface PictureOptions {
	/** Scale down (never up) so the width is at most this, in pixels. */
	maxWidth?: number;
	/** Scale down (never up) so the height is at most this, in pixels. */
	maxHeight?: number;
	/** JPEG quality, 0 to 1 (default 0.9). A PNG is lossless and ignores it. */
	quality?: number;
}

export interface PickOptions extends PictureOptions {
	/** How many pictures the user may pick, 1 (the default) to 100. */
	limit?: number;
}

/**
 * A picture taken or picked. The file is written again by this package: turned
 * upright, scaled to the options, and stripped of its metadata (the location a
 * camera writes into EXIF goes with it). A PNG stays a PNG, anything else
 * becomes a JPEG.
 */
export interface Picture {
	/**
	 * Where the file is: `file:///…` in the app's cache on a phone, `blob:…` in
	 * the browser. orbit's `<img src>` shows it; `appendPicture` uploads it.
	 */
	readonly uri: string;
	/** A file name for the upload, `<random>.jpg` or `<random>.png`. */
	readonly name: string;
	readonly mimeType: "image/jpeg" | "image/png";
	readonly width: number;
	readonly height: number;
	/** The file's size in bytes. */
	readonly size: number;
}

/** No side, given or decoded, is larger than this. */
export const MAX_SIDE = 16_384;
/**
 * No picture is written with more pixels than this (4096 x 4096, 64 MB
 * decoded): a 50-megapixel photo is scaled down to it. It is also the largest
 * canvas Safari draws.
 */
export const MAX_PIXELS = 16_777_216;
/** The most pictures one `pickImages` call returns. */
export const MAX_LIMIT = 100;
export const DEFAULT_QUALITY = 0.9;

/** What a platform receives: every option filled in and checked. */
export interface ResolvedOptions {
	maxWidth: number;
	maxHeight: number;
	quality: number;
}

function side(name: string, value: number | undefined): number {
	if (value === undefined) return MAX_SIDE;
	if (!Number.isInteger(value) || value < 1 || value > MAX_SIDE) {
		throw new E_ORBIT_CAMERA_INVALID_OPTIONS([
			`${name} is a whole number of pixels from 1 to ${MAX_SIDE}`,
		]);
	}
	return value;
}

export function resolveOptions(options: PictureOptions = {}): ResolvedOptions {
	const quality = options.quality ?? DEFAULT_QUALITY;
	if (!Number.isFinite(quality) || quality < 0 || quality > 1) {
		throw new E_ORBIT_CAMERA_INVALID_OPTIONS(["quality is from 0 to 1"]);
	}
	return {
		maxWidth: side("maxWidth", options.maxWidth),
		maxHeight: side("maxHeight", options.maxHeight),
		quality,
	};
}

export function resolveLimit(limit: number | undefined): number {
	if (limit === undefined) return 1;
	if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
		throw new E_ORBIT_CAMERA_INVALID_OPTIONS([
			`limit is a whole number from 1 to ${MAX_LIMIT}`,
		]);
	}
	return limit;
}

/**
 * The size a picture is written at: inside both bounds and `MAX_PIXELS`,
 * each side within a pixel of its exact scaled size, never enlarged. The
 * phone's module computes the same.
 */
export function scaledSize(
	width: number,
	height: number,
	options: ResolvedOptions,
): { width: number; height: number } {
	const scale = Math.min(
		1,
		options.maxWidth / width,
		options.maxHeight / height,
		Math.sqrt(MAX_PIXELS / (width * height)),
	);
	const exactWidth = width * scale;
	const exactHeight = height * scale;
	const w = Math.max(1, Math.round(exactWidth));
	const h = Math.max(1, Math.round(exactHeight));
	if (w * h <= MAX_PIXELS) return { width: w, height: h };
	// Rounded to the nearest, both sides can overshoot the budget. Each side
	// then stays within a pixel of its exact size, floored or ceiled, and
	// the largest of those that fits wins (both floored always fits).
	const floorWidth = Math.max(1, Math.floor(exactWidth));
	const floorHeight = Math.max(1, Math.floor(exactHeight));
	const ceilWidth = Math.min(options.maxWidth, Math.ceil(exactWidth));
	const ceilHeight = Math.min(options.maxHeight, Math.ceil(exactHeight));
	let best = { width: floorWidth, height: floorHeight };
	for (const [cw, ch] of [
		[floorWidth, Math.max(floorHeight, ceilHeight)],
		[Math.max(floorWidth, ceilWidth), floorHeight],
	] as const) {
		if (cw * ch <= MAX_PIXELS && cw * ch > best.width * best.height) {
			best = { width: cw, height: ch };
		}
	}
	return best;
}

/** Whether `value` has the shape of a picture (the platform checks where it points). */
export function isPicture(value: unknown): value is Picture {
	if (typeof value !== "object" || value === null) return false;
	const mimeType: unknown = Reflect.get(value, "mimeType");
	return (
		typeof Reflect.get(value, "uri") === "string" &&
		typeof Reflect.get(value, "name") === "string" &&
		(mimeType === "image/jpeg" || mimeType === "image/png") &&
		typeof Reflect.get(value, "width") === "number" &&
		typeof Reflect.get(value, "height") === "number" &&
		typeof Reflect.get(value, "size") === "number"
	);
}

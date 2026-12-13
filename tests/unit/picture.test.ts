import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
	isPicture,
	MAX_LIMIT,
	MAX_PIXELS,
	MAX_SIDE,
	resolveLimit,
	resolveOptions,
	scaledSize,
} from "../../src/picture.js";

describe("options", () => {
	it("fills in no bound and a quality of 0.9", () => {
		expect(resolveOptions()).toEqual({
			maxWidth: MAX_SIDE,
			maxHeight: MAX_SIDE,
			quality: 0.9,
		});
		expect(resolveOptions({ maxWidth: 800, quality: 0 })).toEqual({
			maxWidth: 800,
			maxHeight: MAX_SIDE,
			quality: 0,
		});
	});

	it.each([
		{ maxWidth: 0 },
		{ maxWidth: 1.5 },
		{ maxHeight: MAX_SIDE + 1 },
		{ maxHeight: Number.NaN },
		{ quality: -0.1 },
		{ quality: 1.1 },
		{ quality: Number.NaN },
	])("refuses %o", (options) => {
		expect(() => resolveOptions(options)).toThrow(
			expect.objectContaining({ code: "E_ORBIT_CAMERA_INVALID_OPTIONS" }),
		);
	});

	it("takes a limit from 1 to 100, 1 by default", () => {
		expect(resolveLimit(undefined)).toBe(1);
		expect(resolveLimit(MAX_LIMIT)).toBe(MAX_LIMIT);
		for (const limit of [0, 2.5, MAX_LIMIT + 1]) {
			expect(() => resolveLimit(limit)).toThrow(
				expect.objectContaining({ code: "E_ORBIT_CAMERA_INVALID_OPTIONS" }),
			);
		}
	});
});

describe("the size a picture is written at", () => {
	const bounds = (maxWidth: number, maxHeight: number) =>
		resolveOptions({ maxWidth, maxHeight });

	it("scales into both bounds and keeps the aspect", () => {
		expect(scaledSize(4000, 3000, bounds(1600, 1600))).toEqual({
			width: 1600,
			height: 1200,
		});
		expect(scaledSize(3000, 4000, bounds(1600, 1000))).toEqual({
			width: 750,
			height: 1000,
		});
	});

	it("never enlarges", () => {
		expect(scaledSize(640, 480, bounds(1600, 1600))).toEqual({
			width: 640,
			height: 480,
		});
	});

	it("keeps a 50-megapixel photo within the pixel budget", () => {
		// Rounded, 8160 x 6120 would give 4730 x 3547: 94 pixels over.
		expect(scaledSize(8160, 6120, resolveOptions())).toEqual({
			width: 4729,
			height: 3547,
		});
	});

	it("stays within the bounds and the pixel budget, each side within a pixel of its exact size", () => {
		for (const [maxWidth, maxHeight] of [
			[MAX_SIDE, MAX_SIDE],
			[4729, 4000],
			[9000, 5850],
		] as const) {
			const options = bounds(maxWidth, maxHeight);
			for (let width = 3000; width <= MAX_SIDE; width += 37) {
				for (const height of [1, 7, 480, 3001, 6120, 9999, MAX_SIDE]) {
					const scale = Math.min(
						1,
						maxWidth / width,
						maxHeight / height,
						Math.sqrt(MAX_PIXELS / (width * height)),
					);
					const size = scaledSize(width, height, options);
					expect(size.width * size.height).toBeLessThanOrEqual(MAX_PIXELS);
					expect(size.width).toBeLessThanOrEqual(Math.min(width, maxWidth));
					expect(size.height).toBeLessThanOrEqual(Math.min(height, maxHeight));
					expect(Math.abs(size.width - width * scale)).toBeLessThan(1);
					expect(
						Math.abs(size.height - Math.max(1, height * scale)),
					).toBeLessThan(1);
				}
			}
		}
	});

	it("is the same rule as the Android module's", () => {
		const kotlin =
			ts.sys.readFile(
				ts.sys.resolvePath(
					"android/src/main/java/com/c9up/orbit/camera/OrbitCameraModule.kt",
				),
			) ?? "";
		expect(kotlin).toContain(
			`MAX_SIDE = ${MAX_SIDE.toLocaleString("en").replaceAll(",", "_")}`,
		);
		expect(kotlin).toContain(
			`MAX_PIXELS = ${MAX_PIXELS.toLocaleString("en").replaceAll(",", "_")}.0`,
		);
		expect(kotlin).toContain(`MAX_LIMIT = ${MAX_LIMIT}`);
	});
});

describe("isPicture", () => {
	const picture = {
		uri: "file:///cache/orbit-camera/pictures/a.jpg",
		name: "a.jpg",
		mimeType: "image/jpeg",
		width: 1,
		height: 1,
		size: 10,
	};

	it("takes a picture's shape", () => {
		expect(isPicture(picture)).toBe(true);
	});

	it.each([
		null,
		"file:///a.jpg",
		{ ...picture, mimeType: "image/gif" },
		{ ...picture, width: "1" },
		{ ...picture, uri: undefined },
	])("refuses %o", (value) => {
		expect(isPicture(value)).toBe(false);
	});
});

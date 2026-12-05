/**
 * On a phone: the app's OrbitCamera module, found the way React Native finds
 * a TurboModule, its answers checked, its rejections named.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Picture } from "../../src/picture.js";

afterEach(() => {
	Reflect.deleteProperty(globalThis, "__turboModuleProxy");
	Reflect.deleteProperty(globalThis, "nativeModuleProxy");
	vi.resetModules();
});

const photo: Picture = {
	uri: "file:///data/user/0/app/cache/orbit-camera/pictures/a.jpg",
	name: "a.jpg",
	mimeType: "image/jpeg",
	width: 1600,
	height: 1200,
	size: 250_000,
};

function rejection(code: string) {
	return Object.assign(new Error(`native ${code}`), { code });
}

/** A module answering as OrbitCameraModule.kt does; `calls` records what it was asked. */
function fakeCamera(
	answers: {
		takePhoto?: () => Promise<unknown>;
		pickImages?: () => Promise<unknown>;
		discard?: () => Promise<void>;
	} = {},
) {
	const calls: { method: string; argument: unknown }[] = [];
	return {
		calls,
		module: {
			takePhoto: async (options: unknown) => {
				calls.push({ method: "takePhoto", argument: options });
				return answers.takePhoto ? answers.takePhoto() : photo;
			},
			pickImages: async (options: unknown) => {
				calls.push({ method: "pickImages", argument: options });
				return answers.pickImages ? answers.pickImages() : [photo];
			},
			discard: async (uri: string) => {
				calls.push({ method: "discard", argument: uri });
				return answers.discard ? answers.discard() : undefined;
			},
		},
	};
}

function install(module: object) {
	Reflect.set(globalThis, "__turboModuleProxy", (name: string) =>
		name === "OrbitCamera" ? module : undefined,
	);
}

async function load() {
	return import("../../src/index.rn.js");
}

/** A FormData stand-in that keeps what was appended, as React Native's does. */
function form() {
	const parts: unknown[][] = [];
	const value = new FormData();
	Reflect.set(value, "append", (...args: unknown[]) => parts.push(args));
	return { parts, value };
}

describe("takePhoto", () => {
	it("hands the checked options to the module and returns its picture", async () => {
		const { calls, module } = fakeCamera();
		install(module);
		const { takePhoto } = await load();
		expect(await takePhoto({ maxWidth: 1600, maxHeight: 1600 })).toEqual(photo);
		expect(calls).toEqual([
			{
				method: "takePhoto",
				argument: { maxWidth: 1600, maxHeight: 1600, quality: 0.9 },
			},
		]);
	});

	it("is null when the user backs out of the camera", async () => {
		install(fakeCamera({ takePhoto: async () => null }).module);
		const { takePhoto } = await load();
		expect(await takePhoto()).toBeNull();
	});

	it("refuses bad options before the camera opens", async () => {
		const { calls, module } = fakeCamera();
		install(module);
		const { takePhoto } = await load();
		await expect(takePhoto({ quality: 2 })).rejects.toMatchObject({
			code: "E_ORBIT_CAMERA_INVALID_OPTIONS",
		});
		expect(calls).toEqual([]);
	});

	it("names the module's rejection", async () => {
		install(
			fakeCamera({
				takePhoto: () =>
					Promise.reject(rejection("E_ORBIT_CAMERA_PERMISSION_DENIED")),
			}).module,
		);
		const { errors, takePhoto } = await load();
		const error = await takePhoto().catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(errors.E_ORBIT_CAMERA_PERMISSION_DENIED);
		expect(error).toMatchObject({
			code: "E_ORBIT_CAMERA_PERMISSION_DENIED",
			cause: expect.objectContaining({
				message: "native E_ORBIT_CAMERA_PERMISSION_DENIED",
			}),
		});
	});

	it("names an unknown rejection E_ORBIT_CAMERA_FAILED", async () => {
		install(fakeCamera({ takePhoto: () => Promise.reject("boom") }).module);
		const { takePhoto } = await load();
		await expect(takePhoto()).rejects.toMatchObject({
			code: "E_ORBIT_CAMERA_FAILED",
		});
	});

	it("refuses an answer that is not a picture file", async () => {
		install(
			fakeCamera({
				takePhoto: async () => ({ ...photo, uri: "content://media/1" }),
			}).module,
		);
		const { takePhoto } = await load();
		await expect(takePhoto()).rejects.toMatchObject({
			code: "E_ORBIT_CAMERA_FAILED",
		});
	});
});

describe("pickImages", () => {
	it("hands the limit over and returns every picture", async () => {
		const second = {
			...photo,
			uri: photo.uri.replace("a.jpg", "b.png"),
			mimeType: "image/png",
		};
		const { calls, module } = fakeCamera({
			pickImages: async () => [photo, second],
		});
		install(module);
		const { pickImages } = await load();
		expect(await pickImages({ limit: 5, quality: 0.5 })).toEqual([
			photo,
			second,
		]);
		expect(calls[0]?.argument).toEqual({
			maxWidth: 16_384,
			maxHeight: 16_384,
			quality: 0.5,
			limit: 5,
		});
	});

	it("is an empty list when the user backs out", async () => {
		install(fakeCamera({ pickImages: async () => [] }).module);
		const { pickImages } = await load();
		expect(await pickImages()).toEqual([]);
	});

	it("refuses an answer that is not a list", async () => {
		install(fakeCamera({ pickImages: async () => photo }).module);
		const { pickImages } = await load();
		await expect(pickImages()).rejects.toMatchObject({
			code: "E_ORBIT_CAMERA_FAILED",
		});
	});

	it("refuses a limit out of range", async () => {
		install(fakeCamera().module);
		const { pickImages } = await load();
		await expect(pickImages({ limit: 101 })).rejects.toMatchObject({
			code: "E_ORBIT_CAMERA_INVALID_OPTIONS",
		});
	});
});

describe("appendPicture and discardPicture", () => {
	it("appends the file part React Native's FormData uploads", async () => {
		install(fakeCamera().module);
		const { appendPicture, takePhoto } = await load();
		const taken = await takePhoto();
		if (taken === null) throw new Error("no photo");
		const { parts, value } = form();
		appendPicture(value, "photo", taken);
		expect(parts).toEqual([
			["photo", { uri: photo.uri, name: "a.jpg", type: "image/jpeg" }],
		]);
	});

	it("refuses a picture this run did not write", async () => {
		install(fakeCamera().module);
		const { appendPicture } = await load();
		const { parts, value } = form();
		expect(() =>
			appendPicture(value, "photo", {
				...photo,
				uri: "file:///data/user/0/app/databases/app.db",
			}),
		).toThrow(
			expect.objectContaining({ code: "E_ORBIT_CAMERA_FOREIGN_PICTURE" }),
		);
		expect(parts).toEqual([]);
	});

	it("deletes the file, after which the picture uploads no more", async () => {
		const { calls, module } = fakeCamera();
		install(module);
		const { appendPicture, discardPicture, takePhoto } = await load();
		const taken = await takePhoto();
		if (taken === null) throw new Error("no photo");
		await discardPicture(taken);
		expect(calls.at(-1)).toEqual({ method: "discard", argument: photo.uri });
		expect(() => appendPicture(form().value, "photo", taken)).toThrow(
			expect.objectContaining({ code: "E_ORBIT_CAMERA_FOREIGN_PICTURE" }),
		);
	});

	it("names the module's refusal of a foreign file, and keeps the picture", async () => {
		install(
			fakeCamera({
				discard: () =>
					Promise.reject(rejection("E_ORBIT_CAMERA_FOREIGN_PICTURE")),
			}).module,
		);
		const { appendPicture, discardPicture, takePhoto } = await load();
		const taken = await takePhoto();
		if (taken === null) throw new Error("no photo");
		await expect(discardPicture(taken)).rejects.toMatchObject({
			code: "E_ORBIT_CAMERA_FOREIGN_PICTURE",
		});
		// Not deleted: it still uploads.
		appendPicture(form().value, "photo", taken);
	});

	it("refuses a forged picture of the pictures folder before the module hears of it", async () => {
		const { calls, module } = fakeCamera();
		install(module);
		const { discardPicture } = await load();
		await expect(
			discardPicture({
				...photo,
				uri: "file:///data/user/0/app/cache/orbit-camera/pictures/forged.jpg",
			}),
		).rejects.toMatchObject({ code: "E_ORBIT_CAMERA_FOREIGN_PICTURE" });
		expect(calls).toEqual([]);
	});

	it("refuses a second discard of the same picture without calling the module again", async () => {
		const { calls, module } = fakeCamera();
		install(module);
		const { discardPicture, takePhoto } = await load();
		const taken = await takePhoto();
		if (taken === null) throw new Error("no photo");
		await discardPicture(taken);
		const discards = calls.filter((c) => c.method === "discard").length;
		await expect(discardPicture(taken)).rejects.toMatchObject({
			code: "E_ORBIT_CAMERA_FOREIGN_PICTURE",
		});
		expect(calls.filter((c) => c.method === "discard")).toHaveLength(discards);
	});
});

describe("finding the module", () => {
	it("falls back to nativeModuleProxy, the one a bridgeless app installs", async () => {
		Reflect.set(globalThis, "nativeModuleProxy", {
			OrbitCamera: fakeCamera().module,
		});
		const { takePhoto } = await load();
		expect(await takePhoto()).toEqual(photo);
	});

	it("is E_ORBIT_CAMERA_UNAVAILABLE in an app built without it", async () => {
		Reflect.set(globalThis, "__turboModuleProxy", () => undefined);
		const { pickImages, takePhoto } = await load();
		await expect(takePhoto()).rejects.toMatchObject({
			code: "E_ORBIT_CAMERA_UNAVAILABLE",
		});
		await expect(pickImages()).rejects.toMatchObject({
			code: "E_ORBIT_CAMERA_UNAVAILABLE",
		});
	});
});

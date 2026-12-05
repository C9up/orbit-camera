/**
 * In the browser: the file chooser, then the picture drawn again on a canvas
 * at its size. The DOM here is a stand-in that records what the code did.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The natural size of each test file, by name; a name missing here does not decode. */
const sizes = new Map([
	["photo.jpg", { width: 4000, height: 3000 }],
	["shot.png", { width: 800, height: 600 }],
	["small.jpg", { width: 320, height: 240 }],
]);

class FakeInput {
	type = "";
	accept = "";
	multiple = false;
	style = { display: "" };
	files: File[] | null = null;
	readonly attributes = new Map<string, string>();
	readonly listeners = new Map<string, () => void>();
	removed = false;
	setAttribute(name: string, value: string) {
		this.attributes.set(name, value);
	}
	addEventListener(type: string, listener: () => void) {
		this.listeners.set(type, listener);
	}
	remove() {
		this.removed = true;
	}
	click() {
		clicked(this);
	}
	choose(files: File[]) {
		this.files = files;
		this.listeners.get("change")?.();
	}
	cancel() {
		this.listeners.get("cancel")?.();
	}
}

/** What the canvas was asked to do, in order. */
let drawn: unknown[][] = [];
let inputs: FakeInput[] = [];
let clicked: (input: FakeInput) => void = () => {};
let urls = 0;

function context() {
	return {
		fillStyle: "",
		fillRect(...args: unknown[]) {
			drawn.push(["fillRect", this.fillStyle, ...args]);
		},
		drawImage(_image: unknown, ...args: unknown[]) {
			drawn.push(["drawImage", ...args]);
		},
	};
}

class FakeOffscreenCanvas {
	constructor(
		readonly width: number,
		readonly height: number,
	) {
		drawn.push(["canvas", width, height]);
	}
	getContext() {
		return context();
	}
	async convertToBlob(options: { type: string; quality: number }) {
		drawn.push(["encode", options.type, options.quality]);
		return new Blob(["encoded"], { type: options.type });
	}
}

const fakeDocument = {
	body: { append: () => {} },
	createElement(tag: string) {
		if (tag === "input") {
			const input = new FakeInput();
			inputs.push(input);
			return input;
		}
		const canvas = {
			width: 0,
			height: 0,
			getContext: () => context(),
			toBlob(done: (blob: Blob | null) => void, type: string, quality: number) {
				drawn.push(["canvas", canvas.width, canvas.height]);
				drawn.push(["encode", type, quality]);
				done(new Blob(["encoded"], { type }));
			},
		};
		return canvas;
	},
};

const closed: string[] = [];

beforeEach(() => {
	drawn = [];
	inputs = [];
	closed.length = 0;
	clicked = () => {};
	vi.stubGlobal("document", fakeDocument);
	vi.stubGlobal("OffscreenCanvas", FakeOffscreenCanvas);
	vi.stubGlobal("createImageBitmap", async (file: File) => {
		const size = sizes.get(file.name);
		if (size === undefined)
			throw new DOMException("cannot decode", "InvalidStateError");
		return { ...size, close: () => closed.push(file.name) };
	});
	vi.spyOn(URL, "createObjectURL").mockImplementation(
		() => `blob:test/${++urls}`,
	);
	vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.resetModules();
});

function file(name: string): File {
	return new File(["original bytes"], name, {
		type: name.endsWith(".png")
			? "image/png"
			: name.endsWith(".jpg")
				? "image/jpeg"
				: "image/heic",
	});
}

/** The user picks `names` as soon as the chooser opens. */
function picks(...names: string[]) {
	clicked = (input) => input.choose(names.map(file));
}

async function load() {
	return import("../../src/index.js");
}

describe("takePhoto", () => {
	it("opens the camera chooser and draws the photo again at its size", async () => {
		picks("photo.jpg");
		const { takePhoto } = await load();
		const photo = await takePhoto({
			maxWidth: 1600,
			maxHeight: 1600,
			quality: 0.8,
		});
		const [input] = inputs;
		expect(input?.attributes.get("capture")).toBe("environment");
		expect(input?.accept).toBe("image/*");
		expect(input?.multiple).toBe(false);
		expect(input?.removed).toBe(true);
		expect(photo).toMatchObject({
			uri: expect.stringMatching(/^blob:test\//),
			name: expect.stringMatching(/^[0-9a-f-]{36}\.jpg$/),
			mimeType: "image/jpeg",
			width: 1600,
			height: 1200,
			size: "encoded".length,
		});
		// White under a JPEG, then the picture, then the encoder at the quality.
		expect(drawn).toEqual([
			["canvas", 1600, 1200],
			["fillRect", "#fff", 0, 0, 1600, 1200],
			["drawImage", 0, 0, 1600, 1200],
			["encode", "image/jpeg", 0.8],
		]);
		expect(closed).toEqual(["photo.jpg"]);
	});

	it("is null when the user backs out", async () => {
		clicked = (input) => input.cancel();
		const { takePhoto } = await load();
		expect(await takePhoto()).toBeNull();
		expect(inputs[0]?.removed).toBe(true);
	});

	it("keeps a PNG a PNG, transparency included", async () => {
		picks("shot.png");
		const { takePhoto } = await load();
		expect(await takePhoto()).toMatchObject({
			mimeType: "image/png",
			name: expect.stringMatching(/\.png$/),
			width: 800,
			height: 600,
		});
		expect(drawn.some(([step]) => step === "fillRect")).toBe(false);
	});

	it("ends a chooser that never said it was closed when the next call opens one", async () => {
		const { takePhoto } = await load();
		const first = takePhoto();
		picks("small.jpg");
		const second = await takePhoto();
		expect(await first).toBeNull();
		expect(second).toMatchObject({ width: 320, height: 240 });
	});

	it("rejects with the browser's refusal when the chooser cannot open, and leaves no input behind", async () => {
		const refusal = new DOMException("not from a click", "NotAllowedError");
		clicked = () => {
			throw refusal;
		};
		const { takePhoto } = await load();
		const failed = await takePhoto().then(
			() => undefined,
			(error: unknown) => error,
		);
		expect(failed).toMatchObject({
			code: "E_ORBIT_CAMERA_FAILED",
			cause: refusal,
		});
		expect(inputs).toHaveLength(1);
		expect(inputs[0]?.removed).toBe(true);
		// Nothing is left pending: the next call opens its own chooser and ends it.
		picks("small.jpg");
		expect(await takePhoto()).toMatchObject({ width: 320, height: 240 });
		expect(inputs).toHaveLength(2);
	});

	it("names a picture this browser cannot decode", async () => {
		picks("photo.heic");
		const { takePhoto } = await load();
		await expect(takePhoto()).rejects.toMatchObject({
			code: "E_ORBIT_CAMERA_UNREADABLE",
		});
	});

	it("draws on a page canvas where there is no OffscreenCanvas", async () => {
		vi.stubGlobal("OffscreenCanvas", undefined);
		picks("small.jpg");
		const { takePhoto } = await load();
		expect(await takePhoto({ quality: 0.5 })).toMatchObject({ width: 320 });
		expect(drawn).toContainEqual(["encode", "image/jpeg", 0.5]);
	});

	it("refuses bad options before anything opens", async () => {
		const { takePhoto } = await load();
		await expect(takePhoto({ maxWidth: 0 })).rejects.toMatchObject({
			code: "E_ORBIT_CAMERA_INVALID_OPTIONS",
		});
		expect(inputs).toEqual([]);
	});
});

describe("pickImages", () => {
	it("lets the user choose several and keeps at most the limit", async () => {
		picks("photo.jpg", "shot.png", "small.jpg");
		const { pickImages } = await load();
		const pictures = await pickImages({ limit: 2 });
		expect(inputs[0]?.multiple).toBe(true);
		expect(inputs[0]?.attributes.has("capture")).toBe(false);
		expect(pictures.map((picture) => picture.mimeType)).toEqual([
			"image/jpeg",
			"image/png",
		]);
	});

	it("frees the pictures already written when a later one fails", async () => {
		picks("small.jpg", "photo.heic");
		const { appendPicture, pickImages } = await load();
		await expect(pickImages({ limit: 2 })).rejects.toMatchObject({
			code: "E_ORBIT_CAMERA_UNREADABLE",
		});
		expect(URL.revokeObjectURL).toHaveBeenCalledWith(`blob:test/${urls}`);
		expect(() =>
			appendPicture(new FormData(), "photo", {
				uri: `blob:test/${urls}`,
				name: "x.jpg",
				mimeType: "image/jpeg",
				width: 1,
				height: 1,
				size: 1,
			}),
		).toThrow(
			expect.objectContaining({ code: "E_ORBIT_CAMERA_FOREIGN_PICTURE" }),
		);
	});
});

describe("appendPicture and discardPicture", () => {
	it("appends the encoded file under its name", async () => {
		picks("small.jpg");
		const { appendPicture, takePhoto } = await load();
		const photo = await takePhoto();
		if (photo === null) throw new Error("no photo");
		const form = new FormData();
		appendPicture(form, "photo", photo);
		const part = form.get("photo");
		expect(part).toBeInstanceOf(File);
		expect(part instanceof File && part.name).toBe(photo.name);
		expect(part instanceof File && (await part.text())).toBe("encoded");
	});

	it("refuses a picture this page did not write", async () => {
		const { appendPicture, discardPicture } = await load();
		const foreign = {
			uri: "blob:elsewhere/1",
			name: "x.jpg",
			mimeType: "image/jpeg" as const,
			width: 1,
			height: 1,
			size: 1,
		};
		expect(() => appendPicture(new FormData(), "photo", foreign)).toThrow(
			expect.objectContaining({ code: "E_ORBIT_CAMERA_FOREIGN_PICTURE" }),
		);
		await expect(discardPicture(foreign)).rejects.toMatchObject({
			code: "E_ORBIT_CAMERA_FOREIGN_PICTURE",
		});
	});

	it("frees the picture, after which it uploads no more", async () => {
		picks("small.jpg");
		const { appendPicture, discardPicture, takePhoto } = await load();
		const photo = await takePhoto();
		if (photo === null) throw new Error("no photo");
		await discardPicture(photo);
		expect(URL.revokeObjectURL).toHaveBeenCalledWith(photo.uri);
		expect(() => appendPicture(new FormData(), "photo", photo)).toThrow(
			expect.objectContaining({ code: "E_ORBIT_CAMERA_FOREIGN_PICTURE" }),
		);
	});
});

describe("on the server", () => {
	it("is E_ORBIT_CAMERA_UNAVAILABLE", async () => {
		vi.stubGlobal("document", undefined);
		const { pickImages, takePhoto } = await load();
		await expect(takePhoto()).rejects.toMatchObject({
			code: "E_ORBIT_CAMERA_UNAVAILABLE",
		});
		await expect(pickImages()).rejects.toMatchObject({
			code: "E_ORBIT_CAMERA_UNAVAILABLE",
		});
	});
});

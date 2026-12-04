import { Exception } from "@c9up/flare";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { errors as webErrors } from "../../src/index.js";
import { errors as phoneErrors } from "../../src/index.rn.js";

describe("orbit-camera > errors", () => {
	it("exports the same namespace from the browser and the phone entry", () => {
		expect(phoneErrors).toBe(webErrors);
		const error = new webErrors.E_ORBIT_CAMERA_PERMISSION_DENIED(["refused"]);
		expect(error).toBeInstanceOf(Exception);
		expect(error.code).toBe("E_ORBIT_CAMERA_PERMISSION_DENIED");
		expect(error.message).toBe("[orbit-camera] refused");
	});

	it("names every code the Android module rejects with", () => {
		const kotlin = ts.sys.readFile(
			ts.sys.resolvePath(
				"android/src/main/java/com/c9up/orbit/camera/OrbitCameraModule.kt",
			),
		);
		const codes = [
			...new Set(
				[...(kotlin ?? "").matchAll(/"(E_ORBIT_CAMERA_[A-Z_]+)"/g)].map(
					(match) => match[1],
				),
			),
		].sort();
		expect(codes.length).toBeGreaterThan(0);
		expect(codes).toEqual(Object.keys(webErrors).sort());
	});

	it("is exported without an export namespace, which Metro's Babel preset does not compile", () => {
		// From the package root, where vitest runs: Vite rewrites
		// `new URL(…, import.meta.url)` into an asset URL.
		const sources = ts.sys.readDirectory(ts.sys.resolvePath("src"), [".ts"]);
		expect(sources.length).toBeGreaterThan(0);
		const offenders = sources.filter((file) =>
			/^\s*export\s*\*\s*as\s/m.test(ts.sys.readFile(file) ?? ""),
		);
		expect(offenders).toEqual([]);
	});
});

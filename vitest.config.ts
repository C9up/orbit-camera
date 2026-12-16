import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		// Installed from npm (CI), @c9up/orbit is external: vi.resetModules()
		// would not reload it, and its registry cache would keep the previous
		// test's fake modules. Inlined, it reloads with the package's code.
		server: { deps: { inline: ["@c9up/orbit"] } },
		coverage: {
			provider: "v8",
			include: ["src/**"],
			exclude: ["src/**/*.d.ts"],
			reporter: ["text-summary", "json-summary"],
			thresholds: { lines: 85, statements: 85, branches: 80, functions: 85 },
		},
	},
});

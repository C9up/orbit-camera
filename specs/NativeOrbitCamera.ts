import type { TurboModule } from "react-native";
import { TurboModuleRegistry } from "react-native";

/**
 * The system camera and the photo picker (android/…/OrbitCameraModule.kt).
 * Every picture is decoded, turned upright, scaled into the bounds, and
 * written again into the app's cache. Rejections carry an `E_ORBIT_CAMERA_*`
 * code.
 */
export interface Spec extends TurboModule {
	readonly takePhoto: (options: {
		maxWidth: number;
		maxHeight: number;
		quality: number;
	}) => Promise<{
		uri: string;
		name: string;
		mimeType: string;
		width: number;
		height: number;
		size: number;
	} | null>;
	readonly pickImages: (options: {
		maxWidth: number;
		maxHeight: number;
		quality: number;
		limit: number;
	}) => Promise<
		Array<{
			uri: string;
			name: string;
			mimeType: string;
			width: number;
			height: number;
			size: number;
		}>
	>;
	readonly discard: (uri: string) => Promise<void>;
}

export default TurboModuleRegistry.getEnforcing<Spec>("OrbitCamera");

/**
 * orbit-camera's errors, one per code: a stable `E_ORBIT_CAMERA_<REASON>` for
 * a caller to branch on. A user who backs out of the camera or the picker is
 * not an error: `takePhoto` resolves `null`, `pickImages` an empty list.
 */
import { createError } from "@c9up/flare";

/** No camera or picker here: the server, an app built without the module, a phone with no camera app. */
export const E_ORBIT_CAMERA_UNAVAILABLE = createError<[string]>(
	"[orbit-camera] %s",
	"E_ORBIT_CAMERA_UNAVAILABLE",
);

/** The app declares the CAMERA permission and the user refused it. */
export const E_ORBIT_CAMERA_PERMISSION_DENIED = createError<[string]>(
	"[orbit-camera] %s",
	"E_ORBIT_CAMERA_PERMISSION_DENIED",
);

/** On a phone: the camera or the picker is already open for an earlier call. */
export const E_ORBIT_CAMERA_BUSY = createError<[string]>(
	"[orbit-camera] %s",
	"E_ORBIT_CAMERA_BUSY",
);

/** An option out of range: `maxWidth`, `maxHeight`, `quality` or `limit`. */
export const E_ORBIT_CAMERA_INVALID_OPTIONS = createError<[string]>(
	"[orbit-camera] %s",
	"E_ORBIT_CAMERA_INVALID_OPTIONS",
);

/** A picture this platform cannot decode (a format it does not read, a damaged file). */
export const E_ORBIT_CAMERA_UNREADABLE = createError<[string]>(
	"[orbit-camera] %s",
	"E_ORBIT_CAMERA_UNREADABLE",
);

/** Not a picture this package returned: `appendPicture` and `discardPicture` refuse it. */
export const E_ORBIT_CAMERA_FOREIGN_PICTURE = createError<[string]>(
	"[orbit-camera] %s",
	"E_ORBIT_CAMERA_FOREIGN_PICTURE",
);

/** Anything else the platform reported. */
export const E_ORBIT_CAMERA_FAILED = createError<[string]>(
	"[orbit-camera] %s",
	"E_ORBIT_CAMERA_FAILED",
);

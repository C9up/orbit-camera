# @c9up/orbit-camera

Take a photo or pick pictures from the library, then upload them. One call in
the browser and on a phone.

```ts
import { appendPicture, discardPicture, pickImages, takePhoto } from "@c9up/orbit-camera";

const photo = await takePhoto({ maxWidth: 1600, maxHeight: 1600, quality: 0.85 });
if (photo !== null) {
  const form = new FormData();
  appendPicture(form, "photo", photo);
  await server.fetch("/photos", { method: "POST", body: form });
  await discardPicture(photo); // the file is no longer needed
}

const pictures = await pickImages({ limit: 5, maxWidth: 2048 }); // [] when the user backs out
```

`takePhoto` answers `null` and `pickImages` answers `[]` when the user backs
out: that is not an error.

## What you get

Every picture is written again before you see it:

- turned upright (the EXIF orientation is applied to the pixels);
- scaled down to fit `maxWidth` × `maxHeight` and 16 777 216 pixels, aspect
  kept, never enlarged;
- encoded as PNG when it was a PNG, as JPEG at `quality` otherwise (a
  transparent background becomes white);
- **without its metadata**: no EXIF, so no GPS position, no camera serial,
  no date.

```ts
interface Picture {
  uri: string;        // file:///… on a phone, blob:… in the browser
  name: string;       // <uuid>.jpg or <uuid>.png
  mimeType: "image/jpeg" | "image/png";
  width: number;
  height: number;
  size: number;       // bytes
}
```

`uri` displays as is in an `<img src>`. A server that takes the upload can
make other sizes from it with `@c9up/prism`.

| Option | Values | Default |
|---|---|---|
| `maxWidth`, `maxHeight` | whole number, 1 to 16384 | no bound |
| `quality` | 0 to 1, JPEG only | 0.9 |
| `limit` (`pickImages`) | whole number, 1 to 100 | 1 |

## Platforms

- **Phone (Android)**: the system camera app takes the photo, the Android
  photo picker chooses pictures. Pictures live in the app's cache under
  `orbit-camera/pictures/`. A Kotlin TurboModule, added by React Native's
  autolinking to an app built by `ream android:*`.
- **Browser**: `<input type="file" accept="image/*">`, with `capture` for a
  photo (a phone's browser opens its camera). Call it from a click, or the
  browser refuses to open the chooser and the call rejects with
  `E_ORBIT_CAMERA_FAILED` (the browser's error is its `cause`). The picture is drawn again on a
  canvas. A browser that cannot decode a format (HEIC in most of them)
  rejects with `E_ORBIT_CAMERA_UNREADABLE`.
- **Server**: every call rejects with `E_ORBIT_CAMERA_UNAVAILABLE`.
- iOS is still to come.

## Permissions

The package adds no permission to your app.

- The photo picker needs none.
- The system camera needs none either, **unless** your app declares `CAMERA`
  for another reason: Android then refuses to open the camera for an app
  that has not been granted it. In that case `takePhoto` asks for it first,
  and rejects with `E_ORBIT_CAMERA_PERMISSION_DENIED` if the user refuses.

```ts
// reamrc.ts, only if your app uses the camera itself
export default { mobile: { android: { permissions: ["CAMERA"] } } };
```

## Uploading only what this package wrote

`appendPicture` and `discardPicture` accept only a picture that this run of
the app (or this page) wrote and has not discarded yet. Anything else, such as a `Picture` built by hand
with the path of another file of the app, rejects with
`E_ORBIT_CAMERA_FOREIGN_PICTURE`: a forged `uri` cannot send the app's
database to a server.

## Errors

Every failure carries a `code`, and is an instance of the class of that name
in the `errors` export (`error instanceof errors.E_ORBIT_CAMERA_PERMISSION_DENIED`):

| Code | Cause |
|---|---|
| `E_ORBIT_CAMERA_UNAVAILABLE` | No camera here: the server, an app built without the module, a phone without a camera app. |
| `E_ORBIT_CAMERA_PERMISSION_DENIED` | The app declares `CAMERA` and the user refused it. |
| `E_ORBIT_CAMERA_BUSY` | On a phone: a camera or a picker is already open. |
| `E_ORBIT_CAMERA_INVALID_OPTIONS` | An option outside the table above. |
| `E_ORBIT_CAMERA_UNREADABLE` | The picture cannot be decoded. |
| `E_ORBIT_CAMERA_FOREIGN_PICTURE` | A picture this package did not write. |
| `E_ORBIT_CAMERA_FAILED` | Anything else the platform reported, a picture too large for memory included. |

## License

MIT

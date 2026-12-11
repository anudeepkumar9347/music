# Mobile Drive

An Expo client for the NAS library. It browses nested folders with file-type thumbnails, global search, type/size/date filters, multi-select actions, recoverable Trash, and ZIP folder downloads. Uploads use resumable chunks and a queue with progress, retry, and cancellation. The native document picker selects device files for upload to the current NAS folder; the app does not expose a general filesystem browser.

## Run

```sh
npm install
npx expo start
```

The project-root `.env` contains `EXPO_PUBLIC_API_URL`, matching the setup used by Mobile Music and Mobile Movies. Copy `.env.example` to `.env` if needed, then set the URL to the NAS laptop's reachable address (not `localhost`) when running on a phone. If the server's `API_TOKEN` differs from its development default, set `EXPO_PUBLIC_API_TOKEN` in `.env` to match. The client uses the NAS API routes `/api/library`, `/api/folders`, `/api/folders/{id}/download`, `/api/favorites`, `/api/stats`, `/api/search`, `/api/uploads`, `/api/trash`, `/api/media`, and `/api/thumbnails`.

On iOS and Android, the system document picker selects multiple upload files. Files are sent to the current NAS folder and become available after the server indexes them. The queue and acknowledged chunk offsets are saved locally so a failed transfer can be resumed after reopening the app, while the original local file remains available. Grid and list views show image thumbnails; tapping an image opens its full-size preview. Tapping a PDF or another document downloads it to the device cache and opens the system app chooser using its file type.

Files uploaded through Drive remain in the Drive library, including videos. Import videos through the Movies workflow to add them to the Movies library.

On Windows, the Android CMake build uses `C:\cxx` for its staging directory to reduce generated build-path length. The setting is applied by the local Expo config plugin and is preserved when regenerating the native project with `expo prebuild`. If Ninja still reports a path longer than 260 characters, build from a physically shorter project path (for example `C:\mobile-drive`) or enable Windows long-path support; staging alone may not shorten generated source paths under `node_modules`.

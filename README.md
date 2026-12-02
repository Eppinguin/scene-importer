# Scene Importer for Owlbear Rodeo

Formerly: UVTT Importer.

A Virtual Tabletop (VTT) map importer extension for [Owlbear Rodeo](https://www.owlbear.rodeo/). It imports maps, complete with walls, doors, and lights (where applicable), from:

- Universal VTT (.uvtt) files
- DD2VTT (.dd2vtt) files
- FoundryVTT scene JSON files
- FoundryVTT Module, System and World ZIPs, and `module.json` manifest URLs (Includes map image & walls)
- **Raw image and video files (to utilize the extension's compression features)**

Designed for use with the [Dynamic Fog Extension](https://extensions.owlbear.rodeo/dynamic-fog) for basic wall, door, and light functionality. For advanced features, consider the [Smoke & Spectre Extension](https://extensions.owlbear.rodeo/smoke).

## Features

- Import maps from UVTT/DD2VTT files, and complete FoundryVTT module ZIP archives
- Import payloads dynamically via Web URLs or natively wrapped `module.json` configuration links
- Upload raw image and video files to take advantage of the built-in file compression
- Automatic wall, door, and light creation from imported VTT data
- Image and video compression modes that target Owlbear Rodeo subscription limits
- Support for placing walls, doors, and lights relative to selected items
- Automatic DPI adjustment based on grid size
- Pair an image or video with a wall file of the same name
- Import several Foundry scenes at once, combined into one scene or as one scene each

## Usage

### Import a New Map or Scene

This will create a new scene using your VTT file or raw media file. If a VTT file is used, it will include walls, doors, and lights.

1. Click the Scene Importer icon in the top left corner.
2. Click "Choose a file" and select your `.uvtt`, `.dd2vtt`, `.zip` module file, raw image, raw video, or paste a direct URL link with "Import from URL instead". _(Note: Standalone FoundryVTT .json config files are not supported for new scene creation as they typically don't include an embedded map image. For full image support, upload a Foundry ZIP module instead)._
3. Pick your plan under "Your Owlbear plan" (see below). It is remembered for next time.
4. Click "Create New Scene". This can take a moment, depending on the file size and compression.
   For a Foundry ZIP, pick the uploaded map images when Owlbear Rodeo prompts you.
5. Once the process is complete, a new scene with your map will be available in your scenes list.

![create scene from file](https://raw.githubusercontent.com/Eppinguin/scene-importer/main/docs/import-map-from-menu.gif)

_Note: If your UVTT file does not contain a map image, you will not be able to use the "Create New Scene" option. In this case, you should first set up your scene with a map image manually, and then use the "Add Walls to Current Scene" feature._

After choosing a file, **What to import** shows what it contains (for example "Map · 42 walls · 4 lights"). Click an item to leave it out.

You can also select an image or video together with a `.uvtt`, `.dd2vtt` or Foundry `.json` file of the same name (for example `cave.png` and `cave.uvtt`) to import them as one map with walls.

#### Several Foundry Scenes at Once

After loading a Foundry module ZIP, select several scenes (Shift-click for a range, Cmd/Ctrl-click to add one, or "Select all") and choose:

- **One combined scene:** all selected maps go side by side into one new scene. Click "Create Scene with N Maps".
- **One scene each:** creates a separate scene for every Foundry scene in a single upload. Click "Create N Scenes", then pick the uploaded maps when Owlbear Rodeo prompts you.

### Add Walls, Doors, and Lights to an Existing Scene

You can add walls, doors, and lights to an existing scene in two ways:

![add walls from menu](https://raw.githubusercontent.com/Eppinguin/scene-importer/main/docs/import-walls-from-menu.gif)

#### Using the Importer Window:

1. Open the scene where you want to add walls/doors
2. Click the Scene Importer button in the toolbar
3. Select your `.uvtt`, `.dd2vtt`, `.json`, `.zip` file, or paste a valid URL.
4. Click "Add Walls to Current Scene". If the file also contains the map image, turn off **Map** under "What to import" first.

#### Using the Map's Context Menu:

1. Select the Map you want to Import Walls for
2. Right Click it
3. Click "Import Walls"
4. The extension will automatically open the Importer Selector so you can choose exactly which Wall structure you're casting onto your highlighted image.
5. Click "Add to _map name_" and wait for walls, doors, and lights to be added to the map

![add walls from context menu](https://raw.githubusercontent.com/Eppinguin/scene-importer/main/docs/import-walls-from-context-menu.gif)

## Compression Modes

Owlbear Rodeo has specific file size limits depending on your subscription tier. The extension dynamically adjusts the available compression options based on whether you are importing an image or a video to match these limits.

Under "Your Owlbear plan", select the option that includes your current Owlbear Rodeo subscription tier:

- **Images:** Nestling / Fledgling (max 25MB) or Bestling (max 50MB)
- **Videos:** Nestling (max 50MB) or Fledgling / Bestling (max 100MB)

### How the Modes Work

| Mode               | Behavior                                                                                                                                                           |
| :----------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Don't compress** | Uploads the original file without modification. The upload will fail if the file exceeds your account's size limit.                                                |
| **Your Tier Name** | Compresses the file to fit your selected tier's limit. Images are converted to WebP and quality is incrementally reduced until the file is under the maximum size. |

### Advanced Video Options

When importing video maps, you can adjust the following settings to control how the files are processed:

- **Auto:** Default. Picks the most efficient codec your browser can encode (AV1, then H.265, VP9, H.264).
- **VP9/WebM:** Balances file size and browser compatibility.
- **AV1:** Yields the smallest file sizes, but takes longer to process.
- **H.265/HEVC:** Small files, where the browser supports encoding it.
- **H.264:** Maximum compatibility across older browsers and mobile devices.
- **Remove audio:** Removes the audio track to reduce file size.
- **Transcode anyway:** Compresses the video even if it is already under the size limit to save storage space.
- **Max resolution:** Limits the longest side in pixels (example: `1920`) to reduce processing time and file size. Also applies to images. Leave empty to keep the original resolution.

## Installing

The extension can be installed from https://scene-importer.pages.dev/manifest.json

See the [Changelog](https://github.com/Eppinguin/scene-importer/blob/main/CHANGELOG.md) for what changed in each version.

## Development

1. Clone the repository
2. Install dependencies:
   ```
   pnpm install
   ```
3. Start development server:
   ```
   pnpm dev
   ```
4. Build for production:
   ```
   pnpm build
   ```

## Credits

Built with React, TypeScript, and Vite for Owlbear Rodeo's extension platform.

The map featured in the header image and demonstration GIFs are from [mbround18's VTT Maps repository](https://github.com/mbround18/vtt-maps?tab=readme-ov-file) and is available under the [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/) license.

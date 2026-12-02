# Changelog

All notable changes to Scene Importer are documented here.

## [1.0.6] - 2026-11-18

### Added

- **Foundry tiles as maps.** Foundry scenes built from tiles instead of a single background image now import. Each tile becomes its own map image, placed and layered the way it is in Foundry.
- **Drawings and text.** Foundry drawings (rectangles, ellipses, polygons, freehand lines, and text) import as Owlbear Rodeo drawings. Turn them on or off with the new "Drawings & text" option.
- **Multi-map scenes.** Scenes that hold several maps side by side (for example one scene per floor or rotation) are split into separate maps. When you right-click a map and choose "Import Walls", the importer picks the matching Foundry map automatically, or asks you once if it can't tell. You can also choose "Import Entire Scene" to bring in every map's walls, doors, lights and drawings at once.
- **More Foundry ZIPs import.** Besides module ZIPs, the importer now reads Foundry world exports, game system ZIPs, packages from Foundry v9 and older, and ZIPs of a module's source files in JSON or YAML (for example a GitHub download). Scenes that were saved in Foundry but never repacked now show up too, with their latest changes. Scenes you deleted no longer come back.
- **Foundry v14 scene levels.** Scenes with several floors import with one map per floor, placed next to each other instead of on top of each other. For ZIP imports, upper floors show background artwork from lower floors marked visible in Foundry. Each floor gets its own walls, doors, lights and drawings. With "One scene each", every floor becomes its own scene. Floors drawn with tiles instead of a background image work too. When you pair images with an exported v14 scene `.json`, each image is matched to the floor whose background has the same file name.
- **Roofs, canopies and foregrounds.** Foundry images that sit above tokens no longer cover the map as map images. Roofs that Foundry reveals when tokens are near or under them go on the fog layer, so the room shows once a token can see inside. Foregrounds and other overhead images go above tokens. Both are locked and can't be clicked, so players don't grab them instead of their token. Turn them off with the new "roof/overhead image" option. With Smoke & Spectre, fog persistence may keep roofs revealed after tokens leave.
- **Folders and search.** The scene list for Foundry module ZIPs is grouped by the module's folders, including the folders inside Adventures, and can be searched.
- **Hex grids.** Foundry scenes with a hex grid create Owlbear scenes with the matching hex grid instead of a square one.
- **Layout options for multiple maps.** New "Layout", "When adding to the current scene", "Minimum Spacing" and "Lock placed maps" settings control where maps go when you import several at once.
- **One scene per Foundry scene.** When you select several Foundry scenes, choose "One combined scene" (all maps side by side, as before) or "One scene each" to create a separate scene for every Foundry scene in one go.
- **See what a file contains.** After choosing a file, "What to import" shows what's in it, for example "Map · 42 walls · 4 lights". Click an item to leave it out. These options used to be under advanced settings.
- **Pair an image with its `.uvtt` or `.dd2vtt` file.** Select both together (for example `cave.png` and `cave.uvtt`) to import them as one map with walls. This already worked with Foundry `.json` files.
- **A second chance in the map picker.** If you leave maps out when Owlbear Rodeo asks you to pick the uploaded maps, the importer asks whether to pick the missing ones or continue without them, instead of quietly leaving them out. Images you picked that weren't part of the import are skipped unless you choose to add them.
- **Your Owlbear plan is remembered** for next time.
- **"Select all"** for Foundry scenes on desktop.
- **Keyboard support for the scene list.** Move through scenes with Tab and select them with Enter or Space. Selected scenes show a checkmark.

### Fixed

- **Hidden Foundry tiles.** Hidden tiles are omitted from the import and no longer affect map matching.
- **Single-image Foundry scenes keep their map identity.** After picking the uploaded map in Owlbear Rodeo, it can be matched automatically when importing features from the corresponding scene JSON.

- **Secret and locked Foundry doors.** Secret doors used to leave a gap in the wall, and locked doors imported open. Both now import as closed doors.
- **Foundry scene JSON lines up with maps from a module ZIP.** Walls, doors, lights and drawings from a scene you exported from your own Foundry world now land on maps that were imported earlier from the module ZIP. This works from the right-click menu and the main importer window. Previously they were shifted, because Foundry's "Export Data" leaves out the scene id the importer used to recognise the maps.
- **Overlay tiles moved in Foundry no longer shift walls.** Features are lined up against the scene's base map image rather than an overlay tile that may have moved since the module was packaged.
- **Text above a map is no longer dropped.** Map titles and other text drawn just outside a map's edge (Foundry interface drawings) are now imported along with the map instead of being skipped.
- **Rotated maps and tiles** are placed correctly. They were previously offset because Owlbear Rodeo rotates around a different point than Foundry.
- **Settings no longer spill out of the importer window.** The window now scrolls, and the import buttons stay visible at the bottom.
- **Walls line up on Foundry scenes with a rotated background.**
- **Combined scenes keep the Foundry order** of their maps, instead of the order you clicked them in the map picker.
- **Cancel now stops loading a module ZIP.**
- **Adding walls while a scene is still loading** now shows a message instead of doing nothing.
- Messages no longer mention a "Continue Map Selection" button that doesn't exist.
- The Fledgling plan is spelled correctly.

### Changed

- **Simpler start.** The importer opens with a single "Choose a file" button. The import buttons appear once a file is loaded.
- **Buttons say what they will do**, for example "Create Scene with 3 Maps" or "Add Walls to Current Scene". The name for a combined scene is now entered right above them.
- **"Compression Mode" is now "Your Owlbear plan"**, with options such as "Nestling or Fledgling · fit to 25 MB". Maps are only compressed as much as your plan requires.
- **Clearer progress.** The importer shows what it's doing and explains Owlbear Rodeo's storage and map-picker windows before they open. "Re-select / Re-upload / Clear" are now "Pick again / Upload again / Forget".
- **Large Foundry modules open faster.**

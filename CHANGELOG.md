# Changelog

All notable changes to Scene Importer are documented here.

## [1.0.6] - 2026-10-21

### Added

- **Foundry tiles as maps.** Foundry scenes built from tiles instead of a single background image now import. Each tile becomes its own map image, placed and layered the way it is in Foundry.
- **Drawings and text.** Foundry drawings (rectangles, ellipses, polygons, freehand lines, and text) import as Owlbear Rodeo drawings. Turn them on or off with the new "Drawings & text" option.
- **Multi-map scenes.** Scenes that hold several maps side by side (for example one scene per floor or rotation) are split into separate maps. When you right-click a map and choose "Import Walls", the importer picks the matching Foundry map automatically, or asks you once if it can't tell. You can also choose "Import Entire Scene" to bring in every map's walls, doors, lights and drawings at once.
- **Folders and search.** The scene list for Foundry module ZIPs is grouped by the module's folders and can be searched.
- **Layout options for multiple maps.** New "Layout", "Map Placement", "Minimum Spacing" and "Lock placed maps" settings control where maps go when you import several at once.

### Fixed

- **Foundry scene JSON lines up with maps from a module ZIP.** Walls, doors, lights and drawings from a scene you exported from your own Foundry world now land on maps that were imported earlier from the module ZIP. This works from the right-click menu and the main importer window. Previously they were shifted, because Foundry's "Export Data" leaves out the scene id the importer used to recognise the maps.
- **Overlay tiles moved in Foundry no longer shift walls.** Features are lined up against the scene's base map image rather than an overlay tile that may have moved since the module was packaged.
- **Text above a map is no longer dropped.** Map titles and other text drawn just outside a map's edge (Foundry interface drawings) are now imported along with the map instead of being skipped.
- **Rotated maps and tiles** are placed correctly. They were previously offset because Owlbear Rodeo rotates around a different point than Foundry.
- **Settings no longer spill out of the importer window.** The window now scrolls, and the import buttons stay visible at the bottom when it is opened from the right-click menu.

### Changed

- Updated dependencies and switched linting to oxlint.

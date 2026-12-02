# Changelog

## 1.0.6 (2026-12-02)

### Foundry imports

- Added support for Foundry v14 floors, tile-based maps, hex grids, drawings, text, roofs, and foregrounds.
- Added support for world, system, legacy module, and source ZIPs. Large modules load faster. The scene list supports folders and search.
- The map context menu imports walls, doors, lights, and drawings for a single map or the entire scene. Improved alignment for rotated maps and map matching for re-exported scenes.
- Hidden tiles and deleted scenes are skipped. Secret and locked doors import closed.

### Map selection and layout

- Batch imports support combined or separate scenes, with options for layout, spacing, grid snapping, and map locking.
- Pair an image or video with a matching Foundry JSON, UVTT, or DD2VTT file. Reopen the Owlbear Rodeo map picker to select missing maps.
- The import panel lists available content and lets you choose what to import. Added keyboard selection and desktop Select All. Import buttons stay visible while scrolling.

### Compression and uploads

- The selected Owlbear plan is saved. The resolution limit applies to images and videos.
- Automatic video compression selects a format the browser can encode. Added more detailed upload progress and compression errors.

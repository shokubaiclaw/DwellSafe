# DwellSafe — `js/` Application Modules

Contains all first-party ES modules for the DwellSafe Phase-1 PWA:
- `app.js` — Main clinical audit UI controller, room checklists, and root `./sw.js` registration.
- `db.js` — Local IndexedDB storage for properties, room audits, photos, and JSON backup/restore.
- `rules-engine.js` — ADA / Aging-in-Place compliance scoring and hazard classification logic.
- `sensors-lighting.js` — Camera-assisted relative luminance / lighting evaluation helper.
- `sensors-slope-audio.js` — Device orientation ramp-slope and ambient audio helpers (with iOS Safari permission guards).
- `pdf-export.js` — Client-side clinical audit report PDF generator.

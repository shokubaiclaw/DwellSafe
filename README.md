# DwellSafe v1.1.0 — Aging-in-Place & ADA Home Auditor PWA

**Developer:** Harrison AI Agents (`https://harrisonaiagents.com`)  
**Publisher:** Harrison Arbitrage LLC (`HA_LLC`, D-U-N-S `14-199-8871`)  
**Live HTTPS URL:** `https://shokubaiclaw.github.io/DwellSafe/`

## v1.1.0 Standardization & Bugfix Highlights
- **Critical Fix:** Moved `js/sw.js` to root `sw.js` (`dwellsafe-pwa-v1.1.0`) and added `{ ignoreSearch: true }` to `caches.match()` so offline caching and PWA installability work properly on GitHub Pages.
- Added `<meta name="description">`, `<meta name="app-version" content="1.1.0">`, and a Content Security Policy `<meta>` lock to `index.html`.
- Updated attribution across the app shell, manifest, and PDF exports to the 2-layer model (`Developer: Harrison AI Agents` / `Publisher: Harrison Arbitrage LLC, D-U-N-S 14-199-8871`) and split `any` / `maskable` manifest icons.
- Added descriptive `README.md` documentation to every directory.

# DwellSafe v1.0.1 — Phase-1 Web-First Mobile PWA

**Organization:** Harrison Arbitrage LLC  
**Product:** DwellSafe (Aging-in-Place & ADA Home Accessibility Auditor + Senior Fall-Hazard Lighting Check + On-Device Branded PDF Report Generator + Phase-2 Preview Mechanical Hum/Vibration Toggle)  
**Target Repository:** `https://github.com/ShokubaiClaw/DwellSafe`  
**GitHub Pages HTTPS Test URL:** `https://shokubaiclaw.github.io/DwellSafe/`

---

## Overview

DwellSafe Phase-1 is a **100% zero-backend, offline-capable static Mobile PWA** built with vanilla HTML5, CSS3, and ES Modules. All assessments, measurements, photos, voice notes, and PDF reports are processed and stored exclusively on-device in IndexedDB (`DwellSafeDB` v1). No health, client, or location data ever leaves the device.

### Key Capabilities
- **WCAG 2.1 AAA High-Contrast Slate Blue / Heraldic Gold / Silver UI (`#2b4c6f` / `#c5a059` / `#0F2537`):** Single-column mobile-first layout tuned for `360px–430px` screens, `tabular-nums` sensor readouts, `48px+` touch targets (`56px` primary CTAs), and triple-encoded status badges (**Green / Circle-Check / PASS**, **Amber / Triangle-Alert / MARGINAL**, **Red / Octagon-Stop / HAZARD**).
- **7 Mobile-First Screens:** Assessments Dashboard, New Home Audit & Mobility Profile Setup, Room-by-Room Clearance & Hazard Capture, Live Dim-Zone Lighting & Ramp Inclinometer Tool, Optional 10-Second Mechanical Acoustic & Vibration Screen, Review & 0–100 DwellSafe Score Summary, and Branded Advisory PDF Preview & Export.
- **Deterministic ADA & Aging-in-Place Rules Engine:** Three-Zone Confidence Bands across `Independent Senior / Cane`, `Standard Walker / Rollator`, and `Manual or Power Wheelchair` profiles, dynamic single-story weight redistribution (`45% / 30% / 0% / 25%`), and the **Safety Gating Rule** (caps score at `64` if an unmitigated Red hazard persists in Stair Riser Variance, Ramp Running Slope, or Entry Door Width).
- **Live Browser Sensors:**
  - `getUserMedia` rear-camera **Rec. 709 Dim-Zone Lighting Analyzer** (`Y = 0.2126R + 0.7152G + 0.0722B`, 4–5 Hz sampling, mandatory 2.0-second auto-exposure settle timer, explicit non-calibrated advisory notice, and clean `track.stop()` before native photo capture).
  - `DeviceOrientationEvent` **ADA Ramp Inclinometer** (10-sample median smoothing, ADA `1:12` / `4.76°` running slope & `1:48` / `1.19°` cross-slope checks, synchronous iOS `requestPermission()` tap gate, and one-tap Zero calibration).
  - Optional **10-Second Mechanical Hum & Vibration Preview** (`Web Audio API` 2048-pt FFT + `DeviceMotionEvent` tri-axial RMS, `0%` impact on DwellSafe Readiness Score).
- **Zero-CDN Branded PDF & Local Backup:** Vendored client-side PDF 1.4 generator (`./vendor/jspdf.umd.min.js`) with inline JPEG photo thumbnails, remediation matrix, optional mechanical appendix, locked non-certification legal disclaimer, `@media print` system print pathway, and full `.json` IndexedDB backup/restore.

---

## Repository File Structure

```text
DwellSafe/
├── README.md                  # Overview, GitHub Pages setup, 10-min test protocol & Phase-2 triggers
├── index.html                 # Mobile-first accessible PWA mount DOM & 7 screen templates
├── manifest.json              # Standalone PWA manifest (relative ./ paths, clinical navy theme)
├── sw.js                      # Cache-First Service Worker for offline home walkthroughs
├── styles.css                 # WCAG 2.1 AAA high-contrast design system & @media print rules
├── icons/
│   ├── icon-192.png           # 192x192 PWA icon
│   ├── icon-512.png           # 512x512 PWA icon
│   └── apple-touch-icon.png   # 180x180 iOS Home Screen icon
├── vendor/
│   └── jspdf.umd.min.js       # Vendored zero-CDN client-side PDF generator
└── js/
    ├── app.js                 # Screen router, state machine & event bindings
    ├── db.js                  # DwellSafeDB v1 IndexedDB wrapper & JSON backup/restore
    ├── rules-engine.js        # Deterministic ADA Three-Zone & 0-100 scoring engine
    ├── sensors-lighting.js    # getUserMedia Rec. 709 relative luminance & contrast drop analyzer
    ├── sensors-slope-audio.js # DeviceOrientationEvent ramp inclinometer + 10s Web Audio FFT / IMU
    └── pdf-export.js          # Branded advisory PDF builder with inline photos & legal disclaimer
```

---

## GitHub Pages Deployment Setup

All asset references use relative `./` paths for seamless subpath hosting at `https://shokubaiclaw.github.io/DwellSafe/`.

1. **Push Files to `main`:** Upload the entire contents of this folder to the root of `https://github.com/ShokubaiClaw/DwellSafe` on the `main` branch.
2. **Enable GitHub Pages:** In GitHub, open **Settings → Pages → Build and deployment**, set **Source** to `Deploy from a branch`, select **Branch:** `main` and **Folder:** `/ (root)`, then click **Save**.
3. **Verify HTTPS:** Wait 1–2 minutes and open `https://shokubaiclaw.github.io/DwellSafe/` on an iOS Safari or Android Chrome mobile device. (HTTPS is mandatory for `getUserMedia`, `DeviceOrientationEvent`, `Web Audio API`, and Service Worker offline caching.)
4. **Install as Standalone PWA:**
   - **iOS Safari:** Tap **Share → Add to Home Screen** (protects IndexedDB data from Safari's 7-day inactivity eviction policy).
   - **Android Chrome:** Tap **Menu (⋮) → Install app / Add to Home screen**.

---

## 10-Minute Home Walkthrough Test Protocol

Complete these 5 verification steps over HTTPS on a mobile phone to validate an end-to-end audit:

1. **Deployment & Profile Initialization (Minute 0–2):** Launch `https://shokubaiclaw.github.io/DwellSafe/` over HTTPS in Safari or Chrome and add it to the Home Screen. Tap **+ Start New Home Audit**, set Client / Property Identifier to `Test Facility 1`, enable the optional 10-Second Mechanical preview if testing Step 4, and select the **Manual or Power Wheelchair** Mobility Profile.
2. **Manual Measurement Entry & Media Capture (Minute 2–5):** Open the **Exterior Ramp / Entry** and **Primary Bathroom** tabs. Record an entry doorway clear width of `31.5` inches (note: under the strict Wheelchair profile per ADA 404.2.3, `< 32.0"` triggers a Red hazard badge with offset-hinge / widening guidance; under Independent or Walker profiles, `30.0"–31.9"` displays a Yellow Marginal badge for swing-clear offset hinges) and a bathroom doorway of `29.5` inches (verifying the Red **HAZARD** badge). Tap **Take Photo** to capture and compress a room photo (`<= 1280px`, `0.72` JPEG), and tap **Record Voice Note** to test 5-second speech-to-text transcription (or native keyboard dictation offline).
3. **Sensor Utility Execution (Minute 5–8):** Open **Live Lighting & Ramp Tool** (Screen 4). In **Mode A: Dim-Zone Lighting**, tap **Start Camera** in a dim hallway, then tap **Stabilize & Capture (2s)** to verify the 2.0-second exposure stabilization countdown before locking the Relative Brightness and Contrast Drop reading. Switch to **Mode B: Ramp Inclinometer**, tap **Enable Motion Sensors**, place the phone flat on a level reference surface and tap **Zero on Known Level Surface**, then place it on a threshold/ramp and tap **Hold & Save Measurement**.
4. **Optional Mechanical Screening (Minute 8–9):** Open Screen 5, select the target appliance (e.g., `HVAC Air Handler` or `Refrigerator`), press the device gently against the casing, and run **Start 10-Second Test**. Confirm the 32-bar spectrum visualizes 60/120 Hz hum and logs Tri-Axial IMU RMS, then tap **Attach to Report Appendix (0% Impact on Safety Score)**.
5. **Review, Export & Offline Validation (Minute 9–10):** Open **Review & Score** (Screen 6) and confirm that an unmitigated Red Entry Door Width, Ramp Running Slope, or Stair Riser Variance triggers the **Safety Gating Rule** (capping the score at `64`). Proceed to Screen 7, tap **Download Branded PDF Report**, and verify the PDF includes the score stamp, prioritized remediation matrix, inline photo thumbnails, inspector profile, optional appendix, and locked legal disclaimer. Enable **Airplane Mode**, reload the app, and confirm full offline operation.

---

## Phase-2 Native Upgrade Triggers

Transition from this Phase-1 Web-First PWA to native Swift/Kotlin containers occurs when **any** of the following operational benchmarks is reached:

- **Trigger 1:** Execution of **10 or more** complete real-home validation audits conducted by occupational therapists (OTs), Certified Aging-in-Place Specialists (CAPS), or licensed home inspectors.
- **Trigger 2:** Demonstration of a **median audit completion time under 25 minutes**, coupled with tester validation that manual doorway and turning-circle measurements represent the primary remaining operational bottleneck.
- **Trigger 3:** An **80% or higher rating** from professional evaluators declaring the generated PDF report "client-ready", alongside at least **3 formal commitments** for paid enterprise/B2B pilot deployments.
- **Trigger 4:** Observed device-specific failure modes in web browser runtime environments—specifically auto-exposure stabilization lock failure or lack of direct hardware ambient light sensor access.

---

*© 2026 Harrison Arbitrage LLC. All rights reserved. DwellSafe Phase-1 is an advisory screening tool and does not provide engineering, medical, or legal ADA certification.*

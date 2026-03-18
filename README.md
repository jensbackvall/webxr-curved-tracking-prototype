# Curved Image Tracking Prototype

Standalone prototype for curved (cylindrical) image tracking on packaging (cans, bottles, jars). Uses OpenCV.js for feature detection/matching and a custom PnP solver for 6D pose estimation.

## Setup

- **Reference image:** Flat label image (e.g. `reference.jpg`)
- **Cylinder:** 7 cm diameter, 8 cm × 12 cm label (configurable in `app.js`)

## Run locally

```bash
npx http-server -p 8080
```

Then open http://localhost:8080 (or use a tunnel for mobile testing).

## Mobile testing

1. Run `npx http-server -p 8080`
2. In another terminal: `npx cloudflared tunnel --url http://localhost:8080`
3. Open the tunnel URL on your phone. HTTPS is required for camera access.

## How it works

1. **Reference:** ORB features extracted from the flat label image once at startup.
2. **Cylinder mapping:** Each reference 2D point is mapped to 3D cylinder coordinates using radius and arc length.
3. **Per frame:** ORB features in the camera frame are matched to the reference.
4. **PnP:** Matched 2D (frame) ↔ 3D (cylinder) pairs are used to solve for the camera pose.
5. **Rendering:** Babylon.js renders the model at the computed pose over the video feed.

## Files

- `index.html` — Entry point and layout
- `app.js` — Tracking pipeline, PnP solver, Babylon.js integration
- `reference.jpg` — Flat label image (replace with your target)
- `model.glb` — 3D model to place on the cylinder

## Config (app.js)

```javascript
CONFIG = {
  referenceImage: './reference.jpg',
  radius: 0.035,      // meters
  height: 0.12,      // meters
  refWidth: 8,       // cm
  refHeight: 12,     // cm
  minMatches: 6,
  processScale: 0.5,
  fovDeg: 65,
}
```

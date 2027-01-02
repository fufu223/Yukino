Live2D Cubism Core runtime is proprietary software published by Live2D Inc.
It is intentionally not bundled in this repository.

To enable the Live2D renderer (optional; VRM 3D works without it):

1. Obtain `live2dcubismcore.min.js` from the official Live2D Cubism SDK for Web
   (https://www.live2d.com/sdk/download/web/) under the Live2D Proprietary
   Software License Agreement, and verify your license tier.
2. Place it either:
   - in this folder (`yukino-v2/public/live2d/live2dcubismcore.min.js`), or
   - next to the imported model's `*.model3.json` (the renderer will try both).
3. In the panel's Wardrobe tab, import the folder that contains `*.model3.json`.

If the Core file is missing, Yukino shows a clear message and falls back to the
2D sprite renderer without crashing.

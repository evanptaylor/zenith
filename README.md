# ZENITH — roll the world beneath you

A 3D arcade game where **the planet is the controller**. A golden mote hangs
fixed at the top of the world; you drag anywhere — mouse or thumb — to spin a
tiny bioluminescent planet beneath it. Flick it and it keeps rolling with real
inertia. Roll every spark into the mote, steer the thorns away, and time your
spins around the comets that orbit in world space.

## How it plays

- **Drag anywhere** to spin the planet (full trackball rotation, any axis).
- **Flick for momentum** — the world glides and decelerates like a real object.
- **Sparks** (gold) — collect them all to clear the orbit. Chaining pickups
  within 3 seconds builds a combo multiplier up to ×8.
- **Thorns** (magenta clusters) — touching one costs a heart and kicks the
  planet into recoil. Three hearts; one is restored every third orbit.
- **Comets** — from orbit 3 onward, hazards circle the planet in *world space*,
  so they sweep across your path no matter how you spin. Up to three at once.
- Score, best score (saved locally), level toasts, damage grace period with
  mote flicker, synthesized sound effects (no audio files), mute toggle.

Every page load generates a **new procedural planet** — terrain, seas, and
bioluminescent spores are all built from a fresh noise field at runtime.

## File structure

```
zenith/
├── index.html
├── css/
│   └── style.css
├── js/
│   └── game.js
└── README.md
```

Three.js loads from jsDelivr and fonts from Google Fonts — no build step,
no dependencies to install, no asset files.

## Run locally

ES modules need a server (don't open via `file://`):

```bash
cd zenith
python3 -m http.server 8000
# open http://localhost:8000
```

or `npx serve .`

## Host it

Upload the folder as-is to any static host:

- **GitHub Pages** — push to a repo, enable Pages.
- **Netlify / Vercel / Cloudflare Pages** — drag the folder into the dashboard.
- **Any web server** — copy to your web root.

## Mobile notes

Built for touch first: pointer events, `touch-action: none`, safe-area insets
for notched phones, a camera that pulls back automatically in portrait, and
audio that unlocks on the first tap (as iOS requires).

# Screensaver Lab

Look inside any Windows screensaver (`.scr`), tweak it, or make your own, all in the browser.

**▶ Live:** https://arihant101.github.io/screensaver-repacker/

| Tab | What it does |
|---|---|
| **🔍 Open a .scr** | Identifies the engine, extracts every resource and embedded file, finds hidden registry settings (exports a `.reg`), swaps images, rebuilds the `.scr`. Minecraft Plus! also gets a full preview lab and randomizer repacker. |
| **✨ Create your own** | A 5-step wizard: photos → motion → text/clock → name → download a working `.scr`. Live preview matches the player. Drop a `.scr` made here back into *Open* to edit it again. |

> Nothing is uploaded, and no copyrighted files are hosted here. Everything is read from your own files, locally.

---

## Open a .scr: the inspector

* **PE parsing** (`pe.js`): headers, imports, resource tree, version info, string tables, icons (rebuilt as `.ico`), RT_BITMAP → `.bmp`.
* **Engine detection** (`inspect.js`): .NET, Rust, Go, VB6, Delphi, MSVC; Direct3D 8/9/11/12, OpenGL, GDI/GDI+, DirectDraw; frameworks (DirectX SDK *D3DSaver*, `scrnsave.lib`, GLFW, SDL, Unity, Flash); NSIS/Inno installers, UPX; common screensaver builders.
* **Carving**: PNG, JPEG, GIF, ZIP, SWF (CWS is inflated to plain FWS), WAV/AVI, MIDI, DXBC and D3D9 shader bytecode, GLSL source.
* **Settings**: registry keys plus nearby value names. Verified profiles (types, defaults and limits from disassembly):
  * **Mystify** (Win 11 26100): `NumLines` 1–20, `LineWidth` *float in a DWORD* 0.01–0.1, `CameraFOV` *float* 0.5–3.0 rad, `SpanMultiMon`. Windows says "no options", but the program reads these.
  * **Bubbles**: `SphereDensity` 0.001–1, `Radius` 20–200, `TurbulenceNumOctaves` 1–4, `TurbulenceSpeed` 0.005–0.1, `TurbulenceForce` 0–2000 (floats in DWORDs), `ShowBubbles`, `MaterialGlass`, `ShowShadows`, `SpanMultiMon`.
  * **Ribbons**: `NumRibbons` 1–250, `RibbonWidth` 0.01–2.5, `CameraFOV` 0.5–3.0, plus a hidden `Blur` flag.
  * **3D Text**: all 20 values (text, LOGFONT fields, `Size` 1–10, `MeshQuality` ≤1000, rotation, surface, custom texture/environment paths…).
  * **Photos**: `Speed` 0–2, `Shuffle`; the folder (`EncryptedPIDL`) is DPAPI-encrypted per user, so it can't be set from a `.reg`.
  * **Blank** (`scrnsave.scr`): recognised as having no settings.
* **Editing**: swap any resource. Images are converted back to the original format (JPEG, PNG, TGA with matching RLE/bpp/orientation, DIB). Bubbles' five 256×256 32-bit TGAs, Mystify/Ribbons' RLE TGA, 3D Text's JPEGs and the Photos screensaver's PNG UI images all round-trip. Same-size-or-smaller edits go in place. Bigger ones go in a new `.scrlab` section, with `SizeOfImage` and the PE checksum fixed. Every build is re-parsed to confirm the change landed.

## Create your own: the player

`player/player.c` is a small Win32 + OpenGL 1.1 screensaver. The website appends your content to it:

```
[player.scr][u32 count][{u32 kind, u32 len, bytes}…][ "SCRLAB01" u32 offset u32 length ]
kind 0 = config (key=value lines), kind 1 = JPEG
```

* `/s` fullscreen across all monitors, exits on mouse/keyboard; `/p <hwnd>` the little preview in Screen Saver Settings; `/c` info box.
* Crossfade, Ken Burns pan/zoom, fill/fit, shuffle, gradient background, word-wrapped text + clock + date (corner, centre or bouncing).
* JPEG decoding through Windows' own `OleLoadPicture`; power-of-two textures within `GL_MAX_TEXTURE_SIZE` + `gluBuild2DMipmaps`, so it runs on Microsoft's software OpenGL too (VMs, RDP, no GPU).
* **Tested on real Windows**: `.github/workflows/player-test.yml` runs `/s`, `/p` (inside a host window, checking it exits when the host closes) and long-text cases on a GitHub Windows runner, then pushes screenshots to the `ci-screens` branch. Set `SCRLAB_LOG=C:\path\log.txt` to get a debug log from the player.

Build it with `player/build.sh` (needs `gcc-mingw-w64-x86-64`). Make one from the command line:

```sh
python3 tools/make_scr.py player/player.scr Holiday.scr *.jpg --text "Back soon" --clock --textpos bounce
```

## Minecraft Plus! lab

It's a 64-bit Rust + OpenGL (GLFW) program with an asset zip embedded in `.rdata`. There are 13 modules (Load Cube, DVD Bounce ×2, Item Pop, Water, Lava, Panorama, Footprints, Squids, Bouncing Items, Grass, Block Tiles, Creeper Starfield). Previews run the real GLSL shaders read from your file.

* **Randomizer:** `fn 0x140031b20` builds `Vec<Box<dyn ModuleFactory>>`. In `/s` mode, `main` calls `thread_rng().gen_range(0, len)` once.
* **Patch:** rewrites the 272-byte store block (`0x140031ba1–0x140031cb1`) to keep only chosen modules and set `len = K`. Panorama/item lists are rewritten and re-deflated, and the zip is padded to its hard-coded size `0x1000468`.
* **Verified:** `tools/verify.py` runs the binary's own code in Unicorn (Vec builder for 32 keep-sets; `gen_range` uniformity for K = 1…13). The browser and `tools/scr_repack.py` produce byte-identical files.

```sh
python3 tools/scr_repack.py MinecraftPlus.scr out.scr --keep 6,8,12 --panoramas bee,underwater
pip install unicorn capstone && python3 tools/verify.py MinecraftPlus.scr
```

## Notes

* Windows' own screensavers keep their names and dialogs in `en-US\<name>.scr.mui`. Edited copies still run; keep the original filename if you want the Settings dialog text.
* Downloaded `.scr` files may trigger SmartScreen ("unknown publisher"). Choose **More info → Run anyway**, or tick **Unblock** in Properties.
* Launching a `.scr` through the shell (double-click, `Start-Process`) always passes `/S`; only Screen Saver Settings passes `/p` and `/c`.

---
Educational reverse-engineering project. Minecraft is a trademark of Mojang/Microsoft; Windows screensavers are © Microsoft. Not affiliated.

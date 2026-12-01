# Minecraft Plus! Screensaver Lab

Preview every screensaver inside Mojang's **Minecraft Plus!** `.scr`, choose which ones the randomizer can pick, and build a patched `.scr`, all in your browser.

**▶ Live:** https://arihant101.github.io/screensaver-repacker/

> No Mojang files are hosted in this repo. The page reads every texture, model and shader from **your own copy** of `MinecraftPlus.scr`, locally. Nothing is uploaded.

## What's inside the .scr

It's a 64-bit Rust + OpenGL (GLFW) PE executable with an asset zip embedded in `.rdata`. There are 13 screensaver modules:

| # | Module | # | Module |
|---|--------|---|--------|
| 0 | Load Cube | 7 | Footprints (bevelled tile trails) |
| 1 | DVD Bounce (trails) | 8 | Squids |
| 2 | DVD Bounce | 9 | Bouncing Items |
| 3 | Item Pop | 10 | Grass |
| 4 | Water (Alpha procedural texture) | 11 | Block Tiles |
| 5 | Lava (Alpha procedural texture) | 12 | Creeper Starfield |
| 6 | Panorama | | |

## How the randomizer works

1. `fn 0x140031b20` builds a `Vec<Box<dyn ModuleFactory>>` with 13 entries. Each entry is a `(data, vtable)` pair. The DVD entries carry a `Box<bool>` (trails on/off) and the Creeper entry a `Box<f32>` speed (20.0).
2. In screensaver mode (`/s`), `main` calls `thread_rng().gen_range(0, vec.len())` (`0x14003f3f0` → `0x1400117c0`, rand 0.6's widening-multiply rejection sampler). It runs that module until exit.
3. Demo mode (`-d`) steps through the list in order. `-m N` uses `N % len`.

## The patch

* **Module selection:** the 272-byte store block at VA `0x140031ba1–0x140031cb1` is rewritten to write only the kept `(data, vtable)` pairs and set `len = K` (`cap` stays 13, matching the `0xd0`-byte allocation). Every caller reads `len` at runtime, so `gen_range` stays uniform over exactly what you kept.
* **Panoramas / items:** `panoramas.txt` and `pop_items.txt` are rewritten and re-deflated, and files they no longer list are dropped. The zip length `0x1000468` is hard-coded about 150 times, so the new zip is padded to that exact size with a stored `zz_padding.bin` entry. The archive stays fully standard (EOCD at the end, archive offset 0).
* Only the original file is accepted (SHA-256 `a1cc9699…69cdd5b`). The binary is unsigned and has no PE checksum, so nothing else needs fixing.

## Verification (`tools/verify.py`)

It runs the **binary's own machine code** in Unicorn:

* the Vec builder for 32 keep-sets, checking that entries, `len` and `cap` match exactly;
* `gen_range` 6,000× for K = 1, 2, 3, 5, 13, checking that every kept index appears ≈ uniformly.

The browser build and `tools/scr_repack.py` produce byte-identical output.

## Command line

```sh
python3 tools/scr_repack.py MinecraftPlus.scr out.scr --list
python3 tools/scr_repack.py MinecraftPlus.scr out.scr --keep 6,8,12 --panoramas bee,underwater
pip install unicorn capstone && python3 tools/verify.py MinecraftPlus.scr
```

## Previews: what's real and what's reconstructed

The previews use the actual GLSL shaders read from the `.scr`, ported from GLSL 1.50 to WebGL2 with only int→float fixes, plus its real textures and OBJ models. The CPU-side motion (spawn rates, camera paths, speeds) was rebuilt by hand, so timing and framing may differ slightly from the real screensaver.

## Install on Windows

Right-click the patched `.scr` → **Install**, or copy it to `C:\Windows\System32`, then pick it in Screen Saver Settings.

---
Educational reverse-engineering project. Minecraft is a trademark of Mojang/Microsoft; not affiliated.

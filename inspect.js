// ---- inspect.js: work out what any .scr is made of, pull out everything editable ----
const INSPECT = (() => {
  const td = new TextDecoder("latin1"), t16 = new TextDecoder("utf-16le");
  const hex = (n, w = 0) => "0x" + n.toString(16).padStart(w, "0");

  // ---------- strings ----------
  function strings(b, min = 5) {
    const ascii = [], wide = [];
    let s = -1;
    for (let i = 0; i <= b.length; i++) {
      const c = b[i], ok = c >= 0x20 && c < 0x7f;
      if (ok && s < 0) s = i; else if (!ok && s >= 0) { if (i - s >= min) ascii.push({ off: s, text: td.decode(b.subarray(s, i)) }); s = -1; }
    }
    for (const par of [0, 1]) {
      s = -1;
      for (let i = par; i + 1 <= b.length; i += 2) {
        const c = b[i], ok = i + 1 < b.length && c >= 0x20 && c < 0x7f && b[i + 1] === 0;
        if (ok && s < 0) s = i; else if (!ok && s >= 0) { if ((i - s) / 2 >= min) wide.push({ off: s, text: t16.decode(b.subarray(s, i)) }); s = -1; }
      }
    }
    wide.sort((a, b) => a.off - b.off);
    return { ascii, wide };
  }

  // ---------- engine / framework detection ----------
  function detect(pe, str) {
    const dlls = pe.imports.map(i => i.dll.toLowerCase()), funcs = new Set(pe.imports.flatMap(i => i.funcs));
    const all = str.ascii.map(s => s.text).concat(str.wide.map(s => s.text)).join("\n");
    const has = re => re.test(all), imp = d => dlls.some(x => x.startsWith(d));
    const tags = [];
    const add = (group, name, why) => tags.push({ group, name, why });
    if (pe.clr) add("Language", ".NET", "has a CLR header: decompile with ILSpy/dnSpy");
    if (has(/\\library\\std\\src\\|rustc\//)) add("Language", "Rust", "Rust std paths in strings");
    if (has(/Go build ID|runtime\.gopanic/)) add("Language", "Go", "Go runtime strings");
    if (imp("msvbvm")) add("Language", "Visual Basic 6", "imports MSVBVM");
    if (has(/Borland|Embarcadero|TApplication|FastMM/)) add("Language", "Delphi / C++Builder", "VCL runtime strings");
    if (imp("mfc")) add("Language", "C++ (MFC)", "imports MFC");
    if (!tags.some(t => t.group === "Language") && (imp("msvcrt") || imp("vcruntime") || imp("api-ms-win-crt"))) add("Language", "C / C++ (MSVC)", "MSVC runtime imports");
    if (imp("d3d9")) add("Graphics", "Direct3D 9", "imports d3d9.dll");
    if (imp("d3d11") || imp("dxgi")) add("Graphics", "Direct3D 11 / DXGI", "imports d3d11/dxgi");
    if (imp("d3d12")) add("Graphics", "Direct3D 12", "imports d3d12.dll");
    if (imp("d3d8")) add("Graphics", "Direct3D 8", "imports d3d8.dll");
    if (imp("ddraw")) add("Graphics", "DirectDraw", "imports ddraw.dll");
    if (imp("opengl32") || has(/wglGetProcAddress|GLFW/)) add("Graphics", "OpenGL", "OpenGL imports/strings");
    if (imp("gdiplus")) add("Graphics", "GDI+", "imports gdiplus.dll");
    if (!tags.some(t => t.group === "Graphics") && imp("gdi32")) add("Graphics", "GDI", "only GDI drawing imports");
    if (has(/D3DSaverWndClass/)) add("Framework", "DirectX SDK D3DSaver", "same framework as Windows' Bubbles, Mystify, Ribbons, 3D Text");
    if (has(/WindowsScreenSaverClass/)) add("Framework", "Windows scrnsave.lib", "classic Win32 screensaver library");
    if (has(/GLFW/)) add("Framework", "GLFW", "GLFW strings");
    if (imp("sdl")) add("Framework", "SDL", "imports SDL");
    if (imp("unityplayer")) add("Framework", "Unity", "imports UnityPlayer.dll");
    if (has(/ShockwaveFlash|Macromedia Flash/i)) add("Framework", "Flash", "Flash player strings");
    if (has(/Nullsoft|NSIS Error/)) add("Packaging", "NSIS installer", "this .scr is an installer");
    if (has(/Inno Setup/)) add("Packaging", "Inno Setup installer", "this .scr is an installer");
    if (pe.sections.some(s => /^UPX/.test(s.name))) add("Packaging", "UPX-packed", "unpack first with: upx -d file.scr");
    for (const [re, n] of [[/InstantStorm/i, "InstantStorm"], [/Axialis/i, "Axialis Screensaver Producer"], [/Screensaver Factory|Blumentals/i, "Blumentals Screensaver Factory"],
      [/3Planesoft/i, "3Planesoft"], [/Screensaver Lab player/, "Screensaver Lab (Create tab)"], [/SSMaker|Screensaver Maker/i, "Screensaver Maker"], [/Screen Saver Wonder/i, "Screen Saver Wonder"]])
      if (has(re)) add("Builder", n, "builder signature in strings");
    if (funcs.has("GetPrivateProfileStringW") || funcs.has("GetPrivateProfileStringA") || funcs.has("GetPrivateProfileIntW")) add("Settings", "INI file", "uses GetPrivateProfile*");
    if ([...funcs].some(f => /^Reg(Query|Get)Value/.test(f))) add("Settings", "Registry", "reads registry values");
    return tags;
  }

  // ---------- carving embedded files ----------
  const be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  const le16 = (b, o) => b[o] | (b[o + 1] << 8);
  function find(b, sig, from = 0) {
    outer: for (let i = b.indexOf(sig[0], from); i >= 0 && i <= b.length - sig.length; i = b.indexOf(sig[0], i + 1)) {
      for (let k = 1; k < sig.length; k++) if (b[i + k] !== sig[k]) continue outer;
      return i;
    }
    return -1;
  }
  const SIG = s => [...s].map(c => c.charCodeAt(0));
  function pngEnd(b, o) {
    let p = o + 8;
    while (p + 12 <= b.length) { const n = be32(b, p), t = td.decode(b.subarray(p + 4, p + 8)); p += 12 + n; if (t === "IEND") return p; if (n > 1 << 28) return -1; }
    return -1;
  }
  function jpgEnd(b, o) {
    let p = o + 2;
    while (p + 4 <= b.length) {
      if (b[p] !== 0xff) return -1;
      const m = b[p + 1];
      if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01 || m === 0xff) { p += m === 0xff ? 1 : 2; continue; }
      if (m === 0xd9) return p + 2;
      const len = (b[p + 2] << 8) | b[p + 3];
      if (m === 0xda) {
        for (let q = p + 2 + len; q + 1 < b.length; q++) if (b[q] === 0xff && b[q + 1] === 0xd9) return q + 2;
        return -1;
      }
      p += 2 + len;
    }
    return -1;
  }
  function gifEnd(b, o) {
    let p = o + 13; const f = b[o + 10]; if (f & 0x80) p += 3 * (2 << (f & 7));
    while (p < b.length) {
      const c = b[p];
      if (c === 0x3b) return p + 1;
      if (c === 0x21) { p += 2; while (p < b.length && b[p]) p += b[p] + 1; p++; }
      else if (c === 0x2c) { const lf = b[p + 9]; p += 10; if (lf & 0x80) p += 3 * (2 << (lf & 7)); p++; while (p < b.length && b[p]) p += b[p] + 1; p++; }
      else return -1;
    }
    return -1;
  }
  function d3dShaderEnd(b, o) {   // D3D9 bytecode: version token, ..., end token 0x0000FFFF
    if (o & 3) return -1;
    const nxt = le32(b, o + 4);
    if ((nxt & 0xffff) !== 0xfffe && (nxt & 0xffff) > 0x60) return -1;
    for (let p = o + 4; p + 4 <= b.length && p < o + 262144; p += 4) {
      const t = le32(b, p);
      if ((t & 0xffff) === 0xfffe) { p += 4 * (t >>> 16); continue; }   // comment block
      if (t === 0x0000ffff) return p + 4 - o >= 32 ? p + 4 : -1;
    }
    return -1;
  }
  function carve(b, skipRanges) {
    const found = [], push = (kind, ext, off, end, extra = {}) => {
      if (end <= off || end > b.length) return;
      if (skipRanges.some(([s, e]) => off >= s && end <= e)) return;   // already listed as a resource
      found.push({ kind, ext, off, size: end - off, ...extra });
    };
    const scan = (sig, fn) => { for (let i = find(b, sig); i >= 0; i = find(b, sig, i + 1)) fn(i); };
    scan([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], i => push("PNG image", "png", i, pngEnd(b, i)));
    scan([0xff, 0xd8, 0xff], i => { const e = jpgEnd(b, i); if (e - i > 256) push("JPEG image", "jpg", i, e); });
    scan(SIG("GIF8"), i => { if ((b[i + 4] === 0x37 || b[i + 4] === 0x39) && b[i + 5] === 0x61) push("GIF image", "gif", i, gifEnd(b, i)); });
    scan(SIG("RIFF"), i => { const t = td.decode(b.subarray(i + 8, i + 12)), n = le32(b, i + 4); if (["WAVE", "AVI ", "ACON"].includes(t)) push(t === "WAVE" ? "WAV audio" : t === "AVI " ? "AVI video" : "Animated cursor", t === "WAVE" ? "wav" : t === "AVI " ? "avi" : "ani", i, i + 8 + n); });
    scan(SIG("MThd"), i => { let p = i + 8 + be32(b, i + 4), n = (b[i + 10] << 8) | b[i + 11]; for (let k = 0; k < n && td.decode(b.subarray(p, p + 4)) === "MTrk"; k++) p += 8 + be32(b, p + 4); push("MIDI music", "mid", i, p); });
    for (const z of ["FWS", "CWS", "ZWS"]) scan(SIG(z), i => { const v = b[i + 3], n = le32(b, i + 4); if (v >= 3 && v <= 50 && n > 100 && n < 1 << 28) push(z === "FWS" ? "Flash movie (SWF)" : "Flash movie (SWF, compressed)", "swf", i, z === "FWS" ? i + n : b.length, { swf: z, swfLen: n }); });
    scan(SIG("DXBC"), i => { const n = le32(b, i + 24); if (le32(b, i + 20) === 1 && n > 32) push("Direct3D shader (DXBC)", "dxbc", i, i + n); });
    for (const [lo, kind] of [[0xfe, "vertex"], [0xff, "pixel"]]) for (const mj of [1, 2, 3]) {
      for (let mi of mj === 1 ? [1, 4] : [0, 1]) scan([mi, mj, lo, 0xff], i => { const e = d3dShaderEnd(b, i); if (e > 0) push(`Direct3D 9 ${kind} shader (${kind[0]}s_${mj}_${mi})`, kind[0] + "s.cso", i, e); });
    }
    scan(SIG("#version"), i => {
      const m = td.decode(b.subarray(i, Math.min(b.length, i + 20000))).match(/^#version[\s\S]*?void\s+main\s*\(\s*\)\s*\{/);
      if (!m) return; let p = i + m[0].length, depth = 1;
      while (p < b.length && depth) { if (b[p] === 0x7b) depth++; else if (b[p] === 0x7d) depth--; else if (b[p] === 0) return; p++; }
      push("GLSL shader source", /gl_Position/.test(td.decode(b.subarray(i, p))) ? "vert" : "frag", i, p);
    });
    // zip archives (by end-of-central-directory)
    scan([0x50, 0x4b, 0x05, 0x06], e => {
      const n = le16(b, e + 10), cds = le32(b, e + 12), cdo = le32(b, e + 16), cl = le16(b, e + 20);
      const start = e - cds - cdo; if (start < 0 || n === 0 || le32(b, start) !== 0x04034b50) return;
      push(`ZIP archive (${n} files)`, "zip", start, e + 22 + cl);
    });
    // drop matches contained in a ZIP or in another found item (e.g. PNGs inside the asset zip)
    found.sort((a, b) => a.off - b.off || b.size - a.size);
    return found.filter((f, i) => !found.some((g, j) => j !== i && g.off <= f.off && g.off + g.size >= f.off + f.size && g.size > f.size));
  }
  async function swfBytes(b, f) {   // CWS: inflate and return a plain FWS file
    if (f.swf !== "CWS") return b.subarray(f.off, f.off + f.size);
    const out = new Uint8Array(f.swfLen); out.set(SIG("FWS"), 0); out[3] = b[f.off + 3]; out.set(b.subarray(f.off + 4, f.off + 8), 4);
    const rd = new Blob([b.subarray(f.off + 8)]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
    let p = 8; try { for (;;) { const { done, value } = await rd.read(); if (done) break; out.set(value.subarray(0, Math.max(0, out.length - p)), p); p += value.length; if (p >= out.length) break; } } catch (e) { /* trailing bytes after the zlib stream */ }
    return out;
  }

  // ---------- sniff resource content ----------
  function sniff(d) {
    const s = td.decode(d.subarray(0, 12));
    if (d[0] === 0x89 && s.slice(1, 4) === "PNG") return { kind: "PNG image", ext: "png", img: "png" };
    if (d[0] === 0xff && d[1] === 0xd8) return { kind: "JPEG image", ext: "jpg", img: "jpeg" };
    if (s.startsWith("GIF8")) return { kind: "GIF image", ext: "gif", img: "gif" };
    if (s.startsWith("BM")) return { kind: "BMP image", ext: "bmp", img: "bmp" };
    if (s.startsWith("DDS ")) return { kind: "DDS texture", ext: "dds" };
    if (s.startsWith("RIFF") && s.slice(8, 12) === "WAVE") return { kind: "WAV audio", ext: "wav" };
    if (s.startsWith("MThd")) return { kind: "MIDI", ext: "mid" };
    if (/^[FCZ]WS/.test(s)) return { kind: "Flash movie (SWF)", ext: "swf" };
    if (s.startsWith("PK\x03\x04")) return { kind: "ZIP archive", ext: "zip" };
    if (tga.looks(d)) return { kind: "TGA image", ext: "tga", img: "tga" };
    if (d.length && d.subarray(0, Math.min(400, d.length)).every(c => c === 9 || c === 10 || c === 13 || (c >= 32 && c < 127) || c >= 0x80)) return { kind: "Text", ext: "txt" };
    return { kind: "Binary data", ext: "bin" };
  }

  // ---------- TGA codec (types 2/3/10/11, 8/24/32 bpp) ----------
  const tga = {
    looks(d) {
      if (d.length < 18) return false;
      const cm = d[1], t = d[2], w = le16(d, 12), h = le16(d, 14), bpp = d[16];
      return cm === 0 && [2, 3, 10, 11].includes(t) && w > 0 && h > 0 && w <= 8192 && h <= 8192 && [8, 24, 32].includes(bpp) && d[0] < 64;
    },
    decode(d) {
      const t = d[2], w = le16(d, 12), h = le16(d, 14), bpp = d[16], desc = d[17], px = bpp / 8, rle = t >= 9;
      const out = new Uint8ClampedArray(w * h * 4); let p = 18 + d[0], n = 0;
      const put = q => {
        const x = n % w, yy = Math.floor(n / w), y = desc & 0x20 ? yy : h - 1 - yy, o = (y * w + (desc & 0x10 ? w - 1 - x : x)) * 4;
        if (px === 1) { out[o] = out[o + 1] = out[o + 2] = d[q]; out[o + 3] = 255; }
        else { out[o] = d[q + 2]; out[o + 1] = d[q + 1]; out[o + 2] = d[q]; out[o + 3] = px === 4 ? d[q + 3] : 255; }
        n++;
      };
      while (n < w * h && p < d.length) {
        if (!rle) { put(p); p += px; continue; }
        const c = d[p++], cnt = (c & 0x7f) + 1;
        if (c & 0x80) { for (let k = 0; k < cnt; k++) put(p); p += px; } else for (let k = 0; k < cnt; k++) { put(p); p += px; }
      }
      return { w, h, data: out, bpp, type: t, desc };
    },
    encode(img, like) {   // write in the same type / bpp / orientation as the original
      const { w, h, data } = img, bpp = like.bpp, px = bpp / 8, rle = like.type >= 9, desc = like.desc & 0x30 | (bpp === 32 ? 8 : 0);
      const pix = [];
      for (let n = 0; n < w * h; n++) {
        const x = n % w, yy = Math.floor(n / w), y = desc & 0x20 ? yy : h - 1 - yy, o = (y * w + (desc & 0x10 ? w - 1 - x : x)) * 4;
        pix.push(px === 1 ? [Math.round((data[o] + data[o + 1] + data[o + 2]) / 3)] : px === 3 ? [data[o + 2], data[o + 1], data[o]] : [data[o + 2], data[o + 1], data[o], data[o + 3]]);
      }
      const body = [];
      if (!rle) pix.forEach(q => body.push(...q));
      else for (let i = 0; i < pix.length;) {
        const row = Math.floor(i / w), rowEnd = (row + 1) * w;   // packets never cross rows
        let j = i + 1; while (j < rowEnd && j - i < 128 && pix[j].every((v, k) => v === pix[i][k])) j++;
        if (j - i > 1) { body.push(0x80 | (j - i - 1), ...pix[i]); i = j; continue; }
        j = i + 1; while (j < rowEnd && j - i < 128 && !(j + 1 < rowEnd && pix[j].every((v, k) => v === pix[j + 1][k]))) j++;
        body.push(j - i - 1); for (let k = i; k < j; k++) body.push(...pix[k]); i = j;
      }
      const head = new Uint8Array(18); head[2] = like.type; head[12] = w & 255; head[13] = w >> 8; head[14] = h & 255; head[15] = h >> 8; head[16] = bpp; head[17] = desc;
      const out = new Uint8Array(18 + body.length); out.set(head); out.set(body, 18); return out;
    },
  };
  // 24/32-bit bottom-up DIB for RT_BITMAP replacement
  function encodeDib(img, bpp = 24) {
    const { w, h, data } = img, px = bpp / 8, stride = (w * px + 3) & ~3, out = new Uint8Array(40 + stride * h), dv = new DataView(out.buffer);
    dv.setUint32(0, 40, true); dv.setInt32(4, w, true); dv.setInt32(8, h, true); dv.setUint16(12, 1, true); dv.setUint16(14, bpp, true); dv.setUint32(20, stride * h, true);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const s = ((h - 1 - y) * w + x) * 4, o = 40 + y * stride + x * px; out[o] = data[s + 2]; out[o + 1] = data[s + 1]; out[o + 2] = data[s]; if (px === 4) out[o + 3] = data[s + 3]; }
    return out;
  }

  // ---------- settings: known profiles + heuristic discovery ----------
  // Ranges/defaults below come from disassembling each binary's RegQueryValueEx reader (Windows 11 26100 builds).
  const KEYROOT = "Software\\Microsoft\\Windows\\CurrentVersion\\Screensavers\\";
  const PROFILES = {
    mystify: { title: "Mystify (Windows)", key: KEYROOT + "Mystify", note: "Windows shows 'no options' for Mystify, but it still reads these.",
      values: [
        { name: "NumLines", type: "int", def: 1, min: 1, max: 20, help: "Number of polygons (clamped 1–20)" },
        { name: "LineWidth", type: "float", def: 0.02, min: 0.01, max: 0.1, step: 0.005, help: "Line thickness. Read as a raw float stored in a DWORD." },
        { name: "CameraFOV", type: "float", def: 1.41, min: 0.5, max: 3.0, step: 0.05, help: "Field of view in radians. Raw float in a DWORD." },
        { name: "SpanMultiMon", type: "bool", def: 1, help: "One picture across all monitors" },
      ] },
    sstext3d: { title: "3D Text (Windows)", key: KEYROOT + "ssText3D", note: "These are what the Settings dialog saves; the registry lets you go past the dialog's limits.",
      values: [
        { name: "DisplayString", type: "sz", def: "Windows", help: "Text to show (default comes from the language file)" },
        { name: "DisplayTime", type: "bool", def: 0, help: "Show the time instead of the text" },
        { name: "FontFace", type: "sz", def: "", help: "Font name, e.g. Segoe UI" },
        { name: "FontHeight", type: "int", def: 96, min: 1, max: 1000, help: "LOGFONT height" },
        { name: "FontWeight", type: "int", def: 0, min: 0, max: 1000, help: "400 normal, 700 bold" },
        { name: "FontItalic", type: "bool", def: 0 },
        { name: "FontCharSet", type: "int", def: 1, min: 0, max: 255, help: "1 = DEFAULT_CHARSET" },
        { name: "FontPitchFamily", type: "int", def: 0, min: 0, max: 255 },
        { name: "Size", type: "int", def: 10, min: 1, max: 10, help: "Text size (clamped 1–10)" },
        { name: "RotationSpeed", type: "int", def: 10, min: 1, max: 100, help: "Dialog range is smaller; higher values spin faster" },
        { name: "RotationStyle", type: "int", def: 1, min: 0, max: 4, help: "Motion type (0–4)" },
        { name: "MeshQuality", type: "int", def: 500, min: 1, max: 1000, help: "Resolution of the 3D letters (clamped ≤1000)" },
        { name: "SurfaceType", type: "int", def: 1, min: 0, max: 3, help: "Solid / texture / reflection" },
        { name: "Specular", type: "bool", def: 1, help: "Shiny highlights" },
        { name: "UseCustomColor", type: "bool", def: 0 },
        { name: "SurfaceColor", type: "color", def: 0x777777, help: "Used when UseCustomColor = 1" },
        { name: "UseCustomTexture", type: "bool", def: 0 },
        { name: "CustomTexture", type: "sz", def: "", help: "Full path to an image" },
        { name: "UseCustomEnvironment", type: "bool", def: 0 },
        { name: "CustomEnvironment", type: "sz", def: "", help: "Full path to a reflection image" },
      ] },
    bubbles: { title: "Bubbles (Windows)", key: KEYROOT + "Bubbles", note: "Windows shows 'no options' for Bubbles, but it reads all of these.",
      values: [
        { name: "SphereDensity", type: "float", def: 0.5, min: 0.001, max: 1, step: 0.01, help: "How many bubbles (float in a DWORD, 0.001–1)" },
        { name: "Radius", type: "float", def: 90, min: 20, max: 200, step: 1, help: "Bubble size (float, 20–200)" },
        { name: "TurbulenceNumOctaves", type: "int", def: 1, min: 1, max: 4, help: "Detail of the swirling motion (1–4)" },
        { name: "TurbulenceSpeed", type: "float", def: 0.005, min: 0.005, max: 0.1, step: 0.005, help: "How fast the flow changes (float)" },
        { name: "TurbulenceForce", type: "float", def: 333, min: 0, max: 2000, step: 10, help: "Strength of the push (float, 0–2000)" },
        { name: "ShowBubbles", type: "bool", def: 1, help: "Draw the bubbles" },
        { name: "MaterialGlass", type: "bool", def: 1, help: "Glass material" },
        { name: "ShowShadows", type: "bool", def: 1 },
        { name: "SpanMultiMon", type: "bool", def: 1, help: "One scene across all monitors" },
      ] },
    ribbons: { title: "Ribbons (Windows)", key: KEYROOT + "Ribbons", note: "Windows shows 'no options' for Ribbons, but it reads all of these.",
      values: [
        { name: "NumRibbons", type: "int", def: 10, min: 1, max: 250, help: "Number of ribbons (clamped 1–250)" },
        { name: "RibbonWidth", type: "float", def: 0.07, min: 0.01, max: 2.5, step: 0.01, help: "Thickness (float in a DWORD, 0.01–2.5)" },
        { name: "CameraFOV", type: "float", def: 0.5, min: 0.5, max: 3.0, step: 0.05, help: "Field of view in radians (built-in default is 0.488)" },
        { name: "Blur", type: "bool", def: 1, help: "Motion-blur trails" },
        { name: "SpanMultiMon", type: "bool", def: 1, help: "One scene across all monitors" },
      ] },
    photos_screen_saver: { title: "Photos (Windows)", key: "Software\\Microsoft\\Windows Photo Viewer\\Slideshow\\Screensaver", aliases: ["photoscreensaver"],
      note: "The picture folder is stored as EncryptedPIDL, encrypted for your Windows account (DPAPI), so pick it in the Settings dialog; a .reg can't set it.",
      values: [
        { name: "Speed", type: "int", def: 1, min: 0, max: 2, help: "0 slow · 1 medium · 2 fast (other values are ignored)" },
        { name: "Shuffle", type: "bool", def: 0, help: "Random order" },
      ] },
    scrnsave: { title: "Blank (Windows)", key: null, note: "Blank has no settings of its own: it only paints the screen black. Timeout and password live in Control Panel\\Desktop.", values: [] },
  };
  function settings(pe, str, ver) {
    const wide = str.wide, keys = [];
    const iname = (ver && (ver.InternalName || ver.OriginalFilename) || "").toLowerCase().replace(/\.scr$/, "");
    for (const [k, prof] of Object.entries(PROFILES)) {
      if (iname === k || (prof.aliases || []).includes(iname) || (prof.key && wide.some(s => s.text.toLowerCase() === prof.key.toLowerCase())))
        return { profile: prof, keys: prof.key ? [{ key: prof.key, values: prof.values }] : [] };
    }
    // heuristic: registry keys plus nearby identifier-like strings in the same encoding (value-name candidates)
    const imported = new Set(pe.imports.flatMap(i => i.funcs));
    const sysKey = /\\(Direct3D|DirectDraw|DirectX|Windows NT|Explorer|Policies|Internet Settings)(\\|$)/i;
    const noise = /^(Wil|Rtl|Activity|PartA|wil|Fallback|Debug|D3DX|Disable|Genuine|Authentic|Screen ?Saver|YScreen)|Error|^(hresult|threadId|fileName|lineNumber|module|message|callContext)$/;
    for (const list of [str.wide, str.ascii]) list.forEach((s, i) => {
      if (!/^(Software|SOFTWARE|Control Panel)\\[\w .\\-]+$/.test(s.text) || sysKey.test(s.text) || /\\Desktop$/.test(s.text)) return;
      const cand = [];
      for (let j = i + 1; j < Math.min(list.length, i + 60); j++) {
        const t = list[j].text;
        if (list[j].off - s.off > 2048) break;
        if (/^[A-Z][A-Za-z0-9_]{2,31}$/.test(t) && /[a-z]/.test(t) && !/(WndClass|Class)$/.test(t) && !imported.has(t) && !noise.test(t) && !cand.some(c => c.name === t)) cand.push({ name: t, type: "unknown" });
      }
      if (!keys.some(k => k.key === s.text)) keys.push({ key: s.text, values: cand.slice(0, 24) });
    });
    return { profile: null, keys };
  }
  function f32hex(v) { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, v, true); return b.getUint32(0, true).toString(16).padStart(8, "0"); }
  function regFile(key, rows) {   // rows: [{name,type,value}]
    const esc = s => String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const lines = ["Windows Registry Editor Version 5.00", "", `[HKEY_CURRENT_USER\\${key}]`];
    for (const r of rows) {
      if (r.type === "sz") lines.push(`"${esc(r.name)}"="${esc(r.value)}"`);
      else if (r.type === "float") lines.push(`"${esc(r.name)}"=dword:${f32hex(+r.value)}`);
      else if (r.type === "delete") lines.push(`"${esc(r.name)}"=-`);
      else lines.push(`"${esc(r.name)}"=dword:${(Number(r.value) >>> 0).toString(16).padStart(8, "0")}`);
    }
    return lines.join("\r\n") + "\r\n";
  }

  // ---------- store-only zip writer ----------
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = d => { let c = 0xFFFFFFFF; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  async function zip(files) {   // [{name, data: Uint8Array|Blob|string}]
    const parts = [], cen = []; let off = 0;
    const w = (a, v, o, n) => { for (let i = 0; i < n; i++) { a[o + i] = v & 255; v = Math.floor(v / 256); } };
    for (const f of files) {
      let d = f.data; if (typeof d === "string") d = new TextEncoder().encode(d); else if (d instanceof Blob) d = new Uint8Array(await d.arrayBuffer());
      const n = new TextEncoder().encode(f.name), c = crc32(d), L = new Uint8Array(30 + n.length), C = new Uint8Array(46 + n.length);
      w(L, 0x04034b50, 0, 4); w(L, 20, 4, 2); w(L, 0x0800, 6, 2); w(L, 0x21, 12, 2); w(L, c, 14, 4); w(L, d.length, 18, 4); w(L, d.length, 22, 4); w(L, n.length, 26, 2); L.set(n, 30);
      w(C, 0x02014b50, 0, 4); w(C, 20, 4, 2); w(C, 20, 6, 2); w(C, 0x0800, 8, 2); w(C, 0x21, 14, 2); w(C, c, 16, 4); w(C, d.length, 20, 4); w(C, d.length, 24, 4); w(C, n.length, 28, 2); w(C, off, 42, 4); C.set(n, 46);
      parts.push(L, d); cen.push(C); off += L.length + d.length;
    }
    const cl = cen.reduce((s, c) => s + c.length, 0), E = new Uint8Array(22);
    w(E, 0x06054b50, 0, 4); w(E, files.length, 8, 2); w(E, files.length, 10, 2); w(E, cl, 12, 4); w(E, off, 16, 4);
    return new Blob([...parts, ...cen, E], { type: "application/zip" });
  }

  // ---------- main entry ----------
  function analyze(buf) {
    const pe = PE.parse(buf), b = pe.b, str = strings(b), ver = PE.versionInfo(pe) || {};
    const res = pe.resources.map(r => ({ ...r, ...(r.type === 3 || r.type === 14 ? { kind: r.type === 3 ? "Icon image" : "Icon group", ext: r.type === 3 ? "ico-part" : "ico" }
      : r.type === 2 ? { kind: "Bitmap (DIB)", ext: "bmp", img: "dib" } : r.type === 16 ? { kind: "Version info", ext: "txt" }
      : r.type === 24 ? { kind: "Manifest (XML)", ext: "xml" } : r.type === 6 ? { kind: "String table", ext: "txt" } : r.type === 5 ? { kind: "Dialog", ext: "dlg" }
      : r.typeName === "MUI" ? { kind: "MUI pointer (UI text lives in a .mui file)", ext: "bin" } : sniff(PE.resData(pe, r))) }));
    const skip = res.filter(r => r.fileOff >= 0).map(r => [r.fileOff, r.fileOff + r.size]);
    const embedded = carve(b, skip);
    const name = (PE.stringTable(pe).find(s => s.id === 1) || {}).text || ver.FileDescription || "";
    return { pe, ver, str, tags: detect(pe, str), res, embedded, strings: PE.stringTable(pe), icons: PE.icons(pe), settings: settings(pe, str, ver), name,
      mui: res.some(r => r.typeName === "MUI"), configDialog: res.some(r => r.type === 5 && r.name === 2003) };
  }
  return { analyze, tga, encodeDib, regFile, zip, swfBytes, sniff, f32hex, PROFILES, hex, crc32 };
})();
if (typeof module !== "undefined") module.exports = INSPECT;

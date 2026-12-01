// ---- pe.js: tiny PE32/PE32+ reader + resource rewriter (no dependencies) ----
const PE = (() => {
  const RT = { 1: "CURSOR", 2: "BITMAP", 3: "ICON", 4: "MENU", 5: "DIALOG", 6: "STRING", 7: "FONTDIR", 8: "FONT", 9: "ACCELERATOR",
    10: "RCDATA", 11: "MESSAGETABLE", 12: "GROUP_CURSOR", 14: "GROUP_ICON", 16: "VERSION", 17: "DLGINCLUDE", 19: "PLUGPLAY",
    20: "VXD", 21: "ANICURSOR", 22: "ANIICON", 23: "HTML", 24: "MANIFEST" };
  const MACHINE = { 0x14c: "x86 (32-bit)", 0x8664: "x64 (64-bit)", 0xaa64: "ARM64", 0x1c4: "ARM" };
  const u8 = b => b instanceof Uint8Array ? b : new Uint8Array(b);

  function parse(buf) {
    const b = u8(buf), dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const u16 = o => dv.getUint16(o, true), u32 = o => dv.getUint32(o, true);
    if (b.length < 0x40 || u16(0) !== 0x5a4d) throw new Error("Not a Windows executable (no MZ header).");
    const peOff = u32(0x3c);
    if (peOff + 24 > b.length || u32(peOff) !== 0x4550) throw new Error("Not a PE file (no PE signature).");
    const fh = peOff + 4, machine = u16(fh), nsec = u16(fh + 2), timestamp = u32(fh + 4), sizeOpt = u16(fh + 16), chars = u16(fh + 18);
    const oh = fh + 20, magic = u16(oh), is64 = magic === 0x20b;
    const imageBase = is64 ? Number(dv.getBigUint64(oh + 24, true)) : u32(oh + 28);
    const secAlign = u32(oh + 32), fileAlign = u32(oh + 36), sizeOfImage = u32(oh + 56), sizeOfHeaders = u32(oh + 60);
    const checksumOff = oh + 64, subsystem = u16(oh + 68);
    const ndd = u32(oh + (is64 ? 108 : 92)), ddOff = oh + (is64 ? 112 : 96);
    const dirs = []; for (let i = 0; i < Math.min(ndd, 16); i++) dirs.push({ rva: u32(ddOff + i * 8), size: u32(ddOff + i * 8 + 4), off: ddOff + i * 8 });
    const secTable = oh + sizeOpt, sections = [];
    for (let i = 0; i < nsec; i++) {
      const s = secTable + i * 40;
      sections.push({ name: new TextDecoder().decode(b.subarray(s, s + 8)).replace(/\0+$/, ""), vsize: u32(s + 8), va: u32(s + 12),
        rawSize: u32(s + 16), rawPtr: u32(s + 20), chars: u32(s + 36), hdr: s });
    }
    const rva2off = rva => {
      for (const s of sections) if (rva >= s.va && rva < s.va + Math.max(s.vsize, s.rawSize)) { const o = rva - s.va; return o < s.rawSize ? s.rawPtr + o : -1; }
      return rva < sizeOfHeaders ? rva : -1;
    };
    const cstr = o => { let e = o; while (e < b.length && b[e]) e++; return new TextDecoder("latin1").decode(b.subarray(o, e)); };

    // imports (dll names + up to 400 function names, enough for detection)
    const imports = [];
    if (dirs[1] && dirs[1].rva) {
      let p = rva2off(dirs[1].rva);
      for (let n = 0; p > 0 && n < 256; n++, p += 20) {
        const oft = u32(p), nameRva = u32(p + 12), ft = u32(p + 16);
        if (!nameRva) break;
        const dll = cstr(rva2off(nameRva)), funcs = [];
        let t = rva2off(oft || ft);
        for (let k = 0; t > 0 && k < 400; k++) {
          const v = is64 ? dv.getBigUint64(t, true) : BigInt(u32(t)); if (!v) break;
          const ord = is64 ? (v >> 63n) : (v >> 31n);
          if (!ord) { const o = rva2off(Number(v & 0x7fffffffn)); if (o > 0) funcs.push(cstr(o + 2)); }
          t += is64 ? 8 : 4;
        }
        imports.push({ dll, funcs });
      }
    }

    // resources: flat list of leaves {type, name, lang, rva, size, entryOff}
    const resources = [];
    if (dirs[2] && dirs[2].rva) {
      const root = rva2off(dirs[2].rva);
      const rname = (v) => {
        if (v & 0x80000000) { const o = root + (v & 0x7fffffff), n = u16(o); return new TextDecoder("utf-16le").decode(b.subarray(o + 2, o + 2 + n * 2)); }
        return v;
      };
      const walk = (off, depth, path, seen) => {
        if (seen.has(off) || depth > 3) return; seen.add(off);
        const n = u16(off + 12) + u16(off + 14);
        for (let i = 0; i < n && i < 4096; i++) {
          const e = off + 16 + i * 8, name = rname(u32(e)), ptr = u32(e + 4);
          if (ptr & 0x80000000) walk(root + (ptr & 0x7fffffff), depth + 1, [...path, name], seen);
          else {
            const de = root + ptr, [type, id] = path;
            resources.push({ type, typeName: typeof type === "number" ? (RT[type] || "#" + type) : type, name: id, lang: name,
              rva: u32(de), size: u32(de + 4), entryOff: de, fileOff: rva2off(u32(de)) });
          }
        }
      };
      if (root > 0) walk(root, 0, [], new Set());
    }
    let rawEnd = 0; for (const s of sections) rawEnd = Math.max(rawEnd, s.rawPtr + s.rawSize);
    const cert = dirs[4] && dirs[4].rva ? { off: dirs[4].rva, size: dirs[4].size } : null;   // file offset for this dir
    let overlayEnd = b.length; if (cert && cert.off >= rawEnd) overlayEnd = Math.min(overlayEnd, cert.off);
    const overlay = overlayEnd > rawEnd ? { off: rawEnd, size: overlayEnd - rawEnd } : null;
    return { b, dv, peOff, machine, machineName: MACHINE[machine] || "0x" + machine.toString(16), nsec, timestamp, chars, is64, imageBase,
      secAlign, fileAlign, sizeOfImage, sizeOfHeaders, checksumOff, subsystem, dirs, sections, secTable, imports, resources,
      clr: !!(dirs[14] && dirs[14].rva), cert, overlay, rva2off, isDll: !!(chars & 0x2000) };
  }
  const resData = (pe, r) => r.fileOff >= 0 ? pe.b.subarray(r.fileOff, r.fileOff + r.size) : new Uint8Array(0);

  // ---- version info ----
  function versionInfo(pe) {
    const r = pe.resources.find(x => x.type === 16); if (!r) return null;
    const d = resData(pe, r), dv = new DataView(d.buffer, d.byteOffset, d.byteLength), out = {};
    const keyAt = o => { let e = o; while (e + 1 < d.length && (d[e] || d[e + 1])) e += 2; return [new TextDecoder("utf-16le").decode(d.subarray(o, e)), e + 2]; };
    const walk = (o, end, depth) => {
      while (o + 6 < end) {
        const len = dv.getUint16(o, true), vlen = dv.getUint16(o + 2, true), typ = dv.getUint16(o + 4, true);
        if (!len) break;
        const [key, ke] = keyAt(o + 6); let vo = (ke + 3) & ~3;
        if (depth >= 3 && typ === 1 && vlen) out[key] = new TextDecoder("utf-16le").decode(d.subarray(vo, vo + vlen * 2)).replace(/\0+$/, "");
        const childStart = (vo + (typ === 1 ? vlen * 2 : vlen) + 3) & ~3;
        if (["VS_VERSION_INFO", "StringFileInfo"].includes(key) || depth === 2) walk(childStart, o + len, depth + 1);
        o = (o + len + 3) & ~3;
      }
    };
    walk(0, d.length, 0);
    return out;
  }
  // ---- string tables ----
  function stringTable(pe) {
    const out = [];
    for (const r of pe.resources.filter(x => x.type === 6 && typeof x.name === "number")) {
      const d = resData(pe, r), dv = new DataView(d.buffer, d.byteOffset, d.byteLength); let o = 0;
      for (let i = 0; i < 16 && o + 2 <= d.length; i++) {
        const n = dv.getUint16(o, true); o += 2;
        if (n) out.push({ id: (r.name - 1) * 16 + i, lang: r.lang, text: new TextDecoder("utf-16le").decode(d.subarray(o, o + n * 2)) });
        o += n * 2;
      }
    }
    return out;
  }
  // ---- icons: rebuild .ico files from GROUP_ICON + ICON ----
  function icons(pe) {
    const out = [];
    for (const g of pe.resources.filter(x => x.type === 14)) {
      const d = resData(pe, g), dv = new DataView(d.buffer, d.byteOffset, d.byteLength), n = dv.getUint16(4, true), imgs = [];
      for (let i = 0; i < n; i++) {
        const e = 6 + i * 14, id = dv.getUint16(e + 12, true), ic = pe.resources.find(x => x.type === 3 && x.name === id);
        if (ic) imgs.push({ hdr: d.subarray(e, e + 12), data: resData(pe, ic) });
      }
      let size = 6 + 16 * imgs.length; const parts = [];
      const head = new Uint8Array(6 + 16 * imgs.length), hv = new DataView(head.buffer);
      hv.setUint16(2, 1, true); hv.setUint16(4, imgs.length, true);
      imgs.forEach((im, i) => { head.set(im.hdr, 6 + i * 16); hv.setUint32(6 + i * 16 + 8, im.data.length, true); hv.setUint32(6 + i * 16 + 12, size, true); size += im.data.length; parts.push(im.data); });
      out.push({ name: g.name, lang: g.lang, blob: new Blob([head, ...parts], { type: "image/x-icon" }), count: imgs.length });
    }
    return out;
  }
  // ---- DIB (RT_BITMAP) -> .bmp ----
  function dibToBmp(dib) {
    const dv = new DataView(dib.buffer, dib.byteOffset, dib.byteLength), hs = dv.getUint32(0, true);
    const bpp = hs === 12 ? dv.getUint16(10, true) : dv.getUint16(14, true), comp = hs >= 40 ? dv.getUint32(16, true) : 0;
    let colors = hs >= 40 ? dv.getUint32(32, true) : 0; if (!colors && bpp <= 8) colors = 1 << bpp;
    const pal = colors * (hs === 12 ? 3 : 4) + (hs === 40 && (comp === 3 || comp === 6) ? (comp === 3 ? 12 : 16) : 0);
    const h = new Uint8Array(14), hv = new DataView(h.buffer);
    h[0] = 0x42; h[1] = 0x4d; hv.setUint32(2, 14 + dib.length, true); hv.setUint32(10, 14 + hs + pal, true);
    return new Blob([h, dib], { type: "image/bmp" });
  }

  // ---- PE checksum ----
  function checksum(b, csOff) {
    let sum = 0; const n = b.length & ~1;
    for (let i = 0; i < n; i += 2) {
      if (i === csOff || i === csOff + 2) continue;
      sum += b[i] | (b[i + 1] << 8); sum = (sum & 0xffff) + (sum >>> 16);
    }
    if (b.length & 1) { sum += b[b.length - 1]; sum = (sum & 0xffff) + (sum >>> 16); }
    sum = (sum & 0xffff) + (sum >>> 16);
    return (sum + b.length) >>> 0;
  }
  const align = (v, a) => Math.ceil(v / a) * a;

  // replacements: Map(entryOff -> Uint8Array). Same-size-or-smaller goes in place; bigger goes to a new section.
  // Returns {bytes, notes[]}
  function rebuild(pe, replacements) {
    const notes = [];
    let big = [], out = new Uint8Array(pe.b);   // copy
    const dv = () => new DataView(out.buffer);
    for (const [entryOff, data] of replacements) {
      const r = pe.resources.find(x => x.entryOff === entryOff); if (!r) throw new Error("unknown resource");
      if (data.length <= r.size && r.fileOff >= 0) {
        out.fill(0, r.fileOff, r.fileOff + r.size); out.set(data, r.fileOff);
        dv().setUint32(entryOff + 4, data.length, true);
      } else big.push([r, data]);
    }
    let certDropped = false;
    if (big.length) {
      const firstRaw = Math.min(...pe.sections.filter(s => s.rawPtr).map(s => s.rawPtr));
      const newHdr = pe.secTable + pe.nsec * 40;
      if (newHdr + 40 > Math.min(firstRaw, pe.sizeOfHeaders)) throw new Error("No room in the PE header for a new section, so a resource can't grow. Try a smaller replacement.");
      let vEnd = 0; for (const s of pe.sections) vEnd = Math.max(vEnd, s.va + Math.max(s.vsize, s.rawSize));
      const va = align(vEnd, pe.secAlign);
      // drop an Authenticode signature (it can't survive edits) so our data can go at the end
      let fileEnd = pe.b.length;
      if (pe.cert && pe.cert.off + pe.cert.size >= pe.b.length - 8) { fileEnd = pe.cert.off; certDropped = true; }
      if (pe.overlay) notes.push("This file has data appended after its sections; growing a resource puts the new data after it.");
      const rawPtr = align(fileEnd, pe.fileAlign);
      let blob = []; let pos = 0; const places = [];
      for (const [r, data] of big) { const p = align(pos, 16); places.push([r, va + p, data.length]); blob.push([p, data]); pos = p + data.length; }
      const rawSize = align(pos, pe.fileAlign), vsize = pos;
      const nb = new Uint8Array(rawPtr + rawSize); nb.set(out.subarray(0, fileEnd));
      for (const [p, data] of blob) nb.set(data, rawPtr + p);
      out = nb; const d = dv();
      // section header ".scrlab"
      const name = new TextEncoder().encode(".scrlab");
      out.fill(0, newHdr, newHdr + 40); out.set(name, newHdr);
      d.setUint32(newHdr + 8, vsize, true); d.setUint32(newHdr + 12, va, true); d.setUint32(newHdr + 16, rawSize, true); d.setUint32(newHdr + 20, rawPtr, true);
      d.setUint32(newHdr + 36, 0x40000040, true);   // initialized data | read
      d.setUint16(pe.peOff + 6, pe.nsec + 1, true);
      d.setUint32(pe.peOff + 24 + 56, align(va + vsize, pe.secAlign), true);   // SizeOfImage
      d.setUint32(pe.peOff + 24 + 8, d.getUint32(pe.peOff + 24 + 8, true) + rawSize, true); // SizeOfInitializedData
      for (const [r, rva, len] of places) { d.setUint32(r.entryOff, rva, true); d.setUint32(r.entryOff + 4, len, true); }
      if (certDropped) { d.setUint32(pe.dirs[4].off, 0, true); d.setUint32(pe.dirs[4].off + 4, 0, true); }
      notes.push(`Added section .scrlab (${big.length} enlarged resource${big.length > 1 ? "s" : ""}).`);
    } else if (pe.cert) {
      notes.push("The digital signature no longer matches; Windows doesn't check it for screensavers.");
    }
    if (certDropped) notes.push("Removed the digital signature (edits always invalidate it).");
    new DataView(out.buffer).setUint32(pe.checksumOff, checksum(out, pe.checksumOff), true);
    return { bytes: out, notes };
  }
  return { parse, resData, versionInfo, stringTable, icons, dibToBmp, rebuild, checksum, RT };
})();
if (typeof module !== "undefined") module.exports = PE;

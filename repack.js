// ---- MinecraftPlus.scr repacker (JS port of scr_repack.py; byte-identical output) ----
const SCR = (() => {
  const ORIG_SHA256 = "a1cc9699cc8fd7c12786f13d7b1ebe080e6e3e3f6f2e13ed8d05be24669cdd5b";
  const IMAGE_BASE = 0x140000000;
  const ZIP_OFF = 804745, ZIP_LEN = 0x1000468;
  const PATCH_VA = 0x140031ba1, PATCH_END = 0x140031cb1, CAP = 13;
  const MODULES = [
    ["Load Cube", "one", 0x1400c3610], ["DVD Bounce (trails)", "rbx", 0x1400c01d8],
    ["DVD Bounce", "rsi", 0x1400c01d8], ["Item Pop", "one", 0x1400c0ff8],
    ["Water", "one", 0x1410c6da0], ["Lava", "one", 0x1410c6dc0],
    ["Panorama", "one", 0x1400c07b8], ["Footprints", "one", 0x1400bfbc0],
    ["Squids", "one", 0x1400c4418], ["Bouncing Items", "one", 0x1400c3a48],
    ["Grass", "one", 0x1410c6678], ["Block Tiles", "one", 0x1400bf5c0],
    ["Creeper Starfield", "rax", 0x1400c1650],
  ];
  const REG = { rax: 0, rcx: 1, rbx: 3, rsi: 6, r8: 8 };

  const u16 = (b, o) => b[o] | (b[o + 1] << 8);
  const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  const le = (v, n) => { const a = []; for (let i = 0; i < n; i++) { a.push(v & 0xff); v = Math.floor(v / 256); } return a; };
  const i32 = v => le(v < 0 ? v + 0x100000000 : v, 4);

  function va2off(b, va) {
    const rva = va - IMAGE_BASE, pe = u32(b, 0x3c), n = u16(b, pe + 6), opt = u16(b, pe + 20);
    for (let i = 0; i < n; i++) {
      const s = pe + 24 + opt + 40 * i, vsz = u32(b, s + 8), sva = u32(b, s + 12), rsz = u32(b, s + 16), rp = u32(b, s + 20);
      if (rva >= sva && rva < sva + Math.max(vsz, rsz)) return rva - sva + rp;
    }
    throw new Error("bad va");
  }
  function movMemRdi(disp, reg) {
    const r = REG[reg], rex = 0x48 | (r >= 8 ? 4 : 0);
    if (disp >= -128 && disp <= 127) return [rex, 0x89, 0x40 | ((r & 7) << 3) | 7, disp & 0xff];
    return [rex, 0x89, 0x80 | ((r & 7) << 3) | 7, ...i32(disp)];
  }
  function buildPatch(keep) {
    const c = [0x41, 0xB8, 1, 0, 0, 0];
    keep.forEach((idx, slot) => {
      const [, reg, vt] = MODULES[idx];
      const here = PATCH_VA + c.length;
      c.push(0x48, 0x8D, 0x0D, ...i32(vt - (here + 7)));
      c.push(...movMemRdi(16 * slot + 8, "rcx"));
      c.push(...movMemRdi(16 * slot, reg === "one" ? "r8" : reg));
    });
    c.push(0x49, 0x89, 0x3E, 0x49, 0xC7, 0x46, 0x08, ...le(CAP, 4), 0x49, 0xC7, 0x46, 0x10, ...le(keep.length, 4));
    const room = PATCH_END - PATCH_VA;
    if (c.length > room) throw new Error("patch too large");
    while (c.length < room) c.push(0x90);
    return c;
  }

  // ---- minimal zip reader / writer (raw-copies entries, never recompresses) ----
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(d) { let c = 0xFFFFFFFF; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function readZip(blob) {
    let e = blob.length - 22; while (u32(blob, e) !== 0x06054b50) e--;
    const n = u16(blob, e + 10), cdOff = u32(blob, e + 16); let p = cdOff; const ents = [];
    for (let i = 0; i < n; i++) {
      const nl = u16(blob, p + 28), xl = u16(blob, p + 30), cl = u16(blob, p + 32);
      ents.push({ name: new TextDecoder().decode(blob.subarray(p + 46, p + 46 + nl)), method: u16(blob, p + 10),
        crc: u32(blob, p + 16), csize: u32(blob, p + 20), usize: u32(blob, p + 24), off: u32(blob, p + 42) });
      p += 46 + nl + xl + cl;
    }
    return { ents, cdOff };
  }
  async function readText(blob, ent) {      // text entries may be deflated
    const l = ent.off, nl = u16(blob, l + 26), xl = u16(blob, l + 28);
    const data = blob.subarray(l + 30 + nl + xl, l + 30 + nl + xl + ent.csize);
    if (ent.method === 0) return new TextDecoder().decode(data);
    const ds = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return await new Response(ds).text();
  }
  async function deflateRaw(u8) {
    const cs = new Blob([u8]).stream().pipeThrough(new CompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(cs).arrayBuffer());
  }
  // replace: {name: Uint8Array raw text}; compressed in advance -> {name:{raw, comp}}
  function rebuildZip(blob, replace, drop) {
    const { ents, cdOff } = readZip(blob);
    ents.sort((a, b) => a.off - b.off);
    const parts = [], central = []; let size = 0;
    const enc = s => new TextEncoder().encode(s);
    const local = (name, crc, cs, us = cs, method = 0) => [...le(0x04034B50, 4), 20, 0, 0, 0, ...le(method, 2), 0, 0, 0x21, 0, ...le(crc, 4), ...le(cs, 4), ...le(us, 4), ...le(name.length, 2), 0, 0, ...name];
    const addCentral = (name, method, crc, cs, us, off) => central.push(...le(0x02014B50, 4), 20, 0, 20, 0, 0, 0, ...le(method, 2),
      0, 0, 0x21, 0, ...le(crc, 4), ...le(cs, 4), ...le(us, 4), ...le(name.length, 2), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...le(off, 4), ...name);
    let kept = 0;
    ents.forEach((e, i) => {
      if (drop.has(e.name)) return;
      kept++;
      const off = size, name = enc(e.name);
      if (e.name in replace) {
        const { raw, comp } = replace[e.name], c = crc32(raw);
        const h = new Uint8Array(local(name, c, comp.length, raw.length, 8));
        parts.push(h, comp); size += h.length + comp.length;
        addCentral(name, 8, c, comp.length, raw.length, off);
      } else {
        const end = i + 1 < ents.length ? ents[i + 1].off : cdOff;
        parts.push(blob.subarray(e.off, end)); size += end - e.off;
        addCentral(name, e.method, e.crc, e.csize, e.usize, off);
      }
    });
    const pname = enc("zz_padding.bin");
    const pad = ZIP_LEN - (size + central.length + (30 + pname.length) + (46 + pname.length) + 22);
    if (pad < 0) throw new Error("Asset zip too big by " + -pad + " bytes - remove a few more items.");
    const pdata = new Uint8Array(pad), pc = crc32(pdata), poff = size;
    parts.push(new Uint8Array(local(pname, pc, pad)), pdata); size += 30 + pname.length + pad;
    addCentral(pname, 0, pc, pad, pad, poff);
    const nent = kept + 1;
    const eocd = [...le(0x06054B50, 4), 0, 0, 0, 0, ...le(nent, 2), ...le(nent, 2), ...le(central.length, 4), ...le(size, 4), 0, 0];
    parts.push(new Uint8Array(central), new Uint8Array(eocd));
    const out = new Uint8Array(ZIP_LEN); let p = 0;
    for (const x of parts) { out.set(x, p); p += x.length; }
    if (p !== ZIP_LEN) throw new Error("size mismatch");
    return out;
  }
  async function sha256hex(buf) {
    const h = await crypto.subtle.digest("SHA-256", buf);
    return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, "0")).join("");
  }
  // keep: sorted module indices; panoramas/items: arrays or null (= unchanged)
  async function repack(src, keep, panoramas = null, items = null) {
    if (await sha256hex(src) !== ORIG_SHA256) throw new Error("This isn't the original MinecraftPlus.scr (SHA-256 mismatch).");
    if (!keep.length) throw new Error("Keep at least one screensaver.");
    const b = new Uint8Array(src.slice(0));
    b.set(buildPatch(keep), va2off(b, PATCH_VA));
    const replace = {}, drop = new Set();
    const zipBlob = b.subarray(ZIP_OFF, ZIP_OFF + ZIP_LEN), names = readZip(zipBlob).ents.map(e => e.name);
    if (panoramas) {
      const avail = await listFile(src, "panoramas.txt"), want = new Set(panoramas);
      if (!panoramas.length || panoramas.some(p => !avail.includes(p))) throw new Error("Keep at least one valid panorama.");
      const keepP = avail.filter(p => want.has(p));
      if (keepP.length !== avail.length) {
        replace["panoramas.txt"] = keepP.join("\n") + "\n";
        for (const p of avail) if (!want.has(p)) names.filter(n => n.startsWith("panoramas/" + p + "/")).forEach(n => drop.add(n));
      }
    }
    if (items) {
      const avail = await listFile(src, "pop_items.txt"), want = new Set(items);
      if (!items.length || items.some(i => !avail.includes(i))) throw new Error("Keep at least one valid item.");
      const keepI = avail.filter(i => want.has(i));
      if (keepI.length !== avail.length) {
        replace["pop_items.txt"] = keepI.join("\n") + "\n";
        for (const i of avail) if (!want.has(i)) drop.add(i);
      }
    }
    for (const k in replace) { const raw = new TextEncoder().encode(replace[k]); replace[k] = { raw, comp: await deflateRaw(raw) }; }
    if (Object.keys(replace).length) b.set(rebuildZip(zipBlob, replace, drop), ZIP_OFF);
    return b;
  }
  // read any asset out of the embedded zip (inflating if needed)
  function zipView(src) { return new Uint8Array(src).subarray(ZIP_OFF, ZIP_OFF + ZIP_LEN); }
  async function readEntry(src, name, zv = zipView(src), ents = null) {
    const e = (ents || readZip(zv).ents).find(x => x.name === name);
    if (!e) throw new Error("missing " + name);
    const l = e.off, nl = u16(zv, l + 26), xl = u16(zv, l + 28);
    const data = zv.subarray(l + 30 + nl + xl, l + 30 + nl + xl + e.csize);
    if (e.method === 0) return data.slice();
    const ds = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(ds).arrayBuffer());
  }
  function entryNames(src) { return readZip(zipView(src)).ents.map(e => e.name); }
  async function listFile(src, name) {
    const blob = new Uint8Array(src).subarray(ZIP_OFF, ZIP_OFF + ZIP_LEN);
    const e = readZip(blob).ents.find(x => x.name === name);
    return (await readText(blob, e)).split(/\s+/).filter(Boolean);
  }
  // single-file stored zip (artifact downloads accept .zip, not .scr)
  function zipOne(name, data) {
    const n = new TextEncoder().encode(name), c = crc32(data), L = data.length;
    const loc = [...le(0x04034B50, 4), 20, 0, 0, 0, 0, 0, 0, 0, 0x21, 0, ...le(c, 4), ...le(L, 4), ...le(L, 4), ...le(n.length, 2), 0, 0, ...n];
    const cen = [...le(0x02014B50, 4), 20, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0x21, 0, ...le(c, 4), ...le(L, 4), ...le(L, 4), ...le(n.length, 2), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...n];
    const end = [...le(0x06054B50, 4), 0, 0, 0, 0, 1, 0, 1, 0, ...le(cen.length, 4), ...le(loc.length + L, 4), 0, 0];
    return new Blob([new Uint8Array(loc), data, new Uint8Array(cen), new Uint8Array(end)]);
  }
  return { MODULES, repack, zipOne, readEntry, entryNames, zipView, readZip, listFile, buildPatch, sha256hex, ORIG_SHA256 };
})();
if (typeof module !== "undefined") module.exports = SCR;

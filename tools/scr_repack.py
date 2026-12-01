#!/usr/bin/env python3
"""
scr_repack.py - pick which Minecraft Plus! screensavers stay in the randomizer.

Reverse-engineered from MinecraftPlus.scr
(sha256 a1cc9699cc8fd7c12786f13d7b1ebe080e6e3e3f6f2e13ed8d05be24669cdd5b).

How it works
------------
* The game builds Vec<Box<dyn ModuleFactory>> with 13 entries in fn 0x140031b20.
  Screensaver mode picks thread_rng().gen_range(0, vec.len()), so trimming the Vec
  (and writing the matching len) keeps the randomizer uniform over what you keep.
* We rewrite the 272-byte store block (VA 0x140031ba1..0x140031cb1) with new
  instructions that write only the chosen (data, vtable) pairs and set len = K.
  cap stays 13 so the heap allocation (0xd0 bytes) still matches.
* Optional: edit panoramas.txt / pop_items.txt inside the embedded asset zip.
  The zip size 0x1000468 is hard-coded ~150 times, so the rebuilt zip is padded
  to that exact size with a stored filler entry (zip stays fully standard).

Usage
-----
  python3 scr_repack.py MinecraftPlus.scr out.scr --keep 6,8,12
  python3 scr_repack.py MinecraftPlus.scr out.scr --keep all --panoramas bee,nether
  python3 scr_repack.py MinecraftPlus.scr --list
"""
import argparse, hashlib, io, struct, sys, zipfile, zlib

ORIG_SHA256 = "a1cc9699cc8fd7c12786f13d7b1ebe080e6e3e3f6f2e13ed8d05be24669cdd5b"
IMAGE_BASE = 0x140000000
ZIP_OFF, ZIP_LEN = 804745, 0x1000468          # file offset + exact length of asset zip
PATCH_VA, PATCH_END = 0x140031ba1, 0x140031cb1   # store block inside the Vec builder

# (name, data register, factory vtable VA)
# data 'one' = zero-sized factory (dangling ptr 1); rbx/rsi/rax = boxed args.
MODULES = [
    ("Load Cube",          "one", 0x1400c3610),
    ("DVD Bounce (trails)","rbx", 0x1400c01d8),   # Box<bool>=true  -> no clear, trails
    ("DVD Bounce",         "rsi", 0x1400c01d8),   # Box<bool>=false
    ("Item Pop",           "one", 0x1400c0ff8),
    ("Water",              "one", 0x1410c6da0),
    ("Lava",               "one", 0x1410c6dc0),
    ("Panorama",           "one", 0x1400c07b8),
    ("Footprints",         "one", 0x1400bfbc0),
    ("Squids",             "one", 0x1400c4418),
    ("Bouncing Items",     "one", 0x1400c3a48),
    ("Grass",              "one", 0x1410c6678),
    ("Block Tiles",        "one", 0x1400bf5c0),
    ("Creeper Starfield",  "rax", 0x1400c1650),   # Box<f32>=20.0 speed
]
CAP = 13

# ---------------------------------------------------------------- PE helpers
def sections(data):
    pe_off = struct.unpack_from("<I", data, 0x3C)[0]
    nsec = struct.unpack_from("<H", data, pe_off + 6)[0]
    opt = struct.unpack_from("<H", data, pe_off + 20)[0]
    s0 = pe_off + 24 + opt
    out = []
    for i in range(nsec):
        name, vsz, va, rsz, rptr = struct.unpack_from("<8sIIII", data, s0 + 40 * i)
        out.append((name.rstrip(b"\0"), va, vsz, rptr, rsz))
    return out

def va2off(data, va):
    rva = va - IMAGE_BASE
    for _, sva, vsz, rptr, rsz in sections(data):
        if sva <= rva < sva + max(vsz, rsz):
            return rva - sva + rptr
    raise ValueError(hex(va))

# ---------------------------------------------------------------- assembler
REG = {"rax": 0, "rcx": 1, "rbx": 3, "rsi": 6, "r8": 8}

def mov_mem_rdi(disp, reg):
    """mov qword ptr [rdi+disp], reg"""
    r = REG[reg]
    rex = 0x48 | (0x04 if r >= 8 else 0)
    if -128 <= disp <= 127:
        return bytes([rex, 0x89, 0x40 | ((r & 7) << 3) | 7, disp & 0xFF])
    return bytes([rex, 0x89, 0x80 | ((r & 7) << 3) | 7]) + struct.pack("<i", disp)

def build_patch(keep):
    """Return machine code for the store block, given module indices to keep."""
    code = bytearray(b"\x41\xB8\x01\x00\x00\x00")          # mov r8d, 1
    for slot, idx in enumerate(keep):
        _, reg, vt = MODULES[idx]
        here = PATCH_VA + len(code)
        code += b"\x48\x8D\x0D" + struct.pack("<i", vt - (here + 7))   # lea rcx,[rip+vt]
        code += mov_mem_rdi(16 * slot + 8, "rcx")                      # entry.vtable
        code += mov_mem_rdi(16 * slot, "r8" if reg == "one" else reg)  # entry.data
    code += b"\x49\x89\x3E"                                    # mov [r14], rdi   (ptr)
    code += b"\x49\xC7\x46\x08" + struct.pack("<I", CAP)       # mov qword [r14+8], 13  (cap)
    code += b"\x49\xC7\x46\x10" + struct.pack("<I", len(keep)) # mov qword [r14+16], K  (len)
    room = PATCH_END - PATCH_VA
    if len(code) > room:
        raise RuntimeError("patch too large")
    return bytes(code) + b"\x90" * (room - len(code))

# ---------------------------------------------------------------- zip rebuild
def deflate(data):
    c = zlib.compressobj(6, zlib.DEFLATED, -15)
    return c.compress(data) + c.flush()

def rebuild_zip(blob, replace, drop=()):
    """Copy raw entries, swap text files in `replace` (deflated), skip `drop`,
    pad to exactly ZIP_LEN with a stored filler entry."""
    z = zipfile.ZipFile(io.BytesIO(blob))
    allinfos = sorted(z.infolist(), key=lambda i: i.header_offset)
    cd_start = struct.unpack_from("<I", blob, blob.rfind(b"PK\x05\x06") + 16)[0]
    out, central = bytearray(), bytearray()

    def add_raw(info, raw_local, crc, csize, usize, method):
        off = len(out)
        out.extend(raw_local)
        name = info.filename.encode()
        central.extend(struct.pack("<IHHHHHHIIIHHHHHII", 0x02014B50, 20, 20, 0, method,
                                   0, 0x21, crc, csize, usize, len(name), 0, 0, 0, 0, 0, off) + name)

    def local(name, method, crc, csize, usize):
        return struct.pack("<IHHHHHIIIHH", 0x04034B50, 20, 0, method, 0, 0x21,
                           crc, csize, usize, len(name), 0) + name

    kept = 0
    for n, info in enumerate(allinfos):
        if info.filename in drop:
            continue
        kept += 1
        if info.filename in replace:
            data = replace[info.filename]
            crc, comp = zlib.crc32(data), deflate(data)
            add_raw(info, local(info.filename.encode(), 8, crc, len(comp), len(data)) + comp,
                    crc, len(comp), len(data), 8)
        else:
            end = allinfos[n + 1].header_offset if n + 1 < len(allinfos) else cd_start
            add_raw(info, blob[info.header_offset:end], info.CRC, info.compress_size,
                    info.file_size, info.compress_type)

    # filler entry so the archive is exactly ZIP_LEN bytes
    pname = b"zz_padding.bin"
    fixed = len(out) + len(central) + (30 + len(pname)) + (46 + len(pname)) + 22
    pad = ZIP_LEN - fixed
    if pad < 0:
        raise RuntimeError("new asset zip is %d bytes too big - remove more items" % -pad)
    pdata = b"\0" * pad
    class P: filename = pname.decode()
    add_raw(P, local(pname, 0, zlib.crc32(pdata), pad, pad) + pdata, zlib.crc32(pdata), pad, pad, 0)
    nent = kept + 1
    eocd = struct.pack("<IHHHHIIH", 0x06054B50, 0, 0, nent, nent, len(central), len(out), 0)
    res = bytes(out + central + eocd)
    assert len(res) == ZIP_LEN
    return res

# ---------------------------------------------------------------- main
def repack(src, keep, panoramas=None, items=None):
    data = bytearray(src)
    if hashlib.sha256(src).hexdigest() != ORIG_SHA256:
        raise RuntimeError("not the original MinecraftPlus.scr (sha256 mismatch)")
    if not keep:
        raise RuntimeError("keep at least one module (gen_range(0,0) panics)")
    off = va2off(data, PATCH_VA)
    data[off:off + (PATCH_END - PATCH_VA)] = build_patch(keep)

    blob = bytes(data[ZIP_OFF:ZIP_OFF + ZIP_LEN])
    z = zipfile.ZipFile(io.BytesIO(blob))
    replace, drop = {}, set()
    if panoramas is not None:
        avail = z.read("panoramas.txt").decode().split()
        bad = [p for p in panoramas if p not in avail]
        if bad or not panoramas:
            raise RuntimeError("panoramas must be a non-empty subset of %s" % avail)
        panoramas = [p for p in avail if p in panoramas]          # keep original order
        if panoramas != avail:
            replace["panoramas.txt"] = ("\n".join(panoramas) + "\n").encode()
            drop |= {n for n in z.namelist() for p in set(avail) - set(panoramas)
                     if n.startswith("panoramas/%s/" % p)}         # 'fallback' always kept
    if items is not None:
        avail = z.read("pop_items.txt").decode().split()
        bad = [i for i in items if i not in avail]
        if bad or not items:
            raise RuntimeError("unknown/empty items: %s" % bad[:5])
        items = [i for i in avail if i in set(items)]
        if items != avail:
            replace["pop_items.txt"] = ("\n".join(items) + "\n").encode()
            drop |= set(avail) - set(items)                         # unlisted .obj files
    if replace:
        data[ZIP_OFF:ZIP_OFF + ZIP_LEN] = rebuild_zip(blob, replace, drop)
    return bytes(data)

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("src"); ap.add_argument("dst", nargs="?")
    ap.add_argument("--keep", default="all", help="comma list of module numbers, or 'all'")
    ap.add_argument("--panoramas", help="comma list from panoramas.txt (bee,nether,underwater,village)")
    ap.add_argument("--items-file", help="text file: one item_models/*.obj path per line")
    ap.add_argument("--list", action="store_true")
    a = ap.parse_args()
    if a.list:
        for i, (n, _, _) in enumerate(MODULES): print(f"{i:2}  {n}")
        return
    keep = list(range(len(MODULES))) if a.keep == "all" else sorted({int(x) for x in a.keep.split(",")})
    if any(not 0 <= k < len(MODULES) for k in keep): sys.exit("module index out of range")
    pans = a.panoramas.split(",") if a.panoramas else None
    items = open(a.items_file).read().split() if a.items_file else None
    out = repack(open(a.src, "rb").read(), keep, pans, items)
    open(a.dst, "wb").write(out)
    print("kept:", ", ".join(MODULES[k][0] for k in keep), f"-> {a.dst}")

if __name__ == "__main__":
    main()

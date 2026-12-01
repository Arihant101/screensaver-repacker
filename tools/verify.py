"""Usage: python3 verify.py MinecraftPlus.scr   (pip install unicorn capstone)
Emulate the patched binary's own code with Unicorn to prove the patch works.
1) run Vec builder fn 0x140031b20 -> check entries/len/cap
2) run gen_range fn 0x1400117c0 (rand 0.6 sample_single) with len K -> check uniform
"""
import sys, struct, random, collections, capstone
import os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from unicorn import Uc, UC_ARCH_X86, UC_MODE_64, UC_HOOK_CODE
from unicorn.x86_const import *
import scr_repack as R

ALLOC = 0x14003be50          # __rust_alloc(size, align)
BUILDER, GENRANGE = 0x140031b20, 0x1400117c0
STACK, HEAP, RET = 0x7000000, 0x9000000, 0xDEAD000

def load(mu, data):
    mu.mem_map(R.IMAGE_BASE, 0x1200000 + 0x10000)
    hdr = data[:0x1000]; mu.mem_write(R.IMAGE_BASE, hdr)
    for name, va, vsz, rptr, rsz in R.sections(data):
        mu.mem_write(R.IMAGE_BASE + va, data[rptr:rptr + rsz])
    mu.mem_map(STACK - 0x100000, 0x200000); mu.mem_map(HEAP, 0x100000); mu.mem_map(RET, 0x1000)

def call(mu, fn, args, hooks=None):
    rsp = STACK - 0x1000
    mu.mem_write(rsp, struct.pack("<Q", RET))
    mu.reg_write(UC_X86_REG_RSP, rsp)
    for r, v in zip((UC_X86_REG_RCX, UC_X86_REG_RDX, UC_X86_REG_R8, UC_X86_REG_R9), args):
        mu.reg_write(r, v)
    mu.emu_start(fn, RET, count=200000)
    return mu.reg_read(UC_X86_REG_RAX)

def run_builder(data):
    mu = Uc(UC_ARCH_X86, UC_MODE_64); load(mu, data)
    heap = [HEAP]
    def hook(mu, addr, size, _):
        if addr == ALLOC:                      # fake allocator: bump pointer, then 'ret'
            sz = mu.reg_read(UC_X86_REG_RCX)
            p = heap[0]; heap[0] += (sz + 15) & ~15
            mu.reg_write(UC_X86_REG_RAX, p)
            rsp = mu.reg_read(UC_X86_REG_RSP)
            ret = struct.unpack("<Q", mu.mem_read(rsp, 8))[0]
            mu.reg_write(UC_X86_REG_RSP, rsp + 8); mu.reg_write(UC_X86_REG_RIP, ret)
    mu.hook_add(UC_HOOK_CODE, hook, begin=ALLOC, end=ALLOC)
    out = STACK - 0x8000
    call(mu, BUILDER, [out])
    ptr, cap, ln = struct.unpack("<QQQ", mu.mem_read(out, 24))
    ents = [struct.unpack("<QQ", mu.mem_read(ptr + 16 * i, 16)) for i in range(ln)]
    res = []
    for dp, vt in ents:
        if dp == 1: arg = None
        else:
            raw = bytes(mu.mem_read(dp, 4))
            arg = struct.unpack("<f", raw)[0] if vt == 0x1400c1650 else raw[0]
        res.append((vt, arg))
    return cap, ln, res

def expected(keep):
    exp = []
    for k in keep:
        _, reg, vt = R.MODULES[k]
        exp.append((vt, {"one": None, "rbx": 1, "rsi": 0, "rax": 20.0}[reg]))
    return exp

def gen_range_dist(data, high, n=6000):
    """Call real sample_single(0, high, rng) with a fake BlockRng full of random u32s."""
    mu = Uc(UC_ARCH_X86, UC_MODE_64); load(mu, data)
    rng_box, core = HEAP + 0x1000, HEAP + 0x2000
    mu.mem_write(rng_box, struct.pack("<Q", core))
    cnt = collections.Counter()
    def refill(mu, addr, size, _):           # before 'mov rax,[rbx]': keep block fresh
        idx = struct.unpack("<Q", mu.mem_read(core, 8))[0]
        if idx >= 0xE:
            words = [random.getrandbits(32) for _ in range(16)]
            mu.mem_write(core, struct.pack("<Q", 0) + struct.pack("<16I", *words))
    mu.hook_add(UC_HOOK_CODE, refill, begin=0x14001181f, end=0x14001181f)
    for _ in range(n):
        # BlockRng: [index u64][results 16 x u32 ...]; index<0xf -> read u64 at results[index]
        words = [random.getrandbits(32) for _ in range(16)]
        mu.mem_write(core, struct.pack("<Q", 0) + struct.pack("<16I", *words))
        cnt[call(mu, GENRANGE, [0, high, rng_box])] += 1
    return cnt

def main():
    src = open(sys.argv[1] if len(sys.argv) > 1 else "MinecraftPlus.scr", "rb").read()
    md = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_64)

    # baseline: original builder
    cap, ln, ents = run_builder(src)
    assert (cap, ln) == (13, 13) and ents == expected(range(13)), "baseline mismatch"
    print("original : len=13 entries match reverse-engineered table  OK")

    tests = [list(range(13)), [6], [0, 12], [1, 2, 12], [4, 5, 6, 8, 10],
             [7, 8, 9, 10, 11, 12], list(range(0, 13, 2))]
    tests += [sorted(random.sample(range(13), random.randint(1, 13))) for _ in range(25)]
    for keep in tests:
        p = R.repack(src, keep)
        cap, ln, ents = run_builder(p)
        assert cap == 13 and ln == len(keep) and ents == expected(keep), (keep, ln, ents)
    print(f"builder  : {len(tests)} keep-sets emulated, Vec contents/len exact  OK")

    # show one patched block
    p = R.repack(src, [1, 6, 12])
    off = R.va2off(bytearray(p), R.PATCH_VA)
    print("\npatched block for keep=[1,6,12]:")
    for i in md.disasm(p[off:off + 0x110], R.PATCH_VA):
        if i.mnemonic == "nop": break
        print(f"  {i.address:#x}  {i.mnemonic} {i.op_str}")

    # randomizer
    print()
    for keep in ([6], [0, 12], [1, 6, 12], [4, 5, 6, 8, 10], list(range(13))):
        p = R.repack(src, keep)
        _, ln, _ = run_builder(p)
        c = gen_range_dist(p, ln)
        assert set(c) == set(range(ln)), c
        lo, hi = min(c.values()), max(c.values())
        exp = 6000 / ln
        assert all(abs(v - exp) < 5 * (exp ** 0.5) + 1 for v in c.values()), c
        print(f"gen_range: K={ln:2}  picks {sorted(c)}  min/max count {lo}/{hi} (expect ~{exp:.0f})  OK")

if __name__ == "__main__":
    main()

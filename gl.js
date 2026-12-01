// ---- WebGL2 reconstructions of the 13 modules, driven by the shaders extracted from the .scr ----
// SHADERS (original GLSL 1.50 text) is injected by build.py.  toES() ports it to GLSL ES 3.00.
const GL = (() => {
  let gl, canvas, A = {};               // A = assets read out of the user's .scr
  const SHADERS = {};                   // GLSL text read from the .scr at these [offset, length]
  const SHADER_LOC = {"bounce.fs":[796892,199],"bounce.vs":[796209,682],"creeper.fs":[787661,161],"creeper.vs":[786457,1203],"cube.fs":[782313,129],"cube.vs":[794649,398],"dvd.fs":[782313,129],"dvd.vs":[781977,335],"fluid.fs":[17586402,297],"fluid.vs":[17585965,436],"footprint.fs":[780780,283],"footprint.vs":[780185,594],"grass.fs":[17585004,359],"grass.vs":[17583977,1026],"item.fs":[786032,242],"item.vs":[785681,350],"panorama.fs":[783910,137],"panorama.vs":[783729,180],"squid.fs":[799381,192],"squid.vs":[797816,1564],"tiles.fs":[778434,973],"tiles.vs":[777553,880]};
  const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);
  const pick = arr => arr[Math.floor(Math.random() * arr.length)];

  // GLSL 1.50 allows int->float promotion, ES 3.00 doesn't: make literals/uniforms float.
  const floatify = s => s.replace(/(?<![\w.])(\d+)(?![\w.])/g, "$1.0");
  const PORT = {
    "tiles.vs": s => floatify(s).replace("uniform ivec2 slots_per_screen", "uniform vec2 slots_per_screen"),
    "tiles.fs": s => floatify(s).replace("uniform int slot_count", "uniform float slot_count").replace("uniform int line_width", "uniform float line_width"),
    "footprint.vs": floatify, "dvd.vs": s => s.replace("uniform ivec2 slot_offset", "uniform vec2 slot_offset").replace("uniform ivec2 slot_count", "uniform vec2 slot_count"),
    "creeper.vs": s => floatify(s.replace(/gl_InstanceID/g, "IID")).replace("uniform int max_distance", "uniform float max_distance")
      .replace("(max_distance / 2.0)", "floor(max_distance / 2.0)").replace("void main() {", "void main() {\n    float IID = float(gl_InstanceID);"),
    "cube.vs": s => s.replace("uniform ivec2 slot_count", "uniform vec2 slot_count").replace("uniform ivec2[5] slot_offsets", "uniform vec2 slot_offsets[5]")
      .replace("ivec2 slot_offset = ", "vec2 slot_offset = ").replace("vec2(1 - vTex.x, 1 - vTex.y)", "vec2(1.0 - vTex.x, 1.0 - vTex.y)"),
    "bounce.vs": floatify,
    "squid.vs": s => floatify(s.replace(/gl_InstanceID/g, "IID")).replace("void main() {", "void main() {\n    float IID = float(gl_InstanceID);"),
    "squid.fs": floatify, "fluid.fs": floatify,
    "grass.vs": s => s.replace("floor(4 * rand(11 * (column + offset) + 13 * row + 3))", "floor(4.0 * rand(float(11 * (column + offset) + 13 * row + 3)))")
      .replace("rotated_pos.x + column - shift", "rotated_pos.x + float(column) - shift").replace("rotated_pos.y + row, 1.0", "rotated_pos.y + float(row), 1.0"),
  };
  function toES(name) {
    let s = SHADERS[name].replace("#version 150", "");
    if (PORT[name]) s = PORT[name](s);
    return "#version 300 es\nprecision highp float;\nprecision highp int;\n" + s;
  }
  function program(vs, fs) {
    const p = gl.createProgram();
    for (const [type, name] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const sh = gl.createShader(type); gl.shaderSource(sh, toES(name)); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(name + ": " + gl.getShaderInfoLog(sh));
      gl.attachShader(p, sh);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = new Proxy({}, { get: (c, k) => (k in c ? c[k] : (c[k] = gl.getUniformLocation(p, k))) });
    return { p, u, a: k => gl.getAttribLocation(p, k) };
  }
  // attribute helper: layout = [[name, size, divisor]] over interleaved float32 data
  function vao(prog, data, layout, usage = gl.STATIC_DRAW) {
    const v = gl.createVertexArray(); gl.bindVertexArray(v);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    const stride = layout.reduce((s, l) => s + l[1], 0) * 4; let off = 0;
    for (const [n, size, div] of layout) {
      const loc = prog.a(n);
      if (loc >= 0) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, off); gl.vertexAttribDivisor(loc, div || 0); }
      off += size * 4;
    }
    return { v, b };
  }
  function addInstanced(prog, vaoObj, layout) {     // second buffer with per-instance attributes
    gl.bindVertexArray(vaoObj.v);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
    const stride = layout.reduce((s, l) => s + l[1], 0) * 4; let off = 0;
    for (const [n, size] of layout) {
      const loc = prog.a(n);
      if (loc >= 0) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, off); gl.vertexAttribDivisor(loc, 1); }
      off += size * 4;
    }
    return b;
  }
  function tex(img, { repeat = false, mip = false } = {}) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    if (img.data) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, img.w, img.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, img.data);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const w = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, w); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, w);
    return t;
  }
  function bindTex(prog, name, t, unit) {
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(prog.u[name], unit);
  }
  // ---- tiny matrix helpers (column-major) ----
  const M = {
    pix3: (w, h) => new Float32Array([2 / w, 0, 0, 0, 2 / h, 0, -1, -1, 1]),
    mul: (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; },
    persp: (fov, asp, n, f) => { const t = 1 / Math.tan(fov / 2); return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]); },
    ortho: (l, r, b, t, n, f) => new Float32Array([2 / (r - l), 0, 0, 0, 0, 2 / (t - b), 0, 0, 0, 0, -2 / (f - n), 0, -(r + l) / (r - l), -(t + b) / (t - b), -(f + n) / (f - n), 1]),
    tr: (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]),
    sc: (x, y, z) => new Float32Array([x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1]),
    rx: a => { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]); },
    ry: a => { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]); },
    rz: a => { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); },
  };
  const chain = (...m) => m.reduce((a, b) => M.mul(a, b));
  const QUAD = new Float32Array([-1, -1, 0, 1, 1, -1, 1, 1, -1, 1, 0, 0, 1, 1, 1, 0]); // pos.xy, uv (v down)

  // ---- block atlas helpers ----
  const slotOf = name => { const i = A.blocks.names.indexOf(name); return i < 0 ? null : A.blocks.pos[i]; }; // [row, col]
  const randomSlot = () => pick(A.blocks.pos);

  // ---- item models (from items.bin) ----
  let itemVAOCache = {};
  function parseObj(txt) {        // -> interleaved pos(3, centred) uv(2, v flipped for top-down atlas) normal(3)
    const v = [], vt = [], vn = [], out = [];
    for (const line of txt.split("\n")) {
      const p = line.trim().split(/\s+/);
      if (p[0] === "v") v.push(p.slice(1, 4).map(Number));
      else if (p[0] === "vt") vt.push(p.slice(1, 3).map(Number));
      else if (p[0] === "vn") vn.push(p.slice(1, 4).map(Number));
      else if (p[0] === "f") {
        const idx = p.slice(1).map(q => q.split("/").map(x => +x || 0));
        for (let k = 1; k < idx.length - 1; k++) for (const [a, b, c] of [idx[0], idx[k], idx[k + 1]]) {
          const [x, y, z] = v[a - 1], [u, w] = vt[b - 1] || [0, 0], n = vn[c - 1] || [0, 1, 0];
          out.push(x - 0.5, y - 0.5, z - 0.5, u, 1 - w, n[0], n[1], n[2]);
        }
      }
    }
    return new Float32Array(out);
  }
  function itemVAO(prog, name) {
    const key = prog.p.__id + name; if (itemVAOCache[key]) return itemVAOCache[key];
    const f = parseObj(A.objText[name]);
    const v = vao(prog, f, [["vPosition", 3], ["vTex", 2], ["vNormal", 3]]);
    return (itemVAOCache[key] = { ...v, count: f.length / 8 });
  }
  let progId = 0; const progCache = {};
  const P = (vs, fs) => progCache[vs + fs] || (progCache[vs + fs] = Object.assign(program(vs, fs), {}), progCache[vs + fs].p.__id = progId++ + ":", progCache[vs + fs]);

  // ======================================================================= modules
  const modules = [];
  const def = (m) => modules.push(m);

  // 0 Load Cube -------------------------------------------------------------
  def({
    name: "Load Cube", shaders: ["cube.vs", "cube.fs"],
    init() {
      this.pr = P("cube.vs", "cube.fs");
      // unit cube; vSlot: 0 top, 1 bottom, 2 +-X, 3 +Z, 4 -Z
      const F = [[[0, 1, 0], 0], [[0, -1, 0], 1], [[1, 0, 0], 2], [[-1, 0, 0], 2], [[0, 0, 1], 3], [[0, 0, -1], 4]], d = [];
      for (const [n, slot] of F) {
        const a = n.findIndex(x => x), s = n[a];
        const u = [0, 1, 2].filter(i => i !== a)[0], v = [0, 1, 2].filter(i => i !== a)[1];
        const corners = [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]];
        for (const [cu, cv] of corners) {
          const p = [0, 0, 0]; p[a] = s * 0.5; p[u] = cu - 0.5; p[v] = cv - 0.5;
          const uv = a === 0 ? [cv, cu] : [cu, cv];          // sides: v runs along +y
          d.push(...p, uv[0], uv[1], slot);
        }
      }
      this.n = d.length / 6; this.vao = vao(this.pr, new Float32Array(d), [["vPosition", 3], ["vTex", 2], ["vSlot", 1]]);
      this.next = 0; this.spin = 0;
    },
    newBlock() {
      const fams = A.blocks.names.filter(n => n.endsWith("_side.png")).map(n => n.slice(0, -9));
      if (Math.random() < 0.6 && fams.length) {
        const f = pick(fams), side = slotOf(f + "_side.png"), top = slotOf(f + "_top.png") || side;
        this.slots = [top, slotOf(f + "_bottom.png") || top, side, slotOf(f + "_front.png") || side, side];
      } else { const s = randomSlot(); this.slots = [s, s, s, s, s]; }
    },
    frame(t, W, H) {
      if (t >= this.next) { this.newBlock(); this.next = t + 3; }
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST);
      const pr = this.pr; gl.useProgram(pr.p);
      const k = (t % 3) / 3, pop = k < 0.15 ? Math.sin(k / 0.15 * Math.PI / 2) : 1;
      const mvp = chain(M.persp(0.8, W / H, 0.1, 50), M.tr(0, 0, -4), M.rx(0.45 + 0.1 * Math.sin(t * 0.7)), M.ry(t * 1.2), M.sc(pop, pop, pop));
      gl.uniformMatrix4fv(pr.u.MVP, false, mvp); gl.uniform2f(pr.u.slot_count, 32, 32);
      gl.uniform2fv(pr.u["slot_offsets[0]"], new Float32Array(this.slots.flatMap(([r, c]) => [c, r])));
      bindTex(pr, "blocks", A.tex.blocks, 0);
      gl.bindVertexArray(this.vao.v); gl.drawArrays(gl.TRIANGLES, 0, this.n);
    },
  });

  // 1,2 DVD Bounce ------------------------------------------------------------
  const dvd = trails => ({
    name: trails ? "DVD Bounce (trails)" : "DVD Bounce", shaders: ["dvd.vs", "dvd.fs"], trails,
    init() {
      this.pr = P("dvd.vs", "dvd.fs");
      this.vao = vao(this.pr, new Float32Array([-1, -1, 0, 1, 1, -1, 1, 1, -1, 1, 0, 0, 1, 1, 1, 0]), [["vPosition", 2], ["vTex", 2]]);
      this.pos = null; this.slot = randomSlot(); this.fresh = true;
    },
    frame(t, W, H, dt) {
      const s = Math.round(Math.min(W, H) / 7);
      if (!this.pos) { this.pos = [rnd(s, W - s), rnd(s, H - s)]; const sp = Math.min(W, H) / 3; this.vel = [sp, sp * 0.8]; }
      for (let i = 0; i < 2; i++) {
        this.pos[i] += this.vel[i] * dt; const lim = i ? H : W;
        if (this.pos[i] < s / 2 || this.pos[i] > lim - s / 2) { this.vel[i] *= -1; this.pos[i] = Math.max(s / 2, Math.min(lim - s / 2, this.pos[i])); this.slot = randomSlot(); }
      }
      if (!this.trails || this.fresh) { gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); this.fresh = false; }
      gl.disable(gl.DEPTH_TEST);
      const pr = this.pr; gl.useProgram(pr.p);
      gl.uniformMatrix3fv(pr.u.MVP, false, M.pix3(W, H)); gl.uniform2f(pr.u.center, this.pos[0], this.pos[1]);
      gl.uniform2f(pr.u.slot_offset, this.slot[1], this.slot[0]); gl.uniform2f(pr.u.slot_count, 32, 32);
      bindTex(pr, "blocks", A.tex.blocks, 0);
      // vPosition is in pixels around center
      gl.bindVertexArray(this.vao.v);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vao.b);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-s / 2, -s / 2, 0, 1, s / 2, -s / 2, 1, 1, -s / 2, s / 2, 0, 0, s / 2, s / 2, 1, 0]), gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
  });
  def(dvd(true)); def(dvd(false));

  // 3 Item Pop -----------------------------------------------------------------
  def({
    name: "Item Pop", shaders: ["item.vs", "item.fs"],
    init() { this.pr = P("item.vs", "item.fs"); this.items = []; this.nextSpawn = 0; },
    frame(t, W, H) {
      if (t >= this.nextSpawn) {
        this.nextSpawn = t + 0.35;
        const asp = W / H;
        this.items.push({ name: pick(A.itemList), x: rnd(-3.2, 3.2) * asp, y: rnd(-3, 3), born: t, spin: rnd(-1.5, 1.5), tilt: rnd(-0.4, 0.4), life: rnd(4, 7) });
      }
      this.items = this.items.filter(i => t - i.born < i.life);
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST);
      const pr = this.pr; gl.useProgram(pr.p);
      const L = [0.3, 0.8, 0.5], n = Math.hypot(...L);
      gl.uniform3f(pr.u.lightPos, L[0] / n, L[1] / n, L[2] / n); gl.uniform1f(pr.u.diffuse, 0.6); gl.uniform1f(pr.u.ambient, 0.4);
      bindTex(pr, "atlas", A.tex.atlas, 0);
      const proj = M.persp(0.9, W / H, 0.1, 100);
      for (const i of this.items) {
        const a = t - i.born, k = Math.min(a / 0.35, 1);
        let s = k < 1 ? Math.sin(k * Math.PI * 0.75) / Math.sin(Math.PI * 0.75) * (1 + 0.25 * Math.sin(k * Math.PI)) : 1;
        if (i.life - a < 0.3) s *= (i.life - a) / 0.3;
        const m = chain(proj, M.tr(i.x, i.y, -8), M.rx(i.tilt), M.ry(a * i.spin), M.sc(s * 1.4, s * 1.4, s * 1.4));
        gl.uniformMatrix4fv(pr.u.MVP, false, m);
        const v = itemVAO(pr, i.name); gl.bindVertexArray(v.v); gl.drawArrays(gl.TRIANGLES, 0, v.count);
      }
    },
  });

  // 4,5 Alpha fluids: Minecraft Alpha procedural water/lava (TextureFX) --------
  function waterFX(flow) {
    let red = new Float32Array(256), grn = new Float32Array(256), blu = new Float32Array(256), alp = new Float32Array(256);
    const img = new Uint8Array(1024);
    return () => {
      for (let x = 0; x < 16; x++) for (let y = 0; y < 16; y++) {
        let f = 0;
        if (flow) for (let k = y - 2; k <= y; k++) f += red[(x & 15) + (k & 15) * 16];
        else for (let k = x - 1; k <= x + 1; k++) f += red[(k & 15) + (y & 15) * 16];
        const i = x + y * 16; grn[i] = f / (flow ? 3.2 : 3.3) + blu[i] * 0.8;
      }
      for (let i = 0; i < 256; i++) {
        blu[i] += alp[i] * 0.05; if (blu[i] < 0) blu[i] = 0;
        alp[i] -= flow ? 0.3 : 0.1; if (Math.random() < (flow ? 0.2 : 0.05)) alp[i] = 0.5;
      }
      [red, grn] = [grn, red];
      for (let i = 0; i < 256; i++) {
        const f = Math.min(1, Math.max(0, red[i])), q = f * f;
        img.set([32 + q * 32, 50 + q * 64, 255, 146 + q * 50], i * 4);
      }
      return img;
    };
  }
  function lavaFX(flow) {
    let a = new Float32Array(256), b = new Float32Array(256), heat = new Float32Array(256), heata = new Float32Array(256);
    const img = new Uint8Array(1024); let tick = 0;
    return () => {
      tick++;
      for (let x = 0; x < 16; x++) for (let y = 0; y < 16; y++) {
        let f = 0;
        const i1 = Math.trunc(Math.sin(y * Math.PI * 2 / 16) * 1.2), j1 = Math.trunc(Math.sin(x * Math.PI * 2 / 16) * 1.2);
        for (let k = x - 1; k <= x + 1; k++) for (let l = y - 1; l <= y + 1; l++) f += a[((k + i1) & 15) + ((l + j1) & 15) * 16];
        b[x + y * 16] = f / 10 + (heat[(x & 15) + (y & 15) * 16] + heat[((x + 1) & 15) + (y & 15) * 16] + heat[((x + 1) & 15) + ((y + 1) & 15) * 16] + heat[(x & 15) + ((y + 1) & 15) * 16]) / 4 * 0.8;
        const i = x + y * 16;
        heat[i] += heata[i] * 0.01; if (heat[i] < 0) heat[i] = 0;
        heata[i] -= 0.06; if (Math.random() < 0.005) heata[i] = 1.5;
      }
      [a, b] = [b, a];
      for (let i = 0; i < 256; i++) {
        const src = flow ? a[(i + 16 * Math.floor(tick / 3)) % 256] : a[i];   // flowing lava scrolls down
        const f = Math.min(1, Math.max(0, src * 2));
        img.set([f * 100 + 155, f * f * 255, f * f * f * f * 128, 255], i * 4);
      }
      return img;
    };
  }
  const fluid = lava => ({
    name: lava ? "Lava" : "Water", shaders: ["fluid.vs", "fluid.fs"],
    init() {
      this.pr = P("fluid.vs", "fluid.fs");
      // unit block: top uses still texture (tex.z=0), sides flowing (tex.z=1); vLight = MC face shade
      const d = [], quad = (p, l, flow) => { const uv = [[0, 1], [1, 1], [1, 0], [0, 1], [1, 0], [0, 0]];[0, 1, 2, 0, 2, 3].forEach((k, j) => d.push(...p[k], uv[j][0], uv[j][1], flow, l)); };
      const v = (x, y, z) => [x, y, z];
      quad([v(0, 1, 1), v(1, 1, 1), v(1, 1, 0), v(0, 1, 0)], 1.0, 0);   // top
      quad([v(0, 0, 1), v(1, 0, 1), v(1, 1, 1), v(0, 1, 1)], 0.8, 1);   // +z
      quad([v(1, 0, 1), v(1, 0, 0), v(1, 1, 0), v(1, 1, 1)], 0.6, 1);   // +x
      quad([v(1, 0, 0), v(0, 0, 0), v(0, 1, 0), v(1, 1, 0)], 0.8, 1);   // -z
      quad([v(0, 0, 0), v(0, 0, 1), v(0, 1, 1), v(0, 1, 0)], 0.6, 1);   // -x
      this.n = d.length / 7; this.vao = vao(this.pr, new Float32Array(d), [["vPosition", 3], ["vTex", 3], ["vLight", 1]]);
      this.still = (lava ? lavaFX : waterFX)(false); this.flow = (lava ? lavaFX : waterFX)(true);
      this.ts = gl.createTexture(); this.tf = gl.createTexture(); this.acc = 1;
      for (const t of [this.ts, this.tf]) { gl.bindTexture(gl.TEXTURE_2D, t); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); }
    },
    frame(t, W, H, dt) {
      this.acc += dt;
      while (this.acc > 0.05) {          // 20 ticks per second like Minecraft
        this.acc -= 0.05;
        for (const [t2, fx] of [[this.ts, this.still], [this.tf, this.flow]]) {
          gl.bindTexture(gl.TEXTURE_2D, t2); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 16, 16, 0, gl.RGBA, gl.UNSIGNED_BYTE, fx());
        }
      }
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST);
      const pr = this.pr; gl.useProgram(pr.p);
      // instances sit on the plane x+y+z=0 (see fluid.vs) -> look down its normal (1,1,1)
      const mvp = chain(M.persp(0.7, W / H, 0.5, 200), M.tr(0, 0, -44), M.rz(0.05 * Math.sin(t * 0.2)), M.rx(0.615 + 0.06 * Math.sin(t * 0.13)), M.ry(-Math.PI / 4 + 0.12 * Math.sin(t * 0.1)), M.tr(-0.5, -0.5, -0.5));
      gl.uniformMatrix4fv(pr.u.MVP, false, mvp);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.ts); gl.uniform1i(pr.u.stillTexture, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.tf); gl.uniform1i(pr.u.flowingTexture, 1);
      gl.bindVertexArray(this.vao.v); gl.drawArraysInstanced(gl.TRIANGLES, 0, this.n, 256);
    },
  });
  def(fluid(false)); def(fluid(true));

  // 6 Panorama -------------------------------------------------------------------
  def({
    name: "Panorama", shaders: ["panorama.vs", "panorama.fs"],
    init() {
      this.pr = P("panorama.vs", "panorama.fs");
      this.vao = vao(this.pr, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), [["vPosition", 2]]);
      this.choose();
    },
    async choose(name) {
      this.pano = name || pick(A.panoList);
      const faces = await panoFaces(this.pano);
      // panorama_0..5 = north, east, south, west, up, down (Minecraft title-screen order)
      const target = [gl.TEXTURE_CUBE_MAP_NEGATIVE_Z, gl.TEXTURE_CUBE_MAP_POSITIVE_X, gl.TEXTURE_CUBE_MAP_POSITIVE_Z,
        gl.TEXTURE_CUBE_MAP_NEGATIVE_X, gl.TEXTURE_CUBE_MAP_POSITIVE_Y, gl.TEXTURE_CUBE_MAP_NEGATIVE_Y];
      if (!this.cube) this.cube = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.cube);
      faces.forEach((img, i) => gl.texImage2D(target[i], 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img));
      gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    },
    frame(t, W, H) {
      gl.disable(gl.DEPTH_TEST); const pr = this.pr; gl.useProgram(pr.p);
      const k = Math.tan(0.6);  // ~70deg vertical fov
      // beam = view * (x, y, 1, 1); cube-map lookups use a left-handed frame, so -z is "forward"
      const view = chain(M.ry(t * 0.08), M.rx(0.15 * Math.sin(t * 0.05) - 0.05), M.sc(k * W / H, k, -1));
      gl.uniformMatrix4fv(pr.u.view, false, view);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.cube); gl.uniform1i(pr.u.panorama, 0);
      gl.bindVertexArray(this.vao.v); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
  });

  // 7 Footprints ------------------------------------------------------------------
  def({
    name: "Footprints", shaders: ["footprint.vs", "footprint.fs"],
    init() {
      this.pr = P("footprint.vs", "footprint.fs"); this.max = 5900;   // 6 walkers x 10 tiles/s < 100 s (alpha hits 0 at 100 s)
      this.vao = vao(this.pr, new Float32Array([-1, -1, 0, 1, 1, -1, 1, 1, -1, 1, 0, 0, 1, 1, 1, 0]), [["vPosition", 2], ["vTex", 2]]);
      this.ib = addInstanced(this.pr, this.vao, [["vCenter", 2], ["vRotation", 1], ["vTime", 1], ["vColor", 3]]);
      this.data = new Float32Array(this.max * 7); this.count = 0; this.head = 0; this.walkers = null;
    },
    frame(t, W, H, dt) {
      const step = Math.max(14, Math.round(Math.min(W, H) / 40)), gw = Math.floor(W / step), gh = Math.floor(H / step);
      const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
      if (!this.walkers) this.walkers = Array.from({ length: 6 }, () => ({ x: Math.floor(rnd(0, gw)), y: Math.floor(rnd(0, gh)), d: Math.floor(rnd(0, 4)), next: 0, col: [rnd(0.25, 1), rnd(0.25, 1), rnd(0.25, 1)] }));
      for (const w of this.walkers) {
        while (t >= w.next) {
          w.next += 0.1;
          if (Math.random() < 0.18) w.d = (w.d + (Math.random() < 0.5 ? 1 : 3)) % 4;
          w.x = (w.x + dirs[w.d][0] + gw) % gw; w.y = (w.y + dirs[w.d][1] + gh) % gh;
          const j = rnd(0.85, 1.1);
          this.data.set([(w.x + 0.5) * step, (w.y + 0.5) * step, 0, t, w.col[0] * j, w.col[1] * j, w.col[2] * j], this.head * 7);
          this.head = (this.head + 1) % this.max; this.count = Math.min(this.count + 1, this.max);
        }
      }
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      const pr = this.pr; gl.useProgram(pr.p);
      const s = step / 2, VP = M.pix3(W, H);
      // fold the print size into VP: vPosition is +-1, scale it to pixels
      // footprint.vs writes gl_Position.w = 0.1, so the real VP is pre-scaled by 0.1
      const VPs = new Float32Array([VP[0] * s * 0.1, 0, 0, 0, VP[4] * s * 0.1, 0, VP[6] * 0.1, VP[7] * 0.1, 1]);
      gl.uniformMatrix3fv(pr.u.VP, false, VPs); gl.uniform1f(pr.u.time, t);
      bindTex(pr, "footprint", A.tex.footprint, 0);
      // vCenter is in pixels, so pre-divide by s (VP already includes s)
      const scaled = new Float32Array(this.data.subarray(0, this.count * 7));
      for (let i = 0; i < this.count; i++) { scaled[i * 7] /= s; scaled[i * 7 + 1] /= s; }
      gl.bindVertexArray(this.vao.v); gl.bindBuffer(gl.ARRAY_BUFFER, this.ib); gl.bufferData(gl.ARRAY_BUFFER, scaled, gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
      gl.disable(gl.BLEND);
    },
  });

  // 8 Squids ----------------------------------------------------------------------
  def({
    name: "Squids", shaders: ["squid.vs", "squid.fs"],
    init() {
      this.pr = P("squid.vs", "squid.fs"); this.seed = rnd(0, 100);
      this.vao = vao(this.pr, new Float32Array([0, 0, 0, 0, 64, 0, 1, 0, 0, 64, 0, 1, 64, 64, 1, 1]), [["vPosition", 2], ["vTex", 2]]);
    },
    frame(t, W, H) {
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
      const pr = this.pr; gl.useProgram(pr.p);
      gl.uniform1f(pr.u.time, t); gl.uniformMatrix3fv(pr.u.VP, false, M.pix3(W, H)); gl.uniform2f(pr.u.viewport, W, H); gl.uniform1f(pr.u.seed, this.seed);
      bindTex(pr, "squid", A.tex.squids, 0);
      gl.bindVertexArray(this.vao.v); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, Math.round(W * H / 25000));
      gl.depthFunc(gl.LESS);
    },
  });

  // 9 Bouncing Items --------------------------------------------------------------
  def({
    name: "Bouncing Items", shaders: ["bounce.vs", "bounce.fs"],
    init() { this.pr = P("bounce.vs", "bounce.fs"); this.items = []; this.next = 0; },
    frame(t, W, H) {
      if (t >= this.next) {
        this.next = t + rnd(0.3, 0.8);
        this.items.push({ name: pick(A.itemList), born: t, y0: rnd(40, H * 0.4), amp: rnd(H * 0.25, H * 0.6), decay: rnd(0.15, 0.5), speed: rnd(W / 12, W / 6), phase: rnd(0, 3.14), dir: Math.random() < 0.5 ? 1 : -1 });
      }
      this.items = this.items.filter(i => (t - i.born) * i.speed < W + 200);
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST);
      const pr = this.pr; gl.useProgram(pr.p); bindTex(pr, "atlas", A.tex.atlas, 0);
      for (const i of this.items) {
        const ct = t - i.born;
        const VP = chain(M.ortho(0, W, 0, H, -100, 100), M.tr(i.dir > 0 ? -70 : W + 70, i.y0, 0), M.sc(i.dir, 1, 1));
        gl.uniformMatrix4fv(pr.u.VP, false, VP); gl.uniform1f(pr.u.cycle_time, ct); gl.uniform1f(pr.u.amplitude, i.amp);
        gl.uniform1f(pr.u.phase, i.phase); gl.uniform1f(pr.u.decay, i.decay); gl.uniform1f(pr.u.speed, i.speed);
        const v = itemVAO(pr, i.name); gl.bindVertexArray(v.v); gl.drawArrays(gl.TRIANGLES, 0, v.count);
      }
    },
  });

  // 10 Grass ------------------------------------------------------------------------
  def({
    name: "Grass", shaders: ["grass.vs", "grass.fs"],
    init() {
      this.pr = P("grass.vs", "grass.fs"); this.seed = rnd(0, 100); this.offset = 0; this.shiftStart = 0;
      this.vao = vao(this.pr, new Float32Array([0, 0, 0, 1, 1, 0, 1, 1, 0, 1, 0, 0, 1, 1, 1, 0]), [["vPosition", 2], ["vTex", 2]]);
      this.ib = addInstanced(this.pr, this.vao, [["vBiome", 2]]);
      this.nx = rnd(0, 1000); this.ny = rnd(0, 1000);
    },
    noise(x, y) { const f = (a, b) => Math.sin(a * 0.11 + this.nx) * Math.cos(b * 0.17 + this.ny) + 0.5 * Math.sin(a * 0.05 - b * 0.09); return f(x, y); },
    frame(t, W, H) {
      const bs = Math.max(24, Math.round(Math.min(W, H) / 14)), cols = Math.ceil(W / bs) + 2, rows = Math.ceil(H / bs);
      if (t - this.shiftStart >= 1.6) { this.shiftStart = t; this.offset++; }
      const d = new Float32Array(cols * rows * 2);
      for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) {
        const gc = c + this.offset, cl = x => Math.min(1, Math.max(0, x));
        const temp = cl(0.5 + 0.4 * this.noise(gc, r)), hum = cl(0.5 + 0.4 * this.noise(gc + 50, r * 1.3 + 20));
        const dirt = this.noise(gc * 2.3 + 7, r * 2.1 + 3) > 1.3;       // occasional bare patches
        d.set(dirt ? [0.9, 0.9] : [temp, hum * temp], (c * rows + r) * 2);
      }
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.DEPTH_TEST);
      const pr = this.pr; gl.useProgram(pr.p);
      const VP = new Float32Array([2 * bs / W, 0, 0, 0, 2 * bs / H, 0, -1, -1, 1]);
      gl.uniformMatrix3fv(pr.u.VP, false, VP); gl.uniform1f(pr.u.time, t); gl.uniform1f(pr.u.shift_start, this.shiftStart);
      gl.uniform1i(pr.u.column_height, rows); gl.uniform1f(pr.u.seed, this.seed); gl.uniform1i(pr.u.offset, this.offset);
      bindTex(pr, "grass", A.tex.grass, 0); bindTex(pr, "dirt", A.tex.dirt, 1); bindTex(pr, "biome_colors", A.tex.colors, 2);
      gl.bindVertexArray(this.vao.v); gl.bindBuffer(gl.ARRAY_BUFFER, this.ib); gl.bufferData(gl.ARRAY_BUFFER, d, gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, cols * rows);
    },
  });

  // 11 Block Tiles ---------------------------------------------------------------------
  def({
    name: "Block Tiles", shaders: ["tiles.vs", "tiles.fs"],
    init() {
      this.pr = P("tiles.vs", "tiles.fs"); this.seed = rnd(0, 100);
      this.vao = vao(this.pr, new Float32Array([-1, -1, -1, -1, 1, -1, 1, -1, -1, 1, -1, 1, 1, 1, 1, 1]), [["vPosition", 2], ["vTex", 2]]);
      this.tex = tex(A.img.blocks, { repeat: true });
    },
    frame(t, W, H) {
      gl.disable(gl.DEPTH_TEST); const pr = this.pr; gl.useProgram(pr.p);
      gl.uniform2f(pr.u.slots_per_screen, W / 48, H / 48); gl.uniform1f(pr.u.time, t); gl.uniform1f(pr.u.seed, this.seed);
      gl.uniform1f(pr.u.slot_count, A.blocks.count); gl.uniform1f(pr.u.line_width, A.blocks.line);
      bindTex(pr, "blocks", this.tex, 0);
      gl.bindVertexArray(this.vao.v); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
  });

  // 12 Creeper Starfield ----------------------------------------------------------------
  def({
    name: "Creeper Starfield", shaders: ["creeper.vs", "creeper.fs"],
    init() {
      this.pr = P("creeper.vs", "creeper.fs"); this.seed = rnd(0, 100);
      this.vao = vao(this.pr, new Float32Array([-1, -1, 0, 1, 1, -1, 1, 1, -1, 1, 0, 0, 1, 1, 1, 0]), [["vPosition", 2], ["vTex", 2]]);
    },
    frame(t, W, H) {
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
      const pr = this.pr; gl.useProgram(pr.p);
      gl.uniform1f(pr.u.time, t); gl.uniformMatrix3fv(pr.u.VP, false, M.pix3(W, H)); gl.uniform2f(pr.u.viewport, W, H);
      gl.uniform1f(pr.u.viewportscale, Math.min(W, H) / 5); gl.uniform1f(pr.u.speed, 20.0 /* Box<f32> from the factory table */);
      gl.uniform1f(pr.u.seed, this.seed); gl.uniform1f(pr.u.max_distance, 10);
      bindTex(pr, "creeper", A.tex.creeper, 0);
      gl.bindVertexArray(this.vao.v); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 500);
      gl.depthFunc(gl.LESS);
    },
  });

  // ---- asset loading: everything comes out of the user's own .scr ----
  const bitmap = bytes => createImageBitmap(new Blob([bytes], { type: "image/png" }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  const panoCache = {};
  function panoFaces(p) {
    return panoCache[p] || (panoCache[p] = Promise.all([0, 1, 2, 3, 4, 5].map(i => SCR.readEntry(A.src, `panoramas/${p}/panorama_${i}.png`, A.zv, A.ents).then(bitmap))));
  }
  async function loadFromScr(src, progress = () => {}) {
    A.src = src; A.zv = SCR.zipView(src); A.ents = SCR.readZip(A.zv).ents;
    const bytes = new Uint8Array(src), dec = new TextDecoder();
    for (const [n, [o, l]] of Object.entries(SHADER_LOC)) SHADERS[n] = dec.decode(bytes.subarray(o, o + l));
    const rd = n => SCR.readEntry(src, n, A.zv, A.ents), txt = async n => dec.decode(await rd(n));
    progress("Reading lists…");
    const fb = (await txt("full_blocks.txt")).split("\n").filter(l => l.trim());
    A.blocks = { line: +fb[0], count: +fb[1], names: fb.slice(2).map(l => l.split(/\s+/)[2]), pos: fb.slice(2).map(l => l.split(/\s+/).slice(0, 2).map(Number)) };
    A.panoList = (await txt("panoramas.txt")).split(/\s+/).filter(Boolean);
    const itemPaths = (await txt("pop_items.txt")).split(/\s+/).filter(Boolean);
    progress("Decoding textures…");
    const names = { blocks: "full_blocks.png", creeper: "creeper.png", footprint: "footprint.png", squids: "squids.png", atlas: "item_models/atlas.png", grass_colors: "grass/colors.png", grass_dirt: "grass/dirt.png", grass_grass: "grass/grass.png", icon: "icon.png" };
    A.img = {}; A.png = {};
    await Promise.all(Object.entries(names).map(async ([k, n]) => { A.png[k] = await rd(n); A.img[k] = await bitmap(A.png[k]); }));
    progress("Loading 3D items…");
    A.objText = {}; let done = 0;
    await Promise.all(itemPaths.map(async p => { A.objText[p.slice(12, -4)] = await txt(p); if (++done % 100 === 0) progress(`Loading 3D items… ${done}/${itemPaths.length}`); }));
    A.itemList = itemPaths.map(p => p.slice(12, -4));
    A.panoThumb = {};
    await Promise.all(A.panoList.map(async p => (A.panoThumb[p] = URL.createObjectURL(new Blob([await rd(`panoramas/${p}/panorama_0.png`)], { type: "image/png" })))));
    A.iconURL = URL.createObjectURL(new Blob([A.png.icon], { type: "image/png" }));
  }
  function start(cv) {
    canvas = cv;
    gl = canvas.getContext("webgl2", { preserveDrawingBuffer: true, antialias: false });
    if (!gl) throw new Error("WebGL2 not available");
    A.tex = {
      blocks: tex(A.img.blocks), creeper: tex(A.img.creeper), footprint: tex(A.img.footprint), squids: tex(A.img.squids),
      atlas: tex(A.img.atlas), colors: tex(A.img.grass_colors), dirt: tex(A.img.grass_dirt, { repeat: true }), grass: tex(A.img.grass_grass, { repeat: true }),
    };
    return gl;
  }
  let cur = null, t0 = 0, last = 0;
  function show(i) {
    const m = modules[i]; m.init(); cur = m; t0 = performance.now() / 1000; last = t0;
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    return m;
  }
  function tick(now) {
    if (!cur) return;
    const W = canvas.width, H = canvas.height;
    gl.viewport(0, 0, W, H);
    const t = now / 1000 - t0, dt = Math.min(0.1, now / 1000 - last); last = now / 1000;
    cur.frame(t, W, H, dt);
  }
  return { modules, loadFromScr, start, show, tick, A, toES, SHADERS, SHADER_LOC, get current() { return cur; } };
})();

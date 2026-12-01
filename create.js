// ---- create.js: "make your own screensaver" wizard + live preview + builder ----
const CREATE = (() => {
  const $ = s => document.querySelector(s), esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const MAGIC = "SCRLAB01";
  const FONTS = ["Segoe UI", "Arial", "Georgia", "Consolas", "Comic Sans MS", "Impact", "Times New Roman", "Trebuchet MS", "Verdana", "Courier New"];
  const S = {   // project state (mirrors the player's config keys)
    name: "My Screensaver", photos: [],   // {name, jpeg: Uint8Array, bmp: ImageBitmap, w, h}
    seconds: 7, fade: 1.5, kenburns: true, zoom: 0.12, fit: "fill", shuffle: true, bg: "#101028", bg2: "#000000",
    text: "", clock: false, date: false, clock24: false, textsize: 0.07, textcolor: "#ffffff", font: "Segoe UI", bold: true, shadow: true,
    textpos: "bottom-left", textspeed: 0.12,
  };
  let step = 0, mounted = false;
  const STEPS = [
    { id: "start", title: "Start", need: "Nothing yet" },
    { id: "photos", title: "Photos", need: "3–30 photos (JPG, PNG, WebP…), ideally landscape and at least 1920×1080" },
    { id: "motion", title: "Motion", need: "Pick timing and movement" },
    { id: "text", title: "Text & clock", need: "Optional: a message, a name, or a clock" },
    { id: "build", title: "Name & build", need: "A name. Then a Windows PC to install it" },
  ];
  const PRESETS = {
    slideshow: { title: "📷 Photo slideshow", desc: "Your photos with slow pan & zoom and smooth fades.", set: { kenburns: true, fade: 1.5, seconds: 7, text: "", clock: false, textpos: "bottom-left" } },
    clock: { title: "🕒 Clock", desc: "A big clock drifting around, over your photos or a colour.", set: { clock: true, date: true, textpos: "bounce", textsize: 0.12, text: "", seconds: 12 } },
    message: { title: "💬 Message", desc: "Your words on screen, like the classic Marquee.", set: { text: "Be right back!", textpos: "bounce", textsize: 0.1, clock: false } },
    frame: { title: "🖼️ Photo frame", desc: "Whole photos (no cropping), with the time in the corner.", set: { fit: "fit", kenburns: false, clock: true, textpos: "bottom-left", textsize: 0.06, fade: 1 } },
  };

  // ------------------------------------------------------------------ layout
  function mount() {
    if (mounted) return; mounted = true;
    const css = document.createElement("style");
    css.textContent = `
      .cwrap{display:grid;grid-template-columns:200px minmax(0,1fr) minmax(0,520px);gap:16px}
      @media(max-width:1200px){.cwrap{grid-template-columns:minmax(0,1fr)}.csteps{flex-direction:row!important;overflow-x:auto}}
      .csteps{display:flex;flex-direction:column;gap:6px}
      .cstep{display:flex;gap:10px;align-items:center;padding:10px 12px;border-radius:11px;border:1px solid var(--line);background:#120f1c;cursor:pointer;white-space:nowrap}
      .cstep .num{width:26px;height:26px;border-radius:50%;display:grid;place-items:center;background:#2a2340;font-weight:700;font-size:12px;flex:none}
      .cstep.on{border-color:var(--acc);background:#21183a}.cstep.on .num{background:linear-gradient(135deg,#7c4dff,#5be0b3)}
      .cstep.done .num{background:#1d4d3e;color:var(--acc2)}
      .cbody h3{margin:0 0 6px;font-size:22px}.cbody .lead{color:var(--mute);margin:0 0 16px}
      .needbox{background:#0f1a1a;border:1px solid #1f4a3f;border-radius:12px;padding:12px 14px;margin-bottom:14px}
      .needbox ul{margin:6px 0 0;padding-left:18px}.needbox li{margin:3px 0}
      .presets{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px}
      .preset{padding:14px;border-radius:12px;border:1px solid var(--line);background:#120f1c;cursor:pointer;text-align:left}
      .preset:hover,.preset.on{border-color:var(--acc2)}.preset b{display:block;font-size:15px;margin-bottom:4px}
      .ctrl{display:grid;grid-template-columns:150px minmax(0,1fr);gap:10px 14px;align-items:center;margin:14px 0}
      .ctrl label{color:var(--mute);font-size:13px}
      .ctrl input[type=range]{width:100%;accent-color:var(--acc)}
      .ctrl input[type=text],.ctrl textarea,.ctrl select{width:100%;background:#0a0912;border:1px solid var(--line);color:var(--ink);border-radius:9px;padding:8px 10px;font:inherit}
      .ctrl textarea{min-height:64px;resize:vertical}
      .val{font:12px ui-monospace,monospace;color:var(--acc2);margin-left:6px}
      .seg{display:flex;flex-wrap:wrap;gap:6px}.seg button{padding:6px 11px}.seg button.on{border-color:var(--acc2);background:#173b33}
      .pdrop{border:2px dashed #5a47a0;border-radius:14px;padding:24px;text-align:center;color:var(--mute);cursor:pointer;background:#120f1c}
      .pdrop.hot,.pdrop:hover{border-color:var(--acc2);color:var(--ink)}
      .pgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:8px;margin-top:12px}
      .pth{position:relative;border-radius:10px;overflow:hidden;border:1px solid var(--line);aspect-ratio:16/10;background:#000}
      .pth img{width:100%;height:100%;object-fit:cover;display:block}
      .pth .pbar{position:absolute;inset:auto 0 0 0;display:flex;justify-content:space-between;background:#000a;padding:2px}
      .pth .pbar button{padding:1px 7px;font-size:12px;border-radius:6px}
      .pth .pn{position:absolute;top:4px;left:6px;font-size:11px;background:#000a;border-radius:6px;padding:0 5px}
      .pth.warn{outline:2px solid var(--warn)}
      .cprev{position:sticky;top:12px;align-self:start}
      .monitor{background:#1b1826;border-radius:16px;padding:12px 12px 26px;border:1px solid var(--line);box-shadow:0 20px 60px #0008;position:relative}
      .monitor:after{content:"";position:absolute;left:50%;bottom:-18px;transform:translateX(-50%);width:90px;height:18px;background:#1b1826;border-radius:0 0 8px 8px}
      #cprev{width:100%;aspect-ratio:16/9;display:block;border-radius:6px;background:#000}
      .cnav{display:flex;justify-content:space-between;margin-top:20px}
      .bigname{font-size:20px!important;padding:12px 14px!important}
      .sumlist{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;font-size:13px;margin:12px 0}.sumlist span{color:var(--mute)}`;
    document.head.appendChild(css);
    $("#tab-create").innerHTML = `
      <div class="cwrap">
        <nav class="csteps" id="csteps"></nav>
        <div class="card cbody" id="cbody"></div>
        <div class="cprev"><div class="monitor"><canvas id="cprev"></canvas></div>
          <div class="row" style="margin-top:28px;justify-content:center"><button id="cpRestart">↻ Restart preview</button><button id="cpFull">⛶ Full screen</button></div>
          <p class="note" style="text-align:center">Live preview of exactly what the .scr will play.</p></div>
      </div>`;
    $("#cpRestart").onclick = () => P.reset(); $("#cpFull").onclick = () => $("#cprev").requestFullscreen?.();
    render(); P.start();
  }
  function render() {
    $("#csteps").innerHTML = STEPS.map((s, i) => `<div class="cstep ${i === step ? "on" : ""} ${i < step ? "done" : ""}" data-s="${i}"><span class="num">${i < step ? "✓" : i + 1}</span>${s.title}</div>`).join("");
    $("#csteps").onclick = e => { const c = e.target.closest(".cstep"); if (c) { step = +c.dataset.s; render(); } };
    const body = $("#cbody");
    body.innerHTML = VIEWS[STEPS[step].id]() + `<div class="cnav">${step ? `<button id="cBack">← Back</button>` : "<span></span>"}${step < STEPS.length - 1 ? `<button class="pri" id="cNext">Next: ${STEPS[step + 1].title} →</button>` : ""}</div>`;
    if ($("#cBack")) $("#cBack").onclick = () => { step--; render(); };
    if ($("#cNext")) $("#cNext").onclick = () => { step++; render(); };
    (BIND[STEPS[step].id] || (() => {}))();
  }
  const slider = (key, label, min, max, st, fmt = v => v) => `<label>${label}</label><div class="row"><input type="range" data-k="${key}" min="${min}" max="${max}" step="${st}" value="${S[key]}" style="flex:1"><span class="val" id="v_${key}">${fmt(S[key])}</span></div>`;
  const toggle = (key, label) => `<label>${label}</label><div><input type="checkbox" class="tg" data-k="${key}" ${S[key] ? "checked" : ""}></div>`;
  const seg = (key, label, opts) => `<label>${label}</label><div class="seg" data-seg="${key}">${opts.map(([v, t]) => `<button data-v="${v}" class="${S[key] === v ? "on" : ""}">${t}</button>`).join("")}</div>`;
  const FMT = { seconds: v => v + " s", fade: v => v + " s", zoom: v => Math.round(v * 100) + "%", textsize: v => Math.round(v * 100) + "% of height", textspeed: v => (+v).toFixed(2) };
  function bindControls() {
    const body = $("#cbody");
    body.addEventListener("input", e => {
      const k = e.target.dataset.k; if (!k) return;
      S[k] = e.target.type === "checkbox" ? e.target.checked : e.target.type === "range" ? parseFloat(e.target.value) : e.target.value;
      const v = document.getElementById("v_" + k); if (v) v.textContent = (FMT[k] || (x => x))(S[k]);
      if (k === "fade" && S.fade > S.seconds) { S.fade = S.seconds; }
      P.changed(k);
    });
    body.addEventListener("click", e => {
      const b = e.target.closest("[data-seg] button"); if (!b) return;
      const key = b.parentElement.dataset.seg; S[key] = b.dataset.v;
      b.parentElement.querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); P.changed(key);
    });
  }

  // ------------------------------------------------------------------ steps
  const VIEWS = {
    start: () => `<h3>Make your own screensaver</h3><p class="lead">Five quick steps. It all happens in your browser, and you get a real <code>.scr</code> file for Windows.</p>
      <div class="needbox"><b>🧾 What you'll need</b><ul>
        <li><b>Photos</b>: about 3–30 JPG/PNG/WebP files, landscape works best (1920×1080 or bigger). <span class="note">Optional for clock/message styles.</span></li>
        <li><b>Words</b> (optional): a message, your name, or just the clock.</li>
        <li><b>A name</b> for it, which is how it shows up in Windows' screensaver list.</li>
        <li><b>A Windows 10/11 PC</b> to install it on. Nothing else to install.</li></ul></div>
      <b>Pick a starting style</b> <span class="note">(you can change everything after)</span>
      <div class="presets" style="margin-top:10px">${Object.entries(PRESETS).map(([k, p]) => `<button class="preset" data-p="${k}"><b>${p.title}</b><span class="note">${p.desc}</span></button>`).join("")}</div>`,
    photos: () => `<h3>Add your photos</h3><p class="lead">They're shrunk to at most 2048 px and saved as JPEG inside the screensaver. Order matters if shuffle is off.</p>
      <div class="pdrop" id="pdrop">📁 Drop photos here or click to choose<br><span class="note">JPG, PNG, WebP, GIF, BMP · skip this step for a text-only screensaver</span></div>
      <input type="file" id="pfile" accept="image/*" multiple hidden>
      <div class="row" style="margin-top:10px"><span class="note" id="pinfo"></span><button id="pclear" style="margin-left:auto">Remove all</button></div>
      <div class="pgrid" id="pgrid"></div>`,
    motion: () => `<h3>How it moves</h3><p class="lead">Watch the preview on the right while you change these.</p>
      <div class="ctrl">${slider("seconds", "Time per photo", 2, 60, 1, FMT.seconds)}${slider("fade", "Fade length", 0, 5, 0.25, FMT.fade)}
      ${toggle("kenburns", "Slow pan & zoom")}${slider("zoom", "Zoom amount", 0.02, 0.4, 0.01, FMT.zoom)}
      ${seg("fit", "Photo sizing", [["fill", "Fill screen (crop)"], ["fit", "Whole photo (bars)"]])}
      ${toggle("shuffle", "Shuffle order")}
      <label>Background</label><div class="row"><input type="color" data-k="bg" value="${S.bg}"> top <input type="color" data-k="bg2" value="${S.bg2}"> bottom <span class="note">shows behind “whole photo” bars and text-only screens</span></div></div>`,
    text: () => `<h3>Text & clock</h3><p class="lead">All optional. Leave it empty and turn the clock off for photos only.</p>
      <div class="ctrl"><label>Message</label><textarea data-k="text" placeholder="e.g. Be right back! (Enter = new line)">${esc(S.text)}</textarea>
      ${toggle("clock", "Show clock")}${toggle("clock24", "24-hour clock")}${toggle("date", "Show date")}
      ${seg("textpos", "Position", [["bottom-left", "Bottom left"], ["bottom-center", "Bottom middle"], ["top-left", "Top left"], ["center", "Center"], ["bounce", "Bouncing"]])}
      ${slider("textspeed", "Bounce speed", 0.03, 0.5, 0.01, FMT.textspeed)}
      ${slider("textsize", "Size", 0.03, 0.25, 0.005, FMT.textsize)}
      <label>Font</label><select data-k="font">${FONTS.map(f => `<option ${f === S.font ? "selected" : ""} style="font-family:'${f}'">${f}</option>`).join("")}</select>
      <label>Colour</label><div><input type="color" data-k="textcolor" value="${S.textcolor}"></div>
      ${toggle("bold", "Bold")}${toggle("shadow", "Drop shadow")}</div>`,
    build: () => {
      const mb = (S.photos.reduce((s, p) => s + p.jpeg.length, 0) / 1048576 + 0.1).toFixed(1);
      const lines = [S.text && "message", S.clock && "clock", S.date && "date"].filter(Boolean).join(" + ") || "none";
      return `<h3>Name it & build</h3><p class="lead">The file name becomes the name in Windows' screensaver list.</p>
      <div class="ctrl"><label>Name</label><input type="text" class="bigname" data-k="name" value="${esc(S.name)}" maxlength="60"></div>
      <div class="sumlist"><span>Photos</span><b>${S.photos.length || "none (colour background)"}</b><span>Timing</span><b>${S.seconds}s per photo, ${S.fade}s fade${S.kenburns ? ", pan & zoom" : ""}</b>
      <span>Text</span><b>${esc(lines)}</b><span>File size</span><b>≈ ${mb} MB</b></div>
      <div class="row"><button class="pri" id="cBuild" style="font-size:15px;padding:10px 18px">⬇️ Build ${esc(fname())}</button><button id="cRetry" hidden>Try again</button></div>
      <div id="cOut" class="note" style="margin-top:10px"></div>
      <div class="needbox" style="margin-top:16px"><b>🪟 Install it on Windows</b><ol class="steps" style="color:var(--ink)">
        <li>Right-click the downloaded <code>.scr</code> → <b>Show more options</b> → <b>Install</b>. <span class="note">(Or copy it into <code>C:\\Windows\\System32</code>.)</span></li>
        <li>Screen Saver Settings opens with it selected. Set the wait time and press <b>OK</b>.</li>
        <li>Windows may warn that the file came from the internet. Choose <b>More info → Run anyway</b> once, or right-click → Properties → tick <b>Unblock</b>.</li>
        <li>Want to change it later? Drop the .scr into the <b>Open a .scr</b> tab and it loads back here.</li></ol></div>`;
    },
  };
  const BIND = {
    start: () => { $("#cbody").onclick = e => { const p = e.target.closest(".preset"); if (!p) return; Object.assign(S, PRESETS[p.dataset.p].set); document.querySelectorAll(".preset").forEach(x => x.classList.toggle("on", x === p)); P.reset(); }; },
    photos: () => {
      const drop = $("#pdrop");
      drop.onclick = () => $("#pfile").click();
      $("#pfile").onchange = e => { addFiles([...e.target.files]); e.target.value = ""; };
      ["dragenter", "dragover"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add("hot"); }));
      ["dragleave", "drop"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove("hot"); }));
      drop.addEventListener("drop", e => addFiles([...e.dataTransfer.files]));
      $("#pclear").onclick = () => { S.photos = []; drawPhotos(); P.reset(); };
      $("#pgrid").onclick = e => {
        const b = e.target.closest("button"); if (!b) return;
        const i = +b.dataset.i, a = S.photos;
        if (b.dataset.a === "x") a.splice(i, 1);
        else if (b.dataset.a === "l" && i > 0) [a[i - 1], a[i]] = [a[i], a[i - 1]];
        else if (b.dataset.a === "r" && i < a.length - 1) [a[i + 1], a[i]] = [a[i], a[i + 1]];
        drawPhotos(); P.reset();
      };
      drawPhotos();
    },
    motion: bindControls, text: bindControls,
    build: () => {
      bindControls();
      $("#cbody").addEventListener("input", e => { if (e.target.dataset.k === "name") $("#cBuild").textContent = "⬇️ Build " + fname(); });
      $("#cBuild").onclick = build;
    },
  };
  const fname = () => (S.name.trim().replace(/[\\/:*?"<>|]+/g, "").replace(/\s+/g, " ").slice(0, 60) || "My Screensaver") + ".scr";

  // ------------------------------------------------------------------ photos
  async function addFiles(files) {
    const info = $("#pinfo");
    const imgs = files.filter(f => f.type.startsWith("image/") || /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(f.name));
    for (let i = 0; i < imgs.length; i++) {
      if (S.photos.length >= 200) { info.textContent = "200 photo limit reached."; break; }
      if (info) info.textContent = `Adding ${i + 1} / ${imgs.length}…`;
      try { S.photos.push(await toJpeg(imgs[i])); } catch (e) { console.warn(imgs[i].name, e); }
    }
    drawPhotos(); P.reset();
  }
  async function toJpeg(file, quality = 0.9) {
    const bm = await createImageBitmap(file), k = Math.min(1, 2048 / Math.max(bm.width, bm.height));
    const w = Math.max(1, Math.round(bm.width * k)), h = Math.max(1, Math.round(bm.height * k));
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const g = c.getContext("2d"); g.fillStyle = "#000"; g.fillRect(0, 0, w, h); g.drawImage(bm, 0, 0, w, h);
    const blob = await new Promise(ok => c.toBlob(ok, "image/jpeg", quality));
    const jpeg = new Uint8Array(await blob.arrayBuffer());
    return { name: file.name || "photo.jpg", jpeg, bmp: await createImageBitmap(c), w, h, url: URL.createObjectURL(blob), orig: [bm.width, bm.height] };
  }
  function drawPhotos() {
    const g = $("#pgrid"); if (!g) return;
    const mb = S.photos.reduce((s, p) => s + p.jpeg.length, 0) / 1048576;
    $("#pinfo").textContent = S.photos.length ? `${S.photos.length} photo${S.photos.length > 1 ? "s" : ""} · ${mb.toFixed(1)} MB` : "No photos yet.";
    g.innerHTML = S.photos.map((p, i) => {
      const small = Math.max(...p.orig) < 1280, tall = p.h > p.w;
      return `<div class="pth ${small ? "warn" : ""}" title="${esc(p.name)}${small ? " · small: may look blurry" : ""}${tall ? " · portrait: gets cropped in Fill mode" : ""}"><img src="${p.url}"><span class="pn">${i + 1}${small ? " ⚠" : ""}${tall ? " ▯" : ""}</span>
      <div class="pbar"><button data-a="l" data-i="${i}">◀</button><button data-a="x" data-i="${i}">✕</button><button data-a="r" data-i="${i}">▶</button></div></div>`;
    }).join("");
  }

  // ------------------------------------------------------------------ build .scr = player + payload
  let template = null;
  async function getTemplate() {
    if (template) return template;
    const r = await fetch("player/player.scr", { cache: "no-cache" }); if (!r.ok) throw new Error("couldn't download the player template (" + r.status + ")");
    return (template = stripPayload(new Uint8Array(await r.arrayBuffer())));
  }
  function stripPayload(b) {
    const f = b.length - 16;
    if (b.length > 16 && new TextDecoder().decode(b.subarray(f, f + 8)) === MAGIC) return b.slice(0, new DataView(b.buffer, b.byteOffset).getUint32(f + 8, true));
    return b;
  }
  function configText() {
    const o = { seconds: S.seconds, fade: S.fade, zoom: S.zoom, kenburns: +S.kenburns, fit: S.fit, shuffle: +S.shuffle, bg: S.bg, bg2: S.bg2,
      text: S.text.replace(/\r/g, "").replace(/\n/g, "\x01"), clock: +S.clock, date: +S.date, clock24: +S.clock24, textsize: S.textsize,
      textcolor: S.textcolor, textpos: S.textpos, shadow: +S.shadow, textspeed: S.textspeed, font: S.font, bold: +S.bold, name: S.name.replace(/\n/g, " ") };
    return Object.entries(o).map(([k, v]) => `${k}=${v}`).join("\n") + "\n";
  }
  function payload() {
    const entries = [[0, new TextEncoder().encode(configText())], ...S.photos.map(p => [1, p.jpeg])];
    const size = 4 + entries.reduce((s, [, d]) => s + 8 + d.length, 0), out = new Uint8Array(size), dv = new DataView(out.buffer);
    dv.setUint32(0, entries.length, true); let p = 4;
    for (const [k, d] of entries) { dv.setUint32(p, k, true); dv.setUint32(p + 4, d.length, true); out.set(d, p + 8); p += 8 + d.length; }
    return out;
  }
  async function build() {
    const out = $("#cOut");
    try {
      out.textContent = "Building…";
      const t = await getTemplate(), pay = payload(), foot = new Uint8Array(16), dv = new DataView(foot.buffer);
      foot.set(new TextEncoder().encode(MAGIC)); dv.setUint32(8, t.length, true); dv.setUint32(12, pay.length, true);
      const blob = new Blob([t, pay, foot], { type: "application/octet-stream" });
      await saveFile(fname(), blob);
      out.innerHTML = `<span class="good">✓ ${esc(fname())} built (${(blob.size / 1048576).toFixed(1)} MB).</span> Now follow the install steps below.`;
    } catch (e) { out.innerHTML = `<span class="bad">${esc(e.message)}</span>`; }
  }
  async function saveFile(name, blob) {
    const dl = window.claude && window.claude.use ? await window.claude.use("downloads").catch(() => null) : null;
    if (dl) return dl.save({ filename: name + ".zip", data: await INSPECT.zip([{ name, data: blob }]) });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }
  // load a .scr made here back into the wizard
  async function loadBuilt(buf, fileName) {
    const b = new Uint8Array(buf), f = b.length - 16;
    if (b.length < 32 || new TextDecoder().decode(b.subarray(f, f + 8)) !== MAGIC) return false;
    const dv = new DataView(b.buffer, b.byteOffset), off = dv.getUint32(f + 8, true), len = dv.getUint32(f + 12, true);
    const pay = b.subarray(off, off + len), pv = new DataView(pay.buffer, pay.byteOffset); let p = 4; const n = pv.getUint32(0, true);
    S.photos = [];
    for (let i = 0; i < n; i++) {
      const k = pv.getUint32(p, true), L = pv.getUint32(p + 4, true), d = pay.slice(p + 8, p + 8 + L); p += 8 + L;
      if (k === 0) for (const line of new TextDecoder().decode(d).split("\n")) {
        const e = line.indexOf("="); if (e < 0) continue; const key = line.slice(0, e), v = line.slice(e + 1);
        if (!(key in S)) continue;
        S[key] = typeof S[key] === "boolean" ? v === "1" : typeof S[key] === "number" ? parseFloat(v) : key === "text" ? v.replace(/\x01/g, "\n") : v;
      }
      else if (k === 1) { const blob = new Blob([d], { type: "image/jpeg" }), bmp = await createImageBitmap(blob); S.photos.push({ name: "photo" + (S.photos.length + 1) + ".jpg", jpeg: d, bmp, w: bmp.width, h: bmp.height, url: URL.createObjectURL(blob), orig: [bmp.width, bmp.height] }); }
    }
    if (!S.name || S.name === "My Screensaver") S.name = fileName.replace(/\.scr$/i, "");
    template = stripPayload(b);   // reuse its player
    mount(); step = 1; render(); P.reset();
    return true;
  }

  // ------------------------------------------------------------------ preview: same maths as player.c
  const P = (() => {
    let cv, g, t0 = 0, order = [], pos = -1, cur = null, prev = null, kbC = [1, 1, 0, 0], kbP = kbC, sStart = 0, last = 0;
    let bx = 0.2, by = 0.7, bdx = 1, bdy = 0.8, raf = 0;
    const now = () => performance.now() / 1000 - t0;
    function reset() { t0 = performance.now() / 1000; pos = -1; cur = prev = null; last = 0; next(0); }
    function shuffle(avoid) {
      order = S.photos.map((_, i) => i);
      if (S.shuffle && order.length > 1) {
        for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
        if (order[0] === avoid) [order[0], order[order.length - 1]] = [order[order.length - 1], order[0]];
      }
    }
    function next(t) {
      if (!S.photos.length) { cur = prev = null; return; }
      if (++pos >= S.photos.length || pos === 0) { shuffle(cur ? cur.i : -1); pos = 0; }
      prev = cur; kbP = kbC; const i = order[pos];
      cur = { i, p: S.photos[i] };
      const zin = Math.random() < 0.5;
      kbC = [zin ? 1 : 1 + S.zoom, zin ? 1 + S.zoom : 1, Math.random() * 2 - 1, Math.random() * 2 - 1];
      sStart = t;
    }
    function drawImg(o, kb, k, alpha, W, H) {
      if (!o || !o.p || !o.p.bmp) return;
      const ia = o.p.w / o.p.h, va = W / H;
      let sx, sy; if (S.fit === "fill" ? ia > va : ia < va) { sy = 1; sx = ia / va; } else { sx = 1; sy = va / ia; }
      const z = S.kenburns ? kb[0] + (kb[1] - kb[0]) * k : 1; sx *= z; sy *= z;
      let ox = 0, oy = 0; if (S.kenburns) { ox = kb[2] * Math.max(0, sx - 1) * (k - 0.5); oy = kb[3] * Math.max(0, sy - 1) * (k - 0.5); }
      // NDC (-1..1, y up) -> canvas pixels
      const x0 = (-sx + ox + 1) / 2 * W, x1 = (sx + ox + 1) / 2 * W, y0 = (1 - (sy + oy)) / 2 * H, y1 = (1 - (-sy + oy)) / 2 * H;
      g.globalAlpha = alpha; g.drawImage(o.p.bmp, x0, y0, x1 - x0, y1 - y0); g.globalAlpha = 1;
    }
    const ease = x => x < 0 ? 0 : x > 1 ? 1 : x * x * (3 - 2 * x);
    function textLines() {
      const d = new Date(), L = [];
      if (S.text) L.push(...S.text.split("\n"));
      if (S.clock) L.push(S.clock24 ? `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")} ${d.getHours() < 12 ? "AM" : "PM"}`);
      if (S.date) L.push(d.toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" }));
      return L;
    }
    function frame() {
      raf = requestAnimationFrame(frame);
      if (!cv || !cv.isConnected || $("#tab-create").hidden) return;
      const r = cv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1);
      if (cv.width !== Math.round(r.width * d)) { cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d); }
      const W = cv.width, H = cv.height, t = now(), dt = Math.min(0.1, t - last); last = t;
      if (S.photos.length && (!cur || t - sStart >= S.seconds)) next(t);
      const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, S.bg); gr.addColorStop(1, S.bg2); g.fillStyle = gr; g.fillRect(0, 0, W, H);
      if (cur) {
        const life = S.seconds + S.fade, age = t - sStart;
        if (prev && age < S.fade) { drawImg(prev, kbP, (S.seconds + age) / life, 1, W, H); drawImg(cur, kbC, age / life, ease(age / S.fade), W, H); }
        else drawImg(cur, kbC, age / life, 1, W, H);
      }
      const raw = textLines();
      if (raw.length) {
        const px0 = Math.max(6, Math.round(S.textsize * H));
        g.font = `${S.bold ? "bold " : ""}${px0}px "${S.font}", sans-serif`; g.textBaseline = "top";
        const wrap = (txt, maxw) => { const out = []; for (const para of txt) { let line = ""; for (const w of para.split(" ")) { const t = line ? line + " " + w : w; if (line && g.measureText(t).width > maxw) { out.push(line); line = w; } else line = t; } out.push(line); } return out; };
        const lines = wrap(raw, W * 0.9);            // word-wrap at 90% width (same as the player)
        let tw = Math.max(...lines.map(l => g.measureText(l).width)) + px0 / 4, lhf = px0 * 1.33, th = lines.length * lhf, m = H * 0.05;
        const fit = Math.min(1, H * 0.92 / th);
        if (fit < 1) { g.font = `${S.bold ? "bold " : ""}${px0 * fit}px "${S.font}", sans-serif`; tw *= fit; th *= fit; lhf *= fit; }
        const pxf = px0 * fit;
        let x, y;   // canvas y is top-down
        switch (S.textpos) {
          case "center": x = (W - tw) / 2; y = (H - th) / 2; break;
          case "top-left": x = m; y = m; break;
          case "bottom-center": x = (W - tw) / 2; y = H - m - th; break;
          case "bounce": {
            const sp = S.textspeed * dt;
            bx += bdx * sp * H / Math.max(1, W - tw); by += bdy * sp * H / Math.max(1, H - th);
            if (bx < 0) { bx = 0; bdx = 1; } if (bx > 1) { bx = 1; bdx = -1; } if (by < 0) { by = 0; bdy = 0.8; } if (by > 1) { by = 1; bdy = -0.8; }
            x = bx * (W - tw); y = (1 - by) * (H - th); break;
          }
          default: x = m; y = H - m - th;
        }
        const centered = S.textpos === "center" || S.textpos === "bottom-center";
        for (const pass of S.shadow ? [0, 1] : [1]) {
          const o = pass ? 0 : H * S.textsize * 0.05 + 1;
          g.fillStyle = pass ? S.textcolor : "rgba(0,0,0,.55)";
          lines.forEach((l, i) => { const lw = g.measureText(l).width; g.fillText(l, x + o + (centered ? (tw - pxf / 4 - lw) / 2 : 0), y + o + i * lhf); });
        }
      }
    }
    function start() { cv = $("#cprev"); g = cv.getContext("2d"); g.imageSmoothingQuality = "high"; reset(); if (!raf) frame(); }
    function changed(k) { if (["seconds", "fade", "zoom", "kenburns", "shuffle", "fit"].includes(k)) reset(); }
    return { start, reset, changed };
  })();

  return { mount, loadBuilt, S };
})();
window.CREATE = CREATE;

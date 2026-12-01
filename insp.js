// ---- insp.js: inspector UI for any .scr ----
const INSP = (() => {
  const $ = s => document.querySelector(s), esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const kb = n => n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(2) + " MB";
  let A = null, file = null, repl = new Map(), urls = [];
  const url = blob => { const u = URL.createObjectURL(blob); urls.push(u); return u; };

  async function save(name, data) {
    const blob = data instanceof Blob ? data : new Blob([data]);
    const dl = window.claude && window.claude.use ? await window.claude.use("downloads").catch(() => null) : null;
    if (dl) {   // artifact viewer: only some extensions are allowed, so wrap others in a zip
      const ok = /\.(png|jpe?g|gif|webp|txt|json|md|zip|svg|pdf|csv|html)$/i.test(name);
      return dl.save({ filename: ok ? name : name + ".zip", data: ok ? blob : await INSPECT.zip([{ name, data: blob }]) });
    }
    const a = document.createElement("a"); a.href = url(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }
  const resLabel = r => `${typeof r.type === "number" ? r.typeName : r.type}/${r.name}`;
  const resFile = r => `${r.typeName}_${r.name}${r.lang ? "_" + r.lang : ""}.${r.ext === "ico-part" ? "ico.bin" : r.ext}`;

  async function imageOf(r, data) {   // -> {blob(display), w, h, src:'tga'|'dib'|...}
    if (r.img === "tga") { const im = INSPECT.tga.decode(data); return { ...im, blob: await toPng(im) }; }
    if (r.img === "dib") return { blob: PE.dibToBmp(data) };
    if (r.img) return { blob: new Blob([data], { type: "image/" + (r.img === "jpeg" ? "jpeg" : r.img) }) };
    return null;
  }
  function toPng(im) {
    const c = document.createElement("canvas"); c.width = im.w; c.height = im.h;
    c.getContext("2d").putImageData(new ImageData(im.data, im.w, im.h), 0, 0);
    return new Promise(ok => c.toBlob(ok, "image/png"));
  }
  async function pixels(fileBlob, w, h) {   // decode any image the browser can read, scaled to w x h
    const bm = await createImageBitmap(fileBlob);
    const c = document.createElement("canvas"); c.width = w || bm.width; c.height = h || bm.height;
    const g = c.getContext("2d"); g.drawImage(bm, 0, 0, c.width, c.height);
    return { c, w: c.width, h: c.height, data: g.getImageData(0, 0, c.width, c.height).data };
  }
  // convert an uploaded image into the resource's own format
  async function convert(r, orig, upFile, keepSize) {
    let w = 0, h = 0;
    if (r.img === "tga") { const o = INSPECT.tga.decode(orig); if (keepSize) { w = o.w; h = o.h; } const p = await pixels(upFile, w, h); return INSPECT.tga.encode(p, o); }
    if (r.img === "dib") {
      const dv = new DataView(orig.buffer, orig.byteOffset), bpp = dv.getUint16(14, true);
      if (keepSize) { w = dv.getInt32(4, true); h = Math.abs(dv.getInt32(8, true)); }
      return INSPECT.encodeDib(await pixels(upFile, w, h), bpp === 32 ? 32 : 24);
    }
    if (r.img === "jpeg" || r.img === "png") {
      if (keepSize) { const bm = await createImageBitmap(new Blob([orig])); w = bm.width; h = bm.height; }
      const p = await pixels(upFile, w, h);
      const blob = await new Promise(ok => p.c.toBlob(ok, "image/" + r.img, 0.92));
      return new Uint8Array(await blob.arrayBuffer());
    }
    return new Uint8Array(await upFile.arrayBuffer());   // raw replacement
  }

  // ---------------------------------------------------------------- render
  async function open(buf, f) {
    urls.forEach(u => URL.revokeObjectURL(u)); urls = []; repl = new Map(); file = f;
    A = INSPECT.analyze(buf);
    A.sha = await (async () => { const h = await crypto.subtle.digest("SHA-256", buf); return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, "0")).join(""); })();
    renderOverview(); renderSettings(); await renderResources(); await renderEmbedded(); renderStrings(); renderBuild();
  }
  function renderOverview() {
    const v = A.ver, pe = A.pe, icon = A.icons[0];
    const groups = {}; A.tags.forEach(t => (groups[t.group] = groups[t.group] || []).push(t));
    const notes = [];
    if (A.mui) notes.push(`Its name, dialogs and menus live in a separate language file (<code>en-US\\${esc((v.OriginalFilename || file.name).replace(/\.mui$/i, "").replace(/(\.scr)?$/i, ".scr"))}.mui</code>). Edited copies still work; keep the same filename if you want the Settings dialog text.`);
    if (pe.clr) notes.push("This is a .NET screensaver: open it in <b>ILSpy</b> or <b>dnSpy</b> to get near-original C# source.");
    if (pe.overlay) notes.push(`There are ${kb(pe.overlay.size)} of data appended after the program (offset ${INSPECT.hex(pe.overlay.off)}). Screensaver builders often keep their content there.`);
    if (pe.cert) notes.push("It carries a digital signature. Edits will invalidate it; Windows doesn't require one for screensavers.");
    if (A.tags.some(t => t.group === "Packaging")) notes.push("This looks packed or wrapped in an installer, so most content stays hidden until it's unpacked.");
    if (!A.res.some(r => r.img) && !A.embedded.length) notes.push("No pictures or media were found: everything you see is drawn by code. Settings are the main thing you can change.");
    $("#iOverview").innerHTML = `
      <div class="ovhead">${icon ? `<img src="${url(icon.blob)}" alt="">` : ""}<div><div class="ovname">${esc(A.name || v.FileDescription || file.name)}</div>
      <div class="note">${esc([v.CompanyName, v.FileVersion].filter(Boolean).join(" · ") || "no version info")}</div></div></div>
      <div class="kv"><span>File</span><b>${esc(file.name)} · ${kb(pe.b.length)}</b><span>CPU</span><b>${pe.machineName}</b>
      <span>Built</span><b>${pe.timestamp && pe.timestamp * 1000 < Date.now() ? new Date(pe.timestamp * 1000).toISOString().slice(0, 10) : "hidden (reproducible build)"}</b>
      <span>SHA-256</span><b class="mono">${A.sha.slice(0, 16)}…</b></div>
      <div class="tagrows">${Object.entries(groups).map(([g, ts]) => `<div><span class="note">${g}</span> ${ts.map(t => `<span class="tag" title="${esc(t.why)}">${esc(t.name)}</span>`).join(" ")}</div>`).join("")}</div>
      ${notes.map(n => `<p class="note">• ${n}</p>`).join("")}`;
  }

  // ---------------------------------------------------------------- settings
  function renderSettings() {
    const S = A.settings, box = $("#iSettings");
    if (!S.keys.length) { box.innerHTML = `<h2>⚙️ Settings${S.profile ? ` <span class="pill">profile: ${esc(S.profile.title)}</span>` : ""}</h2><p class="note">${S.profile ? esc(S.profile.note) : "No registry keys found. Settings may live in an INI file, or there may be none."}</p>`; return; }
    const prof = S.profile;
    box.innerHTML = `<h2>⚙️ Settings ${prof ? `<span class="pill">profile: ${esc(prof.title)}</span>` : `<span class="pill warn">guessed</span>`}</h2>
      ${prof ? `<p class="note">${esc(prof.note)} Types, defaults and limits come from disassembling the program's registry reader.</p>`
      : `<p class="note">These names sit next to the registry key inside the program, so they're <b>probably</b> its setting names. The types are a guess: most are numbers (DWORD).</p>`}
      ${S.keys.map((k, ki) => `<div class="regkey mono">HKCU\\${esc(k.key)}</div>
        <div class="setgrid">${k.values.map((v, vi) => field(v, ki, vi)).join("") || '<span class="note">No value names found next to this key.</span>'}</div>`).join("")}
      <div class="row" style="margin-top:12px"><button class="pri" id="regDl">Download .reg</button><button id="regReset">Download reset .reg</button><button id="regCopy">Copy</button></div>
      <details style="margin-top:8px"><summary>Preview .reg</summary><pre id="regPre"></pre></details>
      <p class="note">Double-click the .reg on Windows to apply it. The reset file deletes these values so defaults come back.</p>`;
    box.addEventListener("input", updReg); updReg();
    $("#regDl").onclick = () => save(fileBase() + "_settings.reg", regText());
    $("#regReset").onclick = () => save(fileBase() + "_reset.reg", regText(true));
    $("#regCopy").onclick = e => navigator.clipboard.writeText(regText()).then(() => (e.target.textContent = "Copied ✓"), () => (e.target.textContent = "Copy failed"));
  }
  function field(v, ki, vi) {
    const id = `s_${ki}_${vi}`, t = v.type, d = v.def ?? (t === "sz" ? "" : 0);
    const help = v.help ? `<div class="note">${esc(v.help)}${v.min !== undefined ? ` · default ${esc(v.def)}` : ""}</div>` : "";
    let inp;
    if (t === "bool") inp = `<input type="checkbox" class="tg" id="${id}" ${d ? "checked" : ""}>`;
    else if (t === "sz") inp = `<input type="text" id="${id}" value="${esc(d)}">`;
    else if (t === "color") inp = `<input type="color" id="${id}" value="#${[0, 8, 16].map(s => ((d >> s) & 255).toString(16).padStart(2, "0")).join("")}">`;
    else if (t === "unknown") inp = `<span class="row"><select id="${id}_t"><option value="int">DWORD</option><option value="sz">Text</option><option value="float">Float</option><option value="skip" selected>skip</option></select><input type="text" id="${id}" placeholder="value" style="width:110px"></span>`;
    else inp = `<span class="row"><input type="range" id="${id}_r" min="${v.min}" max="${v.max}" step="${v.step || 1}" value="${d}"><input type="number" id="${id}" min="${v.min}" max="${v.max}" step="${v.step || 1}" value="${d}" style="width:92px"></span>`;
    return `<label class="setf"><span class="sname mono">${esc(v.name)} <span class="note">${t === "unknown" ? "" : t === "sz" ? "text" : t === "color" ? "colour" : t}</span></span>${inp}${help}</label>`;
  }
  function rows(reset) {
    const out = [];
    A.settings.keys.forEach((k, ki) => k.values.forEach((v, vi) => {
      const id = `s_${ki}_${vi}`, el = document.getElementById(id); if (!el) return;
      let type = v.type, value;
      if (type === "unknown") { type = document.getElementById(id + "_t").value; if (type === "skip") return; value = el.value; if (value === "") return; }
      else if (type === "bool") value = el.checked ? 1 : 0;
      else if (type === "color") { const h = el.value.slice(1); value = parseInt(h.slice(4, 6) + h.slice(2, 4) + h.slice(0, 2), 16); type = "int"; }   // COLORREF = 0x00BBGGRR
      else if (type === "sz") value = el.value;
      else value = type === "float" ? parseFloat(el.value) : parseInt(el.value, 10);
      if (type === "int" && v.min !== undefined) value = Math.min(v.max, Math.max(v.min, value || 0));
      out.push({ key: k.key, name: v.name, type: reset ? "delete" : type, value });
    }));
    return out;
  }
  function regText(reset) {
    const r = rows(reset), keys = [...new Set(r.map(x => x.key))];
    return keys.map((k, i) => INSPECT.regFile(k, r.filter(x => x.key === k)).split("\r\n").slice(i ? 2 : 0).join("\r\n")).join("\r\n");
  }
  function updReg(e) {
    if (e && e.target.id.endsWith("_r")) document.getElementById(e.target.id.slice(0, -2)).value = e.target.value;
    else if (e && e.target.type === "number" && document.getElementById(e.target.id + "_r")) document.getElementById(e.target.id + "_r").value = e.target.value;
    const p = $("#regPre"); if (p) p.textContent = regText();
  }
  const fileBase = () => file.name.replace(/\.[^.]+$/, "");

  // ---------------------------------------------------------------- resources
  async function renderResources() {
    const list = A.res.filter(r => r.type !== 3);   // icon images are shown through their group
    const cards = await Promise.all(list.map(async (r, i) => {
      const data = PE.resData(A.pe, r);
      let prev = "";
      if (r.type === 14) { const ic = A.icons.find(x => x.name === r.name); if (ic) prev = `<img src="${url(ic.blob)}" class="pix">`; }
      else if (r.img) { try { const im = await imageOf(r, data); prev = `<img src="${url(im.blob)}">`; r._dims = im.w ? `${im.w}×${im.h}` : ""; } catch (e) { prev = `<div class="note">can't preview</div>`; } }
      else if (r.type === 16) prev = `<pre class="mini">${esc(Object.entries(A.ver).map(([k, v]) => `${k}: ${v}`).join("\n"))}</pre>`;
      else if (r.ext === "xml" || r.ext === "txt") prev = `<pre class="mini">${esc(new TextDecoder().decode(data.subarray(0, 600)))}</pre>`;
      else if (r.type === 6) prev = `<pre class="mini">${esc(A.strings.filter(s => Math.floor(s.id / 16) + 1 === r.name).map(s => `${s.id}: ${s.text}`).join("\n"))}</pre>`;
      else prev = `<div class="hexd mono">${[...data.subarray(0, 48)].map(x => x.toString(16).padStart(2, "0")).join(" ")}</div>`;
      const canReplace = r.type !== 14 && r.type !== 16 && r.typeName !== "MUI";
      return `<div class="rcard" data-i="${i}"><div class="rprev">${prev}</div>
        <div class="rmeta"><b class="mono">${esc(resLabel(r))}</b> <span class="note">lang ${r.lang}</span><br><span class="note">${esc(r.kind)} · ${kb(r.size)}${r._dims ? " · " + r._dims : ""}</span>
        <div class="rstat note" id="rs${i}"></div>
        <div class="row" style="margin-top:6px"><button data-dl="${i}">Download</button>${canReplace ? `<button data-rp="${i}">Replace…</button>` : ""}</div></div></div>`;
    }));
    $("#iRes").innerHTML = `<h2>🖼️ Resources <span class="pill">${list.length}</span></h2>
      <p class="note">Built into the program. Replace an image and it's converted to the original format${list.some(r => r.img) ? " (and resized to match unless you untick it)" : ""}.</p>
      <label class="note row" style="margin:6px 0 10px"><input type="checkbox" id="keepSize" checked> keep original image size</label>
      <div class="rgrid">${cards.join("") || '<span class="note">No resources.</span>'}</div><input type="file" id="rpFile" hidden>`;
    let target = null;
    $("#iRes").onclick = async e => {
      const dl = e.target.dataset.dl, rp = e.target.dataset.rp;
      if (dl !== undefined) {
        const r = list[+dl];
        if (r.type === 14) { const ic = A.icons.find(x => x.name === r.name); return save(`icon_${r.name}.ico`, ic.blob); }
        const data = repl.get(r.entryOff) || PE.resData(A.pe, r);
        if (r.img === "dib") return save(resFile(r), PE.dibToBmp(data));
        return save(resFile(r), data);
      }
      if (rp !== undefined) { target = list[+rp]; $("#rpFile").accept = target.img ? "image/*" : ""; $("#rpFile").click(); }
      const un = e.target.dataset.undo;
      if (un !== undefined) { const r = list[+un]; repl.delete(r.entryOff); $(`#rs${un}`).innerHTML = ""; renderBuild(); }
    };
    $("#rpFile").onchange = async e => {
      const f = e.target.files[0]; e.target.value = ""; if (!f || !target) return;
      const i = list.indexOf(target), st = $(`#rs${i}`);
      try {
        st.textContent = "Converting…";
        const data = await convert(target, PE.resData(A.pe, target), f, $("#keepSize").checked);
        repl.set(target.entryOff, data);
        const im = target.img ? await imageOf(target, data) : null;
        if (im) document.querySelector(`.rcard[data-i="${i}"] .rprev`).innerHTML = `<img src="${url(im.blob)}">`;
        st.innerHTML = `<span class="good">✓ replaced</span> with ${esc(f.name)} → ${kb(data.length)} ${target.img ? "(" + target.kind.replace(" image", "") + ")" : "(raw)"} <a href="#" data-undo="${i}">undo</a>`;
      } catch (err) { st.innerHTML = `<span class="bad">${esc(err.message)}</span>`; }
      renderBuild();
    };
  }

  // ---------------------------------------------------------------- embedded
  async function renderEmbedded() {
    const E = A.embedded, b = A.pe.b;
    const items = await Promise.all(E.map(async (f, i) => {
      let prev = "";
      if (/png|jpg|gif/.test(f.ext)) prev = `<img src="${url(new Blob([b.subarray(f.off, f.off + f.size)], { type: "image/" + (f.ext === "jpg" ? "jpeg" : f.ext) }))}">`;
      else if (f.ext === "vert" || f.ext === "frag") prev = `<pre class="mini">${esc(new TextDecoder().decode(b.subarray(f.off, f.off + Math.min(f.size, 500))))}</pre>`;
      return `<tr><td>${prev ? `<div class="eprev">${prev}</div>` : ""}</td><td>${esc(f.kind)}</td><td class="mono">${INSPECT.hex(f.off)}</td><td>${kb(f.size)}</td><td><button data-e="${i}">Download</button></td></tr>`;
    }));
    $("#iEmb").innerHTML = `<h2>📦 Embedded files <span class="pill">${E.length}</span></h2>
      <p class="note">Found by scanning the raw bytes for file signatures (PNG, JPEG, GIF, ZIP, SWF, WAV/AVI, MIDI, D3D shaders, GLSL source). Resources above aren't repeated.</p>
      ${E.length ? `<div class="scroll"><table class="etab"><thead><tr><th></th><th>What</th><th>Offset</th><th>Size</th><th></th></tr></thead><tbody>${items.join("")}</tbody></table></div>` : '<p class="note">Nothing extra found.</p>'}`;
    $("#iEmb").onclick = async e => {
      const i = e.target.dataset.e; if (i === undefined) return;
      const f = E[+i], data = f.ext === "swf" ? await INSPECT.swfBytes(b, f) : b.subarray(f.off, f.off + f.size);
      save(`${f.ext === "vert" || f.ext === "frag" ? "shader" : "embedded"}_${f.off.toString(16)}.${f.ext}`, data);
    };
  }

  // ---------------------------------------------------------------- strings
  function renderStrings() {
    const all = A.str.wide.map(s => ({ ...s, enc: "UTF-16" })).concat(A.str.ascii.map(s => ({ ...s, enc: "ASCII" }))).sort((a, b) => a.off - b.off);
    $("#iStr").innerHTML = `<h2>🔤 Strings <span class="pill">${all.length}</span></h2>
      <div class="row"><input type="search" id="sq" placeholder="Filter… try: Software, .png, http, %"></div><pre id="sOut" class="strs"></pre>`;
    const draw = () => {
      const q = $("#sq").value.toLowerCase(), m = all.filter(s => s.text.length >= 6 && /[A-Za-z]{4}/.test(s.text) && s.text.toLowerCase().includes(q)).slice(0, 400);
      $("#sOut").textContent = m.map(s => `${s.off.toString(16).padStart(8, "0")}  ${s.enc === "UTF-16" ? "W" : "A"}  ${s.text}`).join("\n") || "(no matches)";
    };
    $("#sq").oninput = draw; draw();
  }

  // ---------------------------------------------------------------- build / export
  function renderBuild() {
    const n = repl.size;
    $("#iBuild").innerHTML = `<h2>🛠️ Build & export</h2>
      <div class="row"><button class="pri" id="bScr" ${n ? "" : "disabled"}>Build modified .scr${n ? ` (${n} change${n > 1 ? "s" : ""})` : ""}</button><button id="bZip">Export everything (.zip)</button></div>
      <div id="bOut" class="note" style="margin-top:8px">${n ? "" : "Replace a resource above to enable building."}</div>`;
    $("#bScr").onclick = async () => {
      try {
        const { bytes, notes } = PE.rebuild(A.pe, repl);
        const back = PE.parse(bytes);   // sanity check: re-read and confirm every replacement landed
        const ok = [...repl].every(([eo, d]) => { const r = back.resources.find(x => x.entryOff === eo); const got = PE.resData(back, r); return got.length === d.length && got.every((v, i) => v === d[i]); });
        if (!ok) throw new Error("self-check failed");
        await save(fileBase() + "_modified.scr", bytes);
        $("#bOut").innerHTML = `<span class="good">✓ Built and re-checked.</span> ${notes.map(esc).join(" ")}`;
      } catch (e) { $("#bOut").innerHTML = `<span class="bad">${esc(e.message)}</span>`; }
    };
    $("#bZip").onclick = async () => {
      $("#bOut").textContent = "Packing…";
      const files = [], b = A.pe.b;
      for (const r of A.res) {
        const d = PE.resData(A.pe, r);
        if (r.type === 3) continue;
        if (r.type === 14) { const ic = A.icons.find(x => x.name === r.name); files.push({ name: `resources/icon_${r.name}.ico`, data: ic.blob }); continue; }
        files.push({ name: "resources/" + resFile(r), data: r.img === "dib" ? PE.dibToBmp(d) : d });
        if (r.img === "tga") files.push({ name: `resources/${r.typeName}_${r.name}.png`, data: await toPng(INSPECT.tga.decode(d)) });
      }
      for (const f of A.embedded) files.push({ name: `embedded/${f.off.toString(16)}.${f.ext}`, data: f.ext === "swf" ? await INSPECT.swfBytes(b, f) : b.slice(f.off, f.off + f.size) });
      if (A.settings.keys.length) files.push({ name: "settings.reg", data: regText() });
      files.push({ name: "strings.txt", data: A.str.wide.map(s => "W " + s.text).concat(A.str.ascii.map(s => "A " + s.text)).join("\n") });
      files.push({ name: "report.json", data: JSON.stringify({ file: file.name, sha256: A.sha, version: A.ver, cpu: A.pe.machineName, tags: A.tags,
        imports: A.pe.imports.map(i => ({ dll: i.dll, functions: i.funcs })), sections: A.pe.sections.map(({ hdr, ...s }) => s),
        resources: A.res.map(r => ({ type: r.typeName, name: r.name, lang: r.lang, size: r.size, kind: r.kind })),
        embedded: A.embedded.map(e => ({ kind: e.kind, offset: e.off, size: e.size })), settings: A.settings.keys }, null, 2) });
      await save(fileBase() + "_extracted.zip", await INSPECT.zip(files));
      $("#bOut").innerHTML = `<span class="good">✓ ${files.length} files exported.</span>`;
    };
  }
  return { open };
})();

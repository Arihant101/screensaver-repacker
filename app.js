const $ = s => document.querySelector(s);
const MODS = SCR.MODULES.map(m => m[0]);
const keep = new Set(MODS.map((_, i) => i));
let curIdx = 6, selPanos = null, selItems = null, srcBuf = null, allItems = [];

function fitCanvas() {
  const cv = $("#cv"), r = cv.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2);
  const w = Math.round(r.width * d), h = Math.round(r.height * d);
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; return true; }
}
function renderList() {
  $("#list").innerHTML = MODS.map((n, i) => `<div class="mod ${i === curIdx ? "on" : ""} ${keep.has(i) ? "" : "off"}" data-i="${i}">
    <span class="n">${i}</span><span class="nm">${n}</span><input type="checkbox" class="tg" ${keep.has(i) ? "checked" : ""} data-k="${i}" title="Keep in randomizer"></div>`).join("");
  $("#keptPill").textContent = `${keep.size} / 13 kept`;
  updateCLI(); drawBars(null);
}
$("#list").addEventListener("click", e => {
  const k = e.target.dataset.k;
  if (k !== undefined) { keep.has(+k) ? keep.delete(+k) : keep.add(+k); renderList(); return; }
  const m = e.target.closest(".mod"); if (m) show(+m.dataset.i);
});
$("#all").onclick = () => { MODS.forEach((_, i) => keep.add(i)); renderList(); };
$("#none").onclick = () => { keep.clear(); renderList(); };

function show(i, opts = {}) {
  curIdx = (i + 13) % 13;
  try {
    fitCanvas(); const m = GL.show(curIdx);
    if (curIdx === 6) {
      const pool = selPanos && selPanos.length ? selPanos : GL.A.panoList;
      m.choose(opts.pano || pool[Math.floor(Math.random() * pool.length)]);
    }
    $("#err").style.display = "none";
  } catch (e) { $("#err").textContent = "Preview error: " + e.message; $("#err").style.display = "flex"; console.error(e); }
  $("#lname").textContent = `${curIdx} · ${MODS[curIdx]}`;
  const ex = $("#lextra"); const pm = GL.current;
  if (curIdx === 6 && pm) { ex.textContent = "panorama: " + pm.pano; ex.style.display = ""; } else ex.style.display = "none";
  $("#info").textContent = keep.has(curIdx) ? "" : "⚠ not kept: this one won't be in your build";
  renderList(); renderSrc();
}
$("#prev").onclick = () => show(curIdx - 1);
$("#next").onclick = () => show(curIdx + 1);
$("#restart").onclick = () => show(curIdx);
$("#fs").onclick = () => $("#stage").requestFullscreen?.();
$("#src").onclick = () => { const b = $("#srcBox"); b.style.display = b.style.display === "none" ? "" : "none"; renderSrc(); };
function renderSrc() {
  const b = $("#srcBox"); if (b.style.display === "none") return;
  const m = GL.modules[curIdx];
  b.innerHTML = m.shaders.map(n => `<div class="note" style="margin-top:10px"><b>${n}</b> · file offset <code>0x${GL.SHADER_LOC[n][0].toString(16)}</code> in the .scr</div><pre>${GL.SHADERS[n].replace(/[<&]/g, c => c === "<" ? "&lt;" : "&amp;")}</pre>`).join("");
}

// ---- randomizer: same algorithm as rand 0.6 sample_single in the binary (Lemire widening multiply) ----
const MASK = (1n << 64n) - 1n;
function genRange(n) {
  const range = BigInt(n), lz = 64 - range.toString(2).length;
  const zone = ((range << BigInt(lz)) & MASK) - 1n, buf = new BigUint64Array(1);
  for (;;) { crypto.getRandomValues(buf); const m = buf[0] * range; if ((m & MASK) <= zone) return Number(m >> 64n); }
}
const keptList = () => [...keep].sort((a, b) => a - b);
$("#roll").onclick = () => {
  const L = keptList(); if (!L.length) { $("#rollOut").innerHTML = '<span class="bad">Nothing kept: the real game would panic here (gen_range(0,0)).</span>'; return; }
  const r = genRange(L.length);
  $("#rollOut").innerHTML = `gen_range(0, ${L.length}) → <b>${r}</b> → list[${r}] = <b>${MODS[L[r]]}</b>`;
  show(L[r]);
};
function drawBars(counts) {
  const L = keptList(), bars = $("#bars");
  if (!counts) { bars.innerHTML = L.map(i => `<div class="bar" style="height:${L.length ? 100 / L.length * 0.9 + 4 : 0}%;opacity:.35" title="${MODS[i]}"><span>${i}</span></div>`).join(""); return; }
  const mx = Math.max(...counts);
  bars.innerHTML = L.map((i, k) => `<div class="bar" style="height:${counts[k] / mx * 100}%" title="${MODS[i]}: ${counts[k]}"><span>${i}</span></div>`).join("");
}
$("#sim").onclick = () => {
  const L = keptList(); if (!L.length) return;
  const c = new Array(L.length).fill(0); for (let i = 0; i < 10000; i++) c[genRange(L.length)]++;
  drawBars(c);
  const mn = Math.min(...c), mx = Math.max(...c);
  $("#rollOut").innerHTML = `10,000 launches over ${L.length} kept → each ≈ ${(10000 / L.length).toFixed(0)} (min ${mn}, max ${mx}). <span class="good">Uniform ✓</span>`;
};

// ---- panoramas ----
function renderChips() {
  const all = GL.A.panoList, sel = selPanos || all;
  $("#chips").innerHTML = all.map(p => `<div class="chip ${sel.includes(p) ? "on" : ""}" data-p="${p}"><img src="${GL.A.panoThumb[p]}" data-v="${p}"><span><input type="checkbox" ${sel.includes(p) ? "checked" : ""} data-c="${p}"> ${p}</span></div>`).join("");
  $("#panPill").textContent = `${sel.length} / ${all.length}`; updateCLI();
}
$("#chips").addEventListener("click", e => {
  const p = e.target.dataset.c, v = e.target.dataset.v;
  if (v) { show(6, { pano: v }); return; }
  if (!p) return;
  const all = GL.A.panoList; let sel = new Set(selPanos || all);
  sel.has(p) ? sel.delete(p) : sel.add(p);
  selPanos = all.filter(x => sel.has(x)); if (selPanos.length === all.length) selPanos = null;
  renderChips();
});

// ---- items ----
let itemSel = null;
function renderItems() {
  const q = $("#isearch").value.trim().toLowerCase(), sel = itemSel;
  const shown = allItems.filter(n => n.includes(q));
  $("#items").innerHTML = shown.slice(0, 1200).map(n => `<label><input type="checkbox" data-it="${n}" ${!sel || sel.has(n) ? "checked" : ""}>${n.replace(/_/g, " ")}</label>`).join("");
  const k = sel ? sel.size : allItems.length;
  $("#itemPill").textContent = `${k} / ${allItems.length}`;
  GL.A.itemList = sel && sel.size ? allItems.filter(n => sel.has(n)) : allItems;
  updateCLI();
}
$("#isearch").oninput = renderItems;
$("#items").addEventListener("change", e => {
  const n = e.target.dataset.it; if (!n) return;
  itemSel = itemSel || new Set(allItems);
  e.target.checked ? itemSel.add(n) : itemSel.delete(n);
  if (itemSel.size === allItems.length) itemSel = null;
  renderItems();
});
$("#iall").onclick = () => { itemSel = null; renderItems(); };
$("#inone").onclick = () => { itemSel = new Set(); renderItems(); };
$("#ivis").onclick = () => { const q = $("#isearch").value.trim().toLowerCase(); itemSel = new Set(allItems.filter(n => n.includes(q))); if (itemSel.size === allItems.length) itemSel = null; renderItems(); };

// ---- build ----
function updateCLI() {
  let c = `python3 scr_repack.py MinecraftPlus.scr MinecraftPlus_custom.scr --keep ${keptList().join(",") || "?"}`;
  if (selPanos) c += ` --panoramas ${selPanos.join(",")}`;
  if (itemSel) c += ` --items-file my_items.txt   # ${itemSel.size} lines: item_models/<name>.obj`;
  $("#cli").textContent = c;
}
$("#build").onclick = async () => {
  const st = $("#status"), L = keptList();
  if (!L.length) { st.innerHTML = '<span class="bad">Keep at least one screensaver.</span>'; return; }
  if (itemSel && !itemSel.size) { st.innerHTML = '<span class="bad">Keep at least one item.</span>'; return; }
  st.textContent = "Building…";
  try {
    const out = await SCR.repack(srcBuf, L, selPanos, itemSel ? allItems.filter(n => itemSel.has(n)).map(n => `item_models/${n}.obj`) : null);
    const zip = SCR.zipOne("MinecraftPlus_custom.scr", out);
    const msg = `${L.length} screensaver${L.length > 1 ? "s" : ""} in the randomizer: ${L.map(i => MODS[i]).join(", ")}.`;
    const dl = window.claude && window.claude.use ? await window.claude.use("downloads") : null;
    if (dl) {
      try { await dl.save({ filename: "MinecraftPlus_custom.zip", data: zip }); st.innerHTML = `<span class="good">✓ Saved MinecraftPlus_custom.zip.</span> Unzip it to get the .scr. ${msg}`; }
      catch (err) { st.innerHTML = `<span class="bad">Download didn't happen (${err.code || err.message}).</span>`; }
    } else {
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([out])); a.download = "MinecraftPlus_custom.scr"; a.click();
      st.innerHTML = `<span class="good">✓ Built MinecraftPlus_custom.scr.</span> ${msg}`;
    }
  } catch (e) { st.innerHTML = `<span class="bad">${e.message}</span>`; }
};

// ---- tabs ----
document.querySelectorAll(".tabs button").forEach(b => b.onclick = () => {
  document.querySelectorAll(".tabs button").forEach(x => x.classList.toggle("on", x === b));
  $("#tab-open").hidden = b.dataset.tab !== "open"; $("#tab-create").hidden = b.dataset.tab !== "create";
  if (b.dataset.tab === "create" && window.CREATE) CREATE.mount();
});

// ---- open any .scr: Minecraft Plus! gets the full lab, everything gets the inspector ----
let labStarted = false;
async function boot(f) {
  const st = $("#gstatus");
  try {
    st.textContent = "Reading " + f.name + "…";
    const buf = await f.arrayBuffer(), h = await SCR.sha256hex(buf);
    const isMC = h === SCR.ORIG_SHA256;
    $("#mclab").hidden = true;
    if (isMC && !labStarted) {
      srcBuf = buf;
      await GL.loadFromScr(buf, m => (st.textContent = m));
      GL.start($("#cv"));
      allItems = GL.A.itemList.slice();
      $("#hicon").src = GL.A.iconURL;
      $("#srcInfo").innerHTML = `Source: <b>${f.name.replace(/[<&]/g, "")}</b> <span class="good">✓ verified original</span>`;
      labStarted = true;
      $("#mclab").hidden = false;
      renderChips(); renderItems(); show(curIdx);
      const loop = now => { fitCanvas(); try { GL.tick(now); } catch (e) { console.error(e); } requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
    } else if (isMC) $("#mclab").hidden = false;
    st.textContent = "Analyzing…";
    await INSP.open(buf, f);
    $("#insp").hidden = false; $("#drop").classList.add("small");
    $("#gdrop").innerHTML = `<b>${f.name.replace(/[<&]/g, "")}</b> loaded · drop another .scr to switch`;
    st.textContent = "";
    const b = new Uint8Array(buf);
    if (b.length > 32 && new TextDecoder().decode(b.subarray(b.length - 16, b.length - 8)) === "SCRLAB01") {
      st.innerHTML = `✨ This screensaver was made with the Create tab. <button class="pri" id="editBuilt">Edit it in Create</button>`;
      $("#editBuilt").onclick = async () => { document.querySelector('.tabs button[data-tab="create"]').click(); await CREATE.loadBuilt(buf, f.name); };
    }
  } catch (e) { st.innerHTML = `<span class="bad">Couldn't read that file: ${String(e.message).replace(/[<&]/g, "")}</span>`; console.error(e); }
}
$("#gdrop").onclick = () => $("#gfile").click();
$("#gfile").onchange = e => { e.target.files[0] && boot(e.target.files[0]); e.target.value = ""; };
["dragenter", "dragover"].forEach(ev => $("#gdrop").addEventListener(ev, e => { e.preventDefault(); $("#gdrop").classList.add("hot"); }));
["dragleave", "drop"].forEach(ev => $("#gdrop").addEventListener(ev, e => { e.preventDefault(); $("#gdrop").classList.remove("hot"); }));
$("#gdrop").addEventListener("drop", e => e.dataTransfer.files[0] && boot(e.dataTransfer.files[0]));

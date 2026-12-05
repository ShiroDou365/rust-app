const HISTORY_KEY = "qr_forge_history_v1";
const THEME_KEY = "qr_forge_theme";

// Unified Rust Engine Bridge:
// - Inside Android APK (Tauri v2): calls native ARM64 Rust via window.__TAURI__.core.invoke
// - Inside Web Browser (PWA): loads and calls Rust WebAssembly (./pkg/qr_forge_wasm.js)
const isTauri = () => Boolean(window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke);
let wasmMod = null;

async function initEngine() {
  if (isTauri()) {
    return "Rust Nativo · Android";
  }
  const mod = await import("./pkg/qr_forge_wasm.js");
  await mod.default();
  wasmMod = mod;
  return "Rust WASM · Offline";
}

async function generateQrSvg(content, ecLevel, fgColor, bgColor, size, style) {
  if (isTauri()) {
    return window.__TAURI__.core.invoke("generate_qr_svg", {
      content,
      ecLevel,
      fgColor,
      bgColor,
      size,
      style,
    });
  }
  return wasmMod.generate_qr_svg(content, ecLevel, fgColor, bgColor, size, style);
}

async function buildVcard(firstName, lastName, phone, email, org, website) {
  if (isTauri()) {
    return window.__TAURI__.core.invoke("build_vcard_payload", {
      firstName,
      lastName,
      phone,
      email,
      org,
      website,
    });
  }
  return wasmMod.build_vcard_payload(firstName, lastName, phone, email, org, website);
}

async function buildWhatsapp(phone, message) {
  if (isTauri()) {
    return window.__TAURI__.core.invoke("build_whatsapp_payload", { phone, message });
  }
  return wasmMod.build_whatsapp_payload(phone, message);
}

async function buildEmail(to, subject, body) {
  if (isTauri()) {
    return window.__TAURI__.core.invoke("build_email_payload", { to, subject, body });
  }
  return wasmMod.build_email_payload(to, subject, body);
}

const state = {
  engineReady: false,
  activeView: "create",
  qrType: "text",
  fg: "#0f172a",
  bg: "#ffffff",
  shape: "rounded",
  size: 512,
  ec: "M",
  currentPayload: "",
  currentSvg: "",
  history: [],
  deferredInstall: null,
  renderSeq: 0,
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

// --- Utilities ---
let toastTimer = null;
function showToast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2200);
}

function hexToLuminance(hex) {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return 0.5;
  const rgb = [0, 2, 4].map((i) => {
    const c = parseInt(clean.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function contrastRatio(hex1, hex2) {
  const l1 = hexToLuminance(hex1);
  const l2 = hexToLuminance(hex2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

async function getPayload() {
  if (!state.engineReady) return { payload: "", label: "" };
  switch (state.qrType) {
    case "text": {
      const val = $("#input-text").value.trim();
      return { payload: val, label: val.slice(0, 48) || "Texto / URL" };
    }
    case "vcard": {
      const first = $("#vc-first").value.trim();
      const last = $("#vc-last").value.trim();
      const phone = $("#vc-phone").value.trim();
      const email = $("#vc-email").value.trim();
      const org = $("#vc-org").value.trim();
      const url = $("#vc-url").value.trim();
      if (!first && !last && !phone && !email) {
        return { payload: "", label: "" };
      }
      const payload = await buildVcard(first, last, phone, email, org, url);
      const name = `${first} ${last}`.trim() || phone || email;
      return { payload, label: `Contacto: ${name}` };
    }
    case "whatsapp": {
      const phone = $("#wa-phone").value.trim();
      const message = $("#wa-message").value.trim();
      const payload = await buildWhatsapp(phone, message);
      return { payload, label: payload ? `WhatsApp: ${phone}` : "" };
    }
    case "email": {
      const to = $("#em-to").value.trim();
      const subject = $("#em-subject").value.trim();
      const body = $("#em-body").value.trim();
      const payload = await buildEmail(to, subject, body);
      return { payload, label: payload ? `Email: ${to}` : "" };
    }
    default:
      return { payload: "", label: "" };
  }
}

async function renderQR() {
  if (!state.engineReady) return;
  const seq = ++state.renderSeq;
  const preview = $("#qr-preview");
  const summary = $("#payload-summary");
  const warning = $("#contrast-warning");
  const buttons = [$("#btn-png"), $("#btn-svg"), $("#btn-share"), $("#btn-save")];

  const { payload, label } = await getPayload();
  if (seq !== state.renderSeq) return;
  state.currentPayload = payload;

  const ratio = contrastRatio(state.fg, state.bg);
  warning.classList.toggle("hidden", ratio >= 3.0);

  if (!payload) {
    state.currentSvg = "";
    preview.innerHTML = `<div class="qr-placeholder"><span>Completa los campos para generar tu código QR</span></div>`;
    summary.textContent = "Sin contenido";
    buttons.forEach((b) => (b.disabled = true));
    return;
  }

  try {
    const svg = await generateQrSvg(payload, state.ec, state.fg, state.bg, state.size, state.shape);
    if (seq !== state.renderSeq) return;
    state.currentSvg = svg;
    preview.innerHTML = svg;
    summary.textContent = label || payload;
    buttons.forEach((b) => (b.disabled = false));
  } catch (err) {
    if (seq !== state.renderSeq) return;
    state.currentSvg = "";
    preview.innerHTML = `<div class="qr-placeholder"><span>${String(err)}</span></div>`;
    summary.textContent = "Error al generar";
    buttons.forEach((b) => (b.disabled = true));
  }
}

// --- Export PNG / SVG / Share ---
function svgToPngBlob(svgString, size) {
  return new Promise((resolve, reject) => {
    const svgBlob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 0, 0, size, size);
      URL.revokeObjectURL(url);
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("No se pudo crear PNG"));
      }, "image/png");
    };
    img.onerror = (e) => {
      URL.revokeObjectURL(url);
      reject(e);
    };
    img.src = url;
  });
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function downloadPng(svg = state.currentSvg, size = state.size, name = "qr-forge") {
  if (!svg) return;
  try {
    const blob = await svgToPngBlob(svg, size);
    triggerDownload(blob, `${name}-${size}px.png`);
    showToast("PNG descargado");
  } catch {
    showToast("Error al exportar PNG");
  }
}

function downloadSvg() {
  if (!state.currentSvg) return;
  const blob = new Blob([state.currentSvg], { type: "image/svg+xml;charset=utf-8" });
  triggerDownload(blob, "qr-forge.svg");
  showToast("SVG descargado");
}

async function shareQr() {
  if (!state.currentSvg) return;
  try {
    const blob = await svgToPngBlob(state.currentSvg, state.size);
    const file = new File([blob], "qr-forge.png", { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        title: "Código QR — QR Forge",
        text: state.currentPayload,
        files: [file],
      });
      return;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(state.currentPayload);
      showToast("Contenido copiado al portapapeles");
      return;
    }
  } catch (err) {
    if (err && err.name === "AbortError") return;
  }
  downloadPng();
}

// --- History (localStorage) ---
function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    state.history = raw ? JSON.parse(raw) : [];
  } catch {
    state.history = [];
  }
  renderHistory();
}

function persistHistory() {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history.slice(0, 50)));
  renderHistory();
}

async function saveCurrentToHistory() {
  if (!state.currentPayload || !state.currentSvg) return;
  const { label } = await getPayload();
  const entry = {
    id: Date.now().toString(36),
    type: state.qrType,
    label: label || state.currentPayload.slice(0, 40),
    payload: state.currentPayload,
    fg: state.fg,
    bg: state.bg,
    shape: state.shape,
    ec: state.ec,
    size: state.size,
    createdAt: new Date().toLocaleString("es", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }),
  };
  state.history = [entry, ...state.history.filter((h) => h.payload !== entry.payload)];
  persistHistory();
  showToast("Guardado en el historial");
}

async function renderHistory() {
  const list = $("#history-list");
  const count = $("#history-count");
  const query = ($("#history-search")?.value || "").trim().toLowerCase();

  count.textContent = String(state.history.length);
  count.classList.toggle("hidden", state.history.length === 0);

  const filtered = state.history.filter(
    (item) =>
      !query ||
      item.label.toLowerCase().includes(query) ||
      item.payload.toLowerCase().includes(query)
  );

  if (filtered.length === 0) {
    list.innerHTML = `<div class="history-empty">${
      state.history.length === 0
        ? "Aún no has guardado códigos QR. Pulsa <strong>Guardar</strong> debajo de tu QR para conservarlo aquí."
        : "No hay resultados para tu búsqueda."
    }</div>`;
    return;
  }

  list.innerHTML = "";
  for (const item of filtered) {
    let thumbSvg = "";
    if (state.engineReady) {
      try {
        thumbSvg = await generateQrSvg(item.payload, item.ec, item.fg, item.bg, 128, item.shape);
      } catch {
        thumbSvg = "";
      }
    }

    const card = document.createElement("div");
    card.className = "history-item";
    card.innerHTML = `
      <div class="history-thumb">${thumbSvg}</div>
      <div class="history-info">
        <div class="history-title"></div>
        <div class="history-sub"></div>
      </div>
      <div class="history-actions">
        <button class="mini-btn" data-action="load">Abrir</button>
        <button class="mini-btn" data-action="png">PNG</button>
        <button class="mini-btn danger" data-action="del" aria-label="Eliminar">✕</button>
      </div>
    `;
    card.querySelector(".history-title").textContent = item.label;
    card.querySelector(".history-sub").textContent = `${item.type.toUpperCase()} · ${item.createdAt}`;

    card.querySelector('[data-action="load"]').addEventListener("click", () => {
      state.fg = item.fg;
      state.bg = item.bg;
      state.shape = item.shape;
      state.ec = item.ec;
      state.size = item.size;
      syncStyleControls();

      setQrType("text");
      $("#input-text").value = item.payload;
      setActiveView("create");
      renderQR();
      showToast("QR cargado");
    });

    card.querySelector('[data-action="png"]').addEventListener("click", async () => {
      if (!state.engineReady) return;
      const svg = await generateQrSvg(item.payload, item.ec, item.fg, item.bg, item.size, item.shape);
      downloadPng(svg, item.size, "qr-historial");
    });

    card.querySelector('[data-action="del"]').addEventListener("click", () => {
      state.history = state.history.filter((h) => h.id !== item.id);
      persistHistory();
      showToast("Eliminado");
    });

    list.appendChild(card);
  }
}

// --- Navigation & Controls ---
function setActiveView(view) {
  state.activeView = view;
  $$(".tab-view").forEach((el) => el.classList.toggle("active", el.id === `view-${view}`));
  $$(".nav-btn").forEach((el) => el.classList.toggle("active", el.dataset.view === view));
  $("#preview-card").classList.toggle("hidden", view === "history");
  if (view === "history") renderHistory();
}

function setQrType(type) {
  state.qrType = type;
  $$(".pill").forEach((p) => {
    const active = p.dataset.type === type;
    p.classList.toggle("active", active);
    p.setAttribute("aria-selected", String(active));
  });
  $$(".qr-form").forEach((f) => f.classList.toggle("active", f.dataset.form === type));
  renderQR();
}

function syncStyleControls() {
  $("#style-fg").value = state.fg;
  $("#style-fg-hex").textContent = state.fg.toUpperCase();
  $("#style-bg").value = state.bg;
  $("#style-bg-hex").textContent = state.bg.toUpperCase();
  $("#style-size").value = String(state.size);
  $("#style-size-label").textContent = `${state.size} × ${state.size} px`;
  $$("#style-shape .seg-btn").forEach((b) =>
    b.classList.toggle("active", b.dataset.value === state.shape)
  );
  $$("#style-ec .seg-btn").forEach((b) =>
    b.classList.toggle("active", b.dataset.value === state.ec)
  );
}

function initTheme() {
  const saved = localStorage.getItem(THEME_KEY) || "dark";
  applyTheme(saved);
  $("#theme-btn").addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    applyTheme(next);
    localStorage.setItem(THEME_KEY, next);
  });
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $("#theme-icon-sun").classList.toggle("hidden", theme === "light");
  $("#theme-icon-moon").classList.toggle("hidden", theme === "dark");
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "dark" ? "#0b0f19" : "#f1f5f9");
}

function bindEvents() {
  $$(".nav-btn").forEach((btn) =>
    btn.addEventListener("click", () => setActiveView(btn.dataset.view))
  );
  $$(".pill").forEach((btn) =>
    btn.addEventListener("click", () => setQrType(btn.dataset.type))
  );

  $$(".qr-form input, .qr-form textarea").forEach((el) =>
    el.addEventListener("input", renderQR)
  );

  $$("#color-presets .preset-btn").forEach((btn) =>
    btn.addEventListener("click", () => {
      $$("#color-presets .preset-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.fg = btn.dataset.fg;
      state.bg = btn.dataset.bg;
      syncStyleControls();
      renderQR();
    })
  );

  $("#style-fg").addEventListener("input", (e) => {
    state.fg = e.target.value;
    $("#style-fg-hex").textContent = state.fg.toUpperCase();
    renderQR();
  });

  $("#style-bg").addEventListener("input", (e) => {
    state.bg = e.target.value;
    $("#style-bg-hex").textContent = state.bg.toUpperCase();
    renderQR();
  });

  $$("#style-shape .seg-btn").forEach((btn) =>
    btn.addEventListener("click", () => {
      state.shape = btn.dataset.value;
      syncStyleControls();
      renderQR();
    })
  );

  $$("#style-ec .seg-btn").forEach((btn) =>
    btn.addEventListener("click", () => {
      state.ec = btn.dataset.value;
      syncStyleControls();
      renderQR();
    })
  );

  $("#style-size").addEventListener("input", (e) => {
    state.size = Number(e.target.value);
    $("#style-size-label").textContent = `${state.size} × ${state.size} px`;
    renderQR();
  });

  $("#btn-png").addEventListener("click", () => downloadPng());
  $("#btn-svg").addEventListener("click", downloadSvg);
  $("#btn-share").addEventListener("click", shareQr);
  $("#btn-save").addEventListener("click", saveCurrentToHistory);

  $("#history-search").addEventListener("input", renderHistory);
  $("#history-clear").addEventListener("click", () => {
    if (state.history.length === 0) return;
    state.history = [];
    persistHistory();
    showToast("Historial borrado");
  });

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    state.deferredInstall = e;
    $("#install-btn").classList.remove("hidden");
  });

  $("#install-btn").addEventListener("click", async () => {
    if (!state.deferredInstall) return;
    state.deferredInstall.prompt();
    await state.deferredInstall.userChoice;
    state.deferredInstall = null;
    $("#install-btn").classList.add("hidden");
  });
}

// --- Boot ---
async function boot() {
  initTheme();
  bindEvents();
  syncStyleControls();
  loadHistory();

  if (!isTauri() && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }

  try {
    const modeLabel = await initEngine();
    state.engineReady = true;
    $("#wasm-status").textContent = modeLabel;
    await renderQR();
    await renderHistory();
  } catch (err) {
    console.error("Error cargando motor Rust:", err);
    $("#wasm-status").textContent = "Error motor Rust";
    $("#qr-preview").innerHTML = `<div class="qr-placeholder"><span>No se pudo iniciar el motor Rust.</span></div>`;
  }
}

boot();

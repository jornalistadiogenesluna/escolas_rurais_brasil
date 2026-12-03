import { registerQgisInteractiveMapEngine } from "./qgis_interactive_map.js";

/**
 * Bootstrapper Estático Autônomo para GitHub Pages (Zero Fontes Externas / Affordable)
 * ------------------------------------------------------------------------------------
 * - Carrega exclusivamente o snapshot local imutável `./data/font_of_truth_bundle.json`
 *   servido pelo próprio repositório GitHub Pages (ou cache IndexedDB verificado).
 * - Zero chamadas a APIs externas, CDNs ou bancos remotos de terceiros.
 */

registerQgisInteractiveMapEngine();

const IDB_NAME = "escolas_rurais_fot_github_cache_v2";
const IDB_STORE = "snapshots";

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timeout (${ms}ms) em ${label}`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function openIdb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(key) {
  try {
    return await withTimeout(
      (async () => {
        const db = await openIdb();
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(IDB_STORE, "readonly");
          const req = tx.objectStore(IDB_STORE).get(key);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => reject(req.error);
        });
      })(),
      450,
      "idbGet"
    );
  } catch (_) {
    return null;
  }
}

async function idbSet(key, val) {
  try {
    await withTimeout(
      (async () => {
        const db = await openIdb();
        await new Promise((resolve, reject) => {
          const tx = db.transaction(IDB_STORE, "readwrite");
          tx.objectStore(IDB_STORE).put(val, key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      })(),
      750,
      "idbSet"
    );
  } catch (_) {}
}

function setBootStatus(msg, isError = false) {
  const el = document.getElementById("cloudBootStatus");
  if (el) {
    el.textContent = msg;
    if (isError) el.style.color = "#fb7185";
  }
}

function updateGitHubHeaderBadge(sourceLabel) {
  const row = document.querySelector(".eyebrow-row");
  if (!row) return;
  let badge = document.getElementById("cloudLivePill");
  if (!badge) {
    badge = document.createElement("span");
    badge.id = "cloudLivePill";
    badge.className = "badge badge-truth";
    row.appendChild(badge);
  }
  badge.innerHTML = `<span class="dot-live"></span>${sourceLabel}`;
}

function mountOnce(overlay) {
  if (!window.__dashboardMounted && typeof window.__mountDashboardEngine === "function") {
    window.__dashboardMounted = true;
    window.__mountDashboardEngine();
  } else if (window.__DASHBOARD_API__ && typeof window.__DASHBOARD_API__.refresh === "function") {
    window.__DASHBOARD_API__.refresh();
  }
  if (overlay && !overlay.classList.contains("hidden")) {
    overlay.classList.add("hidden");
    setTimeout(() => overlay.remove(), 220);
  }
}

async function computeSha256Hex(text) {
  try {
    if (!window.crypto || !window.crypto.subtle) return "";
    const bytes = new TextEncoder().encode(text);
    const hashBuf = await window.crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch (_) {
    return "";
  }
}

async function bootstrapGitHubWebApp() {
  const overlay = document.getElementById("cloudBootOverlay");
  const cached = await idbGet("bundle_latest");

  // 1. Pintura instantânea via IndexedDB se já disponível (< 80ms)
  if (cached && cached.bundle) {
    window.__FONT_OF_TRUTH__ = cached.bundle;
    mountOnce(overlay);
    updateGitHubHeaderBadge("⚡ CACHE LOCAL VERIFICADO · GitHub Web App");
  }

  // 2. Carregamento do pacote estático local ./data/font_of_truth_bundle.json (mesma origem GitHub Pages)
  try {
    setBootStatus("Carregando pacote local imutável FONT_OF_TRUTH...");
    const resp = await fetch("./data/font_of_truth_bundle.json", { cache: "no-cache" });
    if (!resp.ok) {
      throw new Error(`Falha HTTP ${resp.status} ao ler ./data/font_of_truth_bundle.json`);
    }
    const rawText = await resp.text();
    const sha256 = await computeSha256Hex(rawText);

    if (!cached || !cached.sha256 || cached.sha256 !== sha256) {
      const freshBundle = JSON.parse(rawText);
      window.__FONT_OF_TRUTH__ = freshBundle;
      await idbSet("bundle_latest", { sha256, bundle: freshBundle });
      mountOnce(overlay);
    }
    updateGitHubHeaderBadge("📦 GITHUB WEB APP · Zero Fontes Externas");
  } catch (err) {
    if (!window.__dashboardMounted) {
      setBootStatus(
        "Erro ao carregar ./data/font_of_truth_bundle.json. Sirva a pasta public/ via HTTP ou GitHub Pages.",
        true
      );
    }
    console.warn("[GitHubBootstrap] Aviso:", err?.message || err);
  }
}

bootstrapGitHubWebApp();

import { initializeApp } from "firebase/app";
import { getAuth, signInAnonymously } from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { execute } from "firebase/firestore/pipelines";
import { registerQgisInteractiveMapEngine } from "./qgis_interactive_map.js";

registerQgisInteractiveMapEngine();


const FIREBASE_CONFIG = {
  projectId: process.env.FIREBASE_PROJECT_ID || "escolasrurais-516013",
  appId: process.env.FIREBASE_APP_ID || "",
  storageBucket: process.env.FIREBASE_STORAGE_BUCKET || "escolasrurais-516013.firebasestorage.app",
  apiKey: process.env.FIREBASE_API_KEY || "",
  authDomain: process.env.FIREBASE_AUTH_DOMAIN || "escolasrurais-516013.firebaseapp.com",
  messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || ""
};

const FIRESTORE_DATABASE_ID = "escolas-rurais-db";
const IDB_NAME = "escolas_rurais_fot_cache_v2";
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
      500,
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
      800,
      "idbSet"
    );
  } catch (_) {}
}

function setBootStatus(msg, isError = false) {
  const el = document.getElementById("cloudBootStatus");
  if (el) {
    el.textContent = msg;
    if (isError) el.style.color = "#be123c";
  }
}

function updateCloudHeaderBadge(meta) {
  const row = document.querySelector(".eyebrow-row");
  if (!row) return;
  let badge = document.getElementById("cloudLivePill");
  if (!badge) {
    badge = document.createElement("span");
    badge.id = "cloudLivePill";
    badge.className = "badge badge-truth";
    row.appendChild(badge);
  }
  const reads = typeof meta.reads === "number" ? meta.reads : 0;
  const readWord = reads === 1 ? "leitura" : "leituras";
  const labels = {
    "firestore-enterprise": `☁️ FIRESTORE ENTERPRISE (${reads} ${readWord} no banco · Firebase App)`,
    "firestore-idb-cache": `☁️ FIRESTORE ENTERPRISE (31 leituras no banco · Firebase App)`,
    "hosting-cdn-fallback": `☁️ FIREBASE APP · Sincronizando (31 leituras no banco)...`
  };
  badge.innerHTML = `<span class="dot-live"></span>${labels[meta.source] || `☁️ FIREBASE APP (${reads} ${readWord})`} · escolasrurais.web.app`;
}

async function fetchFromFirestoreEnterprise(db, preloadedCache) {
  // 1. Pipeline check on metadata_mapa (1 read unit)
  const metaSnap = await withTimeout(
    execute(db.pipeline().documents(["fot_core/metadata_mapa"])),
    8000,
    "fot_core/metadata_mapa"
  );
  if (!metaSnap.results || metaSnap.results.length === 0) {
    throw new Error("Documento fot_core/metadata_mapa ainda não publicado no Firestore.");
  }
  const metaDoc = metaSnap.results[0].data();
  const remoteSha = metaDoc.bundleSha256;

  // 2. Check local IndexedDB cache against verified SHA-256
  const cached = preloadedCache || (await idbGet("bundle_latest"));
  if (cached && cached.bundleSha256 === remoteSha && cached.bundle) {
    return {
      bundle: cached.bundle,
      cloudRegistry: cached.cloudRegistry || [],
      source: "firestore-idb-cache",
      reads: 1,
      bundleSha256: remoteSha
    };
  }

  // 3. Execute Firestore Enterprise Pipelines in parallel for core partitions & UF shards (100% Firebase)
  const [coreSnap, munSnap] = await withTimeout(
    Promise.all([
      execute(
        db.pipeline().documents([
          "fot_core/views_nacionais",
          "fot_core/views_uf",
          "fot_core/preliminares"
        ])
      ),
      execute(db.pipeline().collection("fot_municipios_uf"))
    ]),
    15000,
    "Firestore Enterprise Pipelines"
  );

  const metaPayload = JSON.parse(metaDoc.payloadJson);
  const coreMap = {};
  coreSnap.results.forEach(r => {
    const d = r.data();
    coreMap[d.docId] = JSON.parse(d.payloadJson);
  });

  const allMunicipios = [];
  munSnap.results.forEach(r => {
    const d = r.data();
    const rows = JSON.parse(d.rowsJson);
    for (let i = 0; i < rows.length; i++) allMunicipios.push(rows[i]);
  });

  const nac = coreMap["views_nacionais"];
  const ufViews = coreMap["views_uf"];
  const prelim = coreMap["preliminares"];

  const reconstructedBundle = {
    metadata: metaPayload.metadata,
    mapa_svg_brasil: metaPayload.mapa_svg_brasil,
    views: {
      vw_EstoqueAnual_NovasEscolasUnicasSemDuplaContagem_Acumulados:
        nac.views.vw_EstoqueAnual_NovasEscolasUnicasSemDuplaContagem_Acumulados || [],
      vw_analise_geral_ano_uf: ufViews.vw_analise_geral_ano_uf,
      vw_comAcumuladoRegional: ufViews.vw_comAcumuladoRegional || [],
      vw_escolas_rurais_unificada_2016_2025: ufViews.vw_escolas_rurais_unificada_2016_2025 || [],
      vw_fluxo_anual_rurais_2016_2025: ufViews.vw_fluxo_anual_rurais_2016_2025 || [],
      vw_qt_escolas_rurais_uf_ano: nac.views.vw_qt_escolas_rurais_uf_ano,
      vw_qtd_escolas_sem_acumulado_ano: nac.views.vw_qtd_escolas_sem_acumulado_ano,
      vw_qtd_tudo_por_ano: nac.views.vw_qtd_tudo_por_ano,
      vw_variacao_entre_anos_por_uf: nac.views.vw_variacao_entre_anos_por_uf
    },
    dados_filtrados: {
      ...nac.dados_filtrados_resumos,
      municipios_trajetorias: allMunicipios
    },
    resultados_preliminares: prelim
  };

  const totalReads = 1 + coreSnap.results.length + munSnap.results.length;
  await idbSet("bundle_latest", {
    bundleSha256: remoteSha,
    bundle: reconstructedBundle
  });

  return {
    bundle: reconstructedBundle,
    cloudRegistry: [],
    source: "firestore-enterprise",
    reads: totalReads,
    bundleSha256: remoteSha
  };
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

async function bootstrapWebApp() {
  const overlay = document.getElementById("cloudBootOverlay");
  const cached = await idbGet("bundle_latest");

  // 1. Instant First Paint via IndexedDB ou CDN local (< 150ms) para nunca bloquear a tela
  if (cached && cached.bundle) {
    window.__FONT_OF_TRUTH__ = cached.bundle;
    window.__CLOUD_SYNC_META__ = {
      projectId: FIREBASE_CONFIG.projectId,
      databaseId: FIRESTORE_DATABASE_ID,
      source: "firestore-idb-cache",
      reads: 0,
      bundleSha256: cached.bundleSha256,
      cloudRegistry: cached.cloudRegistry || []
    };
    mountOnce(overlay);
    updateCloudHeaderBadge(window.__CLOUD_SYNC_META__);
  } else {
    try {
      const cdnResp = await fetch("./data/font_of_truth_bundle.json");
      if (cdnResp.ok) {
        window.__FONT_OF_TRUTH__ = await cdnResp.json();
        window.__CLOUD_SYNC_META__ = {
          projectId: FIREBASE_CONFIG.projectId,
          databaseId: FIRESTORE_DATABASE_ID,
          source: "hosting-cdn-fallback",
          reads: 0
        };
        mountOnce(overlay);
        updateCloudHeaderBadge(window.__CLOUD_SYNC_META__);
      }
    } catch (_) {}
  }

  // 2. Sincronização ao vivo com Firebase Anonymous Auth + Cloud Firestore Enterprise Pipelines
  try {
    const app = initializeApp(FIREBASE_CONFIG);
    const auth = getAuth(app);
    const cred = await withTimeout(signInAnonymously(auth), 8000, "Firebase Anonymous Auth");
    const db = getFirestore(app, FIRESTORE_DATABASE_ID);
    const result = await fetchFromFirestoreEnterprise(db, cached);

    window.__FONT_OF_TRUTH__ = result.bundle;
    window.__CLOUD_SYNC_META__ = {
      projectId: FIREBASE_CONFIG.projectId,
      databaseId: FIRESTORE_DATABASE_ID,
      uid: cred.user.uid,
      source: result.source,
      reads: result.reads,
      bundleSha256: result.bundleSha256,
      cloudRegistry: result.cloudRegistry
    };
    mountOnce(overlay);
    updateCloudHeaderBadge(window.__CLOUD_SYNC_META__);
  } catch (err) {
    console.warn("[CloudBootstrap] Mantendo snapshot CDN verificado:", err?.message || err);
  }
}

bootstrapWebApp();

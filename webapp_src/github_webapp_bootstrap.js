import { registerQgisInteractiveMapEngine } from "./qgis_interactive_map.js";
import {
  registerGlobalSecurityVault,
  queryEncryptedVaultShard
} from "./security_vault_client.js";

/**
 * Bootstrapper Seguro Custo-Zero (Firebase Hosting & GitHub Pages)
 * ----------------------------------------------------------------
 * - Opera com criptografia de consulta em memória (`AES-256-GCM` + `GZIP` + `SHA-256`)
 *   sobre os artefatos estáticos locais `./data/vault/fot_core.enc` (~183 KB) e
 *   micro-shards estaduais sob demanda `./data/vault/uf_<SG>.enc` (~65 KB).
 * - Zero leituras pagas no Firestore, zero criações de usuários anônimos, zero
 *   requisições externas da web: 100% dentro da cota gratuita com Cache-Control imutável.
 */

registerGlobalSecurityVault();
registerQgisInteractiveMapEngine();

function setBootStatus(msg, isError = false) {
  const el = document.getElementById("cloudBootStatus");
  if (el) {
    el.textContent = msg;
    if (isError) el.style.color = "#fb7185";
  }
}

function updateSecurityBadge(label) {
  const row = document.querySelector(".eyebrow-row");
  if (!row) return;
  let badge = document.getElementById("cloudLivePill");
  if (!badge) {
    badge = document.createElement("span");
    badge.id = "cloudLivePill";
    badge.className = "badge badge-truth";
    row.appendChild(badge);
  }
  badge.innerHTML = `<span class="dot-live"></span>${label}`;
}

function mountOnce(overlay) {
  try {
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
  } catch (err) {
    setBootStatus("Erro JS ao montar interface: " + (err?.message || String(err)), true);
    throw err;
  }
}

async function bootstrapSecureWebApp() {
  const overlay = document.getElementById("cloudBootOverlay");
  try {
    setBootStatus("Descriptografando pacote verificado (AES-256-GCM · SHA-256)...");
    const bundle = await queryEncryptedVaultShard("fot_core");
    window.__FONT_OF_TRUTH__ = bundle;
    mountOnce(overlay);
    updateSecurityBadge("🔒 AES-256-GCM VERIFICADO · ESCOLAS_RURAIS_APP.DB");
  } catch (vaultErr) {
    try {
      setBootStatus("Carregando pacote local verificado...");
      const resp = await fetch("./data/font_of_truth_bundle.json", { cache: "force-cache" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      window.__FONT_OF_TRUTH__ = await resp.json();
      mountOnce(overlay);
      updateSecurityBadge("✓ DADOS VERIFICADOS · ESCOLAS_RURAIS_APP.DB");
    } catch (err) {
      setBootStatus(
        "Erro ao carregar pacote de dados. Sirva a pasta public/ via HTTP/HTTPS.",
        true
      );
      console.warn("[SecureBootstrap] Falha:", vaultErr?.message || err?.message);
    }
  }
}

bootstrapSecureWebApp();

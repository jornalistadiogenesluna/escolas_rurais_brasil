import { registerQgisInteractiveMapEngine } from "./qgis_interactive_map.js";
import {
  registerGlobalSecurityVault,
  queryEncryptedVaultShard
} from "./security_vault_client.js";

/**
 * Bootstrapper Seguro Custo-Zero (Firebase Hosting & GitHub Pages)
 * ----------------------------------------------------------------
 * - Opera exclusivamente via envelopes criptografados (`AES-256-GCM` + `GZIP` + `SHA-256`)
 *   sobre os artefatos estáticos verificados `./data/vault/fot_core.enc` e
 *   micro-shards estaduais sob demanda `./data/vault/uf_<SG>.enc`.
 * - Zero fallback para JSON em texto puro na nuvem, zero leituras pagas no Firestore,
 *   zero autenticação anônima e zero requisições externas.
 */

registerGlobalSecurityVault();
registerQgisInteractiveMapEngine();

function setBootStatus(msg, isError = false) {
  const el = document.getElementById("cloudBootStatus");
  if (el) {
    el.textContent = msg;
    if (isError) {
      el.style.color = "#DFF2B6";
      el.style.fontWeight = "700";
    }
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
  badge.textContent = "";
  const dot = document.createElement("span");
  dot.className = "dot-live";
  badge.appendChild(dot);
  badge.appendChild(document.createTextNode(String(label || "")));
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
  let bundle = null;
  try {
    setBootStatus("Descriptografando pacote verificado (AES-256-GCM · SHA-256)...");
    bundle = await queryEncryptedVaultShard("fot_core");
    if (!window.__FONT_OF_TRUTH__) {
      Object.defineProperty(window, "__FONT_OF_TRUTH__", {
        value: bundle,
        writable: false,
        configurable: false
      });
    }
  } catch (vaultErr) {
    setBootStatus(
      "Falha na verificação criptográfica do pacote de dados. Sirva a aplicação via HTTPS oficial.",
      true
    );
    console.warn("[SecureBootstrap] Falha de verificação:", vaultErr?.message);
    return;
  }
  mountOnce(overlay);
}

bootstrapSecureWebApp();

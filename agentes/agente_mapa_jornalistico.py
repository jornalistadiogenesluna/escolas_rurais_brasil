# -*- coding: utf-8 -*-
"""
Agente 8 — AgenteDesignerMapaJornalistico
-----------------------------------------
Especialista em Design Cartográfico Editorial e Programação de Mapas Jornalísticos
Interativos em Múltiplas Escalas (3 Níveis: Brasil -> UF -> Município) com QGIS + IBGE.

Responsabilidade:
  - Fornecer os estilos cartográficos, controles de navegação multinível (botão de
    destaque no topo, *breadcrumbs*, seletor de basemap aberto QGIS/CARTO/OSM/Satélite,
    seletor de métrica coroplética e botão permanente de retorno ao nível anterior)
    e painel lateral de dossiê granular.
  - Garantir correspondência 1:1 estrita entre os indicadores do Popup Panel
    (`#gisFloatingHud`) e do Painel Editorial (`#gisDossierPanel`) no Nível 3.
  - Disponibilizar fallback vetorial 100% offline (sem URLs externas) para o modo
    monolítico `dashboard_escolas_rurais_studio.html`, enquanto no modo Web App
    (`public/`) opera sobre o motor `webapp_src/qgis_interactive_map.js` (QGIS 3.44 +
    Leaflet + camadas GeoJSON oficiais do IBGE, zero Google Maps Platform).
"""

from __future__ import annotations


class AgenteDesignerMapaJornalistico:
    """Agente especialista em design de mapas e programação de mapas jornalísticos interativos (QGIS + IBGE)."""

    AGENT_ID = "AgenteDesignerMapaJornalistico"
    VERSION = "2.0.0"

    def gerar_css(self) -> str:
        return """
/* ==========================================================================
   MAPA JORNALÍSTICO INTERATIVO EM 3 NÍVEIS (QGIS 3.44 + LEAFLET + IBGE GIS)
   ========================================================================== */
.btn-gis {
  background: linear-gradient(135deg, #0f766e 0%, #0d9488 100%);
  color: #ffffff !important;
  border-color: #0f766e !important;
  font-weight: 700;
  box-shadow: 0 2px 8px rgba(15, 118, 110, 0.22);
}
.btn-gis:hover {
  background: linear-gradient(135deg, #115e59 0%, #0f766e 100%) !important;
  transform: translateY(-1px);
}

.gis-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 18px;
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-sm);
  margin-bottom: 14px;
}

.gis-nav-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.btn-gis-back {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 13px;
  font-size: 12.5px;
  font-weight: 700;
  border-radius: 8px;
  border: 1px solid var(--border-strong);
  background: var(--bg-subtle);
  color: var(--ink);
  cursor: pointer;
  transition: all 0.16s ease;
}
.btn-gis-back:not(:disabled) {
  background: var(--c-total);
  color: #ffffff;
  border-color: var(--c-total);
  box-shadow: 0 2px 6px rgba(29, 78, 216, 0.24);
}
.btn-gis-back:not(:disabled):hover {
  filter: brightness(1.08);
  transform: translateX(-1px);
}
.btn-gis-back:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.gis-breadcrumb {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
}
.gis-crumb {
  padding: 5px 10px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  color: var(--ink-2);
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
}
.gis-crumb:hover:not(.active) {
  border-color: var(--c-total);
  color: var(--c-total);
}
.gis-crumb.active {
  background: var(--ink);
  color: var(--bg-surface);
  border-color: var(--ink);
  font-weight: 700;
  cursor: default;
}
.gis-crumb-sep {
  color: var(--muted);
  font-weight: 700;
}

.gis-controls-right {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.gis-stage {
  display: grid;
  grid-template-columns: minmax(0, 8fr) minmax(320px, 4fr);
  gap: 16px;
  align-items: stretch;
}
@media (max-width: 1080px) {
  .gis-stage {
    grid-template-columns: 1fr;
  }
}

.gis-map-card {
  position: relative;
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  overflow: hidden;
  box-shadow: var(--shadow-sm);
  min-height: 650px;
  display: flex;
  flex-direction: column;
}

.gis-canvas {
  width: 100%;
  height: 650px;
  min-height: 540px;
  flex: 1;
  background: var(--bg-subtle);
  z-index: 1;
}

.leaflet-container {
  font-family: var(--font-sans) !important;
  background: var(--bg-subtle) !important;
}
.leaflet-control-attribution {
  background: rgba(15, 23, 42, 0.78) !important;
  color: #cbd5e1 !important;
  font-size: 10px !important;
  backdrop-filter: blur(4px);
}
.leaflet-control-attribution a {
  color: #5eead4 !important;
}

.gis-floating-hud {
  position: absolute;
  top: 14px;
  left: 56px;
  z-index: 500;
  max-width: 335px;
  padding: 11px 14px;
  border-radius: 10px;
  background: rgba(15, 23, 42, 0.92);
  backdrop-filter: blur(8px);
  color: #f8fafc;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.30);
  pointer-events: none;
  font-size: 12px;
  line-height: 1.45;
  border: 1px solid rgba(94, 234, 212, 0.25);
  transition: opacity 0.14s ease;
}
@media (max-width: 768px) {
  .gis-map-card { min-height: 430px; }
  .gis-canvas { height: 430px; min-height: 380px; }
  .gis-floating-hud {
    top: 10px;
    left: 48px;
    right: 10px;
    max-width: calc(100% - 58px);
    padding: 8px 10px;
    font-size: 11px;
  }
}
.gis-floating-hud.hidden {
  opacity: 0;
}
.gis-hud-eyebrow {
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #5eead4;
  margin-bottom: 2px;
}
.gis-hud-title {
  font-size: 14px;
  font-weight: 800;
  color: #ffffff;
  margin-bottom: 6px;
}
.gis-hud-grid {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 3px 12px;
}
.gis-hud-k { color: #cbd5e1; }
.gis-hud-v { font-weight: 700; color: #ffffff; text-align: right; font-variant-numeric: tabular-nums; }
.gis-hud-hint {
  margin-top: 7px;
  padding-top: 5px;
  border-top: 1px solid rgba(255, 255, 255, 0.14);
  font-size: 10.5px;
  color: #93c5fd;
}

.gis-legend-bar {
  position: absolute;
  bottom: 26px;
  left: 14px;
  z-index: 999;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 8px 13px;
  border-radius: 9px;
  background: var(--bg-surface);
  border: 1px solid var(--border);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.20);
  font-size: 11.5px;
  color: var(--ink-2);
}
.gis-grad-Ramp {
  width: 130px;
  height: 9px;
  border-radius: 999px;
  border: 1px solid rgba(0, 0, 0, 0.08);
}
.gis-zero-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--muted);
  padding-left: 8px;
  border-left: 1px solid var(--border);
}

.gis-loading-pill {
  position: absolute;
  top: 14px;
  right: 16px;
  z-index: 1000;
  padding: 6px 12px;
  border-radius: 999px;
  background: var(--c-total);
  color: #ffffff;
  font-size: 11.5px;
  font-weight: 700;
  box-shadow: 0 4px 12px rgba(29, 78, 216, 0.28);
}
.gis-loading-pill.hidden {
  display: none;
}

.gis-dossier {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 18px;
  box-shadow: var(--shadow-sm);
  display: flex;
  flex-direction: column;
  gap: 14px;
  max-height: 650px;
  overflow-y: auto;
}

.gis-level-tag {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 10.5px;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  padding: 4px 9px;
  border-radius: 999px;
  background: rgba(15, 118, 110, 0.14);
  color: var(--c-active);
  width: fit-content;
}
.gis-dossier-title {
  font-size: 19px;
  font-weight: 800;
  color: var(--ink);
  line-height: 1.2;
  margin-top: 4px;
}
.gis-dossier-sub {
  font-size: 12px;
  color: var(--muted);
  margin-top: 3px;
}

.gis-mini-kpis {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
}
.gis-mini-kpi {
  padding: 10px 11px;
  border-radius: 9px;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
}
.gis-mini-kpi .k-lbl {
  font-size: 10.5px;
  font-weight: 650;
  color: var(--muted);
  text-transform: uppercase;
  letter-spacing: 0.03em;
}
.gis-mini-kpi .k-val {
  font-size: 17px;
  font-weight: 800;
  color: var(--ink);
  margin-top: 2px;
  font-variant-numeric: tabular-nums;
}
.gis-mini-kpi .k-note {
  font-size: 10.5px;
  color: var(--muted);
  margin-top: 2px;
}

.gis-rank-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.gis-rank-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  cursor: pointer;
  font-size: 12px;
  transition: all 0.14s ease;
}
.gis-rank-item:hover {
  border-color: var(--c-total);
  background: var(--bg-surface);
  transform: translateX(2px);
}
.gis-rank-name {
  font-weight: 700;
  color: var(--ink);
}
.gis-rank-val {
  font-weight: 750;
  color: var(--c-par);
  font-variant-numeric: tabular-nums;
}

.gis-search-input {
  width: 100%;
  padding: 8px 11px;
  font-size: 12.5px;
  border-radius: 8px;
  border: 1px solid var(--border-strong);
  background: var(--bg-subtle);
  color: var(--ink);
}

.gis-band-row {
  display: grid;
  grid-template-columns: 92px 1fr 78px;
  align-items: center;
  gap: 8px;
  font-size: 11.5px;
  margin-top: 5px;
}
.gis-band-track {
  height: 9px;
  border-radius: 999px;
  background: var(--bg-subtle);
  overflow: hidden;
  border: 1px solid var(--border);
}
.gis-band-fill {
  height: 100%;
  border-radius: 999px;
}
"""

    def gerar_html_painel(self) -> str:
        return """
  <!-- ABA 6: MAPA JORNALÍSTICO INTERATIVO EM 3 NÍVEIS (QGIS 3.44 + MALHA MUNICIPAL IBGE) -->
  <section class="tab-panel" id="tab-mapagis" role="tabpanel">
    <div class="gis-toolbar" role="region" aria-label="Controles do Mapa Jornalístico QGIS em 3 Níveis">
      <div class="gis-nav-group">
        <button class="btn-gis-back" id="btnGisBackLevel" type="button" disabled title="Retornar ao nível geográfico anterior">
          ← Voltar ao Nível Anterior
        </button>
        <nav class="gis-breadcrumb" id="gisBreadcrumb" aria-label="Hierarquia geográfica">
          <button class="gis-crumb active" data-target-level="1" type="button">Nível 1 · Brasil (27 UFs)</button>
        </nav>
      </div>

      <div class="gis-controls-right">
        <div class="filter-field">
          <label for="gisMetricSelect">Camada Coroplética QGIS</label>
          <select id="gisMetricSelect" aria-label="Métrica coroplética do mapa"></select>
        </div>

        <div class="seg-group" id="segGisBasemap" role="group" aria-label="Fundo cartográfico vetorial local">
          <button class="seg-btn active" data-maptype="auto" type="button">Editorial (Auto)</button>
          <button class="seg-btn" data-maptype="qgis_dark" type="button">Slate Escuro</button>
          <button class="seg-btn" data-maptype="qgis_light" type="button">Papel Mineral</button>
          <button class="seg-btn" data-maptype="high_contrast" type="button">Alto Contraste</button>
        </div>
      </div>
    </div>

    <div class="gis-stage">
      <div class="gis-map-card">
        <div class="gis-floating-hud hidden" id="gisFloatingHud" role="status" aria-live="polite"></div>
        <div class="gis-loading-pill hidden" id="gisLoadingPill">Carregando camada municipal QGIS / IBGE...</div>
        <div class="gis-canvas" id="qgisMapCanvas" aria-label="Mapa interativo QGIS em 3 níveis com malha IBGE"></div>
        <div class="gis-legend-bar" id="gisLegendBar"></div>
      </div>

      <aside class="gis-dossier" id="gisDossierPanel" aria-label="Dossiê territorial e detalhes granulares"></aside>
    </div>
  </section>
"""

    def gerar_js_fallback_offline(self) -> str:
        """Fallback vetorial local (zero chamadas externas) caso executado no arquivo HTML offline."""
        return r"""
  // Inicializador local para o modo arquivo único offline (quando o Web App Leaflet/QGIS não está ativo)
  function initOfflineJournalisticMapFallback() {
    if (window.__QGIS_WEB_MAP_ACTIVE__) return;
    const canvas = document.getElementById("qgisMapCanvas");
    const dossier = document.getElementById("gisDossierPanel");
    const backBtn = document.getElementById("btnGisBackLevel");
    const crumbEl = document.getElementById("gisBreadcrumb");
    const metricSel = document.getElementById("gisMetricSelect");
    const legendEl = document.getElementById("gisLegendBar");
    const hudEl = document.getElementById("gisFloatingHud");
    if (!canvas || !dossier) return;

    const OFF_STATE = { level: 1, uf: null, munCode: null, metricL1: "inativas_fim", metricL2: "par_2025", search: "" };

    function syncMetricDropdown() {
      const opts = OFF_STATE.level === 1
        ? [
            ["inativas_fim", "Inativas em 2025"],
            ["pct_inat_fim", "Taxa de Inatividade (%)"],
            ["unicas_inat", "Únicas Inativas (2016–2025)"],
            ["total_fim", "Total de Escolas Rurais (2025)"]
          ]
        : [
            ["par_2025", "Paralisadas em 2025"],
            ["unicas", "Únicas Inativas (2016–2025)"],
            ["ext_total", "Extintas Definitivas"],
            ["voltaram", "Voltaram a Funcionar"],
            ["tempo_medio", "Tempo Médio Paralisada (anos)"]
          ];
      const cur = OFF_STATE.level === 1 ? OFF_STATE.metricL1 : OFF_STATE.metricL2;
      metricSel.innerHTML = opts.map(([v, l]) => `<option value="${v}" ${v === cur ? "selected" : ""}>${l}</option>`).join("");
    }

    function renderOfflineHudMun(r) {
      if (!hudEl) return;
      if (!r) { hudEl.classList.add("hidden"); return; }
      hudEl.innerHTML = `
        <div class="gis-hud-eyebrow">Nível 3 Selecionado · IBGE ${r[0]}</div>
        <div class="gis-hud-title">${escHtml(r[1])} (${r[2]})</div>
        <div class="gis-hud-grid">
          <span class="gis-hud-k">Únicas Inativas (2016–2025)</span><span class="gis-hud-v">${fmtInt(r[4])}</span>
          <span class="gis-hud-k">Paralisadas em 2025</span><span class="gis-hud-v">${fmtInt(r[11])}</span>
          <span class="gis-hud-k">Extintas Total</span><span class="gis-hud-v">${fmtInt(r[5])} (${fmtInt(r[6])} dir. + ${fmtInt(r[7])} pós-par.)</span>
          <span class="gis-hud-k">Voltaram a Funcionar</span><span class="gis-hud-v">${fmtInt(r[8])} (${fmtInt(r[9])} ativas + ${fmtInt(r[10])} reinc.)</span>
          <span class="gis-hud-k">Tempo Médio / Máximo</span><span class="gis-hud-v">${fmtDec(r[12], 2)} a / ${fmtInt(r[13])} a</span>
        </div>
      `;
      hudEl.classList.remove("hidden");
    }

    function renderOfflineStage() {
      syncMetricDropdown();
      backBtn.disabled = OFF_STATE.level === 1;
      backBtn.textContent = OFF_STATE.level === 3
        ? `← Voltar ao Nível 2 (${OFF_STATE.uf})`
        : (OFF_STATE.level === 2 ? "← Voltar ao Nível 1 (Brasil)" : "← Voltar ao Nível Anterior");

      let crumbs = `<button class="gis-crumb ${OFF_STATE.level === 1 ? "active" : ""}" data-lv="1" type="button">Nível 1 · Brasil (27 UFs)</button>`;
      if (OFF_STATE.level >= 2 && OFF_STATE.uf) {
        crumbs += `<span class="gis-crumb-sep">›</span><button class="gis-crumb ${OFF_STATE.level === 2 ? "active" : ""}" data-lv="2" type="button">Nível 2 · ${UF_NAME_BY_SIGLA[OFF_STATE.uf] || OFF_STATE.uf}</button>`;
      }
      if (OFF_STATE.level === 3 && OFF_STATE.munCode) {
        const mRow = FILT.municipios_trajetorias.find(r => String(r[0]) === String(OFF_STATE.munCode));
        crumbs += `<span class="gis-crumb-sep">›</span><span class="gis-crumb active">Nível 3 · ${mRow ? escHtml(mRow[1]) : OFF_STATE.munCode}</span>`;
      }
      crumbEl.innerHTML = crumbs;
      crumbEl.querySelectorAll("button[data-lv]").forEach(b => b.onclick = () => {
        const lv = Number(b.getAttribute("data-lv"));
        if (lv === 1) { OFF_STATE.level = 1; OFF_STATE.uf = null; OFF_STATE.munCode = null; renderOfflineHudMun(null); renderOfflineStage(); }
        if (lv === 2 && OFF_STATE.uf) { OFF_STATE.level = 2; OFF_STATE.munCode = null; renderOfflineHudMun(null); renderOfflineStage(); }
      });

      const unicasMap = {};
      VIEWS.vw_qtd_escolas_sem_acumulado_ano.forEach(r => {
        const sg = r.SG_UF || r.uf;
        if (sg && sg !== "BRASIL") unicasMap[sg] = r.acumulado_2016_2025_inativas_rurais || 0;
      });

      if (OFF_STATE.level === 1) {
        renderOfflineHudMun(null);
        const vals = {};
        UF_META.forEach(u => {
          const r25 = VIEWS.vw_analise_geral_ano_uf.find(x => (x.SG_UF === u.uf || x.NO_UF === u.nome) && x.ano === 2025) || {};
          const tot = r25.total_escolas_rurais || 0;
          const inat = r25.escolas_rurais_inativas || 0;
          vals[u.uf] = OFF_STATE.metricL1 === "pct_inat_fim" ? (tot ? inat * 100 / tot : 0)
            : OFF_STATE.metricL1 === "unicas_inat" ? (unicasMap[u.uf] || 0)
            : OFF_STATE.metricL1 === "total_fim" ? tot : inat;
        });
        const arr = Object.values(vals);
        const mn = Math.min(...arr), mx = Math.max(...arr, 1);
        let paths = "";
        MAP_SVG.states.forEach(s => {
          const t = Math.pow(Math.max(0, (vals[s.uf] - mn) / ((mx - mn) || 1)), 0.65);
          const col = interpolateColor(STATE.theme === "dark" ? "#1e293b" : "#fef3c7", "#d97706", t);
          paths += `<path d="${s.d}" data-uf="${s.uf}" fill="${col}" stroke="var(--map-stroke)" stroke-width="0.9" style="cursor:pointer"></path>`;
          paths += `<text class="uf-label" x="${s.lx}" y="${s.ly}">${s.uf}</text>`;
        });
        canvas.innerHTML = `<div style="height:100%;display:flex;align-items:center;justify-content:center;padding:18px">
          <svg viewBox="${MAP_SVG.viewBox}" style="max-height:590px;width:100%">${paths}</svg></div>`;
        legendEl.innerHTML = `<span>Modo Offline Autônomo (SVG) · Web App utiliza camadas QGIS 3.44 + Malha IBGE (5.570 Polígonos)</span>`;

        const sorted = [...UF_META].sort((a, b) => vals[b.uf] - vals[a.uf]);
        dossier.innerHTML = `
          <div>
            <span class="gis-level-tag">Nível 1 · Panorama Nacional</span>
            <h3 class="gis-dossier-title">Brasil · 27 Unidades da Federação</h3>
            <p class="gis-dossier-sub">Clique em qualquer estado no mapa ou na lista para aprofundar ao Nível 2</p>
          </div>
          <div class="gis-rank-list">
            ${sorted.map(u => `<div class="gis-rank-item" data-uf="${u.uf}">
              <span class="gis-rank-name">${u.nome} (${u.uf})</span>
              <span class="gis-rank-val">${OFF_STATE.metricL1 === "pct_inat_fim" ? fmtDec(vals[u.uf], 1) + "%" : fmtInt(vals[u.uf])}</span>
            </div>`).join("")}
          </div>`;

        canvas.querySelectorAll("path[data-uf]").forEach(p => {
          const sg = p.getAttribute("data-uf");
          p.onclick = () => { OFF_STATE.level = 2; OFF_STATE.uf = sg; renderOfflineStage(); };
        });
        dossier.querySelectorAll(".gis-rank-item").forEach(el => {
          el.onclick = () => { OFF_STATE.level = 2; OFF_STATE.uf = el.getAttribute("data-uf"); renderOfflineStage(); };
        });
      } else if (OFF_STATE.level === 2) {
        renderOfflineHudMun(null);
        const stObj = MAP_SVG.states.find(s => s.uf === OFF_STATE.uf);
        const muns = FILT.municipios_trajetorias.filter(r => r[2] === OFF_STATE.uf);
        const idxMap = { par_2025: 11, unicas: 4, ext_total: 5, voltaram: 8, tempo_medio: 12 };
        const colIdx = idxMap[OFF_STATE.metricL2] || 11;
        const sortedMuns = [...muns].sort((a, b) => (b[colIdx] || 0) - (a[colIdx] || 0));
        canvas.innerHTML = `<div style="height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px;text-align:center;gap:12px">
          <svg viewBox="${MAP_SVG.viewBox}" style="max-height:360px;width:100%">
            <path d="${stObj ? stObj.d : ""}" fill="#0f766e" fill-opacity="0.22" stroke="#2dd4bf" stroke-width="2"></path>
          </svg>
          <div style="font-size:13px;color:var(--muted);max-width:520px">
            <strong>${UF_NAME_BY_SIGLA[OFF_STATE.uf]} (${OFF_STATE.uf})</strong> — ${fmtInt(muns.length)} municípios com registros rurais inativos no FONT_OF_TRUTH.
            Selecione um município ao lado para abrir o Dossiê Granular (Nível 3). No Web App online, os 5.570 polígonos municipais gerados via QGIS 3.44 + IBGE são interativos em tela.
          </div>
        </div>`;
        dossier.innerHTML = `
          <div>
            <span class="gis-level-tag">Nível 2 · Estado Selecionado</span>
            <h3 class="gis-dossier-title">${UF_NAME_BY_SIGLA[OFF_STATE.uf]} (${OFF_STATE.uf})</h3>
            <p class="gis-dossier-sub">${fmtInt(muns.length)} municípios com histórico de inatividade rural — clique para Nível 3</p>
          </div>
          <div class="gis-rank-list">
            ${sortedMuns.slice(0, 60).map(r => `<div class="gis-rank-item" data-mun="${r[0]}">
              <span class="gis-rank-name">${escHtml(r[1])}</span>
              <span class="gis-rank-val">${OFF_STATE.metricL2 === "tempo_medio" ? fmtDec(r[colIdx], 1) + "a" : fmtInt(r[colIdx])}</span>
            </div>`).join("")}
          </div>`;
        dossier.querySelectorAll(".gis-rank-item").forEach(el => {
          el.onclick = () => { OFF_STATE.level = 3; OFF_STATE.munCode = el.getAttribute("data-mun"); renderOfflineStage(); };
        });
      } else if (OFF_STATE.level === 3) {
        const r = FILT.municipios_trajetorias.find(x => String(x[0]) === String(OFF_STATE.munCode));
        if (r) {
          renderOfflineHudMun(r);
          dossier.innerHTML = `
            <div>
              <span class="gis-level-tag">Nível 3 · Dossiê Granular Municipal</span>
              <h3 class="gis-dossier-title">${escHtml(r[1])} (${r[2]})</h3>
              <p class="gis-dossier-sub">Código IBGE: ${r[0]} · ${escHtml(r[3])}</p>
            </div>
            <div class="gis-mini-kpis">
              <div class="gis-mini-kpi"><div class="k-lbl">Únicas Inativas (2016–2025)</div><div class="k-val">${fmtInt(r[4])}</div><div class="k-note">Acumulado municipal</div></div>
              <div class="gis-mini-kpi"><div class="k-lbl">Paralisadas em 2025</div><div class="k-val" style="color:var(--c-par)">${fmtInt(r[11])}</div><div class="k-note">Estoque atual</div></div>
              <div class="gis-mini-kpi"><div class="k-lbl">Extintas Total</div><div class="k-val" style="color:var(--c-ext)">${fmtInt(r[5])}</div><div class="k-note">${fmtInt(r[6])} dir. + ${fmtInt(r[7])} pós-par.</div></div>
              <div class="gis-mini-kpi"><div class="k-lbl">Voltaram a Funcionar</div><div class="k-val" style="color:var(--c-active)">${fmtInt(r[8])}</div><div class="k-note">${fmtInt(r[9])} ativas + ${fmtInt(r[10])} reinc.</div></div>
              <div class="gis-mini-kpi"><div class="k-lbl">Tempo Médio Paralisada</div><div class="k-val">${fmtDec(r[12], 2)} a</div><div class="k-note">Duração média</div></div>
              <div class="gis-mini-kpi"><div class="k-lbl">Tempo Máximo</div><div class="k-val">${fmtInt(r[13])} anos</div><div class="k-note">Maior janela</div></div>
            </div>`;
        }
      }
    }

    backBtn.onclick = () => {
      if (OFF_STATE.level === 3) { OFF_STATE.level = 2; OFF_STATE.munCode = null; renderOfflineHudMun(null); renderOfflineStage(); }
      else if (OFF_STATE.level === 2) { OFF_STATE.level = 1; OFF_STATE.uf = null; renderOfflineHudMun(null); renderOfflineStage(); }
    };
    metricSel.onchange = (e) => {
      if (OFF_STATE.level === 1) OFF_STATE.metricL1 = e.target.value;
      else OFF_STATE.metricL2 = e.target.value;
      renderOfflineStage();
    };
    renderOfflineStage();
  }
"""

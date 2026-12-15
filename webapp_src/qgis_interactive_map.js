import L from "leaflet";
import "leaflet/dist/leaflet.css";

/**
 * Motor Cartográfico Interativo em 3 Níveis (QGIS 3.44 + Malha IBGE + Leaflet Open Cartography)
 * Zero dependências ao Google Maps Platform.
 *
 * Nível 1: Brasil + polígonos das 27 UFs (coroplético) -> hover / toque / clique -> ZOOM IN
 * Nível 2: UF selecionada + polígonos municipais IBGE (coroplético) -> hover / toque / clique -> ZOOM IN
 * Nível 3: Município selecionado em destaque granular, com correspondência 100% canônica e sincronizada
 *          entre o Popup Panel (#gisFloatingHud + Leaflet Popup) e o Painel Editorial (#gisDossierPanel).
 */
export function registerQgisInteractiveMapEngine() {
  window.__QGIS_WEB_MAP_ACTIVE__ = true;

  const GIS = {
    level: 1, // 1 = Brasil (27 UFs) | 2 = UF (Municípios) | 3 = Município (Dossiê Granular)
    uf: null,
    munCode: null,
    munProps: null,
    metricL1: "inativas_fim",
    metricL2: "par_2025",
    mapType: "auto", // auto | qgis_dark | qgis_light | osm_standard | satellite_open
    searchQuery: "",
    hoveredId: null
  };

  let map = null;
  let tileLayer = null;
  let ufLayer = null;
  let munLayer = null;
  let spatialIndex = null;
  let qgisSpec = null;
  let brasilUfsGeoJson = null;
  const ufGeoJsonCache = {};
  let fotMunByCode = {};
  let fotMunsByUf = {};
  let ufStatsBySigla = {};
  let initializingPromise = null;

  const BASEMAP_TILES = {
    qgis_dark: {
      bg: "#09111e",
      grid: "rgba(148, 163, 184, 0.08)",
      attribution: "Cartografia Vetorial Local &middot; QGIS 3.44 / Malha IBGE Local (Zero Web)"
    },
    qgis_light: {
      bg: "#eef2ee",
      grid: "rgba(15, 23, 42, 0.06)",
      attribution: "Cartografia Vetorial Local &middot; QGIS 3.44 / Malha IBGE Local (Zero Web)"
    },
    high_contrast: {
      bg: "#020617",
      grid: "rgba(45, 212, 191, 0.12)",
      attribution: "Alto Contraste Vetorial &middot; QGIS 3.44 / Malha IBGE Local (Zero Web)"
    }
  };

  const fmtInt = (v) =>
    v === null || v === undefined || Number.isNaN(Number(v))
      ? "—"
      : Math.round(Number(v)).toLocaleString("pt-BR");

  const fmtDec = (v, d = 1) =>
    v === null || v === undefined || Number.isNaN(Number(v))
      ? "—"
      : Number(v).toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });

  const escHtml = (str) =>
    String(str ?? "").replace(/[&<>"']/g, (m) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[m]));

  function isDarkTheme() {
    return document.documentElement.getAttribute("data-theme") === "dark";
  }

  function resolveEffectiveBasemapId() {
    if (GIS.mapType === "auto") {
      return isDarkTheme() ? "qgis_dark" : "qgis_light";
    }
    return BASEMAP_TILES[GIS.mapType] ? GIS.mapType : (isDarkTheme() ? "qgis_dark" : "qgis_light");
  }

  function hexToRgb(hex) {
    const c = hex.replace("#", "");
    return [
      parseInt(c.slice(0, 2), 16),
      parseInt(c.slice(2, 4), 16),
      parseInt(c.slice(4, 6), 16)
    ];
  }

  function lerpColor(hexA, hexB, t) {
    const clamped = Math.max(0, Math.min(1, t));
    const [r1, g1, b1] = hexToRgb(hexA);
    const [r2, g2, b2] = hexToRgb(hexB);
    const r = Math.round(r1 + (r2 - r1) * clamped);
    const g = Math.round(g1 + (g2 - g1) * clamped);
    const b = Math.round(b1 + (b2 - b1) * clamped);
    return `rgb(${r}, ${g}, ${b})`;
  }

  function getCssToken(name, fallback) {
    const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return val || fallback;
  }

  function getChoro5Stops() {
    return [
      getCssToken("--choro-1", "#FEF0D9"),
      getCssToken("--choro-2", "#FDCC8A"),
      getCssToken("--choro-3", "#FC8D59"),
      getCssToken("--choro-4", "#E34A33"),
      getCssToken("--choro-5", "#B30000")
    ];
  }

  function sampleChoro5(t) {
    const stops = getChoro5Stops();
    const clamped = Math.max(0, Math.min(1, t));
    const scaled = clamped * (stops.length - 1);
    const idx = Math.min(stops.length - 2, Math.floor(scaled));
    const frac = scaled - idx;
    return lerpColor(stops[idx], stops[idx + 1], frac);
  }

  function getRampColors(metricKey) {
    const stops = getChoro5Stops();
    if (metricKey === "voltaram") {
      return [stops[0], getCssToken("--status-active", "#059669")];
    }
    if (metricKey === "tempo_medio") {
      return [stops[0], getCssToken("--status-relapsed", "#7E22CE")];
    }
    return [stops[0], stops[4]];
  }

  function buildFotIndexes() {
    const fot = window.__FONT_OF_TRUTH__;
    if (!fot) return;
    fotMunByCode = {};
    fotMunsByUf = {};
    const muns = fot.dados_filtrados?.municipios_trajetorias || [];
    for (let i = 0; i < muns.length; i++) {
      const row = muns[i];
      const code = String(row[0]);
      const sg = row[2];
      fotMunByCode[code] = row;
      if (!fotMunsByUf[sg]) fotMunsByUf[sg] = [];
      fotMunsByUf[sg].push(row);
    }

    const unicasByUf = {};
    (fot.views?.vw_qtd_escolas_sem_acumulado_ano || []).forEach((r) => {
      const sg = r.SG_UF || r.uf;
      if (sg && sg !== "BRASIL") {
        unicasByUf[sg] = r.acumulado_2016_2025_inativas_rurais || 0;
      }
    });

    const sigByName = {};
    (fot.metadata?.uf_meta || []).forEach((u) => {
      sigByName[u.nome] = u.uf;
    });

    ufStatsBySigla = {};
    const ufMetaList = fot.metadata?.uf_meta || [];
    const analiseUf = fot.views?.vw_analise_geral_ano_uf || [];

    ufMetaList.forEach((u) => {
      const rows = analiseUf
        .filter((r) => (r.SG_UF || sigByName[r.NO_UF]) === u.uf)
        .sort((a, b) => a.ano - b.ano);
      const rFirst = rows[0] || {};
      const rLast = rows[rows.length - 1] || {};
      const tot25 = rLast.total_escolas_rurais || 0;
      const inat25 = rLast.escolas_rurais_inativas || 0;
      const at25 = rLast.escolas_rurais_ativas || 0;
      const at16 = rFirst.escolas_rurais_ativas || 0;
      const par25 = rLast.escolas_rurais_paralisadas || 0;
      const ext25 = rLast.escolas_rurais_extintas || 0;
      const inat16 = rFirst.escolas_rurais_inativas || 0;
      const mat16 = rFirst.total_matriculas_rurais || 0;
      const mat25 = rLast.total_matriculas_rurais || 0;
      const doc25 = rLast.total_docentes_rurais || 0;

      ufStatsBySigla[u.uf] = {
        uf: u.uf,
        nome: u.nome,
        regiao: u.regiao,
        tot25,
        inat25,
        at25,
        at16,
        varAtivas: at25 - at16,
        par25,
        ext25,
        pctInat25: tot25 ? (inat25 * 100.0) / tot25 : 0,
        saldoInat: inat25 - inat16,
        unicasInat: unicasByUf[u.uf] || 0,
        mat16,
        mat25,
        varMatPct: mat16 ? ((mat25 - mat16) * 100.0) / mat16 : 0,
        doc25,
        razao25: doc25 ? mat25 / doc25 : 0
      };
    });
  }

  /**
   * Modelo Canônico Único de Município (Garante 100% de correspondência exata entre
   * o Popup Panel `#gisFloatingHud`, o Popup Leaflet sobre o polígono e o Painel Editorial `#gisDossierPanel`).
   */
  function getCanonicalMunicipioViewModel(codarea, fallbackProps = {}) {
    const code = String(codarea || "");
    const row = fotMunByCode[code];
    if (row) {
      const at16 = row[19] ?? 0;
      const at25 = row[20] ?? row[9] ?? 0;
      const saldoAt = row[21] ?? (at25 - at16);
      return {
        hasFot: true,
        codarea: code,
        nome: row[1],
        uf: row[2],
        nomeUf: row[3],
        unicasInativas: row[4],
        extintasTotal: row[5],
        extintasDiretas: row[6],
        extintasPosParalisacao: row[7],
        voltaramTotal: row[8],
        permaneceramAtivas2025: row[9],
        reincidiramAposReativacao: row[10],
        paralisadas2025: row[11],
        tempoMedioAnos: row[12],
        tempoMaximoAnos: row[13],
        escolasUnicasPeriodo: row[18] ?? row[4],
        ativas2016: at16,
        ativas2025: at25,
        saldoAtivas1625: saldoAt,
        varPctAtivas1625: row[22] ?? 0,
        matriculas2016: row[23] ?? 0,
        matriculas2025: row[24] ?? 0,
        docentes2025: row[25] ?? 0,
        alertasSemEquipe: row[26] ?? 0,
        faixas: [
          { label: "1 a 2 anos", val: row[14], color: "var(--c-total)" },
          { label: "3 a 5 anos", val: row[15], color: "var(--c-par)" },
          { label: "6 a 9 anos", val: row[16], color: "#ea580c" },
          { label: "10 anos (toda série)", val: row[17], color: "var(--c-ext)" }
        ],
        summaryRows: [
          ["Escolas Rurais Únicas", fmtInt(row[18] ?? row[4])],
          ["Ativas (2016 → 2025)", `${fmtInt(at16)} → ${fmtInt(at25)} (${saldoAt >= 0 ? "+" : ""}${fmtInt(saldoAt)})`],
          ["Únicas Inativas / Paral. 25", `${fmtInt(row[4])} / ${fmtInt(row[11])}`],
          ["Matrículas / Docentes 2025", `${fmtInt(row[24] ?? 0)} / ${fmtInt(row[25] ?? 0)}`],
          ["Extintas na Década", fmtInt(row[5])]
        ]
      };
    }

    const uf = fallbackProps.uf || GIS.uf || "";
    const ufNome = fallbackProps.nome_uf || ufStatsBySigla[uf]?.nome || uf;
    return {
      hasFot: false,
      codarea: code,
      nome: fallbackProps.nome || `Município ${code}`,
      uf,
      nomeUf: ufNome,
      unicasInativas: 0,
      extintasTotal: 0,
      extintasDiretas: 0,
      extintasPosParalisacao: 0,
      voltaramTotal: 0,
      permaneceramAtivas2025: 0,
      reincidiramAposReativacao: 0,
      paralisadas2025: 0,
      tempoMedioAnos: 0,
      tempoMaximoAnos: 0,
      faixas: [],
      summaryRows: [
        ["Únicas Inativas (2016–2025)", "0"],
        ["Paralisadas em 2025", "0"],
        ["Extintas Total", "0"],
        ["Voltaram a Funcionar", "0"],
        ["Status Censo Escolar", "Sem inatividade rural registrada"]
      ]
    };
  }

  function getL1Value(sg) {
    const s = ufStatsBySigla[sg];
    if (!s) return 0;
    if (GIS.metricL1 === "pct_inat_fim") return s.pctInat25;
    if (GIS.metricL1 === "unicas_inat") return s.unicasInat;
    if (GIS.metricL1 === "total_fim") return s.tot25;
    return s.inat25;
  }

  function getL2Value(codarea) {
    const row = fotMunByCode[String(codarea)];
    if (!row) return null;
    if (GIS.metricL2 === "unicas") return row[4];
    if (GIS.metricL2 === "ext_total") return row[5];
    if (GIS.metricL2 === "voltaram") return row[8];
    if (GIS.metricL2 === "tempo_medio") return row[12];
    return row[11]; // par_2025
  }

  function fitBbox(bbox, padPx = 28) {
    if (!map || !Array.isArray(bbox) || bbox.length !== 4) return;
    // bbox: [minLng, minLat, maxLng, maxLat] -> Leaflet LatLngBounds: [[minLat, minLng], [maxLat, maxLng]]
    const bounds = L.latLngBounds([bbox[1], bbox[0]], [bbox[3], bbox[2]]);
    map.fitBounds(bounds, { padding: [padPx, padPx], maxZoom: GIS.level === 3 ? 13 : 9, animate: true });
  }

  function setLoading(visible, text = "Carregando camada municipal QGIS / IBGE...") {
    const pill = document.getElementById("gisLoadingPill");
    if (!pill) return;
    pill.textContent = text;
    pill.classList.toggle("hidden", !visible);
  }

  let hudHideTimer = null;
  let hudBound = false;
  let touchSelectedUf = null;

  function bindFloatingHudEvents() {
    if (hudBound) return;
    const hud = document.getElementById("gisFloatingHud");
    if (!hud) return;
    hudBound = true;
    hud.addEventListener("mouseenter", () => {
      if (hudHideTimer) {
        clearTimeout(hudHideTimer);
        hudHideTimer = null;
      }
    });
    hud.addEventListener("mouseleave", () => {
      if (GIS.level === 1 && !touchSelectedUf) {
        scheduleHideFloatingHud(140);
      }
    });
  }

  function cancelHideFloatingHud() {
    if (hudHideTimer) {
      clearTimeout(hudHideTimer);
      hudHideTimer = null;
    }
  }

  function scheduleHideFloatingHud(delayMs = 180) {
    cancelHideFloatingHud();
    hudHideTimer = setTimeout(() => {
      if (GIS.level === 1 && !touchSelectedUf) {
        GIS.hoveredId = null;
        refreshLayerStyles();
        hideFloatingHud();
      }
    }, delayMs);
  }

  function showLevel1StateCard(st, options = {}) {
    const hud = document.getElementById("gisFloatingHud");
    if (!hud || !st || GIS.level !== 1) return;
    bindFloatingHudEvents();
    cancelHideFloatingHud();

    const metricLabelMap = {
      inativas_fim: "Inativas em 2025",
      pct_inat_fim: "Taxa de Inatividade",
      unicas_inat: "Únicas Inativas (Década)",
      total_fim: "Escolas Rurais (2025)"
    };
    const heroVal =
      GIS.metricL1 === "pct_inat_fim"
        ? `${fmtDec(st.pctInat25, 1)}%`
        : GIS.metricL1 === "unicas_inat"
          ? fmtInt(st.unicasInat)
          : GIS.metricL1 === "total_fim"
            ? fmtInt(st.tot25)
            : fmtInt(st.inat25);
    const heroLabel = metricLabelMap[GIS.metricL1] || "Inativas em 2025";
    const saldoSign = st.saldoInat > 0 ? "+" : "";
    const varMatSign = st.varMatPct > 0 ? "+" : "";

    hud.innerHTML = `
      <div class="fuselab-hud-head">
        <div>
          <span class="fuselab-hud-region">${escHtml(st.regiao)} · Educação Rural Estadual</span>
          <h4 class="fuselab-hud-title">${escHtml(st.nome)}</h4>
        </div>
        <div class="fuselab-hud-head-right">
          <span class="fuselab-hud-uf">(${escHtml(st.uf)})</span>
          ${options.isTouch ? `<button type="button" class="fuselab-hud-close" aria-label="Fechar painel">×</button>` : ""}
        </div>
      </div>

      <div class="fuselab-hud-hero">
        <span class="fuselab-hud-accent-bar"></span>
        <span class="fuselab-hud-big num">${heroVal}</span>
        <span class="fuselab-hud-hero-meta">
          <span class="fuselab-hud-hero-lbl">${escHtml(heroLabel)}</span>
          <span class="fuselab-hud-pill ${st.saldoInat > 0 ? "neg" : "pos"}">${saldoSign}${fmtInt(st.saldoInat)} vs 2016</span>
        </span>
      </div>

      <div class="fuselab-hud-grid">
        <div class="fuselab-hud-stat">
          <span class="fuselab-hud-stat-k">Escolas Ativas (2025)</span>
          <span class="fuselab-hud-stat-v num">${fmtInt(st.at25)}</span>
          <span class="fuselab-hud-stat-sub">de ${fmtInt(st.tot25)} rurais</span>
        </div>
        <div class="fuselab-hud-stat">
          <span class="fuselab-hud-stat-k">Taxa de Inatividade</span>
          <span class="fuselab-hud-stat-v num">${fmtDec(st.pctInat25, 1)}%</span>
          <span class="fuselab-hud-stat-sub">${fmtInt(st.par25)} paral. · ${fmtInt(st.ext25)} ext.</span>
        </div>
        <div class="fuselab-hud-stat">
          <span class="fuselab-hud-stat-k">Matrículas Rurais (2025)</span>
          <span class="fuselab-hud-stat-v num">${fmtInt(st.mat25)}</span>
          <span class="fuselab-hud-stat-sub">${varMatSign}${fmtDec(st.varMatPct, 1)}% desde 2016</span>
        </div>
        <div class="fuselab-hud-stat">
          <span class="fuselab-hud-stat-k">Docentes Rurais (2025)</span>
          <span class="fuselab-hud-stat-v num">${fmtInt(st.doc25)}</span>
          <span class="fuselab-hud-stat-sub">${fmtDec(st.razao25, 1)} alunos/docente</span>
        </div>
      </div>

      <button type="button" class="fuselab-hud-cta" data-uf-cta="${escHtml(st.uf)}">
        <span>EXPLORAR MUNICÍPIOS (${escHtml(st.uf)})</span>
        <span class="fuselab-hud-arrow" aria-hidden="true">→</span>
      </button>
    `;

    hud.classList.remove("hidden");

    const ctaBtn = hud.querySelector("[data-uf-cta]");
    if (ctaBtn) {
      ctaBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        touchSelectedUf = null;
        goToLevel2(st.uf);
      });
    }
    const closeBtn = hud.querySelector(".fuselab-hud-close");
    if (closeBtn) {
      closeBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        touchSelectedUf = null;
        GIS.hoveredId = null;
        refreshLayerStyles();
        hideFloatingHud();
      });
    }
  }

  function showFloatingHud() {
    // No Nível 2 e 3, as informações municipais permanecem no painel editorial 1:1.
    if (GIS.level !== 1) {
      const hud = document.getElementById("gisFloatingHud");
      if (hud) hud.classList.add("hidden");
    }
  }

  function hideFloatingHud() {
    cancelHideFloatingHud();
    const hud = document.getElementById("gisFloatingHud");
    if (hud) hud.classList.add("hidden");
  }

  /**
   * Restaura o Popup Panel (#gisFloatingHud) canônico do município selecionado no Nível 3,
   * impedindo qualquer divergência após passagem do cursor sobre polígonos vizinhos!
   */
  function showPinnedLevel3Hud() {
    if (GIS.level !== 3 || !GIS.munProps) return;
    const vm = getCanonicalMunicipioViewModel(GIS.munProps.codarea, GIS.munProps);
    showFloatingHud(
      `Nível 3 Selecionado · IBGE ${vm.codarea}`,
      `${vm.nome} (${vm.uf})`,
      vm.summaryRows,
      "Correspondência 1:1 com o Dossiê Editorial ao lado · Clique em '← Voltar ao Nível 2' para retornar"
    );
  }

  function updateLegendBar(minVal, maxVal, metricLabel, isPercentOrDec = false, showZeroChip = false) {
    const el = document.getElementById("gisLegendBar");
    if (!el) return;
    const stops = getChoro5Stops();
    const metricKey = GIS.level === 1 ? GIS.metricL1 : GIS.metricL2;
    const [cLow, cHigh] = getRampColors(metricKey);
    const use5Stops = metricKey !== "voltaram" && metricKey !== "tempo_medio";
    const gradCss = use5Stops
      ? `linear-gradient(90deg, ${stops[0]} 0%, ${stops[1]} 25%, ${stops[2]} 50%, ${stops[3]} 75%, ${stops[4]} 100%)`
      : `linear-gradient(90deg, ${cLow}, ${cHigh})`;
    const fmt = (n) => (isPercentOrDec ? fmtDec(n, 1) : fmtInt(n));
    el.innerHTML = `
      <strong style="color:var(--ink)">${escHtml(metricLabel)}:</strong>
      <span class="mono">${fmt(minVal)}</span>
      <span class="gis-grad-Ramp" style="flex:1 1 auto;min-width:120px;background:${gradCss}"></span>
      <span class="mono">${fmt(maxVal)}</span>
      ${
        showZeroChip
          ? `<span class="gis-zero-chip"><span class="swatch" style="background:rgba(148,163,184,0.28);border:1px solid #94a3b8"></span>Sem inativas rurais</span>`
          : ""
      }
    `;
  }

  function syncToolbarControls() {
    const backBtn = document.getElementById("btnGisBackLevel");
    const crumbEl = document.getElementById("gisBreadcrumb");
    const metricSel = document.getElementById("gisMetricSelect");

    if (backBtn) {
      backBtn.disabled = GIS.level === 1;
      if (GIS.level === 3 && GIS.uf) {
        backBtn.textContent = `← Voltar ao Nível 2 (${GIS.uf})`;
      } else if (GIS.level === 2) {
        backBtn.textContent = "← Voltar ao Nível 1 (Brasil)";
      } else {
        backBtn.textContent = "← Voltar ao Nível Anterior";
      }
    }

    if (crumbEl) {
      let html = `<button class="gis-crumb ${GIS.level === 1 ? "active" : ""}" data-lv="1" type="button">Nível 1 · Brasil (27 UFs)</button>`;
      if (GIS.level >= 2 && GIS.uf) {
        const ufNome = ufStatsBySigla[GIS.uf]?.nome || GIS.uf;
        html += `<span class="gis-crumb-sep">›</span><button class="gis-crumb ${GIS.level === 2 ? "active" : ""}" data-lv="2" type="button">Nível 2 · ${escHtml(ufNome)} (${GIS.uf})</button>`;
      }
      if (GIS.level === 3 && GIS.munProps) {
        html += `<span class="gis-crumb-sep">›</span><span class="gis-crumb active">Nível 3 · ${escHtml(GIS.munProps.nome)}</span>`;
      }
      crumbEl.innerHTML = html;
      crumbEl.querySelectorAll("button[data-lv]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const lv = Number(btn.getAttribute("data-lv"));
          if (lv === 1) {
            if (window.__DASHBOARD_API__) {
              window.__DASHBOARD_API__.setScopeUF("BRASIL", null);
            }
            goToLevel1();
          } else if (lv === 2 && GIS.uf) {
            goToLevel2(GIS.uf);
          }
        });
      });
    }

    if (metricSel) {
      const opts =
        GIS.level === 1
          ? [
              ["inativas_fim", "Escolas Inativas em 2025"],
              ["pct_inat_fim", "Taxa de Inatividade Rural (%)"],
              ["unicas_inat", "Escolas Únicas Inativas (2016–2025)"],
              ["total_fim", "Total de Escolas Rurais (2025)"]
            ]
          : [
              ["par_2025", "Paralisadas em 2025 (Estoque Atual)"],
              ["unicas", "Escolas Únicas Inativas (2016–2025)"],
              ["ext_total", "Extintas Definitivas (2016–2025)"],
              ["voltaram", "Voltaram a Funcionar (Reativadas)"],
              ["tempo_medio", "Tempo Médio Paralisada (Anos)"]
            ];
      const cur = GIS.level === 1 ? GIS.metricL1 : GIS.metricL2;
      metricSel.innerHTML = opts
        .map(([v, l]) => `<option value="${v}" ${v === cur ? "selected" : ""}>${l}</option>`)
        .join("");
    }
  }

  const GOOGLE_HYBRID_XYZ_URL = "https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}";
  const GOOGLE_HYBRID_ATTRIBUTION = "Google Satellite Hybrid &middot; Malha Municipal IBGE / QGIS";

  function applyBasemapStyle() {
    if (!map) return;
    const container = map.getContainer();
    if (container) {
      container.style.backgroundColor = "#06101b";
    }
    if (!tileLayer) {
      tileLayer = L.tileLayer(GOOGLE_HYBRID_XYZ_URL, {
        subdomains: ["0", "1", "2", "3"],
        maxZoom: 20,
        maxNativeZoom: 19,
        attribution: GOOGLE_HYBRID_ATTRIBUTION
      }).addTo(map);
      tileLayer.bringToBack();
    }
  }

  function computeStyleUf(feature) {
    const sg = feature.properties.uf;

    if (GIS.level === 1) {
      const vals = Object.keys(ufStatsBySigla).map((k) => getL1Value(k));
      const mn = Math.min(...vals);
      const mx = Math.max(...vals, 1);
      const val = getL1Value(sg);
      const norm = Math.pow(Math.max(0, (val - mn) / (mx - mn || 1)), 0.68);
      const hasFocus = Boolean(GIS.hoveredId);
      const isHov = GIS.hoveredId === sg;
      return {
        fill: true,
        fillColor: sampleChoro5(norm),
        fillOpacity: isHov ? 0.94 : hasFocus ? 0.56 : 0.78,
        color: isHov ? "#FFFFFF" : "rgba(255, 255, 255, 0.85)",
        weight: isHov ? 3.0 : 1.25
      };
    }

    const isCurrentUf = sg === GIS.uf;
    return {
      fill: true,
      fillColor: isCurrentUf ? "transparent" : "#020617",
      fillOpacity: isCurrentUf ? 0.0 : 0.16,
      color: isCurrentUf ? "#F97316" : "rgba(255, 255, 255, 0.45)",
      weight: isCurrentUf ? 2.4 : 0.8,
      interactive: !isCurrentUf
    };
  }

  function computeStyleMun(feature) {
    if (GIS.level < 2 || !GIS.uf) {
      return { opacity: 0, fillOpacity: 0, interactive: false };
    }
    const munsInUf = fotMunsByUf[GIS.uf] || [];
    const vals = munsInUf
      .map((r) => {
        if (GIS.metricL2 === "unicas") return r[4];
        if (GIS.metricL2 === "ext_total") return r[5];
        if (GIS.metricL2 === "voltaram") return r[8];
        if (GIS.metricL2 === "tempo_medio") return r[12];
        return r[11];
      })
      .filter((v) => v > 0);
    const mn = vals.length ? Math.min(...vals) : 0;
    const mx = vals.length ? Math.max(...vals) : 1;
    const [cLow, cHigh] = getRampColors(GIS.metricL2);
    const use5Stops = GIS.metricL2 !== "voltaram" && GIS.metricL2 !== "tempo_medio";

    const cod = String(feature.properties.codarea);
    const val = getL2Value(cod);
    const isSelected = GIS.level === 3 && GIS.munCode === cod;
    const isHovered = GIS.hoveredId === cod;

    // No hover/toque ou no município em foco no Nível 3: retira totalmente o preenchimento (0% cor)
    // preservando apenas o contorno nítido sobre a imagem do Google Satellite Hybrid
    if (isSelected || isHovered) {
      return {
        fill: true,
        fillColor: "transparent",
        fillOpacity: 0.0,
        color: isSelected ? "#F97316" : "#fde047",
        weight: isSelected ? 3.4 : 2.6
      };
    }

    if (val === null || val === 0) {
      return {
        fill: true,
        fillColor: "#e2e8f0",
        fillOpacity: GIS.level === 3 ? 0.04 : 0.07,
        color: GIS.level === 3 ? "rgba(255, 255, 255, 0.42)" : "rgba(255, 255, 255, 0.62)",
        weight: GIS.level === 3 ? 0.7 : 0.85
      };
    }

    const norm = Math.pow(Math.max(0, (val - mn) / (mx - mn || 1)), 0.62);

    return {
      fill: true,
      fillColor: use5Stops ? sampleChoro5(norm) : lerpColor(cLow, cHigh, norm),
      fillOpacity: GIS.level === 3 ? 0.2 : 0.42,
      color: GIS.level === 3 ? "rgba(255, 255, 255, 0.5)" : "rgba(255, 255, 255, 0.78)",
      weight: GIS.level === 3 ? 0.8 : 0.95
    };
  }

  function refreshLayerStyles() {
    if (ufLayer) {
      ufLayer.setStyle(computeStyleUf);
      ufLayer.eachLayer((lyr) => {
        const el = lyr.getElement && lyr.getElement();
        if (!el) return;
        const sg = lyr.feature?.properties?.uf;
        const elevated = GIS.level === 1 && GIS.hoveredId === sg;
        el.classList.toggle("gis-uf-elevated", elevated);
      });
    }
    if (munLayer) munLayer.setStyle(computeStyleMun);

    if (GIS.level === 1) {
      const vals = Object.keys(ufStatsBySigla).map((k) => getL1Value(k));
      const mn = vals.length ? Math.min(...vals) : 0;
      const mx = vals.length ? Math.max(...vals, 1) : 1;
      const labelMap = {
        inativas_fim: "Inativas em 2025 (por UF)",
        pct_inat_fim: "Taxa de Inatividade 2025 (%)",
        unicas_inat: "Únicas Inativas 2016–2025",
        total_fim: "Total de Escolas Rurais 2025"
      };
      updateLegendBar(mn, mx, labelMap[GIS.metricL1], GIS.metricL1 === "pct_inat_fim", false);
    } else if (GIS.uf) {
      const munsInUf = fotMunsByUf[GIS.uf] || [];
      const vals = munsInUf
        .map((r) => {
          if (GIS.metricL2 === "unicas") return r[4];
          if (GIS.metricL2 === "ext_total") return r[5];
          if (GIS.metricL2 === "voltaram") return r[8];
          if (GIS.metricL2 === "tempo_medio") return r[12];
          return r[11];
        })
        .filter((v) => v > 0);
      const mn = vals.length ? Math.min(...vals) : 0;
      const mx = vals.length ? Math.max(...vals, 1) : 1;
      const labelMap2 = {
        par_2025: `Paralisadas 2025 (${GIS.uf})`,
        unicas: `Únicas Inativas 2016–2025 (${GIS.uf})`,
        ext_total: `Extintas Definitivas (${GIS.uf})`,
        voltaram: `Voltaram a Funcionar (${GIS.uf})`,
        tempo_medio: `Tempo Médio Paralisada (${GIS.uf})`
      };
      updateLegendBar(mn, mx, labelMap2[GIS.metricL2], GIS.metricL2 === "tempo_medio", true);
    }
  }

  function renderDossierPanel() {
    const panel = document.getElementById("gisDossierPanel");
    if (!panel) return;
    const fot = window.__FONT_OF_TRUTH__;
    if (!fot) return;

    if (GIS.level === 1) {
      const r25 = (fot.dados_filtrados?.resumo_anual_mat_doc_esc || []).find((x) => x.ano === 2025) || {};
      const brSem =
        (fot.views?.vw_qtd_escolas_sem_acumulado_ano || []).find((x) => (x.SG_UF || x.uf) === "BRASIL") || {};

      const sortedUfs = Object.values(ufStatsBySigla).sort(
        (a, b) => getL1Value(b.uf) - getL1Value(a.uf)
      );

      panel.innerHTML = `
        <div>
          <h3 class="gis-dossier-title">Brasil · 27 Unidades da Federação</h3>
          <p class="gis-dossier-sub">Passe o cursor ou toque sobre qualquer estado no mapa para ver a educação rural estadual, ou clique para aplicar <strong>Zoom In</strong> aos municípios (Nível 2).</p>
        </div>

        <div class="gis-mini-kpis">
          <div class="gis-mini-kpi">
            <div class="k-lbl">Total Rural (2025)</div>
            <div class="k-val">${fmtInt(r25.total_escolas_rurais)}</div>
            <div class="k-note">${fmtInt(r25.escolas_rurais_ativas)} em atividade</div>
          </div>
          <div class="gis-mini-kpi">
            <div class="k-lbl">Inativas em 2025</div>
            <div class="k-val" style="color:var(--c-par)">${fmtInt(r25.escolas_rurais_inativas)}</div>
            <div class="k-note">${fmtDec(r25.total_escolas_rurais ? (r25.escolas_rurais_inativas * 100) / r25.total_escolas_rurais : 0, 1)}% da rede rural</div>
          </div>
          <div class="gis-mini-kpi">
            <div class="k-lbl">Únicas na Década</div>
            <div class="k-val">${fmtInt(brSem.acumulado_2016_2025_inativas_rurais || 50960)}</div>
            <div class="k-note">Escolas distintas inativas</div>
          </div>
          <div class="gis-mini-kpi">
            <div class="k-lbl">Malha Municipal Total</div>
            <div class="k-val">5.570</div>
            <div class="k-note">4.124 municípios com escolas rurais inativas</div>
          </div>
        </div>

        <div style="font-size:11.5px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:0.04em">
          Ranking Estadual — Clique para Nível 2
        </div>
        <div class="gis-rank-list">
          ${sortedUfs
            .map((u, idx) => {
              const v = getL1Value(u.uf);
              const vTxt = GIS.metricL1 === "pct_inat_fim" ? `${fmtDec(v, 1)}%` : fmtInt(v);
              return `<div class="gis-rank-item" data-uf="${u.uf}">
                <span class="gis-rank-name">${idx + 1}. ${escHtml(u.nome)} (${u.uf})</span>
                <span class="gis-rank-val">${vTxt}</span>
              </div>`;
            })
            .join("")}
        </div>
      `;

      panel.querySelectorAll(".gis-rank-item[data-uf]").forEach((item) => {
        item.addEventListener("click", () => goToLevel2(item.getAttribute("data-uf")));
      });
      return;
    }

    if (GIS.level === 2 && GIS.uf) {
      const st = ufStatsBySigla[GIS.uf] || {};
      const ufGeo = ufGeoJsonCache[GIS.uf];
      const allFeatures = ufGeo?.features || [];
      const q = GIS.searchQuery.trim().toLowerCase();

      const enriched = allFeatures
        .map((f) => {
          const cod = String(f.properties.codarea);
          const row = fotMunByCode[cod];
          return {
            props: f.properties,
            row,
            val: getL2Value(cod) ?? -1
          };
        })
        .filter((item) => !q || item.props.nome.toLowerCase().includes(q) || String(item.props.codarea).includes(q))
        .sort((a, b) => b.val - a.val || a.props.nome.localeCompare(b.props.nome, "pt-BR"));

      const munsWithInat = (fotMunsByUf[GIS.uf] || []).length;

      panel.innerHTML = `
        <div>
          <span class="gis-level-tag">Nível 2 · Malha Municipal (${GIS.uf})</span>
          <h3 class="gis-dossier-title">${escHtml(st.nome || GIS.uf)} (${GIS.uf})</h3>
          <p class="gis-dossier-sub">Região ${escHtml(st.regiao || "")} · <strong>${fmtInt(allFeatures.length)}</strong> polígonos IBGE (<strong>${fmtInt(munsWithInat)}</strong> com escolas rurais inativas).</p>
        </div>

        <div class="gis-mini-kpis">
          <div class="gis-mini-kpi">
            <div class="k-lbl">Total Rural UF (2025)</div>
            <div class="k-val">${fmtInt(st.tot25)}</div>
            <div class="k-note">${fmtInt(st.at25)} ativas em 2025</div>
          </div>
          <div class="gis-mini-kpi">
            <div class="k-lbl">Inativas UF (2025)</div>
            <div class="k-val" style="color:var(--c-par)">${fmtInt(st.inat25)}</div>
            <div class="k-note">${fmtDec(st.pctInat25, 1)}% (${fmtInt(st.par25)} par. / ${fmtInt(st.ext25)} ext.)</div>
          </div>
          <div class="gis-mini-kpi">
            <div class="k-lbl">Únicas Inativas UF</div>
            <div class="k-val">${fmtInt(st.unicasInat)}</div>
            <div class="k-note">Acumulado 2016–2025</div>
          </div>
          <div class="gis-mini-kpi">
            <div class="k-lbl">Matrículas Rurais</div>
            <div class="k-val">${fmtInt(st.mat25)}</div>
            <div class="k-note">${fmtInt(st.doc25)} docentes em 2025</div>
          </div>
        </div>

        <div>
          <input type="search" class="gis-search-input" id="gisMunSearchInput" placeholder="Buscar município em ${GIS.uf} (nome ou código IBGE)..." value="${escHtml(GIS.searchQuery)}" />
        </div>

        <div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:0.04em">
          Municípios de ${GIS.uf} — Clique no mapa ou na lista para Nível 3
        </div>
        <div class="gis-rank-list">
          ${enriched
            .slice(0, 80)
            .map((it) => {
              const vTxt =
                it.val < 0
                  ? "0 (sem inativas)"
                  : GIS.metricL2 === "tempo_medio"
                  ? `${fmtDec(it.val, 1)} anos`
                  : fmtInt(it.val);
              return `<div class="gis-rank-item" data-cod="${it.props.codarea}">
                <span class="gis-rank-name">${escHtml(it.props.nome)}</span>
                <span class="gis-rank-val">${vTxt}</span>
              </div>`;
            })
            .join("")}
        </div>
      `;

      const searchEl = document.getElementById("gisMunSearchInput");
      if (searchEl) {
        searchEl.addEventListener("input", (e) => {
          GIS.searchQuery = e.target.value;
          renderDossierPanel();
        });
      }

      panel.querySelectorAll(".gis-rank-item[data-cod]").forEach((el) => {
        el.addEventListener("click", () => {
          const cod = String(el.getAttribute("data-cod"));
          const feat = (ufGeoJsonCache[GIS.uf]?.features || []).find(
            (f) => String(f.properties.codarea) === cod
          );
          if (feat) goToLevel3(feat.properties);
        });
      });
      return;
    }

    if (GIS.level === 3 && GIS.munProps) {
      // Usa exatamente o mesmo getCanonicalMunicipioViewModel do Popup Panel (#gisFloatingHud)!
      const vm = getCanonicalMunicipioViewModel(GIS.munProps.codarea, GIS.munProps);

      if (!vm.hasFot) {
        panel.innerHTML = `
          <div>
            <span class="gis-level-tag">Nível 3 · Detalhe Municipal</span>
            <h3 class="gis-dossier-title">${escHtml(vm.nome)} (${escHtml(vm.uf)})</h3>
            <p class="gis-dossier-sub">Código IBGE: <span class="mono">${escHtml(vm.codarea)}</span> · ${escHtml(vm.nomeUf)}</p>
          </div>
          <div class="gis-mini-kpi" style="padding:14px">
            <div class="k-lbl">Status no FONT_OF_TRUTH (2016–2025)</div>
            <div class="k-val" style="font-size:15px;margin-top:6px;color:var(--c-active)">Nenhuma escola rural inativa registrada</div>
            <div class="k-note" style="margin-top:6px;line-height:1.45">
              Este município integra oficialmente a malha territorial do IBGE para <strong>${escHtml(vm.nomeUf)}</strong>,
              mas não apresentou unidades rurais paralisadas ou extintas na série longitudinal filtrada (2016–2025).
            </div>
          </div>
          <button class="btn" id="btnDossierBackUf" type="button">← Voltar a todos os municípios de ${escHtml(vm.uf)}</button>
        `;
      } else {
        const saldoTxt = `${vm.saldoAtivas1625 >= 0 ? "+" : ""}${fmtInt(vm.saldoAtivas1625)}`;
        panel.innerHTML = `
          <div>
            <span class="gis-level-tag">Nível 3 · Dossiê Granular Criptografado</span>
            <h3 class="gis-dossier-title">${escHtml(vm.nome)} (${escHtml(vm.uf)})</h3>
            <p class="gis-dossier-sub">Código IBGE: <span class="mono">${escHtml(vm.codarea)}</span> · ${escHtml(vm.nomeUf)}</p>
          </div>

          <div class="gis-mini-kpis">
            <div class="gis-mini-kpi">
              <div class="k-lbl">Ativas (2016 → 2025)</div>
              <div class="k-val" style="color:var(--c-active)">${fmtInt(vm.ativas2016)} → ${fmtInt(vm.ativas2025)}</div>
              <div class="k-note">Saldo decenal: <strong>${saldoTxt}</strong> (${fmtDec(vm.varPctAtivas1625, 1)}%)</div>
            </div>
            <div class="gis-mini-kpi">
              <div class="k-lbl">Matrículas Rurais (2025)</div>
              <div class="k-val" style="color:var(--c-total)">${fmtInt(vm.matriculas2025)}</div>
              <div class="k-note">2016: ${fmtInt(vm.matriculas2016)} · Docentes 25: ${fmtInt(vm.docentes2025)}</div>
            </div>
            <div class="gis-mini-kpi">
              <div class="k-lbl">Estudantes / Docentes (2025)</div>
              <div class="k-val" style="color:var(--c-total)">${fmtInt(vm.matriculas2025)} <span style="color:var(--muted);font-weight:400">/</span> ${fmtInt(vm.docentes2025)}</div>
              <div class="k-note">Matrículas rurais / docentes rurais</div>
            </div>
            <div class="gis-mini-kpi">
              <div class="k-lbl">Proporção Estudante/Docente</div>
              <div class="k-val">${vm.docentes2025 ? fmtDec(vm.matriculas2025 / vm.docentes2025, 1) : "—"} <span style="font-size:11px;font-weight:500;color:var(--muted)">estud./doc.</span></div>
              <div class="k-note">${vm.matriculas2025 ? fmtDec((vm.docentes2025 * 100) / vm.matriculas2025, 1) : "—"}% (docentes por 100 estudantes)</div>
            </div>
            <div class="gis-mini-kpi">
              <div class="k-lbl">Únicas Inativas (16–25)</div>
              <div class="k-val">${fmtInt(vm.unicasInativas)}</div>
              <div class="k-note">De ${fmtInt(vm.escolasUnicasPeriodo)} escolas únicas</div>
            </div>
            <div class="gis-mini-kpi">
              <div class="k-lbl">Paralisadas / Extintas</div>
              <div class="k-val" style="color:var(--c-par)">${fmtInt(vm.paralisadas2025)} <span style="color:var(--muted);font-weight:400">/</span> <span style="color:var(--c-ext)">${fmtInt(vm.extintasTotal)}</span></div>
              <div class="k-note">Paral. em 2025 / Extintas década</div>
            </div>
          </div>

          <div id="gisEncryptedMunBox" style="padding:12px;border-radius:10px;background:var(--bg-subtle);border:1px solid var(--border)">
            <div style="font-size:11px;color:var(--muted)" class="mono">🔒 Descriptografando série anual e escolas do município (AES-256-GCM)...</div>
          </div>

          <button class="btn" id="btnDossierBackUf" type="button">← Voltar ao Nível 2 (${escHtml(vm.uf)} · Todos os Municípios)</button>
        `;

        if (window.__SECURITY_VAULT__ && typeof window.__SECURITY_VAULT__.queryUfGranular === "function") {
          const requestedCode = String(vm.codarea);
          window.__SECURITY_VAULT__.queryUfGranular(vm.uf).then((ufShard) => {
            if (GIS.level !== 3 || String(GIS.munCode) !== requestedCode) return;
            const box = document.getElementById("gisEncryptedMunBox");
            if (!box) return;

            const series = ufShard?.mun_series?.[requestedCode] || [];
            const munSchools = (ufShard?.schools || []).filter((s) => String(s[2]) === requestedCode);
            const depLabels = { 1: "Federal", 2: "Estadual", 3: "Municipal", 4: "Privada" };

            let svgHtml = "";
            if (series.length > 1) {
              const w = 320, h = 110, padL = 30, padR = 12, padT = 12, padB = 20;
              const iw = w - padL - padR, ih = h - padT - padB;
              const maxV = Math.max(1, ...series.map((r) => Math.max(r[2] || 0, r[3] || 0)));
              const px = (i) => padL + (i / (series.length - 1)) * iw;
              const py = (v) => padT + ih - (v / maxV) * ih;
              const ptsAct = series.map((r, i) => `${px(i).toFixed(1)},${py(r[2] || 0).toFixed(1)}`).join(" ");
              const ptsInat = series.map((r, i) => `${px(i).toFixed(1)},${py(r[3] || 0).toFixed(1)}`).join(" ");
              svgHtml = `
                <div style="font-size:10.5px;font-weight:750;text-transform:uppercase;color:var(--muted);margin-bottom:4px">
                  Curva Anual Municipal (${series[0][0]}–${series[series.length - 1][0]}) · Verde=Ativas | Âmbar=Inativas
                </div>
                <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;display:block;margin-bottom:8px">
                  <line x1="${padL}" y1="${padT + ih}" x2="${w - padR}" y2="${padT + ih}" stroke="var(--border)" stroke-width="1"/>
                  <text x="${padL - 4}" y="${padT + 8}" text-anchor="end" font-size="9.5" fill="var(--muted)">${fmtInt(maxV)}</text>
                  <text x="${padL}" y="${h - 4}" font-size="9.5" fill="var(--muted)">${series[0][0]}</text>
                  <text x="${w - padR}" y="${h - 4}" text-anchor="end" font-size="9.5" fill="var(--muted)">${series[series.length - 1][0]}</text>
                  <polyline fill="none" stroke="var(--c-active)" stroke-width="2.2" points="${ptsAct}"/>
                  <polyline fill="none" stroke="var(--c-par)" stroke-width="2.2" points="${ptsInat}"/>
                </svg>
              `;
            }

            const renderSchoolCards = (qText = "") => {
              const q = qText.trim().toLowerCase();
              const filtered = q
                ? munSchools.filter((s) => `${s[0]} ${s[1]}`.toLowerCase().includes(q))
                : munSchools;
              const shown = filtered.slice(0, 25);
              return shown.map((s) => {
                const mask = String(s[5] || "0000000000");
                const blocks = mask.split("").map((ch, idx) => {
                  const isExt = ch === "3" || ch === "4";
                  const col = ch === "1" ? "var(--c-active)" : ch === "2" ? "var(--c-par)" : isExt ? "var(--c-ext)" : "var(--border)";
                  const stLbl = ch === "1" ? "Ativa" : ch === "2" ? "Paralisada" : isExt ? "Extinta" : "Sem registro";
                  return `<span title="${2016 + idx}: ${stLbl}" style="flex:1;height:7px;border-radius:2px;background:${col}"></span>`;
                }).join("");
                const alertHtml = s[9] >= 2
                  ? `<span style="font-size:9.5px;padding:1px 5px;border-radius:4px;background:var(--c-ext-soft);color:var(--c-ext);font-weight:700">⚠️ Ativa s/ equipe</span>`
                  : s[9] === 1
                    ? `<span style="font-size:9.5px;padding:1px 5px;border-radius:4px;background:var(--c-par-soft);color:var(--c-par);font-weight:700">Cód. 88888</span>`
                    : "";
                return `
                  <div style="padding:8px 9px;border-radius:8px;background:var(--bg-surface);border:1px solid var(--border);margin-bottom:6px">
                    <div style="display:flex;justify-content:space-between;gap:6px;align-items:flex-start">
                      <strong style="font-size:11.5px;color:var(--ink);line-height:1.25">${escHtml(s[1])}</strong>
                      <span class="mono" style="font-size:10px;color:var(--muted)">#${escHtml(s[0])}</span>
                    </div>
                    <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:4px 0;font-size:10.5px;color:var(--muted)">
                      <span>${depLabels[s[4]] || "Municipal"}</span>
                      <span>· Matr.: <strong>${fmtInt(s[6])}</strong></span>
                      <span>· Doc.: <strong>${fmtInt(s[7])}</strong></span>
                      ${alertHtml}
                    </div>
                    <div style="display:flex;gap:2px;margin-top:4px" aria-label="Linha do tempo 2016 a 2025">${blocks}</div>
                  </div>
                `;
              }).join("");
            };

            box.innerHTML = `
              ${svgHtml}
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:6px">
                <span style="font-size:10.5px;font-weight:750;text-transform:uppercase;color:var(--muted)">
                  Escolas Rurais (${fmtInt(munSchools.length)})
                </span>
                <input id="gisMunSchoolFilter" type="text" placeholder="Filtrar escola..." style="padding:4px 8px;font-size:11px;border-radius:6px;border:1px solid var(--border);background:var(--bg-surface);color:var(--ink);max-width:145px"/>
              </div>
              <div id="gisMunSchoolsList" style="max-height:240px;overflow-y:auto;padding-right:2px">
                ${renderSchoolCards("")}
              </div>
            `;
            const inp = document.getElementById("gisMunSchoolFilter");
            const lst = document.getElementById("gisMunSchoolsList");
            if (inp && lst) {
              inp.addEventListener("input", (e) => {
                lst.innerHTML = renderSchoolCards(e.target.value);
              });
            }
          }).catch(() => {});
        }
      }

      const bBack = document.getElementById("btnDossierBackUf");
      if (bBack) bBack.addEventListener("click", () => goToLevel2(GIS.uf));
    }
  }

  function clearMunicipalityLayer() {
    if (munLayer && map) {
      map.removeLayer(munLayer);
      munLayer = null;
    }
  }

  function bindMunLayerEvents(layerInstance) {
    layerInstance.eachLayer((lyr) => {
      const p = lyr.feature?.properties || {};
      const cod = String(p.codarea || "");

      const onMunHighlight = () => {
        if (GIS.level < 2) return;
        GIS.hoveredId = cod;
        refreshLayerStyles();
        if (!L.Browser.ie && !L.Browser.opera && !L.Browser.edge) {
          lyr.bringToFront();
        }

        const vm = getCanonicalMunicipioViewModel(cod, p);
        if (GIS.level === 2) {
          showFloatingHud(
            `Nível 2 · Município IBGE ${vm.codarea}`,
            `${vm.nome} (${vm.uf})`,
            vm.summaryRows,
            "Clique ou toque no polígono para abrir o Dossiê Granular (Nível 3)"
          );
        } else if (GIS.level === 3) {
          const isSelected = GIS.munCode === cod;
          showFloatingHud(
            isSelected
              ? `Nível 3 Selecionado · IBGE ${vm.codarea}`
              : `Inspeção de Vizinho (Hover) · IBGE ${vm.codarea}`,
            `${vm.nome} (${vm.uf})`,
            vm.summaryRows,
            isSelected
              ? "Correspondência 1:1 com o Dossiê Editorial ao lado"
              : `Clique para alternar o Nível 3 para ${vm.nome} (ao sair com o mouse, retorna a ${GIS.munProps?.nome || "selecionado"})`
          );
        }
      };

      lyr.on("mouseover", onMunHighlight);
      lyr.on("mousedown", onMunHighlight);

      const el = lyr.getElement && lyr.getElement();
      if (el) {
        el.addEventListener("touchstart", onMunHighlight, { passive: true });
      }

      lyr.on("mouseout", () => {
        if (GIS.level === 2) {
          GIS.hoveredId = null;
          refreshLayerStyles();
          hideFloatingHud();
        } else if (GIS.level === 3 && GIS.munProps) {
          GIS.hoveredId = String(GIS.munProps.codarea);
          refreshLayerStyles();
          showPinnedLevel3Hud();
        }
      });

      lyr.on("click", (ev) => {
        L.DomEvent.stopPropagation(ev);
        goToLevel3(p);
      });
    });
  }

  function goToLevel1() {
    GIS.level = 1;
    GIS.uf = null;
    GIS.munCode = null;
    GIS.munProps = null;
    GIS.searchQuery = "";
    GIS.hoveredId = null;
    touchSelectedUf = null;
    clearMunicipalityLayer();
    hideFloatingHud();

    if (map) {
      map.fitBounds([[-33.75, -73.99], [5.27, -34.79]], {
        padding: [8, 8],
        maxZoom: 6,
        animate: true
      });
    }
    syncToolbarControls();
    refreshLayerStyles();
    renderDossierPanel();
  }

  async function goToLevel2(ufSigla) {
    if (!ufSigla) return;
    const sg = ufSigla.toUpperCase();
    GIS.level = 2;
    GIS.uf = sg;
    GIS.munCode = null;
    GIS.munProps = null;
    GIS.hoveredId = null;
    touchSelectedUf = null;
    hideFloatingHud();

    const ufMeta = spatialIndex?.ufs?.[sg];
    if (ufMeta?.bbox) {
      fitBbox(ufMeta.bbox, 28);
    }

    if (!ufGeoJsonCache[sg]) {
      setLoading(true, `Carregando malha QGIS / IBGE de ${sg}...`);
      try {
        if (!ufGeoJsonCache[`__inflight_${sg}`]) {
          ufGeoJsonCache[`__inflight_${sg}`] = fetch(`./data/gis/uf/UF_${sg}.geojson`, {
            cache: "force-cache",
            credentials: "same-origin"
          }).then((resp) => {
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            return resp.json();
          });
        }
        ufGeoJsonCache[sg] = await ufGeoJsonCache[`__inflight_${sg}`];
      } catch (err) {
        console.error("[QGIS WebMap] Erro ao carregar UF GeoJSON:", err);
        setLoading(false);
        return;
      } finally {
        delete ufGeoJsonCache[`__inflight_${sg}`];
      }
      setLoading(false);
    }

    clearMunicipalityLayer();
    munLayer = L.geoJSON(ufGeoJsonCache[sg], {
      style: computeStyleMun
    }).addTo(map);
    bindMunLayerEvents(munLayer);

    syncToolbarControls();
    refreshLayerStyles();
    renderDossierPanel();

    const ufNome = ufStatsBySigla[sg]?.nome;
    if (ufNome && window.__DASHBOARD_API__) {
      window.__DASHBOARD_API__.setScopeUF(ufNome, null);
    }
  }

  function goToLevel3(munProps) {
    if (!munProps) return;
    GIS.level = 3;
    GIS.munCode = String(munProps.codarea);
    GIS.munProps = munProps;
    GIS.hoveredId = String(munProps.codarea);

    if (munProps.bbox) {
      fitBbox(munProps.bbox, 52);
    }

    showPinnedLevel3Hud();
    syncToolbarControls();
    refreshLayerStyles();
    renderDossierPanel();

    const vm = getCanonicalMunicipioViewModel(munProps.codarea, munProps);
    const ufNome = ufStatsBySigla[vm.uf]?.nome;
    if (ufNome && window.__DASHBOARD_API__) {
      window.__DASHBOARD_API__.setScopeUF(ufNome, vm);
    }
  }

  async function initQgisLeafletOnce() {
    if (map) return;
    if (initializingPromise) return initializingPromise;

    initializingPromise = (async () => {
      buildFotIndexes();

      const [idxResp, brResp, specResp] = await Promise.all([
        fetch("./data/gis/gis_spatial_index.json", { cache: "force-cache", credentials: "same-origin" }),
        fetch("./data/gis/brasil_ufs.geojson", { cache: "force-cache", credentials: "same-origin" }),
        fetch("./data/gis/qgis_map_spec.json", { cache: "force-cache", credentials: "same-origin" }).catch(() => null)
      ]);
      spatialIndex = await idxResp.json();
      brasilUfsGeoJson = await brResp.json();
      if (specResp && specResp.ok) {
        qgisSpec = await specResp.json();
      }

      const container = document.getElementById("qgisMapCanvas");
      if (!container) return;
      container.innerHTML = "";

      map = L.map(container, {
        center: [-14.235, -53.2],
        zoom: 4.5,
        zoomSnap: 0.25,
        zoomDelta: 0.5,
        minZoom: 3,
        maxZoom: 20,
        zoomControl: true,
        preferCanvas: false
      });

      applyBasemapStyle();

      ufLayer = L.geoJSON(brasilUfsGeoJson, {
        style: computeStyleUf
      }).addTo(map);

      let lastPointerType = "mouse";

      map.on("click", () => {
        if (GIS.level === 1 && touchSelectedUf) {
          touchSelectedUf = null;
          GIS.hoveredId = null;
          refreshLayerStyles();
          hideFloatingHud();
        }
      });

      ufLayer.eachLayer((lyr) => {
        const sg = lyr.feature?.properties?.uf;
        const el = lyr.getElement && lyr.getElement();
        if (el) {
          el.addEventListener("pointerdown", (e) => {
            lastPointerType = e.pointerType || "mouse";
          }, { passive: true });
        }

        const focusState = (isTouch = false) => {
          if (GIS.level !== 1) return;
          cancelHideFloatingHud();
          GIS.hoveredId = sg;
          refreshLayerStyles();
          if (!L.Browser.ie && !L.Browser.opera && !L.Browser.edge) {
            lyr.bringToFront();
          }
          const st = ufStatsBySigla[sg];
          if (st) {
            showLevel1StateCard(st, { isTouch });
          }
        };

        lyr.on("mouseover", () => {
          if (lastPointerType === "touch") return;
          focusState(false);
        });

        lyr.on("mouseout", () => {
          if (GIS.level !== 1 || touchSelectedUf) return;
          scheduleHideFloatingHud(180);
        });

        lyr.on("click", (ev) => {
          if (GIS.level !== 1) return;
          L.DomEvent.stopPropagation(ev);
          const orig = ev.originalEvent;
          const isTouch =
            lastPointerType === "touch" ||
            (orig && orig.pointerType === "touch") ||
            (window.matchMedia && window.matchMedia("(hover: none)").matches);

          if (isTouch) {
            if (touchSelectedUf !== sg) {
              touchSelectedUf = sg;
              focusState(true);
              return;
            }
            touchSelectedUf = null;
            goToLevel2(sg);
            return;
          }

          touchSelectedUf = null;
          goToLevel2(sg);
        });
      });

      const backBtn = document.getElementById("btnGisBackLevel");
      if (backBtn) {
        backBtn.addEventListener("click", () => {
          if (GIS.level === 3 && GIS.uf) {
            GIS.level = 2;
            GIS.munCode = null;
            GIS.munProps = null;
            GIS.hoveredId = null;
            hideFloatingHud();
            const ufMeta = spatialIndex?.ufs?.[GIS.uf];
            if (ufMeta?.bbox) fitBbox(ufMeta.bbox, 28);
            const ufNome = ufStatsBySigla[GIS.uf]?.nome;
            if (ufNome && window.__DASHBOARD_API__) {
              window.__DASHBOARD_API__.setScopeUF(ufNome, null);
            }
            syncToolbarControls();
            refreshLayerStyles();
            renderDossierPanel();
          } else if (GIS.level === 2) {
            if (window.__DASHBOARD_API__) {
              window.__DASHBOARD_API__.setScopeUF("BRASIL", null);
            }
            goToLevel1();
          }
        });
      }

      const metricSel = document.getElementById("gisMetricSelect");
      if (metricSel) {
        metricSel.addEventListener("change", (e) => {
          if (GIS.level === 1) GIS.metricL1 = e.target.value;
          else GIS.metricL2 = e.target.value;
          refreshLayerStyles();
          renderDossierPanel();
        });
      }

      const obs = new MutationObserver(() => {
        refreshLayerStyles();
      });
      obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

      goToLevel1();
    })();

    return initializingPromise;
  }

  window.__onActivateGisTab = async function (dashboardState) {
    try {
      await initQgisLeafletOnce();
      if (map) {
        setTimeout(() => map.invalidateSize(), 60);
        setTimeout(() => map.invalidateSize(), 300);
        if (!window.__gisResizeBound) {
          window.__gisResizeBound = true;
          window.addEventListener("resize", () => map && map.invalidateSize());
        }
      }
      if (dashboardState && dashboardState.uf && dashboardState.uf !== "BRASIL") {
        const fot = window.__FONT_OF_TRUTH__;
        const match = (fot?.metadata?.uf_meta || []).find((u) => u.nome === dashboardState.uf);
        if (match && GIS.level === 1) {
          await goToLevel2(match.uf);
        }
      } else {
        refreshLayerStyles();
        renderDossierPanel();
      }
    } catch (err) {
      console.error("[QGIS WebMap] Falha na inicialização do mapa:", err);
    }
  };
}

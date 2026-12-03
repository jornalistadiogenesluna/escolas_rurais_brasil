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

  function getRampColors(metricKey) {
    const dark = isDarkTheme();
    if (metricKey === "ext_total") {
      return dark ? ["#4c0519", "#fb7185"] : ["#ffe4e6", "#be123c"];
    }
    if (metricKey === "voltaram" || metricKey === "total_fim") {
      return dark ? ["#11423b", "#2dd4bf"] : ["#dcfce7", "#0f766e"];
    }
    if (metricKey === "tempo_medio") {
      return dark ? ["#2e1065", "#c084fc"] : ["#ede9fe", "#6d28d9"];
    }
    return dark ? ["#451a03", "#f59e0b"] : ["#fef3c7", "#b45309"];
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
      const par25 = rLast.escolas_rurais_paralisadas || 0;
      const ext25 = rLast.escolas_rurais_extintas || 0;
      const inat16 = rFirst.escolas_rurais_inativas || 0;

      ufStatsBySigla[u.uf] = {
        uf: u.uf,
        nome: u.nome,
        regiao: u.regiao,
        tot25,
        inat25,
        at25,
        par25,
        ext25,
        pctInat25: tot25 ? (inat25 * 100.0) / tot25 : 0,
        saldoInat: inat25 - inat16,
        unicasInat: unicasByUf[u.uf] || 0,
        mat25: rLast.total_matriculas_rurais || 0,
        doc25: rLast.total_docentes_rurais || 0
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
      // Índices verificados de AgenteExtratorFontOfTruth.municipios_colunas:
      // 0: CO_MUNICIPIO, 1: NO_MUNICIPIO, 2: SG_UF, 3: NO_UF,
      // 4: ESCOLAS_UNICAS_INATIVAS, 5: EXTINTAS_TOTAL, 6: EXTINTAS_DIRETAS,
      // 7: PARALISADAS_DEPOIS_EXTINTAS, 8: VOLTARAM_A_FUNCIONAR,
      // 9: PERMANECERAM_ATIVAS_2025, 10: REINCIDIRAM_APOS_REATIVACAO,
      // 11: PARALISADAS_EM_2025, 12: TEMPO_MEDIO_PARALISADA_ANOS,
      // 13: TEMPO_MAXIMO_ANOS, 14: FAIXA_1_2_ANOS, 15: FAIXA_3_5_ANOS,
      // 16: FAIXA_6_9_ANOS, 17: FAIXA_10_ANOS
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
        faixas: [
          { label: "1 a 2 anos", val: row[14], color: "var(--c-total)" },
          { label: "3 a 5 anos", val: row[15], color: "var(--c-par)" },
          { label: "6 a 9 anos", val: row[16], color: "#ea580c" },
          { label: "10 anos (toda série)", val: row[17], color: "var(--c-ext)" }
        ],
        summaryRows: [
          ["Únicas Inativas (2016–2025)", fmtInt(row[4])],
          ["Paralisadas em 2025", fmtInt(row[11])],
          ["Extintas Total", `${fmtInt(row[5])} (${fmtInt(row[6])} dir. + ${fmtInt(row[7])} pós-par.)`],
          ["Voltaram a Funcionar", `${fmtInt(row[8])} (${fmtInt(row[9])} ativas + ${fmtInt(row[10])} reinc.)`],
          ["Tempo Médio / Máximo", `${fmtDec(row[12], 2)} a / ${fmtInt(row[13])} a`]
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
    map.fitBounds(bounds, { padding: [padPx, padPx], maxZoom: GIS.level === 3 ? 11 : 9, animate: true });
  }

  function setLoading(visible, text = "Carregando camada municipal QGIS / IBGE...") {
    const pill = document.getElementById("gisLoadingPill");
    if (!pill) return;
    pill.textContent = text;
    pill.classList.toggle("hidden", !visible);
  }

  function showFloatingHud(eyebrow, title, rows, hint) {
    const hud = document.getElementById("gisFloatingHud");
    if (!hud) return;
    const gridHtml = rows
      .map(([k, v]) => `<span class="gis-hud-k">${escHtml(k)}</span><span class="gis-hud-v">${escHtml(v)}</span>`)
      .join("");
    hud.innerHTML = `
      <div class="gis-hud-eyebrow">${escHtml(eyebrow)}</div>
      <div class="gis-hud-title">${escHtml(title)}</div>
      <div class="gis-hud-grid">${gridHtml}</div>
      ${hint ? `<div class="gis-hud-hint">${escHtml(hint)}</div>` : ""}
    `;
    hud.classList.remove("hidden");
  }

  function hideFloatingHud() {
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
    const [cLow, cHigh] = getRampColors(GIS.level === 1 ? GIS.metricL1 : GIS.metricL2);
    const fmt = (n) => (isPercentOrDec ? fmtDec(n, 1) : fmtInt(n));
    const qgisTag = qgisSpec?.qgis_version ? `QGIS ${qgisSpec.qgis_version.split("-")[0]} · EPSG:4326` : "QGIS · IBGE";
    el.innerHTML = `
      <strong style="color:var(--ink)">${escHtml(metricLabel)}:</strong>
      <span class="mono">${fmt(minVal)}</span>
      <span class="gis-grad-Ramp" style="background:linear-gradient(90deg, ${cLow}, ${cHigh})"></span>
      <span class="mono">${fmt(maxVal)}</span>
      ${
        showZeroChip
          ? `<span class="gis-zero-chip"><span class="swatch" style="background:rgba(148,163,184,0.28);border:1px solid #94a3b8"></span>Sem inativas rurais</span>`
          : ""
      }
      <span class="gis-zero-chip" style="color:var(--c-active);font-weight:700">${escHtml(qgisTag)}</span>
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

  const LocalGraticuleLayer = L.GridLayer.extend({
    createTile: function () {
      const tile = document.createElement("canvas");
      const size = this.getTileSize();
      tile.width = size.x;
      tile.height = size.y;
      const ctx = tile.getContext("2d");
      const effId = resolveEffectiveBasemapId();
      const cfg = BASEMAP_TILES[effId] || BASEMAP_TILES.qgis_dark;
      ctx.fillStyle = cfg.bg;
      ctx.fillRect(0, 0, size.x, size.y);
      ctx.strokeStyle = cfg.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(size.x, 0);
      ctx.moveTo(0, 0);
      ctx.lineTo(0, size.y);
      ctx.stroke();
      return tile;
    }
  });

  function applyBasemapStyle() {
    if (!map) return;
    const effId = resolveEffectiveBasemapId();
    const cfg = BASEMAP_TILES[effId] || BASEMAP_TILES.qgis_dark;
    const container = map.getContainer();
    if (container) {
      container.style.backgroundColor = cfg.bg;
    }
    if (tileLayer) {
      map.removeLayer(tileLayer);
    }
    tileLayer = new LocalGraticuleLayer({
      maxZoom: 18,
      attribution: cfg.attribution
    }).addTo(map);
    tileLayer.bringToBack();
  }

  function computeStyleUf(feature) {
    const sg = feature.properties.uf;
    const dark = isDarkTheme() || resolveEffectiveBasemapId() === "high_contrast";
    const isHighContrast = resolveEffectiveBasemapId() === "high_contrast";

    if (GIS.level === 1) {
      const vals = Object.keys(ufStatsBySigla).map((k) => getL1Value(k));
      const mn = Math.min(...vals);
      const mx = Math.max(...vals, 1);
      const [cLow, cHigh] = getRampColors(GIS.metricL1);
      const val = getL1Value(sg);
      const norm = Math.pow(Math.max(0, (val - mn) / (mx - mn || 1)), 0.68);
      const isHov = GIS.hoveredId === sg;
      return {
        fillColor: lerpColor(cLow, cHigh, norm),
        fillOpacity: isHov ? 0.94 : isHighContrast ? 0.88 : 0.82,
        color: isHov ? (dark ? "#ffffff" : "#0f172a") : dark ? "#1e293b" : "#ffffff",
        weight: isHov ? 2.6 : 1.15
      };
    }

    const isCurrentUf = sg === GIS.uf;
    return {
      fillColor: "#0f172a",
      fillOpacity: isCurrentUf ? 0.0 : 0.25,
      color: isCurrentUf ? "#0d9488" : "#64748b",
      weight: isCurrentUf ? 2.4 : 0.8,
      interactive: !isCurrentUf
    };
  }

  function computeStyleMun(feature) {
    if (GIS.level < 2 || !GIS.uf) {
      return { opacity: 0, fillOpacity: 0, interactive: false };
    }
    const dark = isDarkTheme() || resolveEffectiveBasemapId() === "high_contrast";
    const isHighContrast = resolveEffectiveBasemapId() === "high_contrast";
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

    const cod = String(feature.properties.codarea);
    const val = getL2Value(cod);
    const isSelected = GIS.level === 3 && GIS.munCode === cod;
    const isHovered = GIS.hoveredId === cod;

    if (val === null || val === 0) {
      return {
        fillColor: dark ? "#1e293b" : "#e2e8f0",
        fillOpacity: isSelected ? 0.55 : isHovered ? 0.48 : 0.24,
        color: isSelected
          ? "#2dd4bf"
          : isHovered
          ? dark
            ? "#f8fafc"
            : "#0f172a"
          : dark
          ? "#334155"
          : "#94a3b8",
        weight: isSelected ? 3.2 : isHovered ? 2.0 : 0.65
      };
    }

    const norm = Math.pow(Math.max(0, (val - mn) / (mx - mn || 1)), 0.62);
    const dimOthers = GIS.level === 3 && !isSelected && !isHovered;

    return {
      fillColor: lerpColor(cLow, cHigh, norm),
      fillOpacity: isSelected ? 0.92 : isHovered ? 0.88 : dimOthers ? 0.36 : isHighContrast ? 0.86 : 0.8,
      color: isSelected
        ? dark
          ? "#5eead4"
          : "#0f172a"
        : isHovered
        ? dark
          ? "#ffffff"
          : "#0f172a"
        : dark
        ? "#0f172a"
        : "#ffffff",
      weight: isSelected ? 3.4 : isHovered ? 2.1 : 0.75
    };
  }

  function refreshLayerStyles() {
    if (ufLayer) ufLayer.setStyle(computeStyleUf);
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
          <span class="gis-level-tag">Nível 1 · Escala Nacional (QGIS + IBGE)</span>
          <h3 class="gis-dossier-title">Brasil · 27 Unidades da Federação</h3>
          <p class="gis-dossier-sub">Passe o cursor ou clique sobre qualquer estado no mapa para aplicar <strong>Zoom In</strong> aos municípios (Nível 2).</p>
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
            <div class="k-lbl">Malha QGIS / IBGE</div>
            <div class="k-val">5.570</div>
            <div class="k-note">4.124 com inativas rurais</div>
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
        const totalFaixas = vm.faixas.reduce((acc, b) => acc + (b.val || 0), 0) || 1;

        panel.innerHTML = `
          <div>
            <span class="gis-level-tag">Nível 3 · Dossiê Granular Municipal</span>
            <h3 class="gis-dossier-title">${escHtml(vm.nome)} (${escHtml(vm.uf)})</h3>
            <p class="gis-dossier-sub">Código IBGE: <span class="mono">${escHtml(vm.codarea)}</span> · ${escHtml(vm.nomeUf)}</p>
          </div>

          <div class="gis-mini-kpis">
            <div class="gis-mini-kpi">
              <div class="k-lbl">Únicas Inativas (2016–2025)</div>
              <div class="k-val">${fmtInt(vm.unicasInativas)}</div>
              <div class="k-note">Acumulado municipal (16–25)</div>
            </div>
            <div class="gis-mini-kpi">
              <div class="k-lbl">Paralisadas em 2025</div>
              <div class="k-val" style="color:var(--c-par)">${fmtInt(vm.paralisadas2025)}</div>
              <div class="k-note">Estoque paralisado no último ano</div>
            </div>
            <div class="gis-mini-kpi">
              <div class="k-lbl">Extintas Total</div>
              <div class="k-val" style="color:var(--c-ext)">${fmtInt(vm.extintasTotal)}</div>
              <div class="k-note">${fmtInt(vm.extintasDiretas)} dir. + ${fmtInt(vm.extintasPosParalisacao)} pós-par.</div>
            </div>
            <div class="gis-mini-kpi">
              <div class="k-lbl">Voltaram a Funcionar</div>
              <div class="k-val" style="color:var(--c-active)">${fmtInt(vm.voltaramTotal)}</div>
              <div class="k-note">${fmtInt(vm.permaneceramAtivas2025)} ativas + ${fmtInt(vm.reincidiramAposReativacao)} reinc.</div>
            </div>
            <div class="gis-mini-kpi">
              <div class="k-lbl">Tempo Médio Paralisada</div>
              <div class="k-val">${fmtDec(vm.tempoMedioAnos, 2)} a</div>
              <div class="k-note">Duração média observada</div>
            </div>
            <div class="gis-mini-kpi">
              <div class="k-lbl">Tempo Máximo</div>
              <div class="k-val">${fmtInt(vm.tempoMaximoAnos)} anos</div>
              <div class="k-note">Maior janela paralisada</div>
            </div>
          </div>

          <div style="padding:12px;border-radius:10px;background:var(--bg-subtle);border:1px solid var(--border)">
            <div style="font-size:11px;font-weight:750;text-transform:uppercase;letter-spacing:0.04em;color:var(--muted);margin-bottom:6px">
              Distribuição por Faixa de Tempo Paralisada
            </div>
            ${vm.faixas
              .map((b) => {
                const pct = ((b.val || 0) * 100) / totalFaixas;
                return `<div class="gis-band-row">
                  <span style="color:var(--ink-2);font-weight:600">${b.label}</span>
                  <div class="gis-band-track"><div class="gis-band-fill" style="width:${pct.toFixed(1)}%;background:${b.color}"></div></div>
                  <span class="mono" style="text-align:right;font-weight:700">${fmtInt(b.val)} (${fmtDec(pct, 0)}%)</span>
                </div>`;
              })
              .join("")}
          </div>

          <button class="btn" id="btnDossierBackUf" type="button">← Voltar ao Nível 2 (${escHtml(vm.uf)} · Todos os Municípios)</button>
        `;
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

      lyr.on("mouseover", () => {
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
      });

      lyr.on("mouseout", () => {
        if (GIS.level === 2) {
          GIS.hoveredId = null;
          refreshLayerStyles();
          hideFloatingHud();
        } else if (GIS.level === 3 && GIS.munProps) {
          GIS.hoveredId = String(GIS.munProps.codarea);
          refreshLayerStyles();
          // CORREÇÃO CRÍTICA (FUNÇÃO 6): Restaura imediatamente o município selecionado no Nível 3!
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
    clearMunicipalityLayer();
    hideFloatingHud();

    if (spatialIndex?.brasil_bbox) {
      fitBbox(spatialIndex.brasil_bbox, 20);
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
    hideFloatingHud();

    const ufMeta = spatialIndex?.ufs?.[sg];
    if (ufMeta?.bbox) {
      fitBbox(ufMeta.bbox, 28);
    }

    if (!ufGeoJsonCache[sg]) {
      setLoading(true, `Carregando malha QGIS / IBGE de ${sg}...`);
      try {
        const resp = await fetch(`./data/gis/uf/UF_${sg}.geojson`);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        ufGeoJsonCache[sg] = await resp.json();
      } catch (err) {
        console.error("[QGIS WebMap] Erro ao carregar UF GeoJSON:", err);
        setLoading(false);
        return;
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

    // Exibe exatamente o mesmo ViewModel canônico no Popup Panel (#gisFloatingHud) e no Painel Editorial (#gisDossierPanel)
    showPinnedLevel3Hud();
    syncToolbarControls();
    refreshLayerStyles();
    renderDossierPanel();

    // Notifica o banner editorial superior sobre o município inspecionado no Nível 3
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
        fetch("./data/gis/gis_spatial_index.json"),
        fetch("./data/gis/brasil_ufs.geojson"),
        fetch("./data/gis/qgis_map_spec.json").catch(() => null)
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
        center: [-14.235, -51.925],
        zoom: 4,
        minZoom: 3,
        maxZoom: 17,
        zoomControl: true,
        preferCanvas: false
      });

      applyBasemapStyle();

      ufLayer = L.geoJSON(brasilUfsGeoJson, {
        style: computeStyleUf
      }).addTo(map);

      ufLayer.eachLayer((lyr) => {
        const sg = lyr.feature?.properties?.uf;
        lyr.on("mouseover", () => {
          if (GIS.level !== 1) return;
          GIS.hoveredId = sg;
          refreshLayerStyles();
          if (!L.Browser.ie && !L.Browser.opera && !L.Browser.edge) {
            lyr.bringToFront();
          }
          const st = ufStatsBySigla[sg];
          if (st) {
            showFloatingHud(
              `Nível 1 · Estado (${st.regiao})`,
              `${st.nome} (${st.uf})`,
              [
                ["Total Rural (2025)", fmtInt(st.tot25)],
                ["Inativas em 2025", `${fmtInt(st.inat25)} (${fmtDec(st.pctInat25, 1)}%)`],
                ["Únicas Inativas (Década)", fmtInt(st.unicasInat)],
                ["Saldo (2016 → 2025)", `${st.saldoInat >= 0 ? "+" : ""}${fmtInt(st.saldoInat)}`]
              ],
              "Clique ou toque no polígono para Zoom In nos municípios (Nível 2)"
            );
          }
        });

        lyr.on("mouseout", () => {
          if (GIS.level !== 1) return;
          GIS.hoveredId = null;
          refreshLayerStyles();
          hideFloatingHud();
        });

        lyr.on("click", (ev) => {
          if (GIS.level !== 1) return;
          L.DomEvent.stopPropagation(ev);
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

      document.querySelectorAll("#segGisBasemap .seg-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          document.querySelectorAll("#segGisBasemap .seg-btn").forEach((x) => x.classList.remove("active"));
          btn.classList.add("active");
          GIS.mapType = btn.getAttribute("data-maptype") || "auto";
          applyBasemapStyle();
          refreshLayerStyles();
        });
      });

      const obs = new MutationObserver(() => {
        applyBasemapStyle();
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

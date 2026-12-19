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
  let schoolPointsLayer = null;
  let geocodedSchoolsMap = {};
  const ufGeoSchoolsCache = {};
  let spatialIndex = null;
  let qgisSpec = null;
  let brasilUfsGeoJson = null;
  const ufGeoJsonCache = {};
  let fotMunByCode = {};
  let fotMunsByUf = {};
  let ufStatsBySigla = {};
  let initializingPromise = null;
  let mobileSheetOpen = false;
  let mobileLegendOpen = false;
  let mobileSheetBound = false;

  function isTouchPointer() {
    return Boolean(
      (window.matchMedia && window.matchMedia("(hover: none), (pointer: coarse)").matches) ||
      "ontouchstart" in window ||
      (navigator.maxTouchPoints && navigator.maxTouchPoints > 0)
    );
  }

  function isMobileViewport() {
    return window.innerWidth <= 820;
  }

  function announceA11y(msg) {
    const live = document.getElementById("srLiveRegion");
    if (!live) return;
    live.textContent = "";
    requestAnimationFrame(() => {
      live.textContent = String(msg || "");
    });
  }

  function setMobileSheetOpen(open) {
    mobileSheetOpen = Boolean(open);
    const sheet = document.getElementById("gisDossierSheet");
    const backdrop = document.getElementById("gisSheetBackdrop");
    const handle = document.getElementById("gisDossierHandle");
    const toggleBtn = document.getElementById("btnGisSheetToggle");

    if (sheet) {
      sheet.style.transform = "";
      sheet.classList.remove("is-dragging");
      sheet.classList.toggle("sheet-open", mobileSheetOpen);
    }
    if (backdrop) {
      backdrop.classList.toggle("visible", mobileSheetOpen);
    }
    if (handle) {
      handle.setAttribute("aria-expanded", String(mobileSheetOpen));
    }
    if (toggleBtn) {
      toggleBtn.setAttribute("aria-expanded", String(mobileSheetOpen));
      toggleBtn.textContent = mobileSheetOpen ? "▼ Mapa" : "▲ Dossiê";
    }
  }

  function pulseMobileSheetPeek() {
    if (!isMobileViewport() || mobileSheetOpen) return;
    const sheet = document.getElementById("gisDossierSheet");
    if (!sheet) return;
    sheet.classList.remove("peek-pulse");
    void sheet.offsetWidth;
    sheet.classList.add("peek-pulse");
  }

  function syncMobileSheetPeek(pulse = false) {
    const titleEl = document.getElementById("gisPeekTitle");
    const subEl = document.getElementById("gisPeekSub");
    const quickBack = document.getElementById("btnMobileBackQuick");

    if (quickBack) {
      const showQuick = GIS.level > 1 && document.body.getAttribute("data-tab") === "mapagis";
      quickBack.hidden = !showQuick;
      if (GIS.level === 3 && GIS.uf) {
        quickBack.textContent = `← ${GIS.uf}`;
      } else if (GIS.level === 2) {
        quickBack.textContent = "← Brasil";
      }
    }

    if (titleEl && subEl) {
      if (GIS.level === 1) {
        titleEl.textContent = "Brasil · 27 UFs";
        subEl.textContent = "Toque em um estado no mapa ou arraste para ranking";
      } else if (GIS.level === 2 && GIS.uf) {
        const st = ufStatsBySigla[GIS.uf] || {};
        titleEl.textContent = `${st.nome || GIS.uf} (${GIS.uf})`;
        subEl.textContent = `${fmtInt(st.inat25)} inativas em 2025 · Toque em um município`;
      } else if (GIS.level === 3 && GIS.munProps) {
        const vm = getCanonicalMunicipioViewModel(GIS.munProps.codarea, GIS.munProps);
        titleEl.textContent = `${vm.nome} (${vm.uf})`;
        subEl.textContent = `${fmtInt(vm.ativas2025)} ativas · ${fmtInt(vm.paralisadas2025)} paral. · ${fmtInt(vm.extintasTotal)} ext.`;
      }
    }
    if (pulse) pulseMobileSheetPeek();
  }

  function initMobileDossierSheet() {
    if (mobileSheetBound) return;
    const sheet = document.getElementById("gisDossierSheet");
    const handle = document.getElementById("gisDossierHandle");
    const toggleBtn = document.getElementById("btnGisSheetToggle");
    const backdrop = document.getElementById("gisSheetBackdrop");
    if (!sheet || !handle) return;
    mobileSheetBound = true;

    let dragging = false;
    let startY = 0;
    let deltaY = 0;
    let startOpen = false;
    let peekOffset = 0;

    const onStart = (clientY, target) => {
      if (!isMobileViewport()) return;
      if (target && target.closest && target.closest("button")) return;
      dragging = true;
      startY = clientY;
      deltaY = 0;
      startOpen = mobileSheetOpen;
      const sheetH = sheet.getBoundingClientRect().height || 440;
      const peekH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sheet-peek-h")) || 66;
      peekOffset = Math.max(0, sheetH - peekH);
      sheet.classList.add("is-dragging");
    };

    const onMove = (clientY, evt) => {
      if (!dragging) return;
      deltaY = clientY - startY;
      const base = startOpen ? 0 : peekOffset;
      const nextY = Math.max(0, Math.min(peekOffset, base + deltaY));
      sheet.style.transform = `translate3d(0, ${nextY}px, 0)`;
      if (evt && evt.cancelable) evt.preventDefault();
    };

    const onEnd = () => {
      if (!dragging) return;
      dragging = false;
      sheet.classList.remove("is-dragging");
      sheet.style.transform = "";
      const threshold = 50;
      if (Math.abs(deltaY) < 8) {
        setMobileSheetOpen(!startOpen);
      } else if (startOpen) {
        setMobileSheetOpen(deltaY <= threshold);
      } else {
        setMobileSheetOpen(deltaY <= -threshold);
      }
    };

    handle.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      onStart(e.clientY, e.target);
      if (dragging && handle.setPointerCapture) {
        try { handle.setPointerCapture(e.pointerId); } catch {}
      }
    });
    handle.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      onMove(e.clientY, e);
    });
    handle.addEventListener("pointerup", onEnd);
    handle.addEventListener("pointercancel", onEnd);

    handle.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        setMobileSheetOpen(!mobileSheetOpen);
      }
    });

    if (toggleBtn) {
      toggleBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        setMobileSheetOpen(!mobileSheetOpen);
      });
    }
    if (backdrop) {
      backdrop.addEventListener("click", () => setMobileSheetOpen(false));
    }
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && mobileSheetOpen) setMobileSheetOpen(false);
    });
    window.addEventListener("resize", () => {
      if (!isMobileViewport() && mobileSheetOpen) setMobileSheetOpen(false);
    });
  }

  const BASEMAP_TILES = {
    qgis_dark: {
      bg: "#2C4456",
      grid: "rgba(237, 237, 237, 0.08)",
      attribution: "Cartografia Vetorial Local &middot; QGIS 3.44 / Malha IBGE Local (Zero Web)"
    },
    qgis_light: {
      bg: "#EDEDED",
      grid: "rgba(44, 68, 86, 0.08)",
      attribution: "Cartografia Vetorial Local &middot; QGIS 3.44 / Malha IBGE Local (Zero Web)"
    },
    high_contrast: {
      bg: "#2C4456",
      grid: "rgba(223, 242, 182, 0.14)",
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

  function getRampColors(metricKey) {
    if (metricKey === "ext_total") {
      return ["#EDEDED", "#544B47"];
    }
    if (metricKey === "voltaram" || metricKey === "total_fim") {
      return ["#DFF2B6", "#2F6C7A"];
    }
    if (metricKey === "tempo_medio") {
      return ["#EDEDED", "#2C4456"];
    }
    return ["#DFF2B6", "#2C4456"];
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
          { label: "1 a 2 anos", val: row[14], color: "#DFF2B6" },
          { label: "3 a 5 anos", val: row[15], color: "#EDEDED" },
          { label: "6 a 9 anos", val: row[16], color: "#2F6C7A" },
          { label: "10 anos (toda série)", val: row[17], color: "#544B47" }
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

  function fitBbox(bbox, padPx = 16) {
    if (!map || !Array.isArray(bbox) || bbox.length !== 4) return;
    // bbox: [minLng, minLat, maxLng, maxLat] -> Leaflet LatLngBounds: [[minLat, minLng], [maxLat, maxLng]]
    const bounds = L.latLngBounds([bbox[1], bbox[0]], [bbox[3], bbox[2]]);
    const mobile = isMobileViewport();
    const padRight = window.innerWidth > 1024 ? (GIS.level === 3 ? 495 : 365) : padPx;
    const padBottom = mobile ? 92 : padPx;
    map.fitBounds(bounds, {
      paddingTopLeft: [padPx, padPx],
      paddingBottomRight: [padRight, padBottom],
      maxZoom: GIS.level === 3 ? 15 : 11,
      animate: true
    });
  }

  function setLoading(visible, text = "Carregando camada municipal QGIS / IBGE...") {
    const pill = document.getElementById("gisLoadingPill");
    if (!pill) return;
    pill.textContent = text;
    pill.classList.toggle("hidden", !visible);
  }

  function showFloatingHud() {
    // Popup do mapa removido: as mesmas informações municipais estão no painel editorial.
    const hud = document.getElementById("gisFloatingHud");
    if (hud) hud.classList.add("hidden");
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
    el.classList.toggle("legend-expanded", mobileLegendOpen);
    el.innerHTML = `
      <button type="button" class="gis-legend-mobile-toggle" id="btnGisLegendToggle" aria-expanded="${String(mobileLegendOpen)}" aria-controls="gisLegendBody">
        <span class="gis-legend-mini-ramp" style="background:linear-gradient(90deg, ${cLow}, ${cHigh})" aria-hidden="true"></span>
        <span>Legenda</span>
        <span aria-hidden="true">${mobileLegendOpen ? "▾" : "▴"}</span>
      </button>
      <div class="gis-legend-body" id="gisLegendBody">
        <strong style="color:#DFF2B6">${escHtml(metricLabel)}:</strong>
        <span class="mono">${fmt(minVal)}</span>
        <span class="gis-grad-Ramp" style="flex:1 1 auto;min-width:110px;background:linear-gradient(90deg, ${cLow}, ${cHigh})"></span>
        <span class="mono">${fmt(maxVal)}</span>
        ${
          showZeroChip
            ? `<span class="gis-zero-chip"><span class="swatch" style="background:rgba(237,237,237,0.25);border:1px solid #EDEDED"></span>Sem inativas rurais</span>`
            : ""
        }
      </div>
    `;
    const toggleBtn = el.querySelector("#btnGisLegendToggle");
    if (toggleBtn) {
      toggleBtn.addEventListener("click", () => {
        mobileLegendOpen = !mobileLegendOpen;
        el.classList.toggle("legend-expanded", mobileLegendOpen);
        toggleBtn.setAttribute("aria-expanded", String(mobileLegendOpen));
        const chev = toggleBtn.lastElementChild;
        if (chev) chev.textContent = mobileLegendOpen ? "▾" : "▴";
      });
    }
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

  const BASEMAP_XYZ_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
  const BASEMAP_ATTRIBUTION = "Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community &middot; Malha Municipal IBGE";

  function applyBasemapStyle() {
    if (!map) return;
    const container = map.getContainer();
    if (container) {
      container.style.backgroundColor = "#2C4456";
    }
    if (!tileLayer) {
      tileLayer = L.tileLayer(BASEMAP_XYZ_URL, {
        maxZoom: 19,
        maxNativeZoom: 19,
        attribution: BASEMAP_ATTRIBUTION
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
      const [cLow, cHigh] = getRampColors(GIS.metricL1);
      const val = getL1Value(sg);
      const norm = Math.pow(Math.max(0, (val - mn) / (mx - mn || 1)), 0.68);
      const isHov = GIS.hoveredId === sg;
      return {
        fill: true,
        fillColor: lerpColor(cLow, cHigh, norm),
        fillOpacity: isHov ? 0.38 : 0.68,
        color: isHov ? "#DFF2B6" : "#2F6C7A",
        weight: isHov ? 2.8 : 1.2
      };
    }

    const isCurrentUf = sg === GIS.uf;
    return {
      fill: true,
      fillColor: isCurrentUf ? "transparent" : "#2C4456",
      fillOpacity: isCurrentUf ? 0.0 : 0.22,
      color: isCurrentUf ? "#DFF2B6" : "rgba(255, 255, 255, 0.45)",
      weight: isCurrentUf ? 2.6 : 0.8,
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

    const cod = String(feature.properties.codarea);
    const val = getL2Value(cod);
    const isSelected = GIS.level === 3 && GIS.munCode === cod;
    const isHovered = GIS.hoveredId === cod;

    if (isSelected || isHovered) {
      return {
        fill: true,
        fillColor: "transparent",
        fillOpacity: 0.0,
        color: isSelected ? "#DFF2B6" : "#FFFFFF",
        weight: isSelected ? 3.4 : 2.6
      };
    }

    if (val === null || val === 0) {
      return {
        fill: true,
        fillColor: "#EDEDED",
        fillOpacity: GIS.level === 3 ? 0.04 : 0.08,
        color: GIS.level === 3 ? "rgba(255, 255, 255, 0.42)" : "rgba(255, 255, 255, 0.62)",
        weight: GIS.level === 3 ? 0.7 : 0.85
      };
    }

    const norm = Math.pow(Math.max(0, (val - mn) / (mx - mn || 1)), 0.62);

    return {
      fill: true,
      fillColor: lerpColor(cLow, cHigh, norm),
      fillOpacity: GIS.level === 3 ? 0.16 : 0.28,
      color: GIS.level === 3 ? "rgba(255, 255, 255, 0.5)" : "rgba(255, 255, 255, 0.78)",
      weight: GIS.level === 3 ? 0.8 : 0.95
    };
  }

  function refreshLayerStyles() {
    if (map && map.getContainer()) {
      map.getContainer().classList.toggle("gis-show-uf-labels", GIS.level === 1);
      map.getContainer().classList.toggle("gis-show-mun-labels", GIS.level === 2 || GIS.level === 3);
      const mapCard = map.getContainer().closest(".gis-map-card");
      if (mapCard) mapCard.classList.remove("gis-level-1");
      const stageEl = map.getContainer().closest(".gis-stage");
      if (stageEl) stageEl.classList.toggle("gis-level-3", GIS.level === 3);
    }
    if (tileLayer && typeof tileLayer.setOpacity === "function") {
      tileLayer.setOpacity(1);
    }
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
            <div class="k-lbl">Municípios (IBGE)</div>
            <div class="k-val">5.570</div>
            <div class="k-note">74% com escolas rurais inativas (4.124)</div>
          </div>
        </div>

        <div style="font-size:11.5px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:0.04em">
          Classificação por estado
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
        item.addEventListener("click", () => {
          if (isMobileViewport()) setMobileSheetOpen(false);
          goToLevel2(item.getAttribute("data-uf"));
        });
      });
      syncMobileSheetPeek(false);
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
          if (feat) {
            if (isMobileViewport()) setMobileSheetOpen(false);
            goToLevel3(feat.properties);
          }
        });
      });
      syncMobileSheetPeek(false);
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
            <p class="gis-dossier-sub" style="margin-top:4px;font-size:11px;opacity:0.85;">📍 Georreferenciamento: escolas agrupadas ao município (microdados sem logradouro/bairro/número).</p>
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
              <div class="k-val" style="color:var(--c-par)">${fmtInt(vm.paralisadas2025)} <span style="color:var(--muted);font-weight:400">/</span> <span style="color:var(--c-ext-ink)">${fmtInt(vm.extintasTotal)}</span></div>
              <div class="k-note">Paral. em 2025 / Extintas década</div>
            </div>
          </div>

          <div id="gisEncryptedMunBox" style="padding:12px;border-radius:0;background:var(--bg-subtle);border:1px solid var(--border)">
            <div style="font-size:11px;color:var(--muted)" class="mono">🔒 Descriptografando série anual e escolas do município (AES-256-GCM)...</div>
          </div>

          <button class="btn" id="btnDossierBackUf" type="button">← Voltar ao Nível 2 (${escHtml(vm.uf)} · Todos os Municípios)</button>
        `;

        if (window.__SECURITY_VAULT__ && typeof window.__SECURITY_VAULT__.queryUfGranular === "function") {
          const requestedCode = String(vm.codarea);
          const loadUfGeo = (ufSig) => {
            if (!ufSig) return Promise.resolve();
            if (ufGeoSchoolsCache[ufSig]) return Promise.resolve();
            return fetch(`./data/gis/escolas_geo_uf/GEO_${ufSig}.json`, { cache: "force-cache", credentials: "same-origin" })
              .then((r) => (r.ok ? r.json() : null))
              .then((obj) => {
                if (obj && typeof obj === "object") {
                  Object.assign(geocodedSchoolsMap, obj);
                  ufGeoSchoolsCache[ufSig] = true;
                }
              })
              .catch(() => {});
          };
          Promise.all([
            window.__SECURITY_VAULT__.queryUfGranular(vm.uf),
            loadUfGeo(vm.uf)
          ]).then(([ufShard]) => {
            if (GIS.level !== 3 || String(GIS.munCode) !== requestedCode) return;
            const box = document.getElementById("gisEncryptedMunBox");
            if (!box) return;

            const series = ufShard?.mun_series?.[requestedCode] || [];
            const munSchools = (ufShard?.schools || []).filter((s) => String(s[2]) === requestedCode);
            const depLabels = { 1: "Federal", 2: "Estadual", 3: "Municipal", 4: "Privada" };

            let svgHtml = "";
            if (series.length > 1) {
              const w = 420, h = 138, padL = 34, padR = 14, padT = 14, padB = 22;
              const iw = w - padL - padR, ih = h - padT - padB;
              const maxV = Math.max(1, ...series.map((r) => Math.max(r[2] || 0, r[3] || 0)));
              const px = (i) => padL + (i / (series.length - 1)) * iw;
              const py = (v) => padT + ih - (v / maxV) * ih;
              const ptsAct = series.map((r, i) => `${px(i).toFixed(1)},${py(r[2] || 0).toFixed(1)}`).join(" ");
              const ptsInat = series.map((r, i) => `${px(i).toFixed(1)},${py(r[3] || 0).toFixed(1)}`).join(" ");
              svgHtml = `
                <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--muted);margin-bottom:6px">
                  Curva Anual Municipal (${series[0][0]}–${series[series.length - 1][0]}) · Contínua = Ativas · Tracejada = Inativas
                </div>
                <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;display:block">
                  <line x1="${padL}" y1="${padT + ih}" x2="${w - padR}" y2="${padT + ih}" stroke="var(--border)" stroke-width="1"/>
                  <text x="${padL - 5}" y="${padT + 9}" text-anchor="end" font-size="10" fill="var(--muted)">${fmtInt(maxV)}</text>
                  <text x="${padL}" y="${h - 4}" font-size="10" fill="var(--muted)">${series[0][0]}</text>
                  <text x="${w - padR}" y="${h - 4}" text-anchor="end" font-size="10" fill="var(--muted)">${series[series.length - 1][0]}</text>
                  <polyline fill="none" stroke="var(--c-active)" stroke-width="2.5" points="${ptsAct}"/>
                  <polyline fill="none" stroke="var(--c-par)" stroke-width="2.2" stroke-dasharray="5 3" points="${ptsInat}"/>
                </svg>
              `;
            }

            const geoStats = renderLevel3SchoolMarkers(munSchools, GIS.munProps, depLabels);
            box.innerHTML = `
              ${svgHtml || `<div style="font-size:11px;color:var(--muted)">Série anual indisponível para este município.</div>`}
              <div style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border);font-size:11px;color:var(--muted);line-height:1.45">
                📍 <strong>${fmtInt(munSchools.length)} escolas rurais no mapa</strong>:
                <strong>${fmtInt(geoStats.geocodedCount)}</strong> em pontos georreferenciados (QGIS/GPS) e
                <strong>${fmtInt(geoStats.groupedCount)}</strong> agrupadas por trajetória
                (Ativas: ${fmtInt(geoStats.ativas)}, Inativas: ${fmtInt(geoStats.inativas)}, Extintas: ${fmtInt(geoStats.extintas)}).
                Clique nos marcadores no mapa para inspecionar as escolas.
              </div>
            `;
          }).catch(() => {});
        }
      }

      const bBack = document.getElementById("btnDossierBackUf");
      if (bBack) {
        bBack.addEventListener("click", () => {
          if (isMobileViewport()) setMobileSheetOpen(false);
          goToLevel2(GIS.uf);
        });
      }
      syncMobileSheetPeek(false);
    }
  }

  function clearSchoolPointsLayer() {
    if (schoolPointsLayer && map) {
      map.removeLayer(schoolPointsLayer);
      schoolPointsLayer = null;
    }
  }

  function classifySchoolTrajectory(schoolRow) {
    const mask = String(schoolRow[5] || "0000000000");
    let lastCode = "0";
    for (let i = mask.length - 1; i >= 0; i--) {
      if (mask[i] && mask[i] !== "0") {
        lastCode = mask[i];
        break;
      }
    }
    if (lastCode === "3" || lastCode === "4") return "extintas";
    if (lastCode === "1") return "ativas";
    return "inativas";
  }

  function buildSchoolTimelineHtml(mask) {
    return String(mask || "0000000000").split("").map((ch, idx) => {
      const isExt = ch === "3" || ch === "4";
      const col = ch === "1" ? "#DFF2B6" : ch === "2" ? "#EDEDED" : isExt ? "#544B47" : "rgba(255, 255, 255, 0.16)";
      const bdr = isExt ? "border:1px solid rgba(255, 255, 255, 0.55);" : "";
      const stLbl = ch === "1" ? "Ativa" : ch === "2" ? "Paralisada" : isExt ? "Extinta" : "Sem registro";
      return `<span title="${2016 + idx}: ${stLbl}" style="flex:1;height:8px;${bdr}background:${col}"></span>`;
    }).join("");
  }

  function renderLevel3SchoolMarkers(munSchools, munProps, depLabels) {
    clearSchoolPointsLayer();
    const stats = { geocodedCount: 0, groupedCount: 0, ativas: 0, inativas: 0, extintas: 0 };
    if (!map || !Array.isArray(munSchools) || !munSchools.length) return stats;

    schoolPointsLayer = L.layerGroup().addTo(map);

    const trajMeta = {
      ativas: { label: "Ativas", symbol: "●", color: "#DFF2B6", border: "#2C4456", countInk: "#2C4456", offset: [-1, 0.7] },
      inativas: { label: "Inativas", symbol: "◐", color: "#EDEDED", border: "#2F6C7A", countInk: "#2C4456", offset: [1, 0.7] },
      extintas: { label: "Extintas", symbol: "✕", color: "#544B47", border: "#FFFFFF", countInk: "#FFFFFF", offset: [0, -0.95] }
    };
    const grouped = { ativas: [], inativas: [], extintas: [] };

    const touchDevice = isTouchPointer() || isMobileViewport();
    const popupMaxW = Math.min(300, Math.max(220, window.innerWidth - 48));
    const popupPanOpts = {
      maxWidth: popupMaxW,
      className: "gis-school-popup",
      autoPanPaddingTopLeft: L.point(14, 16),
      autoPanPaddingBottomRight: L.point(14, isMobileViewport() ? 94 : 24)
    };

    munSchools.forEach((s) => {
      const code = String(s[0] || "").trim();
      const traj = classifySchoolTrajectory(s);
      const geo = geocodedSchoolsMap[code];
      if (geo && Array.isArray(geo) && Number.isFinite(geo[0]) && Number.isFinite(geo[1])) {
        stats.geocodedCount++;
        const meta = trajMeta[traj];
        const marker = L.circleMarker([geo[0], geo[1]], {
          radius: touchDevice ? 10 : 6.5,
          fillColor: meta.color,
          color: meta.border,
          weight: 2,
          opacity: 1,
          fillOpacity: 0.96
        });
        const alertHtml = s[9] >= 2
          ? `<span style="font-size:10px;padding:1px 6px;background:#544B47;color:#FFFFFF;border:1px solid #EDEDED;font-weight:700">⚠️ Ativa s/ equipe</span>`
          : s[9] === 1
            ? `<span style="font-size:10px;padding:1px 6px;background:#2F6C7A;color:#DFF2B6;border:1px solid #DFF2B6;font-weight:700">Cód. 88888</span>`
            : "";
        const popupHtml = `
          <div style="min-width:230px;max-width:290px;font-size:12px;line-height:1.4">
            <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;margin-bottom:4px">
              <strong style="color:#DFF2B6;font-size:13px">${escHtml(s[1])}</strong>
              <span class="mono" style="font-size:10.5px;opacity:0.85">#${escHtml(code)}</span>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:5px;font-size:11px">
              <span style="padding:1px 6px;background:${meta.color};color:${meta.countInk};border:1px solid ${meta.border};font-weight:700">${meta.symbol} ${meta.label}</span>
              <span style="opacity:0.88">${escHtml(depLabels[s[4]] || "Municipal")}</span>
              <span style="opacity:0.78">· ${escHtml(geo[2] || "QGIS")}</span>
              ${alertHtml}
            </div>
            <div style="font-size:11.5px;margin-bottom:5px">
              Matrículas: <strong>${fmtInt(s[6])}</strong> · Docentes: <strong>${fmtInt(s[7])}</strong>
            </div>
            ${geo[3] ? `<div style="font-size:10.5px;opacity:0.84;margin-bottom:6px">📍 ${escHtml(geo[3])}</div>` : ""}
            <div style="font-size:10px;opacity:0.82;margin-bottom:3px">Trajetória 2016–2025:</div>
            <div style="display:flex;gap:2px">${buildSchoolTimelineHtml(s[5])}</div>
          </div>
        `;
        marker.bindPopup(popupHtml, popupPanOpts);
        marker.addTo(schoolPointsLayer);
      } else {
        stats.groupedCount++;
        stats[traj]++;
        grouped[traj].push(s);
      }
    });

    // Determinar centroide e escala do município para posicionar os grupos de trajetória sem sobreposição
    let centerLat = -14.235, centerLng = -53.2, spanLat = 0.08, spanLng = 0.08;
    if (munProps && Array.isArray(munProps.bbox) && munProps.bbox.length === 4) {
      const [minLng, minLat, maxLng, maxLat] = munProps.bbox;
      centerLat = (minLat + maxLat) / 2;
      centerLng = (minLng + maxLng) / 2;
      spanLat = Math.max(0.015, (maxLat - minLat) * 0.16);
      spanLng = Math.max(0.015, (maxLng - minLng) * 0.18);
    }

    ["ativas", "inativas", "extintas"].forEach((traj) => {
      const list = grouped[traj];
      if (!list.length) return;
      const meta = trajMeta[traj];
      const lat = centerLat + meta.offset[1] * spanLat;
      const lng = centerLng + meta.offset[0] * spanLng;
      const pin = L.marker([lat, lng], {
        icon: L.divIcon({
          className: "gis-traj-pin",
          html: `<div class="gis-traj-pin-pill" style="--pin-color:${meta.color};--pin-border:${meta.border};--pin-count-ink:${meta.countInk}"><span class="gis-traj-pin-dot"></span><span>${meta.symbol} ${meta.label}</span><span class="gis-traj-pin-count">${fmtInt(list.length)}</span></div>`,
          iconSize: touchDevice ? [146, 38] : [130, 28],
          iconAnchor: touchDevice ? [73, 19] : [65, 14]
        })
      });

      const renderGroupList = (qText = "") => {
        const q = qText.trim().toLowerCase();
        const filtered = q ? list.filter((s) => `${s[0]} ${s[1]}`.toLowerCase().includes(q)) : list;
        return filtered.slice(0, 60).map((s) => `
          <div style="padding:6px 8px;background:rgba(44, 68, 86, 0.92);border:1px solid #2F6C7A;margin-bottom:5px">
            <div style="display:flex;justify-content:space-between;gap:6px;align-items:flex-start">
              <strong style="font-size:11.5px;color:#FFFFFF;line-height:1.25">${escHtml(s[1])}</strong>
              <span class="mono" style="font-size:10px;color:#DFF2B6">#${escHtml(s[0])}</span>
            </div>
            <div style="font-size:10.5px;color:#EDEDED;margin:3px 0">
              ${escHtml(depLabels[s[4]] || "Municipal")} · Matr.: <strong>${fmtInt(s[6])}</strong> · Doc.: <strong>${fmtInt(s[7])}</strong>
            </div>
            <div style="display:flex;gap:2px;margin-top:3px">${buildSchoolTimelineHtml(s[5])}</div>
          </div>
        `).join("") + (filtered.length > 60 ? `<div style="font-size:10.5px;color:#EDEDED;text-align:center">+ ${fmtInt(filtered.length - 60)} escolas (use a busca acima)</div>` : "");
      };

      const uid = `trajPop_${traj}_${String(munProps?.codarea || "m")}`;
      pin.bindPopup(() => `
        <div style="min-width:220px;max-width:${popupMaxW}px;font-size:12px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
            <strong style="color:#DFF2B6;font-size:13px">${meta.symbol} Escolas ${meta.label} (${fmtInt(list.length)})</strong>
            <span style="font-size:10px;color:#EDEDED">Agrupadas no município</span>
          </div>
          <input id="${uid}_inp" type="text" placeholder="Filtrar escola neste grupo..." style="width:100%;box-sizing:border-box;min-height:38px;padding:6px 8px;margin-bottom:6px;font-size:14px;background:#2C4456;color:#FFFFFF;border:1px solid #2F6C7A"/>
          <div id="${uid}_lst" style="max-height:220px;overflow-y:auto;padding-right:2px">${renderGroupList("")}</div>
        </div>
      `, popupPanOpts);

      pin.on("popupopen", () => {
        const inp = document.getElementById(`${uid}_inp`);
        const lst = document.getElementById(`${uid}_lst`);
        if (inp && lst) {
          inp.addEventListener("input", (ev) => {
            lst.innerHTML = renderGroupList(ev.target.value);
          });
        }
      });

      pin.addTo(schoolPointsLayer);
    });

    return stats;
  }

  function clearMunicipalityLayer() {
    clearSchoolPointsLayer();
    if (munLayer && map) {
      map.removeLayer(munLayer);
      munLayer = null;
    }
  }

  function bindMunLayerEvents(layerInstance) {
    layerInstance.eachLayer((lyr) => {
      const p = lyr.feature?.properties || {};
      const cod = String(p.codarea || "");
      const vmLbl = getCanonicalMunicipioViewModel(cod, p);
      if (vmLbl.nome) {
        lyr.bindTooltip(escHtml(vmLbl.nome), {
          permanent: true,
          direction: "center",
          className: "gis-mun-label"
        });
      }

      const onMunHighlight = () => {
        if (GIS.level < 2 || isTouchPointer()) return;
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

      lyr.on("mouseout", () => {
        if (isTouchPointer()) return;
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
    clearMunicipalityLayer();
    hideFloatingHud();

    if (map) {
      const mobile = isMobileViewport();
      const padRight = window.innerWidth > 1024 ? 365 : 8;
      map.fitBounds([[-32.5, -72.8], [4.6, -35.2]], {
        paddingTopLeft: [4, 4],
        paddingBottomRight: [padRight, mobile ? 92 : 8],
        maxZoom: 6.5,
        animate: true
      });
    }
    syncToolbarControls();
    refreshLayerStyles();
    renderDossierPanel();
    syncMobileSheetPeek(false);
    announceA11y("Nível 1: Brasil com 27 Unidades da Federação");
  }

  (function initThemeSwitcher() {
    const btn = document.getElementById("btnThemeToggle");
    const saved = (() => { try { return localStorage.getItem("er_theme_v3"); } catch (_) { return null; } })();
    const applyTheme = (mode) => {
      const next = mode === "light" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      if (btn) {
        btn.innerHTML = next === "dark"
          ? `<span class="theme-ico" aria-hidden="true">📄</span><span class="theme-txt">Papel Off-White</span>`
          : `<span class="theme-ico" aria-hidden="true">🌑</span><span class="theme-txt">Ardósia Profundo</span>`;
      }
      try { localStorage.setItem("er_theme_v3", next); } catch (_) {}
      refreshLayerStyles();
    };
    applyTheme(saved || "dark");
    if (btn && !btn.dataset.bound) {
      btn.dataset.bound = "1";
      btn.addEventListener("click", () => {
        applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
      });
    }
  })();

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
    syncMobileSheetPeek(true);
    announceA11y(`Nível 2: ${ufStatsBySigla[sg]?.nome || sg} selecionado. Arraste ou toque no dossiê inferior para ver municípios.`);

    const ufNome = ufStatsBySigla[sg]?.nome;
    if (ufNome && window.__DASHBOARD_API__) {
      window.__DASHBOARD_API__.setScopeUF(ufNome, null);
    }
  }

  function goToLevel3(munProps) {
    if (!munProps) return;
    clearSchoolPointsLayer();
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
    syncMobileSheetPeek(true);
    announceA11y(`Nível 3: município ${munProps.nome || ""} selecionado. Expanda o dossiê inferior ou toque nos marcadores escolares.`);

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

      const [idxResp, brResp, specResp, geoResp] = await Promise.all([
        fetch("./data/gis/gis_spatial_index.json", { cache: "force-cache", credentials: "same-origin" }),
        fetch("./data/gis/brasil_ufs.geojson", { cache: "force-cache", credentials: "same-origin" }),
        fetch("./data/gis/qgis_map_spec.json", { cache: "force-cache", credentials: "same-origin" }).catch(() => null),
        fetch("./data/gis/escolas_georreferenciadas.json", { cache: "force-cache", credentials: "same-origin" }).catch(() => null)
      ]);
      spatialIndex = await idxResp.json();
      brasilUfsGeoJson = await brResp.json();
      if (specResp && specResp.ok) {
        qgisSpec = await specResp.json();
      }
      if (geoResp && geoResp.ok) {
        geocodedSchoolsMap = await geoResp.json();
      }

      const container = document.getElementById("qgisMapCanvas");
      if (!container) return;
      container.replaceChildren();

      map = L.map(container, {
        center: [-14.235, -53.2],
        zoom: 4.5,
        zoomSnap: 0.25,
        zoomDelta: 0.5,
        minZoom: 3,
        maxZoom: 20,
        zoomControl: true,
        tap: true,
        tapTolerance: 18,
        bounceAtZoomLimits: true,
        preferCanvas: false
      });

      initMobileDossierSheet();

      applyBasemapStyle();

      ufLayer = L.geoJSON(brasilUfsGeoJson, {
        style: computeStyleUf
      }).addTo(map);

      const getUfLabelLatLng = (lyr) => {
        const geom = lyr.feature?.geometry;
        if (!geom || !geom.coordinates) return lyr.getBounds().getCenter();
        const polys = geom.type === "MultiPolygon" ? geom.coordinates : geom.type === "Polygon" ? [geom.coordinates] : [];
        let bestRing = null;
        let bestArea = -1;
        for (const poly of polys) {
          const ring = poly[0];
          if (!Array.isArray(ring) || ring.length < 3) continue;
          let area = 0;
          for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            area += (ring[j][0] * ring[i][1]) - (ring[i][0] * ring[j][1]);
          }
          const absArea = Math.abs(area) * 0.5;
          if (absArea > bestArea) {
            bestArea = absArea;
            bestRing = ring;
          }
        }
        if (!bestRing) return lyr.getBounds().getCenter();
        let a2 = 0, cx = 0, cy = 0;
        for (let i = 0, j = bestRing.length - 1; i < bestRing.length; j = i++) {
          const x0 = bestRing[j][0], y0 = bestRing[j][1];
          const x1 = bestRing[i][0], y1 = bestRing[i][1];
          const cross = x0 * y1 - x1 * y0;
          a2 += cross;
          cx += (x0 + x1) * cross;
          cy += (y0 + y1) * cross;
        }
        if (Math.abs(a2) < 1e-9) return lyr.getBounds().getCenter();
        return L.latLng(cy / (3 * a2), cx / (3 * a2));
      };
      const ufLabelLayer = L.layerGroup().addTo(map);
      ufLayer.eachLayer((lyr) => {
        const sg = lyr.feature?.properties?.uf;
        if (sg && typeof lyr.getBounds === "function") {
          const ufNome = sg === "DF" ? "DF" : (ufStatsBySigla[sg]?.nome || sg);
          L.marker(getUfLabelLatLng(lyr), {
            icon: L.divIcon({
              className: "gis-uf-label",
              html: `<span>${escHtml(ufNome)}</span>`,
              iconSize: [110, 14],
              iconAnchor: [55, 7]
            }),
            interactive: false
          }).addTo(ufLabelLayer);
        }
        const onUfHighlight = () => {
          if (GIS.level !== 1 || isTouchPointer()) return;
          GIS.hoveredId = sg;
          refreshLayerStyles();
          if (!L.Browser.ie && !L.Browser.opera && !L.Browser.edge) {
            lyr.bringToFront();
          }
        };
        lyr.on("mouseover", onUfHighlight);
        lyr.on("mousedown", onUfHighlight);

        lyr.on("mouseout", () => {
          if (GIS.level !== 1 || isTouchPointer()) return;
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
      const handleGoBackLevel = () => {
        if (isMobileViewport()) setMobileSheetOpen(false);
        if (GIS.level === 3 && GIS.uf) {
          GIS.level = 2;
          GIS.munCode = null;
          GIS.munProps = null;
          GIS.hoveredId = null;
          clearSchoolPointsLayer();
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
          syncMobileSheetPeek(false);
        } else if (GIS.level === 2) {
          if (window.__DASHBOARD_API__) {
            window.__DASHBOARD_API__.setScopeUF("BRASIL", null);
          }
          goToLevel1();
        }
      };
      if (backBtn) {
        backBtn.addEventListener("click", handleGoBackLevel);
      }
      const quickBackBtn = document.getElementById("btnMobileBackQuick");
      if (quickBackBtn && !quickBackBtn.dataset.bound) {
        quickBackBtn.dataset.bound = "1";
        quickBackBtn.addEventListener("click", handleGoBackLevel);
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

window.__mountDashboardEngine = function() {

(function() {
  "use strict";

  const FOT = window.__FONT_OF_TRUTH__;
  const VIEWS = FOT.views;
  const FILT = FOT.dados_filtrados;
  const PRELIM = FOT.resultados_preliminares;
  const MAP_SVG = FOT.mapa_svg_brasil;
  const UF_META = FOT.metadata.uf_meta;

  const UF_NAME_BY_SIGLA = {};
  const UF_SIGLA_BY_NAME = {};
  const UF_REG_BY_SIGLA = {};
  UF_META.forEach(u => {
    UF_NAME_BY_SIGLA[u.uf] = u.nome;
    UF_SIGLA_BY_NAME[u.nome] = u.uf;
    UF_REG_BY_SIGLA[u.uf] = u.regiao;
  });

  const STATE = {
    tab: "mapagis",
    regiao: "TODAS",
    uf: "BRASIL", // 'BRASIL' ou nome da UF (NO_UF)
    anoIni: 2016,
    anoFim: 2025,
    selectedYear: 2025,
    mainChartMode: "status", // status | inat_split | pct
    mapMetric: "inativas_fim",
    depUniverse: "todas", // todas | inativas
    depScale: "abs", // abs | pct
    dumbbellMetric: "inativas", // inativas | total | ativas
    dumbbellSort: "delta_abs",
    regionMetric: "inativas",
    heatmapMetric: "inat", // inat | yoy_inat | total | novas
    ufTableSort: { key: "registros_inativas", dir: -1 },
    munPage: 1,
    munPerPage: 50,
    munVm: null,
    theme: "light"
  };

  // Helpers de formatação pt-BR
  const fmtInt = (v) => (v === null || v === undefined || Number.isNaN(v)) ? "—" : Math.round(v).toLocaleString("pt-BR");
  const fmtDec = (v, d = 1) => (v === null || v === undefined || Number.isNaN(v)) ? "—" : Number(v).toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmtPct = (v, signed = true) => {
    if (v === null || v === undefined || Number.isNaN(v)) return "—";
    const s = signed && v > 0 ? "+" : "";
    return s + Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "%";
  };
  const fmtShort = (v) => {
    const abs = Math.abs(v);
    if (abs >= 1e6) return (v / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "M";
    if (abs >= 1e3) return (v / 1e3).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "k";
    return String(Math.round(v));
  };
  const escHtml = (str) => String(str ?? "").replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[m]));

  function getCssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  // Tooltip flutuante inteligente
  const hud = document.getElementById("hudTooltip");
  function showHud(evt, title, rowsHtml) {
    hud.innerHTML = `<div class="hud-title">${title}</div>${rowsHtml}`;
    hud.classList.add("visible");
    moveHud(evt);
  }
  function moveHud(evt) {
    const pad = 14;
    const pt = evt && evt.touches && evt.touches[0] ? evt.touches[0] : (evt || { clientX: pad, clientY: pad });
    const rect = hud.getBoundingClientRect();
    let x = (pt.clientX || pad) + 14;
    let y = (pt.clientY || pad) - 12;
    if (x + rect.width > window.innerWidth - pad) x = (pt.clientX || pad) - rect.width - 14;
    if (x < pad) x = pad;
    if (y + rect.height > window.innerHeight - pad) y = window.innerHeight - rect.height - pad;
    if (y < pad) y = pad;
    hud.style.left = x + "px";
    hud.style.top = y + "px";
  }
  function hideHud() {
    hud.classList.remove("visible");
  }
  document.addEventListener("pointerdown", (e) => {
    if (!hud || !hud.classList.contains("visible")) return;
    if (!e.target || !e.target.closest || !e.target.closest("svg, .chart-box, .hud-tooltip")) {
      hideHud();
    }
  }, { passive: true });

  // =========================================================================
  // SELETORES DE DADOS FIÉIS AO FONT_OF_TRUTH (ZERO NOVAS ANÁLISES)
  // =========================================================================
  function getAnnualSeriesFull() {
    // 1. BRASIL completo: usa exatamente resumo_anual_mat_doc_esc.csv (bate com vw_qtd_tudo_por_ano e soma total das views)
    if (STATE.uf === "BRASIL" && STATE.regiao === "TODAS") {
      return FILT.resumo_anual_mat_doc_esc.map(r => ({ ...r })).sort((a, b) => a.ano - b.ano);
    }

    // 2. UF específica: lê diretamente vw_analise_geral_ano_uf
    if (STATE.uf !== "BRASIL") {
      const ufRows = VIEWS.vw_analise_geral_ano_uf
        .filter(r => r.NO_UF === STATE.uf)
        .sort((a, b) => a.ano - b.ano);
      return enrichAnnualYoY(ufRows);
    }

    // 3. Região selecionada: agrega as UFs daquela região a partir de vw_analise_geral_ano_uf
    const years = [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025];
    const agg = years.map(ano => {
      const rows = VIEWS.vw_analise_geral_ano_uf.filter(r => r.ano === ano && r.regiao === STATE.regiao);
      const sum = (k) => rows.reduce((acc, x) => acc + (x[k] || 0), 0);
      return {
        ano,
        total_escolas_rurais: sum("total_escolas_rurais"),
        escolas_rurais_inativas: sum("escolas_rurais_inativas"),
        escolas_rurais_ativas: sum("escolas_rurais_ativas"),
        escolas_rurais_paralisadas: sum("escolas_rurais_paralisadas"),
        escolas_rurais_extintas: sum("escolas_rurais_extintas"),
        escolas_rurais_federais: sum("escolas_rurais_federais"),
        escolas_rurais_estaduais: sum("escolas_rurais_estaduais"),
        escolas_rurais_municipais: sum("escolas_rurais_municipais"),
        escolas_rurais_privadas: sum("escolas_rurais_privadas"),
        total_matriculas_rurais: sum("total_matriculas_rurais"),
        total_docentes_rurais: sum("total_docentes_rurais")
      };
    });
    return enrichAnnualYoY(agg);
  }

  function enrichAnnualYoY(rows) {
    return rows.map((r, i) => {
      const p = i > 0 ? rows[i - 1] : null;
      const diff = (k) => p ? (r[k] - p[k]) : null;
      const pct = (k) => (p && p[k]) ? Number((((r[k] - p[k]) * 100.0) / p[k]).toFixed(2)) : null;
      return {
        ...r,
        diferenca_anual_total: r.diferenca_anual_total ?? diff("total_escolas_rurais"),
        variacao_percentual_total: r.variacao_percentual_total ?? pct("total_escolas_rurais"),
        diferenca_anual_ativas: diff("escolas_rurais_ativas"),
        variacao_percentual_ativas: pct("escolas_rurais_ativas"),
        diferenca_anual_inativas: diff("escolas_rurais_inativas"),
        variacao_percentual_inativas: pct("escolas_rurais_inativas"),
        diferenca_anual_matriculas: diff("total_matriculas_rurais"),
        variacao_percentual_matriculas: pct("total_matriculas_rurais"),
        diferenca_anual_docentes: diff("total_docentes_rurais"),
        variacao_percentual_docentes: pct("total_docentes_rurais")
      };
    });
  }

  function getAnnualSeriesFiltered() {
    const lo = Math.min(STATE.anoIni, STATE.anoFim);
    const hi = Math.max(STATE.anoIni, STATE.anoFim);
    return getAnnualSeriesFull().filter(d => d.ano >= lo && d.ano <= hi);
  }

  function getActiveSiglaSet() {
    if (STATE.uf !== "BRASIL") {
      const sg = UF_SIGLA_BY_NAME[STATE.uf];
      return sg ? new Set([sg]) : new Set();
    }
    if (STATE.regiao !== "TODAS") {
      return new Set(UF_META.filter(u => u.regiao === STATE.regiao).map(u => u.uf));
    }
    return null; // Todas
  }

  function getScopeLabel() {
    if (STATE.uf !== "BRASIL") return `${STATE.uf} (${UF_SIGLA_BY_NAME[STATE.uf] || ""})`;
    if (STATE.regiao !== "TODAS") return `Região ${STATE.regiao}`;
    return "Brasil (27 UFs)";
  }

  // =========================================================================
  // COMPONENTES SVG REUTILIZÁVEIS
  // =========================================================================
  function makeSparklineSvg(values, color) {
    if (!values.length) return "";
    const w = 96, h = 32, p = 4;
    const min = Math.min(...values), max = Math.max(...values);
    const span = max - min || 1;
    const pts = values.map((v, i) => {
      const x = p + (values.length > 1 ? (i / (values.length - 1)) * (w - 2 * p) : (w - 2 * p) / 2);
      const y = h - p - ((v - min) / span) * (h - 2 * p);
      return [x, y];
    });
    const linePath = pts.map((pt, i) => `${i === 0 ? "M" : "L"}${pt[0].toFixed(1)},${pt[1].toFixed(1)}`).join(" ");
    const areaPath = `${linePath} L${pts[pts.length - 1][0].toFixed(1)},${h} L${pts[0][0].toFixed(1)},${h} Z`;
    const last = pts[pts.length - 1];
    return `<svg class="kpi-spark" viewBox="0 0 ${w} ${h}" aria-hidden="true">
      <path d="${areaPath}" fill="${color}" fill-opacity="0.14"></path>
      <path d="${linePath}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></path>
      <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="2.8" fill="${color}"></circle>
    </svg>`;
  }

  function renderKPIs(data) {
    if (!data.length) return;
    const first = data[0];
    const last = data[data.length - 1];
    const diff = (k) => last[k] - first[k];
    const pct = (k) => first[k] ? ((last[k] - first[k]) * 100.0) / first[k] : 0;

    const cTotal = getCssVar("--c-total");
    const cAct = getCssVar("--c-active");
    const cPar = getCssVar("--c-par");
    const cDoc = getCssVar("--c-doc");

    const cards = [
      {
        label: "Total de Escolas Rurais",
        year: last.ano,
        val: fmtInt(last.total_escolas_rurais),
        spark: makeSparklineSvg(data.map(d => d.total_escolas_rurais), cTotal),
        deltaText: `${diff("total_escolas_rurais") >= 0 ? "+" : ""}${fmtInt(diff("total_escolas_rurais"))} (${fmtPct(pct("total_escolas_rurais"))})`,
        deltaClass: diff("total_escolas_rurais") >= 0 ? "delta-good" : "delta-bad",
        sub: `vs. ${fmtInt(first.total_escolas_rurais)} em ${first.ano}`,
        accent: cTotal
      },
      {
        label: "Escolas Ativas (Cód. 1)",
        year: last.ano,
        val: fmtInt(last.escolas_rurais_ativas),
        spark: makeSparklineSvg(data.map(d => d.escolas_rurais_ativas), cAct),
        deltaText: `${diff("escolas_rurais_ativas") >= 0 ? "+" : ""}${fmtInt(diff("escolas_rurais_ativas"))} (${fmtPct(pct("escolas_rurais_ativas"))})`,
        deltaClass: diff("escolas_rurais_ativas") >= 0 ? "delta-good" : "delta-bad",
        sub: `${fmtDec((last.escolas_rurais_ativas / (last.total_escolas_rurais || 1)) * 100, 1)}% da rede rural`,
        accent: cAct
      },
      {
        label: "Escolas Inativas (Códs. 2, 3, 4)",
        year: last.ano,
        val: fmtInt(last.escolas_rurais_inativas),
        spark: makeSparklineSvg(data.map(d => d.escolas_rurais_inativas), cPar),
        deltaText: `${diff("escolas_rurais_inativas") >= 0 ? "+" : ""}${fmtInt(diff("escolas_rurais_inativas"))} (${fmtPct(pct("escolas_rurais_inativas"))})`,
        deltaClass: diff("escolas_rurais_inativas") <= 0 ? "delta-good" : "delta-warn",
        sub: `${fmtInt(last.escolas_rurais_paralisadas)} paral. · ${fmtInt(last.escolas_rurais_extintas)} extintas`,
        accent: cPar
      },
      {
        label: "Matrículas Rurais",
        year: last.ano,
        val: fmtInt(last.total_matriculas_rurais),
        spark: makeSparklineSvg(data.map(d => d.total_matriculas_rurais), cDoc),
        deltaText: `${fmtPct(pct("total_matriculas_rurais"))}`,
        deltaClass: diff("total_matriculas_rurais") >= 0 ? "delta-good" : "delta-warn",
        sub: `${fmtInt(last.total_docentes_rurais)} docentes (${fmtPct(pct("total_docentes_rurais"))})`,
        accent: cDoc
      }
    ];

    document.getElementById("kpiGrid").innerHTML = cards.map(c => `
      <article class="kpi-card" style="--kpi-accent:${c.accent}">
        <div class="kpi-top">
          <span class="kpi-label">${c.label}</span>
          <span class="kpi-badge-year num">${c.year}</span>
        </div>
        <div class="kpi-mid">
          <div class="kpi-value num">${c.val}</div>
          ${c.spark}
        </div>
        <div class="kpi-foot">
          <span class="delta-pill num ${c.deltaClass}">${c.deltaText}</span>
          <span class="num">${c.sub}</span>
        </div>
      </article>
    `).join("");
  }

  function renderContextBanner() {
    if (!document.getElementById("structuralContextBar")) return;
    const diag = PRELIM.diagnostico_estrutural || {};
    const traj = PRELIM.longitudinal_inativas.traj_counts;
    const retTotal = (traj["Reativada temporariamente (hiato) e reinativada"] || 0) + (traj["Deixou de constar após Paralisada (provável reativação)"] || 0);
    const scopeTxt = STATE.munVm
      ? `<strong>Nível 3 Municipal Ativo (${escHtml(STATE.munVm.nome)} / ${escHtml(STATE.munVm.uf)} · IBGE ${escHtml(STATE.munVm.codarea)}):</strong> Ativas: <strong>${fmtInt(STATE.munVm.ativas2016)} → ${fmtInt(STATE.munVm.ativas2025)}</strong> · Inativas Únicas: <strong>${fmtInt(STATE.munVm.unicasInativas)}</strong> · Matrículas 2025: <strong>${fmtInt(STATE.munVm.matriculas2025)}</strong>.`
      : (STATE.uf === "BRASIL" && STATE.regiao === "TODAS"
        ? `<strong>Panorama Nacional (FONT_OF_TRUTH):</strong> Participação rural no Censo passou de <strong>${fmtDec(diag.rural_share_2016_pct, 2)}%</strong> (2016) para <strong>${fmtDec(diag.rural_share_2025_pct, 2)}%</strong> (2025, ${fmtDec(diag.rural_code2_share_delta_pp, 2)} p.p.).`
        : `<strong>Recorte Filtrado Ativo:</strong> Visualizando <strong>${escHtml(getScopeLabel())}</strong> diretamente de <code>escolas_rurais_app.db</code>.`);

    document.getElementById("structuralContextBar").innerHTML = `
      <div>${scopeTxt}</div>
      <div class="num" style="color:var(--muted)">
        Catálogo nacional: <strong>100.677</strong> escolas rurais únicas · <strong>4.790</strong> municípios · <strong style="color:var(--c-active)">${fmtInt(retTotal)}</strong> evidências de retorno
      </div>
    `;

    const noteEl = document.getElementById("truthNoteInline");
    if (noteEl) {
      noteEl.textContent = STATE.uf === "BRASIL" && STATE.regiao === "TODAS"
        ? "Nota técnica: total nacional 2025 (69.975) inclui 1 escola ativa municipal sem UF informada no Censo."
        : "Dados extraídos em modo somente leitura de escolas_rurais_app.db.";
    }
  }

  function renderScopePills() {
    if (!document.getElementById("activeScopePills")) return;
    const pills = [];
    pills.push(`<span class="active-pill">Escopo KPIs: ${escHtml(getScopeLabel())}</span>`);
    if (STATE.munVm) {
      pills.push(`<span class="active-pill" style="border-color:var(--c-active);color:var(--c-active)">Nível 3 Mapa: ${escHtml(STATE.munVm.nome)} (${escHtml(STATE.munVm.uf)})</span>`);
    }
    const lo = Math.min(STATE.anoIni, STATE.anoFim);
    const hi = Math.max(STATE.anoIni, STATE.anoFim);
    pills.push(`<span class="active-pill num">Janela: ${lo}–${hi}</span>`);

    if (STATE.uf !== "BRASIL" || STATE.regiao !== "TODAS" || lo !== 2016 || hi !== 2025) {
      pills.push(`<button class="btn btn-sm btn-ghost-danger" id="btnClearPill" type="button">Limpar seleção ✕</button>`);
    }
    document.getElementById("activeScopePills").innerHTML = pills.join("");
    document.getElementById("headerScopeBadge").textContent = STATE.munVm
      ? `Nível 3: ${STATE.munVm.nome} (${STATE.munVm.uf}) · UF: ${getScopeLabel()}`
      : `Escopo: ${getScopeLabel()} · ${lo}–${hi}`;
    document.getElementById("lblSpanMain").textContent = `${lo}–${hi}`;

    const clr = document.getElementById("btnClearPill");
    if (clr) clr.onclick = resetAllFilters;
  }

  function niceCeil(v, ticks = 4) {
    if (v <= 0) return 10;
    const rawStep = v / ticks;
    const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const norm = rawStep / mag;
    let niceNorm = 1;
    if (norm <= 1) niceNorm = 1;
    else if (norm <= 1.25) niceNorm = 1.25;
    else if (norm <= 1.5) niceNorm = 1.5;
    else if (norm <= 2) niceNorm = 2;
    else if (norm <= 2.5) niceNorm = 2.5;
    else if (norm <= 3) niceNorm = 3;
    else if (norm <= 4) niceNorm = 4;
    else if (norm <= 5) niceNorm = 5;
    else if (norm <= 7.5) niceNorm = 7.5;
    else niceNorm = 10;
    return niceNorm * mag * ticks;
  }

  // =========================================================================
  // ABA 1: SÉRIE HISTÓRICA MULTI-CAMADAS + MAPA COROPLÉTICO + SCRUBBER
  // =========================================================================
  function renderMainSeriesChart(data) {
    const container = document.getElementById("chartMainSeries");
    const legendEl = document.getElementById("legendMainSeries");
    if (!data.length) { container.innerHTML = ""; return; }

    const cTotal = getCssVar("--c-total");
    const cAct = getCssVar("--c-active");
    const cPar = getCssVar("--c-par");
    const cExt = getCssVar("--c-ext-ink");
    const cGrid = getCssVar("--c-grid");
    const cMuted = getCssVar("--muted");
    const cInk = getCssVar("--ink");

    let series = [];
    let isPct = false;
    if (STATE.mainChartMode === "status") {
      series = [
        { key: "total_escolas_rurais", label: "Total Rural", color: cTotal, fill: false, dash: "" },
        { key: "escolas_rurais_ativas", label: "Ativas (Cód. 1)", color: cAct, fill: true, dash: "" },
        { key: "escolas_rurais_inativas", label: "Inativas (Códs. 2,3,4)", color: cPar, fill: true, dash: "5 3" }
      ];
    } else if (STATE.mainChartMode === "inat_split") {
      series = [
        { key: "escolas_rurais_inativas", label: "Inativas Total", color: cTotal, fill: false, dash: "" },
        { key: "escolas_rurais_paralisadas", label: "Paralisadas (Cód. 2)", color: cAct, fill: true, dash: "5 3" },
        { key: "escolas_rurais_extintas", label: "Extintas (Códs. 3,4)", color: cExt, fill: true, dash: "2 3" }
      ];
    } else {
      isPct = true;
      series = [
        {
          key: "_pct_inat",
          label: "% Inatividade sobre Total Rural",
          color: cPar,
          fill: true,
          dash: "5 3",
          getter: d => d.total_escolas_rurais ? (d.escolas_rurais_inativas * 100.0) / d.total_escolas_rurais : 0
        },
        {
          key: "_pct_act",
          label: "% Ativas sobre Total Rural",
          color: cAct,
          fill: false,
          dash: "",
          getter: d => d.total_escolas_rurais ? (d.escolas_rurais_ativas * 100.0) / d.total_escolas_rurais : 0
        }
      ];
    }

    const w = 960, h = 175, L = 56, R = 80, T = 12, B = 24;
    const pw = w - L - R, ph = h - T - B;
    const getVal = (s, d) => s.getter ? s.getter(d) : d[s.key];

    const allVals = series.flatMap(s => data.map(d => getVal(s, d)));
    const maxVal = isPct ? 100 : niceCeil(Math.max(10, ...allVals) * 1.01, 4);
    const minVal = 0;

    const xOf = (i) => L + (data.length > 1 ? (i / (data.length - 1)) * pw : pw / 2);
    const yOf = (v) => T + ph - ((v - minVal) / (maxVal - minVal || 1)) * ph;

    let svg = "";
    // Gridlines horizontais
    for (let g = 0; g <= 4; g++) {
      const val = minVal + ((maxVal - minVal) * g) / 4;
      const y = yOf(val);
      svg += `<line x1="${L}" y1="${y.toFixed(1)}" x2="${w - R}" y2="${y.toFixed(1)}" stroke="${cGrid}" stroke-dasharray="${g === 0 ? "" : "3,3"}"/>`;
      const lbl = isPct ? fmtDec(val, 0) + "%" : fmtShort(val);
      svg += `<text x="${L - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10.5" fill="${cMuted}" class="num">${lbl}</text>`;
    }

    // Eixo X
    data.forEach((d, i) => {
      const x = xOf(i);
      svg += `<text x="${x.toFixed(1)}" y="${h - 10}" text-anchor="middle" font-size="11" font-weight="${d.ano === STATE.selectedYear ? 800 : 500}" fill="${d.ano === STATE.selectedYear ? cTotal : cMuted}" class="num">${d.ano}</text>`;
    });

    // Áreas & Linhas
    const endLabelYs = [];
    series.forEach(s => {
      const pts = data.map((d, i) => [xOf(i), yOf(getVal(s, d)), getVal(s, d)]);
      const pathD = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
      if (s.fill && pts.length > 1) {
        const areaD = `${pathD} L${pts[pts.length - 1][0].toFixed(1)},${(T + ph).toFixed(1)} L${pts[0][0].toFixed(1)},${(T + ph).toFixed(1)} Z`;
        svg += `<path d="${areaD}" fill="${s.color}" fill-opacity="0.10"></path>`;
      }
      const dashAttr = s.dash ? ` stroke-dasharray="${s.dash}"` : "";
      svg += `<path d="${pathD}" fill="none" stroke="${s.color}" stroke-width="2.6"${dashAttr} stroke-linecap="round" stroke-linejoin="round"></path>`;
      pts.forEach(p => {
        svg += `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3.3" fill="var(--bg-surface)" stroke="${s.color}" stroke-width="2"></circle>`;
      });

      // Rótulo direto no ponto final com anti-colisão simples
      const lastPt = pts[pts.length - 1];
      let ly = lastPt[1] + 4;
      for (const prevY of endLabelYs) {
        if (Math.abs(ly - prevY) < 13) ly = prevY + 13;
      }
      endLabelYs.push(ly);
      const endLbl = isPct ? fmtDec(lastPt[2], 1) + "%" : fmtInt(lastPt[2]);
      svg += `<text x="${(lastPt[0] + 8).toFixed(1)}" y="${ly.toFixed(1)}" font-size="11" font-weight="700" fill="${s.color}" class="num">${endLbl}</text>`;
    });

    // Guia crosshair + zonas invisíveis de hover por ano
    svg += `<line id="mainCrosshair" x1="-10" y1="${T}" x2="-10" y2="${T + ph}" stroke="${cInk}" stroke-opacity="0.28" stroke-dasharray="3,3" style="display:none"/>`;
    const colW = data.length > 1 ? pw / (data.length - 1) : pw;
    data.forEach((d, i) => {
      const cx = xOf(i);
      const rx = Math.max(L, cx - colW * 0.5);
      const rw = Math.min(w - R, cx + colW * 0.5) - rx;
      svg += `<rect x="${rx.toFixed(1)}" y="${T}" width="${Math.max(10, rw).toFixed(1)}" height="${ph}" fill="transparent" class="main-hover-band" data-idx="${i}" style="cursor:crosshair"></rect>`;
    });

    container.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Série histórica das escolas rurais">${svg}</svg>`;
    legendEl.innerHTML = series.map(s => `<span class="legend-item"><span class="swatch-line" style="background:${s.color}"></span>${s.label}</span>`).join("");

    const cross = container.querySelector("#mainCrosshair");
    container.querySelectorAll(".main-hover-band").forEach(rect => {
      rect.addEventListener("mouseenter", (e) => {
        const idx = Number(rect.getAttribute("data-idx"));
        const d = data[idx];
        const x = xOf(idx);
        cross.setAttribute("x1", x.toFixed(1));
        cross.setAttribute("x2", x.toFixed(1));
        cross.style.display = "block";
        const rows = series.map(s => {
          const v = getVal(s, d);
          const f = isPct ? fmtDec(v, 2) + "%" : fmtInt(v);
          return `<div class="hud-row"><span class="hud-k"><span class="swatch" style="background:${s.color}"></span>${s.label}</span><span class="hud-v">${f}</span></div>`;
        }).join("");
        showHud(e, `${escHtml(getScopeLabel())} · ${d.ano}`, rows);
      });
      rect.addEventListener("mousemove", moveHud);
      rect.addEventListener("mouseleave", () => { cross.style.display = "none"; hideHud(); });
      rect.addEventListener("click", () => {
        const idx = Number(rect.getAttribute("data-idx"));
        STATE.selectedYear = data[idx].ano;
        renderTimelineScrubber(data);
      });
    });
  }

  function interpolateColor(hexA, hexB, t) {
    const c = Math.max(0, Math.min(1, t));
    const p = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
    const [r1, g1, b1] = p(hexA), [r2, g2, b2] = p(hexB);
    return `rgb(${Math.round(r1 + (r2 - r1) * c)}, ${Math.round(g1 + (g2 - g1) * c)}, ${Math.round(b1 + (b2 - b1) * c)})`;
  }

  function renderBrazilMap() {
    const lo = Math.min(STATE.anoIni, STATE.anoFim);
    const hi = Math.max(STATE.anoIni, STATE.anoFim);
    const metric = STATE.mapMetric;

    // Monta valores por UF a partir das views
    const byUf = {};
    UF_META.forEach(u => {
      const rIni = VIEWS.vw_analise_geral_ano_uf.find(r => r.SG_UF === u.uf && r.ano === lo);
      const rFim = VIEWS.vw_analise_geral_ano_uf.find(r => r.SG_UF === u.uf && r.ano === hi);
      const rUnic = VIEWS.vw_qtd_escolas_sem_acumulado_ano.find(r => r.SG_UF === u.uf);
      const inatFim = rFim ? rFim.escolas_rurais_inativas : 0;
      const inatIni = rIni ? rIni.escolas_rurais_inativas : 0;
      const totFim = rFim ? rFim.total_escolas_rurais : 0;
      const pctFim = totFim ? (inatFim * 100.0) / totFim : 0;
      const unicasInat = rUnic ? rUnic.acumulado_2016_2025_inativas_rurais : 0;

      let val = inatFim;
      if (metric === "pct_inat_fim") val = pctFim;
      else if (metric === "total_fim") val = totFim;
      else if (metric === "saldo_inat") val = inatFim - inatIni;
      else if (metric === "unicas_inat") val = unicasInat;

      byUf[u.uf] = {
        uf: u.uf,
        nome: u.nome,
        regiao: u.regiao,
        val,
        inatFim,
        totFim,
        pctFim,
        saldoInat: inatFim - inatIni,
        unicasInat
      };
    });

    const vals = Object.values(byUf).map(x => x.val);
    const minVal = Math.min(...vals);
    const maxVal = Math.max(...vals);
    const isDiverging = metric === "saldo_inat";
    const isDark = STATE.theme === "dark";

    const colorLow = isDark ? "#2F6C7A" : "#EDEDED";
    const colorHigh = metric === "total_fim"
      ? (isDark ? "#DFF2B6" : "#2F6C7A")
      : (isDark ? "#DFF2B6" : "#2C4456");

    function fillFor(v) {
      if (isDiverging) {
        if (v < 0) {
          const ratio = minVal < 0 ? Math.min(1, Math.abs(v) / (Math.abs(minVal) || 1)) : 0;
          return interpolateColor(isDark ? "#2C4456" : "#EDEDED", isDark ? "#DFF2B6" : "#2F6C7A", ratio);
        }
        const ratio = maxVal > 0 ? Math.min(1, v / (maxVal || 1)) : 0;
        return interpolateColor(isDark ? "#2C4456" : "#EDEDED", "#544B47", ratio);
      }
      const rawT = (maxVal - minVal) > 0 ? (v - minVal) / (maxVal - minVal) : 0.5;
      const t = Math.pow(Math.max(0, Math.min(1, rawT)), 0.65);
      return interpolateColor(colorLow, colorHigh, t);
    }

    const activeSiglas = getActiveSiglaSet();
    let pathsHtml = "";
    let labelsHtml = "";

    MAP_SVG.states.forEach(s => {
      const info = byUf[s.uf];
      const isSelected = STATE.uf === s.nome;
      const isDimmed = activeSiglas && !activeSiglas.has(s.uf);
      const cls = `uf-shape${isSelected ? " selected" : ""}${isDimmed ? " dimmed" : ""}`;
      pathsHtml += `<path class="${cls}" data-uf="${s.uf}" d="${s.d}" fill="${fillFor(info.val)}"></path>`;
      if (s.hasLeader) {
        labelsHtml += `<line x1="${s.cx}" y1="${s.cy}" x2="${s.lx}" y2="${s.ly}" stroke="var(--muted)" stroke-width="0.7" stroke-opacity="0.7" pointer-events="none"/>`;
      }
      labelsHtml += `<text class="uf-label" x="${s.lx}" y="${s.ly}">${s.uf}</text>`;
    });

    const container = document.getElementById("chartBrazilMap");
    container.innerHTML = `<svg viewBox="${MAP_SVG.viewBox}" role="img" aria-label="Mapa coroplético do Brasil por UF">${pathsHtml}${labelsHtml}</svg>`;

    const legendEl = document.getElementById("mapLegend");
    if (isDiverging) {
      legendEl.innerHTML = `
        <span class="num">${fmtInt(minVal)} (Redução inativas)</span>
        <div class="map-grad-bar" style="background:linear-gradient(90deg, var(--c-active), var(--map-empty), var(--c-ext))"></div>
        <span class="num">+${fmtInt(maxVal)} (Aumento)</span>`;
    } else {
      const fmtL = (x) => metric === "pct_inat_fim" ? fmtDec(x, 1) + "%" : fmtInt(x);
      const midColor = interpolateColor(colorLow, colorHigh, Math.pow(0.5, 0.65));
      legendEl.innerHTML = `
        <span class="num">${fmtL(minVal)}</span>
        <div class="map-grad-bar" style="background:linear-gradient(90deg, ${colorLow} 0%, ${midColor} 50%, ${colorHigh} 100%)"></div>
        <span class="num">${fmtL(maxVal)}</span>`;
    }

    container.querySelectorAll(".uf-shape").forEach(path => {
      const sg = path.getAttribute("data-uf");
      const info = byUf[sg];
      path.addEventListener("mouseenter", (e) => {
        showHud(e, `${info.nome} (${info.uf}) · ${info.regiao}`, `
          <div class="hud-row"><span class="hud-k">Total Rural (${hi})</span><span class="hud-v">${fmtInt(info.totFim)}</span></div>
          <div class="hud-row"><span class="hud-k">Inativas (${hi})</span><span class="hud-v">${fmtInt(info.inatFim)} (${fmtDec(info.pctFim, 1)}%)</span></div>
          <div class="hud-row"><span class="hud-k">Saldo Inat. (${lo}→${hi})</span><span class="hud-v">${info.saldoInat >= 0 ? "+" : ""}${fmtInt(info.saldoInat)}</span></div>
          <div class="hud-row"><span class="hud-k">Únicas Inativas (Década)</span><span class="hud-v">${fmtInt(info.unicasInat)}</span></div>
          <div style="margin-top:6px;font-size:10.5px;color:#DFF2B6">Clique para filtrar este estado</div>
        `);
      });
      path.addEventListener("mousemove", moveHud);
      path.addEventListener("mouseleave", hideHud);
      path.addEventListener("click", () => {
        hideHud();
        if (STATE.uf === info.nome) {
          STATE.uf = "BRASIL";
        } else {
          STATE.regiao = "TODAS";
          STATE.uf = info.nome;
        }
        syncControlsFromState();
        updateAll();
      });
    });
  }

  function renderTimelineScrubber(data) {
    if (!data.length) return;
    if (!data.some(d => d.ano === STATE.selectedYear)) {
      STATE.selectedYear = data[data.length - 1].ano;
    }
    const rail = document.getElementById("timelineRail");
    rail.style.gridTemplateColumns = `repeat(${data.length}, minmax(66px, 1fr))`;

    // KnightLab Storyline-inspired interactive SVG chart
    const storyChartEl = document.getElementById("storylineChart");
    if (storyChartEl) {
      const w = 780, h = 150, padL = 44, padR = 24, padT = 18, padB = 26;
      const iw = w - padL - padR, ih = h - padT - padB;
      const maxV = Math.max(1, ...data.map(d => Math.max(d.escolas_rurais_ativas || 0, d.escolas_rurais_inativas || 0)));
      const px = (i) => data.length > 1 ? padL + (i / (data.length - 1)) * iw : padL + iw / 2;
      const py = (v) => padT + ih - ((v || 0) / maxV) * ih;
      const ptsAct = data.map((d, i) => `${px(i).toFixed(1)},${py(d.escolas_rurais_ativas).toFixed(1)}`).join(" ");
      const ptsInat = data.map((d, i) => `${px(i).toFixed(1)},${py(d.escolas_rurais_inativas).toFixed(1)}`).join(" ");
      const selIdx = Math.max(0, data.findIndex(d => d.ano === STATE.selectedYear));
      const selX = px(selIdx).toFixed(1);

      const nodesSvg = data.map((d, i) => {
        const x = px(i).toFixed(1);
        const yA = py(d.escolas_rurais_ativas).toFixed(1);
        const yI = py(d.escolas_rurais_inativas).toFixed(1);
        const isSel = d.ano === STATE.selectedYear;
        return `
          <g class="story-node-g" data-story-year="${d.ano}" style="cursor:pointer">
            <rect x="${(Number(x) - 22).toFixed(1)}" y="${padT}" width="44" height="${ih + padB}" fill="transparent"></rect>
            <circle cx="${x}" cy="${yA}" r="${isSel ? 6.5 : 4}" fill="${isSel ? "#DFF2B6" : "#2F6C7A"}" stroke="#FFFFFF" stroke-width="${isSel ? 2 : 1.2}"></circle>
            <circle cx="${x}" cy="${yI}" r="${isSel ? 5.5 : 3.5}" fill="${isSel ? "#f59a3d" : "#EDEDED"}" stroke="#2C4456" stroke-width="1.2"></circle>
            <text x="${x}" y="${h - 6}" text-anchor="middle" font-size="11" font-weight="${isSel ? "700" : "500"}" fill="${isSel ? "#DFF2B6" : "var(--muted)"}">${d.ano}</text>
          </g>`;
      }).join("");

      storyChartEl.innerHTML = `
        <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;display:block" role="img" aria-label="Linha do tempo interativa de escolas ativas e inativas">
          <line x1="${padL}" y1="${padT + ih}" x2="${w - padR}" y2="${padT + ih}" stroke="var(--c-grid)" stroke-width="1"></line>
          <line x1="${selX}" y1="${padT}" x2="${selX}" y2="${padT + ih}" stroke="#DFF2B6" stroke-width="1.6" stroke-dasharray="4 3"></line>
          <text x="${padL - 6}" y="${padT + 8}" text-anchor="end" font-size="10" fill="var(--muted)">${fmtShort(maxV)}</text>
          <text x="${padL - 6}" y="${padT + ih}" text-anchor="end" font-size="10" fill="var(--muted)">0</text>
          <polyline fill="none" stroke="#DFF2B6" stroke-width="2.6" points="${ptsAct}"></polyline>
          <polyline fill="none" stroke="#f59a3d" stroke-width="2.2" stroke-dasharray="5 3" points="${ptsInat}"></polyline>
          ${nodesSvg}
        </svg>`;

      storyChartEl.querySelectorAll(".story-node-g[data-story-year]").forEach(g => {
        g.addEventListener("click", () => {
          STATE.selectedYear = Number(g.getAttribute("data-story-year"));
          renderTimelineScrubber(data);
          renderMainSeriesChart(data);
        });
      });
    }

    const prevBtn = document.getElementById("btnStoryPrev");
    const nextBtn = document.getElementById("btnStoryNext");
    const curIdx = data.findIndex(d => d.ano === STATE.selectedYear);
    if (prevBtn) {
      prevBtn.disabled = curIdx <= 0;
      prevBtn.onclick = () => {
        if (curIdx > 0) {
          STATE.selectedYear = data[curIdx - 1].ano;
          renderTimelineScrubber(data);
          renderMainSeriesChart(data);
        }
      };
    }
    if (nextBtn) {
      nextBtn.disabled = curIdx < 0 || curIdx >= data.length - 1;
      nextBtn.onclick = () => {
        if (curIdx >= 0 && curIdx < data.length - 1) {
          STATE.selectedYear = data[curIdx + 1].ano;
          renderTimelineScrubber(data);
          renderMainSeriesChart(data);
        }
      };
    }

    rail.innerHTML = data.map(d => {
      const active = d.ano === STATE.selectedYear;
      const pct = d.variacao_percentual_total;
      const yoyColor = pct === null ? "var(--muted)" : (pct >= 0 ? "var(--c-active)" : "var(--c-ext)");
      return `
        <button class="t-node${active ? " active" : ""}" data-year="${d.ano}" type="button">
          <span class="t-yoy num" style="color:${yoyColor}">${pct === null ? "Base" : fmtPct(pct)}</span>
          <span class="t-dot"></span>
          <span class="t-year num">${d.ano}</span>
          <span class="t-sub num">${fmtShort(d.total_escolas_rurais)}</span>
        </button>`;
    }).join("");

    rail.querySelectorAll(".t-node").forEach(btn => {
      btn.addEventListener("click", () => {
        STATE.selectedYear = Number(btn.getAttribute("data-year"));
        renderTimelineScrubber(data);
        renderMainSeriesChart(data);
      });
    });

    const cur = data.find(d => d.ano === STATE.selectedYear) || data[data.length - 1];
    document.getElementById("badgeSelectedYear").textContent = `${getScopeLabel()} · ${cur.ano}`;
    const pctAtv = cur.total_escolas_rurais ? (cur.escolas_rurais_ativas * 100.0) / cur.total_escolas_rurais : 0;
    const pctIna = cur.total_escolas_rurais ? (cur.escolas_rurais_inativas * 100.0) / cur.total_escolas_rurais : 0;

    document.getElementById("yearDetailGrid").innerHTML = `
      <div class="yd-box">
        <div class="yd-k">Total Rurais</div>
        <div class="yd-v num">${fmtInt(cur.total_escolas_rurais)}</div>
        <div class="yd-s num">Var.: ${fmtPct(cur.variacao_percentual_total)}</div>
      </div>
      <div class="yd-box">
        <div class="yd-k">Ativas (Cód. 1)</div>
        <div class="yd-v num" style="color:var(--c-active)">${fmtInt(cur.escolas_rurais_ativas)}</div>
        <div class="yd-s num">${fmtDec(pctAtv, 1)}% do total</div>
      </div>
      <div class="yd-box">
        <div class="yd-k">Inativas (Códs. 2,3,4)</div>
        <div class="yd-v num" style="color:var(--c-par)">${fmtInt(cur.escolas_rurais_inativas)}</div>
        <div class="yd-s num">${fmtDec(pctIna, 1)}% · ${fmtInt(cur.escolas_rurais_paralisadas)} paral. / ${fmtInt(cur.escolas_rurais_extintas)} ext.</div>
      </div>
      <div class="yd-box">
        <div class="yd-k">Rede Pública</div>
        <div class="yd-v num" style="color:var(--c-total)">${fmtInt(cur.escolas_rurais_municipais + cur.escolas_rurais_estaduais + cur.escolas_rurais_federais)}</div>
        <div class="yd-s num">Mun: ${fmtInt(cur.escolas_rurais_municipais)} · Est: ${fmtInt(cur.escolas_rurais_estaduais)}</div>
      </div>
      <div class="yd-box">
        <div class="yd-k">Matrículas Rurais</div>
        <div class="yd-v num">${fmtInt(cur.total_matriculas_rurais)}</div>
        <div class="yd-s num">Var.: ${fmtPct(cur.variacao_percentual_matriculas)}</div>
      </div>
      <div class="yd-box">
        <div class="yd-k">Docentes Rurais</div>
        <div class="yd-v num" style="color:var(--c-doc)">${fmtInt(cur.total_docentes_rurais)}</div>
        <div class="yd-s num">Var.: ${fmtPct(cur.variacao_percentual_docentes)}</div>
      </div>
    `;
  }

  // =========================================================================
  // ABA 2: DINÂMICA & DEPENDÊNCIA
  // =========================================================================
  function renderYoYChart(data) {
    const container = document.getElementById("chartYoYDiverging");
    const legend = document.getElementById("legendYoY");
    const rows = data.filter(d => d.variacao_percentual_ativas !== null);
    if (!rows.length) {
      container.innerHTML = `<p class="chart-note">Selecione uma janela com ao menos 2 anos para visualizar variações anuais.</p>`;
      legend.innerHTML = "";
      return;
    }

    const cAct = getCssVar("--c-active");
    const cPar = getCssVar("--c-par");
    const cTotal = getCssVar("--c-total");
    const cGrid = getCssVar("--c-grid");
    const cMuted = getCssVar("--muted");

    const metrics = [
      { key: "variacao_percentual_ativas", label: "Var. Ativas (%)", color: cAct },
      { key: "variacao_percentual_inativas", label: "Var. Inativas (%)", color: cPar },
      { key: "variacao_percentual_matriculas", label: "Var. Matrículas (%)", color: cTotal }
    ];

    const w = 640, h = 280, L = 46, R = 16, T = 18, B = 32;
    const pw = w - L - R, ph = h - T - B;
    const allV = metrics.flatMap(m => rows.map(r => r[m.key] || 0));
    const minV = Math.min(0, ...allV) * 1.15;
    const maxV = Math.max(0, ...allV, 2) * 1.15;
    const span = (maxV - minV) || 1;
    const yOf = (v) => T + ph - ((v - minV) / span) * ph;
    const y0 = yOf(0);

    let svg = "";
    for (let g = 0; g <= 4; g++) {
      const v = minV + (span * g) / 4;
      const y = yOf(v);
      svg += `<line x1="${L}" y1="${y.toFixed(1)}" x2="${w - R}" y2="${y.toFixed(1)}" stroke="${cGrid}" stroke-dasharray="3,3"/>`;
      svg += `<text x="${L - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="${cMuted}" class="num">${fmtDec(v, 0)}%</text>`;
    }
    svg += `<line x1="${L}" y1="${y0.toFixed(1)}" x2="${w - R}" y2="${y0.toFixed(1)}" stroke="var(--border-strong)" stroke-width="1.3"/>`;

    const slotW = pw / rows.length;
    const barW = Math.min(14, (slotW * 0.72) / metrics.length);

    rows.forEach((d, i) => {
      const gx = L + i * slotW + slotW * 0.14;
      metrics.forEach((m, j) => {
        const v = d[m.key] || 0;
        const x = gx + j * (barW + 2);
        const yv = yOf(v);
        const top = Math.min(y0, yv);
        const bh = Math.max(1.5, Math.abs(yv - y0));
        svg += `<rect x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="2" fill="${m.color}" class="yoy-bar" data-idx="${i}"></rect>`;
      });
      svg += `<text x="${(L + (i + 0.5) * slotW).toFixed(1)}" y="${h - 10}" text-anchor="middle" font-size="10.5" fill="${cMuted}" class="num">${d.ano}</text>`;
    });

    container.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Variação percentual ano a ano">${svg}</svg>`;
    legend.innerHTML = metrics.map(m => `<span class="legend-item"><span class="swatch" style="background:${m.color}"></span>${m.label}</span>`).join("");

    container.querySelectorAll(".yoy-bar").forEach(bar => {
      const d = rows[Number(bar.getAttribute("data-idx"))];
      bar.addEventListener("mouseenter", (e) => {
        showHud(e, `Variação Anual · ${d.ano}`, metrics.map(m =>
          `<div class="hud-row"><span class="hud-k"><span class="swatch" style="background:${m.color}"></span>${m.label}</span><span class="hud-v">${fmtPct(d[m.key])}</span></div>`
        ).join(""));
      });
      bar.addEventListener("mousemove", moveHud);
      bar.addEventListener("mouseleave", hideHud);
    });
  }

  function renderInatCompositionChart(data) {
    const container = document.getElementById("chartInatComposition");
    const legend = document.getElementById("legendInatComp");
    const cPar = getCssVar("--c-par");
    const cExt = getCssVar("--c-ext");
    const cGrid = getCssVar("--c-grid");
    const cMuted = getCssVar("--muted");

    const w = 640, h = 280, L = 52, R = 16, T = 18, B = 32;
    const pw = w - L - R, ph = h - T - B;
    const maxV = niceCeil(Math.max(10, ...data.map(d => d.escolas_rurais_inativas)) * 1.03, 4);
    const yOf = (v) => T + ph - (v / maxV) * ph;

    let svg = "";
    for (let g = 0; g <= 4; g++) {
      const v = (maxV * g) / 4;
      const y = yOf(v);
      svg += `<line x1="${L}" y1="${y.toFixed(1)}" x2="${w - R}" y2="${y.toFixed(1)}" stroke="${cGrid}" stroke-dasharray="${g === 0 ? "" : "3,3"}"/>`;
      svg += `<text x="${L - 7}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="${cMuted}" class="num">${fmtShort(v)}</text>`;
    }

    const slotW = pw / data.length;
    const barW = Math.min(34, slotW * 0.62);
    data.forEach((d, i) => {
      const x = L + i * slotW + (slotW - barW) * 0.5;
      const yPar = yOf(d.escolas_rurais_paralisadas);
      const yTot = yOf(d.escolas_rurais_inativas);
      const hPar = (T + ph) - yPar;
      const hExt = yPar - yTot;
      svg += `<g class="inat-stack" data-idx="${i}" style="cursor:pointer">
        <rect x="${x.toFixed(1)}" y="${yPar.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, hPar).toFixed(1)}" rx="0" fill="${cPar}" stroke="var(--ink)" stroke-opacity="0.22" stroke-width="0.6"></rect>
        <rect x="${x.toFixed(1)}" y="${yTot.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, hExt).toFixed(1)}" rx="0" fill="${cExt}" stroke="var(--ink)" stroke-opacity="0.45" stroke-width="0.8"></rect>
      </g>`;
      svg += `<text x="${(x + barW * 0.5).toFixed(1)}" y="${h - 10}" text-anchor="middle" font-size="10.5" fill="${cMuted}" class="num">${d.ano}</text>`;
    });

    container.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Composição da inatividade rural">${svg}</svg>`;
    legend.innerHTML = `
      <span class="legend-item"><span class="swatch" style="background:${cPar}"></span>Paralisadas (Cód. 2)</span>
      <span class="legend-item"><span class="swatch" style="background:${cExt}"></span>Extintas (Códs. 3 e 4)</span>`;

    container.querySelectorAll(".inat-stack").forEach(g => {
      const d = data[Number(g.getAttribute("data-idx"))];
      g.addEventListener("mouseenter", (e) => {
        const tot = d.escolas_rurais_inativas || 1;
        showHud(e, `Inatividade Rural · ${d.ano}`, `
          <div class="hud-row"><span class="hud-k"><span class="swatch" style="background:${cPar}"></span>Paralisadas</span><span class="hud-v">${fmtInt(d.escolas_rurais_paralisadas)} (${fmtDec(d.escolas_rurais_paralisadas * 100 / tot, 1)}%)</span></div>
          <div class="hud-row"><span class="hud-k"><span class="swatch" style="background:${cExt}"></span>Extintas</span><span class="hud-v">${fmtInt(d.escolas_rurais_extintas)} (${fmtDec(d.escolas_rurais_extintas * 100 / tot, 1)}%)</span></div>
          <div class="hud-row"><span class="hud-k">Total Inativas</span><span class="hud-v">${fmtInt(d.escolas_rurais_inativas)}</span></div>
        `);
      });
      g.addEventListener("mousemove", moveHud);
      g.addEventListener("mouseleave", hideHud);
    });
  }

  function renderMatDocDualChart(data) {
    const container = document.getElementById("chartMatDocDual");
    const legend = document.getElementById("legendMatDoc");
    const cMat = getCssVar("--c-total");
    const cDoc = getCssVar("--c-doc");
    const cGrid = getCssVar("--c-grid");
    const cMuted = getCssVar("--muted");

    const w = 640, h = 280, L = 56, R = 56, T = 20, B = 32;
    const pw = w - L - R, ph = h - T - B;
    const mats = data.map(d => d.total_matriculas_rurais);
    const docs = data.map(d => d.total_docentes_rurais);
    const minM = Math.min(...mats) * 0.92, maxM = Math.max(...mats, 1) * 1.05;
    const minD = Math.min(...docs) * 0.92, maxD = Math.max(...docs, 1) * 1.05;

    const xOf = (i) => L + (data.length > 1 ? (i / (data.length - 1)) * pw : pw / 2);
    const yMat = (v) => T + ph - ((v - minM) / ((maxM - minM) || 1)) * ph;
    const yDoc = (v) => T + ph - ((v - minD) / ((maxD - minD) || 1)) * ph;

    let svg = "";
    for (let g = 0; g <= 4; g++) {
      const vm = minM + ((maxM - minM) * g) / 4;
      const vd = minD + ((maxD - minD) * g) / 4;
      const y = yMat(vm);
      svg += `<line x1="${L}" y1="${y.toFixed(1)}" x2="${w - R}" y2="${y.toFixed(1)}" stroke="${cGrid}" stroke-dasharray="3,3"/>`;
      svg += `<text x="${L - 7}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="${cMat}" class="num">${fmtShort(vm)}</text>`;
      svg += `<text x="${w - R + 7}" y="${(y + 4).toFixed(1)}" text-anchor="start" font-size="10" fill="${cDoc}" class="num">${fmtShort(vd)}</text>`;
    }

    const pM = data.map((d, i) => [xOf(i), yMat(d.total_matriculas_rurais)]);
    const pD = data.map((d, i) => [xOf(i), yDoc(d.total_docentes_rurais)]);
    svg += `<path d="${pM.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ")}" fill="none" stroke="${cMat}" stroke-width="2.6"/>`;
    svg += `<path d="${pD.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ")}" fill="none" stroke="${cDoc}" stroke-width="2.6" stroke-dasharray="5,3"/>`;

    data.forEach((d, i) => {
      svg += `<circle cx="${pM[i][0].toFixed(1)}" cy="${pM[i][1].toFixed(1)}" r="3.4" fill="var(--bg-surface)" stroke="${cMat}" stroke-width="2"/>`;
      svg += `<circle cx="${pD[i][0].toFixed(1)}" cy="${pD[i][1].toFixed(1)}" r="3.4" fill="var(--bg-surface)" stroke="${cDoc}" stroke-width="2"/>`;
      svg += `<text x="${xOf(i).toFixed(1)}" y="${h - 10}" text-anchor="middle" font-size="10.5" fill="${cMuted}" class="num">${d.ano}</text>`;
      svg += `<rect x="${(xOf(i) - 24).toFixed(1)}" y="${T}" width="48" height="${ph}" fill="transparent" class="md-hover" data-idx="${i}" style="cursor:crosshair"/>`;
    });

    container.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Matrículas e docentes rurais">${svg}</svg>`;
    legend.innerHTML = `
      <span class="legend-item"><span class="swatch-line" style="background:${cMat}"></span>Matrículas Rurais (Eixo Esq.)</span>
      <span class="legend-item"><span class="swatch-line" style="background:${cDoc}"></span>Docentes Rurais (Eixo Dir.)</span>`;

    container.querySelectorAll(".md-hover").forEach(r => {
      const d = data[Number(r.getAttribute("data-idx"))];
      r.addEventListener("mouseenter", (e) => {
        const ratio = d.total_docentes_rurais ? (d.total_matriculas_rurais / d.total_docentes_rurais) : 0;
        showHud(e, `Matrículas & Docentes · ${d.ano}`, `
          <div class="hud-row"><span class="hud-k"><span class="swatch" style="background:${cMat}"></span>Matrículas</span><span class="hud-v">${fmtInt(d.total_matriculas_rurais)}</span></div>
          <div class="hud-row"><span class="hud-k"><span class="swatch" style="background:${cDoc}"></span>Docentes</span><span class="hud-v">${fmtInt(d.total_docentes_rurais)}</span></div>
          <div class="hud-row"><span class="hud-k">Razão Matrículas/Docente</span><span class="hud-v">${fmtDec(ratio, 1)}</span></div>
        `);
      });
      r.addEventListener("mousemove", moveHud);
      r.addEventListener("mouseleave", hideHud);
    });
  }

  function renderDependencyChart(data) {
    const container = document.getElementById("chartDependency");
    const legend = document.getElementById("legendDependency");
    const subEl = document.getElementById("depSubLabel");
    const isPct = STATE.depScale === "pct";

    const cMun = getCssVar("--c-total");
    const cEst = getCssVar("--c-active");
    const cPriv = getCssVar("--c-par");
    const cFed = getCssVar("--c-doc");
    const cGrid = getCssVar("--c-grid");
    const cMuted = getCssVar("--muted");

    let rows = [];
    if (STATE.depUniverse === "inativas") {
      const lo = Math.min(STATE.anoIni, STATE.anoFim);
      const hi = Math.max(STATE.anoIni, STATE.anoFim);
      rows = PRELIM.longitudinal_inativas.by_dep_year
        .filter(r => r.NU_ANO_CENSO >= lo && r.NU_ANO_CENSO <= hi)
        .map(r => ({
          ano: r.NU_ANO_CENSO,
          mun: r.Municipal,
          est: r.Estadual,
          priv: r.Privada,
          fed: r.Federal
        }));
      subEl.textContent = "Escolas Rurais INATIVAS por dependência — série consolidada Brasil · Fonte: Microdados do Censo Escolar/INEP (2016–2025)";
    } else {
      rows = data.map(r => ({
        ano: r.ano,
        mun: r.escolas_rurais_municipais,
        est: r.escolas_rurais_estaduais,
        priv: r.escolas_rurais_privadas,
        fed: r.escolas_rurais_federais
      }));
      subEl.textContent = `Distribuição anual por dependência administrativa (${getScopeLabel()})`;
    }

    const keys = [
      { k: "mun", label: "Municipal", color: cMun },
      { k: "est", label: "Estadual", color: cEst },
      { k: "priv", label: "Privada", color: cPriv },
      { k: "fed", label: "Federal", color: cFed }
    ];

    const w = 640, h = 280, L = 52, R = 16, T = 18, B = 32;
    const pw = w - L - R, ph = h - T - B;
    const totals = rows.map(r => r.mun + r.est + r.priv + r.fed);
    const maxV = isPct ? 100 : niceCeil(Math.max(10, ...totals) * 1.03, 4);
    const yOf = (v) => T + ph - (v / maxV) * ph;

    let svg = "";
    for (let g = 0; g <= 4; g++) {
      const v = (maxV * g) / 4;
      const y = yOf(v);
      svg += `<line x1="${L}" y1="${y.toFixed(1)}" x2="${w - R}" y2="${y.toFixed(1)}" stroke="${cGrid}" stroke-dasharray="${g === 0 ? "" : "3,3"}"/>`;
      svg += `<text x="${L - 7}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="${cMuted}" class="num">${isPct ? fmtDec(v, 0) + "%" : fmtShort(v)}</text>`;
    }

    const slotW = pw / (rows.length || 1);
    const barW = Math.min(34, slotW * 0.62);
    rows.forEach((r, i) => {
      const x = L + i * slotW + (slotW - barW) * 0.5;
      const tot = (r.mun + r.est + r.priv + r.fed) || 1;
      let acc = 0;
      svg += `<g class="dep-stack" data-idx="${i}">`;
      keys.forEach(item => {
        const raw = r[item.k];
        const val = isPct ? (raw * 100.0) / tot : raw;
        const yTop = yOf(acc + val);
        const yBot = yOf(acc);
        const bh = Math.max(0, yBot - yTop);
        if (bh > 0) {
          svg += `<rect x="${x.toFixed(1)}" y="${yTop.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" fill="${item.color}"></rect>`;
        }
        acc += val;
      });
      svg += `</g><text x="${(x + barW * 0.5).toFixed(1)}" y="${h - 10}" text-anchor="middle" font-size="10.5" fill="${cMuted}" class="num">${r.ano}</text>`;
    });

    container.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Dependência administrativa">${svg}</svg>`;
    legend.innerHTML = keys.map(k => `<span class="legend-item"><span class="swatch" style="background:${k.color}"></span>${k.label}</span>`).join("");

    container.querySelectorAll(".dep-stack").forEach(g => {
      const r = rows[Number(g.getAttribute("data-idx"))];
      const tot = (r.mun + r.est + r.priv + r.fed) || 1;
      g.addEventListener("mouseenter", (e) => {
        showHud(e, `Dependência · ${r.ano}`, keys.map(k =>
          `<div class="hud-row"><span class="hud-k"><span class="swatch" style="background:${k.color}"></span>${k.label}</span><span class="hud-v">${fmtInt(r[k.k])} (${fmtDec(r[k.k] * 100 / tot, 1)}%)</span></div>`
        ).join(""));
      });
      g.addEventListener("mousemove", moveHud);
      g.addEventListener("mouseleave", hideHud);
    });
  }

  // =========================================================================
  // ABA 3: PANORAMA ESTADUAL (DUMBBELL, REGIÕES, HEATMAP 27x10, TABELA UF)
  // =========================================================================
  function renderDumbbellUF() {
    const container = document.getElementById("chartDumbbellUF");
    const lo = Math.min(STATE.anoIni, STATE.anoFim);
    const hi = Math.max(STATE.anoIni, STATE.anoFim);
    const keyMap = { inativas: "escolas_rurais_inativas", total: "total_escolas_rurais", ativas: "escolas_rurais_ativas" };
    const field = keyMap[STATE.dumbbellMetric];

    let rows = UF_META.map(u => {
      const r0 = VIEWS.vw_analise_geral_ano_uf.find(r => r.SG_UF === u.uf && r.ano === lo);
      const r1 = VIEWS.vw_analise_geral_ano_uf.find(r => r.SG_UF === u.uf && r.ano === hi);
      const v0 = r0 ? r0[field] : 0;
      const v1 = r1 ? r1[field] : 0;
      const delta = v1 - v0;
      const pct = v0 ? (delta * 100.0) / v0 : 0;
      return { uf: u.uf, nome: u.nome, regiao: u.regiao, v0, v1, delta, pct };
    });

    if (STATE.regiao !== "TODAS") rows = rows.filter(r => r.regiao === STATE.regiao);

    if (STATE.dumbbellSort === "delta_abs") rows.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    else if (STATE.dumbbellSort === "end_desc") rows.sort((a, b) => b.v1 - a.v1);
    else rows.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));

    const cAct = getCssVar("--c-active");
    const cExtInk = getCssVar("--c-ext-ink");
    const cGrid = getCssVar("--c-grid");
    const cMuted = getCssVar("--muted");
    const cInk = getCssVar("--ink");

    const rowH = 22, T = 26, B = 24, L = 128, R = 84;
    const w = 700, h = T + rows.length * rowH + B;
    const pw = w - L - R;
    const maxV = Math.max(10, ...rows.flatMap(r => [r.v0, r.v1])) * 1.06;
    const xOf = (v) => L + (v / maxV) * pw;

    let svg = `<text x="${L}" y="14" font-size="10.5" fill="${cMuted}" font-weight="700">UF (${lo} ○ → ${hi} ●)</text>`;
    for (let g = 0; g <= 4; g++) {
      const v = (maxV * g) / 4;
      const x = xOf(v);
      svg += `<line x1="${x.toFixed(1)}" y1="${T}" x2="${x.toFixed(1)}" y2="${h - B}" stroke="${cGrid}" stroke-dasharray="3,3"/>`;
      svg += `<text x="${x.toFixed(1)}" y="${h - 6}" text-anchor="middle" font-size="10" fill="${cMuted}" class="num">${fmtShort(v)}</text>`;
    }

    rows.forEach((r, i) => {
      const cy = T + i * rowH + rowH * 0.5;
      const x0 = xOf(r.v0), x1 = xOf(r.v1);
      const isGood = STATE.dumbbellMetric === "inativas" ? r.delta <= 0 : r.delta >= 0;
      const col = isGood ? cAct : cExtInk;
      const dash = isGood ? "" : ` stroke-dasharray="4 2"`;
      const isSel = STATE.uf === r.nome;
      svg += `<g class="db-row" data-uf="${r.uf}" style="cursor:pointer">
        <rect x="0" y="${(cy - rowH * 0.5).toFixed(1)}" width="${w}" height="${rowH}" fill="${isSel ? "var(--c-total-soft)" : "transparent"}"></rect>
        <text x="${L - 10}" y="${(cy + 3.5).toFixed(1)}" text-anchor="end" font-size="11" font-weight="${isSel ? 800 : 600}" fill="${isSel ? "var(--c-active)" : cInk}">${r.nome} (${r.uf})</text>
        <line x1="${x0.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${cy.toFixed(1)}" stroke="${col}" stroke-width="2.4"${dash}></line>
        <circle cx="${x0.toFixed(1)}" cy="${cy.toFixed(1)}" r="4" fill="var(--bg-surface)" stroke="${cMuted}" stroke-width="1.8"></circle>
        <circle cx="${x1.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.6" fill="${col}" stroke="var(--bg-surface)" stroke-width="1"></circle>
        <text x="${(w - 6).toFixed(1)}" y="${(cy + 3.5).toFixed(1)}" text-anchor="end" font-size="10.5" font-weight="700" fill="${col}" class="num">${r.delta >= 0 ? "+" : ""}${fmtInt(r.delta)} (${fmtPct(r.pct)})</text>
      </g>`;
    });

    container.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Balanço comparativo por UF">${svg}</svg>`;
    container.querySelectorAll(".db-row").forEach(g => {
      const r = rows.find(x => x.uf === g.getAttribute("data-uf"));
      g.addEventListener("mouseenter", (e) => {
        showHud(e, `${r.nome} (${r.uf})`, `
          <div class="hud-row"><span class="hud-k">${lo}</span><span class="hud-v">${fmtInt(r.v0)}</span></div>
          <div class="hud-row"><span class="hud-k">${hi}</span><span class="hud-v">${fmtInt(r.v1)}</span></div>
          <div class="hud-row"><span class="hud-k">Variação</span><span class="hud-v">${r.delta >= 0 ? "+" : ""}${fmtInt(r.delta)} (${fmtPct(r.pct)})</span></div>
        `);
      });
      g.addEventListener("mousemove", moveHud);
      g.addEventListener("mouseleave", hideHud);
      g.addEventListener("click", () => {
        hideHud();
        STATE.regiao = "TODAS";
        STATE.uf = STATE.uf === r.nome ? "BRASIL" : r.nome;
        syncControlsFromState();
        updateAll();
      });
    });
  }

  function renderRegionalStackChart() {
    const container = document.getElementById("chartRegionalStack");
    const legend = document.getElementById("legendRegional");
    const hi = Math.max(STATE.anoIni, STATE.anoFim);
    const regs = ["Norte", "Nordeste", "Centro-Oeste", "Sudeste", "Sul"];
    const isDark = STATE.theme === "dark";
    const regColorMap = isDark
      ? {
          "Norte": "#2F6C7A",
          "Nordeste": "#DFF2B6",
          "Centro-Oeste": "#544B47",
          "Sudeste": "#FFFFFF",
          "Sul": "#EDEDED"
        }
      : {
          "Norte": "#2F6C7A",
          "Nordeste": "#2C4456",
          "Centro-Oeste": "#544B47",
          "Sudeste": "#DFF2B6",
          "Sul": "#EDEDED"
        };
    const keyMap = { inativas: "escolas_rurais_inativas", ativas: "escolas_rurais_ativas", total: "total_escolas_rurais" };
    const metricLblMap = { inativas: "Inativas", ativas: "Ativas", total: "Total Rural" };
    const field = keyMap[STATE.regionMetric];

    const ufToReg = {};
    UF_META.forEach(u => { ufToReg[u.uf] = u.regiao; });

    const regTotals = {};
    let grandTotal = 0;
    regs.forEach(reg => {
      const val = VIEWS.vw_analise_geral_ano_uf
        .filter(r => r.ano === hi && r.regiao === reg)
        .reduce((a, r) => a + (r[field] || 0), 0);
      regTotals[reg] = val;
      grandTotal += val;
    });
    grandTotal = grandTotal || 1;

    // Calcular centroide de cada região a partir dos estados em MAP_SVG.states
    const regCoords = {};
    regs.forEach(reg => { regCoords[reg] = { sx: 0, sy: 0, n: 0 }; });
    let pathsHtml = "";
    MAP_SVG.states.forEach(s => {
      const reg = ufToReg[s.uf] || "Norte";
      const fill = regColorMap[reg] || "#2F6C7A";
      const strokeCol = isDark ? "#2C4456" : "#FFFFFF";
      pathsHtml += `<path d="${s.d}" fill="${fill}" fill-opacity="0.88" stroke="${strokeCol}" stroke-width="1.2" class="reg-map-poly" data-reg="${reg}" style="cursor:pointer"></path>`;
      if (regCoords[reg] && Number.isFinite(s.cx) && Number.isFinite(s.cy)) {
        regCoords[reg].sx += s.cx;
        regCoords[reg].sy += s.cy;
        regCoords[reg].n += 1;
      }
    });

    let labelsHtml = "";
    regs.forEach(reg => {
      const c = regCoords[reg];
      if (!c || !c.n) return;
      const cx = c.sx / c.n;
      const cy = c.sy / c.n;
      const val = regTotals[reg] || 0;
      const pct = fmtDec((val * 100) / grandTotal, 1);
      const boxW = 114, boxH = 38;
      labelsHtml += `
        <g class="reg-map-label" data-reg="${reg}" style="cursor:pointer">
          <rect x="${(cx - boxW / 2).toFixed(1)}" y="${(cy - boxH / 2).toFixed(1)}" width="${boxW}" height="${boxH}" rx="0" fill="#2C4456" fill-opacity="0.92" stroke="#DFF2B6" stroke-width="1.2"></rect>
          <text x="${cx.toFixed(1)}" y="${(cy - 3).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#FFFFFF">${reg}</text>
          <text x="${cx.toFixed(1)}" y="${(cy + 12).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#DFF2B6" class="num">${fmtInt(val)} (${pct}%)</text>
        </g>`;
    });

    container.innerHTML = `<svg viewBox="${MAP_SVG.viewBox}" role="img" aria-label="Mapa estático de participação por Grande Região (${hi})">${pathsHtml}${labelsHtml}</svg>`;
    legend.innerHTML = regs.map(reg =>
      `<span class="legend-item"><span class="swatch" style="background:${regColorMap[reg]}"></span>${reg}</span>`
    ).join("") + `<span class="legend-item" style="margin-left:auto;color:var(--muted)">Ano: ${hi} · ${metricLblMap[STATE.regionMetric]}</span>`;

    container.querySelectorAll("[data-reg]").forEach(el => {
      const reg = el.getAttribute("data-reg");
      const val = regTotals[reg] || 0;
      const pct = fmtDec((val * 100) / grandTotal, 1);
      el.addEventListener("mouseenter", (e) => {
        showHud(e, `Região ${reg} · ${hi}`, `
          <div class="hud-row"><span class="hud-k"><span class="swatch" style="background:${regColorMap[reg]}"></span>${metricLblMap[STATE.regionMetric]}</span><span class="hud-v">${fmtInt(val)} (${pct}%)</span></div>
        `);
      });
      el.addEventListener("mousemove", moveHud);
      el.addEventListener("mouseleave", hideHud);
    });
  }

  function renderHeatmapUF() {
    const container = document.getElementById("chartHeatmapUF");
    const years = [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025];
    const mode = STATE.heatmapMetric;

    // Usa exatamente vw_variacao_entre_anos_por_uf, vw_analise_geral_ano_uf e vw_qtd_escolas_sem_acumulado_ano
    let ufs = [...UF_META];
    if (STATE.regiao !== "TODAS") ufs = ufs.filter(u => u.regiao === STATE.regiao);

    const matrix = ufs.map(u => {
      const varRow = VIEWS.vw_variacao_entre_anos_por_uf.find(r => r.SG_UF === u.uf);
      const semRow = VIEWS.vw_qtd_escolas_sem_acumulado_ano.find(r => r.SG_UF === u.uf);
      const cells = years.map((y, idx) => {
        if (mode === "inat") return varRow ? varRow[`total_${y}`] : 0;
        if (mode === "yoy_inat") return idx === 0 ? null : (varRow ? varRow[`var_${years[idx - 1]}_${y}`] : 0);
        if (mode === "novas") return semRow ? semRow[`total_${y}`] : 0;
        const rAn = VIEWS.vw_analise_geral_ano_uf.find(r => r.SG_UF === u.uf && r.ano === y);
        return rAn ? rAn.total_escolas_rurais : 0;
      });
      const sortScore = varRow ? varRow.acumulado_2016_2025_inativas_rurais : 0;
      return { uf: u.uf, nome: u.nome, regiao: u.regiao, cells, sortScore };
    });

    matrix.sort((a, b) => b.sortScore - a.sortScore);

    const flat = matrix.flatMap(m => m.cells).filter(v => v !== null);
    const minV = Math.min(...flat);
    const maxV = Math.max(...flat, 1);
    const isDiv = mode === "yoy_inat";
    const isDark = STATE.theme === "dark";

    function tileFill(v) {
      if (v === null) return isDark ? "#2C4456" : "#EDEDED";
      if (isDiv) {
        if (v < 0) return interpolateColor(isDark ? "#2C4456" : "#EDEDED", isDark ? "#DFF2B6" : "#2F6C7A", Math.min(1, Math.abs(v) / (Math.abs(minV) || 1)));
        return interpolateColor(isDark ? "#2C4456" : "#EDEDED", "#544B47", Math.min(1, v / (maxV || 1)));
      }
      const ratio = Math.pow(Math.max(0, v) / maxV, 0.55);
      return interpolateColor(isDark ? "#2C4456" : "#EDEDED", isDark ? "#DFF2B6" : "#2C4456", ratio);
    }

    const L = 112, R = 16, T = 26, B = 10, cellH = 22;
    const w = 1100, h = T + matrix.length * cellH + B;
    const cellW = (w - L - R) / years.length;
    const cMuted = getCssVar("--muted");
    const cInk = getCssVar("--ink");

    let svg = "";
    years.forEach((y, j) => {
      svg += `<text x="${(L + (j + 0.5) * cellW).toFixed(1)}" y="16" text-anchor="middle" font-size="11" font-weight="700" fill="${cMuted}" class="num">${y}</text>`;
    });

    matrix.forEach((m, i) => {
      const y = T + i * cellH;
      const isSel = STATE.uf === m.nome;
      svg += `<text x="${L - 8}" y="${(y + cellH * 0.65).toFixed(1)}" text-anchor="end" font-size="11" font-weight="${isSel ? 800 : 600}" fill="${isSel ? "var(--c-active)" : cInk}">${m.nome} (${m.uf})</text>`;
      m.cells.forEach((val, j) => {
        const x = L + j * cellW;
        const fill = tileFill(val);
        const txt = val === null ? "—" : (isDiv && val > 0 ? `+${fmtInt(val)}` : fmtInt(val));
        const divRatio = isDiv && val !== null
          ? Math.min(1, Math.abs(val) / (val < 0 ? (Math.abs(minV) || 1) : (maxV || 1)))
          : 0;
        const seqRatio = Math.pow(Math.max(0, val || 0) / maxV, 0.55);
        const isLightCell = isDark
          ? (val !== null && (isDiv ? (val < 0 && divRatio > 0.52) : seqRatio > 0.55))
          : (val === null || (isDiv ? divRatio < 0.50 : seqRatio < 0.52));
        const txtCol = isLightCell ? "#2C4456" : "#FFFFFF";
        svg += `<g class="hm-cell" data-uf="${m.uf}" data-ano="${years[j]}" data-val="${val === null ? "" : val}" style="cursor:pointer">
          <rect x="${(x + 1.5).toFixed(1)}" y="${(y + 1.5).toFixed(1)}" width="${(cellW - 3).toFixed(1)}" height="${(cellH - 3).toFixed(1)}" rx="0" fill="${fill}" stroke="var(--border-subtle)" stroke-width="0.5"></rect>
          <text x="${(x + cellW * 0.5).toFixed(1)}" y="${(y + cellH * 0.66).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="${txtCol}" class="num">${txt}</text>
        </g>`;
      });
    });

    container.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Matriz de calor UF por ano">${svg}</svg>`;
    container.querySelectorAll(".hm-cell").forEach(c => {
      c.addEventListener("mouseenter", (e) => {
        const sg = c.getAttribute("data-uf");
        const ano = c.getAttribute("data-ano");
        const raw = c.getAttribute("data-val");
        const nome = UF_NAME_BY_SIGLA[sg] || sg;
        const lbl = raw === "" ? "Ano Base" : fmtInt(Number(raw));
        showHud(e, `${nome} (${sg}) · ${ano}`, `<div class="hud-row"><span class="hud-k">Valor na Matriz</span><span class="hud-v">${lbl}</span></div>`);
      });
      c.addEventListener("mousemove", moveHud);
      c.addEventListener("mouseleave", hideHud);
      c.addEventListener("click", () => {
        hideHud();
        const nome = UF_NAME_BY_SIGLA[c.getAttribute("data-uf")];
        if (nome) {
          STATE.regiao = "TODAS";
          STATE.uf = STATE.uf === nome ? "BRASIL" : nome;
          syncControlsFromState();
          updateAll();
        }
      });
    });
  }

  function renderRazaoAlunoDocenteChart(data) {
    const box = document.getElementById("chartRazaoAlunoDocente");
    if (!box || !data.length) return;
    const rows = data.map(d => ({
      ano: d.ano,
      ratio: d.razao_aluno_docente ?? (d.total_docentes_rurais ? (d.total_matriculas_rurais / d.total_docentes_rurais) : 0),
      mat: d.total_matriculas_rurais || 0,
      doc: d.total_docentes_rurais || 0
    }));
    const first = rows[0], last = rows[rows.length - 1];
    const delta = last.ratio - first.ratio;
    const maxR = Math.max(16, ...rows.map(r => r.ratio)) * 1.08;
    const minR = Math.max(0, Math.min(...rows.map(r => r.ratio)) * 0.85);
    const w = 560, h = 210, pad = { l: 42, r: 24, t: 18, b: 28 };
    const iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
    const px = i => pad.l + (i / Math.max(1, rows.length - 1)) * iw;
    const py = v => pad.t + ih - ((v - minR) / Math.max(0.1, maxR - minR)) * ih;
    const pts = rows.map((r, i) => `${px(i).toFixed(1)},${py(r.ratio).toFixed(1)}`).join(" ");

    let circles = "";
    rows.forEach((r, i) => {
      const cx = px(i), cy = py(r.ratio);
      circles += `<g>
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.5" fill="var(--c-doc)"></circle>
        <text x="${cx.toFixed(1)}" y="${(cy - 8).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" class="mono" fill="var(--ink)">${fmtDec(r.ratio, 1)}</text>
        <text x="${cx.toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="10.5" fill="var(--muted)">${r.ano}</text>
      </g>`;
    });

    box.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px;margin-bottom:10px">
        <div class="infog-stat-box">
          <div class="infog-stat-lbl">Em ${first.ano}</div>
          <div class="infog-stat-val" style="color:var(--ink)">${fmtDec(first.ratio, 2)} <span style="font-size:11px;font-weight:500;color:var(--muted)">alunos/prof.</span></div>
        </div>
        <div class="infog-stat-box">
          <div class="infog-stat-lbl">Em ${last.ano}</div>
          <div class="infog-stat-val" style="color:var(--c-doc)">${fmtDec(last.ratio, 2)} <span style="font-size:11px;font-weight:500;color:var(--muted)">alunos/prof.</span></div>
        </div>
        <div class="infog-stat-box">
          <div class="infog-stat-lbl">Mudança Estrutural</div>
          <div class="infog-stat-val" style="color:var(--c-active)">${delta >= 0 ? "+" : ""}${fmtDec(delta, 2)}</div>
        </div>
      </div>
      <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;display:block" role="img" aria-label="Razão alunos por docente">
        <line x1="${pad.l}" y1="${pad.t + ih}" x2="${w - pad.r}" y2="${pad.t + ih}" stroke="var(--c-grid)" stroke-width="1"/>
        <polyline fill="none" stroke="var(--c-doc)" stroke-width="3" stroke-linecap="round" points="${pts}"/>
        ${circles}
      </svg>
    `;
  }

  function renderCensoAlertasInfographic() {
    const box = document.getElementById("chartCensoAlertas");
    if (!box) return;
    const ca = FILT.censo_alertas || { por_uf: [], por_ano: [], total_ativas_sem_equipe_alunos: 0, total_cod_88888: 0 };
    const activeSiglas = getActiveSiglaSet();
    const ufRows = (ca.por_uf || []).filter(r => !activeSiglas || activeSiglas.has(r.SG_UF));
    const totSemEq = ufRows.reduce((a, r) => a + (r.ativas_sem_equipe_alunos || 0), 0);
    const tot88888 = ufRows.reduce((a, r) => a + (r.registros_cod_88888 || 0), 0);
    const top8 = ufRows.slice(0, 8);
    const maxBar = Math.max(1, ...top8.map(r => (r.ativas_sem_equipe_alunos || 0) + (r.registros_cod_88888 || 0)));

    const barsHtml = top8.map(r => {
      const vSem = r.ativas_sem_equipe_alunos || 0;
      const vCod = r.registros_cod_88888 || 0;
      const wSem = (vSem * 100) / maxBar;
      const wCod = (vCod * 100) / maxBar;
      return `
        <div style="display:grid;grid-template-columns:46px 1fr 78px;align-items:center;gap:8px;margin-bottom:6px;font-size:11.5px">
          <strong class="mono" style="color:var(--ink)">${escHtml(r.SG_UF)}</strong>
          <div style="height:10px;border-radius:0;background:var(--bg-subtle);border:1px solid var(--border-subtle);display:flex;overflow:hidden">
            <span style="width:${wSem.toFixed(1)}%;background:var(--c-ext)" title="Ativas s/ equipe: ${fmtInt(vSem)}"></span>
            <span style="width:${wCod.toFixed(1)}%;background:var(--c-par)" title="Cód. 88888: ${fmtInt(vCod)}"></span>
          </div>
          <span class="mono" style="text-align:right;font-size:11px;color:var(--muted)">${fmtInt(vSem + vCod)} reg.</span>
        </div>
      `;
    }).join("");

    box.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:8px;margin-bottom:12px">
        <div class="infog-stat-box" style="border-left:3px solid var(--c-ext)">
          <div class="infog-stat-lbl">Ativas s/ Equipe ou Alunos</div>
          <div class="infog-stat-val" style="color:var(--c-ext-ink)">${fmtInt(totSemEq)} <span style="font-size:10.5px;font-weight:500;color:var(--muted)">registros</span></div>
        </div>
        <div class="infog-stat-box" style="border-left:3px solid var(--c-par)">
          <div class="infog-stat-lbl">Registros Cód. 88888</div>
          <div class="infog-stat-val" style="color:var(--c-par)">${fmtInt(tot88888)} <span style="font-size:10.5px;font-weight:500;color:var(--muted)">registros</span></div>
        </div>
      </div>
      <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--muted);margin-bottom:6px;display:flex;flex-wrap:wrap;gap:10px;align-items:center">
        <span>Concentração Estadual:</span>
        <span style="display:inline-flex;align-items:center;gap:4px"><span class="swatch" style="background:var(--c-ext)"></span>Sem Equipe/Alunos</span>
        <span style="display:inline-flex;align-items:center;gap:4px"><span class="swatch" style="background:var(--c-par)"></span>Cód. 88888</span>
      </div>
      <div>${barsHtml || '<div style="color:var(--muted);font-size:12px">Sem alertas registrados para o filtro atual.</div>'}</div>
    `;
  }

  function renderUFTable() {
    const grid = document.getElementById("ufInfographicGrid");
    if (!grid) return;
    const sortSel = document.getElementById("selUfCardSort");
    const sortKey = sortSel ? sortSel.value : "registros_inativas";

    let rows = FILT.totais_por_uf
      .filter(u => u.NO_UF && u.SG_UF)
      .map(u => {
        const vSem = VIEWS.vw_qtd_escolas_sem_acumulado_ano.find(x => x.SG_UF === u.SG_UF) || {};
        const vVar = VIEWS.vw_variacao_entre_anos_por_uf.find(x => x.SG_UF === u.SG_UF) || {};
        const pctInat = (u.registros_inativas * 100.0) / (u.total_registros_escola_ano || 1);
        return {
          ...u,
          unicas_inativas: vSem.acumulado_2016_2025_inativas_rurais || 0,
          inat_2016: vVar.total_2016 || 0,
          inat_2025: vVar.total_2025 || 0,
          saldo_inat: vVar.var_saldo_2016_2025 || 0,
          pct_inat: pctInat
        };
      });

    if (STATE.regiao !== "TODAS") rows = rows.filter(r => r.regiao === STATE.regiao);

    rows.sort((a, b) => {
      if (sortKey === "NO_UF") return a.NO_UF.localeCompare(b.NO_UF, "pt-BR");
      return (b[sortKey] || 0) - (a[sortKey] || 0);
    });

    grid.innerHTML = rows.map(r => {
      const sel = STATE.uf === r.NO_UF;
      const saldoCol = r.saldo_inat <= 0 ? "var(--c-active)" : "var(--c-ext-ink)";
      const saldoSign = r.saldo_inat > 0 ? "+" : "";
      return `
        <article class="infog-uf-card${sel ? " is-selected" : ""}" data-uf="${escHtml(r.NO_UF)}" role="button" tabindex="0">
          <div class="infog-card-top">
            <div>
              <div style="font-size:15px;font-weight:800;color:var(--ink)">${escHtml(r.NO_UF)} <span class="mono" style="font-size:12px;color:var(--c-total)">(${escHtml(r.SG_UF)})</span></div>
              <div style="font-size:11px;color:var(--muted)">Região ${escHtml(r.regiao)}</div>
            </div>
            <span class="badge mono" style="color:${saldoCol}">${saldoSign}${fmtInt(r.saldo_inat)} inat.</span>
          </div>

          <div style="margin:8px 0">
            <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:3px">
              <span style="color:var(--muted)">Taxa de Inatividade na Década</span>
              <strong class="mono" style="color:var(--c-par)">${fmtDec(r.pct_inat, 1)}%</strong>
            </div>
            <div style="height:8px;border-radius:0;background:var(--bg-surface);border:1px solid var(--border);overflow:hidden">
              <div style="height:100%;width:${Math.min(100, r.pct_inat).toFixed(1)}%;background:linear-gradient(90deg,var(--c-par),var(--c-ext))"></div>
            </div>
          </div>

          <div class="infog-metrics-2x2">
            <div class="infog-stat-box">
              <div class="infog-stat-lbl">Únicas Rurais</div>
              <div class="infog-stat-val">${fmtInt(r.escolas_unicas_2016_2025)}</div>
            </div>
            <div class="infog-stat-box">
              <div class="infog-stat-lbl">Únicas Inativas</div>
              <div class="infog-stat-val" style="color:var(--c-par)">${fmtInt(r.unicas_inativas)}</div>
            </div>
            <div class="infog-stat-box">
              <div class="infog-stat-lbl">Inativas 16 → 25</div>
              <div class="infog-stat-val" style="font-size:12.5px">${fmtInt(r.inat_2016)} → ${fmtInt(r.inat_2025)}</div>
            </div>
            <div class="infog-stat-box">
              <div class="infog-stat-lbl">Matrículas (Soma)</div>
              <div class="infog-stat-val" style="font-size:12.5px;color:var(--c-total)">${fmtInt(r.soma_matriculas_periodo)}</div>
            </div>
          </div>
        </article>
      `;
    }).join("");

    grid.querySelectorAll(".infog-uf-card").forEach(card => {
      card.addEventListener("click", () => {
        const nome = card.getAttribute("data-uf");
        STATE.regiao = "TODAS";
        STATE.uf = STATE.uf === nome ? "BRASIL" : nome;
        syncControlsFromState();
        updateAll();
      });
    });
  }

  // =========================================================================
  // ABA 4: TRAJETÓRIAS & RETORNO LONGITUDINAL (50.960 ESCOLAS ÚNICAS)
  // =========================================================================
  function getTrajSummaryForScope() {
    const activeSiglas = getActiveSiglaSet();
    const munRows = FILT.municipios_trajetorias.filter(m => !activeSiglas || activeSiglas.has(m[2]));
    const sumIdx = (idx) => munRows.reduce((a, m) => a + (m[idx] || 0), 0);

    // Somatório direto de municipios_trajetorias_rurais_brasil.csv
    const unicasMun = sumIdx(4);
    const extTotal = sumIdx(5);
    const extDir = sumIdx(6);
    const parExt = sumIdx(7);
    const voltaram = sumIdx(8);
    const permAtivas = sumIdx(9);
    const reincid = sumIdx(10);
    const par2025 = sumIdx(11);
    const f1_2 = sumIdx(14);
    const f3_5 = sumIdx(15);
    const f6_9 = sumIdx(16);
    const f10 = sumIdx(17);

    // Somatório de vw_qtd_escolas_sem_acumulado_ano (base de primeira ocorrência)
    const semRows = VIEWS.vw_qtd_escolas_sem_acumulado_ano.filter(r =>
      r.SG_UF !== "BRASIL" && (!activeSiglas || activeSiglas.has(r.SG_UF))
    );
    const base2016 = semRows.reduce((a, r) => a + (r.total_2016 || 0), 0);
    const unicasSem = semRows.reduce((a, r) => a + (r.acumulado_2016_2025_inativas_rurais || 0), 0);
    const entradas17_25 = Math.max(0, unicasSem - base2016);
    const firstPar = semRows.reduce((a, r) => a + (r.paralisadas || 0), 0);
    const firstExt = semRows.reduce((a, r) => a + (r.extintas || 0), 0);

    // Somatório dos 6 destinos longitudinais de resultados/dashboard_escolas_rurais_inativas.html
    const trajUfRows = PRELIM.longitudinal_inativas.traj_by_uf.filter(r => !activeSiglas || activeSiglas.has(r.uf));
    const sumTraj = (k) => trajUfRows.reduce((a, r) => a + (r[k] || 0), 0);

    const outcomes = [
      { key: "Deixou de constar após Extinta (baixa definitiva / reativação rara)", label: "Saída após Extinta (baixa definitiva)", val: sumTraj("Deixou de constar após Extinta (baixa definitiva / reativação rara)"), color: getCssVar("--muted") },
      { key: "Permanece Paralisada até 2025", label: "Permanece Paralisada até 2025", val: sumTraj("Permanece Paralisada até 2025"), color: getCssVar("--c-par") },
      { key: "Reativada temporariamente (hiato) e reinativada", label: "Reativada (hiato) e reinativada", val: sumTraj("Reativada temporariamente (hiato) e reinativada"), color: getCssVar("--c-active") },
      { key: "Deixou de constar após Paralisada (provável reativação)", label: "Saída pós-paralisada (provável retorno)", val: sumTraj("Deixou de constar após Paralisada (provável reativação)"), color: getCssVar("--c-total") },
      { key: "Permanece inativa até 2025 (Paralisada -> Extinta)", label: "Paralisada → Extinta até 2025", val: sumTraj("Permanece inativa até 2025 (Paralisada -> Extinta)"), color: "#2F6C7A" },
      { key: "Permanece Extinta até 2025", label: "Permanece Extinta até 2025", val: sumTraj("Permanece Extinta até 2025"), color: "#544B47" }
    ];

    return {
      unicasMun: unicasSem || unicasMun, base2016, entradas17_25, firstPar, firstExt,
      extTotal, extDir, parExt, voltaram, permAtivas, reincid,
      par2025, f1_2, f3_5, f6_9, f10, outcomes
    };
  }

  function renderTrajetoriasTab() {
    const s = getTrajSummaryForScope();
    const pctRet = s.unicasMun ? (s.voltaram * 100.0) / s.unicasMun : 0;
    const pct10 = s.par2025 ? (s.f10 * 100.0) / s.par2025 : 0;

    document.getElementById("trajKpiGrid").innerHTML = [
      {
        label: "Escolas Únicas Inativas",
        year: "2016–2025",
        val: fmtInt(s.unicasMun),
        deltaText: `${fmtInt(s.firstPar)} paralisadas na 1ª vez`,
        deltaClass: "delta-neutral",
        sub: `${fmtInt(s.firstExt)} extintas já na 1ª ocorrência`,
        accent: getCssVar("--c-total")
      },
      {
        label: "Voltaram a Funcionar",
        year: "Retorno",
        val: fmtInt(s.voltaram),
        deltaText: `${fmtDec(pctRet, 2)}% das únicas`,
        deltaClass: "delta-good",
        sub: `${fmtInt(s.permAtivas)} ativas em 2025 · ${fmtInt(s.reincid)} reincidiram`,
        accent: getCssVar("--c-active")
      },
      {
        label: "Extintas Definitivas",
        year: "Acumulado",
        val: fmtInt(s.extTotal),
        deltaText: `${fmtInt(s.parExt)} paralisadas → extintas`,
        deltaClass: "delta-bad",
        sub: `${fmtInt(s.extDir)} extintas diretamente`,
        accent: getCssVar("--c-ext")
      },
      {
        label: "Paralisadas em 2025",
        year: "Estoque",
        val: fmtInt(s.par2025),
        deltaText: `${fmtInt(s.f10)} há 10 anos (${fmtDec(pct10, 1)}%)`,
        deltaClass: "delta-warn",
        sub: `${fmtInt(s.f6_9)} de 6–9 anos · ${fmtInt(s.f1_2 + s.f3_5)} de 1–5 anos`,
        accent: getCssVar("--c-par")
      }
    ].map(c => `
      <article class="kpi-card" style="--kpi-accent:${c.accent}">
        <div class="kpi-top"><span class="kpi-label">${c.label}</span><span class="kpi-badge-year">${c.year}</span></div>
        <div class="kpi-mid"><div class="kpi-value num">${c.val}</div></div>
        <div class="kpi-foot"><span class="delta-pill num ${c.deltaClass}">${c.deltaText}</span><span class="num">${c.sub}</span></div>
      </article>
    `).join("");

    // 1. Diagrama de Fluxo Longitudinal SVG (Origem -> Coorte Única -> 6 Desfechos)
    const flowEl = document.getElementById("chartLongitudinalFlow") || { innerHTML: "" };
    const w = 720, h = 320;
    const total = s.unicasMun || 1;
    const xL = 18, wL = 132, xM = 285, wM = 110, xR = 500, wR = 200;
    const topY = 24, botY = 296, usableH = botY - topY;

    const hBase = Math.max(24, (s.base2016 / total) * (usableH - 12));
    const hNew = Math.max(24, usableH - 12 - hBase);
    const yBase = topY, yNew = topY + hBase + 12;

    let svg = "";
    svg += `<rect x="${xL}" y="${yBase}" width="${wL}" height="${hBase}" rx="0" fill="#2F6C7A" stroke="#DFF2B6" stroke-width="1"/>
      <text x="${xL + 10}" y="${yBase + 18}" font-size="11" font-weight="700" fill="#FFFFFF">Base 2016</text>
      <text x="${xL + 10}" y="${yBase + 34}" font-size="12" font-weight="800" fill="#DFF2B6" class="num">${fmtInt(s.base2016)}</text>`;
    svg += `<rect x="${xL}" y="${yNew}" width="${wL}" height="${hNew}" rx="0" fill="#544B47" stroke="#EDEDED" stroke-width="1"/>
      <text x="${xL + 10}" y="${yNew + 18}" font-size="11" font-weight="700" fill="#FFFFFF">Novas (2017–25)</text>
      <text x="${xL + 10}" y="${yNew + 34}" font-size="12" font-weight="800" fill="#DFF2B6" class="num">${fmtInt(s.entradas17_25)}</text>`;

    svg += `<rect x="${xM}" y="${topY}" width="${wM}" height="${usableH}" rx="0" fill="#2C4456" stroke="#2F6C7A" stroke-width="2"/>
      <text x="${xM + wM * 0.5}" y="${topY + usableH * 0.44}" text-anchor="middle" font-size="11" font-weight="700" fill="#EDEDED">Coorte Única</text>
      <text x="${xM + wM * 0.5}" y="${topY + usableH * 0.54}" text-anchor="middle" font-size="16" font-weight="800" fill="#DFF2B6" class="num">${fmtInt(s.unicasMun)}</text>`;

    const curve = (x0, y0a, y0b, x1, y1a, y1b, col) => {
      const mx = (x0 + x1) * 0.5;
      return `<path d="M${x0},${y0a} C${mx},${y0a} ${mx},${y1a} ${x1},${y1a} L${x1},${y1b} C${mx},${y1b} ${mx},${y0b} ${x0},${y0b} Z" fill="${col}" fill-opacity="0.24"/>`;
    };
    const midSplit = topY + (s.base2016 / total) * usableH;
    svg += curve(xL + wL, yBase, yBase + hBase, xM, topY, midSplit, "#2F6C7A");
    svg += curve(xL + wL, yNew, yNew + hNew, xM, midSplit, botY, "#544B47");

    const activeOutcomes = s.outcomes.filter(o => o.val > 0);
    const gap = 8;
    const availH = usableH - gap * Math.max(0, activeOutcomes.length - 1);
    const rawHeights = activeOutcomes.map(o => Math.max(26, (o.val / total) * availH));
    const sumRawH = rawHeights.reduce((a, b) => a + b, 0) || 1;
    const hScale = availH / sumRawH;
    let curY = topY, curMidY = topY;
    activeOutcomes.forEach((o, idx) => {
      const boxH = rawHeights[idx] * hScale;
      const midSliceH = (o.val / total) * usableH;
      svg += curve(xM + wM, curMidY, curMidY + midSliceH, xR, curY, curY + boxH, o.color);
      svg += `<rect x="${xR}" y="${curY.toFixed(1)}" width="12" height="${boxH.toFixed(1)}" rx="0" fill="${o.color}" stroke="var(--border-subtle)" stroke-width="0.8"/>`;
      const pct = fmtDec((o.val * 100.0) / total, 1);
      const textCenterY = curY + boxH * 0.5;
      svg += `<text x="${xR + 18}" y="${(textCenterY - 2).toFixed(1)}" font-size="11" font-weight="700" fill="var(--ink)">${escHtml(o.label)}</text>`;
      svg += `<text x="${xR + 18}" y="${(textCenterY + 11).toFixed(1)}" font-size="10.5" fill="var(--muted)" class="num">${fmtInt(o.val)} (${pct}%)</text>`;
      curY += boxH + gap;
      curMidY += midSliceH;
    });

    flowEl.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Fluxo longitudinal das escolas inativas">${svg}</svg>`;

    // 2. Faixas de Duração (Paralisadas em 2025) + Desfecho das Reativadas (100% nas 6 cores oficiais)
    const durEl = document.getElementById("chartDurationBands");
    const isDarkTheme = STATE.theme === "dark";
    const bands = [
      { label: "1 a 2 anos", val: s.f1_2, color: "#DFF2B6" },
      { label: "3 a 5 anos", val: s.f3_5, color: isDarkTheme ? "#EDEDED" : "#2F6C7A" },
      { label: "6 a 9 anos", val: s.f6_9, color: isDarkTheme ? "#2F6C7A" : "#2C4456" },
      { label: "10 anos (2016–2025)", val: s.f10, color: "#544B47" }
    ];
    const dw = 960, dh = 340;
    const R = 98, C = 2 * Math.PI * R;
    const cx1 = 155, cy1 = 178;
    const parTot = s.par2025 || 1;
    let accLen = 0;
    let dSvg = `<text x="18" y="28" font-size="13.5" font-weight="700" fill="var(--ink)">Duração Contínua em 2025</text>`;
    dSvg += `<circle cx="${cx1}" cy="${cy1}" r="${R}" fill="none" stroke="var(--bg-subtle)" stroke-width="26"></circle>`;
    bands.forEach((b, i) => {
      const frac = b.val / parTot;
      const segLen = Math.max(0, frac * C - 3);
      const offset = -accLen;
      accLen += frac * C;
      const pct = fmtDec(frac * 100, 1);
      dSvg += `<circle class="traj-ring-seg" data-kind="band" data-idx="${i}" cx="${cx1}" cy="${cy1}" r="${R}" fill="none" stroke="${b.color}" stroke-width="26" stroke-dasharray="${segLen.toFixed(1)} ${(C - segLen).toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" transform="rotate(-90 ${cx1} ${cy1})" style="cursor:pointer"></circle>`;
      const ly = 96 + i * 48;
      dSvg += `<g class="traj-ring-seg" data-kind="band" data-idx="${i}" style="cursor:pointer">
        <rect x="282" y="${ly - 12}" width="12" height="12" fill="${b.color}" stroke="var(--ink)" stroke-opacity="0.35" stroke-width="1"></rect>
        <text x="302" y="${ly - 2}" font-size="12.5" font-weight="700" fill="var(--ink)">${b.label}</text>
        <text x="302" y="${ly + 16}" font-size="13" font-weight="700" fill="var(--muted)" class="num">${fmtInt(b.val)} · ${pct}%</text>
      </g>`;
    });
    dSvg += `<text x="${cx1}" y="${cy1 - 4}" text-anchor="middle" font-size="24" font-weight="700" fill="var(--ink)" class="num">${fmtInt(s.par2025)}</text>`;
    dSvg += `<text x="${cx1}" y="${cy1 + 18}" text-anchor="middle" font-size="11.5" fill="var(--muted)">paralisadas</text>`;

    const retTot = s.voltaram || 1;
    const permFrac = s.permAtivas / retTot;
    const reincFrac = Math.max(0, 1 - permFrac);
    const outcomes = [
      { label: "Permaneceram ativas", val: s.permAtivas, frac: permFrac, color: isDarkTheme ? "#DFF2B6" : "#2F6C7A" },
      { label: "Reincidiram", val: s.reincid, frac: reincFrac, color: "#544B47" }
    ];
    const cx2 = 625, cy2 = 178;
    dSvg += `<line x1="482" y1="22" x2="482" y2="318" stroke="var(--border-subtle)" stroke-opacity="0.65" />`;
    dSvg += `<text x="510" y="28" font-size="13.5" font-weight="700" fill="var(--ink)">Retorno &amp; Reincidência (${fmtInt(s.voltaram)})</text>`;
    dSvg += `<circle cx="${cx2}" cy="${cy2}" r="${R}" fill="none" stroke="var(--bg-subtle)" stroke-width="26"></circle>`;
    let acc2 = 0;
    outcomes.forEach((o, i) => {
      const segLen = Math.max(0, o.frac * C - 3);
      const offset = -acc2;
      acc2 += o.frac * C;
      const pct = fmtDec(o.frac * 100, 1);
      dSvg += `<circle class="traj-ring-seg" data-kind="out" data-idx="${i}" cx="${cx2}" cy="${cy2}" r="${R}" fill="none" stroke="${o.color}" stroke-width="26" stroke-dasharray="${segLen.toFixed(1)} ${(C - segLen).toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" transform="rotate(-90 ${cx2} ${cy2})" style="cursor:pointer"></circle>`;
      const ly = 132 + i * 74;
      dSvg += `<g class="traj-ring-seg" data-kind="out" data-idx="${i}" style="cursor:pointer">
        <rect x="752" y="${ly - 12}" width="12" height="12" fill="${o.color}" stroke="var(--ink)" stroke-opacity="0.35" stroke-width="1"></rect>
        <text x="772" y="${ly - 2}" font-size="12.5" font-weight="700" fill="var(--ink)">${o.label}</text>
        <text x="772" y="${ly + 20}" font-size="18" font-weight="700" fill="var(--ink)" class="num">${pct}%</text>
        <text x="842" y="${ly + 20}" font-size="12" fill="var(--muted)" class="num">(${fmtInt(o.val)})</text>
      </g>`;
    });
    dSvg += `<text x="${cx2}" y="${cy2 - 4}" text-anchor="middle" font-size="26" font-weight="700" fill="var(--ink)" class="num">${fmtDec(permFrac * 100, 1)}%</text>`;
    dSvg += `<text x="${cx2}" y="${cy2 + 18}" text-anchor="middle" font-size="11.5" fill="var(--muted)">mantiveram-se ativas</text>`;

    durEl.innerHTML = `<svg class="traj-infog-svg" viewBox="0 0 ${dw} ${dh}" role="img" aria-label="Duração contínua da paralisação em 2025 e reincidência">${dSvg}</svg>`;
    durEl.querySelectorAll(".traj-ring-seg").forEach(el => {
      const kind = el.getAttribute("data-kind");
      const idx = Number(el.getAttribute("data-idx"));
      const item = kind === "band" ? bands[idx] : outcomes[idx];
      const tot = kind === "band" ? parTot : retTot;
      el.addEventListener("mouseenter", (e) => {
        showHud(e, item.label, `
          <div class="hud-row"><span class="hud-k"><span class="swatch" style="background:${item.color}"></span>Escolas</span><span class="hud-v">${fmtInt(item.val)}</span></div>
          <div class="hud-row"><span class="hud-k">Participação</span><span class="hud-v">${fmtDec(item.val * 100 / tot, 1)}%</span></div>
        `);
      });
      el.addEventListener("mousemove", moveHud);
      el.addEventListener("mouseleave", hideHud);
    });

    // 3. Fluxo Anual de Transições (Brasil)
    renderTransitionsChart();

    // 4. Trajetórias das escolas rurais por estado (27 UFs)
    renderTrajByUFChart();

    // 5. Fichário de Escolas
    renderSchoolSamples();
  }

  function renderTransitionsChart() {
    const container = document.getElementById("chartTransitionsAnnual");
    const legend = document.getElementById("legendTransitions");
    const rows = PRELIM.longitudinal_inativas.transitions.slice(1); // 2017..2025
    const series = [
      { key: "deixaram_de_constar_inativas", label: "Saíram da base de inativas", color: getCssVar("--c-active") },
      { key: "novas_inativas", label: "Novas inativas (1ª vez)", color: getCssVar("--c-total") },
      { key: "retornaram_apos_hiato", label: "Retornaram após hiato ativo", color: "#544B47" }
    ];

    const w = 620, h = 260, L = 48, R = 14, T = 18, B = 32;
    const pw = w - L - R, ph = h - T - B;
    const maxV = Math.max(10, ...series.flatMap(s => rows.map(r => r[s.key]))) * 1.1;
    const yOf = (v) => T + ph - (v / maxV) * ph;
    const cGrid = getCssVar("--c-grid");
    const cMuted = getCssVar("--muted");

    let svg = "";
    for (let g = 0; g <= 4; g++) {
      const v = (maxV * g) / 4;
      const y = yOf(v);
      svg += `<line x1="${L}" y1="${y.toFixed(1)}" x2="${w - R}" y2="${y.toFixed(1)}" stroke="${cGrid}" stroke-dasharray="3,3"/>`;
      svg += `<text x="${L - 7}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="${cMuted}" class="num">${fmtShort(v)}</text>`;
    }

    const slotW = pw / rows.length;
    const barW = Math.min(13, (slotW * 0.72) / 3);
    rows.forEach((r, i) => {
      const gx = L + i * slotW + slotW * 0.14;
      series.forEach((s, j) => {
        const v = r[s.key];
        const y = yOf(v);
        svg += `<rect x="${(gx + j * (barW + 2)).toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${((T + ph) - y).toFixed(1)}" rx="0" fill="${s.color}" stroke="var(--ink)" stroke-opacity="0.28" stroke-width="0.6" class="tr-bar" data-idx="${i}"></rect>`;
      });
      svg += `<text x="${(L + (i + 0.5) * slotW).toFixed(1)}" y="${h - 10}" text-anchor="middle" font-size="10.5" fill="${cMuted}" class="num">${r.ano}</text>`;
    });

    container.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Transições anuais Brasil">${svg}</svg>`;
    legend.innerHTML = series.map(s => `<span class="legend-item"><span class="swatch" style="background:${s.color}"></span>${s.label}</span>`).join("");

    container.querySelectorAll(".tr-bar").forEach(b => {
      const r = rows[Number(b.getAttribute("data-idx"))];
      b.addEventListener("mouseenter", (e) => {
        showHud(e, `Fluxo Anual Brasil · ${r.ano}`, series.map(s =>
          `<div class="hud-row"><span class="hud-k"><span class="swatch" style="background:${s.color}"></span>${s.label}</span><span class="hud-v">${fmtInt(r[s.key])}</span></div>`
        ).join("") + `<div class="hud-row"><span class="hud-k">Continuam inativas</span><span class="hud-v">${fmtInt(r.continuam_inativas)}</span></div>`);
      });
      b.addEventListener("mousemove", moveHud);
      b.addEventListener("mouseleave", hideHud);
    });
  }

  function renderTrajByUFChart() {
    const container = document.getElementById("chartTrajByUF");
    const legend = document.getElementById("legendTrajUF");
    const activeSiglas = getActiveSiglaSet();
    const rows = PRELIM.longitudinal_inativas.traj_by_uf
      .filter(r => !activeSiglas || activeSiglas.has(r.uf))
      .map(r => {
        const ext = (r["Deixou de constar após Extinta (baixa definitiva / reativação rara)"] || 0) + (r["Permanece Extinta até 2025"] || 0) + (r["Permanece inativa até 2025 (Paralisada -> Extinta)"] || 0);
        const par = r["Permanece Paralisada até 2025"] || 0;
        const ret = (r["Reativada temporariamente (hiato) e reinativada"] || 0) + (r["Deixou de constar após Paralisada (provável reativação)"] || 0);
        return { uf: r.uf, ext, par, ret, tot: ext + par + ret };
      })
      .sort((a, b) => b.tot - a.tot);

    const w = 920, h = 290, L = 48, R = 14, T = 26, B = 30;
    const pw = w - L - R, ph = h - T - B;
    const colW = pw / (rows.length || 1);
    const maxV = Math.max(10, ...rows.map(r => r.tot)) * 1.12;
    const cExt = getCssVar("--c-ext"), cPar = getCssVar("--c-par"), cAct = getCssVar("--c-active");

    let svg = "";
    [0.25, 0.5, 0.75, 1].forEach(frac => {
      const gy = T + ph * (1 - frac);
      svg += `<line x1="${L}" y1="${gy.toFixed(1)}" x2="${w - R}" y2="${gy.toFixed(1)}" stroke="var(--c-grid)" stroke-dasharray="3,3" stroke-opacity="0.45"></line>`;
      svg += `<text x="${L - 6}" y="${(gy + 3.5).toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--muted)" class="num">${fmtInt(Math.round(maxV * frac))}</text>`;
    });
    svg += `<line x1="${L}" y1="${T + ph}" x2="${w - R}" y2="${T + ph}" stroke="var(--border-subtle)" stroke-width="1"></line>`;

    rows.forEach((r, i) => {
      const bw = Math.max(10, colW - 8);
      const x = L + i * colW + (colW - bw) / 2;
      const hExt = (r.ext / maxV) * ph;
      const hPar = (r.par / maxV) * ph;
      const hRet = (r.ret / maxV) * ph;
      const yExt = T + ph - hExt;
      const yPar = yExt - hPar;
      const yRet = yPar - hRet;
      const cx = x + bw / 2;
      svg += `<g class="traj-uf-row" data-uf="${r.uf}" style="cursor:pointer">
        <rect x="${x.toFixed(1)}" y="${yExt.toFixed(1)}" width="${bw.toFixed(1)}" height="${hExt.toFixed(1)}" fill="${cExt}" stroke="var(--ink)" stroke-opacity="0.30" stroke-width="0.6"></rect>
        <rect x="${x.toFixed(1)}" y="${yPar.toFixed(1)}" width="${bw.toFixed(1)}" height="${hPar.toFixed(1)}" fill="${cPar}" stroke="var(--ink)" stroke-opacity="0.20" stroke-width="0.5"></rect>
        <rect x="${x.toFixed(1)}" y="${yRet.toFixed(1)}" width="${bw.toFixed(1)}" height="${hRet.toFixed(1)}" fill="${cAct}"></rect>
        <text x="${cx.toFixed(1)}" y="${Math.max(11, yRet - 5).toFixed(1)}" text-anchor="middle" font-size="8.5" font-weight="700" fill="var(--muted)" class="num">${fmtInt(r.tot)}</text>
        <text x="${cx.toFixed(1)}" y="${(T + ph + 15).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="var(--ink)">${r.uf}</text>
      </g>`;
    });

    container.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Trajetórias das escolas rurais por UF">${svg}</svg>`;
    legend.innerHTML = `
      <span class="legend-item"><span class="swatch" style="background:${cExt}"></span>Extintas / Baixas</span>
      <span class="legend-item"><span class="swatch" style="background:${cPar}"></span>Paralisadas até 2025</span>
      <span class="legend-item"><span class="swatch" style="background:${cAct}"></span>Retorno / Hiato</span>`;

    container.querySelectorAll(".traj-uf-row").forEach(g => {
      const r = rows.find(x => x.uf === g.getAttribute("data-uf"));
      g.addEventListener("mouseenter", (e) => {
        showHud(e, `${UF_NAME_BY_SIGLA[r.uf] || r.uf} (${r.uf})`, `
          <div class="hud-row"><span class="hud-k"><span class="swatch" style="background:${cExt}"></span>Extintas / Baixas</span><span class="hud-v">${fmtInt(r.ext)}</span></div>
          <div class="hud-row"><span class="hud-k"><span class="swatch" style="background:${cPar}"></span>Paralisadas até 2025</span><span class="hud-v">${fmtInt(r.par)}</span></div>
          <div class="hud-row"><span class="hud-k"><span class="swatch" style="background:${cAct}"></span>Evidências de Retorno</span><span class="hud-v">${fmtInt(r.ret)}</span></div>
        `);
      });
      g.addEventListener("mousemove", moveHud);
      g.addEventListener("mouseleave", hideHud);
    });
  }

  let SCHOOL_PAGE = 1;
  const ENCRYPTED_UF_SCHOOLS_CACHE = {};
  const ENCRYPTED_UF_LOADING = {};

  function classifyTimelineMask(mask) {
    const m = String(mask || "0000000000").padEnd(10, "0");
    const firstPar = m.indexOf("2");
    const hasPar = firstPar !== -1;
    const hasExt = m.includes("3") || m.includes("4");
    const last = m[9];

    if (!hasPar && !hasExt) {
      return "Ativa Regular na Década";
    }
    if (last === "3" || last === "4") {
      return hasPar
        ? "Permanece inativa até 2025 (Paralisada -> Extinta)"
        : "Permanece Extinta até 2025";
    }
    if (last === "2") {
      return (hasPar && m.slice(firstPar + 1, 9).includes("1"))
        ? "Reativada temporariamente (hiato) e reinativada"
        : "Permanece Paralisada até 2025";
    }
    if (last === "1") {
      return "Deixou de constar após Paralisada (provável reativação)";
    }
    // last === "0" (saiu do cadastro antes de 2025)
    if (hasPar && m.slice(firstPar + 1).includes("1")) {
      return "Reativada temporariamente (hiato) e reinativada";
    }
    if (hasExt) {
      return "Deixou de constar após Extinta (baixa definitiva / reativação rara)";
    }
    return "Deixou de constar após Paralisada (provável reativação)";
  }

  function ensureUfSchoolsDecrypted(ufSigla) {
    if (!ufSigla || ENCRYPTED_UF_SCHOOLS_CACHE[ufSigla] || ENCRYPTED_UF_LOADING[ufSigla]) return;
    if (!window.__SECURITY_VAULT__ || typeof window.__SECURITY_VAULT__.queryUfGranular !== "function") return;
    ENCRYPTED_UF_LOADING[ufSigla] = true;
    const depMap = { 1: "Federal", 2: "Estadual", 3: "Municipal", 4: "Privada" };
    window.__SECURITY_VAULT__.queryUfGranular(ufSigla)
      .then(shard => {
        if (shard && Array.isArray(shard.schools)) {
          ENCRYPTED_UF_SCHOOLS_CACHE[ufSigla] = shard.schools.map(r => ({
            cod: r[0],
            nome: r[1],
            munCode: r[2],
            municipio: r[3],
            uf: ufSigla,
            dep: depMap[r[4]] || "Municipal",
            mask: r[5] || "0000000000",
            mat: r[6] || 0,
            doc: r[7] || 0,
            func: r[8] || 0,
            alertFlag: r[9] || 0,
            trajetoria: classifyTimelineMask(r[5] || "0000000000")
          }));
          if (STATE.tab === "trajetorias") renderSchoolSamples();
        }
      })
      .catch(() => {})
      .finally(() => { ENCRYPTED_UF_LOADING[ufSigla] = false; });
  }

  function parseSampleHistoryToMask(histStr) {
    const arr = ["1", "1", "1", "1", "1", "1", "1", "1", "1", "1"];
    if (!histStr) return "0000000000";
    String(histStr).split("|").forEach(tok => {
      const m = tok.trim().match(/^(20\d{2})\s*:\s*(.+)$/);
      if (m) {
        const idx = Number(m[1]) - 2016;
        if (idx >= 0 && idx < 10) {
          arr[idx] = m[2].toLowerCase().includes("ext") ? "3" : "2";
        }
      }
    });
    return arr.join("");
  }

  function renderSchoolSamples() {
    const grid = document.getElementById("schoolInfographicGrid");
    if (!grid) return;

    const targetUfSigla = STATE.uf !== "BRASIL" ? UF_SIGLA_BY_NAME[STATE.uf] : null;
    if (targetUfSigla) ensureUfSchoolsDecrypted(targetUfSigla);

    const activeSiglas = getActiveSiglaSet();
    const tipo = document.getElementById("fTrajTipo").value;
    const q = document.getElementById("txtSearchSchool").value.toLowerCase().trim();

    let sourceList = [];
    let statusTag = "";
    if (targetUfSigla && ENCRYPTED_UF_SCHOOLS_CACHE[targetUfSigla]) {
      sourceList = ENCRYPTED_UF_SCHOOLS_CACHE[targetUfSigla];
      statusTag = `🔒 shard criptografado ${targetUfSigla} (${fmtInt(sourceList.length)} escolas rurais)`;
    } else if (targetUfSigla && ENCRYPTED_UF_LOADING[targetUfSigla]) {
      sourceList = (PRELIM.longitudinal_inativas?.samples || []).map(s => ({
        ...s, mask: parseSampleHistoryToMask(s.historico), mat: null, doc: null, alertFlag: 0
      }));
      statusTag = `🔒 descriptografando base integral de ${targetUfSigla}...`;
    } else {
      sourceList = (PRELIM.longitudinal_inativas?.samples || []).map(s => ({
        ...s, mask: parseSampleHistoryToMask(s.historico), mat: null, doc: null, alertFlag: 0
      }));
      statusTag = `destaques nacionais (selecione uma UF acima para descriptografar 100% das escolas do estado)`;
    }

    const filtered = sourceList.filter(s => {
      if (activeSiglas && !activeSiglas.has(s.uf)) return false;
      if (tipo === "ALERTA") {
        if (!s.alertFlag) return false;
      } else if (tipo !== "TODAS" && s.trajetoria !== tipo) {
        return false;
      }
      if (q) {
        const hay = `${s.cod} ${s.nome} ${s.municipio} ${s.uf}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const perPage = 18;
    const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
    if (SCHOOL_PAGE > totalPages) SCHOOL_PAGE = totalPages;
    if (SCHOOL_PAGE < 1) SCHOOL_PAGE = 1;
    const start = (SCHOOL_PAGE - 1) * perPage;
    const slice = filtered.slice(start, start + perPage);

    document.getElementById("schoolSampleCount").textContent = `${fmtInt(filtered.length)} escolas · ${statusTag}`;
    const pageInfoEl = document.getElementById("schoolPageInfo");
    if (pageInfoEl) pageInfoEl.textContent = `Página ${SCHOOL_PAGE} de ${fmtInt(totalPages)}`;
    const prevBtn = document.getElementById("btnSchoolPrev");
    const nextBtn = document.getElementById("btnSchoolNext");
    if (prevBtn) prevBtn.disabled = SCHOOL_PAGE <= 1;
    if (nextBtn) nextBtn.disabled = SCHOOL_PAGE >= totalPages;

    if (!slice.length) {
      grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:26px;color:var(--muted)">Nenhuma escola encontrada para este filtro. Selecione uma UF no filtro superior para abrir todas as escolas do estado.</div>`;
      return;
    }

    grid.innerHTML = slice.map(s => {
      let badgeStyle = "background:var(--bg-subtle);color:var(--ink-2)";
      if (s.trajetoria.includes("Ativa Regular")) badgeStyle = "background:var(--c-active-soft);color:var(--c-active);border-color:var(--c-active)";
      else if (s.trajetoria.includes("hiato") || s.trajetoria.includes("provável")) badgeStyle = "background:var(--c-total-soft);color:var(--c-total);border-color:var(--border)";
      else if (s.trajetoria.includes("Extinta")) badgeStyle = "background:#544B47;color:#FFFFFF;border-color:#EDEDED";
      else if (s.trajetoria.includes("Paralisada")) badgeStyle = "background:var(--c-par-soft);color:var(--c-par);border-color:var(--c-par)";

      const mask = String(s.mask || "0000000000");
      const cellsHtml = mask.split("").map((ch, idx) => {
        const isExt = ch === "3" || ch === "4";
        const bg = ch === "1" ? "var(--c-active)" : ch === "2" ? "var(--c-par)" : isExt ? "#544B47" : "var(--border-subtle)";
        const bdr = isExt ? "border:1px solid var(--ink);" : "";
        const stTxt = ch === "1" ? "Ativa" : ch === "2" ? "Paralisada" : isExt ? "Extinta" : "Sem registro";
        return `<span class="timeline-10-cell" style="background:${bg};${bdr}" title="${2016 + idx}: ${stTxt}"></span>`;
      }).join("");

      const alertBadge = s.alertFlag >= 2
        ? `<span class="pill-traj" style="background:#544B47;color:#FFFFFF;border-color:#EDEDED">⚠️ Ativa s/ equipe</span>`
        : s.alertFlag === 1
          ? `<span class="pill-traj" style="background:var(--c-par-soft);color:var(--c-par);border-color:var(--c-par)">Cód. 88888</span>`
          : "";

      const extraStats = s.mat !== null
        ? `<span class="mono">Matr.: <strong>${fmtInt(s.mat)}</strong> · Doc.: <strong>${fmtInt(s.doc)}</strong></span>`
        : "";

      return `
        <article class="infog-school-card">
          <div class="infog-card-top">
            <strong style="font-size:13px;color:var(--ink);line-height:1.3">${escHtml(s.nome)}</strong>
            <span class="mono" style="font-size:11px;color:var(--c-total);font-weight:700">#${escHtml(s.cod)}</span>
          </div>
          <div style="font-size:11.5px;color:var(--muted);display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
            <span>${escHtml(s.municipio)} · <strong>${escHtml(s.uf)}</strong> (${escHtml(s.dep)})</span>
            ${extraStats}
          </div>
          <div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">
            <span class="pill-traj" style="${badgeStyle}">${escHtml(s.trajetoria)}</span>
            ${alertBadge}
          </div>
          <div class="timeline-10-strip" aria-label="Status anual de 2016 a 2025">${cellsHtml}</div>
          <div class="timeline-10-years">
            <span>2016</span>
            <span style="display:inline-flex;align-items:center;gap:6px">
              <span style="display:inline-flex;align-items:center;gap:3px"><span class="swatch" style="width:7px;height:7px;background:var(--c-active)"></span>Ativa</span>
              <span style="display:inline-flex;align-items:center;gap:3px"><span class="swatch" style="width:7px;height:7px;background:var(--c-par)"></span>Paral.</span>
              <span style="display:inline-flex;align-items:center;gap:3px"><span class="swatch" style="width:7px;height:7px;background:#544B47"></span>Ext.</span>
            </span>
            <span>2025</span>
          </div>
        </article>
      `;
    }).join("");
  }

  // =========================================================================
  // ABA 5: 4.790 MUNICÍPIOS EM CARTÕES INFOGRÁFICOS & ESTOQUE DECENAL
  // =========================================================================
  function getFilteredMunicipios() {
    const activeSiglas = getActiveSiglaSet();
    const q = document.getElementById("txtSearchMun").value.toLowerCase().trim();
    const sortBy = document.getElementById("selMunSort").value;

    let rows = FILT.municipios_trajetorias.filter(m => {
      if (activeSiglas && !activeSiglas.has(m[2])) return false;
      if (q) {
        const hay = `${m[0]} ${m[1]} ${m[2]} ${m[3]}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    rows.sort((a, b) => {
      if (sortBy === "queda_ativas") return ((a[21] ?? 0) - (b[21] ?? 0)) || ((b[4] || 0) - (a[4] || 0));
      if (sortBy === "mat_2025") return ((b[24] ?? 0) - (a[24] ?? 0));
      if (sortBy === "alertas") return ((b[26] ?? 0) - (a[26] ?? 0)) || ((b[4] || 0) - (a[4] || 0));
      if (sortBy === "ext_total") return ((b[5] || 0) - (a[5] || 0));
      if (sortBy === "par_2025") return ((b[11] || 0) - (a[11] || 0));
      return ((b[4] || 0) - (a[4] || 0));
    });
    return rows;
  }

  function renderMunicipiosTable() {
    const grid = document.getElementById("munInfographicGrid");
    if (!grid) return;
    const rows = getFilteredMunicipios();
    const perPage = 18;
    const totalPages = Math.max(1, Math.ceil(rows.length / perPage));
    if (STATE.munPage > totalPages) STATE.munPage = totalPages;
    if (STATE.munPage < 1) STATE.munPage = 1;

    const start = (STATE.munPage - 1) * perPage;
    const slice = rows.slice(start, start + perPage);

    document.getElementById("munMatchSummary").textContent = `${fmtInt(rows.length)} municípios no recorte`;
    document.getElementById("munPageInfo").textContent = `Página ${STATE.munPage} de ${fmtInt(totalPages)} (mostrando ${slice.length} cartões)`;

    if (!slice.length) {
      grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:24px;color:var(--muted)">Nenhum município encontrado para este filtro.</div>`;
      return;
    }

    grid.innerHTML = slice.map(m => {
      const unicasTot = m[18] || m[4] || 1;
      const unicasInat = m[4] || 0;
      const at16 = m[19] ?? 0;
      const at25 = m[20] ?? m[9] ?? 0;
      const saldoAt = m[21] ?? (at25 - at16);
      const mat25 = m[24] ?? 0;
      const doc25 = m[25] ?? 0;
      const par25 = m[11] || 0;
      const extTot = m[5] || 0;
      const alertas = m[26] || 0;
      const inatRatio = Math.min(100, (unicasInat * 100.0) / Math.max(1, unicasTot));
      const saldoColor = saldoAt < 0 ? "var(--c-ext-ink)" : "var(--c-active)";

      return `
        <article class="infog-mun-card">
          <div class="infog-card-top">
            <div>
              <div style="font-size:14.5px;font-weight:800;color:var(--ink)">${escHtml(m[1])} <span class="mono" style="font-size:12px;color:var(--c-total)">(${escHtml(m[2])})</span></div>
              <div class="mono" style="font-size:10.5px;color:var(--muted)">IBGE ${m[0]} · ${fmtInt(unicasTot)} escolas na década</div>
            </div>
            <button class="btn btn-sm btn-open-mun-gis" data-uf="${escHtml(m[2])}" data-uf-nome="${escHtml(m[3])}" type="button" style="padding:4px 8px;font-size:11px">🗺️ Mapa</button>
          </div>

          <div style="margin:8px 0">
            <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:3px">
              <span style="color:var(--muted)">Inatividade Acumulada (${fmtInt(unicasInat)}/${fmtInt(unicasTot)})</span>
              <strong class="mono" style="color:var(--c-par)">${fmtDec(inatRatio, 0)}%</strong>
            </div>
            <div style="height:7px;border-radius:0;background:var(--bg-surface);border:1px solid var(--border);overflow:hidden">
              <div style="height:100%;width:${inatRatio.toFixed(1)}%;background:linear-gradient(90deg,var(--c-par),var(--c-ext))"></div>
            </div>
          </div>

          <div class="infog-metrics-2x2">
            <div class="infog-stat-box">
              <div class="infog-stat-lbl">Ativas 16 → 25</div>
              <div class="infog-stat-val" style="font-size:12.5px;color:${saldoColor}">${fmtInt(at16)} → ${fmtInt(at25)} (${saldoAt >= 0 ? "+" : ""}${fmtInt(saldoAt)})</div>
            </div>
            <div class="infog-stat-box">
              <div class="infog-stat-lbl">Paral. 25 / Extintas</div>
              <div class="infog-stat-val" style="font-size:12.5px"><span style="color:var(--c-par)">${fmtInt(par25)}</span> / <span style="color:var(--c-ext-ink)">${fmtInt(extTot)}</span></div>
            </div>
            <div class="infog-stat-box">
              <div class="infog-stat-lbl">Matrículas 2025</div>
              <div class="infog-stat-val" style="font-size:12.5px;color:var(--c-total)">${fmtInt(mat25)}</div>
            </div>
            <div class="infog-stat-box">
              <div class="infog-stat-lbl">Docentes 2025</div>
              <div class="infog-stat-val" style="font-size:12.5px">${fmtInt(doc25)}${alertas ? ` <span style="color:var(--c-ext-ink)" title="Alertas s/ equipe">⚠️${alertas}</span>` : ""}</div>
            </div>
          </div>
        </article>
      `;
    }).join("");

    grid.querySelectorAll(".btn-open-mun-gis").forEach(btn => {
      btn.addEventListener("click", () => {
        const ufNome = btn.getAttribute("data-uf-nome");
        if (ufNome) {
          STATE.uf = ufNome;
          STATE.regiao = "TODAS";
          syncControlsFromState();
        }
        activateTab("mapagis");
        updateAll();
        const sec = document.getElementById("tab-mapagis");
        if (sec) sec.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
  }

  function renderRawAnnualTable(data) {
    const box = document.getElementById("chartRedeAnualInfographic");
    if (!box) return;
    const maxTot = Math.max(1, ...data.map(d => d.total_escolas_rurais || 0));
    box.innerHTML = data.map(d => {
      const tot = d.total_escolas_rurais || 1;
      const wAct = ((d.escolas_rurais_ativas || 0) * 100) / maxTot;
      const wPar = ((d.escolas_rurais_paralisadas || 0) * 100) / maxTot;
      const wExt = ((d.escolas_rurais_extintas || 0) * 100) / maxTot;
      return `
        <div class="annual-infog-row">
          <strong class="mono" style="font-size:13px;color:var(--ink)">${d.ano}</strong>
          <div>
            <div style="height:11px;border-radius:999px;background:var(--bg-surface);display:flex;overflow:hidden;border:1px solid var(--border)">
              <span style="width:${wAct.toFixed(1)}%;background:var(--c-active)" title="Ativas: ${fmtInt(d.escolas_rurais_ativas)}"></span>
              <span style="width:${wPar.toFixed(1)}%;background:var(--c-par)" title="Paralisadas: ${fmtInt(d.escolas_rurais_paralisadas)}"></span>
              <span style="width:${wExt.toFixed(1)}%;background:var(--c-ext)" title="Extintas: ${fmtInt(d.escolas_rurais_extintas)}"></span>
            </div>
            <div style="font-size:10.5px;color:var(--muted);margin-top:3px" class="mono">
              Matrículas: ${fmtInt(d.total_matriculas_rurais)} · Docentes: ${fmtInt(d.total_docentes_rurais)}
            </div>
          </div>
          <div class="mono" style="font-size:11.5px;text-align:right">
            <span style="color:var(--c-active);font-weight:700">${fmtInt(d.escolas_rurais_ativas)}</span> ativas<br/>
            <span style="color:var(--c-par)">${fmtInt(d.escolas_rurais_inativas)}</span> inativas
          </div>
        </div>
      `;
    }).join("");
  }

  function renderManifesto() {}

  // =========================================================================
  // CONTROLES, EXPORTAÇÃO CSV LOCAL E ORQUESTRAÇÃO DE RENDER
  // =========================================================================
  function initControls() {
    const fUF = document.getElementById("fUF");
    UF_META.forEach(u => {
      const opt = document.createElement("option");
      opt.value = u.nome;
      opt.textContent = `${u.nome} (${u.uf})`;
      fUF.appendChild(opt);
    });

    const years = [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025];
    const fIni = document.getElementById("fAnoIni");
    const fFim = document.getElementById("fAnoFim");
    fIni.innerHTML = years.map(y => `<option value="${y}">${y}</option>`).join("");
    fFim.innerHTML = years.map(y => `<option value="${y}">${y}</option>`).join("");
    fIni.value = "2016";
    fFim.value = "2025";
  }

  function syncControlsFromState() {
    document.getElementById("fRegiao").value = STATE.regiao;
    document.getElementById("fUF").value = STATE.uf;
    document.getElementById("fAnoIni").value = String(STATE.anoIni);
    document.getElementById("fAnoFim").value = String(STATE.anoFim);
  }

  function resetAllFilters() {
    STATE.regiao = "TODAS";
    STATE.uf = "BRASIL";
    STATE.munVm = null;
    STATE.anoIni = 2016;
    STATE.anoFim = 2025;
    STATE.selectedYear = 2025;
    STATE.munPage = 1;
    syncControlsFromState();
    updateAll();
  }

  function exportCsvLocal(filename, headers, rows) {
    const escapeCell = (v) => {
      const s = String(v ?? "");
      return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [headers.join(";")].concat(rows.map(r => r.map(escapeCell).join(";")));
    const blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function renderVarSemAcumInfographic() {
    const box = document.getElementById("chartVarSemAcumUF");
    if (!box) return;
    const sel = document.getElementById("selVarSemAcumPeriodo");
    const period = sel ? sel.value : "saldo_2016_2025";
    const absKey = `var_${period}`;
    const pctKey = `var_pct_${period}`;
    const [yIni, yFim] = period === "saldo_2016_2025" ? ["2016", "2025"] : period.split("_");

    const rows = VIEWS.vw_qtd_escolas_sem_acumulado_ano || [];
    const br = rows.find(r => r.SG_UF === "BRASIL");
    const activeSiglas = getActiveSiglaSet();
    const ufs = rows
      .filter(r => r.SG_UF && r.SG_UF !== "BRASIL" && (!activeSiglas || activeSiglas.has(r.SG_UF)))
      .map(r => ({
        uf: r.SG_UF,
        nome: r.NO_UF || UF_NAME_BY_SIGLA[r.SG_UF] || r.SG_UF,
        vIni: r[`total_${yIni}`] || 0,
        vFim: r[`total_${yFim}`] || 0,
        abs: r[absKey] || 0,
        pct: r[pctKey] ?? 0
      }))
      .sort((a, b) => a.pct - b.pct);

    const maxAbsPct = Math.max(10, ...ufs.map(u => Math.abs(u.pct)));
    const minUf = ufs[0];
    const maxUf = ufs[ufs.length - 1];

    const cNeg = getCssVar("--c-active");
    const cPos = getCssVar("--c-ext-ink");
    const cMuted = getCssVar("--muted");
    const cInk = getCssVar("--ink");
    const cGrid = getCssVar("--c-grid");
    const cSubtle = getCssVar("--bg-subtle");

    const methodNoteHtml = yIni === "2016"
      ? `<div style="margin-bottom:12px;padding:8px 11px;border-radius:0;background:var(--bg-subtle);border-left:3px solid var(--c-par);font-size:11.5px;color:${cMuted};line-height:1.4">
          <strong style="color:${cInk}">Nota metodológica (1ª ocorrência na série):</strong> Em <code>vw_qtd_escolas_sem_acumulado_ano</code>, o ano inicial <strong>2016</strong> agrupa todo o estoque de escolas já inativas na abertura da série (${br ? fmtInt(br.total_2016) : "33.377"}), enquanto os anos <strong>2017 a 2025</strong> contabilizam apenas as <em>novas entradas inéditas</em> na inatividade sem dupla contagem interanual.
        </div>`
      : "";

    const summaryHtml = `
      ${methodNoteHtml}
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin-bottom:14px">
        ${br ? `<div style="padding:10px 12px;border-radius:0;background:var(--bg-elevated);border:1px solid var(--border)">
          <div style="font-size:10.5px;font-weight:700;text-transform:uppercase;color:${cMuted}">1ª Ocorrência Brasil (${yIni} → ${yFim})</div>
          <div style="font-size:18px;font-weight:800;color:${(br[pctKey] ?? 0) <= 0 ? cNeg : cPos};margin-top:2px" class="mono">${fmtPct(br[pctKey])}</div>
          <div style="font-size:11px;color:${cMuted}" class="num">${(br[absKey] || 0) >= 0 ? "+" : ""}${fmtInt(br[absKey])} escolas (${fmtInt(br[`total_${yIni}`])} → ${fmtInt(br[`total_${yFim}`])})</div>
        </div>` : ""}
        ${minUf ? `<div style="padding:10px 12px;border-radius:0;background:var(--bg-elevated);border:1px solid var(--border)">
          <div style="font-size:10.5px;font-weight:700;text-transform:uppercase;color:${cMuted}">Maior Retração (%)</div>
          <div style="font-size:18px;font-weight:800;color:${cNeg};margin-top:2px" class="mono">${escHtml(minUf.uf)} · ${fmtPct(minUf.pct)}</div>
          <div style="font-size:11px;color:${cMuted}" class="num">${fmtInt(minUf.vIni)} → ${fmtInt(minUf.vFim)} (${minUf.abs >= 0 ? "+" : ""}${fmtInt(minUf.abs)})</div>
        </div>` : ""}
        ${maxUf ? `<div style="padding:10px 12px;border-radius:0;background:var(--bg-elevated);border:1px solid var(--border)">
          <div style="font-size:10.5px;font-weight:700;text-transform:uppercase;color:${cMuted}">Maior Alta / Menor Queda (%)</div>
          <div style="font-size:18px;font-weight:800;color:${maxUf.pct <= 0 ? cNeg : cPos};margin-top:2px" class="mono">${escHtml(maxUf.uf)} · ${fmtPct(maxUf.pct)}</div>
          <div style="font-size:11px;color:${cMuted}" class="num">${fmtInt(maxUf.vIni)} → ${fmtInt(maxUf.vFim)} (${maxUf.abs >= 0 ? "+" : ""}${fmtInt(maxUf.abs)})</div>
        </div>` : ""}
      </div>`;

    const w = 960, barMid = 430, halfW = 220, rowH = 25, topPad = 36, botPad = 14;
    const h = topPad + ufs.length * rowH + botPad;

    let svgRows = "";
    ufs.forEach((u, i) => {
      const y = topPad + i * rowH;
      const cy = y + rowH / 2;
      const barW = Math.min(halfW, (Math.abs(u.pct) / maxAbsPct) * halfW);
      const xEnd = u.pct < 0 ? barMid - barW : barMid + barW;
      const isGood = u.pct <= 0;
      const col = isGood ? cNeg : cPos;
      const dash = isGood ? "" : ` stroke-dasharray="4 2"`;
      const absTxt = `${u.abs >= 0 ? "+" : ""}${fmtInt(u.abs)}`;
      const pctTxt = fmtPct(u.pct);
      const isSel = STATE.uf === u.nome;

      svgRows += `
        <g class="uf-var-row" data-uf-nome="${escHtml(u.nome)}" style="cursor:pointer">
          <rect x="4" y="${y + 1}" width="${w - 8}" height="${rowH - 2}" rx="0" fill="${isSel ? cSubtle : "transparent"}"></rect>
          <text x="16" y="${cy + 4}" font-size="11.5" font-weight="${isSel ? "800" : "650"}" fill="${cInk}">${escHtml(u.uf)}</text>
          <text x="46" y="${cy + 4}" font-size="11.5" font-weight="${isSel ? "750" : "500"}" fill="${cMuted}">${escHtml(u.nome)}</text>
          <line x1="${barMid}" y1="${cy}" x2="${xEnd.toFixed(1)}" y2="${cy}" stroke="${col}" stroke-width="3"${dash} opacity="0.92"></line>
          <circle cx="${xEnd.toFixed(1)}" cy="${cy}" r="4.5" fill="${col}" stroke="var(--bg-surface)" stroke-width="1"></circle>
          <text x="${barMid + halfW + 24}" y="${cy + 4}" font-size="11.5" font-weight="750" class="mono" fill="${col}">${pctTxt}</text>
          <text x="${barMid + halfW + 118}" y="${cy + 4}" font-size="11" class="mono" fill="${cMuted}">${absTxt} (${fmtInt(u.vIni)} → ${fmtInt(u.vFim)})</text>
        </g>`;
    });

    box.innerHTML = `${summaryHtml}<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;display:block">
      <line x1="${barMid}" y1="22" x2="${barMid}" y2="${h - 6}" stroke="${cGrid}" stroke-width="1.5" stroke-dasharray="3,3"></line>
      <text x="${barMid}" y="14" font-size="10.5" font-weight="750" text-anchor="middle" fill="${cMuted}">0%</text>
      <text x="${barMid + halfW + 24}" y="14" font-size="10.5" font-weight="750" fill="${cMuted}">Variação (%)</text>
      <text x="${barMid + halfW + 118}" y="14" font-size="10.5" font-weight="750" fill="${cMuted}">Saldo (${yIni} → ${yFim})</text>
      ${svgRows}
    </svg>`;

    box.querySelectorAll(".uf-var-row").forEach(el => {
      el.addEventListener("click", () => {
        const nome = el.getAttribute("data-uf-nome");
        if (nome && window.__DASHBOARD_API__) {
          window.__DASHBOARD_API__.setScopeUF(STATE.uf === nome ? "BRASIL" : nome, null);
        }
      });
    });
  }

  function renderUnicasAcumuladosTable() {
    const box = document.getElementById("chartUnicasEstoqueInfographic");
    if (!box) return;
    const lo = Math.min(STATE.anoIni, STATE.anoFim);
    const hi = Math.max(STATE.anoIni, STATE.anoFim);
    let rows = [];
    if (STATE.uf === "BRASIL" && STATE.regiao === "TODAS") {
      rows = (VIEWS.vw_EstoqueAnual_NovasEscolasUnicasSemDuplaContagem_Acumulados || [])
        .filter(r => r.ano >= lo && r.ano <= hi)
        .map(r => ({
          ano: r.ano,
          ativas_no_ano: r.ativas_no_ano,
          inativas_no_ano: r.inativas_no_ano,
          novas_unicas_ativas: r.novas_unicas_ativas,
          novas_unicas_inativas: r.novas_unicas_inativas,
          acum_unicas_ativas: r.acum_unicas_ativas,
          acum_unicas_inativas: r.acum_unicas_inativas
        }));
    } else {
      const targetUfSigla = STATE.uf !== "BRASIL" ? UF_SIGLA_BY_NAME[STATE.uf] : null;
      const raw = (VIEWS.vw_comAcumuladoRegional || []).filter(r => {
        if (r.ano < lo || r.ano > hi) return false;
        if (targetUfSigla) return r.SG_UF === targetUfSigla;
        if (STATE.regiao !== "TODAS") return r.regiao === STATE.regiao;
        return true;
      });
      const byYear = {};
      raw.forEach(r => {
        if (!byYear[r.ano]) {
          byYear[r.ano] = {
            ano: r.ano,
            ativas_no_ano: 0,
            inativas_no_ano: 0,
            novas_unicas_ativas: 0,
            novas_unicas_inativas: 0,
            acum_unicas_ativas: 0,
            acum_unicas_inativas: 0
          };
        }
        const a = byYear[r.ano];
        a.ativas_no_ano += r.ativas_no_ano || 0;
        a.inativas_no_ano += r.inativas_no_ano || 0;
        a.novas_unicas_ativas += r.novas_unicas_ativas || 0;
        a.novas_unicas_inativas += r.novas_unicas_inativas || 0;
        a.acum_unicas_ativas += r.acum_unicas_ativas_uf || 0;
        a.acum_unicas_inativas += r.acum_unicas_inativas_uf || 0;
      });
      rows = Object.values(byYear).sort((a, b) => a.ano - b.ano);
    }

    const maxAcum = Math.max(1, ...rows.map(r => r.acum_unicas_inativas || 0));
    box.innerHTML = rows.map(r => {
      const wAcum = ((r.acum_unicas_inativas || 0) * 100) / maxAcum;
      const wNovas = Math.min(100, ((r.novas_unicas_inativas || 0) * 100) / maxAcum);
      return `
        <div class="annual-infog-row">
          <strong class="mono" style="font-size:13px;color:var(--ink)">${r.ano}</strong>
          <div>
            <div style="height:11px;border-radius:999px;background:var(--bg-surface);position:relative;overflow:hidden;border:1px solid var(--border)">
              <span style="display:block;height:100%;width:${wAcum.toFixed(1)}%;background:var(--c-doc);opacity:0.45" title="Acumulado Único Inativas: ${fmtInt(r.acum_unicas_inativas)}"></span>
              <span style="position:absolute;left:0;top:0;height:100%;width:${wNovas.toFixed(1)}%;background:var(--c-par)" title="Novas Inativas Únicas no Ano: ${fmtInt(r.novas_unicas_inativas)}"></span>
            </div>
            <div style="font-size:10.5px;color:var(--muted);margin-top:3px" class="mono">
              +${fmtInt(r.novas_unicas_inativas)} novas inativas únicas no ano
            </div>
          </div>
          <div class="mono" style="font-size:11.5px;text-align:right">
            <strong style="color:var(--c-doc)">${fmtInt(r.acum_unicas_inativas)}</strong> acum.<br/>
            <span style="color:var(--muted)">${fmtInt(r.acum_unicas_ativas)} ativas ún.</span>
          </div>
        </div>
      `;
    }).join("");
  }

  function syncUrlFromState() {
    try {
      if (window.location.protocol === "file:") return;
      const params = new URLSearchParams();
      if (STATE.tab && STATE.tab !== "mapagis") params.set("tab", STATE.tab);
      if (STATE.uf && STATE.uf !== "BRASIL") {
        params.set("uf", UF_SIGLA_BY_NAME[STATE.uf] || STATE.uf);
      } else if (STATE.regiao && STATE.regiao !== "TODAS") {
        params.set("regiao", STATE.regiao);
      }
      if (STATE.anoIni !== 2016) params.set("de", String(STATE.anoIni));
      if (STATE.anoFim !== 2025) params.set("ate", String(STATE.anoFim));
      if (STATE.theme && STATE.theme !== "light") params.set("theme", STATE.theme);
      const qs = params.toString();
      const newUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
      window.history.replaceState(null, "", newUrl);
    } catch (_) {}
  }

  function syncMobileFilterSummary() {
    const badge = document.getElementById("mobileFilterCountBadge");
    const summary = document.getElementById("mobileScopeSummary");
    const quickBack = document.getElementById("btnMobileBackQuick");
    let cnt = 0;
    if (STATE.regiao && STATE.regiao !== "TODAS") cnt++;
    if (STATE.uf && STATE.uf !== "BRASIL") cnt++;
    if (STATE.anoIni !== 2016 || STATE.anoFim !== 2025) cnt++;
    if (badge) {
      badge.textContent = String(cnt);
      badge.hidden = cnt === 0;
    }
    if (summary) {
      const scopeTxt = STATE.uf !== "BRASIL"
        ? (UF_SIGLA_BY_NAME[STATE.uf] || STATE.uf)
        : (STATE.regiao !== "TODAS" ? STATE.regiao : "Brasil");
      summary.textContent = `${scopeTxt} · ${STATE.anoIni}–${STATE.anoFim}`;
    }
    if (quickBack && STATE.tab !== "mapagis") {
      quickBack.hidden = true;
    }
  }

  function updateAll() {
    const data = getAnnualSeriesFiltered();
    syncUrlFromState();
    syncMobileFilterSummary();
    renderScopePills();
    renderKPIs(data);
    renderContextBanner();

    if (STATE.tab === "visao") {
      renderMainSeriesChart(data);
      renderTimelineScrubber(data);
      if (document.getElementById("chartRedeAnualInfographic")) renderRawAnnualTable(data);
      if (document.getElementById("chartUnicasEstoqueInfographic")) renderUnicasAcumuladosTable();
    } else if (STATE.tab === "dinamica") {
      renderYoYChart(data);
      renderInatCompositionChart(data);
      renderMatDocDualChart(data);
      renderDependencyChart(data);
      renderRazaoAlunoDocenteChart(data);
      renderCensoAlertasInfographic();
    } else if (STATE.tab === "estados") {
      renderDumbbellUF();
      renderRegionalStackChart();
      renderHeatmapUF();
      renderVarSemAcumInfographic();
      renderUFTable();
    } else if (STATE.tab === "trajetorias") {
      renderTrajetoriasTab();
    } else if (STATE.tab === "mapagis") {
      if (typeof window.__onActivateGisTab === "function") {
        window.__onActivateGisTab(STATE);
      } else if (typeof initOfflineJournalisticMapFallback === "function") {
        initOfflineJournalisticMapFallback();
      }
    }
  }

  function activateTab(tabId) {
    const valid = ["mapagis", "visao", "dinamica", "estados", "trajetorias"];
    if (!valid.includes(tabId)) return;
    document.querySelectorAll(".tab-btn").forEach(b => {
      const isMatch = b.getAttribute("data-tab") === tabId;
      b.classList.toggle("active", isMatch);
      b.setAttribute("aria-selected", isMatch ? "true" : "false");
    });
    STATE.tab = tabId;
    document.body.setAttribute("data-tab", tabId);
    document.querySelectorAll(".tab-panel").forEach(p => {
      p.classList.toggle("active", p.id === `tab-${tabId}`);
    });
    updateGisTop();
    window.scrollTo(0, 0);
    if (tabId === "mapagis") setTimeout(updateGisTop, 150);
  }

  function updateGisTop() {
    const rib = document.querySelector(".control-ribbon");
    if (!rib) return;
    const r = rib.getBoundingClientRect();
    const top = Math.round(r.bottom + window.scrollY);
    document.documentElement.style.setProperty("--gis-top", top + "px");
  }
  window.addEventListener("resize", updateGisTop);

  function applyUrlParams() {
    try {
      const params = new URLSearchParams(window.location.search);
      const t = params.get("tab") || params.get("aba");
      if (t) activateTab(t);
      const ufParam = params.get("uf");
      if (ufParam) {
        const up = ufParam.trim().toUpperCase();
        if (UF_NAME_BY_SIGLA[up]) STATE.uf = UF_NAME_BY_SIGLA[up];
        else if (UF_SIGLA_BY_NAME[ufParam.trim()]) STATE.uf = ufParam.trim();
      } else {
        const reg = params.get("regiao");
        if (reg && ["Norte", "Nordeste", "Sudeste", "Sul", "Centro-Oeste"].includes(reg)) {
          STATE.regiao = reg;
        }
      }
      const de = Number(params.get("de"));
      const ate = Number(params.get("ate"));
      if (de >= 2016 && de <= 2025) STATE.anoIni = de;
      if (ate >= 2016 && ate <= 2025) STATE.anoFim = ate;
      syncControlsFromState();

      const theme = params.get("theme");
      if (theme === "dark" || theme === "light") {
        STATE.theme = theme;
      } else {
        STATE.theme = document.documentElement.getAttribute("data-theme") || "light";
      }
      document.documentElement.setAttribute("data-theme", STATE.theme);
      const lbl = document.getElementById("themeLabel");
      if (lbl) lbl.textContent = STATE.theme === "dark" ? "Tema Claro" : "Tema Escuro";
    } catch (_) {}
  }

  function bindEvents() {
    document.querySelectorAll(".tab-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        activateTab(btn.getAttribute("data-tab"));
        updateAll();
      });
    });

    document.getElementById("fRegiao").addEventListener("change", (e) => {
      STATE.regiao = e.target.value;
      STATE.uf = "BRASIL";
      STATE.munVm = null;
      STATE.munPage = 1;
      syncControlsFromState();
      updateAll();
    });
    document.getElementById("fUF").addEventListener("change", (e) => {
      STATE.uf = e.target.value;
      STATE.munVm = null;
      if (STATE.uf !== "BRASIL") STATE.regiao = "TODAS";
      STATE.munPage = 1;
      SCHOOL_PAGE = 1;
      syncControlsFromState();
      updateAll();
    });
    document.getElementById("fAnoIni").addEventListener("change", (e) => {
      STATE.anoIni = Number(e.target.value);
      updateAll();
    });
    document.getElementById("fAnoFim").addEventListener("change", (e) => {
      STATE.anoFim = Number(e.target.value);
      updateAll();
    });
    document.getElementById("btnResetFilters").addEventListener("click", resetAllFilters);

    const ribbonEl = document.getElementById("controlRibbon");
    const btnMobFilters = document.getElementById("btnMobileFiltersToggle");
    const btnMobClose = document.getElementById("btnMobileFiltersClose");
    const setMobileFiltersOpen = (open) => {
      if (!ribbonEl || !btnMobFilters) return;
      const next = Boolean(open);
      ribbonEl.classList.toggle("filters-open", next);
      btnMobFilters.setAttribute("aria-expanded", String(next));
      setTimeout(() => {
        updateGisTop();
        window.dispatchEvent(new Event("resize"));
      }, 80);
    };
    if (btnMobFilters && ribbonEl) {
      btnMobFilters.addEventListener("click", () => {
        setMobileFiltersOpen(!ribbonEl.classList.contains("filters-open"));
      });
    }
    if (btnMobClose) {
      btnMobClose.addEventListener("click", () => setMobileFiltersOpen(false));
    }
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && ribbonEl && ribbonEl.classList.contains("filters-open")) {
        setMobileFiltersOpen(false);
      }
    });

    document.querySelectorAll("#segMainChartMode .seg-btn").forEach(b => b.addEventListener("click", () => {
      document.querySelectorAll("#segMainChartMode .seg-btn").forEach(x => x.classList.remove("active"));
      b.classList.add("active");
      STATE.mainChartMode = b.getAttribute("data-mode");
      renderMainSeriesChart(getAnnualSeriesFiltered());
    }));
    document.getElementById("mapMetricSelect")?.addEventListener("change", (e) => {
      STATE.mapMetric = e.target.value;
      renderBrazilMap();
    });
    document.querySelectorAll("#segDepUniverse .seg-btn").forEach(b => b.addEventListener("click", () => {
      document.querySelectorAll("#segDepUniverse .seg-btn").forEach(x => x.classList.remove("active"));
      b.classList.add("active");
      STATE.depUniverse = b.getAttribute("data-univ");
      renderDependencyChart(getAnnualSeriesFiltered());
    }));
    document.querySelectorAll("#segDepScale .seg-btn").forEach(b => b.addEventListener("click", () => {
      document.querySelectorAll("#segDepScale .seg-btn").forEach(x => x.classList.remove("active"));
      b.classList.add("active");
      STATE.depScale = b.getAttribute("data-scale");
      renderDependencyChart(getAnnualSeriesFiltered());
    }));
    document.querySelectorAll("#segDumbbellMetric .seg-btn").forEach(b => b.addEventListener("click", () => {
      document.querySelectorAll("#segDumbbellMetric .seg-btn").forEach(x => x.classList.remove("active"));
      b.classList.add("active");
      STATE.dumbbellMetric = b.getAttribute("data-metric");
      renderDumbbellUF();
    }));
    document.getElementById("selDumbbellSort").addEventListener("change", (e) => {
      STATE.dumbbellSort = e.target.value;
      renderDumbbellUF();
    });
    const selVarSemAcum = document.getElementById("selVarSemAcumPeriodo");
    if (selVarSemAcum) selVarSemAcum.addEventListener("change", renderVarSemAcumInfographic);
    document.querySelectorAll("#segRegionMetric .seg-btn").forEach(b => b.addEventListener("click", () => {
      document.querySelectorAll("#segRegionMetric .seg-btn").forEach(x => x.classList.remove("active"));
      b.classList.add("active");
      STATE.regionMetric = b.getAttribute("data-reg");
      renderRegionalStackChart();
    }));
    document.querySelectorAll("#segHeatmapMetric .seg-btn").forEach(b => b.addEventListener("click", () => {
      document.querySelectorAll("#segHeatmapMetric .seg-btn").forEach(x => x.classList.remove("active"));
      b.classList.add("active");
      STATE.heatmapMetric = b.getAttribute("data-hm");
      renderHeatmapUF();
    }));

    const selUfCardSort = document.getElementById("selUfCardSort");
    if (selUfCardSort) selUfCardSort.addEventListener("change", renderUFTable);

    document.getElementById("fTrajTipo").addEventListener("change", () => { SCHOOL_PAGE = 1; renderSchoolSamples(); });
    document.getElementById("txtSearchSchool").addEventListener("input", () => { SCHOOL_PAGE = 1; renderSchoolSamples(); });
    const btnSchPrev = document.getElementById("btnSchoolPrev");
    const btnSchNext = document.getElementById("btnSchoolNext");
    if (btnSchPrev) btnSchPrev.addEventListener("click", () => { if (SCHOOL_PAGE > 1) { SCHOOL_PAGE--; renderSchoolSamples(); } });
    if (btnSchNext) btnSchNext.addEventListener("click", () => { SCHOOL_PAGE++; renderSchoolSamples(); });
    document.getElementById("txtSearchMun")?.addEventListener("input", () => { STATE.munPage = 1; renderMunicipiosTable(); });
    document.getElementById("selMunSort")?.addEventListener("change", () => { STATE.munPage = 1; renderMunicipiosTable(); });
    document.getElementById("btnMunPrev")?.addEventListener("click", () => { if (STATE.munPage > 1) { STATE.munPage--; renderMunicipiosTable(); } });
    document.getElementById("btnMunNext")?.addEventListener("click", () => { STATE.munPage++; renderMunicipiosTable(); });

    document.getElementById("btnExportScopeCsv")?.addEventListener("click", () => {
      const data = getAnnualSeriesFiltered();
      const cols = ["ano", "total_escolas_rurais", "escolas_rurais_ativas", "escolas_rurais_inativas", "escolas_rurais_paralisadas", "escolas_rurais_extintas", "escolas_rurais_municipais", "escolas_rurais_estaduais", "escolas_rurais_privadas", "escolas_rurais_federais", "total_matriculas_rurais", "total_docentes_rurais", "razao_aluno_docente", "variacao_percentual_total"];
      const rows = data.map(d => cols.map(c => d[c]));
      const slug = getScopeLabel().toLowerCase().replace(/[^a-z0-9]+/g, "_");
      exportCsvLocal(`censo_rural_${slug}.csv`, cols, rows);
    });

    document.getElementById("btnExportMunCsv")?.addEventListener("click", () => {
      const rows = getFilteredMunicipios();
      exportCsvLocal(`municipios_rurais_${getScopeLabel().toLowerCase().replace(/[^a-z0-9]+/g, "_")}.csv`, FILT.municipios_colunas, rows);
    });

    const btnGisOpen = document.getElementById("btnOpenJournalisticMap");
    if (btnGisOpen) {
      btnGisOpen.addEventListener("click", () => {
        activateTab("mapagis");
        updateAll();
        const sec = document.getElementById("tab-mapagis");
        if (sec) sec.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }

    document.getElementById("btnThemeToggle")?.addEventListener("click", () => {
      STATE.theme = STATE.theme === "light" ? "dark" : "light";
      document.documentElement.setAttribute("data-theme", STATE.theme);
      const lbl = document.getElementById("themeLabel");
      if (lbl) lbl.textContent = STATE.theme === "dark" ? "Tema Claro" : "Tema Escuro";
      updateAll();
    });

    document.getElementById("btnPrint")?.addEventListener("click", () => window.print());

    // LayoutBuilder equivalente na Web: observa redimensionamento para celulares, tablets e notebooks
    if (typeof ResizeObserver === "function") {
      let resizeTimer = null;
      let lastWidth = window.innerWidth;
      const ro = new ResizeObserver(() => {
        const w = window.innerWidth;
        if (Math.abs(w - lastWidth) < 24) return;
        lastWidth = w;
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => updateAll(), 140);
      });
      const mainEl = document.querySelector("main.container");
      if (mainEl) ro.observe(mainEl);
    }
  }

  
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
          const col = interpolateColor(STATE.theme === "dark" ? "#2F6C7A" : "#EDEDED", STATE.theme === "dark" ? "#DFF2B6" : "#2C4456", t);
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
            <path d="${stObj ? stObj.d : ""}" fill="#2F6C7A" fill-opacity="0.32" stroke="#DFF2B6" stroke-width="2"></path>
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
              <div class="gis-mini-kpi"><div class="k-lbl">Extintas Total</div><div class="k-val" style="color:var(--c-ext-ink)">${fmtInt(r[5])}</div><div class="k-note">${fmtInt(r[6])} dir. + ${fmtInt(r[7])} pós-par.</div></div>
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


  window.__DASHBOARD_API__ = {
    getState: () => STATE,
    refresh: () => updateAll(),
    setScopeUF: (ufNameOrBrasil, munVm = null) => {
      STATE.uf = ufNameOrBrasil;
      STATE.munVm = munVm || null;
      if (STATE.uf !== "BRASIL") STATE.regiao = "TODAS";
      STATE.munPage = 1;
      syncControlsFromState();
      updateAll();
    }
  };

  initControls();
  bindEvents();
  applyUrlParams();
  document.body.setAttribute("data-tab", STATE.tab);
  updateGisTop();
  updateAll();
})();

};

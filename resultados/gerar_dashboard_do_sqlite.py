# -*- coding: utf-8 -*-
"""
Gerador do Dashboard Interativo HTML a partir do banco SQLite (escolasRurais.db)
Uso no Google Colab:
  1. Monte o Drive: from google.colab import drive; drive.mount('/content/drive')
  2. Ajuste CAMINHO_DB se necessário e execute este script.
  3. Será gerado o arquivo 'dashboard_escolas_rurais_completo.html' pronto para envio ao cliente.
"""

import os
import json
import sqlite3
import numpy as np
import pandas as pd

# Caminho padrão no Google Drive (ajuste se o arquivo estiver em outra pasta)
CAMINHO_DB = "/content/drive/MyDrive/Reportagem Escolas Rurais/escolasRurais.db"
ARQUIVO_SAIDA_HTML = "dashboard_escolas_rurais_completo.html"

def localizar_banco(caminho_padrao: str) -> str:
    if os.path.exists(caminho_padrao):
        return caminho_padrao
    # Busca recursiva no MyDrive caso esteja em subpasta diferente
    for root, _, files in os.walk("/content/drive/MyDrive"):
        if "escolasRurais.db" in files:
            return os.path.join(root, "escolasRurais.db")
    raise FileNotFoundError("Arquivo 'escolasRurais.db' não encontrado no Google Drive montado.")

def inspecionar_e_extrair_dados(db_path: str) -> dict:
    conn = sqlite3.connect(db_path)
    cursor = conn.cursor()

    # Listar tabelas disponíveis no SQLite
    cursor.execute("SELECT name FROM sqlite_master WHERE type='table';")
    tabelas = [row[0] for row in cursor.fetchall()]
    print(f"Tabelas encontradas em {os.path.basename(db_path)}: {tabelas}")

    # Identificar tabela principal ou unir tabelas anuais
    frames = []
    for tab in tabelas:
        cols_info = cursor.execute(f"PRAGMA table_info('{tab}')").fetchall()
        col_names = [c[1] for c in cols_info]
        col_upper = {c.upper(): c for c in col_names}

        # Verifica se a tabela contém dados de escolas (UF e Localização ou Situação)
        if 'SG_UF' in col_upper and any(k in col_upper for k in ['TP_SITUACAO_FUNCIONAMENTO', 'CO_SITUACAO_FUNCIONAMENTO', 'INATIVA']):
            # Seleciona apenas as colunas relevantes via SQL para economizar RAM
            wanted = [
                'NU_ANO_CENSO', 'ANO_REFERENCIA', 'ANO',
                'NO_REGIAO', 'SG_UF', 'CO_MUNICIPIO', 'NO_MUNICIPIO',
                'TP_LOCALIZACAO', 'CO_LOCALIZACAO',
                'TP_DEPENDENCIA', 'CO_DEPENDENCIA', 'REDE',
                'TP_SITUACAO_FUNCIONAMENTO', 'CO_SITUACAO_FUNCIONAMENTO', 'INATIVA',
                'QT_MAT_BAS', 'QT_MAT_INF', 'QT_MAT_FUND', 'QT_MAT_MED', 'TOTAL_MATRICULAS'
            ]
            cols_select = [col_upper[w] for w in wanted if w in col_upper]
            query = f"SELECT {', '.join(cols_select)} FROM '{tab}'"

            # Aplica filtro rural direto no SQL se a coluna de localização existir
            if 'TP_LOCALIZACAO' in col_upper:
                query += f" WHERE {col_upper['TP_LOCALIZACAO']} = 2"
            elif 'CO_LOCALIZACAO' in col_upper:
                query += f" WHERE {col_upper['CO_LOCALIZACAO']} = 2"

            df_tab = pd.read_sql_query(query, conn)
            df_tab.columns = [c.upper() for c in df_tab.columns]

            # Deduzir ano pelo nome da tabela se não houver coluna de ano
            if not any(c in df_tab.columns for c in ['NU_ANO_CENSO', 'ANO_REFERENCIA', 'ANO']):
                digits = ''.join(filter(str.isdigit, tab))
                if len(digits) == 4:
                    df_tab['ANO_REFERENCIA'] = int(digits)

            frames.append(df_tab)

    conn.close()

    if not frames:
        raise ValueError(f"Nenhuma tabela compatível com microdados de escolas encontrada entre: {tabelas}")

    df = pd.concat(frames, ignore_index=True)

    # Padronização de Ano
    col_ano = next((c for c in ['ANO_REFERENCIA', 'NU_ANO_CENSO', 'ANO'] if c in df.columns), None)
    df['ANO'] = pd.to_numeric(df[col_ano], errors='coerce').fillna(0).astype(int)
    df = df[df['ANO'] > 0].copy()

    # Padronização de Rede (Pública vs Privada)
    if 'REDE' not in df.columns:
        col_dep = 'TP_DEPENDENCIA' if 'TP_DEPENDENCIA' in df.columns else 'CO_DEPENDENCIA'
        dep = pd.to_numeric(df[col_dep], errors='coerce')
        df['REDE'] = np.where(dep.isin([1, 2, 3]), 'Pública', np.where(dep == 4, 'Privada', 'Outras'))
    else:
        df['REDE'] = df['REDE'].fillna('Outras')

    # Padronização de Inatividade (1 = Inativa [2: Paralisada, 3: Extinta], 0 = Ativa [1])
    if 'INATIVA' not in df.columns:
        col_sit = 'TP_SITUACAO_FUNCIONAMENTO' if 'TP_SITUACAO_FUNCIONAMENTO' in df.columns else 'CO_SITUACAO_FUNCIONAMENTO'
        sit = pd.to_numeric(df[col_sit], errors='coerce')
        df['INATIVA'] = sit.isin([2, 3]).astype(int)
    else:
        df['INATIVA'] = pd.to_numeric(df['INATIVA'], errors='coerce').fillna(0).astype(int)

    # Padronização de Matrículas
    if 'TOTAL_MATRICULAS' in df.columns:
        df['MATRICULAS'] = pd.to_numeric(df['TOTAL_MATRICULAS'], errors='coerce').fillna(0)
    elif 'QT_MAT_BAS' in df.columns:
        df['MATRICULAS'] = pd.to_numeric(df['QT_MAT_BAS'], errors='coerce').fillna(0)
    else:
        alt = [c for c in ['QT_MAT_INF', 'QT_MAT_FUND', 'QT_MAT_MED'] if c in df.columns]
        df['MATRICULAS'] = df[alt].apply(pd.to_numeric, errors='coerce').fillna(0).sum(axis=1) if alt else 0

    # Mapeamento de Região caso não exista
    mapa_regioes = {
        'AC': 'Norte', 'AP': 'Norte', 'AM': 'Norte', 'PA': 'Norte', 'RO': 'Norte', 'RR': 'Norte', 'TO': 'Norte',
        'AL': 'Nordeste', 'BA': 'Nordeste', 'CE': 'Nordeste', 'MA': 'Nordeste', 'PB': 'Nordeste', 'PE': 'Nordeste', 'PI': 'Nordeste', 'RN': 'Nordeste', 'SE': 'Nordeste',
        'DF': 'Centro-Oeste', 'GO': 'Centro-Oeste', 'MT': 'Centro-Oeste', 'MS': 'Centro-Oeste',
        'ES': 'Sudeste', 'MG': 'Sudeste', 'RJ': 'Sudeste', 'SP': 'Sudeste',
        'PR': 'Sul', 'RS': 'Sul', 'SC': 'Sul'
    }
    df['SG_UF'] = df['SG_UF'].astype(str).str.strip()
    df['REGIAO'] = df['SG_UF'].map(mapa_regioes).fillna('Não Informada')

    # Agregação 1: Série por Ano, Região, UF e Rede (permite filtro dinâmico completo no HTML!)
    agg_uf_ano = (
        df.groupby(['ANO', 'REGIAO', 'SG_UF', 'REDE'], observed=True)
        .agg(
            ativas=('INATIVA', lambda s: int((s == 0).sum())),
            inativas=('INATIVA', lambda s: int((s == 1).sum())),
            matriculas_ativas=('MATRICULAS', 'sum')
        )
        .reset_index()
    )
    agg_uf_ano['total'] = agg_uf_ano['ativas'] + agg_uf_ano['inativas']
    agg_uf_ano['media_mat'] = np.where(agg_uf_ano['ativas'] > 0, agg_uf_ano['matriculas_ativas'] / agg_uf_ano['ativas'], 0)
    agg_uf_ano['alunos_afetados_est'] = (agg_uf_ano['inativas'] * agg_uf_ano['media_mat']).round(0).astype(int)

    # Agregação 2: Top 15 Municípios com mais escolas públicas inativas no ano mais recente
    ano_max = int(df['ANO'].max())
    df_recente_pub = df[(df['ANO'] == ano_max) & (df['REDE'] == 'Pública')].copy()
    if 'NO_MUNICIPIO' in df_recente_pub.columns:
        agg_mun = (
            df_recente_pub.groupby(['SG_UF', 'NO_MUNICIPIO'], observed=True)
            .agg(
                total=('INATIVA', 'count'),
                inativas=('INATIVA', 'sum')
            )
            .reset_index()
        )
        agg_mun = agg_mun[agg_mun['inativas'] > 0].sort_values(by='inativas', ascending=False)
        # Mantém top 15 por UF e top 20 Brasil para não inflar o HTML
        top_brasil = agg_mun.head(20)
        top_por_uf = agg_mun.groupby('SG_UF', group_keys=False).head(10)
        agg_mun_final = pd.concat([top_brasil, top_por_uf]).drop_duplicates(subset=['SG_UF', 'NO_MUNICIPIO'])
    else:
        agg_mun_final = pd.DataFrame(columns=['SG_UF', 'NO_MUNICIPIO', 'total', 'inativas'])

    return {
        "ano_min": int(df['ANO'].min()),
        "ano_max": ano_max,
        "dados_uf_ano": agg_uf_ano[['ANO', 'REGIAO', 'SG_UF', 'REDE', 'ativas', 'inativas', 'total', 'alunos_afetados_est']].to_dict(orient='records'),
        "dados_municipios": agg_mun_final.to_dict(orient='records')
    }

def construir_html(payload: dict, output_path: str):
    html = f"""<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Dashboard Escolas Rurais no Brasil ({payload['ano_min']}–{payload['ano_max']})</title>
  <script src="https://cdn.plot.ly/plotly-2.35.2.min.js"></script>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <style>
    :root {{
      --bg: #f4f6f9; --surface: #ffffff; --text-main: #0f172a; --text-muted: #64748b;
      --border: #e2e8f0; --primary: #1e3a8a; --green: #10b981; --red: #ef4444; --amber: #f59e0b;
      --shadow: 0 4px 12px rgba(15, 23, 42, 0.06);
    }}
    * {{ box-sizing: border-box; margin: 0; padding: 0; }}
    body {{ font-family: 'Inter', sans-serif; background: var(--bg); color: var(--text-main); line-height: 1.5; }}
    header {{ background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%); color: #fff; padding: 26px 36px; }}
    .header-inner {{ max-width: 1420px; margin: 0 auto; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 16px; }}
    .header-inner h1 {{ font-size: 1.6rem; font-weight: 800; }}
    .header-inner p {{ font-size: 0.9rem; color: #cbd5e1; margin-top: 4px; }}
    .badge {{ background: rgba(255,255,255,0.14); border: 1px solid rgba(255,255,255,0.25); padding: 8px 14px; border-radius: 8px; font-size: 0.82rem; }}
    .container {{ max-width: 1420px; margin: 24px auto; padding: 0 24px 48px; }}
    .filters {{ background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 16px 22px; margin-bottom: 22px; display: flex; flex-wrap: wrap; gap: 16px; align-items: center; justify-content: space-between; box-shadow: var(--shadow); }}
    .f-group {{ display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }}
    .f-group label {{ font-size: 0.8rem; font-weight: 700; color: var(--text-muted); text-transform: uppercase; }}
    select {{ padding: 8px 12px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 0.9rem; background: #f8fafc; color: var(--text-main); }}
    .btn {{ background: #e2e8f0; border: none; padding: 8px 14px; border-radius: 8px; font-weight: 600; font-size: 0.85rem; cursor: pointer; }}
    .btn:hover {{ background: #cbd5e1; }}
    .kpis {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 18px; margin-bottom: 24px; }}
    .kpi {{ background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 20px 22px; box-shadow: var(--shadow); border-left: 5px solid var(--primary); }}
    .kpi.green {{ border-left-color: var(--green); }}
    .kpi.red {{ border-left-color: var(--red); }}
    .kpi.amber {{ border-left-color: var(--amber); }}
    .kpi-title {{ font-size: 0.8rem; font-weight: 700; color: var(--text-muted); text-transform: uppercase; }}
    .kpi-val {{ font-size: 1.85rem; font-weight: 800; margin: 6px 0; }}
    .kpi-sub {{ font-size: 0.84rem; font-weight: 600; color: var(--text-muted); }}
    .grid {{ display: grid; grid-template-columns: repeat(12, 1fr); gap: 22px; margin-bottom: 22px; }}
    .card {{ background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 20px; box-shadow: var(--shadow); }}
    .c-7 {{ grid-column: span 7; }} .c-5 {{ grid-column: span 5; }} .c-6 {{ grid-column: span 6; }} .c-12 {{ grid-column: span 12; }}
    @media (max-width: 1024px) {{ .c-7, .c-5, .c-6 {{ grid-column: span 12; }} }}
    .card h3 {{ font-size: 1.02rem; font-weight: 700; margin-bottom: 4px; }}
    .card p.desc {{ font-size: 0.83rem; color: var(--text-muted); margin-bottom: 12px; }}
    .tbl-wrap {{ max-height: 420px; overflow-y: auto; border: 1px solid var(--border); border-radius: 8px; }}
    table {{ width: 100%; border-collapse: collapse; font-size: 0.88rem; }}
    th {{ background: #f8fafc; position: sticky; top: 0; padding: 11px 14px; text-align: left; border-bottom: 2px solid var(--border); }}
    td {{ padding: 10px 14px; border-bottom: 1px solid var(--border); }}
  </style>
</head>
<body>
<header>
  <div class="header-inner">
    <div>
      <h1>Monitoramento de Escolas Rurais no Brasil ({payload['ano_min']}–{payload['ano_max']})</h1>
      <p>Série histórica consolidada a partir da base oficial do Censo Escolar (INEP/MEC)</p>
    </div>
    <div class="badge">Base: escolasRurais.db • Atualizado</div>
  </div>
</header>

<div class="container">
  <div class="filters">
    <div class="f-group">
      <label>Rede:</label>
      <select id="fRede">
        <option value="Pública" selected>Rede Pública (Fed/Est/Mun)</option>
        <option value="Privada">Rede Privada</option>
        <option value="TODAS">Todas as Redes</option>
      </select>
      <label>Região:</label>
      <select id="fRegiao">
        <option value="TODAS">Todas as Regiões</option>
        <option value="Nordeste">Nordeste</option>
        <option value="Norte">Norte</option>
        <option value="Sudeste">Sudeste</option>
        <option value="Sul">Sul</option>
        <option value="Centro-Oeste">Centro-Oeste</option>
      </select>
      <label>UF:</label>
      <select id="fUF"><option value="TODAS">Todos os Estados (Brasil)</option></select>
    </div>
    <button class="btn" id="btnReset">Resetar Filtros</button>
  </div>

  <div class="kpis">
    <div class="kpi green">
      <div class="kpi-title">Escolas Ativas ({payload['ano_max']})</div>
      <div class="kpi-val" id="kAtivas">-</div>
      <div class="kpi-sub" id="kDeltaAtivas">-</div>
    </div>
    <div class="kpi red">
      <div class="kpi-title">Escolas Inativas ({payload['ano_max']})</div>
      <div class="kpi-val" id="kInativas">-</div>
      <div class="kpi-sub" id="kDeltaInativas">-</div>
    </div>
    <div class="kpi">
      <div class="kpi-title">Total de Unidades ({payload['ano_max']})</div>
      <div class="kpi-val" id="kTotal">-</div>
      <div class="kpi-sub" id="kTaxa">-</div>
    </div>
    <div class="kpi amber">
      <div class="kpi-title">Impacto Estimado ({payload['ano_max']})</div>
      <div class="kpi-val" id="kAlunos">-</div>
      <div class="kpi-sub">Alunos potencialmente sem atendimento local</div>
    </div>
  </div>

  <div class="grid">
    <div class="card c-7">
      <h3>Evolução Temporal: Ativas vs. Inativas</h3>
      <p class="desc">Trajetória anual das unidades escolares rurais no recorte selecionado</p>
      <div id="gEvolucao" style="height:370px;"></div>
    </div>
    <div class="card c-5">
      <h3>Proporção Anual (%)</h3>
      <p class="desc">Participação percentual entre unidades ativas e paralisadas/extintas</p>
      <div id="gProporcao" style="height:370px;"></div>
    </div>
  </div>

  <div class="grid">
    <div class="card c-6">
      <h3>Saldo Líquido por UF ({payload['ano_min']} vs. {payload['ano_max']})</h3>
      <p class="desc">Diferença absoluta no número total de escolas rurais mapeadas</p>
      <div id="gSaldoUF" style="height:400px;"></div>
    </div>
    <div class="card c-6">
      <h3>Municípios com Maior Número de Escolas Públicas Inativas ({payload['ano_max']})</h3>
      <p class="desc">Ranking dos municípios mais críticos no recorte territorial</p>
      <div id="gMunicipios" style="height:400px;"></div>
    </div>
  </div>

  <div class="card c-12">
    <h3>Tabela Consolidada por Unidade Federativa ({payload['ano_min']} vs. {payload['ano_max']})</h3>
    <p class="desc">Comparativo detalhado de unidades ativas, inativas e variação no período</p>
    <div class="tbl-wrap">
      <table>
        <thead>
          <tr>
            <th>UF</th><th>Região</th><th>Total ({payload['ano_min']})</th><th>Total ({payload['ano_max']})</th>
            <th>Ativas ({payload['ano_max']})</th><th>Inativas ({payload['ano_max']})</th><th>Saldo ({payload['ano_min']}–{payload['ano_max']})</th>
          </tr>
        </thead>
        <tbody id="tbodyUF"></tbody>
      </table>
    </div>
  </div>
</div>

<script>
  const RAW = {json.dumps(payload['dados_uf_ano'], ensure_ascii=False)};
  const MUN_RAW = {json.dumps(payload['dados_municipios'], ensure_ascii=False)};
  const ANO_MIN = {payload['ano_min']};
  const ANO_MAX = {payload['ano_max']};

  const ufs = [...new Set(RAW.map(d => d.SG_UF))].sort();
  const selUF = document.getElementById('fUF');
  ufs.forEach(u => selUF.add(new Option(u, u)));

  const fmt = n => Math.round(n).toLocaleString('pt-BR');

  function updateDashboard() {{
    const rede = document.getElementById('fRede').value;
    const reg = document.getElementById('fRegiao').value;
    const uf = document.getElementById('fUF').value;

    const filtrados = RAW.filter(d =>
      (rede === 'TODAS' || d.REDE === rede) &&
      (reg === 'TODAS' || d.REGIAO === reg) &&
      (uf === 'TODAS' || d.SG_UF === uf)
    );

    const anos = [...new Set(filtrados.map(d => d.ANO))].sort((a,b) => a - b);
    const serie = anos.map(a => {{
      const rows = filtrados.filter(d => d.ANO === a);
      return {{
        ano: a,
        ativas: rows.reduce((s, r) => s + r.ativas, 0),
        inativas: rows.reduce((s, r) => s + r.inativas, 0),
        total: rows.reduce((s, r) => s + r.total, 0),
        alunos: rows.reduce((s, r) => s + r.alunos_afetados_est, 0)
      }};
    }});

    const sMin = serie.find(d => d.ano === ANO_MIN) || serie[0] || {{ativas:0, inativas:0, total:0, alunos:0}};
    const sMax = serie.find(d => d.ano === ANO_MAX) || serie[serie.length-1] || {{ativas:0, inativas:0, total:0, alunos:0}};

    const dAtivas = sMax.ativas - sMin.ativas;
    const dInativas = sMax.inativas - sMin.inativas;
    const taxaMax = sMax.total > 0 ? ((sMax.ativas / sMax.total) * 100).toFixed(2).replace('.', ',') : '0,00';

    document.getElementById('kAtivas').textContent = fmt(sMax.ativas);
    document.getElementById('kDeltaAtivas').textContent = `${{dAtivas >= 0 ? '+' : ''}}${{fmt(dAtivas)}} vs. ${{ANO_MIN}}`;
    document.getElementById('kInativas').textContent = fmt(sMax.inativas);
    document.getElementById('kDeltaInativas').textContent = `${{dInativas >= 0 ? '+' : ''}}${{fmt(dInativas)}} vs. ${{ANO_MIN}}`;
    document.getElementById('kTotal').textContent = fmt(sMax.total);
    document.getElementById('kTaxa').textContent = `Taxa de atividade: ${{taxaMax}}%`;
    document.getElementById('kAlunos').textContent = fmt(sMax.alunos);

    Plotly.newPlot('gEvolucao', [
      {{ x: serie.map(d=>d.ano), y: serie.map(d=>d.ativas), name: 'Ativas', mode: 'lines+markers', line: {{color:'#10b981', width:3}} }},
      {{ x: serie.map(d=>d.ano), y: serie.map(d=>d.inativas), name: 'Inativas', mode: 'lines+markers', line: {{color:'#ef4444', width:3}} }}
    ], {{ margin: {{t:20, r:20, b:40, l:55}}, xaxis: {{dtick:1}}, hovermode:'x unified', legend:{{orientation:'h', y:1.12}} }}, {{responsive:true, displayModeBar:false}});

    Plotly.newPlot('gProporcao', [
      {{ x: serie.map(d=>d.ano), y: serie.map(d=> d.total ? +(d.ativas/d.total*100).toFixed(1) : 0), name: 'Ativas (%)', type: 'bar', marker: {{color:'#10b981'}} }},
      {{ x: serie.map(d=>d.ano), y: serie.map(d=> d.total ? +(d.inativas/d.total*100).toFixed(1) : 0), name: 'Inativas (%)', type: 'bar', marker: {{color:'#ef4444'}} }}
    ], {{ barmode:'stack', margin: {{t:20, r:15, b:40, l:45}}, xaxis: {{dtick:1}}, yaxis: {{range:[0,100]}}, legend:{{orientation:'h', y:1.12}} }}, {{responsive:true, displayModeBar:false}});

    // Comparativo UF
    const filtradosUF = RAW.filter(d => (rede === 'TODAS' || d.REDE === rede) && (reg === 'TODAS' || d.REGIAO === reg));
    const ufsLista = [...new Set(filtradosUF.map(d => d.SG_UF))];
    const compUF = ufsLista.map(u => {{
      const rMin = filtradosUF.filter(d => d.SG_UF === u && d.ANO === ANO_MIN);
      const rMax = filtradosUF.filter(d => d.SG_UF === u && d.ANO === ANO_MAX);
      const tMin = rMin.reduce((s,r)=>s+r.total, 0);
      const tMax = rMax.reduce((s,r)=>s+r.total, 0);
      const aMax = rMax.reduce((s,r)=>s+r.ativas, 0);
      const iMax = rMax.reduce((s,r)=>s+r.inativas, 0);
      const regNome = (rMax[0] || rMin[0] || {{REGIAO:'-'}}).REGIAO;
      return {{ uf: u, regiao: regNome, tMin, tMax, aMax, iMax, saldo: tMax - tMin }};
    }}).sort((a,b) => a.saldo - b.saldo);

    Plotly.newPlot('gSaldoUF', [{{
      x: compUF.map(d=>d.uf),
      y: compUF.map(d=>d.saldo),
      type: 'bar',
      marker: {{ color: compUF.map(d=> d.saldo < 0 ? '#ef4444' : '#10b981') }}
    }}], {{ margin: {{t:20, r:20, b:45, l:55}} }}, {{responsive:true, displayModeBar:false}});

    // Municípios
    let muns = MUN_RAW;
    if (uf !== 'TODAS') muns = muns.filter(m => m.SG_UF === uf);
    else if (reg !== 'TODAS') {{
      const ufsReg = new Set(compUF.map(c => c.uf));
      muns = muns.filter(m => ufsReg.has(m.SG_UF));
    }}
    muns = [...muns].sort((a,b) => b.inativas - a.inativas).slice(0, 12).reverse();

    Plotly.newPlot('gMunicipios', [{{
      y: muns.map(m => `${{m.NO_MUNICIPIO}} (${{m.SG_UF}})`),
      x: muns.map(m => m.inativas),
      type: 'bar',
      orientation: 'h',
      marker: {{ color: '#f59e0b' }}
    }}], {{ margin: {{t:20, r:25, b:40, l:160}} }}, {{responsive:true, displayModeBar:false}});

    const tbody = document.getElementById('tbodyUF');
    tbody.innerHTML = compUF.map(r => `
      <tr>
        <td><strong>${{r.uf}}</strong></td>
        <td>${{r.regiao}}</td>
        <td>${{fmt(r.tMin)}}</td>
        <td>${{fmt(r.tMax)}}</td>
        <td>${{fmt(r.aMax)}}</td>
        <td>${{fmt(r.iMax)}}</td>
        <td style="font-weight:700; color:${{r.saldo < 0 ? '#dc2626' : '#059669'}};">${{r.saldo > 0 ? '+' : ''}}${{fmt(r.saldo)}}</td>
      </tr>
    `).join('');
  }}

  ['fRede', 'fRegiao', 'fUF'].forEach(id => document.getElementById(id).addEventListener('change', updateDashboard));
  document.getElementById('btnReset').addEventListener('click', () => {{
    document.getElementById('fRede').value = 'Pública';
    document.getElementById('fRegiao').value = 'TODAS';
    document.getElementById('fUF').value = 'TODAS';
    updateDashboard();
  }});

  updateDashboard();
</script>
</body>
</html>"""

    with open(output_path, "w", encoding="utf-8") as f:
        f.write(html)
    print(f"Sucesso! Arquivo '{output_path}' gerado com dados reais de {db_path}.")

if __name__ == "__main__":
    caminho_encontrado = localizar_banco(CAMINHO_DB)
    dados_extraidos = inspecionar_e_extrair_dados(caminho_encontrado)
    construir_html(dados_extraidos, ARQUIVO_SAIDA_HTML)

# -*- coding: utf-8 -*-
"""
Pipeline de Produção: Análise de Escolas Rurais Públicas (2016–2025) e Geração de Dashboard HTML Interativo
Fonte de dados suportada:
  1) Banco de dados SQLite (escolasRurais.db)
  2) Diretório contendo os 10 arquivos CSV anuais do Censo Escolar INEP (2016 a 2025)
"""

import os
import sqlite3
import json
import pandas as pd
import numpy as np
from scipy.stats import pointbiserialr


MAPA_REGIOES = {
    'AC': 'Norte', 'AP': 'Norte', 'AM': 'Norte', 'PA': 'Norte', 'RO': 'Norte', 'RR': 'Norte', 'TO': 'Norte',
    'AL': 'Nordeste', 'BA': 'Nordeste', 'CE': 'Nordeste', 'MA': 'Nordeste', 'PB': 'Nordeste',
    'PE': 'Nordeste', 'PI': 'Nordeste', 'RN': 'Nordeste', 'SE': 'Nordeste',
    'DF': 'Centro-Oeste', 'GO': 'Centro-Oeste', 'MT': 'Centro-Oeste', 'MS': 'Centro-Oeste',
    'ES': 'Sudeste', 'MG': 'Sudeste', 'RJ': 'Sudeste', 'SP': 'Sudeste',
    'PR': 'Sul', 'RS': 'Sul', 'SC': 'Sul'
}

NOMES_UF = {
    'AC': 'Acre', 'AL': 'Alagoas', 'AP': 'Amapá', 'AM': 'Amazonas', 'BA': 'Bahia',
    'CE': 'Ceará', 'DF': 'Distrito Federal', 'ES': 'Espírito Santo', 'GO': 'Goiás',
    'MA': 'Maranhão', 'MT': 'Mato Grosso', 'MS': 'Mato Grosso do Sul', 'MG': 'Minas Gerais',
    'PA': 'Pará', 'PB': 'Paraíba', 'PR': 'Paraná', 'PE': 'Pernambuco', 'PI': 'Piauí',
    'RJ': 'Rio de Janeiro', 'RN': 'Rio Grande do Norte', 'RS': 'Rio Grande do Sul',
    'RO': 'Rondônia', 'RR': 'Roraima', 'SC': 'Santa Catarina', 'SP': 'São Paulo',
    'SE': 'Sergipe', 'TO': 'Tocantins'
}


def carregar_dados_sqlite(caminho_db: str) -> pd.DataFrame:
    """Lê todas as tabelas anuais ou tabela consolidada do banco SQLite escolasRurais.db."""
    conn = sqlite3.connect(caminho_db)
    tabelas = pd.read_sql_query("SELECT name FROM sqlite_master WHERE type='table';", conn)['name'].tolist()

    frames = []
    for tabela in tabelas:
        df = pd.read_sql_query(f'SELECT * FROM "{tabela}"', conn)
        col_loc = 'TP_LOCALIZACAO' if 'TP_LOCALIZACAO' in df.columns else 'CO_LOCALIZACAO'
        col_dep = 'TP_DEPENDENCIA' if 'TP_DEPENDENCIA' in df.columns else 'CO_DEPENDENCIA'
        col_sit = 'TP_SITUACAO_FUNCIONAMENTO' if 'TP_SITUACAO_FUNCIONAMENTO' in df.columns else 'CO_SITUACAO_FUNCIONAMENTO'

        if col_loc not in df.columns or col_dep not in df.columns:
            continue

        df_pub = df[(df[col_loc] == 2) & (df[col_dep].isin([1, 2, 3]))].copy()
        df_pub['INATIVA'] = df_pub[col_sit].isin([2, 3]).astype(int)

        if 'ANO_REFERENCIA' not in df_pub.columns:
            if 'NU_ANO_CENSO' in df_pub.columns:
                df_pub['ANO_REFERENCIA'] = df_pub['NU_ANO_CENSO']
            else:
                ano_extraido = ''.join(ch for ch in tabela if ch.isdigit())
                if len(ano_extraido) == 4:
                    df_pub['ANO_REFERENCIA'] = int(ano_extraido)

        frames.append(df_pub)

    conn.close()
    if not frames:
        raise ValueError("Nenhuma tabela compatível encontrada no banco SQLite.")
    return pd.concat(frames, ignore_index=True)


def carregar_dados_csv(diretorio_csv: str) -> pd.DataFrame:
    """Lê os 10 arquivos CSV anuais (2016 a 2025) de microdados do Censo Escolar INEP."""
    arquivos = {
        2016: 'microdados_ed_basica_2016.csv',
        2017: 'microdados_ed_basica_2017.csv',
        2018: 'microdados_ed_basica_2018.csv',
        2019: 'microdados_ed_basica_2019.csv',
        2020: 'microdados_ed_basica_2020.CSV',
        2021: 'microdados_ed_basica_2021.csv',
        2022: 'microdados_ed_basica_2022.csv',
        2023: 'microdados_ed_basica_2023.csv',
        2024: 'microdados_ed_basica_2024.csv',
        2025: 'Tabela_Escola_2025_V2.csv',
    }

    frames = []
    for ano, nome_arq in arquivos.items():
        caminho = os.path.join(diretorio_csv, nome_arq)
        if not os.path.exists(caminho):
            continue
        df = pd.read_csv(caminho, encoding='latin-1', sep=';', low_memory=False)
        col_loc = 'TP_LOCALIZACAO' if 'TP_LOCALIZACAO' in df.columns else 'CO_LOCALIZACAO'
        col_dep = 'TP_DEPENDENCIA' if 'TP_DEPENDENCIA' in df.columns else 'CO_DEPENDENCIA'
        col_sit = 'TP_SITUACAO_FUNCIONAMENTO' if 'TP_SITUACAO_FUNCIONAMENTO' in df.columns else 'CO_SITUACAO_FUNCIONAMENTO'

        df_pub = df[(df[col_loc] == 2) & (df[col_dep].isin([1, 2, 3]))].copy()
        df_pub['INATIVA'] = df_pub[col_sit].isin([2, 3]).astype(int)
        df_pub['ANO_REFERENCIA'] = ano
        frames.append(df_pub)

    if not frames:
        raise FileNotFoundError("Nenhum arquivo CSV do Censo Escolar foi encontrado no diretório informado.")
    return pd.concat(frames, ignore_index=True)


def calcular_metricas_consolidadas(df_rural_pub: pd.DataFrame) -> dict:
    """Executa todas as agregações históricas, estaduais, regionais e correlação estatística."""
    # 1. Série histórica anual
    hist = (
        df_rural_pub.groupby(['ANO_REFERENCIA', 'INATIVA'])
        .size()
        .unstack(fill_value=0)
        .rename(columns={0: 'ativas', 1: 'inativas'})
        .reset_index()
        .sort_values('ANO_REFERENCIA')
    )
    hist['total'] = hist['ativas'] + hist['inativas']
    hist['pct_ativas'] = (hist['ativas'] / hist['total'] * 100).round(2)
    hist['pct_inativas'] = (hist['inativas'] / hist['total'] * 100).round(2)
    hist['delta_total'] = hist['total'].diff().fillna(0).astype(int)
    hist['delta_ativas'] = hist['ativas'].diff().fillna(0).astype(int)
    hist['delta_inativas'] = hist['inativas'].diff().fillna(0).astype(int)
    hist = hist.rename(columns={'ANO_REFERENCIA': 'ano'})

    # 2. Balanço estadual 2016 vs 2025
    ano_ini, ano_fim = int(hist['ano'].min()), int(hist['ano'].max())
    c_ini = df_rural_pub[df_rural_pub['ANO_REFERENCIA'] == ano_ini]['SG_UF'].value_counts()
    c_fim = df_rural_pub[df_rural_pub['ANO_REFERENCIA'] == ano_fim]['SG_UF'].value_counts()
    comp_uf = pd.DataFrame({'qtd_ini': c_ini, 'qtd_fim': c_fim}).fillna(0).astype(int)
    comp_uf['variacao'] = comp_uf['qtd_fim'] - comp_uf['qtd_ini']
    comp_uf = comp_uf.sort_values('variacao').reset_index().rename(columns={'index': 'uf'})
    comp_uf['rank_perda'] = np.arange(1, len(comp_uf) + 1)
    comp_uf['estado'] = comp_uf['uf'].map(NOMES_UF).fillna(comp_uf['uf'])
    comp_uf['regiao'] = comp_uf['uf'].map(MAPA_REGIOES).fillna('Outra')
    comp_uf['status'] = np.where(comp_uf['variacao'] < 0, 'Redução Líquida', 'Ganho / Preservação')

    # 3. Correlação Ponto-Bisserial (Matrículas vs Inatividade no ano-base)
    df_base = df_rural_pub[df_rural_pub['ANO_REFERENCIA'] == ano_ini].copy()
    if 'QT_MAT_BAS' in df_base.columns:
        mat = df_base['QT_MAT_BAS'].fillna(0)
        corr, p_val = pointbiserialr(df_base['INATIVA'], mat)
    else:
        corr, p_val = np.nan, np.nan

    return {
        'evolucao': hist.to_dict(orient='records'),
        'uf': comp_uf.to_dict(orient='records'),
        'correlacao': {'r_pb': round(float(corr), 4) if not np.isnan(corr) else None,
                       'p_val': float(p_val) if not np.isnan(p_val) else None}
    }


def atualizar_html_com_dados(template_html: str, destino_html: str, payload: dict) -> None:
    """Injeta o JSON atualizado no template HTML autônomo."""
    with open(template_html, 'r', encoding='utf-8') as f:
        html = f.read()

    html = html.replace(
        html[html.index('const EVOLUCAO_DATA ='):html.index('const UF_DATA =')],
        f"const EVOLUCAO_DATA = {json.dumps(payload['evolucao'], ensure_ascii=False)};\n    "
    )
    html = html.replace(
        html[html.index('const UF_DATA ='):html.index('const REGIAO_DATA =')],
        f"const UF_DATA = {json.dumps(payload['uf'], ensure_ascii=False)};\n    "
    )

    with open(destino_html, 'w', encoding='utf-8') as f:
        f.write(html)


if __name__ == '__main__':
    print("Pipeline pronto. Utilize carregar_dados_sqlite('escolasRurais.db') ou carregar_dados_csv('dadosBrutos/').")

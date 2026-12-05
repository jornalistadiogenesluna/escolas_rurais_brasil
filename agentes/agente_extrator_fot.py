# -*- coding: utf-8 -*-
"""
Agente 1 — AgenteExtratorFontOfTruth
-------------------------------------
Responsabilidade:
  - Conectar em modo estritamente SOMENTE LEITURA (mode=ro&immutable=1) ao banco
    `bancoDados/escolasRuraisFiltradas.db` e extrair as 5 views pré-calculadas.
  - Ler os consolidados filtrados de `dadosFiltrados/` e os resultados preliminares
    de `resultados/` sem recalcular, revisar ou alterar nenhum dado.
  - Projetar a malha poligonal local `brazil_states.geojson` em paths SVG leves
    (zero requisições web / zero dependências externas).
  - Emitir `agentes/artefatos/font_of_truth_bundle.json` com manifesto de origem e hashes.
"""

from __future__ import annotations

import csv
import hashlib
import json
import math
import os
import re
import sqlite3
from datetime import datetime
from pathlib import Path
from typing import Any


MAPA_SIGLA_NOME_UF: dict[str, str] = {
    "AC": "Acre",
    "AL": "Alagoas",
    "AP": "Amapá",
    "AM": "Amazonas",
    "BA": "Bahia",
    "CE": "Ceará",
    "DF": "Distrito Federal",
    "ES": "Espírito Santo",
    "GO": "Goiás",
    "MA": "Maranhão",
    "MT": "Mato Grosso",
    "MS": "Mato Grosso do Sul",
    "MG": "Minas Gerais",
    "PA": "Pará",
    "PB": "Paraíba",
    "PR": "Paraná",
    "PE": "Pernambuco",
    "PI": "Piauí",
    "RJ": "Rio de Janeiro",
    "RN": "Rio Grande do Norte",
    "RS": "Rio Grande do Sul",
    "RO": "Rondônia",
    "RR": "Roraima",
    "SC": "Santa Catarina",
    "SP": "São Paulo",
    "SE": "Sergipe",
    "TO": "Tocantins",
}

MAPA_NOME_SIGLA_UF: dict[str, str] = {v: k for k, v in MAPA_SIGLA_NOME_UF.items()}

MAPA_REGIAO_SIGLA: dict[str, str] = {
    "AC": "Norte", "AP": "Norte", "AM": "Norte", "PA": "Norte", "RO": "Norte", "RR": "Norte", "TO": "Norte",
    "AL": "Nordeste", "BA": "Nordeste", "CE": "Nordeste", "MA": "Nordeste", "PB": "Nordeste",
    "PE": "Nordeste", "PI": "Nordeste", "RN": "Nordeste", "SE": "Nordeste",
    "DF": "Centro-Oeste", "GO": "Centro-Oeste", "MT": "Centro-Oeste", "MS": "Centro-Oeste",
    "ES": "Sudeste", "MG": "Sudeste", "RJ": "Sudeste", "SP": "Sudeste",
    "PR": "Sul", "RS": "Sul", "SC": "Sul",
}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _parse_int(val: Any, default: int = 0) -> int:
    if val is None or val == "":
        return default
    return int(float(val))


def _parse_opt_float(val: Any) -> float | None:
    if val is None or val == "":
        return None
    return float(val)


def _parse_opt_int(val: Any) -> int | None:
    if val is None or val == "":
        return None
    return int(float(val))


def _perp_dist(pt: tuple[float, float], a: tuple[float, float], b: tuple[float, float]) -> float:
    ax, ay = a
    bx, by = b
    px, py = pt
    dx, dy = bx - ax, by - ay
    if dx == 0.0 and dy == 0.0:
        return math.hypot(px - ax, py - ay)
    t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)
    t = max(0.0, min(1.0, t))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def douglas_peucker(pts: list[tuple[float, float]], tol: float) -> list[tuple[float, float]]:
    if len(pts) <= 3:
        return pts
    max_d = -1.0
    idx = 0
    for i in range(1, len(pts) - 1):
        d = _perp_dist(pts[i], pts[0], pts[-1])
        if d > max_d:
            max_d = d
            idx = i
    if max_d > tol:
        left = douglas_peucker(pts[: idx + 1], tol)
        right = douglas_peucker(pts[idx:], tol)
        return left[:-1] + right
    return [pts[0], pts[-1]]


def _polygon_area_and_centroid(pts: list[tuple[float, float]]) -> tuple[float, float, float]:
    if len(pts) < 3:
        xs = [p[0] for p in pts] or [0.0]
        ys = [p[1] for p in pts] or [0.0]
        return 0.0, sum(xs) / len(xs), sum(ys) / len(ys)
    area2 = 0.0
    cx = 0.0
    cy = 0.0
    n = len(pts)
    for i in range(n):
        x0, y0 = pts[i]
        x1, y1 = pts[(i + 1) % n]
        cross = x0 * y1 - x1 * y0
        area2 += cross
        cx += (x0 + x1) * cross
        cy += (y0 + y1) * cross
    if abs(area2) < 1e-6:
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        return 0.0, sum(xs) / len(xs), sum(ys) / len(ys)
    area = abs(area2) * 0.5
    return area, cx / (3.0 * area2), cy / (3.0 * area2)


class AgenteExtratorFontOfTruth:
    """Agente 1: Extração fiel, imutável e somente-leitura das fontes de verdade."""

    AGENT_ID = "AgenteExtratorFontOfTruth"
    VERSION = "1.0.0"

    def __init__(self, workspace_root: Path | str):
        self.root = Path(workspace_root).resolve()
        self.db_path = self.root / "bancoDados" / "escolasRuraisFiltradas.db"
        self.filtered_dir = self.root / "dadosFiltrados"
        self.results_dir = self.root / "resultados"
        self.geojson_path = self.root / "brazil_states.geojson"
        self.output_dir = self.root / "agentes" / "artefatos"
        self.output_dir.mkdir(parents=True, exist_ok=True)

    def _connect_readonly(self) -> sqlite3.Connection:
        if not self.db_path.exists():
            raise FileNotFoundError(f"Banco obrigatório ausente: {self.db_path}")
        posix_path = self.db_path.as_posix()
        uri = f"file:{posix_path}?mode=ro&immutable=1"
        return sqlite3.connect(uri, uri=True)

    def extrair_views_sqlite(self) -> dict[str, list[dict[str, Any]]]:
        conn = self._connect_readonly()
        conn.row_factory = sqlite3.Row
        cur = conn.cursor()

        views_esperadas = [
            "vw_EstoqueAnual_NovasEscolasUnicasSemDuplaContagem_Acumulados",
            "vw_analise_geral_ano_uf",
            "vw_comAcumuladoRegional",
            "vw_escolas_rurais_unificada_2016_2025",
            "vw_fluxo_anual_rurais_2016_2025",
            "vw_qt_escolas_rurais_uf_ano",
            "vw_qtd_escolas_sem_acumulado_ano",
            "vw_qtd_tudo_por_ano",
            "vw_variacao_entre_anos_por_uf",
        ]
        cur.execute("SELECT name FROM sqlite_master WHERE type='view'")
        views_disponiveis = {r["name"] for r in cur.fetchall()}
        faltantes = [v for v in views_esperadas if v not in views_disponiveis]
        if faltantes:
            conn.close()
            raise RuntimeError(f"Views esperadas ausentes em escolasRuraisFiltradas.db: {faltantes}")

        resultado: dict[str, list[dict[str, Any]]] = {}
        for view in views_esperadas:
            cur.execute(f'SELECT * FROM "{view}"')
            rows = [dict(r) for r in cur.fetchall()]
            resultado[view] = rows

        conn.close()
        return resultado

    def extrair_dados_filtrados(self) -> dict[str, Any]:
        # 1. resumo_anual_mat_doc_esc.csv
        resumo_path = self.filtered_dir / "resumo_anual_mat_doc_esc.csv"
        resumo_anual: list[dict[str, Any]] = []
        with open(resumo_path, "r", encoding="utf-8") as f:
            for row in csv.DictReader(f, delimiter=";"):
                resumo_anual.append({
                    "ano": _parse_int(row["ano"]),
                    "total_escolas_rurais": _parse_int(row["total_escolas_rurais"]),
                    "escolas_rurais_inativas": _parse_int(row["escolas_rurais_inativas"]),
                    "escolas_rurais_ativas": _parse_int(row["escolas_rurais_ativas"]),
                    "escolas_rurais_paralisadas": _parse_int(row["escolas_rurais_paralisadas"]),
                    "escolas_rurais_extintas": _parse_int(row["escolas_rurais_extintas"]),
                    "escolas_rurais_federais": _parse_int(row["escolas_rurais_federais"]),
                    "escolas_rurais_estaduais": _parse_int(row["escolas_rurais_estaduais"]),
                    "escolas_rurais_municipais": _parse_int(row["escolas_rurais_municipais"]),
                    "escolas_rurais_privadas": _parse_int(row["escolas_rurais_privadas"]),
                    "total_matriculas_rurais": _parse_int(row["total_matriculas_rurais"]),
                    "total_docentes_rurais": _parse_int(row["total_docentes_rurais"]),
                    "diferenca_anual_total": _parse_opt_int(row["diferenca_anual_total"]),
                    "variacao_percentual_total": _parse_opt_float(row["variacao_percentual_total"]),
                    "diferenca_anual_ativas": _parse_opt_int(row["diferenca_anual_ativas"]),
                    "variacao_percentual_ativas": _parse_opt_float(row["variacao_percentual_ativas"]),
                    "diferenca_anual_inativas": _parse_opt_int(row["diferenca_anual_inativas"]),
                    "variacao_percentual_inativas": _parse_opt_float(row["variacao_percentual_inativas"]),
                    "diferenca_anual_matriculas": _parse_opt_int(row["diferenca_anual_matriculas"]),
                    "variacao_percentual_matriculas": _parse_opt_float(row["variacao_percentual_matriculas"]),
                    "diferenca_anual_docentes": _parse_opt_int(row["diferenca_anual_docentes"]),
                    "variacao_percentual_docentes": _parse_opt_float(row["variacao_percentual_docentes"]),
                })

        # 2. totais_por_uf.csv
        totais_path = self.filtered_dir / "totais_por_uf.csv"
        totais_por_uf: list[dict[str, Any]] = []
        with open(totais_path, "r", encoding="utf-8") as f:
            for row in csv.DictReader(f, delimiter=";"):
                no_uf = row["NO_UF"].strip()
                sigla = MAPA_NOME_SIGLA_UF.get(no_uf, "") if no_uf else ""
                regiao = MAPA_REGIAO_SIGLA.get(sigla, "Não Informada") if sigla else "Não Informada"
                totais_por_uf.append({
                    "NO_UF": no_uf or None,
                    "SG_UF": sigla or None,
                    "regiao": regiao,
                    "escolas_unicas_2016_2025": _parse_int(row["escolas_unicas_2016_2025"]),
                    "total_registros_escola_ano": _parse_int(row["total_registros_escola_ano"]),
                    "registros_inativas": _parse_int(row["registros_inativas"]),
                    "registros_ativas": _parse_int(row["registros_ativas"]),
                    "registros_paralisadas": _parse_int(row["registros_paralisadas"]),
                    "registros_extintas": _parse_int(row["registros_extintas"]),
                    "registros_federais": _parse_int(row["registros_federais"]),
                    "registros_estaduais": _parse_int(row["registros_estaduais"]),
                    "registros_municipais": _parse_int(row["registros_municipais"]),
                    "registros_privadas": _parse_int(row["registros_privadas"]),
                    "soma_matriculas_periodo": _parse_int(row["soma_matriculas_periodo"]),
                    "soma_docentes_periodo": _parse_int(row["soma_docentes_periodo"]),
                })

        # 3. municipios_trajetorias_rurais_brasil.csv (4.124 municípios em formato compacto)
        mun_path = self.filtered_dir / "municipios_trajetorias_rurais_brasil.csv"
        municipios_compacto: list[list[Any]] = []
        with open(mun_path, "r", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                municipios_compacto.append([
                    _parse_int(row["CO_MUNICIPIO"]),
                    row["NO_MUNICIPIO"].strip(),
                    row["SG_UF"].strip(),
                    row["NO_UF"].strip(),
                    _parse_int(row["ESCOLAS_UNICAS_INATIVAS"]),
                    _parse_int(row["EXTINTAS_TOTAL"]),
                    _parse_int(row["EXTINTAS_DIRETAS"]),
                    _parse_int(row["PARALISADAS_DEPOIS_EXTINTAS"]),
                    _parse_int(row["VOLTARAM_A_FUNCIONAR"]),
                    _parse_int(row["PERMANECERAM_ATIVAS_2025"]),
                    _parse_int(row["REINCIDIRAM_APOS_REATIVACAO"]),
                    _parse_int(row["PARALISADAS_EM_2025"]),
                    round(float(row["TEMPO_MEDIO_PARALISADA_ANOS"]), 2),
                    _parse_int(row["TEMPO_MAXIMO_ANOS"]),
                    _parse_int(row["FAIXA_1_2_ANOS"]),
                    _parse_int(row["FAIXA_3_5_ANOS"]),
                    _parse_int(row["FAIXA_6_9_ANOS"]),
                    _parse_int(row["FAIXA_10_ANOS"]),
                ])

        return {
            "resumo_anual_mat_doc_esc": resumo_anual,
            "totais_por_uf": totais_por_uf,
            "municipios_trajetorias": municipios_compacto,
            "municipios_colunas": [
                "CO_MUNICIPIO", "NO_MUNICIPIO", "SG_UF", "NO_UF",
                "ESCOLAS_UNICAS_INATIVAS", "EXTINTAS_TOTAL", "EXTINTAS_DIRETAS",
                "PARALISADAS_DEPOIS_EXTINTAS", "VOLTARAM_A_FUNCIONAR",
                "PERMANECERAM_ATIVAS_2025", "REINCIDIRAM_APOS_REATIVACAO",
                "PARALISADAS_EM_2025", "TEMPO_MEDIO_PARALISADA_ANOS",
                "TEMPO_MAXIMO_ANOS", "FAIXA_1_2_ANOS", "FAIXA_3_5_ANOS",
                "FAIXA_6_9_ANOS", "FAIXA_10_ANOS",
            ],
        }

    def extrair_resultados_preliminares(self) -> dict[str, Any]:
        # 1. dashboard_escolas_rurais_inativas.html -> RAW_DATA
        inat_html = self.results_dir / "dashboard_escolas_rurais_inativas.html"
        with open(inat_html, "r", encoding="utf-8") as f:
            txt_inat = f.read()
        m = re.search(r"const RAW_DATA = (\{.*?\});\r?\n", txt_inat)
        if not m:
            raise RuntimeError("Não foi possível extrair RAW_DATA de resultados/dashboard_escolas_rurais_inativas.html")
        raw_inat = json.loads(m.group(1))

        # 2. dashboard_diagnostico_escolas.html -> contexto estrutural do painel completo
        diag_html = self.results_dir / "dashboard_diagnostico_escolas.html"
        with open(diag_html, "r", encoding="utf-8") as f:
            txt_diag = f.read()
        m_diag = re.search(r"const D=(\{.*?\});\r?\n", txt_diag)
        diag_context = {}
        if m_diag:
            d_obj = json.loads(m_diag.group(1))
            meta = d_obj.get("metadata", {})
            annual = d_obj.get("annual", [])
            diag_context = {
                "panel_rows": meta.get("panel_rows"),
                "unique_entities_period": meta.get("unique_entities_period"),
                "entities_10_years": meta.get("entities_10_years"),
                "rural_code2_delta": meta.get("rural_code2_delta"),
                "rural_code2_delta_pct": meta.get("rural_code2_delta_pct"),
                "rural_code2_share_delta_pp": meta.get("rural_code2_share_delta_pp"),
                "rural_share_2016_pct": annual[0].get("loc2_share") if annual else None,
                "rural_share_2025_pct": annual[-1].get("loc2_share") if annual else None,
                "total_brasil_2016": annual[0].get("total") if annual else None,
                "total_brasil_2025": annual[-1].get("total") if annual else None,
            }

        return {
            "longitudinal_inativas": {
                "by_regiao_year": raw_inat["by_regiao_year"],
                "by_dep_year": raw_inat["by_dep_year"],
                "transitions": raw_inat["transitions"],
                "traj_counts": raw_inat["traj_counts"],
                "traj_by_uf": raw_inat["traj_by_uf"],
                "samples": raw_inat["samples"],
            },
            "diagnostico_estrutural": diag_context,
        }

    def construir_malha_svg_brasil(self) -> dict[str, Any]:
        """Converte o GeoJSON local em paths SVG simplificados (zero web)."""
        with open(self.geojson_path, "r", encoding="latin-1") as f:
            geo = json.load(f)

        # Projeção equiretangular centrada no Brasil com correção de cosseno (-14°)
        lon_min, lon_max = -74.2, -34.2
        lat_min, lat_max = -34.0, 5.5
        cos_lat = math.cos(math.radians(-14.0))
        width, height = 600.0, 580.0
        pad = 16.0

        span_x = (lon_max - lon_min) * cos_lat
        span_y = lat_max - lat_min
        scale = min((width - 2 * pad) / span_x, (height - 2 * pad) / span_y)
        off_x = (width - span_x * scale) * 0.5
        off_y = (height - span_y * scale) * 0.5

        def project(lon: float, lat: float) -> tuple[float, float]:
            x = off_x + (lon - lon_min) * cos_lat * scale
            y = off_y + (lat_max - lat) * scale
            return (x, y)

        # Ajustes finos de posição de sigla para estados pequenos litorâneos / DF / GO
        label_offsets: dict[str, tuple[float, float]] = {
            "DF": (3.0, -3.0),
            "GO": (-10.0, 12.0),
            "SE": (14.0, 4.0),
            "AL": (16.0, 4.0),
            "PE": (18.0, -2.0),
            "PB": (18.0, -1.0),
            "RN": (14.0, -6.0),
            "ES": (14.0, 2.0),
            "RJ": (16.0, 9.0),
        }

        states_svg: list[dict[str, Any]] = []
        for feat in geo["features"]:
            props = feat["properties"]
            uf = props["UF_05"].strip()
            nome = MAPA_SIGLA_NOME_UF.get(uf, props.get("NOME_UF", uf))
            regiao = MAPA_REGIAO_SIGLA.get(uf, props.get("REGIAO", ""))
            geom = feat["geometry"]

            raw_polys: list[list[list[list[float]]]] = (
                [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
            )

            ring_entries: list[tuple[float, list[tuple[float, float]], list[list[tuple[float, float]]]]] = []
            for poly in raw_polys:
                outer_proj = [project(lon, lat) for lon, lat in poly[0]]
                area, cx, cy = _polygon_area_and_centroid(outer_proj)
                holes_proj = [[project(lon, lat) for lon, lat in h] for h in poly[1:]]
                ring_entries.append((area, outer_proj, holes_proj))

            # Ordena polígonos por área decrescente; mantém o principal + ilhas relevantes (>= 12 px^2)
            ring_entries.sort(key=lambda item: item[0], reverse=True)
            max_area = ring_entries[0][0] if ring_entries else 0.0
            tol = 0.35 if max_area < 350.0 else 0.75

            path_parts: list[str] = []
            main_cx, main_cy = 0.0, 0.0
            for idx, (area, outer_proj, holes_proj) in enumerate(ring_entries):
                if idx > 0 and area < 14.0:
                    continue
                simp_outer = douglas_peucker(outer_proj, tol)
                if len(simp_outer) < 3:
                    simp_outer = outer_proj[:: max(1, len(outer_proj) // 8)]
                if idx == 0:
                    _, main_cx, main_cy = _polygon_area_and_centroid(outer_proj)
                coords_str = " ".join(
                    f"{'M' if i == 0 else 'L'}{p[0]:.1f},{p[1]:.1f}" for i, p in enumerate(simp_outer)
                ) + "Z"
                path_parts.append(coords_str)
                for hole in holes_proj:
                    h_area, _, _ = _polygon_area_and_centroid(hole)
                    if h_area >= 18.0:
                        simp_h = douglas_peucker(hole, tol)
                        if len(simp_h) >= 3:
                            path_parts.append(
                                " ".join(f"{'M' if i == 0 else 'L'}{p[0]:.1f},{p[1]:.1f}" for i, p in enumerate(simp_h)) + "Z"
                            )

            dx, dy = label_offsets.get(uf, (0.0, 0.0))
            states_svg.append({
                "uf": uf,
                "nome": nome,
                "regiao": regiao,
                "d": "".join(path_parts),
                "lx": round(main_cx + dx, 1),
                "ly": round(main_cy + dy, 1),
                "hasLeader": uf in label_offsets and uf not in ("DF", "GO"),
                "cx": round(main_cx, 1),
                "cy": round(main_cy, 1),
            })

        states_svg.sort(key=lambda s: s["uf"])
        return {
            "viewBox": f"0 0 {int(width)} {int(height)}",
            "states": states_svg,
        }

    def extrair_todas_escolas_inativas(self) -> Path:
        """Extrai todas as 50.960 escolas únicas inativas (2016–2025) diretamente do SQLite READ_ONLY."""
        conn = self._connect_readonly()
        schools: dict[int, list[Any]] = {}
        for ano in range(2016, 2026):
            for cod, nome, mun, uf, dep, sit in conn.execute(
                f"SELECT CO_ENTIDADE, NO_ENTIDADE, NO_MUNICIPIO, SG_UF, TP_DEPENDENCIA, TP_SITUACAO_FUNCIONAMENTO "
                f"FROM escolasRurais{ano} WHERE TP_SITUACAO_FUNCIONAMENTO IN (2,3,4)"
            ):
                s = schools.get(cod)
                if s is None:
                    schools[cod] = [cod, nome or "", mun or "", uf or "", dep or 3, [(ano, sit)]]
                else:
                    if nome:
                        s[1] = nome
                    s[5].append((ano, sit))
        conn.close()

        traj_labels = [
            "Reativada temporariamente (hiato) e reinativada",
            "Deixou de constar após Paralisada (provável reativação)",
            "Permanece Paralisada até 2025",
            "Permanece inativa até 2025 (Paralisada -> Extinta)",
            "Deixou de constar após Extinta (baixa definitiva / reativação rara)",
            "Permanece Extinta até 2025",
        ]
        dep_labels = {1: "Federal", 2: "Estadual", 3: "Municipal", 4: "Privada"}
        sit_labels = {2: "Paralisada", 3: "Extinta", 4: "Extinta"}

        compact_rows: list[list[Any]] = []
        for cod in sorted(schools.keys()):
            _, nome, mun, uf, dep, seq = schools[cod]
            anos = [a for a, _ in seq]
            has_gap = any(anos[i + 1] - anos[i] > 1 for i in range(len(anos) - 1))
            last_ano, last_sit = seq[-1]
            has_par = any(s == 2 for _, s in seq)
            has_ext = any(s in (3, 4) for _, s in seq)

            if has_gap:
                t_idx = 0
            elif last_ano < 2025:
                t_idx = 1 if last_sit == 2 else 4
            else:
                if last_sit == 2:
                    t_idx = 2
                elif has_par and has_ext:
                    t_idx = 3
                else:
                    t_idx = 5

            hist = " → ".join(f"{a}:{sit_labels.get(s, 'Inativa')}" for a, s in seq)
            compact_rows.append([cod, nome, mun, uf, int(dep), t_idx, hist])

        out_file = self.output_dir / "escolas_trajetorias_50960.json"
        out_file.write_text(
            json.dumps({"traj_labels": traj_labels, "dep_labels": dep_labels, "rows": compact_rows}, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        return out_file

    def executar(self) -> Path:
        views = self.extrair_views_sqlite()
        filtrados = self.extrair_dados_filtrados()
        preliminares = self.extrair_resultados_preliminares()
        mapa_svg = self.construir_malha_svg_brasil()
        self.extrair_todas_escolas_inativas()

        # Enriquece vw_analise_geral_ano_uf com SG_UF e regiao apenas para chaveamento de UI (mantendo os números intactos)
        analise_uf_ano = []
        for row in views["vw_analise_geral_ano_uf"]:
            no_uf = row["NO_UF"]
            sigla = MAPA_NOME_SIGLA_UF.get(no_uf, "") if no_uf else ""
            regiao = MAPA_REGIAO_SIGLA.get(sigla, "Não Informada") if sigla else "Não Informada"
            analise_uf_ano.append({
                **row,
                "SG_UF": sigla or None,
                "regiao": regiao,
            })

        # Enriquece views por SG_UF com NO_UF e regiao para cruzamento limpo na UI
        def _enriquecer_uf_sigla(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
            out = []
            for r in rows:
                sg = r.get("SG_UF")
                out.append({
                    **r,
                    "NO_UF": MAPA_SIGLA_NOME_UF.get(sg, sg) if sg else None,
                    "regiao": MAPA_REGIAO_SIGLA.get(sg, "Brasil" if sg == "BRASIL" else "Não Informada") if sg else "Não Informada",
                })
            return out

        fontes_manifesto = [
            {
                "camada": "SQLite Views (READ_ONLY)",
                "arquivo": "bancoDados/escolasRuraisFiltradas.db",
                "sha256": sha256_file(self.db_path),
                "objetos": list(views.keys()),
            },
            {
                "camada": "Dados Filtrados CSV",
                "arquivo": "dadosFiltrados/resumo_anual_mat_doc_esc.csv",
                "sha256": sha256_file(self.filtered_dir / "resumo_anual_mat_doc_esc.csv"),
                "registros": len(filtrados["resumo_anual_mat_doc_esc"]),
            },
            {
                "camada": "Dados Filtrados CSV",
                "arquivo": "dadosFiltrados/totais_por_uf.csv",
                "sha256": sha256_file(self.filtered_dir / "totais_por_uf.csv"),
                "registros": len(filtrados["totais_por_uf"]),
            },
            {
                "camada": "Dados Filtrados CSV",
                "arquivo": "dadosFiltrados/municipios_trajetorias_rurais_brasil.csv",
                "sha256": sha256_file(self.filtered_dir / "municipios_trajetorias_rurais_brasil.csv"),
                "registros": len(filtrados["municipios_trajetorias"]),
            },
            {
                "camada": "Resultados Preliminares",
                "arquivo": "resultados/dashboard_escolas_rurais_inativas.html",
                "sha256": sha256_file(self.results_dir / "dashboard_escolas_rurais_inativas.html"),
                "objetos": ["transitions", "traj_counts", "traj_by_uf", "by_dep_year", "by_regiao_year", "samples"],
            },
            {
                "camada": "Resultados Preliminares",
                "arquivo": "resultados/dashboard_diagnostico_escolas.html",
                "sha256": sha256_file(self.results_dir / "dashboard_diagnostico_escolas.html"),
                "objetos": ["diagnostico_estrutural"],
            },
            {
                "camada": "Geometria Local (Sem Web)",
                "arquivo": "brazil_states.geojson",
                "sha256": sha256_file(self.geojson_path),
                "registros": len(mapa_svg["states"]),
            },
        ]

        bundle = {
            "metadata": {
                "agent": self.AGENT_ID,
                "version": self.VERSION,
                "generated_at": datetime.now().isoformat(timespec="seconds"),
                "policy": {
                    "font_of_truth_only": True,
                    "read_only_originals": True,
                    "zero_web_sources": True,
                    "zero_new_analysis": True,
                },
                "uf_meta": [
                    {"uf": sg, "nome": nm, "regiao": MAPA_REGIAO_SIGLA[sg]}
                    for sg, nm in sorted(MAPA_SIGLA_NOME_UF.items(), key=lambda x: x[1])
                ],
                "manifesto": fontes_manifesto,
            },
            "views": {
                "vw_EstoqueAnual_NovasEscolasUnicasSemDuplaContagem_Acumulados": views["vw_EstoqueAnual_NovasEscolasUnicasSemDuplaContagem_Acumulados"],
                "vw_analise_geral_ano_uf": analise_uf_ano,
                "vw_comAcumuladoRegional": _enriquecer_uf_sigla(views["vw_comAcumuladoRegional"]),
                "vw_escolas_rurais_unificada_2016_2025": views["vw_escolas_rurais_unificada_2016_2025"],
                "vw_fluxo_anual_rurais_2016_2025": views["vw_fluxo_anual_rurais_2016_2025"],
                "vw_qt_escolas_rurais_uf_ano": _enriquecer_uf_sigla(views["vw_qt_escolas_rurais_uf_ano"]),
                "vw_qtd_escolas_sem_acumulado_ano": _enriquecer_uf_sigla(views["vw_qtd_escolas_sem_acumulado_ano"]),
                "vw_qtd_tudo_por_ano": views["vw_qtd_tudo_por_ano"],
                "vw_variacao_entre_anos_por_uf": _enriquecer_uf_sigla(views["vw_variacao_entre_anos_por_uf"]),
            },
            "dados_filtrados": filtrados,
            "resultados_preliminares": preliminares,
            "mapa_svg_brasil": mapa_svg,
        }

        out_path = self.output_dir / "font_of_truth_bundle.json"
        with open(out_path, "w", encoding="utf-8") as f:
            json.dump(bundle, f, ensure_ascii=False, separators=(",", ":"))
        return out_path


if __name__ == "__main__":
    agente = AgenteExtratorFontOfTruth(Path(__file__).resolve().parent.parent)
    out = agente.executar()
    print(f"[{agente.AGENT_ID}] Bundle FONT_OF_TRUTH gerado em: {out} ({out.stat().st_size:,} bytes)")

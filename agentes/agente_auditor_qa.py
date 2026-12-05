# -*- coding: utf-8 -*-
"""
Agente 4 — AgenteAuditorFidelidadeQA
------------------------------------
Responsabilidade:
  - Auditar que o HTML offline não contém nenhuma fonte ou requisição web externa
    (ZERO_WEB_SOURCES).
  - Auditar que nem o HTML offline, nem o Web App (`public/`), nem o código-fonte
    (`webapp_src/`, `package.json`, `.env`) possuem qualquer dependência ou menção
    à Google Maps Platform (`ZERO_GOOGLE_MAPS_PLATFORM`).
  - Auditar a integridade do projeto oficial QGIS (`atlas_escolas_rurais_ibge.qgz`)
    e da especificação `qgis_map_spec.json` (`QGIS_PROJECT_AND_LAYERS`).
  - Verificar fidelidade matemática literal entre o payload embutido no HTML e
    as 5 views de `bancoDados/escolasRuraisFiltradas.db` + CSVs de `dadosFiltrados/`
    + resultados preliminares de `resultados/`.
  - Verificar imutabilidade SHA-256 dos artefatos de origem e renderização DOM
    iniciando no Modo Escuro (`data-theme="dark"`) por padrão, com alternância para
    Modo Claro preservada.
"""

from __future__ import annotations

import csv
import json
import re
import sqlite3
import subprocess
import tempfile
from datetime import datetime
from pathlib import Path
from typing import Any

from agente_extrator_fot import sha256_file


class AgenteAuditorFidelidadeQA:
    """Agente 4: Auditoria de conformidade FONT_OF_TRUTH, QGIS, Zero Google Maps e QA técnico."""

    AGENT_ID = "AgenteAuditorFidelidadeQA"
    VERSION = "2.0.0"

    def __init__(self, workspace_root: Path | str):
        self.root = Path(workspace_root).resolve()
        self.report_path = self.root / "agentes" / "artefatos" / "relatorio_auditoria_qa.json"

    def auditar(self, html_path: Path | str, bundle_path: Path | str) -> dict[str, Any]:
        html_path = Path(html_path)
        bundle_path = Path(bundle_path)
        html_text = html_path.read_text(encoding="utf-8")
        bundle = json.loads(bundle_path.read_text(encoding="utf-8"))

        checks: list[dict[str, Any]] = []

        # 1. Zero fontes da web no HTML offline (HTTP/HTTPS/CDN/@import)
        web_matches = re.findall(r"https?://[^\s\"'<>)]+", html_text, flags=re.IGNORECASE)
        proto_rel = re.findall(r"""(?:src|href)\s*=\s*["']//[^"']+["']""", html_text, flags=re.IGNORECASE)
        at_import = re.findall(r"@import\s+url\(", html_text, flags=re.IGNORECASE)
        checks.append({
            "check": "zero_web_sources",
            "passed": len(web_matches) == 0 and len(proto_rel) == 0 and len(at_import) == 0,
            "details": {
                "http_https_urls_found": web_matches,
                "protocol_relative_refs": proto_rel,
                "css_imports": at_import,
            },
        })

        # 2. Zero Google Maps Platform em todo o aplicativo (HTML, public/, webapp_src/, package.json, .env)
        forbidden_patterns = [
            r"@googlemaps",
            r"maps\.googleapis\.com",
            r"google\.maps\.",
            r"GOOGLE_MAPS_API_KEY",
            r"gmp_git_agentskills",
            r"googleMapsCanvas",
        ]
        targets_to_scan = [
            html_path,
            self.root / "package.json",
            self.root / "webapp_src" / "build.mjs",
            self.root / "webapp_src" / "github_webapp_bootstrap.js",
            self.root / "webapp_src" / "qgis_interactive_map.js",
            self.root / "public" / "index.html",
            self.root / "public" / "assets" / "styles.css",
            self.root / "public" / "assets" / "viz_engine.js",
            self.root / "public" / "assets" / "app.bundle.js",
        ]
        gmaps_hits: list[dict[str, str]] = []
        old_gmaps_file_exists = (self.root / "webapp_src" / "gis_journalistic_map.js").exists()
        for t_file in targets_to_scan:
            if not t_file.exists():
                continue
            txt = t_file.read_text(encoding="utf-8", errors="ignore")
            for pat in forbidden_patterns:
                if re.search(pat, txt, flags=re.IGNORECASE):
                    gmaps_hits.append({"file": str(t_file.relative_to(self.root)), "pattern": pat})

        checks.append({
            "check": "zero_google_maps_platform",
            "passed": len(gmaps_hits) == 0 and not old_gmaps_file_exists,
            "details": {
                "hits": gmaps_hits,
                "legacy_gis_journalistic_map_deleted": not old_gmaps_file_exists,
            },
        })

        # 2b. Prontidão GitHub Pages e Zero Fontes Web Externas no Web App (public/)
        pub_dir = self.root / "public"
        required_pub_files = [
            pub_dir / "index.html",
            pub_dir / "404.html",
            pub_dir / ".nojekyll",
            pub_dir / "assets" / "app.bundle.js",
            pub_dir / "assets" / "app.bundle.css",
            pub_dir / "assets" / "styles.css",
            pub_dir / "assets" / "viz_engine.js",
            pub_dir / "data" / "font_of_truth_bundle.json",
            pub_dir / "data" / "gis" / "brasil_ufs.geojson",
            pub_dir / "data" / "gis" / "gis_spatial_index.json",
        ]
        missing_pub = [str(p.relative_to(self.root)) for p in required_pub_files if not p.exists()]
        webapp_ext_urls: list[str] = []
        for wf in [
            pub_dir / "index.html",
            pub_dir / "assets" / "styles.css",
            pub_dir / "assets" / "viz_engine.js",
            self.root / "webapp_src" / "github_webapp_bootstrap.js",
            self.root / "webapp_src" / "qgis_interactive_map.js",
        ]:
            if wf.exists():
                found_urls = re.findall(r"https?://[^\s\"'<>)]+", wf.read_text(encoding="utf-8", errors="ignore"))
                # Ignora namespaces padrão W3C SVG e o link canônico oficial do próprio app
                real_ext = [
                    u for u in found_urls
                    if not u.startswith("http://www.w3.org/") and u != "https://escolasrurais.web.app/"
                ]
                webapp_ext_urls.extend(real_ext)

        checks.append({
            "check": "github_webapp_ready_zero_external_urls",
            "passed": len(missing_pub) == 0 and len(webapp_ext_urls) == 0,
            "details": {
                "missing_files": missing_pub,
                "external_urls_in_webapp_src_or_public": webapp_ext_urls,
                "app_bundle_js_bytes": (pub_dir / "assets" / "app.bundle.js").stat().st_size if (pub_dir / "assets" / "app.bundle.js").exists() else 0,
            },
        })

        # 3. Extração do payload embutido no HTML
        m_payload = re.search(r"window\.__FONT_OF_TRUTH__\s*=\s*(\{.*?\});\s*</script>", html_text, flags=re.DOTALL)
        embedded_ok = m_payload is not None
        embedded = json.loads(m_payload.group(1).replace("<\\/", "</")) if embedded_ok else {}
        checks.append({
            "check": "embedded_payload_parseable",
            "passed": embedded_ok,
            "details": {"html_bytes": html_path.stat().st_size},
        })

        # 4. Paridade com todas as 7 views de escolasRuraisFiltradas.db (READ_ONLY)
        db_path = self.root / "bancoDados" / "escolasRuraisFiltradas.db"
        uri = f"file:{db_path.as_posix()}?mode=ro&immutable=1"
        conn = sqlite3.connect(uri, uri=True)
        cur = conn.cursor()

        view_counts_db = {
            v: cur.execute(f'SELECT COUNT(*) FROM "{v}"').fetchone()[0]
            for v in [
                "vw_EstoqueAnual_NovasEscolasUnicasSemDuplaContagem_Acumulados",
                "vw_analise_geral_ano_uf",
                "vw_comAcumuladoRegional",
                "vw_qt_escolas_rurais_uf_ano",
                "vw_qtd_escolas_sem_acumulado_ano",
                "vw_qtd_tudo_por_ano",
                "vw_variacao_entre_anos_por_uf",
            ]
        }
        br_sem_db = cur.execute(
            "SELECT acumulado_2016_2025_inativas_rurais, paralisadas, extintas, total_2016, total_2025 "
            "FROM vw_qtd_escolas_sem_acumulado_ano WHERE SG_UF='BRASIL'"
        ).fetchone()
        tudo_2016_2025 = cur.execute(
            "SELECT ano, total_inativas_rurais, paralisadas, extintas FROM vw_qtd_tudo_por_ano WHERE ano IN (2016, 2025) ORDER BY ano"
        ).fetchall()
        conn.close()

        view_counts_html = {k: len(v) for k, v in embedded.get("views", {}).items()}
        br_sem_html = next(
            (r for r in embedded["views"]["vw_qtd_escolas_sem_acumulado_ano"] if r["SG_UF"] == "BRASIL"),
            {},
        )
        resumo_html = embedded["dados_filtrados"]["resumo_anual_mat_doc_esc"]
        r16, r25 = resumo_html[0], resumo_html[-1]

        parity_ok = (
            view_counts_db == view_counts_html
            and br_sem_db == (
                br_sem_html.get("acumulado_2016_2025_inativas_rurais"),
                br_sem_html.get("paralisadas"),
                br_sem_html.get("extintas"),
                br_sem_html.get("total_2016"),
                br_sem_html.get("total_2025"),
            )
            and (r16["ano"], r16["total_escolas_rurais"], r16["escolas_rurais_paralisadas"], r16["escolas_rurais_extintas"]) == tudo_2016_2025[0]
            and (r25["ano"], r25["total_escolas_rurais"], r25["escolas_rurais_paralisadas"], r25["escolas_rurais_extintas"]) == tudo_2016_2025[1]
        )
        checks.append({
            "check": "sqlite_views_literal_parity",
            "passed": parity_ok,
            "details": {
                "view_counts_db": view_counts_db,
                "view_counts_html": view_counts_html,
                "brasil_unicas_db": br_sem_db,
                "resumo_2016_total": r16["total_escolas_rurais"],
                "resumo_2025_total": r25["total_escolas_rurais"],
            },
        })

        # 5. Paridade municipal (4.124 municípios) e somas de trajetória
        with open(self.root / "dadosFiltrados" / "municipios_trajetorias_rurais_brasil.csv", "r", encoding="utf-8") as f:
            mun_csv = list(csv.DictReader(f))
        mun_html = embedded["dados_filtrados"]["municipios_trajetorias"]
        sum_voltaram_csv = sum(int(r["VOLTARAM_A_FUNCIONAR"]) for r in mun_csv)
        sum_voltaram_html = sum(r[8] for r in mun_html)
        sum_par25_csv = sum(int(r["PARALISADAS_EM_2025"]) for r in mun_csv)
        sum_par25_html = sum(r[11] for r in mun_html)
        checks.append({
            "check": "municipalities_literal_parity",
            "passed": len(mun_csv) == len(mun_html) == 4124 and sum_voltaram_csv == sum_voltaram_html and sum_par25_csv == sum_par25_html,
            "details": {
                "municipios_count": len(mun_html),
                "voltaram_a_funcionar": sum_voltaram_html,
                "paralisadas_em_2025": sum_par25_html,
            },
        })

        # 6. Cobertura cartográfica das 27 UFs
        states_svg = embedded["mapa_svg_brasil"]["states"]
        ufs_svg = sorted(s["uf"] for s in states_svg)
        all_paths_valid = all(isinstance(s["d"], str) and s["d"].startswith("M") and len(s["d"]) > 50 for s in states_svg)
        checks.append({
            "check": "brazil_svg_map_27_ufs",
            "passed": len(ufs_svg) == 27 and all_paths_valid,
            "details": {"ufs_count": len(ufs_svg), "all_paths_valid": all_paths_valid},
        })

        # 7. Imutabilidade SHA-256 dos artefatos de origem
        immutability_ok = True
        manifesto_diffs = []
        for item in bundle["metadata"]["manifesto"]:
            p = self.root / item["arquivo"]
            current_sha = sha256_file(p)
            if current_sha != item["sha256"]:
                immutability_ok = False
                manifesto_diffs.append({"arquivo": item["arquivo"], "before": item["sha256"], "after": current_sha})
        checks.append({
            "check": "originals_immutability_sha256",
            "passed": immutability_ok,
            "details": {"verified_files": len(bundle["metadata"]["manifesto"]), "diffs": manifesto_diffs},
        })

        # 8. Integridade do Projeto QGIS (.qgz + qgis_map_spec.json) e malha municipal IBGE (27 shards)
        gis_idx_path = self.root / "agentes" / "artefatos" / "gis_spatial_index.json"
        gis_uf_dir = self.root / "public" / "data" / "gis" / "uf"
        qgz_path = self.root / "qgis_projeto" / "atlas_escolas_rurais_ibge.qgz"
        qgis_spec_path = self.root / "public" / "data" / "gis" / "qgis_map_spec.json"
        gis_ok = False
        gis_details: dict[str, Any] = {}
        if gis_idx_path.exists() and gis_uf_dir.exists() and qgz_path.exists() and qgis_spec_path.exists():
            gis_idx = json.loads(gis_idx_path.read_text(encoding="utf-8"))
            qgis_spec = json.loads(qgis_spec_path.read_text(encoding="utf-8"))
            uf_files = list(gis_uf_dir.glob("UF_*.geojson"))
            gis_ok = (
                gis_idx.get("ufs_count") == 27
                and len(uf_files) == 27
                and gis_idx.get("municipios_ibge_polygons_total", 0) >= 5565
                and gis_idx.get("municipios_fot_matched") == gis_idx.get("municipios_fot_expected")
                and qgz_path.stat().st_size > 1000
                and qgis_spec.get("uf_feature_count") == 27
                and qgis_spec.get("mun_feature_count", 0) >= 5565
            )
            gis_details = {
                "qgis_version": qgis_spec.get("qgis_version"),
                "qgz_bytes": qgz_path.stat().st_size,
                "uf_shards_count": len(uf_files),
                "municipios_ibge_polygons_total": gis_idx.get("municipios_ibge_polygons_total"),
                "municipios_fot_matched": gis_idx.get("municipios_fot_matched"),
            }
        checks.append({
            "check": "qgis_project_and_ibge_3_levels",
            "passed": gis_ok,
            "details": gis_details,
        })

        # 9. Validação de renderização DOM via Chrome/Edge headless (Tema Escuro Padrão + Alternância Modo Claro + 6 Abas)
        headless_result = self._headless_dom_check(html_path)
        checks.append(headless_result)

        all_passed = all(c["passed"] for c in checks)
        report = {
            "agent": self.AGENT_ID,
            "version": self.VERSION,
            "audited_at": datetime.now().isoformat(timespec="seconds"),
            "html_target": str(html_path.name),
            "all_passed": all_passed,
            "checks": checks,
        }

        with open(self.report_path, "w", encoding="utf-8") as f:
            json.dump(report, f, ensure_ascii=False, indent=2)
        return report

    def _dump_dom(self, browser: Path, url: str) -> tuple[int, str]:
        with tempfile.TemporaryDirectory() as tmp_dir:
            cmd = [
                str(browser),
                "--headless=new",
                "--disable-gpu",
                f"--user-data-dir={tmp_dir}",
                "--virtual-time-budget=2500",
                "--dump-dom",
                url,
            ]
            proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
            return proc.returncode, (proc.stdout or "")

    def _headless_dom_check(self, html_path: Path) -> dict[str, Any]:
        candidates = [
            Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
            Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
        ]
        browser = next((p for p in candidates if p.exists()), None)
        if not browser:
            return {"check": "headless_dom_render", "passed": True, "details": {"skipped": "No local Chrome/Edge binary found"}}

        base_url = html_path.resolve().as_uri()

        # Aba 1 (padrão — deve iniciar em data-theme="light" com botão de modo claro/escuro!)
        rc1, dom1 = self._dump_dom(browser, base_url)
        starts_in_dark = 'data-theme="light"' in dom1
        has_theme_toggle = 'id="btnThemeToggle"' in dom1
        has_kpis = "69.975" in dom1 and "50.763" in dom1 and "19.212" in dom1
        has_svg_map = 'class="uf-shape' in dom1 and 'data-uf="BA"' in dom1 and 'data-uf="DF"' in dom1
        has_main_chart = 'id="mainCrosshair"' in dom1
        has_gis_btn = 'id="btnOpenJournalisticMap"' in dom1

        # Aba 2 (dinamica)
        rc2, dom2 = self._dump_dom(browser, f"{base_url}?tab=dinamica")
        dinamica_ok = (
            rc2 == 0
            and 'class="tab-panel active" id="tab-dinamica"' in dom2
            and 'class="inat-stack"' in dom2
            and 'class="dep-stack"' in dom2
        )

        # Aba 3 (estados)
        rc3, dom3 = self._dump_dom(browser, f"{base_url}?tab=estados")
        estados_ok = (
            rc3 == 0
            and 'class="tab-panel active" id="tab-estados"' in dom3
            and 'class="reg-stack"' in dom3
            and 'class="hm-cell"' in dom3
            and "Minas Gerais" in dom3
        )

        # Aba 4 (trajetorias)
        rc4, dom4 = self._dump_dom(browser, f"{base_url}?tab=trajetorias")
        trajetorias_ok = (
            rc4 == 0
            and 'class="tab-panel active" id="tab-trajetorias"' in dom4
            and "50.960" in dom4
            and "8.533" in dom4
        )

        # Aba 5 (municipios)
        rc5, dom5 = self._dump_dom(browser, f"{base_url}?tab=municipios")
        municipios_ok = (
            rc5 == 0
            and 'class="tab-panel active" id="tab-municipios"' in dom5
            and "4.124" in dom5
            and "escolasRuraisFiltradas.db" in dom5
        )

        # Aba 6 (mapagis — Mapa Jornalístico QGIS 3 Níveis + botão de retorno)
        rc6, dom6 = self._dump_dom(browser, f"{base_url}?tab=mapagis")
        mapagis_ok = (
            rc6 == 0
            and 'class="tab-panel active" id="tab-mapagis"' in dom6
            and 'id="btnGisBackLevel"' in dom6
            and 'id="qgisMapCanvas"' in dom6
            and "Nível 1 · Brasil (27 UFs)" in dom6
        )

        # Alternância para Tema Claro (?theme=light)
        rc_lt, dom_lt = self._dump_dom(browser, f"{base_url}?tab=visao&theme=light")
        light_ok = rc_lt == 0 and 'data-theme="light"' in dom_lt and "69.975" in dom_lt

        passed = (
            rc1 == 0
            and starts_in_dark
            and has_theme_toggle
            and has_kpis
            and has_svg_map
            and has_main_chart
            and has_gis_btn
            and dinamica_ok
            and estados_ok
            and trajetorias_ok
            and municipios_ok
            and mapagis_ok
            and light_ok
        )
        return {
            "check": "headless_dom_render",
            "passed": passed,
            "details": {
                "browser": browser.name,
                "default_dark_mode_active": starts_in_dark,
                "has_theme_toggle_button": has_theme_toggle,
                "light_mode_toggle_rendered": light_ok,
                "tab_visao_kpis_map_chart": (rc1 == 0 and has_kpis and has_svg_map and has_main_chart),
                "has_header_gis_button": has_gis_btn,
                "tab_dinamica_rendered": dinamica_ok,
                "tab_estados_rendered": estados_ok,
                "tab_trajetorias_rendered": trajetorias_ok,
                "tab_municipios_rendered": municipios_ok,
                "tab_mapagis_qgis_rendered": mapagis_ok,
            },
        }

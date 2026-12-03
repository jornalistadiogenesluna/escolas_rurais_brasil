# -*- coding: utf-8 -*-
"""
Orquestrador Multi-Agente — Dashboard & Web App GitHub Escolas Rurais (2016–2025)
---------------------------------------------------------------------------------
Orquestra os agentes especializados do ecossistema (100% FONT_OF_TRUTH / Zero Web):
  0. CatalogoPromptsAgentes (exporta especificações de Prompt Engineering)
  1. AgenteExtratorFontOfTruth (READ_ONLY / imutável sobre escolasRuraisFiltradas.db)
  2. AgenteConectorMalhaIBGE (validação local offline das malhas IBGE 27 UFs + 5.570 municípios)
  3. AgenteEspecialistaGIS (topologia WGS84, quantização, bbox/centroides e 27 shards municipais)
  4. AgenteQGISMCP (PyQGIS 3.44 / MCP para projeto `.qgz` e classes coropléticas temáticas)
  5. AgenteDesignerInterfaceVisualizacao + AgenteDesignerMapaJornalistico (UI/UX Dark Mode padrão + DataViz Inteligente + Mapa 3 Níveis)
  6. AgenteConstrutorHTML (HTML offline único + Web App SPA estático `public/` pronto para GitHub Pages)
  7. AgenteAuditorFidelidadeQA (auditoria estrita de paridade SQLite/CSV, imutabilidade SHA-256, zero fontes web e DOM)
  8. AgentePublicadorCloud (opcional: sincronização espelho para Firebase Cloud Firestore)
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

AGENTS_DIR = Path(__file__).resolve().parent
ROOT_DIR = AGENTS_DIR.parent
if str(AGENTS_DIR) not in sys.path:
    sys.path.insert(0, str(AGENTS_DIR))

from agente_auditor_qa import AgenteAuditorFidelidadeQA
from agente_conector_malha_ibge import AgenteConectorMalhaIBGE
from agente_construtor_html import AgenteConstrutorHTML
from agente_designer_ui_dataviz import AgenteDesignerInterfaceVisualizacao
from agente_especialista_gis import AgenteEspecialistaGIS
from agente_extrator_fot import AgenteExtratorFontOfTruth
from agente_publicador_cloud import AgentePublicadorCloud
from agente_qgis_mcp import AgenteQGISMCP
from prompts_agentes import exportar_catalogo_prompts_json


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Pipeline Multi-Agente Escolas Rurais — GitHub Web App & FONT_OF_TRUTH")
    parser.add_argument(
        "--mode",
        choices=["offline", "github", "build-webapp", "webapp"],
        default="github",
        help="Modo de execução: 'github' (padrão, gera Web App estático em public/ para GitHub Pages + HTML único), 'offline' (apenas HTML único), 'webapp' (sincroniza também espelho Firebase).",
    )
    parser.add_argument(
        "--archive-gcs",
        action="store_true",
        help="Opcional: arquiva cópia fria no Cloud Storage (apenas em --mode webapp).",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    cfg_model_path = AGENTS_DIR / "config_modelo_gemini.json"
    selected_model = "gemini-3.8-flash"
    if cfg_model_path.exists():
        cfg_model = json.loads(cfg_model_path.read_text(encoding="utf-8"))
        selected_model = cfg_model.get("selected_primary_model", {}).get("model_id", selected_model)

    print(
        f"=== PIPELINE MULTI-AGENTE | FONT_OF_TRUTH (READ_ONLY) + GITHUB WEB APP | "
        f"model={selected_model} | mode={args.mode} ==="
    )

    # 0. Exportação auditável dos System Prompts dos Agentes
    prompts_json = exportar_catalogo_prompts_json(AGENTS_DIR / "artefatos" / "catalogo_prompts_agentes.json")
    print(f"[0/7] EngenhariaDePrompts: catálogo exportado ({prompts_json.name})")

    # 1. Extração Read-Only FONT_OF_TRUTH
    extrator = AgenteExtratorFontOfTruth(ROOT_DIR)
    bundle_path = extrator.executar()
    print(f"[1/7] {extrator.AGENT_ID}: bundle gerado ({bundle_path.stat().st_size:,} bytes)")

    # 2. Validação Offline de Cache Local de Malhas IBGE
    ibge_agent = AgenteConectorMalhaIBGE(ROOT_DIR)
    manifesto_ibge = ibge_agent.executar()
    print(f"[2/7] {ibge_agent.AGENT_ID}: malhas locais verificadas ({manifesto_ibge.name})")

    # 3. Processamento GIS, BBoxes e 27 Shards Municipais GeoJSON
    gis_agent = AgenteEspecialistaGIS(ROOT_DIR)
    gis_idx = gis_agent.executar(bundle_path)
    print(
        f"[3/7] {gis_agent.AGENT_ID}: {gis_idx['ufs_count']} UFs e "
        f"{gis_idx['municipios_ibge_polygons_total']:,} polígonos municipais indexados "
        f"({gis_idx['municipios_fot_matched']:,} vinculados ao FONT_OF_TRUTH)"
    )

    # 4. Agente Cartográfico QGIS (Projeto .qgz + Camadas Temáticas)
    qgis_agent = AgenteQGISMCP(ROOT_DIR)
    qgis_spec = qgis_agent.executar(bundle_path)
    print(
        f"[4/7] {qgis_agent.AGENT_ID}: projeto `{qgis_spec['qgz_project_path']}` "
        f"({qgis_spec['qgz_size_bytes']:,} bytes | QGIS {qgis_spec['qgis_version']})"
    )

    # 5. Arquitetura UI/UX (Dark Mode padrão), DataViz Inteligente e Mapa 3 Níveis
    designer = AgenteDesignerInterfaceVisualizacao()
    design_spec = designer.produzir_especificacao_visual()
    print(
        f"[5/7] {designer.AGENT_ID} + AgenteDesignerMapaJornalistico: "
        f"sistema visual (default={design_spec['tokens']['default_theme']}), motor SVG e Mapa 3 Níveis gerados"
    )

    # 6. Compilação HTML Standalone + Pacote Web App Estático para GitHub Pages (public/)
    construtor = AgenteConstrutorHTML(ROOT_DIR)
    html_path = construtor.compilar(bundle_path, design_spec, "dashboard_escolas_rurais_studio.html")
    print(f"[6/7] {construtor.AGENT_ID}: HTML offline salvo em {html_path.name} ({html_path.stat().st_size:,} bytes)")

    if args.mode in ("github", "build-webapp", "webapp"):
        target_kind = "firebase" if args.mode == "webapp" else "github"
        pub_dir = construtor.compilar_webapp(bundle_path, design_spec, "public", webapp_target=target_kind)
        js_bundle_sz = (pub_dir / "assets" / "app.bundle.js").stat().st_size
        print(
            f"      + Pacote Web App GitHub compilado em {pub_dir.name}/ "
            f"(target={target_kind} | app.bundle.js = {js_bundle_sz:,} bytes)"
        )

    # 7. Auditoria de Fidelidade, Imutabilidade SHA-256, Zero Fontes Web e Renderização DOM
    auditor = AgenteAuditorFidelidadeQA(ROOT_DIR)
    report = auditor.auditar(html_path, bundle_path)
    print(f"[7/7] {auditor.AGENT_ID}: auditoria concluída | all_passed={report['all_passed']}")
    for chk in report["checks"]:
        status = "PASS" if chk["passed"] else "FAIL"
        print(f"      - {chk['check']}: {status}")

    if not report["all_passed"]:
        print("\nDetalhes de falha:")
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return 1

    # 8. Sincronização opcional espelho Firebase (somente quando solicitado explicitamente via --mode webapp)
    if args.mode == "webapp":
        publicador = AgentePublicadorCloud(ROOT_DIR)
        fs_res = publicador.sincronizar_firestore(bundle_path)
        print(
            f"[Extra] {publicador.AGENT_ID}: Firebase Cloud Firestore ({fs_res['database']}) sincronizado "
            f"({fs_res['total_writes']} docs | {fs_res['municipios_total']} municípios)"
        )
        if args.archive_gcs:
            publicador.arquivar_font_of_truth_gcs()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())

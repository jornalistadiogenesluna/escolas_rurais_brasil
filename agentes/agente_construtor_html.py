# -*- coding: utf-8 -*-
"""
Agente 3 — AgenteConstrutorHTML
-------------------------------
Responsabilidade:
  - Modo Offline (`compilar`): Integrar `font_of_truth_bundle.json` (Agente 1) com a
    especificação de interface e motor gráfico SVG (Agente 2) em arquivo único autônomo
    (`dashboard_escolas_rurais_studio.html`), 100% offline e zero dependências externas.
  - Modo Web App GitHub (`compilar_webapp`): Gerar a aplicação SPA estática em `public/`
    pronta para importação e publicação direta no GitHub Pages (com `.nojekyll`, caminhos
    relativos limpos e zero requisições para domínios externos), mantendo compatibilidade
    opcional de espelhamento com `https://escolasrurais.web.app/`.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path
from typing import Any


class AgenteConstrutorHTML:
    """Agente 3: Compilador frontend dual (Standalone Offline + Web App GitHub Pages)."""

    AGENT_ID = "AgenteConstrutorHTML"
    VERSION = "3.0.0"

    def __init__(self, workspace_root: Path | str):
        self.root = Path(workspace_root).resolve()

    def compilar(
        self,
        bundle_path: Path | str,
        design_spec: dict[str, Any],
        output_filename: str = "dashboard_escolas_rurais_studio.html",
    ) -> Path:
        bundle_path = Path(bundle_path)
        with open(bundle_path, "r", encoding="utf-8") as f:
            bundle_json_raw = f.read()

        # Previne fechamento acidental de tag <script> em payloads inline
        safe_json_payload = bundle_json_raw.replace("</", "<\\/")

        html_doc = f"""<!DOCTYPE html>
<html lang="pt-BR" data-theme="light">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="description" content="Atlas Analítico das Escolas Rurais no Brasil (2016–2025) — FONT_OF_TRUTH SQLite Views e Dados Filtrados." />
  <title>Atlas Analítico das Escolas Rurais no Brasil (2016–2025)</title>
  <style>
{design_spec["css"]}
  </style>
</head>
<body>
{design_spec["body_html"]}
  <script>
    window.__FONT_OF_TRUTH__ = {safe_json_payload};
  </script>
  <script>
{design_spec["viz_js"]}
  </script>
</body>
</html>
"""
        out_path = self.root / output_filename
        with open(out_path, "w", encoding="utf-8") as f:
            f.write(html_doc)
        return out_path

    def compilar_webapp(
        self,
        bundle_path: Path | str,
        design_spec: dict[str, Any],
        public_dir_name: str = "public",
        webapp_target: str = "github",
    ) -> Path:
        bundle_path = Path(bundle_path)
        public_dir = self.root / public_dir_name
        assets_dir = public_dir / "assets"
        data_dir = public_dir / "data"
        assets_dir.mkdir(parents=True, exist_ok=True)
        data_dir.mkdir(parents=True, exist_ok=True)

        # Garante arquivo .nojekyll para que o GitHub Pages sirva todos os diretórios sem filtros Jekyll
        (public_dir / ".nojekyll").write_text("", encoding="utf-8")

        # CSS com overlay de hidratação local assíncrona (iniciando em modo escuro padrão)
        boot_overlay_css = """
/* Overlay de hidratação local Web App */
.cloud-boot-overlay {
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  background: var(--bg-canvas, #0b111b);
  color: var(--ink, #f1f5f9);
  transition: opacity 0.24s ease;
}
.cloud-boot-overlay.hidden {
  opacity: 0;
  pointer-events: none;
}
.cloud-spinner {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  border: 3px solid rgba(45, 212, 191, 0.22);
  border-top-color: #2dd4bf;
  animation: cloudSpin 0.75s linear infinite;
}
@keyframes cloudSpin {
  to { transform: rotate(360deg); }
}
.cloud-boot-title {
  font-size: 14px;
  font-weight: 700;
}
.cloud-boot-status {
  font-size: 12px;
  color: var(--muted, #8b9bb0);
}
"""
        (assets_dir / "styles.css").write_text(design_spec["css"] + boot_overlay_css, encoding="utf-8")

        # Encapsula o motor de visualização para disparo sob demanda após hidratação assíncrona
        viz_wrapped_js = (
            "window.__mountDashboardEngine = function() {\n"
            + design_spec["viz_js"]
            + "\n};\n"
        )
        (assets_dir / "viz_engine.js").write_text(viz_wrapped_js, encoding="utf-8")

        # Pacote FONT_OF_TRUTH estático no diretório de publicação do GitHub Pages
        shutil.copy2(bundle_path, data_dir / "font_of_truth_bundle.json")
        full_schools_path = self.root / "agentes" / "artefatos" / "escolas_trajetorias_50960.json"
        if full_schools_path.exists():
            shutil.copy2(full_schools_path, data_dir / "escolas_trajetorias_50960.json")

        # Empacota Leaflet + Camadas QGIS + Bootstrapper via esbuild
        node_dir = Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "nodejs"
        env = os.environ.copy()
        env["WEBAPP_TARGET"] = webapp_target
        if node_dir.exists():
            env["PATH"] = f"{node_dir};{env.get('PATH', '')}"
        node_bin = str(node_dir / "node.exe") if (node_dir / "node.exe").exists() else "node"
        subprocess.run(
            [node_bin, str(self.root / "webapp_src" / "build.mjs")],
            cwd=str(self.root),
            env=env,
            check=True,
        )

        index_html = f"""<!DOCTYPE html>
<html lang="pt-BR" data-theme="light">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="description" content="Web App Interativo — Atlas Analítico das Escolas Rurais no Brasil (2016–2025) · FONT_OF_TRUTH SQLite Views, Dados Filtrados & Cartografia QGIS 3 Níveis." />
  <title>Atlas Analítico das Escolas Rurais no Brasil (2016–2025) · Web App</title>
  <link rel="canonical" href="https://escolasrurais.web.app/" />
  <link rel="stylesheet" href="./assets/app.bundle.css" />
  <link rel="stylesheet" href="./assets/styles.css" />
</head>
<body>
  <div class="cloud-boot-overlay" id="cloudBootOverlay" role="status" aria-live="polite">
    <div class="cloud-spinner" aria-hidden="true"></div>
    <div class="cloud-boot-title">Atlas Analítico das Escolas Rurais (2016–2025)</div>
    <div class="cloud-boot-status" id="cloudBootStatus">Carregando pacote local imutável FONT_OF_TRUTH...</div>
  </div>
{design_spec["body_html"]}
  <script src="./assets/viz_engine.js"></script>
  <script type="module" src="./assets/app.bundle.js"></script>
</body>
</html>
"""
        (public_dir / "index.html").write_text(index_html, encoding="utf-8")
        # Gera 404.html idêntico ao index.html para suporte nativo a rotas SPA no GitHub Pages
        (public_dir / "404.html").write_text(index_html, encoding="utf-8")

        # Espelha automaticamente em docs/ para publicação nativa no GitHub Pages ("Deploy from a branch -> /docs")
        docs_dir = self.root / "docs"
        if docs_dir.exists():
            shutil.rmtree(docs_dir)
        shutil.copytree(public_dir, docs_dir)
        return public_dir

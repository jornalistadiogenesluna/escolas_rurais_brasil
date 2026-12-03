# Atlas Analítico das Escolas Rurais no Brasil (2016–2025)

Dashboard interativo e aplicação **Web App** estática de alta performance, construídos por arquitetura multi-agente sobre o pacote imutável **`FONT_OF_TRUTH`** (`bancoDados/escolasRuraisFiltradas.db`, `dadosFiltrados/` e `resultados/`), alinhado à referência visual e funcional de `https://escolasrurais.web.app/` e pronto para hospedagem gratuita (*affordable*) no **GitHub Pages**.

---

## Governança e Premissas Inegociáveis (`FONT_OF_TRUTH`)

1. **Imutabilidade Estrita (`READ_ONLY`)**: O banco consolidado `bancoDados/escolasRuraisFiltradas.db` é aberto exclusivamente via URI SQLite `file:...?mode=ro&immutable=1`. Nenhum arquivo de `bancoDados/`, `dadosFiltrados/` ou `resultados/` é alterado, revisado ou recalculado.
2. **Zero Fontes Externas da Web**: O aplicativo compilado (`public/` e `dashboard_escolas_rurais_studio.html`) não executa nenhuma requisição para APIs externas, Google Fonts, Google Maps Platform, CDNs ou servidores remotos de *tiles*.
3. **Zero Novas Análises**: Todas as métricas exibidas nas **6 abas interativas** refletem literalmente as **5 views pré-calculadas** do SQLite, os CSVs analíticos filtrados (`4.124` municípios com inatividade rural) e os resultados longitudinais preliminares (`50.960` escolas únicas inativas).
4. **Design Moderno, Elegante e *Affordable***:
   - Tema escuro editorial padrão (*Deep Slate Dark Mode*) com alternância instantânea de 1 clique para *Warm Editorial Light Mode* (contraste WCAG AA e paleta segura para daltônicos).
   - Motor gráfico vetorial SVG/DOM nativo + cartografia interativa em **3 níveis** (`Brasil 27 UFs` → `UF Municípios` → `Dossiê Granular Municipal`) com correspondência 1:1 e zero custo de nuvem.

---

## Arquitetura de Arquivos para o Repositório GitHub

```text
escolasRurais/
├── .github/
│   └── workflows/
│       └── deploy-pages.yml                   # CI/CD automático para publicação no GitHub Pages
├── agentes/                                   # Sistema Multi-Agente + Engenharia de Prompts
│   ├── prompts_agentes.py                     # Catálogo formal de System Prompts e Guardrails FONT_OF_TRUTH
│   ├── orquestrador.py                        # Orquestrador principal (--mode github | offline | webapp)
│   ├── agente_extrator_fot.py                 # Agente 1: Extração READ_ONLY das 5 views SQLite + CSVs + resultados
│   ├── agente_designer_ui_dataviz.py          # Agente 2: Especialista Sênior em UI/UX & DataViz Inteligente
│   ├── agente_mapa_jornalistico.py            # Agente 2B: Design Cartográfico Editorial em 3 Níveis
│   ├── agente_construtor_html.py              # Agente 3: Compilador Dual (GitHub Pages SPA + HTML Único Offline)
│   ├── agente_auditor_qa.py                   # Agente 4: Auditoria SHA-256, Paridade SQLite, Zero-Web e Headless DOM
│   ├── agente_conector_malha_ibge.py          # Agente GIS: Validador offline da malha territorial local (5.570 polígonos)
│   ├── agente_especialista_gis.py             # Agente GIS: Quantização WGS84, BBoxes e 27 shards estaduais
│   ├── agente_qgis_mcp.py                     # Agente GIS: Simbologia graduada PyQGIS 3.44 (.qgz + qgis_map_spec.json)
│   ├── specs/                                 # Especificações arquiteturais e matriz visual do Design System
│   └── artefatos/                             # Bundle FONT_OF_TRUTH, catálogo de prompts e relatório QA
├── webapp_src/                                # Código-fonte modular do Web App
│   ├── github_webapp_bootstrap.js             # Bootstrapper estático com cache IndexedDB verificado por SHA-256
│   ├── qgis_interactive_map.js                # Motor cartográfico vetorial em 3 níveis (Canvas/SVG local sem tiles web)
│   └── build.mjs                              # Empacotador determinístico ESBuild
├── public/                                    # DIRETÓRIO PRONTO PARA PUBLICAÇÃO NO GITHUB PAGES
│   ├── .nojekyll                              # Desativa processamento Jekyll no GitHub Pages
│   ├── index.html                             # Entrada principal do Web App
│   ├── 404.html                               # Fallback SPA nativo para GitHub Pages
│   ├── assets/
│   │   ├── app.bundle.js                      # Bundle modular minificado (Leaflet + Mapa 3 Níveis + Bootstrap)
│   │   ├── app.bundle.css                     # Estilos base cartográficos
│   │   ├── styles.css                         # Design System Editorial completo (Dark/Light)
│   │   └── viz_engine.js                      # Motor nativo de visualizações SVG e tabelas interativas
│   └── data/
│       ├── font_of_truth_bundle.json          # Snapshot consolidado das 5 views SQLite + dadosFiltrados + resultados
│       └── gis/
│           ├── brasil_ufs.geojson             # Camada Nível 1 (27 UFs)
│           ├── gis_spatial_index.json         # Índice espacial de BBoxes e centroides
│           ├── qgis_map_spec.json             # Classes coropléticas graduadas (QGIS 3.44)
│           └── uf/UF_*.geojson                # 27 shards municipais para navegação nos Níveis 2 e 3
├── bancoDados/                                # Scripts SQL das views (arquivos .db > 100 MB protegidos no .gitignore)
├── dadosFiltrados/                            # Tabelas síntese CSV/SQL versionadas (CSVs brutos > 50 MB no .gitignore)
├── resultados/                                # Dashboards e scripts preliminares de referência
├── dashboard_escolas_rurais_studio.html       # Versão autônoma em arquivo único (100% offline, clique-duplo direto)
├── package.json                               # Scripts de build e preview local
└── .gitignore                                 # Configurado para respeitar o limite de 100 MB por arquivo do GitHub
```

> **Importante sobre limites do GitHub (`100 MB`)**: O banco local `bancoDados/escolasRuraisFiltradas.db` (~707 MB) permanece preservado e intocado localmente como `FONT_OF_TRUTH`, mas está listado no `.gitignore` para evitar bloqueio no `git push`. Todo o conteúdo extraído de suas **5 views** já está compilado de forma verificável por SHA-256 em `public/data/font_of_truth_bundle.json` (~638 KB), garantindo funcionamento imediato do Web App no GitHub Pages para todos os usuários.

---

## Como Publicar no GitHub Pages (Passo a Passo)

1. Crie um repositório no GitHub (público ou privado com Pages habilitado) e envie o projeto:
   ```bash
   git init
   git add .
   git commit -m "feat: web app interativo escolas rurais (2016-2025) pronto para GitHub Pages"
   git branch -M main
   git remote add origin https://github.com/<SEU_USUARIO>/<SEU_REPOSITORIO>.git
   git push -u origin main
   ```
2. No repositório do GitHub, acesse **Settings → Pages**:
   - Em **Build and deployment → Source**, selecione **GitHub Actions**.
3. O workflow [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml) será executado automaticamente e publicará o conteúdo de `public/` em `https://<SEU_USUARIO>.github.io/<SEU_REPOSITORIO>/`.

---

## Execução Local (Desenvolvimento e Auditoria)

```bash
# 1. Instalar dependências leves de empacotamento (esbuild + leaflet)
npm install

# 2. Executar o pipeline completo dos agentes + Auditoria QA (somente se desejar regerar a partir do .db local)
npm run pipeline:github

# 3. Apenas recompilar o bundle JS/CSS do Web App (sem exigir Python/SQLite)
npm run build:web

# 4. Visualizar o Web App localmente em http://localhost:4173
npm run preview:web
```

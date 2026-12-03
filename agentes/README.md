# Arquitetura Multi-Agente — Escolas Rurais no Brasil (2016–2025) · Firebase + QGIS MCP

Este diretório implementa o pipeline multi-agente responsável por gerar tanto o dashboard HTML autônomo offline quanto a aplicação **Web App** dinâmica integrada exclusivamente ao **Firebase (`Firebase Hosting` + `Cloud Firestore` + `Firebase Anonymous Auth`)** e ao **Sistema de Informação Geográfica QGIS 3.44 via MCP (`AgenteQGISMCP` + Malha Municipal Oficial do IBGE em 3 Níveis)** no projeto `escolasrurais-516013`, com **zero dependências ao Google Maps Platform** e custo operacional **US$ 0,00**.

## Premissas Inegociáveis (`FONT_OF_TRUTH`)
- **Imutabilidade Total (`READ_ONLY`)**: Os diretórios `bancoDados/escolasRuraisFiltradas.db` (aberto via URI SQLite `?mode=ro&immutable=1`), `dadosFiltrados/`, `resultados/` e `dadosBrutos/` jamais são alterados.
- **Zero Google Maps Platform**: Nenhuma biblioteca, chave ou serviço do Google Maps Platform é utilizado. Toda a cartografia é processada no **QGIS 3.44.15** e servida com **Leaflet** sobre bases abertas.
- **Modo Escuro Padrão (`data-theme="dark"`)**: A aplicação inicia no modo escuro por padrão, mantendo o botão `Tema Claro / Tema Escuro` (`#btnThemeToggle`) no topo.
- **Modelo Gemini Otimizado**: Configurado em [`config_modelo_gemini.json`](file:///c:/Users/dioge/Documents/Freelas/escolasRurais/agentes/config_modelo_gemini.json) com **`gemini-3.8-flash`** (melhor relação eficiência/custo para engenharia multi-agente) e **`gemini-3.5-flash-lite`** para subtarefas leves.

## Agentes do Pipeline

1. **`AgenteExtratorFontOfTruth`** ([`agente_extrator_fot.py`](file:///c:/Users/dioge/Documents/Freelas/escolasRurais/agentes/agente_extrator_fot.py)) — Extração *read-only* das 5 views SQLite e séries filtradas (`4.124` municípios com inatividade rural).
2. **`AgenteConectorMalhaIBGE`** ([`agente_conector_malha_ibge.py`](file:///c:/Users/dioge/Documents/Freelas/escolasRurais/agentes/agente_conector_malha_ibge.py)) — Download e cache das malhas estaduais (`27` UFs) e municipais (`5.570` polígonos) na API oficial do IBGE.
3. **`AgenteEspecialistaGIS`** ([`agente_especialista_gis.py`](file:///c:/Users/dioge/Documents/Freelas/escolasRurais/agentes/agente_especialista_gis.py)) — Otimização topológica WGS84 (`EPSG:4326`), *bounding boxes* e particionamento em 27 *shards* GeoJSON.
4. **`AgenteQGISMCP`** ([`agente_qgis_mcp.py`](file:///c:/Users/dioge/Documents/Freelas/escolasRurais/agentes/agente_qgis_mcp.py) + [`mcp_qgis_server.py`](file:///c:/Users/dioge/Documents/Freelas/escolasRurais/agentes/mcp_qgis_server.py)) — Conecta-se via MCP ao plugin `qgis_mcp_plugin` (`localhost:9876`) e ao `PyQGIS 3.44.15` para construir o projeto [`atlas_escolas_rurais_ibge.qgz`](file:///c:/Users/dioge/Documents/Freelas/escolasRurais/qgis_projeto/atlas_escolas_rurais_ibge.qgz) e exportar [`qgis_map_spec.json`](file:///c:/Users/dioge/Documents/Freelas/escolasRurais/public/data/gis/qgis_map_spec.json).
5. **`AgenteDesignerInterfaceVisualizacao` + `AgenteDesignerMapaJornalistico`** ([`agente_designer_ui_dataviz.py`](file:///c:/Users/dioge/Documents/Freelas/escolasRurais/agentes/agente_designer_ui_dataviz.py), [`agente_mapa_jornalistico.py`](file:///c:/Users/dioge/Documents/Freelas/escolasRurais/agentes/agente_mapa_jornalistico.py)) — Sistema visual em modo escuro padrão, 6 abas analíticas e correspondência 1:1 no Nível 3 municipal.
6. **`AgenteConstrutorHTML`** ([`agente_construtor_html.py`](file:///c:/Users/dioge/Documents/Freelas/escolasRurais/agentes/agente_construtor_html.py)) — Compilação dual do HTML offline autônomo e do pacote SPA Firebase (`public/`).
7. **`AgenteAuditorFidelidadeQA`** ([`agente_auditor_qa.py`](file:///c:/Users/dioge/Documents/Freelas/escolasRurais/agentes/agente_auditor_qa.py)) — 9 verificações automatizadas incluindo `zero_google_maps_platform`, `qgis_project_and_ibge_3_levels` e `default_dark_mode_active`.
8. **`AgentePublicadorCloud`** ([`agente_publicador_cloud.py`](file:///c:/Users/dioge/Documents/Freelas/escolasRurais/agentes/agente_publicador_cloud.py)) — Sincronização das 31 partições analíticas no Firebase Cloud Firestore (`escolas-rurais-db`).

## Execução

```powershell
# Compilar, auditar e sincronizar com Firebase Cloud Firestore:
python agentes/orquestrador.py --mode webapp

# Publicar no Firebase Hosting:
npx -y firebase-tools@latest deploy --only hosting --project escolasrurais-516013 --non-interactive
```

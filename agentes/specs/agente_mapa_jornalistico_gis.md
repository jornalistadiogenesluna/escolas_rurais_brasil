# Especificação Arquitetural — Agente QGIS MCP & Mapa Jornalístico Interativo (3 Níveis)

## 1. Papel e Escopo

1. **`AgenteConectorMalhaIBGE`** ([agente_conector_malha_ibge.py](file:///c:/Users/dioge/Documents/Freelas/escolasRurais/agentes/agente_conector_malha_ibge.py))
   - Extrai e mantém cache imutável das malhas oficiais da **API de Malhas v3 do IBGE** (`malhas/paises/BR?intrarregiao=UF` e `malhas/estados/{UF}?intrarregiao=municipio`, `qualidade=intermediaria`, `formato=application/vnd.geo+json`) e da **API de Localidades v1 do IBGE** (`5.570` municípios).

2. **`AgenteEspecialistaGIS`** ([agente_especialista_gis.py](file:///c:/Users/dioge/Documents/Freelas/escolasRurais/agentes/agente_especialista_gis.py))
   - Valida topologia geodésica `EPSG:4326`, quantiza coordenadas em 4 casas decimais (~11 m), calcula *bounding boxes* (`[west, south, east, north]`) e gera os 27 *shards* `public/data/gis/uf/UF_{SG}.geojson`.

3. **`AgenteQGISMCP` + `mcp_qgis_server.py`** ([agente_qgis_mcp.py](file:///c:/Users/dioge/Documents/Freelas/escolasRurais/agentes/agente_qgis_mcp.py), [mcp_qgis_server.py](file:///c:/Users/dioge/Documents/Freelas/escolasRurais/agentes/mcp_qgis_server.py))
   - Conecta-se via protocolo MCP (`stdio` JSON-RPC 2.0 -> socket TCP `localhost:9876`) ao plugin oficial `qgis_mcp_plugin` instalado no **QGIS 3.44.15**, e executa processamento determinístico via `PyQGIS` (`python-qgis-ltr.bat`) para produzir `qgis_projeto/atlas_escolas_rurais_ibge.qgz` e `public/data/gis/qgis_map_spec.json` com simbologia graduada (`QgsGraduatedSymbolRenderer`).
   - **Zero Google Maps Platform**: Nenhuma API, SDK ou chave do Google Maps é utilizada.

4. **`AgenteDesignerMapaJornalistico` + `qgis_interactive_map.js`** ([agente_mapa_jornalistico.py](file:///c:/Users/dioge/Documents/Freelas/escolasRurais/agentes/agente_mapa_jornalistico.py), [qgis_interactive_map.js](file:///c:/Users/dioge/Documents/Freelas/escolasRurais/webapp_src/qgis_interactive_map.js))
   - Renderiza o mapa interativo em **3 níveis** sobre **Leaflet** + camadas QGIS/IBGE com basemaps abertos (`QGIS Escuro / Dark Matter`, `QGIS Claro Editorial`, `OpenStreetMap` e `Satélite Esri`):
     - **Nível 1 (Brasil — 27 UFs)**: Coroplético estadual com *hover*, toque e clique (`fitBounds` -> Nível 2).
     - **Nível 2 (UF — Municípios)**: Zoom na UF selecionada com todos os polígonos municipais IBGE visíveis e clicáveis (`fitBounds` -> Nível 3).
     - **Nível 3 (Município — Dossiê Granular)**: Correspondência canônica 1:1 (`getCanonicalMunicipioViewModel`) entre o **Popup Panel (`#gisFloatingHud`)**, o **Painel Editorial Lateral (`#gisDossierPanel`)** e a **Barra de Contexto Superior (`#structuralContextBar`)**, com restauração imediata ao sair do *hover* de municípios vizinhos.

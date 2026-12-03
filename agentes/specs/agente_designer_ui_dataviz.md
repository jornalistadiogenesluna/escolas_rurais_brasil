# Especificação Técnica — Agente Especialista em Design de Interfaces Gráficas e Visualizações de Dados Modernas e Inteligentes

## 1. Identidade e Mandato do Agente
- **ID do Agente**: `AgenteDesignerInterfaceVisualizacao`
- **Especialização**: UI/UX Architecture, Design Systems Editoriais, Psicologia Cognitiva da Percepção Visual, *Data Visualization Grammar* (Tufte, Cleveland, Bertin) e Ergonomia Interativa (*Affordances*).
- **Mandato**: Traduzir o pacote imutável `FONT_OF_TRUTH` em uma experiência visual moderna, elegante, leve (*affordable*), autossuficiente (zero web/CDNs) e imediatamente legível para decisores públicos, pesquisadores e imprensa especializada — sem jamais alterar, revisar ou recalcular os dados originais.

---

## 2. Princípios de Design ("Moderno, Elegante, Informativo e Affordable")

### 2.1 Estética Editorial de Alta Legibilidade (*Warm Editorial Light + Adaptive Slate Dark*)
- **Superfícies**: Tema padrão claro de inspiração editorial (`#F6F7F5` canvas mineral, `#FFFFFF` cartões elevados com bordas sutis `#DCE2DE` e sombras difusas de baixa opacidade), otimizado para leitura prolongada e impressão executiva.
- **Alternância de Tema**: Controle de 1 clique no cabeçalho para *Deep Slate Dark Mode* (`#0B111B` / `#131C2B`), mantendo contraste WCAG AA (≥ 4.5:1) em ambos os modos.
- **Tipografia Disciplinada**:
  - Hierarquia com família sans-serif do sistema (`"Inter", "Segoe UI", system-ui, sans-serif`) e monoespaçada para códigos INEP/IBGE (`"Cascadia Code", "Consolas", ui-monospace, monospace`) — **zero dependências de Google Fonts**.
  - Uso obrigatório de `font-variant-numeric: tabular-nums` em todos os KPIs, rótulos de eixos, deltas e colunas numéricas.

### 2.2 Semântica Cromática Segura para Daltônicos (*Colorblind-Safe Palette*)
| Significado Analítico | Cor Principal (Light) | Cor Principal (Dark) | Uso Semântico |
|---|---|---|---|
| **Ativas / Retorno / Melhora** | `#0F766E` (Teal Esmeralda) | `#2DD4BF` | Escolas em atividade (Cód. 1), retornos à atividade |
| **Paralisadas (Cód. 2)** | `#D97706` (Âmbar Ocre) | `#FBBF24` | Suspensão temporária, estoque paralisado |
| **Extintas (Códs. 3 e 4)** | `#BE123C` (Carmesim Terracota) | `#FB7185` | Baixas definitivas e variação negativa severa |
| **Institucional / Matrículas / Total** | `#1D4ED8` (Azul Cobalto) | `#60A5FA` | Total rural, matrículas básicas, rede municipal |
| **Docentes / Fluxo Longitudinal** | `#6D28D9` (Violeta Mineral) | `#A78BFA` | Corpo docente rural, transições de coorte |

### 2.3 Affordances Táteis e Cognitivas (*Affordable Design*)
1. **Contexto Sempre Visível (*Global Scope Ribbon*)**: O usuário sempre vê qual recorte está ativo (`Brasil`, `Região` ou `UF` + `Janela 2016–2025`), com um chip clicável para limpar seleções instantaneamente.
2. **Descoberta Direta (*Direct Manipulation*)**: Estados no mapa SVG e linhas na tabela estadual respondem ao hover com destaque imediato, cursor `pointer` e dica contextual ("Clique para filtrar este estado").
3. **Leveza Computacional (*Zero-Bloat Delivery*)**: Sem frameworks JS/CSS externos de megabytes; todo o motor gráfico é compilado em SVG/DOM nativo (~35 KB de malha vetorial simplificada para as 27 UFs), abrindo instantaneamente offline em qualquer navegador moderno.
4. **Exportação e Impressão Nativas**: Exportação CSV do recorte ativo e folha de estilos `@media print` para geração limpa de relatório em PDF.

---

## 3. Matriz de Visualizações Inteligentes (`FONT_OF_TRUTH` → Forma Visual)

| Fonte (`FONT_OF_TRUTH`) | Pergunta Central | Escolha Visual Inteligente | Por que supera gráficos genéricos |
|---|---|---|---|
| `resumo_anual_mat_doc_esc.csv` + `vw_analise_geral_ano_uf` | Como evoluíram escolas ativas, inativas e totais de 2016 a 2025? | **Série Histórica Multi-Camadas SVG + Crosshair + Scrubber Temporal (10 marcos)** | Rótulos diretos nas extremidades, leitura simultânea de todos os indicadores no cursor e inspeção ano a ano sem poluição. |
| `vw_analise_geral_ano_uf` + `vw_variacao_entre_anos_por_uf` + `brazil_states.geojson` | Onde está concentrada a retração e a inatividade rural no território? | **Mapa Coroplético Interativo do Brasil (27 UFs SVG) com Seletor de Métrica** | Permite alternar entre volume absoluto, taxa de inatividade (%) e saldo 2016–2025, com cross-filter ao clicar no estado. |
| `resumo_anual_mat_doc_esc.csv` (YoY%) | Em quais anos ocorreram os choques de aceleração ou desaceleração? | **Gráfico de Barras Divergentes (YoY%) com Linha Zero Central** | Separa visualmente contração e expansão anual com clareza imediata. |
| `resumo_anual_mat_doc_esc.csv` (`QT_MAT_BAS` & `QT_DOC_BAS`) | Como matrículas e docentes se comportaram frente à queda de escolas? | **Gráfico SVG de Eixo Duplo Sincronizado** | Evidencia a dissociação entre fechamento/redução de escolas e crescimento/estabilidade docente (2021–2025). |
| `vw_analise_geral_ano_uf` & `by_dep_year` | Qual esfera administrativa sustenta e concentra as escolas rurais? | **Barras Empilhadas com Toggle (Absoluto vs. 100% Proporcional)** | Mostra simultaneamente o peso dominante da rede Municipal e as transições estaduais/privadas. |
| `vw_analise_geral_ano_uf` + `vw_variacao_entre_anos_por_uf` | Quais estados perderam mais unidades entre 2016 e 2025? | **Gráfico Cleveland Dumbbell (2016 → 2025) + Matriz Heatmap 27×10** | Elimina barras redundantes e mostra ponto de partida, ponto de chegada e magnitude da variação em um único olhar. |
| `vw_qtd_escolas_sem_acumulado_ano` + `resultados/dashboard_escolas_rurais_inativas.html` | O que aconteceu com as 50.960 escolas únicas inativas ao longo da década? | **Diagrama de Fluxo Longitudinal SVG (Origem → Destino) + Faixas de Duração (17.138 paralisadas em 2025)** | Responde diretamente quantas foram extintas, quantas permanecem paralisadas há até 10 anos e quantas voltaram (4.636). |
| `municipios_trajetorias_rurais_brasil.csv` (4.124 linhas) + `samples` (300 escolas) | Como auditar casos reais em nível municipal e escolar? | **Exploradores Granulares com Busca Instantânea, Ordenação, Barras Inline e Exportação CSV** | Dá transparência auditável até o código INEP/IBGE sem travar a interface. |

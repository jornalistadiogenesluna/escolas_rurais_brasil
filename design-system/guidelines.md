# Design System & Mobile Technology Affordances — `educacao_editorial_vintage`

> Pacote compatível com **Figma Variables / Tokens Studio / Figma Make Kits** (auditado via `/mcp-figma` em modo Somente Leitura · Zero PII · WCAG 2.2 AA/AAA).

## 1. Identidade Visual Estrita (`educacao_editorial_vintage`)
- **Paleta Fechada (Exclusivamente 6 Cores Oficiais)**:
  - `#2C4456` — Azul Ardósia Profundo (`--color-primary`)
  - `#2F6C7A` — Azul Petróleo (`--color-secondary`)
  - `#DFF2B6` — Verde-Lima Pastel (`--color-accent`)
  - `#EDEDED` — Off-White Editorial (`--color-bg-light`)
  - `#FFFFFF` — Branco Puro (`--color-surface`)
  - `#544B47` — Marrom Terra Fosco (`--color-neutral`)
- **Tipografia Fechada (2 Famílias)**:
  - Títulos: `'Archistico', 'Fredericka the Great'`
  - Corpo, controles, mapas, legendas e números tabulares: `'ST Marie', 'St. Marie', 'Crimson Pro'`
- **Geometria Editorial**: cantos retos `0px` (`--radius-none: 0px`) em painéis, cartões, controles, abas, botões, gavetas e popups (exceção estrita a pontos geométricos circulares de dados).

## 2. *Technology Affordances* & Usabilidade Touch Mobile (William W. Gaver, 1991)
1. **Complementaridade de Ação (Zona do Polegar)**:
   - Navegação principal reposicionada em **Bottom Navigation Bar** de 5 abas (`--bottom-nav-h: 60px` + `env(safe-area-inset-bottom)`), com alvos táteis `>= 48px` e indicador ativo superior em `#DFF2B6`.
   - Todos os controles interativos móveis respeitam área mínima **44×44px** (`--touch-min: 44px`), incluindo tema, filtros, voltar nível, controles de zoom Leaflet (`42×42px`), fechamento de popup (`36×36px`), linha do tempo e paginação.
2. **Matriz 2×2 — Zero *False Affordances* & Revelação de *Hidden Affordances***:
   - Em dispositivos touch (`@media (hover: none), (pointer: coarse)`), desativam-se reestilizações por `mouseover`/`touchstart` no mapa QGIS e garante-se dispensa por toque externo em `#hudTooltip`.
   - A barra mobile compacta exibe botão `⚙ Filtros` com **badge numérico de filtros ativos** e resumo do recorte territorial/temporal; filtros abrem sempre com `<label>` visível e botão `✓ Aplicar`.
   - O Dossiê Territorial no Mapa transforma-se em **Bottom Sheet Editorial arrastável** com **alça nômica (*grabber*)** (`46×4px`) em modo *peek* (`66px`), gesto de arraste vertical (`touch-action: none`) e alternância `▲ Dossiê` / `▼ Mapa`.
3. **Affordances Sequenciais & Aninhadas**:
   - Tocar em UF (Nível 1 → 2) ou Município (Nível 2 → 3) enquadra o polígono acima da barra *peek*, aciona pulso visual contextual e anuncia o novo nível em `#srLiveRegion`.
   - Legenda coroplética colapsável em pílula tátil acima do *bottom sheet*; linha do tempo anual em trilho deslizável horizontal com `scroll-snap` e *edge peek*; matriz de calor 27×10 com rolagem lateral explícita (`.mobile-scroll-cue`).

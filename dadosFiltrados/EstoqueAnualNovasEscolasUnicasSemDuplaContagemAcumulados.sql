WITH base_anual AS (
    SELECT 2016 AS ano, CO_ENTIDADE, SG_UF, TP_SITUACAO_FUNCIONAMENTO FROM escolasRurais2016
    UNION ALL
    SELECT 2017 AS ano, CO_ENTIDADE, SG_UF, TP_SITUACAO_FUNCIONAMENTO FROM escolasRurais2017
    UNION ALL
    SELECT 2018 AS ano, CO_ENTIDADE, SG_UF, TP_SITUACAO_FUNCIONAMENTO FROM escolasRurais2018
    UNION ALL
    SELECT 2019 AS ano, CO_ENTIDADE, SG_UF, TP_SITUACAO_FUNCIONAMENTO FROM escolasRurais2019
    UNION ALL
    SELECT 2020 AS ano, CO_ENTIDADE, SG_UF, TP_SITUACAO_FUNCIONAMENTO FROM escolasRurais2020
    UNION ALL
    SELECT 2021 AS ano, CO_ENTIDADE, SG_UF, TP_SITUACAO_FUNCIONAMENTO FROM escolasRurais2021
    UNION ALL
    SELECT 2022 AS ano, CO_ENTIDADE, SG_UF, TP_SITUACAO_FUNCIONAMENTO FROM escolasRurais2022
    UNION ALL
    SELECT 2023 AS ano, CO_ENTIDADE, SG_UF, TP_SITUACAO_FUNCIONAMENTO FROM escolasRurais2023
    UNION ALL
    SELECT 2024 AS ano, CO_ENTIDADE, SG_UF, TP_SITUACAO_FUNCIONAMENTO FROM escolasRurais2024
    UNION ALL
    SELECT 2025 AS ano, CO_ENTIDADE, SG_UF, TP_SITUACAO_FUNCIONAMENTO FROM escolasRurais2025
),
-- Identifica a 1ª vez que cada CO_ENTIDADE aparece como ATIVA (1) e a 1ª vez que aparece como INATIVA (2,3,4)
marcacao_primeira_vez AS (
    SELECT 
        ano,
        CO_ENTIDADE,
        TP_SITUACAO_FUNCIONAMENTO,
        CASE 
            WHEN TP_SITUACAO_FUNCIONAMENTO = 1 THEN 
                ROW_NUMBER() OVER (
                    PARTITION BY CO_ENTIDADE, (TP_SITUACAO_FUNCIONAMENTO = 1) 
                    ORDER BY ano ASC
                )
        END AS rn_ativa,
        CASE 
            WHEN TP_SITUACAO_FUNCIONAMENTO IN (2, 3, 4) THEN 
                ROW_NUMBER() OVER (
                    PARTITION BY CO_ENTIDADE, (TP_SITUACAO_FUNCIONAMENTO IN (2, 3, 4)) 
                    ORDER BY ano ASC
                )
        END AS rn_inativa
    FROM base_anual
),
contagem_anual AS (
    SELECT 
        ano,
        -- 1. Retrato de escolas únicas no respectivo ano
        COUNT(DISTINCT CO_ENTIDADE) FILTER (WHERE TP_SITUACAO_FUNCIONAMENTO = 1) AS ativas_no_ano,
        COUNT(DISTINCT CO_ENTIDADE) FILTER (WHERE TP_SITUACAO_FUNCIONAMENTO IN (2, 3, 4)) AS inativas_no_ano,
        COUNT(DISTINCT CO_ENTIDADE) FILTER (WHERE TP_SITUACAO_FUNCIONAMENTO = 2) AS paralisadas_no_ano,
        COUNT(DISTINCT CO_ENTIDADE) FILTER (WHERE TP_SITUACAO_FUNCIONAMENTO IN (3, 4)) AS extintas_no_ano,

        -- 2. Escolas únicas inéditas no ano (1ª aparição na série 2016-2025, sem dupla contagem interanual)
        COUNT(DISTINCT CO_ENTIDADE) FILTER (WHERE TP_SITUACAO_FUNCIONAMENTO = 1 AND rn_ativa = 1) AS novas_unicas_ativas,
        COUNT(DISTINCT CO_ENTIDADE) FILTER (WHERE TP_SITUACAO_FUNCIONAMENTO IN (2, 3, 4) AND rn_inativa = 1) AS novas_unicas_inativas
    FROM marcacao_primeira_vez
    GROUP BY ano
)
SELECT 
    ano,
    -- Estoque no ano
    ativas_no_ano,
    inativas_no_ano,
    paralisadas_no_ano,
    extintas_no_ano,

    -- Acumulado de registros escola-ano (soma simples ano a ano)
    SUM(ativas_no_ano) OVER (ORDER BY ano ASC ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS acum_escola_ano_ativas,
    SUM(inativas_no_ano) OVER (ORDER BY ano ASC ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS acum_escola_ano_inativas,

    -- Novas escolas únicas naquele ano (1ª ocorrência)
    novas_unicas_ativas,
    novas_unicas_inativas,

    -- Acumulado REAL de escolas únicas distintas até o ano (sem dupla contagem entre anos)
    SUM(novas_unicas_ativas) OVER (ORDER BY ano ASC ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS acum_unicas_ativas,
    SUM(novas_unicas_inativas) OVER (ORDER BY ano ASC ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS acum_unicas_inativas
FROM contagem_anual
ORDER BY ano ASC;
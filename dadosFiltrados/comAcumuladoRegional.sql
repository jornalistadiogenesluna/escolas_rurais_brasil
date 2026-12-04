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
marcacao_primeira_vez AS (
    SELECT 
        ano,
        SG_UF,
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
    WHERE SG_UF IS NOT NULL AND SG_UF != ''
),
contagem_uf_ano AS (
    SELECT 
        SG_UF,
        ano,
        COUNT(DISTINCT CO_ENTIDADE) FILTER (WHERE TP_SITUACAO_FUNCIONAMENTO = 1) AS ativas_no_ano,
        COUNT(DISTINCT CO_ENTIDADE) FILTER (WHERE TP_SITUACAO_FUNCIONAMENTO IN (2, 3, 4)) AS inativas_no_ano,
        COUNT(DISTINCT CO_ENTIDADE) FILTER (WHERE TP_SITUACAO_FUNCIONAMENTO = 1 AND rn_ativa = 1) AS novas_unicas_ativas,
        COUNT(DISTINCT CO_ENTIDADE) FILTER (WHERE TP_SITUACAO_FUNCIONAMENTO IN (2, 3, 4) AND rn_inativa = 1) AS novas_unicas_inativas
    FROM marcacao_primeira_vez
    GROUP BY SG_UF, ano
)
SELECT 
    SG_UF,
    ano,
    ativas_no_ano,
    inativas_no_ano,
    novas_unicas_ativas,
    novas_unicas_inativas,
    -- Acumulado de escolas únicas distintas por UF até o ano
    SUM(novas_unicas_ativas) OVER (
        PARTITION BY SG_UF 
        ORDER BY ano ASC 
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ) AS acum_unicas_ativas_uf,
    SUM(novas_unicas_inativas) OVER (
        PARTITION BY SG_UF 
        ORDER BY ano ASC 
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ) AS acum_unicas_inativas_uf
FROM contagem_uf_ano
ORDER BY SG_UF ASC, ano ASC;
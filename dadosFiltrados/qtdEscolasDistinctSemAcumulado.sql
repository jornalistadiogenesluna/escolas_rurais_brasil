WITH tabelas AS (
    SELECT 2016 AS ano, CO_ENTIDADE, SG_UF, TP_SITUACAO_FUNCIONAMENTO FROM escolasRurais2016 WHERE TP_SITUACAO_FUNCIONAMENTO IN (2, 3, 4)
    UNION ALL
    SELECT 2017 AS ano, CO_ENTIDADE, SG_UF, TP_SITUACAO_FUNCIONAMENTO FROM escolasRurais2017 WHERE TP_SITUACAO_FUNCIONAMENTO IN (2, 3, 4)
    UNION ALL
    SELECT 2018 AS ano, CO_ENTIDADE, SG_UF, TP_SITUACAO_FUNCIONAMENTO FROM escolasRurais2018 WHERE TP_SITUACAO_FUNCIONAMENTO IN (2, 3, 4)
    UNION ALL
    SELECT 2019 AS ano, CO_ENTIDADE, SG_UF, TP_SITUACAO_FUNCIONAMENTO FROM escolasRurais2019 WHERE TP_SITUACAO_FUNCIONAMENTO IN (2, 3, 4)
    UNION ALL
    SELECT 2020 AS ano, CO_ENTIDADE, SG_UF, TP_SITUACAO_FUNCIONAMENTO FROM escolasRurais2020 WHERE TP_SITUACAO_FUNCIONAMENTO IN (2, 3, 4)
    UNION ALL
    SELECT 2021 AS ano, CO_ENTIDADE, SG_UF, TP_SITUACAO_FUNCIONAMENTO FROM escolasRurais2021 WHERE TP_SITUACAO_FUNCIONAMENTO IN (2, 3, 4)
    UNION ALL
    SELECT 2022 AS ano, CO_ENTIDADE, SG_UF, TP_SITUACAO_FUNCIONAMENTO FROM escolasRurais2022 WHERE TP_SITUACAO_FUNCIONAMENTO IN (2, 3, 4)
    UNION ALL
    SELECT 2023 AS ano, CO_ENTIDADE, SG_UF, TP_SITUACAO_FUNCIONAMENTO FROM escolasRurais2023 WHERE TP_SITUACAO_FUNCIONAMENTO IN (2, 3, 4)
    UNION ALL
    SELECT 2024 AS ano, CO_ENTIDADE, SG_UF, TP_SITUACAO_FUNCIONAMENTO FROM escolasRurais2024 WHERE TP_SITUACAO_FUNCIONAMENTO IN (2, 3, 4)
    UNION ALL
    SELECT 2025 AS ano, CO_ENTIDADE, SG_UF, TP_SITUACAO_FUNCIONAMENTO FROM escolasRurais2025 WHERE TP_SITUACAO_FUNCIONAMENTO IN (2, 3, 4)
),
primeira_ocorrencia AS (
    SELECT 
        CO_ENTIDADE,
        SG_UF,
        ano AS primeiro_ano_inativa,
        TP_SITUACAO_FUNCIONAMENTO,
        ROW_NUMBER() OVER (
            PARTITION BY CO_ENTIDADE 
            ORDER BY ano ASC
        ) AS rn
    FROM tabelas
),
resumo_uf AS (
    SELECT 
        SG_UF,
        COUNT(DISTINCT CO_ENTIDADE) AS acumulado_2016_2025_inativas_rurais,
        COUNT(DISTINCT CO_ENTIDADE) FILTER (WHERE TP_SITUACAO_FUNCIONAMENTO = 2) AS paralisadas,
        COUNT(DISTINCT CO_ENTIDADE) FILTER (WHERE TP_SITUACAO_FUNCIONAMENTO IN (3, 4)) AS extintas,
        COUNT(*) FILTER (WHERE primeiro_ano_inativa = 2016) AS total_2016,
        COUNT(*) FILTER (WHERE primeiro_ano_inativa = 2017) AS total_2017,
        COUNT(*) FILTER (WHERE primeiro_ano_inativa = 2018) AS total_2018,
        COUNT(*) FILTER (WHERE primeiro_ano_inativa = 2019) AS total_2019,
        COUNT(*) FILTER (WHERE primeiro_ano_inativa = 2020) AS total_2020,
        COUNT(*) FILTER (WHERE primeiro_ano_inativa = 2021) AS total_2021,
        COUNT(*) FILTER (WHERE primeiro_ano_inativa = 2022) AS total_2022,
        COUNT(*) FILTER (WHERE primeiro_ano_inativa = 2023) AS total_2023,
        COUNT(*) FILTER (WHERE primeiro_ano_inativa = 2024) AS total_2024,
        COUNT(*) FILTER (WHERE primeiro_ano_inativa = 2025) AS total_2025
    FROM primeira_ocorrencia
    WHERE rn = 1
    GROUP BY SG_UF
),
resumo_com_total AS (
    SELECT 1 AS ordem, * FROM resumo_uf
    UNION ALL
    SELECT 
        2 AS ordem,
        'BRASIL' AS SG_UF,
        SUM(acumulado_2016_2025_inativas_rurais),
        SUM(paralisadas),
        SUM(extintas),
        SUM(total_2016),
        SUM(total_2017),
        SUM(total_2018),
        SUM(total_2019),
        SUM(total_2020),
        SUM(total_2021),
        SUM(total_2022),
        SUM(total_2023),
        SUM(total_2024),
        SUM(total_2025)
    FROM resumo_uf
)
SELECT 
    SG_UF,
    acumulado_2016_2025_inativas_rurais,
    paralisadas,
    extintas,

    total_2016,
    (total_2017 - total_2016) AS var_2016_2017,
    ROUND(((total_2017 - total_2016) * 100.0) / NULLIF(total_2016, 0), 2) AS var_pct_2016_2017,

    total_2017,
    (total_2018 - total_2017) AS var_2017_2018,
    ROUND(((total_2018 - total_2017) * 100.0) / NULLIF(total_2017, 0), 2) AS var_pct_2017_2018,

    total_2018,
    (total_2019 - total_2018) AS var_2018_2019,
    ROUND(((total_2019 - total_2018) * 100.0) / NULLIF(total_2018, 0), 2) AS var_pct_2018_2019,

    total_2019,
    (total_2020 - total_2019) AS var_2019_2020,
    ROUND(((total_2020 - total_2019) * 100.0) / NULLIF(total_2019, 0), 2) AS var_pct_2019_2020,

    total_2020,
    (total_2021 - total_2020) AS var_2020_2021,
    ROUND(((total_2021 - total_2020) * 100.0) / NULLIF(total_2020, 0), 2) AS var_pct_2020_2021,

    total_2021,
    (total_2022 - total_2021) AS var_2021_2022,
    ROUND(((total_2022 - total_2021) * 100.0) / NULLIF(total_2021, 0), 2) AS var_pct_2021_2022,

    total_2022,
    (total_2023 - total_2022) AS var_2022_2023,
    ROUND(((total_2023 - total_2022) * 100.0) / NULLIF(total_2022, 0), 2) AS var_pct_2022_2023,

    total_2023,
    (total_2024 - total_2023) AS var_2023_2024,
    ROUND(((total_2024 - total_2023) * 100.0) / NULLIF(total_2023, 0), 2) AS var_pct_2023_2024,

    total_2024,
    (total_2025 - total_2024) AS var_2024_2025,
    ROUND(((total_2025 - total_2024) * 100.0) / NULLIF(total_2024, 0), 2) AS var_pct_2024_2025,

    total_2025,
    (total_2025 - total_2016) AS var_saldo_2016_2025,
    ROUND(((total_2025 - total_2016) * 100.0) / NULLIF(total_2016, 0), 2) AS var_pct_saldo_2016_2025
FROM resumo_com_total
ORDER BY ordem ASC, acumulado_2016_2025_inativas_rurais DESC;
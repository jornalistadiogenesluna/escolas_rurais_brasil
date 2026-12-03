WITH tabelas AS (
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
resumo_uf AS (
    SELECT 
        SG_UF,
        COUNT(*) AS acumulado_2016_2025_inativas_rurais,
        COUNT(*) FILTER (WHERE TP_SITUACAO_FUNCIONAMENTO = 2) AS paralisadas,
        COUNT(*) FILTER (WHERE TP_SITUACAO_FUNCIONAMENTO IN (3, 4)) AS extintas,
        COUNT(*) FILTER (WHERE ano = 2016) AS total_2016,
        COUNT(*) FILTER (WHERE ano = 2017) AS total_2017,
        COUNT(*) FILTER (WHERE ano = 2018) AS total_2018,
        COUNT(*) FILTER (WHERE ano = 2019) AS total_2019,
        COUNT(*) FILTER (WHERE ano = 2020) AS total_2020,
        COUNT(*) FILTER (WHERE ano = 2021) AS total_2021,
        COUNT(*) FILTER (WHERE ano = 2022) AS total_2022,
        COUNT(*) FILTER (WHERE ano = 2023) AS total_2023,
        COUNT(*) FILTER (WHERE ano = 2024) AS total_2024,
        COUNT(*) FILTER (WHERE ano = 2025) AS total_2025
    FROM tabelas
    WHERE TP_SITUACAO_FUNCIONAMENTO IN (2, 3, 4)
    GROUP BY SG_UF
)
SELECT 
    SG_UF,
    acumulado_2016_2025_inativas_rurais,
    paralisadas,
    extintas,
    total_2016,
    (total_2017 - total_2016) AS var_2016_2017,
    total_2017,
    (total_2018 - total_2017) AS var_2017_2018,
    total_2018,
    (total_2019 - total_2018) AS var_2018_2019,
    total_2019,
    (total_2020 - total_2019) AS var_2019_2020,
    total_2020,
    (total_2021 - total_2020) AS var_2020_2021,
    total_2021,
    (total_2022 - total_2021) AS var_2021_2022,
    total_2022,
    (total_2023 - total_2022) AS var_2022_2023,
    total_2023,
    (total_2024 - total_2023) AS var_2023_2024,
    total_2024,
    (total_2025 - total_2024) AS var_2024_2025,
    total_2025,
    (total_2025 - total_2016) AS var_saldo_2016_2025
FROM resumo_uf
ORDER BY acumulado_2016_2025_inativas_rurais DESC;
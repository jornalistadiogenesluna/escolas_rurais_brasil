CREATE VIEW IF NOT EXISTS vw_fluxo_anual_rurais_2016_2025 AS
WITH rurais_2016_2025 AS (
    SELECT 2016 AS ano, CO_ENTIDADE, TRIM(NO_UF) AS NO_UF, TP_SITUACAO_FUNCIONAMENTO, COALESCE(CAST(QT_MAT_BAS AS INTEGER), 0) AS mat, COALESCE(CAST(QT_DOC_BAS AS INTEGER), 0) AS doc FROM escolasRurais2016
    UNION ALL
    SELECT 2017 AS ano, CO_ENTIDADE, TRIM(NO_UF) AS NO_UF, TP_SITUACAO_FUNCIONAMENTO, COALESCE(CAST(QT_MAT_BAS AS INTEGER), 0) AS mat, COALESCE(CAST(QT_DOC_BAS AS INTEGER), 0) AS doc FROM escolasRurais2017
    UNION ALL
    SELECT 2018 AS ano, CO_ENTIDADE, TRIM(NO_UF) AS NO_UF, TP_SITUACAO_FUNCIONAMENTO, COALESCE(CAST(QT_MAT_BAS AS INTEGER), 0) AS mat, COALESCE(CAST(QT_DOC_BAS AS INTEGER), 0) AS doc FROM escolasRurais2018
    UNION ALL
    SELECT 2019 AS ano, CO_ENTIDADE, TRIM(NO_UF) AS NO_UF, TP_SITUACAO_FUNCIONAMENTO, COALESCE(CAST(QT_MAT_BAS AS INTEGER), 0) AS mat, COALESCE(CAST(QT_DOC_BAS AS INTEGER), 0) AS doc FROM escolasRurais2019
    UNION ALL
    SELECT 2020 AS ano, CO_ENTIDADE, TRIM(NO_UF) AS NO_UF, TP_SITUACAO_FUNCIONAMENTO, COALESCE(CAST(QT_MAT_BAS AS INTEGER), 0) AS mat, COALESCE(CAST(QT_DOC_BAS AS INTEGER), 0) AS doc FROM escolasRurais2020
    UNION ALL
    SELECT 2021 AS ano, CO_ENTIDADE, TRIM(NO_UF) AS NO_UF, TP_SITUACAO_FUNCIONAMENTO, COALESCE(CAST(QT_MAT_BAS AS INTEGER), 0) AS mat, COALESCE(CAST(QT_DOC_BAS AS INTEGER), 0) AS doc FROM escolasRurais2021
    UNION ALL
    SELECT 2022 AS ano, CO_ENTIDADE, TRIM(NO_UF) AS NO_UF, TP_SITUACAO_FUNCIONAMENTO, COALESCE(CAST(QT_MAT_BAS AS INTEGER), 0) AS mat, COALESCE(CAST(QT_DOC_BAS AS INTEGER), 0) AS doc FROM escolasRurais2022
    UNION ALL
    SELECT 2023 AS ano, CO_ENTIDADE, TRIM(NO_UF) AS NO_UF, TP_SITUACAO_FUNCIONAMENTO, COALESCE(CAST(QT_MAT_BAS AS INTEGER), 0) AS mat, COALESCE(CAST(QT_DOC_BAS AS INTEGER), 0) AS doc FROM escolasRurais2023
    UNION ALL
    SELECT 2024 AS ano, CO_ENTIDADE, TRIM(NO_UF) AS NO_UF, TP_SITUACAO_FUNCIONAMENTO, COALESCE(CAST(QT_MAT_BAS AS INTEGER), 0) AS mat, COALESCE(CAST(QT_DOC_BAS AS INTEGER), 0) AS doc FROM escolasRurais2024
    UNION ALL
    SELECT
        2025 AS ano,
        e.CO_ENTIDADE,
        TRIM(e.NO_UF) AS NO_UF,
        e.TP_SITUACAO_FUNCIONAMENTO,
        COALESCE(m.mat, 0) AS mat,
        COALESCE(d.doc, 0) AS doc
    FROM escolasRurais2025 AS e
    LEFT JOIN (
        SELECT CO_ENTIDADE, SUM(COALESCE(QT_MAT_BAS, 0)) AS mat
        FROM Tabela_Matricula_2025_V2
        WHERE CO_ENTIDADE IS NOT NULL
        GROUP BY CO_ENTIDADE
    ) AS m ON e.CO_ENTIDADE = m.CO_ENTIDADE
    LEFT JOIN (
        SELECT CO_ENTIDADE, SUM(COALESCE(QT_DOC_BAS, 0)) AS doc
        FROM Tabela_Docente_2025_V2
        WHERE CO_ENTIDADE IS NOT NULL
        GROUP BY CO_ENTIDADE
    ) AS d ON e.CO_ENTIDADE = d.CO_ENTIDADE
),
dedup_ano AS (
    SELECT
        ano,
        CO_ENTIDADE,
        NO_UF,
        MIN(TP_SITUACAO_FUNCIONAMENTO) AS situacao,
        MAX(mat) AS mat,
        MAX(doc) AS doc
    FROM rurais_2016_2025
    WHERE CO_ENTIDADE IS NOT NULL
      AND NO_UF IS NOT NULL
      AND NO_UF <> ''
    GROUP BY ano, CO_ENTIDADE, NO_UF
),
fluxo AS (
    SELECT
        ano,
        NO_UF,
        mat,
        doc,
        CASE
            WHEN LAG(ano) OVER (PARTITION BY CO_ENTIDADE ORDER BY ano) IS NULL
              OR LAG(ano) OVER (PARTITION BY CO_ENTIDADE ORDER BY ano) <> ano - 1
            THEN 1 ELSE 0
        END AS eh_nova,
        CASE WHEN situacao = 1 THEN 1 ELSE 0 END AS eh_ativa,
        CASE
            WHEN situacao = 2
             AND COALESCE(LAG(situacao) OVER (PARTITION BY CO_ENTIDADE ORDER BY ano), -1) <> 2
            THEN 1 ELSE 0
        END AS eh_paralisada_no_ano,
        CASE WHEN situacao = 3 THEN 1 ELSE 0 END AS eh_extinta
    FROM dedup_ano
),
agregado AS (
    SELECT
        ano,
        NO_UF,
        0 AS eh_total,
        COUNT(*) AS qtd_escolas_na_base,
        SUM(eh_nova) AS novas_escolas,
        SUM(eh_ativa) AS ativas_no_ano,
        SUM(eh_paralisada_no_ano) AS paralisadas_no_ano,
        SUM(eh_extinta) AS extintas_no_ano,
        SUM(mat) AS total_matriculas,
        SUM(doc) AS total_docentes
    FROM fluxo
    GROUP BY ano, NO_UF

    UNION ALL

    SELECT
        ano,
        'TOTAL_BRASIL' AS NO_UF,
        1 AS eh_total,
        COUNT(*) AS qtd_escolas_na_base,
        SUM(eh_nova) AS novas_escolas,
        SUM(eh_ativa) AS ativas_no_ano,
        SUM(eh_paralisada_no_ano) AS paralisadas_no_ano,
        SUM(eh_extinta) AS extintas_no_ano,
        SUM(mat) AS total_matriculas,
        SUM(doc) AS total_docentes
    FROM fluxo
    GROUP BY ano
)
SELECT
    ano,
    NO_UF,
    qtd_escolas_na_base,
    CASE WHEN novas_escolas > 0 THEN 'SIM' ELSE 'NAO' END AS houve_novas_escolas,
    novas_escolas,
    CASE WHEN paralisadas_no_ano > 0 THEN 'SIM' ELSE 'NAO' END AS houve_paralisadas_no_ano,
    paralisadas_no_ano,
    CASE WHEN extintas_no_ano > 0 THEN 'SIM' ELSE 'NAO' END AS houve_extintas_no_ano,
    extintas_no_ano,
    ativas_no_ano,
    total_matriculas,
    total_docentes,
    CASE
        WHEN total_docentes > 0
            THEN ROUND(CAST(total_matriculas AS REAL) / total_docentes, 2)
        ELSE NULL
    END AS razao_aluno_docente
FROM agregado
ORDER BY ano, eh_total, NO_UF;
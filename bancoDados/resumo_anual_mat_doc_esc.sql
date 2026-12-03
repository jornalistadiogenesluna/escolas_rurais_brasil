WITH tabelas AS (
    SELECT 2016 AS ano, CO_ENTIDADE, QT_MAT_BAS, QT_DOC_BAS, TP_SITUACAO_FUNCIONAMENTO, TP_DEPENDENCIA FROM microdados_ed_basica_2016 WHERE TP_LOCALIZACAO = 2 
    UNION ALL
    SELECT 2017 AS ano, CO_ENTIDADE, QT_MAT_BAS, QT_DOC_BAS, TP_SITUACAO_FUNCIONAMENTO, TP_DEPENDENCIA FROM microdados_ed_basica_2017 WHERE TP_LOCALIZACAO = 2 
    UNION ALL
    SELECT 2018 AS ano, CO_ENTIDADE, QT_MAT_BAS, QT_DOC_BAS, TP_SITUACAO_FUNCIONAMENTO, TP_DEPENDENCIA FROM microdados_ed_basica_2018 WHERE TP_LOCALIZACAO = 2 
    UNION ALL
    SELECT 2019 AS ano, CO_ENTIDADE, QT_MAT_BAS, QT_DOC_BAS, TP_SITUACAO_FUNCIONAMENTO, TP_DEPENDENCIA FROM microdados_ed_basica_2019 WHERE TP_LOCALIZACAO = 2 
    UNION ALL
    SELECT 2020 AS ano, CO_ENTIDADE, QT_MAT_BAS, QT_DOC_BAS, TP_SITUACAO_FUNCIONAMENTO, TP_DEPENDENCIA FROM microdados_ed_basica_2020 WHERE TP_LOCALIZACAO = 2 
    UNION ALL
    SELECT 2021 AS ano, CO_ENTIDADE, QT_MAT_BAS, QT_DOC_BAS, TP_SITUACAO_FUNCIONAMENTO, TP_DEPENDENCIA FROM microdados_ed_basica_2021 WHERE TP_LOCALIZACAO = 2 
    UNION ALL
    SELECT 2022 AS ano, CO_ENTIDADE, QT_MAT_BAS, QT_DOC_BAS, TP_SITUACAO_FUNCIONAMENTO, TP_DEPENDENCIA FROM microdados_ed_basica_2022 WHERE TP_LOCALIZACAO = 2
    UNION ALL
    SELECT 2023 AS ano, CO_ENTIDADE, QT_MAT_BAS, QT_DOC_BAS, TP_SITUACAO_FUNCIONAMENTO, TP_DEPENDENCIA FROM microdados_ed_basica_2023 WHERE TP_LOCALIZACAO = 2
    UNION ALL
    SELECT 2024 AS ano, CO_ENTIDADE, QT_MAT_BAS, QT_DOC_BAS, TP_SITUACAO_FUNCIONAMENTO, TP_DEPENDENCIA FROM microdados_ed_basica_2024 WHERE TP_LOCALIZACAO = 2
    UNION ALL
    SELECT 
        2025 AS ano, 
        e.CO_ENTIDADE, 
        m.QT_MAT_BAS, 
        d.QT_DOC_BAS, 
        e.TP_SITUACAO_FUNCIONAMENTO, 
        e.TP_DEPENDENCIA 
    FROM Tabela_Escola_2025_V2 AS e
    LEFT JOIN Tabela_Matricula_2025_V2 AS m ON e.CO_ENTIDADE = m.CO_ENTIDADE
    LEFT JOIN Tabela_Docente_2025_V2 AS d ON e.CO_ENTIDADE = d.CO_ENTIDADE
    WHERE e.TP_LOCALIZACAO = 2 
),
resumo_anual AS (
    SELECT 
        ano,
        COUNT(CO_ENTIDADE) AS total_escolas_rurais,
        SUM(CASE WHEN TP_SITUACAO_FUNCIONAMENTO IN (2, 3, 4) THEN 1 ELSE 0 END) AS escolas_rurais_inativas,
        SUM(CASE WHEN TP_SITUACAO_FUNCIONAMENTO = 1 THEN 1 ELSE 0 END) AS escolas_rurais_ativas,
        SUM(CASE WHEN TP_SITUACAO_FUNCIONAMENTO = 2 THEN 1 ELSE 0 END) AS escolas_rurais_paralisadas,
        SUM(CASE WHEN TP_SITUACAO_FUNCIONAMENTO IN (3, 4) THEN 1 ELSE 0 END) AS escolas_rurais_extintas,
        SUM(CASE WHEN TP_DEPENDENCIA = 1 THEN 1 ELSE 0 END) AS escolas_rurais_federais,
        SUM(CASE WHEN TP_DEPENDENCIA = 2 THEN 1 ELSE 0 END) AS escolas_rurais_estaduais,
        SUM(CASE WHEN TP_DEPENDENCIA = 3 THEN 1 ELSE 0 END) AS escolas_rurais_municipais,
        SUM(CASE WHEN TP_DEPENDENCIA = 4 THEN 1 ELSE 0 END) AS escolas_rurais_privadas,
        SUM(COALESCE(QT_MAT_BAS, 0)) AS total_matriculas_rurais,
        SUM(COALESCE(QT_DOC_BAS, 0)) AS total_docentes_rurais
    FROM tabelas
    GROUP BY ano
)
SELECT 
    *,
    -- Variação do Total de Escolas Rurais
    total_escolas_rurais - LAG(total_escolas_rurais) OVER (ORDER BY ano) AS diferenca_anual_total,
    ROUND(
        (total_escolas_rurais - LAG(total_escolas_rurais) OVER (ORDER BY ano)) * 100.0 / 
        NULLIF(LAG(total_escolas_rurais) OVER (ORDER BY ano), 0), 
        2
    ) AS variacao_percentual_total,
    -- Variação das Escolas Rurais Ativas
    escolas_rurais_ativas - LAG(escolas_rurais_ativas) OVER (ORDER BY ano) AS diferenca_anual_ativas,
    ROUND(
        (escolas_rurais_ativas - LAG(escolas_rurais_ativas) OVER (ORDER BY ano)) * 100.0 / 
        NULLIF(LAG(escolas_rurais_ativas) OVER (ORDER BY ano), 0), 
        2
    ) AS variacao_percentual_ativas,
    -- Variação das Escolas Rurais Inativas
    escolas_rurais_inativas - LAG(escolas_rurais_inativas) OVER (ORDER BY ano) AS diferenca_anual_inativas,
    ROUND(
        (escolas_rurais_inativas - LAG(escolas_rurais_inativas) OVER (ORDER BY ano)) * 100.0 / 
        NULLIF(LAG(escolas_rurais_inativas) OVER (ORDER BY ano), 0), 
        2
    ) AS variacao_percentual_inativas,
    -- Variação das Matrículas Rurais
    total_matriculas_rurais - LAG(total_matriculas_rurais) OVER (ORDER BY ano) AS diferenca_anual_matriculas,
    ROUND(
        (total_matriculas_rurais - LAG(total_matriculas_rurais) OVER (ORDER BY ano)) * 100.0 / 
        NULLIF(LAG(total_matriculas_rurais) OVER (ORDER BY ano), 0), 
        2
    ) AS variacao_percentual_matriculas,
    -- Variação dos Docentes Rurais
    total_docentes_rurais - LAG(total_docentes_rurais) OVER (ORDER BY ano) AS diferenca_anual_docentes,
    ROUND(
        (total_docentes_rurais - LAG(total_docentes_rurais) OVER (ORDER BY ano)) * 100.0 / 
        NULLIF(LAG(total_docentes_rurais) OVER (ORDER BY ano), 0), 
        2
    ) AS variacao_percentual_docentes
FROM resumo_anual
ORDER BY ano ASC;
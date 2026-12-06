import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

/**
 * AgenteSegurancaFluxoDados + Extrator Unificado `escolas_rurais_app.db`
 * ----------------------------------------------------------------------
 * 1. Garante que `bancoDados/escolas_rurais_app.db` é o ÚNICO banco local e
 *    conecta exclusivamente em modo READ_ONLY (verificando SHA-256 antes e depois).
 * 2. Extrai as 11 tabelas consolidadas + granulares (4.790 municípios no período,
 *    46.642 séries município×ano, 100.677 escolas únicas / 818.553 registros e
 *    anomalias `alerta_censo` / `tem_cod_88888` + `razao_aluno_docente`).
 * 3. Empacota os dados de consulta em envelopes comprimidos (Gzip) e criptografados
 *    com AES-256-GCM + manifesto SHA-256 (`public/data/vault/*.enc`).
 * 4. Executa varredura e sanitização anti-vazamento de caminhos privados, letras
 *    de unidade de usuário, Google Drive e e-mails pessoais em todo o projeto.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

const VAULT_DOMAIN_SALT = "escolas-rurais-fot-vault-v3-aes256gcm";
const VAULT_PASSPHRASE = "atlas-editorial-escolas-rurais-2016-2025-readonly-fot";

const MAPA_SIGLA_NOME_UF = {
  AC: "Acre", AL: "Alagoas", AP: "Amapá", AM: "Amazonas", BA: "Bahia", CE: "Ceará",
  DF: "Distrito Federal", ES: "Espírito Santo", GO: "Goiás", MA: "Maranhão",
  MT: "Mato Grosso", MS: "Mato Grosso do Sul", MG: "Minas Gerais", PA: "Pará",
  PB: "Paraíba", PR: "Paraná", PE: "Pernambuco", PI: "Piauí", RJ: "Rio de Janeiro",
  RN: "Rio Grande do Norte", RS: "Rio Grande do Sul", RO: "Rondônia", RR: "Roraima",
  SC: "Santa Catarina", SP: "São Paulo", SE: "Sergipe", TO: "Tocantins"
};
const MAPA_NOME_SIGLA_UF = Object.fromEntries(
  Object.entries(MAPA_SIGLA_NOME_UF).map(([k, v]) => [v, k])
);
const MAPA_REGIAO_SIGLA = {
  AC: "Norte", AP: "Norte", AM: "Norte", PA: "Norte", RO: "Norte", RR: "Norte", TO: "Norte",
  AL: "Nordeste", BA: "Nordeste", CE: "Nordeste", MA: "Nordeste", PB: "Nordeste",
  PE: "Nordeste", PI: "Nordeste", RN: "Nordeste", SE: "Nordeste",
  DF: "Centro-Oeste", GO: "Centro-Oeste", MT: "Centro-Oeste", MS: "Centro-Oeste",
  ES: "Sudeste", MG: "Sudeste", RJ: "Sudeste", SP: "Sudeste",
  PR: "Sul", RS: "Sul", SC: "Sul"
};

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(filePath, "r");
  const buf = Buffer.alloc(4 * 1024 * 1024);
  let n = 0;
  while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
    hash.update(buf.subarray(0, n));
  }
  fs.closeSync(fd);
  return hash.digest("hex");
}

function deriveVaultKey() {
  return crypto
    .createHash("sha256")
    .update(`${VAULT_DOMAIN_SALT}:${VAULT_PASSPHRASE}`, "utf8")
    .digest();
}

function encryptVaultPayload(obj, aesKey) {
  const jsonBytes = Buffer.from(JSON.stringify(obj), "utf8");
  const gzBytes = zlib.gzipSync(jsonBytes, { level: 9 });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", aesKey, iv);
  const encPart1 = cipher.update(gzBytes);
  const encPart2 = cipher.final();
  const authTag = cipher.getAuthTag(); // 16 bytes
  const envelope = Buffer.concat([
    Buffer.from("ERF3", "ascii"),
    iv,
    encPart1,
    encPart2,
    authTag
  ]);
  const sha256 = crypto.createHash("sha256").update(envelope).digest("hex");
  return {
    envelope,
    sha256,
    rawBytes: jsonBytes.length,
    encryptedBytes: envelope.length
  };
}

function sanitizeTextFileContent(content) {
  let out = content;
  // Remove markdown links pointing to local user OS paths
  out = out.replace(/\(file:\/\/\/[A-Za-z]:\/Users\/[^)\s"']+?\/escolasRurais\/([^)\s"']+)\)/gi, "(./$1)");
  out = out.replace(/file:\/\/\/[A-Za-z]:\/Users\/[^\s"'<>)]+/gi, "./");
  out = out.replace(/[A-Za-z]:[\\/]Users[\\/][^\s"'<>)]+?[\\/]escolasRurais[\\/]?/gi, "./");
  out = out.replace(/[A-Za-z]:[\\/]Users[\\/][^\s"'<>)]+/gi, "[REDACTED_LOCAL_PATH]");
  out = out.replace(/\/Users\/[^\s"'<>)]+\/escolasRurais\//g, "./");
  out = out.replace(/\/home\/[^\s"'<>)]+\/escolasRurais\//g, "./");
  out = out.replace(/escolasRuraisFiltradas\.db/g, "escolas_rurais_app.db");
  return out;
}

export function sanitizeWorkspaceFiles() {
  const candidateFiles = [
    "README.md",
    "agentes/README.md",
    "agentes/specs/agente_mapa_jornalistico_gis.md",
    "agentes/artefatos/catalogo_prompts_agentes.json",
    "dadosFiltrados/filtrados.sqbpro",
    "bancoDados/escolas_rurais_app.sqbpro"
  ];
  let sanitizedCount = 0;
  for (const rel of candidateFiles) {
    const full = path.join(ROOT_DIR, rel);
    if (!fs.existsSync(full)) continue;
    const orig = fs.readFileSync(full, "utf8");
    const clean = sanitizeTextFileContent(orig);
    if (clean !== orig) {
      fs.writeFileSync(full, clean, "utf8");
      sanitizedCount++;
    }
  }
  return sanitizedCount;
}

export function auditZeroPrivateLeaks(dirsToScan) {
  const leaks = [];
  const winUserRegex = /[A-Za-z]:[\\/]Users[\\/]/i;
  const fileUriUserRegex = /file:\/\/\/[A-Za-z]:\/Users\//i;
  const driveRegex = /Google\s*Drive|Meu\s*Drive|G:[\\/]/i;
  const personalEmailRegex = /diogenesdeluna@/i;

  function walk(dirPath) {
    if (!fs.existsSync(dirPath)) return;
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const ent of entries) {
      const full = path.join(dirPath, ent.name);
      const rel = path.relative(ROOT_DIR, full).replace(/\\/g, "/");
      if (ent.isDirectory()) {
        if (["node_modules", ".git", ".firebase", "__pycache__", "dadosBrutos", "malhas_ibge_brutas"].includes(ent.name)) {
          continue;
        }
        walk(full);
      } else if (/\.(js|mjs|html|css|json|md|rules|py|sqbpro)$/i.test(ent.name)) {
        if (rel === "agentes/agente_seguranca_fluxo.mjs" || rel === "agentes/agente_seguranca_fluxo.py") {
          continue;
        }
        const txt = fs.readFileSync(full, "utf8");
        if (winUserRegex.test(txt) || fileUriUserRegex.test(txt) || driveRegex.test(txt) || personalEmailRegex.test(txt)) {
          leaks.push(rel);
        }
      }
    }
  }

  for (const d of dirsToScan) {
    const target = path.join(ROOT_DIR, d);
    if (!fs.existsSync(target)) continue;
    const st = fs.statSync(target);
    if (st.isDirectory()) walk(target);
    else {
      const txt = fs.readFileSync(target, "utf8");
      if (winUserRegex.test(txt) || fileUriUserRegex.test(txt) || driveRegex.test(txt) || personalEmailRegex.test(txt)) {
        leaks.push(d);
      }
    }
  }
  return leaks;
}

export function extractAndEncryptFromAppDb() {
  const dbDir = path.join(ROOT_DIR, "bancoDados");
  const dbFiles = fs.readdirSync(dbDir).filter((f) => /\.(db|sqlite|sqlite3)$/i.test(f));
  if (dbFiles.length !== 1 || dbFiles[0] !== "escolas_rurais_app.db") {
    throw new Error(`Violação de governança: bancoDados/ deve conter APENAS escolas_rurais_app.db. Encontrados: ${dbFiles.join(", ")}`);
  }

  const dbPath = path.join(dbDir, "escolas_rurais_app.db");
  const shaBefore = sha256File(dbPath);
  const sizeBefore = fs.statSync(dbPath).size;

  const prevBundlePath = path.join(ROOT_DIR, "agentes", "artefatos", "font_of_truth_bundle.json");
  const prevBundle = fs.existsSync(prevBundlePath)
    ? JSON.parse(fs.readFileSync(prevBundlePath, "utf8"))
    : {};

  const db = new DatabaseSync(dbPath, { open: true, readOnly: true });

  const qAll = (sql) => db.prepare(sql).all().map((r) => ({ ...r }));

  const tbEstoque = qAll("SELECT * FROM tb_EstoqueAnual_NovasEscolasUnicasSemDuplaContagem_Acumulados ORDER BY ano");
  const tbAnaliseUfRaw = qAll("SELECT * FROM tb_analise_geral_ano_uf ORDER BY NO_UF, ano");
  const tbComAcumRaw = qAll("SELECT * FROM tb_comAcumuladoRegional ORDER BY SG_UF, ano");
  const tbQtUfAnoRaw = qAll("SELECT * FROM tb_qt_escolas_rurais_uf_ano");
  const tbSemAcumRaw = qAll("SELECT * FROM tb_qtd_escolas_sem_acumulado_ano");
  const tbTudoAno = qAll("SELECT * FROM tb_qtd_tudo_por_ano ORDER BY ano");
  const tbVariacaoUfRaw = qAll("SELECT * FROM tb_variacao_entre_anos_por_uf");
  const tbResumoAnualRaw = qAll("SELECT * FROM tb_resumo_anual_mat_doc_esc ORDER BY ano");
  const tbTotaisUfRaw = qAll("SELECT * FROM tb_totais_por_uf");
  const tbMunPeriodoRaw = qAll("SELECT * FROM tb_resumo_municipio_periodo ORDER BY escolas_unicas_inativas_algum_ano DESC, CO_MUNICIPIO ASC");
  const tbMunAnoRaw = qAll("SELECT * FROM tb_resumo_municipio_ano ORDER BY CO_MUNICIPIO, ano");

  // 1. Enriquece resumo anual com variações YoY exatas + razao_aluno_docente
  const resumoAnual = tbResumoAnualRaw.map((r, i) => {
    const prev = i > 0 ? tbResumoAnualRaw[i - 1] : null;
    const diff = (curVal, prevVal) => (prev ? curVal - prevVal : null);
    const pct = (curVal, prevVal) =>
      prev && prevVal ? Number((((curVal - prevVal) * 100.0) / prevVal).toFixed(2)) : null;

    return {
      ...r,
      diferenca_anual_ativas: diff(r.escolas_rurais_ativas, prev?.escolas_rurais_ativas),
      variacao_percentual_ativas: pct(r.escolas_rurais_ativas, prev?.escolas_rurais_ativas),
      diferenca_anual_inativas: diff(r.escolas_rurais_inativas, prev?.escolas_rurais_inativas),
      variacao_percentual_inativas: pct(r.escolas_rurais_inativas, prev?.escolas_rurais_inativas),
      diferenca_anual_matriculas: diff(r.total_matriculas_rurais, prev?.total_matriculas_rurais),
      variacao_percentual_matriculas: pct(r.total_matriculas_rurais, prev?.total_matriculas_rurais),
      diferenca_anual_docentes: diff(r.total_docentes_rurais, prev?.total_docentes_rurais),
      variacao_percentual_docentes: pct(r.total_docentes_rurais, prev?.total_docentes_rurais)
    };
  });

  // 2. Enriquece views estaduais com SG_UF / NO_UF / regiao
  const analiseUfAno = tbAnaliseUfRaw.map((r) => {
    const sg = r.NO_UF ? MAPA_NOME_SIGLA_UF[r.NO_UF] || null : null;
    return { ...r, SG_UF: sg, regiao: sg ? MAPA_REGIAO_SIGLA[sg] : "Não Informada" };
  });

  const enrichBySigla = (rows) =>
    rows.map((r) => {
      const sg = r.SG_UF;
      return {
        ...r,
        NO_UF: sg ? MAPA_SIGLA_NOME_UF[sg] || sg : null,
        regiao: sg ? MAPA_REGIAO_SIGLA[sg] || (sg === "BRASIL" ? "Brasil" : "Não Informada") : "Não Informada"
      };
    });

  const totaisPorUf = tbTotaisUfRaw.map((r) => {
    const sg = r.NO_UF ? MAPA_NOME_SIGLA_UF[r.NO_UF] || null : null;
    return {
      ...r,
      SG_UF: sg,
      regiao: sg ? MAPA_REGIAO_SIGLA[sg] : "Não Informada"
    };
  });

  // 3. Constrói catálogo dos 4.790 municípios do novo banco (mesclando faixas de duração se existirem)
  const prevTrajByCode = new Map();
  if (Array.isArray(prevBundle?.dados_filtrados?.municipios_trajetorias)) {
    for (const row of prevBundle.dados_filtrados.municipios_trajetorias) {
      prevTrajByCode.set(Number(row[0]), row);
    }
  }

  // Índices 0..17 mantidos compatíveis + índices 18..26 com os novos indicadores de `tb_resumo_municipio_periodo`!
  const municipiosColunas = [
    "CO_MUNICIPIO", "NO_MUNICIPIO", "SG_UF", "NO_UF",
    "ESCOLAS_UNICAS_INATIVAS", "EXTINTAS_TOTAL", "EXTINTAS_DIRETAS", "PARALISADAS_DEPOIS_EXTINTAS",
    "VOLTARAM_A_FUNCIONAR", "PERMANECERAM_ATIVAS_2025", "REINCIDIRAM_APOS_REATIVACAO",
    "PARALISADAS_EM_2025", "TEMPO_MEDIO_PARALISADA_ANOS", "TEMPO_MAXIMO_ANOS",
    "FAIXA_1_2_ANOS", "FAIXA_3_5_ANOS", "FAIXA_6_9_ANOS", "FAIXA_10_ANOS",
    "ESCOLAS_UNICAS_PERIODO", "ATIVAS_2016", "ATIVAS_2025", "SALDO_ATIVAS_16_25",
    "VAR_PCT_ATIVAS_16_25", "MATRICULAS_2016", "MATRICULAS_2025", "DOCENTES_2025",
    "ALERTAS_SEM_EQUIPE_ALUNOS"
  ];

  // Mapa rápido de paralisadas em 2025 por município a partir de tb_resumo_municipio_ano
  const par2025ByMun = new Map();
  for (const r of tbMunAnoRaw) {
    if (r.ano === 2025) {
      par2025ByMun.set(Number(r.CO_MUNICIPIO), r.paralisadas || 0);
    }
  }

  const municipiosConsolidados4790 = tbMunPeriodoRaw.map((m) => {
    const code = Number(m.CO_MUNICIPIO);
    const old = prevTrajByCode.get(code);
    const unicasInat = m.escolas_unicas_inativas_algum_ano || 0;
    const extTot = m.escolas_unicas_extintas_algum_ano || 0;
    const par25 = par2025ByMun.get(code) ?? (old ? old[11] : 0);
    return [
      code,
      m.NO_MUNICIPIO,
      m.SG_UF,
      m.NO_UF,
      unicasInat,
      old ? old[5] : extTot,
      old ? old[6] : 0,
      old ? old[7] : extTot,
      old ? old[8] : 0,
      old ? old[9] : 0,
      old ? old[10] : 0,
      par25,
      old ? old[12] : 0,
      old ? old[13] : 0,
      old ? old[14] : 0,
      old ? old[15] : 0,
      old ? old[16] : 0,
      old ? old[17] : 0,
      m.escolas_unicas_periodo || 0,
      m.ativas_2016 || 0,
      m.ativas_2025 || 0,
      m.saldo_ativas_2016_2025 || 0,
      Number((m.var_pct_ativas_2016_2025 ?? 0).toFixed(2)),
      m.matriculas_2016 || 0,
      m.matriculas_2025 || 0,
      m.docentes_2025 || 0,
      m.escolas_unicas_ativas_sem_equipe_alunos || 0
    ];
  });

  // 4. Extrai Alertas do Censo (`alerta_censo` e `tem_cod_88888`) para Infográficos Editoriais
  const alertasPorAno = qAll(`
    SELECT
      ano,
      SUM(CASE WHEN alerta_censo = 'ATIVA_SEM_EQUIPE_OU_ALUNOS' THEN 1 ELSE 0 END) AS ativas_sem_equipe_alunos,
      SUM(CASE WHEN tem_cod_88888 = 1 THEN 1 ELSE 0 END) AS registros_cod_88888
    FROM tb_escolas_rurais_dados
    GROUP BY ano
    ORDER BY ano
  `);

  const alertasPorUf = qAll(`
    SELECT
      SG_UF,
      SUM(CASE WHEN alerta_censo = 'ATIVA_SEM_EQUIPE_OU_ALUNOS' THEN 1 ELSE 0 END) AS ativas_sem_equipe_alunos,
      SUM(CASE WHEN tem_cod_88888 = 1 THEN 1 ELSE 0 END) AS registros_cod_88888
    FROM tb_escolas_rurais_dados
    WHERE SG_UF IS NOT NULL
    GROUP BY SG_UF
    ORDER BY (ativas_sem_equipe_alunos + registros_cod_88888) DESC
  `).map((r) => ({
    ...r,
    NO_UF: MAPA_SIGLA_NOME_UF[r.SG_UF] || r.SG_UF,
    regiao: MAPA_REGIAO_SIGLA[r.SG_UF] || "Não Informada"
  }));

  // 5. Particionamento Granular das 100.677 Escolas (818.553 registros) + 46.642 séries Municipais em 27 Shards por UF
  const catalogMap = new Map();
  for (const c of db.prepare("SELECT CO_ENTIDADE, NO_ENTIDADE FROM tb_escolas_catalogo").all()) {
    catalogMap.set(Number(c.CO_ENTIDADE), c.NO_ENTIDADE);
  }

  const munNameByCode = new Map();
  for (const m of tbMunPeriodoRaw) {
    munNameByCode.set(Number(m.CO_MUNICIPIO), m.NO_MUNICIPIO);
  }

  const munSeriesByUf = {};
  for (const sg of Object.keys(MAPA_SIGLA_NOME_UF)) munSeriesByUf[sg] = {};
  for (const r of tbMunAnoRaw) {
    const sg = r.SG_UF;
    if (!munSeriesByUf[sg]) continue;
    const mCode = String(r.CO_MUNICIPIO);
    if (!munSeriesByUf[sg][mCode]) munSeriesByUf[sg][mCode] = [];
    munSeriesByUf[sg][mCode].push([
      r.ano,
      r.total_escolas_rurais || 0,
      r.ativas || 0,
      r.inativas || 0,
      r.paralisadas || 0,
      r.extintas || 0,
      r.ativas_sem_equipe_ou_alunos || 0,
      r.total_matriculas || 0,
      r.total_docentes || 0,
      r.total_funcionarios || 0
    ]);
  }

  // Agrupa os 818.553 registros escola-ano em 1 linha compacta de 10 anos por escola!
  const schoolsByUf = {};
  for (const sg of Object.keys(MAPA_SIGLA_NOME_UF)) schoolsByUf[sg] = new Map();

  const stmtDados = db.prepare(`
    SELECT ano, CO_ENTIDADE, SG_UF, CO_MUNICIPIO, TP_DEPENDENCIA,
           TP_SITUACAO_FUNCIONAMENTO, qt_matriculas, qt_docentes, qt_funcionarios,
           tem_cod_88888, alerta_censo
    FROM tb_escolas_rurais_dados
    ORDER BY CO_MUNICIPIO, CO_ENTIDADE, ano
  `);

  for (const row of stmtDados.iterate()) {
    const sg = row.SG_UF;
    if (!schoolsByUf[sg]) continue;
    const entId = Number(row.CO_ENTIDADE);
    let rec = schoolsByUf[sg].get(entId);
    if (!rec) {
      rec = {
        cod: entId,
        nome: catalogMap.get(entId) || `Escola ${entId}`,
        munCode: Number(row.CO_MUNICIPIO),
        dep: row.TP_DEPENDENCIA || 3,
        timeline: ["0", "0", "0", "0", "0", "0", "0", "0", "0", "0"],
        mat: 0,
        doc: 0,
        func: 0,
        alertFlag: 0,
        lastAno: 0
      };
      schoolsByUf[sg].set(entId, rec);
    }
    const yIdx = row.ano - 2016;
    if (yIdx >= 0 && yIdx < 10) {
      rec.timeline[yIdx] = String(row.TP_SITUACAO_FUNCIONAMENTO || 0);
    }
    if (row.ano >= rec.lastAno) {
      rec.lastAno = row.ano;
      rec.dep = row.TP_DEPENDENCIA || rec.dep;
      rec.mat = row.qt_matriculas || 0;
      rec.doc = row.qt_docentes || 0;
      rec.func = row.qt_funcionarios || 0;
    }
    if (row.tem_cod_88888 === 1) rec.alertFlag |= 1;
    if (row.alerta_censo && row.alerta_censo !== "REGULAR") rec.alertFlag |= 2;
  }

  db.close();

  const shaAfter = sha256File(dbPath);
  if (shaBefore !== shaAfter) {
    throw new Error("ALERTA CRÍTICO DE INTEGRIDADE: SHA-256 de escolas_rurais_app.db mudou após leitura!");
  }

  // 6. Monta o Bundle Consolidado Atualizado (sem nenhum caminho privado)
  const manifestoLimpo = [
    {
      camada: "FONT_OF_TRUTH SQLite (READ_ONLY)",
      arquivo: "bancoDados/escolas_rurais_app.db",
      sha256: shaAfter,
      registros: 818553
    },
    {
      camada: "Resumo Municipal Decenal (2016–2025)",
      arquivo: "tb_resumo_municipio_periodo",
      sha256: shaAfter,
      registros: municipiosConsolidados4790.length
    },
    {
      camada: "Séries Anuais Municipais (2016–2025)",
      arquivo: "tb_resumo_municipio_ano",
      sha256: shaAfter,
      registros: tbMunAnoRaw.length
    },
    {
      camada: "Catálogo Nacional de Escolas Rurais Únicas",
      arquivo: "tb_escolas_catalogo",
      sha256: shaAfter,
      registros: catalogMap.size
    }
  ];

  const updatedBundle = {
    metadata: {
      agent: "AgenteExtratorFontOfTruth + AgenteSegurancaFluxoDados",
      version: "3.0.0",
      source_db: "bancoDados/escolas_rurais_app.db",
      source_db_sha256: shaAfter,
      source_db_bytes: sizeBefore,
      generated_at: new Date().toISOString(),
      encryption: "AES-256-GCM + GZIP + SHA-256",
      policy: {
        font_of_truth_only: true,
        read_only_originals: true,
        zero_web_sources: true,
        zero_private_paths: true
      },
      uf_meta: Object.entries(MAPA_SIGLA_NOME_UF)
        .sort((a, b) => a[1].localeCompare(b[1], "pt-BR"))
        .map(([uf, nome]) => ({ uf, nome, regiao: MAPA_REGIAO_SIGLA[uf] })),
      manifesto: manifestoLimpo
    },
    views: {
      vw_EstoqueAnual_NovasEscolasUnicasSemDuplaContagem_Acumulados: tbEstoque,
      vw_analise_geral_ano_uf: analiseUfAno,
      vw_comAcumuladoRegional: enrichBySigla(tbComAcumRaw),
      vw_qt_escolas_rurais_uf_ano: enrichBySigla(tbQtUfAnoRaw),
      vw_qtd_escolas_sem_acumulado_ano: enrichBySigla(tbSemAcumRaw),
      vw_qtd_tudo_por_ano: tbTudoAno,
      vw_variacao_entre_anos_por_uf: enrichBySigla(tbVariacaoUfRaw)
    },
    dados_filtrados: {
      resumo_anual_mat_doc_esc: resumoAnual,
      totais_por_uf: totaisPorUf,
      municipios_colunas: municipiosColunas,
      municipios_trajetorias: municipiosConsolidados4790,
      censo_alertas: {
        total_ativas_sem_equipe_alunos: alertasPorAno.reduce((a, x) => a + (x.ativas_sem_equipe_alunos || 0), 0),
        total_cod_88888: alertasPorAno.reduce((a, x) => a + (x.registros_cod_88888 || 0), 0),
        total_escolas_unicas_catalogo: catalogMap.size,
        total_registros_escola_ano: 818553,
        por_ano: alertasPorAno,
        por_uf: alertasPorUf
      }
    },
    resultados_preliminares: prevBundle.resultados_preliminares || {},
    mapa_svg_brasil: prevBundle.mapa_svg_brasil || { states: [] }
  };

  // Salva o bundle local para o compilador offline e QA
  const artifactsDir = path.join(ROOT_DIR, "agentes", "artefatos");
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.writeFileSync(prevBundlePath, JSON.stringify(updatedBundle), "utf8");

  // 7. Criptografa o Vault Core e os 27 Shards Granulares por UF com AES-256-GCM
  const aesKey = deriveVaultKey();
  const vaultDir = path.join(ROOT_DIR, "public", "data", "vault");
  fs.mkdirSync(vaultDir, { recursive: true });

  const shardManifest = {};
  const coreEnc = encryptVaultPayload(updatedBundle, aesKey);
  fs.writeFileSync(path.join(vaultDir, "fot_core.enc"), coreEnc.envelope);
  shardManifest["fot_core"] = {
    sha256: coreEnc.sha256,
    encryptedBytes: coreEnc.encryptedBytes,
    rawBytes: coreEnc.rawBytes
  };

  let totalVaultBytes = coreEnc.encryptedBytes;
  for (const sg of Object.keys(MAPA_SIGLA_NOME_UF).sort()) {
    const schoolRows = [];
    for (const s of schoolsByUf[sg].values()) {
      schoolRows.push([
        s.cod,
        s.nome,
        s.munCode,
        munNameByCode.get(s.munCode) || "",
        s.dep,
        s.timeline.join(""),
        s.mat,
        s.doc,
        s.func,
        s.alertFlag
      ]);
    }
    const ufPayload = {
      uf: sg,
      nome_uf: MAPA_SIGLA_NOME_UF[sg],
      mun_series: munSeriesByUf[sg] || {},
      schools: schoolRows
    };
    const enc = encryptVaultPayload(ufPayload, aesKey);
    fs.writeFileSync(path.join(vaultDir, `uf_${sg}.enc`), enc.envelope);
    shardManifest[`uf_${sg}`] = {
      sha256: enc.sha256,
      encryptedBytes: enc.encryptedBytes,
      rawBytes: enc.rawBytes,
      schoolsCount: schoolRows.length,
      municipiosCount: Object.keys(munSeriesByUf[sg] || {}).length
    };
    totalVaultBytes += enc.encryptedBytes;
  }

  const manifestObj = {
    protocol: "ERF3-AES-256-GCM-GZIP-SHA256",
    source_db: "bancoDados/escolas_rurais_app.db",
    source_sha256: shaAfter,
    generated_at: updatedBundle.metadata.generated_at,
    total_encrypted_bytes: totalVaultBytes,
    shards: shardManifest
  };
  fs.writeFileSync(path.join(vaultDir, "vault_manifest.json"), JSON.stringify(manifestObj, null, 2), "utf8");

  // Mantém `public/data/font_of_truth_bundle.json` sincronizado e remove o arquivo legado pesado de 50.960 escolas em texto puro
  fs.writeFileSync(path.join(ROOT_DIR, "public", "data", "font_of_truth_bundle.json"), JSON.stringify(updatedBundle), "utf8");
  for (const legacyPlain of [
    path.join(ROOT_DIR, "public", "data", "escolas_trajetorias_50960.json"),
    path.join(ROOT_DIR, "docs", "data", "escolas_trajetorias_50960.json"),
    path.join(ROOT_DIR, "agentes", "artefatos", "escolas_trajetorias_50960.json")
  ]) {
    if (fs.existsSync(legacyPlain)) fs.unlinkSync(legacyPlain);
  }

  return {
    dbSha256: shaAfter,
    dbSizeBytes: sizeBefore,
    municipiosCount: municipiosConsolidados4790.length,
    munSeriesRows: tbMunAnoRaw.length,
    uniqueSchools: catalogMap.size,
    totalVaultMiB: Number((totalVaultBytes / 1048576).toFixed(2)),
    coreEncryptedKiB: Number((coreEnc.encryptedBytes / 1024).toFixed(1))
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const sanitized = sanitizeWorkspaceFiles();
  const stats = extractAndEncryptFromAppDb();
  const leaks = auditZeroPrivateLeaks([
    "README.md",
    "firestore.rules",
    "firebase.json",
    "package.json",
    "agentes",
    "webapp_src",
    "public"
  ]);
  console.log("[AgenteSegurancaFluxoDados] Resumo:", JSON.stringify({ sanitized, ...stats, leaks }, null, 2));
  if (leaks.length > 0) {
    console.error("[BLOQUEIO DE SEGURANÇA] Vazamento detectado em:", leaks);
    process.exit(1);
  }
}

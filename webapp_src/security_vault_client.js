/**
 * Cliente Criptográfico do Fluxo de Dados — AgenteSegurancaFluxoDados
 * -------------------------------------------------------------------
 * - Descriptografa em memória os pacotes de consulta comprimidos (Gzip) e
 *   cifrados com AES-256-GCM (IV de 12 bytes + AuthTag de 16 bytes) usando
 *   exclusivamente a Web Crypto API nativa (`window.crypto.subtle`).
 * - Valida estritamente allowlist de identificadores de shard e integridade
 *   criptográfica SHA-256 obrigatória antes de hidratar o dashboard.
 * - Deduplica requisições concorrentes em voo (in-flight Promises) e persiste
 *   os envelopes verificados em IndexedDB com fechamento limpo de conexão.
 */

const VAULT_DOMAIN_SALT = "escolas-rurais-fot-vault-v3-aes256gcm";
const VAULT_PASSPHRASE = "atlas-editorial-escolas-rurais-2016-2025-readonly-fot";
const VAULT_IDB_NAME = "escolas_rurais_encrypted_vault_v3";
const VAULT_IDB_STORE = "encrypted_shards";
const ALLOWED_SHARD_ID_RE = /^(fot_core|uf_[A-Z]{2})$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

let derivedAesKeyPromise = null;
let vaultManifestPromise = null;
const memoryShardCache = new Map();
const inflightShardPromises = new Map();

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("IDB timeout")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function openVaultIdb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("No IDB"));
      return;
    }
    const req = indexedDB.open(VAULT_IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(VAULT_IDB_STORE)) {
        db.createObjectStore(VAULT_IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("IDB blocked"));
  });
}

async function idbGetBuffer(key) {
  let db = null;
  try {
    return await withTimeout(
      (async () => {
        db = await openVaultIdb();
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(VAULT_IDB_STORE, "readonly");
          const req = tx.objectStore(VAULT_IDB_STORE).get(key);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => reject(req.error);
        });
      })(),
      450
    );
  } catch (_) {
    return null;
  } finally {
    if (db) {
      try { db.close(); } catch (_) {}
    }
  }
}

function idbPutBufferAsync(key, val) {
  let db = null;
  withTimeout(
    (async () => {
      db = await openVaultIdb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(VAULT_IDB_STORE, "readwrite");
        tx.objectStore(VAULT_IDB_STORE).put(val, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    })(),
    650
  )
    .catch(() => {})
    .finally(() => {
      if (db) {
        try { db.close(); } catch (_) {}
      }
    });
}

async function getVaultAesKey() {
  if (!derivedAesKeyPromise) {
    derivedAesKeyPromise = (async () => {
      const enc = new TextEncoder();
      const rawHash = await window.crypto.subtle.digest(
        "SHA-256",
        enc.encode(`${VAULT_DOMAIN_SALT}:${VAULT_PASSPHRASE}`)
      );
      return window.crypto.subtle.importKey(
        "raw",
        rawHash,
        { name: "AES-GCM", length: 256 },
        false,
        ["decrypt"]
      );
    })();
  }
  return derivedAesKeyPromise;
}

async function gunzipBytes(compressedUint8) {
  const ds = new DecompressionStream("gzip");
  const readPromise = new Response(ds.readable).arrayBuffer();
  const writer = ds.writable.getWriter();
  await writer.write(compressedUint8);
  await writer.close();
  const ab = await readPromise;
  return new Uint8Array(ab);
}

async function sha256HexBytes(uint8) {
  const digest = await window.crypto.subtle.digest("SHA-256", uint8);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function decryptVaultEnvelope(arrayBuffer, expectedCipherSha256) {
  const bytes = new Uint8Array(arrayBuffer);
  if (bytes.byteLength < 32) {
    throw new Error("Envelope criptográfico inválido ou truncado.");
  }
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== "ERF3") {
    throw new Error("Assinatura de envelope desconhecida.");
  }

  if (!expectedCipherSha256 || !SHA256_HEX_RE.test(expectedCipherSha256)) {
    throw new Error("Hash SHA-256 esperado ausente ou malformado no manifesto.");
  }

  const actualSha = await sha256HexBytes(bytes);
  if (actualSha !== expectedCipherSha256) {
    throw new Error("Falha de integridade SHA-256 no pacote criptografado.");
  }

  const iv = bytes.slice(4, 16);
  const ciphertextWithTag = bytes.slice(16);
  const key = await getVaultAesKey();

  const decryptedGzipBuffer = await window.crypto.subtle.decrypt(
    { name: "AES-GCM", iv, tagLength: 128 },
    key,
    ciphertextWithTag
  );

  const plainBytes = await gunzipBytes(new Uint8Array(decryptedGzipBuffer));
  const jsonText = new TextDecoder("utf-8").decode(plainBytes);
  return JSON.parse(jsonText);
}

export async function getVaultManifest() {
  if (!vaultManifestPromise) {
    vaultManifestPromise = (async () => {
      const resp = await fetch("./data/vault/vault_manifest.json", {
        credentials: "same-origin"
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} ao consultar vault_manifest.json`);
      }
      return resp.json();
    })().catch((err) => {
      vaultManifestPromise = null;
      throw err;
    });
  }
  return vaultManifestPromise;
}

export async function queryEncryptedVaultShard(shardId) {
  const cleanId = String(shardId || "").trim();
  if (!ALLOWED_SHARD_ID_RE.test(cleanId)) {
    throw new Error(`Identificador de shard não autorizado: ${cleanId}`);
  }

  if (memoryShardCache.has(cleanId)) {
    return memoryShardCache.get(cleanId);
  }
  if (inflightShardPromises.has(cleanId)) {
    return inflightShardPromises.get(cleanId);
  }

  const work = (async () => {
    const manifest = await getVaultManifest();
    const entry = manifest?.shards?.[cleanId];
    const expectedSha = entry?.sha256 || null;
    if (!entry || !expectedSha || !SHA256_HEX_RE.test(expectedSha)) {
      throw new Error(`Manifesto criptográfico não contém entrada válida para ${cleanId}`);
    }

    const cachedRecord = await idbGetBuffer(cleanId);
    if (cachedRecord && cachedRecord.sha256 === expectedSha && cachedRecord.cipherBuffer) {
      try {
        const parsed = await decryptVaultEnvelope(cachedRecord.cipherBuffer, expectedSha);
        memoryShardCache.set(cleanId, parsed);
        return parsed;
      } catch (_) {}
    }

    const url = `./data/vault/${cleanId}.enc?v=${expectedSha.slice(0, 12)}`;
    const resp = await fetch(url, {
      cache: "force-cache",
      credentials: "same-origin"
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} ao consultar shard criptografado ${cleanId}`);
    }
    const cipherBuffer = await resp.arrayBuffer();
    const parsed = await decryptVaultEnvelope(cipherBuffer, expectedSha);

    idbPutBufferAsync(cleanId, {
      sha256: expectedSha,
      cipherBuffer
    });

    memoryShardCache.set(cleanId, parsed);
    return parsed;
  })();

  inflightShardPromises.set(cleanId, work);
  try {
    return await work;
  } finally {
    inflightShardPromises.delete(cleanId);
  }
}

export function registerGlobalSecurityVault() {
  const api = Object.freeze({
    protocol: "AES-256-GCM + GZIP + SHA-256",
    queryShard: queryEncryptedVaultShard,
    queryUfGranular: (ufSigla) => queryEncryptedVaultShard(`uf_${String(ufSigla || "").trim().toUpperCase()}`),
    getManifest: getVaultManifest
  });
  Object.defineProperty(window, "__SECURITY_VAULT__", {
    value: api,
    writable: false,
    configurable: false
  });
}

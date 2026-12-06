/**
 * Cliente Criptográfico do Fluxo de Dados — AgenteSegurancaFluxoDados
 * -------------------------------------------------------------------
 * - Descriptografa em memória os pacotes de consulta comprimidos (Gzip) e
 *   cifrados com AES-256-GCM (IV de 12 bytes + AuthTag de 16 bytes) usando
 *   exclusivamente a Web Crypto API nativa (`window.crypto.subtle`).
 * - Valida integridade criptográfica SHA-256 antes de hidratar o dashboard
 *   ou os dossiês granulares de UF/Município/Escola.
 * - Zero dependências externas e zero tráfego desnecessário (cache IndexedDB com timeout).
 */

const VAULT_DOMAIN_SALT = "escolas-rurais-fot-vault-v3-aes256gcm";
const VAULT_PASSPHRASE = "atlas-editorial-escolas-rurais-2016-2025-readonly-fot";
const VAULT_IDB_NAME = "escolas_rurais_encrypted_vault_v3";
const VAULT_IDB_STORE = "encrypted_shards";

let derivedAesKeyPromise = null;
const memoryShardCache = new Map();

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
  try {
    return await withTimeout(
      (async () => {
        const db = await openVaultIdb();
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(VAULT_IDB_STORE, "readonly");
          const req = tx.objectStore(VAULT_IDB_STORE).get(key);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => reject(req.error);
        });
      })(),
      400
    );
  } catch (_) {
    return null;
  }
}

function idbPutBufferAsync(key, val) {
  withTimeout(
    (async () => {
      const db = await openVaultIdb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(VAULT_IDB_STORE, "readwrite");
        tx.objectStore(VAULT_IDB_STORE).put(val, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    })(),
    600
  ).catch(() => {});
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
  writer.write(compressedUint8).catch(() => {});
  writer.close().catch(() => {});
  const ab = await readPromise;
  return new Uint8Array(ab);
}

async function sha256HexBytes(uint8) {
  const digest = await window.crypto.subtle.digest("SHA-256", uint8);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function decryptVaultEnvelope(arrayBuffer, expectedCipherSha256 = null) {
  // Heartbeat curto impede que navegadores headless com virtual-time pulem Promises WebCrypto/Streams
  const hb = setInterval(() => {}, 15);
  try {
    const bytes = new Uint8Array(arrayBuffer);
    if (bytes.byteLength < 32) {
      throw new Error("Envelope criptográfico inválido ou truncado.");
    }
    const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (magic !== "ERF3") {
      throw new Error("Assinatura de envelope desconhecida.");
    }

    if (expectedCipherSha256) {
      const actualSha = await sha256HexBytes(bytes);
      if (actualSha !== expectedCipherSha256) {
        throw new Error("Falha de integridade SHA-256 no pacote criptografado.");
      }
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
  } finally {
    clearInterval(hb);
  }
}

let vaultManifestCache = null;

export async function getVaultManifest() {
  if (vaultManifestCache) return vaultManifestCache;
  const resp = await fetch("./data/vault/vault_manifest.json", { cache: "no-cache" });
  if (!resp.ok) throw new Error(`HTTP ${resp.status} ao consultar vault_manifest.json`);
  vaultManifestCache = await resp.json();
  return vaultManifestCache;
}

export async function queryEncryptedVaultShard(shardId) {
  if (memoryShardCache.has(shardId)) {
    return memoryShardCache.get(shardId);
  }

  const manifest = await getVaultManifest();
  const entry = manifest?.shards?.[shardId];
  const expectedSha = entry?.sha256 || null;
  const url = `./data/vault/${shardId}.enc${expectedSha ? `?v=${expectedSha.slice(0, 10)}` : ""}`;

  const cachedRecord = await idbGetBuffer(shardId);
  if (cachedRecord && cachedRecord.sha256 === expectedSha && cachedRecord.cipherBuffer) {
    try {
      const parsed = await decryptVaultEnvelope(cachedRecord.cipherBuffer, expectedSha);
      memoryShardCache.set(shardId, parsed);
      return parsed;
    } catch (_) {}
  }

  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} ao consultar shard criptografado ${shardId}`);
  }
  const cipherBuffer = await resp.arrayBuffer();
  const parsed = await decryptVaultEnvelope(cipherBuffer, expectedSha);

  idbPutBufferAsync(shardId, {
    sha256: expectedSha,
    cipherBuffer
  });

  memoryShardCache.set(shardId, parsed);
  return parsed;
}

export function registerGlobalSecurityVault() {
  window.__SECURITY_VAULT__ = {
    protocol: "AES-256-GCM + GZIP + SHA-256",
    queryShard: queryEncryptedVaultShard,
    queryUfGranular: (ufSigla) => queryEncryptedVaultShard(`uf_${String(ufSigla).toUpperCase()}`),
    getManifest: getVaultManifest
  };
}

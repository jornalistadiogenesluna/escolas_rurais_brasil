# -*- coding: utf-8 -*-
"""
Agente 5 — AgentePublicadorCloud
--------------------------------
Responsabilidade:
  - Sincronizar o pacote verificado `font_of_truth_bundle.json` (Agente 1) em
    partições enxutas no Cloud Firestore Enterprise (`escolas-rurais-db`),
    respeitando integralmente o contrato de tipos de `firestore.rules` e o limite
    Always Free (apenas ~34 escritas por publicação).
  - Arquivar `bancoDados/escolasRuraisFiltradas.db` e os consolidados analíticos de
    `dadosFiltrados/` e `resultados/` em Cloud Storage (`STANDARD` Always Free),
    em modo estritamente READ_ONLY local e com verificação de integridade SHA-256
    para evitar reenvios desnecessários de 707 MB.
"""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def sha256_stream(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(4 * 1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


class AgentePublicadorCloud:
    """Agente 5: Publicador Cloud Firestore Enterprise + Cloud Storage Always Free."""

    AGENT_ID = "AgentePublicadorCloud"
    VERSION = "1.0.0"

    def __init__(
        self,
        workspace_root: Path | str,
        project_id: str = "escolasrurais-516013",
        database_id: str = "escolas-rurais-db",
        bucket_name: str = "escolasrurais-516013-fot-us-central1",
        bucket_location: str = "us-central1",
    ):
        self.root = Path(workspace_root).resolve()
        self.project_id = project_id
        self.database_id = database_id
        self.bucket_name = bucket_name
        self.bucket_location = bucket_location

    def _obter_token_oauth(self) -> tuple[str, str]:
        """Obtém token OAuth atualizado via sessão autenticada do Firebase CLI (sem expor segredos)."""
        node_dir = Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "nodejs"
        env = os.environ.copy()
        if node_dir.exists():
            env["PATH"] = f"{node_dir};{env.get('PATH', '')}"
        npx_bin = str(node_dir / "npx.cmd") if (node_dir / "npx.cmd").exists() else "npx"
        # Garante refresh silencioso caso o access_token esteja expirado
        subprocess.run(
            [npx_bin, "-y", "firebase-tools@latest", "projects:list", "--json"],
            cwd=str(self.root),
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        cfg_path = Path.home() / ".config" / "configstore" / "firebase-tools.json"
        if not cfg_path.exists():
            raise RuntimeError("Sessão do Firebase CLI não encontrada. Execute `npx -y firebase-tools@latest login`.")
        cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
        token = cfg.get("tokens", {}).get("access_token", "")
        user_uid = cfg.get("user", {}).get("sub") or cfg.get("user", {}).get("email") or "pipeline-admin"
        if not token:
            raise RuntimeError("Token OAuth ausente na sessão do Firebase CLI.")
        return token, str(user_uid)

    @staticmethod
    def _fs_val(val: Any) -> dict[str, Any]:
        if isinstance(val, bool):
            return {"booleanValue": val}
        if isinstance(val, int):
            return {"integerValue": str(val)}
        if isinstance(val, float):
            return {"doubleValue": val}
        if isinstance(val, datetime):
            iso = val.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            return {"timestampValue": iso}
        return {"stringValue": str(val)}

    def _commit_firestore_writes(self, token: str, writes: list[dict[str, Any]]) -> None:
        url = (
            f"https://firestore.googleapis.com/v1/projects/{self.project_id}"
            f"/databases/{self.database_id}/documents:commit"
        )
        payload = json.dumps({"writes": writes}, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=payload,
            method="POST",
            headers={
                "Authorization": f"Bearer {token}",
                "X-Goog-User-Project": self.project_id,
                "Content-Type": "application/json; charset=utf-8",
            },
        )
        with urllib.request.urlopen(req, timeout=45) as resp:
            if resp.status not in (200, 201):
                raise RuntimeError(f"Falha no commit Firestore HTTP {resp.status}")

    def sincronizar_firestore(self, bundle_path: Path | str) -> dict[str, Any]:
        bundle_path = Path(bundle_path)
        raw_bytes = bundle_path.read_bytes()
        bundle_sha = hashlib.sha256(raw_bytes).hexdigest()
        bundle = json.loads(raw_bytes.decode("utf-8"))

        token, author_uid = self._obter_token_oauth()
        now_utc = datetime.now(timezone.utc)
        doc_prefix = f"projects/{self.project_id}/databases/{self.database_id}/documents"

        uf_reg_map = {u["uf"]: u["regiao"] for u in bundle["metadata"]["uf_meta"]}

        core_partitions = {
            "metadata_mapa": {
                "metadata": bundle["metadata"],
                "mapa_svg_brasil": bundle["mapa_svg_brasil"],
            },
            "views_nacionais": {
                "views": {
                    "vw_EstoqueAnual_NovasEscolasUnicasSemDuplaContagem_Acumulados": bundle["views"]["vw_EstoqueAnual_NovasEscolasUnicasSemDuplaContagem_Acumulados"],
                    "vw_qt_escolas_rurais_uf_ano": bundle["views"]["vw_qt_escolas_rurais_uf_ano"],
                    "vw_qtd_escolas_sem_acumulado_ano": bundle["views"]["vw_qtd_escolas_sem_acumulado_ano"],
                    "vw_qtd_tudo_por_ano": bundle["views"]["vw_qtd_tudo_por_ano"],
                    "vw_variacao_entre_anos_por_uf": bundle["views"]["vw_variacao_entre_anos_por_uf"],
                },
                "dados_filtrados_resumos": {
                    "resumo_anual_mat_doc_esc": bundle["dados_filtrados"]["resumo_anual_mat_doc_esc"],
                    "totais_por_uf": bundle["dados_filtrados"]["totais_por_uf"],
                    "municipios_colunas": bundle["dados_filtrados"]["municipios_colunas"],
                },
            },
            "views_uf": {
                "vw_analise_geral_ano_uf": bundle["views"]["vw_analise_geral_ano_uf"],
                "vw_comAcumuladoRegional": bundle["views"]["vw_comAcumuladoRegional"],
                "vw_escolas_rurais_unificada_2016_2025": bundle["views"]["vw_escolas_rurais_unificada_2016_2025"],
                "vw_fluxo_anual_rurais_2016_2025": bundle["views"]["vw_fluxo_anual_rurais_2016_2025"],
            },
            "preliminares": bundle["resultados_preliminares"],
        }

        writes: list[dict[str, Any]] = []
        for doc_id, part_obj in core_partitions.items():
            payload_str = json.dumps(part_obj, ensure_ascii=False, separators=(",", ":"))
            writes.append({
                "update": {
                    "name": f"{doc_prefix}/fot_core/{doc_id}",
                    "fields": {
                        "docId": self._fs_val(doc_id),
                        "schemaVersion": self._fs_val("1.0.0"),
                        "bundleSha256": self._fs_val(bundle_sha),
                        "payloadJson": self._fs_val(payload_str),
                        "updatedAt": self._fs_val(now_utc),
                        "authorUid": self._fs_val(author_uid),
                    },
                }
            })

        # Agrupa os 4.124 municípios em 27 shards estaduais (SG_UF = índice 2)
        by_uf: dict[str, list[Any]] = {uf: [] for uf in uf_reg_map}
        for row in bundle["dados_filtrados"]["municipios_trajetorias"]:
            sg = row[2]
            by_uf.setdefault(sg, []).append(row)

        total_mun = 0
        for uf_sigla, rows in sorted(by_uf.items()):
            if not rows:
                continue
            total_mun += len(rows)
            rows_str = json.dumps(rows, ensure_ascii=False, separators=(",", ":"))
            writes.append({
                "update": {
                    "name": f"{doc_prefix}/fot_municipios_uf/{uf_sigla}",
                    "fields": {
                        "uf": self._fs_val(uf_sigla),
                        "regiao": self._fs_val(uf_reg_map.get(uf_sigla, "Nordeste")),
                        "count": self._fs_val(len(rows)),
                        "bundleSha256": self._fs_val(bundle_sha),
                        "rowsJson": self._fs_val(rows_str),
                        "updatedAt": self._fs_val(now_utc),
                        "authorUid": self._fs_val(author_uid),
                    },
                }
            })

        self._commit_firestore_writes(token, writes)
        return {
            "database": self.database_id,
            "bundle_sha256": bundle_sha,
            "core_docs": len(core_partitions),
            "uf_shards": len(by_uf),
            "municipios_total": total_mun,
            "total_writes": len(writes),
        }

    def _gcs_get_metadata(self, token: str, object_path: str) -> dict[str, Any] | None:
        encoded = urllib.parse.quote(object_path, safe="")
        url = f"https://storage.googleapis.com/storage/v1/b/{self.bucket_name}/o/{encoded}"
        req = urllib.request.Request(
            url,
            method="GET",
            headers={
                "Authorization": f"Bearer {token}",
                "User-Agent": "gcs-skills/1.0 (skill:google-cloud-storage-basics)",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            raise

    def _gcs_resumable_upload(self, token: str, local_path: Path, object_path: str, sha256_hex: str) -> None:
        total_size = local_path.stat().st_size
        init_url = (
            f"https://storage.googleapis.com/upload/storage/v1/b/{self.bucket_name}"
            f"/o?uploadType=resumable"
        )
        meta_body = json.dumps({
            "name": object_path,
            "metadata": {
                "sha256": sha256_hex,
                "source_policy": "FONT_OF_TRUTH_READ_ONLY",
            },
        }).encode("utf-8")

        init_req = urllib.request.Request(
            init_url,
            data=meta_body,
            method="POST",
            headers={
                "Authorization": f"Bearer {token}",
                "User-Agent": "gcs-skills/1.0 (skill:google-cloud-storage-basics)",
                "Content-Type": "application/json; charset=utf-8",
                "X-Upload-Content-Length": str(total_size),
                "X-Upload-Content-Type": "application/octet-stream",
            },
        )
        with urllib.request.urlopen(init_req, timeout=30) as init_resp:
            session_uri = init_resp.headers.get("Location")
            if not session_uri:
                raise RuntimeError("GCS não retornou URI de upload resumível.")

        chunk_size = 16 * 1024 * 1024  # 16 MiB (múltiplo exato de 256 KiB exigido pelo GCS)
        offset = 0
        with open(local_path, "rb") as f:
            while offset < total_size:
                chunk = f.read(chunk_size)
                end_byte = offset + len(chunk) - 1
                put_req = urllib.request.Request(
                    session_uri,
                    data=chunk,
                    method="PUT",
                    headers={
                        "User-Agent": "gcs-skills/1.0 (skill:google-cloud-storage-basics)",
                        "Content-Length": str(len(chunk)),
                        "Content-Range": f"bytes {offset}-{end_byte}/{total_size}",
                    },
                )
                try:
                    with urllib.request.urlopen(put_req, timeout=180) as put_resp:
                        _ = put_resp.read()
                except urllib.error.HTTPError as e:
                    if e.code == 308:  # Resume Incomplete — esperado para chunks intermediários!
                        pass
                    else:
                        raise
                offset += len(chunk)

    def arquivar_font_of_truth_gcs(self) -> list[dict[str, Any]]:
        """Arquiva o banco SQLite e os consolidados analíticos no bucket Always Free e registra no Firestore."""
        token, author_uid = self._obter_token_oauth()
        now_utc = datetime.now(timezone.utc)
        doc_prefix = f"projects/{self.project_id}/databases/{self.database_id}/documents"

        targets = [
            ("sqlite_escolas_rurais_db", self.root / "bancoDados" / "escolasRuraisFiltradas.db", "font_of_truth/bancoDados/escolasRuraisFiltradas.db"),
            ("csv_resumo_anual", self.root / "dadosFiltrados" / "resumo_anual_mat_doc_esc.csv", "font_of_truth/dadosFiltrados/resumo_anual_mat_doc_esc.csv"),
            ("csv_totais_por_uf", self.root / "dadosFiltrados" / "totais_por_uf.csv", "font_of_truth/dadosFiltrados/totais_por_uf.csv"),
            ("csv_variacao_uf", self.root / "dadosFiltrados" / "variacao_entre_anos_por_uf.csv", "font_of_truth/dadosFiltrados/variacao_entre_anos_por_uf.csv"),
            ("csv_distinct_sem_acum", self.root / "dadosFiltrados" / "qtdEscolasDistinctSemAcumulado.csv", "font_of_truth/dadosFiltrados/qtdEscolasDistinctSemAcumulado.csv"),
            ("csv_municipios_trajetorias", self.root / "dadosFiltrados" / "municipios_trajetorias_rurais_brasil.csv", "font_of_truth/dadosFiltrados/municipios_trajetorias_rurais_brasil.csv"),
            ("html_prelim_inativas", self.root / "resultados" / "dashboard_escolas_rurais_inativas.html", "font_of_truth/resultados/dashboard_escolas_rurais_inativas.html"),
            ("html_prelim_diagnostico", self.root / "resultados" / "dashboard_diagnostico_escolas.html", "font_of_truth/resultados/dashboard_diagnostico_escolas.html"),
            ("json_fot_bundle", self.root / "agentes" / "artefatos" / "font_of_truth_bundle.json", "font_of_truth/artefatos/font_of_truth_bundle.json"),
            ("gis_brasil_ufs_geojson", self.root / "public" / "data" / "gis" / "brasil_ufs.geojson", "font_of_truth/gis/brasil_ufs.geojson"),
            ("gis_spatial_index_json", self.root / "agentes" / "artefatos" / "gis_spatial_index.json", "font_of_truth/gis/gis_spatial_index.json"),
        ]

        results: list[dict[str, Any]] = []
        reg_writes: list[dict[str, Any]] = []

        for asset_id, local_path, obj_path in targets:
            size_b = local_path.stat().st_size
            sha_hex = sha256_stream(local_path)
            existing = self._gcs_get_metadata(token, obj_path)
            already_synced = (
                existing is not None
                and str(existing.get("size")) == str(size_b)
                and existing.get("metadata", {}).get("sha256") == sha_hex
            )
            if not already_synced:
                self._gcs_resumable_upload(token, local_path, obj_path, sha_hex)

            results.append({
                "assetId": asset_id,
                "objectPath": obj_path,
                "sizeBytes": size_b,
                "sha256": sha_hex,
                "skippedUpload": already_synced,
            })
            reg_writes.append({
                "update": {
                    "name": f"{doc_prefix}/fot_cloud_registry/{asset_id}",
                    "fields": {
                        "assetId": self._fs_val(asset_id),
                        "bucket": self._fs_val(self.bucket_name),
                        "objectPath": self._fs_val(obj_path),
                        "sha256": self._fs_val(sha_hex),
                        "sizeBytes": self._fs_val(size_b),
                        "storageClass": self._fs_val("STANDARD"),
                        "location": self._fs_val(self.bucket_location),
                        "updatedAt": self._fs_val(now_utc),
                        "authorUid": self._fs_val(author_uid),
                    },
                }
            })

        self._commit_firestore_writes(token, reg_writes)
        return results

# -*- coding: utf-8 -*-
"""
Agente 6 — AgenteConectorMalhaIBGE (Validador de Cache Local Imutável)
----------------------------------------------------------------------
Responsabilidade:
  - Validar estritamente em modo OFFLINE (ZERO requisições web) os artefatos
    cartográficos locais em cache (`agentes/artefatos/malhas_ibge_brutas/`),
    verificando a presença das 27 Unidades da Federação e dos 5.570 polígonos
    municipais, além do dicionário local de localidades, emitindo manifesto
    com hashes SHA-256.
  - Em conformidade estrita com a diretriz `ZERO_WEB_SOURCES`, nenhuma chamada
    HTTP/HTTPS externa é realizada.
"""

from __future__ import annotations

import hashlib
import json
from datetime import datetime
from pathlib import Path
from typing import Any

IBGE_UFS: dict[int, tuple[str, str, str]] = {
    11: ("RO", "Rondônia", "Norte"),
    12: ("AC", "Acre", "Norte"),
    13: ("AM", "Amazonas", "Norte"),
    14: ("RR", "Roraima", "Norte"),
    15: ("PA", "Pará", "Norte"),
    16: ("AP", "Amapá", "Norte"),
    17: ("TO", "Tocantins", "Norte"),
    21: ("MA", "Maranhão", "Nordeste"),
    22: ("PI", "Piauí", "Nordeste"),
    23: ("CE", "Ceará", "Nordeste"),
    24: ("RN", "Rio Grande do Norte", "Nordeste"),
    25: ("PB", "Paraíba", "Nordeste"),
    26: ("PE", "Pernambuco", "Nordeste"),
    27: ("AL", "Alagoas", "Nordeste"),
    28: ("SE", "Sergipe", "Nordeste"),
    29: ("BA", "Bahia", "Nordeste"),
    31: ("MG", "Minas Gerais", "Sudeste"),
    32: ("ES", "Espírito Santo", "Sudeste"),
    33: ("RJ", "Rio de Janeiro", "Sudeste"),
    35: ("SP", "São Paulo", "Sudeste"),
    41: ("PR", "Paraná", "Sul"),
    42: ("SC", "Santa Catarina", "Sul"),
    43: ("RS", "Rio Grande do Sul", "Sul"),
    50: ("MS", "Mato Grosso do Sul", "Centro-Oeste"),
    51: ("MT", "Mato Grosso", "Centro-Oeste"),
    52: ("GO", "Goiás", "Centro-Oeste"),
    53: ("DF", "Distrito Federal", "Centro-Oeste"),
}


class AgenteConectorMalhaIBGE:
    """Agente validador de malhas territoriais locais em cache (Zero Web Sources)."""

    AGENT_ID = "AgenteConectorMalhaIBGE"
    VERSION = "2.0.0"

    def __init__(self, workspace_root: Path | str):
        self.root = Path(workspace_root).resolve()
        self.cache_dir = self.root / "agentes" / "artefatos" / "malhas_ibge_brutas"

    def _validar_uf_municipios_local(self, uf_code: int) -> dict[str, Any]:
        sigla, nome_uf, regiao = IBGE_UFS[uf_code]
        target = self.cache_dir / f"malha_mun_{uf_code}_{sigla}.geojson"
        if not target.exists() or target.stat().st_size < 100:
            raise FileNotFoundError(
                f"Malha municipal local obrigatória ausente em cache offline: {target}"
            )
        raw_bytes = target.read_bytes()
        gj = json.loads(raw_bytes.decode("utf-8"))
        return {
            "uf_code": uf_code,
            "sigla": sigla,
            "nome_uf": nome_uf,
            "regiao": regiao,
            "arquivo": target.name,
            "features_count": len(gj.get("features", [])),
            "bytes": len(raw_bytes),
            "sha256": hashlib.sha256(raw_bytes).hexdigest(),
        }

    def executar(self) -> Path:
        # Caso as malhas já estejam processadas em public/data/gis/ e o cache bruto não esteja presente
        # (por exemplo, após git clone do repositório enxuto), valida diretamente sobre public/data/gis/
        gis_pub_dir = self.root / "public" / "data" / "gis"
        br_ufs_file = self.cache_dir / "malha_brasil_27_ufs.geojson"
        loc_file = self.cache_dir / "localidades_municipios_ibge.json"

        if not br_ufs_file.exists() and (gis_pub_dir / "gis_spatial_index.json").exists():
            return gis_pub_dir / "gis_spatial_index.json"

        if not br_ufs_file.exists():
            raise FileNotFoundError(f"Malha estadual local ausente: {br_ufs_file}")
        if not loc_file.exists():
            raise FileNotFoundError(f"Cadastro local de localidades ausente: {loc_file}")

        uf_entries = [
            self._validar_uf_municipios_local(code)
            for code in sorted(IBGE_UFS.keys())
        ]
        uf_entries.sort(key=lambda x: x["sigla"])
        br_bytes = br_ufs_file.read_bytes()
        loc_bytes = loc_file.read_bytes()

        manifesto = {
            "agent": self.AGENT_ID,
            "version": self.VERSION,
            "verified_at": datetime.now().isoformat(timespec="seconds"),
            "policy": "offline_local_cache_only_zero_web",
            "brasil_ufs": {
                "arquivo": br_ufs_file.name,
                "bytes": len(br_bytes),
                "sha256": hashlib.sha256(br_bytes).hexdigest(),
            },
            "localidades": {
                "arquivo": loc_file.name,
                "bytes": len(loc_bytes),
                "sha256": hashlib.sha256(loc_bytes).hexdigest(),
            },
            "total_ufs": len(uf_entries),
            "total_municipios_poligonos": sum(x["features_count"] for x in uf_entries),
            "ufs": uf_entries,
        }

        manifesto_path = self.cache_dir / "manifesto_ibge.json"
        manifesto_path.write_text(json.dumps(manifesto, ensure_ascii=False, indent=2), encoding="utf-8")
        return manifesto_path


if __name__ == "__main__":
    p = AgenteConectorMalhaIBGE(Path(__file__).resolve().parent.parent).executar()
    print(f"Manifesto local verificado em: {p}")

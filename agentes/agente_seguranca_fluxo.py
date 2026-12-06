# -*- coding: utf-8 -*-
"""
AgenteSegurancaFluxoDados — Segurança, Criptografia de Consultas & Privacidade
------------------------------------------------------------------------------
Responsabilidade:
  - Garantir que `bancoDados/escolas_rurais_app.db` permaneça único e READ_ONLY
    (validação de integridade SHA-256 antes e depois da leitura).
  - Criptografar pacotes e micro-shards estaduais de consulta com AES-256-GCM +
    compressão Gzip + manifesto SHA-256 (`public/data/vault/*.enc`).
  - Varrer código-fonte, regras e artefatos bloqueando qualquer referência a
    diretórios locais privados, unidades de nuvem pessoal ou e-mails privados.
"""

from __future__ import annotations

import subprocess
from pathlib import Path


class AgenteSegurancaFluxoDados:
    AGENT_ID = "AgenteSegurancaFluxoDados"
    VERSION = "3.0.0"

    def __init__(self, workspace_root: Path | str):
        self.root = Path(workspace_root).resolve()

    def executar(self) -> int:
        proc = subprocess.run(
            ["node", "--experimental-sqlite", str(self.root / "agentes" / "agente_seguranca_fluxo.mjs")],
            cwd=str(self.root),
            check=True,
        )
        return proc.returncode


if __name__ == "__main__":
    raise SystemExit(AgenteSegurancaFluxoDados(Path(__file__).resolve().parent.parent).executar())

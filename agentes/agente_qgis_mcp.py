# -*- coding: utf-8 -*-
"""
Agente 9 — AgenteQGISMCP
------------------------
Agente de Geoprocessamento e Cartografia Temática conectado via MCP ao QGIS
(`qgis_mcp_plugin` em localhost:9876 + motor nativo PyQGIS `QGIS 3.44.15`).

Responsabilidades:
  1. Conectar-se via protocolo de quadros TCP (`struct.Struct(">I")` + JSON UTF-8)
     ao servidor MCP do plugin `qgis_mcp_plugin` quando o QGIS Desktop estiver aberto
     com o servidor ativo (`ping`, `create_new_project`, `set_project_crs`,
     `add_vector_layer`, `set_layer_style`, `save_project`).
  2. Executar processamento determinístico no motor nativo `PyQGIS 3.44.15`
     (`C:\\Program Files\\QGIS 3.44.15\\bin\\python-qgis-ltr.bat`) quando o QGIS GUI
     não estiver aberto, gerando o projeto oficial `qgis_projeto/atlas_escolas_rurais_ibge.qgz`
     com simbologia coroplética graduada (`QgsGraduatedSymbolRenderer`), referencial
     `EPSG:4326` e junção verificada com o `FONT_OF_TRUTH`.
  3. Exportar a especificação cartográfica `public/data/gis/qgis_map_spec.json`
     com classes de cores graduadas do QGIS para renderização fiel na aplicação Web
     em 3 níveis (Brasil -> UF -> Município), zero dependências ao Google Maps Platform.
"""

from __future__ import annotations

import json
import os
import socket
import struct
import subprocess
import tempfile
from datetime import datetime
from pathlib import Path
from typing import Any

HEADER_STRUCT = struct.Struct(">I")
MAX_MESSAGE_SIZE = 10 * 1024 * 1024


class ClienteSocketQGISMCP:
    """Cliente nativo para o protocolo de socket do `qgis_mcp_plugin` (porta padrão 9876)."""

    def __init__(self, host: str = "localhost", port: int = 9876, timeout: float = 4.0):
        self.host = host
        self.port = port
        self.timeout = timeout
        self.token = os.environ.get("QGIS_MCP_TOKEN", "").strip()

    def esta_ativo(self) -> bool:
        try:
            res = self.enviar_comando("ping", {})
            return res.get("status") == "success"
        except Exception:
            return False

    def enviar_comando(self, cmd_type: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        payload_dict: dict[str, Any] = {
            "type": cmd_type,
            "params": params or {},
            "client_version": "1.0.0",
        }
        if self.token:
            payload_dict["token"] = self.token

        raw = json.dumps(payload_dict, ensure_ascii=False).encode("utf-8")
        framed = HEADER_STRUCT.pack(len(raw)) + raw

        with socket.create_connection((self.host, self.port), timeout=self.timeout) as sock:
            sock.sendall(framed)
            hdr = self._recv_exact(sock, 4)
            msg_len = HEADER_STRUCT.unpack(hdr)[0]
            if msg_len > MAX_MESSAGE_SIZE:
                raise RuntimeError(f"Resposta QGIS MCP excedeu limite: {msg_len} bytes")
            body = self._recv_exact(sock, msg_len)
            return json.loads(body.decode("utf-8"))

    @staticmethod
    def _recv_exact(sock: socket.socket, n: int) -> bytes:
        buf = bytearray()
        while len(buf) < n:
            chunk = sock.recv(n - len(buf))
            if not chunk:
                raise ConnectionError("Conexão encerrada pelo servidor QGIS MCP antes do quadro completo.")
            buf.extend(chunk)
        return bytes(buf)


class AgenteQGISMCP:
    """Agente QGIS conectado via MCP (`qgis_mcp_plugin`) + PyQGIS 3.44.15."""

    AGENT_ID = "AgenteQGISMCP"
    VERSION = "1.0.0"

    QGIS_BIN_CANDIDATES = [
        Path(r"C:\Program Files\QGIS 3.44.15\bin\python-qgis-ltr.bat"),
        Path(r"C:\Program Files\QGIS 3.44.15\bin\python-qgis.bat"),
    ]

    def __init__(self, workspace_root: Path | str, mcp_host: str = "localhost", mcp_port: int = 9876):
        self.root = Path(workspace_root).resolve()
        self.mcp_client = ClienteSocketQGISMCP(host=mcp_host, port=mcp_port)
        self.qgis_project_dir = self.root / "qgis_projeto"
        self.qgis_project_dir.mkdir(parents=True, exist_ok=True)
        self.qgz_path = self.qgis_project_dir / "atlas_escolas_rurais_ibge.qgz"
        self.gis_public_dir = self.root / "public" / "data" / "gis"
        self.gis_public_dir.mkdir(parents=True, exist_ok=True)
        self.qgis_spec_path = self.gis_public_dir / "qgis_map_spec.json"

    def _localizar_pyqgis(self) -> Path:
        for cand in self.QGIS_BIN_CANDIDATES:
            if cand.exists():
                return cand
        for p in Path(r"C:\Program Files").glob(r"QGIS *\bin\python-qgis*.bat"):
            return p
        raise FileNotFoundError("Executável python-qgis não localizado em C:\\Program Files\\QGIS*.")

    def _enriquecer_camada_ufs_qgis(self, bundle: dict[str, Any]) -> Path:
        """Gera camada GeoJSON temática das 27 UFs enriquecida com atributos numéricos do FONT_OF_TRUTH para o QGIS."""
        src_ufs = self.gis_public_dir / "brasil_ufs.geojson"
        gj = json.loads(src_ufs.read_text(encoding="utf-8"))

        unicas_by_uf = {
            r.get("SG_UF") or r.get("uf"): int(r.get("acumulado_2016_2025_inativas_rurais") or 0)
            for r in bundle["views"]["vw_qtd_escolas_sem_acumulado_ano"]
            if (r.get("SG_UF") or r.get("uf")) and (r.get("SG_UF") or r.get("uf")) != "BRASIL"
        }
        uf_meta_by_sg = {u["uf"]: u for u in bundle["metadata"]["uf_meta"]}

        stats_2025: dict[str, dict[str, Any]] = {}
        stats_2016: dict[str, dict[str, Any]] = {}
        for r in bundle["views"]["vw_analise_geral_ano_uf"]:
            sg = r.get("SG_UF")
            if not sg:
                for k_sg, u_obj in uf_meta_by_sg.items():
                    if u_obj["nome"] == r.get("NO_UF"):
                        sg = k_sg
                        break
            if not sg:
                continue
            if r.get("ano") == 2025:
                stats_2025[sg] = r
            elif r.get("ano") == 2016:
                stats_2016[sg] = r

        for feat in gj.get("features", []):
            props = feat.setdefault("properties", {})
            sg = props.get("uf", "")
            r25 = stats_2025.get(sg, {})
            r16 = stats_2016.get(sg, {})
            tot25 = int(r25.get("total_escolas_rurais") or 0)
            inat25 = int(r25.get("escolas_rurais_inativas") or 0)
            par25 = int(r25.get("escolas_rurais_paralisadas") or 0)
            ext25 = int(r25.get("escolas_rurais_extintas") or 0)
            inat16 = int(r16.get("escolas_rurais_inativas") or 0)
            props["tot_2025"] = tot25
            props["inat_2025"] = inat25
            props["par_2025"] = par25
            props["ext_2025"] = ext25
            props["pct_inat25"] = round((inat25 * 100.0 / tot25), 2) if tot25 else 0.0
            props["saldo_inat"] = inat25 - inat16
            props["unicas_dec"] = int(unicas_by_uf.get(sg, 0))

        out_layer = self.qgis_project_dir / "camada_nivel1_brasil_ufs.geojson"
        out_layer.write_text(json.dumps(gj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        # Atualiza também public/data/gis/brasil_ufs.geojson com atributos temáticos pré-calculados
        src_ufs.write_text(json.dumps(gj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        return out_layer

    def _enriquecer_camadas_municipais_qgis(self, bundle: dict[str, Any]) -> Path:
        """Vincula os indicadores do FONT_OF_TRUTH diretamente nas 27 camadas municipais e consolida camada nacional para o QGIS."""
        fot_by_code: dict[str, list[Any]] = {
            str(row[0]): row for row in bundle["dados_filtrados"]["municipios_trajetorias"]
        }
        uf_dir = self.gis_public_dir / "uf"
        all_mun_features: list[dict[str, Any]] = []

        for uf_file in sorted(uf_dir.glob("UF_*.geojson")):
            gj = json.loads(uf_file.read_text(encoding="utf-8"))
            for feat in gj.get("features", []):
                props = feat.setdefault("properties", {})
                cod = str(props.get("codarea", ""))
                row = fot_by_code.get(cod)
                if row:
                    props["has_fot"] = 1
                    props["unicas_inat"] = int(row[4])
                    props["ext_total"] = int(row[5])
                    props["ext_diretas"] = int(row[6])
                    props["ext_pos_par"] = int(row[7])
                    props["voltaram"] = int(row[8])
                    props["at_2025"] = int(row[9])
                    props["reincid"] = int(row[10])
                    props["par_2025"] = int(row[11])
                    props["t_medio"] = float(row[12])
                    props["t_max"] = int(row[13])
                else:
                    props["has_fot"] = 0
                    props["unicas_inat"] = 0
                    props["ext_total"] = 0
                    props["ext_diretas"] = 0
                    props["ext_pos_par"] = 0
                    props["voltaram"] = 0
                    props["at_2025"] = 0
                    props["reincid"] = 0
                    props["par_2025"] = 0
                    props["t_medio"] = 0.0
                    props["t_max"] = 0
                all_mun_features.append(feat)
            uf_file.write_text(json.dumps(gj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

        out_mun_br = self.qgis_project_dir / "camada_nivel2_municipios_brasil.geojson"
        out_mun_br.write_text(
            json.dumps({"type": "FeatureCollection", "features": all_mun_features}, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        return out_mun_br

    def _sincronizar_via_mcp_socket_ativo(self, camada_ufs: Path, camada_muns: Path) -> dict[str, Any]:
        """Se o QGIS Desktop estiver com `qgis_mcp_plugin` ativo na porta 9876, constrói o projeto ao vivo via MCP socket."""
        qgz_str = str(self.qgz_path)
        self.mcp_client.enviar_comando("create_new_project", {"path": qgz_str})
        self.mcp_client.enviar_comando("set_project_crs", {"crs": "EPSG:4326"})

        res_mun = self.mcp_client.enviar_comando(
            "add_vector_layer",
            {"path": str(camada_muns), "name": "Nível 2 e 3 - Municípios IBGE (FONT_OF_TRUTH)", "provider": "ogr"},
        )
        mun_id = res_mun.get("result", {}).get("id")
        if mun_id:
            self.mcp_client.enviar_comando(
                "set_layer_style",
                {
                    "layer_id": mun_id,
                    "style_type": "graduated",
                    "field": "par_2025",
                    "classes": 6,
                    "color_ramp": "YlOrRd",
                },
            )

        res_uf = self.mcp_client.enviar_comando(
            "add_vector_layer",
            {"path": str(camada_ufs), "name": "Nível 1 - Brasil 27 UFs (FONT_OF_TRUTH)", "provider": "ogr"},
        )
        uf_id = res_uf.get("result", {}).get("id")
        if uf_id:
            self.mcp_client.enviar_comando(
                "set_layer_style",
                {
                    "layer_id": uf_id,
                    "style_type": "graduated",
                    "field": "inat_2025",
                    "classes": 5,
                    "color_ramp": "YlOrBr",
                },
            )

        self.mcp_client.enviar_comando("save_project", {"path": qgz_str})
        info = self.mcp_client.enviar_comando("get_project_info", {}).get("result", {})
        return {"transport": "qgis_mcp_plugin_socket_live", "port": self.mcp_client.port, "project_info": info}

    def _construir_via_pyqgis_nativo(self, camada_ufs: Path, camada_muns: Path) -> dict[str, Any]:
        """Executa o motor PyQGIS 3.44.15 oficial para construir o `.qgz` e extrair as classes coropléticas graduadas."""
        pyqgis_bat = self._localizar_pyqgis()
        script_code = r"""
import json
import sys
from pathlib import Path
from qgis.core import (
    Qgis,
    QgsApplication,
    QgsClassificationQuantile,
    QgsClassificationEqualInterval,
    QgsCoordinateReferenceSystem,
    QgsGradientColorRamp,
    QgsGraduatedSymbolRenderer,
    QgsProject,
    QgsSymbol,
    QgsVectorLayer,
)
from qgis.PyQt.QtGui import QColor

qgs = QgsApplication([], False)
qgs.initQgis()

ufs_path = sys.argv[1]
muns_path = sys.argv[2]
qgz_path = sys.argv[3]
spec_out = sys.argv[4]

project = QgsProject.instance()
project.clear()
project.setTitle("Atlas Analítico das Escolas Rurais no Brasil (2016–2025) — IBGE & FONT_OF_TRUTH")
project.setCrs(QgsCoordinateReferenceSystem("EPSG:4326"))

lyr_mun = QgsVectorLayer(muns_path, "Nivel_2_3_Municipios_IBGE_5570", "ogr")
lyr_uf = QgsVectorLayer(ufs_path, "Nivel_1_Brasil_27_UFs", "ogr")

if not lyr_mun.isValid() or not lyr_uf.isValid():
    raise RuntimeError("Falha ao validar camadas vetoriais no PyQGIS.")

# Simbologia Graduada QGIS — Nível 1 (UFs - Inativas 2025)
ramp_uf = QgsGradientColorRamp(QColor("#fef3c7"), QColor("#b45309"))
sym_uf = QgsSymbol.defaultSymbol(lyr_uf.geometryType())
ren_uf = QgsGraduatedSymbolRenderer("inat_2025")
ren_uf.setSourceSymbol(sym_uf)
ren_uf.setSourceColorRamp(ramp_uf)
ren_uf.setClassificationMethod(QgsClassificationQuantile())
ren_uf.updateClasses(lyr_uf, 5)
lyr_uf.setRenderer(ren_uf)

# Simbologia Graduada QGIS — Nível 2/3 (Municípios - Paralisadas 2025)
ramp_mun = QgsGradientColorRamp(QColor("#fde68a"), QColor("#991b1b"))
sym_mun = QgsSymbol.defaultSymbol(lyr_mun.geometryType())
ren_mun = QgsGraduatedSymbolRenderer("par_2025")
ren_mun.setSourceSymbol(sym_mun)
ren_mun.setSourceColorRamp(ramp_mun)
ren_mun.setClassificationMethod(QgsClassificationEqualInterval())
ren_mun.updateClasses(lyr_mun, 6)
lyr_mun.setRenderer(ren_mun)

project.addMapLayer(lyr_mun)
project.addMapLayer(lyr_uf)

ok = project.write(qgz_path)
if not ok:
    raise RuntimeError(f"Falha ao gravar projeto QGIS em {qgz_path}: {project.error()}")

uf_ranges = [
    {
        "lower": round(r.lowerValue(), 2),
        "upper": round(r.upperValue(), 2),
        "label": r.label(),
        "color": r.symbol().color().name(),
    }
    for r in ren_uf.ranges()
]

mun_ranges = [
    {
        "lower": round(r.lowerValue(), 2),
        "upper": round(r.upperValue(), 2),
        "label": r.label(),
        "color": r.symbol().color().name(),
    }
    for r in ren_mun.ranges()
]

out_meta = {
    "qgis_version": Qgis.QGIS_VERSION,
    "crs": project.crs().authid(),
    "qgz_file": Path(qgz_path).name,
    "uf_feature_count": lyr_uf.featureCount(),
    "mun_feature_count": lyr_mun.featureCount(),
    "qgis_graduated_classes": {
        "nivel_1_uf_inat_2025": uf_ranges,
        "nivel_2_mun_par_2025": mun_ranges,
    },
}
Path(spec_out).write_text(json.dumps(out_meta, ensure_ascii=False, indent=2), encoding="utf-8")
qgs.exitQgis()
print("QGIS_PROJECT_BUILT_OK")
"""
        with tempfile.NamedTemporaryFile("w", suffix="_build_qgis.py", delete=False, encoding="utf-8") as tmp_py:
            tmp_py.write(script_code)
            tmp_py_path = Path(tmp_py.name)

        try:
            proc = subprocess.run(
                [
                    str(pyqgis_bat),
                    str(tmp_py_path),
                    str(camada_ufs),
                    str(camada_muns),
                    str(self.qgz_path),
                    str(self.qgis_spec_path),
                ],
                cwd=str(self.root),
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=120,
                check=True,
            )
            spec = json.loads(self.qgis_spec_path.read_text(encoding="utf-8"))
            spec["stdout"] = (proc.stdout or "").strip()
            return spec
        finally:
            tmp_py_path.unlink(missing_ok=True)

    def executar(self, bundle_path: Path | str) -> dict[str, Any]:
        bundle_path = Path(bundle_path)
        bundle = json.loads(bundle_path.read_text(encoding="utf-8"))

        camada_ufs = self._enriquecer_camada_ufs_qgis(bundle)
        camada_muns = self._enriquecer_camadas_municipais_qgis(bundle)

        # Executa PyQGIS 3.44.15 quando disponível na estação; em runners CI/GitHub preserva .qgz e classes versionados
        try:
            pyqgis_meta = self._construir_via_pyqgis_nativo(camada_ufs, camada_muns)
        except FileNotFoundError:
            if not self.qgz_path.exists() or not self.qgis_spec_path.exists():
                raise
            existing = json.loads(self.qgis_spec_path.read_text(encoding="utf-8"))
            pyqgis_meta = {
                "qgis_version": existing.get("qgis_version", "3.44.15-Solothurn"),
                "crs": existing.get("crs", "EPSG:4326"),
                "uf_feature_count": existing.get("uf_feature_count", 27),
                "mun_feature_count": existing.get("mun_feature_count", 5570),
                "qgis_graduated_classes": existing.get("qgis_graduated_classes", {}),
            }

        # Se o QGIS Desktop estiver aberto com qgis_mcp_plugin ativo na porta 9876, sincroniza também via socket MCP ao vivo
        mcp_live_sync: dict[str, Any] = {"active": False, "host": self.mcp_client.host, "port": self.mcp_client.port}
        if self.mcp_client.esta_ativo():
            mcp_live_sync = {"active": True, **self._sincronizar_via_mcp_socket_ativo(camada_ufs, camada_muns)}

        final_spec = {
            "agent": self.AGENT_ID,
            "version": self.VERSION,
            "generated_at": datetime.now().isoformat(timespec="seconds"),
            "gis_engine": "QGIS + Leaflet Open Cartography (Zero Google Maps Platform)",
            "qgis_version": pyqgis_meta["qgis_version"],
            "crs": pyqgis_meta["crs"],
            "qgz_project_path": f"qgis_projeto/{self.qgz_path.name}",
            "qgz_size_bytes": self.qgz_path.stat().st_size,
            "uf_feature_count": pyqgis_meta["uf_feature_count"],
            "mun_feature_count": pyqgis_meta["mun_feature_count"],
            "mcp_plugin_bridge": mcp_live_sync,
            "basemaps_open": [
                {
                    "id": "qgis_dark",
                    "label": "QGIS Slate Escuro (Canvas Vetorial Local)",
                    "bg": "#09111e",
                    "attribution": "Cartografia Vetorial Local · Camadas QGIS 3.44 / Malha IBGE Local",
                },
                {
                    "id": "qgis_light",
                    "label": "QGIS Papel Mineral (Canvas Vetorial Local)",
                    "bg": "#eef2ee",
                    "attribution": "Cartografia Vetorial Local · Camadas QGIS 3.44 / Malha IBGE Local",
                },
                {
                    "id": "high_contrast",
                    "label": "QGIS Alto Contraste (Canvas Vetorial Local)",
                    "bg": "#020617",
                    "attribution": "Alto Contraste Vetorial · Camadas QGIS 3.44 / Malha IBGE Local",
                },
            ],
            "qgis_graduated_classes": pyqgis_meta["qgis_graduated_classes"],
        }
        self.qgis_spec_path.write_text(json.dumps(final_spec, ensure_ascii=False, indent=2), encoding="utf-8")
        return final_spec


if __name__ == "__main__":
    root = Path(__file__).resolve().parent.parent
    agent = AgenteQGISMCP(root)
    res = agent.executar(root / "agentes" / "artefatos" / "font_of_truth_bundle.json")
    print(json.dumps({k: v for k, v in res.items() if k != "qgis_graduated_classes"}, ensure_ascii=False, indent=2))

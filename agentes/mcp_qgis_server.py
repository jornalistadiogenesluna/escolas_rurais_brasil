# -*- coding: utf-8 -*-
"""
Servidor MCP Stdio — Ponte Oficial entre Agentes de IA e o QGIS (`qgis_mcp_plugin` + PyQGIS 3.44.15)
----------------------------------------------------------------------------------------------------
Implementa o protocolo JSON-RPC 2.0 do Model Context Protocol (MCP) sobre `stdio` usando apenas
a biblioteca padrão do Python, encaminhando chamadas em tempo real ao socket TCP do plugin
`qgis_mcp_plugin` (`localhost:9876`) quando o QGIS Desktop estiver em execução, ou executando
o `AgenteQGISMCP` via `PyQGIS 3.44.15` local.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

AGENTS_DIR = Path(__file__).resolve().parent
ROOT_DIR = AGENTS_DIR.parent
if str(AGENTS_DIR) not in sys.path:
    sys.path.insert(0, str(AGENTS_DIR))

from agente_qgis_mcp import AgenteQGISMCP, ClienteSocketQGISMCP

TOOLS = [
    {
        "name": "qgis_ping",
        "description": "Verifica o status do servidor qgis_mcp_plugin (porta 9876) e da instalação local PyQGIS 3.44.15.",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "qgis_execute_plugin_command",
        "description": "Envia um comando diretamente ao plugin qgis_mcp_plugin no QGIS Desktop (ex: get_project_info, get_layers, add_vector_layer, set_layer_style, save_project).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "cmd_type": {"type": "string", "description": "Nome do comando do qgis_mcp_plugin"},
                "params": {"type": "object", "description": "Dicionário de parâmetros do comando"},
            },
            "required": ["cmd_type"],
        },
    },
    {
        "name": "qgis_build_escolas_rurais_map",
        "description": "Constrói e atualiza o projeto QGIS atlas_escolas_rurais_ibge.qgz e as 27 camadas GeoJSON municipais em 3 níveis vinculadas ao FONT_OF_TRUTH.",
        "inputSchema": {"type": "object", "properties": {}},
    },
]


def _handle_tool_call(name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    client = ClienteSocketQGISMCP()
    if name == "qgis_ping":
        live = client.esta_ativo()
        agent = AgenteQGISMCP(ROOT_DIR)
        pyqgis_path = str(agent._localizar_pyqgis())
        return {
            "content": [
                {
                    "type": "text",
                    "text": json.dumps(
                        {
                            "qgis_mcp_plugin_socket_live": live,
                            "socket": f"{client.host}:{client.port}",
                            "pyqgis_cli_binary": pyqgis_path,
                            "project_qgz": str(agent.qgz_path),
                        },
                        ensure_ascii=False,
                        indent=2,
                    ),
                }
            ]
        }

    if name == "qgis_execute_plugin_command":
        cmd_type = arguments.get("cmd_type", "ping")
        params = arguments.get("params") or {}
        if not client.esta_ativo():
            return {
                "isError": True,
                "content": [
                    {
                        "type": "text",
                        "text": "O plugin qgis_mcp_plugin na porta 9876 não está com o socket iniciado no QGIS Desktop. Abra o QGIS 3.44.15 e ative o servidor MCP ou use `qgis_build_escolas_rurais_map` para execução via PyQGIS CLI.",
                    }
                ],
            }
        res = client.enviar_comando(cmd_type, params)
        return {"content": [{"type": "text", "text": json.dumps(res, ensure_ascii=False, indent=2)}]}

    if name == "qgis_build_escolas_rurais_map":
        agent = AgenteQGISMCP(ROOT_DIR)
        spec = agent.executar(ROOT_DIR / "agentes" / "artefatos" / "font_of_truth_bundle.json")
        return {"content": [{"type": "text", "text": json.dumps(spec, ensure_ascii=False, indent=2)}]}

    return {"isError": True, "content": [{"type": "text", "text": f"Ferramenta desconhecida: {name}"}]}


def main() -> None:
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            continue

        req_id = msg.get("id")
        method = msg.get("method")
        params = msg.get("params") or {}

        if req_id is None:
            # Notificações (ex.: notifications/initialized) não exigem resposta
            continue

        if method == "initialize":
            resp = {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "protocolVersion": "2024-11-05",
                    "capabilities": {"tools": {}},
                    "serverInfo": {"name": "qgis-escolas-rurais-mcp", "version": "1.0.0"},
                },
            }
        elif method == "tools/list":
            resp = {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS}}
        elif method == "tools/call":
            tool_res = _handle_tool_call(params.get("name", ""), params.get("arguments") or {})
            resp = {"jsonrpc": "2.0", "id": req_id, "result": tool_res}
        elif method == "ping":
            resp = {"jsonrpc": "2.0", "id": req_id, "result": {}}
        else:
            resp = {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32601, "message": f"Method not found: {method}"},
            }

        sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
